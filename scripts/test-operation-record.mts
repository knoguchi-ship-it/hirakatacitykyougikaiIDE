/**
 * 2026-12-19 操作ID と操作記録の共通部品（データ・IF §15・TRD §3.3 W1〜W3・W6・docs/340 段 1）。
 *
 * gas-src の実関数を取り出して、偽のスプレッドシートと偽の Sheets API（全部反映か、何も反映しないか）で動かす。
 * ミラー実装にしない（AGENTS L3.1）。配線（登録簿・生成物）だけ文字列で確かめる。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGasSource } from './lib/gas-source.mjs';
import { fakeDb, applyBatch, rowsOf } from './lib/fake-sheet-tx.mts';
import { PUBLIC_ALLOWED_ACTIONS_LIST, MEMBER_ALLOWED_ACTIONS_LIST, ADMIN_ALLOWED_ACTIONS_LIST } from './gas-boundary-utils.mjs';
import { ACTION_TO_MENU } from './menu-registry.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = readGasSource();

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

const OP_H = ['操作ID', 'action', '境界', '実行者', '結果JSON', '実行日時'];
const ITEM_H = ['項目ID', '名前', '削除フラグ'];
const OPERATION_FUNCS = ['normalizeOperationId_', 'findOperationRecord_', 'operationRecordResult_', 'txRecordOperation_',
  'confirmRecordAppliedViaApi_', 'runRecordedOperation_', 'getOperationResult_', 'operationActorOf_',
  'purgeExpiredOperationRecords_', 'takeRowsByMatch_'];
const TX_FUNCS = ['createSheetWriteTx_', 'txHeaders_', 'txUpdateRow_', 'txAppend_', 'isPlainDateString_', 'isPlainNumberString_',
  'dateStringToSheetSerial_', 'sheetsApiUserEnteredCell_', 'txBuildRequests_', 'txCommit_'];

function load(db: ReturnType<typeof fakeDb>, opts: { boundary?: string } = {}) {
  const env = `
    var deps = arguments[0];
    var APP_SECURITY_BOUNDARY = ${JSON.stringify(opts.boundary || 'public')};
    ${block(source, 'var TEXT_FORMAT_COLUMNS_ = ')};
    ${block(source, "テーブル定義['T_操作記録'] = ").replace("テーブル定義['T_操作記録'] = ", 'var OPERATION_RECORD_HEADERS_TEST_ = ')};
    var SpreadsheetApp = { flush: function() {} };
    var ScriptApp = { getOAuthToken: function() { return 'token'; } };
    function getOrCreateDatabase_() { return deps.db; }
    function getRowsAsObjects_(ss, name) { return deps.rowsOf(ss, name); }
    function sheetsApiBatchUpdate_(id, requests) { return deps.batch(requests); }
    var UrlFetchApp = { fetch: function(url) {
      deps.fetched.push(url);
      var s = deps.db.sheets['T_操作記録'];
      var v = s ? s.values.map(function(r) { return [r[0]]; }) : [];
      return { getResponseCode: function() { return 200; }, getContentText: function() { return JSON.stringify({ values: v }); } };
    } };
  `;
  const names = [...OPERATION_FUNCS, ...TX_FUNCS];
  const body = env + (source.match(/^var OPERATION_RECORD_TABLE_ = .*;$/m) || [''])[0] + '\n' + (source.match(/^var OPERATION_RECORD_RETENTION_DAYS_ = .*$/m) || [''])[0] + '\n' + names.map(fn).join('\n')
    + `\nreturn { ${names.map((n) => `${n}: ${n}`).join(', ')} };`;
  const deps = { db, rowsOf, fetched: [] as string[], batch: (requests: any[]) => applyBatch(db, requests) };
  return { gas: new Function(body)(deps) as Record<string, (...a: any[]) => any>, deps };
}

const OPID = '3f2b8c1e-1111-4222-8333-944455556666';
function newDb(withOpTable = true) {
  const tables: Record<string, unknown[][]> = { T_項目: [ITEM_H] };
  if (withOpTable) tables['T_操作記録'] = [OP_H];
  return fakeDb(tables);
}
function runAdd(gas: any, db: any, ctx: any, calls: { n: number }) {
  return gas.runRecordedOperation_(ctx, (tx: any) => {
    calls.n += 1;
    gas.txAppend_(tx, 'T_項目', { 項目ID: 'IT-1', 名前: '★品目', 削除フラグ: false });
    return { itemId: 'IT-1', count: 1 };
  });
}
const ctxOf = (db: any, over: Record<string, string> = {}) =>
  ({ ss: db, operationId: OPID, actionName: 'addItem', boundary: 'public', actorId: '', ...over });

test('操作ID の形: 空・使えない文字・長さ違いは受け付けない（fail-closed）', () => {
  const { gas } = load(newDb());
  assert.equal(gas.normalizeOperationId_(OPID), OPID);
  assert.equal(gas.normalizeOperationId_(`  ${OPID}  `), OPID);
  for (const bad of ['', '   ', 'short', 'a'.repeat(65), '3f2b8c1e;drop', '操作ID12345678']) {
    assert.throws(() => gas.normalizeOperationId_(bad), /操作ID/, JSON.stringify(bad));
  }
});

test('1 回目: 業務の行と操作記録を 1 回の一括書き込みで書く', () => {
  const db = newDb();
  const { gas } = load(db);
  const calls = { n: 0 };
  const out = runAdd(gas, db, ctxOf(db), calls);
  assert.equal(calls.n, 1);
  assert.equal(db.batchCalls, 1, '一括書き込みは 1 回');
  assert.equal(db.directWrites.count, 0, 'その場の setValues は 0');
  assert.deepEqual(out, { result: { itemId: 'IT-1', count: 1 }, alreadyApplied: false, operationId: OPID });
  assert.equal(rowsOf(db, 'T_項目').length, 1);
  const rec = rowsOf(db, 'T_操作記録');
  assert.equal(rec.length, 1);
  assert.equal(rec[0]['操作ID'], OPID);
  assert.equal(rec[0]['action'], 'addItem');
  assert.equal(rec[0]['境界'], 'public');
  assert.deepEqual(JSON.parse(String(rec[0]['結果JSON'])), { itemId: 'IT-1', count: 1 });
});

test('同じ操作ID の 2 回目: 本体を実行せず、記録した結果を返す（冪等）', () => {
  const db = newDb();
  const { gas } = load(db);
  const calls = { n: 0 };
  runAdd(gas, db, ctxOf(db), calls);
  const again = runAdd(gas, db, ctxOf(db), calls);
  assert.equal(calls.n, 1, '本体は 1 回だけ');
  assert.equal(db.batchCalls, 1, '2 回目は書かない');
  assert.deepEqual(again, { result: { itemId: 'IT-1', count: 1 }, alreadyApplied: true, operationId: OPID });
  assert.equal(rowsOf(db, 'T_項目').length, 1);
});

test('同じ操作ID が別の操作・別の人・別の境界で届いたら止める（書かない）', () => {
  for (const over of [{ actionName: 'otherAction' }, { actorId: 'M:99000002' }, { boundary: 'member' }]) {
    const db = newDb();
    const { gas } = load(db);
    const calls = { n: 0 };
    runAdd(gas, db, ctxOf(db), calls);
    assert.throws(() => runAdd(gas, db, ctxOf(db, over), calls), /操作ID/);
    assert.equal(calls.n, 1);
    assert.equal(db.batchCalls, 1);
  }
});

test('一括書き込みが拒否されたら「データは変わっていません」で止め、何も残さない', () => {
  const db = newDb();
  (db as any).batchMode = 'reject';
  const { gas } = load(db);
  assert.throws(() => runAdd(gas, db, ctxOf(db), { n: 0 }), /データは変わっていません/);
  assert.equal(rowsOf(db, 'T_項目').length, 0);
  assert.equal(rowsOf(db, 'T_操作記録').length, 0);
});

test('応答が失われたが反映済み: 操作記録を API で読んで反映を確かめ、成功を返す', () => {
  const db = newDb();
  (db as any).batchMode = 'lostResponse';
  const { gas, deps } = load(db);
  const out = runAdd(gas, db, ctxOf(db), { n: 0 });
  assert.equal(out.alreadyApplied, false);
  assert.equal(out.operationId, OPID);
  assert.ok(deps.fetched.some((u) => decodeURIComponent(u).includes("'T_操作記録'!A:A")), 'T_操作記録 の A 列を API で読む');
});

test('応答が無く反映も見えない: 未実行と断定せず「結果を確認できませんでした（操作ID）」で止める', () => {
  const db = newDb();
  (db as any).batchMode = 'noResponse';
  const { gas } = load(db);
  assert.throws(() => runAdd(gas, db, ctxOf(db), { n: 0 }), new RegExp(`結果を確認できませんでした.*${OPID}`));
});

test('操作記録の表が無ければ、本体を実行せず書かずに止める（確かめられないときは止める・W6）', () => {
  const db = newDb(false);
  const { gas } = load(db);
  const calls = { n: 0 };
  assert.throws(() => runAdd(gas, db, ctxOf(db), calls), /T_操作記録/);
  assert.equal(calls.n, 0);
  assert.equal(db.batchCalls, 0);
});

test('本体の計画が途中で止まったら、何も書かない（W1）', () => {
  const db = newDb();
  const { gas } = load(db);
  assert.throws(() => gas.runRecordedOperation_(ctxOf(db), (tx: any) => {
    gas.txAppend_(tx, 'T_項目', { 項目ID: 'IT-1', 名前: '★品目', 削除フラグ: false });
    throw new Error('定員に達しています');
  }), /定員に達しています/);
  assert.equal(db.batchCalls, 0);
  assert.equal(rowsOf(db, 'T_項目').length, 0);
  assert.equal(rowsOf(db, 'T_操作記録').length, 0);
});

test('結果の照会: 同じ境界・同じ人にだけ答える（読むだけ）', () => {
  const db = newDb();
  const { gas } = load(db, { boundary: 'member' });
  runAdd(gas, db, ctxOf(db, { boundary: 'member', actorId: 'M:99000002' }), { n: 0 });
  const before = db.batchCalls;
  const own = gas.getOperationResult_({ operationId: OPID, __memberSession: { memberId: '99000002', staffId: '' } });
  assert.deepEqual(own, { found: true, operationId: OPID, result: { itemId: 'IT-1', count: 1 } });
  const other = gas.getOperationResult_({ operationId: OPID, __memberSession: { memberId: '99000001', staffId: '' } });
  assert.deepEqual(other, { found: false, operationId: OPID });
  const anon = load(db, { boundary: 'public' }).gas.getOperationResult_({ operationId: OPID });
  assert.deepEqual(anon, { found: false, operationId: OPID }, '別の境界には答えない');
  assert.equal(db.batchCalls, before, '照会は書かない');
});

test('実行者: 管理はログインID・会員は職員ID か会員ID・公開は空（申告の値を信じない）', () => {
  const { gas } = load(newDb(), { boundary: 'admin' });
  assert.equal(gas.operationActorOf_({ __adminSession: { loginId: 'op@example.invalid' }, actorId: 'X' }), 'A:op@example.invalid');
  assert.equal(load(newDb(), { boundary: 'member' }).gas.operationActorOf_({ __memberSession: { memberId: '99000003', staffId: 'STF-1' }, memberId: 'X' }), 'S:STF-1');
  assert.equal(load(newDb(), { boundary: 'member' }).gas.operationActorOf_({ __memberSession: { memberId: '99000002', staffId: '' } }), 'M:99000002');
  assert.equal(load(newDb(), { boundary: 'public' }).gas.operationActorOf_({ actorId: 'X' }), '');
  assert.throws(() => load(newDb(), { boundary: 'member' }).gas.operationActorOf_({}), /本人/);
  assert.throws(() => load(newDb(), { boundary: 'admin' }).gas.operationActorOf_({}), /本人/);
});

test('★配線: 照会の action を 3 つの境界に登録し、管理は全ロール共通のメニューに置く', () => {
  assert.ok(PUBLIC_ALLOWED_ACTIONS_LIST.includes('getOperationResult'));
  assert.ok(MEMBER_ALLOWED_ACTIONS_LIST.includes('getOperationResult'));
  assert.ok(ADMIN_ALLOWED_ACTIONS_LIST.includes('getOperationResult'));
  assert.equal((ACTION_TO_MENU as Record<string, string>).getOperationResult, 'common-shared');
  assert.match(source, /if \(action === 'getOperationResult'\)/);
  for (const rel of ['backend/Code.gs', 'gas/member/Code.gs', 'gas/admin/Code.gs']) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(code.includes('function getOperationResult_('), `${rel} に照会が無い（build:gas を流したか）`);
  }
});

test('★Sheets API の一括書き込みは共通の層（02_core_data.gs）にある（公開・会員からも使える）', () => {
  const core = fs.readFileSync(path.join(ROOT, 'gas-src/02_core_data.gs'), 'utf8');
  const ops = fs.readFileSync(path.join(ROOT, 'gas-src/90_ops_maintenance.gs'), 'utf8');
  assert.ok(core.includes('function sheetsApiBatchUpdate_('));
  assert.ok(!ops.includes('function sheetsApiBatchUpdate_('), '保守ツールのファイルに残さない（二重定義にしない）');
});

test('保持: 90 日を過ぎた記録だけを物理削除し、新しいもの・日時が読めないものは残す', () => {
  const now = new Date('2026-12-19T00:00:00Z');
  const day = 24 * 60 * 60 * 1000;
  const iso = (d: number) => new Date(now.getTime() - d * day).toISOString();
  const db = fakeDb({ T_操作記録: [OP_H,
    ['op-old-00001', 'a', 'public', '', '{}', iso(91)],
    ['op-new-00002', 'a', 'public', '', '{}', iso(10)],
    ['op-bad-00003', 'a', 'public', '', '{}', '日時でない'],
    ['op-old-00004', 'a', 'member', 'M:1', '{}', iso(200)],
    ['op-edge-0005', 'a', 'public', '', '{}', iso(89)],
  ] });
  const { gas } = load(db);
  const out = gas.purgeExpiredOperationRecords_(db, now);
  assert.equal(out.removed, 2);
  assert.deepEqual(rowsOf(db, 'T_操作記録').map((r) => r['操作ID']), ['op-new-00002', 'op-bad-00003', 'op-edge-0005']);
  assert.deepEqual(load(fakeDb({})).gas.purgeExpiredOperationRecords_(fakeDb({}), now), { removed: 0, skipped: 'no_table' });
});

test('★保持の削除は日次ジョブから呼ばれる（トリガーを増やさない）', () => {
  const job = fn('dailyWithdrawalPolicyTrigger');
  assert.match(job, /purgeExpiredOperationRecords_\(getOrCreateDatabase_\(\), new Date\(\)\)/);
});
