/**
 * 2026-12-20 研修の登録・ファイル・メールの送信・メールの書式の書き込みを、全機能共通の原則（TRD §3.3 W1〜W8）に合わせる
 * （docs/340 §13・データ・IF §15.10）。
 *
 * 1. 研修の新規登録・削除・復元、メールの書式の新規・削除、一括メールの書式の新規・削除は操作ID が必須。
 *    本体の行と操作記録を、鍵の中の 1 回の一括書き込みで書く。同じ操作ID の 2 回目は書かない（W2・W3）
 * 2. 研修の変更は差分セルだけ・申込者数を書かない。古い案内状・サムネイルのゴミ箱移動は書けた後（W2・W5）
 * 3. 開催日・開催終了時刻は日時・時刻のセルとして書く（以前の setValues と同じ型）
 * 4. メールの送信 3 本は操作ID が必須。送る前に「送信を始めた」記録を鍵の中で書き、メールは鍵の外で送る。
 *    同じ操作ID の 2 回目は送らない。時間の上限を過ぎたら残りを送らず、記録を件数で書き直す（docs/340 §13.3）
 * 5. 操作記録に宛先・氏名・件名・本文を入れない（データ・IF §15.4）
 * 6. 一括メールの書式は設定の 1 行だけを書く（設定の表の全行を書き戻さない）
 * 7. 配線: 画面は操作ID をつけて送り、送信中は止める（W3・W4）
 *
 * gas-src の実関数を取り出して、偽のスプレッドシート・偽の Sheets API（全部反映か、何も反映しないか）で動かす。
 * メールの出口（deliverMail_）・宛先の読み込み（getMembersForBulkMail_ など）・Drive のサムネイル作成は偽物に差し替える。
 * ミラー実装にしない（AGENTS L3.1）。配線（画面）だけ文字列で確かめる。
 * GAS_SOURCE_ROOT を渡すと、そのディレクトリの gas-src で動かす（直す前のコードで落ちることの確認用）。
 */
process.env.TZ = 'America/New_York';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readGasSource } from './lib/gas-source.mjs';
import { fakeDb, applyBatch, rowsOf } from './lib/fake-sheet-tx.mts';
import { fakeSheetsRest } from './lib/fake-sheets-rest.mts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_ROOT = process.env.GAS_SOURCE_ROOT || ROOT;
const source = readGasSource(SRC_ROOT);
const rules = await import(pathToFileURL(path.join(ROOT, 'src', 'shared', 'trainingRules.mjs')).href);
const trainingDate = await import(pathToFileURL(path.join(ROOT, 'src', 'shared', 'trainingDate.mjs')).href);
const driveFile = await import(pathToFileURL(path.join(ROOT, 'src', 'shared', 'driveFile.mjs')).href);

// ── ソースから関数・定数を取り出す ─────────────────────────────────────────────
function blockAt(src: string, start: number, head: string): string {
  const open = src.slice(start + head.length).search(/[{[]/) + start + head.length;
  const close = src[open] === '{' ? '}' : ']';
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === src[open]) depth += 1;
    if (src[i] === close) { depth -= 1; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`${head} の終わりが見つからない`);
}
function block(src: string, head: string): string {
  const start = src.indexOf(head);
  assert.notEqual(start, -1, `${head} が見つからない`);
  return blockAt(src, start, head);
}
const fnOpt = (name: string) => {
  const head = `function ${name}(`;
  const start = source.indexOf(head);
  if (start < 0) return '';
  // 関数の本体は行頭の } で終わる（正規表現の中の括弧を数えない）
  const end = source.indexOf('\n}\n', start);
  assert.notEqual(end, -1, `${name} の終わりが見つからない`);
  return source.slice(start, end + 2);
};
// 行頭の var 文を 1 つ取り出す（文字列・括弧の中の ; では切らない）
function statementAt(src: string, start: number): string {
  let depth = 0;
  let quote = '';
  for (let i = start; i < src.length; i += 1) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '/' && src[i + 1] === '/') { const nl = src.indexOf('\n', i); i = nl < 0 ? src.length : nl; continue; }
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
    if (ch === ';' && depth === 0) return src.slice(start, i + 1);
  }
  throw new Error('var 文の終わりが見つからない');
}
const FILES = ['40_training.gs', '41_training_files.gs', '60_mail.gs'].map((f) => fs.readFileSync(path.join(SRC_ROOT, 'gas-src', f), 'utf8'));
const FILE_FUNCS = [...new Set(FILES.flatMap((t) => [...t.matchAll(/^function (\w+)\(/gm)].map((m) => m[1])))];
const FILE_VARS = FILES.flatMap((t) => [...t.matchAll(/^var \w+ = /gm)].map((m) => statementAt(t, m.index!)));
const COMMON_FUNCS = ['normalizeOperationId_', 'findOperationRecord_', 'operationRecordResult_', 'txRecordOperation_',
  'confirmRecordAppliedViaApi_', 'runRecordedOperation_', 'operationRefusal_', 'operationActorOf_', 'commitUnrecordedWrite_',
  'createSheetWriteTx_', 'txHeaders_', 'txUpdateRow_', 'txAppend_', 'isPlainDateString_', 'isPlainNumberString_',
  'dateStringToSheetSerial_', 'sheetsApiUserEnteredCell_', 'txBuildRequests_', 'txCommit_', 'rehearsalCellKey_',
  'findRowByColumnValue_', 'rowsFromValues_', 'toBoolean_', 'fetchSheetsValuesBatch_', 'readSheetColumnsViaRest_',
  'readSheetColumnsByName_', 'columnLetter_', 'getRowsAsObjectsBatch_', 'getRowsAsObjectsFromSheet_', 'buildSheetLookup_',
  'buildTrainingApplicationRelationContextFromRows_', 'uniqueStrings_', 'renderMergeTags_'];

const SCHEMA = new Function(`${block(source, 'var テーブル定義 = ')};
  ${block(source, "テーブル定義['T_操作記録'] = ")};
  return テーブル定義;`)() as Record<string, string[]>;
const H = (name: string) => SCHEMA[name];

const ADMIN = 'admin@example.invalid';
const OWNER = 'owner@example.invalid';
let seq = 0;
const opId = () => `7b2d9e3f-3333-4444-8555-${String(++seq).padStart(12, '0')}`;
const toRow = (headers: string[], obj: Record<string, unknown>) => headers.map((h) => (obj[h] === undefined ? '' : obj[h]));

const trainingRow = (over: Record<string, unknown> = {}) => toRow(H('T_研修'), {
  研修ID: 'T1', 研修名: '★研修', 開催日: '2026-11-20 14:00', 開催終了時刻: '16:00', 定員: 30, 申込者数: 5, 開催場所: '会館',
  研修状態コード: 'PUBLISHED', 主催者: '協議会', 法定外研修フラグ: false, 研修概要: '概要', 研修内容: '', 費用JSON: '[]',
  申込開始日: '', 申込締切日: '', 講師: '', 案内状URL: 'https://drive.google.com/file/d/PDF-OLD-0123456789abcdef/view',
  案内状サムネイルURL: 'https://drive.google.com/file/d/THUMB-OLD-0123456789abcdef/view', 項目設定JSON: '', 登録者メール: ADMIN,
  作成日時: '2026-10-01T00:00:00.000Z', 更新日時: '2026-10-01T00:00:00.000Z', 削除フラグ: false, 申込URL: '', ...over,
});
const applyRow = (over: Record<string, unknown>) => toRow(H('T_研修申込'), {
  研修ID: 'T1', 申込状態コード: 'APPLIED', 申込日時: '2026-11-01T00:00:00.000Z', 削除フラグ: false, ...over,
});
const SECRET = ['★山田', '★佐藤', '★鈴木', 'yamada@example.invalid', 'sato@example.invalid', 'suzuki@example.invalid', '★件名', '★本文'];
const templateRow = (over: Record<string, unknown> = {}) => toRow(H('T_メールテンプレート'), {
  テンプレートID: 'MT1', カテゴリ: 'CREDENTIAL', 名前: '★書式', 件名: '★件名', 本文: '★本文', 既定フラグ: false,
  作成日時: '2026-10-01T00:00:00.000Z', 更新日時: '2026-10-01T00:00:00.000Z', 削除フラグ: false, ...over,
});
const settingRow = (key: string, value: string) => toRow(H('T_システム設定'), { 設定キー: key, 設定値: value, 説明: '', 更新日時: '2026-10-01T00:00:00.000Z' });

function withSheetList(db: ReturnType<typeof fakeDb>) {
  for (const [name, sheet] of Object.entries(db.sheets)) {
    const sh = sheet as any;
    sh.getName = () => name;
    sh.getDataRange = () => sh.getRange(1, 1, Math.max(sh.values.length, 1), Math.max((sh.values[0] || []).length, 1));
  }
  return Object.assign(db, { getSheets: () => Object.values(db.sheets) });
}
function newDb(tables: { trainings?: unknown[][]; templates?: unknown[][]; settings?: unknown[][] } = {}) {
  return withSheetList(fakeDb({
    T_研修: [H('T_研修'), ...(tables.trainings || [trainingRow()])],
    T_研修申込: [H('T_研修申込'),
      applyRow({ 申込ID: 'A1', 会員ID: 'M1', 申込者区分コード: 'MEMBER', 申込者ID: 'M1' }),
      applyRow({ 申込ID: 'A2', 外部申込者ID: 'E1', 申込者区分コード: 'EXTERNAL', 申込者ID: 'E1' }),
      applyRow({ 申込ID: 'A3', 会員ID: 'M1', 職員ID: 'S1', 申込者区分コード: 'MEMBER', 申込者ID: 'M1' }),
    ],
    T_会員: [H('T_会員'), toRow(H('T_会員'), { 会員ID: 'M1', 姓: '★山田', 名: '太郎', 代表メールアドレス: 'yamada@example.invalid', 勤務先名: '★事業所', 削除フラグ: false })],
    T_事業所職員: [H('T_事業所職員'), toRow(H('T_事業所職員'), { 職員ID: 'S1', 会員ID: 'M1', 姓: '★鈴木', 名: '花子', メールアドレス: 'suzuki@example.invalid', 削除フラグ: false })],
    T_外部申込者: [H('T_外部申込者'), toRow(H('T_外部申込者'), { 外部申込者ID: 'E1', 氏名: '★佐藤', メールアドレス: 'sato@example.invalid', 削除フラグ: false })],
    T_メールテンプレート: [H('T_メールテンプレート'), ...(tables.templates || [])],
    T_システム設定: [H('T_システム設定'), ...(tables.settings || [settingRow('MAIL_DELIVERY_STATE', 'LIVE')])],
    T_操作記録: [H('T_操作記録')],
  }));
}

type Ev = { kind: string; lockHeld: boolean; batchCalls: number; detail?: string };
function load(db: ReturnType<typeof newDb>) {
  const logDb = fakeDb({ T_メール送信ログ: [['ログID', '送信日時', '送信者メール', '件名テンプレート', '宛先数', '成功数', 'エラー数', '送信種別', '研修ID', '削除フラグ']] });
  const deps: any = {
    db, logDb, events: [] as Ev[], anomalies: [] as unknown[], deliveries: [] as any[], requests: [] as any[][],
    lock: { held: false, acquired: 0 }, batchLockStates: [] as boolean[], uuid: 0,
    now: Date.UTC(2026, 11, 20, 1, 0, 0), sendMs: 1000, failFor: [] as string[], files: {} as Record<string, any>,
    bulkRecipients: [] as any[], thumbResult: 'https://drive.google.com/file/d/THUMB-NEW-0123456789abcdef/view',
  };
  deps.batch = (requests: any[]) => { deps.batchLockStates.push(deps.lock.held); deps.requests.push(requests); return applyBatch(db, requests); };
  deps.event = (kind: string, detail?: string) => deps.events.push({ kind, lockHeld: deps.lock.held, batchCalls: db.batchCalls, detail });
  for (const id of ['PDF-OLD-0123456789abcdef', 'THUMB-OLD-0123456789abcdef', 'THUMB-NEW-0123456789abcdef', 'PDF-NEW-0123456789abcdef']) {
    deps.files[id] = { trashed: false, setTrashed: (v: boolean) => { deps.files[id].trashed = v; deps.event('trash', id); } };
  }
  deps.deliver = (category: string, to: string, subject: string, body: string) => {
    const opText = JSON.stringify(rowsOf(db, 'T_操作記録'));
    deps.deliveries.push({ category, to, subject, body, lockHeld: deps.lock.held, recordAtSend: opText });
    deps.now += deps.sendMs;
    if (deps.failFor.includes(to)) throw new Error('送れませんでした');
    return { sent: true, mode: 'LIVE' };
  };
  const RealDate = Date;
  deps.DateCls = class extends RealDate {
    constructor(...a: any[]) { if (a.length) super(...(a as [])); else super(deps.now); }
    static now() { return deps.now; }
  };
  const rest = fakeSheetsRest((name) => (db.sheets[name] ? db.sheets[name].values : null));
  deps.fetch = (url: string, opts: any) => {
    if (url.indexOf('batchGetByDataFilter') >= 0) return rest.fetch(url, opts);
    // confirmRecordAppliedViaApi_（操作記録の A 列）
    const s = db.sheets['T_操作記録'];
    const v = s ? s.values.map((r: unknown[]) => [r[0]]) : [];
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ values: v }) };
  };
  const env = `
    var deps = arguments[0];
    var Date = deps.DateCls;
    var APP_SECURITY_BOUNDARY = 'admin';
    var LOCK_WAIT_TIMEOUT_MS = 10000;
    var DB_SPREADSHEET_ID_FIXED = 'FAKE-DB';
    ${block(source, 'var TEXT_FORMAT_COLUMNS_ = ')};
    var テーブル定義 = ${JSON.stringify(SCHEMA)};
    var SpreadsheetApp = { flush: function() {}, openById: function() { return deps.db; } };
    var ScriptApp = { getOAuthToken: function() { return 'token'; } };
    var Session = {
      getActiveUser: function() { return { getEmail: function() { return '${ADMIN}'; } }; },
      getEffectiveUser: function() { return { getEmail: function() { return '${OWNER}'; } }; },
    };
    var Utilities = {
      getUuid: function() { deps.uuid += 1; return 'abcd' + deps.uuid + '-0000-4000-8000-00000000000' + deps.uuid; },
      base64Decode: function(s) { return Array.from(Buffer.from(String(s), 'base64')); },
      newBlob: function(bytes, mime, name) { return { bytes: bytes, mime: mime, name: name }; },
      formatDate: function(d, tz, fmt) { return new deps.DateCls(d.getTime() + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' '); },
    };
    var Logger = { log: function() {} };
    var console = { log: function() {}, warn: function() {}, error: function() {} };
    var LockService = { getScriptLock: function() { return {
      waitLock: function() { deps.lock.held = true; deps.lock.acquired += 1; },
      tryLock: function() { deps.lock.held = true; deps.lock.acquired += 1; return true; },
      releaseLock: function() { deps.lock.held = false; },
    }; } };
    var PropertiesService = { getScriptProperties: function() { return { getProperty: function() { return ''; }, setProperty: function() {} }; } };
    var DriveApp = { getFileById: function(id) { if (!deps.files[id]) throw new Error('no file'); return deps.files[id]; } };
    var UrlFetchApp = { fetch: function(url, opts) { return deps.fetch(url, opts); } };
    var MailApp = { sendEmail: function() { throw new Error('MailApp を直接呼ばない'); } };
  `;
  const stubs = `
    function getOrCreateDatabase_() { return deps.db; }
    function getLogSs_() { return deps.logDb; }
    function initializeSchemaIfNeeded_() {}
    function getRowsAsObjects_(ss, name) {
      var sheet = ss.getSheetByName(name);
      if (!sheet) return [];
      return rowsFromValues_(sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getValues());
    }
    function sheetsApiBatchUpdate_(id, requests) { return deps.batch(requests); }
    function appendRowsByHeaders_(ss, name, objs) {
      var sheet = ss.getSheetByName(name);
      var headers = sheet.values[0];
      objs.forEach(function(o) { sheet.values.push(headers.map(function(h) { return o[h] === undefined ? '' : o[h]; })); });
      if (ss === deps.db) deps.db.directWrites.count += 1;
    }
    function getSystemSettingValue_(ss, key) {
      var rows = getRowsAsObjects_(deps.db, 'T_システム設定');
      for (var i = 0; i < rows.length; i += 1) if (rows[i]['設定キー'] === key) return String(rows[i]['設定値']);
      return '';
    }
    function batchUpsertSystemSettings_(ss, updates) {
      var sheet = deps.db.sheets['T_システム設定'];
      var headers = sheet.values[0];
      updates.forEach(function(u) {
        var found = false;
        for (var r = 1; r < sheet.values.length; r += 1) {
          if (sheet.values[r][headers.indexOf('設定キー')] === u.key) { sheet.values[r][headers.indexOf('設定値')] = u.value; found = true; }
        }
        if (!found) sheet.values.push(headers.map(function(h) { return h === '設定キー' ? u.key : h === '設定値' ? u.value : ''; }));
      });
      deps.db.directWrites.count += 1;
      deps.event('invalidateSettings');
    }
    function invalidateSettingsCache_() { deps.event('invalidateSettings'); }
    function clearAllDataCache_() { deps.event('clearCache'); }
    function clearAdminDashboardCache_() { deps.event('clearCache'); }
    function clearTrainingManagementCache_() { deps.event('clearCache'); }
    function notifyMembershipChatSafely_(ss, eventType, context) { if (eventType === 'ANOMALY') deps.anomalies.push(context); return { skipped: true }; }
    function checkAdminBySession_() { return true; }
    function deliverMail_(category, to, subject, body, options) { return deps.deliver(category, to, subject, body, options); }
    function getMembersForBulkMail_() { return deps.bulkRecipients; }
    function assertFolderNotInPublicDrive_() {}
    function getTrainingFolder_() { return { getId: function() { return 'FOLDER'; } }; }
    function generateAndSaveThumbnailForPdf_() { deps.event('createThumb'); return deps.thumbResult; }
    function fetchAllDataFromDb_() {
      return { trainings: [{ id: 'T1', title: '★研修', date: '2026-11-20 14:00', endTime: '16:00', location: '会館' }], members: [] };
    }
    function collectTrainingRecipients_() {
      return [{ email: 'yamada@example.invalid', name: '★山田', memberId: 'M1', staffId: '' }, { email: 'sato@example.invalid', name: '★佐藤', memberId: '', staffId: '' }];
    }
  `;
  const names = [...new Set([...FILE_FUNCS, ...COMMON_FUNCS])];
  const injected = rules.serializeTrainingRulesForGas() + '\n' + trainingDate.serializeTrainingDateForGas() + '\n' + driveFile.serializeDriveFileForGas();
  const body = env
    + (source.match(/^var OPERATION_RECORD_TABLE_ = .*;$/m) || [''])[0] + '\n'
    + FILE_VARS.join('\n') + '\n'
    + names.map(fnOpt).join('\n') + '\n'
    + injected + '\n'
    + stubs
    + `\nreturn { ${names.map((n) => `${n}: typeof ${n} === 'function' ? ${n} : undefined`).join(', ')} };`;
  return { gas: new Function(body)(deps) as Record<string, (...a: any[]) => any>, deps };
}

const session = { loginId: ADMIN, trainingEditScope: 'ALL', isMaster: true };
const admin = (over: Record<string, unknown> = {}) => ({ __adminSession: session, ...over });
const opRows = (db: any) => rowsOf(db, 'T_操作記録');
const trainings = (db: any) => rowsOf(db, 'T_研修');
function recordOf(db: any, actionName: string) {
  const rec = opRows(db);
  assert.equal(rec.length, 1, `${actionName}: 操作記録は 1 行`);
  assert.equal(rec[0]['action'], actionName);
  assert.equal(rec[0]['境界'], 'admin');
  assert.equal(rec[0]['実行者'], `A:${ADMIN}`);
  return JSON.parse(String(rec[0]['結果JSON']));
}
function assertNothingWritten(db: any, label: string) {
  assert.equal(db.batchCalls, 0, `${label}: 一括書き込みは呼ばない`);
  assert.equal(db.directWrites.count, 0, `${label}: その場の書き込みも 0`);
  assert.equal(opRows(db).length, 0, `${label}: 操作記録も書かない`);
}
function assertOneBatchUnderLock(db: any, deps: any, label: string) {
  assert.equal(db.batchCalls, 1, `${label}: 一括書き込みは 1 回`);
  assert.equal(db.directWrites.count, 0, `${label}: その場の setValues・setValue・appendRow は 0`);
  assert.deepEqual(deps.batchLockStates, [true], `${label}: 一括書き込みは鍵の中`);
  assert.equal(deps.lock.held, false, `${label}: 鍵は手放した`);
}
function assertNoSecret(db: any, label: string) {
  const text = JSON.stringify(opRows(db));
  for (const s of SECRET) assert.ok(!text.includes(s), `${label}: 操作記録に「${s}」が入っている`);
}
// 書いたセルの列名（行の更新だけ）
function updatedHeaders(db: any, deps: any, table: string): string[] {
  const sheetId = db.sheets[table].getSheetId();
  const headers = db.sheets[table].values[0];
  return deps.requests.flat().filter((r: any) => r.updateCells && r.updateCells.start.sheetId === sheetId)
    .map((r: any) => headers[r.updateCells.start.columnIndex]);
}
const sheetSerial = (y: number, m: number, d: number, hh = 0, mm = 0) => Date.UTC(y, m - 1, d, hh, mm) / 86400000 + 25569;

const TRAINING_PAYLOAD = {
  title: '★新しい研修', date: '2026-11-20T14:00', endTime: '16:30', organizer: '協議会', location: '会館', summary: '概要', inquiryPerson: '事務局',
  inquiryPhone: '072-000-0000', capacity: 30, fees: [{ label: '会員', amount: 0 }], applicationOpenDate: '2026-11-01',
  applicationCloseDate: '2026-11-20', applicationUrl: '', fieldConfig: {},
};

// ── 1. 研修の新規登録 ─────────────────────────────────────────────────────────
test('研修の新規登録: 操作ID が無い・形が違うときは受け付けず、何も書かない（fail-closed）', () => {
  for (const bad of [undefined, 'short']) {
    const db = newDb();
    const { gas } = load(db);
    assert.throws(() => gas.saveTraining_(admin({ ...TRAINING_PAYLOAD, operationId: bad })), /操作ID/);
    assertNothingWritten(db, `新規 ${String(bad)}`);
  }
});

test('研修の新規登録: 研修の行と操作記録を鍵の中の 1 回で書き、キャッシュの消去は書けた後・鍵の外（W2・W3・W5）', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const id = opId();
  const out = gas.saveTraining_(admin({ ...TRAINING_PAYLOAD, operationId: id }));
  assertOneBatchUnderLock(db, deps, '新規');
  const rows = trainings(db);
  assert.equal(rows.length, 2);
  const added = rows[1];
  assert.equal(added['研修名'], '★新しい研修');
  assert.equal(added['申込者数'], 0);
  assert.equal(added['登録者メール'], ADMIN);
  assert.deepEqual(recordOf(db, 'saveTraining'), { trainingId: added['研修ID'], created: true });
  assert.equal(out.id, added['研修ID']);
  assert.equal(out.operationId, id);
  assert.equal(out.alreadyApplied, false);
  const clears = deps.events.filter((e: Ev) => e.kind === 'clearCache');
  assert.ok(clears.length > 0 && clears.every((e: Ev) => !e.lockHeld && e.batchCalls === 1), 'キャッシュの消去は書けた後・鍵の外');
});

test('研修の新規登録: 同じ操作ID の 2 回目は書かず、研修を 2 件にしない（W3）', () => {
  const db = newDb();
  const { gas } = load(db);
  const id = opId();
  const first = gas.saveTraining_(admin({ ...TRAINING_PAYLOAD, operationId: id }));
  const again = gas.saveTraining_(admin({ ...TRAINING_PAYLOAD, operationId: id }));
  assert.equal(trainings(db).length, 2, '研修は 1 件だけ増える');
  assert.equal(db.batchCalls, 1);
  assert.equal(again.alreadyApplied, true);
  assert.equal(again.id, first.id);
});

test('研修の新規登録: 一括書き込みが拒否されたら何も変わらず、キャッシュも消さない', () => {
  const db = newDb();
  db.batchMode = 'reject';
  const { gas, deps } = load(db);
  assert.throws(() => gas.saveTraining_(admin({ ...TRAINING_PAYLOAD, operationId: opId() })), /データは変わっていません/);
  assert.equal(trainings(db).length, 1);
  assert.equal(opRows(db).length, 0);
  assert.equal(deps.events.filter((e: Ev) => e.kind === 'clearCache').length, 0);
  assert.equal(deps.lock.held, false);
});

test('研修の新規登録: 開催日は日時、開催終了時刻は時刻のセルとして書く（以前の setValues と同じ型）', () => {
  const db = newDb();
  const { gas } = load(db);
  gas.saveTraining_(admin({ ...TRAINING_PAYLOAD, operationId: opId() }));
  const added = trainings(db)[1];
  assert.equal(typeof added['開催日'], 'number', '開催日を文字列で書いていない');
  assert.ok(Math.abs((added['開催日'] as number) - sheetSerial(2026, 11, 20, 14, 0)) < 1e-9, '開催日は 2026-11-20 14:00 のシリアル値');
  assert.equal(typeof added['開催終了時刻'], 'number');
  assert.ok(Math.abs((added['開催終了時刻'] as number) - (16 * 60 + 30) / 1440) < 1e-9, '開催終了時刻は 16:30');
  const cells = JSON.stringify(db);
  assert.ok(cells.length > 0);
});

// ── 2. 研修の変更 ─────────────────────────────────────────────────────────────
test('研修の変更: 変わったセルだけを 1 回で書き、申込者数は書かない（公開・会員の申込を古い値で戻さない）', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const out = gas.saveTraining_(admin({ ...TRAINING_PAYLOAD, id: 'T1', title: '★変えた名前', applicants: 0,
    guidePdfUrl: 'https://drive.google.com/file/d/PDF-OLD-0123456789abcdef/view', thumbnailUrl: 'https://drive.google.com/file/d/THUMB-OLD-0123456789abcdef/view' }));
  assert.equal(db.batchCalls, 1, '1 回の一括書き込み');
  assert.equal(db.directWrites.count, 0, '行全体の setValues をしない');
  assert.deepEqual(deps.batchLockStates, [true]);
  const written = updatedHeaders(db, deps, 'T_研修');
  assert.ok(written.includes('研修名'));
  assert.ok(!written.includes('申込者数'), '申込者数を書いていない');
  assert.ok(!written.includes('研修ID') && !written.includes('作成日時') && !written.includes('登録者メール'));
  assert.equal(trainings(db)[0]['申込者数'], 5);
  assert.equal(trainings(db)[0]['研修名'], '★変えた名前');
  assert.equal(opRows(db).length, 0, '1 行の上書きは記録しない（§15.1 の対象外）');
  assert.equal(out.id, 'T1');
});

test('研修の変更: 差し替えた古い案内状・サムネイルは書けた後・鍵の外でゴミ箱へ。拒否されたら移さない（W5）', () => {
  const payload = { ...TRAINING_PAYLOAD, id: 'T1', guidePdfUrl: 'https://drive.google.com/file/d/PDF-NEW-0123456789abcdef/view', thumbnailUrl: '' };
  const db = newDb();
  const { gas, deps } = load(db);
  gas.saveTraining_(admin(payload));
  const trashes = deps.events.filter((e: Ev) => e.kind === 'trash');
  assert.deepEqual(trashes.map((e: Ev) => e.detail).sort(), ['PDF-OLD-0123456789abcdef', 'THUMB-OLD-0123456789abcdef']);
  assert.ok(trashes.every((e: Ev) => !e.lockHeld && e.batchCalls === 1), 'ゴミ箱へは書けた後・鍵の外');

  const db2 = newDb();
  db2.batchMode = 'reject';
  const l2 = load(db2);
  assert.throws(() => l2.gas.saveTraining_(admin(payload)), /データは変わっていません/);
  assert.equal(l2.deps.events.filter((e: Ev) => e.kind === 'trash').length, 0, '書けなければ古いファイルを残す');
});

test('研修の変更: 研修登録者（自分の研修のみ）は他人の研修を変えられない・何も書かない', () => {
  const db = newDb({ trainings: [trainingRow({ 登録者メール: 'other@example.invalid' })] });
  const { gas } = load(db);
  const own = { __adminSession: { loginId: ADMIN, trainingEditScope: 'OWN' } };
  assert.throws(() => gas.saveTraining_({ ...TRAINING_PAYLOAD, id: 'T1', ...own }), /自身が登録した研修のみ/);
  assertNothingWritten(db, '他人の研修');
});

test('研修の変更: 同じ研修ID が 2 行あれば書かずに止めて知らせる（W1・W6）', () => {
  const db = newDb({ trainings: [trainingRow(), trainingRow()] });
  const { gas, deps } = load(db);
  assert.throws(() => gas.saveTraining_(admin({ ...TRAINING_PAYLOAD, id: 'T1' })), /管理者に連絡/);
  assertNothingWritten(db, '重複');
  assert.equal(deps.anomalies.length, 1);
});

// ── 3. 削除・復元 ─────────────────────────────────────────────────────────────
test('研修の削除・復元: 操作ID が必須。削除フラグ・更新日時と操作記録を 1 回で書き、同じ操作ID の 2 回目は書かない', () => {
  for (const bad of [undefined, 'short']) {
    const db = newDb();
    const { gas } = load(db);
    assert.throws(() => gas.softDeleteTraining_(admin({ trainingId: 'T1', operationId: bad })), /操作ID/);
    assert.throws(() => gas.restoreTraining_(admin({ trainingId: 'T1', operationId: bad })), /操作ID/);
    assertNothingWritten(db, '削除・復元');
  }
  const db = newDb();
  const { gas, deps } = load(db);
  const id = opId();
  const out = gas.softDeleteTraining_(admin({ trainingId: 'T1', operationId: id }));
  assertOneBatchUnderLock(db, deps, '削除');
  assert.equal(trainings(db)[0]['削除フラグ'], true);
  assert.deepEqual(updatedHeaders(db, deps, 'T_研修').sort(), ['削除フラグ', '更新日時'].sort());
  assert.deepEqual(recordOf(db, 'softDeleteTraining'), { trainingId: 'T1', applicantCount: 3, deleted: true });
  assert.equal(out.applicantCount, 3);
  assert.equal(out.operationId, id);
  const again = gas.softDeleteTraining_(admin({ trainingId: 'T1', operationId: id }));
  assert.equal(again.alreadyApplied, true);
  assert.equal(db.batchCalls, 1);
  const clears = deps.events.filter((e: Ev) => e.kind === 'clearCache');
  assert.ok(clears.length > 0 && clears.every((e: Ev) => !e.lockHeld && e.batchCalls === 1), 'キャッシュの消去は書けた後・鍵の外・1 回目だけ');

  const id2 = opId();
  const restored = gas.restoreTraining_(admin({ trainingId: 'T1', operationId: id2 }));
  assert.equal(trainings(db)[0]['削除フラグ'], false);
  assert.equal(restored.restored, true);
  assert.equal(opRows(db).length, 2);
  assert.equal(opRows(db)[1]['action'], 'restoreTraining');
});

test('研修の削除: 一括書き込みが拒否されたら何も変わらない・見つからなければ書かない', () => {
  const db = newDb();
  db.batchMode = 'reject';
  const { gas, deps } = load(db);
  assert.throws(() => gas.softDeleteTraining_(admin({ trainingId: 'T1', operationId: opId() })), /データは変わっていません/);
  assert.equal(trainings(db)[0]['削除フラグ'], false);
  assert.equal(deps.events.filter((e: Ev) => e.kind === 'clearCache').length, 0);
  const db2 = newDb();
  const l2 = load(db2);
  assert.throws(() => l2.gas.softDeleteTraining_(admin({ trainingId: 'T9', operationId: opId() })), /見つかりません/);
  assertNothingWritten(db2, '見つからない');
});

// ── 4. サムネイルの再生成 ───────────────────────────────────────────────────────
test('サムネイルの再生成: URL と更新日時を 1 回で書き（1 セルずつ書かない）、古いサムネイルは書けた後にゴミ箱へ', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const out = gas.regenerateThumbnailForTraining_(admin({ trainingId: 'T1' }));
  assert.equal(out.thumbnailGenerationStatus, 'generated');
  assert.equal(db.batchCalls, 1);
  assert.equal(db.directWrites.count, 0, 'setValue で 1 セルずつ書かない');
  assert.deepEqual(updatedHeaders(db, deps, 'T_研修').sort(), ['更新日時', '案内状サムネイルURL'].sort());
  assert.equal(trainings(db)[0]['案内状サムネイルURL'], deps.thumbResult);
  const trash = deps.events.filter((e: Ev) => e.kind === 'trash');
  assert.deepEqual(trash.map((e: Ev) => e.detail), ['THUMB-OLD-0123456789abcdef']);
  assert.ok(trash[0].batchCalls === 1 && !trash[0].lockHeld);
});

test('サムネイルの再生成: 書き込みが拒否されたら新しいサムネイルをゴミ箱へ移し、古いものは残す', () => {
  const db = newDb();
  db.batchMode = 'reject';
  const { gas, deps } = load(db);
  const out = gas.regenerateThumbnailForTraining_(admin({ trainingId: 'T1' }));
  assert.equal(out.thumbnailGenerationStatus, 'failed');
  assert.equal(trainings(db)[0]['案内状サムネイルURL'], 'https://drive.google.com/file/d/THUMB-OLD-0123456789abcdef/view');
  assert.deepEqual(deps.events.filter((e: Ev) => e.kind === 'trash').map((e: Ev) => e.detail), ['THUMB-NEW-0123456789abcdef']);
});

// ── 5. 研修のメール ───────────────────────────────────────────────────────────
const mailPayload = (over: Record<string, unknown> = {}) => admin({
  trainingId: 'T1', targetApplyIds: ['A1', 'A2', 'A3'], from: OWNER, subject: '★件名 {{氏名}}', body: '★本文', ...over,
});
const parse = (s: string) => JSON.parse(s);

test('研修のメール: 操作ID が無い・形が違うときは送らず、何も書かない', () => {
  for (const bad of [undefined, 'short']) {
    const db = newDb();
    const { gas, deps } = load(db);
    const res = parse(gas.sendTrainingMail_(mailPayload({ operationId: bad })));
    assert.equal(res.success, false);
    assert.match(String(res.error), /操作ID/);
    assert.equal(deps.deliveries.length, 0, '送らない');
    assertNothingWritten(db, '研修のメール');
  }
});

test('研修のメール: 送る前に「送信を始めた」記録を鍵の中で書き、メールは鍵の外で送り、終えたら記録を件数で書き直す', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const id = opId();
  const res = parse(gas.sendTrainingMail_(mailPayload({ operationId: id })));
  assert.equal(res.success, true);
  assert.equal(res.data.sent, 3);
  assert.equal(res.data.operationId, id);
  assert.equal(res.data.alreadyApplied, false);
  assert.equal(deps.deliveries.length, 3);
  assert.deepEqual(deps.batchLockStates[0], true, '記録の書き込みは鍵の中');
  for (const d of deps.deliveries) {
    assert.equal(d.lockHeld, false, 'メールは鍵の外');
    assert.ok(d.recordAtSend.includes('SENDING'), '送る前に「送信を始めた」記録がある');
  }
  const rec = recordOf(db, 'sendTrainingMail');
  assert.equal(rec.status, 'DONE');
  assert.equal(rec.total, 3);
  assert.equal(rec.sent, 3);
  assert.equal(rec.unsent, 0);
  assertNoSecret(db, '研修のメール');
});

test('研修のメール: 同じ操作ID の 2 回目は送らず、前の結果を返す（二重送信を止める）', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const id = opId();
  gas.sendTrainingMail_(mailPayload({ operationId: id }));
  const again = parse(gas.sendTrainingMail_(mailPayload({ operationId: id })));
  assert.equal(deps.deliveries.length, 3, '2 回目は 1 通も送らない');
  assert.equal(again.success, true);
  assert.equal(again.data.alreadyApplied, true);
  assert.equal(again.data.sent, 3);
});

test('研修のメール: 時間の上限を過ぎたら残りを送らず、送っていない宛先と選び直すキーを返し、記録は PARTIAL', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  deps.sendMs = 200000; // 1 通 200 秒（上限 270 秒で 2 通目の後に止まる）
  const res = parse(gas.sendTrainingMail_(mailPayload({ operationId: opId() })));
  assert.equal(deps.deliveries.length, 2);
  assert.equal(res.data.sent, 2);
  assert.equal(res.data.unsent, 1);
  assert.deepEqual(res.data.retryKeys, ['A3']);
  assert.equal(res.data.unsentNames.length, 1);
  const rec = recordOf(db, 'sendTrainingMail');
  assert.equal(rec.status, 'PARTIAL');
  assert.equal(rec.unsent, 1);
  assertNoSecret(db, '時間切れ');
});

test('研修のメール: 送れなかった宛先は選び直すキーに入る・記録の書き込みが拒否されたら 1 通も送らない', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  deps.failFor = ['sato@example.invalid'];
  const res = parse(gas.sendTrainingMail_(mailPayload({ operationId: opId() })));
  assert.equal(res.data.sent, 2);
  assert.deepEqual(res.data.retryKeys, ['A2']);
  assert.equal(recordOf(db, 'sendTrainingMail').failed, 1);

  const db2 = newDb();
  db2.batchMode = 'reject';
  const l2 = load(db2);
  const r2 = parse(l2.gas.sendTrainingMail_(mailPayload({ operationId: opId() })));
  assert.equal(r2.success, false);
  assert.equal(l2.deps.deliveries.length, 0, '記録を書けなければ送らない');
});

// ── 6. 一括メール ─────────────────────────────────────────────────────────────
const bulkRecipients = [
  { recipientKey: 'K1', email: 'yamada@example.invalid', displayName: '★山田', name: '★山田', officeName: '', memberId: 'M1' },
  { recipientKey: 'K2', email: 'sato@example.invalid', displayName: '★佐藤', name: '★佐藤', officeName: '', memberId: 'M2' },
];
const bulkPayload = (over: Record<string, unknown> = {}) => admin({
  recipientKeys: ['K1', 'K2'], from: OWNER, subject: '★件名', body: '★本文', useAutoAttach: false, ...over,
});

test('一括メール: 操作ID が必須。送る前の記録・鍵の外の送信・記録の書き直し・2 回目は送らない', () => {
  for (const bad of [undefined, 'short']) {
    const db = newDb();
    const { gas, deps } = load(db);
    deps.bulkRecipients = bulkRecipients;
    assert.throws(() => gas.sendBulkMemberMail_(bulkPayload({ operationId: bad })), /操作ID/);
    assert.equal(deps.deliveries.length, 0);
    assertNothingWritten(db, '一括メール');
  }
  const db = newDb();
  const { gas, deps } = load(db);
  deps.bulkRecipients = bulkRecipients;
  const id = opId();
  const out = gas.sendBulkMemberMail_(bulkPayload({ operationId: id }));
  assert.equal(out.sent, 2);
  assert.equal(out.operationId, id);
  assert.equal(out.logId, id, '送信ログのログID は操作ID');
  assert.equal(deps.deliveries.length, 2);
  for (const d of deps.deliveries) {
    assert.equal(d.lockHeld, false);
    assert.ok(d.recordAtSend.includes('SENDING'));
  }
  const rec = recordOf(db, 'sendBulkMemberMail');
  assert.equal(rec.status, 'DONE');
  assert.equal(rec.sent, 2);
  assertNoSecret(db, '一括メール');
  assert.equal(rowsOf(deps.logDb, 'T_メール送信ログ').length, 1);
  const again = gas.sendBulkMemberMail_(bulkPayload({ operationId: id }));
  assert.equal(again.alreadyApplied, true);
  assert.equal(deps.deliveries.length, 2, '2 回目は送らない');
  assert.equal(rowsOf(deps.logDb, 'T_メール送信ログ').length, 1, '送信ログも足さない');
});

test('一括メール: 時間の上限を過ぎたら残りを送らず、選び直すキーを返す', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  deps.bulkRecipients = bulkRecipients;
  deps.sendMs = 300000;
  const out = gas.sendBulkMemberMail_(bulkPayload({ operationId: opId() }));
  assert.equal(out.sent, 1);
  assert.equal(out.unsent, 1);
  assert.deepEqual(out.retryKeys, ['K2']);
  assert.equal(recordOf(db, 'sendBulkMemberMail').status, 'PARTIAL');
});

// ── 7. 研修のリマインダー ───────────────────────────────────────────────────────
test('研修のリマインダー: 下見（既定）は読むだけ。送るときは操作ID が必須で、2 回目は送らない', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const preview = gas.sendTrainingReminder_(admin({ trainingId: 'T1', subject: '★件名', body: '★本文' }));
  assert.equal(preview.dryRun, true);
  assert.equal(deps.deliveries.length, 0);
  assertNothingWritten(db, '下見');
  assert.throws(() => gas.sendTrainingReminder_(admin({ trainingId: 'T1', dryRun: false, subject: '★件名', body: '★本文' })), /操作ID/);
  assert.equal(deps.deliveries.length, 0);
  const id = opId();
  const sent = gas.sendTrainingReminder_(admin({ trainingId: 'T1', dryRun: false, operationId: id, subject: '★件名', body: '★本文' }));
  assert.equal(sent.sentCount, 2);
  assert.equal(recordOf(db, 'sendTrainingReminder').status, 'DONE');
  const again = gas.sendTrainingReminder_(admin({ trainingId: 'T1', dryRun: false, operationId: id, subject: '★件名', body: '★本文' }));
  assert.equal(again.alreadyApplied, true);
  assert.equal(deps.deliveries.length, 2);
  assertNoSecret(db, 'リマインダー');
});

// ── 8. メールの書式（T_メールテンプレート）────────────────────────────────────────
test('メールの書式: 新規は操作ID が必須。行と操作記録を 1 回で書き、2 回目は 2 件にしない', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  assert.throws(() => gas.saveMailTemplate_(admin({ category: 'CREDENTIAL', name: '★書式', subject: '★件名', body: '★本文' })), /操作ID/);
  assertNothingWritten(db, '書式');
  const id = opId();
  const saved = gas.saveMailTemplate_(admin({ category: 'CREDENTIAL', name: '★書式', subject: '★件名', body: '★本文', operationId: id }));
  assertOneBatchUnderLock(db, deps, '書式の新規');
  const rows = rowsOf(db, 'T_メールテンプレート');
  assert.equal(rows.length, 1);
  const rec = recordOf(db, 'saveMailTemplate');
  assert.equal(rec.id, rows[0]['テンプレートID']);
  assert.equal(rec.created, true);
  assertNoSecret(db, '書式');
  assert.equal(saved.id, rows[0]['テンプレートID']);
  assert.equal(saved.subject, '★件名');
  const again = gas.saveMailTemplate_(admin({ category: 'CREDENTIAL', name: '★書式', subject: '★件名', body: '★本文', operationId: id }));
  assert.equal(again.alreadyApplied, true);
  assert.equal(again.id, saved.id);
  assert.equal(rowsOf(db, 'T_メールテンプレート').length, 1);
});

test('メールの書式: 変更は差分セルだけを 1 回で（記録なし）・削除は操作ID 必須で記録つき', () => {
  const db = newDb({ templates: [templateRow()] });
  const { gas, deps } = load(db);
  gas.saveMailTemplate_(admin({ id: 'MT1', category: 'CREDENTIAL', name: '★書式', subject: '★件名2', body: '★本文' }));
  assert.equal(db.batchCalls, 1);
  assert.equal(db.directWrites.count, 0);
  assert.deepEqual(updatedHeaders(db, deps, 'T_メールテンプレート').sort(), ['件名', '更新日時'].sort());
  assert.equal(opRows(db).length, 0);
  assert.throws(() => gas.deleteMailTemplate_(admin({ id: 'MT1' })), /操作ID/);
  const id = opId();
  const del = gas.deleteMailTemplate_(admin({ id: 'MT1', operationId: id }));
  assert.equal(del.deletedId, 'MT1');
  assert.equal(rowsOf(db, 'T_メールテンプレート')[0]['削除フラグ'], true);
  assert.deepEqual(recordOf(db, 'deleteMailTemplate'), { deletedId: 'MT1' });
  const again = gas.deleteMailTemplate_(admin({ id: 'MT1', operationId: id }));
  assert.equal(again.alreadyApplied, true, '2 回目は「見つかりません」で断らず前の結果');
});

test('認証情報メールの書式: 自分の action 名で記録し、操作ID と管理者を渡す', () => {
  const db = newDb();
  const { gas } = load(db);
  gas.saveCredentialEmailTemplate_(admin({ name: '★書式', subject: '★件名', body: '★本文', operationId: opId() }));
  assert.equal(recordOf(db, 'saveCredentialEmailTemplate').created, true);
  assert.equal(rowsOf(db, 'T_メールテンプレート')[0]['カテゴリ'], 'CREDENTIAL');
  const db2 = newDb({ templates: [templateRow()] });
  const l2 = load(db2);
  l2.gas.deleteCredentialEmailTemplate_(admin({ id: 'MT1', operationId: opId() }));
  assert.equal(recordOf(db2, 'deleteCredentialEmailTemplate').deletedId, 'MT1');
});

// ── 9. 一括メールの書式（T_システム設定 の JSON）─────────────────────────────────
const BULK_KEY = 'BULK_MAIL_TEMPLATES';
const bulkSettings = () => [settingRow('MAIL_DELIVERY_STATE', 'LIVE'), settingRow(BULK_KEY, JSON.stringify([{ id: 'B1', name: '★書式', subject: '★件名', body: '★本文', savedAt: '2026-10-01T00:00:00.000Z' }])), settingRow('OTHER', 'x')];
const bulkTemplates = (db: any) => JSON.parse(String(rowsOf(db, 'T_システム設定').find((r) => r['設定キー'] === BULK_KEY)!['設定値']));

test('一括メールの書式: 新規は操作ID が必須。設定の 1 行と操作記録を 1 回で書き、ほかの設定の行を書き戻さない', () => {
  const db = newDb({ settings: bulkSettings() });
  const { gas, deps } = load(db);
  assert.throws(() => gas.saveBulkMailTemplate_(admin({ name: '★新しい書式', subject: '★件名', body: '★本文' })), /操作ID/);
  assertNothingWritten(db, '一括の書式');
  const id = opId();
  const saved = gas.saveBulkMailTemplate_(admin({ name: '★新しい書式', subject: '★件名', body: '★本文', operationId: id }));
  assertOneBatchUnderLock(db, deps, '一括の書式の新規');
  const settingsId = db.sheets['T_システム設定'].getSheetId();
  const touchedRows = new Set(deps.requests.flat().filter((r: any) => r.updateCells && r.updateCells.start.sheetId === settingsId).map((r: any) => r.updateCells.start.rowIndex));
  assert.deepEqual([...touchedRows], [2], '書くのは BULK_MAIL_TEMPLATES の行だけ');
  assert.equal(bulkTemplates(db).length, 2);
  const rec = recordOf(db, 'saveBulkMailTemplate');
  assert.equal(rec.id, saved.id);
  assertNoSecret(db, '一括の書式');
  const inval = deps.events.filter((e: Ev) => e.kind === 'invalidateSettings');
  assert.ok(inval.length === 1 && !inval[0].lockHeld && inval[0].batchCalls === 1, '設定のキャッシュは書けた後・鍵の外で捨てる');
  const again = gas.saveBulkMailTemplate_(admin({ name: '★新しい書式', subject: '★件名', body: '★本文', operationId: id }));
  assert.equal(again.alreadyApplied, true);
  assert.equal(bulkTemplates(db).length, 2, '2 回目は足さない');
});

test('一括メールの書式: 変更は記録なしの 1 回・削除は操作ID 必須で記録つき', () => {
  const db = newDb({ settings: bulkSettings() });
  const { gas } = load(db);
  gas.saveBulkMailTemplate_(admin({ id: 'B1', name: '★書式', subject: '★件名2', body: '★本文' }));
  assert.equal(db.batchCalls, 1);
  assert.equal(db.directWrites.count, 0);
  assert.equal(opRows(db).length, 0);
  assert.equal(bulkTemplates(db)[0].subject, '★件名2');
  assert.throws(() => gas.deleteBulkMailTemplate_(admin({ id: 'B1' })), /操作ID/);
  const id = opId();
  gas.deleteBulkMailTemplate_(admin({ id: 'B1', operationId: id }));
  assert.equal(bulkTemplates(db).length, 0);
  assert.deepEqual(recordOf(db, 'deleteBulkMailTemplate'), { deletedId: 'B1' });
  const again = gas.deleteBulkMailTemplate_(admin({ id: 'B1', operationId: id }));
  assert.equal(again.alreadyApplied, true);
});

// ── 10. 配線（画面）──────────────────────────────────────────────────────────
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
// GasApiClient（本番の実装）の中の async メソッドの本文（次のメソッドの手前まで）
function methodBody(src: string, name: string): string {
  const cls = src.indexOf('class GasApiClient');
  assert.notEqual(cls, -1, 'GasApiClient が見つからない');
  const re = new RegExp(`\\n  async ${name}\\(`);
  const m = re.exec(src.slice(cls));
  assert.ok(m, `${name} が api.ts の GasApiClient に見つからない`);
  const rest = src.slice(cls + m.index + 1);
  const next = rest.slice(1).search(/\n  (?:async |private |public )?[A-Za-z]+[(<]/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

test('配線: api.ts は操作ID を当てた action を操作ID つきで送り、通信が失敗したときだけ照会する', () => {
  const api = read('src/services/api.ts');
  for (const m of ['saveTraining', 'softDeleteTraining', 'restoreTraining', 'sendTrainingMail', 'sendBulkMemberMail',
    'saveMailTemplate', 'deleteMailTemplate', 'saveBulkMailTemplate', 'deleteBulkMailTemplate', 'saveCredentialEmailTemplate', 'deleteCredentialEmailTemplate']) {
    const body = methodBody(api, m);
    assert.ok(/submitAdminRecordedWrite|submitAdminCreate|saveTemplateVia|submitMailSend/.test(body), `${m}: 操作ID をつけて送っていない`);
  }
  // 共通の送り口は操作ID をつけ、通信の失敗のときだけ getOperationResult で照会する
  for (const helper of ['submitAdminRecordedWrite', 'submitAdminCreate', 'submitMailSend']) {
    const start = api.indexOf(`private async ${helper}<`);
    assert.notEqual(start, -1, `${helper} が無い`);
    const body = api.slice(start, api.indexOf('\n  }\n', start));
    assert.ok(body.includes('submitWithOutcomeCheck') && body.includes("'getOperationResult'") && body.includes('operationId'), `${helper}: 操作ID・照会がない`);
  }
  const tpl = api.slice(api.indexOf('private async saveTemplateVia('));
  assert.ok(tpl.slice(0, tpl.indexOf('\n  }\n')).includes('submitAdminCreate'), 'saveTemplateVia: 新規を操作ID つきで送っていない');
});

test('配線: 画面は送信中を同期の印（useSubmitGuard）で止める', () => {
  for (const p of ['src/components/TrainingManagement.tsx', 'src/components/TrainingMailSender.tsx', 'src/components/BulkMailSender.tsx', 'src/components/MailTemplateManager.tsx']) {
    const src = read(p);
    assert.ok(src.includes('useSubmitGuard'), `${p}: useSubmitGuard を使っていない`);
  }
  for (const p of ['src/components/TrainingMailSender.tsx', 'src/components/BulkMailSender.tsx']) {
    assert.ok(read(p).includes('retryKeys'), `${p}: 送れなかった宛先だけを選び直せない`);
  }
});
