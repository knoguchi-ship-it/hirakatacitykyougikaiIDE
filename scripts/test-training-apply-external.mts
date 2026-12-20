/**
 * 2026-12-19 公開ポータルの研修申込を書き込みの原則に合わせる（docs/340 段 2・TRD §3.3 W1〜W8・データ・IF §15・BR-23 v2.8）。
 *
 * gas-src の実関数（planExternalTrainingApplication_ と操作記録・一括書き込みの共通部品）を取り出し、
 * 偽のスプレッドシートと偽の Sheets API（全部反映か、何も反映しないか）で動かす（ミラー実装にしない・AGENTS L3.1）。
 * 研修の受付期間・申込方法・有効な申込の数え方は別の検査が持つので、ここでは差し替える。
 * 配線（鍵の外でメール・補正を呼ばない・画面の送信）だけ文字列で確かめる。
 *
 * GAS_SOURCE_ROOT を渡すと、そのディレクトリの gas-src で動かす（実装前に落ちることの確認用）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readGasSource } from './lib/gas-source.mjs';
import { fakeDb, applyBatch, rowsOf } from './lib/fake-sheet-tx.mts';

const source = process.env.GAS_SOURCE_ROOT ? readGasSource(process.env.GAS_SOURCE_ROOT) : readGasSource();

function block(src: string, head: string): string {
  const start = src.indexOf(head);
  assert.notEqual(start, -1, `${head} が見つからない`);
  const open = src.slice(start + head.length).search(/[{[]/) + start + head.length;
  const close = src[open] === '{' ? '}' : ']';
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === src[open]) depth += 1;
    if (src[i] === close) { depth -= 1; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`${head} の終わりが見つからない`);
}
const fn = (name: string) => block(source, `function ${name}(`);

const T_H = ['研修ID', '研修名', '定員', '申込者数', '更新日時', '削除フラグ', '__mode', '__asks', '申込開始日', '申込締切日'];
const EX_H = ['外部申込者ID', '氏名', 'フリガナ', 'メールアドレス', '電話番号', '事業所名', '同意日時', '作成日時', '更新日時', '削除フラグ'];
const AP_H = ['申込ID', '研修ID', '会員ID', '申込者区分コード', '申込者ID', '職員ID', '申込状態コード', '申込日時', '取消日時', '備考',
  '作成日時', '更新日時', '削除フラグ', '会員照合結果コード', '照合会員ID', '照合職員ID', '申告介護支援専門員番号',
  '外部申込者ID', '出欠状態コード', '出欠記録日時', '出欠記録者メール', '事務局メモ'];
const OP_H = ['操作ID', 'action', '境界', '実行者', '結果JSON', '実行日時'];

const NAMES = ['publicApplyRefusal_', 'planExternalTrainingApplication_', 'planExternalTrainingCancel_',
  'findTrainingInSnap_', 'assertMemberApplicantInSnap_', 'txTrainingApplicantCount_', 'appliedRowsInSnap_',
  'planMemberTrainingApplication_', 'planMemberTrainingCancel_', 'isMemberApplicationRecord_',
  'getApplicationApplicantType_', 'getApplicationApplicantId_',
  'rosterRefusal_', 'txResolveExternalApplicant_', 'planRosterMemberAdd_', 'planRosterGuestAdd_', 'planRosterCancel_',
  'saveAttendanceBatch_', 'normalizeApplicantEmailKey_',
  'normalizeOperationId_', 'findOperationRecord_', 'operationRecordResult_', 'txRecordOperation_',
  'confirmRecordAppliedViaApi_', 'runRecordedOperation_',
  'rehearsalCellKey_', 'createSheetWriteTx_', 'txHeaders_', 'txUpdateRow_', 'txAppend_', 'isPlainDateString_', 'isPlainNumberString_',
  'dateStringToSheetSerial_', 'sheetsApiUserEnteredCell_', 'txBuildRequests_', 'txCommit_',
  'rowsFromValues_', 'settleTrainingCapacityAfterCommit_', 'readTrainingApplyRowsViaApi_', 'isCapacityOverflowCanceledInSnap_'];

function load(db: ReturnType<typeof fakeDb>) {
  const env = `
    var deps = arguments[0];
    ${block(source, 'var TEXT_FORMAT_COLUMNS_ = ')};
    ${(source.match(/^var OPERATION_RECORD_TABLE_ = .*;$/m) || [''])[0]}
    var SpreadsheetApp = { flush: function() {} };
    var ScriptApp = { getOAuthToken: function() { return 'token'; } };
    var Utilities = { getUuid: function() { deps.uuid += 1; return 'abcdef' + deps.uuid + '0-0000-0000'; } };
    var UrlFetchApp = { fetch: function() { return { getResponseCode: function() { return 500; }, getContentText: function() { return ''; } }; } };
    function getRowsAsObjects_(ss, name) { return deps.rowsOf(ss, name); }
    // Sheets API の読み込み（書いた後の内容を返す）。deps.apiDown なら失敗
    function fetchSheetsValuesBatch_(ss, ranges, dim) {
      if (deps.apiDown) return null;
      return ranges.map(function(r) { return JSON.parse(JSON.stringify(deps.db.sheets[r.slice(1, -1)].values)); });
    }
    ${(source.match(/^var TRAINING_CAPACITY_OVERFLOW_NOTE_ = .*;$/m) || [''])[0]}
    function sheetsApiBatchUpdate_(id, requests) { return deps.batch(requests); }
    function toBoolean_(v) { return v === true || String(v).toUpperCase() === 'TRUE'; }
    // 研修の受付期間・申込方法・会員照合は別の検査（test:training-apply-rules ほか）が持つ。ここは差し替える
    function computeTrainingAvailability_(t) { return { isApplicationOpen: t['__mode'] !== 'closed', applicationStatusReason: '申込受付期間外です' }; }
    function resolveTrainingApplyMode_(t) { return t['__mode'] === 'none' || t['__mode'] === 'external' ? t['__mode'] : 'internal'; }
    function resolveTrainingAsksMemberNumber_(t) { return t['__asks'] === true; }
    function matchTrainingApplicantMembership_(members, staff, name, cm) { return { code: cm ? 'MATCHED' : 'NO_NUMBER', memberId: cm ? 'M1' : '', staffId: '' }; }
    function buildTrainingApplicationRelationContextFromRows_(snap) { return {}; }
    function getTrainingApplicationRows_(ss, opts) {
      return (opts.rows || []).filter(function(r) {
        return !toBoolean_(r['削除フラグ']) && (!opts.appliedOnly || r['申込状態コード'] === 'APPLIED') && r['研修ID'] === opts.trainingId;
      });
    }
    function isTrainingCancelable_(row, cols) { return row[cols['__mode']] !== 'nocancel'; }
    var Session = { getActiveUser: function() { return { getEmail: function() { return 'op@example.test'; } }; } };
    function checkAdminBySession_() { return true; }
    function getOrCreateDatabase_() { return deps.db; }
    function clearAllDataCache_() {}
    function isKnownMasterCode_(ss, m, code) { return ['PRESENT', 'ABSENT', 'UNRECORDED'].indexOf(code) >= 0; }
    function generateTrainingApplyId_() { deps.applySeq += 1; return 'AP-TEST' + deps.applySeq; }
  `;
  const body = env + NAMES.map(fn).join('\n') + `\nreturn { ${NAMES.map((n) => `${n}: ${n}`).join(', ')} };`;
  const deps: any = { db, rowsOf, uuid: 0, applySeq: 0, batch: (requests: any[]) => applyBatch(db, requests), apiDown: false };
  const api = new Function(body)(deps) as Record<string, any>;
  api.__deps = deps;
  return api as Record<string, (...a: any[]) => any>;
}

function newDb(opts: { capacity?: number; applied?: unknown[][]; externals?: unknown[][]; mode?: string; asks?: boolean } = {}) {
  return fakeDb({
    T_研修: [T_H, ['T1', '★研修', opts.capacity ?? 0, 0, '', false, opts.mode || '', opts.asks === true, '', '']],
    T_外部申込者: [EX_H, ...(opts.externals || [])],
    T_研修申込: [AP_H, ...(opts.applied || [])],
    T_会員: [['会員ID', '削除フラグ'], ['M1', false], ['M2', false]],
    T_事業所職員: [['職員ID', '会員ID', '削除フラグ'], ['S1', 'M2', false]],
    T_操作記録: [OP_H],
  });
}
const TABLES = ['T_研修', 'T_会員', 'T_事業所職員', 'T_外部申込者', 'T_研修申込'];
const snapOf = (db: any) => Object.fromEntries(TABLES.map((t) => [t, rowsOf(db, t)]));
const INPUT = { trainingId: 'T1', name: '★申込 太郎', kana: 'モウシコミ', email: 'Apply@Example.test', phone: '0000000000', officeName: '★事業所', declaredCm: '' };
const NOW = '2026-12-19T00:00:00.000Z';

let opSeq = 0;
function apply(gas: any, db: any, input: any = INPUT, operationId = `op-test-${String(++opSeq).padStart(4, '0')}`) {
  let planned: any = null;
  const out = gas.runRecordedOperation_({ ss: db, operationId, actionName: 'applyTrainingExternal', boundary: 'public', actorId: '' }, (tx: any) => {
    planned = gas.planExternalTrainingApplication_(tx, snapOf(db), input, NOW);
    return { applyId: planned.applyId };
  });
  return { out, planned };
}
const applyRows = (db: any) => rowsOf(db, 'T_研修申込');

test('新しい申込者: 外部申込者・申込・申込者数・操作記録を 1 回の一括書き込みで書く（その場の書き込みは無い）', () => {
  const db = newDb();
  const gas = load(db);
  const { out, planned } = apply(gas, db);
  assert.equal(db.batchCalls, 1);
  assert.equal(db.directWrites.count, 0);
  assert.equal(out.alreadyApplied, false);
  assert.equal(out.result.applyId, planned.applyId);
  const ex = rowsOf(db, 'T_外部申込者');
  assert.equal(ex.length, 1);
  const ap = applyRows(db);
  assert.equal(ap.length, 1);
  assert.equal(ap[0]['申込ID'], planned.applyId);
  assert.equal(ap[0]['申込者区分コード'], 'EXTERNAL');
  assert.equal(ap[0]['申込者ID'], ex[0]['外部申込者ID']);
  assert.equal(ap[0]['申込状態コード'], 'APPLIED');
  assert.equal(rowsOf(db, 'T_研修')[0]['申込者数'], 1);
  const rec = rowsOf(db, 'T_操作記録');
  assert.equal(rec.length, 1);
  assert.deepEqual(JSON.parse(String(rec[0]['結果JSON'])), { applyId: planned.applyId }, '記録に個人情報を入れない');
});

test('同じ操作ID の 2 回目は書かずに最初の申込ID を返す（二重送信・応答が届かなかったときの再送）', () => {
  const db = newDb();
  const gas = load(db);
  const first = apply(gas, db, INPUT, 'op-same-00001');
  const second = apply(gas, db, INPUT, 'op-same-00001');
  assert.equal(second.out.alreadyApplied, true);
  assert.equal(second.out.result.applyId, first.out.result.applyId);
  assert.equal(applyRows(db).length, 1);
  assert.equal(db.batchCalls, 1);
});

test('BR-23 v2.8: 同じ研修・同じ人の 2 件目（別の操作ID）も受け付ける。外部申込者は増やさない', () => {
  const db = newDb();
  const gas = load(db);
  apply(gas, db);
  apply(gas, db, { ...INPUT, email: '  apply@example.TEST ' });
  assert.equal(applyRows(db).length, 2);
  assert.equal(rowsOf(db, 'T_外部申込者').length, 1, 'メールアドレスは大文字小文字・前後の空白をそろえて同じ人');
  assert.equal(rowsOf(db, 'T_研修')[0]['申込者数'], 2);
});

test('登録済みの外部申込者: 空欄だけ埋め、登録済みの氏名・電話は上書きしない', () => {
  const db = newDb({ externals: [['EXT-OLD', '★登録 済子', '', 'apply@example.test', '1111111111', '', '', '', '', false]] });
  const gas = load(db);
  const { planned } = apply(gas, db);
  assert.equal(planned.externalId, 'EXT-OLD');
  const ex = rowsOf(db, 'T_外部申込者');
  assert.equal(ex.length, 1);
  assert.equal(ex[0]['氏名'], '★登録 済子');
  assert.equal(ex[0]['電話番号'], '1111111111');
  assert.equal(ex[0]['フリガナ'], 'モウシコミ');
  assert.equal(ex[0]['事業所名'], '★事業所');
});

test('満員・受付外・申込方法が違うときは何も書かずに理由を返す', () => {
  const full = newDb({ capacity: 1, applied: [['AP-X', 'T1', '', 'EXTERNAL', 'EXT-Z', '', 'APPLIED', '', '', '', '', '', false, 'NOT_ASKED', '', '', '']] });
  assert.throws(() => apply(load(full), full), (e: any) => e.publicApplyMessage === '定員に達しています');
  assert.equal(full.batchCalls, 0);
  for (const [mode, msg] of [['closed', '申込受付期間外です'], ['none', 'この研修は申込を受け付けていません。'],
    ['external', 'この研修は案内にある申込フォームからお申し込みください。']]) {
    const db = newDb({ mode });
    assert.throws(() => apply(load(db), db), (e: any) => e.publicApplyMessage === msg);
    assert.equal(db.batchCalls, 0);
    assert.equal(rowsOf(db, 'T_操作記録').length, 0);
  }
  const db = newDb();
  assert.throws(() => apply(load(db), db, { ...INPUT, trainingId: 'NOPE' }), (e: any) => e.publicApplyMessage === '研修が見つかりません');
});

test('取り消された申込は定員に数えない', () => {
  const db = newDb({ capacity: 1, applied: [['AP-X', 'T1', '', 'EXTERNAL', 'EXT-Z', '', 'CANCELED', '', '', '', '', '', false, 'NOT_ASKED', '', '', '']] });
  apply(load(db), db);
  assert.equal(applyRows(db).filter((r) => r['申込状態コード'] === 'APPLIED').length, 1);
});

test('会員番号を尋ねる研修だけ照合結果と番号を保存する（BR-21）', () => {
  const asked = newDb({ asks: true });
  apply(load(asked), asked, { ...INPUT, declaredCm: '12345678' });
  assert.equal(applyRows(asked)[0]['会員照合結果コード'], 'MATCHED');
  assert.equal(String(applyRows(asked)[0]['申告介護支援専門員番号']), '12345678');
  const notAsked = newDb();
  apply(load(notAsked), notAsked, { ...INPUT, declaredCm: '12345678' });
  assert.equal(applyRows(notAsked)[0]['会員照合結果コード'], 'NOT_ASKED');
  assert.equal(applyRows(notAsked)[0]['申告介護支援専門員番号'], '');
});

test('一括書き込みが拒否されたら何も変わらず「データは変わっていません」', () => {
  const db = newDb();
  db.batchMode = 'reject';
  assert.throws(() => apply(load(db), db), /データは変わっていません/);
  assert.equal(applyRows(db).length, 0);
  assert.equal(rowsOf(db, 'T_外部申込者').length, 0);
  assert.equal(rowsOf(db, 'T_操作記録').length, 0);
});

test('★配線: 操作ID を確かめ、読むのは 1 回、メールとキャッシュの消去は鍵を外した後、補正は呼ばない', () => {
  // 入口は設定の写しを始めて終えるだけ（例外でも終える）。中身は applyTrainingExternalMemoized_
  const entry = fn('applyTrainingExternal_');
  assert.match(entry, /beginSystemSettingsMemo_\(\);\s*try \{[\s\S]*assertPublicPortalIntakeOpen_\(getOrCreateDatabase_\(\), 'TRAINING'\);[\s\S]*return applyTrainingExternalMemoized_\(payload, timing\);\s*\} finally \{\s*endSystemSettingsMemo_\(\);/);
  const body = fn('applyTrainingExternalMemoized_');
  assert.match(body, /normalizeOperationId_\(payload\.operationId\)/);
  assert.equal((body.match(/readTrainingApplySnap_\(/g) || []).length, 1);
  assert.doesNotMatch(body, /backfillApplicationApplicantIdentity_|appendRowsByHeaders_|updateTrainingApplicantCount_|resolveOrCreateExternalApplicant_/);
  const release = body.indexOf('lock.releaseLock()');
  assert.ok(release > 0 && body.indexOf('sendTrainingApplicationReceipt_(') > release, 'メールは鍵の外');
  assert.ok(body.indexOf('clearAllDataCache_()') > release, 'キャッシュの消去は鍵の外');
  assert.match(body, /if \(outcome\.alreadyApplied\)/, '送り直しではメールを 2 通送らない');
});

test('★画面: 送信中は入力欄・「戻る」・送信を止め、操作ID をつけて送り、通信の失敗では照会する', () => {
  const src = fs.readFileSync('src/public-portal/components/ExternalApplyForm.tsx', 'utf8');
  assert.match(src, /useSubmitGuard\(\)/);
  assert.match(src, /<fieldset disabled=\{busy\}/);
  assert.match(src, /submitWithOutcomeCheck/);
  assert.match(src, /callApi<.*>\('getOperationResult'/);
  assert.doesNotMatch(src, /setBusy\(/, '送信中の印は useSubmitGuard だけが持つ');
});

test('★完了画面: 申込ID は「このポータルから取り消すとき」に要る。メールが届かないときは氏名で問い合わせる', () => {
  const app = fs.readFileSync('src/public-portal/App.tsx', 'utf8');
  assert.match(app, /申込ID（このポータルから取り消すときに必要です）/);
  assert.match(app, /お名前で事務局へお問い合わせください/);
  assert.doesNotMatch(app, /申込IDを控えて事務局へお問い合わせください/);
});

// ── 公開の取消（申込ID とメールアドレス。BR-24 を出すときに廃止）──────────────────────────
function cancel(gas: any, db: any, input: any, operationId = `op-cancel-${String(++opSeq).padStart(4, '0')}`) {
  return gas.runRecordedOperation_({ ss: db, operationId, actionName: 'cancelTrainingExternal', boundary: 'public', actorId: '' }, (tx: any) => {
    gas.planExternalTrainingCancel_(tx, snapOf(db), input, NOW);
    return { canceled: true };
  });
}

test('取消: 申込の取消・取消日時・申込者数・操作記録を 1 回の一括書き込みで書く。メールは大文字小文字を問わない', () => {
  const db = newDb();
  const gas = load(db);
  const { planned } = apply(gas, db);
  apply(gas, db, { ...INPUT, name: '★別 花子' }); // 同じメールの 2 件目
  const calls = db.batchCalls;
  cancel(gas, db, { applyId: planned.applyId, email: ' APPLY@example.test ' });
  assert.equal(db.batchCalls, calls + 1);
  assert.equal(db.directWrites.count, 0);
  const row = applyRows(db).find((r) => r['申込ID'] === planned.applyId)!;
  assert.equal(row['申込状態コード'], 'CANCELED');
  assert.equal(row['取消日時'], NOW);
  assert.equal(rowsOf(db, 'T_研修')[0]['申込者数'], 1);
});

test('取消: 同じ操作ID の 2 回目は何もしない。別の操作ID なら「既に取り消されています」', () => {
  const db = newDb();
  const gas = load(db);
  const { planned } = apply(gas, db);
  const first = cancel(gas, db, { applyId: planned.applyId, email: INPUT.email }, 'op-cancel-same1');
  const again = cancel(gas, db, { applyId: planned.applyId, email: INPUT.email }, 'op-cancel-same1');
  assert.equal(first.alreadyApplied, false);
  assert.equal(again.alreadyApplied, true);
  assert.throws(() => cancel(gas, db, { applyId: planned.applyId, email: INPUT.email }), (e: any) => e.publicApplyMessage === 'この申込は既に取り消されています');
});

test('取消: 見つからない・メールが違う・取消できない研修は何も書かずに断る', () => {
  const db = newDb();
  const gas = load(db);
  const { planned } = apply(gas, db);
  const calls = db.batchCalls;
  assert.throws(() => cancel(gas, db, { applyId: 'AP-NONE', email: INPUT.email }), (e: any) => e.publicApplyMessage === '申込が見つかりません');
  assert.throws(() => cancel(gas, db, { applyId: planned.applyId, email: 'other@example.test' }), (e: any) => e.publicApplyMessage === 'メールアドレスが一致しません');
  db.sheets['T_研修'].values[1][T_H.indexOf('__mode')] = 'nocancel';
  assert.throws(() => cancel(gas, db, { applyId: planned.applyId, email: INPUT.email }), (e: any) => /キャンセルできません/.test(e.publicApplyMessage));
  assert.equal(db.batchCalls, calls);
  assert.equal(applyRows(db)[0]['申込状態コード'], 'APPLIED');
});

test('★取消の配線: 操作ID を確かめ、鍵の中で読んで一括書き込み、キャッシュの消去は鍵の外', () => {
  const body = fn('cancelTrainingExternal_');
  assert.match(body, /normalizeOperationId_\(payload\.operationId\)/);
  assert.match(body, /LockService\.getScriptLock\(\)/);
  assert.match(body, /runRecordedOperation_\(/);
  assert.doesNotMatch(body, /updateRowByKey_|updateTrainingApplicantCount_/);
  assert.ok(body.indexOf('clearAllDataCache_()') > body.indexOf('lock.releaseLock()'));
  const form = fs.readFileSync('src/public-portal/components/CancelForm.tsx', 'utf8');
  assert.match(form, /useSubmitGuard\(\)/);
  assert.match(form, /<fieldset disabled=\{busy\}/);
  assert.match(form, /submitWithOutcomeCheck/);
  assert.doesNotMatch(form, /setBusy\(/);
});

// ── 会員マイページの申込・取消（同じ人の重複は今まで通り作らない）────────────────────────
function memberWrite(gas: any, db: any, plan: string, input: any, operationId = `op-member-${String(++opSeq).padStart(4, '0')}`) {
  return gas.runRecordedOperation_({ ss: db, operationId, actionName: plan, boundary: 'member', actorId: 'M:' + input.memberId }, (tx: any) =>
    gas[plan](tx, snapOf(db), input, NOW));
}
const M_IN = { trainingId: 'T1', memberId: 'M1', staffId: '' };

test('会員の申込: 申込・申込者数・操作記録を 1 回の一括書き込み。同じ人の 2 件目は作らず既存の申込を返す', () => {
  const db = newDb();
  const gas = load(db);
  const first = memberWrite(gas, db, 'planMemberTrainingApplication_', M_IN);
  assert.equal(first.result.duplicate, false);
  assert.equal(db.batchCalls, 1);
  assert.equal(db.directWrites.count, 0);
  assert.equal(applyRows(db)[0]['申込者区分コード'], 'MEMBER');
  assert.equal(rowsOf(db, 'T_研修')[0]['申込者数'], 1);
  const again = memberWrite(gas, db, 'planMemberTrainingApplication_', M_IN);
  assert.equal(again.result.duplicate, true);
  assert.equal(again.result.applicationId, first.result.applicationId);
  assert.equal(applyRows(db).length, 1);
  const same = memberWrite(gas, db, 'planMemberTrainingApplication_', M_IN, 'op-member-same');
  const replay = memberWrite(gas, db, 'planMemberTrainingApplication_', M_IN, 'op-member-same');
  assert.equal(replay.alreadyApplied, true);
  assert.deepEqual(replay.result, same.result);
});

test('会員の申込: 職員は自分の事業所の会員ID でだけ申し込める。満員は断る（何も書かない）', () => {
  const db = newDb({ capacity: 1 });
  const gas = load(db);
  assert.throws(() => memberWrite(gas, db, 'planMemberTrainingApplication_', { ...M_IN, memberId: 'NONE' }), /対象会員が見つかりません/);
  assert.throws(() => memberWrite(gas, db, 'planMemberTrainingApplication_', { ...M_IN, staffId: 'S1' }), /紐付けが一致しません/);
  memberWrite(gas, db, 'planMemberTrainingApplication_', { trainingId: 'T1', memberId: 'M2', staffId: 'S1' });
  const calls = db.batchCalls;
  assert.throws(() => memberWrite(gas, db, 'planMemberTrainingApplication_', M_IN), /定員に達したため/);
  assert.equal(db.batchCalls, calls);
});

test('会員の取消: 取消・取消日時・申込者数を 1 回の一括書き込み。申込が無ければ断る', () => {
  const db = newDb();
  const gas = load(db);
  memberWrite(gas, db, 'planMemberTrainingApplication_', M_IN);
  memberWrite(gas, db, 'planMemberTrainingApplication_', { trainingId: 'T1', memberId: 'M2', staffId: 'S1' });
  const out = memberWrite(gas, db, 'planMemberTrainingCancel_', M_IN);
  assert.deepEqual(out.result, { canceled: true, applicants: 1 });
  const row = applyRows(db).find((r) => r['会員ID'] === 'M1')!;
  assert.equal(row['申込状態コード'], 'CANCELED');
  assert.equal(row['取消日時'], NOW);
  assert.equal(rowsOf(db, 'T_研修')[0]['申込者数'], 1);
  assert.throws(() => memberWrite(gas, db, 'planMemberTrainingCancel_', M_IN), /キャンセル対象の申込が見つかりません/);
  db.sheets['T_研修'].values[1][T_H.indexOf('__mode')] = 'nocancel';
  assert.throws(() => memberWrite(gas, db, 'planMemberTrainingCancel_', { trainingId: 'T1', memberId: 'M2', staffId: 'S1' }), /キャンセルできません/);
});

test('★会員の配線: 操作ID と本人（セッション）を確かめ、読むのは 1 回、キャッシュの消去は鍵の外', () => {
  const body = fn('runMemberTrainingWrite_');
  assert.match(body, /normalizeOperationId_\(payload\.operationId\)/);
  assert.match(body, /operationActorOf_\(payload\)/);
  assert.equal((body.match(/readTrainingApplySnap_\(/g) || []).length, 1);
  assert.ok(body.indexOf('clearAllDataCache_()') > body.indexOf('lock.releaseLock()'));
  for (const name of ['applyTraining_', 'cancelTraining_']) {
    assert.doesNotMatch(fn(name), /backfillApplicationApplicantIdentity_|setValue\(|appendRowsByHeaders_/);
  }
  const api = fs.readFileSync('src/services/api.ts', 'utf8');
  const applyApi = api.slice(api.indexOf('async applyTraining('), api.indexOf('async applyTraining(') + 900);
  assert.match(applyApi, /submitWithOutcomeCheck/);
  assert.match(applyApi, /'getOperationResult'/);
  const ui = fs.readFileSync('src/components/TrainingApply.tsx', 'utf8');
  assert.match(ui, /useSubmitGuard\(\)/);
});

test('★会員の配線: 職員の研修画面とマイページの申込も、送信中の二重押しを同期的に止める（W4）', () => {
  const staffView = fs.readFileSync('src/components/StaffTrainingView.tsx', 'utf8');
  assert.match(staffView, /useSubmitGuard\(\)/);
  assert.match(staffView, /const handleApply = \(trainingId: string\) => run\(async \(\) => \{/);
  assert.match(staffView, /const handleCancel = \(trainingId: string\) => run\(async \(\) => \{/);
  assert.match(staffView, /const closeView = \(\) => \{ if \(busy\) return; onClose\(\); \};/, '送信中はモーダルを閉じない');
  assert.doesNotMatch(staffView, /onClick=\{onClose\}/, '閉じる操作はすべて closeView を通す');
  assert.doesNotMatch(staffView, /setBusy\(/);
  const memberForm = fs.readFileSync('src/components/MemberForm.tsx', 'utf8');
  assert.match(memberForm, /run: runTrainingApply \} = useSubmitGuard\(\)/);
  assert.match(memberForm, /const handleTrainingApply = \(trainingId: string\) => runTrainingApply\(async \(\) => \{/);
  assert.match(memberForm, /disabled=\{trainingApplyBusy \|\| submittingTrainingId !== null\}/);
});

// ── 管理画面の名簿（追加・ゲスト追加・取消・出欠の一括）────────────────────────────────
function rosterWrite(gas: any, db: any, plan: string, input: any, operationId = `op-roster-${String(++opSeq).padStart(4, '0')}`) {
  return gas.runRecordedOperation_({ ss: db, operationId, actionName: plan, boundary: 'admin', actorId: 'A:op' }, (tx: any) =>
    gas[plan](tx, snapOf(db), { operatorEmail: 'op@example.test', memo: '', ...input }, NOW));
}

test('名簿の会員追加: 1 回の一括書き込み。重複は { error: already_applied }、定員超えは通して知らせる', () => {
  const db = newDb({ capacity: 1 });
  const gas = load(db);
  const first = rosterWrite(gas, db, 'planRosterMemberAdd_', { trainingId: 'T1', memberId: 'M1', staffId: '' });
  assert.equal(first.result.ok, true);
  assert.equal(first.result.capacityExceeded, false);
  assert.equal(db.batchCalls, 1);
  assert.equal(db.directWrites.count, 0);
  assert.throws(() => rosterWrite(gas, db, 'planRosterMemberAdd_', { trainingId: 'T1', memberId: 'M1', staffId: '' }),
    (e: any) => e.rosterRefusal.error === 'already_applied' && e.rosterRefusal.applyId === first.result.applyId);
  const over = rosterWrite(gas, db, 'planRosterMemberAdd_', { trainingId: 'T1', memberId: 'M2', staffId: 'S1' });
  assert.deepEqual([over.result.capacityExceeded, over.result.applicants], [true, 2]);
  assert.equal(rowsOf(db, 'T_研修')[0]['申込者数'], 2);
  assert.throws(() => rosterWrite(gas, db, 'planRosterMemberAdd_', { trainingId: 'NOPE', memberId: 'M1', staffId: '' }),
    (e: any) => e.rosterRefusal.error === 'training not found');
});

test('名簿の職員追加（職員IDだけ）: 事業所の会員ID を補い、会員の申込と同じ形で書く（2026-12-20 ステージングで名簿から消える不具合）', () => {
  const db = newDb();
  const gas = load(db);
  const add = rosterWrite(gas, db, 'planRosterMemberAdd_', { trainingId: 'T1', memberId: '', staffId: 'S1' });
  assert.equal(add.result.ok, true);
  const row = applyRows(db).find((r: any) => r['申込ID'] === add.result.applyId);
  assert.deepEqual([row['会員ID'], row['職員ID'], row['申込者区分コード'], row['申込者ID']], ['M2', 'S1', 'MEMBER', 'M2'],
    '申込者ID に職員ID を入れると、名簿の整合の検査（会員ID参照不正）で行が見えなくなる');
  assert.throws(() => rosterWrite(gas, db, 'planRosterMemberAdd_', { trainingId: 'T1', memberId: '', staffId: 'S1' }),
    (e: any) => e.rosterRefusal.error === 'already_applied', '同じ職員の 2 件目は断る');
  assert.throws(() => rosterWrite(gas, db, 'planRosterMemberAdd_', { trainingId: 'T1', memberId: '', staffId: 'NOPE' }),
    (e: any) => e.rosterRefusal.error === 'staff not found', '見つからない職員は書かずに断る');
});

test('名簿のゲスト追加: 同じメールの人を再利用し、同じ研修の 2 件目は断る。メールが空なら新しい人', () => {
  const db = newDb({ externals: [['EXT-OLD', '★登録 済子', '', 'guest@example.test', '', '', '', '', '', false]] });
  const gas = load(db);
  const g = rosterWrite(gas, db, 'planRosterGuestAdd_', { trainingId: 'T1', guest: { name: '★ゲスト', email: 'GUEST@example.test' } });
  assert.equal(g.result.externalId, 'EXT-OLD');
  assert.equal(g.result.reusedExternal, true);
  assert.equal(rowsOf(db, 'T_外部申込者')[0]['氏名'], '★登録 済子', '登録済みの氏名を上書きしない');
  assert.throws(() => rosterWrite(gas, db, 'planRosterGuestAdd_', { trainingId: 'T1', guest: { name: '★ゲスト', email: 'guest@example.test' } }),
    (e: any) => e.rosterRefusal.error === 'already_applied');
  rosterWrite(gas, db, 'planRosterGuestAdd_', { trainingId: 'T1', guest: { name: '★メールなし', email: '' } });
  assert.equal(rowsOf(db, 'T_外部申込者').length, 2);
  assert.equal(applyRows(db).length, 2);
});

test('名簿の取消: 申込中だけ取り消し、取消日時・備考・申込者数を書く。同じ操作ID の 2 回目は何もしない', () => {
  const db = newDb();
  const gas = load(db);
  const add = rosterWrite(gas, db, 'planRosterMemberAdd_', { trainingId: 'T1', memberId: 'M1', staffId: '' });
  const c1 = rosterWrite(gas, db, 'planRosterCancel_', { applyId: add.result.applyId, reason: '★理由' }, 'op-roster-cancel1');
  const c2 = rosterWrite(gas, db, 'planRosterCancel_', { applyId: add.result.applyId, reason: '★理由' }, 'op-roster-cancel1');
  assert.equal(c1.alreadyApplied, false);
  assert.equal(c2.alreadyApplied, true);
  const row = applyRows(db)[0];
  assert.equal(row['申込状態コード'], 'CANCELED');
  assert.equal(row['取消日時'], NOW);
  assert.match(String(row['備考']), /管理者キャンセル\(op@example\.test\): ★理由$/);
  assert.equal(rowsOf(db, 'T_研修')[0]['申込者数'], 0);
  assert.throws(() => rosterWrite(gas, db, 'planRosterCancel_', { applyId: add.result.applyId, reason: '' }),
    (e: any) => e.rosterRefusal.error === 'この申込は既に取り消されています');
  assert.throws(() => rosterWrite(gas, db, 'planRosterCancel_', { applyId: 'AP-NONE', reason: '' }), (e: any) => e.rosterRefusal.error === 'applyId not found');
});

test('出欠の一括: 1 回読んで 1 回の一括書き込み。不正な行は結果に出し、正しい行だけ書く。拒否なら何も変わらない', () => {
  const db = newDb();
  const gas = load(db);
  const a = rosterWrite(gas, db, 'planRosterMemberAdd_', { trainingId: 'T1', memberId: 'M1', staffId: '' }).result.applyId;
  const b = rosterWrite(gas, db, 'planRosterMemberAdd_', { trainingId: 'T1', memberId: 'M2', staffId: 'S1' }).result.applyId;
  const calls = db.batchCalls;
  const out = gas.saveAttendanceBatch_({ entries: [{ applyId: a, status: 'PRESENT' }, { applyId: b, status: 'NOPE' }, { applyId: 'AP-NONE', status: 'PRESENT' }] });
  assert.equal(db.batchCalls, calls + 1);
  assert.deepEqual(out.results.map((r: any) => !!r.ok), [true, false, false]);
  assert.equal(applyRows(db).find((r) => r['申込ID'] === a)!['出欠状態コード'], 'PRESENT');
  assert.equal(applyRows(db).find((r) => r['申込ID'] === a)!['出欠記録者メール'], 'op@example.test');
  db.batchMode = 'reject';
  assert.throws(() => gas.saveAttendanceBatch_({ entries: [{ applyId: b, status: 'ABSENT' }] }), /データは変わっていません/);
  assert.notEqual(applyRows(db).find((r) => r['申込ID'] === b)!['出欠状態コード'], 'ABSENT');
});

test('★名簿の配線: 追加・ゲスト・取消は操作ID と本人を確かめ、鍵の中で読んで一括書き込み。画面は送信中を止める', () => {
  const run = fn('runRosterWrite_');
  assert.match(run, /normalizeOperationId_\(payload\.operationId\)/);
  assert.match(run, /operationActorOf_\(payload\)/);
  assert.match(run, /LockService\.getScriptLock\(\)/);
  assert.ok(run.indexOf('clearAllDataCache_()') > run.indexOf('lock.releaseLock()'));
  for (const name of ['addRosterEntry_', 'addGuestRosterEntry_', 'cancelRosterEntry_']) {
    const body = fn(name);
    assert.match(body, /runRosterWrite_\(payload, /);
    assert.doesNotMatch(body, /appendRowsByHeaders_|updateTrainingApplicantCount_|setValues\(/);
  }
  const api = fs.readFileSync('src/services/api.ts', 'utf8');
  for (const action of ['addRosterEntry', 'addGuestRosterEntry', 'cancelRosterEntry']) {
    const at = api.lastIndexOf(`  ${action}(payload`);
    assert.ok(at > 0, action);
    assert.match(api.slice(at, at + 700), new RegExp(`submitRosterWrite<[^\\n]*>\\('${action}'`), `${action} が操作ID をつけていない`);
  }
  assert.match(api.slice(api.indexOf('private submitRosterWrite'), api.indexOf('private submitRosterWrite') + 500), /submitWithOutcomeCheck[\s\S]*'getOperationResult'/);
  const ui = fs.readFileSync('src/components/TrainingRoster.tsx', 'utf8');
  assert.equal((ui.match(/useSubmitGuard\(\)/g) || []).length, 3, '名簿・ゲスト追加・会員追加の 3 画面');
  assert.doesNotMatch(ui, /setBusy\(/);
});

test('設定の写し: 始めた要求の中では T_システム設定 を 1 回だけ読み、値は写しが無いときと同じ。終えたら毎回読む', () => {
  let reads = 0;
  const rows = [
    { '設定キー': 'A', '設定値': 'first' }, { '設定キー': 'A', '設定値': 'second' },
    { '設定キー': 'B', '設定値': false }, { '設定キー': '', '設定値': 'x' },
  ];
  const sheet = {
    getDataRange: () => ({ getValues: () => [['設定キー', '設定値'], ...rows.map((r) => [r['設定キー'], r['設定値']])] }),
  };
  const ss = { getId: () => 'SS1', getSheetByName: (n: string) => (n === 'T_システム設定' ? sheet : null) };
  const env = `
    var deps = arguments[0];
    function getRowsAsObjects_(ss, name) { deps.reads(); return deps.rows; }
    function findRowByColumnValue_(sheet, col, value) {
      deps.reads();
      for (var i = 0; i < deps.rows.length; i++) {
        if (String(deps.rows[i]['設定キー']) === value) return { row: [deps.rows[i]['設定キー'], deps.rows[i]['設定値']], columns: { '設定キー': 0, '設定値': 1 } };
      }
      return null;
    }
    ${block(source, 'var _systemSettingsMemo = ')}
    ${['beginSystemSettingsMemo_', 'endSystemSettingsMemo_', 'systemSettingsMemoFor_', 'getSystemSettingValue_', 'getSystemSettingMap_'].map(fn).join('\n')}
    return { begin: beginSystemSettingsMemo_, end: endSystemSettingsMemo_, value: getSystemSettingValue_, map: getSystemSettingMap_ };`;
  const api = new Function(env)({ reads: () => { reads += 1; }, rows });
  const plain = { a: api.value(ss, 'A'), b: api.value(ss, 'B'), none: api.value(ss, 'Z'), map: api.map(ss) };
  reads = 0;
  api.begin();
  const memo = { a: api.value(ss, 'A'), b: api.value(ss, 'B'), none: api.value(ss, 'Z'), map: api.map(ss) };
  assert.equal(reads, 1, '写しの中では 1 回だけ読む');
  assert.deepEqual(memo, plain, '値は写しが無いときと同じ（同じキーは値は最初の行・一覧は最後の行）');
  memo.map.A = 'changed';
  assert.equal(api.map(ss).A, 'second', '返した一覧を書き換えても写しは変わらない');
  api.end();
  reads = 0;
  api.value(ss, 'A');
  api.value(ss, 'B');
  assert.equal(reads, 2, '終えたら今まで通り毎回読む');
});

test('表の読み込み: T_研修 は SpreadsheetApp、残りの 4 表は 1 回の通信。通信に失敗したら 1 表ずつ読む。行の位置は同じ', () => {
  const sheets: Record<string, unknown[][]> = {
    'T_研修': [['研修ID', '開催日'], ['T1', new Date('2027-01-20T00:00:00Z')]],
    'T_会員': [['会員ID', '姓'], [1, '山田'], [], [3, '佐藤']],
    'T_事業所職員': [['職員ID'], ['S1']],
    'T_外部申込者': [['外部申込者ID', 'メールアドレス'], ['E1', 'a@example.invalid']],
    'T_研修申込': [['申込ID', '研修ID', '備考'], ['A1', 'T1']],
    'T_操作記録': [['操作ID', 'action', '境界', '実行者', '結果JSON', '実行日時'], ['op-prev-0001', 'applyTrainingExternal', 'public', '', '{}', '']],
  };
  const calls: string[][] = [];
  const env = `
    var deps = arguments[0];
    function fetchSheetsValuesBatch_(ss, ranges, dim) { deps.calls.push(ranges); return deps.api ? ranges.map(function(r) { return deps.apiValues(r); }) : null; }
    function getRowsAsObjects_(ss, name) { deps.calls.push(['SA:' + name]); return rowsFromValues_(deps.sheets[name]); }
    function getRowsAsObjectsBatch_(ss, names) { var o = {}; names.forEach(function(n) { o[n] = getRowsAsObjects_(ss, n); }); return o; }
    var OPERATION_RECORD_TABLE_ = 'T_操作記録';
    var spreadsheet = { getSheetByName: function(name) { return deps.sheets[name] ? { getDataRange: function() { deps.calls.push(['SA:' + name]); return { getValues: function() { return deps.sheets[name]; } }; } } : null; } };
    ${fn('rowsFromValues_')}
    ${block(source, 'var TRAINING_APPLY_READ_TABLES_ = ')}
    ${fn('readTrainingApplySnap_')}
    ${fn('trainingApplyRecordContext_')}
    return { read: function() { return readTrainingApplySnap_(spreadsheet); }, ctx: trainingApplyRecordContext_ };`;
  // API は末尾の空セルを返さない・日付は文字列
  const apiValues = (range: string) => {
    const name = range.slice(1, -1);
    return sheets[name].map((row) => {
      const r = [...row];
      while (r.length && (r[r.length - 1] === '' || r[r.length - 1] === undefined)) r.pop();
      return r;
    });
  };
  const apiMod = new Function(env)({ calls, api: true, apiValues, sheets });
  const viaApi = apiMod.read();
  assert.deepEqual(calls, [["'T_会員'", "'T_事業所職員'", "'T_外部申込者'", "'T_研修申込'", "'T_操作記録'"], ['SA:T_研修']], '4 表と操作記録は 1 回の通信、研修は SpreadsheetApp');
  const rc = apiMod.ctx(viaApi);
  assert.deepEqual(rc.headers['T_研修'], ['研修ID', '開催日'], '見出しも渡す');
  assert.deepEqual(rc.headers['T_研修申込'], ['申込ID', '研修ID', '備考']);
  assert.equal(rc.operationRows[0]['操作ID'], 'op-prev-0001', '操作記録の行も渡す');
  assert.deepEqual(Object.keys(viaApi).sort(), ['T_会員', 'T_事業所職員', 'T_外部申込者', 'T_研修', 'T_研修申込'].sort(), '表名 → 行の形は変えない');
  assert.ok(viaApi['T_研修'][0]['開催日'] instanceof Date, '研修の日付は Date のまま');
  calls.length = 0;
  const fbMod = new Function(env)({ calls, api: false, apiValues, sheets });
  const fallback = fbMod.read();
  assert.deepEqual(fbMod.ctx(fallback), {}, '1 表ずつ読んだときは見出し・操作記録を渡さない（今まで通り表から読む）');
  assert.equal(calls.filter((c) => String(c[0]).startsWith('SA:')).length, 5, '通信に失敗したら 1 表ずつ読む');
  assert.deepEqual(viaApi, fallback, '行の数・位置（空行を含む）・末尾の空欄は同じ');
  assert.equal(viaApi['T_会員'][2]['会員ID'], 3, '空行の後の行も同じ位置（シートの 4 行目 = 位置 2）');
  assert.equal(viaApi['T_研修申込'][0]['備考'], '', '末尾の空欄は空文字');
});

// ── D2: 書いた後に定員を数え直す（別のプロジェクトから同時に届いた申込）──────────────────────────
function raceTwo(capacity: number, already: number) {
  const applied = Array.from({ length: already }, (_, i) => {
    const r: unknown[] = AP_H.map(() => '');
    r[AP_H.indexOf('申込ID')] = `AP-OLD${i}`; r[AP_H.indexOf('研修ID')] = 'T1'; r[AP_H.indexOf('申込状態コード')] = 'APPLIED'; r[AP_H.indexOf('削除フラグ')] = false;
    return r;
  });
  const db = newDb({ capacity, applied });
  const gas = load(db);
  // 2 つのプロジェクトが、どちらも相手が書く前の内容を読んで計画した（鍵は別々）
  const before = snapOf(db);
  const plans: any[] = [];
  const outs = ['op-race-0001', 'op-race-0002'].map((op, k) => gas.runRecordedOperation_(
    { ss: db, operationId: op, actionName: 'applyTrainingExternal', boundary: 'public', actorId: '' },
    (tx: any) => { const p = gas.planExternalTrainingApplication_(tx, before, { ...INPUT, email: `race${k}@example.test` }, NOW); plans.push(p); return { applyId: p.applyId }; }));
  // それぞれ書いた後に数え直す
  const settled = plans.map((p, k) => gas.settleTrainingCapacityAfterCommit_(db, { index: 0, row: before['T_研修'][0] }, outs[k].result.applyId, p.applicants, NOW));
  return { db, gas, plans, outs, settled };
}

test('★D2: 最後の 1 席に 2 つの経路から同時に申し込むと、後に書かれた申込だけを取り消して「満員」にする', () => {
  const { db, settled, outs } = raceTwo(2, 1);
  assert.deepEqual(settled.map((x: any) => x.overflow), [false, true], '先に書かれた方は残り、後の方だけ取り消す');
  const rows = applyRows(db);
  const applied = rows.filter((r: any) => r['申込状態コード'] === 'APPLIED');
  assert.equal(applied.length, 2, '定員ちょうど');
  const canceled = rows.find((r: any) => r['申込ID'] === outs[1].result.applyId);
  assert.equal(canceled['申込状態コード'], 'CANCELED');
  assert.match(String(canceled['備考']), /定員超過/);
  assert.notEqual(String(canceled['取消日時']), '');
  assert.equal(rowsOf(db, 'T_研修')[0]['申込者数'], 2, '申込者数（表示用の写し）も数え直した値');
});

test('D2: 席に余裕があれば何も変えない・定員なしは数え直さない', () => {
  const roomy = raceTwo(5, 1);
  assert.deepEqual(roomy.settled.map((x: any) => x.overflow), [false, false]);
  assert.equal(applyRows(roomy.db).filter((r: any) => r['申込状態コード'] === 'APPLIED').length, 3);
  const unlimited = raceTwo(0, 1);
  assert.deepEqual(unlimited.settled.map((x: any) => x.checked), [true, true]);
  assert.equal(applyRows(unlimited.db).filter((r: any) => r['申込状態コード'] === 'APPLIED').length, 3);
});

test('D2: 読み直しに失敗したら取り消さない（数え直せなかったと返す）・送り直しは取り消し済みを見分ける', () => {
  const db = newDb({ capacity: 1 });
  const gas = load(db);
  const before = snapOf(db);
  const { out, planned } = apply(gas, db);
  (gas as any).__deps.apiDown = true;
  const r = gas.settleTrainingCapacityAfterCommit_(db, { index: 0, row: before['T_研修'][0] }, out.result.applyId, planned.applicants, NOW);
  assert.deepEqual(r, { checked: false, overflow: false });
  assert.equal(applyRows(db)[0]['申込状態コード'], 'APPLIED');
  // 送り直しの判定
  const race = raceTwo(2, 1);
  const after = snapOf(race.db);
  assert.equal(race.gas.isCapacityOverflowCanceledInSnap_(after, race.outs[1].result.applyId), true);
  assert.equal(race.gas.isCapacityOverflowCanceledInSnap_(after, race.outs[0].result.applyId), false);
});

test('★D2 の配線: 公開と会員の申込は書いた後に数え直し、超えたら「満員」で返してメールを送らない。名簿の追加は対象外', () => {
  const pub = fn('applyTrainingExternalMemoized_');
  const commitAt = pub.indexOf('runRecordedOperation_(');
  const settleAt = pub.indexOf('settleTrainingCapacityAfterCommit_(');
  assert.ok(commitAt > 0 && settleAt > commitAt && settleAt < pub.indexOf('lock.releaseLock()'), '書いた後・鍵の中で数え直す');
  assert.match(pub, /isCapacityOverflowCanceledInSnap_\(snap, writtenApplyId\)/, '送り直しは取り消し済みを見る');
  const overflowReturn = pub.indexOf("error: '定員に達しています'");
  assert.ok(overflowReturn > 0 && overflowReturn < pub.indexOf('sendTrainingApplicationReceipt_('), '満員ならメールの前に返す');
  const mem = fn('runMemberTrainingWrite_');
  assert.match(mem, /settleTrainingCapacityAfterCommit_\(/);
  assert.match(mem, /isCapacityOverflowCanceledInSnap_\(/);
  assert.doesNotMatch(fn('runRosterWrite_'), /settleTrainingCapacityAfterCommit_/);
});

test('操作記録の照会と見出し: 読んだばかりの行と見出しを渡せば、表を読み直さずに同じ結果になる', () => {
  const db = newDb();
  const gas = load(db);
  const first = apply(gas, db, INPUT, 'op-ctx-0001');
  const readsBefore = db.reads ?? 0;
  const ops = rowsOf(db, 'T_操作記録');
  const headers = Object.fromEntries(TABLES.concat(['T_操作記録']).map((t) => [t, db.sheets[t].values[0].map(String)]));
  const again = gas.runRecordedOperation_({ ss: db, operationId: 'op-ctx-0001', actionName: 'applyTrainingExternal', boundary: 'public', actorId: '', operationRows: ops, headers },
    () => { throw new Error('計画は呼ばれない'); });
  assert.equal(again.alreadyApplied, true);
  assert.equal(again.result.applyId, first.out.result.applyId);
  // 新しい操作: 見出しを渡すと、計画の中で見出しを読み直さない（表の見出しの読み込みを数える）
  let headerReads = 0;
  const origGet = db.getSheetByName.bind(db);
  db.getSheetByName = (name: string) => { const sh = origGet(name); if (!sh) return sh; return new Proxy(sh, { get(t: any, k) { if (k === 'getRange') headerReads += 1; return t[k]; } }); };
  gas.runRecordedOperation_({ ss: db, operationId: 'op-ctx-0002', actionName: 'applyTrainingExternal', boundary: 'public', actorId: '', operationRows: rowsOf(db, 'T_操作記録'), headers },
    (tx: any) => ({ applyId: gas.planExternalTrainingApplication_(tx, snapOf(db), { ...INPUT, email: 'ctx2@example.test' }, NOW).applyId }));
  db.getSheetByName = origGet;
  assert.equal(headerReads, 0, '見出しを渡せば getRange で読み直さない');
  assert.equal(applyRows(db).length, 2);
  void readsBefore;
});
