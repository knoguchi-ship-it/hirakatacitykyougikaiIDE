/**
 * 2026-12-19 公式 LINE 投稿依頼の書き込みを、全機能共通の原則（TRD §3.3 W1〜W8）に合わせる（docs/340 §8・段 3・データ・IF §15.5）。
 *
 * 1. 新規・状態の変更・削除は操作ID が必須で、本体の行と操作記録を 1 回の一括書き込みで書く（W2・W3）
 * 2. 同じ操作ID の 2 回目は書かず、通知メールも送らない（W3・W5）
 * 3. 通知メールは書き込みが済んでから送る。書き込みが拒否されたら送らない（W5）
 * 4. 下書きの編集は操作記録を付けず、差分セルだけを 1 回で書く（§15.1 の対象外・W2）
 * 5. 列が欠けている・同じ ID が 2 行・該当が無い・削除済みは、1 セルも書かずに止める（W1・W6）
 * 6. 1 つのリクエストで T_LINE投稿依頼 を 2 回以上全件読まない（W8）
 * 7. 配線: 画面は操作ID をつけて送り、送信中は止める（W3・W4）
 *
 * gas-src の実関数を取り出して、偽のスプレッドシートと偽の Sheets API（全部反映か、何も反映しないか）で動かす。
 * ミラー実装にしない（AGENTS L3.1）。配線（画面・生成物）だけ文字列で確かめる。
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
const lineFile = fs.readFileSync(path.join(ROOT, 'gas-src/61_line_post.gs'), 'utf8');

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

// 61_line_post.gs の関数と定数はすべて取り出す（直す前のコードでも、直した後の補助関数でも同じ検査を回すため）
const LINE_FUNCS = [...lineFile.matchAll(/^function (\w+)\(/gm)].map((m) => m[1]);
const LINE_VARS = [...lineFile.matchAll(/^var \w+ = [^\n]*;/gm)].map((m) => m[0]);
const COMMON_FUNCS = ['normalizeOperationId_', 'findOperationRecord_', 'operationRecordResult_', 'txRecordOperation_',
  'confirmRecordAppliedViaApi_', 'runRecordedOperation_', 'operationActorOf_', 'commitUnrecordedWrite_',
  'createSheetWriteTx_', 'txHeaders_', 'txUpdateRow_', 'txAppend_', 'isPlainDateString_', 'isPlainNumberString_',
  'dateStringToSheetSerial_', 'sheetsApiUserEnteredCell_', 'txBuildRequests_', 'txCommit_', 'rehearsalCellKey_', 'updateRowByKey_'];

const schemaEnv = `var テーブル定義 = {};
  ${block(source, "テーブル定義['T_LINE投稿依頼'] = ")};
  ${block(source, "テーブル定義['T_操作記録'] = ")};`;
const SCHEMA = new Function(`${schemaEnv}; return テーブル定義;`)() as Record<string, string[]>;
const LINE_H = SCHEMA['T_LINE投稿依頼'];
const OP_H = SCHEMA['T_操作記録'];

const OWNER = 'owner@example.invalid';
const OTHER = 'other@example.invalid';
const MANAGER = 'manager@example.invalid';
const ownerSession = { loginId: OWNER, displayName: '★依頼者', allowedMenus: ['line-post'] };
const otherSession = { loginId: OTHER, displayName: '★別の人', allowedMenus: ['line-post'] };
const managerSession = { loginId: MANAGER, displayName: '★担当者', allowedMenus: ['line-post', 'line-post-manage'] };

let seq = 0;
const opId = () => `3f2b8c1e-1111-4222-8333-${String(++seq).padStart(12, '0')}`;

function lineRow(over: Record<string, unknown> = {}): unknown[] {
  const base: Record<string, unknown> = {
    投稿依頼ID: 'LP-1', ステータス: 'DRAFT', テキスト: '★本文', 研修申込リンク: '', 添付ファイルURL: '', 添付ファイル種別: '', 添付ファイル名: '',
    対象種別: 'GENERAL', 対象ID: '', 作成者メール: OWNER, 作成日時: '2026-12-01T00:00:00.000Z', 更新日時: '2026-12-01T00:00:00.000Z',
    投稿依頼日時: '', 投稿日時: '', 投稿マーク者メール: '', 備考: '', 削除フラグ: 'false', 作成者名: '★依頼者', 投稿マーク者名: '',
  };
  const merged = { ...base, ...over };
  return LINE_H.map((h) => (merged[h] === undefined ? '' : merged[h]));
}

function newDb(rows: unknown[][] = [], opts: { lineHeaders?: string[] } = {}) {
  const db = fakeDb({ T_LINE投稿依頼: [opts.lineHeaders || LINE_H, ...rows], T_操作記録: [OP_H] });
  // 全件読みの回数（W8）: 見出しの下から最後の行まで読んだら 1 回
  const fullReads = { T_LINE投稿依頼: 0 };
  const sheet = db.sheets['T_LINE投稿依頼'];
  const orig = sheet.getRange;
  sheet.getRange = (r: number, c: number, nr = 1, nc = 1) => {
    const rng = orig(r, c, nr, nc);
    const get = rng.getValues;
    rng.getValues = () => {
      const len = sheet.values.length;
      if (len > 1 && r <= 2 && r - 1 + nr >= len && !(r === 1 && nr === 1)) fullReads.T_LINE投稿依頼 += 1;
      return get();
    };
    return rng;
  };
  return Object.assign(db, { fullReads });
}

function load(db: ReturnType<typeof newDb>, opts: { notifyEmail?: string } = {}) {
  const mails: Array<{ to: string; lineRows: Record<string, unknown>[]; opRows: Record<string, unknown>[] }> = [];
  const anomalies: Array<Record<string, string>> = [];
  const deps = {
    db, rowsOf, mails, anomalies,
    notifyEmail: opts.notifyEmail === undefined ? 'notify@example.invalid' : opts.notifyEmail,
    batch: (requests: any[]) => applyBatch(db, requests),
    uuid: 0,
  };
  const env = `
    var deps = arguments[0];
    var APP_SECURITY_BOUNDARY = 'admin';
    ${block(source, 'var TEXT_FORMAT_COLUMNS_ = ')};
    ${schemaEnv}
    var SpreadsheetApp = { flush: function() {} };
    var ScriptApp = { getOAuthToken: function() { return 'token'; } };
    var Session = { getActiveUser: function() { return { getEmail: function() { return ''; } }; } };
    var Utilities = { getUuid: function() { deps.uuid += 1; return 'LP-NEW-' + deps.uuid; } };
    var Logger = { log: function() {} };
    var UrlFetchApp = { fetch: function() {
      var s = deps.db.sheets['T_操作記録'];
      var v = s ? s.values.map(function(r) { return [r[0]]; }) : [];
      return { getResponseCode: function() { return 200; }, getContentText: function() { return JSON.stringify({ values: v }); } };
    } };
    function getOrCreateDatabase_() { return deps.db; }
    function getRowsAsObjects_(ss, name) {
      if (name === 'T_LINE投稿依頼') deps.db.fullReads.T_LINE投稿依頼 += 1;
      return deps.rowsOf(ss, name);
    }
    function sheetsApiBatchUpdate_(id, requests) { return deps.batch(requests); }
    function appendRowsByHeaders_(ss, name, objs) {
      var sheet = ss.getSheetByName(name);
      var headers = sheet.values[0];
      objs.forEach(function(o) { sheet.values.push(headers.map(function(h) { return o[h] === undefined ? '' : o[h]; })); });
      deps.db.directWrites.count += 1;
    }
    function getSystemSettingValue_(ss, key) { return key === 'LINE_POST_NOTIFY_EMAIL' ? deps.notifyEmail : ''; }
    function deliverMail_(kind, to) {
      deps.mails.push({ to: to, lineRows: deps.rowsOf(deps.db, 'T_LINE投稿依頼'), opRows: deps.rowsOf(deps.db, 'T_操作記録') });
      return { sent: true };
    }
    function formatTrainingDate_() { return ''; }
    function notifyMembershipChatSafely_(ss, eventType, context) {
      if (eventType === 'ANOMALY') deps.anomalies.push(context);
      return { skipped: true };
    }
  `;
  const names = [...new Set([...LINE_FUNCS, ...COMMON_FUNCS])];
  const body = env
    + (source.match(/^var OPERATION_RECORD_TABLE_ = .*;$/m) || [''])[0] + '\n'
    + LINE_VARS.join('\n') + '\n'
    + names.map(fnOpt).join('\n')
    + `\nreturn { ${names.map((n) => `${n}: typeof ${n} === 'function' ? ${n} : undefined`).join(', ')} };`;
  return { gas: new Function(body)(deps) as Record<string, (...a: any[]) => any>, deps };
}

const draftPayload = (over: Record<string, unknown> = {}) => ({ text: '★本文', targetType: 'GENERAL', __adminSession: ownerSession, ...over });
const lineRows = (db: any) => rowsOf(db, 'T_LINE投稿依頼');
const opRows = (db: any) => rowsOf(db, 'T_操作記録');
function assertNothingWritten(db: any, lineCount: number) {
  assert.equal(db.batchCalls, 0, '一括書き込みは呼ばない');
  assert.equal(db.directWrites.count, 0, 'その場の書き込みも 0');
  assert.equal(lineRows(db).length, lineCount);
  assert.equal(opRows(db).length, 0);
}

// ── 1. 新規 ─────────────────────────────────────────────────────────────
test('新規: 操作ID が無い・形が違うときは受け付けず、何も書かない（fail-closed・データ・IF §15.2）', () => {
  for (const bad of [undefined, '', 'short']) {
    const db = newDb();
    const { gas } = load(db);
    assert.throws(() => gas.saveLinePostRequest_(draftPayload({ operationId: bad })), /操作ID/, String(bad));
    assertNothingWritten(db, 0);
  }
});

test('新規: 依頼の行と操作記録を 1 回の一括書き込みで書き、記録に個人情報を入れない（W2・W3）', () => {
  const db = newDb();
  const { gas } = load(db);
  const id = opId();
  const out = gas.saveLinePostRequest_(draftPayload({ operationId: id, memo: '★備考' }));
  assert.equal(db.batchCalls, 1, '一括書き込みは 1 回');
  assert.equal(db.directWrites.count, 0, 'その場の setValues は 0');
  const rows = lineRows(db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]['ステータス'], 'DRAFT');
  assert.equal(rows[0]['作成者メール'], OWNER);
  assert.equal(rows[0]['テキスト'], '★本文');
  const rec = opRows(db);
  assert.equal(rec.length, 1);
  assert.equal(rec[0]['action'], 'saveLinePostRequest');
  assert.equal(rec[0]['境界'], 'admin');
  assert.equal(rec[0]['実行者'], `A:${OWNER}`);
  const summary = JSON.parse(String(rec[0]['結果JSON']));
  assert.deepEqual(summary, { id: rows[0]['投稿依頼ID'], status: 'DRAFT' });
  assert.equal(out.operationId, id);
  assert.equal(out.alreadyApplied, false);
  assert.equal(out.item.id, rows[0]['投稿依頼ID']);
  assert.equal(out.item.text, '★本文');
  assert.equal(out.notification, undefined, '下書きは通知しない');
});

test('新規: 同じ操作ID の 2 回目は書かず、通知メールも送らない（W3）', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const id = opId();
  const first = gas.saveLinePostRequest_(draftPayload({ operationId: id, submitRequest: true }));
  const again = gas.saveLinePostRequest_(draftPayload({ operationId: id, submitRequest: true }));
  assert.equal(lineRows(db).length, 1, '依頼は 1 件だけ');
  assert.equal(db.batchCalls, 1);
  assert.equal(deps.mails.length, 1, '通知は 1 通だけ');
  assert.equal(again.alreadyApplied, true);
  assert.equal(again.id, first.item.id);
  assert.equal(again.status, 'REQUESTED');
  assert.equal(again.notification, undefined);
});

test('新規の「投稿依頼をする」: 通知メールは書き込みが済んでから送る（W5）', () => {
  const db = newDb();
  const { gas, deps } = load(db);
  const out = gas.saveLinePostRequest_(draftPayload({ operationId: opId(), submitRequest: true }));
  assert.equal(deps.mails.length, 1);
  assert.equal(deps.mails[0].to, 'notify@example.invalid');
  assert.equal(deps.mails[0].lineRows.length, 1, '送る時点で依頼の行は書かれている');
  assert.equal(deps.mails[0].lineRows[0]['ステータス'], 'REQUESTED');
  assert.equal(deps.mails[0].opRows.length, 1, '送る時点で操作記録も書かれている');
  assert.deepEqual(out.notification, { notified: true });
});

test('新規: 一括書き込みが拒否されたら「データは変わっていません」で止め、通知メールを送らない（W5）', () => {
  const db = newDb();
  (db as any).batchMode = 'reject';
  const { gas, deps } = load(db);
  assert.throws(() => gas.saveLinePostRequest_(draftPayload({ operationId: opId(), submitRequest: true })), /データは変わっていません/);
  assert.equal(lineRows(db).length, 0);
  assert.equal(deps.mails.length, 0, '書けなかったのに通知しない');
});

test('新規: 表の列が欠けていたら、1 セルも書かずに止める（W1）', () => {
  const db = newDb([], { lineHeaders: LINE_H.filter((h) => h !== '作成者名') });
  const { gas } = load(db);
  const { deps } = load(db);
  assert.throws(() => gas.saveLinePostRequest_(draftPayload({ operationId: opId() })), /作成者名/);
  assertNothingWritten(db, 0);
  assert.equal(deps.anomalies.length, 0, '別の load の通知は数えない');
});

test('データの異常（列の欠け・同じ ID が 2 行）は要確認通知に出し、入力の誤り・該当なしは通知しない（W6）', () => {
  {
    const db = newDb([lineRow()], { lineHeaders: LINE_H.filter((h) => h !== '備考') });
    const { gas, deps } = load(db);
    assert.throws(() => gas.transitionLinePostRequest_({ id: 'LP-1', action: 'request', operationId: opId(), __adminSession: ownerSession }), /備考/);
    assert.equal(deps.anomalies.length, 1);
    assert.equal(deps.anomalies[0]['手続種別'], '公式LINE投稿依頼');
  }
  {
    const db = newDb([lineRow(), lineRow()]);
    const { gas, deps } = load(db);
    assert.throws(() => gas.deleteLinePostRequest_({ id: 'LP-1', operationId: opId(), __adminSession: ownerSession }), /2 行/);
    assert.equal(deps.anomalies.length, 1);
    assert.ok(!JSON.stringify(deps.anomalies).includes(OWNER), '通知に個人情報を入れない');
  }
  {
    const db = newDb([lineRow()]);
    const { gas, deps } = load(db);
    assert.throws(() => gas.saveLinePostRequest_(draftPayload({ id: 'LP-X' })), /見つかりません/);
    assert.throws(() => gas.saveLinePostRequest_(draftPayload({ operationId: opId(), text: '' })), /テキスト/);
    assert.equal(deps.anomalies.length, 0);
  }
});

test('新規: 入力の誤り（本文が空・対象の研修が無い）は書かずに止める（W1）', () => {
  const db = newDb();
  const { gas } = load(db);
  assert.throws(() => gas.saveLinePostRequest_(draftPayload({ operationId: opId(), text: '' })), /テキスト/);
  assert.throws(() => gas.saveLinePostRequest_(draftPayload({ operationId: opId(), targetType: 'TRAINING' })), /研修/);
  assertNothingWritten(db, 0);
});

// ── 2. 下書きの編集 ───────────────────────────────────────────────────────
test('下書きの編集: 操作記録を付けず（§15.1 の対象外）、変わったセルだけを 1 回で書く（W2）', () => {
  const db = newDb([lineRow(), lineRow({ 投稿依頼ID: 'LP-2' })]);
  const { gas } = load(db);
  const out = gas.saveLinePostRequest_(draftPayload({ id: 'LP-1', text: '★直した本文', memo: '★備考' }));
  assert.equal(db.batchCalls, 1, '一括書き込みは 1 回');
  assert.equal(db.directWrites.count, 0, 'その場の setValue は 0');
  assert.equal(opRows(db).length, 0, '上書き保存は記録しない');
  const rows = lineRows(db);
  assert.equal(rows[0]['テキスト'], '★直した本文');
  assert.equal(rows[0]['備考'], '★備考');
  assert.equal(rows[1]['テキスト'], '★本文', '別の行は触らない');
  assert.equal(rows[0]['作成者メール'], OWNER, '変えない列は書き戻さない');
  assert.equal(out.item.text, '★直した本文');
  assert.equal(out.item.id, 'LP-1');
});

test('下書きの編集: 該当が無い・削除済み・作成中でない・他人の依頼・同じ ID が 2 行なら書かずに止める（W1）', () => {
  const cases: Array<[unknown[][], Record<string, unknown>, RegExp]> = [
    [[lineRow()], { id: 'LP-X' }, /見つかりません/],
    [[lineRow({ 削除フラグ: 'true' })], { id: 'LP-1' }, /削除済み/],
    [[lineRow({ ステータス: 'REQUESTED' })], { id: 'LP-1' }, /作成中/],
    [[lineRow()], { id: 'LP-1', __adminSession: otherSession }, /権限/],
    [[lineRow(), lineRow()], { id: 'LP-1' }, /2 行|一意/],
  ];
  for (const [rows, over, re] of cases) {
    const db = newDb(rows);
    const { gas } = load(db);
    assert.throws(() => gas.saveLinePostRequest_(draftPayload(over)), re, String(re));
    assertNothingWritten(db, rows.length);
  }
});

// ── 3. 状態の変更 ─────────────────────────────────────────────────────────
test('状態の変更: 操作ID が無いときは受け付けず、何も書かない（fail-closed）', () => {
  const db = newDb([lineRow()]);
  const { gas, deps } = load(db);
  assert.throws(() => gas.transitionLinePostRequest_({ id: 'LP-1', action: 'request', __adminSession: ownerSession }), /操作ID/);
  assertNothingWritten(db, 1);
  assert.equal(deps.mails.length, 0);
});

test('状態の変更（依頼）: 状態の行と操作記録を 1 回で書き、その後で通知する（W2・W3・W5）', () => {
  const db = newDb([lineRow(), lineRow({ 投稿依頼ID: 'LP-2' })]);
  const { gas, deps } = load(db);
  const id = opId();
  const out = gas.transitionLinePostRequest_({ id: 'LP-1', action: 'request', operationId: id, __adminSession: ownerSession });
  assert.equal(db.batchCalls, 1);
  assert.equal(db.directWrites.count, 0);
  assert.equal(lineRows(db)[0]['ステータス'], 'REQUESTED');
  assert.equal(lineRows(db)[1]['ステータス'], 'DRAFT');
  const rec = opRows(db);
  assert.equal(rec.length, 1);
  assert.equal(rec[0]['action'], 'transitionLinePostRequest');
  assert.deepEqual(JSON.parse(String(rec[0]['結果JSON'])), { id: 'LP-1', status: 'REQUESTED' });
  assert.equal(deps.mails.length, 1);
  assert.equal(deps.mails[0].lineRows[0]['ステータス'], 'REQUESTED', '送る時点で状態は書かれている');
  assert.equal(out.operationId, id);
  assert.equal(out.alreadyApplied, false);
  assert.equal(out.status, 'REQUESTED');
  assert.deepEqual(out.notification, { notified: true });
});

test('状態の変更: 同じ操作ID の 2 回目は書かず、通知メールを 2 通にしない（W3）', () => {
  const db = newDb([lineRow()]);
  const { gas, deps } = load(db);
  const id = opId();
  gas.transitionLinePostRequest_({ id: 'LP-1', action: 'request', operationId: id, __adminSession: ownerSession });
  const again = gas.transitionLinePostRequest_({ id: 'LP-1', action: 'request', operationId: id, __adminSession: ownerSession });
  assert.equal(db.batchCalls, 1);
  assert.equal(deps.mails.length, 1);
  assert.equal(again.alreadyApplied, true);
  assert.equal(again.status, 'REQUESTED');
  assert.equal(again.notification, undefined);
});

test('状態の変更（投稿済み・取り下げ）: 管理権限・今の状態を確かめてから書く', () => {
  {
    const db = newDb([lineRow({ ステータス: 'REQUESTED' })]);
    const { gas } = load(db);
    const out = gas.transitionLinePostRequest_({ id: 'LP-1', action: 'post', operationId: opId(), __adminSession: managerSession });
    const row = lineRows(db)[0];
    assert.equal(row['ステータス'], 'POSTED');
    assert.equal(row['投稿マーク者メール'], MANAGER);
    assert.equal(out.status, 'POSTED');
  }
  {
    const db = newDb([lineRow({ ステータス: 'REQUESTED', 投稿依頼日時: '2026-12-02T00:00:00.000Z' })]);
    const { gas, deps } = load(db);
    gas.transitionLinePostRequest_({ id: 'LP-1', action: 'withdraw', operationId: opId(), __adminSession: ownerSession });
    assert.equal(lineRows(db)[0]['ステータス'], 'DRAFT');
    assert.equal(lineRows(db)[0]['投稿依頼日時'], '');
    assert.equal(deps.mails.length, 0, '取り下げは通知しない');
  }
});

test('状態の変更: 不正な遷移・権限なし・該当なし・削除済み・状態違い・同じ ID が 2 行なら書かずに止める（W1）', () => {
  const cases: Array<[unknown[][], Record<string, unknown>, RegExp]> = [
    [[lineRow()], { id: 'LP-1', action: 'publish' }, /不正な遷移/],
    [[lineRow({ ステータス: 'REQUESTED' })], { id: 'LP-1', action: 'post' }, /権限/],
    [[lineRow()], { id: 'LP-1', action: 'request', __adminSession: otherSession }, /権限/],
    [[lineRow()], { id: 'LP-X', action: 'request' }, /見つかりません/],
    [[lineRow({ 削除フラグ: 'true' })], { id: 'LP-1', action: 'request' }, /削除済み/],
    [[lineRow({ ステータス: 'REQUESTED' })], { id: 'LP-1', action: 'request' }, /作成中/],
    [[lineRow({ ステータス: 'POSTED' })], { id: 'LP-1', action: 'withdraw' }, /投稿済み/],
    [[lineRow(), lineRow()], { id: 'LP-1', action: 'request' }, /2 行|一意/],
  ];
  for (const [rows, over, re] of cases) {
    const db = newDb(rows);
    const { gas, deps } = load(db);
    assert.throws(() => gas.transitionLinePostRequest_({ operationId: opId(), __adminSession: ownerSession, ...over }), re, String(re));
    assertNothingWritten(db, rows.length);
    assert.equal(deps.mails.length, 0);
  }
});

// ── 4. 削除 ───────────────────────────────────────────────────────────────
test('削除: 操作ID が無いときは受け付けず、何も書かない（fail-closed）', () => {
  const db = newDb([lineRow()]);
  const { gas } = load(db);
  assert.throws(() => gas.deleteLinePostRequest_({ id: 'LP-1', __adminSession: ownerSession }), /操作ID/);
  assertNothingWritten(db, 1);
});

test('削除: 削除フラグと操作記録を 1 回で書き、同じ操作ID の 2 回目は書かない（W2・W3）', () => {
  const db = newDb([lineRow(), lineRow({ 投稿依頼ID: 'LP-2' })]);
  const { gas } = load(db);
  const id = opId();
  const out = gas.deleteLinePostRequest_({ id: 'LP-1', operationId: id, __adminSession: ownerSession });
  assert.equal(db.batchCalls, 1);
  assert.equal(db.directWrites.count, 0);
  assert.equal(String(lineRows(db)[0]['削除フラグ']).toLowerCase(), 'true');
  assert.equal(String(lineRows(db)[1]['削除フラグ']).toLowerCase(), 'false');
  assert.equal(opRows(db)[0]['action'], 'deleteLinePostRequest');
  assert.deepEqual(JSON.parse(String(opRows(db)[0]['結果JSON'])), { ok: true, id: 'LP-1' });
  assert.equal(out.ok, true);
  assert.equal(out.operationId, id);
  const again = gas.deleteLinePostRequest_({ id: 'LP-1', operationId: id, __adminSession: ownerSession });
  assert.equal(again.alreadyApplied, true);
  assert.equal(db.batchCalls, 1);
});

test('削除: 該当が無い（管理権限でも）・削除済み・他人の依頼・同じ ID が 2 行なら書かずに止める（W1。以前は黙って成功した）', () => {
  const cases: Array<[unknown[][], Record<string, unknown>, RegExp]> = [
    [[lineRow()], { id: 'LP-X', __adminSession: managerSession }, /見つかりません/],
    [[lineRow({ 削除フラグ: 'true' })], { id: 'LP-1' }, /削除済み/],
    [[lineRow()], { id: 'LP-1', __adminSession: otherSession }, /権限/],
    [[lineRow(), lineRow()], { id: 'LP-1' }, /2 行|一意/],
  ];
  for (const [rows, over, re] of cases) {
    const db = newDb(rows);
    const { gas } = load(db);
    assert.throws(() => gas.deleteLinePostRequest_({ operationId: opId(), __adminSession: ownerSession, ...over }), re, String(re));
    assertNothingWritten(db, rows.length);
  }
});

// ── 5. 全件読みの回数（W8） ─────────────────────────────────────────────────
test('1 つのリクエストで T_LINE投稿依頼 を 2 回以上全件読まない（W8）', () => {
  const runs: Array<[string, (gas: any) => unknown]> = [
    ['下書きの編集', (gas) => gas.saveLinePostRequest_(draftPayload({ id: 'LP-1', text: '★直した' }))],
    ['依頼', (gas) => gas.transitionLinePostRequest_({ id: 'LP-1', action: 'request', operationId: opId(), __adminSession: ownerSession })],
    ['削除', (gas) => gas.deleteLinePostRequest_({ id: 'LP-1', operationId: opId(), __adminSession: ownerSession })],
    ['新規', (gas) => gas.saveLinePostRequest_(draftPayload({ operationId: opId(), submitRequest: true }))],
  ];
  for (const [label, run] of runs) {
    const db = newDb([lineRow(), lineRow({ 投稿依頼ID: 'LP-2' })]);
    const { gas } = load(db);
    run(gas);
    assert.ok(db.fullReads.T_LINE投稿依頼 <= 1, `${label}: ${db.fullReads.T_LINE投稿依頼} 回読んだ`);
  }
});

// ── 6. 配線（画面・生成物） ─────────────────────────────────────────────────
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('★配線: 管理画面の API は新規・状態の変更・削除に操作ID をつけ、通信の失敗では照会する（W3）', () => {
  const api = read('src/services/api.ts');
  assert.ok(api.includes("getOperationResult(operationId: string)"), 'ApiClient に照会が無い');
  assert.ok(api.includes("this.callAction('getOperationResult', { operationId })"), '照会の action を呼んでいない');
  for (const name of ['saveLinePostRequest', 'transitionLinePostRequest', 'deleteLinePostRequest']) {
    const at = api.indexOf(`async ${name}(`);
    assert.notEqual(at, -1, name);
    const body = api.slice(at, api.indexOf('\n  }\n', at));
    assert.ok(body.includes('submitWithOutcomeCheck('), `${name} が submitWithOutcomeCheck を使っていない`);
  }
});

test('★配線: 画面は送信中を同期的な印で止める（useSubmitGuard・W4）', () => {
  const modal = read('src/components/LinePostEditorModal.tsx');
  assert.ok(modal.includes('useSubmitGuard()'), '編集モーダル');
  assert.ok(modal.includes('<fieldset disabled={busy}'), '編集モーダルの入力欄を送信中に止める');
  assert.ok(!modal.includes('setSaving(') && !modal.includes('setUploading('), '再描画頼みの判定が残っている');
  assert.ok(modal.includes('newOperationId()'), '新規の操作ID をモーダルで持つ（送り直しで同じ ID）');
  const consoleSrc = read('src/components/LinePostConsole.tsx');
  assert.ok(consoleSrc.includes('useSubmitGuard()'), '一覧');
  assert.ok(consoleSrc.includes('disabled={busy}'), '一覧のボタンを送信中に止める');
  const folder = read('src/components/PublicAssetFolderSetup.tsx');
  assert.ok(folder.includes('useSubmitGuard()'), '保存先を設定するボタン');
});

test('★配線: 管理の生成物に新しい書き込みが入っている（build:gas:admin を流したか）', () => {
  const code = read('gas/admin/Code.gs');
  const at = code.indexOf('function transitionLinePostRequest_(');
  assert.notEqual(at, -1);
  assert.ok(code.slice(at, at + 4000).includes('runRecordedOperation_('), '生成物が古い');
  assert.ok(code.includes('function commitUnrecordedWrite_('), '下書きの編集の一括書き込みが生成物に無い');
});
