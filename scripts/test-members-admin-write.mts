/**
 * 2026-12-20 会員・職員の管理の書き込みを、全機能共通の原則（TRD §3.3 W1〜W8）に合わせる（docs/340 §11・データ・IF §15.8）。
 *
 * A. 操作ID を当てる 8 本（管理 updateMember・updateStaff・updatePersonsBatch・removeStaffFromOffice・withdrawMember・
 *    scheduleWithdrawMember・cancelScheduledWithdraw、会員 cancelWithdrawalSelf）:
 *    1. operationId が無い・形が違うときは受け付けず、何も書かない（fail-closed）
 *    2. 本体の行（複数の表）と操作記録を、鍵の中の 1 回の一括書き込みで書く（W2・W3）。その場の setValues は 0
 *    3. 一括書き込みが拒否されたら何も変わらず、キャッシュの消去・監査ログ・Chat も出さない
 *    4. 同じ操作ID の 2 回目は書かずに最初の結果を返す（「既に退会済み」などで断らない）。作用も出さない
 *    5. 確認に落ちたら 1 セルも書かない（以前は旧代表者の降格・一括編集の前半が先に書かれた）
 *    6. キャッシュの消去・監査ログ・Chat は書けた後で鍵の外（W5・E2）。監査ログが書けなくても保存は取り消さない
 *    7. 操作記録に氏名・メール・介護支援専門員番号・ログインID を入れない（データ・IF §15.4）
 * B. 操作ID を当てない認証の 3 本（docs/340 §11.4）:
 *    パスワードの再発行は鍵の中の 1 回の一括書き込み（ソルトとハッシュが食い違わない）・記録しない・パスワードを監査ログに出さない。
 *    ロックの解除・資格の発行は監査ログを鍵の外で書く
 * C. 配線: 画面は操作ID をつけて送り、送信中は止める。削除は通信が途切れたら削除ログを確かめるよう示す
 *
 * gas-src の実関数を取り出し、偽のスプレッドシート・偽の Sheets API（全部反映か、何も反映しないか）で動かす（ミラーにしない・AGENTS L3.1）。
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
const membersFile = fs.readFileSync(path.join(SRC_ROOT, 'gas-src/30_members.gs'), 'utf8');
const readSrc = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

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
const fn = (name: string) => {
  const s = fnOpt(name);
  assert.ok(s, `function ${name} が無い`);
  return s;
};

// 30_members.gs の var（配列・オブジェクト・1 行のもの）
const MEMBER_VARS = [...membersFile.matchAll(/^var (\w+) = /gm)].map((m) => {
  const head = `var ${m[1]} = `;
  const at = membersFile.indexOf(head);
  const after = membersFile.charAt(at + head.length);
  if (after === '[' || after === '{') return blockAt(membersFile, at, head) + ';';
  return membersFile.slice(at, membersFile.indexOf('\n', at));
});
const MEMBER_FUNCS = [...membersFile.matchAll(/^function (\w+)\(/gm)].map((m) => m[1]);

const tableDefStart = source.indexOf('var テーブル定義 = {');
assert.notEqual(tableDefStart, -1);
const tableDef = (name: string) => {
  const head = `  ${name}: `;
  const at = source.indexOf(head, tableDefStart);
  assert.notEqual(at, -1, `${name} の定義が無い`);
  return new Function(`return ${blockAt(source, at, head).slice(head.length)};`)() as string[];
};
const extraDef = (name: string) => new Function(`var テーブル定義 = {}; ${block(source, `テーブル定義['${name}'] = `)}; return テーブル定義['${name}'];`)() as string[];
const MEMBER_H = tableDef('T_会員');
const AUTH_H = tableDef('T_認証アカウント');
const STAFF_H = tableDef('T_事業所職員');
const OFFICER_H = extraDef('T_役員');
const OP_H = extraDef('T_操作記録');

const ADMIN = 'admin@example.invalid';
const rowFrom = (headers: string[], obj: Record<string, unknown>) => headers.map((h) => (obj[h] === undefined ? '' : obj[h]));
const T0 = '2020-04-01T00:00:00.000Z';
const memberRow = (over: Record<string, unknown> = {}) => rowFrom(MEMBER_H, {
  会員ID: 'M1', 会員種別コード: 'INDIVIDUAL', 会員状態コード: 'ACTIVE', 入会日: '2020-04-01', 退会日: '', 退会処理日: '',
  姓: '★本人', 名: '花子', セイ: 'ホンニン', メイ: 'ハナコ', 介護支援専門員番号: '12345678', 代表メールアドレス: 'member@example.invalid',
  携帯電話番号: '090-0000-0000', 勤務先名: '★事業所', 勤務先郵便番号: '573-0000', 勤務先都道府県: '大阪府', 勤務先市区町村: '枚方市',
  勤務先住所: '1-1', 勤務先電話番号: '072-000-0000', 発送方法コード: 'EMAIL', 郵送先区分コード: 'OFFICE',
  削除フラグ: false, 作成日時: T0, 更新日時: T0, ...over,
});
const bizMemberRow = (over: Record<string, unknown> = {}) => memberRow({
  会員ID: 'B1', 会員種別コード: 'BUSINESS', 姓: '', 名: '', セイ: '', メイ: '', 介護支援専門員番号: '', 発送方法コード: '', 郵送先区分コード: '',
  代表メールアドレス: 'office@example.invalid', 勤務先名: '★ひらかた事業所', 事業所番号: '2712345678', 職員数上限: 5, ...over,
});
const authRow = (loginId: string, memberId: string, staffId = '', over: Record<string, unknown> = {}) => rowFrom(AUTH_H, {
  認証ID: 'A-' + (staffId || memberId), 認証方式: 'PASSWORD', ログインID: loginId, 会員ID: memberId, 職員ID: staffId,
  パスワードハッシュ: 'old-hash', パスワードソルト: 'old-salt', アカウント有効フラグ: true, ログイン失敗回数: 0, ロック状態: false,
  削除フラグ: false, 作成日時: T0, 更新日時: T0, ...over,
});
const staffRow = (over: Record<string, unknown>) => {
  const merged: Record<string, unknown> = {
    会員ID: 'B1', 職員権限コード: 'STAFF', 職員状態コード: 'ENROLLED', 入会日: '2020-04-01', 退会日: '', メール配信希望コード: 'YES',
    削除フラグ: false, 作成日時: T0, 更新日時: T0, ...over,
  };
  if (merged['氏名'] === undefined) merged['氏名'] = `${merged['姓']} ${merged['名']}`;
  if (merged['フリガナ'] === undefined) merged['フリガナ'] = `${merged['セイ'] || ''} ${merged['メイ'] || ''}`.trim();
  return rowFrom(STAFF_H, merged);
};
const officerRow = (over: Record<string, unknown> = {}) => rowFrom(OFFICER_H, {
  役員ID: 'O1', 会員ID: '', 職員ID: 'S1', 役職コード: 'DIRECTOR', 組織コード: 'HQ', 就任日: '2025-04-01', 退任日: '', 削除フラグ: false, 更新日時: T0, ...over,
});

function newDb(opts: { memberHeaders?: string[] } = {}) {
  return fakeDb({
    T_会員: [opts.memberHeaders || MEMBER_H,
      memberRow(),
      memberRow({ 会員ID: 'M2', 姓: '★予定', 名: '次郎', セイ: 'ヨテイ', メイ: 'ジロウ', 介護支援専門員番号: '23456789', 代表メールアドレス: 'm2@example.invalid',
        会員状態コード: 'WITHDRAWAL_SCHEDULED', 退会日: '2027-03-31' }),
      bizMemberRow()],
    T_認証アカウント: [AUTH_H, authRow('12345678', 'M1', '', { ログイン失敗回数: 3, ロック状態: true }), authRow('23456789', 'M2'), authRow('11111111', 'B1', 'R1'),
      authRow('22222222', 'B1', 'S1'), authRow('33333333', 'B1', 'S2', { アカウント有効フラグ: false })],
    T_事業所職員: [STAFF_H,
      staffRow({ 職員ID: 'R1', 姓: '★代表', 名: '者', セイ: 'ダイヒョウ', メイ: 'シャ', メールアドレス: 'rep@example.invalid', 介護支援専門員番号: '11111111', 職員権限コード: 'REPRESENTATIVE' }),
      staffRow({ 職員ID: 'S1', 姓: '★職員', 名: '太郎', セイ: 'ショクイン', メイ: 'タロウ', メールアドレス: 'staff@example.invalid', 介護支援専門員番号: '22222222' }),
      staffRow({ 職員ID: 'S2', 姓: '★退職', 名: '三郎', セイ: 'タイショク', メイ: 'サブロウ', メールアドレス: 'left@example.invalid', 介護支援専門員番号: '33333333',
        職員状態コード: 'LEFT', 退会日: '2025-03-31' }),
    ],
    T_役員: [OFFICER_H, officerRow()],
    T_操作記録: [OP_H],
  });
}
const SENSITIVE = ['★本人', '花子', '★予定', '★代表', '★職員', '★退職', '★新人', '@example.invalid', '12345678', '23456789', '11111111', '22222222',
  '33333333', '2712345678', 'old-hash', 'old-salt', 'PW-'];

type Ev = { kind: string; detail?: any };
type LoadOpts = { boundary?: 'admin' | 'member'; failAudit?: boolean };
function load(db: ReturnType<typeof newDb>, opts: LoadOpts = {}) {
  const events: Ev[] = [];
  const deps: any = {
    db, rowsOf, events, lock: { held: false, acquired: 0 }, batchLock: [] as boolean[], failAudit: !!opts.failAudit, uuid: 0, pw: 0,
    batch: (requests: any[]) => { deps.batchLock.push(deps.lock.held); return applyBatch(db, requests); },
  };
  const ev = (kind: string, detail: Record<string, unknown> = {}) => events.push({ kind, detail: { ...detail, locked: deps.lock.held, batchCalls: db.batchCalls } });
  deps.ev = ev;
  const env = `
    var deps = arguments[0];
    var APP_SECURITY_BOUNDARY = ${JSON.stringify(opts.boundary || 'admin')};
    var LOCK_WAIT_TIMEOUT_MS = 10000;
    ${block(source, 'var TEXT_FORMAT_COLUMNS_ = ')};
    ${(source.match(/^var OPERATION_RECORD_TABLE_ = .*;$/m) || [''])[0]}
    ${(source.match(/^var NO_OFFICE_AFFILIATION_LABEL_ = .*;$/m) || [''])[0]}
    ${(source.match(/^var CM_NUMBER_RELAXED_RE_ = .*;$/m) || [''])[0]}
    ${(source.match(/^var CM_NUMBER_STRICT_RE_ = .*;$/m) || [''])[0]}
    ${MEMBER_VARS.join('\n')}
    var テーブル定義 = {};
    var SpreadsheetApp = { flush: function() {} };
    var ScriptApp = { getOAuthToken: function() { return 'token'; } };
    var Logger = { log: function() {} };
    var Utilities = {
      formatDate: function(d, tz, fmt) { return fmt === 'yyyy-MM-dd' ? '2026-12-20' : '2026-12-20 00:00'; },
      getUuid: function() { deps.uuid += 1; return 'uuid-' + String(deps.uuid) + '-0000-0000-0000-000000000000'; },
    };
    var LockService = { getScriptLock: function() { return {
      waitLock: function() { deps.lock.held = true; deps.lock.acquired += 1; },
      tryLock: function() { deps.lock.held = true; deps.lock.acquired += 1; return true; },
      releaseLock: function() { deps.lock.held = false; },
    }; } };
    var UrlFetchApp = { fetch: function() {
      var s = deps.db.sheets['T_操作記録'];
      var v = s ? s.values.map(function(r) { return [r[0]]; }) : [];
      return { getResponseCode: function() { return 200; }, getContentText: function() { return JSON.stringify({ values: v }); } };
    } };
    function getOrCreateDatabase_() { return deps.db; }
    function initializeSchemaIfNeeded_() {}
    function getRowsAsObjects_(ss, name) { return deps.rowsOf(ss, name); }
    function sheetsApiBatchUpdate_(id, requests) { return deps.batch(requests); }
    function clearAllDataCache_() { deps.ev('clearAllDataCache_'); }
    function clearAdminDashboardCache_() { deps.ev('clearAdminDashboardCache_'); }
    function clearTrainingManagementCache_() { deps.ev('clearTrainingManagementCache_'); }
    function isKnownMasterCode_(ss, masterName, code) { return !!code && code !== 'EVIL'; }
    function hasMasterOption_(ss, masterName, code) { return !!code && code !== 'EVIL'; }
    function assertMemberMailingCodes_() {}
    function checkAdminBySession_() { return { loginId: '${ADMIN}', adminPermissionLevel: 'MASTER' }; }
    function appendAuditLogEntries_(entries) {
      if (deps.failAudit) throw new Error('ログ用のスプレッドシートに書けない（偽物）');
      deps.ev('audit', { entries: entries });
    }
    function notifyMembershipChatForMember_(ss, type, memberId, details) { deps.ev('chat', { type: type, memberId: memberId }); }
    function notifyMembershipChatSafely_(ss, type, details) { deps.ev('chat', { type: type }); }
    function resolveMemberPrincipalPayload_(payload) { return payload; }
    function verifyPassword_(password) { return { match: password === 'pw-ok' }; }
    function generateCredentialTempPassword_() { deps.pw += 1; return 'PW-' + String(deps.pw) + '-plain'; }
    function generateSalt_() { deps.uuid += 1; return 'salt' + String(deps.uuid); }
    function hashPasswordCurrent_(password, salt) { return 'hash(' + password + '|' + salt + ')'; }
    function appendRowsByHeaders_(ss, name, objs) {
      var s = ss.getSheetByName(name);
      objs.forEach(function(o) { s.values.push(s.values[0].map(function(h) { return o[h] === undefined ? '' : o[h]; })); });
      ss.directWrites.count += 1;
    }
  `;
  const common = [
    'normalizeOperationId_', 'findOperationRecord_', 'operationRecordResult_', 'txRecordOperation_', 'confirmRecordAppliedViaApi_',
    'runRecordedOperation_', 'operationActorOf_', 'operationRefusal_', 'commitUnrecordedWrite_',
    'createSheetWriteTx_', 'txHeaders_', 'txUpdateRow_', 'txAppend_', 'isPlainDateString_', 'isPlainNumberString_',
    'dateStringToSheetSerial_', 'sheetsApiUserEnteredCell_', 'txBuildRequests_', 'txCommit_', 'rehearsalCellKey_',
    'findRowByColumnValue_', 'requireColumns_', 'toBoolean_',
    'normalizeStaffNameFields_', 'splitName_', 'joinHumanNameParts_', 'isNoOfficeAffiliation_', 'isAllowedRelaxedCmNumber_',
    'isValidCmNumberRelaxed_', 'isValidCmNumberStrict_', 'normalizeCmNumberForStorage_', 'normalizeAndValidateKana_', 'normalizeKana_',
    'isValidFullwidthKatakana_', 'generateCmBasedLoginId_', 'createPasswordAuthRow_', 'clearLoginLockout_',
    'officerPersonRef_', 'officerPersonKey_', 'rowBelongsToOfficerPerson_', 'autoRetireOfficerByStaffId_',
    'adminResetMemberPassword_', 'adminUnlockMemberAccount_', 'adminIssueMemberCredential_', 'cancelWithdrawalSelfByPrincipal_',
  ];
  const skip = new Set(['getOrCreateDatabase_', 'initializeSchemaIfNeeded_', 'getRowsAsObjects_', 'resolveMemberPrincipalPayload_']);
  const names = [...new Set([...MEMBER_FUNCS, ...common])].filter((n) => !skip.has(n));
  const body = env + names.map(fnOpt).join('\n')
    + `\nreturn { ${names.map((n) => `${n}: typeof ${n} === 'function' ? ${n} : undefined`).join(', ')} };`;
  const gas = new Function(body)(deps) as Record<string, (...a: any[]) => any>;
  // 直す前のコードには管理画面の入口の関数が無い。入口（10_api_entry）が呼んでいたものに読み替えて、同じ検査で落ちることを確かめる
  const entry = {
    updateMember: gas.adminUpdateMember_ || ((p: any) => { const s: any = gas.sanitizeAdminMemberPayload_(p); s.__adminSession = p.__adminSession; return gas.updateMember_(s); }),
    updateStaff: gas.adminUpdateStaff_ || ((p: any) => gas.updateStaff_(p)),
    removeStaff: gas.adminRemoveStaffFromOffice_ || ((p: any) => gas.removeStaffFromOffice_(p)),
  };
  return { gas, entry, deps };
}

let seq = 0;
const opId = () => `5a1d2c3e-7777-4888-8999-${String(++seq).padStart(12, '0')}`;
const admin = (over: Record<string, unknown> = {}) => ({ __adminSession: { loginId: ADMIN, adminPermissionLevel: 'MASTER' }, ...over });
const memberSession = (over: Record<string, unknown> = {}) => ({
  loginId: '23456789', password: 'pw-ok', memberId: 'M2', __memberSession: { memberId: 'M2', staffId: '', loginId: '23456789' }, ...over,
});
const opRows = (db: any) => rowsOf(db, 'T_操作記録');
const memberOf = (db: any, id: string) => rowsOf(db, 'T_会員').find((r: any) => r['会員ID'] === id) as any;
const staffOf = (db: any, id: string) => rowsOf(db, 'T_事業所職員').find((r: any) => r['職員ID'] === id) as any;
const authOf = (db: any, id: string) => rowsOf(db, 'T_認証アカウント').find((r: any) => r['認証ID'] === id) as any;
const officerOf = (db: any, id: string) => rowsOf(db, 'T_役員').find((r: any) => r['役員ID'] === id) as any;
const snapshot = (db: any) => JSON.stringify(['T_会員', 'T_事業所職員', 'T_認証アカウント', 'T_役員', 'T_操作記録'].map((t) => db.sheets[t].values));
// 一括書き込みは日付の文字列を日付の値（シリアル値）で書く（Sheets と同じ）。比べるときは文字列に戻す
const dateOf = (v: unknown) => (typeof v === 'number' ? new Date(Date.UTC(1899, 11, 30) + v * 86400000).toISOString().slice(0, 10) : String(v ?? ''));
const count = (deps: any, kind: string) => deps.events.filter((e: Ev) => e.kind === kind).length;
const EFFECTS = ['clearAllDataCache_', 'clearAdminDashboardCache_', 'clearTrainingManagementCache_', 'audit', 'chat'];
const effects = (deps: any) => deps.events.filter((e: Ev) => EFFECTS.includes(e.kind));
function call(f: () => any): any {
  try { return f(); } catch (e) { return { thrown: String((e as Error).message) }; }
}

function assertOneBatchUnderLock(db: any, deps: any, label: string) {
  assert.equal(db.batchCalls, 1, `${label}: 一括書き込みは 1 回`);
  assert.equal(db.directWrites.count, 0, `${label}: その場の setValues は 0`);
  assert.deepEqual(deps.batchLock, [true], `${label}: 一括書き込みは鍵の中`);
  assert.equal(deps.lock.held, false, `${label}: 鍵は手放した`);
}
function assertEffectsAfterLock(deps: any, label: string) {
  for (const e of effects(deps)) {
    assert.equal(e.detail.locked, false, `${label}: ${e.kind} を鍵の中で出した`);
    assert.ok(e.detail.batchCalls >= 1, `${label}: ${e.kind} を書く前に出した`);
  }
}
function recordOf(db: any, actionName: string, actor: string) {
  const rec = opRows(db);
  assert.equal(rec.length, 1, `${actionName}: 操作記録は 1 行`);
  assert.equal(rec[0]['action'], actionName);
  assert.equal(rec[0]['実行者'], actor);
  // 実行者（A:管理者のログインID）は記録の設計どおり（データ・IF §15.4）。それ以外の列に個人情報を入れない
  const text = JSON.stringify({ ...rec[0], 実行者: '' });
  for (const s of SENSITIVE) assert.ok(!text.includes(s), `${actionName}: 操作記録に「${s}」が入っている`);
  return JSON.parse(String(rec[0]['結果JSON']));
}

// ── A1. 操作ID が無いときは 8 本とも受け付けない ─────────────────────────────
type Run = [string, 'admin' | 'member', (l: ReturnType<typeof load>, extra: Record<string, unknown>) => unknown];
const RECORDED: Run[] = [
  ['updateMember', 'admin', (l, x) => l.entry.updateMember(admin({ id: 'M1', email: 'new@example.invalid', ...x }))],
  ['updateStaff', 'admin', (l, x) => l.entry.updateStaff(admin({ staffId: 'S1', memberId: 'B1', email: 'new@example.invalid', role: 'STAFF', status: 'ENROLLED', ...x }))],
  ['updatePersonsBatch', 'admin', (l, x) => l.gas.updatePersonsBatch_(admin({ records: [{ personKey: 'M1', personType: 'INDIVIDUAL', memberId: 'M1', email: 'new@example.invalid' }], ...x }))],
  ['removeStaffFromOffice', 'admin', (l, x) => l.entry.removeStaff(admin({ memberId: 'B1', staffId: 'S1', ...x }))],
  ['withdrawMember', 'admin', (l, x) => l.gas.withdrawMember_(admin({ memberId: 'M1', ...x }))],
  ['scheduleWithdrawMember', 'admin', (l, x) => l.gas.scheduleWithdrawMember_(admin({ memberId: 'M1', ...x }))],
  ['cancelScheduledWithdraw', 'admin', (l, x) => l.gas.cancelScheduledWithdraw_(admin({ memberId: 'M2', ...x }))],
  ['cancelWithdrawalSelf', 'member', (l, x) => l.gas.cancelWithdrawalSelf_(memberSession(x))],
];
test('8 本とも、operationId が無い・形が違うときは受け付けず、何も書かず作用も出さない（データ・IF §15.2・§15.8）', () => {
  for (const [label, boundary, run] of RECORDED) {
    for (const bad of [undefined, 'short']) {
      const db = newDb();
      const l = load(db, { boundary });
      const before = snapshot(db);
      const out = call(() => run(l, { operationId: bad }));
      assert.ok(out && out.thrown && /操作ID/.test(out.thrown), `${label} ${String(bad)}: ${JSON.stringify(out)}`);
      assert.equal(snapshot(db), before, `${label}: 何かが書かれた`);
      assert.equal(db.directWrites.count + db.batchCalls, 0, `${label}: 書き込みを呼んだ`);
      assert.equal(effects(l.deps).length, 0, `${label}: 作用を出した`);
    }
  }
});

test('8 本とも、一括書き込みが拒否されたら何も変わらず、キャッシュの消去・監査ログ・Chat も出さない（W2）', () => {
  for (const [label, boundary, run] of RECORDED) {
    const db = newDb();
    db.batchMode = 'reject';
    const l = load(db, { boundary });
    const before = snapshot(db);
    const out = call(() => run(l, { operationId: opId() }));
    assert.ok(out && out.thrown && /データは変わっていません/.test(out.thrown), `${label}: ${JSON.stringify(out)}`);
    assert.equal(snapshot(db), before, `${label}: 何かが書かれた`);
    assert.equal(db.directWrites.count, 0, `${label}: その場で書いた`);
    assert.equal(effects(l.deps).length, 0, `${label}: 作用を出した`);
    assert.equal(l.deps.lock.held, false, `${label}: 鍵を手放していない`);
  }
});

// ── A2. 会員の保存（updateMember） ────────────────────────────────────────
test('会員の保存: 会員の行と操作記録を鍵の中の 1 回で書き、監査ログ・Chat は書けた後で鍵の外（W2・W3・W5・E2）', () => {
  const db = newDb();
  const { entry, deps } = load(db);
  const id = opId();
  const out = entry.updateMember(admin({ id: 'M1', email: 'new@example.invalid', status: 'WITHDRAWAL_SCHEDULED', withdrawnDate: '2027-03-31', operationId: id }));
  assertOneBatchUnderLock(db, deps, '会員の保存');
  assert.equal(memberOf(db, 'M1')['代表メールアドレス'], 'new@example.invalid');
  assert.equal(memberOf(db, 'M1')['会員状態コード'], 'WITHDRAWAL_SCHEDULED');
  assert.deepEqual(recordOf(db, 'updateMember', 'A:' + ADMIN), { updated: true, memberId: 'M1' });
  assert.equal(out.operationId, id);
  assert.equal(out.alreadyApplied, false);
  assert.equal(out.updated, true);
  assertEffectsAfterLock(deps, '会員の保存');
  const audit = deps.events.filter((e: Ev) => e.kind === 'audit');
  assert.equal(audit.length, 1, '監査ログは 1 回');
  assert.ok(audit[0].detail.entries.some((x: any) => x.fieldName === '会員状態コード' && x.newValue === 'WITHDRAWAL_SCHEDULED'));
  assert.equal(deps.events.filter((e: Ev) => e.kind === 'chat' && e.detail.type === 'FINAL').length, 1, 'Chat の確定通知は 1 回');
  assert.equal(count(deps, 'clearAllDataCache_'), 1);
});

test('会員の保存: 同じ操作ID の 2 回目は書かず、監査ログ・Chat・キャッシュの消去を 2 回にしない（W3）', () => {
  const db = newDb();
  const { entry, deps } = load(db);
  const id = opId();
  entry.updateMember(admin({ id: 'M1', email: 'new@example.invalid', operationId: id }));
  const n = deps.events.length;
  const again = entry.updateMember(admin({ id: 'M1', email: 'new@example.invalid', operationId: id }));
  assert.equal(again.alreadyApplied, true);
  assert.equal(again.memberId, 'M1');
  assert.equal(db.batchCalls, 1);
  assert.equal(deps.events.length, n, '2 回目に作用を出した');
});

test('会員の保存（事業所）: 会員の行・職員の行（既存の変更と新しい職員の追加）・操作記録を 1 回で書く。同じ職員が 2 回なら何も書かない', () => {
  const staffPayload = [
    { id: 'R1', lastName: '★代表', firstName: '者', lastKana: 'ダイヒョウ', firstKana: 'シャ', email: 'rep2@example.invalid', role: 'REPRESENTATIVE', status: 'ENROLLED', careManagerNumber: '11111111' },
    { id: 'S1', lastName: '★職員', firstName: '太郎', lastKana: 'ショクイン', firstKana: 'タロウ', email: 'staff@example.invalid', role: 'STAFF', status: 'ENROLLED', careManagerNumber: '22222222' },
    { id: 'S2', lastName: '★退職', firstName: '三郎', lastKana: 'タイショク', firstKana: 'サブロウ', email: 'left@example.invalid', role: 'STAFF', status: 'LEFT', careManagerNumber: '33333333' },
    { id: 'N1', lastName: '★新人', firstName: '四郎', lastKana: 'シンジン', firstKana: 'シロウ', email: 'new-staff@example.invalid', role: 'STAFF', status: 'ENROLLED', careManagerNumber: '44444444' },
  ];
  {
    const db = newDb();
    const { entry, deps } = load(db);
    entry.updateMember(admin({ id: 'B1', type: 'BUSINESS', officeName: '★新しい名前', staff: staffPayload, operationId: opId() }));
    assertOneBatchUnderLock(db, deps, '事業所の保存');
    assert.equal(memberOf(db, 'B1')['勤務先名'], '★新しい名前');
    assert.equal(staffOf(db, 'R1')['メールアドレス'], 'rep2@example.invalid');
    assert.ok(staffOf(db, 'N1'), '新しい職員の行が無い');
    assert.equal(opRows(db).length, 1);
  }
  {
    const db = newDb();
    const { entry, deps } = load(db);
    const before = snapshot(db);
    const out = call(() => entry.updateMember(admin({ id: 'B1', type: 'BUSINESS', staff: [...staffPayload, staffPayload[1]], operationId: opId() })));
    assert.ok(out.thrown && /同じ職員が 2 回/.test(out.thrown), JSON.stringify(out));
    assert.equal(snapshot(db), before);
    assert.equal(db.directWrites.count, 0);
    assert.equal(effects(deps).length, 0);
  }
});

test('会員の保存: 監査ログを書けなくても保存は取り消さず、auditLogFailed と要確認の Chat で知らせる（E2）', () => {
  const db = newDb();
  const { entry, deps } = load(db, { failAudit: true });
  const out = entry.updateMember(admin({ id: 'M1', status: 'WITHDRAWAL_SCHEDULED', withdrawnDate: '2027-03-31', operationId: opId() }));
  assert.equal(out.auditLogFailed, true);
  assert.equal(memberOf(db, 'M1')['会員状態コード'], 'WITHDRAWAL_SCHEDULED', '保存は済んでいる');
  assert.ok(deps.events.some((e: Ev) => e.kind === 'chat' && e.detail.type === 'ANOMALY'), '要確認の Chat が無い');
});

// ── A3. 職員の保存（updateStaff） ─────────────────────────────────────────
test('職員の保存（代表者にする）: 本人の行・旧代表者の降格・操作記録を 1 回で書く（W2・W3）', () => {
  const db = newDb();
  const { entry, deps } = load(db);
  const id = opId();
  const out = entry.updateStaff(admin({ staffId: 'S1', memberId: 'B1', role: 'REPRESENTATIVE', status: 'ENROLLED', operationId: id }));
  assertOneBatchUnderLock(db, deps, '代表者にする');
  assert.equal(staffOf(db, 'S1')['職員権限コード'], 'REPRESENTATIVE');
  assert.equal(staffOf(db, 'R1')['職員権限コード'], 'ADMIN', '旧代表者を降格していない');
  assert.deepEqual(recordOf(db, 'updateStaff', 'A:' + ADMIN), { updated: true, staffId: 'S1', memberId: 'B1', status: 'ENROLLED', role: 'REPRESENTATIVE' });
  assert.equal(out.role, 'REPRESENTATIVE');
  assert.equal(out.operationId, id);
  assertEffectsAfterLock(deps, '代表者にする');
  assert.equal(deps.events.filter((e: Ev) => e.kind === 'chat' && e.detail.type === 'FINAL' && e.detail.memberId === 'B1').length, 1);
});

test('職員の保存（退職にする）: 本人の行・認証アカウントの停止・現職の役員の退任を 1 回で書く。在籍に戻すと認証を復旧する', () => {
  {
    const db = newDb();
    const { entry, deps } = load(db);
    entry.updateStaff(admin({ staffId: 'S1', memberId: 'B1', role: 'STAFF', status: 'LEFT', operationId: opId() }));
    assertOneBatchUnderLock(db, deps, '退職にする');
    assert.equal(staffOf(db, 'S1')['職員状態コード'], 'LEFT');
    assert.equal(authOf(db, 'A-S1')['アカウント有効フラグ'], false, '認証アカウントを止めていない');
    assert.ok(String(officerOf(db, 'O1')['退任日'] || ''), '役員を退任させていない');
  }
  {
    const db = newDb();
    const { entry, deps } = load(db);
    entry.updateStaff(admin({ staffId: 'S2', memberId: 'B1', role: 'STAFF', status: 'ENROLLED', operationId: opId() }));
    assertOneBatchUnderLock(db, deps, '在籍に戻す');
    assert.equal(staffOf(db, 'S2')['職員状態コード'], 'ENROLLED');
    assert.equal(authOf(db, 'A-S2')['アカウント有効フラグ'], true, '認証アカウントを戻していない');
  }
});

test('職員の保存: 確認に落ちたら旧代表者の降格も書かない（以前は降格を先に書いていた・W1）', () => {
  const db = newDb();
  const { entry, deps } = load(db);
  const before = snapshot(db);
  const out = call(() => entry.updateStaff(admin({ staffId: 'S1', memberId: 'B1', role: 'REPRESENTATIVE', status: 'EVIL', operationId: opId() })));
  assert.ok(out.thrown && /職員状態の値が不正/.test(out.thrown), JSON.stringify(out));
  assert.equal(snapshot(db), before, '旧代表者だけが降格された');
  assert.equal(db.directWrites.count, 0);
  assert.equal(effects(deps).length, 0);
});

test('職員の保存: 同じ操作ID の 2 回目は書かず作用も出さない。変更申請の承認の計画は今どおり権限・状態を受け付けない', () => {
  const db = newDb();
  const { gas, entry, deps } = load(db);
  const id = opId();
  entry.updateStaff(admin({ staffId: 'S1', memberId: 'B1', email: 'new@example.invalid', role: 'STAFF', status: 'ENROLLED', operationId: id }));
  const n = deps.events.length;
  const again = entry.updateStaff(admin({ staffId: 'S1', memberId: 'B1', email: 'new@example.invalid', role: 'STAFF', status: 'ENROLLED', operationId: id }));
  assert.equal(again.alreadyApplied, true);
  assert.equal(db.batchCalls, 1);
  assert.equal(deps.events.length, n);
  const tx = gas.createSheetWriteTx_(db);
  assert.throws(() => gas.updateStaff_({ staffId: 'S1', memberId: 'B1', status: 'LEFT' }, tx), /権限・状態の変更は書き込み計画に積めません/);
});

// ── A4. 一括編集（updatePersonsBatch） ───────────────────────────────────
const personBatch = () => [
  { personKey: 'M1', personType: 'INDIVIDUAL', memberId: 'M1', email: 'm1-new@example.invalid', status: 'WITHDRAWN', withdrawnDate: '2026-12-20' },
  { personKey: 'S1', personType: 'OFFICE_STAFF', staffId: 'S1', email: 's1-new@example.invalid', status: 'LEFT' },
];
test('一括編集: 全員分の会員・職員の行と認証の停止・操作記録を 1 回で書き、監査ログは書けた後で鍵の外', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const id = opId();
  const out = gas.updatePersonsBatch_(admin({ records: personBatch(), operationId: id }));
  assertOneBatchUnderLock(db, deps, '一括編集');
  assert.equal(memberOf(db, 'M1')['会員状態コード'], 'WITHDRAWN');
  assert.equal(authOf(db, 'A-M1')['アカウント有効フラグ'], false);
  assert.equal(staffOf(db, 'S1')['職員状態コード'], 'LEFT');
  assert.equal(authOf(db, 'A-S1')['アカウント有効フラグ'], false);
  assert.deepEqual(recordOf(db, 'updatePersonsBatch', 'A:' + ADMIN), { updatedCount: 2 });
  assert.equal(out.updatedCount, 2);
  assert.equal(out.operationId, id);
  assertEffectsAfterLock(deps, '一括編集');
  assert.equal(count(deps, 'audit'), 1, '監査ログ（会員の状態の変更）が無い');
});

test('一括編集: 1 人でも確認に落ちたら何も書かない（以前は前の人が保存済みになった）。同じ人が 2 回でも断る', () => {
  for (const records of [
    [...personBatch(), { personKey: 'M2', personType: 'INDIVIDUAL', memberId: 'M2', email: 'not-an-email' }],
    [...personBatch(), { personKey: 'M1', personType: 'INDIVIDUAL', memberId: 'M1', email: 'again@example.invalid' }],
  ]) {
    const db = newDb();
    const { gas, deps } = load(db);
    const before = snapshot(db);
    const out = call(() => gas.updatePersonsBatch_(admin({ records, operationId: opId() })));
    assert.ok(out.thrown && /件目/.test(out.thrown), JSON.stringify(out));
    assert.ok(/どの行も保存していません/.test(out.thrown), out.thrown);
    assert.equal(snapshot(db), before, '一部だけ保存された');
    assert.equal(db.directWrites.count, 0);
    assert.equal(effects(deps).length, 0);
  }
});

// ── A5. 除籍・退会・退会予約・その取消 ─────────────────────────────────────
test('除籍: 職員の行と認証の停止・操作記録を 1 回で書き、2 回目（同じ操作ID）は「既に除籍済み」で断らずに最初の結果を返す', () => {
  const db = newDb();
  const { entry, deps } = load(db);
  const id = opId();
  const out = entry.removeStaff(admin({ memberId: 'B1', staffId: 'S1', operationId: id }));
  assertOneBatchUnderLock(db, deps, '除籍');
  assert.equal(staffOf(db, 'S1')['職員状態コード'], 'LEFT');
  assert.equal(authOf(db, 'A-S1')['アカウント有効フラグ'], false);
  assert.deepEqual(recordOf(db, 'removeStaffFromOffice', 'A:' + ADMIN), { removed: true, memberId: 'B1', staffId: 'S1', withdrawnDate: '2026-12-20' });
  assertEffectsAfterLock(deps, '除籍');
  assert.equal(deps.events.filter((e: Ev) => e.kind === 'chat' && e.detail.type === 'FINAL').length, 1);
  const n = deps.events.length;
  const again = entry.removeStaff(admin({ memberId: 'B1', staffId: 'S1', operationId: id }));
  assert.equal(again.alreadyApplied, true);
  assert.equal(again.removed, true);
  assert.equal(deps.events.length, n);
  const other = call(() => entry.removeStaff(admin({ memberId: 'B1', staffId: 'S1', operationId: opId() })));
  assert.ok(other.thrown && /既に除籍済み/.test(other.thrown), '別の操作ID は今どおり断る');
});

test('退会（管理）: 会員の行と認証の停止・操作記録を 1 回で書き、同じ操作ID の 2 回目は最初の結果を返す', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const id = opId();
  const out = gas.withdrawMember_(admin({ memberId: 'M1', operationId: id }));
  assertOneBatchUnderLock(db, deps, '退会');
  assert.equal(memberOf(db, 'M1')['会員状態コード'], 'WITHDRAWN');
  assert.equal(dateOf(memberOf(db, 'M1')['退会日']), '2026-12-20');
  assert.equal(memberOf(db, 'M1')['削除フラグ'], false);
  assert.equal(memberOf(db, 'M1')['姓'], '★本人', '関係しない列を書き換えた');
  assert.equal(authOf(db, 'A-M1')['アカウント有効フラグ'], false);
  assert.deepEqual(recordOf(db, 'withdrawMember', 'A:' + ADMIN), { withdrawn: true, memberId: 'M1', withdrawnDate: '2026-12-20' });
  assert.equal(out.operationId, id);
  assertEffectsAfterLock(deps, '退会');
  assert.equal(deps.events.filter((e: Ev) => e.kind === 'chat' && e.detail.type === 'FINAL').length, 1);
  const n = deps.events.length;
  const again = gas.withdrawMember_(admin({ memberId: 'M1', operationId: id }));
  assert.equal(again.alreadyApplied, true);
  assert.equal(again.withdrawnDate, '2026-12-20');
  assert.equal(deps.events.length, n);
  const other = call(() => gas.withdrawMember_(admin({ memberId: 'M1', operationId: opId() })));
  assert.ok(other.thrown && /既に退会済み/.test(other.thrown));
});

test('退会予約・その取消（管理）: 会員の行と操作記録を 1 回で書き、同じ操作ID の 2 回目は最初の結果を返す', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const id = opId();
  const out = gas.scheduleWithdrawMember_(admin({ memberId: 'M1', operationId: id }));
  assertOneBatchUnderLock(db, deps, '退会予約');
  assert.equal(memberOf(db, 'M1')['会員状態コード'], 'WITHDRAWAL_SCHEDULED');
  assert.equal(out.scheduled, true);
  assert.equal(out.withdrawnDate, dateOf(memberOf(db, 'M1')['退会日']));
  assert.equal(gas.scheduleWithdrawMember_(admin({ memberId: 'M1', operationId: id })).alreadyApplied, true);
  assert.equal(db.batchCalls, 1);
  assertEffectsAfterLock(deps, '退会予約');

  const db2 = newDb();
  const l2 = load(db2);
  const id2 = opId();
  const c = l2.gas.cancelScheduledWithdraw_(admin({ memberId: 'M2', operationId: id2 }));
  assertOneBatchUnderLock(db2, l2.deps, '退会予約の取消');
  assert.equal(memberOf(db2, 'M2')['会員状態コード'], 'ACTIVE');
  assert.equal(memberOf(db2, 'M2')['退会日'], '');
  assert.deepEqual(recordOf(db2, 'cancelScheduledWithdraw', 'A:' + ADMIN), { cancelled: true, memberId: 'M2' });
  assert.equal(c.cancelled, true);
  assert.equal(l2.gas.cancelScheduledWithdraw_(admin({ memberId: 'M2', operationId: id2 })).alreadyApplied, true);
  const other = call(() => l2.gas.cancelScheduledWithdraw_(admin({ memberId: 'M2', operationId: opId() })));
  assert.ok(other.thrown && /退会予定ではありません/.test(other.thrown));
});

// ── A6. 会員本人の退会の取消（cancelWithdrawalSelf） ──────────────────────
test('退会の取消（会員）: 会員の行と操作記録を 1 回で書き、同じ操作ID の 2 回目は最初の結果を返す（§9.2）', () => {
  const db = newDb();
  const { gas, deps } = load(db, { boundary: 'member' });
  const id = opId();
  const out = gas.cancelWithdrawalSelf_(memberSession({ operationId: id }));
  assertOneBatchUnderLock(db, deps, '退会の取消');
  assert.equal(memberOf(db, 'M2')['会員状態コード'], 'ACTIVE');
  assert.equal(memberOf(db, 'M2')['退会日'], '');
  assert.deepEqual(recordOf(db, 'cancelWithdrawalSelf', 'M:M2'), { canceled: true, memberId: 'M2' });
  assert.equal(out.canceled, true);
  assert.equal(out.operationId, id);
  assertEffectsAfterLock(deps, '退会の取消');
  const again = gas.cancelWithdrawalSelf_(memberSession({ operationId: id }));
  assert.equal(again.alreadyApplied, true);
  assert.equal(db.batchCalls, 1);
});

test('退会の取消（会員）: パスワード違い・退会予定でない・事業所の代表者でないときは何も書かない', () => {
  const cases: Array<[Record<string, unknown>, RegExp]> = [
    [{ password: 'pw-ng' }, /パスワードが正しくありません/],
    [{ loginId: '11111111', memberId: 'B1', staffId: 'R1', __memberSession: { memberId: 'B1', staffId: 'R1', loginId: '11111111' } }, /退会申請中ではありません/],
  ];
  for (const [over, re] of cases) {
    const db = newDb();
    const { gas, deps } = load(db, { boundary: 'member' });
    const before = snapshot(db);
    const out = call(() => gas.cancelWithdrawalSelf_(memberSession({ ...over, operationId: opId() })));
    assert.ok(out.thrown && re.test(out.thrown), JSON.stringify(out));
    assert.equal(snapshot(db), before);
    assert.equal(effects(deps).length, 0);
  }
  const db = newDb();
  db.sheets['T_会員'].values[3][MEMBER_H.indexOf('会員状態コード')] = 'WITHDRAWAL_SCHEDULED';
  const { gas } = load(db, { boundary: 'member' });
  const before = snapshot(db);
  const out = call(() => gas.cancelWithdrawalSelf_({ loginId: '22222222', password: 'pw-ok', memberId: 'B1', staffId: 'S1',
    __memberSession: { memberId: 'B1', staffId: 'S1', loginId: '22222222' }, operationId: opId() }));
  assert.ok(out.thrown && /代表者のみ/.test(out.thrown), JSON.stringify(out));
  assert.equal(snapshot(db), before);
});

// ── B. 認証の 3 本（操作ID を当てない・docs/340 §11.4） ───────────────────────
test('パスワードの再発行: 鍵の中の 1 回の一括書き込みで、ソルトとハッシュを同じ回に書く。記録・監査ログにパスワードを出さない', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const out = gas.adminResetMemberPassword_(admin({ authId: 'A-M1' }));
  assertOneBatchUnderLock(db, deps, '再発行');
  const a = authOf(db, 'A-M1');
  assert.equal(a['パスワードハッシュ'], `hash(${out.newPassword}|${a['パスワードソルト']})`, 'ハッシュとソルトが食い違う');
  assert.equal(a['ロック状態'], false);
  assert.equal(a['ログイン失敗回数'], 0);
  assert.equal(out.loginId, '12345678');
  assert.equal(opRows(db).length, 0, '操作記録を書いた（認証は当てない）');
  const audit = deps.events.filter((e: Ev) => e.kind === 'audit');
  assert.equal(audit.length, 1);
  assert.equal(audit[0].detail.locked, false, '監査ログを鍵の中で書いた');
  const text = JSON.stringify(audit);
  for (const s of [out.newPassword, a['パスワードハッシュ'], a['パスワードソルト']]) assert.ok(!text.includes(String(s)), '監査ログに秘密値');
});

test('パスワードの再発行: 一括書き込みが拒否されたら何も変えず、パスワードも返さない', () => {
  const db = newDb();
  db.batchMode = 'reject';
  const { gas, deps } = load(db);
  const before = snapshot(db);
  const out = call(() => gas.adminResetMemberPassword_(admin({ authId: 'A-M1' })));
  assert.ok(out.thrown, JSON.stringify(out));
  assert.equal(snapshot(db), before);
  assert.equal(count(deps, 'audit'), 0);
  assert.equal(deps.lock.held, false);
});

test('ロックの解除・資格の発行: 監査ログは鍵を手放してから書く（W5）', () => {
  {
    const db = newDb();
    const { gas, deps } = load(db);
    gas.adminUnlockMemberAccount_(admin({ authId: 'A-M1' }));
    assert.equal(authOf(db, 'A-M1')['ロック状態'], false);
    const audit = deps.events.filter((e: Ev) => e.kind === 'audit');
    assert.equal(audit.length, 1);
    assert.equal(audit[0].detail.locked, false, 'ロック解除の監査ログを鍵の中で書いた');
    assert.equal(count(deps, 'clearAllDataCache_'), 1);
    assert.equal(deps.events.find((e: Ev) => e.kind === 'clearAllDataCache_')!.detail.locked, false);
  }
  {
    const db = newDb();
    db.sheets['T_認証アカウント'].values.splice(4, 1); // S1 の認証アカウントを無くす
    const { gas, deps } = load(db);
    const out = gas.adminIssueMemberCredential_(admin({ memberId: 'B1', staffId: 'S1' }));
    assert.ok(out.newPassword && out.loginId);
    const audit = deps.events.filter((e: Ev) => e.kind === 'audit');
    assert.equal(audit.length, 1);
    assert.equal(audit[0].detail.locked, false, '資格の発行の監査ログを鍵の中で書いた');
    assert.ok(!JSON.stringify(audit).includes(out.newPassword));
    const again = call(() => gas.adminIssueMemberCredential_(admin({ memberId: 'B1', staffId: 'S1' })));
    assert.ok(again.thrown && /既に認証アカウントがあります/.test(again.thrown), '2 回目は今どおり断る');
  }
});

// ── C. 配線 ─────────────────────────────────────────────────────────────
test('配線: 入口は新しい関数を呼び、Chat を入口で出さない（書けた後・新しく書いたときだけ関数の中で出す）', () => {
  const dispatch = fn('processApiRequest');
  const branch = (name: string) => {
    const at = dispatch.indexOf(`if (action === '${name}') {`);
    assert.notEqual(at, -1, name);
    return dispatch.slice(at, dispatch.indexOf('\n    }', at));
  };
  assert.ok(branch('updateMember').includes('adminUpdateMember_(parsedPayload)'));
  assert.ok(branch('updateStaff').includes('adminUpdateStaff_(parsedPayload)'));
  assert.ok(branch('removeStaffFromOffice').includes('adminRemoveStaffFromOffice_(parsedPayload)'));
  for (const name of ['updateMember', 'updateStaff', 'removeStaffFromOffice', 'withdrawMember']) {
    assert.ok(!branch(name).includes('notifyMembershipChatForMember_'), `${name}: 入口で Chat を出している（同じ操作ID の 2 回目にも出る）`);
  }
});

test('配線: 画面は 8 本に操作ID をつけて送り、通信が失敗したときだけ照会する', () => {
  const api = readSrc('src/services/api.ts');
  for (const name of ['updateMember', 'updateStaff', 'updatePersonsBatch', 'removeStaffFromOffice', 'withdrawMember',
    'scheduleWithdrawMember', 'cancelScheduledWithdraw', 'cancelWithdrawalSelf']) {
    const at = api.indexOf(`async ${name}(`);
    assert.notEqual(at, -1, name);
    const body = api.slice(at, api.indexOf('\n  }\n', at));
    assert.ok(/submitWithOutcomeCheck|submitMemberAdminWrite/.test(body), `${name}: submitWithOutcomeCheck を使っていない`);
    assert.ok(body.includes('operationId') || body.includes('Ops.idFor') || body.includes('submitMemberAdminWrite'), `${name}: 操作ID をつけていない`);
  }
});

test('配線: ボタンは送信中に止める（同期の印）。削除は通信が途切れたら削除ログを確かめるよう示す', () => {
  for (const file of ['src/components/MemberDetailAdmin.tsx', 'src/components/StaffDetailAdmin.tsx', 'src/MemberBatchEditor.tsx', 'src/components/MemberDeleteConsole.tsx']) {
    assert.ok(readSrc(file).includes('useSubmitGuard'), `${file}: useSubmitGuard を使っていない`);
  }
  const form = readSrc('src/components/MemberForm.tsx');
  const at = form.indexOf('const handleCancelWithdrawal');
  assert.notEqual(at, -1);
  assert.ok(/handleCancelWithdrawal = \(\) => \w+\.current!\.run\(/.test(form), '退会の取消が同期の印で止めていない');
  const del = readSrc('src/components/MemberDeleteConsole.tsx');
  assert.ok(del.includes('isGasTransportError'), '通信の失敗を見分けていない');
  assert.ok(del.includes('削除ログ'), '削除ログを確かめるよう示していない');
});

// ── 会員の物理削除の鍵（2026-12-20 operator 判断「入れる」・docs/340 §11.3） ───────────────
// 行を別の表へ移す途中に同じ表への別の書き込みが入ると、その書き込みが消えうる。
// 実関数を取り出し、呼ぶ部品だけを偽物にして「対象の確かめから移動まで鍵の中」「失敗しても鍵を放す」を確かめる。
function loadDeleteMember(opts: { cascadeThrows?: boolean } = {}) {
  const events: string[] = [];
  const lock = { held: false, acquired: 0 };
  const deps: any = { events, lock, opts };
  const body = `
    var LOCK_WAIT_TIMEOUT_MS = 30000;
    var LockService = { getScriptLock: function() { return {
      waitLock: function() { deps.lock.held = true; deps.lock.acquired += 1; deps.events.push('lock'); },
      tryLock: function() { deps.lock.held = true; deps.lock.acquired += 1; deps.events.push('lock'); return true; },
      releaseLock: function() { deps.lock.held = false; deps.events.push('unlock'); },
    }; } };
    var Utilities = { getUuid: function() { return 'LOG-1'; } };
    function mark(name) { deps.events.push(name + (deps.lock.held ? '@locked' : '@open')); }
    function getOrCreateDatabase_() { return { getSheetByName: function() { return {}; } }; }
    function initializeSchemaIfNeeded_() { mark('schema'); }
    function normalizeDeleteTargetKeys_(p) { return p.targetKeys; }
    function buildLogicalDeletePlan_(ss, keys) { mark('plan'); return { targets: keys, targetKeys: keys, memberIds: keys, staffIds: [], authIds: [], counts: {}, retainedCounts: {} }; }
    function getRowsAsObjects_(ss, t) { mark('read'); return []; }
    function addDeleteLogSheet_() {}
    function checkAdminBySession_() { return { loginId: 'admin@example.invalid' }; }
    function appendRowsByHeaders_() { mark('deleteLog'); }
    function runDeleteCascade_() { mark('cascade'); if (deps.opts.cascadeThrows) throw new Error('cascade failed'); return { moved: 1 }; }
    function clearAllDataCache_() { mark('clearCache'); }
    function clearAdminDashboardCache_() { mark('clearCache'); }
    function clearTrainingManagementCache_() { mark('clearCache'); }
    ${fn('executeDeleteMember_')}
    ${fn('executeDeleteMemberLocked_')}
    return { executeDeleteMember_: executeDeleteMember_ };
  `;
  return { gas: new Function('deps', body)(deps), deps };
}

test('会員の物理削除: 対象の確かめ・削除ログ・行の移動を 1 つの鍵の中で行い、キャッシュの消去は鍵を放した後（operator 判断・docs/340 §11.3）', () => {
  const { gas, deps } = loadDeleteMember();
  const out = gas.executeDeleteMember_({ confirmText: '論理削除', targetKeys: ['M1'] });
  assert.equal(out.logId, 'LOG-1');
  assert.equal(deps.lock.acquired, 1, '鍵を 1 回取る');
  for (const step of ['plan', 'read', 'deleteLog', 'cascade']) {
    assert.ok(deps.events.includes(`${step}@locked`), `${step} を鍵の外で行っている: ${deps.events.join(' ')}`);
  }
  assert.ok(!deps.events.some((e: string) => e === 'clearCache@locked'), 'キャッシュの消去は鍵を放した後');
  assert.ok(!deps.events.some((e: string) => e === 'schema@locked'), 'スキーマ整備は同じ鍵を取るので鍵の前');
  assert.equal(deps.lock.held, false);
});

test('会員の物理削除: 途中で失敗しても鍵を放す。確認の文言が違えば鍵を取らずに断る', () => {
  {
    const { gas, deps } = loadDeleteMember({ cascadeThrows: true });
    assert.throws(() => gas.executeDeleteMember_({ confirmText: '論理削除', targetKeys: ['M1'] }), /cascade failed/);
    assert.equal(deps.lock.held, false, '失敗しても鍵を放す');
    assert.ok(!deps.events.some((e: string) => e.startsWith('clearCache')), '失敗したらキャッシュを消さない（成功を装わない）');
  }
  const { gas, deps } = loadDeleteMember();
  assert.throws(() => gas.executeDeleteMember_({ confirmText: 'ちがう', targetKeys: ['M1'] }), /確認テキスト/);
  assert.equal(deps.lock.acquired, 0);
});
