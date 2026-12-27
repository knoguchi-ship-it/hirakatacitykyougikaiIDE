/**
 * 2026-12-19 画面側の書き込みの共通部品（データ・IF §15.2・§15.3・TRD §3.3 W3・W4・UI/UX §7・docs/340 段 1）。
 * 実際の部品（src/shared/operationOutcome.ts）を動かして確かめ、API クライアントの配線だけ文字列で確かめる。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  GasTransportError,
  createOperationIdKeeper,
  createSubmitGuard,
  newOperationId,
  operationOutcomeUnknownMessage,
  submitWithOutcomeCheck,
} from '../src/shared/operationOutcome.ts';
import { GasTransportError as ConversionGasTransportError } from '../src/shared/memberConversionOutcome.ts';

type R = { applyId: string };
function harness(send: (p: any) => Promise<R>, lookup: (id: string) => Promise<{ found: boolean; result?: R }>) {
  const calls = { send: [] as any[], lookup: [] as string[] };
  return {
    calls,
    run: (payload: any = { trainingId: 'T1' }) => submitWithOutcomeCheck<any, R>(payload, {
      send: (p) => { calls.send.push(p); return send(p); },
      lookup: (id) => { calls.lookup.push(id); return lookup(id); },
      newId: () => 'op-fixed-0001',
    }),
  };
}

test('操作ID を作って付けて送る（送り直しで渡されたらそれを使う）', async () => {
  const h = harness(async () => ({ applyId: 'AP-1' }), async () => ({ found: false }));
  await h.run();
  await h.run({ trainingId: 'T1', operationId: 'op-given-0002' });
  assert.deepEqual(h.calls.send.map((p) => p.operationId), ['op-fixed-0001', 'op-given-0002']);
  assert.deepEqual(h.calls.lookup, [], '成功したら照会しない');
});

test('サーバーの答え（満員など）は照会せずにそのまま見せる', async () => {
  const h = harness(async () => { throw new Error('定員に達しています'); }, async () => ({ found: true, result: { applyId: 'X' } }));
  await assert.rejects(h.run(), /定員に達しています/);
  assert.deepEqual(h.calls.lookup, []);
});

test('通信が失敗したら送り直さず照会し、反映済みなら前の結果で進める', async () => {
  const h = harness(async () => { throw new GasTransportError('NetworkError'); }, async () => ({ found: true, result: { applyId: 'AP-9' } }));
  const out = await h.run();
  assert.deepEqual(out, { applyId: 'AP-9', recovered: true });
  assert.equal(h.calls.send.length, 1, '送り直さない');
  assert.deepEqual(h.calls.lookup, ['op-fixed-0001']);
});

test('照会でも分からなければ、推測せず操作ID を示して止める', async () => {
  for (const lookup of [async () => ({ found: false }), async () => { throw new GasTransportError('again'); }]) {
    const h = harness(async () => { throw new GasTransportError('NetworkError'); }, lookup as any);
    await assert.rejects(h.run(), (e: Error) => e.message === operationOutcomeUnknownMessage('op-fixed-0001'));
    assert.equal(h.calls.send.length, 1);
  }
  assert.match(operationOutcomeUnknownMessage('op-x'), /op-x/);
});

test('操作ID はサーバーが受け付ける形（8〜64 文字の英数字とハイフン）', () => {
  for (let i = 0; i < 20; i += 1) assert.match(newOperationId(), /^[A-Za-z0-9-]{8,64}$/);
  const saved = (globalThis as any).crypto;
  try {
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    assert.match(newOperationId(), /^[A-Za-z0-9-]{8,64}$/, 'randomUUID が無い環境でも');
  } finally {
    Object.defineProperty(globalThis, 'crypto', { value: saved, configurable: true });
  }
});

test('送信中の 2 回目の押下は、再描画を待たずに弾く（W4）', async () => {
  const busy: boolean[] = [];
  const guard = createSubmitGuard((b) => busy.push(b));
  let release!: () => void;
  let runs = 0;
  const task = () => { runs += 1; return new Promise<string>((r) => { release = () => r('done'); }); };
  const first = guard.run(task);
  const second = await guard.run(task); // 同じ瞬間の 2 回目
  assert.equal(second, undefined);
  assert.equal(runs, 1);
  assert.equal(guard.isBusy(), true);
  release();
  assert.equal(await first, 'done');
  assert.equal(guard.isBusy(), false);
  assert.deepEqual(busy, [true, false]);
  await guard.run(async () => 'again');
  assert.equal(guard.isBusy(), false, '終わったら次の送信はできる');
});

test('送信が失敗しても印は外れる（次の送信を止めたままにしない）', async () => {
  const guard = createSubmitGuard();
  await assert.rejects(guard.run(async () => { throw new Error('x'); }), /x/);
  assert.equal(guard.isBusy(), false);
});

test('★会員種別の移行も同じ GasTransportError を使う（部品は 1 つ）', () => {
  assert.equal(ConversionGasTransportError, GasTransportError);
});

test('★公開・会員の共通 API 呼び出しは、通信の失敗を GasTransportError にする', () => {
  const src = fs.readFileSync('src/shared/api-base.ts', 'utf8');
  assert.match(src, /import \{ GasTransportError \} from '\.\/operationOutcome(\.ts)?'/);
  assert.match(src, /withFailureHandler\(\(err: Error\) => (?:\{\s*endAction\(false\);\s*)?reject\(new GasTransportError\(/);
});

test('★React の画面は useSubmitGuard（createSubmitGuard を包む）を使える', () => {
  const src = fs.readFileSync('src/shared/useSubmitGuard.ts', 'utf8');
  assert.match(src, /createSubmitGuard/);
});

test('同じ内容の送り直しは同じ操作ID、内容を変えたら新しい操作ID、受け付けられたら新しくする（2026-12-20・データ・IF §15.6）', () => {
  let n = 0;
  const keeper = createOperationIdKeeper(() => `op-keep-${String(++n).padStart(4, '0')}`);
  const first = keeper.idFor('{"a":1}');
  assert.equal(keeper.idFor('{"a":1}'), first, '同じ内容の送り直しで操作ID が変わった');
  const changed = keeper.idFor('{"a":2}');
  assert.notEqual(changed, first, '内容を変えたのに同じ操作ID');
  assert.equal(keeper.idFor('{"a":2}'), changed);
  keeper.reset();
  assert.notEqual(keeper.idFor('{"a":2}'), changed, '受け付けられた後も同じ操作ID');
});

test('通信が途切れた後に同じ内容でもう一度押すと、同じ操作ID で送る（サーバーは最初の結果を返せる）', async () => {
  const keeper = createOperationIdKeeper();
  const sent: string[] = [];
  let attempt = 0;
  const submit = async (payload: { x: number }) => {
    const operationId = keeper.idFor(JSON.stringify(payload));
    const res = await submitWithOutcomeCheck<{ x: number; operationId?: string }, R>({ ...payload, operationId }, {
      send: async (p) => { sent.push(p.operationId); attempt += 1; if (attempt === 1) throw new GasTransportError('切れた'); return { applyId: 'AP-1' }; },
      lookup: async () => ({ found: false }),
    });
    keeper.reset();
    return res;
  };
  await assert.rejects(submit({ x: 1 }), /結果を確認できませんでした/);
  await submit({ x: 1 });
  assert.equal(sent.length, 2);
  assert.equal(sent[0], sent[1], '送り直しで操作ID が変わった');
  await submit({ x: 1 });
  assert.notEqual(sent[2], sent[1], '受け付けられた後の次の送信で操作ID を新しくしていない');
});
