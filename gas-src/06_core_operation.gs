// ── 操作ID と操作記録（2026-12-19・データ・IF §15・TRD §3.3 W1〜W3・W6・docs/340 段 1）────────────
//
// 全機能の書き込みが共有する部品。会員種別の移行（docs/316 §6）の形を、機能に依らない形にした。
//   1. 同じ操作ID の完了の記録があれば、本体を実行せずに記録した結果を返す（冪等・W3）
//   2. 本体は書き込み計画（tx）に予約するだけ。確かめるのはすべて予約の前（W1）
//   3. 本体の行と完了の記録を、Sheets API の 1 回の一括書き込みで書く（全部か無しか・W2）
//   4. 拒否は「データは変わっていません」、結果が不明なら完了の記録を API で読み、それでも見えなければ止める
//
// 鍵（LockService）はここでは取らない。上限を数える操作は呼ぶ側が「確かめる＋書く」の間だけ鍵を持つ（W7）。
// メール・Chat・キャッシュの消去は、ここが返った後で、呼ぶ側が鍵の外で行う（W5）。
// ※ build pruner の罠を避けるため、正規表現リテラルと引数名 action を使わない（gas-admin-tool §4）。

var OPERATION_RECORD_TABLE_ = 'T_操作記録';
var OPERATION_RECORD_RETENTION_DAYS_ = 90; // データ・IF §15.4

// 操作ID の形: 8〜64 文字の英数字とハイフン（画面が作る UUID）。空・形違いは受け付けない（fail-closed）
function normalizeOperationId_(raw) {
  var s = String(raw == null ? '' : raw).trim();
  if (!s) throw new Error('操作IDがありません。画面を開き直してから、もう一度お試しください。');
  if (s.length < 8 || s.length > 64) throw new Error('操作IDの形式が正しくありません。');
  for (var i = 0; i < s.length; i += 1) {
    var ch = s.charCodeAt(i);
    var ok = (ch >= 48 && ch <= 57) || (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 45;
    if (!ok) throw new Error('操作IDの形式が正しくありません。');
  }
  return s;
}

// 完了の記録を探す（SpreadsheetApp で読む。一括書き込みより前・別の実行でだけ使う）。
// 表が無いときは「記録が無い」ではなく確かめられないので止める（W6）
function findOperationRecord_(ss, operationId) {
  if (!ss.getSheetByName(OPERATION_RECORD_TABLE_)) {
    throw new Error('操作記録の表（' + OPERATION_RECORD_TABLE_ + '）がありません。管理者に連絡してください。');
  }
  var rows = getRowsAsObjects_(ss, OPERATION_RECORD_TABLE_);
  for (var i = 0; i < rows.length; i += 1) {
    if (String(rows[i]['操作ID'] || '') === operationId) return rows[i];
  }
  return null;
}

function operationRecordResult_(record) {
  try {
    return JSON.parse(String(record['結果JSON'] || '{}')) || {};
  } catch (e) {
    return {};
  }
}

// 完了の記録を書き込み計画に予約する（本体と同じ 1 回の一括書き込みに入る）
function txRecordOperation_(tx, ctx, result) {
  txAppend_(tx, OPERATION_RECORD_TABLE_, {
    '操作ID': ctx.operationId,
    'action': ctx.actionName,
    '境界': ctx.boundary,
    '実行者': ctx.actorId || '',
    '結果JSON': JSON.stringify(result || {}),
    '実行日時': new Date().toISOString(),
  });
}

// 一括書き込みの結果が不明（5xx・応答なし）のとき、記録の表の A 列を Sheets API で読んで確かめる。
// 同じ実行の SpreadsheetApp は一括書き込みの後の内容を返さない（docs/317 P0）ので API で読む。
// 見えないだけでは未実行と断定しない（UNKNOWN を返す・docs/316 §6）
function confirmRecordAppliedViaApi_(ss, tableName, id) {
  try {
    var range = encodeURIComponent("'" + tableName + "'!A:A");
    var res = UrlFetchApp.fetch('https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(ss.getId()) + '/values/' + range, {
      method: 'get',
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) return 'UNKNOWN';
    var values = (JSON.parse(res.getContentText() || '{}').values) || [];
    for (var i = 0; i < values.length; i += 1) if (String(values[i][0] || '') === id) return 'APPLIED';
    return 'UNKNOWN';
  } catch (e) {
    return 'UNKNOWN';
  }
}

/**
 * 記録つきで 1 つの操作を実行する。
 * ctx: { ss, operationId（normalizeOperationId_ 済み）, actionName, boundary, actorId }
 * planFn(tx): 確かめてから書き込み計画に予約し、画面を進める結果（個人情報を入れない）を返す。DB に直接書かない。
 * 戻り値: { result, alreadyApplied, operationId }
 */
function runRecordedOperation_(ctx, planFn) {
  // ctx.timing（任意）: 計測用に各段の終わりの時刻を入れる。結果には影響しない
  var marks = ctx.timing || {};
  // ctx.operationRows（任意）: 同じ鍵の中で読んだばかりの操作記録の行。あればそれから探す（表を読み直さない）
  var previous = null;
  if (ctx.operationRows) {
    for (var r = 0; r < ctx.operationRows.length; r += 1) {
      if (String(ctx.operationRows[r]['操作ID'] || '') === ctx.operationId) { previous = ctx.operationRows[r]; break; }
    }
  } else {
    previous = findOperationRecord_(ctx.ss, ctx.operationId);
  }
  marks.opRecordLookedUp = Date.now();
  if (previous) {
    // 同じ操作ID が別の操作・別の人・別の境界で届いた（画面の不具合か、使い回し）。記録を他人に見せない
    if (String(previous['action'] || '') !== ctx.actionName
        || String(previous['境界'] || '') !== ctx.boundary
        || String(previous['実行者'] || '') !== String(ctx.actorId || '')) {
      throw new Error('この操作IDは別の操作で使われています。画面を開き直してから、もう一度お試しください。');
    }
    return { result: operationRecordResult_(previous), alreadyApplied: true, operationId: ctx.operationId };
  }
  var tx = createSheetWriteTx_(ctx.ss);
  // ctx.headers（任意）: 同じ鍵の中で読んだばかりの見出し（表名 → 見出しの配列）。あれば表ごとに読み直さない
  if (ctx.headers) {
    for (var hName in ctx.headers) {
      if (Object.prototype.hasOwnProperty.call(ctx.headers, hName) && ctx.headers[hName] && ctx.headers[hName].length) {
        tx.headers[hName] = ctx.headers[hName].slice();
      }
    }
  }
  var result = planFn(tx) || {};
  txRecordOperation_(tx, ctx, result);
  marks.planned = Date.now();
  var commit = txCommit_(tx);
  marks.commitCalled = Date.now();
  if (commit.status === 'UNKNOWN' && confirmRecordAppliedViaApi_(ctx.ss, OPERATION_RECORD_TABLE_, ctx.operationId) === 'APPLIED') {
    commit.status = 'APPLIED';
  }
  if (commit.status === 'NOT_APPLIED') {
    throw new Error('反映できませんでした。データは変わっていません。時間をおいて、もう一度お試しください。');
  }
  if (commit.status !== 'APPLIED') {
    throw new Error('結果を確認できませんでした（操作ID: ' + ctx.operationId + '）。画面を開き直して状態を確かめてから、必要な場合だけもう一度お試しください。');
  }
  return { result: result, alreadyApplied: false, operationId: ctx.operationId };
}

// 計画の中で断る（データは変わっていない）ときに投げる。呼ぶ側は e.operationRefusal を答えとしてそのまま返す。
// 断りの形（{ success:false, error } など）は機能ごとに今の形を保つ（2026-12-19・docs/340 §9.5）
function operationRefusal_(answer) {
  var e = new Error(String(answer && answer.error || 'refused'));
  e.operationRefusal = answer;
  return e;
}

/**
 * 操作記録を付けない書き込みを 1 回の一括書き込みで書く（TRD §3.3 W2・データ・IF §15.1 の対象外の操作）。
 * 1 行の上書き保存のように、2 回書いても結果が同じものに使う。結果が不明なら、送り直してよいことを伝えて止める。
 */
function commitUnrecordedWrite_(tx) {
  var commit = txCommit_(tx);
  if (commit.status === 'NOT_APPLIED') {
    throw new Error('反映できませんでした。データは変わっていません。時間をおいて、もう一度お試しください。');
  }
  if (commit.status !== 'APPLIED') {
    throw new Error('保存できたかを確認できませんでした。画面を開き直して内容を確かめてから、必要な場合だけもう一度保存してください。');
  }
  return commit;
}

// 実行者: サーバーが確かめた本人だけを使う（payload の申告は信じない）。
// 管理はログインID、会員は職員ID（事業所の職員）か会員ID、公開は空
function operationActorOf_(parsedPayload) {
  var p = parsedPayload || {};
  if (APP_SECURITY_BOUNDARY === 'admin') {
    var loginId = p.__adminSession && p.__adminSession.loginId ? String(p.__adminSession.loginId) : '';
    if (!loginId) throw new Error('操作した本人を確かめられません。ログインし直してください。');
    return 'A:' + loginId;
  }
  if (APP_SECURITY_BOUNDARY === 'member') {
    var ms = p.__memberSession || null;
    if (ms && ms.staffId) return 'S:' + String(ms.staffId);
    if (ms && ms.memberId) return 'M:' + String(ms.memberId);
    throw new Error('操作した本人を確かめられません。ログインし直してください。');
  }
  return '';
}

// 結果の照会（読むだけ・画面が通信の失敗のときだけ呼ぶ）。同じ境界・同じ人の記録にだけ答える
function getOperationResult_(parsedPayload) {
  var operationId = normalizeOperationId_(parsedPayload && parsedPayload.operationId);
  var actorId = operationActorOf_(parsedPayload);
  var record = findOperationRecord_(getOrCreateDatabase_(), operationId);
  if (!record || String(record['境界'] || '') !== APP_SECURITY_BOUNDARY || String(record['実行者'] || '') !== actorId) {
    return { found: false, operationId: operationId };
  }
  return { found: true, operationId: operationId, result: operationRecordResult_(record) };
}

// 保持期間（90 日）を過ぎた操作記録を物理削除する（日次ジョブ dailyWithdrawalPolicyTrigger から・データ・IF §15.4）。
// 実行日時が読めない行は消さない（確かめられないものは消さない）。表がまだ無い（スキーマ整備の前）なら何もしない
function purgeExpiredOperationRecords_(ss, now) {
  var sheet = ss.getSheetByName(OPERATION_RECORD_TABLE_);
  if (!sheet) return { removed: 0, skipped: 'no_table' };
  var limitMs = now.getTime() - OPERATION_RECORD_RETENTION_DAYS_ * 24 * 60 * 60 * 1000;
  var taken = takeRowsByMatch_(sheet, function(row) {
    var raw = row['実行日時'];
    var ms = Object.prototype.toString.call(raw) === '[object Date]' ? raw.getTime() : Date.parse(String(raw || ''));
    return !isNaN(ms) && ms < limitMs;
  });
  return { removed: taken.length };
}
