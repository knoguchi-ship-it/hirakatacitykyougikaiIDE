// gas-src/05_core_drive.gs — Drive の共通部品（REST・公開用の共有ドライブ・機密側の確かめ）。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。
//
// 2026-11-29 docs/337: 公開ポータルに出すファイル（研修案内 PDF とサムネイル・公式 LINE 投稿の添付）は、
// 公開リンクを許す共有ドライブ「【システム】公開データ」の決まった場所に置く（docs/334 §9.1・案 A）。
// 個人のマイドライブには置かない（持ち主が抜けると消える・権限の意味があいまいになる）。

// 公開用の共有ドライブの ID（秘密ではない固定値）。正本はここ 1 か所で、保守ツール（90_ops_maintenance）も使う
var PUBLIC_ASSET_DRIVE_ID_ = '0AAdJXEXqX8ImUk9PVA';
var PUBLIC_ASSET_DRIVE_LABEL_ = '【システム】公開データ';
var PUBLIC_ASSET_SYSTEM_FOLDER_ = '協議会基幹システム';
var DRIVE_FOLDER_MIME_ = 'application/vnd.google-apps.folder';

// 公開用の共有ドライブに置いてよい用途（許可リスト）。キーはフォルダ名
var PUBLIC_ASSET_USES_ = {
  '研修案内状': { settingKey: 'TRAINING_FILE_FOLDER_ID', description: '研修ファイル保存先 Drive フォルダ ID（公開用の共有ドライブ）' },
  'LINE投稿資材': { settingKey: 'LINE_POST_ASSETS_FOLDER_ID', description: '公式LINE投稿の添付ファイル保存先 Drive フォルダ ID（公開用の共有ドライブ）' },
};

function driveRestGet_(pathAndQuery) {
  try {
    var res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/' + pathAndQuery, {
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true,
    });
    var code = res.getResponseCode();
    if (code !== 200) return { error: 'HTTP ' + code + ' ' + String(res.getContentText()).slice(0, 200) };
    return JSON.parse(res.getContentText());
  } catch (e) {
    return { error: String(e && e.message ? e.message : e) };
  }
}

function driveRestSend_(method, pathAndQuery, body) {
  try {
    var opts = { method: method, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true };
    if (body) { opts.contentType = 'application/json'; opts.payload = JSON.stringify(body); }
    var res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/' + pathAndQuery, opts);
    var code = res.getResponseCode();
    if (code !== 200) return { error: 'HTTP ' + code + ' ' + String(res.getContentText()).slice(0, 300) };
    return JSON.parse(res.getContentText() || '{}');
  } catch (e) {
    return { error: String(e && e.message ? e.message : e) };
  }
}

// 公開用の共有ドライブの中の場所（上から順の名前）。本番かステージングかはスクリプト ID で決める（TRD §1.8）
function publicAssetFolderNames_(use, production) {
  return [PUBLIC_ASSET_SYSTEM_FOLDER_, production ? '本番' : 'ステージング', use];
}

/**
 * 公開用の共有ドライブの標準の場所（協議会基幹システム/<本番|ステージング>/<use>）を探し、無い段は作って、
 * 設定（TRAINING_FILE_FOLDER_ID か LINE_POST_ASSETS_FOLDER_ID）へ保存する。設定画面のボタンから呼ぶ。
 * 確かめられないとき（探せない・同じ名前が 2 つ・公開ドライブの中に無い・監査ログに残せない）は止める（fail-closed）。
 * 共有ドライブのフォルダには setSharing を呼ばない（メンバーの権限を引き継ぐ）。
 */
function ensurePublicAssetFolder_(use, operatorLoginId) {
  var useKey = typeof use === 'string' ? use : '';
  if (!useKey || !Object.prototype.hasOwnProperty.call(PUBLIC_ASSET_USES_, useKey)) {
    throw new Error('保存先の用途が不正です。');
  }
  var spec = PUBLIC_ASSET_USES_[useKey];
  var names = publicAssetFolderNames_(useKey, isProductionScript_());
  var location = [PUBLIC_ASSET_DRIVE_LABEL_].concat(names).join(' / ');
  var parentId = PUBLIC_ASSET_DRIVE_ID_;
  var created = [];
  for (var i = 0; i < names.length; i += 1) {
    var name = names[i];
    var q = "'" + parentId + "' in parents and trashed = false and mimeType = '" + DRIVE_FOLDER_MIME_
      + "' and name = '" + String(name).split("'").join("\\'") + "'";
    var found = driveRestGet_('files?q=' + encodeURIComponent(q) + '&fields=files(id,name)&pageSize=10'
      + '&supportsAllDrives=true&includeItemsFromAllDrives=true&corpora=drive&driveId=' + encodeURIComponent(PUBLIC_ASSET_DRIVE_ID_));
    if (found.error) throw new Error('公開用の共有ドライブのフォルダを確かめられません（' + name + '）: ' + found.error);
    var hits = found.files || [];
    if (hits.length > 1) {
      throw new Error('同じ名前のフォルダが 2 つ以上あります（' + location + ' の「' + name + '」）。どちらかを整理してから押し直してください。');
    }
    if (hits.length === 1) {
      parentId = hits[0].id;
      continue;
    }
    var made = driveRestSend_('post', 'files?supportsAllDrives=true&fields=id', { name: name, mimeType: DRIVE_FOLDER_MIME_, parents: [parentId] });
    if (made.error || !made.id) throw new Error('公開用の共有ドライブにフォルダを作れません（' + name + '）: ' + (made.error || 'id なし'));
    parentId = made.id;
    created.push(name);
  }
  var folderId = String(parentId);

  // 見つけた（作った）フォルダが公開用の共有ドライブの中のフォルダであることを読み直して確かめる
  var meta = driveRestGet_('files/' + encodeURIComponent(folderId) + '?fields=id,driveId,mimeType,trashed&supportsAllDrives=true');
  if (meta.error) throw new Error('保存先のフォルダを確かめられません（' + folderId + '）: ' + meta.error);
  if (meta.driveId !== PUBLIC_ASSET_DRIVE_ID_ || meta.mimeType !== DRIVE_FOLDER_MIME_ || meta.trashed === true) {
    throw new Error('保存先が公開用の共有ドライブの中のフォルダではありません（' + folderId + '）。設定を変えずに止めました。');
  }

  var ss = getOrCreateDatabase_();
  var previous = String(getSystemSettingValue_(ss, spec.settingKey) || '').trim();
  var result = {
    folderId: folderId,
    folderUrl: 'https://drive.google.com/drive/folders/' + folderId,
    location: location,
    previousFolderId: previous,
    unchanged: previous === folderId,
    created: created,
  };
  if (result.unchanged) return result;

  // 戻すときに使うので、前の値を監査ログに残してから保存する。残せなければ保存しない
  var logged = appendAuditLogEntries_([{ operatorEmail: String(operatorLoginId || ''), operation: 'PUBLIC_ASSET_FOLDER_SET',
    tableName: 'T_システム設定', recordId: spec.settingKey, fieldName: '設定値', oldValue: previous, newValue: folderId }]);
  if (!logged) throw new Error('監査ログに前の値を残せないため、保存先を変えずに止めました。');
  batchUpsertSystemSettings_(ss, [{ key: spec.settingKey, value: folderId, description: spec.description }]);
  return result;
}

/**
 * 公開ポータルに出すファイルを「リンクを知っている全員・閲覧」にする。読み直して公開になっていなければ、
 * 作ったファイルをゴミ箱へ移して止める（公開されないファイルが残り、公開ポータルで壊れて見えるのを防ぐ）。
 */
function sharePublicAssetFileOrTrash_(file) {
  var reason = '';
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    if (String(file.getSharingAccess()) !== String(DriveApp.Access.ANYONE_WITH_LINK)) reason = '設定後も公開になっていません';
  } catch (e) {
    reason = String(e && e.message ? e.message : e);
  }
  if (!reason) return file;
  try {
    file.setTrashed(true);
  } catch (trashErr) {
    Logger.log('sharePublicAssetFileOrTrash_: ゴミ箱へ移せません id=' + file.getId() + ' ' + (trashErr && trashErr.message ? trashErr.message : trashErr));
  }
  throw new Error('ファイルを公開リンクにできなかったため、アップロードを取り消しました（' + reason + '）。保存先が公開用の共有ドライブか確かめてください。');
}

/**
 * 機密側の保存先（請求添付・一括メールの自動添付）が公開用の共有ドライブの中を指していないことを確かめる。
 * 指していれば止める。確かめられないときも止める（fail-closed・逆向きの取り違えを防ぐ）。
 */
function assertFolderNotInPublicDrive_(folderId, label) {
  var id = String(folderId || '').trim();
  if (!id) throw new Error(label + 'の保存先フォルダが空です。');
  var meta = driveRestGet_('files/' + encodeURIComponent(id) + '?fields=id,driveId&supportsAllDrives=true');
  if (meta.error) throw new Error(label + 'の保存先フォルダがどこにあるか確かめられません（' + id + '）: ' + meta.error);
  if (meta.driveId === PUBLIC_ASSET_DRIVE_ID_) {
    throw new Error(label + 'の保存先が公開用の共有ドライブを指しています（' + id + '）。個人情報を含むため、機密側のフォルダに設定し直してください。');
  }
}
