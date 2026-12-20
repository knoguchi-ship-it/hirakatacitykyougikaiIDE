/**
 * 2026-12-20 振込口座と活動報告・経費請求の書き込みを、全機能共通の原則（TRD §3.3 W1〜W8）に合わせる
 * （docs/340 §10・データ・IF §15.7）。
 *
 * 1. 10 本とも操作ID が必須。本体の行と操作記録を、鍵の中で 1 回の一括書き込みで書く（W2・W3）
 * 2. 一括書き込みが拒否されたら何も変わらない（行も記録も残らない・キャッシュも消さない）
 * 3. 同じ操作ID の 2 回目は書かず、行・ファイル・キャッシュの消去を 2 回にしない（W3）
 * 4. キャッシュの消去・Drive の公開設定・ゴミ箱への移動は、書けた後で鍵の外（W5）
 * 5. 操作記録に口座番号・名義・金額・内容・却下理由・ファイル名・URL を入れない（データ・IF §15.4・§15.7）
 * 6. 添付のアップロードは、失敗しても行を残さず、残るのは高々非公開のファイル（片付けるか知らせる・docs/340 §10.3）
 * 7. 列が欠けている・同じ請求ID が 2 行なら 1 セルも書かずに止めて知らせる（W1・W6）。1 リクエストで同じ表を 2 回全件読まない（W8）
 * 8. 配線: 画面は操作ID をつけて送り、送信中は止める（W3・W4）
 *
 * gas-src の実関数を取り出して、偽のスプレッドシート・偽の Sheets API（全部反映か、何も反映しないか）・偽の Drive で動かす。
 * ミラー実装にしない（AGENTS L3.1）。配線（画面・生成物）だけ文字列で確かめる。
 * GAS_SOURCE_ROOT を渡すと、そのディレクトリの gas-src で動かす（直す前のコードで落ちることの確認用）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGasSource } from './lib/gas-source.mjs';
import { fakeDb, applyBatch, rowsOf } from './lib/fake-sheet-tx.mts';
import { createOperationIdsByAction } from '../src/shared/operationOutcome.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_ROOT = process.env.GAS_SOURCE_ROOT || ROOT;
const source = readGasSource(SRC_ROOT);
const claimsFile = fs.readFileSync(path.join(SRC_ROOT, 'gas-src/70_officers_claims.gs'), 'utf8');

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
  return start < 0 ? '' : blockAt(source, start, head);
};

// 70_officers_claims.gs の関数と定数はすべて取り出す（直す前のコードでも、直した後の補助関数でも同じ検査を回すため）
const CLAIM_FUNCS = [...claimsFile.matchAll(/^function (\w+)\(/gm)].map((m) => m[1]);
const CLAIM_VARS = [...claimsFile.matchAll(/^var \w+ = [^\n]*;/gm)].map((m) => m[0]);
const COMMON_FUNCS = ['normalizeOperationId_', 'findOperationRecord_', 'operationRecordResult_', 'txRecordOperation_',
  'confirmRecordAppliedViaApi_', 'runRecordedOperation_', 'operationActorOf_', 'commitUnrecordedWrite_',
  'createSheetWriteTx_', 'txHeaders_', 'txUpdateRow_', 'txAppend_', 'isPlainDateString_', 'isPlainNumberString_',
  'dateStringToSheetSerial_', 'sheetsApiUserEnteredCell_', 'txBuildRequests_', 'txCommit_', 'rehearsalCellKey_',
  'findRowByColumnValue_', 'rowsFromValues_', 'toBoolean_'];

const schemaEnv = `var テーブル定義 = {};
  ${['T_役員', 'T_振込口座', 'T_請求', 'T_操作記録'].map((t) => block(source, `テーブル定義['${t}'] = `)).join(';\n')};`;
const SCHEMA = new Function(`${schemaEnv}; return テーブル定義;`)() as Record<string, string[]>;
const OFFICER_H = SCHEMA['T_役員'];
const BANK_H = SCHEMA['T_振込口座'];
const CLAIM_H = SCHEMA['T_請求'];
const OP_H = SCHEMA['T_操作記録'];
const ORG_H = ['組織コード', '組織名', '有効フラグ', '全役員表示フラグ', '削除フラグ'];
const CAT_H = ['業務分類コード', '組織コード', '業務分類名', '単価', '有効フラグ', '削除フラグ'];

const ADMIN = 'admin@example.invalid';
const FOLDER = 'FOLDER-CLAIM';

let seq = 0;
const opId = () => `5a1c9e2f-2222-4333-8444-${String(++seq).padStart(12, '0')}`;

function toRow(headers: string[], obj: Record<string, unknown>): unknown[] {
  return headers.map((h) => (obj[h] === undefined ? '' : obj[h]));
}
const officerRow = (over: Record<string, unknown> = {}) => toRow(OFFICER_H, {
  役員ID: 'O1', 会員ID: 'M1', 職員ID: '', 役職コード: 'DIRECTOR', 組織コード: 'HQ', 就任日: '2026-04-01', 退任日: '', 削除フラグ: false, ...over,
});
const BANK_SECRET = { 金融機関名: '★みらい銀行', 金融機関コード: '0005', 支店名: '★本店', 支店コード: '012', 口座番号: '0123456', 口座名義カナ: 'ヒラカタ ハナコ', 備考: '★給与口座' };
const bankRow = (over: Record<string, unknown> = {}) => toRow(BANK_H, {
  口座ID: 'A1', 会員ID: 'M1', 職員ID: '', ...BANK_SECRET, 口座種別: '普通', 削除フラグ: false, 作成日時: '2026-04-01T00:00:00.000Z', 更新日時: '2026-04-01T00:00:00.000Z', ...over,
});
const claimRow = (over: Record<string, unknown> = {}) => toRow(CLAIM_H, {
  請求ID: 'C1', 会員ID: 'M1', 職員ID: '', 役職コード: '', 組織コード: 'HQ', 種別コード: '', 請求種別: 'EXPENSE_CLAIM', 業務分類コード: '',
  単価: 3000, 数量: 1, 請求金額: 3000, 活動日: '2026-12-01', 活動内容: '★会議資料の印刷代', 添付ファイルURL: '',
  請求状態: '申請中', 却下理由: '', 承認者メール: '', 承認日時: '', 削除フラグ: false, 作成日時: '2026-12-01T00:00:00.000Z', 更新日時: '2026-12-01T00:00:00.000Z',
  ...over,
});

type Opts = { claimHeaders?: string[]; bankHeaders?: string[] };
function newDb(tables: { officers?: unknown[][]; banks?: unknown[][]; claims?: unknown[][] } = {}, opts: Opts = {}) {
  const db = fakeDb({
    T_役員: [OFFICER_H, ...(tables.officers || [officerRow()])],
    T_振込口座: [opts.bankHeaders || BANK_H, ...(tables.banks || [])],
    T_請求: [opts.claimHeaders || CLAIM_H, ...(tables.claims || [])],
    T_操作記録: [OP_H],
    M_組織マスタ: [ORG_H, ['HQ', '★本部', true, false, false], ['ALL', '★全体', true, true, false]],
    M_業務分類: [CAT_H, ['CAT1', 'HQ', '★会議出席', 2000, true, false]],
    M_役職マスタ: [['役職コード', '役職名', '有効フラグ', '削除フラグ'], ['DIRECTOR', '★理事', true, false]],
  });
  // 全件読みの回数（W8）: 見出しの下から最後の行まで読んだら 1 回
  const fullReads: Record<string, number> = {};
  for (const name of Object.keys(db.sheets)) {
    fullReads[name] = 0;
    const sheet = db.sheets[name];
    const orig = sheet.getRange;
    sheet.getRange = (r: number, c: number, nr = 1, nc = 1) => {
      const rng = orig(r, c, nr, nc);
      const get = rng.getValues;
      rng.getValues = () => {
        const len = sheet.values.length;
        if (len > 1 && r <= 2 && r - 1 + nr >= len && !(r === 1 && nr === 1)) fullReads[name] += 1;
        return get();
      };
      return rng;
    };
  }
  return Object.assign(db, { fullReads });
}

type Event = { kind: string; lockHeld: boolean; batchCalls: number; fileId?: string };
function load(db: ReturnType<typeof newDb>, boundary: 'member' | 'admin') {
  const deps: any = {
    db, rowsOf, events: [] as Event[], anomalies: [] as Array<Record<string, string>>,
    lock: { held: false, acquired: 0 }, batchLockStates: [] as boolean[],
    batch: (requests: any[]) => { deps.batchLockStates.push(deps.lock.held); return applyBatch(db, requests); },
    files: {} as Record<string, any>, fileSeq: 0, uuid: 0, folderId: FOLDER,
  };
  const event = (kind: string, fileId?: string) => deps.events.push({ kind, lockHeld: deps.lock.held, batchCalls: db.batchCalls, fileId });
  deps.event = event;
  deps.makeFile = (blob: any, parent: string) => {
    deps.fileSeq += 1;
    const id = `FILE-${deps.fileSeq}`;
    const f: any = {
      id, name: blob.name, mime: blob.mime, sharing: 'PRIVATE', trashed: false, parents: [parent],
      getId: () => id, getName: () => f.name, getUrl: () => `https://drive.example.invalid/file/${id}`, getMimeType: () => f.mime,
      setSharing: (access: string) => { f.sharing = access; event('share', id); },
      setTrashed: (v: boolean) => { f.trashed = v; event('trash', id); },
      isTrashed: () => f.trashed,
      getParents: () => { let i = 0; return { hasNext: () => i < f.parents.length, next: () => ({ getId: () => f.parents[i++] }) }; },
    };
    deps.files[id] = f;
    event('createFile', id);
    return f;
  };
  const env = `
    var deps = arguments[0];
    var APP_SECURITY_BOUNDARY = '${boundary}';
    var LOCK_WAIT_TIMEOUT_MS = 10000;
    ${block(source, 'var TEXT_FORMAT_COLUMNS_ = ')};
    ${schemaEnv}
    var マスタ定義 = { 'M_役職マスタ': ['役職コード', '役職名', '有効フラグ', '削除フラグ'] };
    var SpreadsheetApp = { flush: function() {} };
    var ScriptApp = { getOAuthToken: function() { return 'token'; } };
    var Session = { getActiveUser: function() { return { getEmail: function() { return '${ADMIN.toUpperCase()}'; } }; } };
    var Utilities = {
      getUuid: function() { deps.uuid += 1; return 'UUID-' + deps.uuid; },
      base64Decode: function(s) { return Array.from(Buffer.from(String(s), 'base64')); },
      newBlob: function(bytes, mime, name) { return { bytes: bytes, mime: mime, name: name }; },
      formatDate: function(d, tz, fmt) { if (tz !== 'Asia/Tokyo' || fmt !== 'yyyy-MM-dd') throw new Error('formatDate ' + tz + ' ' + fmt); return new Date(d.getTime() + 9 * 3600000).toISOString().slice(0, 10); },
    };
    var Logger = { log: function() {} };
    var console = { log: function() {}, warn: function() {}, error: function() {} };
    var LockService = { getScriptLock: function() { return {
      waitLock: function() { deps.lock.held = true; deps.lock.acquired += 1; },
      tryLock: function() { deps.lock.held = true; deps.lock.acquired += 1; return true; },
      releaseLock: function() { deps.lock.held = false; },
    }; } };
    var PropertiesService = { getScriptProperties: function() { return { setProperty: function() {}, getProperty: function() { return ''; } }; } };
    var DriveApp = {
      Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK', PRIVATE: 'PRIVATE' },
      Permission: { VIEW: 'VIEW', NONE: 'NONE' },
      getFolderById: function(id) {
        if (id !== deps.folderId) throw new Error('no folder');
        return { getId: function() { return id; }, createFile: function(blob) { return deps.makeFile(blob, id); } };
      },
      getFileById: function(id) { if (!deps.files[id]) throw new Error('no file'); return deps.files[id]; },
      getRootFolder: function() { throw new Error('フォルダを新しく作らない'); },
    };
    var UrlFetchApp = { fetch: function() {
      var s = deps.db.sheets['T_操作記録'];
      var v = s ? s.values.map(function(r) { return [r[0]]; }) : [];
      return { getResponseCode: function() { return 200; }, getContentText: function() { return JSON.stringify({ values: v }); } };
    } };
    function getOrCreateDatabase_() { return deps.db; }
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
      deps.db.directWrites.count += 1;
    }
    function getSystemSettingValue_(ss, key) { return key === 'CLAIM_ATTACHMENT_FOLDER_ID' ? deps.folderId : ''; }
    function batchUpsertSystemSettings_() {}
    function assertFolderNotInPublicDrive_() {}
    function clearAllDataCache_() { deps.event('clearCache'); }
    function notifyMembershipChatSafely_(ss, eventType, context) {
      if (eventType === 'ANOMALY') deps.anomalies.push(context);
      return { skipped: true };
    }
    ${fnOpt('isKnownMasterCode_')}
  `;
  const names = [...new Set([...CLAIM_FUNCS, ...COMMON_FUNCS])].filter((n) => n !== 'isKnownMasterCode_');
  const body = env
    + (source.match(/^var OPERATION_RECORD_TABLE_ = .*;$/m) || [''])[0] + '\n'
    + CLAIM_VARS.join('\n') + '\n'
    + names.map(fnOpt).join('\n')
    + `\nreturn { ${names.map((n) => `${n}: typeof ${n} === 'function' ? ${n} : undefined`).join(', ')} };`;
  return { gas: new Function(body)(deps) as Record<string, (...a: any[]) => any>, deps };
}

const member = (over: Record<string, unknown> = {}) => ({
  memberId: 'M1', staffId: '', __memberSession: { memberId: 'M1', staffId: '', loginId: 'M1' }, ...over,
});
const admin = (over: Record<string, unknown> = {}) => ({ __adminSession: { loginId: ADMIN }, ...over });
const bankInput = { bankName: BANK_SECRET.金融機関名, bankCode: BANK_SECRET.金融機関コード, branchName: BANK_SECRET.支店名, branchCode: BANK_SECRET.支店コード,
  accountType: '普通', accountNumber: BANK_SECRET.口座番号, accountHolderKana: BANK_SECRET.口座名義カナ, note: BANK_SECRET.備考 };
const activityClaim = { claimType: 'ACTIVITY_REPORT', organizationCode: 'HQ', workCategoryCode: 'CAT1', activityDate: '2026-12-01' };
const opRows = (db: any) => rowsOf(db, 'T_操作記録');
const claimRows = (db: any) => rowsOf(db, 'T_請求');
const bankRows = (db: any) => rowsOf(db, 'T_振込口座');

function assertNothingWritten(db: any, label: string) {
  assert.equal(db.batchCalls, 0, `${label}: 一括書き込みは呼ばない`);
  assert.equal(db.directWrites.count, 0, `${label}: その場の書き込みも 0`);
  assert.equal(opRows(db).length, 0, `${label}: 操作記録も書かない`);
}
// 1 回の一括書き込みで、鍵の中で書き、その場の書き込みは 0
function assertOneBatchUnderLock(db: any, deps: any, label: string) {
  assert.equal(db.batchCalls, 1, `${label}: 一括書き込みは 1 回`);
  assert.equal(db.directWrites.count, 0, `${label}: その場の setValues は 0`);
  assert.deepEqual(deps.batchLockStates, [true], `${label}: 一括書き込みは鍵の中`);
  assert.equal(deps.lock.held, false, `${label}: 鍵は手放した`);
}
function recordOf(db: any, actionName: string) {
  const rec = opRows(db);
  assert.equal(rec.length, 1, `${actionName}: 操作記録は 1 行`);
  assert.equal(rec[0]['action'], actionName);
  return JSON.parse(String(rec[0]['結果JSON']));
}
const SENSITIVE = [...Object.values(BANK_SECRET), '3000', '★会議資料の印刷代', '★会議出席', '★却下の理由です', '★領収書.pdf', 'drive.example.invalid'];
function assertNoSensitive(db: any, label: string) {
  const text = JSON.stringify(opRows(db));
  for (const s of SENSITIVE) assert.ok(!text.includes(String(s)), `${label}: 操作記録に「${s}」が入っている`);
}

// ── 0. 操作ID が無いときは 10 本とも受け付けない ──────────────────────────────
test('10 本とも、操作ID が無い・形が違うときは受け付けず、何も書かない（fail-closed・データ・IF §15.2）', () => {
  const runs: Array<[string, 'member' | 'admin', (g: any, extra: Record<string, unknown>) => unknown]> = [
    ['saveMyBankAccount', 'member', (g, x) => g.saveMemberBankAccount_(member({ ...bankInput, ...x }))],
    ['saveAdminBankAccount', 'admin', (g, x) => g.saveBankAccount_(admin({ memberId: 'M1', ...bankInput, ...x }))],
    ['deleteAdminBankAccount', 'admin', (g, x) => g.deleteBankAccount_(admin({ memberId: 'M1', ...x }))],
    ['submitClaim', 'member', (g, x) => g.saveClaim_(member({ ...activityClaim, ...x }))],
    ['deleteMyClaim', 'member', (g, x) => g.deleteMyClaim_(member({ claimId: 'C1', ...x }))],
    ['approveClaim', 'admin', (g, x) => g.approveClaim_(admin({ claimId: 'C1', ...x }))],
    ['rejectClaim', 'admin', (g, x) => g.rejectClaim_(admin({ claimId: 'C1', reason: '★却下の理由です', ...x }))],
    ['adminDeleteClaim', 'admin', (g, x) => g.adminDeleteClaim_(admin({ claimId: 'C1', ...x }))],
    ['uploadClaimAttachment', 'member', (g, x) => g.uploadClaimAttachment_(member({ claimId: 'C1', base64: 'QUJD', filename: '★領収書.pdf', mimeType: 'application/pdf', ...x }))],
    ['removeClaimAttachment', 'member', (g, x) => g.removeClaimAttachment_(member({ claimId: 'C1', fileId: 'FILE-X', ...x }))],
  ];
  for (const [label, boundary, run] of runs) {
    for (const bad of [undefined, 'short']) {
      const db = newDb({ banks: [bankRow()], claims: [claimRow({ 添付ファイルURL: JSON.stringify([{ fileId: 'FILE-X', name: 'a' }]) })] });
      const { gas, deps } = load(db, boundary);
      assert.throws(() => run(gas, { operationId: bad }), /操作ID/, `${label} ${String(bad)}`);
      assertNothingWritten(db, label);
      assert.equal(Object.keys(deps.files).length, 0, `${label}: ファイルも作らない`);
      assert.equal(deps.events.filter((e: Event) => e.kind === 'trash').length, 0, `${label}: ゴミ箱へも移さない`);
    }
  }
});

// ── 1. 振込口座 ─────────────────────────────────────────────────────────────
test('口座の登録（会員）: 口座の行と操作記録を鍵の中の 1 回で書き、0 始まりは文字列のまま・記録に口座の値を入れない（W2・W3）', () => {
  const db = newDb();
  const { gas, deps } = load(db, 'member');
  const id = opId();
  const out = gas.saveMemberBankAccount_(member({ ...bankInput, operationId: id }));
  assertOneBatchUnderLock(db, deps, '登録');
  const rows = bankRows(db);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0]['金融機関コード'], rows[0]['支店コード'], rows[0]['口座番号']], ['0005', '012', '0123456']);
  assert.equal(rows[0]['会員ID'], 'M1');
  assert.equal(rows[0]['口座名義カナ'], BANK_SECRET.口座名義カナ);
  const summary = recordOf(db, 'saveMyBankAccount');
  assert.deepEqual(summary, { accountId: rows[0]['口座ID'], created: true });
  assert.equal(opRows(db)[0]['実行者'], 'M:M1');
  assert.equal(opRows(db)[0]['境界'], 'member');
  assertNoSensitive(db, '口座の登録');
  assert.equal(out.operationId, id);
  assert.equal(out.alreadyApplied, false);
  assert.equal(out.accountId, rows[0]['口座ID']);
});

test('口座の登録（会員）: 同じ操作ID の 2 回目は書かず、口座を 2 行にしない（W3）', () => {
  const db = newDb();
  const { gas } = load(db, 'member');
  const id = opId();
  const first = gas.saveMemberBankAccount_(member({ ...bankInput, operationId: id }));
  const again = gas.saveMemberBankAccount_(member({ ...bankInput, operationId: id }));
  assert.equal(bankRows(db).length, 1, '口座は 1 行だけ');
  assert.equal(db.batchCalls, 1);
  assert.equal(again.alreadyApplied, true);
  assert.equal(again.accountId, first.accountId);
});

test('口座の変更（会員）: 既存の行の変わったセルだけを書き、行を足さない', () => {
  const db = newDb({ banks: [bankRow()] });
  const { gas, deps } = load(db, 'member');
  gas.saveMemberBankAccount_(member({ ...bankInput, accountNumber: '7654321', operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '変更');
  const rows = bankRows(db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]['口座番号'], '7654321');
  assert.equal(rows[0]['口座ID'], 'A1');
  assert.equal(rows[0]['作成日時'], '2026-04-01T00:00:00.000Z', '作成日時は書き戻さない');
  assert.deepEqual(recordOf(db, 'saveMyBankAccount'), { accountId: 'A1', created: false });
  assertNoSensitive(db, '口座の変更');
});

test('口座: 一括書き込みが拒否されたら「データは変わっていません」で止め、行も記録も残さない', () => {
  const db = newDb({ banks: [bankRow()] });
  (db as any).batchMode = 'reject';
  const { gas, deps } = load(db, 'member');
  assert.throws(() => gas.saveMemberBankAccount_(member({ ...bankInput, accountNumber: '7654321', operationId: opId() })), /データは変わっていません/);
  assert.equal(bankRows(db)[0]['口座番号'], '0123456');
  assert.equal(opRows(db).length, 0);
  assert.equal(deps.lock.held, false);
});

test('口座: 役員でない・形の違う値・列が欠けた表は書かずに止める（W1）', () => {
  {
    const db = newDb({ officers: [officerRow({ 退任日: '2026-05-01' })] });
    const { gas } = load(db, 'member');
    assert.throws(() => gas.saveMemberBankAccount_(member({ ...bankInput, operationId: opId() })), /役員のみ/);
    assertNothingWritten(db, '役員でない');
  }
  for (const [over, re] of [[{ bankCode: '5' }, /金融機関コードは4桁/], [{ branchCode: '12a' }, /支店コードは3桁/], [{ accountNumber: '12345678' }, /口座番号は1〜7桁/]] as const) {
    const db = newDb();
    const { gas } = load(db, 'admin');
    assert.throws(() => gas.saveBankAccount_(admin({ staffId: 'S1', ...bankInput, ...over, operationId: opId() })), re);
    assertNothingWritten(db, String(re));
  }
  {
    const db = newDb({}, { bankHeaders: BANK_H.filter((h) => h !== '口座名義カナ') });
    const { gas, deps } = load(db, 'member');
    assert.throws(() => gas.saveMemberBankAccount_(member({ ...bankInput, operationId: opId() })), /口座名義カナ/);
    assertNothingWritten(db, '列の欠け');
    assert.equal(deps.anomalies.length, 1, '列の欠けは要確認通知に出す');
    assert.ok(!JSON.stringify(deps.anomalies).includes('0123456'), '通知に口座番号を入れない');
  }
});

test('口座（管理）: 職員の役員の口座を登録・削除し、同じ操作ID の削除の 2 回目は書かない', () => {
  const db = newDb({ banks: [bankRow({ 口座ID: 'A9', 会員ID: '', 職員ID: 'S1' })] });
  const { gas, deps } = load(db, 'admin');
  const out = gas.saveBankAccount_(admin({ memberId: 'B1', staffId: 'S1', ...bankInput, operationId: opId() }));
  assert.equal(out.accountId, 'A9');
  assert.equal(out.created, false);
  assert.equal(opRows(db)[0]['実行者'], `A:${ADMIN}`);
  assert.equal(opRows(db)[0]['action'], 'saveAdminBankAccount');
  const del = opId();
  const d1 = gas.deleteBankAccount_(admin({ staffId: 'S1', operationId: del }));
  const d2 = gas.deleteBankAccount_(admin({ staffId: 'S1', operationId: del }));
  assert.equal(db.batchCalls, 2, '登録 1 回・削除 1 回');
  assert.equal(String(bankRows(db)[0]['削除フラグ']).toLowerCase(), 'true');
  assert.deepEqual({ deleted: d1.deleted, accountId: d1.accountId }, { deleted: true, accountId: 'A9' });
  assert.equal(d2.alreadyApplied, true);
  assert.equal(deps.lock.held, false);
  assertNoSensitive(db, '管理の口座');
  assert.throws(() => gas.deleteBankAccount_(admin({ staffId: 'S1', operationId: opId() })), /口座情報が見つかりません/);
  assert.equal(db.batchCalls, 2, '無い口座は書かない');
});

// ── 2. 請求の保存 ───────────────────────────────────────────────────────────
test('請求の提出: 請求の行と操作記録を鍵の中の 1 回で書き、キャッシュの消去は書けた後で鍵の外（W2・W5）', () => {
  const db = newDb();
  const { gas, deps } = load(db, 'member');
  const id = opId();
  const out = gas.saveClaim_(member({ ...activityClaim, operationId: id }));
  assertOneBatchUnderLock(db, deps, '提出');
  const rows = claimRows(db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]['請求状態'], '申請中');
  assert.equal(rows[0]['請求金額'], 2000, '活動報告の金額は業務分類の単価');
  assert.equal(rows[0]['会員ID'], 'M1');
  assert.deepEqual(recordOf(db, 'submitClaim'), { claimId: rows[0]['請求ID'], created: true });
  assertNoSensitive(db, '請求の提出');
  const cache = deps.events.filter((e: Event) => e.kind === 'clearCache');
  assert.equal(cache.length, 1);
  assert.equal(cache[0].lockHeld, false, 'キャッシュの消去は鍵の外');
  assert.equal(cache[0].batchCalls, 1, 'キャッシュの消去は書けた後');
  assert.equal(out.claimId, rows[0]['請求ID']);
  assert.equal(out.operationId, id);
});

test('請求の提出: 同じ操作ID の 2 回目は書かず、請求を 2 件にしない・キャッシュも消し直さない（W3）', () => {
  const db = newDb();
  const { gas, deps } = load(db, 'member');
  const id = opId();
  const first = gas.saveClaim_(member({ ...activityClaim, operationId: id }));
  const again = gas.saveClaim_(member({ ...activityClaim, operationId: id }));
  assert.equal(claimRows(db).length, 1, '請求は 1 件だけ');
  assert.equal(db.batchCalls, 1);
  assert.equal(again.alreadyApplied, true);
  assert.equal(again.claimId, first.claimId);
  assert.equal(deps.events.filter((e: Event) => e.kind === 'clearCache').length, 1);
});

test('請求の提出: 一括書き込みが拒否されたら行も記録も残らず、キャッシュも消さない', () => {
  const db = newDb();
  (db as any).batchMode = 'reject';
  const { gas, deps } = load(db, 'member');
  assert.throws(() => gas.saveClaim_(member({ ...activityClaim, operationId: opId() })), /データは変わっていません/);
  assert.equal(claimRows(db).length, 0);
  assert.equal(opRows(db).length, 0);
  assert.equal(deps.events.filter((e: Event) => e.kind === 'clearCache').length, 0);
});

test('経費請求の編集: 添付が請求のフォルダのファイルかを確かめ、変わったセルだけを書く', () => {
  const db = newDb({ claims: [claimRow()] });
  const { gas, deps } = load(db, 'member');
  const file = deps.makeFile({ name: '★領収書.pdf', mime: 'application/pdf' }, FOLDER);
  const stray = deps.makeFile({ name: 'x.pdf', mime: 'application/pdf' }, 'OTHER-FOLDER');
  deps.events.length = 0;
  const base = { claimId: 'C1', claimType: 'EXPENSE_CLAIM', organizationCode: 'HQ', amount: 4500, activityDate: '2026-12-01', activityDescription: '★会議資料の印刷代' };
  assert.throws(() => gas.saveClaim_(member({ ...base, attachmentsJson: [{ fileId: stray.id, name: 'x.pdf' }], operationId: opId() })), /添付ファイルが見つかりません/);
  assertNothingWritten(db, 'よそのファイル');
  const out = gas.saveClaim_(member({ ...base, attachmentsJson: [{ fileId: file.id, name: '★領収書.pdf' }], operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '編集');
  const row = claimRows(db)[0];
  assert.equal(row['請求金額'], 4500);
  assert.equal(JSON.parse(String(row['添付ファイルURL']))[0].fileId, file.id);
  assert.equal(row['作成日時'], '2026-12-01T00:00:00.000Z', '変えない列は書き戻さない');
  assert.deepEqual({ claimId: out.claimId, created: out.created }, { claimId: 'C1', created: false });
  assertNoSensitive(db, '編集');
});

test('請求の保存: 他人の請求・申請中でない請求・選べない活動部は書かずに止める（W1）', () => {
  const cases: Array<[unknown[][], Record<string, unknown>, RegExp]> = [
    [[claimRow({ 会員ID: 'M2' })], { claimId: 'C1' }, /他の会員/],
    [[claimRow({ 請求状態: '承認済み' })], { claimId: 'C1' }, /申請中以外/],
    [[claimRow()], { claimId: 'C9' }, /見つかりません/],
    [[], { organizationCode: 'XX' }, /選択できない活動部/],
  ];
  for (const [claims, over, re] of cases) {
    const db = newDb({ claims });
    const { gas } = load(db, 'member');
    assert.throws(() => gas.saveClaim_(member({ ...activityClaim, ...over, operationId: opId() })), re, String(re));
    assertNothingWritten(db, String(re));
  }
});

test('請求: 列が欠けた表・同じ請求ID が 2 行なら書かずに止め、要確認通知に出す（W1・W6）', () => {
  {
    const db = newDb({ claims: [claimRow()] }, { claimHeaders: CLAIM_H.filter((h) => h !== '承認者メール') });
    const { gas, deps } = load(db, 'admin');
    assert.throws(() => gas.approveClaim_(admin({ claimId: 'C1', operationId: opId() })), /承認者メール/);
    assertNothingWritten(db, '列の欠け');
    assert.equal(deps.anomalies.length, 1);
  }
  {
    const db = newDb({ claims: [claimRow(), claimRow()] });
    const { gas, deps } = load(db, 'member');
    assert.throws(() => gas.deleteMyClaim_(member({ claimId: 'C1', operationId: opId() })), /2 行/);
    assertNothingWritten(db, '同じ請求ID');
    assert.equal(deps.anomalies.length, 1);
  }
});

test('1 つのリクエストで T_役員・T_請求・T_振込口座 を 2 回以上全件読まない（W8）', () => {
  const runs: Array<[string, 'member' | 'admin', (g: any) => unknown]> = [
    ['提出', 'member', (g) => g.saveClaim_(member({ ...activityClaim, operationId: opId() }))],
    ['編集', 'member', (g) => g.saveClaim_(member({ ...activityClaim, claimId: 'C1', operationId: opId() }))],
    ['取下げ', 'member', (g) => g.deleteMyClaim_(member({ claimId: 'C1', operationId: opId() }))],
    ['承認', 'admin', (g) => g.approveClaim_(admin({ claimId: 'C1', operationId: opId() }))],
    ['口座', 'member', (g) => g.saveMemberBankAccount_(member({ ...bankInput, operationId: opId() }))],
    ['添付', 'member', (g) => g.uploadClaimAttachment_(member({ claimId: 'C1', base64: 'QUJD', filename: 'a.pdf', mimeType: 'application/pdf', operationId: opId() }))],
  ];
  for (const [label, boundary, run] of runs) {
    const db = newDb({ banks: [bankRow()], claims: [claimRow(), claimRow({ 請求ID: 'C2' })] });
    const { gas } = load(db, boundary);
    run(gas);
    for (const t of ['T_役員', 'T_請求', 'T_振込口座']) {
      assert.ok(db.fullReads[t] <= 1, `${label}: ${t} を ${db.fullReads[t]} 回読んだ`);
    }
  }
});

// ── 3. 取下げ・承認・却下・削除 ───────────────────────────────────────────────
test('取下げ（会員）: 削除フラグと操作記録を 1 回で書き、同じ操作ID の 2 回目は書かない', () => {
  const db = newDb({ claims: [claimRow(), claimRow({ 請求ID: 'C2' })] });
  const { gas, deps } = load(db, 'member');
  const id = opId();
  const out = gas.deleteMyClaim_(member({ claimId: 'C1', operationId: id }));
  assertOneBatchUnderLock(db, deps, '取下げ');
  assert.equal(String(claimRows(db)[0]['削除フラグ']).toLowerCase(), 'true');
  assert.equal(String(claimRows(db)[1]['削除フラグ']).toLowerCase(), 'false');
  assert.deepEqual(recordOf(db, 'deleteMyClaim'), { deleted: true, claimId: 'C1' });
  assert.equal(out.deleted, true);
  const again = gas.deleteMyClaim_(member({ claimId: 'C1', operationId: id }));
  assert.equal(again.alreadyApplied, true, '取下げ済みでも、同じ操作ID なら前の結果を返す');
  assert.equal(db.batchCalls, 1);
  assert.throws(() => gas.deleteMyClaim_(member({ claimId: 'C1', operationId: opId() })), /見つかりません/, '別の操作ID なら今どおり断る');
});

test('承認・却下・削除（管理）: 状態の差分セルと操作記録を 1 回で書き、記録に却下理由を入れない', () => {
  {
    const db = newDb({ claims: [claimRow()] });
    const { gas, deps } = load(db, 'admin');
    const id = opId();
    gas.approveClaim_(admin({ claimId: 'C1', operationId: id }));
    assertOneBatchUnderLock(db, deps, '承認');
    const row = claimRows(db)[0];
    assert.equal(row['請求状態'], '承認済み');
    assert.equal(row['承認者メール'], ADMIN, '承認者は小文字で残す（今どおり）');
    assert.deepEqual(recordOf(db, 'approveClaim'), { approved: true, claimId: 'C1' });
    assert.equal(gas.approveClaim_(admin({ claimId: 'C1', operationId: id })).alreadyApplied, true);
    assert.equal(db.batchCalls, 1);
    const cache = deps.events.filter((e: Event) => e.kind === 'clearCache');
    assert.equal(cache.length, 1);
    assert.equal(cache[0].lockHeld, false);
  }
  {
    const db = newDb({ claims: [claimRow()] });
    const { gas, deps } = load(db, 'admin');
    gas.rejectClaim_(admin({ claimId: 'C1', reason: '★却下の理由です', operationId: opId() }));
    assertOneBatchUnderLock(db, deps, '却下');
    assert.equal(claimRows(db)[0]['請求状態'], '却下');
    assert.equal(claimRows(db)[0]['却下理由'], '★却下の理由です');
    assert.deepEqual(recordOf(db, 'rejectClaim'), { rejected: true, claimId: 'C1' });
    assertNoSensitive(db, '却下');
  }
  {
    const db = newDb({ claims: [claimRow()] });
    const { gas, deps } = load(db, 'admin');
    gas.adminDeleteClaim_(admin({ claimId: 'C1', operationId: opId() }));
    assertOneBatchUnderLock(db, deps, '削除');
    assert.deepEqual(recordOf(db, 'adminDeleteClaim'), { deleted: true, claimId: 'C1' });
  }
  {
    const db = newDb({ claims: [claimRow({ 請求状態: '支払い済み' })] });
    const { gas } = load(db, 'admin');
    assert.throws(() => gas.approveClaim_(admin({ claimId: 'C1', operationId: opId() })), /支払い済み/);
    assert.throws(() => gas.rejectClaim_(admin({ claimId: 'C1', reason: '★却下の理由です', operationId: opId() })), /支払い済み/);
    assertNothingWritten(db, '支払い済み');
  }
  {
    const db = newDb({ claims: [claimRow()] });
    (db as any).batchMode = 'reject';
    const { gas, deps } = load(db, 'admin');
    assert.throws(() => gas.approveClaim_(admin({ claimId: 'C1', operationId: opId() })), /データは変わっていません/);
    assert.equal(claimRows(db)[0]['請求状態'], '申請中');
    assert.equal(deps.events.filter((e: Event) => e.kind === 'clearCache').length, 0);
  }
});

// ── 4. 添付 ────────────────────────────────────────────────────────────────
const uploadPayload = (over: Record<string, unknown> = {}) => member({ claimId: 'C1', base64: 'QUJD', filename: '★領収書.pdf', mimeType: 'application/pdf', ...over });

test('添付の追加: 請求の行の添付と操作記録を 1 回で書き、公開は書けた後で鍵の外・記録にファイル名と URL を入れない', () => {
  const db = newDb({ claims: [claimRow()] });
  const { gas, deps } = load(db, 'member');
  const id = opId();
  const out = gas.uploadClaimAttachment_(uploadPayload({ operationId: id }));
  assertOneBatchUnderLock(db, deps, '添付');
  const fileId = out.fileId;
  const f = deps.files[fileId];
  assert.ok(f, 'ファイルを作った');
  const created = deps.events.find((e: Event) => e.kind === 'createFile');
  assert.equal(created.batchCalls, 0, 'ファイルは書く前に作る（行に ID を書くため）');
  const share = deps.events.filter((e: Event) => e.kind === 'share');
  assert.equal(share.length, 1);
  assert.equal(share[0].batchCalls, 1, '公開は書けた後');
  assert.equal(share[0].lockHeld, false, '公開は鍵の外');
  assert.equal(f.sharing, 'ANYONE_WITH_LINK');
  const att = JSON.parse(String(claimRows(db)[0]['添付ファイルURL']));
  assert.equal(att.length, 1);
  assert.equal(att[0].fileId, fileId);
  assert.equal(att[0].name, '★領収書.pdf');
  const summary = recordOf(db, 'uploadClaimAttachment');
  assert.equal(summary.fileId, fileId);
  assert.equal(summary.claimId, 'C1');
  assertNoSensitive(db, '添付');
  assert.equal(out.name, '★領収書.pdf');
  assert.equal(out.url, f.getUrl());
  assert.equal(out.operationId, id);
});

test('添付の追加: 同じ操作ID の 2 回目はファイルを作らず、行も書かない（W3）', () => {
  const db = newDb({ claims: [claimRow()] });
  const { gas, deps } = load(db, 'member');
  const id = opId();
  const first = gas.uploadClaimAttachment_(uploadPayload({ operationId: id }));
  const again = gas.uploadClaimAttachment_(uploadPayload({ operationId: id }));
  assert.equal(Object.keys(deps.files).length, 1, 'ファイルは 1 つだけ');
  assert.equal(JSON.parse(String(claimRows(db)[0]['添付ファイルURL'])).length, 1, '請求の添付も 1 つだけ');
  assert.equal(db.batchCalls, 1);
  assert.equal(again.alreadyApplied, true);
  assert.equal(again.fileId, first.fileId);
  assert.equal(again.url, first.url);
});

test('添付の追加: 一括書き込みが拒否されたら、行は変わらず、作ったファイルはゴミ箱へ（公開もしない）', () => {
  const db = newDb({ claims: [claimRow()] });
  (db as any).batchMode = 'reject';
  const { gas, deps } = load(db, 'member');
  assert.throws(() => gas.uploadClaimAttachment_(uploadPayload({ operationId: opId() })), /データは変わっていません/);
  assert.equal(claimRows(db)[0]['添付ファイルURL'], '');
  assert.equal(opRows(db).length, 0);
  const files = Object.values(deps.files) as any[];
  assert.equal(files.length, 1);
  assert.equal(files[0].trashed, true, '指されないファイルを残さない');
  assert.equal(files[0].sharing, 'PRIVATE', '公開しない');
  assert.equal(deps.events.find((e: Event) => e.kind === 'trash').lockHeld, false, 'ゴミ箱へは鍵の外');
});

test('添付の追加: 結果が不明なときは、ファイルを消さず非公開のまま残し、操作ID とファイルID だけで知らせる', () => {
  const db = newDb({ claims: [claimRow()] });
  (db as any).batchMode = 'noResponse';
  const { gas, deps } = load(db, 'member');
  const id = opId();
  assert.throws(() => gas.uploadClaimAttachment_(uploadPayload({ operationId: id })), /結果を確認できませんでした/);
  const files = Object.values(deps.files) as any[];
  assert.equal(files.length, 1);
  assert.equal(files[0].trashed, false, '行が指しているかもしれないので消さない');
  assert.equal(files[0].sharing, 'PRIVATE');
  assert.equal(deps.anomalies.length, 1, '要確認通知で知らせる');
  const text = JSON.stringify(deps.anomalies);
  assert.ok(text.includes(id) && text.includes(files[0].id), '操作ID とファイルID');
  assert.ok(!text.includes('★領収書'), 'ファイル名を入れない');
});

test('添付の追加: 他人の請求・申請中でない請求・役員でないときはファイルを作らない（W1）', () => {
  const cases: Array<[Record<string, unknown>, unknown[][], unknown[][] | undefined, RegExp]> = [
    [{}, [claimRow({ 会員ID: 'M2' })], undefined, /他の会員/],
    [{}, [claimRow({ 請求状態: '却下' })], undefined, /申請中以外/],
    [{}, [claimRow()], [officerRow({ 削除フラグ: true })], /役員のみ/],
    [{ mimeType: 'text/plain' }, [claimRow()], undefined, /許可されていない/],
  ];
  for (const [over, claims, officers, re] of cases) {
    const db = newDb({ claims, officers });
    const { gas, deps } = load(db, 'member');
    assert.throws(() => gas.uploadClaimAttachment_(uploadPayload({ ...over, operationId: opId() })), re, String(re));
    assertNothingWritten(db, String(re));
    assert.equal(Object.keys(deps.files).length, 0, `${re}: ファイルを作らない`);
  }
});

test('添付の追加（請求の保存前）: 操作記録だけを 1 回で書き、書けた後に公開する', () => {
  const db = newDb();
  const { gas, deps } = load(db, 'member');
  const out = gas.uploadClaimAttachment_(uploadPayload({ claimId: '', operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '保存前の添付');
  assert.equal(claimRows(db).length, 0);
  assert.equal(recordOf(db, 'uploadClaimAttachment').fileId, out.fileId);
  assert.equal(deps.files[out.fileId].sharing, 'ANYONE_WITH_LINK');
});

test('添付の削除: 行から外して書けた後・鍵の外でゴミ箱へ。同じ操作ID の 2 回目は何もしない', () => {
  const db = newDb({ claims: [claimRow()] });
  const { gas, deps } = load(db, 'member');
  const f = deps.makeFile({ name: '★領収書.pdf', mime: 'application/pdf' }, FOLDER);
  const keep = deps.makeFile({ name: 'b.pdf', mime: 'application/pdf' }, FOLDER);
  db.sheets['T_請求'].values[1][CLAIM_H.indexOf('添付ファイルURL')] = JSON.stringify([{ fileId: f.id, name: '★領収書.pdf' }, { fileId: keep.id, name: 'b.pdf' }]);
  deps.events.length = 0;
  const id = opId();
  const out = gas.removeClaimAttachment_(member({ claimId: 'C1', fileId: f.id, operationId: id }));
  assertOneBatchUnderLock(db, deps, '削除');
  const att = JSON.parse(String(claimRows(db)[0]['添付ファイルURL']));
  assert.deepEqual(att.map((a: any) => a.fileId), [keep.id]);
  assert.deepEqual(recordOf(db, 'removeClaimAttachment'), { removed: true, fileId: f.id });
  const trash = deps.events.filter((e: Event) => e.kind === 'trash');
  assert.equal(trash.length, 1);
  assert.equal(trash[0].batchCalls, 1, 'ゴミ箱へは書けた後');
  assert.equal(trash[0].lockHeld, false, 'ゴミ箱へは鍵の外');
  assert.equal(f.trashed, true);
  assert.equal(keep.trashed, false);
  assert.equal(out.removed, true);
  const again = gas.removeClaimAttachment_(member({ claimId: 'C1', fileId: f.id, operationId: id }));
  assert.equal(again.alreadyApplied, true);
  assert.equal(db.batchCalls, 1);
  assert.equal(deps.events.filter((e: Event) => e.kind === 'trash').length, 1, '2 回目はゴミ箱へ移さない');
});

test('添付の削除: 一括書き込みが拒否されたら、行もファイルも変えない（以前は先にゴミ箱へ移していた）', () => {
  const db = newDb({ claims: [claimRow()] });
  const { gas, deps } = load(db, 'member');
  const f = deps.makeFile({ name: '★領収書.pdf', mime: 'application/pdf' }, FOLDER);
  const json = JSON.stringify([{ fileId: f.id, name: '★領収書.pdf' }]);
  db.sheets['T_請求'].values[1][CLAIM_H.indexOf('添付ファイルURL')] = json;
  (db as any).batchMode = 'reject';
  assert.throws(() => gas.removeClaimAttachment_(member({ claimId: 'C1', fileId: f.id, operationId: opId() })), /データは変わっていません/);
  assert.equal(claimRows(db)[0]['添付ファイルURL'], json);
  assert.equal(f.trashed, false, '行が指しているファイルを消さない');
  assert.throws(() => gas.removeClaimAttachment_(member({ claimId: 'C1', fileId: 'FILE-NOT-MINE', operationId: opId() })), /この請求の添付ファイルではありません/);
});

// ── 5. 画面の操作ID（送り直しで同じ ID・成功したら新しい ID） ──────────────────────
test('操作ID の入れ物: 成功するまで同じ ID を返し、成功したら次は新しい ID（データ・IF §15.2）', () => {
  let n = 0;
  const keeper = createOperationIdsByAction(() => `id-${++n}`);
  assert.equal(keeper.idFor('save'), 'id-1');
  assert.equal(keeper.idFor('save'), 'id-1', '押し直し（失敗・結果不明の後）は同じ ID');
  assert.equal(keeper.idFor('delete:C1'), 'id-2', '操作ごとに別の ID');
  keeper.done('save');
  assert.equal(keeper.idFor('save'), 'id-3', '成功した後は新しい ID');
  assert.equal(keeper.idFor('delete:C1'), 'id-2');
});

// ── 6. 配線（画面・生成物） ─────────────────────────────────────────────────
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('★配線: API は 10 本とも操作ID をつけて送り、通信の失敗では照会する（W3）', () => {
  const api = read('src/services/api.ts');
  for (const name of ['saveMyBankAccount', 'saveAdminBankAccount', 'deleteAdminBankAccount', 'submitClaim', 'deleteMyClaim',
    'uploadClaimAttachment', 'removeClaimAttachment', 'approveClaim', 'rejectClaim', 'adminDeleteClaim']) {
    const at = api.indexOf(`async ${name}(`);
    assert.notEqual(at, -1, name);
    const body = api.slice(at, api.indexOf('\n  }\n', at));
    assert.ok(body.includes('submitRecordedWrite') || body.includes('submitWithOutcomeCheck('), `${name} が操作ID をつけて送っていない`);
  }
});

test('★配線: 画面は送信中を同期的な印で止め、操作ID を送り直しでも保つ（useSubmitGuard・W4）', () => {
  for (const file of ['src/components/ClaimCard.tsx', 'src/components/OfficerStatusCard.tsx', 'src/components/ClaimManagementConsole.tsx', 'src/components/OfficerManagement.tsx']) {
    const src = read(file);
    assert.ok(src.includes('useSubmitGuard()'), `${file}: useSubmitGuard を使っていない`);
    assert.ok(src.includes('useRetainedOperationIds()'), `${file}: 操作ID を送り直しで保っていない`);
  }
  const claimCard = read('src/components/ClaimCard.tsx');
  assert.ok(claimCard.includes('<fieldset disabled={busy}'), '請求のフォームを送信中に止める');
  assert.ok(!claimCard.includes('setSaving(') && !claimCard.includes('setUploadingFile(') && !claimCard.includes('setDeletingClaimId('), '再描画頼みの判定が残っている');
  const bank = read('src/components/OfficerStatusCard.tsx');
  assert.ok(bank.includes('<fieldset disabled={busy}'), '口座のフォームを送信中に止める');
  assert.ok(!bank.includes('setSaving('), '再描画頼みの判定が残っている');
});

test('★配線: 会員・管理の生成物に新しい書き込みが入っている（build:gas:member / admin を流したか）', () => {
  for (const rel of ['gas/member/Code.gs', 'gas/admin/Code.gs']) {
    const code = read(rel);
    assert.ok(code.includes('function runOfficerMoneyWrite_('), `${rel} が古い`);
  }
  const memberCode = read('gas/member/Code.gs');
  const at = memberCode.indexOf('function uploadClaimAttachment_(');
  assert.notEqual(at, -1);
  assert.ok(memberCode.slice(at, at + 6000).includes('runOfficerMoneyWrite_('), '会員の生成物の添付が古い');
});

test('請求の読み出し: 活動日が日付の値でも yyyy-MM-dd（東京）で返す（2026-12-20 ステージングで前日の UTC の時刻が出た）', () => {
  const db = newDb();
  const { gas } = load(db, 'member');
  // 東京の 2026-12-19 0 時 = UTC の 2026-12-18 15 時。シートは日付の文字列を日付の値にして持つ
  const asDate = gas.normalizeClaimRecord_({ '請求ID': 'C1', '活動日': new Date('2026-12-18T15:00:00.000Z') });
  assert.equal(asDate['活動日'], '2026-12-19');
  const asText = gas.normalizeClaimRecord_({ '請求ID': 'C2', '活動日': '2026-12-19' });
  assert.equal(asText['活動日'], '2026-12-19', '文字列はそのまま');
});

