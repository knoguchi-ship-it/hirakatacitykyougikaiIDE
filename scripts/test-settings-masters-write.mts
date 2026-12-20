/**
 * 2026-12-20 設定・権限・マスタ・名簿の書式の書き込みを、全機能共通の原則（TRD §3.3 W1〜W8）に合わせる
 * （docs/340 §14・データ・IF §15.11）。
 *
 * 1. 行を足す・削除・複製（管理者権限の新規と削除・ロールの作成・削除・複製・定型文の新規と削除・規程の新規・削除・一括保存・
 *    書式の複製）は操作ID が必須。本体の行と操作記録を、鍵の中で 1 回の一括書き込みで書く（W2・W3）
 * 2. 同じ操作ID の 2 回目は書かず、行を 2 つにしない・キャッシュの消去も監査ログも 2 回にしない（W3）
 * 3. 1 行の上書き保存（ID を指定した保存・設定・共有メモ・書式の保存と削除）は操作ID なしで、鍵の中の 1 回の一括書き込み（W2・データ・IF §15.1）
 * 4. 一括書き込みが拒否されたら何も変わらない（行も記録も・キャッシュも・Script Properties も）
 * 5. キャッシュの消去・監査ログ・Script Properties は、書けた後で鍵の外（W5）。監査ログを書けなくても保存は取り消さず、知らせる
 * 6. 確かめと書き込みを同じ鍵の中で行う（最後のマスター・共有メモの版・書式の一覧を取りこぼさない・W1・W7）
 * 7. 操作記録に個人情報・本文を入れない（データ・IF §15.4）。1 リクエストで同じ表を何度も全件読まない（W8）
 * 8. 書いた後の応答は、一括書き込みの後に SpreadsheetApp で読み直さずに作る（古い内容が返る・TRD §3.3 W2）
 * 9. 配線: 画面は操作ID をつけて送り、送信中は止める（W3・W4）
 *
 * gas-src の実関数を取り出して、偽のスプレッドシート・偽の Sheets API（全部反映か、何も反映しないか）で動かす。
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

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_ROOT = process.env.GAS_SOURCE_ROOT || ROOT;
const source = readGasSource(SRC_ROOT);
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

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
const varOpt = (name: string) => {
  const m = source.match(new RegExp(`^var ${name} = [^\\n]*;$`, 'm'));
  if (m) return m[0];
  const head = `var ${name} = `;
  return source.includes(head) ? `${block(source, head)};` : '';
};

// 担当のファイルの関数はすべて取り出す（直す前のコードでも、直した後の補助関数でも同じ検査を回すため）
const fileFuncs = (rel: string) => {
  const p = path.join(SRC_ROOT, rel);
  return fs.existsSync(p) ? [...fs.readFileSync(p, 'utf8').matchAll(/^function (\w+)\(/gm)].map((m) => m[1]) : [];
};
const OWN_FUNCS = [
  ...fileFuncs('gas-src/21_admin_permissions.gs'), ...fileFuncs('gas-src/62_roster_designer.gs'), ...fileFuncs('gas-src/63_admin_misc.gs'),
  ...fileFuncs('gas-src/04_core_settings.gs'),
  'saveScreenTextTemplate_', 'deleteScreenTextTemplate_', 'screenTextTemplatesFromTable_', 'listScreenTextTemplates_', 'screenTextTemplateRowToObject_',
  'findScreenTextTemplatePurpose_', 'validateScreenTextTemplateSelection_', 'collectRequiredPublicPortalTexts_',
  'setMemberTypeAnnualFeeAmounts_', 'normalizeAnnualFeeAmount_',
];
// 偽物で置き換える関数（読み込まない）
const STUBBED = new Set(['getSystemSettings_', 'getAdminPermissionData_', 'getAdminPermissionEntries_', 'getAdminPermissionIdentityOptions_',
  'buildAdminPermissionIdentityLabel_', 'getRosterFieldDictionary_', 'getRosterDesignerData_', 'appendAuditLogEntries_',
  'invalidateSettingsCache_', 'invalidateMasterOptionsCache_', 'readAllMasterOptions_', 'buildAllMasterOptions_', 'readMasterOptions_',
  'readMemberTypeMaster_', 'getActiveMemberTypeCodes_', 'masterOptionsForClient_', 'getSystemSettingsForDisplay_', 'getPublicPortalSettingsForDisplay_',
  'getOrBuildCachedText_', 'checkSystemSettingsPatch_', 'masterLabel_', 'hasMasterOption_', 'assertMemberMailingCodes_', 'exportTableCsv_',
  'listExportableTables_', 'getSharedMemo_', 'seedRegulationsIfEmpty_', 'purgeRegulationRowForDryRun_']);
const COMMON_FUNCS = ['normalizeOperationId_', 'findOperationRecord_', 'operationRecordResult_', 'txRecordOperation_',
  'confirmRecordAppliedViaApi_', 'runRecordedOperation_', 'operationActorOf_', 'commitUnrecordedWrite_',
  'createSheetWriteTx_', 'txHeaders_', 'txUpdateRow_', 'txAppend_', 'isPlainDateString_', 'isPlainNumberString_',
  'dateStringToSheetSerial_', 'sheetsApiUserEnteredCell_', 'txBuildRequests_', 'txCommit_', 'rehearsalCellKey_',
  'findRowByColumnValue_', 'rowsFromValues_', 'toBoolean_', 'requireColumns_', 'buildColumnIndex_'];

const schemaEnv = `${block(source, 'var テーブル定義 = ')};
  ${[...source.matchAll(/^テーブル定義\['([^']+)'\] = \[/gm)].map((m) => block(source, `テーブル定義['${m[1]}'] = `)).join(';\n')};`;
const SCHEMA = new Function(`${schemaEnv}; return テーブル定義;`)() as Record<string, string[]>;
const OP_H = SCHEMA['T_操作記録'];
const WL_H = SCHEMA['T_管理者Googleホワイトリスト'];
const ROLE_H = SCHEMA['T_権限ロール'];
const TPL_H = SCHEMA['T_画面文テンプレート'];
const REG_H = SCHEMA['T_規程'];
const MEMO_H = SCHEMA['T_共有メモ'];
const SET_H = SCHEMA['T_システム設定'];
const AUTH_H = ['認証ID', '会員ID', 'アカウント有効フラグ', '削除フラグ'];
const TYPE_H = ['コード', '名称', '年会費金額', '表示順', '有効フラグ'];

const ADMIN = 'admin@example.invalid';
let seq = 0;
const opId = () => `7b2d0e3f-3333-4444-8555-${String(++seq).padStart(12, '0')}`;

function toRow(headers: string[], obj: Record<string, unknown>): unknown[] {
  return headers.map((h) => (obj[h] === undefined ? '' : obj[h]));
}
const wlRow = (over: Record<string, unknown> = {}) => toRow(WL_H, {
  ホワイトリストID: 'WL-1', Googleメール: 'master1@example.invalid', 紐付け認証ID: 'AU1', 紐付け会員ID: 'M1', 権限コード: 'MASTER',
  ロールID: 'role-master', 有効フラグ: true, 作成日時: '2026-01-01T00:00:00.000Z', 更新日時: '2026-01-01T00:00:00.000Z', 削除フラグ: false, ...over,
});
const roleRow = (over: Record<string, unknown> = {}) => toRow(ROLE_H, {
  ロールID: 'role-a', ロール名: '★事務局', 説明: '★説明', 許可メニューJSON: '["members"]', 研修編集スコープ: 'ALL', 組込フラグ: false,
  マスターフラグ: false, 表示順: 10, 作成日時: '2026-01-01T00:00:00.000Z', 更新日時: '2026-01-01T00:00:00.000Z', 削除フラグ: false, ...over,
});
const tplRow = (id: string, purpose: string, name: string, body: string, deleted = false) => toRow(TPL_H, {
  テンプレートID: id, 用途コード: purpose, 名前: name, 本文: body, 表示順: 1, 作成日時: '', 更新日時: '', 削除フラグ: deleted,
});
const regRow = (over: Record<string, unknown> = {}) => toRow(REG_H, {
  規程ID: 'REG-001', 区分コード: 'NOTICE', タイトル: '★会費の返還', 本文: '★本文', 外部リンクURL: '', 外部リンク文言: '', 対象会員種別: 'ALL',
  版数: 1, 施行日: '', 表示順: 1, 公開フラグ: true, 更新者メール: '', 削除フラグ: false, 作成日時: '', 更新日時: '', ...over,
});
const setRow = (key: string, value: string) => toRow(SET_H, { 設定キー: key, 設定値: value, 説明: '', 更新日時: '' });

type Tables = Partial<Record<'wl' | 'roles' | 'tpls' | 'regs' | 'memos' | 'settings' | 'types', unknown[][]>>;
function newDb(t: Tables = {}) {
  const db = fakeDb({
    T_管理者Googleホワイトリスト: [WL_H, ...(t.wl || [wlRow(), wlRow({ ホワイトリストID: 'WL-2', Googleメール: 'master2@example.invalid', 紐付け認証ID: 'AU2' })])],
    T_認証アカウント: [AUTH_H, ['AU1', 'M1', true, false], ['AU2', 'M2', true, false], ['AU3', 'M3', true, false]],
    T_権限ロール: [ROLE_H, ...(t.roles || [roleRow(), roleRow({ ロールID: 'role-master', ロール名: 'MASTER', 組込フラグ: true, マスターフラグ: true, 表示順: 0 })])],
    T_画面文テンプレート: [TPL_H, ...(t.tpls || [])],
    T_規程: [REG_H, ...(t.regs || [regRow()])],
    T_共有メモ: [MEMO_H, ...(t.memos || [])],
    T_システム設定: [SET_H, ...(t.settings || [])],
    M_会員種別: [TYPE_H, ...(t.types || [['INDIVIDUAL', '個人', 3000, 1, true], ['BUSINESS', '事業所', 10000, 2, true]])],
    T_操作記録: [OP_H],
  });
  // 全件読みの回数（W8）と、一括書き込みの後の読み（同じ実行の SpreadsheetApp は古い内容を返す・docs/317 P0）
  const fullReads: Record<string, number> = {};
  const readsAfterBatch: string[] = [];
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
        if (db.batchCalls > 0 && name !== 'T_操作記録') readsAfterBatch.push(name);
        return get();
      };
      return rng;
    };
  }
  return Object.assign(db, { fullReads, readsAfterBatch });
}

type Event = { kind: string; lockHeld: boolean; batchCalls: number };
function load(db: ReturnType<typeof newDb>, opts: { auditFails?: boolean; caller?: string } = {}) {
  const deps: any = {
    db, rowsOf, events: [] as Event[], anomalies: [] as Array<Record<string, string>>, audit: [] as any[], props: {} as Record<string, string>,
    lock: { held: false, acquired: 0 }, batchLockStates: [] as boolean[], uuid: 0, auditFails: !!opts.auditFails,
    batch: (requests: any[]) => { deps.batchLockStates.push(deps.lock.held); return applyBatch(db, requests); },
  };
  deps.event = (kind: string) => deps.events.push({ kind, lockHeld: deps.lock.held, batchCalls: db.batchCalls });
  const env = `
    var deps = arguments[0];
    var APP_SECURITY_BOUNDARY = 'admin';
    var LOCK_WAIT_TIMEOUT_MS = 10000;
    ${block(source, 'var TEXT_FORMAT_COLUMNS_ = ')};
    ${schemaEnv}
    var MENU_REGISTRY = [{ id: 'members' }, { id: 'settings' }, { id: 'system-permissions', masterOnly: true }];
    var LEGACY_CODE_TO_INITIAL_ROLE_ID = { MASTER: 'role-master', ADMIN: 'role-a' };
    var DEFAULT_BUSINESS_STAFF_LIMIT_KEY = 'DEFAULT_BUSINESS_STAFF_LIMIT';
    var TRAINING_HISTORY_LOOKBACK_MONTHS_KEY = 'TRAINING_HISTORY_LOOKBACK_MONTHS';
    var CHAT_MEMBERSHIP_REQUEST_DEFAULT_BODY = 'a', CHAT_MEMBERSHIP_FINAL_DEFAULT_BODY = 'b', CHAT_MEMBERSHIP_ANOMALY_DEFAULT_BODY = 'c';
    var DRYRUN_PREFIX = '★DRYRUN_';
    var SpreadsheetApp = { flush: function() {} };
    var ScriptApp = { getOAuthToken: function() { return 'token'; } };
    var Session = {
      getActiveUser: function() { return { getEmail: function() { return '${ADMIN}'; } }; },
      getEffectiveUser: function() { return { getEmail: function() { return 'owner@example.invalid'; } }; },
    };
    var Utilities = { getUuid: function() { deps.uuid += 1; return 'abcdef' + String(deps.uuid).padStart(2, '0') + '-uuid'; } };
    var Logger = { log: function() {} };
    var console = { log: function() {}, warn: function() {}, error: function() {} };
    var LockService = { getScriptLock: function() { return {
      waitLock: function() { deps.lock.held = true; deps.lock.acquired += 1; },
      tryLock: function() { deps.lock.held = true; deps.lock.acquired += 1; return true; },
      releaseLock: function() { deps.lock.held = false; },
    }; } };
    var PropertiesService = { getScriptProperties: function() { return {
      setProperty: function(k, v) { deps.props[k] = v; deps.event('prop:' + k); },
      getProperty: function(k) { return deps.props[k] || ''; },
    }; } };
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
    function getOrCreateSheet_(ss, name) { return ss.getSheetByName(name); }
    function writeSheetHeaders_() {}
    function isKnownMasterCode_(ss, master, code) { return master === 'M_管理者権限' && (code === 'MASTER' || code === 'ADMIN'); }
    function getRoleByIdCached_(ss, id) { return id === 'role-a' || id === 'role-master' ? { roleId: id } : null; }
    function clearAdminPermissionCaches_() { deps.event('clearPermCache'); }
    function invalidateSettingsCache_() { deps.event('clearSettingsCache'); }
    function invalidateMasterOptionsCache_() { deps.event('clearMasterCache'); }
    function clearAllDataCache_() { deps.event('clearAllData'); }
    function appendAuditLogEntries_(entries) {
      deps.event('audit');
      if (deps.auditFails) throw new Error('log ss unavailable');
      entries.forEach(function(e) { deps.audit.push(e); });
      return entries.length;
    }
    function notifyMembershipChatSafely_(ss, eventType, context) {
      if (eventType === 'ANOMALY') deps.anomalies.push(context);
      return { skipped: true };
    }
    function getActiveMemberTypeCodes_() { return ['INDIVIDUAL', 'BUSINESS', 'SUPPORT']; }
    function validateAnnualFeeTransferAccount_(a) { return a || {}; }
    function validateRequestedFromAddress_(from) { return from; }
    function validateChatMembershipTemplate_() {}
    function getMailDeliveryState_() { return 'LIVE'; }
    // 応答に使う設定の読み（本物は 300 行。ここでは今の設定の表を読むだけ）
    function getSystemSettings_() {
      var m = getSystemSettingMap_(getOrCreateDatabase_());
      return { map: m, defaultBusinessStaffLimit: Number(m['DEFAULT_BUSINESS_STAFF_LIMIT'] || 10), trainingHistoryLookbackMonths: 18,
        annualFeePaymentGuidance: '', annualFeeTransferAccount: {} };
    }
  `;
  const names = [...new Set([...OWN_FUNCS, ...COMMON_FUNCS])].filter((n) => !STUBBED.has(n));
  const vars = ['OPERATION_RECORD_TABLE_', 'REGULATION_KINDS', 'REGULATION_TARGET_ALL', 'REGULATION_SEED', 'REGULATION_WRITE_COLUMNS_',
    'ROSTER_TEMPLATE_LIBRARY_KEY_', 'SCREEN_TEXT_TEMPLATE_PURPOSES_', 'PUBLIC_PORTAL_REQUIRED_TEXTS_', 'PUBLIC_PORTAL_DEFAULTS',
    'MASTER_ONLY_SETTING_KEYS', '_systemSettingsMemo', 'EXPORT_MAX_ROWS_'];
  const body = env
    + vars.map(varOpt).join('\n') + '\n'
    + names.map(fnOpt).join('\n')
    + `\nreturn { ${names.map((n) => `${n}: typeof ${n} === 'function' ? ${n} : undefined`).join(', ')} };`;
  return { gas: new Function(body)(deps) as Record<string, (...a: any[]) => any>, deps };
}

const adminSession = (over: Record<string, unknown> = {}) => ({ loginId: ADMIN, adminPermissionLevel: 'MASTER', isMaster: true, displayName: '★事務局 太郎', ...over });
const admin = (over: Record<string, unknown> = {}) => ({ __adminSession: adminSession(), ...over });
const opRows = (db: any) => rowsOf(db, 'T_操作記録');

function assertNothingWritten(db: any, label: string) {
  assert.equal(db.batchCalls, 0, `${label}: 一括書き込みは呼ばない`);
  assert.equal(db.directWrites.count, 0, `${label}: その場の書き込みも 0`);
  assert.equal(opRows(db).length, 0, `${label}: 操作記録も書かない`);
}
function assertOneBatchUnderLock(db: any, deps: any, label: string) {
  assert.equal(db.directWrites.count, 0, `${label}: その場の setValues・appendRow は 0`);
  assert.equal(db.batchCalls, 1, `${label}: 一括書き込みは 1 回`);
  assert.deepEqual(deps.batchLockStates, [true], `${label}: 一括書き込みは鍵の中`);
  assert.equal(deps.lock.held, false, `${label}: 鍵は手放した`);
}
function recordOf(db: any, actionName: string) {
  const rec = opRows(db);
  assert.equal(rec.length, 1, `${actionName}: 操作記録は 1 行`);
  assert.equal(rec[0]['action'], actionName);
  assert.equal(rec[0]['実行者'], `A:${ADMIN}`);
  return JSON.parse(String(rec[0]['結果JSON']));
}
function assertAfterUnlock(deps: any, kinds: string[], label: string) {
  for (const kind of kinds) {
    const ev = deps.events.filter((e: Event) => e.kind === kind);
    assert.ok(ev.length > 0, `${label}: ${kind} を呼んでいない`);
    for (const e of ev) {
      assert.equal(e.lockHeld, false, `${label}: ${kind} は鍵の外`);
      assert.ok(e.batchCalls >= 1, `${label}: ${kind} は書けた後`);
    }
  }
}
const kindsOf = (deps: any) => deps.events.map((e: Event) => e.kind);

// ── 0. 操作ID ────────────────────────────────────────────────────────────
type Run = [string, (g: any, x: Record<string, unknown>) => unknown];
const RECORDED: Run[] = [
  ['saveAdminPermission（新規）', (g, x) => g.saveAdminPermission_(admin({ googleEmail: 'new@example.invalid', linkedAuthId: 'AU3', permissionLevel: 'ADMIN', ...x }))],
  ['deleteAdminPermission', (g, x) => g.deleteAdminPermission_(admin({ id: 'WL-2', ...x }))],
  ['saveRole（新規）', (g, x) => g.saveRole_(admin({ roleName: '★新しいロール', allowedMenus: ['members'], trainingEditScope: 'ALL', ...x }))],
  ['deleteRole', (g, x) => g.deleteRole_(admin({ roleId: 'role-a', ...x }))],
  ['duplicateRole', (g, x) => g.duplicateRole_(admin({ sourceRoleId: 'role-a', newRoleName: '★複製', ...x }))],
  ['saveScreenTextTemplate（新規）', (g, x) => g.saveScreenTextTemplate_(admin({ purpose: 'COMPLETION_GUIDANCE_SENT', name: '★新しい', body: '★本文', ...x }))],
  ['deleteScreenTextTemplate', (g, x) => g.deleteScreenTextTemplate_(admin({ id: 'STT-B', ...x }))],
  ['saveRegulation（新規）', (g, x) => g.saveRegulation_(admin({ title: '★新しい規程', body: '★規程の本文', ...x }), ADMIN)],
  ['deleteRegulation', (g, x) => g.deleteRegulation_(admin({ id: 'REG-001', ...x }), ADMIN)],
  ['saveRegulationsBatch', (g, x) => g.saveRegulationsBatch_(admin({ changes: [{ op: 'upsert', item: { title: '★新しい規程', body: '★b' } }], ...x }), ADMIN)],
  ['duplicateRosterTemplateV2', (g, x) => g.duplicateRosterTemplateV2_(admin({ id: 'T1', ...x }))],
];
const baseTables = (): Tables => ({
  wl: [wlRow(), wlRow({ ホワイトリストID: 'WL-2', Googleメール: 'master2@example.invalid', 紐付け認証ID: 'AU2' })],
  roles: [roleRow(), roleRow({ ロールID: 'role-master', ロール名: 'MASTER', 組込フラグ: true, マスターフラグ: true, 表示順: 0 })],
  tpls: [tplRow('STT-A', 'COMPLETION_GUIDANCE_SENT', 'A', '本文A'), tplRow('STT-B', 'COMPLETION_GUIDANCE_SENT', 'B', '本文B')],
  settings: [setRow('ROSTER_TEMPLATE_LIBRARY_V2', JSON.stringify([{ id: 'T1', name: '★書式', columns: [] }]))],
});

test('行を足す・削除・複製の 11 本は、操作ID が無い・形が違うときは受け付けず、何も書かない（fail-closed・データ・IF §15.2・§15.11）', () => {
  for (const [label, run] of RECORDED) {
    for (const bad of [undefined, 'short']) {
      const db = newDb(baseTables());
      const { gas, deps } = load(db);
      assert.throws(() => run(gas, { operationId: bad }), /操作ID/, `${label} ${String(bad)}`);
      assertNothingWritten(db, label);
      assert.deepEqual(deps.events, [], `${label}: キャッシュの消去・監査ログもしない`);
    }
  }
});

test('11 本とも、本体と操作記録を鍵の中の 1 回で書き、同じ操作ID の 2 回目は書かずに前の結果を返す（W2・W3）', () => {
  for (const [label, run] of RECORDED) {
    const db = newDb(baseTables());
    const { gas, deps } = load(db);
    const id = opId();
    const first = run(gas, { operationId: id }) as any;
    assertOneBatchUnderLock(db, deps, label);
    assert.equal(opRows(db).length, 1, `${label}: 操作記録は 1 行`);
    assert.equal(first.operationId, id, `${label}: 応答に操作ID`);
    assert.equal(first.alreadyApplied, false, label);
    const snapshot = JSON.stringify(Object.fromEntries(Object.entries(db.sheets).map(([k, s]: [string, any]) => [k, s.values])));
    const eventsBefore = deps.events.length;
    const again = run(gas, { operationId: id }) as any;
    assert.equal(db.batchCalls, 1, `${label}: 2 回目は書かない`);
    assert.equal(JSON.stringify(Object.fromEntries(Object.entries(db.sheets).map(([k, s]: [string, any]) => [k, s.values]))), snapshot, `${label}: 何も変わらない`);
    assert.equal(again.alreadyApplied, true, label);
    assert.equal(deps.events.length, eventsBefore, `${label}: 2 回目はキャッシュの消去・監査ログもしない`);
  }
});

test('11 本とも、一括書き込みが拒否されたら何も変わらず、キャッシュも消さず監査ログも書かない', () => {
  for (const [label, run] of RECORDED) {
    const db = newDb(baseTables());
    db.batchMode = 'reject';
    const { gas, deps } = load(db);
    assert.throws(() => run(gas, { operationId: opId() }), /データは変わっていません/, label);
    assert.equal(db.directWrites.count, 0, `${label}: その場の書き込みは 0`);
    assert.equal(opRows(db).length, 0, label);
    assert.deepEqual(deps.events, [], `${label}: 書けなかったら外への作用もしない`);
    assert.equal(deps.lock.held, false, `${label}: 鍵は手放した`);
  }
});

// ── 1. 管理者権限 ─────────────────────────────────────────────────────────
test('管理者権限の新規: 行と操作記録を 1 回で書き、記録にメールを入れない・キャッシュの消去は書けた後で鍵の外・表は 1 回だけ読む', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const out = gas.saveAdminPermission_(admin({ googleEmail: ' New@Example.invalid ', linkedAuthId: 'AU3', permissionLevel: 'ADMIN', operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '新規');
  const rows = rowsOf(db, 'T_管理者Googleホワイトリスト');
  assert.equal(rows.length, 3);
  assert.equal(rows[2]['Googleメール'], 'new@example.invalid');
  assert.equal(rows[2]['紐付け会員ID'], 'M3');
  assert.equal(rows[2]['ロールID'], 'role-a');
  const summary = recordOf(db, 'saveAdminPermission');
  assert.deepEqual(summary, { saved: true, id: rows[2]['ホワイトリストID'] });
  assert.ok(!JSON.stringify(opRows(db)).includes('example.invalid".') && !String(opRows(db)[0]['結果JSON']).includes('new@'), '記録にメールを入れない');
  assert.equal(out.id, rows[2]['ホワイトリストID']);
  assertAfterUnlock(deps, ['audit', 'clearPermCache'], '新規');
  assert.ok(db.fullReads['T_管理者Googleホワイトリスト'] <= 1, `ホワイトリストを ${db.fullReads['T_管理者Googleホワイトリスト']} 回読んだ（W8）`);
});

test('管理者権限の新規: 同じメールが既にあれば、何も書かずに断る（確かめと書き込みは同じ鍵の中）', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  assert.throws(() => gas.saveAdminPermission_(admin({ googleEmail: 'MASTER1@example.invalid', linkedAuthId: 'AU3', operationId: opId() })), /既に登録/);
  assertNothingWritten(db, '重複');
  assert.equal(deps.lock.held, false);
});

test('管理者権限の編集（ID あり）: 操作ID なしで、変わったセルだけを 1 回で書く（1 行の上書き・§15.11）', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const out = gas.saveAdminPermission_(admin({ id: 'WL-2', googleEmail: 'master2@example.invalid', linkedAuthId: 'AU2', permissionLevel: 'ADMIN' }));
  assertOneBatchUnderLock(db, deps, '編集');
  assert.equal(opRows(db).length, 0, '編集は操作記録を書かない');
  const rows = rowsOf(db, 'T_管理者Googleホワイトリスト');
  assert.equal(rows.length, 2);
  assert.equal(rows[1]['権限コード'], 'ADMIN');
  assert.equal(rows[1]['作成日時'], '2026-01-01T00:00:00.000Z', '作成日時は書き戻さない');
  assert.deepEqual({ saved: out.saved, id: out.id }, { saved: true, id: 'WL-2' });
  assertAfterUnlock(deps, ['audit', 'clearPermCache'], '編集');
  assert.ok(db.fullReads['T_管理者Googleホワイトリスト'] <= 1, `ホワイトリストを ${db.fullReads['T_管理者Googleホワイトリスト']} 回読んだ（W8）`);
});

test('管理者権限の削除: 最後のマスターは消せない（何も書かない）。2 人のうち 1 人は消せる', () => {
  {
    const db = newDb({ wl: [wlRow(), wlRow({ ホワイトリストID: 'WL-2', Googleメール: 'a@example.invalid', 権限コード: 'ADMIN' })] });
    const { gas } = load(db);
    assert.throws(() => gas.deleteAdminPermission_(admin({ id: 'WL-1', operationId: opId() })), /最後のマスター/);
    assertNothingWritten(db, '最後のマスター');
  }
  const db = newDb();
  const { gas, deps } = load(db);
  const out = gas.deleteAdminPermission_(admin({ id: 'WL-2', operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '削除');
  const row = rowsOf(db, 'T_管理者Googleホワイトリスト')[1];
  assert.deepEqual([row['削除フラグ'], row['有効フラグ']], [true, false]);
  assert.deepEqual(recordOf(db, 'deleteAdminPermission'), { deleted: true, id: 'WL-2' });
  assert.equal(out.deleted, true);
  assertAfterUnlock(deps, ['audit', 'clearPermCache'], '削除');
  assert.ok(db.fullReads['T_管理者Googleホワイトリスト'] <= 1, `ホワイトリストを ${db.fullReads['T_管理者Googleホワイトリスト']} 回読んだ（W8）`);
});

test('管理者権限の監査ログ（2026-12-20 operator 判断）: 誰に・どの権限を与えた／変えた／外したかを、書けた後に 1 回で残す', () => {
  {
    const db = newDb();
    const { gas, deps } = load(db);
    const out = gas.saveAdminPermission_(admin({ googleEmail: 'new@example.invalid', linkedAuthId: 'AU3', permissionLevel: 'ADMIN', operationId: opId() }));
    assert.equal(kindsOf(deps).filter((k: string) => k === 'audit').length, 1, '監査ログは 1 回にまとめる');
    assert.ok(deps.audit.length >= 1);
    for (const a of deps.audit) {
      assert.equal(a.operation, 'ADMIN_PERMISSION_CREATE');
      assert.equal(a.tableName, 'T_管理者Googleホワイトリスト');
      assert.equal(a.recordId, out.id);
      assert.equal(a.operatorEmail, ADMIN);
    }
    const byField = Object.fromEntries(deps.audit.map((a: any) => [a.fieldName, a.newValue]));
    assert.equal(byField['Googleメール'], 'new@example.invalid', '誰に与えたかを残す');
    assert.equal(byField['権限コード'], 'ADMIN');
  }
  {
    const db = newDb();
    const { gas, deps } = load(db);
    gas.saveAdminPermission_(admin({ id: 'WL-2', googleEmail: 'master2@example.invalid', linkedAuthId: 'AU2', permissionLevel: 'ADMIN' }));
    assert.deepEqual(deps.audit.map((a: any) => [a.operation, a.fieldName, a.oldValue, a.newValue]),
      [['ADMIN_PERMISSION_UPDATE', '権限コード', 'MASTER', 'ADMIN'], ['ADMIN_PERMISSION_UPDATE', 'ロールID', 'role-master', 'role-a'],
        ['ADMIN_PERMISSION_UPDATE', '紐付け会員ID', 'M1', 'M2']], '編集は変わった項目だけを残す（Googleメール・紐付け認証ID・有効フラグは同じなので残さない）');
  }
  {
    const db = newDb();
    const { gas, deps } = load(db);
    gas.deleteAdminPermission_(admin({ id: 'WL-2', operationId: opId() }));
    assert.deepEqual(deps.audit.map((a: any) => [a.operation, a.recordId, a.fieldName, a.oldValue]),
      [['ADMIN_PERMISSION_DELETE', 'WL-2', 'Googleメール', 'master2@example.invalid'], ['ADMIN_PERMISSION_DELETE', 'WL-2', '権限コード', 'MASTER'],
        ['ADMIN_PERMISSION_DELETE', 'WL-2', 'ロールID', 'role-master']], '削除は誰の・どの権限を外したかを残す');
  }
  {
    // 同じ操作ID の 2 回目は書かないので、監査ログも残さない
    const db = newDb();
    const { gas, deps } = load(db);
    const id = opId();
    gas.deleteAdminPermission_(admin({ id: 'WL-2', operationId: id }));
    gas.deleteAdminPermission_(admin({ id: 'WL-2', operationId: id }));
    assert.equal(kindsOf(deps).filter((k: string) => k === 'audit').length, 1, '2 回目は監査ログを書かない');
  }
  {
    // 監査ログを書けなくても保存は取り消さず、応答と要確認通知で知らせる
    const db = newDb();
    const { gas, deps } = load(db, { auditFails: true });
    const out = gas.deleteAdminPermission_(admin({ id: 'WL-2', operationId: opId() }));
    assert.equal(out.deleted, true);
    assert.equal(out.auditLogFailed, true);
    assert.ok(deps.anomalies.length >= 1, '要確認通知を出す');
  }
});

test('宛名リストの出力の監査ログ（2026-12-20 operator 判断）: 誰が・どの条件で・何件持ち出したかを残し、住所・氏名は残さない', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const ok = gas.appendMailingListExportAuditLog_({ loginId: ADMIN }, 'KOHOUSHI', { byType: { INDIVIDUAL: 3, BUSINESS: 1 }, invalid: 2, requested: 7, excluded: 1 });
  assert.equal(ok, true);
  assert.equal(deps.audit.length, 1);
  const a = deps.audit[0];
  assert.equal(a.operation, 'EXPORT_MAILING_LIST');
  assert.equal(a.operatorEmail, ADMIN);
  assert.deepEqual(JSON.parse(a.newValue), { filterType: 'KOHOUSHI', rows: 4, invalid: 2, requested: 7, excluded: 1 });
  const failing = load(newDb(), { auditFails: true });
  assert.equal(failing.gas.appendMailingListExportAuditLog_({ loginId: ADMIN }, 'NOTICE', { byType: {}, invalid: 0, requested: 0, excluded: 0 }), false);
  // 出力の関数が、ファイルを作った後（返す前）に必ずこれを呼ぶ
  const mailing = fnOpt('generateMailingListExcel_');
  assert.match(mailing, /appendMailingListExportAuditLog_\(/, '宛名リストの出力は持ち出しの記録を残す');
});

// ── 2. ロール ─────────────────────────────────────────────────────────────
test('ロールの作成: 行と操作記録を 1 回で書き、監査ログ（1 回）とキャッシュの消去は書けた後で鍵の外', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const out = gas.saveRole_(admin({ roleName: '★新しいロール', description: '★説明文', allowedMenus: ['members'], trainingEditScope: 'OWN', operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '作成');
  const rows = rowsOf(db, 'T_権限ロール');
  assert.equal(rows.length, 3);
  assert.equal(rows[2]['ロール名'], '★新しいロール');
  assert.equal(rows[2]['表示順'], 20);
  assert.deepEqual(recordOf(db, 'saveRole'), { saved: true, roleId: rows[2]['ロールID'], isNew: true });
  assert.equal(out.roleId, rows[2]['ロールID']);
  assertAfterUnlock(deps, ['audit', 'clearPermCache'], '作成');
  assert.equal(kindsOf(deps).filter((k: string) => k === 'audit').length, 1, '監査ログは 1 回にまとめる');
  assert.deepEqual(deps.audit.map((a: any) => a.operation), ['ROLE_CREATE']);
  assert.ok(db.fullReads['T_権限ロール'] <= 1, `ロールを ${db.fullReads['T_権限ロール']} 回読んだ（W8）`);
});

test('ロールの更新: 操作ID なしで変わったセルだけを書き、変わった項目だけ監査ログに残す', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  gas.saveRole_(admin({ roleId: 'role-a', roleName: '★事務局', description: '★新しい説明', allowedMenus: ['members', 'settings'], trainingEditScope: 'ALL' }));
  assertOneBatchUnderLock(db, deps, '更新');
  assert.equal(opRows(db).length, 0);
  const row = rowsOf(db, 'T_権限ロール')[0];
  assert.equal(row['説明'], '★新しい説明');
  assert.equal(row['許可メニューJSON'], '["members","settings"]');
  assert.deepEqual(deps.audit.map((a: any) => a.fieldName), ['説明', '許可メニューJSON']);
  assertAfterUnlock(deps, ['audit', 'clearPermCache'], '更新');
  assert.ok(db.fullReads['T_権限ロール'] <= 1, `ロールを ${db.fullReads['T_権限ロール']} 回読んだ（W8）`);
});

test('ロールの削除: 割当中なら何も書かずに断る。監査ログを書けなくても保存は取り消さず、要確認で知らせる', () => {
  {
    const db = newDb();
    const { gas } = load(db);
    assert.throws(() => gas.deleteRole_(admin({ roleId: 'role-master', operationId: opId() })), /組込ロール/);
    assertNothingWritten(db, '組込');
    const db2 = newDb({ wl: [wlRow(), wlRow({ ホワイトリストID: 'WL-2', ロールID: 'role-a', 権限コード: 'ADMIN' })] });
    const l2 = load(db2);
    assert.throws(() => l2.gas.deleteRole_(admin({ roleId: 'role-a', operationId: opId() })), /割当中/);
    assertNothingWritten(db2, '割当中');
  }
  const db = newDb({ wl: [wlRow(), wlRow({ ホワイトリストID: 'WL-2', ロールID: 'role-master' })] });
  const { gas, deps } = load(db, { auditFails: true });
  const out = gas.deleteRole_(admin({ roleId: 'role-a', operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '削除');
  assert.equal(rowsOf(db, 'T_権限ロール')[0]['削除フラグ'], true, '監査ログが書けなくても削除は残る');
  assert.equal(out.deleted, true);
  assert.equal(out.auditLogFailed, true, '監査ログを書けなかったことを応答で分ける');
  assert.equal(deps.anomalies.length, 1, '要確認で知らせる');
  assert.deepEqual(recordOf(db, 'deleteRole'), { deleted: true, roleId: 'role-a' });
});

test('ロールの複製: 新しいロールの行と記録を 1 回で書き、同じ操作ID の 2 回目で 2 つ目を作らない（以前は名前を変えると 2 つできた）', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const id = opId();
  const first = gas.duplicateRole_(admin({ sourceRoleId: 'role-a', newRoleName: '★複製', operationId: id }));
  assertOneBatchUnderLock(db, deps, '複製');
  const rows = rowsOf(db, 'T_権限ロール');
  assert.equal(rows.length, 3);
  assert.equal(rows[2]['許可メニューJSON'], '["members"]');
  assert.deepEqual(deps.audit.map((a: any) => a.operation), ['ROLE_CREATE', 'ROLE_DUPLICATE']);
  assert.equal(kindsOf(deps).filter((k: string) => k === 'audit').length, 1, '監査ログは 1 回にまとめる');
  assertAfterUnlock(deps, ['audit', 'clearPermCache'], '複製');
  const again = gas.duplicateRole_(admin({ sourceRoleId: 'role-a', newRoleName: '★複製', operationId: id }));
  assert.equal(rowsOf(db, 'T_権限ロール').length, 3);
  assert.equal(again.roleId, first.roleId);
});

// ── 3. 公開ポータルの定型文 ────────────────────────────────────────────────
test('定型文の新規: 行と記録を 1 回で書き、記録に名前・本文を入れない。一覧は書いた後に読み直さずに返す', () => {
  const db = newDb(baseTables());
  const { gas, deps } = load(db);
  const out = gas.saveScreenTextTemplate_(admin({ purpose: 'COMPLETION_GUIDANCE_SENT', name: '★新しい名前', body: '★新しい本文', operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '新規');
  const summary = recordOf(db, 'saveScreenTextTemplate');
  assert.deepEqual(Object.keys(summary).sort(), ['created', 'id']);
  assert.ok(!String(opRows(db)[0]['結果JSON']).includes('★'), '記録に名前・本文を入れない');
  assert.deepEqual(out.templates.map((t: any) => t.id).sort(), ['STT-A', 'STT-B', summary.id].sort());
  assert.deepEqual(db.readsAfterBatch, [], '書いた後に表を読み直さない');
  assertAfterUnlock(deps, ['clearSettingsCache'], '新規');
  assert.ok(db.fullReads['T_画面文テンプレート'] <= 1, `定型文を ${db.fullReads['T_画面文テンプレート']} 回読んだ（W8）`);
});

test('定型文の編集（ID あり）: 操作ID なしで 1 回で書き、応答の一覧は書いた後の内容', () => {
  const db = newDb(baseTables());
  const { gas, deps } = load(db);
  const out = gas.saveScreenTextTemplate_(admin({ id: 'STT-A', purpose: 'COMPLETION_GUIDANCE_SENT', name: 'A2', body: '本文A2' }));
  assertOneBatchUnderLock(db, deps, '編集');
  assert.equal(opRows(db).length, 0);
  assert.equal(out.templates.find((t: any) => t.id === 'STT-A').body, '本文A2');
  assert.equal(out.updated, true);
  assert.deepEqual(db.readsAfterBatch, [], '書いた後に表を読み直さない');
});

test('定型文の削除: 選ばれている・最後の 1 件は何も書かずに断る。消したら一覧から外して返す', () => {
  const tables = { ...baseTables(), settings: [setRow('PUBLIC_PORTAL_COMPLETION_GUIDANCE_TEMPLATE_ID_WHEN_CREDENTIAL_SENT', 'STT-A')] };
  {
    const db = newDb(tables);
    const { gas } = load(db);
    assert.throws(() => gas.deleteScreenTextTemplate_(admin({ id: 'STT-A', operationId: opId() })), /使われています/);
    assertNothingWritten(db, '使用中');
  }
  const db = newDb(tables);
  const { gas, deps } = load(db);
  const out = gas.deleteScreenTextTemplate_(admin({ id: 'STT-B', operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '削除');
  assert.deepEqual(out.templates.map((t: any) => t.id), ['STT-A']);
  assert.deepEqual(recordOf(db, 'deleteScreenTextTemplate'), { id: 'STT-B', deleted: true });
  assert.deepEqual(db.readsAfterBatch, [], '書いた後に表を読み直さない');
});

test('定型文の確かめ（名前・本文・用途・用途の変更・同じ用途の同じ名前・見つからない・最後の 1 件）は、何も書かずに断り鍵を放す', () => {
  // 2026-12-20: test:screen-text-templates から移した（書き方が一括書き込みに変わったので、本物の書き込みの部品で動かす）
  const tables = { ...baseTables(), tpls: [tplRow('STT-A', 'COMPLETION_GUIDANCE_SENT', '標準', '本文A'), tplRow('STT-B', 'COMPLETION_GUIDANCE_SENT', '別案', '本文B'),
    tplRow('STT-L', 'COMPLETION_LOGIN_INFO_SENT', '標準', '本文L')],
  settings: [setRow('PUBLIC_PORTAL_COMPLETION_GUIDANCE_TEMPLATE_ID_WHEN_CREDENTIAL_SENT', 'STT-A')] };
  const cases: Array<[string, Record<string, unknown>, RegExp, 'save' | 'delete']> = [
    ['名前が空', { purpose: 'COMPLETION_GUIDANCE_SENT', name: '', body: 'x' }, /名前/, 'save'],
    ['本文が空白だけ', { purpose: 'COMPLETION_GUIDANCE_SENT', name: 'n', body: ' \n ' }, /空の定型文は保存できません/, 'save'],
    ['用途が無い', { purpose: 'NOPE', name: 'n', body: 'x' }, /用途が正しくありません/, 'save'],
    ['用途を変える', { id: 'STT-A', purpose: 'COMPLETION_LOGIN_INFO_SENT', name: 'n', body: 'x' }, /用途は変えられません/, 'save'],
    ['同じ用途に同じ名前（新規）', { purpose: 'COMPLETION_GUIDANCE_SENT', name: ' 標準 ', body: 'x' }, /すでにあります/, 'save'],
    ['同じ用途に同じ名前（編集）', { id: 'STT-B', purpose: 'COMPLETION_GUIDANCE_SENT', name: '標準', body: 'x' }, /すでにあります/, 'save'],
    ['選ばれている', { id: 'STT-A' }, /使われています/, 'delete'],
    ['用途の最後の 1 件', { id: 'STT-L' }, /最後の 1 件/, 'delete'],
    ['見つからない', { id: 'STT-X' }, /見つかりません/, 'delete'],
  ];
  for (const [label, payload, re, kind] of cases) {
    const db = newDb(tables);
    const { gas, deps } = load(db);
    const p = admin({ ...payload, operationId: payload.id && kind === 'save' ? undefined : opId() });
    assert.throws(() => (kind === 'save' ? gas.saveScreenTextTemplate_(p) : gas.deleteScreenTextTemplate_(p)), re, label);
    assertNothingWritten(db, label);
    assert.equal(deps.lock.held, false, `${label}: 鍵を放す`);
  }
  // 自分の名前のまま直す・別の用途に同じ名前、は通す
  const db = newDb(tables);
  const { gas } = load(db);
  gas.saveScreenTextTemplate_(admin({ id: 'STT-A', purpose: 'COMPLETION_GUIDANCE_SENT', name: '標準', body: '本文A2' }));
  const out = gas.saveScreenTextTemplate_(admin({ purpose: 'COMPLETION_LOGIN_INFO_NOT_SENT', name: '標準', body: '本文N', operationId: opId() }));
  assert.equal(out.templates.length, 4);
});

// ── 4. 規程 ───────────────────────────────────────────────────────────────
test('規程の一括保存: 更新・追加・削除をまとめて 1 回で書く（以前は全行の書き戻しと追加が別々）・記録に本文を入れない', () => {
  const db = newDb({ regs: [regRow(), regRow({ 規程ID: 'REG-002', タイトル: '★定款', 表示順: 2 })] });
  const { gas, deps } = load(db);
  const out = gas.saveRegulationsBatch_(admin({ operationId: opId(), changes: [
    { op: 'upsert', item: { id: 'REG-001', title: '★会費の返還', body: '★新しい本文', sortOrder: 1 } },
    { op: 'delete', item: { id: 'REG-002' } },
    { op: 'upsert', item: { title: '★新しい規程', body: '★新しい規程の本文', sortOrder: 3 } },
  ] }), ADMIN);
  assertOneBatchUnderLock(db, deps, '一括保存');
  const rows = rowsOf(db, 'T_規程');
  assert.equal(rows.length, 3);
  assert.equal(rows[0]['本文'], '★新しい本文');
  assert.equal(rows[0]['版数'], 2, '本文が変われば版数を上げる');
  assert.deepEqual([rows[1]['削除フラグ'], rows[1]['公開フラグ']], [true, false]);
  assert.equal(rows[2]['規程ID'], 'REG-003');
  assert.equal(out.applied, 3);
  assert.deepEqual(out.items.map((i: any) => i.op), ['update', 'delete', 'create']);
  assert.ok(!String(opRows(db)[0]['結果JSON']).includes('★'), '記録に本文・題名を入れない');
  assertAfterUnlock(deps, ['clearAllData'], '一括保存');
  assert.ok(db.fullReads['T_規程'] <= 1, `規程を ${db.fullReads['T_規程']} 回読んだ（W8）`);
});

test('規程の一括保存: 途中の 1 件が正しくなければ、前の件も含めて 1 セルも書かない', () => {
  const db = newDb();
  const { gas } = load(db);
  assert.throws(() => gas.saveRegulationsBatch_(admin({ operationId: opId(), changes: [
    { op: 'upsert', item: { id: 'REG-001', title: '★変更', body: 'x' } },
    { op: 'upsert', item: { title: '', body: 'x' } },
  ] }), ADMIN), /タイトル/);
  assertNothingWritten(db, '途中で止める');
  assert.equal(rowsOf(db, 'T_規程')[0]['タイトル'], '★会費の返還');
});

test('規程の更新（ID あり）: 操作ID なしで 1 回で書く。同じ内容なら版数を上げない（2 回届いても同じ結果）', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const out = gas.saveRegulation_(admin({ id: 'REG-001', title: '★会費の返還', body: '★本文', sortOrder: 5 }), ADMIN);
  assertOneBatchUnderLock(db, deps, '更新');
  assert.equal(opRows(db).length, 0);
  assert.deepEqual({ id: out.id, version: out.version, created: out.created }, { id: 'REG-001', version: 1, created: false });
  assert.equal(rowsOf(db, 'T_規程')[0]['表示順'], 5);
});

// ── 5. 共有メモ ───────────────────────────────────────────────────────────
test('共有メモ: 版の確かめと書き込みを鍵の中の 1 回で行い、古い版からの保存は何も書かずに競合として返す', () => {
  const db = newDb({ memos: [toRow(MEMO_H, { キー: 'ANNUAL_FEE_BOARD', 内容: '★前の内容', バージョン: 3 })] });
  const { gas, deps } = load(db);
  const conflict = gas.saveSharedMemo_(admin({ key: 'ANNUAL_FEE_BOARD', content: '★古い版から', version: 2 }));
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.current.version, 3);
  assert.equal(db.directWrites.count, 0);
  assert.equal(db.batchCalls, 0, '競合のときは書かない');
  assert.ok(deps.lock.acquired >= 1, '版の確かめは鍵の中');

  const saved = gas.saveSharedMemo_(admin({ key: 'ANNUAL_FEE_BOARD', content: '★新しい内容', version: 3 }));
  assertOneBatchUnderLock(db, deps, '保存');
  assert.equal(saved.version, 4);
  assert.equal(rowsOf(db, 'T_共有メモ')[0]['内容'], '★新しい内容');
  assert.equal(opRows(db).length, 0, '共有メモは操作記録を書かない（§15.11）');
});

test('共有メモ: 初めてのキーは行を 1 つ足す（1 回の一括書き込み）', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const saved = gas.saveSharedMemo_(admin({ key: 'ANNUAL_FEE_BOARD', content: '★最初', version: 0 }));
  assertOneBatchUnderLock(db, deps, '新規');
  assert.equal(saved.version, 1);
  assert.equal(rowsOf(db, 'T_共有メモ').length, 1);
});

// ── 6. 名簿の書式 ─────────────────────────────────────────────────────────
test('名簿の書式の保存: 一覧の読みと書き込みを鍵の中の 1 回で行い、他の書式を消さない', () => {
  const db = newDb(baseTables());
  const { gas, deps } = load(db);
  const out = gas.saveRosterTemplateV2_(admin({ template: { id: 'T2', name: '★新しい書式', columns: [], isDefault: true } }));
  assertOneBatchUnderLock(db, deps, '保存');
  assert.equal(opRows(db).length, 0, '書式の保存は操作記録を書かない（ID は画面が作る・§15.11）');
  const stored = JSON.parse(String(rowsOf(db, 'T_システム設定')[0]['設定値']));
  assert.deepEqual(stored.map((t: any) => t.id), ['T1', 'T2']);
  assert.deepEqual(stored.map((t: any) => !!t.isDefault), [false, true]);
  assert.deepEqual(out.templates.map((t: any) => t.id), ['T1', 'T2']);
  assertAfterUnlock(deps, ['clearSettingsCache'], '保存');
  assert.ok(db.fullReads['T_システム設定'] <= 1, `設定を ${db.fullReads['T_システム設定']} 回読んだ（W8）`);
});

test('名簿の書式の削除: 2 回届いても同じ結果（無い ID は何もしない）・1 回の一括書き込み', () => {
  const db = newDb(baseTables());
  const { gas, deps } = load(db);
  const out = gas.deleteRosterTemplateV2_(admin({ id: 'T1' }));
  assertOneBatchUnderLock(db, deps, '削除');
  assert.deepEqual(out.templates, []);
  assert.equal(String(rowsOf(db, 'T_システム設定')[0]['設定値']), '[]');
});

test('名簿の書式の複製: 新しい書式を 1 つ足し、記録には新しい ID だけを入れる', () => {
  const db = newDb(baseTables());
  const { gas, deps } = load(db);
  const out = gas.duplicateRosterTemplateV2_(admin({ id: 'T1', operationId: opId() }));
  assertOneBatchUnderLock(db, deps, '複製');
  const stored = JSON.parse(String(rowsOf(db, 'T_システム設定')[0]['設定値']));
  assert.equal(stored.length, 2);
  assert.equal(stored[1].name, '★書式 (コピー)');
  const summary = recordOf(db, 'duplicateRosterTemplateV2');
  assert.deepEqual(summary, { ok: true, id: stored[1].id });
  assert.equal(out.templates.length, 2);
  assert.deepEqual(db.readsAfterBatch, [], '書いた後に表を読み直さない');
});

// ── 7. システム設定 ───────────────────────────────────────────────────────
const settingsTables = (): Tables => ({
  tpls: [tplRow('STT-A', 'COMPLETION_GUIDANCE_SENT', 'A', '本文A')],
  settings: [setRow('DEFAULT_BUSINESS_STAFF_LIMIT', '10'), setRow('MEMBERSHIP_FEE_NOTE', '★前の補足')],
});
const settingsRequest = () => ({ defaultBusinessStaffLimit: 12, membershipFeeNote: '★新しい補足', memberTypeAnnualFees: { INDIVIDUAL: 4000 },
  trainingFileFolderId: 'F1', bulkMailAutoAttachFolderId: 'F9', publicPortalCompletionGuidanceTemplateIdWhenCredentialSent: 'STT-A' });

test('設定の保存: 年会費（M_会員種別）と設定（既存のキーの更新と新しいキーの追加）を、鍵の中の 1 回の一括書き込みで書く（W2）', () => {
  const db = newDb(settingsTables());
  const { gas, deps } = load(db);
  const out = gas.updateSystemSettings_(settingsRequest(), 'MASTER');
  assertOneBatchUnderLock(db, deps, '設定');
  assert.equal(opRows(db).length, 0, '設定の保存は操作記録を書かない（1 行ずつの上書き・§15.11）');
  assert.equal(rowsOf(db, 'M_会員種別')[0]['年会費金額'], 4000);
  assert.equal(rowsOf(db, 'M_会員種別')[1]['年会費金額'], 10000, '送っていない種別は変えない');
  const st = Object.fromEntries(rowsOf(db, 'T_システム設定').map((r) => [r['設定キー'], String(r['設定値'])]));
  assert.equal(st.DEFAULT_BUSINESS_STAFF_LIMIT, '12');
  assert.equal(st.MEMBERSHIP_FEE_NOTE, '★新しい補足');
  assert.equal(st.BULK_MAIL_AUTO_ATTACH_FOLDER_ID, 'F9', '無いキーは行を足す');
  assert.equal(st.PUBLIC_PORTAL_COMPLETION_GUIDANCE_TEMPLATE_ID_WHEN_CREDENTIAL_SENT, 'STT-A');
  assert.equal(rowsOf(db, 'T_システム設定').filter((r) => r['設定キー'] === 'DEFAULT_BUSINESS_STAFF_LIMIT').length, 1, '既存のキーの行を増やさない');
  // Script Properties とキャッシュの消去は書けた後で鍵の外
  assertAfterUnlock(deps, ['prop:TRAINING_FILE_FOLDER_ID', 'prop:DEFAULT_BUSINESS_STAFF_LIMIT', 'clearSettingsCache', 'clearMasterCache'], '設定');
  // 応答は書いた後の値。一括書き込みの後に設定の表を読み直さない（古い内容が返るため）
  assert.equal(out.map.DEFAULT_BUSINESS_STAFF_LIMIT, '12');
  assert.equal(out.map.BULK_MAIL_AUTO_ATTACH_FOLDER_ID, 'F9');
  assert.ok(!db.readsAfterBatch.includes('T_システム設定'), '書いた後に設定の表を読み直さない');
  assert.ok(db.fullReads['T_システム設定'] <= 2, `設定を ${db.fullReads['T_システム設定']} 回読んだ（確かめる用と鍵の中の書く計画用の 2 回まで・W8）`);
});

test('設定の保存: 一括書き込みが拒否されたら、年会費も設定も Script Properties も変わらない', () => {
  const db = newDb(settingsTables());
  db.batchMode = 'reject';
  const { gas, deps } = load(db);
  const before = JSON.stringify([db.sheets['M_会員種別'].values, db.sheets['T_システム設定'].values]);
  assert.throws(() => gas.updateSystemSettings_(settingsRequest(), 'MASTER'), /データは変わっていません/);
  assert.equal(db.directWrites.count, 0, 'その場の書き込みは 0（以前は年会費を先に書いていた）');
  assert.equal(JSON.stringify([db.sheets['M_会員種別'].values, db.sheets['T_システム設定'].values]), before);
  assert.deepEqual(deps.props, {}, 'Script Properties も書かない');
  assert.equal(deps.lock.held, false);
});

test('設定の保存: 確かめで止まれば何も書かない（空欄・年会費は鍵を取る前に止める）。dryRun は書かない。送っていないキーは作らない', () => {
  const db = newDb(settingsTables());
  const { gas, deps } = load(db);
  // 2026-12-20: test:screen-text-templates から移した。空欄の件名・見出しは鍵も取らずに止める
  assert.throws(() => gas.updateSystemSettings_({ ...settingsRequest(), credentialEmailSubject: '   ' }, 'MASTER'), /空欄/);
  assert.throws(() => gas.updateSystemSettings_({ ...settingsRequest(), publicPortalHeroTitle: '' }, 'MASTER'), /「トップの見出し」/);
  assert.equal(deps.lock.acquired, 0, '空欄なら鍵も取らない');
  assert.throws(() => gas.updateSystemSettings_({ ...settingsRequest(), publicPortalCompletionGuidanceTemplateIdWhenCredentialSent: 'STT-GONE' }, 'MASTER'), /見つかりません/);
  assert.throws(() => gas.updateSystemSettings_({ ...settingsRequest(), memberTypeAnnualFees: { INDIVIDUAL: -1 } }, 'MASTER'), /年会費/);
  const plan = gas.updateSystemSettings_({ __dryRun: true, membershipFeeNote: 'x' }, 'MASTER');
  assert.deepEqual(plan, { plannedSettingCount: 1, plannedMemberFeeCodeCount: 0 });
  assertNothingWritten(db, '止める・dryRun');
  assert.deepEqual(deps.props, {});
  assert.equal(deps.lock.held, false);
  // 差分だけを保存する: 送っていない基本設定の行を作らない・上書きしない
  gas.updateSystemSettings_({ membershipFeeNote: '★差分' }, 'MASTER');
  const st = Object.fromEntries(rowsOf(db, 'T_システム設定').map((r) => [r['設定キー'], String(r['設定値'])]));
  assert.equal(st.MEMBERSHIP_FEE_NOTE, '★差分');
  assert.equal(st.DEFAULT_BUSINESS_STAFF_LIMIT, '10', '送っていない設定は変えない');
  assert.equal(st.TRAINING_HISTORY_LOOKBACK_MONTHS, undefined, '送っていない設定の行を作らない');
});

// ── 8. 出力（読み取り） ─────────────────────────────────────────────────────
test('出力 2 本は DB に書かない（CSV は監査ログだけ・宛名リストは一時ファイルを必ず片付ける）', () => {
  const csv = fnOpt('exportTableCsv_');
  assert.ok(csv, 'exportTableCsv_ が無い');
  assert.doesNotMatch(csv, /setValues|appendRow|txCommit_|appendRowsByHeaders_|batchUpsertSystemSettings_/);
  assert.match(csv, /appendExportAuditLog_\(/, 'CSV の出力は持ち出しの記録を残す');
  const mailing = fnOpt('generateMailingListExcel_');
  assert.ok(mailing, 'generateMailingListExcel_ が無い');
  assert.doesNotMatch(mailing.replace(/_fillMailingSheet_\([^)]*\)/g, ''), /getOrCreateDatabase_\(\)\.getSheetByName|appendRowsByHeaders_|txCommit_|batchUpsertSystemSettings_/);
  assert.match(mailing, /finally \{[\s\S]*setTrashed\(true\)/, '一時のスプレッドシートは必ずゴミ箱へ');
});

// ── 9. 配線（画面） ───────────────────────────────────────────────────────
test('画面: 操作ID を当てた action は submitWithOutcomeCheck で送り、送り直しに同じ操作ID を使い、送信中は止める（W3・W4）', () => {
  const api = read('src/services/api.ts');
  const methodBody = (name: string) => {
    const start = api.indexOf(`  async ${name}(`);
    assert.notEqual(start, -1, `api.${name} が無い`);
    return api.slice(start, api.indexOf('\n  }\n', start));
  };
  for (const name of ['deleteAdminPermission', 'deleteRole', 'duplicateRole', 'deleteScreenTextTemplate', 'saveRegulationsBatch', 'duplicateRosterTemplateV2']) {
    assert.match(methodBody(name), /submitRecordedWrite[<(]/, `api.${name} は操作ID をつけて送り、通信の失敗では照会する`);
  }
  // 新規だけ記録つき（ID ありの保存は今の送り方）
  for (const name of ['saveAdminPermission', 'saveRole', 'saveScreenTextTemplate']) {
    assert.match(methodBody(name), /submitRecordedWrite[<(]/, `api.${name}: 新規は操作ID をつけて送る`);
  }
  const screens: Array<[string, string[]]> = [
    ['src/components/RoleManagementPanel.tsx', ['useSubmitGuard', 'useRetainedOperationIds']],
    ['src/components/ScreenTextTemplatePicker.tsx', ['useSubmitGuard', 'useRetainedOperationIds']],
    ['src/components/RosterDesigner.tsx', ['useSubmitGuard', 'useRetainedOperationIds']],
    ['src/components/SharedMemoPanel.tsx', ['useSubmitGuard']],
    ['src/App.tsx', ['adminPermissionSubmit', 'adminPermissionOpIds.idFor(']],
  ];
  for (const [file, needles] of screens) {
    const p = path.join(ROOT, file);
    assert.ok(fs.existsSync(p), `${file} が無い`);
    const src = fs.readFileSync(p, 'utf8');
    for (const n of needles) assert.ok(src.includes(n), `${file}: ${n} を使っていない`);
  }
  const app = read('src/App.tsx');
  assert.match(app, /saveRegulationsBatch\(changes, regulationOpIds\.idFor\(/, '規程の一括保存は送り直しで同じ操作ID を使う');
});
