/**
 * 2026-11-29 公開ポータルの埋め込み（docs/332 §14・TRD §1.3.1・データ・IF §5.7）。
 *   doGet（公開 split だけ）は完成品 publicSettings・publicTrainings を「読むだけ」で window.__PUBLIC_BOOT__ に入れる。
 *   DB・Drive に触れない・作り直さない。受付中かは出すときの時刻で判定する。
 *   表示の後の refreshPublicBoot（読み取りのみ）は研修を毎回正本から読み、変わったときだけ書く。設定は規則のときだけ作り直す。
 *   研修一覧のサムネイルは getPublicTrainingThumbnails 1 回でまとめる（docs/338 J4）。
 * 実ソースから関数を切り出して実行する（ミラー禁止・AGENTS L3.1）。偽物は本物と同じ制限（プロパティ 1 値 9 KB・キャッシュ 1 値 100 KB）。
 * GAS のスクリプトのタイムゾーンは America/New_York。日付の区切りのずれを再現するため TZ を合わせる。
 */
process.env.TZ = 'America/New_York';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readGasSource } from './lib/gas-source.mjs';
// extractDriveFileId_ は gas-src では仮の関数で、build が src/shared/driveFile.mjs から差し込む（docs/337 §3.5）。検査も同じ実物を使う
import { serializeDriveFileForGas } from '../src/shared/driveFile.mjs';
import * as rules from '../src/shared/trainingRules.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const gas = readGasSource();
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function extractFunction(name: string): string {
  const start = gas.indexOf(`\nfunction ${name}(`) + 1;
  assert.ok(start > 0, `${name} が見つからない`);
  const end = gas.indexOf('\n}\n', start);
  return gas.slice(start, end + 2);
}
function extractVar(name: string): string {
  const start = gas.indexOf(`\nvar ${name} =`) + 1;
  assert.ok(start > 0, `var ${name} が見つからない`);
  return gas.slice(start, gas.indexOf('\n', start));
}

// ── 偽物 ───────────────────────────────────────────────
function fakeProps() {
  const store = new Map<string, string>();
  const counts = { getProperties: 0, setProperty: 0, setProperties: 0 };
  return {
    store, counts,
    getProperties: () => { counts.getProperties += 1; return Object.fromEntries(store); },
    getProperty: (k: string) => (store.has(k) ? store.get(k)! : null),
    setProperty: (k: string, v: string) => {
      counts.setProperty += 1;
      if (Buffer.byteLength(String(v), 'utf8') > 9 * 1024) throw new Error('値が大きすぎます');
      store.set(k, String(v));
    },
    setProperties: (obj: Record<string, string>) => {
      counts.setProperties += 1;
      for (const [k, v] of Object.entries(obj)) {
        if (Buffer.byteLength(String(v), 'utf8') > 9 * 1024) throw new Error('値が大きすぎます');
        store.set(k, String(v));
      }
    },
    deleteProperty: (k: string) => { store.delete(k); },
  };
}
function fakeCache() {
  const store = new Map<string, string>();
  return {
    store,
    get: (k: string) => (store.has(k) ? store.get(k)! : null),
    put: (k: string, v: string) => {
      if (Buffer.byteLength(String(v), 'utf8') > 100 * 1024) throw new Error('Argument too large: value');
      store.set(k, String(v));
    },
  };
}
type Blob = { bytes: Buffer; getBytes: () => number[]; getDataAsString: () => string };
const newBlob = (data: string | number[] | Buffer): Blob => {
  const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data as number[]);
  return { bytes, getBytes: () => Array.from(bytes), getDataAsString: () => bytes.toString('utf8') };
};
const jstParts = (d: Date) => {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const o: Record<string, string> = {};
  for (const p of f.formatToParts(d)) o[p.type] = p.value;
  return o;
};
const Utilities = {
  newBlob: (d: string | number[]) => newBlob(d),
  gzip: (b: Blob) => newBlob(zlib.gzipSync(b.bytes)),
  ungzip: (b: Blob) => newBlob(zlib.gunzipSync(b.bytes)),
  base64Encode: (bytes: number[]) => Buffer.from(bytes).toString('base64'),
  base64Decode: (s: string) => Array.from(Buffer.from(s, 'base64')),
  DigestAlgorithm: { SHA_256: 'SHA_256' },
  Charset: { UTF_8: 'UTF_8' },
  // 本物と同じく符号つきの byte（-128〜127）の配列を返す
  computeDigest: (_alg: string, text: string) => Array.from(crypto.createHash('sha256').update(String(text), 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b)),
  formatDate: (d: Date, tz: string, fmt: string) => {
    assert.equal(tz, 'Asia/Tokyo');
    const p = jstParts(d);
    if (fmt === 'yyyy-MM-dd HH:mm') return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
    if (fmt === 'HH:mm') return `${p.hour}:${p.minute}`;
    throw new Error('未対応の書式 ' + fmt);
  },
};

const jst = (s: string) => new Date(s + '+09:00').getTime();
const thumbUrl = (n: number) => `https://drive.google.com/file/d/THUMB${String(n).padStart(20, '0')}/view`;

type Row = Record<string, unknown>;
function trainingRow(over: Row = {}): Row {
  return {
    '研修ID': 'T1', '研修名': '研修A', '開催日': new Date(jst('2026-12-20T14:00:00')), '開催終了時刻': '16:00',
    '定員': 30, '申込者数': 3, '開催場所': '市民会館', '研修概要': '概要', '研修内容': '内容', '費用JSON': '[]',
    '申込開始日': new Date(jst('2026-12-01T00:00:00')), '申込締切日': new Date(jst('2026-12-15T00:00:00')),
    '講師': '講師A', '案内状URL': 'https://drive.google.com/file/d/PDF00000000000000000000001/view', '案内状サムネイルURL': thumbUrl(1),
    '申込URL': '', '主催者': '協議会', '項目設定JSON': JSON.stringify({ fieldConfig: {}, inquiryPerson: '担当', inquiryContactType: 'PHONE', inquiryContactValue: '000' }),
    '研修状態コード': 'PUBLISHED', '削除フラグ': false,
    ...over,
  };
}

const SNAP_VARS = ['SNAPSHOT_FORMAT_', 'SNAPSHOT_PREFIX_', 'SNAPSHOT_STALE_PREFIX_', 'SNAPSHOT_CHUNK_BYTES_', 'SNAPSHOT_TOTAL_LIMIT_BYTES_',
  'SNAPSHOT_MAX_AGE_PUBLIC_SETTINGS_MS_', 'PUBLIC_BOOT_FORMAT_', 'PUBLIC_THUMBNAIL_BATCH_MAX_COUNT_', 'PUBLIC_THUMBNAIL_BATCH_MAX_CHARS_'];
const FNS = ['utf8ByteLength_', 'encodeSnapshotPayload_', 'decodeSnapshotPayload_', 'writeSnapshot_', 'readSnapshot_', 'markSnapshotStale_',
  'snapshotNeedsRebuild_', 'refreshSnapshotIfNeeded_', 'embedJsonScriptTag_', 'perfLog_', 'sanitizePerfMs_',
  'toBoolean_', 'formatDateForApi_', 'formatTimeOnly_', 'resolveTrainingAsksMemberNumber_', 'normalizeTrainingLifecycleStatus_',
  'hasTrainingDateValue_', 'computeTrainingAvailability_',
  'publicTrainingFromRow_', 'publicTrainingRuleFromRow_', 'getPublicTrainings_', 'buildPublicTrainingCandidates_', 'selectOpenPublicTrainings_',
  'publicTrainingsVersion_', 'sanitizePublicBootVersion_', 'buildPublicBootPayload_', 'buildPublicBootRefresh_', 'syncPublicTrainingsSnapshot_',
  'makePdfSvgPlaceholder_', 'readStoredThumbnailDataUrl_', 'getPublicTrainingThumbnails_'];

type Deps = {
  props: ReturnType<typeof fakeProps>;
  cache: ReturnType<typeof fakeCache>;
  clock: { t: number };
  dbModifiedMs: number | null;
  rows: Row[];
  settingsData: Record<string, unknown>;
  calls: string[];
  logs: string[];
  driveFail?: Set<string>;
};

function harness(over: Partial<Deps> = {}) {
  const deps: Deps = {
    props: fakeProps(),
    cache: fakeCache(),
    clock: { t: jst('2026-12-05T10:00:00') },
    dbModifiedMs: jst('2026-12-05T09:00:00'),
    rows: [trainingRow()],
    settingsData: { heroTitle: '見出し', trainingMenuEnabled: true, regulations: [], masters: {} },
    calls: [],
    logs: [],
    ...over,
  };
  const RealDate = Date;
  function FakeDate(this: unknown, ...a: unknown[]) { return a.length ? new (RealDate as any)(...a) : new RealDate(deps.clock.t); }
  (FakeDate as any).now = () => deps.clock.t;
  (FakeDate as any).UTC = RealDate.UTC;
  const f = new Function('deps', `
    var PropertiesService = { getScriptProperties: function() { return deps.props; } };
    var CacheService = { getScriptCache: function() { return deps.cache; } };
    var Utilities = deps.Utilities;
    var LockService = { getScriptLock: function() { return { tryLock: function() { return true; }, releaseLock: function() {} }; } };
    var console = { warn: function() {}, log: function(m) { deps.logs.push(String(m)); } };
    var Logger = { log: function() {} };
    var Date = deps.Date;
    var APP_SECURITY_BOUNDARY = 'public';
    var DB_SPREADSHEET_ID_FIXED = 'DB';
    var SpreadsheetApp = { openById: function(id) { deps.calls.push('openDb'); return { getId: function() { return id; }, getSheetByName: function(n) { return { name: n }; } }; } };
    var DriveApp = { getFileById: function(id) {
      deps.calls.push('drive:' + id);
      if (deps.driveFail && deps.driveFail.has(id)) throw new Error('読めない');
      return { getName: function() { return 'thumb.png'; }, getBlob: function() { return { getContentType: function() { return 'image/png'; }, getBytes: function() { return [1, 2, 3]; } }; } };
    } };
    function getOrCreateDatabase_() { deps.calls.push('openDb'); return { getId: function() { return 'DB'; } }; }
    function getDbLastModifiedMs_() { deps.calls.push('dbModified'); return deps.dbModifiedMs; }
    function getRowsAsObjects_(db, name) { deps.calls.push('rows:' + name); return deps.rows.map(function(r) { return Object.assign({}, r); }); }
    function getRowsAsObjectsFromSheet_(sheet) { deps.calls.push('rows:' + sheet.name); return deps.rows.map(function(r) { return Object.assign({}, r); }); }
    function buildPublicPortalSettingsData_(db) { deps.calls.push('build:settings'); return JSON.parse(JSON.stringify(deps.settingsData)); }
    function getOrBuildSnapshot_() { deps.calls.push('getOrBuild'); throw new Error('作り直しを呼んだ'); }
    var toJstYmd_ = deps.rules.toJstYmd;
    var jstDayStartMs_ = deps.rules.jstDayStartMs;
    var jstDayEndMs_ = deps.rules.jstDayEndMs;
    ${SNAP_VARS.map(extractVar).join('\n')}
    ${serializeDriveFileForGas()}
    ${FNS.map(extractFunction).join('\n')}
    return { write: writeSnapshot_, read: readSnapshot_, boot: buildPublicBootPayload_, tag: embedJsonScriptTag_,
      refresh: buildPublicBootRefresh_, candidates: buildPublicTrainingCandidates_, select: selectOpenPublicTrainings_,
      api: getPublicTrainings_, version: publicTrainingsVersion_, sanitizeVersion: sanitizePublicBootVersion_,
      thumbs: getPublicTrainingThumbnails_, perf: perfLog_, ms: sanitizePerfMs_ };
  `);
  const g = f(Object.assign(deps, { Utilities, Date: FakeDate, rules }));
  return { g, deps };
}

/** 今の rows と時刻から完成品を 2 つ置く（前の訪問者の取り直しで作られた状態） */
function seed(h: ReturnType<typeof harness>, names: string[] = ['publicSettings', 'publicTrainings']) {
  if (names.includes('publicSettings')) {
    assert.ok(h.g.write('publicSettings', h.deps.settingsData, { dbModifiedAtMs: h.deps.dbModifiedMs ?? -1, buildStartedAtMs: h.deps.clock.t }));
  }
  if (names.includes('publicTrainings')) {
    const cands = h.g.candidates(h.deps.rows.map((r) => ({ ...r })), new Date(h.deps.clock.t));
    assert.ok(h.g.write('publicTrainings', cands, { dbModifiedAtMs: -1, buildStartedAtMs: h.deps.clock.t }));
  }
  h.deps.calls.length = 0;
}
const genOf = (h: ReturnType<typeof harness>, name: string) => JSON.parse(h.deps.props.store.get('SNAP:' + name)!).gen;
const apiTrainings = (h: ReturnType<typeof harness>) => JSON.parse(h.g.api()).data;

// ── doGet の埋め込み ─────────────────────────────────────
test('埋め込み: 完成品が 2 つあれば、設定・受付中の研修・2 つの版・作った時刻を入れる', () => {
  const h = harness();
  seed(h);
  const report: Record<string, unknown> = {};
  const boot = h.g.boot(report);
  assert.equal(boot.v, 1);
  assert.deepEqual(boot.settings, h.deps.settingsData);
  assert.equal(boot.trainings.length, 1);
  assert.equal(boot.trainings[0].id, 'T1');
  assert.equal(boot.settingsVersion, genOf(h, 'publicSettings'));
  assert.equal(typeof boot.trainingsVersion, 'string');
  assert.equal(boot.trainingsVersion.length, 16);
  assert.equal(boot.builtAtMs, h.deps.clock.t);
  assert.equal(report.reason, 'embedded');
  assert.equal(report.trainings, 1);
});

test('埋め込み: 完成品が無い・片方だけ・壊れている → 何も埋め込まない（理由 no-snapshot・今の経路）', () => {
  const none = harness();
  const r1: Record<string, unknown> = {};
  assert.equal(none.g.boot(r1), null);
  assert.equal(r1.reason, 'no-snapshot');
  const onlySettings = harness();
  seed(onlySettings, ['publicSettings']);
  assert.equal(onlySettings.g.boot({}), null);
  const broken = harness();
  seed(broken);
  for (const k of broken.deps.props.store.keys()) if (k.startsWith('SNAP:publicTrainings:')) broken.deps.props.store.set(k, '壊れた値');
  assert.equal(broken.g.boot({}), null);
});

// ── 最初の一歩（2026-12-01・docs/332 §14.12）────────────────────
// 完成品が無い状態から、今までの経路（getPublicPortalSettings・getPublicTrainings）の後に埋め込みが始まること。
// 以前は publicTrainings を取り直しの中だけで作り、取り直しは埋め込みがあるときしか呼ばれないので、永久に始まらなかった。
test('最初の一歩: 完成品が無くても、今までの経路の getPublicTrainings の後は doGet が埋め込む', () => {
  const h = harness();
  seed(h, ['publicSettings']); // 設定の完成品は getPublicPortalSettings が置く（TRD §3.2.1）
  assert.equal(h.g.boot({}), null, '前提: 研修の完成品が無ければ埋め込まない');
  const resp = apiTrainings(h);
  const report: Record<string, unknown> = {};
  const boot = h.g.boot(report);
  assert.ok(boot, 'getPublicTrainings の後は埋め込む');
  assert.equal(report.reason, 'embedded');
  assert.deepEqual(boot.trainings, resp, '埋め込みの一覧は API の応答と同じ');
});

test('最初の一歩: getPublicTrainings は中身が同じなら完成品を書き直さない', () => {
  const h = harness();
  apiTrainings(h);
  const gen = genOf(h, 'publicTrainings');
  const writes = h.deps.props.counts.setProperties;
  apiTrainings(h);
  assert.equal(h.deps.props.counts.setProperties, writes, '同じ中身で書いた');
  assert.equal(genOf(h, 'publicTrainings'), gen);
  h.deps.rows.push(trainingRow({ '研修ID': 'T2' }));
  apiTrainings(h);
  assert.notEqual(genOf(h, 'publicTrainings'), gen, '研修が増えたら書き直す');
});

test('最初の一歩: 完成品を書けなくても getPublicTrainings の応答は変わらない', () => {
  const ok = harness();
  const expected = apiTrainings(ok);
  const h = harness();
  h.deps.props.setProperties = () => { throw new Error('書けない'); };
  h.deps.props.setProperty = () => { throw new Error('書けない'); };
  assert.deepEqual(apiTrainings(h), expected);
  assert.equal(JSON.parse(h.g.api()).success, true);
});

test('配線: 研修の完成品を比べて書く処理は 1 つ。取り直しと公開 split の getPublicTrainings だけが呼ぶ', () => {
  const api = extractFunction('getPublicTrainings_');
  assert.match(api, /if \(APP_SECURITY_BOUNDARY === 'public'\)[\s\S]*?syncPublicTrainingsSnapshot_\(/, '公開 split だけで置く');
  assert.match(extractFunction('buildPublicBootRefresh_'), /syncPublicTrainingsSnapshot_\(/);
  assert.equal(gas.split("writeSnapshot_('publicTrainings'").length - 1, 1, 'publicTrainings を書く所は 1 か所');
  assert.match(extractFunction('syncPublicTrainingsSnapshot_'), /writeSnapshot_\('publicTrainings'/);
});

test('止めるスイッチ: PUBLIC_BOOT_DISABLED=true なら埋め込まず、プロパティ以外に触れない（理由 disabled）', () => {
  const h = harness();
  seed(h);
  h.deps.props.setProperty('PUBLIC_BOOT_DISABLED', 'true');
  h.deps.props.counts.getProperties = 0;
  const report: Record<string, unknown> = {};
  assert.equal(h.g.boot(report), null);
  assert.equal(report.reason, 'disabled');
  assert.equal(h.deps.props.counts.getProperties, 1, 'プロパティは 1 回だけ読む');
  assert.deepEqual(h.deps.calls, []);
  h.deps.props.deleteProperty('PUBLIC_BOOT_DISABLED');
  assert.ok(h.g.boot({}), '値を消せば戻る');
});

test('埋め込み: doGet の組み立ては DB・Drive に触れず、作り直さず、プロパティは 1 回だけ読む', () => {
  const h = harness();
  seed(h);
  h.deps.props.counts.getProperties = 0;
  const setsBefore = h.deps.props.counts.setProperty + h.deps.props.counts.setProperties;
  assert.ok(h.g.boot({}));
  assert.deepEqual(h.deps.calls, [], `DB・Drive・作り直しを呼んだ: ${h.deps.calls.join(', ')}`);
  assert.equal(h.deps.props.counts.getProperties, 1);
  assert.equal(h.deps.props.counts.setProperty + h.deps.props.counts.setProperties, setsBefore, 'doGet で書かない');
});

test('埋め込み: 例外が起きても doGet を止めず null（理由 error）', () => {
  const h = harness();
  seed(h);
  h.deps.props.getProperties = () => { throw new Error('プロパティを読めない'); };
  const report: Record<string, unknown> = {};
  assert.equal(h.g.boot(report), null);
  assert.equal(report.reason, 'error');
});

test('埋め込み: </script>・U+2028・U+2029 で HTML と JS を壊させない（管理と同じ 1 つの関数・名前は呼ぶ側が渡す）', () => {
  const h = harness();
  const ls = String.fromCharCode(0x2028);
  const ps = String.fromCharCode(0x2029);
  const note = '</script><script>alert(1)</script>' + ls + ps;
  const tag = h.g.tag('__PUBLIC_BOOT__', { v: 1, note });
  assert.ok(tag.startsWith('<script>window.__PUBLIC_BOOT__='));
  assert.ok(tag.endsWith(';</script>'));
  const inner = tag.slice('<script>'.length, -'</script>'.length);
  assert.ok(!inner.includes('<'), '中に < を残さない');
  assert.ok(!inner.includes(ls) && !inner.includes(ps));
  const win: Record<string, unknown> = {};
  new Function('window', inner)(win);
  assert.equal((win.__PUBLIC_BOOT__ as { note: string }).note, note);
  assert.match(extractFunction('adminBootScriptTag_'), /embedJsonScriptTag_\('__ADMIN_BOOT__', payload\)/, '管理も同じ関数を通す');
});

// ── 研修の絞り込み（出すときの時刻で） ─────────────────────────
test('研修: 申込開始日の当日 0:00（日本時間）から出す。完成品を作ったのが前日でも、出すときの時刻で判定する', () => {
  const h = harness({ clock: { t: jst('2026-11-30T12:00:00') }, rows: [trainingRow()] }); // 申込開始日 12-01
  seed(h);
  h.deps.clock.t = jst('2026-11-30T23:59:59');
  assert.equal(h.g.boot({}).trainings.length, 0, '前日はまだ出さない');
  h.deps.clock.t = jst('2026-12-01T00:00:00');
  const b = h.g.boot({});
  assert.equal(b.trainings.length, 1, '当日 0:00 に出す（完成品は作り直していない）');
  assert.deepEqual(h.deps.calls, []);
});

test('研修: 締切日の 23:59 まで出し、翌日 0:00 には出さない（日をまたいでも出すときの時刻で）', () => {
  const h = harness({ clock: { t: jst('2026-12-05T10:00:00') } }); // 締切 12-15
  seed(h);
  h.deps.clock.t = jst('2026-12-15T23:59:59');
  assert.equal(h.g.boot({}).trainings.length, 1);
  h.deps.clock.t = jst('2026-12-16T00:00:00');
  assert.equal(h.g.boot({}).trainings.length, 0);
});

test('研修: 開催日の翌日・下書き・中止・削除・定員到達・日付を確かめられない → 出さない', () => {
  const rows = [
    trainingRow({ '研修ID': 'OPEN' }),
    trainingRow({ '研修ID': 'PAST', '開催日': new Date(jst('2026-12-04T10:00:00')), '申込締切日': '' }),
    trainingRow({ '研修ID': 'DRAFT', '研修状態コード': 'DRAFT' }),
    trainingRow({ '研修ID': 'CANCEL', '研修状態コード': 'CANCELLED' }),
    trainingRow({ '研修ID': 'DEL', '削除フラグ': true }),
    trainingRow({ '研修ID': 'FULL', '定員': 3, '申込者数': 3 }),
    trainingRow({ '研修ID': 'BADDATE', '申込締切日': '締切は追って' }),
  ];
  const h = harness({ rows });
  seed(h);
  assert.deepEqual(h.g.boot({}).trainings.map((t: { id: string }) => t.id), ['OPEN']);
  assert.deepEqual(apiTrainings(h).map((t: { id: string }) => t.id), ['OPEN'], 'API と同じ集合');
});

test('研修: 埋め込みの 1 件は getPublicTrainings の 1 件と同じ（申込者数・状態・項目設定 JSON の生の値は無い・無効の欄は空）', () => {
  const rows = [
    trainingRow({ '研修ID': 'A' }),
    trainingRow({ '研修ID': 'B', '項目設定JSON': JSON.stringify({ fieldConfig: { instructor: false, guidePdfUrl: false, description: false }, secret: 'x' }) }),
  ];
  const h = harness({ rows });
  seed(h);
  const embedded = h.g.boot({}).trainings;
  const api = apiTrainings(h);
  assert.deepEqual(embedded, api);
  for (const t of embedded) {
    assert.deepEqual(Object.keys(t).sort(), Object.keys(api[0]).sort());
    for (const k of ['申込者数', '研修状態コード', '項目設定JSON', 'applicants', 'lifecycleStatus']) assert.ok(!(k in t), `${k} を出している`);
  }
  const b = embedded.find((t: { id: string }) => t.id === 'B');
  assert.equal(b.instructor, '');
  assert.equal(b.thumbnailUrl, '');
  assert.equal(b.content, '');
  assert.ok(!String(b.fieldConfig).includes('secret'), '項目設定 JSON の生の値を出さない');
});

test('研修: 版は出すものだけで決まり、同じ一覧なら同じ版・違えば違う版', () => {
  const h = harness();
  const a = [{ id: 'X', name: '1' }];
  assert.equal(h.g.version(a), h.g.version([{ id: 'X', name: '1' }]));
  assert.notEqual(h.g.version(a), h.g.version([{ id: 'X', name: '2' }]));
  assert.notEqual(h.g.version([]), h.g.version(a));
});

// ── 表示の後の取り直し（refreshPublicBoot） ─────────────────────
test('取り直し: 版が同じなら中身を送らない。研修が変わっていなければ書かない。設定は新しければ作り直さない', () => {
  const h = harness();
  seed(h);
  const boot = h.g.boot({});
  const trGen = genOf(h, 'publicTrainings');
  const writes = h.deps.props.counts.setProperties;
  const report: Record<string, unknown> = {};
  const r = h.g.refresh(boot.settingsVersion, boot.trainingsVersion, report);
  assert.equal(r.settings, null);
  assert.equal(r.trainings, null);
  assert.equal(r.settingsVersion, boot.settingsVersion);
  assert.equal(r.trainingsVersion, boot.trainingsVersion);
  assert.equal(h.deps.calls.filter((c) => c === 'rows:T_研修').length, 1, '研修は毎回正本を 1 回読む');
  assert.ok(!h.deps.calls.includes('build:settings'), '新しい設定は作り直さない');
  assert.equal(genOf(h, 'publicTrainings'), trGen, '変わっていなければ書かない');
  assert.equal(h.deps.props.counts.setProperties, writes);
  assert.equal(report.trainingsChanged, false);
  assert.equal(report.settingsRebuilt, false);
});

test('取り直し: 画面の版が違えば今の中身を返す（作り直しは規則のときだけ）', () => {
  const h = harness();
  seed(h);
  const r = h.g.refresh('old', 'old', {});
  assert.deepEqual(r.settings, h.deps.settingsData);
  assert.equal(r.trainings.length, 1);
  assert.ok(!h.deps.calls.includes('build:settings'));
});

test('取り直し: 研修が変わったら（申込者数・新しい研修）完成品を書き直し、新しい版で返す', () => {
  const h = harness();
  seed(h);
  const boot = h.g.boot({});
  const trGen = genOf(h, 'publicTrainings');
  h.deps.rows = [trainingRow({ '申込者数': 4 }), trainingRow({ '研修ID': 'T2', '研修名': '新しい研修' })];
  const report: Record<string, unknown> = {};
  const r = h.g.refresh(boot.settingsVersion, boot.trainingsVersion, report);
  assert.notEqual(genOf(h, 'publicTrainings'), trGen, '書き直した');
  assert.equal(report.trainingsChanged, true);
  assert.notEqual(r.trainingsVersion, boot.trainingsVersion);
  assert.deepEqual(r.trainings.map((t: { id: string }) => t.id), ['T1', 'T2']);
  h.deps.clock.t += 1000;
  assert.deepEqual(h.g.boot({}).trainings.map((t: { id: string }) => t.id), ['T1', 'T2'], '次の訪問者には新しい一覧を埋め込む');
});

test('取り直し: 設定は「無い・古い印・DB の最終更新日時が新しい・確かめられない・10 分超」のときだけ作り直す', () => {
  const missing = harness();
  seed(missing, ['publicTrainings']);
  missing.g.refresh('', '', {});
  assert.ok(missing.deps.calls.includes('build:settings'), '無ければ作る');
  assert.ok(missing.g.read('publicSettings', missing.deps.props.getProperties()), '作ったものを置く');

  const newerDb = harness();
  seed(newerDb);
  newerDb.deps.clock.t += 5000;
  newerDb.deps.dbModifiedMs = newerDb.deps.clock.t;
  const v0 = genOf(newerDb, 'publicSettings');
  const r = newerDb.g.refresh(v0, '', {});
  assert.ok(newerDb.deps.calls.includes('build:settings'));
  assert.notEqual(r.settingsVersion, v0);
  assert.ok(r.settings, '新しい版を返す');

  const unknownDb = harness();
  seed(unknownDb);
  unknownDb.deps.dbModifiedMs = null;
  unknownDb.g.refresh('', '', {});
  assert.ok(unknownDb.deps.calls.includes('build:settings'), '確かめられなければ作り直す');

  const old = harness();
  seed(old);
  old.deps.clock.t += 10 * 60 * 1000;
  old.g.refresh('', '', {});
  assert.ok(old.deps.calls.includes('build:settings'), '10 分超');

  const fresh = harness();
  seed(fresh);
  fresh.deps.clock.t += 9 * 60 * 1000;
  fresh.g.refresh('', '', {});
  assert.ok(!fresh.deps.calls.includes('build:settings'), '9 分なら作り直さない');
});

test('取り直し: 版の入力は 64 字以内の英数と : - だけ（それ以外は「知らない版」として扱う）', () => {
  const h = harness();
  assert.equal(h.g.sanitizeVersion('1789000000123:abc-DEF'), '1789000000123:abc-DEF');
  for (const bad of ['a'.repeat(65), 'a b', '<x>', 'ab;cd', 123, null, undefined, {}, ['x']]) {
    assert.equal(h.g.sanitizeVersion(bad), '', JSON.stringify(bad));
  }
});

test('配線: refreshPublicBoot は版と計時だけを読み、作り直しの指定を受けない（読み取りのみ・公開の action）', () => {
  const i = gas.indexOf("if (action === 'refreshPublicBoot') {");
  assert.ok(i > 0, 'action の処理が無い');
  const handler = gas.slice(i, gas.indexOf('\n    }\n', i));
  const fields = [...new Set([...handler.matchAll(/parsedPayload\.([A-Za-z0-9_]+)/g)].map((m) => m[1]))].sort();
  assert.deepEqual(fields, ['knownSettingsVersion', 'knownTrainingsVersion', 'renderedMs']);
  assert.match(handler, /sanitizePublicBootVersion_\(parsedPayload\.knownSettingsVersion\)/);
  assert.match(handler, /sanitizePublicBootVersion_\(parsedPayload\.knownTrainingsVersion\)/);
  assert.match(handler, /sanitizePerfMs_\(parsedPayload\.renderedMs\)/);
  assert.match(handler, /perfLog_\([^;]*'public\.refresh'/);
  assert.match(gas, /var PUBLIC_ALLOWED_ACTIONS = \{[^}]*refreshPublicBoot: true/);
  assert.match(gas, /var PUBLIC_ALLOWED_ACTIONS = \{[^}]*getPublicTrainingThumbnails: true/);
  const utils = read('scripts/gas-boundary-utils.mjs');
  assert.match(utils, /PUBLIC_ALLOWED_ACTIONS_LIST = \[[^\]]*'refreshPublicBoot'/);
  assert.match(utils, /PUBLIC_ALLOWED_ACTIONS_LIST = \[[^\]]*'getPublicTrainingThumbnails'/);
});

// ── 設定の表示の読み・組み立ては 1 つ ─────────────────────────
test('配線: 設定の組み立ては buildPublicPortalSettingsData_ の 1 つ（規程は listRegulations_(db, true)・マスタは許可した表）。表示の読みは完成品', () => {
  const build = extractFunction('buildPublicPortalSettingsData_');
  assert.match(build, /listRegulations_\(db, true\)/);
  assert.match(build, /masterOptionsForClient_\(db, 'PUBLIC'\)/);
  assert.match(extractFunction('getPublicPortalSettings_'), /buildPublicPortalSettingsData_\(/);
  assert.match(extractFunction('buildPublicBootRefresh_'), /buildPublicPortalSettingsData_\(db\)/);
  const display = extractFunction('getPublicPortalSettingsForDisplay_');
  assert.match(display, /getOrBuildSnapshot_\('publicSettings', SNAPSHOT_MAX_AGE_PUBLIC_SETTINGS_MS_/);
  assert.ok(!display.includes('getOrBuildCachedText_'), '期限で消えるキャッシュから完成品へ');
});

// ── サムネイル（docs/338 J4） ───────────────────────────────
test('サムネイル: 研修 5 件の一覧でも T_研修 は 1 回だけ読み、受付中・案内状が有効なものだけを URL ごとに返す', () => {
  const rows = [1, 2, 3, 4, 5].map((n) => trainingRow({ '研修ID': 'T' + n, '案内状サムネイルURL': thumbUrl(n) }));
  rows.push(trainingRow({ '研修ID': 'CLOSED', '研修状態コード': 'DRAFT', '案内状サムネイルURL': thumbUrl(6) }));
  rows.push(trainingRow({ '研修ID': 'DEL', '削除フラグ': true, '案内状サムネイルURL': thumbUrl(7) }));
  rows.push(trainingRow({ '研修ID': 'OFF', '案内状サムネイルURL': thumbUrl(8), '項目設定JSON': JSON.stringify({ fieldConfig: { guidePdfUrl: false } }) }));
  rows.push(trainingRow({ '研修ID': 'NONE', '案内状サムネイルURL': '' }));
  const h = harness({ rows });
  const r = h.g.thumbs();
  assert.equal(h.deps.calls.filter((c) => c === 'rows:T_研修').length, 1, 'T_研修 は 1 回');
  assert.deepEqual(Object.keys(r.thumbnails).sort(), [1, 2, 3, 4, 5].map(thumbUrl).sort());
  for (const v of Object.values(r.thumbnails)) assert.equal(v, 'data:image/png;base64,AQID');
  assert.equal(h.deps.calls.filter((c) => c.startsWith('drive:')).length, 5);
  h.deps.calls.length = 0;
  h.g.thumbs();
  assert.equal(h.deps.calls.filter((c) => c.startsWith('drive:')).length, 0, '2 回目はキャッシュ（getFileThumbnail と同じキー）');
});

test('サムネイル: 読めないものはプレースホルダ。上限（20 枚）を超えた分は入れない', () => {
  const rows = Array.from({ length: 22 }, (_, i) => trainingRow({ '研修ID': 'T' + i, '案内状サムネイルURL': thumbUrl(i) }));
  const failId = 'THUMB' + String(0).padStart(20, '0');
  const h = harness({ rows, driveFail: new Set([failId]) });
  const r = h.g.thumbs();
  assert.equal(Object.keys(r.thumbnails).length, 20);
  assert.ok(String(r.thumbnails[thumbUrl(0)]).startsWith('data:image/svg+xml;base64,'), '読めなければプレースホルダ');
});

test('サムネイル: 画面は一覧を開いたとき 1 回だけまとめて取り、研修の件数分の API を呼ばない', async () => {
  const { createThumbnailBatchLoader } = await import('../src/public-portal/thumbnailBatch.ts');
  const calls: string[] = [];
  const urls = [1, 2, 3, 4, 5].map(thumbUrl);
  const loader = createThumbnailBatchLoader(
    async () => { calls.push('batch'); return { thumbnails: Object.fromEntries(urls.map((u) => [u, 'data:' + u])) }; },
    async (u: string) => { calls.push('single:' + u); return 'single:' + u; },
  );
  const got = await Promise.all(urls.map((u) => loader(u)));
  assert.deepEqual(got, urls.map((u) => 'data:' + u));
  assert.deepEqual(calls, ['batch'], `研修 5 件で呼んだ API: ${calls.join(', ')}`);
  // 後から増えた研修（取り直しで差し替わった一覧）の分だけ 1 枚ずつ
  assert.equal(await loader(thumbUrl(9)), 'single:' + thumbUrl(9));
  assert.deepEqual(calls, ['batch', 'single:' + thumbUrl(9)]);
  // まとめ取りが失敗したら 1 枚ずつ（今までの経路）
  const calls2: string[] = [];
  const broken = createThumbnailBatchLoader(
    async () => { calls2.push('batch'); throw new Error('失敗'); },
    async (u: string) => { calls2.push('single'); return u; },
  );
  await Promise.all(urls.slice(0, 2).map((u) => broken(u)));
  assert.deepEqual(calls2, ['batch', 'single', 'single']);
});

test('配線: 公開の研修一覧はまとめ取りを使い、低解像度で getFileThumbnail を 1 枚ずつ呼ばない（拡大表示は今のまま）', () => {
  const list = read('src/public-portal/components/PublicTrainingList.tsx');
  assert.match(list, /createThumbnailBatchLoader\(/);
  assert.match(list, /callApi<[^>]*>\('getPublicTrainingThumbnails'\)/);
  assert.match(list, /fetchThumbnail=\{fetchPublicThumbnail\}/);
  assert.match(list, /callApi<[^>]*>\('getFileThumbnail', \{ fileUrl, size: 2000 \}\)/, '拡大表示は 1 枚ずつ（size=2000）');
  const i = gas.indexOf("if (action === 'getPublicTrainingThumbnails') {");
  assert.ok(i > 0, 'action の処理が無い');
  const handler = gas.slice(i, gas.indexOf('\n    }\n', i));
  assert.ok(!handler.includes('parsedPayload'), '画面からの指定を受けない');
  assert.match(handler, /getPublicTrainingThumbnails_\(\)/);
});

// ── 境界 ────────────────────────────────────────────
test('配線: doGet は公開 split だけで埋め込み、管理・会員の build はその塊を削る。管理・会員の境界の検査が禁止語として見る', () => {
  const doGet = extractFunction('doGet');
  assert.match(doGet, /var publicBootRoute = APP_SECURITY_BOUNDARY === 'public';/);
  assert.match(doGet, /if \(publicBootRoute\) \{[\s\S]*buildPublicBootPayload_\(pubBootReport\)[\s\S]*embedJsonScriptTag_\('__PUBLIC_BOOT__', publicBoot\)/);
  assert.match(doGet, /perfLog_\([^;]*'public\.doGet\.boot'/);
  for (const f of ['scripts/build-admin-gas.mjs', 'scripts/build-member-gas.mjs']) {
    assert.match(read(f), /removeIfBlock\(code, 'publicBootRoute'\)/, `${f} が埋め込みを削っていない`);
  }
  for (const f of ['scripts/audit-admin-boundary.mjs', 'scripts/audit-member-boundary.mjs']) {
    const src = read(f);
    for (const token of ['buildPublicBootPayload_', '__PUBLIC_BOOT__', 'refreshPublicBoot', 'getPublicTrainingThumbnails']) {
      assert.ok(src.includes(`'${token}'`), `${f} の禁止語に ${token} が無い`);
    }
  }
});

test('生成物: 公開にだけ埋め込みと取り直しがあり、管理・会員には無い（build の後に流す）', () => {
  const pub = read('backend/Code.gs');
  assert.ok(pub.includes('function buildPublicBootPayload_('), '公開の生成物に埋め込みが無い');
  assert.ok(pub.includes("if (action === 'refreshPublicBoot') {"));
  assert.ok(pub.includes("if (action === 'getPublicTrainingThumbnails') {"));
  for (const f of ['gas/admin/Code.gs', 'gas/member/Code.gs']) {
    const code = read(f);
    for (const token of ['__PUBLIC_BOOT__', 'buildPublicBootPayload_', 'refreshPublicBoot', 'getPublicTrainingThumbnails']) {
      assert.ok(!code.includes(token), `${f} に ${token} がある`);
    }
  }
});

// ── 計測 ────────────────────────────────────────────
test('計測: doGet と取り直しは [perf] を出し、個人を特定する値・画面からの任意の文字列を入れない', () => {
  const doGet = extractFunction('doGet');
  const i = gas.indexOf("if (action === 'refreshPublicBoot') {");
  const handler = gas.slice(i, gas.indexOf('\n    }\n', i));
  for (const body of [doGet, handler]) {
    const calls = (body.match(/perfLog_\([\s\S]*?\}\);/g) || []).filter((c) => c.includes("'public."));
    assert.ok(calls.length >= 1);
    for (const c of calls) {
      assert.doesNotMatch(c, /loginId|email|personName|memberId|knownSettingsVersion|knownTrainingsVersion/, '計測に個人や画面からの文字列を入れない');
    }
  }
  const h = harness();
  h.g.perf({}, 'public.doGet.boot', { ms: 3, embedded: true });
  assert.equal(JSON.parse(h.deps.logs[0].slice('[perf] '.length)).event, 'public.doGet.boot');
  assert.equal(h.g.ms(-1), null);
});

// ── 画面（src/utils/publicBoot.ts・ディープリンク） ─────────────────
const validBoot = () => ({
  v: 1,
  settings: { heroTitle: 'x', trainingMenuEnabled: true },
  trainings: [{ id: 'T1', name: '研修' }],
  settingsVersion: 's1',
  trainingsVersion: 't1',
  builtAtMs: 1_000,
});

test('画面: 埋め込みは 1 回だけ取り出して消す。形が違うものは使わない', async () => {
  const { takePublicBoot } = await import('../src/utils/publicBoot.ts');
  const g = globalThis as unknown as { window?: Record<string, unknown> };
  const hadWindow = 'window' in g;
  g.window = { __PUBLIC_BOOT__: validBoot() };
  try {
    const boot = takePublicBoot();
    assert.equal(boot?.trainings[0].id, 'T1');
    assert.equal(g.window.__PUBLIC_BOOT__, undefined, '取り出したら消す');
    assert.equal(takePublicBoot(), null, '2 回目は無い');
    for (const bad of [
      { ...validBoot(), v: 2 },
      { ...validBoot(), settings: null },
      { ...validBoot(), settings: [] },
      { ...validBoot(), trainings: {} },
      { ...validBoot(), trainings: [{ name: 'id が無い' }] },
      { ...validBoot(), settingsVersion: 1 },
      { ...validBoot(), trainingsVersion: null },
      'x', null,
    ]) {
      g.window = { __PUBLIC_BOOT__: bad };
      assert.equal(takePublicBoot(), null, JSON.stringify(bad));
    }
  } finally {
    if (!hadWindow) delete g.window;
  }
});

test('画面: ?t= が埋め込みにあれば待たずに申込画面。無ければ取り直しを待ち、あれば申込・無ければ今の文言・失敗なら確認できない旨', async () => {
  const { resolveTrainingDeepLink } = await import('../src/public-portal/deepLinkResolve.ts');
  const internal = { id: 'T1', fieldConfig: '{}', applicationUrl: '' };
  const external = { id: 'T2', fieldConfig: '{}', applicationUrl: 'https://forms.example.invalid/x' };
  const none = { id: 'T3', fieldConfig: JSON.stringify({ fieldConfig: { applicationUrl: false } }), applicationUrl: '' };
  const list = [internal, external, none] as never[];
  assert.deepEqual(resolveTrainingDeepLink('T1', list, 'pending'), { kind: 'apply', training: internal }, '埋め込みにあれば待たない');
  assert.equal(resolveTrainingDeepLink('T2', list, 'pending').kind, 'external');
  assert.equal(resolveTrainingDeepLink('T3', list, 'pending').kind, 'no-online');
  assert.equal(resolveTrainingDeepLink('NEW', list, 'pending').kind, 'wait', '無ければすぐ「見つからない」と言わない');
  assert.equal(resolveTrainingDeepLink('NEW', list, 'done').kind, 'not-found');
  assert.equal(resolveTrainingDeepLink('NEW', list, 'none').kind, 'not-found', '埋め込みが無い経路（API で正本を読んだ）は今どおり');
  assert.equal(resolveTrainingDeepLink('NEW', list, 'failed').kind, 'check-failed');
});

test('配線: 描画の前に取り出して PublicApp に渡し、表示の後に refreshPublicBoot を版と計時つきで 1 回だけ呼ぶ', () => {
  const index = read('src/public-portal/index.tsx');
  assert.match(index, /const boot = takePublicBoot\(\);/);
  assert.ok(index.indexOf('takePublicBoot()') < index.indexOf('createRoot('), '描画の前に取り出す（StrictMode の二重実行で消えないように）');
  assert.match(index, /<PublicApp boot=\{boot\} \/>/);
  const app = read('src/public-portal/App.tsx');
  assert.match(app, /callApi<[^>]*>\('refreshPublicBoot', \{ knownSettingsVersion: [^,]+, knownTrainingsVersion: [^,]+, renderedMs \}\)/);
  assert.match(app, /refreshStartedRef/);
  // 冷えた状態の取り直しは作り直しを含み 15 秒を超えうる。自動再試行で同じ取り直しを重ねない（docs/332 §10.6 F4・2026-11-29 実測で冷えた API 待ち 25 秒）
  assert.doesNotMatch(app, /callWithConnectionRetry\(\(\) => callApi<[^>]*>\('refreshPublicBoot'/, '取り直しは自動再試行を通さず 1 回だけ');
  assert.equal(app.split("'refreshPublicBoot'").length - 1, 1, '取り直しを呼ぶ所は 1 か所');
  assert.match(app, /toPortalContentSettings\(/);
  // 埋め込みが無いときの今の経路は残す
  assert.match(app, /callWithConnectionRetry\(\(\) => callApi<PublicTraining\[\]>\('getPublicTrainings'\)\)/);
});
