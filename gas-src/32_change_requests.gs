// gas-src/32_change_requests.gs — 変更申請の承認・却下。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

// ── 管理者: 変更申請一覧取得 ──────────────────────────────────────────────────
function getAdminChangeRequests_(payload) {
  var ss = getOrCreateDatabase_();
  var rows = getRowsAsObjects_(ss, 'T_変更申請').filter(function(r) {
    return !toBoolean_(r['削除フラグ']);
  });

  var statusFilter = String(payload.status || '').trim();
  var memberTypeFilter = String(payload.memberType || '').trim();
  var requestTypeFilter = String(payload.requestType || '').trim();

  if (statusFilter) rows = rows.filter(function(r) { return String(r['申請状態コード'] || '') === statusFilter; });
  if (memberTypeFilter) rows = rows.filter(function(r) { return String(r['会員種別コード'] || '') === memberTypeFilter; });
  if (requestTypeFilter) rows = rows.filter(function(r) { return String(r['申請種別コード'] || '') === requestTypeFilter; });

  // 新しい順
  rows.sort(function(a, b) {
    return String(b['申請日時'] || '') > String(a['申請日時'] || '') ? 1 : -1;
  });

  // docs/307 F21（2026-10-25）: 未処理の変更には今の値を付ける。以前は変更後の値しか出ず、何が何に変わるか分からなかった。
  // 処理済みの申請には付けない（今の値は既に変更後になっている）。
  var isPendingChange = function(r) {
    return String(r['申請状態コード'] || '') === 'PENDING' && String(r['申請種別コード'] || '') !== 'MEMBER_APPLICATION';
  };
  var membersById = {};
  var staffById = {};
  if (rows.some(isPendingChange)) {
    getRowsAsObjects_(ss, 'T_会員').forEach(function(m) { membersById[String(m['会員ID'] || '')] = m; });
    getRowsAsObjects_(ss, 'T_事業所職員').forEach(function(s) { staffById[String(s['職員ID'] || '')] = s; });
  }

  return rows.map(function(r) {
    var changeData = {};
    try { changeData = JSON.parse(String(r['申請内容JSON'] || '{}')); } catch(e) {}
    var current = isPendingChange(r)
      ? buildChangeRequestCurrentValues_(changeData, membersById[String(r['会員ID'] || '')], staffById)
      : null;
    return {
      current: current,
      requestId: String(r['申請ID'] || ''),
      memberId: String(r['会員ID'] || ''),
      memberType: String(r['会員種別コード'] || ''),
      requestType: String(r['申請種別コード'] || ''),
      status: String(r['申請状態コード'] || ''),
      contactEmail: String(r['連絡先メールアドレス'] || ''),
      applicantName: String(r['申請者表示名'] || ''),
      requestedAt: String(r['申請日時'] || ''),
      processedAt: String(r['処理日時'] || ''),
      processedByEmail: String(r['処理者メールアドレス'] || ''),
      processNote: String(r['処理備考'] || ''),
      changeData: changeData,
    };
  });
}

// ── 管理者: 変更申請を承認し変更を適用 ─────────────────────────────────────────
// 変更申請の承認・却下は 1 件ずつ順に処理する（2026-10-14・docs/307 SX）。
// 以前は排他が無く、二人の管理者が同じ申請をほぼ同時に承認すると、どちらも「未処理」を読んで
// 二重に反映しえた（職員の二重追加・認証アカウントの二重発行）。状態の確認から書き込みまでをロックの中で行う。
// 入会申込の作成（入会の承認の計画 changeRequestPlanApproveMemberApplication_ が呼ぶ）は承認からしか呼ばれないので、ロックはここで一度だけ取る
// （同じスクリプトロックを内側でもう一度取って解放すると、外側のロックまで外れる）。
function withChangeRequestDecisionLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    return { success: false, error: 'ほかの承認・却下を処理しています。少し待ってから、もう一度お試しください。' };
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

// 承認の入口（2026-12-20・docs/340 §9.5・段 4 の 2 回目〜5 回目）。鍵はここで取り、却下と同じく入口では取らない。
// どの申請種別も鍵の中で 1 回の一括書き込みまで済ませ、キャッシュの消去・監査ログ・メール・Chat は鍵を手放してから行う（W5）。
function approveChangeRequestWithLock_(payload) {
  var after = {};
  var answer = withChangeRequestDecisionLock_(function() { return approveAdminChangeRequest_(payload, after); });
  if (after.finish && answer && answer.success === true) {
    var finishType = after.finish.requestType;
    if (finishType === 'WITHDRAWAL') changeRequestFinishWithdrawalApproval_(after.finish, answer);
    else if (finishType === 'MEMBER_APPLICATION') changeRequestFinishMemberApplicationApproval_(after.finish, answer);
    else if (finishType === 'MEMBER_UPDATE') changeRequestFinishMemberUpdateApproval_(after.finish, answer);
    else changeRequestFinishStaffChangeApproval_(after.finish, answer);
  }
  return answer;
}

// 計画と 1 回の一括書き込みで承認する申請種別（全申請種別・操作ID 必須・データ・IF §15.6）。
// ここに無い申請種別は承認しない（公開の受付が作るのはこの 5 種だけ。以前は何も反映せずに APPROVED にしていた）
var CHANGE_REQUEST_RECORDED_APPROVAL_TYPES_ = ['WITHDRAWAL', 'STAFF_REMOVE', 'STAFF_ADD', 'MEMBER_APPLICATION', 'MEMBER_UPDATE'];

// 承認の本体。鍵（withChangeRequestDecisionLock_）の中で approveChangeRequestWithLock_ からだけ呼ぶ。
// after: 鍵を手放した後に行う作用を受け取る箱
function approveAdminChangeRequest_(payload, after) {
  var requestId = String(payload.requestId || '').trim();
  if (!requestId) return { success: false, error: '申請IDが必要です' };
  var adminSession = payload.__adminSession;
  // v367: checkAdminBySession_() の戻り値は loginId (email)。`email` キーは存在しない
  if (!adminSession || !adminSession.loginId) return { success: false, error: 'unauthorized' };

  var ss = getOrCreateDatabase_();
  var sheet = ss.getSheetByName('T_変更申請');
  if (!sheet) return { success: false, error: 'テーブルが見つかりません' };

  var found = findRowByColumnValue_(sheet, '申請ID', requestId);
  if (!found) return { success: false, error: '申請が見つかりません' };

  // 状態の確認は操作記録を見た後で（計画の中で）行う（同じ操作ID の 2 回目は、申請がもう APPROVED でも前の結果を返すため）
  var requestType = String(found.row[found.columns['申請種別コード']] || '');
  if (CHANGE_REQUEST_RECORDED_APPROVAL_TYPES_.indexOf(requestType) < 0) {
    return { success: false, error: 'この申請種別は承認できません（' + requestType + '）' };
  }
  if (!after) throw new Error('承認は approveChangeRequestWithLock_ から呼んでください。');
  return changeRequestApproveRecorded_(ss, found, payload, adminSession, after, requestType);
}

// ── 計画と 1 回の一括書き込みで承認する（2026-12-20・docs/340 §9.5・段 4 の 2 回目〜5 回目・E1・E2・TRD §3.3 W1〜W3・W5・データ・IF §15.6）──
// 退会: 会員の行（updateMember_ → saveMemberCore_ が保存するのと同じ値）・認証アカウントの停止（即時退会）。
// 職員の除籍: 職員の行（removeStaffFromOffice_ と同じ値）・その職員の認証アカウントの停止。
// 職員の追加: 職員の行と認証アカウントの行（addApprovedStaffMember_・ensureStaffAuthAccount_ と同じ値）。
// 入会: 会員・職員・認証アカウントの行（createMemberApplicationDirectLocked_）。
// 情報変更: 会員の行・会員のログインID・職員の追加・除籍・情報変更（職員のログインID を含む）。
// どれも申請の APPROVED・操作記録と 1 回の一括書き込みで書く。以前は表ごとに別々に書き、途中で止まると
// 「会員・職員は変わったのに申請は審査待ち」が残った。鍵の中で呼ぶ。断るとき（処理済みなど）は以前と同じ { success:false, error } を返す
function changeRequestApproveRecorded_(ss, found, payload, adminSession, after, requestType) {
  var operationId = normalizeOperationId_(payload.operationId);
  var actorId = operationActorOf_(payload);
  // adminSession は職員の情報変更（updateStaff_ の番号の緩和の判定）にだけ渡す。操作記録には入れない
  var input = { requestId: String(payload.requestId || '').trim(), processorLoginId: adminSession.loginId, note: String(payload.note || ''), adminSession: adminSession };
  var info = { ss: ss, requestType: requestType, processorName: adminSession.displayName || adminSession.loginId || '事務局' };
  var planFns = {
    WITHDRAWAL: changeRequestPlanApproveWithdrawal_,
    MEMBER_APPLICATION: changeRequestPlanApproveMemberApplication_,
    MEMBER_UPDATE: changeRequestPlanApproveMemberUpdate_,
    STAFF_ADD: changeRequestPlanApproveStaffChange_,
    STAFF_REMOVE: changeRequestPlanApproveStaffChange_,
  };
  var planFn = planFns[requestType];
  var ran;
  try {
    ran = runRecordedOperation_({
      ss: ss, operationId: operationId, actionName: 'approveAdminChangeRequest', boundary: APP_SECURITY_BOUNDARY, actorId: actorId,
    }, function(tx) {
      return planFn(tx, ss, found, input, new Date().toISOString(), info);
    });
  } catch (e) {
    if (e && e.operationRefusal) return e.operationRefusal;
    throw e;
  }
  // 同じ操作ID の 2 回目は、キャッシュ・監査ログ・メール・Chat をもう一度出さない
  if (!ran.alreadyApplied) after.finish = info;
  var answer = {};
  Object.keys(ran.result || {}).forEach(function(k) { answer[k] = ran.result[k]; });
  answer.operationId = operationId;
  answer.alreadyApplied = !!ran.alreadyApplied;
  return answer;
}

// 申請の行を処理済みにする差分セル（状態・処理日時・処理者・備考・更新日時）を予約する。承認と却下で共有
function changeRequestPlanDecisionRow_(tx, found, input, nowIso, status) {
  var cols = found.columns;
  var next = found.row.slice();
  next[cols['申請状態コード']] = status;
  next[cols['処理日時']] = nowIso;
  next[cols['処理者メールアドレス']] = input.processorLoginId; // v367: email→loginId
  next[cols['処理備考']] = input.note;
  next[cols['更新日時']] = nowIso;
  txUpdateRow_(tx, 'T_変更申請', found.rowNumber, found.row, next);
}

// 職員数の上限・番号の重なり・代表者の除籍を、何かを書き込む前に申請全体で確かめる。断る理由（文字列）か '' を返す。
// 職員の除籍・追加の計画（changeRequestPlanApproveStaffChange_）と、情報変更の計画（changeRequestPlanApproveMemberUpdate_）が使う
function changeRequestStaffPrecheckError_(ss, memberId, requestType, changeData) {
  // 職員数の上限は、何かを書き込む前に申請全体で確かめる。超える申請は承認せず差し戻してもらう
  // （2026-10-13 operator 判断）。以前は 1 人ずつ追加して超えた分だけ黙って飛ばし、申請は承認済に
  // なっていた。公開ポータルは在籍人数を見せないので、ここが上限の唯一の関門になる。
  // 追加は除籍より先に適用されるため、同じ申請の除籍分は差し引かない。
  var staffAddCount = (requestType === 'MEMBER_UPDATE' || requestType === 'STAFF_ADD')
    ? (changeData.staffAdd || []).length : 0;
  if (staffAddCount > 0) {
    // 2026-10-13 operator 判断: 追加する職員の介護支援専門員番号が既存の会員・職員と重なるときは承認で止める。
    var addCmConflicts = findCareManagerRegistrationConflicts_(buildMemberApplicationRegistrationIndex_(ss),
      (changeData.staffAdd || []).map(function(sa) { return sa && sa.careManagerNumber; }));
    if (addCmConflicts.length > 0) {
      return addCmConflicts.join('\n') + '\n' + CARE_MANAGER_CONFLICT_GUIDANCE_;
    }
    var staffLimitInfo = getBusinessStaffLimitInfo_(ss, memberId);
    if (staffLimitInfo.limit > 0 && staffLimitInfo.enrolled + staffAddCount > staffLimitInfo.limit) {
      return '職員数の上限を超えるため承認できません（在籍 ' + staffLimitInfo.enrolled
        + ' 名＋追加 ' + staffAddCount + ' 名、上限 ' + staffLimitInfo.limit + ' 名）。申請を差し戻してください。';
    }
  }

  // 2026-10-13: 代表者の除籍は、何かを書き込む前に止める。以前は適用の途中で removeStaffFromOffice_ が
  // 例外を投げ、会員情報と職員追加だけが書き込まれたまま申請が PENDING に残った（再承認で重複エラー）。
  var removeTargets = (requestType === 'MEMBER_UPDATE' || requestType === 'STAFF_REMOVE') ? (changeData.staffRemove || []) : [];
  if (removeTargets.length > 0) {
    var staffRowsForRemoveCheck = getRowsAsObjects_(ss, 'T_事業所職員');
    for (var rti = 0; rti < removeTargets.length; rti++) {
      var rtMatches = findPublicEnrolledStaffByIdentity_(staffRowsForRemoveCheck, memberId, removeTargets[rti]);
      if (rtMatches.length === 1 && String(rtMatches[0]['職員権限コード'] || '') === 'REPRESENTATIVE') {
        return '除籍の対象に代表者（' + joinHumanNameParts_(rtMatches[0]['姓'], rtMatches[0]['名']).trim()
          + '）が含まれています。代表者の変更は事務局で行ってから、申請を差し戻してください。';
      }
    }
  }
  return '';
}

// 申請の職員を除籍する（氏名と番号で在籍職員を 1 人に特定できた分だけ）。除籍した人数を返す。
// planTx を渡すと書き込み計画に積む（職員の除籍・情報変更の承認。承認はどれも計画を渡す）。
// 職員の行は先に 1 回だけ読む（v376.9 perf）。同じ職員が 2 回書かれていたら、2 回目は特定できなかったとして知らせる
// （以前の職員の除籍だけの申請は 1 人ずつ書いて読み直していたので、2 回目は在籍の職員として見つからなかった）
function changeRequestRemoveStaff_(ss, memberId, staffRemove, chatAnomalies, planTx) {
  var targets = staffRemove || [];
  if (targets.length === 0) return 0;
  var allStaffRows = getRowsAsObjects_(ss, 'T_事業所職員');
  var done = {};
  var removedCount = 0;
  for (var k = 0; k < targets.length; k++) {
    var matches = findPublicEnrolledStaffByIdentity_(allStaffRows, memberId, targets[k]);
    var staffId = matches.length === 1 ? String(matches[0]['職員ID'] || '') : '';
    if (matches.length === 1 && !done[staffId]) {
      if (staffId) {
        removeStaffFromOffice_({ memberId: memberId, staffId: staffId }, planTx);
        done[staffId] = true;
        removedCount++;
      }
    } else {
      // 受付時には照合できていた職員が、承認までに変わった（改姓・除籍済み等）。黙って飛ばさない。
      chatAnomalies.push('除籍する職員を特定できなかったため、除籍しませんでした。管理画面で確認してください。');
    }
  }
  return removedCount;
}

// 職員の除籍・追加の承認の書き込み計画（2026-12-20・段 4 の 3 回目）: 申請を確かめ、職員と認証アカウントの変更と
// 申請の行の差分セルを予約する（DB には書かない・W1）。職員の値は管理画面の除籍・承認の職員追加と同じ関数で作る。
// 情報変更の計画（changeRequestPlanApproveMemberUpdate_・段 4 の 5 回目）も、changeRequestStaffPrecheckError_・applyApprovedStaffAdds_・changeRequestRemoveStaff_ に
// 同じ計画を渡して職員の部分を使う
function changeRequestPlanApproveStaffChange_(tx, ss, found, input, nowIso, info) {
  var cols = found.columns;
  requireColumns_(cols, CHANGE_REQUEST_DECISION_COLUMNS_);
  var row = found.row;
  var statusVal = String(row[cols['申請状態コード']] || '');
  if (statusVal !== 'PENDING') {
    throw operationRefusal_({ success: false, error: 'この申請はすでに処理済みです（' + statusVal + '）' });
  }
  var cell = function(name) { return cols[name] == null ? '' : String(row[cols[name]] || ''); };
  var memberId = cell('会員ID');
  var requestType = cell('申請種別コード');
  var applicantName = cell('申請者表示名');
  var changeData = {};
  try { changeData = JSON.parse(cell('申請内容JSON') || '{}'); } catch (e) {}
  var precheckError = changeRequestStaffPrecheckError_(ss, memberId, requestType, changeData);
  if (precheckError) throw operationRefusal_({ success: false, error: precheckError });

  var chatAnomalies = [];
  var summary = {};
  if (requestType === 'STAFF_ADD') {
    var staffAdd = changeData.staffAdd || [];
    var approvalResult = {};
    info.addedStaff = applyApprovedStaffAdds_(ss, memberId, applicantName, staffAdd, approvalResult, chatAnomalies, tx);
    var addedCount = (approvalResult.staffAddResults || []).filter(function(r) { return r && r.success !== false; }).length;
    summary = { staffAdded: addedCount, staffAddSkipped: staffAdd.length - addedCount };
  } else {
    var staffRemove = changeData.staffRemove || [];
    var removedCount = changeRequestRemoveStaff_(ss, memberId, staffRemove, chatAnomalies, tx);
    summary = { staffRemoved: removedCount, staffRemoveSkipped: staffRemove.length - removedCount };
  }
  changeRequestPlanDecisionRow_(tx, found, input, nowIso, 'APPROVED');

  info.requestId = input.requestId;
  info.memberId = memberId;
  info.memberType = cell('会員種別コード');
  info.contactEmail = cell('連絡先メールアドレス');
  info.applicantName = applicantName;
  info.changeData = changeData;
  info.now = nowIso;
  info.chatAnomalies = chatAnomalies;
  // 操作記録に残す結果（個人情報を入れない・データ・IF §15.4）。反映できなかった内容の詳しい説明（職員の氏名を含む）は
  // 新しく書いたときの応答にだけ返す（changeRequestFinishStaffChangeApproval_）
  return {
    success: true,
    requestId: input.requestId,
    result: summary,
    warnings: chatAnomalies.length > 0
      ? ['反映できなかった内容が ' + chatAnomalies.length + ' 件あります。Chat の要確認と申請内容を確認してください。']
      : [],
    memberMailHeld: chatAnomalies.length > 0,
  };
}

// 職員の除籍・追加の承認が書けた後の作用（鍵の外・新しく書いたときだけ）。どれが失敗しても承認は取り消さない（W5）。
// 職員の除籍・追加は今も監査ログを書かない（管理画面の除籍・承認の職員追加と同じ）
function changeRequestFinishStaffChangeApproval_(info, answer) {
  var ss = info.ss;
  // removeStaffFromOffice_・addApprovedStaffMember_ が書くたびに消していたものと、承認が消すもの
  clearAllDataCache_();
  clearAdminDashboardCache_();
  clearTrainingManagementCache_();
  var anomalies = info.chatAnomalies;
  // 追加できた職員と代表者への案内メール（送れなかった分は anomalies に積む・今どおり）
  if (info.addedStaff && info.addedStaff.length > 0) {
    try {
      changeRequestSendStaffAddMails_(ss, info.memberId, info.applicantName, info.addedStaff, anomalies);
    } catch (eStaffMail) {
      Logger.log('[approveStaffChange] staff add mails failed: ' + eStaffMail.message);
      anomalies.push('職員追加の案内メールを送れませんでした。');
    }
  }
  // 反映できなかった内容（案内メールを含む）は管理者の画面へ返し、申請者への承認メールを止める（2026-10-13・今どおり）
  var memberMailHeld = anomalies.length > 0;
  answer.warnings = anomalies;
  answer.memberMailHeld = memberMailHeld;
  if (!memberMailHeld) {
    try {
      sendApprovalNotificationMail_(ss, {
        contactEmail: info.contactEmail,
        applicantName: info.applicantName,
        requestId: info.requestId,
        requestType: info.requestType,
        memberTypeLabel: memberTypeLabel_(info.memberType),
        processorName: info.processorName,
        changeSummary: buildChangeSummaryText_(info.changeData, info.requestType),
      });
    } catch (eApproval) {
      Logger.log('[approveStaffChange] approval mail failed: ' + eApproval.message);
      answer.mailFailed = true;
    }
  }
  var chatDetails = function(anomaly) {
    return {
      memberName: info.applicantName,
      memberType: info.memberType,
      '手続種別': chatMembershipRequestTypeLabel_(info.requestType, info.changeData.withdrawalMethod),
      '申請ID': info.requestId,
      '日時': info.now,
      '変更内容': anomaly ? '' : buildChangeSummaryText_(info.changeData, info.requestType),
      '異常内容': anomaly,
    };
  };
  try {
    notifyMembershipChatForMember_(ss, 'FINAL', info.memberId, chatDetails(''));
    if (anomalies.length > 0) notifyMembershipChatForMember_(ss, 'ANOMALY', info.memberId, chatDetails(anomalies.join('\n')));
  } catch (eChat) {
    Logger.log('[approveStaffChange] chat failed: ' + eChat.message);
  }
}

// 入会の承認の書き込み計画（2026-12-20・段 4 の 4 回目・docs/340 §9.1）: 申請を確かめ、会員・職員（事業所）・認証アカウントの行と
// 申請の行の差分セルを予約する（DB には書かない・W1）。会員の値・確かめる内容は createMemberApplicationDirectLocked_ が以前と同じに作る。
// 以前は会員・職員・認証アカウントを appendRow で 1 行ずつ書いてから APPROVED を書いていたので、途中で止まると会員だけが残り、
// 承認し直すと会員がもう 1 人できた（番号を持たない事業所・賛助会員は番号の重なりの検査でも止まらない）。
// 初期パスワードの平文は info.credentialMails にだけ置き、操作記録・応答に入れない（データ・IF §15.4）
function changeRequestPlanApproveMemberApplication_(tx, ss, found, input, nowIso, info) {
  var cols = found.columns;
  requireColumns_(cols, CHANGE_REQUEST_DECISION_COLUMNS_);
  var row = found.row;
  var statusVal = String(row[cols['申請状態コード']] || '');
  if (statusVal !== 'PENDING') {
    throw operationRefusal_({ success: false, error: 'この申請はすでに処理済みです（' + statusVal + '）' });
  }
  var cell = function(name) { return cols[name] == null ? '' : String(row[cols[name]] || ''); };
  var changeData = {};
  try { changeData = JSON.parse(cell('申請内容JSON') || '{}'); } catch (e) {}
  // 確かめて断るときは、以前と同じく例外の文面で止める（まだ何も書いていない）
  var planned = createMemberApplicationDirectLocked_(changeData.applicationPayload || {}, tx);
  changeRequestPlanDecisionRow_(tx, found, input, nowIso, 'APPROVED');

  info.requestId = input.requestId;
  info.memberId = planned.result.memberId;
  info.memberType = cell('会員種別コード');
  info.contactEmail = cell('連絡先メールアドレス');
  info.applicantName = cell('申請者表示名');
  info.changeData = changeData;
  info.now = nowIso;
  info.credentialMails = planned.credentialMails;
  // 操作記録に残す結果（会員ID と職員の人数だけ。ログインID・パスワード・氏名を入れない・データ・IF §15.4・§15.6）
  return {
    success: true,
    requestId: input.requestId,
    result: { created: true, memberId: planned.result.memberId, staffCount: planned.result.staffCount },
    warnings: [],
    memberMailHeld: false,
  };
}

// 入会の承認が書けた後の作用（鍵の外・新しく書いたときだけ）。どれが失敗しても承認は取り消さない（W5）。
// 入会の承認は以前から監査ログを書かない
function changeRequestFinishMemberApplicationApproval_(info, answer) {
  var ss = info.ss;
  // 以前の入会申込の作成と承認が消していたもの
  clearAllDataCache_();
  clearAdminDashboardCache_();
  // 認証情報メール（初期パスワードつき）。送れなかった分は画面に mailFailed で知らせる（管理画面の資格情報発行で出し直す）
  var mailOutcome = sendMemberApplicationCredentialMails_(info.credentialMails);
  info.credentialMails = null;
  var resultWithMail = {};
  Object.keys(answer.result || {}).forEach(function(k) { resultWithMail[k] = answer.result[k]; });
  resultWithMail.emailsSent = mailOutcome.emailsSent;
  resultWithMail.emailsSuppressed = mailOutcome.emailsSuppressed;
  answer.result = resultWithMail;
  if (mailOutcome.failed > 0) answer.mailFailed = true;
  // v368: 申請者への承認通知メール
  try {
    sendApprovalNotificationMail_(ss, {
      contactEmail: info.contactEmail,
      applicantName: info.applicantName,
      requestId: info.requestId,
      requestType: 'MEMBER_APPLICATION',
      memberTypeLabel: memberTypeLabel_(info.memberType),
      processorName: info.processorName,
      changeSummary: buildChangeSummaryText_(info.changeData, 'MEMBER_APPLICATION'),
    });
  } catch (eApproval) {
    Logger.log('[approveMemberApplication] approval mail failed: ' + eApproval.message);
    answer.mailFailed = true;
  }
  // 新しい会員の行は一括書き込みの後で同じ実行からは見えないことがある（TRD §3.3 W2）。見えなければ申請者名と種別で知らせる
  try {
    notifyMembershipChatForMember_(ss, 'FINAL', info.memberId, {
      memberName: info.applicantName,
      memberType: info.memberType,
      '手続種別': chatMembershipRequestTypeLabel_('MEMBER_APPLICATION', info.changeData.withdrawalMethod),
      '申請ID': info.requestId,
      '日時': info.now,
      '変更内容': buildChangeSummaryText_(info.changeData, 'MEMBER_APPLICATION'),
      '異常内容': '',
    });
  } catch (eChat) {
    Logger.log('[approveMemberApplication] final chat failed: ' + eChat.message);
  }
}

// 退会の承認の書き込み計画: 申請を確かめ、会員の行（退会予定・即時退会）と認証アカウントの停止（即時退会）と
// 申請の行の差分セルを予約する（DB には書かない・W1）。会員の検証は saveMemberCore_ のものをそのまま通す
function changeRequestPlanApproveWithdrawal_(tx, ss, found, input, nowIso, info) {
  var cols = found.columns;
  requireColumns_(cols, CHANGE_REQUEST_DECISION_COLUMNS_);
  var row = found.row;
  var statusVal = String(row[cols['申請状態コード']] || '');
  if (statusVal !== 'PENDING') {
    throw operationRefusal_({ success: false, error: 'この申請はすでに処理済みです（' + statusVal + '）' });
  }
  var cell = function(name) { return cols[name] == null ? '' : String(row[cols[name]] || ''); };
  var memberId = cell('会員ID');
  var changeData = {};
  try { changeData = JSON.parse(cell('申請内容JSON') || '{}'); } catch (e) {}
  var withdrawalMethod = String(changeData.withdrawalMethod || 'FISCAL_YEAR_END');
  var memberOptions = { skipAdminCheck: true, ss: ss, auditActor: input.processorLoginId, planTx: tx };
  var memberPlan;
  var withdrawnDate;
  if (withdrawalMethod === 'IMMEDIATE') {
    withdrawnDate = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
    memberPlan = updateMember_({
      id: memberId,
      status: 'WITHDRAWN',
      withdrawnDate: withdrawnDate,
      withdrawalProcessDate: withdrawnDate,
      midYearWithdrawal: true,
    }, memberOptions);
    disableAuthAccountsByMemberId_(ss, memberId, tx);
  } else {
    withdrawalMethod = 'FISCAL_YEAR_END';
    var today = new Date();
    var month = today.getMonth() + 1;
    var year = today.getFullYear();
    withdrawnDate = ((month >= 4) ? year + 1 : year) + '-03-31';
    memberPlan = updateMember_({ id: memberId, status: 'WITHDRAWAL_SCHEDULED', withdrawnDate: withdrawnDate }, memberOptions);
  }
  changeRequestPlanDecisionRow_(tx, found, input, nowIso, 'APPROVED');

  info.requestId = input.requestId;
  info.memberId = memberId;
  info.memberType = cell('会員種別コード');
  info.contactEmail = cell('連絡先メールアドレス');
  info.applicantName = cell('申請者表示名');
  info.changeData = changeData;
  info.now = nowIso;
  info.withdrawalMethod = withdrawalMethod;
  info.withdrawnDate = withdrawnDate;
  info.auditOperator = memberPlan && memberPlan.auditOperator || '';
  info.auditChanges = memberPlan && memberPlan.auditChanges || [];
  // 操作記録に残す結果（個人情報を入れない・データ・IF §15.4）。応答の形は以前の承認と同じ
  return {
    success: true,
    requestId: input.requestId,
    result: { withdrawalMethod: withdrawalMethod, withdrawnDate: withdrawnDate },
    warnings: [],
    memberMailHeld: false,
  };
}

// 退会の承認が書けた後の作用（鍵の外・新しく書いたときだけ）。どれが失敗しても承認は取り消さない（W5・E2）
function changeRequestFinishWithdrawalApproval_(info, answer) {
  var ss = info.ss;
  // saveMemberCore_ が保存のたびに消すものと、承認が消すもの
  clearAllDataCache_();
  clearAdminDashboardCache_();
  clearTrainingManagementCache_();
  var chatDetails = function(anomaly) {
    return {
      memberName: info.applicantName,
      memberType: info.memberType,
      '手続種別': chatMembershipRequestTypeLabel_('WITHDRAWAL', info.changeData.withdrawalMethod),
      '申請ID': info.requestId,
      '日時': info.now,
      '変更内容': anomaly ? '' : buildChangeSummaryText_(info.changeData, 'WITHDRAWAL'),
      '異常内容': anomaly,
    };
  };
  // 監査ログは別のスプレッドシートにあり一括書き込みに入らない。書けた後に書き、書けなければ Chat の要確認で知らせる（E2・TRD §3.3）
  try {
    appendAdminAuditLog_(ss, info.auditOperator, info.memberId, info.auditChanges);
  } catch (eAudit) {
    Logger.log('[approveWithdrawal] audit log failed: ' + eAudit.message);
    answer.auditLogFailed = true;
    try {
      notifyMembershipChatForMember_(ss, 'ANOMALY', info.memberId, chatDetails(
        '退会の承認は済みましたが、監査ログ（会員状態・退会日の変更）を書けませんでした。ログ用のスプレッドシートを確認してください。'));
    } catch (eChatAudit) {
      Logger.log('[approveWithdrawal] anomaly chat failed: ' + eChatAudit.message);
    }
  }
  // v376.99: 退会の確認メール。退会予定日は承認時にしか確定しないため、受付時ではなくここで送る
  if (info.contactEmail) {
    try {
      var wdMail = renderConfiguredMail_(ss, 'WITHDRAWAL_CONFIRM_SUBJECT', 'WITHDRAWAL_CONFIRM_BODY',
        WITHDRAWAL_CONFIRM_DEFAULT_SUBJECT, WITHDRAWAL_CONFIRM_DEFAULT_BODY, {
          '会員名': info.applicantName,
          '退会予定日': String(info.withdrawnDate || ''),
          '退会方式': info.withdrawalMethod === 'IMMEDIATE' ? '即時退会' : '年度末退会',
        });
      deliverMail_('WITHDRAWAL_CONFIRM', info.contactEmail, wdMail.subject, wdMail.body);
    } catch (eWd) {
      Logger.log('withdrawalConfirm mail failed: ' + eWd.message);
      answer.mailFailed = true;
    }
  }
  // v368: 申請者への承認通知メール
  try {
    sendApprovalNotificationMail_(ss, {
      contactEmail: info.contactEmail,
      applicantName: info.applicantName,
      requestId: info.requestId,
      requestType: 'WITHDRAWAL',
      memberTypeLabel: memberTypeLabel_(info.memberType),
      processorName: info.processorName,
      changeSummary: buildChangeSummaryText_(info.changeData, 'WITHDRAWAL'),
    });
  } catch (eApproval) {
    Logger.log('[approveWithdrawal] approval mail failed: ' + eApproval.message);
    answer.mailFailed = true;
  }
  try {
    notifyMembershipChatForMember_(ss, 'FINAL', info.memberId, chatDetails(''));
  } catch (eChat) {
    Logger.log('[approveWithdrawal] final chat failed: ' + eChat.message);
  }
}

// 情報変更の承認の書き込み計画（2026-12-20・段 4 の 5 回目・docs/340 §9.5・データ・IF §15.6）: 申請を確かめ、会員の行・会員のログインID・
// 職員の追加・除籍・情報変更（職員のログインID を含む）と申請の行の差分セルを予約する（DB には書かない・W1）。順番は以前の承認と同じ。
// 以前は会員・認証・職員を 1 つずつその場で書いてから APPROVED を書いたので、途中で止まると「一部だけ変わって申請は審査待ち」が残った。
// 反映できない職員の項目は、ここ（書く前）で見つけて飛ばし chatAnomalies に積む（以前と同じ「一部を反映しない」動き）。
// 飛ばした項目は計画に何も積まない。書き込みそのものは全部か無し。会員の検証に通らないときは今どおり全体を止める
function changeRequestPlanApproveMemberUpdate_(tx, ss, found, input, nowIso, info) {
  var cols = found.columns;
  requireColumns_(cols, CHANGE_REQUEST_DECISION_COLUMNS_);
  var row = found.row;
  var statusVal = String(row[cols['申請状態コード']] || '');
  if (statusVal !== 'PENDING') {
    throw operationRefusal_({ success: false, error: 'この申請はすでに処理済みです（' + statusVal + '）' });
  }
  var cell = function(name) { return cols[name] == null ? '' : String(row[cols[name]] || ''); };
  var memberId = cell('会員ID');
  var memberType = cell('会員種別コード');
  var applicantName = cell('申請者表示名');
  var contactEmail = cell('連絡先メールアドレス');
  var changeData = {};
  try { changeData = JSON.parse(cell('申請内容JSON') || '{}'); } catch (e) {}
  // 職員数の上限・番号の重なり・代表者の除籍は、何かを積む前に申請全体で確かめる
  var precheckError = changeRequestStaffPrecheckError_(ss, memberId, 'MEMBER_UPDATE', changeData);
  if (precheckError) throw operationRefusal_({ success: false, error: precheckError });
  // 受付済みデータを確定する段階の不整合だけを通知する。公開入力の検証失敗は通知しない。
  var chatAnomalies = [];

  // 会員の項目は種別ごとの許可リストを通し、空でない値だけを適用する（空欄＝据え置き）
  var updatePayload = { id: memberId };
  var allowlist = publicUpdateAllowlistFor_(memberType);
  var fields = changeData.fields || {};
  for (var i = 0; i < allowlist.length; i++) {
    var fk = allowlist[i];
    if (Object.prototype.hasOwnProperty.call(fields, fk) && fields[fk] !== '') {
      updatePayload[fk] = fields[fk];
    }
  }
  var memberPlan = null;
  if (Object.keys(updatePayload).length > 1) {
    memberPlan = updateMember_(updatePayload, { skipAdminCheck: true, ss: ss, auditActor: input.processorLoginId, planTx: tx });
  }

  // v376.99: 会員のログインID は、実際に変わったときだけ書けた後に本人へ知らせる
  var loginIdChange = null;
  var loginIdCollision = '';
  if (memberType === 'INDIVIDUAL' && fields.careManagerNumber) {
    // 個人会員のログインIDは CM 番号。衝突したら先頭に 1〜9 を付けて避ける（職員と同じ規則）。
    var cmLoginUpdate = updateAuthAccountLoginId_(ss, '会員ID', memberId, function(before, others) {
      return generateCmBasedLoginId_(String(fields.careManagerNumber || ''), others);
    }, tx);
    if (cmLoginUpdate.changed) loginIdChange = { before: cmLoginUpdate.before, after: cmLoginUpdate.after };
  }
  if (memberType === 'BUSINESS' && fields.officeNumber) {
    // 事業所会員のログインIDは事業所番号（10 桁英数字）。CM 番号の採番規則は使えないのでそのまま入れる。
    // 衝突したら updateAuthAccountLoginId_ が据え置いて collision を返す。Chat は書けた後に出す
    var bizLoginUpdate = updateAuthAccountLoginId_(ss, '会員ID', memberId, function() {
      return String(fields.officeNumber || '');
    }, tx);
    if (bizLoginUpdate.changed) loginIdChange = { before: bizLoginUpdate.before, after: bizLoginUpdate.after };
    else if (bizLoginUpdate.collision) loginIdCollision = bizLoginUpdate.after;
  }

  // 情報変更に含まれる職員の追加・除籍（事業所会員の複合申請）。職員の追加・除籍の承認と同じ計画を使う。
  // 2026-10-13 operator 判断: 登録情報変更と一緒に申請された職員追加でも案内メールを送る（書けた後に送る）
  var staffAdd = changeData.staffAdd || [];
  var addApproval = {};
  info.addedStaff = applyApprovedStaffAdds_(ss, memberId, applicantName, staffAdd, addApproval, chatAnomalies, tx);
  var addedCount = (addApproval.staffAddResults || []).filter(function(r) { return r && r.success !== false; }).length;
  var staffRemove = changeData.staffRemove || [];
  var removedCount = changeRequestRemoveStaff_(ss, memberId, staffRemove, chatAnomalies, tx);
  // v372.5: 既存職員情報の更新（staffUpdate）
  var staffUpdates = changeData.staffUpdate || [];
  var staffPlan = changeRequestPlanStaffUpdates_(ss, memberId, input.adminSession, contactEmail, staffUpdates, chatAnomalies, tx);

  changeRequestPlanDecisionRow_(tx, found, input, nowIso, 'APPROVED');

  info.requestId = input.requestId;
  info.memberId = memberId;
  info.memberType = memberType;
  info.contactEmail = contactEmail;
  info.applicantName = applicantName;
  info.changeData = changeData;
  info.now = nowIso;
  info.chatAnomalies = chatAnomalies;
  info.loginIdChange = loginIdChange;
  info.loginIdCollision = loginIdCollision;
  info.staffMails = staffPlan.mails;
  info.auditOperator = memberPlan && memberPlan.auditOperator || '';
  info.auditChanges = memberPlan && memberPlan.auditChanges || [];
  // 操作記録に残す結果（真偽と件数だけ。氏名・メールアドレス・ログインID・番号を入れない・データ・IF §15.4・§15.6）。
  // 反映できなかった内容の詳しい説明は、新しく書いたときの応答にだけ返す（changeRequestFinishMemberUpdateApproval_）
  return {
    success: true,
    requestId: input.requestId,
    result: {
      memberUpdated: !!memberPlan,
      loginIdChanged: !!loginIdChange,
      staffAdded: addedCount,
      staffAddSkipped: staffAdd.length - addedCount,
      staffRemoved: removedCount,
      staffRemoveSkipped: staffRemove.length - removedCount,
      // docs/307 E6: 実際に反映した人数だけを数える
      staffUpdateCount: staffPlan.applied,
      staffUpdateSkipped: staffUpdates.length - staffPlan.applied,
      staffLoginIdChanges: staffPlan.loginIdChanges,
      staffEmailNotifications: staffPlan.emailChanges,
    },
    warnings: chatAnomalies.length > 0
      ? ['反映できなかった内容が ' + chatAnomalies.length + ' 件あります。Chat の要確認と申請内容を確認してください。']
      : [],
    memberMailHeld: chatAnomalies.length > 0,
  };
}

// 情報変更に含まれる既存職員の更新（staffUpdate）を書き込み計画に積む（2026-12-20・段 4 の 5 回目）。
// 職員ごとに updateStaff_ と、番号が変わったら syncStaffLoginIdToCmNumber_ に計画を渡す。反映できない職員・項目は積まずに
// chatAnomalies に積んで続ける（どれも書く前に見つかる）。職員のログインID 変更・連絡先変更のメールは、宛先と差し込む値だけを作って返す
// （書けた後に changeRequestSendStaffMails_ が送る・E3）。戻り値: { applied, loginIdChanges, emailChanges, mails }
function changeRequestPlanStaffUpdates_(ss, memberId, adminSession, contactEmail, staffUpdates, chatAnomalies, tx) {
  var out = { applied: 0, loginIdChanges: 0, emailChanges: 0, mails: [] };
  if (!staffUpdates || staffUpdates.length === 0) return out;
  var hasOwn = Object.prototype.hasOwnProperty;
  var allStaffRows = getRowsAsObjects_(ss, 'T_事業所職員');
  var loginIdNotices = []; // [{staffName, before, after, staffEmail}]
  var emailNotices = []; // [{oldEmail, newEmail, staffName}]
  for (var su = 0; su < staffUpdates.length; su++) {
    var upd = staffUpdates[su] || {};
    var staffId = String(upd.staffId || '');
    // 対象職員の所属確認（セキュリティ: 申請の memberId と職員の所属 memberId が一致）。
    // 同じ申請で除籍を積んだ職員・もう変更を積んだ職員（同じ職員の 2 回目）は在籍の職員として扱わない
    var plannedOut = (tx.plannedStaffRemovals && tx.plannedStaffRemovals[staffId])
      || (tx.plannedStaffUpdates && tx.plannedStaffUpdates[staffId]);
    var target = plannedOut ? null : allStaffRows.filter(function(r) {
      return !toBoolean_(r['削除フラグ']) &&
             String(r['職員ID'] || '') === staffId &&
             String(r['会員ID'] || '') === memberId &&
             String(r['職員状態コード'] || '') === 'ENROLLED';
    })[0];
    if (!staffId || !target) {
      Logger.log('staffUpdate skipped (not found / not belonging): ' + staffId);
      chatAnomalies.push('対象職員を確認できないため、職員情報の一部を適用しませんでした。');
      continue;
    }
    // 10 桁等の admin 緩和 CM 番号は公開ポータルからは更新不可（safeguard）
    var currentCm = String(target['介護支援専門員番号'] || '');
    if (hasOwn.call(upd, 'careManagerNumber') && currentCm && !isValidCmNumberStrict_(currentCm)) {
      Logger.log('staffUpdate CM number protected (admin-relaxed): ' + staffId);
      delete upd.careManagerNumber;
      chatAnomalies.push('保護対象の資格番号が含まれていたため、その項目を適用しませんでした。');
    }
    var oldEmail = String(target['メールアドレス'] || '');
    var staffName = String(target['氏名'] || '').trim() || (String(target['姓'] || '') + ' ' + String(target['名'] || '')).trim();
    // updateStaff_ 経由で適用（権限境界 skipAdminCheck はないので、adminSession 渡しでバイパス）。検証に通らなければ何も積まれない
    var staffPayload = { staffId: staffId, memberId: memberId, __adminSession: adminSession };
    ['lastName', 'firstName', 'lastKana', 'firstKana', 'email', 'careManagerNumber'].forEach(function(k) {
      if (hasOwn.call(upd, k)) staffPayload[k] = upd[k];
    });
    try {
      updateStaff_(staffPayload, tx);
    } catch (eUpd) {
      Logger.log('staffUpdate apply failed for staffId=' + staffId + ': ' + eUpd.message);
      chatAnomalies.push('職員情報の一部を適用できませんでした。管理画面で申請内容を確認してください。');
      continue;
    }
    out.applied++;
    // v376.100: 介護支援専門員番号が変わったらログインIDも追従させる（変えた本人がログインできる状態を保つ）
    var newCm = hasOwn.call(upd, 'careManagerNumber') ? String(upd.careManagerNumber || '').trim() : '';
    if (newCm && newCm !== currentCm) {
      try {
        var sync = syncStaffLoginIdToCmNumber_(ss, staffId, newCm, tx);
        if (sync.changed) {
          loginIdNotices.push({
            staffName: staffName,
            before: sync.before,
            after: sync.after,
            // メール変更も同時に申請されていれば新アドレスへ送る
            staffEmail: (hasOwn.call(upd, 'email') && upd.email) ? String(upd.email) : oldEmail,
          });
        }
      } catch (eSync) {
        Logger.log('syncStaffLoginId failed for staffId=' + staffId + ': ' + eSync.message);
        chatAnomalies.push('職員のログインIDを更新できませんでした。管理画面で確認してください。');
      }
    }
    // メール変更があれば旧・新両方に通知メール（H 採用）
    if (hasOwn.call(upd, 'email') && upd.email && upd.email !== oldEmail) {
      emailNotices.push({ oldEmail: oldEmail, newEmail: upd.email, staffName: staffName });
    }
  }
  // v376.100: ログインIDが変わった職員へ、設定の文面で知らせる。宛先は本人と代表者（＝申請者）の両方
  loginIdNotices.forEach(function(n) {
    var targets = [];
    if (n.staffEmail) targets.push(n.staffEmail);
    if (contactEmail && contactEmail !== n.staffEmail) targets.push(contactEmail);
    targets.forEach(function(to) {
      out.mails.push({ kind: 'LOGIN_ID_CHANGED', to: to, logLabel: 'staff loginIdChanged mail failed: ', vars: {
        '氏名': n.staffName,
        '旧ログインID': n.before,
        '新ログインID': n.after,
      } });
    });
  });
  // 連絡先変更の通知（旧アドレス + 新アドレス両方）。v376.99: 設定の文面を描画して送る
  emailNotices.forEach(function(n) {
    [{ to: n.oldEmail, kind: '旧アドレス' }, { to: n.newEmail, kind: '新アドレス' }].forEach(function(t) {
      if (!t.to) return;
      out.mails.push({ kind: 'CONTACT_EMAIL_CHANGED', to: t.to, logLabel: 'staffUpdate notify failed (' + t.kind + '): ', vars: {
        '氏名': n.staffName,
        '旧メールアドレス': n.oldEmail,
        '新メールアドレス': n.newEmail,
        '宛先区分': t.kind,
      } });
    });
  });
  out.loginIdChanges = loginIdNotices.length;
  out.emailChanges = emailNotices.length;
  return out;
}

// 情報変更の承認が書けた後の作用（鍵の外・新しく書いたときだけ）。どれが失敗しても承認は取り消さない（W5・E2）
function changeRequestFinishMemberUpdateApproval_(info, answer) {
  var ss = info.ss;
  // saveMemberCore_・updateStaff_・職員の追加・除籍が書くたびに消していたものと、承認が消すもの
  clearAllDataCache_();
  clearAdminDashboardCache_();
  clearTrainingManagementCache_();
  var anomalies = info.chatAnomalies;
  var chatDetails = function(anomaly) {
    return {
      memberName: info.applicantName,
      memberType: info.memberType,
      '手続種別': chatMembershipRequestTypeLabel_('MEMBER_UPDATE', info.changeData.withdrawalMethod),
      '申請ID': info.requestId,
      '日時': info.now,
      '変更内容': anomaly ? '' : buildChangeSummaryText_(info.changeData, 'MEMBER_UPDATE'),
      '異常内容': anomaly,
    };
  };
  // 監査ログは別のスプレッドシートにあり一括書き込みに入らない。書けた後に書き、書けなければ Chat の要確認で知らせる（E2・TRD §3.3）
  try {
    appendAdminAuditLog_(ss, info.auditOperator, info.memberId, info.auditChanges);
  } catch (eAudit) {
    Logger.log('[approveMemberUpdate] audit log failed: ' + eAudit.message);
    answer.auditLogFailed = true;
    try {
      notifyMembershipChatForMember_(ss, 'ANOMALY', info.memberId, chatDetails(
        '情報変更の承認は済みましたが、監査ログを書けませんでした。ログ用のスプレッドシートを確認してください。'));
    } catch (eChatAudit) {
      Logger.log('[approveMemberUpdate] anomaly chat failed: ' + eChatAudit.message);
    }
  }
  // 事業所番号が別のアカウントと重なり、ログインIDを変えなかった（今どおり知らせるだけで、承認メールは止めない）
  if (info.loginIdCollision) {
    try {
      notifyMailFailureToChat_('LOGIN_ID_COLLISION', {}, new Error(
        '事業所番号 ' + info.loginIdCollision + ' は別のアカウントが使用中のため、ログインIDを変更しませんでした。'));
    } catch (eCollision) {
      Logger.log('[approveMemberUpdate] collision chat failed: ' + eCollision.message);
    }
  }
  // 追加できた職員と代表者への案内メール（送れなかった分は anomalies に積む・今どおり）
  if (info.addedStaff && info.addedStaff.length > 0) {
    try {
      changeRequestSendStaffAddMails_(ss, info.memberId, info.applicantName, info.addedStaff, anomalies);
    } catch (eStaffMail) {
      Logger.log('[approveMemberUpdate] staff add mails failed: ' + eStaffMail.message);
      anomalies.push('職員追加の案内メールを送れませんでした。');
    }
  }
  // 職員のログインID 変更・連絡先変更のメール（宛先・本文は以前と同じ・E3）
  changeRequestSendStaffMails_(ss, info.staffMails);
  // 2026-10-13: 一部を反映できなかったときは、本人へ「反映しました」と送らない（管理者が確かめてから連絡する）。
  // 反映できなかった内容は承認した管理者の画面へ返す
  var memberMailHeld = anomalies.length > 0;
  answer.warnings = anomalies;
  answer.memberMailHeld = memberMailHeld;
  // v376.99: 会員情報変更の確認メール
  if (info.contactEmail && !memberMailHeld) {
    try {
      var updMail = renderConfiguredMail_(ss, 'MEMBER_UPDATE_CONFIRM_SUBJECT', 'MEMBER_UPDATE_CONFIRM_BODY',
        MEMBER_UPDATE_CONFIRM_DEFAULT_SUBJECT, MEMBER_UPDATE_CONFIRM_DEFAULT_BODY, {
          '氏名': info.applicantName,
        });
      deliverMail_('MEMBER_UPDATE_CONFIRM', info.contactEmail, updMail.subject, updMail.body);
    } catch (eUpdMail) {
      Logger.log('memberUpdateConfirm mail failed: ' + eUpdMail.message);
      answer.mailFailed = true;
    }
  }
  // v376.99: ログインIDが実際に変わったときだけ知らせる。
  var lid = info.loginIdChange;
  if (lid && lid.after && lid.after !== lid.before && info.contactEmail) {
    try {
      var lidMail = renderConfiguredMail_(ss, 'LOGIN_ID_CHANGED_SUBJECT', 'LOGIN_ID_CHANGED_BODY',
        LOGIN_ID_CHANGED_DEFAULT_SUBJECT, LOGIN_ID_CHANGED_DEFAULT_BODY, {
          '氏名': info.applicantName,
          '旧ログインID': lid.before,
          '新ログインID': lid.after,
        });
      deliverMail_('LOGIN_ID_CHANGED', info.contactEmail, lidMail.subject, lidMail.body);
    } catch (eLid) {
      Logger.log('loginIdChanged mail failed: ' + eLid.message);
      answer.mailFailed = true;
    }
  }
  // v368: 申請者への承認通知メール（テンプレ化・変更内容サマリー差込）
  if (!memberMailHeld) {
    try {
      sendApprovalNotificationMail_(ss, {
        contactEmail: info.contactEmail,
        applicantName: info.applicantName,
        requestId: info.requestId,
        requestType: 'MEMBER_UPDATE',
        memberTypeLabel: memberTypeLabel_(info.memberType),
        processorName: info.processorName,
        changeSummary: buildChangeSummaryText_(info.changeData, 'MEMBER_UPDATE'),
      });
    } catch (eApproval) {
      Logger.log('[approveMemberUpdate] approval mail failed: ' + eApproval.message);
      answer.mailFailed = true;
    }
  }
  try {
    notifyMembershipChatForMember_(ss, 'FINAL', info.memberId, chatDetails(''));
    if (anomalies.length > 0) notifyMembershipChatForMember_(ss, 'ANOMALY', info.memberId, chatDetails(anomalies.join('\n')));
  } catch (eChat) {
    Logger.log('[approveMemberUpdate] chat failed: ' + eChat.message);
  }
}

// 職員のログインID 変更・連絡先変更のメールを送る（承認から・申請を APPROVED に書いた後）。
// 文面は設定から描く（v376.99）。1 通の失敗で残りを止めない
function changeRequestSendStaffMails_(ss, mails) {
  var templates = {
    LOGIN_ID_CHANGED: ['LOGIN_ID_CHANGED_SUBJECT', 'LOGIN_ID_CHANGED_BODY', LOGIN_ID_CHANGED_DEFAULT_SUBJECT, LOGIN_ID_CHANGED_DEFAULT_BODY],
    CONTACT_EMAIL_CHANGED: ['CONTACT_EMAIL_CHANGED_SUBJECT', 'CONTACT_EMAIL_CHANGED_BODY', CONTACT_EMAIL_CHANGED_DEFAULT_SUBJECT, CONTACT_EMAIL_CHANGED_DEFAULT_BODY],
  };
  (mails || []).forEach(function(m) {
    var t = templates[m.kind];
    try {
      var rendered = renderConfiguredMail_(ss, t[0], t[1], t[2], t[3], m.vars);
      deliverMail_(m.kind, m.to, rendered.subject, rendered.body);
    } catch (eMail) {
      Logger.log(m.logLabel + eMail.message);
    }
  });
}

// ── 管理者: 変更申請を却下 ──────────────────────────────────────────────────
// 2026-12-19（docs/340 §9.5・TRD §3.3 W2・W3・W5・データ・IF §15.6）: 操作ID 必須。申請の行と操作記録を 1 回の一括書き込みで書く。
// 鍵（承認と共有）はここで取り、却下メールは鍵を手放してから、新しく書いたときだけ送る。
// 断るとき（見つからない・処理済み・鍵が取れない）は以前と同じ { success:false, error } を返す。
var CHANGE_REQUEST_DECISION_COLUMNS_ = ['申請ID', '申請状態コード', '処理日時', '処理者メールアドレス', '処理備考', '更新日時'];

function rejectAdminChangeRequest_(payload) {
  var requestId = String(payload.requestId || '').trim();
  if (!requestId) return { success: false, error: '申請IDが必要です' };
  var adminSession = payload.__adminSession;
  // v367: checkAdminBySession_() の戻り値は loginId (email)。`email` キーは存在しない
  if (!adminSession || !adminSession.loginId) return { success: false, error: 'unauthorized' };
  var operationId = normalizeOperationId_(payload.operationId);
  var actorId = operationActorOf_(payload);
  var input = { requestId: requestId, processorLoginId: adminSession.loginId, note: String(payload.note || '') };
  var mailInfo = {};
  var ss = null;

  var decided = withChangeRequestDecisionLock_(function() {
    ss = getOrCreateDatabase_();
    try {
      return runRecordedOperation_({
        ss: ss, operationId: operationId, actionName: 'rejectAdminChangeRequest', boundary: APP_SECURITY_BOUNDARY, actorId: actorId,
      }, function(tx) {
        return changeRequestPlanReject_(tx, ss, input, new Date().toISOString(), mailInfo);
      });
    } catch (e) {
      if (e && e.operationRefusal) return e.operationRefusal;
      throw e;
    }
  });
  // 鍵が取れなかった・計画の中で断った
  if (!decided || decided.success === false) return decided;

  var answer = { success: true, requestId: requestId, operationId: operationId, alreadyApplied: !!decided.alreadyApplied };
  if (!decided.alreadyApplied && mailInfo.contactEmail !== undefined) {
    // v368: 申請者への却下通知メール（テンプレ化・備考差込）。却下は済んでいるので、送れなくても却下の失敗にしない（W5）
    try {
      sendRejectionNotificationMail_(ss, {
        contactEmail: mailInfo.contactEmail,
        applicantName: mailInfo.applicantName,
        requestId: requestId,
        requestType: mailInfo.requestType,
        processorName: adminSession.displayName || adminSession.loginId || '事務局',
        note: input.note,
      });
    } catch (eMail) {
      Logger.log('[rejectAdminChangeRequest_] mail failed: ' + eMail.message);
      answer.mailFailed = true;
    }
  }
  return answer;
}

// 却下の書き込み計画: 申請の行を確かめて、状態・処理日時・処理者・備考・更新日時の差分セルを予約する（DB には書かない・W1）
function changeRequestPlanReject_(tx, ss, input, nowIso, mailInfo) {
  var sheet = ss.getSheetByName('T_変更申請');
  if (!sheet) throw operationRefusal_({ success: false, error: 'テーブルが見つかりません' });
  var found = findRowByColumnValue_(sheet, '申請ID', input.requestId);
  if (!found) throw operationRefusal_({ success: false, error: '申請が見つかりません' });
  var cols = found.columns;
  requireColumns_(cols, CHANGE_REQUEST_DECISION_COLUMNS_);
  var row = found.row;
  if (String(row[cols['申請状態コード']] || '') !== 'PENDING') {
    throw operationRefusal_({ success: false, error: 'この申請はすでに処理済みです' });
  }
  changeRequestPlanDecisionRow_(tx, found, input, nowIso, 'REJECTED');
  mailInfo.contactEmail = cols['連絡先メールアドレス'] == null ? '' : String(row[cols['連絡先メールアドレス']] || '');
  mailInfo.applicantName = cols['申請者表示名'] == null ? '' : String(row[cols['申請者表示名']] || '');
  mailInfo.requestType = cols['申請種別コード'] == null ? '' : String(row[cols['申請種別コード']] || '');
  // 操作記録に残す結果（個人情報を入れない・データ・IF §15.4）
  return { success: true, requestId: input.requestId };
}

// 管理者が承認した変更申請からのみ職員を追加する。
// 承認した職員追加を適用し、追加できた職員だけに案内メールを送る（変更申請の承認から呼ぶ）。
// 2026-10-13: 職員追加だけの申請（STAFF_ADD）と、登録情報変更に含まれる職員追加で処理が分かれており、
// 後者は案内メールを送っていなかった。失敗した職員にも「追加しました」と送っていた。
// - 追加に失敗した職員・ログイン用アカウントを作れなかった職員は chatAnomalies に積み、メールを送らない
// - 案内のログインIDは、実際に作られたもの（衝突回避で先頭に数字が付くことがある）を使う
// 2026-12-20（docs/340 §9.5・段 4 の 3 回目）: planTx（書き込み計画）を渡すと、職員と認証アカウントを計画に積むだけにし、
// 案内メールは送らない（呼ぶ側が書けた後・鍵の外で changeRequestSendStaffAddMails_ に戻り値を渡す）。
// 戻り値: 案内を送る職員の一覧 [{ staff, loginId }]
function applyApprovedStaffAdds_(ss, memberId, applicantName, staffToAdd, approvalResult, chatAnomalies, planTx) {
  var added = []; // { staff, loginId }
  for (var j = 0; j < staffToAdd.length; j++) {
    var addResult = addApprovedStaffMember_(memberId, staffToAdd[j], planTx);
    if (!approvalResult.staffAddResults) approvalResult.staffAddResults = [];
    approvalResult.staffAddResults.push(addResult);
    var addName = (String(staffToAdd[j].lastName || '') + ' ' + String(staffToAdd[j].firstName || '')).trim();
    if (!addResult || addResult.success === false) {
      chatAnomalies.push('職員「' + addName + '」を追加できませんでした（' + ((addResult && addResult.error) || '理由不明') + '）。管理画面で確認してください。');
      continue;
    }
    if (addResult.authAccountCreated === false) {
      chatAnomalies.push('職員「' + addName + '」は追加しましたが、ログイン用アカウントを作れませんでした（' + (addResult.authError || '理由不明') + '）。案内メールは送っていません。管理画面で認証アカウントを発行してください。');
      continue;
    }
    added.push({ staff: staffToAdd[j], loginId: String(addResult.loginId || '') });
  }
  if (!planTx) changeRequestSendStaffAddMails_(ss, memberId, applicantName, added, chatAnomalies);
  return added;
}

// 追加できた職員と代表者へ、職員追加の案内メールを送る（設定が決める）。送れなかった分は chatAnomalies に積む
function changeRequestSendStaffAddMails_(ss, memberId, applicantName, added, chatAnomalies) {
  if (!added || added.length === 0) return;

  // v265: 職員追加承認時メール（全体フラグ最優先）
  var staffAddCredEnabledRaw = getSystemSettingValue_(ss, 'CREDENTIAL_EMAIL_ENABLED');
  var staffAddCredEnabled = (staffAddCredEnabledRaw === '' || staffAddCredEnabledRaw === null)
    ? true : String(staffAddCredEnabledRaw) !== 'false';
  if (!staffAddCredEnabled) return;
  var bizMailSettings = getBizEmailSettings_(ss);
  var memberRowForEmail = getRowsAsObjects_(ss, 'T_会員').filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && String(r['会員ID'] || '') === memberId;
  })[0] || {};
  var officeNameForEmail = String(memberRowForEmail['勤務先名'] || applicantName || '');
  var repStaffRow = getRowsAsObjects_(ss, 'T_事業所職員').filter(function(r) {
    return !toBoolean_(r['削除フラグ']) &&
           String(r['会員ID'] || '') === memberId &&
           String(r['職員状態コード'] || '') === 'ENROLLED' &&
           // 2026-10-08: 列名が誤っていた。T_事業所職員 に「権限コード」は無く
           // 「職員権限コード」が正しい。この絞り込みは常に空を返しており、
           // 代表者への職員追加通知が一度も届いていなかった（docs/300）。
           String(r['職員権限コード'] || '') === 'REPRESENTATIVE';
  })[0] || null;
  var repEmail = repStaffRow ? String(repStaffRow['メールアドレス'] || '') : '';
  var repName = repStaffRow ? (String(repStaffRow['姓'] || '') + ' ' + String(repStaffRow['名'] || '')).trim() : '';
  var fromAddrForStaffAdd = String(getSystemSettingValue_(ss, 'CREDENTIAL_EMAIL_FROM') || '').trim();
  var addedNames = [];

  for (var ja = 0; ja < added.length; ja++) {
    var sa = added[ja].staff;
    var saName = (String(sa.lastName || '') + ' ' + String(sa.firstName || '')).trim();
    var saEmail = String(sa.email || '').trim();
    var saLoginId = added[ja].loginId || String(sa.careManagerNumber || '').trim();
    var saPassword = '事務局から別途通知';
    addedNames.push(saName);
    // 追加された職員へのメール
    if (bizMailSettings.staffAddStaffEmailEnabled && saEmail) {
      try {
        var staffAddVars = { 氏名: saName, ログインID: saLoginId, パスワード: saPassword, 会員マイページURL: MEMBER_PORTAL_URL, 事業所名: officeNameForEmail };
        var staffAddBody = renderMergeTags_(bizMailSettings.staffAddStaffEmailBody, staffAddVars);
        deliverMail_('STAFF_ADD_STAFF_EMAIL', saEmail, bizMailSettings.staffAddStaffEmailSubject, staffAddBody, { from: fromAddrForStaffAdd });
      } catch (e) {
        Logger.log('staffAdd staff email failed for ' + saEmail + ': ' + e.message);
        chatAnomalies.push('職員「' + saName + '」への案内メールを送れませんでした。');
      }
    }
  }

  // 代表者への追加通知メール
  if (bizMailSettings.staffAddRepEmailEnabled && repEmail) {
    try {
      var repNotifyVars = { 氏名: repName, 会員マイページURL: MEMBER_PORTAL_URL, 事業所名: officeNameForEmail, 追加職員氏名: addedNames.join('、') };
      var repNotifyBody = renderMergeTags_(bizMailSettings.staffAddRepEmailBody, repNotifyVars);
      deliverMail_('STAFF_ADD_REP_EMAIL', repEmail, bizMailSettings.staffAddRepEmailSubject, repNotifyBody, { from: fromAddrForStaffAdd });
    } catch (e) {
      Logger.log('staffAdd rep notify email failed for ' + repEmail + ': ' + e.message);
      chatAnomalies.push('代表者への職員追加の通知メールを送れませんでした。');
    }
  }
}

// 事業所会員の職員数上限と在籍人数。上限 0 は「上限なし」（会員行が無い場合も 0）。
// 2026-10-08: 事業所ごとの個別上限が未設定なら全体既定を使う（RD §136 / §205）。
// 以前は個別上限が空だと 0 として扱われ、**上限が一切効かなかった**。
function getBusinessStaffLimitInfo_(ss, memberId) {
  memberId = String(memberId || '');
  var memberSheet = ss.getSheetByName('T_会員');
  var memberFound = memberSheet ? findRowByColumnValue_(memberSheet, '会員ID', memberId) : null;
  if (!memberFound) return { limit: 0, enrolled: 0 };
  var limitVal = memberFound.row[memberFound.columns['職員数上限']];
  var staffLimit = limitVal ? Number(limitVal) : 0;
  if (!staffLimit) {
    var defaultLimit = Number(getSystemSettingValue_(ss, 'DEFAULT_BUSINESS_STAFF_LIMIT') || 0);
    if (isFinite(defaultLimit) && defaultLimit > 0) staffLimit = Math.floor(defaultLimit);
  }
  if (!(staffLimit > 0)) return { limit: 0, enrolled: 0 };
  var enrolled = getRowsAsObjects_(ss, 'T_事業所職員').filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && String(r['会員ID'] || '') === memberId && String(r['職員状態コード'] || '') === 'ENROLLED';
  }).length;
  return { limit: staffLimit, enrolled: enrolled };
}

// 2026-12-20（docs/340 §9.5・段 4 の 3 回目）: planTx（書き込み計画）を渡すと、同じ確認と同じ値で職員の行と認証アカウントの行を
// 計画に積み、その場では書かずキャッシュも消さない。同じ計画で先に積んだ職員も、上限の人数・番号の重なり・職員ID に数える
// （以前は 1 人ずつ書いてから次を確かめていたので、先の職員が見えていた）。渡さなければ今までどおりその場で書く。
function addApprovedStaffMember_(memberId, s, planTx) {
    var ss = getOrCreateDatabase_();
    memberId = String(memberId || '');
    s = s || {};
    var lastName = String(s.lastName || '').trim();
    var firstName = String(s.firstName || '').trim();
    if (!lastName || !firstName) return { success: false, error: '姓と名は必須です' };
    // 2026-10-08: BR-16「入力を始めた行は 氏/名/セイ/メイ/メール/介護支援専門員番号 を必須」を
    // サーバ側でも効かせる。公開ポータルのフォームは 6 項目そろった行だけを送るが、
    // 画面を経由しない経路では空のまま職員行が作れていた（docs/300）。
    if (!String(s.lastKana || '').trim() || !String(s.firstKana || '').trim()) {
      return { success: false, error: 'セイとメイは必須です' };
    }
    if (!String(s.email || '').trim()) {
      return { success: false, error: '職員のメールアドレスは必須です' };
    }
    if (!String(s.careManagerNumber || '').trim()) {
      return { success: false, error: '職員の介護支援専門員番号は必須です（ログインIDになります）' };
    }
    var limitInfo = getBusinessStaffLimitInfo_(ss, memberId);
    var plannedAdds = planTx ? (planTx.plannedStaffAdds || (planTx.plannedStaffAdds = { byMember: {}, cm: {}, ids: {} })) : null;
    var plannedCount = plannedAdds ? (plannedAdds.byMember[memberId] || 0) : 0;
    if (limitInfo.limit > 0 && limitInfo.enrolled + plannedCount >= limitInfo.limit) {
      return { success: false, error: '職員数上限に達しています' };
    }
    var careNum = normalizeCmNumberForKey_(s.careManagerNumber);
    var now = new Date().toISOString();
    var today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
    var requestedRole = normalizeBusinessStaffRole_(s.role || 'STAFF');
    if (careNum) {
      var registrationIndex = buildMemberApplicationRegistrationIndex_(ss);
      // 2026-10-13: 番号が既存の会員・職員と重なるときは自動で移さない（承認で止める）。
      // 承認の前検査（approveAdminChangeRequest_）で止まるので、ここは防御。
      var addConflicts = findCareManagerRegistrationConflicts_(registrationIndex, [careNum]);
      if (addConflicts.length > 0) {
        return { success: false, error: addConflicts.join(' ') + ' ' + CARE_MANAGER_CONFLICT_GUIDANCE_ };
      }
      if (plannedAdds && plannedAdds.cm[careNum]) {
        return { success: false, error: '介護支援専門員番号 ' + careNum + ' は、同じ申請で先に追加する職員「' + plannedAdds.cm[careNum]
          + '」と重なっています。 ' + CARE_MANAGER_CONFLICT_GUIDANCE_ };
      }
    }
    var newStaffId = 'S' + Date.now();
    if (plannedAdds) {
      // 計画では続けて積むので時刻が同じになりうる。同じ計画の中で重ねない
      var idSeq = Date.now();
      while (plannedAdds.ids['S' + idSeq]) idSeq += 1;
      newStaffId = 'S' + idSeq;
    }
    var staffObj = {
      職員ID: newStaffId,
      会員ID: memberId,
      姓: lastName,
      名: firstName,
      セイ: String(s.lastKana || '').trim(),
      メイ: String(s.firstKana || '').trim(),
      氏名: [lastName, firstName].join(' ').trim(),
      フリガナ: [String(s.lastKana || '').trim(), String(s.firstKana || '').trim()].join(' ').trim(),
      メールアドレス: String(s.email || '').trim(),
      職員権限コード: requestedRole,
      職員状態コード: 'ENROLLED',
      入会日: today,
      退会日: '',
      介護支援専門員番号: careNum,
      メール配信希望コード: 'YES',
      作成日時: now,
      更新日時: now,
      削除フラグ: false,
    };
    if (plannedAdds) {
      txAppend_(planTx, 'T_事業所職員', staffObj);
      plannedAdds.byMember[memberId] = plannedCount + 1;
      plannedAdds.ids[newStaffId] = true;
      if (careNum) plannedAdds.cm[careNum] = staffObj['氏名'];
    } else {
      appendRowsByHeaders_(ss, 'T_事業所職員', [staffObj]);
    }
    // 2026-10-08: 認証アカウントを同時に作る（RD §224「職員追加 → 職員レコードと認証アカウントを作成する」）。
    // 以前は職員行を足すだけで、アカウントは管理者が adminIssueMemberCredential_ を
    // 手で実行するまで存在しなかった。通知を送るかどうかは従来どおり
    // STAFF_ADD_STAFF_EMAIL_ENABLED 設定が決める（ここでは送信しない）。
    var createdLoginId = '';
    try {
      createdLoginId = ensureStaffAuthAccount_(ss, memberId, newStaffId, careNum, planTx);
    } catch (authErr) {
      // 職員行は既に作成済み（計画では予約済み）。アカウント作成だけ失敗したことを呼び出し元へ伝える。
      Logger.log('staff auth account creation failed for ' + newStaffId + ': ' + authErr.message);
      if (!planTx) clearAllDataCache_();
      return { success: true, staffId: newStaffId, authAccountCreated: false, authError: authErr.message };
    }
    if (!planTx) clearAllDataCache_();
    return { success: true, staffId: newStaffId, authAccountCreated: true, loginId: createdLoginId };
}

/**
 * 職員の認証アカウントを作る。ログインIDは介護支援専門員番号から採番する（BR-15）。
 * 既に同じ職員IDのアカウントがあれば何もしない（再承認や再実行で重複させない）。
 * 初期パスワードは乱数。**通知はここでは送らない**——送るかどうかは設定が決める。
 */
// 2026-12-20（docs/340 §9.5・段 4 の 3 回目）: planTx（書き込み計画）を渡すと、行をその場で足さずに計画に積む。
// 同じ計画で先に採番したログインIDとも重ねない（計画の中の行はまだシートに無く、collectExistingLoginIds_ に見えないため）。
function ensureStaffAuthAccount_(ss, memberId, staffId, careManagerNumber, planTx) {
  var authSheet = ss.getSheetByName('T_認証アカウント');
  if (!authSheet) throw new Error('T_認証アカウント シートが見つかりません。');

  var existing = getRowsAsObjects_(ss, 'T_認証アカウント').filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && String(r['職員ID'] || '') === String(staffId);
  })[0];
  if (existing) return String(existing['ログインID'] || '');

  var existingLoginIds = collectExistingLoginIds_(ss);
  var plannedLoginIds = planTx ? (planTx.plannedLoginIds || (planTx.plannedLoginIds = [])) : [];
  if (plannedLoginIds.length > 0) existingLoginIds = existingLoginIds.concat(plannedLoginIds);
  var loginId = generateCmBasedLoginId_(String(careManagerNumber || ''), existingLoginIds);
  var password = generateRandomPassword_();
  var salt = generateSalt_();
  var hashed = hashPasswordCurrent_(password, salt);
  var now = new Date().toISOString();

  var authRow = テーブル定義.T_認証アカウント.map(function(col) {
    switch (col) {
      case '認証ID': return Utilities.getUuid();
      case '認証方式': return 'PASSWORD';
      case 'ログインID': return loginId;
      case 'パスワードハッシュ': return hashed;
      case 'パスワードソルト': return salt;
      case 'システムロールコード': return 'MEMBER';
      case '会員ID': return String(memberId);
      case '職員ID': return String(staffId);
      case 'パスワード更新日時': return now;
      case 'アカウント有効フラグ': return true;
      case 'ログイン失敗回数': return 0;
      case 'ロック状態': return false;
      case '作成日時': return now;
      case '更新日時': return now;
      case '削除フラグ': return false;
      default: return '';
    }
  });
  if (planTx) {
    var authObj = {};
    テーブル定義.T_認証アカウント.forEach(function(col, i) { authObj[col] = authRow[i]; });
    txAppend_(planTx, 'T_認証アカウント', authObj);
    plannedLoginIds.push(loginId);
    return loginId;
  }
  authSheet.appendRow(authRow);
  return loginId;
}
