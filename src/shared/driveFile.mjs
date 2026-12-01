// Google Drive の URL からファイル ID を取り出す処理の単一情報源（2026-11-29・docs/337 §3.5）。
//
// フロントは import、GAS は build が extractDriveFileId_ として注入する（trainingDate.mjs と同じ方式）。
// 注入するので extractDriveFileId は自己完結にする（外の変数・関数を参照しない）。
// build pruner の罠を避けるため、正規表現リテラルを使わない（feedback_build_pruner_regex_action_traps）。

/**
 * Drive の URL（または ID だけの文字列）からファイル ID を取り出す。取り出せなければ null。
 * 受け付ける形（v358 のサーバー側の実装と同じ）:
 *   - .../file/d/<id>/view（/preview・/edit も）
 *   - .../d/<id>
 *   - ...?id=<id> ／ ...&id=<id>（open?id=・uc?export=download&id= など）
 *   - ID だけ（28〜44 文字の英数字・-・_）
 *   - 上記を URL エンコードしたもの
 * URL の形の ID は 20 文字以上。ホストは見ない（呼び出し側が許可リストと照合する）。
 * @param {unknown} url
 * @returns {string | null}
 */
export function extractDriveFileId(url) {
  if (url === null || url === undefined || url === '') return null;
  var decoded;
  try { decoded = decodeURIComponent(String(url)); } catch (e) { decoded = String(url); }

  function isIdChar(c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '-' || c === '_';
  }
  function idAt(from) {
    var end = from;
    while (end < decoded.length && isIdChar(decoded.charAt(end))) end += 1;
    return decoded.slice(from, end);
  }
  // marker の後ろに 20 文字以上の ID が続く最初の位置。queryOnly なら直前が ? か & のときだけ（?id= ／ &id=）
  function afterMarker(marker, queryOnly) {
    var at = decoded.indexOf(marker);
    while (at !== -1) {
      var before = at > 0 ? decoded.charAt(at - 1) : '';
      if (!queryOnly || before === '?' || before === '&') {
        var id = idAt(at + marker.length);
        if (id.length >= 20) return id;
      }
      at = decoded.indexOf(marker, at + 1);
    }
    return null;
  }

  var found = afterMarker('/file/d/', false) || afterMarker('/d/', false) || afterMarker('id=', true);
  if (found) return found;
  if (decoded.length >= 28 && decoded.length <= 44 && idAt(0).length === decoded.length) return decoded;
  return null;
}

/**
 * 公開リンクのファイルを手元に保存する URL。Drive のファイルの URL でなければ空文字（ボタンを出さない）。
 * https://drive.google.com/ で始まる URL だけを受け付ける（他のサイトへのリンクを作らない）。
 * @param {unknown} url
 * @returns {string}
 */
export function buildDriveDownloadUrl(url) {
  if (typeof url !== 'string') return '';
  var raw = url.trim();
  var prefix = 'https://drive.google.com/';
  if (raw.slice(0, prefix.length).toLowerCase() !== prefix) return '';
  var rest = raw.slice(prefix.length);
  // ID だけの文字列を URL とみなさないよう、パスか ?id= から取り出せたときだけ
  if (rest.indexOf('d/') === -1 && rest.indexOf('id=') === -1) return '';
  var id = extractDriveFileId(raw);
  if (!id || id.length < 20) return '';
  return prefix + 'uc?export=download&id=' + id;
}

/** GAS へ注入するソース（private 規約のため末尾 _ の名前にする） */
export function serializeDriveFileForGas() {
  return extractDriveFileId.toString().replace('function extractDriveFileId(', 'function extractDriveFileId_(');
}
