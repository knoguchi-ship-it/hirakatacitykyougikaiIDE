/**
 * 2026-12-27 回帰テスト: メニューを切り替えても待たない（TRD §1.3.2・docs/341）。
 *
 * 2026-12-27 operator 指摘: 管理画面のメニューを切り替えるたびに読込の表示が出て、3〜6 秒待たされた。
 * 画面の部品が切り替えで消え、開くたびにサーバーへ取りに行っていた（データを覚えていない）。
 *
 *   1. 読み取りの action では世代が進まず、書き込みの成功で進む（R1・実行）
 *   2. 戻ったら毎回取り直す。前の取り直しから 10 秒以内で書き込みが無ければ省く（§9 C1・実行）
 *   3. API の入口 3 か所が、書き込みを走っている間数え、成功のときだけ世代を進め、失敗の時刻を残す（§9 C4・実行と配線）
 *   7. 同じ画面の取り直しは 1 本・求めが重なったら終わった後に 1 回だけ続ける（§9 C2・実行）。古い応答は捨てる（配線）
 *   8. 隠した画面は親の描き直しで描き直さない・先読みは 1 画面ずつ・書き込み中と失敗の後は止める（§9 C3〜C5・配線）
 *   9. 保存の後は読込の表示つきで一覧を取り直さない（§9 C6・配線）
 * 2026-12-27 改訂（docs/341 §9・operator 承認「実装に進んで」）で 7〜9 を足した。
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
  VIEW_REVALIDATE_MIN_INTERVAL_MS,
  beginApiAction,
  getWritesInFlight,
  waitForWritesIdle,
  msSinceLastApiFailure,
  subscribeApiActivity,
  createSerialRunner,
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

test('C1: 戻ったら毎回取り直す。前の取り直しから 10 秒以内で書き込みが無ければ省く', () => {
  const t0 = 1_000_000;
  assert.equal(shouldRevalidateOnReturn({ generation: 3, at: t0 }, { generation: 3, at: t0 + 5_000 }), false);
  assert.equal(shouldRevalidateOnReturn({ generation: 3, at: t0 }, { generation: 3, at: t0 + VIEW_REVALIDATE_MIN_INTERVAL_MS }), false);
  assert.equal(shouldRevalidateOnReturn({ generation: 3, at: t0 }, { generation: 3, at: t0 + VIEW_REVALIDATE_MIN_INTERVAL_MS + 1 }), true);
  assert.equal(shouldRevalidateOnReturn({ generation: 3, at: t0 }, { generation: 4, at: t0 + 1 }), true, '自分の書き込みの後は 10 秒以内でも取り直す');
  assert.equal(VIEW_REVALIDATE_MIN_INTERVAL_MS, 10_000);
});

test('C4: 書き込みは走っている間数え、終わるまで待てる。読み取りは数えない。失敗は時刻を残す', async () => {
  let activity = 0;
  const off = subscribeApiActivity(() => { activity += 1; });
  const endRead = beginApiAction('getClaims');
  assert.equal(getWritesInFlight(), 0);
  const endWrite = beginApiAction('savePayment');
  assert.equal(getWritesInFlight(), 1);
  let idle = false;
  const waiting = waitForWritesIdle().then(() => { idle = true; });
  await Promise.resolve();
  assert.equal(idle, false, '書き込みの最中は待つ');
  endRead(true);
  assert.equal(getDataGeneration(), 0, '読み取りでは世代は進まない');
  endWrite(true);
  endWrite(true); // 2 回呼んでも 1 回分
  await waiting;
  assert.equal(idle, true);
  assert.equal(getWritesInFlight(), 0);
  assert.equal(getDataGeneration(), 1);
  assert.equal(msSinceLastApiFailure(), Infinity);
  const endFailed = beginApiAction('approveClaim');
  endFailed(false);
  assert.equal(getDataGeneration(), 1, '失敗では世代は進まない');
  assert.equal(getWritesInFlight(), 0);
  assert.ok(msSinceLastApiFailure() < 1_000);
  assert.equal(activity, 3);
  off();
});

test('C2: 同じ画面の取り直しは 1 本。重なった求めは終わった後に 1 回だけ続ける', async () => {
  let runs = 0;
  let release: (() => void) | null = null;
  const run = createSerialRunner(async () => {
    runs += 1;
    await new Promise<void>((resolve) => { release = resolve; });
  });
  const first = run();
  const second = run();
  const third = run();
  assert.equal(first, second);
  assert.equal(second, third);
  assert.equal(runs, 1, '走っている間は 2 本目を始めない');
  release!();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(runs, 2, '終わった後に 1 回だけ続ける（3 回求めても 1 回）');
  release!();
  await first;
  assert.equal(runs, 2);
  const fourth = run();
  assert.notEqual(fourth, first, '終わった後の求めは新しく走る');
  release!();
  await fourth;
  assert.equal(runs, 3);
});

test('配線: API の入口 3 か所が、始めに数え、成功・失敗のすべての道で終わりを伝える', () => {
  const base = read('src/shared/api-base.ts');
  const callApi = base.slice(base.indexOf('export function callApi'));
  const api = read('src/services/api.ts');
  const callAction = api.slice(api.indexOf('private callAction<T>('), api.indexOf('getTrainingRosterDetail(trainingId: string) {'));
  const updStart = api.indexOf('async updateSystemSettings(');
  const upd = api.slice(updStart, api.indexOf('async getAnnualFeeAdminData(', updStart));
  for (const [name, body, begin] of [
    ['callApi', callApi, 'beginApiAction(action)'],
    ['callAction', callAction, 'beginApiAction(action)'],
    ['updateSystemSettings', upd, "beginApiAction('updateSystemSettings')"],
  ] as const) {
    assert.ok(body.includes(`const endAction = ${begin};`), `${name}: 始めに数えていない`);
    assert.ok(body.indexOf(`const endAction = ${begin};`) < body.indexOf('google.script.run'), `${name}: 呼ぶ前に数えていない`);
    assert.equal((body.match(/endAction\(true\);/g) || []).length, 1, `${name}: 成功`);
    // 失敗の道: サーバーの答え・解析の失敗・通信の失敗の 3 つ
    assert.equal((body.match(/endAction\(false\);/g) || []).length, 3, `${name}: 失敗の道で終わりを伝えていない`);
    assert.ok(!body.includes('noteActionSucceeded('), `${name}: 古い呼び方が残っている`);
  }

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

test('配線: 先読みは残す画面の中だけ・1 画面ずつ・書き込み中と失敗の後は止める・データ管理は先読みしない', () => {
  const keep = listOf('KEEP_ALIVE_VIEWS');
  const order = listOf('PREFETCH_ORDER');
  assert.ok(order.length >= 9);
  for (const view of order) assert.ok(keep.includes(view), `${view} は残す画面でない`);
  assert.ok(!order.includes('member-delete'));
  assert.match(app, /const PREFETCH_CONCURRENCY = 1;/);
  // 書き込みの最中と、失敗から 60 秒は始めない（C4）
  const pumpStart = app.indexOf('// 先読みを進める:');
  const pump = app.slice(pumpStart, app.indexOf('// docs/246 View-as-role', pumpStart));
  assert.ok(pump.includes('if (getWritesInFlight() > 0) return;'));
  assert.ok(pump.includes('if (sinceFailure < PREFETCH_PAUSE_AFTER_FAILURE_MS) {'));
  assert.ok(app.includes('useEffect(() => subscribeApiActivity(() => setPrefetchTick((t) => t + 1)), []);'));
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

test('配線: 隠した画面は親の描き直しで描き直さない（C3）・取り直しの間は表示を出す（C7）', () => {
  assert.ok(app.includes('const keptViewFramePropsEqual = (prev: KeptViewFrameProps, next: KeptViewFrameProps): boolean =>\n  !prev.active && !next.active && prev.view === next.view;'));
  assert.ok(app.includes('const KeptViewFrame = React.memo(KeptViewFrameInner, keptViewFramePropsEqual);'));
  assert.ok(app.includes("keptViewRefreshStates[currentView] === 'refreshing'"));
  assert.ok(app.includes('最新の内容に更新しています…'));
});

test('配線: 保存の後は読込の表示つきで一覧を取り直さない（C6）', () => {
  const cr = read('src/components/ChangeRequestConsole.tsx');
  assert.ok(!cr.includes('await load();'), '変更申請: 承認・却下の後に一覧の取り直しを待っている');
  assert.ok(cr.includes("{ ...r, status: 'APPROVED' }") && cr.includes("{ ...r, status: 'REJECTED' }"), '変更申請: 先に状態を直していない（再押下できる）');
  const pay = read('src/components/PaymentHistoryConsole.tsx');
  assert.ok(!pay.includes('await load();') && pay.includes('onDeleted={() => void refreshSilently()}'));
  const line = read('src/components/LinePostConsole.tsx');
  assert.ok(!line.includes('await loadList();'));
  assert.ok(line.includes('setItems((prev) => prev.filter((item) => item.id !== id));'), 'LINE: 消した行をすぐ外していない');
  // 一括メールは初めの読込の終わりを知らせる（知らせないと先読みが 20 秒止まった・ステージング実測）
  const bulk = read('src/components/BulkMailSender.tsx');
  assert.ok(bulk.includes('.finally(notifyLoaded);'));
  const off = read('src/components/OfficerManagement.tsx');
  assert.ok(off.includes('onRefresh={refreshAfterWrite}') && !off.includes('onRefresh={load}'));
  const fee = read('src/components/AnnualFeeManagement.tsx');
  assert.ok(fee.includes('await load(selectedYear, { silent: true })'), '年会費: 保存の後に読込の表示を出している');
});

test('配線: データを自分で取る画面は、戻ったら読込の表示なしで取り直す・古い応答は捨てる（C2）', () => {
  const files = [
    'AnnualFeeManagement', 'OfficerManagement', 'ChangeRequestConsole', 'PaymentHistoryConsole', 'ClaimManagementConsole',
    'MailingListExport', 'RosterDesigner', 'LinePostConsole', 'DataExportConsole',
  ];
  for (const f of files) {
    const src = read(`src/components/${f}.tsx`);
    assert.ok(src.includes('useRefreshOnReturn('), `${f}: useRefreshOnReturn が無い`);
    assert.ok(src.includes('.finally(notifyLoaded)'), `${f}: 初めての読込の終わりを知らせていない`);
    assert.ok(/if \(silent\) throw e;|if \(silent\) \{\n\s*const data/.test(src), `${f}: 裏の取り直しの失敗を投げていない`);
    assert.ok(src.includes('const isLatest = beginRequest();'), `${f}: 読み込みの番号を取っていない`);
    assert.ok(src.includes('if (!isLatest()) return;'), `${f}: 古い応答を捨てていない`);
  }
  // 年会費は未保存の変更があるときは取り直さない（入力を消さない）
  const fee = read('src/components/AnnualFeeManagement.tsx');
  assert.ok(fee.includes('if (hasUnsavedChangesRef.current) return undefined;'));
});
