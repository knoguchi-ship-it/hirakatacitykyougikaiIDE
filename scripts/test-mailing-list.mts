/**
 * 宛名リスト出力の発送区分回帰テスト。
 * 「広報誌のみ発送」は「お知らせ発送」対象を除いた広報誌発送候補として扱う。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveMailingDeliveryScope } from '../src/shared/mailingList.mjs';

// ── docs/307 S26（2026-11-29）: 選んだ会員のうち、今の発送条件から外れた件数を返す ──
// 以前は交差だけを出力し、外れた件数を返さなかった（全部外れたときだけ止まる）。
// 実ソース（build 後の admin 生成物）から関数を取り出し、Google のサービスを偽物にして実行する。
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const adminArtifact = fs.readFileSync(path.join(ROOT, 'gas/admin/Code.gs'), 'utf8');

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

let auditCalls = 0;
function runExport(payload: Record<string, unknown>, candidateKeys: string[]) {
  const candidates = candidateKeys.map((k) => ({
    targetKey: k, displayName: k, memberType: 'INDIVIDUAL', addressInvalidItems: [],
    postCode: '', address1: '', address2: '', officeName: '',
  }));
  const sheet = { setName() {}, getRange() { return {}; } };
  const fakes: Record<string, unknown> = {
    buildMailingListCandidates_: () => ({ filterType: 'KOHOUSHI', candidates }),
    readMemberTypeMaster_: () => [{ code: 'INDIVIDUAL', label: '個人会員' }],
    masterLabel_: () => '',
    _fillMailingSheet_: () => {},
    Utilities: { formatDate: () => '20261129', base64Encode: () => 'QQ==' },
    SpreadsheetApp: { create: () => ({ getId: () => 'tmp', getActiveSheet: () => sheet, insertSheet: () => sheet }), flush() {} },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getBlob: () => ({ getBytes: () => [65] }) }) },
    ScriptApp: { getOAuthToken: () => 'token' },
    DriveApp: { getFileById: () => ({ setTrashed() {} }) },
    // 2026-12-20: 出力の監査ログ（中身は test:settings-masters-write で確かめる）。ここでは呼ばれたことだけを数える
    appendMailingListExportAuditLog_: () => { auditCalls += 1; return true; },
  };
  const fn = new Function(...Object.keys(fakes), `${extractFunction(adminArtifact, 'generateMailingListExcel_')}
    return generateMailingListExcel_;`)(...Object.values(fakes));
  return fn(payload);
}

test('★宛名リスト: 選んだ数と、今の発送条件から外れて出力しなかった数を返す', () => {
  const res = runExport({ filterType: 'KOHOUSHI', targetKeys: ['A', 'B', 'X', 'Y'] }, ['A', 'B', 'C']);
  assert.equal(res.counts.byType.INDIVIDUAL, 2);
  assert.equal(res.counts.requested, 4);
  assert.equal(res.counts.excluded, 2, '外れた件数を返していない');
  assert.ok(auditCalls >= 1, '出力したら持ち出しの記録（監査ログ）を残す');
});

test('★宛名リスト: 同じキーを重ねて送っても選んだ数は 1 件と数える', () => {
  const res = runExport({ filterType: 'KOHOUSHI', targetKeys: ['A', 'A', 'B'] }, ['A', 'B']);
  assert.equal(res.counts.requested, 2);
  assert.equal(res.counts.excluded, 0);
});

test('宛名リスト: 全部外れたときは今までどおり止める（出力の範囲は変えない）', () => {
  assert.throws(() => runExport({ filterType: 'KOHOUSHI', targetKeys: ['X'] }, ['A']), /現在の発送条件に一致しません/);
});

test('★宛名リスト画面: 外れた件数があれば結果に理由を出す（配線の確認）', () => {
  const screen = fs.readFileSync(path.join(ROOT, 'src/components/MailingListExport.tsx'), 'utf8');
  assert.match(screen, /result\.counts\.excluded/);
  assert.match(screen, /現在の発送条件に一致しないため出力していません/);
});

test('事業所会員は発送方法に関わらずお知らせ発送対象', () => {
  assert.equal(
    resolveMailingDeliveryScope({ memberType: 'BUSINESS', mailingPreference: 'EMAIL' }),
    'OSHIRASE',
  );
});

test('個人・賛助で発送方法が郵送ならお知らせ発送対象', () => {
  assert.equal(
    resolveMailingDeliveryScope({ memberType: 'INDIVIDUAL', mailingPreference: 'POST' }),
    'OSHIRASE',
  );
  assert.equal(
    resolveMailingDeliveryScope({ memberType: 'SUPPORT', mailingPreference: 'POST' }),
    'OSHIRASE',
  );
});

test('個人・賛助で発送方法がメールなら広報誌のみ発送対象', () => {
  assert.equal(
    resolveMailingDeliveryScope({ memberType: 'INDIVIDUAL', mailingPreference: 'EMAIL' }),
    'KOHOUSHI_ONLY',
  );
  assert.equal(
    resolveMailingDeliveryScope({ memberType: 'SUPPORT', mailingPreference: 'EMAIL' }),
    'KOHOUSHI_ONLY',
  );
});

test('GAS レスポンスに分類済みフィールドがある場合はそれを優先', () => {
  assert.equal(
    resolveMailingDeliveryScope({
      memberType: 'INDIVIDUAL',
      mailingPreference: 'EMAIL',
      mailingDeliveryScope: 'OSHIRASE',
    }),
    'OSHIRASE',
  );
});

test('発送区分3択: 広報誌のみ発送はお知らせ発送対象を除く', () => {
  const rows = [
    { id: 'biz', memberType: 'BUSINESS', mailingPreference: 'EMAIL' },
    { id: 'ind-post', memberType: 'INDIVIDUAL', mailingPreference: 'POST' },
    { id: 'ind-email', memberType: 'INDIVIDUAL', mailingPreference: 'EMAIL' },
    { id: 'sup-email', memberType: 'SUPPORT', mailingPreference: 'EMAIL' },
  ];
  const only = rows
    .filter((row) => resolveMailingDeliveryScope(row) === 'KOHOUSHI_ONLY')
    .map((row) => row.id);
  assert.deepEqual(only, ['ind-email', 'sup-email']);
});
