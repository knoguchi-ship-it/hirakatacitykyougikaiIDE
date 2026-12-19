/**
 * 2026-12-19 変更申請の承認・却下の書き込みを、全機能共通の原則（TRD §3.3 W1〜W8）に寄せる 1 回目（docs/340 §9.5・段 4）。
 *
 * 1. 承認（E3・W5）: 職員のログインID 変更・連絡先メール変更のメールは、申請を APPROVED に書いてキャッシュを消した後に送る。
 *    宛先と本文は変えない。APPROVED を書けなかったら送らない
 * 2. 却下（W2・W3・W5）: operationId 必須。申請の行と操作記録を 1 回の一括書き込みで書く。却下メールは書けた後・鍵の外。
 *    同じ操作ID の 2 回目は前の結果を返しメールを送らない。処理済み・見つからない・鍵が取れないは今までどおり { success:false, error }
 * 3. 配線: 却下の入口は鍵を却下の関数の中で取る。画面は useSubmitGuard（W4）、却下は submitWithOutcomeCheck と getOperationResult（W3）
 *
 * gas-src の実関数を取り出して、偽のスプレッドシートと偽の Sheets API（全部反映か、何も反映しないか）で動かす。
 * ミラー実装にしない（AGENTS L3.1）。承認が呼ぶ周りの書き込み（職員の更新・ログインID の同期）は記録するだけの偽物に差し替え、
 * 承認の関数そのものの順番を確かめる。配線（入口・画面）だけ文字列で確かめる。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGasSource } from './lib/gas-source.mjs';
import { fakeDb, applyBatch, rowsOf } from './lib/fake-sheet-tx.mts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = readGasSource();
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
const fn = (name: string) => block(source, `function ${name}(`);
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
// 職員の表は getRowsAsObjects_ の偽物でだけ読む。承認が見る列だけ持たせる
const STAFF_H = ['職員ID', '会員ID', '姓', '名', '氏名', 'メールアドレス', '介護支援専門員番号', '職員状態コード', '職員権限コード', '削除フラグ'];

const ADMIN = 'admin@example.invalid';
const adminSession = { loginId: ADMIN, displayName: '★事務局' };
const REP = 'rep@example.invalid';
const OLD_STAFF = 'staff-old@example.invalid';
const NEW_STAFF = 'staff-new@example.invalid';

let seq = 0;
const opId = () => `7c1d2e3f-2222-4333-8444-${String(++seq).padStart(12, '0')}`;

function crRow(over: Record<string, unknown> = {}): unknown[] {
  const base: Record<string, unknown> = {
    申請ID: 'CR-1', 会員ID: 'M1', 会員種別コード: 'BUSINESS', 申請種別コード: 'MEMBER_UPDATE', 申請状態コード: 'PENDING',
    申請内容JSON: '{}', 連絡先メールアドレス: REP, 申請者表示名: '★代表者', 申請日時: '2026-12-01T00:00:00.000Z',
    処理日時: '', 処理者メールアドレス: '', 処理備考: '', 作成日時: '2026-12-01T00:00:00.000Z', 更新日時: '2026-12-01T00:00:00.000Z', 削除フラグ: false,
  };
  const merged = { ...base, ...over };
  return CR_H.map((h) => (merged[h] === undefined ? '' : merged[h]));
}
const staffRow = () => ['S1', 'M1', '★職員', '太郎', '★職員 太郎', OLD_STAFF, '12345678', 'ENROLLED', 'STAFF', false];

function newDb(crRows: unknown[][], opts: { crHeaders?: string[] } = {}) {
  return fakeDb({ T_変更申請: [opts.crHeaders || CR_H, ...crRows], T_事業所職員: [STAFF_H, staffRow()], T_操作記録: [OP_H] });
}

type Ev = { kind: string; detail?: any };

function load(db: ReturnType<typeof newDb>, opts: { lockOk?: boolean } = {}) {
  const events: Ev[] = [];
  const lock = { held: false };
  const deps = {
    db, rowsOf, events, lock,
    lockOk: opts.lockOk !== false,
    batch: (requests: any[]) => { const r = applyBatch(db, requests); events.push({ kind: 'batch' }); return r; },
    crStatus: () => String((rowsOf(db, 'T_変更申請')[0] || {})['申請状態コード'] || ''),
  };
  // 申請の表の「その場の書き込み」（承認の APPROVED）を順番の記録に残す
  const crSheet = db.sheets['T_変更申請'];
  const origRange = crSheet.getRange;
  crSheet.getRange = (r: number, c: number, nr = 1, nc = 1) => {
    const rng = origRange(r, c, nr, nc);
    const set = rng.setValues;
    rng.setValues = (v: unknown[][]) => {
      if ((deps as any).failCrWrite) throw new Error('書き込みに失敗（偽物）');
      set(v);
      events.push({ kind: 'write:T_変更申請' });
    };
    return rng;
  };
  const env = `
    var deps = arguments[0];
    var APP_SECURITY_BOUNDARY = 'admin';
    ${block(source, 'var TEXT_FORMAT_COLUMNS_ = ')};
    ${(source.match(/^var OPERATION_RECORD_TABLE_ = .*;$/m) || [''])[0]}
    ${[...source.matchAll(/^var CHANGE_REQUEST_\w+ = .*;$/gm)].map((m) => m[0]).join('\n')}
    var LOGIN_ID_CHANGED_DEFAULT_SUBJECT = 'LID-S'; var LOGIN_ID_CHANGED_DEFAULT_BODY = 'LID-B';
    var CONTACT_EMAIL_CHANGED_DEFAULT_SUBJECT = 'CEC-S'; var CONTACT_EMAIL_CHANGED_DEFAULT_BODY = 'CEC-B';
    var WITHDRAWAL_CONFIRM_DEFAULT_SUBJECT = ''; var WITHDRAWAL_CONFIRM_DEFAULT_BODY = '';
    var MEMBER_UPDATE_CONFIRM_DEFAULT_SUBJECT = ''; var MEMBER_UPDATE_CONFIRM_DEFAULT_BODY = '';
    var CARE_MANAGER_CONFLICT_GUIDANCE_ = '';
    var SpreadsheetApp = { flush: function() {} };
    var ScriptApp = { getOAuthToken: function() { return 'token'; } };
    var Logger = { log: function() {} };
    var Utilities = { formatDate: function() { return '2026-12-19'; }, getUuid: function() { return 'uuid'; } };
    var LockService = { getScriptLock: function() { return {
      tryLock: function() { if (!deps.lockOk) return false; deps.lock.held = true; deps.events.push({ kind: 'lock' }); return true; },
      releaseLock: function() { deps.lock.held = false; deps.events.push({ kind: 'unlock' }); },
    }; } };
    var UrlFetchApp = { fetch: function() {
      var s = deps.db.sheets['T_操作記録'];
      var v = s ? s.values.map(function(r) { return [r[0]]; }) : [];
      return { getResponseCode: function() { return 200; }, getContentText: function() { return JSON.stringify({ values: v }); } };
    } };
    function getOrCreateDatabase_() { return deps.db; }
    function getRowsAsObjects_(ss, name) { return deps.rowsOf(ss, name); }
    function sheetsApiBatchUpdate_(id, requests) { return deps.batch(requests); }
    function clearAllDataCache_() { deps.events.push({ kind: 'clearAllDataCache_' }); }
    function clearAdminDashboardCache_() { deps.events.push({ kind: 'clearAdminDashboardCache_' }); }
    function publicUpdateAllowlistFor_() { return []; }
    function updateMember_() { deps.events.push({ kind: 'updateMember_' }); }
    function updateStaff_(p) { deps.events.push({ kind: 'updateStaff_', detail: p.staffId }); }
    function syncStaffLoginIdToCmNumber_(ss, staffId, cm) {
      deps.events.push({ kind: 'syncLoginId' });
      return { changed: true, before: '12345678', after: cm };
    }
    function renderConfiguredMail_(ss, sk, bk, ds, db, vars) { return { subject: ds, body: db + ':' + JSON.stringify(vars) }; }
    function deliverMail_(kind, to, subject, body) {
      deps.events.push({ kind: 'mail', detail: { kind: kind, to: to, subject: subject, body: body, status: deps.crStatus(), locked: deps.lock.held } });
      return { sent: true };
    }
    function sendApprovalNotificationMail_() { deps.events.push({ kind: 'approvalMail' }); }
    function sendRejectionNotificationMail_(ss, info) {
      deps.events.push({ kind: 'rejectionMail', detail: { to: info.contactEmail, note: info.note, requestId: info.requestId, status: deps.crStatus(), locked: deps.lock.held } });
    }
    function memberTypeLabel_(t) { return t; }
    function buildChangeSummaryText_() { return ''; }
    function chatMembershipRequestTypeLabel_() { return ''; }
    function notifyMembershipChatForMember_() { deps.events.push({ kind: 'chat' }); }
    function notifyMailFailureToChat_() {}
  `;
  const names = [
    'approveAdminChangeRequest_', 'rejectAdminChangeRequest_', 'withChangeRequestDecisionLock_', 'applyApprovedStaffAdds_',
    'findRowByColumnValue_', 'requireColumns_', 'toBoolean_',
    'normalizeOperationId_', 'findOperationRecord_', 'operationRecordResult_', 'txRecordOperation_',
    'confirmRecordAppliedViaApi_', 'runRecordedOperation_', 'operationActorOf_', 'operationRefusal_',
    'createSheetWriteTx_', 'txHeaders_', 'txUpdateRow_', 'txAppend_', 'isPlainDateString_', 'isPlainNumberString_',
    'dateStringToSheetSerial_', 'sheetsApiUserEnteredCell_', 'txBuildRequests_', 'txCommit_', 'rehearsalCellKey_',
  ];
  // 直した後にだけある補助関数（changeRequest で始まるもの）も取り出す
  const extra = [...source.matchAll(/^function (changeRequest\w*_)\(/gm)].map((m) => m[1]);
  const all = [...new Set([...names, ...extra])];
  const body = env + all.map(fnOpt).join('\n')
    + `\nreturn { ${all.map((n) => `${n}: typeof ${n} === 'function' ? ${n} : undefined`).join(', ')} };`;
  return { gas: new Function(body)(deps) as Record<string, (...a: any[]) => any>, deps };
}

const crRows = (db: any) => rowsOf(db, 'T_変更申請');
const opRows = (db: any) => rowsOf(db, 'T_操作記録');
const idx = (events: Ev[], kind: string) => events.findIndex((e) => e.kind === kind);

// ── 1. 承認: 職員のメールは APPROVED の後（E3・W5） ─────────────────────────────
const staffUpdateRequest = () => crRow({
  申請内容JSON: JSON.stringify({ fields: {}, staffUpdate: [{ staffId: 'S1', email: NEW_STAFF, careManagerNumber: '12345679' }] }),
});

test('★承認: 職員のログインID 変更・連絡先変更のメールは、APPROVED を書いてキャッシュを消した後に送る（E3・W5）', () => {
  const db = newDb([staffUpdateRequest()]);
  const { gas, deps } = load(db);
  const out = gas.approveAdminChangeRequest_({ requestId: 'CR-1', note: '', __adminSession: adminSession });
  assert.equal(out.success, true);
  const ev = deps.events;
  const staffMails = ev.filter((e) => e.kind === 'mail' && (e.detail.kind === 'LOGIN_ID_CHANGED' || e.detail.kind === 'CONTACT_EMAIL_CHANGED'));
  assert.equal(staffMails.length, 4, 'ログインID 変更 2 通（職員の新アドレス・代表者）と連絡先変更 2 通（旧・新）');
  const written = idx(ev, 'write:T_変更申請');
  const cleared = Math.max(idx(ev, 'clearAllDataCache_'), idx(ev, 'clearAdminDashboardCache_'));
  assert.ok(written >= 0, 'APPROVED を書いていない');
  for (const m of staffMails) {
    assert.equal(m.detail.status, 'APPROVED', `${m.detail.kind} → ${m.detail.to} を APPROVED の前に送った`);
    assert.ok(ev.indexOf(m) > written && ev.indexOf(m) > cleared, `${m.detail.kind} をキャッシュの消去の前に送った`);
  }
});

test('★承認: メールの宛先と本文は変えない', () => {
  const db = newDb([staffUpdateRequest()]);
  const { gas, deps } = load(db);
  gas.approveAdminChangeRequest_({ requestId: 'CR-1', note: '', __adminSession: adminSession });
  const mails = deps.events.filter((e) => e.kind === 'mail').map((e) => ({ kind: e.detail.kind, to: e.detail.to, subject: e.detail.subject, body: e.detail.body }));
  const lid = { 氏名: '★職員 太郎', 旧ログインID: '12345678', 新ログインID: '12345679' };
  const cec = (kind: string) => ({ 氏名: '★職員 太郎', 旧メールアドレス: OLD_STAFF, 新メールアドレス: NEW_STAFF, 宛先区分: kind });
  assert.deepEqual(mails.filter((m) => m.kind !== 'MEMBER_UPDATE_CONFIRM'), [
    { kind: 'LOGIN_ID_CHANGED', to: NEW_STAFF, subject: 'LID-S', body: 'LID-B:' + JSON.stringify(lid) },
    { kind: 'LOGIN_ID_CHANGED', to: REP, subject: 'LID-S', body: 'LID-B:' + JSON.stringify(lid) },
    { kind: 'CONTACT_EMAIL_CHANGED', to: OLD_STAFF, subject: 'CEC-S', body: 'CEC-B:' + JSON.stringify(cec('旧アドレス')) },
    { kind: 'CONTACT_EMAIL_CHANGED', to: NEW_STAFF, subject: 'CEC-S', body: 'CEC-B:' + JSON.stringify(cec('新アドレス')) },
  ]);
});

test('★承認: APPROVED を書けなかったら、職員のメールを送らない（W5）', () => {
  const db = newDb([staffUpdateRequest()]);
  const { gas, deps } = load(db);
  (deps as any).failCrWrite = true;
  assert.throws(() => gas.approveAdminChangeRequest_({ requestId: 'CR-1', note: '', __adminSession: adminSession }), /書き込みに失敗/);
  assert.equal(deps.events.filter((e) => e.kind === 'mail').length, 0, '申請が審査待ちのまま、変更のお知らせを送った');
});

// ── 2. 却下: 操作ID・1 回の一括書き込み・メールは後で鍵の外（W2・W3・W5） ───────────────
const rejectPayload = (over: Record<string, unknown> = {}) => ({ requestId: 'CR-1', note: '★内容相違', __adminSession: adminSession, ...over });

test('却下: 操作ID が無い・形が違うときは受け付けず、何も書かない（fail-closed・データ・IF §15.2）', () => {
  for (const bad of [undefined, '', 'short']) {
    const db = newDb([crRow()]);
    const { gas, deps } = load(db);
    let out: any;
    try { out = gas.rejectAdminChangeRequest_(rejectPayload({ operationId: bad })); } catch (e) { out = { thrown: String((e as Error).message) }; }
    assert.ok(out.thrown ? /操作ID/.test(out.thrown) : out.success === false && /操作ID/.test(out.error), String(bad));
    assert.equal(db.batchCalls, 0);
    assert.equal(db.directWrites.count, 0);
    assert.equal(crRows(db)[0]['申請状態コード'], 'PENDING');
    assert.equal(deps.events.filter((e) => e.kind === 'rejectionMail').length, 0);
  }
});

test('★却下: 申請の行と操作記録を 1 回の一括書き込みで書き、記録に個人情報を入れない（W2・W3）', () => {
  const db = newDb([crRow()]);
  const { gas } = load(db);
  const id = opId();
  const out = gas.rejectAdminChangeRequest_(rejectPayload({ operationId: id }));
  assert.equal(db.batchCalls, 1, '一括書き込みは 1 回');
  assert.equal(db.directWrites.count, 0, 'その場の setValues は 0');
  const row = crRows(db)[0];
  assert.equal(row['申請状態コード'], 'REJECTED');
  assert.equal(row['処理者メールアドレス'], ADMIN);
  assert.equal(row['処理備考'], '★内容相違');
  assert.ok(String(row['処理日時']).length > 0);
  const rec = opRows(db);
  assert.equal(rec.length, 1);
  assert.equal(rec[0]['action'], 'rejectAdminChangeRequest');
  assert.equal(rec[0]['境界'], 'admin');
  assert.equal(rec[0]['実行者'], `A:${ADMIN}`);
  assert.deepEqual(JSON.parse(String(rec[0]['結果JSON'])), { success: true, requestId: 'CR-1' });
  assert.equal(out.success, true);
  assert.equal(out.requestId, 'CR-1');
  assert.equal(out.operationId, id);
  assert.equal(out.alreadyApplied, false);
});

test('★却下: 却下メールは書き込みが済んで鍵を手放した後に 1 回だけ送る（W5）', () => {
  const db = newDb([crRow()]);
  const { gas, deps } = load(db);
  gas.rejectAdminChangeRequest_(rejectPayload({ operationId: opId() }));
  const mails = deps.events.filter((e) => e.kind === 'rejectionMail');
  assert.equal(mails.length, 1);
  assert.deepEqual({ to: mails[0].detail.to, note: mails[0].detail.note, requestId: mails[0].detail.requestId }, { to: REP, note: '★内容相違', requestId: 'CR-1' });
  assert.equal(mails[0].detail.status, 'REJECTED', '書く前に送った');
  assert.equal(mails[0].detail.locked, false, '鍵を持ったまま送った');
  assert.ok(idx(deps.events, 'lock') >= 0 && idx(deps.events, 'lock') < idx(deps.events, 'batch'), '鍵の中で書いていない');
});

test('★却下: 同じ操作ID の 2 回目は書かず、前の結果を返し、メールも送らない（W3）', () => {
  const db = newDb([crRow()]);
  const { gas, deps } = load(db);
  const id = opId();
  gas.rejectAdminChangeRequest_(rejectPayload({ operationId: id }));
  const again = gas.rejectAdminChangeRequest_(rejectPayload({ operationId: id }));
  assert.equal(db.batchCalls, 1);
  assert.equal(opRows(db).length, 1);
  assert.equal(again.success, true);
  assert.equal(again.requestId, 'CR-1');
  assert.equal(again.alreadyApplied, true);
  assert.equal(deps.events.filter((e) => e.kind === 'rejectionMail').length, 1, '却下メールが 2 通になった');
});

test('却下: 別の操作ID で処理済みの申請を却下しようとすると、今までどおり「すでに処理済み」で断る', () => {
  for (const status of ['APPROVED', 'REJECTED']) {
    const db = newDb([crRow({ 申請状態コード: status })]);
    const { gas, deps } = load(db);
    const out = gas.rejectAdminChangeRequest_(rejectPayload({ operationId: opId() }));
    assert.deepEqual(out, { success: false, error: 'この申請はすでに処理済みです' });
    assert.equal(db.batchCalls, 0);
    assert.equal(opRows(db).length, 0);
    assert.equal(deps.events.filter((e) => e.kind === 'rejectionMail').length, 0);
  }
});

test('却下: 申請が見つからない・申請ID が無い・鍵が取れないときは { success:false, error } で断り、何も書かない', () => {
  {
    const db = newDb([crRow()]);
    const { gas } = load(db);
    assert.deepEqual(gas.rejectAdminChangeRequest_(rejectPayload({ requestId: 'CR-X', operationId: opId() })), { success: false, error: '申請が見つかりません' });
    assert.deepEqual(gas.rejectAdminChangeRequest_(rejectPayload({ requestId: '', operationId: opId() })), { success: false, error: '申請IDが必要です' });
    assert.equal(db.batchCalls, 0);
  }
  {
    const db = newDb([crRow()]);
    const { gas, deps } = load(db, { lockOk: false });
    const out = gas.rejectAdminChangeRequest_(rejectPayload({ operationId: opId() }));
    assert.equal(out.success, false);
    assert.match(out.error, /ほかの承認・却下を処理しています/);
    assert.equal(db.batchCalls, 0);
    assert.equal(deps.events.filter((e) => e.kind === 'rejectionMail').length, 0);
  }
});

test('却下: 一括書き込みが拒否されたら「データは変わっていません」で止め、メールを送らず、鍵は手放す（W5）', () => {
  const db = newDb([crRow()]);
  (db as any).batchMode = 'reject';
  const { gas, deps } = load(db);
  assert.throws(() => gas.rejectAdminChangeRequest_(rejectPayload({ operationId: opId() })), /データは変わっていません/);
  assert.equal(crRows(db)[0]['申請状態コード'], 'PENDING');
  assert.equal(deps.events.filter((e) => e.kind === 'rejectionMail').length, 0);
  assert.equal(deps.lock.held, false);
});

test('却下: 表の列が欠けていたら、1 セルも書かずに止める（W1・W6）', () => {
  const headers = CR_H.filter((h) => h !== '処理者メールアドレス');
  const full = crRow();
  const row = CR_H.map((h, i) => [h, full[i]] as const).filter(([h]) => h !== '処理者メールアドレス').map(([, v]) => v);
  const db = newDb([row], { crHeaders: headers });
  const { gas, deps } = load(db);
  let failed = false;
  try {
    const out = gas.rejectAdminChangeRequest_(rejectPayload({ operationId: opId() }));
    failed = out && out.success === false;
  } catch { failed = true; }
  assert.ok(failed, '列が無いのに却下した');
  assert.equal(db.batchCalls, 0);
  assert.equal(db.directWrites.count, 0);
  assert.equal(deps.events.filter((e) => e.kind === 'rejectionMail').length, 0);
});

// ── 3. 配線 ─────────────────────────────────────────────────────────────
test('配線: 却下の入口は却下の関数を直接呼び、鍵は却下の関数の中で取る（メールを鍵の外で送るため）', () => {
  const at = source.indexOf("if (action === 'rejectAdminChangeRequest') {");
  assert.notEqual(at, -1);
  const branch = source.slice(at, source.indexOf('}', source.indexOf('return JSON.stringify({ success: true', at)));
  assert.ok(branch.includes('rejectAdminChangeRequest_(parsedPayload)'));
  assert.ok(!branch.includes('withChangeRequestDecisionLock_'), '入口でも鍵を取ると、内側の解放で外側の鍵まで外れる');
  assert.ok(fn('rejectAdminChangeRequest_').includes('withChangeRequestDecisionLock_(function()'), '却下の関数が鍵を取っていない');
});

test('配線: 変更申請管理は承認・却下を useSubmitGuard で止め、却下は操作ID と照会で送る（W3・W4）', () => {
  const src = readSrc('src/components/ChangeRequestConsole.tsx');
  assert.ok(src.includes('useSubmitGuard()'), '送信中の同期的な印を使っていない');
  assert.ok(src.includes('submitWithOutcomeCheck'), '却下が操作ID をつけて送っていない');
  assert.ok(src.includes("'getOperationResult'"), '通信が失敗したときの照会が無い');
  assert.ok(!src.includes('const [busy, setBusy]'), '非同期の状態で止めている');
});

test('配線: 公開の入会申込・変更申請・退会申請は useSubmitGuard で止め、送信中は「戻る」も止める（W4）', () => {
  for (const rel of [
    'src/public-portal/components/MemberUpdateForm.tsx',
    'src/public-portal/components/WithdrawalRequestForm.tsx',
    'src/components/application/MemberApplicationForm.tsx',
  ]) {
    const src = readSrc(rel);
    assert.ok(src.includes('useSubmitGuard()'), `${rel}: useSubmitGuard を使っていない`);
    assert.ok(!src.includes('const [busy, setBusy] = useState(false)') && !src.includes('const [submitting, setSubmitting] = useState(false)'),
      `${rel}: 非同期の状態で止めている`);
    assert.ok(/<fieldset[^>]*disabled=\{(busy|submitting)\}/.test(src), `${rel}: 送信中に入力欄を止めていない`);
  }
  const verify = readSrc('src/public-portal/components/IdentityVerifyStep.tsx');
  assert.ok(/<fieldset[^>]*disabled=\{busy\}/.test(verify), '本人確認の入力欄を送信中に止めていない');
  assert.ok(/onClick=\{onBackToTypeSelect\}[^>]*disabled=\{busy\}|disabled=\{busy\}[^>]*onClick=\{onBackToTypeSelect\}/.test(verify), '本人確認の「戻る」を送信中に止めていない');
});
