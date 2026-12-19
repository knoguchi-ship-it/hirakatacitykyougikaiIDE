/**
 * 2026-10-14: docs/307 §4-1 の 3 件（データ・権限に直結するもの）の回帰テスト。
 *
 * - SX 変更申請の承認・却下に排他が無く、同時に承認すると二重に反映しえた
 * - S37 退会の確定で、認証の表・列が無いと黙って戻り、退会したのにログインが残った
 * - E1 公開トークンの署名を !== で比べていた（時間一定でない）
 * - S38（2026-11-29）退会の日次ジョブが、表・列が無いと黙って戻り、成功扱いになっていた。件数も返さなかった
 *
 * 判定は build 後の生成物から関数を取り出して実行する（ミラー実装を書かない）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGasSource } from './lib/gas-source.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const gas = readGasSource();
const adminArtifact = read('gas/admin/Code.gs');
const publicArtifact = read('backend/Code.gs');

function extractFunction(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} が見つからない`);
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`${name} の終端が見つからない`);
}

const codeOnly = (s: string) => s.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

// ── SX 承認・却下の排他 ────────────────────────────────────────────
function makeLockRunner(tryLockResult: boolean) {
  const calls: string[] = [];
  const LockService = {
    getScriptLock: () => ({
      tryLock: (ms: number) => { calls.push('tryLock:' + ms); return tryLockResult; },
      releaseLock: () => { calls.push('release'); },
    }),
  };
  const run = new Function('LockService', `${extractFunction(adminArtifact, 'withChangeRequestDecisionLock_')}
    return withChangeRequestDecisionLock_;`)(LockService) as (fn: () => unknown) => any;
  return { run, calls };
}

test('★承認・却下: ロックが取れなければ処理せず、理由を返す', () => {
  const { run, calls } = makeLockRunner(false);
  let called = false;
  const result = run(() => { called = true; return { success: true }; });
  assert.equal(called, false, 'ロックが取れないのに承認を進めた');
  assert.equal(result.success, false);
  assert.match(result.error, /ほかの承認・却下を処理しています/);
  assert.deepEqual(calls, ['tryLock:30000']);
});

test('★承認・却下: ロックの中で処理し、失敗しても必ず解放する', () => {
  const ok = makeLockRunner(true);
  assert.deepEqual(ok.run(() => ({ success: true, requestId: 'CR1' })), { success: true, requestId: 'CR1' });
  assert.deepEqual(ok.calls, ['tryLock:30000', 'release']);
  const ng = makeLockRunner(true);
  assert.throws(() => ng.run(() => { throw new Error('途中で失敗'); }), /途中で失敗/);
  assert.deepEqual(ng.calls, ['tryLock:30000', 'release'], '例外のときにロックを解放していない');
});

test('★承認・却下の入口は必ずロックを通す（状態の確認もロックの中）', () => {
  // 承認は承認の入口の関数（approveChangeRequestWithLock_）の中でロックを取る（2026-12-20・退会の承認のメール・Chat を
  // ロックの外で出すため・docs/340 §9.5）。入口の分岐では取らない（内側の解放で外側まで外れる）
  const at = gas.indexOf("if (action === 'approveAdminChangeRequest') {");
  assert.notEqual(at, -1, 'approveAdminChangeRequest の分岐が無い');
  const branch = gas.slice(at, gas.indexOf('}', gas.indexOf('return JSON.stringify({ success: true', at)));
  assert.ok(branch.includes('approveChangeRequestWithLock_(parsedPayload)'), 'approveAdminChangeRequest が承認の入口の関数を通っていない');
  assert.ok(!branch.includes('withChangeRequestDecisionLock_'), '入口の分岐でもロックを取っている');
  assert.match(extractFunction(gas, 'approveChangeRequestWithLock_'),
    /withChangeRequestDecisionLock_\(function\(\) \{ return approveAdminChangeRequest_\(payload, after\); \}\)/,
    '承認がロックを通らずに処理している');
  // 却下は関数の中でロックを取る（却下メールをロックの外で送るため・2026-12-19 docs/340 §9.5）。
  // 状態の確認と書き込みはロックの中の計画で行う
  const reject = extractFunction(gas, 'rejectAdminChangeRequest_');
  assert.ok(reject.includes('withChangeRequestDecisionLock_(function()'), '却下がロックを通らずに処理している');
  const lockAt = reject.indexOf('withChangeRequestDecisionLock_(function()');
  assert.ok(reject.indexOf('changeRequestPlanReject_(') > lockAt, '却下の状態の確認がロックの外にある');
  assert.ok(extractFunction(gas, 'changeRequestPlanReject_').includes("!== 'PENDING'"), '却下の計画が状態を確かめていない');
  // 承認の本体を呼ぶのは承認の入口の関数（ロック付き）だけ、却下を呼ぶのは入口だけ。
  // 承認の入口の関数を呼ぶのは、入口と dryRun だけ
  const direct = [...codeOnly(gas).matchAll(/(?<!function )\b(approveAdminChangeRequest_|rejectAdminChangeRequest_)\(/g)].length;
  assert.equal(direct, 2, '承認・却下を直接呼ぶ箇所が増えた（ロックを通しているか確かめること）');
  const viaLock = [...codeOnly(gas).matchAll(/(?<!function )\bapproveChangeRequestWithLock_\(/g)].length;
  assert.equal(viaLock, 2, '承認の入口の関数を呼ぶ箇所が変わった');
});

// ── S37 退会の確定とログインの停止 ──────────────────────────────────
type Cell = unknown;
function makeSheet(rows: Cell[][]) {
  const data = rows.map((r) => r.slice());
  const writes: number[] = [];
  return {
    data, writes,
    getLastRow: () => data.length,
    getLastColumn: () => (data[0] ? data[0].length : 0),
    getRange: (r: number, c: number, nr: number, nc: number) => ({
      getValues: () => data.slice(r - 1, r - 1 + nr).map((row) => row.slice(c - 1, c - 1 + nc)),
      setValues: (vals: Cell[][]) => { vals.forEach((v, i) => { data[r - 1 + i] = v.slice(); writes.push(r + i); }); },
    }),
  };
}

const promote = new Function('Utilities', `
  ${extractFunction(adminArtifact, 'toBoolean_')}
  ${extractFunction(adminArtifact, 'normalizeDateInput_')}
  ${extractFunction(adminArtifact, 'promoteScheduledWithdrawals_')}
  return promoteScheduledWithdrawals_;
`)({ formatDate: (d: Date) => d.toISOString().slice(0, 10) }) as (ss: unknown, now: Date) => void;

const MEMBER_HEADER = ['会員ID', '会員状態コード', '退会日', '削除フラグ', '更新日時'];
const memberRows = () => [MEMBER_HEADER, ['M1', 'WITHDRAWAL_SCHEDULED', '2026-03-31', false, ''], ['M2', 'ACTIVE', '', false, '']];
const now = new Date('2026-04-01T03:00:00Z');

test('★退会の確定: 会員を退会にし、その会員のログインを止める', () => {
  const members = makeSheet(memberRows());
  const auth = makeSheet([['会員ID', 'アカウント有効フラグ', '更新日時'], ['M1', true, ''], ['M2', true, '']]);
  promote({ getSheetByName: (n: string) => (n === 'T_会員' ? members : n === 'T_認証アカウント' ? auth : null) }, now);
  assert.equal(members.data[1][1], 'WITHDRAWN');
  assert.equal(auth.data[1][1], false, '退会した会員のログインが残っている');
  assert.equal(auth.data[2][1], true, '退会していない会員のログインまで止めた');
});

test('★退会の確定: 認証の表が無ければ、会員を書き換えずに止めて知らせる', () => {
  const members = makeSheet(memberRows());
  assert.throws(() => promote({ getSheetByName: (n: string) => (n === 'T_会員' ? members : null) }, now), /退会の確定を止めました（1 名）/);
  assert.equal(members.data[1][1], 'WITHDRAWAL_SCHEDULED', '止めたのに会員を退会にした（ログインが残る）');
  assert.deepEqual(members.writes, []);
});

test('★退会の確定: 認証の表に列が無ければ、会員を書き換えずに止めて知らせる', () => {
  const members = makeSheet(memberRows());
  const auth = makeSheet([['会員ID', '更新日時'], ['M1', '']]);
  assert.throws(() => promote({ getSheetByName: (n: string) => (n === 'T_会員' ? members : n === 'T_認証アカウント' ? auth : null) }, now), /アカウント有効フラグ/);
  assert.deepEqual(members.writes, []);
});

test('退会の確定: 対象が 0 名なら、認証の表が無くても何もしない', () => {
  const members = makeSheet([MEMBER_HEADER, ['M2', 'ACTIVE', '', false, '']]);
  assert.doesNotThrow(() => promote({ getSheetByName: (n: string) => (n === 'T_会員' ? members : null) }, now));
});

// ── S38 退会の日次ジョブ（退会の確定・削除フラグ）は表や列が無いと止まり、件数を返す ──
// 以前は表・列が無いと何も言わずに戻り、ジョブは成功扱い（心拍も残る）になっていた。
const applyPolicy = (ss: unknown) => new Function('Utilities', 'getOrCreateDatabase_', `
  ${extractFunction(adminArtifact, 'toBoolean_')}
  ${extractFunction(adminArtifact, 'normalizeDateInput_')}
  ${extractFunction(adminArtifact, 'shouldAutoDeleteOnNextApril_')}
  ${extractFunction(adminArtifact, 'promoteScheduledWithdrawals_')}
  ${extractFunction(adminArtifact, 'applyWithdrawalDeletionPolicy_')}
  return applyWithdrawalDeletionPolicy_;
`)({ formatDate: (d: Date) => d.toISOString().slice(0, 10) }, () => ss)() as Record<string, number>;

const STAFF_HEADER = ['職員ID', '職員状態コード', '退会日', '削除フラグ', '更新日時'];
const policyBook = (over: Record<string, unknown> = {}) => {
  const sheets: Record<string, unknown> = {
    T_会員: makeSheet([MEMBER_HEADER, ['M1', 'WITHDRAWN', '2020-05-01', false, ''], ['M2', 'ACTIVE', '', false, '']]),
    T_事業所職員: makeSheet([STAFF_HEADER, ['S1', 'LEFT', '2020-05-01', false, ''], ['S2', 'LEFT', '2020-05-01', true, '']]),
    T_認証アカウント: makeSheet([['会員ID', 'アカウント有効フラグ', '更新日時']]),
    ...over,
  };
  return { sheets, getSheetByName: (n: string) => (sheets[n] as unknown) || null };
};

test('★退会の日次ジョブ: 削除フラグを付けた件数（会員・職員）と退会にした件数を返す', () => {
  const book = policyBook();
  const result = applyPolicy(book);
  assert.deepEqual(result, { promotedMembers: 0, markedMembers: 1, markedStaff: 1 });
  assert.equal((book.sheets.T_会員 as any).data[1][3], true);
  assert.equal((book.sheets.T_事業所職員 as any).data[1][3], true);
});

test('★退会の日次ジョブ: 職員の表が無ければ止めて知らせる（黙って成功にしない）', () => {
  assert.throws(() => applyPolicy(policyBook({ T_事業所職員: undefined })), /T_事業所職員/);
});

test('★退会の日次ジョブ: 削除フラグ・状態・退会日の列が無ければ止めて知らせる', () => {
  const staff = makeSheet([['職員ID', '職員状態コード', '削除フラグ'], ['S1', 'LEFT', false]]);
  assert.throws(() => applyPolicy(policyBook({ T_事業所職員: staff })), /T_事業所職員.*退会日/);
  assert.deepEqual(staff.writes, []);
});

test('★退会の日次ジョブ: 会員の表に退会の確定に要る列が無ければ止めて知らせる', () => {
  const members = makeSheet([['会員状態コード', '退会日', '削除フラグ'], ['WITHDRAWAL_SCHEDULED', '2026-03-31', false]]);
  assert.throws(() => applyPolicy(policyBook({ T_会員: members })), /会員ID/);
  assert.deepEqual(members.writes, []);
});

test('退会の日次ジョブ: 行が 0 件の表は正しい 0 件として止めない', () => {
  const result = applyPolicy(policyBook({
    T_会員: makeSheet([MEMBER_HEADER]),
    T_事業所職員: makeSheet([STAFF_HEADER]),
  }));
  assert.deepEqual(result, { promotedMembers: 0, markedMembers: 0, markedStaff: 0 });
});

// ── S19 アーカイブの復元: 指定したバッチの行が 1 行も無ければ正常にせず止める ──
// 以前は全表 0 件のまま正常に返り、「戻した」と誤認しえた（既に戻した・別の操作のログを指した場合）。
function loadRestore(sheets: Record<string, unknown>, appended: unknown[]) {
  return new Function('getOrCreateDatabase_', 'ARCHIVE_SOURCE_TABLES', 'appendRowsByHeaders_',
    'clearAllDataCache_', 'clearAdminDashboardCache_', 'clearTrainingManagementCache_', `
    ${extractFunction(adminArtifact, 'restoreArchiveBatch_')}
    return restoreArchiveBatch_;
  `)(() => ({ getSheetByName: (n: string) => sheets[n] || null }), ['T_会員', 'T_事業所職員'],
    (_ss: unknown, name: string, objs: unknown[]) => { appended.push([name, objs.length]); },
    () => {}, () => {}, () => {}) as (batchId: string) => any;
}
const archiveSheet = (rows: Cell[][]) => {
  const s = makeSheet(rows) as any;
  const orig = s.getRange;
  s.getRange = (r: number, c: number, nr: number, nc: number) => ({ ...orig(r, c, nr, nc), clearContent: () => {} });
  return s;
};
const ARCHIVE_HEADER = ['会員ID', 'アーカイブID', '削除バッチID', 'アーカイブ日時'];

test('★アーカイブの復元: 指定したバッチの行を戻し、表ごとの件数を返す', () => {
  const appended: unknown[] = [];
  const restore = loadRestore({ T_会員_archive: archiveSheet([ARCHIVE_HEADER, ['M1', 'A1', 'DEL-1', ''], ['M2', 'A2', 'DEL-2', '']]) }, appended);
  const result = restore('DEL-1');
  assert.deepEqual(result.restored, { T_会員: 1, T_事業所職員: 0 });
  assert.deepEqual(appended, [['T_会員', 1]]);
});

test('★アーカイブの復元: どの表にもそのバッチの行が無ければ止めて理由を出す（0 件で正常にしない）', () => {
  const appended: unknown[] = [];
  const restore = loadRestore({ T_会員_archive: archiveSheet([ARCHIVE_HEADER, ['M2', 'A2', 'DEL-2', '']]) }, appended);
  assert.throws(() => restore('DEL-9'), /DEL-9.*アーカイブにありません/);
  assert.deepEqual(appended, []);
});

test('★直近の削除バッチの復元（_APPLY）: バッチIDと合計件数をログに出す', () => {
  const logs: string[] = [];
  const apply = new Function('assertMasterOperator_', 'getOrCreateDatabase_', 'getRowsAsObjects_', 'restoreArchiveBatch_', 'Logger', `
    ${extractFunction(read('gas/admin/maintenance.gs'), 'restoreLastArchiveBatch_APPLY')}
    return restoreLastArchiveBatch_APPLY;
  `)(() => {}, () => ({}), () => [{ ログID: 'DEL-1' }, { ログID: 'DEL-2' }],
    (id: string) => ({ batchId: id, restored: { T_会員: 1, T_事業所職員: 2 } }),
    { log: (s: string) => logs.push(String(s)) }) as () => string;
  apply();
  const all = logs.join('\n');
  assert.match(all, /DEL-2/);
  assert.match(all, /合計 3 件/, '合計件数をログに出していない');
});

// ── B20 請求の選択肢マスタ: 会員の経路は現役役員だけ・画面が使う列だけ ──
// 以前は会員側の許可リストにあるだけで、役員でない会員にも 4 マスタを全列返していた（RD BR-09）。
const memberArtifact = read('gas/member/Code.gs');
const MASTER = {
  organizations: [{ 組織コード: 'O1', 組織名: '研修部', 組織種別: 'X', 表示順: 1, 全役員表示フラグ: false, 有効フラグ: true, 削除フラグ: false, 作成日時: 'c', 更新日時: 'u' }],
  roles: [{ 役職コード: 'R1', 役職名: '部長', 組織コード: 'O1', 委員長フラグ: true, 表示順: 1, 有効フラグ: true, 削除フラグ: false, 作成日時: 'c', 更新日時: 'u' }],
  paymentTypes: [{ 種別コード: 'P1', 種別名: '謝金', 対象区分: '両方', 表示順: 1, 有効フラグ: true, 削除フラグ: false }],
  workCategories: [{ 業務分類コード: 'W1', 業務分類名: '講師', 組織コード: 'O1', 単価: 5000, 表示順: 1, 有効フラグ: true, 削除フラグ: false, 作成日時: 'c', 更新日時: 'u' }],
};
function loadOfficerMasterForRequest(artifact: string, officer: boolean) {
  const calls: unknown[] = [];
  // 境界の値は生成物そのものから読む（会員 split は 'member'、管理 split は 'admin'）
  const boundary = (artifact.match(/var APP_SECURITY_BOUNDARY = '([a-z]+)'/) || [])[1];
  assert.ok(boundary, 'APP_SECURITY_BOUNDARY が生成物に無い');
  const fn = new Function('getOfficerMasterData_', 'isActiveOfficer_', 'getOrCreateDatabase_', 'APP_SECURITY_BOUNDARY', `
    ${extractFunction(artifact, 'getOfficerMasterDataForRequest_')}
    return getOfficerMasterDataForRequest_;
  `)(() => JSON.parse(JSON.stringify(MASTER)), (m: string, s: string) => { calls.push([m, s]); return officer; }, () => ({}), boundary) as (p: unknown) => any;
  return { fn, calls };
}

test('★請求の選択肢マスタ: 会員 split では依頼に __adminSession を書き込んでも役員の確認を飛ばせない', () => {
  const { fn } = loadOfficerMasterForRequest(memberArtifact, false);
  assert.throws(() => fn({ __adminSession: { loginId: 'x', isMaster: true }, __memberSession: { memberId: 'M1' } }), /役員のみ/);
});

test('★請求の選択肢マスタ: 会員の経路で役員でなければ返さない', () => {
  const { fn, calls } = loadOfficerMasterForRequest(memberArtifact, false);
  assert.throws(() => fn({ __memberSession: { memberId: 'M1', staffId: '' } }), /役員のみ/);
  assert.deepEqual(calls, [['M1', '']]);
});

test('★請求の選択肢マスタ: 会員の経路は画面が使う列だけを返す（支払い種別は返さない）', () => {
  const { fn } = loadOfficerMasterForRequest(memberArtifact, true);
  const data = fn({ __memberSession: { memberId: '', staffId: 'S1' } });
  assert.deepEqual(Object.keys(data.organizations[0]).sort(), ['全役員表示フラグ', '削除フラグ', '有効フラグ', '組織コード', '組織名', '表示順'].sort());
  assert.deepEqual(Object.keys(data.workCategories[0]).sort(), ['削除フラグ', '単価', '有効フラグ', '業務分類コード', '業務分類名', '組織コード', '表示順'].sort());
  assert.deepEqual(Object.keys(data.roles[0]).sort(), ['削除フラグ', '有効フラグ', '役職コード', '役職名', '組織コード', '表示順'].sort());
  assert.deepEqual(data.paymentTypes, []);
});

test('★請求の選択肢マスタ: 会員のセッションも管理者のセッションも無ければ返さない（fail-closed）', () => {
  const { fn } = loadOfficerMasterForRequest(memberArtifact, true);
  assert.throws(() => fn({}), /セッション/);
  assert.throws(() => fn({ __memberSession: { memberId: '', staffId: '' } }), /セッション/);
});

test('★請求の選択肢マスタ: 管理者の経路は今までどおり全列を返す', () => {
  const { fn, calls } = loadOfficerMasterForRequest(adminArtifact, false);
  const data = fn({ __adminSession: { loginId: 'a' } });
  assert.deepEqual(data, MASTER);
  assert.deepEqual(calls, []);
});

test('★請求の選択肢マスタ: 入口は必ず上の判定を通す（配線）', () => {
  for (const artifact of [memberArtifact, adminArtifact]) {
    assert.match(artifact, /if \(action === 'getOfficerMasterData'\) \{\s*return JSON\.stringify\(\{ success: true, data: getOfficerMasterDataForRequest_\(parsedPayload\) \}\);/);
  }
});

// ── E1 公開トークンの署名 ───────────────────────────────────────────
test('★公開トークンの署名は時間一定で比べる', () => {
  const body = codeOnly(extractFunction(publicArtifact, 'verifyPublicIdentityToken_'));
  assert.match(body, /secureCompareString_\(sig, expectedSig\)/);
  assert.doesNotMatch(body, /sig !== expectedSig|sig != expectedSig|sig === expectedSig/);
  const cmp = new Function(`${extractFunction(publicArtifact, 'secureCompareString_')} return secureCompareString_;`)() as (a: string, b: string) => boolean;
  assert.equal(cmp('abc', 'abc'), true);
  assert.equal(cmp('abc', 'abd'), false);
  assert.equal(cmp('abc', 'abcd'), false);
  assert.equal(cmp('', ''), true);
});
