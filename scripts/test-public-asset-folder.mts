/**
 * 研修案内状・LINE 投稿資材の保存先を公開用の共有ドライブへ（2026-11-29・docs/337 §6）。
 *
 * 1. 本番のスクリプト → 本番/研修案内状、それ以外 → ステージング/研修案内状 を探す
 * 2. 同じ名前が 2 つ → 止める・何も保存しない
 * 3. 見つけたフォルダの driveId が公開ドライブでない → 止める
 * 4. 保存のとき前の値を監査ログに書く（書けなければ保存しない）
 * 5. LINE: 開けない・未設定 → 作らずに止める
 * 6. 公開リンクの設定に失敗 → 作ったファイルをゴミ箱へ・例外
 * 7. use が許可リスト外 → 止める
 * 8. ダウンロード URL: Drive の 3 形式から作れる・それ以外は出さない（src/shared/driveFile.mjs が正本）
 * 9. 機密側の保存先（請求添付など）が公開ドライブを指す設定なら止める
 *
 * 実ソースから関数を取り出し、Drive・設定・監査ログを差し替えて動かす（ミラー禁止・AGENTS L3.1）。
 * GAS_SRC で読むファイルを替えられる（直す前のコードで落ちることを確かめるため）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readGasSource } from './lib/gas-source.mjs';
import {
  ADMIN_ALLOWED_ACTIONS_LIST, MEMBER_ALLOWED_ACTIONS_LIST, PUBLIC_ALLOWED_ACTIONS_LIST,
} from './gas-boundary-utils.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const gas = (process.env.GAS_SRC ? fs.readFileSync(process.env.GAS_SRC, 'utf8') : readGasSource());

function extractFunction(name: string): string {
  const start = gas.indexOf(`\nfunction ${name}(`);
  if (start === -1) return '';
  let depth = 0;
  for (let i = gas.indexOf('{', start); i < gas.length; i += 1) {
    if (gas[i] === '{') depth += 1;
    else if (gas[i] === '}') {
      depth -= 1;
      if (depth === 0) return gas.slice(start + 1, i + 1);
    }
  }
  throw new Error(`${name} の終端が見つからない`);
}

function extractVar(name: string): string {
  const start = gas.indexOf(`\nvar ${name} = `);
  if (start === -1) return '';
  // 1 行の定数か、{ ... }; で閉じるオブジェクト
  const lineEnd = gas.indexOf('\n', start + 1);
  const firstLine = gas.slice(start + 1, lineEnd);
  if (firstLine.trimEnd().endsWith(';')) return firstLine;
  const end = gas.indexOf('\n};', start);
  return gas.slice(start + 1, end + 3);
}

const PUB = '0AAdJXEXqX8ImUk9PVA';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

// ── 共有ドライブの偽物（Drive REST の files.list / files.get / files.create だけ） ─────────
type Node = { id: string; name: string; parent: string; driveId: string; mimeType: string; trashed?: boolean };
type World = {
  production: boolean;
  nodes: Node[];
  settings: Record<string, string>;
  settingsWritten: { key: string; value: string }[];
  audits: Record<string, string>[];
  auditReturns: number;
  rest: string[];
  metaOverride: Record<string, Partial<Node> | { error: string }>;
  listError?: string;
};

function freshWorld(over: Partial<World> = {}): World {
  return {
    production: true, nodes: [], settings: {}, settingsWritten: [], audits: [], auditReturns: 1, rest: [], metaOverride: {}, ...over,
  };
}

function fakeRest(w: World) {
  let seq = 0;
  return {
    get(pathAndQuery: string) {
      w.rest.push('GET ' + pathAndQuery);
      if (pathAndQuery.startsWith('files?')) {
        if (w.listError) return { error: w.listError };
        const q = decodeURIComponent((pathAndQuery.match(/[?&]q=([^&]+)/) || [])[1] || '');
        const parent = (q.match(/'([^']+)' in parents/) || [])[1];
        const name = (q.match(/name = '((?:[^'\\]|\\.)*)'/) || [])[1];
        assert.ok(pathAndQuery.includes('supportsAllDrives=true'), '共有ドライブを読むには supportsAllDrives が要る');
        const files = w.nodes.filter((n) => n.parent === parent && n.name === name && !n.trashed && n.mimeType === FOLDER_MIME)
          .map((n) => ({ id: n.id, name: n.name }));
        return { files };
      }
      const id = decodeURIComponent((pathAndQuery.match(/^files\/([^?]+)/) || [])[1] || '');
      const over = w.metaOverride[id];
      if (over && 'error' in over) return { error: over.error };
      const node = w.nodes.find((n) => n.id === id);
      if (!node) return { error: 'HTTP 404' };
      return { id: node.id, name: node.name, driveId: node.driveId, mimeType: node.mimeType, trashed: !!node.trashed, parents: [node.parent], ...(over || {}) };
    },
    send(method: string, pathAndQuery: string, body: { name: string; mimeType: string; parents: string[] }) {
      w.rest.push(method.toUpperCase() + ' ' + pathAndQuery + ' ' + body.name);
      seq += 1;
      const id = 'made' + seq;
      w.nodes.push({ id, name: body.name, parent: body.parents[0], driveId: PUB, mimeType: body.mimeType });
      return { id };
    },
  };
}

function loadEnsure(w: World) {
  const rest = fakeRest(w);
  const src = [
    extractVar('PUBLIC_ASSET_DRIVE_ID_'),
    extractVar('PUBLIC_ASSET_DRIVE_LABEL_'),
    extractVar('PUBLIC_ASSET_SYSTEM_FOLDER_'),
    extractVar('DRIVE_FOLDER_MIME_'),
    extractVar('PUBLIC_ASSET_USES_'),
    'function isProductionScript_() { return w.production; }',
    'function driveRestGet_(p) { return rest.get(p); }',
    'function driveRestSend_(m, p, b) { return rest.send(m, p, b); }',
    'function getOrCreateDatabase_() { return {}; }',
    'function getSystemSettingValue_(ss, key) { return w.settings[key] || ""; }',
    'function batchUpsertSystemSettings_(ss, updates) { updates.forEach(function(u) { w.settingsWritten.push({ key: u.key, value: u.value }); w.settings[u.key] = u.value; }); }',
    'function appendAuditLogEntries_(entries) { if (!w.auditReturns) return 0; entries.forEach(function(e) { w.audits.push(e); }); return entries.length; }',
    'var Logger = { log: function() {} };',
    extractFunction('publicAssetFolderNames_'),
    extractFunction('ensurePublicAssetFolder_'),
    extractFunction('setupTrainingFileFolder_'),
    extractFunction('setupLinePostAssetsFolder_'),
    'return { ensure: typeof ensurePublicAssetFolder_ === "function" ? ensurePublicAssetFolder_ : null,',
    '  setupTraining: setupTrainingFileFolder_, setupLine: typeof setupLinePostAssetsFolder_ === "function" ? setupLinePostAssetsFolder_ : null };',
  ].join('\n');
  return new Function('w', 'rest', src)(w, rest);
}

const admin = { __adminSession: { loginId: 'operator@example.invalid' } };

// 公開ドライブの中に「協議会基幹システム/本番」まで既にある状態
function seededWorld(over: Partial<World> = {}): World {
  return freshWorld({
    nodes: [
      { id: 'sys', name: '協議会基幹システム', parent: PUB, driveId: PUB, mimeType: FOLDER_MIME },
      { id: 'prod', name: '本番', parent: 'sys', driveId: PUB, mimeType: FOLDER_MIME },
      { id: 'prodTraining', name: '研修案内状', parent: 'prod', driveId: PUB, mimeType: FOLDER_MIME },
      { id: 'stg', name: 'ステージング', parent: 'sys', driveId: PUB, mimeType: FOLDER_MIME },
      { id: 'stgTraining', name: '研修案内状', parent: 'stg', driveId: PUB, mimeType: FOLDER_MIME },
    ],
    ...over,
  });
}

test('1. 本番のスクリプトは 本番/研修案内状、それ以外は ステージング/研修案内状 を設定する（設定画面のボタン）', () => {
  const prod = seededWorld({ production: true, settings: { TRAINING_FILE_FOLDER_ID: 'old' } });
  const r1 = loadEnsure(prod).setupTraining(admin);
  assert.equal(r1.folderId, 'prodTraining');
  assert.deepEqual(prod.settingsWritten, [{ key: 'TRAINING_FILE_FOLDER_ID', value: 'prodTraining' }]);
  assert.equal(r1.location, '【システム】公開データ / 協議会基幹システム / 本番 / 研修案内状');

  const stg = seededWorld({ production: false });
  const r2 = loadEnsure(stg).setupTraining(admin);
  assert.equal(r2.folderId, 'stgTraining');
  assert.match(r2.location, /ステージング \/ 研修案内状$/);
});

test('1b. 無い段だけを公開ドライブの中に作り、共有設定（setSharing）やマイドライブには触れない', () => {
  const w = freshWorld({ production: true });
  const r = loadEnsure(w).setupLine(admin);
  assert.ok(r, 'setupLinePostAssetsFolder_ が無い');
  assert.deepEqual(r.created, ['協議会基幹システム', '本番', 'LINE投稿資材']);
  const made = w.nodes.find((n) => n.id === r.folderId)!;
  assert.equal(made.driveId, PUB);
  assert.equal(made.name, 'LINE投稿資材');
  assert.deepEqual(w.settingsWritten, [{ key: 'LINE_POST_ASSETS_FOLDER_ID', value: r.folderId }]);
  // DriveApp を渡していないので、触れば ReferenceError で落ちる（setSharing・createFolder を呼んでいない）
  const body = extractFunction('ensurePublicAssetFolder_');
  assert.ok(!body.includes('setSharing'), '共有ドライブのフォルダに setSharing を呼ばない');
  assert.ok(!body.includes('DriveApp'), 'マイドライブ（DriveApp.createFolder）に作らない');
});

test('2. 同じ名前のフォルダが 2 つあれば止める・何も保存しない・監査ログも書かない', () => {
  const w = seededWorld();
  w.nodes.push({ id: 'prodTraining2', name: '研修案内状', parent: 'prod', driveId: PUB, mimeType: FOLDER_MIME });
  assert.throws(() => loadEnsure(w).setupTraining(admin), /同じ名前のフォルダが 2 つ/);
  assert.deepEqual(w.settingsWritten, []);
  assert.deepEqual(w.audits, []);
});

test('2b. 探せない（Drive の読み出しが失敗）ときも止める', () => {
  const w = seededWorld({ listError: 'HTTP 403' });
  assert.throws(() => loadEnsure(w).setupTraining(admin), /確かめられません/);
  assert.deepEqual(w.settingsWritten, []);
});

test('3. 見つけたフォルダが公開ドライブの中に無い（driveId が違う）・フォルダでない・ゴミ箱にあるなら止める', () => {
  for (const over of [{ driveId: 'OTHER' }, { driveId: undefined }, { mimeType: 'application/pdf' }, { trashed: true }]) {
    const w = seededWorld({ metaOverride: { prodTraining: over as Partial<Node> } });
    assert.throws(() => loadEnsure(w).setupTraining(admin), /公開用の共有ドライブ/, JSON.stringify(over));
    assert.deepEqual(w.settingsWritten, [], JSON.stringify(over));
  }
  const unreadable = seededWorld({ metaOverride: { prodTraining: { error: 'HTTP 500' } } });
  assert.throws(() => loadEnsure(unreadable).setupTraining(admin));
  assert.deepEqual(unreadable.settingsWritten, []);
});

test('4. 保存の前に前の値を監査ログへ書く。書けなければ保存しない。値が同じなら何も書かない', () => {
  const w = seededWorld({ settings: { TRAINING_FILE_FOLDER_ID: '1Gb-old' } });
  const r = loadEnsure(w).setupTraining(admin);
  assert.equal(r.previousFolderId, '1Gb-old');
  assert.equal(w.audits.length, 1);
  assert.equal(w.audits[0].operatorEmail, 'operator@example.invalid');
  assert.equal(w.audits[0].recordId, 'TRAINING_FILE_FOLDER_ID');
  assert.equal(w.audits[0].oldValue, '1Gb-old');
  assert.equal(w.audits[0].newValue, 'prodTraining');

  const noAudit = seededWorld({ settings: { TRAINING_FILE_FOLDER_ID: '1Gb-old' }, auditReturns: 0 });
  assert.throws(() => loadEnsure(noAudit).setupTraining(admin), /監査ログ/);
  assert.deepEqual(noAudit.settingsWritten, [], '前の値を残せないなら設定を変えない');
  assert.equal(noAudit.settings.TRAINING_FILE_FOLDER_ID, '1Gb-old');

  const same = seededWorld({ settings: { TRAINING_FILE_FOLDER_ID: 'prodTraining' } });
  const r2 = loadEnsure(same).setupTraining(admin);
  assert.equal(r2.unchanged, true);
  assert.deepEqual(same.settingsWritten, []);
  assert.deepEqual(same.audits, []);
});

test('7. 用途が許可リスト（研修案内状・LINE投稿資材）の外なら、Drive に触れずに止める', () => {
  const w = seededWorld();
  const api = loadEnsure(w);
  assert.ok(api.ensure, 'ensurePublicAssetFolder_ が無い');
  for (const bad of ['請求添付', '', 'constructor', '__proto__', '研修案内状/..', null]) {
    assert.throws(() => api.ensure(bad, 'operator@example.invalid'), /用途/, String(bad));
  }
  assert.deepEqual(w.rest, []);
  assert.deepEqual(w.settingsWritten, []);
});

// ── 5. LINE も開けないと止める（黙ってマイドライブに作り直さない） ───────────────────────
function loadLineFolder(setting: string, openable: string[]) {
  const created: string[] = [];
  const written: string[] = [];
  const src = [
    'var DriveApp = {',
    '  getFolderById: function(id) { if (openable.indexOf(id) === -1) throw new Error("見つかりません"); return { getId: function() { return id; } }; },',
    '  createFolder: function(name) { created.push(name); return { getId: function() { return "new"; } }; },',
    '  getRootFolder: function() { return { createFolder: function(name) { created.push(name); return { getId: function() { return "new"; } }; } }; },',
    '};',
    'function getOrCreateDatabase_() { return {}; }',
    'function getSystemSettingValue_(ss, key) { return key === "LINE_POST_ASSETS_FOLDER_ID" ? setting : ""; }',
    'function upsertSystemSetting_(ss, k, v) { written.push(v); }',
    'function batchUpsertSystemSettings_(ss, u) { u.forEach(function(x) { written.push(x.value); }); }',
    extractFunction('getLinePostAssetsFolder_'),
    'return getLinePostAssetsFolder_;',
  ].join('\n');
  return { get: new Function('setting', 'openable', 'created', 'written', src)(setting, openable, created, written), created, written };
}

test('5. LINE: 未設定・開けないときは作らずに止め、設定画面のボタンへ案内する', () => {
  const unset = loadLineFolder('', []);
  assert.throws(() => unset.get(), /設定されていません[\s\S]*公開用の共有ドライブに保存先を設定する/);
  assert.deepEqual(unset.created, [], 'フォルダを作ってはいけない');
  assert.deepEqual(unset.written, []);

  const gone = loadLineFolder('gone', []);
  assert.throws(() => gone.get(), /開けません[\s\S]*公開用の共有ドライブに保存先を設定する/);
  assert.deepEqual(gone.created, []);
  assert.deepEqual(gone.written, []);

  const ok = loadLineFolder('ok', ['ok']);
  assert.equal(ok.get().getId(), 'ok');
  assert.deepEqual(ok.created, []);
});

// ── 6. 公開リンクの設定に失敗したら作ったファイルをゴミ箱へ移して止める ─────────────────
type FileWorld = { shareThrows: boolean; shareIgnored: boolean; trashed: string[]; files: string[] };

function fileDeps(fw: FileWorld) {
  return [
    'var Logger = { log: function() {} };',
    'var DriveApp = {',
    '  Access: { ANYONE_WITH_LINK: "ANYONE_WITH_LINK", PRIVATE: "PRIVATE" }, Permission: { VIEW: "VIEW", NONE: "NONE" },',
    '  getFolderById: function(id) { return folder; },',
    '};',
    'var folder = { getId: function() { return "F"; }, createFile: function(blob) {',
    '  var id = "file" + (fw.files.length + 1); fw.files.push(id); var access = "PRIVATE";',
    '  return { getId: function() { return id; }, getUrl: function() { return "https://drive.google.com/file/d/" + id + "/view"; },',
    '    getName: function() { return blob.name; },',
    '    setSharing: function(a) { if (fw.shareThrows) throw new Error("共有できません"); if (!fw.shareIgnored) access = a; },',
    '    getSharingAccess: function() { return access; },',
    '    setTrashed: function(v) { if (v) fw.trashed.push(id); } };',
    '} };',
    'var Utilities = { base64Decode: function() { return []; }, newBlob: function(b, m, n) { return { name: n, mime: m }; } };',
    'function getOrCreateDatabase_() { return {}; }',
    'function getSystemSettingValue_(ss, key) { return "F"; }',
    'function generateAndSaveThumbnailForPdf_() { return ""; }',
    extractFunction('sharePublicAssetFileOrTrash_'),
  ].join('\n');
}

function loadUploads(fw: FileWorld) {
  const src = [
    fileDeps(fw),
    extractVar('LINE_POST_ATTACHMENT_MAX_BYTES'),
    extractVar('LINE_POST_ATTACHMENT_KIND_IMAGE'),
    extractVar('LINE_POST_ATTACHMENT_KIND_PDF'),
    'function getTrainingFolder_() { return folder; }',
    'function getLinePostAssetsFolder_() { return folder; }',
    extractFunction('uploadTrainingFile_'),
    extractFunction('uploadLinePostAttachment_'),
    'return { training: uploadTrainingFile_, line: uploadLinePostAttachment_ };',
  ].join('\n');
  return new Function('fw', src)(fw);
}

test('6. 研修の案内 PDF: 公開リンクにできなければ、作ったファイルをゴミ箱へ移して止める', () => {
  for (const mode of ['throws', 'ignored'] as const) {
    const fw: FileWorld = { shareThrows: mode === 'throws', shareIgnored: mode === 'ignored', trashed: [], files: [] };
    assert.throws(() => loadUploads(fw).training({ base64: 'AAAA', filename: 'a.pdf', mimeType: 'application/pdf' }), /公開リンク/, mode);
    assert.deepEqual(fw.trashed, ['file1'], `${mode}: 作った PDF をゴミ箱へ`);
  }
  const ok: FileWorld = { shareThrows: false, shareIgnored: false, trashed: [], files: [] };
  const r = loadUploads(ok).training({ base64: 'AAAA', filename: 'a.pdf', mimeType: 'application/pdf' });
  assert.equal(r.driveFileId, 'file1');
  assert.deepEqual(ok.trashed, []);
});

test('6b. LINE 投稿の添付: 公開リンクにできなければ、作ったファイルをゴミ箱へ移して止める', () => {
  for (const mode of ['throws', 'ignored'] as const) {
    const fw: FileWorld = { shareThrows: mode === 'throws', shareIgnored: mode === 'ignored', trashed: [], files: [] };
    assert.throws(() => loadUploads(fw).line({ base64: 'AAAA', fileName: 'a.png', mimeType: 'image/png' }), /公開リンク/, mode);
    assert.deepEqual(fw.trashed, ['file1'], mode);
  }
});

test('6c. 研修のサムネイル（サーバー生成）も同じ部品で公開する', () => {
  const body = extractFunction('generateAndSaveThumbnailForPdf_');
  assert.match(body, /sharePublicAssetFileOrTrash_\(pngFile\)/);
  assert.ok(!body.includes('pngFile.setSharing('), '直接 setSharing して失敗を見逃さない');
  const upload = extractFunction('uploadTrainingFile_');
  assert.ok(!upload.includes('.setSharing('), '研修のアップロードは部品を通す');
  assert.ok(!extractFunction('uploadLinePostAttachment_').includes('.setSharing('), 'LINE のアップロードは部品を通す');
});

// ── 9. 機密側の保存先が公開ドライブを指していたら止める ─────────────────────────────
function loadClaimFolder(meta: { driveId?: string } | { error: string }) {
  const created: string[] = [];
  const src = [
    extractVar('PUBLIC_ASSET_DRIVE_ID_'),
    'var Logger = { log: function() {} };',
    'var DriveApp = {',
    '  Access: { PRIVATE: "PRIVATE" }, Permission: { NONE: "NONE" },',
    '  getFolderById: function(id) { return { getId: function() { return id; } }; },',
    '  getRootFolder: function() { return { createFolder: function(n) { created.push(n); return { getId: function() { return "new"; }, setSharing: function() {} }; } }; },',
    '};',
    'var PropertiesService = { getScriptProperties: function() { return { setProperty: function() {} }; } };',
    'function getSystemSettingValue_(ss, key) { return key === "CLAIM_ATTACHMENT_FOLDER_ID" ? "claimFolder" : ""; }',
    'function batchUpsertSystemSettings_() {}',
    'function driveRestGet_(p) { return meta; }',
    extractFunction('assertFolderNotInPublicDrive_'),
    extractFunction('getOrCreateClaimAttachmentFolder_'),
    'return getOrCreateClaimAttachmentFolder_;',
  ].join('\n');
  return { get: new Function('meta', 'created', src)(meta, created), created };
}

test('9. 請求添付の保存先が公開用の共有ドライブの中なら止める（作り直しもしない）', () => {
  const pub = loadClaimFolder({ driveId: PUB });
  assert.throws(() => pub.get({}), /公開用の共有ドライブ/);
  assert.deepEqual(pub.created, []);

  const unknown = loadClaimFolder({ error: 'HTTP 500' });
  assert.throws(() => unknown.get({}), /確かめられません/, '確かめられないときも止める（fail-closed）');
  assert.deepEqual(unknown.created, []);

  for (const meta of [{ driveId: 'CONFIDENTIAL' }, {}]) {
    const ok = loadClaimFolder(meta);
    assert.equal(ok.get({}).getId(), 'claimFolder', JSON.stringify(meta));
  }
});

test('9b. 一括メールの自動添付フォルダも、公開用の共有ドライブを指していたら送らずに止める', () => {
  const body = extractFunction('sendBulkMemberMail_');
  const guardAt = body.indexOf('assertFolderNotInPublicDrive_(folderId');
  const openAt = body.indexOf('DriveApp.getFolderById(folderId)');
  assert.ok(guardAt > 0, '自動添付フォルダを確かめていない');
  assert.ok(openAt > guardAt, '開く前に確かめる');
  // 確かめる処理が「自動添付フォルダ取得失敗」の try の中で握りつぶされない
  const tryAt = body.lastIndexOf('try {', openAt);
  assert.ok(guardAt < tryAt, '確かめた結果の例外を try/catch で握りつぶさない');
});

// ── 8. ダウンロードの URL（src/shared/driveFile.mjs が正本） ─────────────────────────
const sharedPath = path.join(ROOT, 'src', 'shared', 'driveFile.mjs');

test('8. ダウンロード URL: Drive の 3 形式から作れる・Drive 以外と ID が取れないものは出さない', async () => {
  assert.ok(fs.existsSync(sharedPath), 'src/shared/driveFile.mjs が無い');
  const mod = await import(pathToFileURL(sharedPath).href);
  const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';
  const dl = `https://drive.google.com/uc?export=download&id=${id}`;
  assert.equal(mod.buildDriveDownloadUrl(`https://drive.google.com/file/d/${id}/view?usp=drivesdk`), dl);
  assert.equal(mod.buildDriveDownloadUrl(`https://drive.google.com/open?id=${id}`), dl);
  assert.equal(mod.buildDriveDownloadUrl(`https://drive.google.com/uc?export=view&id=${id}`), dl);
  assert.equal(mod.buildDriveDownloadUrl(`  https://DRIVE.google.com/file/d/${id}/preview  `), dl);
  for (const bad of [
    '', null, undefined, id, // ID だけ（URL ではない）
    `https://example.com/file/d/${id}/view`, `https://drive.google.com.evil.example/file/d/${id}/view`,
    `http://drive.google.com/file/d/${id}/view`, `javascript:alert(1)//drive.google.com/file/d/${id}`,
    'https://drive.google.com/drive/folders/', 'https://drive.google.com/file/d/short/view',
    `https://evil.example/?u=https://drive.google.com/file/d/${id}/view`,
  ]) {
    assert.equal(mod.buildDriveDownloadUrl(bad), '', String(bad));
  }
});

test('8b. ファイル ID の取り出しはサーバーの従来の受け付け方を変えない（GAS へ extractDriveFileId_ として注入）', async () => {
  const mod = await import(pathToFileURL(sharedPath).href);
  const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';
  const cases: [unknown, string | null][] = [
    [`https://drive.google.com/file/d/${id}/view`, id],
    [`https://drive.google.com/file/d/${id}/preview`, id],
    [`https://drive.google.com/open?id=${id}`, id],
    [`https://drive.google.com/uc?export=download&id=${id}`, id],
    [`https://drive.google.com/d/${id}`, id],
    [encodeURIComponent(`https://drive.google.com/file/d/${id}/view`), id],
    [id, id], // ID だけ（28〜44 文字）
    ['abc', null], ['', null], [null, null], [undefined, null],
    ['https://drive.google.com/file/d/short/view', null], // 20 文字未満
    ['x'.repeat(45), null], // ID だけで 45 文字は受け付けない
    ['%E0%A4%A', null], // 復号できない文字列でも落ちない
  ];
  for (const [input, want] of cases) assert.equal(mod.extractDriveFileId(input), want, String(input));
  assert.equal(typeof mod.serializeDriveFileForGas, 'function');
  const injected = mod.serializeDriveFileForGas();
  assert.match(injected, /^function extractDriveFileId_\(/);
  assert.ok(!injected.includes('/\\/'), '正規表現リテラルを使わない（build pruner の罠）');
  // gas-src は注入マーカーと、呼ばれたら止まる仮の関数だけを持つ（二重に実装しない）
  assert.match(gas, /__DRIVE_FILE_BUILD_INJECT_START__/);
  const stub = extractFunction('extractDriveFileId_');
  assert.match(stub, /is not injected/, 'gas-src の extractDriveFileId_ は仮の関数だけ（旧い正規表現の実装を残さない）');
  assert.equal(gas.split('function extractDriveFileId_(').length - 1, 1, 'extractDriveFileId_ の定義が 2 つある');
});

// ── 境界: 設定の action は管理 split だけ。共有ドライブの ID の正本は 1 か所 ─────────────
test('境界: 保存先を設定する action は管理だけが受け付け、公開・会員には置かない', () => {
  for (const a of ['setupTrainingFileFolder', 'setupLinePostAssetsFolder']) {
    assert.ok(ADMIN_ALLOWED_ACTIONS_LIST.includes(a), `${a} が管理の許可リストに無い`);
    assert.ok(!PUBLIC_ALLOWED_ACTIONS_LIST.includes(a), `${a} が公開にある`);
    assert.ok(!MEMBER_ALLOWED_ACTIONS_LIST.includes(a), `${a} が会員にある`);
  }
});

test('正本: 公開用の共有ドライブの ID はコードの 1 か所だけ（保守ツールも同じ定数を使う）', () => {
  const hits = gas.split(PUB).length - 1;
  assert.equal(hits, 1, `公開ドライブの ID の直書きが ${hits} か所`);
  assert.match(gas, /\nvar PUBLIC_ASSET_DRIVE_ID_ = '0AAdJXEXqX8ImUk9PVA';/);
  assert.ok(!gas.includes('DRIVE_REORG_PUBLIC_DRIVE_ID_'), '保守ツール専用の定数が残っている');
});

test('生成物: 管理 split に部品が入り、公開・会員 split には保存先を設定する部品が入らない', () => {
  const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
  const adminCode = read('gas/admin/Code.gs');
  for (const fn of ['ensurePublicAssetFolder_', 'driveRestGet_', 'driveRestSend_', 'setupLinePostAssetsFolder_', 'sharePublicAssetFileOrTrash_', 'extractDriveFileId_']) {
    assert.ok(adminCode.includes(`function ${fn}(`), `管理の生成物に ${fn} が無い（pruning で消えた？）`);
  }
  for (const p of ['backend/Code.gs', 'gas/member/Code.gs']) {
    const code = read(p);
    assert.ok(!code.includes('function ensurePublicAssetFolder_('), `${p} に保存先を設定する部品がある`);
    assert.ok(!code.includes('function driveRestSend_('),`${p} に Drive へ書く部品がある`);
    assert.ok(code.includes('function extractDriveFileId_('), `${p} に extractDriveFileId_ が注入されていない`);
    assert.ok(!code.includes('extractDriveFileId_ is not injected'), `${p} に仮の関数が残っている`);
  }
  // 会員 split は請求添付の確かめに driveRestGet_ を使う（読むだけ）
  assert.ok(read('gas/member/Code.gs').includes('function assertFolderNotInPublicDrive_('));
});
