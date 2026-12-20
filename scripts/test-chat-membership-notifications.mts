/**
 * Google Chat 会員手続き通知の機械検証。
 * 実URLや Script Properties は一切読まず、生成元ソースの契約だけを確認する。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { readGasSource } from './lib/gas-source.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const gas = readGasSource();

function extractFunction(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} が見つからない`);
  const bodyStart = source.indexOf('{', start);
  let depth = 0;
  for (let index = bodyStart; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}' && --depth === 0) return source.slice(start, index + 1);
  }
  assert.fail(`${name} の終端が見つからない`);
}

function createTemplateValidator() {
  const tagDefinition = gas.match(/var CHAT_MEMBERSHIP_TEMPLATE_TAGS = [^;]+;/)?.[0];
  assert.ok(tagDefinition, '差し込みタグ定義が見つからない');
  return new Function(`${tagDefinition}\n${extractFunction(gas, 'validateChatMembershipTemplate_')}\nreturn validateChatMembershipTemplate_;`)() as (template: string) => void;
}

test('通知本文は許可済みの差し込みタグだけを受け付ける', () => {
  const validate = createTemplateValidator();
  assert.doesNotThrow(() => validate('手続き: {{手続種別}}\n会員: {{会員名}}'));
  assert.throws(() => validate('不正: {{メールアドレス}}'), /使用できない/);
  assert.throws(() => validate('不正: {{会員名}'), /書式/);
});

test('接続先は Script Properties 経由だけで、設定DBやソースに固定URLを持たない', () => {
  const notify = extractFunction(gas, 'notifyMembershipChatSafely_');
  assert.match(notify, /getScriptProperties\(\)\.getProperty\(CHAT_MEMBERSHIP_WEBHOOK_URL_PROPERTY\)/);
  assert.match(notify, /UrlFetchApp\.fetch\(webhookUrl/);
  assert.doesNotMatch(gas, /https:\/\/chat\.googleapis\.com/);
  assert.doesNotMatch(gas, /CHAT_MEMBERSHIP_WEBHOOK_URL['\"]\s*[:,]/);
});

test('申請IDを共通キーにして、受付と処理完了を同じスレッドへ送る', () => {
  const threadKey = extractFunction(gas, 'buildMembershipChatThreadKey_');
  const appendQuery = extractFunction(gas, 'withChatWebhookQueryParameter_');
  const notify = extractFunction(gas, 'notifyMembershipChatSafely_');
  const makeKey = new Function(`${threadKey}\nreturn buildMembershipChatThreadKey_;`)() as (context: Record<string, string>) => string;
  const append = new Function(`${appendQuery}\nreturn withChatWebhookQueryParameter_;`)() as (url: string, key: string, value: string) => string;
  assert.equal(makeKey({ '申請ID': 'CR123_abc' }), 'membership-request-CR123_abc');
  assert.equal(makeKey({}), '');
  assert.match(append('https://example.test/messages?key=value', 'messageReplyOption', 'REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD'), /[?&]messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD/);
  assert.match(notify, /payload\.thread = \{ threadKey: threadKey \}/);
  assert.match(notify, /REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD/);
});

test('受付・確定・要確認の各通知が会員手続きの正本フローから呼ばれる', () => {
  assert.match(extractFunction(gas, 'enqueueMemberApplicationChangeRequest_'), /notifyMembershipChatSafely_\(ss, 'REQUEST'/);
  assert.match(extractFunction(gas, 'submitPublicChangeRequest_'), /notifyMembershipChatForMember_\(ss, 'REQUEST'/);
  // 2026-12-20（docs/340 §9.5）: 承認の確定・要確認の通知は、申請種別ごとの書けた後の作用（鍵の外）が出す
  for (const name of ['changeRequestFinishMemberUpdateApproval_', 'changeRequestFinishStaffChangeApproval_']) {
    const approve = extractFunction(gas, name);
    assert.match(approve, /notifyMembershipChatForMember_\(ss, 'FINAL'/, name);
    assert.match(approve, /notifyMembershipChatForMember_\(ss, 'ANOMALY'/, name);
  }
  assert.match(extractFunction(gas, 'changeRequestFinishWithdrawalApproval_'), /notifyMembershipChatForMember_\(ss, 'FINAL'/);
  assert.match(extractFunction(gas, 'changeRequestFinishMemberApplicationApproval_'), /notifyMembershipChatForMember_\(ss, 'FINAL'/);
  assert.match(extractFunction(gas, 'updateMemberSelfByPrincipal_'), /notifyMembershipChatForMember_/);
  assert.match(extractFunction(gas, 'withdrawSelfByPrincipal_'), /notifyMembershipChatForMember_/);
  // 2026-12-20（docs/340 §11）: 管理画面の会員・職員の書き込みの確定通知は、入口ではなく関数の中で書けた後・新しく書いたときだけ出す
  assert.match(extractFunction(gas, 'notifyMemberWriteChat_'), /notifyMembershipChatForMember_\(ss, eventType, memberId/);
  for (const name of ['adminUpdateMember_', 'adminRemoveStaffFromOffice_', 'withdrawMember_']) {
    assert.match(extractFunction(gas, name), /if \(!outcome\.alreadyApplied\)[\s\S]*notifyMemberWriteChat_\([\s\S]*?'FINAL'/, name);
  }
  // memberId は更新済み職員レコードから確定した値を使う（payload の任意項目に依存しない）
  assert.match(extractFunction(gas, 'adminUpdateStaff_'), /notifyMemberWriteChat_\([\s\S]*?'FINAL', outcome\.result\.memberId/);
  const dispatch = extractFunction(gas, 'processApiRequest');
  assert.match(dispatch, /action === 'updateMember'\) \{\s*return JSON\.stringify\(\{ success: true, data: adminUpdateMember_\(parsedPayload\)/);
  assert.match(dispatch, /action === 'updateStaff'\) \{\s*return JSON\.stringify\(\{ success: true, data: adminUpdateStaff_\(parsedPayload\)/);
  assert.match(dispatch, /action === 'removeStaffFromOffice'\) \{\s*return JSON\.stringify\(\{ success: true, data: adminRemoveStaffFromOffice_\(parsedPayload\)/);
});

test('通知障害は会員手続きを失敗させない', () => {
  const notify = extractFunction(gas, 'notifyMembershipChatSafely_');
  assert.match(notify, /try \{/);
  assert.match(notify, /catch \(e\)/);
  assert.match(notify, /return \{ sent: false \}/);
});
