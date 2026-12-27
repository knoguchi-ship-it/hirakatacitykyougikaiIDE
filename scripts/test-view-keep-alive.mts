/**
 * 2026-12-27 回帰テスト: メニューを切り替えても待たない（TRD §1.3.2・docs/341）。
 *
 * 2026-12-27 operator 指摘: 管理画面のメニューを切り替えるたびに読込の表示が出て、3〜6 秒待たされた。
 * 画面の部品が切り替えで消え、開くたびにサーバーへ取りに行っていた（データを覚えていない）。
 *
 *   1. 読み取りの action では世代が進まず、書き込みの成功で進む（R1・実行）
 *   2. 戻ったときは、世代が進んだか 60 秒を超えたときだけ取り直す（R2・実行）
 *   3. API の入口 3 か所が成功のときだけ世代に伝える（配線）
 *   4. 残す画面は 1 か所（renderKeepAliveView）で描き、renderContent には残らない。先読みは残す画面の中だけ（配線）
 *   5. ロールを替えたら組み立て直す（key にロール）・会員 split に管理画面を入れない・隠した名簿は印刷 DOM を出さない（R4・R5・配線）
 *   6. データを自分で取る画面は、戻ったときの取り直しを読込の表示なしで行う（R3・配線）
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isReadAction,
  noteActionSucceeded,
  getDataGeneration,
  resetDataGenerationForTest,
  shouldRevalidateOnReturn,
  VIEW_STALE_AFTER_MS,
} from '../src/shared/dataGeneration.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

beforeEach(() => resetDataGenerationForTest());

test('R1: 読み取りの action を見分ける（分からないものは書き込み）', () => {
  for (const a of ['getPaymentHistory', 'listRoles', 'searchMembersForDelete', 'fetchAllData', 'checkAdminBySession', 'loadRosterTemplatesV2', 'previewDeleteMember', 'refreshAdminBoot']) {
    assert.equal(isReadAction(a), true, a);
  }
  for (const a of ['savePayment', 'approveClaim', 'updateSystemSettings', 'deleteRole', 'gettext', 'get', 'transitionLinePostRequest', '']) {
    assert.equal(isReadAction(a), false, a);
  }
});

test('R1: 書き込みの成功だけが世代を進める', () => {
  noteActionSucceeded('getAnnualFeeAdminData');
  assert.equal(getDataGeneration(), 0);
  noteActionSucceeded('saveAnnualFeeRecordsBatch');
  assert.equal(getDataGeneration(), 1);
  noteActionSucceeded('approveChangeRequest');
  assert.equal(getDataGeneration(), 2);
});

test('R2: 戻ったときに取り直すのは、世代が進んだか 60 秒を超えたときだけ', () => {
  const t0 = 1_000_000;
  assert.equal(shouldRevalidateOnReturn({ generation: 3, at: t0 }, { generation: 3, at: t0 + 5_000 }), false);
  assert.equal(shouldRevalidateOnReturn({ generation: 3, at: t0 }, { generation: 3, at: t0 + VIEW_STALE_AFTER_MS }), false);
  assert.equal(shouldRevalidateOnReturn({ generation: 3, at: t0 }, { generation: 3, at: t0 + VIEW_STALE_AFTER_MS + 1 }), true);
  assert.equal(shouldRevalidateOnReturn({ generation: 3, at: t0 }, { generation: 4, at: t0 + 1 }), true);
  assert.equal(VIEW_STALE_AFTER_MS, 60_000);
});

test('配線: API の入口 3 か所が、成功のときだけ世代に伝える', () => {
  const base = read('src/shared/api-base.ts');
  const callApi = base.slice(base.indexOf('export function callApi'));
  assert.match(callApi, /if \(parsed\.success\) \{\s*\/\/[^\n]*\n\s*noteActionSucceeded\(action\);\s*resolve/, 'callApi');

  const api = read('src/services/api.ts');
  const callAction = api.slice(api.indexOf('private callAction<T>('), api.indexOf('getTrainingRosterDetail(trainingId: string) {'));
  assert.match(callAction, /if \(parsed\.success\) \{\s*\/\/[^\n]*\n\s*noteActionSucceeded\(action\);\s*resolve/, 'callAction');

  const upd = api.slice(api.indexOf('async updateSystemSettings('), api.indexOf("processApiRequest('updateSystemSettings'"));
  assert.ok(upd.includes("noteActionSucceeded('updateSystemSettings')"), 'updateSystemSettings');

  // google.script.run を直接呼ぶ action は、読み取りか、世代に伝えるもの（updateSystemSettings）だけ
  const literal = [...api.matchAll(/\.processApiRequest\('([A-Za-z]+)'/g)].map((m) => m[1]);
  assert.ok(literal.length >= 10, `母数 ${literal.length}`);
  for (const action of literal) {
    if (isReadAction(action)) continue;
    assert.equal(action, 'updateSystemSettings', `${action} は書き込みなのに世代に伝えていない（callAction を使う）`);
  }
});

const app = read('src/App.tsx');
const listOf = (name: string): string[] => {
  const m = app.match(new RegExp(`const ${name}: readonly View\\[\\] = \\[([^\\]]*)\\]`));
  assert.ok(m, name);
  return [...m[1].matchAll(/'([a-z-]+)'/g)].map((x) => x[1]);
};

test('配線: 残す画面は renderKeepAliveView の 1 か所で描き、renderContent には残らない', () => {
  const keep = listOf('KEEP_ALIVE_VIEWS');
  assert.equal(keep.length, 11, `母数 ${keep.length}`);
  const fnStart = app.indexOf('const renderKeepAliveView = (view: View)');
  const contentStart = app.indexOf('const renderContent = () => {');
  assert.ok(fnStart > 0 && contentStart > fnStart);
  const fn = app.slice(fnStart, contentStart);
  const content = app.slice(contentStart, app.indexOf('const renderNoAdminAccess = () =>'));
  for (const view of keep) {
    assert.ok(fn.includes(`if (view === '${view}') {`), `${view} が renderKeepAliveView に無い`);
    assert.ok(!content.includes(`currentView === '${view}'`), `${view} が renderContent に残っている`);
  }
  assert.ok(content.includes('if (isKeepAliveView(currentView)) {\n      return KEEP_ALIVE_SLOT;'));
  // 会員詳細・職員詳細は残さない（開く相手ごとに中身が違う）
  for (const view of ['member-detail', 'staff-detail', 'admin', 'training-manage', 'admin-settings', 'system-permissions']) {
    assert.ok(!keep.includes(view), view);
  }
});

test('配線: 残す画面を開いても、会員・研修の全件（fetchAllData）を取りに行かない（骨組みで覆わない）', () => {
  const guard = app.indexOf("if (userRole === 'ADMIN' && isKeepAliveView(currentView)) {\n      return;\n    }");
  assert.ok(guard > 0, '早期 return が無い');
  const fallthrough = app.indexOf("loadAppData({ includeAdminSettings: userRole === 'ADMIN', force: true }).catch(() => undefined);", guard);
  assert.ok(fallthrough > guard, '全件の読込より前で返していない');
  // 公式 LINE は研修の一覧が要るので、その分岐は早期 return より前
  const line = app.indexOf("if (userRole === 'ADMIN' && currentView === 'line-post') {");
  assert.ok(line > 0 && line < guard);
});

test('配線: 先読みは残す画面の中だけ・同時に 2 画面まで・データ管理は先読みしない', () => {
  const keep = listOf('KEEP_ALIVE_VIEWS');
  const order = listOf('PREFETCH_ORDER');
  assert.ok(order.length >= 9);
  for (const view of order) assert.ok(keep.includes(view), `${view} は残す画面でない`);
  assert.ok(!order.includes('member-delete'));
  assert.match(app, /const PREFETCH_CONCURRENCY = 2;/);
  // 研修管理（App の状態）も先読みする
  assert.match(app, /if \(!prefetchArmed \|\| !keepAliveEnabled \|\| trainingManagementLoaded \|\| !isViewAllowed\('training-manage'\)\) return;/);
  // 許可されたメニューだけ
  assert.ok(app.includes('PREFETCH_ORDER.find((view) => view !== currentView && !keptViews.includes(view) && isViewAllowed(view))'));
});

test('配線: ロールを替えたら組み立て直す・会員 split に入れない・隠した名簿は印刷 DOM を出さない', () => {
  assert.ok(app.includes('key={`${view}:${previewRoleId ?? \'\'}`}'), 'key にロール');
  assert.match(app, /useEffect\(\(\) => \{\n    setKeptViews\(\[\]\);[\s\S]{0,200}\}, \[previewRoleId, keepAliveEnabled\]\);/);
  const fn = app.slice(app.indexOf('const renderKeepAliveView = (view: View)'));
  assert.ok(fn.slice(0, 400).includes("if (import.meta.env.VITE_APP === 'member') return null;"));
  assert.ok(app.includes("const views = keepAliveEnabled && import.meta.env.VITE_APP !== 'member'"));
  const roster = read('src/components/RosterDesigner.tsx');
  assert.ok(roster.includes('{viewActive && typeof document !== \'undefined\' && createPortal('));
});

test('配線: データを自分で取る画面は、戻ったら読込の表示なしで取り直す', () => {
  const files = [
    'AnnualFeeManagement', 'OfficerManagement', 'ChangeRequestConsole', 'PaymentHistoryConsole', 'ClaimManagementConsole',
    'MailingListExport', 'RosterDesigner', 'LinePostConsole', 'DataExportConsole',
  ];
  for (const f of files) {
    const src = read(`src/components/${f}.tsx`);
    assert.ok(src.includes('useRefreshOnReturn('), `${f}: useRefreshOnReturn が無い`);
    assert.ok(src.includes('.finally(notifyLoaded)'), `${f}: 初めての読込の終わりを知らせていない`);
    assert.ok(/if \(silent\) throw e;|if \(silent\) \{\n\s*const data/.test(src), `${f}: 裏の取り直しの失敗を投げていない`);
  }
  // 年会費は未保存の変更があるときは取り直さない（入力を消さない）
  const fee = read('src/components/AnnualFeeManagement.tsx');
  assert.ok(fee.includes('if (hasUnsavedChangesRef.current) return undefined;'));
});
