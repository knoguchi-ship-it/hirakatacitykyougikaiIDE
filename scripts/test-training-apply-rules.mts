/**
 * 研修申込のルールが 3 経路で同じであることを固定する。
 *
 * 背景（2026-09-27）: 申込の入口は 会員マイページ / 公開ポータル / 管理画面の名簿追加
 * の 3 つで、それぞれが別々に判定していた。
 *   - 管理画面の名簿追加には重複検査も定員検査も無かった
 *   - 公開申込は同じメールの人でも申込のたびに T_外部申込者 を作り直していた
 *     （1 人が申込のたびに増え、名簿でも宛先でも複数人に見えた）
 * operator 判断: 「どこから登録しようとも 1 人の申し込みは 1 人」。
 * 定員だけは管理画面から意図的に超過できるが、超えたことは画面に返す
 * （運用の基本は定員そのものを広げること）。
 *
 * 実ソースを gas-src から切り出して評価する（ミラー実装を書かない）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { readGasSource } from './lib/gas-source.mjs';

const source = readGasSource();

function extractFunction(name: string): string {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} が gas-src に見つからない`);
  const end = source.indexOf('\n}\n', start);
  assert.notEqual(end, -1, `${name} の終端が見つからない`);
  return source.slice(start, end + 3);
}

type Row = Record<string, unknown>;

/** 共通ルールを、必要な依存だけ差し替えて読み込む */
function loadRules(applicationRows: Row[]) {
  const names = [
    'normalizeApplicantEmailKey_',
    'findExistingTrainingApplication_',
    'evaluateTrainingCapacity_',
    'countAppliedApplicants_',
  ];
  const body = names.map(extractFunction).join('\n') + '\n' + extractFunction('isMemberApplicationRecord_')
    + '\n' + extractFunction('getApplicationApplicantType_') + '\n' + extractFunction('getApplicationApplicantId_');
  return new Function(
    'getTrainingApplicationRows_',
    `${body}; return { normalizeApplicantEmailKey_, findExistingTrainingApplication_, evaluateTrainingCapacity_, countAppliedApplicants_ };`,
  )((_ss: unknown, opts: { trainingId?: string }) =>
    applicationRows.filter((r) => !opts.trainingId || String(r['研修ID']) === opts.trainingId));
}

test('メールの同一性は大文字小文字と前後空白を無視する', () => {
  const { normalizeApplicantEmailKey_ } = loadRules([]);
  assert.equal(normalizeApplicantEmailKey_('  Taro@Example.ORG '), 'taro@example.org');
  assert.equal(normalizeApplicantEmailKey_(''), '');
  assert.equal(normalizeApplicantEmailKey_(null), '');
});

test('会員の重複申込を見つける', () => {
  const rows: Row[] = [
    { '研修ID': 'T1', '申込ID': 'A1', '申込者区分コード': 'MEMBER', '申込者ID': 'M1', '職員ID': '', '会員ID': 'M1' },
  ];
  const { findExistingTrainingApplication_ } = loadRules(rows);
  const hit = findExistingTrainingApplication_({}, 'T1', { kind: 'MEMBER', memberId: 'M1', staffId: '' });
  assert.equal(hit && hit['申込ID'], 'A1');
  assert.equal(findExistingTrainingApplication_({}, 'T1', { kind: 'MEMBER', memberId: 'M2', staffId: '' }), null);
});

test('外部申込者の重複は 申込者ID / 外部申込者ID のどちらに入っていても見つける', () => {
  // 経路によってどちらの列を使うかが違う（申込者解決の 2 モデル）。片方しか見ないと重複を作る。
  const viaApplicantId = loadRules([
    { '研修ID': 'T1', '申込ID': 'A1', '申込者区分コード': 'EXTERNAL', '申込者ID': 'EXT-1', '外部申込者ID': '' },
  ]);
  assert.ok(viaApplicantId.findExistingTrainingApplication_({}, 'T1', { kind: 'EXTERNAL', externalId: 'EXT-1' }));

  const viaExternalId = loadRules([
    { '研修ID': 'T1', '申込ID': 'A2', '申込者区分コード': 'EXTERNAL', '申込者ID': '', '外部申込者ID': 'EXT-1' },
  ]);
  assert.ok(viaExternalId.findExistingTrainingApplication_({}, 'T1', { kind: 'EXTERNAL', externalId: 'EXT-1' }));
});

test('外部申込者IDが空なら重複扱いにしない（空同士で一致させない）', () => {
  const { findExistingTrainingApplication_ } = loadRules([
    { '研修ID': 'T1', '申込ID': 'A1', '申込者区分コード': 'EXTERNAL', '申込者ID': '', '外部申込者ID': '' },
  ]);
  assert.equal(findExistingTrainingApplication_({}, 'T1', { kind: 'EXTERNAL', externalId: '' }), null);
});

test('定員の数え方は 1 つ（実際の申込行を数える）', () => {
  const rows: Row[] = [1, 2, 3].map((n) => ({ '研修ID': 'T1', '申込ID': 'A' + n, '申込者区分コード': 'MEMBER', '申込者ID': 'M' + n, '職員ID': '' }));
  const { evaluateTrainingCapacity_ } = loadRules(rows);
  assert.deepEqual(evaluateTrainingCapacity_({}, 'T1', 3), { capacity: 3, applicants: 3, isFull: true });
  assert.deepEqual(evaluateTrainingCapacity_({}, 'T1', 4), { capacity: 4, applicants: 3, isFull: false });
  // 定員 0 / 未設定は「上限なし」
  assert.equal(evaluateTrainingCapacity_({}, 'T1', 0).isFull, false);
  assert.equal(evaluateTrainingCapacity_({}, 'T1', '').isFull, false);
});

/** 入口ごとの本体が共通ルールを呼んでいることを固定する */
function entryPoint(name: string): string {
  return extractFunction(name);
}

// 2026-12-19 BR-23 v2.8（docs/340 D3）: 公開の申込は、同じ研修・同じ外部申込者の 2 件目を断らない
// （別のブラウザ・別のセッションからの申込は止められない）。同じ画面の二重送信は操作ID で 1 件にまとめる
// （動かして確かめるのは test:training-apply-external）。会員・管理画面の経路は今まで通り重複を断る。
test('会員・管理画面の経路は重複判定を通る。公開の申込は通らない（BR-23 v2.8）', () => {
  assert.ok(!entryPoint('planExternalTrainingApplication_').includes('findExistingTrainingApplication_('),
    '公開の申込が同じ人の 2 件目を断っている（BR-23 v2.8）');
  // 会員の経路は読んだ行で同じ規則（isMemberApplicationRecord_）を使う（2026-12-19 docs/340 段 2）
  assert.ok(entryPoint('planMemberTrainingApplication_').includes('isMemberApplicationRecord_('), '会員の申込が重複を見ていない');
  // 名簿の追加も読んだ行で重複を見る（2026-12-19 docs/340 段 2。動かして確かめるのは test:training-apply-external）
  assert.ok(entryPoint('planRosterMemberAdd_').includes('isMemberApplicationRecord_('), '名簿の会員追加が重複を見ていない');
  assert.match(entryPoint('planRosterGuestAdd_'), /already_applied/, '名簿のゲスト追加が重複を見ていない');
});

test('外部申込者は毎回作り直さず、同一人物を再利用する', () => {
  // 公開の申込は読んだ行の中からメールアドレスで探す（同じ正規化）。増やさないことは test:training-apply-external が動かして確かめる
  assert.ok(entryPoint('txResolveExternalApplicant_').includes('normalizeApplicantEmailKey_('));
  // 公開の申込と名簿のゲスト追加は、同じ解決（txResolveExternalApplicant_）を通る
  assert.ok(entryPoint('planExternalTrainingApplication_').includes('txResolveExternalApplicant_('));
  for (const fn of ['planRosterGuestAdd_']) {
    const body = entryPoint(fn);
    assert.ok(body.includes('txResolveExternalApplicant_('), `${fn} が同一人物の解決を通っていない`);
    assert.ok(
      !/Utilities\.getUuid\(\)/.test(body),
      `${fn} が外部申込者IDを直接発行している（同じ人が増える）`,
    );
  }
});

test('定員判定も 3 経路で共通ルールを使う', () => {
  assert.match(entryPoint('appliedRowsInSnap_'), /getTrainingApplicationRows_\(tx\.ss, \{\s*appliedOnly: true/);
  assert.ok(entryPoint('planMemberTrainingApplication_').includes('appliedRowsInSnap_('));
  // 公開の申込は読んだ行で数える（countAppliedApplicants_ と同じ getTrainingApplicationRows_ の appliedOnly）
  assert.match(entryPoint('planExternalTrainingApplication_'), /getTrainingApplicationRows_\(tx\.ss, \{\s*appliedOnly: true/);
  for (const fn of ['planRosterMemberAdd_', 'planRosterGuestAdd_']) {
    assert.ok(entryPoint(fn).includes('appliedRowsInSnap_('), `${fn} が定員を見ていない`);
  }
});

test('管理画面からは定員を超えられるが、超えたことを返す', () => {
  for (const fn of ['planRosterMemberAdd_', 'planRosterGuestAdd_']) {
    const body = entryPoint(fn);
    assert.ok(body.includes('capacityExceeded:'), `${fn} が超過を返していない（画面で気づけない）`);
    assert.ok(
      !/定員に達した/.test(body),
      `${fn} が定員で弾いている（管理画面からの意図的な追加は許可する運用）`,
    );
  }
});

test('会員・公開経路は定員で弾く', () => {
  assert.ok(entryPoint('planMemberTrainingApplication_').includes('定員に達したため'));
  assert.ok(entryPoint('planExternalTrainingApplication_').includes('定員に達しています'));
});
