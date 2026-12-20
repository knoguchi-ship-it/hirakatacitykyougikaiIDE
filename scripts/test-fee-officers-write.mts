/**
 * 2026-12-20 年会費・支払い・役員・組織の書き込みを、全機能共通の原則（TRD §3.3 W1〜W8）に合わせる
 * （docs/340 §12・データ・IF §15.9）。
 *
 * 1. 操作ID を当てた 11 本は、操作ID が無いと受け付けない。本体の行と操作記録を、鍵の中で 1 回の一括書き込みで書く（W2・W3）
 * 2. 一括書き込みが拒否されたら何も変わらない。**年会費の一括保存は途中で止まっても一部だけ保存されない**（退会の会員・認証も変わらない）
 * 3. 同じ操作ID の 2 回目は書かず、行・キャッシュの消去・監査ログを 2 回にしない（W3）
 * 4. キャッシュの消去・監査ログは書けた後で鍵の外（W5・E2）
 * 5. 操作記録に備考・金額・口座を入れない（データ・IF §15.4・§15.9）
 * 6. 確かめに通らなければ 1 セルも書かない（W1）。1 リクエストで同じ表を 2 回全件読まない（W8）
 * 7. 操作ID を当てない 5 本（役員情報の編集・マスタの保存 4 本）も、鍵の中で 1 回の一括書き込み（記録なし）
 * 8. 配線: 画面は操作ID をつけて送り、送信中は止める（W3・W4）
 *
 * gas-src の実関数を取り出して、偽のスプレッドシート・偽の Sheets API（全部反映か、何も反映しないか）で動かす。
 * 会員の退会は本物の updateMember_・saveMemberCore_・disableAuthAccountsByMemberId_ で計画する。
 * ミラー実装にしない（AGENTS L3.1）。配線（画面）だけ文字列で確かめる。
 * GAS_SOURCE_ROOT を渡すと、そのディレクトリの gas-src で動かす（直す前のコードで落ちることの確認用）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGasSource } from './lib/gas-source.mjs';
import { fakeDb, applyBatch, rowsOf } from './lib/fake-sheet-tx.mts';
import { serializeMemberFiscalStatusForGas } from '../src/shared/memberFiscalStatus.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_ROOT = process.env.GAS_SOURCE_ROOT || ROOT;
const source = readGasSource(SRC_ROOT);
const feeFile = fs.readFileSync(path.join(SRC_ROOT, 'gas-src/31_annual_fee.gs'), 'utf8');
const officerFile = fs.readFileSync(path.join(SRC_ROOT, 'gas-src/70_officers_claims.gs'), 'utf8');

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

// 31・70 の関数と定数はすべて取り出す（直す前のコードでも、直した後の補助関数でも同じ検査を回すため）。
// build で注入する stub（会計年度の判定・会員種別）は除き、会計年度の判定は単一情報源の本物を入れる
const INJECTED = ['computeMemberFiscalStatus_', 'memberTypeLabel_', 'formatAnnualFee_'];
const FILE_FUNCS = [...feeFile.matchAll(/^function (\w+)\(/gm), ...officerFile.matchAll(/^function (\w+)\(/gm)]
  .map((m) => m[1]).filter((n) => !INJECTED.includes(n));
const FILE_VARS = [...feeFile.matchAll(/^var \w+ = [^\n]*;/gm), ...officerFile.matchAll(/^var \w+ = [^\n]*;/gm)].map((m) => m[0]);
const COMMON_FUNCS = ['normalizeOperationId_', 'findOperationRecord_', 'operationRecordResult_', 'txRecordOperation_',
  'confirmRecordAppliedViaApi_', 'runRecordedOperation_', 'operationActorOf_', 'commitUnrecordedWrite_', 'operationRefusal_',
  'createSheetWriteTx_', 'txHeaders_', 'txUpdateRow_', 'txAppend_', 'isPlainDateString_', 'isPlainNumberString_',
  'dateStringToSheetSerial_', 'sheetsApiUserEnteredCell_', 'txBuildRequests_', 'txCommit_', 'rehearsalCellKey_',
  'findRowByColumnValue_', 'rowsFromValues_', 'toBoolean_', 'requireColumns_', 'rebindPersonReferenceTable_', 'planTxNowIso_',
  // 年会費の一括の退会が使う本物（会員の保存・認証の停止・監査ログの組み立て）
  'updateMember_', 'saveMemberCore_', 'disableAuthAccountsByMemberId_', 'validateMemberPayload_', 'appendAdminAuditLog_',
  'resolveMemberStaffLimitForSave_', 'assertMemberMailingCodes_', 'getAnyPasswordLoginIdByMemberId_', 'normalizeDateInput_',
  'normalizeAndValidateKana_', 'normalizeKana_', 'isValidFullwidthKatakana_', 'isAllowedRelaxedCmNumber_', 'isValidCmNumberRelaxed_',
  'normalizeCmNumberForStorage_', 'isNoOfficeAffiliation_'];

const tableDefStart = source.indexOf('var テーブル定義 = {');
const tableDef = (name: string): string[] => {
  const head = `  ${name}: `;
  const at = source.indexOf(head, tableDefStart);
  if (at >= 0) return new Function(`return ${blockAt(source, at, head).slice(head.length)};`)() as string[];
  const def = block(source, `テーブル定義['${name}'] = `);
  return new Function(`return ${def.slice(def.indexOf('= [') + 2)};`)() as string[];
};
const masterDefStart = source.indexOf('var マスタ定義 = {');
const masterDef = (name: string): string[] => {
  const head = `  ${name}: `;
  const at = source.indexOf(head, masterDefStart);
  return new Function(`return ${blockAt(source, at, head).slice(head.length)};`)() as string[];
};
const MEMBER_H = tableDef('T_会員');
const AUTH_H = tableDef('T_認証アカウント');
const FEE_H = tableDef('T_年会費納入履歴');
const FEE_LOG_H = tableDef('T_年会費更新履歴');
const OP_H = tableDef('T_操作記録');
const OFFICER_H = tableDef('T_役員');
const BANK_H = tableDef('T_振込口座');
const PAY_H = tableDef('T_支払い');
const LINE_H = tableDef('T_支払い明細');
const CLAIM_H = tableDef('T_請求');
const STAFF_H = tableDef('T_事業所職員');
const ORG_H = masterDef('M_組織マスタ');
const ROLE_H = masterDef('M_役職マスタ');
const PTYPE_H = masterDef('M_支払い種別マスタ');
const CAT_H = masterDef('M_業務分類');

const ADMIN = 'admin@example.invalid';
const YEAR = 2026;
let seq = 0;
const opId = () => `9b2e4f60-3333-4444-8555-${String(++seq).padStart(12, '0')}`;

function toRow(headers: string[], obj: Record<string, unknown>): unknown[] {
  return headers.map((h) => (obj[h] === undefined ? '' : obj[h]));
}
const memberRow = (over: Record<string, unknown> = {}) => toRow(MEMBER_H, {
  会員ID: 'M1', 会員種別コード: 'INDIVIDUAL', 会員状態コード: 'ACTIVE', 入会日: '2020-04-01', 退会日: '', 退会処理日: '',
  姓: '★年会費', 名: '花子', セイ: 'ネンカイヒ', メイ: 'ハナコ', 介護支援専門員番号: '12345678', 代表メールアドレス: 'm1@example.invalid',
  携帯電話番号: '090-0000-0000', 勤務先名: '★事業所', 勤務先郵便番号: '573-0000', 勤務先都道府県: '大阪府', 勤務先市区町村: '枚方市',
  勤務先住所: '1-1', 勤務先電話番号: '072-000-0000', 発送方法コード: 'EMAIL', 郵送先区分コード: 'OFFICE',
  削除フラグ: false, 作成日時: '2020-04-01T00:00:00.000Z', 更新日時: '2020-04-01T00:00:00.000Z', ...over,
});
const authRow = (id: string, memberId: string) => toRow(AUTH_H, {
  認証ID: id, 認証方式: 'PASSWORD', ログインID: id + '-login', 会員ID: memberId, アカウント有効フラグ: true, 削除フラグ: false,
});
const feeRow = (over: Record<string, unknown> = {}) => toRow(FEE_H, {
  年会費履歴ID: 'F1', 会員ID: 'M1', 対象年度: YEAR, 会費納入状態コード: 'UNPAID', 納入確認日: '', 金額: 3000, 備考: '',
  作成日時: '2026-04-01T00:00:00.000Z', 更新日時: '2026-04-01T00:00:00.000Z', 削除フラグ: false, ...over,
});
const officerRow = (id: string, m: string, s: string, role: string, retired = '') => toRow(OFFICER_H, {
  役員ID: id, 会員ID: m, 職員ID: s, 役職コード: role, 組織コード: 'HQ', 就任日: '2026-04-01', 退任日: retired, 削除フラグ: false,
});
const bankRow = (id: string, m: string, s: string, no: string) => toRow(BANK_H, {
  口座ID: id, 会員ID: m, 職員ID: s, 金融機関名: '★銀行', 金融機関コード: '0001', 支店名: '★支店', 支店コード: '001', 口座種別: '普通', 口座番号: no, 口座名義カナ: 'テスト', 削除フラグ: false,
});
const claimRow = (id: string, m: string, s: string, status: string, over: Record<string, unknown> = {}) => toRow(CLAIM_H, {
  請求ID: id, 会員ID: m, 職員ID: s, 組織コード: 'HQ', 請求金額: 1000, 請求状態: status, 削除フラグ: false, 作成日時: '2026-12-01T00:00:00.000Z', 更新日時: '2026-12-01T00:00:00.000Z', ...over,
});
const payRow = (id: string, m: string, s: string, over: Record<string, unknown> = {}) => toRow(PAY_H, {
  支払いID: id, 会員ID: m, 職員ID: s, 支払い日: '2026-12-10', 支払い方法: '振込', 合計金額: 1000, 削除フラグ: false, ...over,
});
const lineRow = (id: string, payId: string, claimId: string) => toRow(LINE_H, {
  明細ID: id, 支払いID: payId, 請求ID: claimId, 種別コード: 'TRANSPORT', 金額: 1000, 削除フラグ: false,
});

type Tables = Record<string, unknown[][]>;
function newDb(over: Tables = {}, headers: Record<string, string[]> = {}) {
  const base: Tables = {
    T_会員: [memberRow(), memberRow({ 会員ID: 'M2', 姓: '★二人目', 代表メールアドレス: 'm2@example.invalid' }), memberRow({ 会員ID: 'M9', 姓: '★九人目' }), memberRow({ 会員ID: 'M5', 姓: '★五人目' })],
    T_認証アカウント: [authRow('A1', 'M1'), authRow('A2', 'M2')],
    T_事業所職員: [toRow(STAFF_H, { 職員ID: 'S1', 会員ID: 'B1', 姓: '★職員', 名: '花子', 職員状態コード: 'ENROLLED', 削除フラグ: false }),
      toRow(STAFF_H, { 職員ID: 'S7', 会員ID: 'B1', 職員状態コード: 'ENROLLED', 削除フラグ: false })],
    T_年会費納入履歴: [],
    T_年会費更新履歴: [],
    T_操作記録: [],
    T_役員: [officerRow('O1', 'M1', '', 'DIRECTOR')],
    T_振込口座: [],
    T_支払い: [],
    T_支払い明細: [],
    T_請求: [],
    M_会員種別: [['INDIVIDUAL', '個人会員', 3000], ['BUSINESS', '事業所会員', 8000], ['SUPPORT', '賛助会員', 5000]],
    M_組織マスタ: [toRow(ORG_H, { 組織コード: 'HQ', 組織名: '★本部', 有効フラグ: true, 削除フラグ: false })],
    M_役職マスタ: [toRow(ROLE_H, { 役職コード: 'DIRECTOR', 役職名: '★理事', 組織コード: 'HQ', 有効フラグ: true, 削除フラグ: false }),
      toRow(ROLE_H, { 役職コード: 'AUDITOR', 役職名: '★監事', 組織コード: 'HQ', 有効フラグ: true, 削除フラグ: false })],
    M_支払い種別マスタ: [toRow(PTYPE_H, { 種別コード: 'TRANSPORT', 種別名: '★交通費', 有効フラグ: true, 削除フラグ: false })],
    M_業務分類: [],
    ...over,
  };
  const defaults: Record<string, string[]> = {
    T_会員: MEMBER_H, T_認証アカウント: AUTH_H, T_事業所職員: STAFF_H, T_年会費納入履歴: FEE_H, T_年会費更新履歴: FEE_LOG_H, T_操作記録: OP_H,
    T_役員: OFFICER_H, T_振込口座: BANK_H, T_支払い: PAY_H, T_支払い明細: LINE_H, T_請求: CLAIM_H,
    M_会員種別: ['コード', '名称', '年会費金額'], M_組織マスタ: ORG_H, M_役職マスタ: ROLE_H, M_支払い種別マスタ: PTYPE_H, M_業務分類: CAT_H,
  };
  const tables: Tables = {};
  for (const [name, rows] of Object.entries(base)) tables[name] = [(headers[name] || defaults[name]).slice(), ...rows.map((r) => r.slice())];
  const db = fakeDb(tables);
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
    sheet.getDataRange = () => sheet.getRange(1, 1, sheet.values.length, (sheet.values[0] || []).length);
  }
  return Object.assign(db, { fullReads });
}

type Event = { kind: string; lockHeld: boolean; batchCalls: number; detail?: unknown };
function load(db: ReturnType<typeof newDb>, opts: { failAudit?: boolean } = {}) {
  const deps: any = {
    db, rowsOf, events: [] as Event[], anomalies: [] as Array<Record<string, string>>,
    lock: { held: false, acquired: 0 }, batchLockStates: [] as boolean[], uuid: 0, failAudit: !!opts.failAudit,
    batch: (requests: any[]) => { deps.batchLockStates.push(deps.lock.held); return applyBatch(db, requests); },
  };
  deps.event = (kind: string, detail?: unknown) => deps.events.push({ kind, lockHeld: deps.lock.held, batchCalls: db.batchCalls, detail });
  const env = `
    var deps = arguments[0];
    var APP_SECURITY_BOUNDARY = 'admin';
    var LOCK_WAIT_TIMEOUT_MS = 10000;
    var DB_SCHEMA_VERSION = 'test';
    var ANNUAL_FEE_CACHE_TTL_SECONDS = 60;
    var DEMO_TRANSFER_ACCOUNT = {};
    ${block(source, 'var TEXT_FORMAT_COLUMNS_ = ')};
    ${(source.match(/^var OPERATION_RECORD_TABLE_ = .*;$/m) || [''])[0]}
    ${(source.match(/^var NO_OFFICE_AFFILIATION_LABEL_ = .*;$/m) || [''])[0]}
    ${(source.match(/^var CM_NUMBER_RELAXED_RE_ = .*;$/m) || [''])[0]}
    ${(source.match(/^var CM_NUMBER_STRICT_RE_ = .*;$/m) || [''])[0]}
    ${serializeMemberFiscalStatusForGas()}
    function memberTypeLabel_(t) { return t; }
    var SpreadsheetApp = { flush: function() {} };
    var ScriptApp = { getOAuthToken: function() { return 'token'; } };
    var Session = { getActiveUser: function() { return { getEmail: function() { return '${ADMIN.toUpperCase()}'; } }; } };
    var Utilities = {
      getUuid: function() { deps.uuid += 1; return 'UUID-' + deps.uuid; },
      formatDate: function(d, tz, fmt) { if (tz !== 'Asia/Tokyo' || fmt !== 'yyyy-MM-dd') throw new Error('formatDate ' + tz + ' ' + fmt); return new Date(d.getTime() + 9 * 3600000).toISOString().slice(0, 10); },
    };
    var Logger = { log: function() {} };
    var console = { log: function() {}, warn: function() {}, error: function() {} };
    var LockService = { getScriptLock: function() { return {
      waitLock: function() { deps.lock.held = true; deps.lock.acquired += 1; },
      tryLock: function() { deps.lock.held = true; deps.lock.acquired += 1; return true; },
      releaseLock: function() { deps.lock.held = false; },
    }; } };
    var CacheService = { getScriptCache: function() { return {}; } };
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
    function removeChunkedCache_(cache, key) { deps.event('cache:' + key); }
    function clearAllDataCache_() { deps.event('clearAllDataCache_'); }
    function clearAdminDashboardCache_() { deps.event('clearAdminDashboardCache_'); }
    function clearTrainingManagementCache_() { deps.event('clearTrainingManagementCache_'); }
    function invalidateMasterOptionsCache_() { deps.event('invalidateMasterOptionsCache_'); }
    function notifyMembershipChatSafely_(ss, eventType, context) {
      if (eventType === 'ANOMALY') deps.anomalies.push(context);
      return { skipped: true };
    }
    function notifyMembershipChatForMember_(ss, eventType, memberId, details) { deps.event('chat:' + eventType, details && details['異常内容']); }
    function isKnownMasterCode_(ss, masterName, code) { return !!code; }
    function checkAdminBySession_() { throw new Error('管理者セッションを受け直してはいけない'); }
    function validateBusinessStaffRoleTransition_() { throw new Error('職員を書き換えてはいけない'); }
    function syncBusinessStaffRows_() { throw new Error('職員を書き換えてはいけない'); }
    function appendAuditLogEntries_(entries) {
      if (deps.failAudit) throw new Error('監査ログを書けない（偽物）');
      deps.event('audit', entries);
      return entries.length;
    }
  `;
  const names = [...new Set([...FILE_FUNCS, ...COMMON_FUNCS])];
  const body = env
    + FILE_VARS.join('\n') + '\n'
    + names.map(fnOpt).join('\n')
    + `\nreturn { ${names.map((n) => `${n}: typeof ${n} === 'function' ? ${n} : undefined`).join(', ')} };`;
  return { gas: new Function(body)(deps) as Record<string, (...a: any[]) => any>, deps };
}

const admin = (over: Record<string, unknown> = {}) => ({ __adminSession: { loginId: ADMIN }, ...over });
const opRows = (db: any) => rowsOf(db, 'T_操作記録');
const bool = (v: unknown) => v === true || String(v).toLowerCase() === 'true';

function assertNothingWritten(db: any, label: string) {
  assert.equal(db.batchCalls, 0, `${label}: 一括書き込みは呼ばない`);
  assert.equal(db.directWrites.count, 0, `${label}: その場の書き込みも 0`);
  assert.equal(opRows(db).length, 0, `${label}: 操作記録も書かない`);
}
function assertOneBatchUnderLock(db: any, deps: any, label: string) {
  assert.equal(db.batchCalls, 1, `${label}: 一括書き込みは 1 回`);
  assert.equal(db.directWrites.count, 0, `${label}: その場の setValues・appendRow は 0`);
  assert.deepEqual(deps.batchLockStates, [true], `${label}: 一括書き込みは鍵の中`);
  assert.equal(deps.lock.held, false, `${label}: 鍵は手放した`);
}
function recordOf(db: any, actionName: string) {
  const rec = opRows(db);
  assert.equal(rec.length, 1, `${actionName}: 操作記録は 1 行`);
  assert.equal(rec[0]['action'], actionName);
  assert.equal(rec[0]['境界'], 'admin');
  assert.equal(rec[0]['実行者'], `A:${ADMIN}`);
  return JSON.parse(String(rec[0]['結果JSON']));
}
function assertCacheAfterOutside(deps: any, kind: string, label: string) {
  const ev = deps.events.filter((e: Event) => e.kind === kind);
  assert.ok(ev.length >= 1, `${label}: ${kind} を呼んでいない`);
  for (const e of ev) {
    assert.equal(e.lockHeld, false, `${label}: ${kind} は鍵の外`);
    assert.ok(e.batchCalls >= 1, `${label}: ${kind} は書けた後`);
  }
}

// 操作ID を当てる 11 本（データ・IF §15.9）
const RECORDED: Array<[string, (g: any, x: Record<string, unknown>) => unknown, Tables?]> = [
  ['saveAnnualFeeRecord', (g, x) => g.saveAnnualFeeRecord_(admin({ memberId: 'M1', year: YEAR, status: 'PAID', confirmedDate: '2026-05-01', note: '★備考', ...x }))],
  ['saveAnnualFeeRecordsBatch', (g, x) => g.saveAnnualFeeRecordsBatch_(admin({ records: [{ memberId: 'M1', year: YEAR, status: 'PAID', confirmedDate: '2026-05-01' }], ...x }))],
  ['savePayment', (g, x) => g.savePayment_(admin({ memberId: 'M1', paymentDate: '2026-12-10', totalAmount: 1000, lines: [{ amount: 1000, typeCode: 'TRANSPORT' }], ...x }))],
  ['deletePayment', (g, x) => g.deletePayment_(admin({ paymentId: 'P1', ...x })), { T_支払い: [payRow('P1', 'M1', '')] }],
  ['assignOfficer', (g, x) => g.assignOfficer_(admin({ memberId: 'M2', roleCode: 'DIRECTOR', ...x }))],
  ['resignOfficer', (g, x) => g.resignOfficer_(admin({ officerId: 'O1', resignationDate: '2026-12-01', ...x }))],
  ['updateOfficerLinkage', (g, x) => g.updateOfficerLinkage_(admin({ officerId: 'O1', newMemberId: 'M9', ...x }))],
  ['deleteOrganization', (g, x) => g.deleteOrganization_(admin({ organizationCode: 'EMPTY', ...x })), { M_組織マスタ: [toRow(ORG_H, { 組織コード: 'EMPTY', 組織名: '★空', 有効フラグ: true, 削除フラグ: false })] }],
  ['deleteOfficerRole', (g, x) => g.deleteOfficerRole_(admin({ roleCode: 'AUDITOR', ...x }))],
  ['deletePaymentType', (g, x) => g.deletePaymentType_(admin({ typeCode: 'TRANSPORT', ...x }))],
  ['deleteWorkCategory', (g, x) => g.deleteWorkCategory_(admin({ categoryCode: 'CAT1', ...x })), { M_業務分類: [toRow(CAT_H, { 業務分類コード: 'CAT1', 業務分類名: '★会議', 組織コード: 'HQ', 単価: 2000, 有効フラグ: true, 削除フラグ: false })] }],
];

// ── 0. 操作ID ─────────────────────────────────────────────────────────────────
test('操作ID を当てた action は、操作ID が無い・形が違うときは受け付けず、何も書かない（fail-closed・データ・IF §15.2）', () => {
  for (const [label, run, tables] of RECORDED) {
    for (const bad of [undefined, 'short']) {
      const db = newDb(tables || {});
      const { gas } = load(db);
      assert.throws(() => run(gas, { operationId: bad }), /操作ID/, `${label} ${String(bad)}`);
      assertNothingWritten(db, label);
    }
  }
});

test('操作ID を当てた action は、本体の行と操作記録を鍵の中の 1 回で書き、同じ操作ID の 2 回目は書かない（W2・W3）', () => {
  for (const [label, run, tables] of RECORDED) {
    const db = newDb(tables || {});
    const { gas, deps } = load(db);
    const id = opId();
    const first = run(gas, { operationId: id }) as any;
    assertOneBatchUnderLock(db, deps, label);
    recordOf(db, label);
    assert.equal(first.operationId, id, `${label}: 応答に操作ID`);
    assert.equal(first.alreadyApplied, false, `${label}: 1 回目`);
    const snapshot = JSON.stringify(db.sheets);
    const again = run(gas, { operationId: id }) as any;
    assert.equal(again.alreadyApplied, true, `${label}: 2 回目は前の結果`);
    assert.equal(db.batchCalls, 1, `${label}: 2 回目は書かない`);
    assert.equal(JSON.stringify(db.sheets), snapshot, `${label}: 2 回目で表は変わらない`);
  }
});

test('操作ID を当てた action は、一括書き込みが拒否されたら「データは変わっていません」で止め、何も残さず、キャッシュも消さない', () => {
  for (const [label, run, tables] of RECORDED) {
    const db = newDb(tables || {});
    (db as any).batchMode = 'reject';
    const { gas, deps } = load(db);
    const before = JSON.stringify(db.sheets);
    assert.throws(() => run(gas, { operationId: opId() }), /データは変わっていません/, label);
    assert.equal(JSON.stringify(db.sheets), before, `${label}: 表は変わらない`);
    assert.equal(deps.events.length, 0, `${label}: キャッシュの消去・監査ログをしない`);
    assert.equal(deps.lock.held, false, `${label}: 鍵は手放した`);
  }
});

// ── 1. 年会費の 1 件 ─────────────────────────────────────────────────────────
test('年会費の 1 件: 年会費の行・更新履歴・操作記録を 1 回で書き、キャッシュは書けた後で鍵の外。記録に備考を入れない', () => {
  // 別の会員の行を 1 行置く（表が見出しだけだと全件読みを数えられない）
  const db = newDb({ T_年会費納入履歴: [feeRow({ 年会費履歴ID: 'F5', 会員ID: 'M5' })] });
  const { gas, deps } = load(db);
  const out = gas.saveAnnualFeeRecord_(admin({ memberId: 'M1', year: YEAR, status: 'PAID', confirmedDate: '2026-05-01', note: '★私的な備考', operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '年会費の追加');
  const fees = rowsOf(db, 'T_年会費納入履歴').filter((f) => f['会員ID'] === 'M1');
  assert.equal(fees.length, 1);
  assert.equal(fees[0]['会費納入状態コード'], 'PAID');
  assert.equal(fees[0]['金額'], 3000, '金額は会員種別の年会費');
  const logs = rowsOf(db, 'T_年会費更新履歴');
  assert.equal(logs.length, 1);
  assert.equal(logs[0]['操作種別'], 'CREATE');
  assert.equal(logs[0]['実行者メール'], ADMIN);
  const summary = recordOf(db, 'saveAnnualFeeRecord');
  assert.equal(summary.id, fees[0]['年会費履歴ID']);
  assert.equal(summary.created, true);
  assert.ok(!JSON.stringify(opRows(db)).includes('★私的な備考'), '操作記録に備考を入れない');
  assert.equal(out.note, '★私的な備考', '新しく書いたときは今までと同じ行を返す');
  assert.equal(out.displayName, '★年会費 花子');
  assert.equal(out.status, 'PAID');
  assertCacheAfterOutside(deps, 'clearAllDataCache_', '年会費');
  assertCacheAfterOutside(deps, 'clearAdminDashboardCache_', '年会費');
  assert.equal(db.fullReads['T_年会費納入履歴'], 1, '年会費の表は 1 回だけ読む（W8）');
});

test('年会費の 1 件: 既存の行は変わったセルだけを書き、行を足さない（更新履歴は UPDATE）', () => {
  const db = newDb({ T_年会費納入履歴: [feeRow()] });
  const { gas, deps } = load(db);
  gas.saveAnnualFeeRecord_(admin({ id: 'F1', memberId: 'M1', year: YEAR, status: 'PAID', confirmedDate: '2026-05-01', operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '年会費の更新');
  const fees = rowsOf(db, 'T_年会費納入履歴');
  assert.equal(fees.length, 1);
  assert.equal(fees[0]['年会費履歴ID'], 'F1');
  assert.equal(fees[0]['会費納入状態コード'], 'PAID');
  assert.equal(fees[0]['作成日時'], '2026-04-01T00:00:00.000Z', '作成日時は書き戻さない');
  assert.equal(rowsOf(db, 'T_年会費更新履歴')[0]['操作種別'], 'UPDATE');
  assert.equal(recordOf(db, 'saveAnnualFeeRecord').created, false);
});

test('年会費の 1 件: 対象外の会員・同じ会員と年度の別の行・同じ会員と年度が 2 行あるときは書かない（W1・W6）', () => {
  {
    const db = newDb({ T_会員: [memberRow({ 会員状態コード: 'WITHDRAWN', 退会日: '2025-03-31' })] });
    const { gas } = load(db);
    assert.throws(() => gas.saveAnnualFeeRecord_(admin({ memberId: 'M1', year: YEAR, status: 'UNPAID', operationId: opId() })), /年会費対象外/);
    assertNothingWritten(db, '対象外');
  }
  {
    const db = newDb({ T_年会費納入履歴: [feeRow()] });
    const { gas } = load(db);
    assert.throws(() => gas.saveAnnualFeeRecord_(admin({ memberId: 'M1', year: YEAR, status: 'UNPAID', operationId: opId() })), /既に存在します/);
    assertNothingWritten(db, '同じ会員・年度の別の行');
  }
  {
    const db = newDb({ T_年会費納入履歴: [feeRow(), feeRow({ 年会費履歴ID: 'F2' })] });
    const { gas, deps } = load(db);
    assert.throws(() => gas.saveAnnualFeeRecord_(admin({ id: 'F1', memberId: 'M1', year: YEAR, status: 'UNPAID', operationId: opId() })), /2 行/);
    assertNothingWritten(db, '2 行');
    assert.equal(deps.anomalies.length, 1, 'データの異常は要確認通知に出す');
  }
});

// ── 2. 年会費の一括 ─────────────────────────────────────────────────────────
const batchRecords = () => [
  { memberId: 'M1', year: YEAR, status: 'PAID', confirmedDate: '2026-05-01' },
  { memberId: 'M2', year: YEAR, status: 'WITHDRAW' },
];

test('年会費の一括: 年会費の行・更新履歴・退会の会員の行・認証の停止・操作記録を 1 回で書く（W2）', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const out = gas.saveAnnualFeeRecordsBatch_(admin({ records: batchRecords(), operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '一括');
  const fees = rowsOf(db, 'T_年会費納入履歴');
  assert.equal(fees.length, 1);
  assert.equal(fees[0]['会員ID'], 'M1');
  const logs = rowsOf(db, 'T_年会費更新履歴');
  assert.deepEqual(logs.map((l) => l['操作種別']).sort(), ['CREATE', 'WITHDRAW']);
  const m2 = rowsOf(db, 'T_会員').find((m) => m['会員ID'] === 'M2')!;
  assert.equal(m2['会員状態コード'], 'WITHDRAWN');
  assert.equal(m2['退会日'], 46112, '退会日は前年度末（2026-03-31 の日付の値）');
  const a2 = rowsOf(db, 'T_認証アカウント').find((a) => a['会員ID'] === 'M2')!;
  assert.equal(bool(a2['アカウント有効フラグ']), false, '退会の会員はログインを止める');
  assert.equal(bool(rowsOf(db, 'T_認証アカウント').find((a) => a['会員ID'] === 'M1')!['アカウント有効フラグ']), true);
  const summary = recordOf(db, 'saveAnnualFeeRecordsBatch');
  assert.deepEqual(summary, { savedCount: 1, withdrawnCount: 1, withdrawnMemberIds: ['M2'] });
  assert.equal(out.savedRecords.length, 1);
  assert.deepEqual(out.withdrawnMemberIds, ['M2']);
  // 退会の監査ログは書けた後・鍵の外
  const audit = deps.events.filter((e: Event) => e.kind === 'audit');
  assert.equal(audit.length, 1);
  assert.equal(audit[0].lockHeld, false);
  assert.equal(audit[0].batchCalls, 1);
  assertCacheAfterOutside(deps, 'clearAllDataCache_', '一括');
});

test('年会費の一括: 一括書き込みが拒否されたら、退会の会員も認証も年会費も変わらない（以前は退会だけ先に書いていた）', () => {
  const db = newDb();
  (db as any).batchMode = 'reject';
  const { gas, deps } = load(db);
  assert.throws(() => gas.saveAnnualFeeRecordsBatch_(admin({ records: batchRecords(), operationId: opId() })), /データは変わっていません/);
  assert.equal(rowsOf(db, 'T_会員').find((m) => m['会員ID'] === 'M2')!['会員状態コード'], 'ACTIVE', '会員は退会になっていない');
  assert.equal(bool(rowsOf(db, 'T_認証アカウント').find((a) => a['会員ID'] === 'M2')!['アカウント有効フラグ']), true, 'ログインも止めていない');
  assert.equal(rowsOf(db, 'T_年会費納入履歴').length, 0);
  assert.equal(rowsOf(db, 'T_年会費更新履歴').length, 0);
  assert.equal(db.directWrites.count, 0);
  assert.equal(deps.events.filter((e: Event) => e.kind === 'audit').length, 0, '監査ログも書かない');
});

test('年会費の一括: 1 件でも確かめに通らなければ、前の件も含めて何も書かない（W1）', () => {
  const cases: Array<[string, unknown[], RegExp]> = [
    ['後ろの件が対象外', [{ memberId: 'M2', year: YEAR, status: 'WITHDRAW' }, { memberId: 'M1', year: 2019, status: 'PAID', confirmedDate: '2019-05-01' }], /年会費対象外/],
    ['会員が無い', [{ memberId: 'M2', year: YEAR, status: 'WITHDRAW' }, { memberId: 'NOPE', year: YEAR, status: 'UNPAID' }], /見つかりません/],
    ['同じ会員・年度が 2 回', [{ memberId: 'M1', year: YEAR, status: 'PAID', confirmedDate: '2026-05-01' }, { memberId: 'M1', year: YEAR, status: 'UNPAID' }], /2 回/],
    ['同じ会員の退会が 2 回', [{ memberId: 'M2', year: YEAR, status: 'WITHDRAW' }, { memberId: 'M2', year: YEAR - 1, status: 'WITHDRAW' }], /2 回/],
  ];
  for (const [label, records, re] of cases) {
    const db = newDb();
    const { gas } = load(db);
    assert.throws(() => gas.saveAnnualFeeRecordsBatch_(admin({ records, operationId: opId() })), re, label);
    assertNothingWritten(db, label);
    assert.equal(rowsOf(db, 'T_会員').find((m) => m['会員ID'] === 'M2')!['会員状態コード'], 'ACTIVE', `${label}: 退会を先に書いていない`);
  }
});

test('年会費の一括: 会員の表・年会費の表は 1 回だけ読む（以前は 1 件ごとに会員の表を全件読んでいた・W8）', () => {
  const db = newDb({ T_年会費納入履歴: [feeRow({ 年会費履歴ID: 'F5', 会員ID: 'M5' })] });
  const { gas } = load(db);
  gas.saveAnnualFeeRecordsBatch_(admin({ records: [
    { memberId: 'M1', year: YEAR, status: 'PAID', confirmedDate: '2026-05-01' },
    { memberId: 'M2', year: YEAR, status: 'UNPAID' },
    { memberId: 'M9', year: YEAR, status: 'UNPAID' },
  ], operationId: opId() }));
  assert.equal(db.fullReads['T_会員'], 1, '会員の表は 1 回');
  assert.equal(db.fullReads['T_年会費納入履歴'], 1, '年会費の表は 1 回');
  assert.equal(rowsOf(db, 'T_年会費納入履歴').length, 4);
});

test('年会費の一括: 監査ログを書けなくても保存は取り消さず、auditLogFailed と要確認で知らせる（E2）', () => {
  const db = newDb();
  const { gas, deps } = load(db, { failAudit: true });
  const out = gas.saveAnnualFeeRecordsBatch_(admin({ records: batchRecords(), operationId: opId() }));
  assert.equal(out.auditLogFailed, true);
  assert.equal(rowsOf(db, 'T_会員').find((m) => m['会員ID'] === 'M2')!['会員状態コード'], 'WITHDRAWN');
  assert.ok(deps.anomalies.length + deps.events.filter((e: Event) => e.kind === 'chat:ANOMALY').length >= 1, '要確認で知らせる');
});

// ── 3. 支払い ───────────────────────────────────────────────────────────────
test('支払いの登録: 支払い・明細・請求の状態・操作記録を 1 回で書き、記録に金額・口座を入れない（W2・W3）', () => {
  const db = newDb({
    T_振込口座: [bankRow('A1', 'M1', '', '0123456')],
    T_請求: [claimRow('C1', 'M1', '', '承認済み'), claimRow('C2', 'M1', '', '承認済み')],
  });
  const { gas, deps } = load(db);
  const out = gas.savePayment_(admin({ memberId: 'M1', paymentDate: '2026-12-10', totalAmount: 1234, note: '★摘要の備考',
    lines: [{ amount: 1000, typeCode: 'TRANSPORT', claimId: 'C1' }, { amount: 234, typeCode: 'TRANSPORT' }], operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '支払い');
  const pays = rowsOf(db, 'T_支払い');
  assert.equal(pays.length, 1);
  assert.equal(pays[0]['合計金額'], 1234);
  assert.equal(JSON.parse(String(pays[0]['振込先口座JSON']))['口座番号'], '0123456');
  assert.equal(rowsOf(db, 'T_支払い明細').length, 2);
  assert.deepEqual(rowsOf(db, 'T_請求').map((c) => c['請求状態']), ['支払い済み', '承認済み']);
  const summary = recordOf(db, 'savePayment');
  assert.deepEqual(summary, { paymentId: pays[0]['支払いID'], lineCount: 2, paidClaimCount: 1 });
  for (const s of ['1234', '0123456', '★摘要の備考', '★銀行']) assert.ok(!JSON.stringify(opRows(db)).includes(s), `操作記録に「${s}」`);
  assert.equal(out.paymentId, pays[0]['支払いID']);
  assert.equal(out.totalAmount, 1234);
  assertCacheAfterOutside(deps, 'clearAllDataCache_', '支払い');
  assert.equal(db.fullReads['T_請求'], 1, '請求の表は 1 回だけ読む（W8）');
});

test('支払いの登録: 事業所職員の役員を受取人にでき、本人の口座を写す（docs/307 F31）', () => {
  const db = newDb({ T_振込口座: [bankRow('A1', 'B1', '', '1111111'), bankRow('A2', '', 'S1', '2222222')] });
  const { gas } = load(db);
  gas.savePayment_(admin({ staffId: 'S1', paymentDate: '2026-10-25', paymentMethod: '振込', totalAmount: 1000, lines: [{ amount: 1000, typeCode: 'TRANSPORT' }], operationId: opId() }));
  const [p] = rowsOf(db, 'T_支払い');
  assert.equal(p['職員ID'], 'S1');
  assert.equal(p['会員ID'], '', '受取人は役員本人（事業所の会員ID ではない）');
  assert.equal(JSON.parse(String(p['振込先口座JSON']))['口座番号'], '2222222', '本人の口座を写す');
});

test('支払いの登録: 請求が無い・削除済み・未承認・支払い済み・別の人・2 回入った・合計が合わないときは何も書かない（W1）', () => {
  const claims = [claimRow('C1', 'M1', '', '承認済み'), claimRow('CD', 'M1', '', '承認済み', { 削除フラグ: true }), claimRow('CP', 'M1', '', '申請中'),
    claimRow('CX', 'M1', '', '支払い済み'), claimRow('CO', 'M2', '', '承認済み')];
  const cases: Array<[string, unknown[], number, RegExp]> = [
    ['無い請求', [{ amount: 1000, claimId: 'NOPE' }], 1000, /請求が見つかりません/],
    ['削除済み', [{ amount: 1000, claimId: 'CD' }], 1000, /請求が見つかりません/],
    ['未承認', [{ amount: 1000, claimId: 'CP' }], 1000, /承認済み/],
    ['支払い済み', [{ amount: 1000, claimId: 'CX' }], 1000, /承認済み/],
    ['別の人', [{ amount: 1000, claimId: 'CO' }], 1000, /受取人/],
    ['2 回', [{ amount: 500, claimId: 'C1' }, { amount: 500, claimId: 'C1' }], 1000, /2 回/],
    ['合計', [{ amount: 1000 }], 999, /一致しません/],
  ];
  for (const [label, lines, total, re] of cases) {
    const db = newDb({ T_請求: claims });
    const { gas } = load(db);
    assert.throws(() => gas.savePayment_(admin({ memberId: 'M1', totalAmount: total, lines, operationId: opId() })), re, label);
    assertNothingWritten(db, label);
  }
  {
    const db = newDb({}, { T_支払い: PAY_H.filter((h) => h !== '職員ID') });
    const { gas } = load(db);
    assert.throws(() => gas.savePayment_(admin({ staffId: 'S1', totalAmount: 1, lines: [{ amount: 1 }], operationId: opId() })), /職員ID」の列がありません/);
    assertNothingWritten(db, '職員ID の列が無い古い表');
  }
  {
    const db = newDb();
    const { gas } = load(db);
    assert.throws(() => gas.savePayment_(admin({ totalAmount: 0, lines: [{ amount: 0 }], operationId: opId() })), /受取人/);
  }
});

test('支払いの削除: 支払い・明細の削除フラグと、支払い済みの請求を承認済みに戻すのを 1 回で書く', () => {
  const db = newDb({
    T_支払い: [payRow('P1', 'M1', ''), payRow('P2', 'M1', '')],
    T_支払い明細: [lineRow('L1', 'P1', 'C1'), lineRow('L2', 'P1', 'C2'), lineRow('L3', 'P2', 'C3')],
    T_請求: [claimRow('C1', 'M1', '', '支払い済み'), claimRow('C2', 'M1', '', '却下'), claimRow('C3', 'M1', '', '支払い済み')],
  });
  const { gas, deps } = load(db);
  const out = gas.deletePayment_(admin({ paymentId: 'P1', operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '支払いの削除');
  assert.deepEqual(rowsOf(db, 'T_支払い').map((p) => bool(p['削除フラグ'])), [true, false]);
  assert.deepEqual(rowsOf(db, 'T_支払い明細').map((l) => bool(l['削除フラグ'])), [true, true, false]);
  assert.deepEqual(rowsOf(db, 'T_請求').map((c) => c['請求状態']), ['承認済み', '却下', '支払い済み'], '戻すのは支払い済みだけ・他の支払いの請求に触れない');
  assert.deepEqual(recordOf(db, 'deletePayment'), { deleted: true, paymentId: 'P1', revertedClaimCount: 1 });
  assert.equal(out.deleted, true);
  assert.equal(db.fullReads['T_支払い明細'], 1, '明細の表は 1 回だけ読む（W8）');
  assert.throws(() => gas.deletePayment_(admin({ paymentId: 'P1', operationId: opId() })), /見つかりません/, '削除済みは断る');
});

// ── 4. 役員 ─────────────────────────────────────────────────────────────────
test('役員の割当て: 役員の行と操作記録を 1 回で書き、同じ役職に現職なら書かない', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const out = gas.assignOfficer_(admin({ staffId: 'S1', roleCode: 'AUDITOR', appointedDate: '2026-12-01', operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '割当て');
  const rows = rowsOf(db, 'T_役員');
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[1]['職員ID'], rows[1]['会員ID'], rows[1]['役職コード'], rows[1]['組織コード']], ['S1', '', 'AUDITOR', 'HQ']);
  assert.deepEqual(recordOf(db, 'assignOfficer'), { officerId: rows[1]['役員ID'] });
  assert.equal(out.officerId, rows[1]['役員ID']);
  assertCacheAfterOutside(deps, 'clearAllDataCache_', '割当て');
  const db2 = newDb();
  const { gas: g2 } = load(db2);
  assert.throws(() => g2.assignOfficer_(admin({ memberId: 'M1', roleCode: 'DIRECTOR', operationId: opId() })), /すでに同じ役職に就任中/);
  assertNothingWritten(db2, '二重就任');
});

test('役員の退任: 退任日と操作記録を 1 回で書き、退任済みは断る。退任日を省いたら日本時間の今日', () => {
  const db = newDb({ T_役員: [officerRow('O1', 'M1', '', 'DIRECTOR'), officerRow('O2', 'M2', '', 'DIRECTOR', '2026-06-30')] });
  const { gas, deps } = load(db);
  const out = gas.resignOfficer_(admin({ officerId: 'O1', operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '退任');
  const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  assert.equal(out.resignationDate, today);
  assert.ok(rowsOf(db, 'T_役員')[0]['退任日'], '退任日を書いた');
  assert.deepEqual(recordOf(db, 'resignOfficer'), { resigned: true, officerId: 'O1', resignationDate: today });
  assert.throws(() => gas.resignOfficer_(admin({ officerId: 'O2', resignationDate: '2026-12-01', operationId: opId() })), /すでに退任/);
  assert.equal(rowsOf(db, 'T_役員')[1]['退任日'], '2026-06-30', '退任済みの退任日を上書きしない');
  assert.throws(() => gas.resignOfficer_(admin({ officerId: 'O1', resignationDate: '2026/12/01', operationId: opId() })), /YYYY-MM-DD/);
});

function linkageDb() {
  return newDb({
    T_役員: [officerRow('O1', '', 'S1', 'DIRECTOR'), officerRow('O2', '', 'S1', 'AUDITOR'), officerRow('O3', 'M5', '', 'AUDITOR')],
    T_振込口座: [bankRow('A1', '', 'S1', '1111111'), bankRow('A5', 'M5', '', '5555555')],
    T_請求: [claimRow('C1', '', 'S1', '承認済み'), claimRow('C5', 'M5', '', '申請中')],
    T_支払い: [payRow('P1', '', 'S1')],
  });
}
const personKey = (r: Record<string, unknown>) => (r['職員ID'] ? `staff:${r['職員ID']}` : `member:${r['会員ID']}`);

test('紐づけの変更: その人のすべての役職・口座・請求・支払いを 1 回で付け替え、他の人には触れない（W2）', () => {
  const db = linkageDb();
  const { gas, deps } = load(db);
  const res = gas.updateOfficerLinkage_(admin({ officerId: 'O1', newMemberId: 'M9', operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '紐づけ');
  assert.deepEqual(res.counts, { T_役員: 2, T_振込口座: 1, T_請求: 1, T_支払い: 1 });
  assert.deepEqual(rowsOf(db, 'T_役員').map(personKey), ['member:M9', 'member:M9', 'member:M5'], '役職を 2 つ持つ人の両方が移る');
  assert.deepEqual(rowsOf(db, 'T_振込口座').map(personKey), ['member:M9', 'member:M5']);
  assert.deepEqual(rowsOf(db, 'T_請求').map(personKey), ['member:M9', 'member:M5']);
  assert.deepEqual(rowsOf(db, 'T_支払い').map(personKey), ['member:M9']);
  assert.deepEqual(recordOf(db, 'updateOfficerLinkage'), { updated: true, officerId: 'O1', counts: res.counts });
});

test('紐づけの変更: 同じ役職が 2 つ現職になる・口座が 2 つになる・同じ人物なら、何も書かない', () => {
  const clash = linkageDb();
  clash.sheets['T_役員'].values.push(officerRow('O8', 'M9', '', 'DIRECTOR'));
  assert.throws(() => load(clash).gas.updateOfficerLinkage_(admin({ officerId: 'O1', newMemberId: 'M9', operationId: opId() })), /同じ役職にすでに就任/);
  assertNothingWritten(clash, '役職の重なり');
  const bank = linkageDb();
  const officerValues = bank.sheets['T_役員'].values;
  officerValues.splice(officerValues.findIndex((r: unknown[]) => r[OFFICER_H.indexOf('役員ID')] === 'O3'), 1);
  assert.throws(() => load(bank).gas.updateOfficerLinkage_(admin({ officerId: 'O1', newMemberId: 'M5', operationId: opId() })), /振込口座が登録されています/);
  assertNothingWritten(bank, '口座の重なり');
  const same = linkageDb();
  assert.throws(() => load(same).gas.updateOfficerLinkage_(admin({ officerId: 'O1', newStaffId: 'S1', operationId: opId() })), /今と同じ人物/);
  assertNothingWritten(same, '同じ人物');
});

test('役員情報の編集（操作ID の対象外）: 変わったセルだけを鍵の中の 1 回で書き、操作記録は書かない', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const out = gas.updateOfficerRecord_(admin({ officerId: 'O1', roleCode: 'AUDITOR', appointedDate: '2026-04-01', resignationDate: '', note: '★編集' }));
  assert.deepEqual(out, { updated: true, officerId: 'O1' });
  assertOneBatchUnderLock(db, deps, '編集');
  assert.equal(opRows(db).length, 0, '操作記録は書かない（1 行の上書き・§15.1 の対象外）');
  assert.equal(rowsOf(db, 'T_役員')[0]['役職コード'], 'AUDITOR');
  assert.equal(rowsOf(db, 'T_役員')[0]['備考'], '★編集');
  assertCacheAfterOutside(deps, 'clearAllDataCache_', '編集');
  assert.throws(() => gas.updateOfficerRecord_(admin({ officerId: 'O1', appointedDate: '2026/04/01' })), /YYYY-MM-DD/);
  assert.throws(() => gas.updateOfficerRecord_(admin({ officerId: 'O1', appointedDate: '2026-05-01', resignationDate: '2026-04-01' })), /就任日以降/);
  assert.equal(db.batchCalls, 1, '形の違う日付は書かない');
});

// ── 5. マスタ ───────────────────────────────────────────────────────────────
const MASTER_SAVES: Array<[string, string, string, (g: any, x: Record<string, unknown>) => any]> = [
  ['saveOrganization', 'M_組織マスタ', '組織コード', (g, x) => g.saveOrganization_(admin({ organizationCode: 'pr', organizationName: '★広報部', ...x }))],
  ['saveOfficerRole', 'M_役職マスタ', '役職コード', (g, x) => g.saveOfficerRole_(admin({ roleCode: 'pr_member', roleName: '★広報委員', organizationCode: 'HQ', ...x }))],
  ['savePaymentType', 'M_支払い種別マスタ', '種別コード', (g, x) => g.savePaymentType_(admin({ typeCode: 'meal', typeName: '★食費', ...x }))],
  ['saveWorkCategory', 'M_業務分類', '業務分類コード', (g, x) => g.saveWorkCategory_(admin({ categoryCode: 'cat9', categoryName: '★研修講師', organizationCode: 'HQ', unitPrice: 5000, ...x }))],
];

test('マスタの保存（操作ID の対象外）: 新しいコードは行を足し、2 回届いても行は 1 つ（鍵の中で探す）。どちらも 1 回の書き込みで記録なし', () => {
  for (const [label, table, keyCol, run] of MASTER_SAVES) {
    const db = newDb();
    const { gas, deps } = load(db);
    const before = rowsOf(db, table).length;
    const out = run(gas, {});
    assertOneBatchUnderLock(db, deps, label);
    assert.equal(rowsOf(db, table).length, before + 1, `${label}: 行を足した`);
    assert.equal(out.created, true, `${label}: created`);
    run(gas, {});
    assert.equal(rowsOf(db, table).length, before + 1, `${label}: 2 回目は同じ行の上書き（2 行にしない）`);
    assert.equal(rowsOf(db, table).filter((r) => r[keyCol] === String(Object.values(out)[0])).length, 1);
    assert.equal(opRows(db).length, 0, `${label}: 操作記録は書かない`);
    assertCacheAfterOutside(deps, 'invalidateMasterOptionsCache_', label);
  }
});

test('マスタの保存: 削除済みのコードは断る（以前は削除済みの行を上書きして成功を返し、画面には出なかった）', () => {
  const deleted = (h: string[], key: string, code: string) => toRow(h, { 組織コード: 'HQ', 有効フラグ: false, 削除フラグ: true, [key]: code });
  const tables: Tables = {
    M_組織マスタ: [toRow(ORG_H, { 組織コード: 'HQ', 有効フラグ: true, 削除フラグ: false }), deleted(ORG_H, '組織コード', 'PR')],
    M_役職マスタ: [deleted(ROLE_H, '役職コード', 'PR_MEMBER')],
    M_支払い種別マスタ: [deleted(PTYPE_H, '種別コード', 'MEAL')],
    M_業務分類: [deleted(CAT_H, '業務分類コード', 'CAT9')],
  };
  for (const [label, , , run] of MASTER_SAVES) {
    const db = newDb(tables);
    const { gas } = load(db);
    assert.throws(() => run(gas, {}), /削除済み/, label);
    assertNothingWritten(db, label);
  }
});

test('マスタの削除: 使われているものは断り、削除済み・無いものは「見つかりません」（何も書かない）', () => {
  const cases: Array<[string, (g: any) => unknown, Tables, RegExp]> = [
    ['組織に役職', (g) => g.deleteOrganization_(admin({ organizationCode: 'HQ', operationId: opId() })), {}, /役職が登録されています/],
    ['役職に役員', (g) => g.deleteOfficerRole_(admin({ roleCode: 'DIRECTOR', operationId: opId() })), {}, /役員が登録されています/],
    ['種別が明細で使用中', (g) => g.deletePaymentType_(admin({ typeCode: 'TRANSPORT', operationId: opId() })), { T_支払い明細: [lineRow('L1', 'P1', '')] }, /使用中/],
    ['削除済みの役職', (g) => g.deleteOfficerRole_(admin({ roleCode: 'OLD', operationId: opId() })), { M_役職マスタ: [toRow(ROLE_H, { 役職コード: 'OLD', 有効フラグ: false, 削除フラグ: true })] }, /見つかりません/],
    ['無い業務分類', (g) => g.deleteWorkCategory_(admin({ categoryCode: 'NOPE', operationId: opId() })), {}, /見つかりません/],
  ];
  for (const [label, run, tables, re] of cases) {
    const db = newDb(tables);
    const { gas } = load(db);
    assert.throws(() => run(gas), re, label);
    assertNothingWritten(db, label);
  }
  const db = newDb();
  const { gas, deps } = load(db);
  const out = gas.deleteOfficerRole_(admin({ roleCode: 'AUDITOR', operationId: opId() }));
  assert.deepEqual({ deleted: out.deleted, roleCode: out.roleCode }, { deleted: true, roleCode: 'AUDITOR' });
  const role = rowsOf(db, 'M_役職マスタ').find((r) => r['役職コード'] === 'AUDITOR')!;
  assert.deepEqual([bool(role['削除フラグ']), bool(role['有効フラグ'])], [true, false]);
  assert.deepEqual(recordOf(db, 'deleteOfficerRole'), { deleted: true, roleCode: 'AUDITOR' });
  assertCacheAfterOutside(deps, 'invalidateMasterOptionsCache_', '役職の削除');
});

// ── 6. 配線（画面） ─────────────────────────────────────────────────────────
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('★配線: API は操作ID を当てた 11 本に操作ID をつけて送り、通信の失敗では照会する（W3）', () => {
  const api = read('src/services/api.ts');
  for (const [name] of RECORDED) {
    const at = api.indexOf(`async ${name}(`);
    assert.notEqual(at, -1, name);
    const body = api.slice(at, api.indexOf('\n  }\n', at));
    assert.ok(body.includes('submitContentKeyedWrite(') || body.includes('submitRecordedWrite(') || body.includes('submitWithOutcomeCheck('), `${name} が操作ID をつけて送っていない`);
  }
  for (const name of ['updateOfficerRecord', 'saveOrganization', 'saveOfficerRole', 'savePaymentType', 'saveWorkCategory']) {
    const at = api.indexOf(`async ${name}(`);
    const body = api.slice(at, api.indexOf('\n  }\n', at));
    assert.ok(body.includes(`callAction('${name}'`), `${name} は操作ID を使わない（§15.1 の対象外）`);
  }
});

test('★配線: 画面は送信中を同期的な印で止める（useSubmitGuard・W4）', () => {
  for (const file of ['src/components/AnnualFeeManagement.tsx', 'src/components/PaymentHistoryConsole.tsx',
    'src/components/OfficerManagement.tsx', 'src/components/OfficerMasterSettings.tsx', 'src/components/MemberDetailAdmin.tsx']) {
    const src = read(file);
    assert.ok(src.includes('useSubmitGuard('), `${file}: useSubmitGuard を使っていない`);
  }
  const fee = read('src/components/AnnualFeeManagement.tsx');
  assert.ok(!fee.includes('setBatchSaving('), '年会費管理: 再描画頼みの判定が残っている');
  const pay = read('src/components/PaymentHistoryConsole.tsx');
  assert.ok(!pay.includes('setSaving(') && !pay.includes('setDeleting('), '支払い: 再描画頼みの判定が残っている');
  const off = read('src/components/OfficerManagement.tsx');
  for (const s of ['setAssignSaving(', 'setResignSaving(', 'setEditSaving(', 'setLinkageSaving(']) assert.ok(!off.includes(s), `役員: ${s} が残っている`);
  const md = read('src/components/MemberDetailAdmin.tsx');
  assert.ok(md.includes('annualFeeGuard'), '会員詳細の年会費の保存を止めていない');
});
