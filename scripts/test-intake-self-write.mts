/**
 * 2026-12-20 公開の受付 2 本と会員本人の操作 2 本を、書き込みの原則（TRD §3.3 W1〜W8・データ・IF §15.6）に合わせる（docs/340 §9.5・段 4 の 6 回目）。
 *
 * A. 公開の入会申込（submitMemberApplication_）・変更申請（submitPublicChangeRequest_。退会申請を含む）:
 *    operationId 必須。申請の行と操作記録を鍵の中で 1 回の一括書き込みで書く。同じ操作ID の 2 回目は書かずに最初の結果を返す
 *    （申請が 2 件にならない）。受付メール・Chat は書けた後・鍵の外・新しく書いたときだけ。受付メールの失敗で受付を失敗にしない。
 * B. 会員本人の退会申請（withdrawSelf_）・情報変更（updateMemberSelf_）: operationId 必須。会員の行（と職員の行）と操作記録を
 *    鍵の中で 1 回の一括書き込みで書く。同じ操作ID の 2 回目は書かずに最初の結果を返す。Chat・キャッシュの消去は書けた後・鍵の外。
 *
 * gas-src の実関数を取り出して、偽のスプレッドシートと偽の Sheets API（全部反映か、何も反映しないか）で動かす（ミラーにしない・AGENTS L3.1）。
 * メール・Chat・設定・パスワードの照合は記録するだけの偽物。画面の配線だけ文字列で確かめる。
 *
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
const source = process.env.GAS_SOURCE_ROOT ? readGasSource(process.env.GAS_SOURCE_ROOT) : readGasSource();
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

const schemaEnv = `var テーブル定義 = {};
  ${block(source, "テーブル定義['T_変更申請'] = ")};
  ${block(source, "テーブル定義['T_操作記録'] = ")};`;
const SCHEMA = new Function(`${schemaEnv}; return テーブル定義;`)() as Record<string, string[]>;
const CR_H = SCHEMA['T_変更申請'];
const OP_H = SCHEMA['T_操作記録'];
const tableDefStart = source.indexOf('var テーブル定義 = {');
assert.notEqual(tableDefStart, -1);
const tableDef = (name: string) => {
  const head = `  ${name}: `;
  const at = source.indexOf(head, tableDefStart);
  assert.notEqual(at, -1, `${name} の定義が無い`);
  return new Function(`return ${blockAt(source, at, head).slice(head.length)};`)() as string[];
};
const MEMBER_H = tableDef('T_会員');
const AUTH_H = tableDef('T_認証アカウント');
const STAFF_H = tableDef('T_事業所職員');

const rowFrom = (headers: string[], obj: Record<string, unknown>) => headers.map((h) => (obj[h] === undefined ? '' : obj[h]));
const memberRow = (over: Record<string, unknown> = {}) => rowFrom(MEMBER_H, {
  会員ID: 'M1', 会員種別コード: 'INDIVIDUAL', 会員状態コード: 'ACTIVE', 入会日: '2020-04-01', 退会日: '', 退会処理日: '',
  姓: '★本人', 名: '花子', セイ: 'ホンニン', メイ: 'ハナコ', 介護支援専門員番号: '12345678', 代表メールアドレス: 'member@example.invalid',
  携帯電話番号: '090-0000-0000', 勤務先名: '★事業所', 勤務先郵便番号: '573-0000', 勤務先都道府県: '大阪府', 勤務先市区町村: '枚方市',
  勤務先住所: '1-1', 勤務先電話番号: '072-000-0000', 発送方法コード: 'EMAIL', 郵送先区分コード: 'OFFICE',
  削除フラグ: false, 作成日時: '2020-04-01T00:00:00.000Z', 更新日時: '2020-04-01T00:00:00.000Z', ...over,
});
const bizMemberRow = (over: Record<string, unknown> = {}) => memberRow({
  会員ID: 'B1', 会員種別コード: 'BUSINESS', 姓: '', 名: '', セイ: '', メイ: '', 介護支援専門員番号: '', 発送方法コード: '', 郵送先区分コード: '',
  代表メールアドレス: 'office@example.invalid', 職員数上限: 5, ...over,
});
const authRow = (loginId: string, memberId: string, staffId = '') => rowFrom(AUTH_H, {
  認証ID: 'A-' + loginId, 認証方式: 'PASSWORD', ログインID: loginId, 会員ID: memberId, 職員ID: staffId, パスワードハッシュ: 'hash', パスワードソルト: 'salt',
  アカウント有効フラグ: true, ロック状態: false, 削除フラグ: false, 作成日時: '2020-04-01T00:00:00.000Z', 更新日時: '2020-04-01T00:00:00.000Z',
});
const staffRow = (over: Record<string, unknown>) => {
  const merged: Record<string, unknown> = {
    会員ID: 'B1', 職員権限コード: 'STAFF', 職員状態コード: 'ENROLLED', 入会日: '2020-04-01', 退会日: '', メール配信希望コード: 'YES',
    削除フラグ: false, 作成日時: '2020-04-01T00:00:00.000Z', 更新日時: '2020-04-01T00:00:00.000Z', ...over,
  };
  if (merged['氏名'] === undefined) merged['氏名'] = `${merged['姓']} ${merged['名']}`;
  if (merged['フリガナ'] === undefined) merged['フリガナ'] = `${merged['セイ'] || ''} ${merged['メイ'] || ''}`.trim();
  return rowFrom(STAFF_H, merged);
};

function newDb(opts: { crHeaders?: string[] } = {}) {
  return fakeDb({
    T_変更申請: [opts.crHeaders || CR_H],
    T_操作記録: [OP_H],
    T_会員: [MEMBER_H, memberRow(), bizMemberRow()],
    T_認証アカウント: [AUTH_H, authRow('12345678', 'M1'), authRow('11111111', 'B1', 'R1'), authRow('22222222', 'B1', 'S1')],
    T_事業所職員: [STAFF_H,
      staffRow({ 職員ID: 'R1', 姓: '★代表', 名: '者', セイ: 'ダイヒョウ', メイ: 'シャ', メールアドレス: 'rep@example.invalid', 介護支援専門員番号: '11111111', 職員権限コード: 'REPRESENTATIVE' }),
      staffRow({ 職員ID: 'S1', 姓: '★職員', 名: '太郎', セイ: 'ショクイン', メイ: 'タロウ', メールアドレス: 'staff@example.invalid', 介護支援専門員番号: '22222222' }),
    ],
  });
}

type Ev = { kind: string; detail?: any };
type LoadOpts = { failReceipt?: boolean; boundary?: string; stored?: Record<string, unknown> };
function load(db: ReturnType<typeof newDb>, opts: LoadOpts = {}) {
  const events: Ev[] = [];
  const lock = { held: false };
  const deps: any = {
    db, rowsOf, events, lock, failReceipt: !!opts.failReceipt, tokenSeq: 0, uuidSeq: 0,
    stored: opts.stored || { memberId: 'M1', memberType: 'INDIVIDUAL', purpose: 'update', contactEmail: 'member@example.invalid', applicantName: '★本人 花子' },
    batch: (requests: any[]) => { const r = applyBatch(db, requests); events.push({ kind: 'batch', detail: { ok: r.ok } }); return r; },
    crCount: () => rowsOf(db, 'T_変更申請').length,
  };
  const env = `
    var deps = arguments[0];
    var APP_SECURITY_BOUNDARY = ${JSON.stringify(opts.boundary || 'public')};
    var LOCK_WAIT_TIMEOUT_MS = 10000;
    ${block(source, 'var TEXT_FORMAT_COLUMNS_ = ')};
    ${(source.match(/^var OPERATION_RECORD_TABLE_ = .*;$/m) || [''])[0]}
    ${(source.match(/^var NO_OFFICE_AFFILIATION_LABEL_ = .*;$/m) || [''])[0]}
    ${(source.match(/^var CM_NUMBER_RELAXED_RE_ = .*;$/m) || [''])[0]}
    ${(source.match(/^var CM_NUMBER_STRICT_RE_ = .*;$/m) || [''])[0]}
    ${block(source, 'var MEMBER_WRITABLE_FIELDS_ = ')};
    ${(source.match(/^var STAFF_WRITABLE_FIELDS_SELF_ = .*;$/m) || [''])[0]}
    ${block(source, 'var PUBLIC_INDIVIDUAL_UPDATE_ALLOWLIST_ = ')};
    ${block(source, 'var PUBLIC_BUSINESS_UPDATE_ALLOWLIST_ = ')};
    ${(source.match(/^var PUBLIC_SUPPORT_UPDATE_ALLOWLIST_ = [\s\S]*?^\}\);$/m) || [''])[0]}
    ${block(source, 'var PUBLIC_UPDATE_ALLOWLIST_BY_TYPE_ = ')};
    var テーブル定義 = { T_変更申請: ${JSON.stringify(CR_H)} };
    var SpreadsheetApp = { flush: function() {} };
    var ScriptApp = { getOAuthToken: function() { return 'token'; } };
    var Logger = { log: function() {} };
    var Utilities = { formatDate: function() { return '2026-12-20'; }, getUuid: function() { return 'uuid-' + String(++deps.uuidSeq); } };
    var LockService = { getScriptLock: function() { return {
      waitLock: function() { deps.lock.held = true; deps.events.push({ kind: 'lock' }); },
      tryLock: function() { deps.lock.held = true; deps.events.push({ kind: 'lock' }); return true; },
      releaseLock: function() { deps.lock.held = false; deps.events.push({ kind: 'unlock' }); },
    }; } };
    // 結果が不明なときの確かめ（操作記録の A 列を API で読む）。ここでは書けた内容を返す
    var UrlFetchApp = { fetch: function() {
      var s = deps.db.sheets['T_操作記録'];
      var v = s ? s.values.map(function(r) { return [r[0]]; }) : [];
      return { getResponseCode: function() { return 200; }, getContentText: function() { return JSON.stringify({ values: v }); } };
    } };
    function getOrCreateDatabase_() { return deps.db; }
    function getRowsAsObjects_(ss, name) { return deps.rowsOf(ss, name); }
    function sheetsApiBatchUpdate_(id, requests) { return deps.batch(requests); }
    function clearAllDataCache_() { deps.events.push({ kind: 'clearAllDataCache_', detail: { locked: deps.lock.held } }); }
    function clearAdminDashboardCache_() { deps.events.push({ kind: 'clearAdminDashboardCache_', detail: { locked: deps.lock.held } }); }
    function clearTrainingManagementCache_() { deps.events.push({ kind: 'clearTrainingManagementCache_', detail: { locked: deps.lock.held } }); }
    function isKnownMasterCode_(ss, masterName, code) { return !!code && code !== 'EVIL'; }
    function hasMasterOption_(ss, masterName, code) { return !!code; }
    function assertPublicPortalIntakeOpen_() {}
    function consumePublicSubmissionQuota_(kind, key) { deps.events.push({ kind: 'quota', detail: { kind: kind } }); }
    function consumePublicStaffMatchQuota_() { return true; }
    function verifyPublicIdentityToken_(token) { return token === 'ok-token' ? deps.stored : null; }
    function generatePublicActionToken_() { deps.tokenSeq += 1; return 'tok' + String(deps.tokenSeq) + 'abcdefgh'; }
    function getOrCreateSheet_() { throw new Error('表はある（作らない）'); }
    function writeSheetHeaders_() { throw new Error('表はある（作らない）'); }
    function memberTypeLabel_(t) { return t; }
    function chatMembershipRequestTypeLabel_() { return '手続'; }
    function buildChangeSummaryText_() { return ''; }
    // 直す前の書き方（その場で行を足す）。直した後は呼ばれない
    function appendRowsByHeaders_(ss, name, objs) {
      var s = ss.getSheetByName(name);
      objs.forEach(function(o) { s.values.push(s.values[0].map(function(h) { return o[h] === undefined ? '' : o[h]; })); });
      ss.directWrites.count += 1;
      deps.events.push({ kind: 'directAppend:' + name });
    }
    function sendApplicationReceiptMail_(ss, params) {
      if (deps.failReceipt) throw new Error('受付メールの文面が設定されていない（偽物）');
      deps.events.push({ kind: 'receiptMail', detail: { to: params.contactEmail, requestId: params.requestId, crCount: deps.crCount(), locked: deps.lock.held } });
    }
    function notifyMembershipChatSafely_(ss, type, ctx) {
      deps.events.push({ kind: 'chat', detail: { type: type, crCount: deps.crCount(), locked: deps.lock.held } });
    }
    function notifyMembershipChatForMember_(ss, type, memberId, details) {
      deps.events.push({ kind: 'chat', detail: { type: type, memberId: memberId, crCount: deps.crCount(), locked: deps.lock.held } });
    }
    // 会員マイページの本人は、入口（10_api_entry）でセッションから決まった値。ここでは渡した値をそのまま使う
    function resolveMemberPrincipalPayload_(payload) { return payload; }
    function verifyPassword_(password) { return { match: password === 'pw-ok' }; }
    function appendAdminAuditLog_() { throw new Error('会員本人の操作で監査ログを書かない'); }
    function validateBusinessStaffRoleTransition_() { throw new Error('会員本人の操作で管理者の権限の検査を通さない'); }
    function checkAdminBySession_() { throw new Error('会員本人の操作で管理者セッションを見ない'); }
  `;
  const names = [
    // A. 公開の受付
    'submitMemberApplication_', 'enqueueMemberApplicationChangeRequest_', 'validateMemberApplicationPayload_',
    'resolveBusinessApplicationRepresentativeEmail_', 'joinHumanNameParts_', 'submitPublicChangeRequest_',
    'findPublicEnrolledStaffByIdentity_', 'normalizeCmNumberForKey_', 'publicUpdateAllowlistFor_',
    // B. 会員本人の操作
    'withdrawSelf_', 'withdrawSelfByPrincipal_', 'updateMemberSelf_', 'updateMemberSelfByPrincipal_',
    'saveMemberCore_', 'syncBusinessStaffRows_', 'upsertStaffRow_', 'getBusinessStaffRowsByMember_',
    'buildSelfServiceBusinessStaffSnapshot_', 'mergeSelfServiceBusinessStaffPayload_', 'normalizeBusinessStaffRole_',
    'normalizeStaffNameFields_', 'splitName_', 'validateMemberPayload_', 'resolveMemberStaffLimitForSave_', 'assertMemberMailingCodes_',
    'getAnyPasswordLoginIdByMemberId_', 'normalizeDateInput_', 'normalizeAndValidateKana_', 'normalizeKana_', 'isValidFullwidthKatakana_',
    'isAllowedRelaxedCmNumber_', 'isValidCmNumberRelaxed_', 'normalizeCmNumberForStorage_', 'isNoOfficeAffiliation_', 'planTxNowIso_',
    'findRowByColumnValue_', 'requireColumns_', 'toBoolean_',
    // 共通部品
    'normalizeOperationId_', 'findOperationRecord_', 'operationRecordResult_', 'txRecordOperation_',
    'confirmRecordAppliedViaApi_', 'runRecordedOperation_', 'operationActorOf_', 'operationRefusal_',
    'createSheetWriteTx_', 'txHeaders_', 'txUpdateRow_', 'txAppend_', 'isPlainDateString_', 'isPlainNumberString_',
    'dateStringToSheetSerial_', 'sheetsApiUserEnteredCell_', 'txBuildRequests_', 'txCommit_', 'rehearsalCellKey_',
  ];
  // 直した後にだけある補助関数（公開の受付・会員本人の操作の計画）も取り出す
  const extra = [...source.matchAll(/^function ((?:publicIntake|memberSelf)\w*_)\(/gm)].map((m) => m[1]);
  const all = [...new Set([...names, ...extra])];
  const body = env + all.map(fnOpt).join('\n')
    + `\nreturn { ${all.map((n) => `${n}: typeof ${n} === 'function' ? ${n} : undefined`).join(', ')} };`;
  return { gas: new Function(body)(deps) as Record<string, (...a: any[]) => any>, deps };
}

const crRows = (db: any) => rowsOf(db, 'T_変更申請');
const opRows = (db: any) => rowsOf(db, 'T_操作記録');
const idx = (events: Ev[], kind: string) => events.findIndex((e) => e.kind === kind);
const count = (events: Ev[], kind: string) => events.filter((e) => e.kind === kind).length;
let seq = 0;
const opId = () => `5a1b2c3d-6666-4777-8888-${String(++seq).padStart(12, '0')}`;
function call(f: () => any): any {
  try { return f(); } catch (e) { return { thrown: String((e as Error).message) }; }
}

// ── A1. 公開の入会申込 ────────────────────────────────────────────────
const application = (over: Record<string, unknown> = {}) => ({
  memberType: 'INDIVIDUAL', lastName: '★入会', firstName: '太郎', lastKana: 'ニュウカイ', firstKana: 'タロウ',
  email: 'applicant@example.invalid', careManagerNumber: '87654321', ...over,
});

test('★入会申込: operationId が無い・形が違うときは受け付けず、何も書かずメールも送らない（データ・IF §15.2）', () => {
  for (const bad of [undefined, '', 'short']) {
    const db = newDb();
    const { gas, deps } = load(db);
    const out = call(() => gas.submitMemberApplication_(application({ operationId: bad })));
    assert.ok(out.thrown && /操作ID/.test(out.thrown), `${String(bad)}: ${JSON.stringify(out)}`);
    assert.equal(db.batchCalls, 0);
    assert.equal(db.directWrites.count, 0);
    assert.equal(crRows(db).length, 0);
    assert.equal(count(deps.events, 'receiptMail'), 0);
    assert.equal(count(deps.events, 'chat'), 0);
  }
});

test('★入会申込: 申請の行と操作記録を 1 回の一括書き込みで書き、記録に個人情報を入れない（W2・W3）', () => {
  const db = newDb();
  const { gas } = load(db);
  const operationId = opId();
  const out = gas.submitMemberApplication_(application({ operationId }));
  assert.equal(out.success, true);
  assert.equal(out.queued, true);
  assert.equal(out.operationId, operationId);
  assert.equal(out.alreadyApplied, false);
  assert.equal(db.batchCalls, 1, '一括書き込みは 1 回');
  assert.equal(db.directWrites.count, 0, 'その場で行を足さない');
  const rows = crRows(db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]['申請ID'], out.requestId);
  assert.equal(rows[0]['申請種別コード'], 'MEMBER_APPLICATION');
  assert.equal(rows[0]['申請状態コード'], 'PENDING');
  assert.equal(rows[0]['連絡先メールアドレス'], 'applicant@example.invalid');
  const stored = JSON.parse(String(rows[0]['申請内容JSON']));
  assert.equal(stored.applicationPayload.lastName, '★入会');
  assert.ok(!('operationId' in stored.applicationPayload), '申請の中身に操作ID を入れない');
  const rec = opRows(db);
  assert.equal(rec.length, 1);
  assert.equal(rec[0]['操作ID'], operationId);
  assert.equal(rec[0]['action'], 'submitMemberApplication');
  assert.equal(rec[0]['境界'], 'public');
  assert.equal(rec[0]['実行者'], '');
  const recorded = String(rec[0]['結果JSON']);
  assert.deepEqual(JSON.parse(recorded), { queued: true, success: true, requestId: out.requestId });
  for (const pii of ['applicant@example.invalid', '★入会', '87654321']) assert.ok(!recorded.includes(pii), `記録に ${pii} がある`);
});

test('★入会申込: 受付メールと Chat は書けた後・鍵の外で送る（W5）', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  gas.submitMemberApplication_(application({ operationId: opId() }));
  const ev = deps.events;
  assert.ok(idx(ev, 'lock') >= 0 && idx(ev, 'lock') < idx(ev, 'batch'), '書き込みは鍵の中');
  assert.ok(idx(ev, 'batch') < idx(ev, 'unlock'));
  const mail = ev.find((e) => e.kind === 'receiptMail');
  assert.ok(mail, '受付メールを送っていない');
  assert.ok(idx(ev, 'receiptMail') > idx(ev, 'unlock'), '受付メールが鍵を手放す前');
  assert.equal(mail!.detail.locked, false);
  assert.equal(mail!.detail.crCount, 1, '受付メールは申請の行が書けた後');
  assert.equal(mail!.detail.to, 'applicant@example.invalid');
  const chat = ev.find((e) => e.kind === 'chat');
  assert.ok(chat && chat.detail.locked === false && chat.detail.crCount === 1, 'Chat は書けた後・鍵の外');
});

test('★入会申込: 同じ操作ID の 2 回目は申請を足さず、最初の受付番号を返し、メール・Chat をもう一度出さない（W3）', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const operationId = opId();
  const first = gas.submitMemberApplication_(application({ operationId }));
  const second = gas.submitMemberApplication_(application({ operationId }));
  assert.equal(second.success, true);
  assert.equal(second.requestId, first.requestId);
  assert.equal(second.alreadyApplied, true);
  assert.equal(crRows(db).length, 1, '申請が 2 件になった');
  assert.equal(db.batchCalls, 1);
  assert.equal(count(deps.events, 'receiptMail'), 1);
  assert.equal(count(deps.events, 'chat'), 1);
});

test('★入会申込: 一括書き込みが拒否されたら申請も記録も残らず、メール・Chat を送らない（W2）', () => {
  const db = newDb();
  db.batchMode = 'reject';
  const { gas, deps } = load(db);
  const out = call(() => gas.submitMemberApplication_(application({ operationId: opId() })));
  assert.ok(out.thrown && /データは変わっていません/.test(out.thrown), JSON.stringify(out));
  assert.equal(crRows(db).length, 0);
  assert.equal(opRows(db).length, 0);
  assert.equal(count(deps.events, 'receiptMail'), 0);
  assert.equal(count(deps.events, 'chat'), 0);
  assert.equal(deps.lock.held, false, '鍵を手放している');
});

test('★入会申込: 受付メールを送れなくても受付は失敗にしない（mailFailed で知らせる。送り直しで申請を増やさない）', () => {
  const db = newDb();
  const { gas } = load(db, { failReceipt: true });
  const out = gas.submitMemberApplication_(application({ operationId: opId() }));
  assert.equal(out.success, true);
  assert.equal(out.mailFailed, true);
  assert.equal(crRows(db).length, 1);
});

test('入会申込: 入力の誤り・会員種別の誤りは今までどおり何も書かずに断る', () => {
  for (const [p, re] of [
    [application({ memberType: 'EVIL', operationId: opId() }), /会員種別が不正/],
    [application({ email: 'not-mail', operationId: opId() }), /メールアドレスの形式/],
    [application({ careManagerNumber: '12', operationId: opId() }), /8桁/],
  ] as const) {
    const db = newDb();
    const { gas } = load(db);
    const out = call(() => gas.submitMemberApplication_(p));
    assert.ok(out.thrown && re.test(out.thrown), JSON.stringify(out));
    assert.equal(db.batchCalls, 0);
    assert.equal(crRows(db).length, 0);
  }
});

// ── A2. 公開の変更申請・退会申請 ─────────────────────────────────────
const changeRequest = (over: Record<string, unknown> = {}) => ({
  token: 'ok-token', requestType: 'MEMBER_UPDATE', fields: { email: 'new@example.invalid' }, staffAdd: [], staffRemove: [], ...over,
});
const withdrawalStored = { memberId: 'M1', memberType: 'INDIVIDUAL', purpose: 'withdrawal', contactEmail: 'member@example.invalid', applicantName: '★本人 花子' };

test('★変更申請: operationId が無い・形が違うときは受け付けず、何も書かない（入力の確認の後に確かめる）', () => {
  for (const bad of [undefined, '', 'short']) {
    const db = newDb();
    const { gas, deps } = load(db);
    const out = call(() => gas.submitPublicChangeRequest_(changeRequest({ operationId: bad })));
    assert.ok(out.thrown ? /操作ID/.test(out.thrown) : out.success === false && /操作ID/.test(out.error), JSON.stringify(out));
    assert.equal(db.batchCalls, 0);
    assert.equal(db.directWrites.count, 0);
    assert.equal(crRows(db).length, 0);
    assert.equal(count(deps.events, 'receiptMail'), 0);
  }
  // 入力の誤りは今までどおりの答え（操作ID の誤りより先に返す）
  const db = newDb();
  const { gas } = load(db);
  assert.deepEqual(gas.submitPublicChangeRequest_(changeRequest({ requestType: 'EVIL' })), { success: false, error: 'invalid_request_type' });
  assert.deepEqual(gas.submitPublicChangeRequest_(changeRequest({ token: 'expired' })), { success: false, error: 'token_expired' });
});

for (const [label, payloadOver, stored, type] of [
  ['会員情報の変更申請', {}, undefined, 'MEMBER_UPDATE'],
  ['退会申請', { requestType: 'WITHDRAWAL', withdrawalMethod: 'IMMEDIATE', fields: {} }, withdrawalStored, 'WITHDRAWAL'],
] as const) {
  test(`★${label}: 申請の行と操作記録を 1 回の一括書き込みで書き、メール・Chat は書けた後・鍵の外（W2・W3・W5）`, () => {
    const db = newDb();
    const { gas, deps } = load(db, { stored: stored as any });
    const operationId = opId();
    const out = gas.submitPublicChangeRequest_(changeRequest({ ...payloadOver, operationId }));
    assert.equal(out.success, true, JSON.stringify(out));
    assert.equal(out.operationId, operationId);
    assert.equal(out.alreadyApplied, false);
    assert.equal(db.batchCalls, 1);
    assert.equal(db.directWrites.count, 0);
    const rows = crRows(db);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]['申請ID'], out.requestId);
    assert.equal(rows[0]['会員ID'], 'M1');
    assert.equal(rows[0]['申請種別コード'], type);
    assert.equal(rows[0]['申請状態コード'], 'PENDING');
    const rec = opRows(db);
    assert.equal(rec.length, 1);
    assert.equal(rec[0]['action'], 'submitPublicChangeRequest');
    assert.deepEqual(JSON.parse(String(rec[0]['結果JSON'])), { success: true, requestId: out.requestId });
    const ev = deps.events;
    assert.ok(idx(ev, 'lock') < idx(ev, 'batch') && idx(ev, 'batch') < idx(ev, 'unlock'));
    const mail = ev.find((e) => e.kind === 'receiptMail');
    assert.ok(mail && mail.detail.locked === false && mail.detail.crCount === 1, '受付メールは書けた後・鍵の外');
    const chat = ev.find((e) => e.kind === 'chat');
    assert.ok(chat && chat.detail.locked === false && chat.detail.crCount === 1, 'Chat は書けた後・鍵の外');
  });

  test(`★${label}: 同じ操作ID の 2 回目は申請を足さず最初の受付番号を返す。拒否されたら何も残らない`, () => {
    const db = newDb();
    const { gas, deps } = load(db, { stored: stored as any });
    const operationId = opId();
    const first = gas.submitPublicChangeRequest_(changeRequest({ ...payloadOver, operationId }));
    const second = gas.submitPublicChangeRequest_(changeRequest({ ...payloadOver, operationId }));
    assert.equal(second.success, true);
    assert.equal(second.requestId, first.requestId);
    assert.equal(second.alreadyApplied, true);
    assert.equal(crRows(db).length, 1, '申請が 2 件になった');
    assert.equal(count(deps.events, 'receiptMail'), 1);
    assert.equal(count(deps.events, 'chat'), 1);

    const rejected = newDb();
    rejected.batchMode = 'reject';
    const r = load(rejected, { stored: stored as any });
    const out = call(() => r.gas.submitPublicChangeRequest_(changeRequest({ ...payloadOver, operationId: opId() })));
    assert.ok(out.thrown ? /データは変わっていません/.test(out.thrown) : out.success === false && /データは変わっていません/.test(out.error), JSON.stringify(out));
    assert.equal(crRows(rejected).length, 0);
    assert.equal(opRows(rejected).length, 0);
    assert.equal(count(r.deps.events, 'receiptMail'), 0);
    assert.equal(count(r.deps.events, 'chat'), 0);
  });
}

test('★変更申請: 受付メールを送れなくても受付は失敗にしない（mailFailed）', () => {
  const db = newDb();
  const { gas } = load(db, { failReceipt: true });
  const out = gas.submitPublicChangeRequest_(changeRequest({ operationId: opId() }));
  assert.equal(out.success, true);
  assert.equal(out.mailFailed, true);
  assert.equal(crRows(db).length, 1);
});

// ── B1. 会員本人の退会申請 ───────────────────────────────────────────
const memberSession = { loginId: '12345678', memberId: 'M1', staffId: '' };
const withdrawPayload = (over: Record<string, unknown> = {}) => ({
  loginId: '12345678', memberId: 'M1', id: 'M1', password: 'pw-ok', __memberSession: memberSession, ...over,
});
const memberOf = (db: any, id = 'M1') => rowsOf(db, 'T_会員').find((r) => r['会員ID'] === id) as Record<string, unknown>;

test('★本人の退会申請: operationId が無い・形が違うときは受け付けず、何も書かない', () => {
  for (const bad of [undefined, '', 'short']) {
    const db = newDb();
    const { gas, deps } = load(db, { boundary: 'member' });
    const out = call(() => gas.withdrawSelfByPrincipal_(withdrawPayload({ operationId: bad })));
    assert.ok(out.thrown && /操作ID/.test(out.thrown), JSON.stringify(out));
    assert.equal(db.batchCalls, 0);
    assert.equal(db.directWrites.count, 0);
    assert.equal(memberOf(db)['会員状態コード'], 'ACTIVE');
    assert.equal(count(deps.events, 'chat'), 0);
  }
});

test('★本人の退会申請: 会員の行と操作記録を 1 回の一括書き込みで書き、Chat・キャッシュの消去は書けた後・鍵の外', () => {
  const db = newDb();
  const { gas, deps } = load(db, { boundary: 'member' });
  const operationId = opId();
  const out = gas.withdrawSelfByPrincipal_(withdrawPayload({ operationId }));
  assert.equal(out.scheduled, true);
  assert.equal(out.memberId, 'M1');
  assert.ok(/^\d{4}-03-31$/.test(String(out.withdrawnDate)), String(out.withdrawnDate));
  assert.equal(out.operationId, operationId);
  assert.equal(out.alreadyApplied, false);
  assert.equal(db.batchCalls, 1);
  assert.equal(db.directWrites.count, 0, 'その場で行を書かない');
  assert.equal(memberOf(db)['会員状態コード'], 'WITHDRAWAL_SCHEDULED');
  const rec = opRows(db);
  assert.equal(rec.length, 1);
  assert.equal(rec[0]['action'], 'withdrawSelf');
  assert.equal(rec[0]['境界'], 'member');
  assert.equal(rec[0]['実行者'], 'M:M1');
  assert.deepEqual(JSON.parse(String(rec[0]['結果JSON'])), { scheduled: true, memberId: 'M1', withdrawnDate: out.withdrawnDate });
  assert.ok(!String(rec[0]['結果JSON']).includes('pw-ok'));
  const ev = deps.events;
  assert.ok(idx(ev, 'lock') < idx(ev, 'batch') && idx(ev, 'batch') < idx(ev, 'unlock'), '書き込みは鍵の中');
  const chat = ev.find((e) => e.kind === 'chat');
  assert.ok(chat && chat.detail.locked === false && idx(ev, 'chat') > idx(ev, 'batch'), 'Chat は書けた後・鍵の外');
  const clear = ev.find((e) => e.kind === 'clearAllDataCache_');
  assert.ok(clear && clear.detail.locked === false && idx(ev, 'clearAllDataCache_') > idx(ev, 'batch'), 'キャッシュの消去は書けた後・鍵の外');
});

test('★本人の退会申請: 同じ操作ID の 2 回目は「申請済み」で断らず最初の結果を返し、Chat を出さない。別の操作ID は今までどおり断る', () => {
  const db = newDb();
  const { gas, deps } = load(db, { boundary: 'member' });
  const operationId = opId();
  const first = gas.withdrawSelfByPrincipal_(withdrawPayload({ operationId }));
  const second = gas.withdrawSelfByPrincipal_(withdrawPayload({ operationId }));
  assert.equal(second.alreadyApplied, true);
  assert.equal(second.withdrawnDate, first.withdrawnDate);
  assert.equal(db.batchCalls, 1);
  assert.equal(count(deps.events, 'chat'), 1);
  const other = call(() => gas.withdrawSelfByPrincipal_(withdrawPayload({ operationId: opId() })));
  assert.ok(other.thrown && /既に退会申請済み/.test(other.thrown), JSON.stringify(other));
});

test('★本人の退会申請: 一括書き込みが拒否されたら会員は変わらず、記録も Chat も残らない。パスワード違いは何も書かない', () => {
  const db = newDb();
  db.batchMode = 'reject';
  const { gas, deps } = load(db, { boundary: 'member' });
  const out = call(() => gas.withdrawSelfByPrincipal_(withdrawPayload({ operationId: opId() })));
  assert.ok(out.thrown && /データは変わっていません/.test(out.thrown), JSON.stringify(out));
  assert.equal(memberOf(db)['会員状態コード'], 'ACTIVE');
  assert.equal(opRows(db).length, 0);
  assert.equal(count(deps.events, 'chat'), 0);
  assert.equal(deps.lock.held, false);

  const db2 = newDb();
  const r = load(db2, { boundary: 'member' });
  const bad = call(() => r.gas.withdrawSelfByPrincipal_(withdrawPayload({ operationId: opId(), password: 'wrong' })));
  assert.ok(bad.thrown && /パスワードが正しくありません/.test(bad.thrown));
  assert.equal(db2.batchCalls, 0);
  assert.equal(opRows(db2).length, 0);
});

// ── B2. 会員本人の情報変更 ───────────────────────────────────────────
const selfPayload = (over: Record<string, unknown> = {}) => ({
  loginId: '12345678', id: 'M1', memberId: 'M1', type: 'INDIVIDUAL', email: 'renewed@example.invalid', __memberSession: memberSession, ...over,
});
const repSession = { loginId: '11111111', memberId: 'B1', staffId: 'R1' };
const staffInput = (id: string, over: Record<string, unknown> = {}) => ({ id, ...over });
const bizPayload = (staff: unknown[], over: Record<string, unknown> = {}) => ({
  loginId: '11111111', id: 'B1', memberId: 'B1', staffId: 'R1', type: 'BUSINESS', phone: '072-999-9999', staff, __memberSession: repSession, ...over,
});
const staffOf = (db: any, id: string) => rowsOf(db, 'T_事業所職員').find((r) => r['職員ID'] === id) as Record<string, unknown>;

test('★本人の情報変更: operationId が無い・形が違うときは受け付けず、何も書かない', () => {
  for (const bad of [undefined, '', 'short']) {
    const db = newDb();
    const { gas, deps } = load(db, { boundary: 'member' });
    const out = call(() => gas.updateMemberSelfByPrincipal_(selfPayload({ operationId: bad })));
    assert.ok(out.thrown && /操作ID/.test(out.thrown), JSON.stringify(out));
    assert.equal(db.batchCalls, 0);
    assert.equal(db.directWrites.count, 0);
    assert.equal(memberOf(db)['代表メールアドレス'], 'member@example.invalid');
    assert.equal(count(deps.events, 'chat'), 0);
  }
});

test('★本人の情報変更（個人）: 会員の行と操作記録を 1 回の一括書き込みで書き、Chat・キャッシュの消去は書けた後・鍵の外', () => {
  const db = newDb();
  const { gas, deps } = load(db, { boundary: 'member' });
  const operationId = opId();
  const out = gas.updateMemberSelfByPrincipal_(selfPayload({ operationId }));
  assert.equal(out.updated, true);
  assert.equal(out.memberId, 'M1');
  assert.equal(out.operationId, operationId);
  assert.equal(out.alreadyApplied, false);
  assert.equal(db.batchCalls, 1);
  assert.equal(db.directWrites.count, 0, 'その場で行を書かない');
  assert.equal(memberOf(db)['代表メールアドレス'], 'renewed@example.invalid');
  const rec = opRows(db);
  assert.equal(rec.length, 1);
  assert.equal(rec[0]['action'], 'updateMemberSelf');
  assert.equal(rec[0]['実行者'], 'M:M1');
  assert.deepEqual(JSON.parse(String(rec[0]['結果JSON'])), { updated: true, memberId: 'M1' });
  const ev = deps.events;
  assert.ok(idx(ev, 'lock') < idx(ev, 'batch') && idx(ev, 'batch') < idx(ev, 'unlock'), '書き込みは鍵の中');
  const chat = ev.find((e) => e.kind === 'chat');
  assert.ok(chat && chat.detail.locked === false && idx(ev, 'chat') > idx(ev, 'batch'), 'Chat は書けた後・鍵の外');
  assert.ok(idx(ev, 'clearAllDataCache_') > idx(ev, 'unlock'), 'キャッシュの消去は書けた後・鍵の外');
});

test('★本人の情報変更（事業所の代表者）: 会員の行・職員の行（変更・追加・退職）を 1 回の一括書き込みで書く', () => {
  const db = newDb();
  const { gas } = load(db, { boundary: 'member' });
  const staff = [
    staffInput('R1', { name: '★代表 者', kana: 'ダイヒョウ シャ', email: 'rep-new@example.invalid', role: 'REPRESENTATIVE', status: 'ENROLLED' }),
    staffInput('S1', { name: '★職員 太郎', kana: 'ショクイン タロウ', email: 'staff@example.invalid', role: 'STAFF', status: 'LEFT' }),
    staffInput('N1', { name: '★新人 次郎', kana: 'シンジン ジロウ', email: 'new-staff@example.invalid', role: 'STAFF', status: 'ENROLLED' }),
  ];
  const out = gas.updateMemberSelfByPrincipal_(bizPayload(staff, { operationId: opId() }));
  assert.equal(out.updated, true);
  assert.equal(db.batchCalls, 1, '会員と職員を 1 回で');
  assert.equal(db.directWrites.count, 0, 'その場で行を書かない');
  assert.equal(memberOf(db, 'B1')['勤務先電話番号'], '072-999-9999');
  assert.equal(staffOf(db, 'R1')['メールアドレス'], 'rep-new@example.invalid');
  const added = staffOf(db, 'N1');
  assert.ok(added, '新しい職員の行が無い');
  assert.equal(added['会員ID'], 'B1');
  assert.equal(added['職員状態コード'], 'ENROLLED');
  // 退職にした職員は LEFT と退会日（syncBusinessStaffRows_ の動き。削除の印は付けない）
  assert.equal(staffOf(db, 'S1')['職員状態コード'], 'LEFT');
  assert.ok(staffOf(db, 'S1')['退会日'], '退会日が入っていない');
  assert.equal(staffOf(db, 'S1')['削除フラグ'], false);
  assert.equal(opRows(db).length, 1);
});

test('★本人の情報変更: 同じ操作ID の 2 回目は書かずに最初の結果を返し Chat を出さない。拒否されたら何も変わらない', () => {
  const db = newDb();
  const { gas, deps } = load(db, { boundary: 'member' });
  const operationId = opId();
  gas.updateMemberSelfByPrincipal_(selfPayload({ operationId }));
  const second = gas.updateMemberSelfByPrincipal_(selfPayload({ operationId, email: 'other@example.invalid' }));
  assert.equal(second.alreadyApplied, true);
  assert.equal(db.batchCalls, 1);
  assert.equal(memberOf(db)['代表メールアドレス'], 'renewed@example.invalid', '2 回目の内容を書いていない');
  assert.equal(count(deps.events, 'chat'), 1);

  const rejected = newDb();
  rejected.batchMode = 'reject';
  const r = load(rejected, { boundary: 'member' });
  const staff = [staffInput('R1', { name: '★代表 者', kana: 'ダイヒョウ シャ', email: 'rep-new@example.invalid', role: 'REPRESENTATIVE' })];
  const out = call(() => r.gas.updateMemberSelfByPrincipal_(bizPayload(staff, { operationId: opId() })));
  assert.ok(out.thrown && /データは変わっていません/.test(out.thrown), JSON.stringify(out));
  assert.equal(memberOf(rejected, 'B1')['勤務先電話番号'], '072-000-0000');
  assert.equal(staffOf(rejected, 'R1')['メールアドレス'], 'rep@example.invalid');
  assert.equal(staffOf(rejected, 'S1')['職員状態コード'], 'ENROLLED');
  assert.equal(opRows(rejected).length, 0);
  assert.equal(count(r.deps.events, 'chat'), 0);
});

test('★本人の情報変更: 同じ職員ID が 2 回入った保存は何も書かずに断る', () => {
  const db = newDb();
  const { gas } = load(db, { boundary: 'member' });
  const staff = [
    staffInput('R1', { name: '★代表 者', kana: 'ダイヒョウ シャ', email: 'rep@example.invalid', role: 'REPRESENTATIVE' }),
    staffInput('S1', { name: '★職員 太郎', kana: 'ショクイン タロウ', email: 'a@example.invalid', role: 'STAFF' }),
    staffInput('S1', { name: '★職員 太郎', kana: 'ショクイン タロウ', email: 'b@example.invalid', role: 'STAFF' }),
  ];
  const out = call(() => gas.updateMemberSelfByPrincipal_(bizPayload(staff, { operationId: opId() })));
  assert.ok(out.thrown && /同じ職員/.test(out.thrown), JSON.stringify(out));
  assert.equal(db.batchCalls, 0);
  assert.equal(db.directWrites.count, 0);
});

test('本人の情報変更: 一般職員は会員の項目を変えられない（今までどおり）', () => {
  const db = newDb();
  const { gas } = load(db, { boundary: 'member' });
  const staffSession = { loginId: '22222222', memberId: 'B1', staffId: 'S1' };
  const staff = [staffInput('S1', { name: '★職員 太郎', kana: 'ショクイン タロウ', email: 'self@example.invalid' })];
  gas.updateMemberSelfByPrincipal_(bizPayload(staff, { loginId: '22222222', staffId: 'S1', __memberSession: staffSession, operationId: opId() }));
  assert.equal(memberOf(db, 'B1')['勤務先電話番号'], '072-000-0000', '一般職員が会員の電話を変えた');
  assert.equal(staffOf(db, 'S1')['メールアドレス'], 'self@example.invalid');
  assert.equal(staffOf(db, 'R1')['職員状態コード'], 'ENROLLED', '他の職員を除籍の印にした');
  assert.equal(opRows(db)[0]['実行者'], 'S:S1');
});

// ── 配線（画面・入口） ───────────────────────────────────────────────
test('★画面: 公開の受付と会員本人の操作は操作ID をつけて送り、通信が失敗したら照会する（同じ内容の送り直しは同じ操作ID）', () => {
  const api = readSrc('src/services/api.ts');
  for (const name of ['submitMemberApplication', 'withdrawSelf', 'updateMemberSelf']) {
    const at = api.indexOf(`async ${name}(`);
    assert.notEqual(at, -1, name);
    const body = api.slice(at, api.indexOf('\n  }\n', at));
    assert.match(body, /submitWithOutcomeCheck/, `${name} が submitWithOutcomeCheck を使っていない`);
    assert.match(body, /getOperationResult/, `${name} が結果を照会しない`);
    assert.match(body, /\.idFor\(/, `${name} が同じ内容の送り直しに同じ操作ID を使っていない`);
    assert.match(body, /\.reset\(\)/, `${name} が受け付けられた後に操作ID を新しくしない`);
  }
  for (const rel of ['src/public-portal/components/MemberUpdateForm.tsx', 'src/public-portal/components/WithdrawalRequestForm.tsx']) {
    const src = readSrc(rel);
    assert.match(src, /submitWithOutcomeCheck/, rel);
    assert.match(src, /createOperationIdKeeper/, rel);
    assert.match(src, /'getOperationResult'/, rel);
    assert.match(src, /\.reset\(\)/, rel);
  }
  // 会員マイページの退会申請は、再描画を待たない送信中の印で止める（UI/UX §7）
  const form = readSrc('src/components/MemberForm.tsx');
  const section = form.slice(form.indexOf('const WithdrawalSection'));
  assert.match(section, /createSubmitGuard\(|useSubmitGuard\(/);
});

test('★入口: 会員本人の操作は、同じ操作ID の 2 回目に Chat の確定通知を出さない', () => {
  for (const name of ['withdrawSelfByPrincipal_', 'updateMemberSelfByPrincipal_']) {
    const body = fnOpt(name);
    assert.match(body, /alreadyApplied/, `${name} が 2 回目を見分けていない`);
  }
});
