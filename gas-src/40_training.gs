// gas-src/40_training.gs — 研修・申込・名簿・出欠。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

function dryRunTrainingReminder(trainingId) {
  return sendTrainingReminder_({
    trainingId: trainingId,
    dryRun: true,
  });
}

function sendTrainingReminderTest(trainingId, to) {
  return sendTrainingReminder_({
    trainingId: trainingId,
    dryRun: false,
    testRecipient: to,
  });
}

function dryRunTrainingReminderT001() {
  return dryRunTrainingReminder('T001');
}

function sendTrainingReminderToNoguchiTest() {
  return sendTrainingReminderTest('T001', 'k.noguchi@uguisunosato.or.jp');
}

function sendTrainingReminder_(request) {
  if (!request || !request.trainingId) {
    throw new Error('trainingId is required');
  }

  var startedAtMs = Date.now();
  var trainingId = String(request.trainingId);
  var dryRun = request.dryRun !== false;
  // 2026-12-20（データ・IF §15.10）: 管理 API から送る（dryRun: false）ときは操作ID が必須。同じ操作ID の 2 回目は送らない。
  // エディタの関数（管理者のセッションが無い）は今どおり記録なしで送る
  var operationId = '';
  var actorId = '';
  if (!dryRun && request.__adminSession) {
    operationId = normalizeOperationId_(request.operationId);
    actorId = operationActorOf_(request);
  }
  var allData = fetchAllDataFromDb_();
  var testRecipient = String(request.testRecipient || '').trim().toLowerCase();
  var subject = String(request.subject || '');
  var body = String(request.body || '');

  var training = null;
  for (var i = 0; i < allData.trainings.length; i += 1) {
    if (String(allData.trainings[i].id) === trainingId) {
      training = allData.trainings[i];
      break;
    }
  }
  if (!training) {
    throw new Error('Training not found: ' + trainingId);
  }

  var recipients = collectTrainingRecipients_(allData.members, trainingId);
  if (testRecipient) {
    recipients = [{
      email: testRecipient,
      name: 'テスト送信先',
      memberId: '',
      staffId: '',
    }];
  }
  if (recipients.length === 0) {
    throw new Error('No email recipients found for training: ' + trainingId);
  }

  // v376.43: subject/body 未指定時は設定値（無ければ既定）から差し込み描画。
  if (!subject || !body) {
    var remMail = renderConfiguredMail_(getOrCreateDatabase_(), 'TRAINING_REMINDER_SUBJECT', 'TRAINING_REMINDER_BODY',
      TRAINING_REMINDER_DEFAULT_SUBJECT, TRAINING_REMINDER_DEFAULT_BODY, {
        '研修名': String(training.title || ''),
        '開催日': formatTrainingDate_(training.date, training.endTime),
        '会場': String(training.location || ''),
      });
    if (!subject) subject = remMail.subject;
    if (!body) body = remMail.body;
  }

  var result = {
    dryRun: dryRun,
    trainingId: trainingId,
    trainingTitle: String(training.title || ''),
    recipientCount: recipients.length,
    recipients: recipients.map(function(r) {
      return {
        email: r.email,
        name: r.name,
        memberId: r.memberId,
        staffId: r.staffId,
      };
    }),
    subject: subject,
    body: body,
    sentCount: 0,
    sentTo: [],
  };

  if (dryRun) {
    return result;
  }

  var ss = null;
  if (operationId) {
    // 送る前の記録（鍵の中）。書けなければ 1 通も送らない。同じ操作ID の 2 回目は前の結果を返す
    ss = getOrCreateDatabase_();
    var started = recordMailSendStart_(ss, operationId, 'sendTrainingReminder', actorId, { total: recipients.length, trainingId: trainingId });
    if (started.alreadyApplied) {
      var prev = started.result || {};
      result.sentCount = Number(prev.sent || 0);
      result.status = String(prev.status || '');
      result.unsent = Number(prev.unsent || 0);
      result.operationId = operationId;
      result.alreadyApplied = true;
      return result;
    }
  }

  var items = recipients.map(function(r) { return { key: r.email, name: r.name, email: r.email }; });
  var outcome = sendMailItemsWithinBudget_(items, startedAtMs, function(item) {
    // v376.67 是正: 研修リマインダーは TRAINING_REMINDER カテゴリで送る。
    // 従来 'BULK_MAIL' を渡していたため、設定「研修リマインダーメール」の有効/無効トグル
    // （TRAINING_REMINDER_ENABLED）が効かず、逆に「一括メール送信」を無効にすると
    // 研修リマインダーまで止まっていた（送信ログのカテゴリも誤記録）。
    var sendRes = deliverMail_('TRAINING_REMINDER', item.email, subject, body, { name: '枚方市介護支援専門員連絡協議会 事務局' });
    if (sendRes && sendRes.sent) result.sentTo.push(item.email);
    return sendRes;
  });
  result.sentCount = outcome.sent;
  result.failedCount = outcome.failed.length;
  result.errors = outcome.failed.map(function(f) { return f.item.email + ': ' + f.error; });
  result.unsent = outcome.unsent.length;
  var summary = mailSendSummary_(recipients.length, outcome, { trainingId: trainingId });
  result.status = summary.status;
  if (operationId) {
    if (updateOperationRecordResult_(ss, operationId, summary) !== 'APPLIED') result.resultRecordFailed = true;
    result.operationId = operationId;
    result.alreadyApplied = false;
  }
  return result;
}

function collectTrainingRecipients_(members, trainingId) {
  var recipients = [];
  var seen = {};

  function pushRecipient_(email, name, memberId, staffId) {
    var normalized = String(email || '').trim().toLowerCase();
    if (!normalized) return;
    if (seen[normalized]) return;
    seen[normalized] = true;
    recipients.push({
      email: normalized,
      name: String(name || ''),
      memberId: String(memberId || ''),
      staffId: String(staffId || ''),
    });
  }

  for (var i = 0; i < members.length; i += 1) {
    var member = members[i];
    var memberId = String(member.id || '');
    var memberType = String(member.type || '');

    if (memberType !== 'BUSINESS') {
      var memberTrainingIds = member.participatedTrainingIds || [];
      if (memberTrainingIds.indexOf(trainingId) !== -1) {
        pushRecipient_(member.email, String(member.lastName || '') + ' ' + String(member.firstName || ''), memberId, '');
      }
      continue;
    }

    var staffList = member.staff || [];
    var matchedStaffCount = 0;
    for (var j = 0; j < staffList.length; j += 1) {
      var staff = staffList[j];
      var staffTrainingIds = staff.participatedTrainingIds || [];
      if (staffTrainingIds.indexOf(trainingId) === -1) continue;
      matchedStaffCount += 1;
      pushRecipient_(staff.email, staff.name, memberId, staff.id);
    }

    if (matchedStaffCount > 0 && member.email) {
      pushRecipient_(member.email, member.officeName || '事業所代表', memberId, '');
    }
  }

  return recipients;
}

function buildTrainingReminderBody_(training) {
  var trainingDate = formatTrainingDate_(training.date, training.endTime);
  var lines = [];
  lines.push('会員各位');
  lines.push('');
  lines.push('平素よりお世話になっております。');
  lines.push('枚方市介護支援専門員連絡協議会 事務局です。');
  lines.push('');
  lines.push('お申し込み済みの研修が近づいていますので、ご案内いたします。');
  lines.push('');
  lines.push('■研修名');
  lines.push(String(training.title || ''));
  lines.push('');
  lines.push('■開催日');
  lines.push(trainingDate);
  lines.push('');
  lines.push('■会場');
  lines.push(String(training.location || ''));
  lines.push('');
  lines.push('当日の案内資料と詳細は、配布済みのご案内をご確認ください。');
  lines.push('');
  lines.push('何卒よろしくお願いいたします。');
  lines.push('');
  lines.push('枚方市介護支援専門員連絡協議会 事務局');
  return lines.join('\n');
}

// 研修の日付表記の単一情報源 src/shared/trainingDate.mjs::formatTrainingDateJa を
// build（injectTrainingDatePlaceholders）が下記マーカー間へ formatTrainingDateJa_ として注入する。
// __TRAINING_DATE_BUILD_INJECT_START__
function formatTrainingDateJa_(dateStr, endTime) {
  throw new Error('formatTrainingDateJa_ is not injected — run build:gas (injectTrainingDatePlaceholders)');
}
// __TRAINING_DATE_BUILD_INJECT_END__

/**
 * メール・LINE・一覧の見出しに出す研修の日付（令和8年6月20日(土) 14:00〜16:30）。
 * セルの Date はここで文字列にする。文字列は new Date に通さない（日付だけの値が UTC 解釈で 9:00 になるため）。
 */
function formatTrainingDate_(rawDate, endTime) {
  if (!rawDate) return '';
  var text = Object.prototype.toString.call(rawDate) === '[object Date]'
    ? Utilities.formatDate(rawDate, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm')
    : String(rawDate);
  return formatTrainingDateJa_(text, formatTimeOnly_(endTime));
}

function formatDateForApi_(rawDate) {
  if (!rawDate) return '';
  if (Object.prototype.toString.call(rawDate) === '[object Date]') {
    return Utilities.formatDate(rawDate, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm');
  }
  if (typeof rawDate === 'string') {
    var parsedDate = new Date(rawDate);
    if (!isNaN(parsedDate.getTime())) {
      return Utilities.formatDate(parsedDate, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm');
    }
  }
  return String(rawDate);
}

/** 時刻セル（HH:mm）を文字列で返す。Date型もシート上の時刻セルも正しく処理する */
function formatTimeOnly_(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]') {
    return Utilities.formatDate(val, 'Asia/Tokyo', 'HH:mm');
  }
  var s = String(val).trim();
  if (/^\d{2}:\d{2}$/.test(s)) return s;
  if (/^\d{1,2}:\d{2}$/.test(s)) {
    var parts = s.split(':');
    return ('0' + parts[0]).slice(-2) + ':' + parts[1];
  }
  return '';
}

function parseTrainingOptions_(raw) {
  var defaultResult = {
    fieldConfig: null,
    cancelAllowed: false,
    inquiryPerson: '',
    inquiryContactType: 'PHONE',
    inquiryContactValue: '',
    inquiryPhone: '',
    inquiryEmail: '',
    askMemberNumber: null,
  };
  var text = String(raw || '').trim();
  if (!text) return defaultResult;
  try {
    var parsed = JSON.parse(text);
    if (parsed && parsed.fieldConfig !== undefined) {
      var contactType = String(parsed.inquiryContactType || 'PHONE') === 'EMAIL' ? 'EMAIL' : 'PHONE';
      var contactValue = String(parsed.inquiryContactValue || '');
      // 新フィールド優先、なければ旧フィールドから復元（後方互換）
      var phone = String(parsed.inquiryPhone || '');
      var email = String(parsed.inquiryEmail || '');
      if (!phone && !email) {
        if (contactType === 'PHONE') { phone = contactValue; }
        else { email = contactValue; }
      }
      return {
        fieldConfig: parsed.fieldConfig || null,
        cancelAllowed: parsed.cancelAllowed === true,
        inquiryPerson: String(parsed.inquiryPerson || ''),
        inquiryContactType: contactType,
        inquiryContactValue: contactValue,
        inquiryPhone: phone,
        inquiryEmail: email,
        // BR-21: 真偽で入っているときだけ持つ。null は「未設定（費用から決める）」
        askMemberNumber: typeof parsed.askMemberNumber === 'boolean' ? parsed.askMemberNumber : null,
      };
    }
    // 旧形式（fieldConfigオブジェクトのみ）
    return {
      fieldConfig: parsed || null,
      cancelAllowed: false,
      inquiryPerson: '',
      inquiryContactType: 'PHONE',
      inquiryContactValue: '',
      inquiryPhone: '',
      inquiryEmail: '',
      askMemberNumber: null,
    };
  } catch (e) {
    return defaultResult;
  }
}

function serializeTrainingOptions_(fieldConfig, cancelAllowed, inquiryPerson, inquiryContactType, inquiryContactValue, inquiryPhone, inquiryEmail, askMemberNumber) {
  var options = {
    fieldConfig: fieldConfig || null,
    cancelAllowed: cancelAllowed === true,
    inquiryPerson: String(inquiryPerson || ''),
    inquiryContactType: String(inquiryContactType || 'PHONE') === 'EMAIL' ? 'EMAIL' : 'PHONE',
    inquiryContactValue: String(inquiryContactValue || ''),
    inquiryPhone: String(inquiryPhone || ''),
    inquiryEmail: String(inquiryEmail || ''),
  };
  // BR-21: 真偽のときだけ書く。書かなければ resolveTrainingAsksMemberNumber_ が費用から決める
  if (typeof askMemberNumber === 'boolean') options.askMemberNumber = askMemberNumber;
  return JSON.stringify(options);
}

function normalizeInquiryContacts_(phone, email, legacyValue) {
  var p = String(phone || '').trim();
  var e = String(email || '').trim();
  // 新フィールドが両方空の場合は旧フィールドにフォールバック
  if (!p && !e) {
    var legacy = String(legacyValue || '').trim();
    if (legacy) {
      var emailPat = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (emailPat.test(legacy)) { e = legacy; }
      else { p = legacy; }
    }
  }
  if (!p && !e) {
    throw new Error('問い合わせ窓口の電話番号またはメールアドレスを入力してください。');
  }
  var phonePat = /^[0-9+\-() ー−]{6,}$/;
  var emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (p && !phonePat.test(p)) {
    throw new Error('電話番号の形式が正しくありません: ' + p);
  }
  if (e && !emailPattern.test(e)) {
    throw new Error('メールアドレスの形式が正しくありません: ' + e);
  }
  // 後方互換: inquiryContactValue には電話優先で1件格納
  var primaryValue = p || e;
  var primaryType = p ? 'PHONE' : 'EMAIL';
  return { phone: p, email: e, primaryType: primaryType, primaryValue: primaryValue };
}

// 旧関数（後方互換、seed/test コード向け）
function normalizeInquiryContact_(inquiryContactValue) {
  var value = String(inquiryContactValue || '').trim();
  if (!value) {
    throw new Error('問い合わせ窓口の連絡先を入力してください。');
  }
  var emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var phonePattern = /^[0-9+\-() ー−]{6,}$/;
  if (emailPattern.test(value)) {
    return { type: 'EMAIL', value: value };
  }
  if (phonePattern.test(value)) {
    return { type: 'PHONE', value: value };
  }
  throw new Error('問い合わせ窓口の連絡先は電話番号またはメールアドレス形式で入力してください。');
}

function mapTrainingRowsForApi_(trainingRows) {
  return (trainingRows || []).map(function(t) {
    var availability = computeTrainingAvailability_(t);
    var feesRaw = String(t['費用JSON'] || '');
    var fees = [];
    if (feesRaw) {
      try {
        fees = JSON.parse(feesRaw);
      } catch (e) {
        var n = Number(feesRaw);
        if (!isNaN(n) && n >= 0) {
          fees = [{ label: '会員', amount: n }];
        }
      }
    }
    if (!fees || fees.length === 0) {
      fees = [{ label: '会員', amount: 0 }, { label: '非会員', amount: 0 }];
    }

    var trainingOptions = parseTrainingOptions_(t['項目設定JSON']);

    return {
      id: String(t['研修ID'] || ''),
      title: String(t['研修名'] || ''),
      summary: String(t['研修概要'] || ''),
      description: String(t['研修内容'] || ''),
      guidePdfUrl: String(t['案内状URL'] || ''),
      thumbnailUrl: String(t['案内状サムネイルURL'] || ''),
      applicationUrl: String(t['申込URL'] || ''), // v376.30: 外部申込フォーム URL
      // v376.7: admin 一覧で削除済フィルタを表示するため isDeleted を公開（公開ポータルは別パス）
      isDeleted: toBoolean_(t['削除フラグ']),
      date: formatDateForApi_(t['開催日']),
      endTime: formatTimeOnly_(t['開催終了時刻']),
      capacity: Number(t['定員'] || 0),
      applicants: Number(t['申込者数'] || 0),
      location: String(t['開催場所'] || ''),
      status: availability.isApplicationOpen ? 'OPEN' : 'CLOSED',
      lifecycleStatus: availability.lifecycleStatus,
      applicationStatus: availability.applicationStatus,
      applicationStatusReason: availability.applicationStatusReason,
      isApplicationOpen: availability.isApplicationOpen,
      organizer: String(t['主催者'] || ''),
      isNonMandatory: toBoolean_(t['法定外研修フラグ']),
      fees: fees,
      applicationOpenDate: formatDateForApi_(t['申込開始日']),
      applicationCloseDate: formatDateForApi_(t['申込締切日']),
      instructor: String(t['講師'] || ''),
      fieldConfig: trainingOptions.fieldConfig,
      cancelAllowed: trainingOptions.cancelAllowed,
      inquiryPerson: trainingOptions.inquiryPerson,
      inquiryContactType: trainingOptions.inquiryContactType,
      inquiryContactValue: trainingOptions.inquiryContactValue,
      inquiryPhone: trainingOptions.inquiryPhone,
      inquiryEmail: trainingOptions.inquiryEmail,
      // BR-21: 判定済みの値を渡す（画面は費用から自分で決めない）
      askMemberNumber: resolveTrainingAsksMemberNumber_(t),
    };
  });
}

function getTrainingManagementData_() {
  // v376.7: admin 一覧では削除済も含めて全件返す（isDeleted で識別、frontend で filter）。
  //   公開ポータルは fetchAllData_ など別 API パスで !削除フラグ filter 済み。
  var cache = CacheService.getScriptCache();
  // _v3（2026-11-02）: registrarEmail を足した。古い形のキャッシュを返さないため鍵を変えた（版は TRAINING_MANAGEMENT_CACHE_VERSION_）
  var cacheKey = getTrainingManagementCacheKey_() + TRAINING_MANAGEMENT_CACHE_VERSION_;
  var cached = getChunkedCache_(cache, cacheKey);
  if (cached) return cached;

  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var trainingRows = getRowsAsObjects_(ss, 'T_研修');

  // 2026-11-02（operator 決定）: 研修登録者は自分が登録した研修だけ操作できる。画面がボタンを出し分けるため、
  // 管理画面の一覧にだけ登録者を載せる（mapTrainingRowsForApi_ は公開ポータルでも使うので、そちらには載せない）
  var registrarById = {};
  trainingRows.forEach(function(r) {
    registrarById[String(r['研修ID'] || '')] = String(r['登録者メール'] || '').trim();
  });
  var trainings = mapTrainingRowsForApi_(trainingRows).map(function(t) {
    t.registrarEmail = registrarById[String(t.id || '')] || '';
    return t;
  }).sort(function(a, b) {
    return String(b.date || '').localeCompare(String(a.date || ''));
  });

  try {
    putChunkedCache_(cache, cacheKey, trainings, ALL_DATA_CACHE_TTL_SECONDS);
  } catch (e) {
    Logger.log('getTrainingManagementData_ cache skipped: ' + e.message);
  }
  return trainings;
}

// 研修の削除・復元を、この管理者に許すか（2026-11-02 operator 決定・docs/319 §5.9）。
// 研修の編集範囲が「自分の研修のみ」（OWN）のロールには許さない。MASTER は常に可。
// 以前はメニュー単位の判定だけで、研修登録者が他人の研修まで削除・復元できた。
// 管理者を確かめられない・編集範囲が読めないときは止める（fail-closed）。
// 段 2 で T_権限ロール.許可操作JSON による操作ごとの権限へ置き換える。
function assertTrainingDeleteAllowed_(session) {
  if (!session) throw new Error('管理者を確認できないため、研修の削除・復元はできません。');
  if (session.isMaster === true) return;
  var scope = String(session.trainingEditScope || '').toUpperCase();
  if (scope !== 'ALL') {
    throw new Error('このロールでは研修の削除・復元はできません（研修の編集範囲が「自分の研修のみ」のため）。');
  }
}

// 研修ごとの操作（書き込み・送信）。研修登録者（編集範囲 OWN）は自分が登録した研修にだけ許す
// （2026-11-02 operator 決定: 他の研修は見られるが、操作はできない）。値は対象の研修の見つけ方。
// 研修の保存は saveTraining_ の中で、削除・復元は assertTrainingDeleteAllowed_ で別に確かめる。
var TRAINING_SCOPED_OPERATION_ACTIONS_ = {
  regenerateThumbnailForTraining: 'trainingId',
  sendTrainingReminder: 'trainingId',
  sendTrainingMail: 'trainingId',
  addRosterEntry: 'trainingId',
  addGuestRosterEntry: 'trainingId',
  saveAttendance: 'applyId',
  saveAttendanceBatch: 'entries',
  cancelRosterEntry: 'applyId',
  updateRosterEntry: 'applyId',
};

// 操作の対象の研修IDを集める。見つけられないものがあれば止める（fail-closed）
function resolveTrainingIdsForOperation_(ss, opAction, payload) {
  var how = TRAINING_SCOPED_OPERATION_ACTIONS_[opAction];
  var p = payload || {};
  if (how === 'trainingId') {
    var tid = String(p.trainingId || '').trim();
    if (!tid) throw new Error('対象の研修を確かめられないため、この操作はできません（研修IDがありません）。');
    return [tid];
  }
  var applyIds = how === 'entries'
    ? (Array.isArray(p.entries) ? p.entries : []).map(function(e) { return String((e && e.applyId) || '').trim(); })
    : [String(p.applyId || '').trim()];
  if (applyIds.length === 0 || applyIds.some(function(id) { return !id; })) {
    throw new Error('対象の申込を確かめられないため、この操作はできません（申込IDがありません）。');
  }
  var trainingByApply = {};
  getRowsAsObjects_(ss, 'T_研修申込').forEach(function(r) {
    trainingByApply[String(r['申込ID'] || '')] = String(r['研修ID'] || '');
  });
  return applyIds.map(function(id) {
    var t = trainingByApply[id];
    if (!t) throw new Error('対象の申込が見つからないため、この操作はできません（申込ID: ' + id + '）。');
    return t;
  });
}

function assertTrainingOperationAllowed_(opAction, payload, session, getSs) {
  if (!TRAINING_SCOPED_OPERATION_ACTIONS_[opAction]) return;
  if (!session) throw new Error('管理者を確認できないため、この操作はできません。');
  if (session.isMaster === true) return;
  var scope = String(session.trainingEditScope || '').toUpperCase();
  if (scope === 'ALL') return;
  if (scope !== 'OWN') throw new Error('研修の編集範囲を確かめられないため、この操作はできません。');
  var loginId = String(session.loginId || '').trim().toLowerCase();
  if (!loginId) throw new Error('管理者を確認できないため、この操作はできません。');
  var ss = getSs();
  var trainingIds = resolveTrainingIdsForOperation_(ss, opAction, payload);
  var registrarById = {};
  getRowsAsObjects_(ss, 'T_研修').forEach(function(r) {
    registrarById[String(r['研修ID'] || '')] = String(r['登録者メール'] || '').trim().toLowerCase();
  });
  trainingIds.forEach(function(tid) {
    if (!(tid in registrarById)) throw new Error('対象の研修が見つからないため、この操作はできません（研修ID: ' + tid + '）。');
    if (registrarById[tid] !== loginId) {
      throw new Error('研修登録者は、自分が登録した研修だけ操作できます（研修ID: ' + tid + '）。');
    }
  });
}

// ── 研修の登録・削除・復元（2026-12-20・TRD §3.3 W1〜W8・データ・IF §15.10・docs/340 §13）────────────────
// - 新規登録・削除・復元は操作ID 必須。鍵の中で、読む → 確かめる → 研修の行と操作記録を 1 回の一括書き込み（runRecordedOperation_）
// - 変更は 1 行の上書き（データ・IF §15.1 の対象外）。差分セルだけを 1 回で書き、申込者数は書かない
//   （鍵はプロジェクトごとなので、公開・会員の申込が同じ間に書いた申込者数を、読んだ古い値で戻さない）
// - 差し替えた古い案内状・サムネイルのゴミ箱移動とキャッシュの消去は、書けた後・鍵の外（W5）
// ※ build pruner の罠を避けるため、正規表現リテラルと引数名 action を使わない（gas-admin-tool §4）
var TRAINING_TABLE_ = 'T_研修';
var TRAINING_REQUIRED_COLUMNS_ = ['研修ID', '研修名', '開催日', '研修状態コード', '削除フラグ', '更新日時'];

// スクリプトの鍵の中で fn を実行する（研修の登録・メールの書式の書き込みが共有する。鍵は「確かめる＋1 回の書き込み」の間だけ）
function withScriptWriteLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_WAIT_TIMEOUT_MS);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

// 表を 1 回読み、見出しと行（行の位置 i はシートの i + 2 行目）を返す。表・必要な列が無ければ止めて知らせる（W1・W6）
function readTableForWrite_(ss, tableName, requiredColumns, procedureLabel) {
  var sheet = ss.getSheetByName(tableName);
  if (!sheet) throw new Error(tableName + ' シートが見つかりません。');
  var values = sheet.getDataRange().getValues();
  var headers = (values[0] || []).map(String);
  var missing = requiredColumns.filter(function(c) { return headers.indexOf(c) < 0; });
  if (missing.length) failWriteAnomaly_(ss, procedureLabel, '表「' + tableName + '」に列「' + missing.join('」「') + '」がありません。');
  return { headers: headers, rows: rowsFromValues_(values) };
}

// keyColumn が key の行（{ index, row }）。無ければ null。2 行あれば止めて知らせる
function findUniqueRowForWrite_(ss, table, keyColumn, key, procedureLabel) {
  var found = null;
  for (var i = 0; i < table.rows.length; i += 1) {
    if (String(table.rows[i][keyColumn] || '') !== key) continue;
    if (found) failWriteAnomaly_(ss, procedureLabel, keyColumn + '「' + key + '」の行が 2 つあります。');
    found = { index: i, row: table.rows[i] };
  }
  return found;
}

// データの異常（列の欠け・ID の重複）は要確認通知に出してから止める（W6）。通常の入力の誤りは通知しない
function failWriteAnomaly_(ss, procedureLabel, message) {
  notifyMembershipChatSafely_(ss, 'ANOMALY', {
    '手続種別': procedureLabel,
    '異常内容': message + ' 管理者がデータ構造を確認してください。',
  });
  throw new Error(message + ' 管理者に連絡してください（データは変わっていません）。');
}

// 読んだ行（found: { index, row }）の列を変える計画を積む（差分セルだけ。表に無い列は書かない＝今どおり）
function txUpdateFoundRow_(tx, tableName, found, changes) {
  var headers = txHeaders_(tx, tableName);
  var orig = headers.map(function(h) { return found.row[h] === undefined ? '' : found.row[h]; });
  var next = orig.slice();
  Object.keys(changes).forEach(function(key) {
    var c = headers.indexOf(key);
    if (c >= 0) next[c] = changes[key];
  });
  txUpdateRow_(tx, tableName, found.index + 2, orig, next);
}

// v376.7: 研修の soft delete（削除フラグ=true）。物理削除しない。
//   payload: { trainingId, operationId }
//   返却: { trainingId, applicantCount, deleted: true, alreadyDeleted? } + operationId・alreadyApplied
//   申込実績がある場合も削除可能（呼出側で警告表示 → 確認後実行する設計）。
//   削除後は公開ポータル/admin dashboard から自動非表示（既存の !削除フラグ filter 経由）。
function softDeleteTraining_(payload) {
  return runTrainingDeleteFlagWrite_(payload, 'softDeleteTraining', true);
}

// v376.7: 研修の復元（削除フラグ=false）。soft delete の取消。返却: { trainingId, restored: true, alreadyActive? } + operationId・alreadyApplied
function restoreTraining_(payload) {
  return runTrainingDeleteFlagWrite_(payload, 'restoreTraining', false);
}

function runTrainingDeleteFlagWrite_(payload, actionName, deleted) {
  var trainingId = String((payload && payload.trainingId) || '').trim();
  if (!trainingId) throw new Error('trainingId が必要です。');
  var operationId = normalizeOperationId_(payload.operationId);
  var actorId = operationActorOf_(payload);
  var ss = getOrCreateDatabase_();
  var outcome = withScriptWriteLock_(function() {
    return runRecordedOperation_({
      ss: ss, operationId: operationId, actionName: actionName, boundary: APP_SECURITY_BOUNDARY, actorId: actorId,
    }, function(tx) {
      var table = readTableForWrite_(ss, TRAINING_TABLE_, TRAINING_REQUIRED_COLUMNS_, '研修の登録');
      tx.headers[TRAINING_TABLE_] = table.headers;
      var found = findUniqueRowForWrite_(ss, table, '研修ID', trainingId, '研修の登録');
      if (!found) throw new Error('対象研修が見つかりません: ' + trainingId);
      var isDeleted = toBoolean_(found.row['削除フラグ']);
      if (deleted && isDeleted) return { trainingId: trainingId, applicantCount: 0, deleted: true, alreadyDeleted: true };
      if (!deleted && !isDeleted) return { trainingId: trainingId, restored: true, alreadyActive: true };
      txUpdateFoundRow_(tx, TRAINING_TABLE_, found, { '削除フラグ': deleted, '更新日時': new Date().toISOString() });
      // 申込件数は削除の確認の参考（削除を止めない）
      return deleted
        ? { trainingId: trainingId, applicantCount: countActiveTrainingApplications_(ss, trainingId), deleted: true }
        : { trainingId: trainingId, restored: true };
    });
  });
  var result = outcome.result || {};
  if (!outcome.alreadyApplied && !result.alreadyDeleted && !result.alreadyActive) clearTrainingCachesSafely_();
  return Object.assign({}, result, { operationId: outcome.operationId, alreadyApplied: outcome.alreadyApplied });
}

// 取消されていない申込の件数（削除の確認の参考表示用）。読めなければ 0（削除を止めない・今どおり）
function countActiveTrainingApplications_(ss, trainingId) {
  try {
    return getRowsAsObjects_(ss, 'T_研修申込').filter(function(r) {
      return !toBoolean_(r['削除フラグ']) && String(r['研修ID'] || '') === trainingId && String(r['申込状態コード'] || '') !== 'CANCELED';
    }).length;
  } catch (e) {
    return 0;
  }
}

// 書けた後・鍵の外で研修のキャッシュを消す。消せなくても書き込みは済んでいるので止めない
function clearTrainingCachesSafely_() {
  try {
    clearAllDataCache_();
    clearAdminDashboardCache_();
    clearTrainingManagementCache_();
  } catch (e) {
    Logger.log('[training cache] ' + (e && e.message ? e.message : String(e)));
  }
}

/**
 * 研修を新規登録または更新する。
 * payload.id が空の場合は新規作成（operationId 必須）、ある場合は既存行の変更。
 * 2026-11-02（docs/319 1.1 #5）: 申込の受付と同じスクリプトロックの中で保存する。
 */
function saveTraining_(payload) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var saved;
  try {
    saved = saveTrainingLocked_(payload);
  } finally {
    lock.releaseLock();
  }
  // 書けた後・鍵の外（W5）: 新しく書いたときだけ、差し替えた古いファイルをゴミ箱へ移し、キャッシュを消す
  if (saved.wrote) {
    saved.trashUrls.forEach(function(url) { trashFileFromUrlIfPossible_(url); });
    clearTrainingCachesSafely_();
  }
  return saved.response;
}

// 研修の行に書く値（新規と変更で共通）。askMemberNumber は呼ぶ側が決める（変更で画面が送らなければ保存済みの値）
function trainingColumnValuesFromPayload_(payload, lifecycleStatus, askMemberNumber) {
  return {
    '研修名': payload.title || '',
    '開催日': payload.date || '',
    '開催終了時刻': payload.endTime || '',
    '定員': Number(payload.capacity || 0),
    '開催場所': payload.location || '',
    '研修状態コード': lifecycleStatus,
    '主催者': payload.organizer || '',
    '法定外研修フラグ': payload.isNonMandatory ? true : false,
    '研修概要': payload.summary || '',
    '研修内容': payload.description || '',
    '費用JSON': payload.fees ? JSON.stringify(payload.fees) : '[]',
    '申込開始日': payload.applicationOpenDate || '',
    '申込締切日': payload.applicationCloseDate || '',
    '講師': payload.instructor || '',
    '案内状URL': payload.guidePdfUrl || '',
    '案内状サムネイルURL': payload.thumbnailUrl || '',
    '申込URL': payload.applicationUrl || '', // v376.30: 外部申込フォーム URL
    '項目設定JSON': serializeTrainingOptions_(
      payload.fieldConfig,
      payload.cancelAllowed,
      payload.inquiryPerson,
      payload.inquiryContactType,
      payload.inquiryContactValue,
      payload.inquiryPhone,
      payload.inquiryEmail,
      askMemberNumber
    ),
  };
}

// 新しい研修ID（T + 8 桁）。読んだ表の研修ID と重ならないものを選ぶ
function newTrainingId_(table) {
  var used = {};
  table.rows.forEach(function(r) { used[String(r['研修ID'] || '')] = true; });
  for (var i = 0; i < 5; i += 1) {
    var id = 'T' + Utilities.getUuid().split('-').join('').substring(0, 8).toUpperCase();
    if (!used[id]) return id;
  }
  throw new Error('研修IDを採番できませんでした。もう一度お試しください。');
}

// 入力の確認 → 計画 → 1 回の書き込み（鍵の中で呼ぶ）。返却: { wrote, trashUrls, response }
function saveTrainingLocked_(payload) {
  if (!payload) throw new Error('payload が空です。');
  // 2026-11-02（BR-22・docs/319 §5.5）: 画面と同じ確認（src/shared/trainingRules.mjs）を通し、誤りをまとめて返す。
  // 以前は研修タイトル・開催日時をサーバーで確かめず、費用のマイナス・http(s) 以外の申込URL・定員 0 も受け付けていた。
  var fieldConfig = (payload.fieldConfig && typeof payload.fieldConfig === 'object') ? payload.fieldConfig : {};
  var capacityEnabled = fieldConfig.capacity !== false;
  var inputErrors = validateTrainingRegistration_({
    title: payload.title,
    date: payload.date,
    organizer: payload.organizer,
    location: payload.location,
    summary: payload.summary,
    inquiryPerson: payload.inquiryPerson,
    capacityEnabled: capacityEnabled,
    capacity: payload.capacity,
    feesEnabled: fieldConfig.fees !== false,
    fees: payload.fees,
    applicationOpenDate: payload.applicationOpenDate,
    applicationCloseDate: payload.applicationCloseDate,
    // 画面と同じく、申込URL の項目が無効なら確かめない（公開ポータルにも出ない）
    applicationUrl: fieldConfig.applicationUrl !== false ? payload.applicationUrl : '',
  });
  var normalizedContact = null;
  try {
    normalizedContact = normalizeInquiryContacts_(payload.inquiryPhone, payload.inquiryEmail, payload.inquiryContactValue);
  } catch (contactErr) {
    inputErrors.push({ field: 'inquiryContact', message: contactErr && contactErr.message ? contactErr.message : String(contactErr) });
  }
  if (inputErrors.length > 0) {
    throw new Error('入力に誤りがあります。' + inputErrors.map(function(e) { return e.message; }).join(' '));
  }
  // 定員の項目を無効にした研修は「定員なし」（0 で保存。満員の判定は 0 を定員なしとして扱う）
  if (!capacityEnabled) payload.capacity = 0;
  var organizer = String(payload.organizer || '').trim();
  var location = String(payload.location || '').trim();
  var summary = String(payload.summary || '').trim();
  var inquiryPerson = String(payload.inquiryPerson || '').trim();
  var lifecycleStatus = normalizeTrainingLifecycleStatus_(payload.lifecycleStatus || payload.status || 'PUBLISHED');
  payload.organizer = organizer;
  payload.location = location;
  payload.summary = summary;
  payload.status = lifecycleStatus;
  payload.lifecycleStatus = lifecycleStatus;
  payload.inquiryPerson = inquiryPerson;
  payload.inquiryPhone = normalizedContact.phone;
  payload.inquiryEmail = normalizedContact.email;
  payload.inquiryContactType = normalizedContact.primaryType;
  payload.inquiryContactValue = normalizedContact.primaryValue;

  // 管理者セッション情報
  var adminSession = payload.__adminSession || null;
  var adminEmail = adminSession ? String(adminSession.loginId || '') : '';
  var id = String(payload.id || '');
  // 新規は操作ID が要る（データ・IF §15.10）。入力の確認の後・DB を開く前に確かめる
  var operationId = id ? '' : normalizeOperationId_(payload.operationId);

  var ss = getOrCreateDatabase_();
  if (!ss.getSheetByName('T_研修')) throw new Error('T_研修 シートが見つかりません。');
  var now = new Date().toISOString();

  if (id) {
    // 既存行の変更: 差分セルだけを 1 回で書く（記録なし・データ・IF §15.1 の対象外）
    var table = readTableForWrite_(ss, TRAINING_TABLE_, TRAINING_REQUIRED_COLUMNS_, '研修の登録');
    var found = findUniqueRowForWrite_(ss, table, '研修ID', id, '研修の登録');
    if (!found) throw new Error('研修ID「' + id + '」が見つかりません。');
    var row = found.row;

    // docs/246 Phase 1-A: 旧 'TRAINING_REGISTRAR' ハードコードを trainingEditScope='OWN' 判定へ置換。
    // 挙動完全維持（LEGACY_ROLE_TRAINING_SCOPE で TR のみ OWN、他は ALL）。
    var trainingScope = adminSession ? String(adminSession.trainingEditScope || 'ALL').toUpperCase() : 'ALL';
    if (trainingScope === 'OWN') {
      var registrarEmail = String(row['登録者メール'] || '').trim().toLowerCase();
      if (!registrarEmail || registrarEmail !== adminEmail.toLowerCase()) {
        throw new Error('研修登録者は自身が登録した研修のみ編集可能です。');
      }
    }

    var changes = trainingColumnValuesFromPayload_(payload, lifecycleStatus,
      // 画面が送らなかった（古い画面など）ときは、保存済みの設定を消さずに残す
      typeof payload.askMemberNumber === 'boolean' ? payload.askMemberNumber : parseTrainingOptions_(row['項目設定JSON']).askMemberNumber);
    changes['更新日時'] = now;
    var tx = createSheetWriteTx_(ss);
    tx.headers[TRAINING_TABLE_] = table.headers;
    txUpdateFoundRow_(tx, TRAINING_TABLE_, found, changes);
    commitUnrecordedWrite_(tx);

    // v349: PDF / サムネイル差し替え時に旧ファイルを Drive 上で trashed にする（書けた後・鍵の外で呼ぶ側が行う）
    var trashUrls = [];
    var oldPdfUrl = String(row['案内状URL'] || '');
    var oldThumbUrl = String(row['案内状サムネイルURL'] || '');
    if (oldPdfUrl && oldPdfUrl !== String(payload.guidePdfUrl || '')) trashUrls.push(oldPdfUrl);
    if (oldThumbUrl && oldThumbUrl !== String(payload.thumbnailUrl || '')) trashUrls.push(oldThumbUrl);
    var applicants = table.headers.indexOf('申込者数') >= 0 ? row['申込者数'] : payload.applicants;
    return { wrote: true, trashUrls: trashUrls, response: buildTrainingSaveResponse_(payload, lifecycleStatus, Number(applicants || 0)) };
  }

  // 新規作成: 研修の行と操作記録を 1 回で書く。同じ操作ID の 2 回目は書かずに同じ研修ID を返す
  var outcome = runRecordedOperation_({
    ss: ss, operationId: operationId, actionName: 'saveTraining', boundary: APP_SECURITY_BOUNDARY, actorId: operationActorOf_(payload),
  }, function(planTx) {
    var newTable = readTableForWrite_(ss, TRAINING_TABLE_, TRAINING_REQUIRED_COLUMNS_, '研修の登録');
    planTx.headers[TRAINING_TABLE_] = newTable.headers;
    var newId = newTrainingId_(newTable);
    var values = trainingColumnValuesFromPayload_(payload, lifecycleStatus,
      typeof payload.askMemberNumber === 'boolean' ? payload.askMemberNumber : null);
    values['研修ID'] = newId;
    values['申込者数'] = 0;
    values['登録者メール'] = adminEmail;
    values['作成日時'] = now;
    values['更新日時'] = now;
    values['削除フラグ'] = false;
    txAppend_(planTx, TRAINING_TABLE_, values);
    return { trainingId: newId, created: true };
  });
  payload.id = String((outcome.result && outcome.result.trainingId) || '');
  var response = buildTrainingSaveResponse_(payload, lifecycleStatus, 0);
  response.operationId = outcome.operationId;
  response.alreadyApplied = outcome.alreadyApplied;
  return { wrote: !outcome.alreadyApplied, trashUrls: [], response: response };
}

/**
 * 会員/職員の研修申込を登録する。
 * - 重複申込を防止
 * - 受付期間/受付状態/定員を検証
 * - T_研修申込 へ追記
 * - T_研修 の申込者数を同期
 */
// 2026-12-19 docs/340 段 2（TRD §3.3 W1〜W8・データ・IF §15）: 会員マイページからの申込・取消。
// 読むのは 1 回（研修・会員・職員・外部申込者・申込）、申込（または取消）・申込者数・操作記録を 1 回の一括書き込みで書く。
// 同じ操作ID の 2 回目は書かずに前の結果を返す。キャッシュの消去は鍵の外。
// 以前は申込のたびに申込表の全行の区分の補正と関係表の読み直し（数え直しのたび）をしていた。
// 会員の経路は、同じ研修・同じ人の有効な申込があれば今まで通り新しく作らない（BR-23 v2.8 の受け付けは公開の申込だけ）。
var TRAINING_APPLY_READ_TABLES_ = ['T_研修', 'T_会員', 'T_事業所職員', 'T_外部申込者', 'T_研修申込'];

// 研修の申込・取消・名簿で読む表を、なるべく少ない通信で読む（2026-12-19 docs/340 §7 の実測: 表 1 つの読み込みが 0.3〜0.7 秒）。
// T_研修 は SpreadsheetApp で読む（開催日・申込期間を Date のまま判定に使うため）。
// 残りの 4 表は Sheets API の 1 回の通信で読む。日付のセルは文字列になるが、計画はこの 4 表の日付を判定に使わず、
// 差分だけを書く（txUpdateRow_）ので変えないセルは書き戻さない。通信に失敗したら今まで通り 1 表ずつ読む。
// 戻り値は getRowsAsObjectsBatch_ と同じ（表名 → 行の配列。行の位置 i はシートの i + 2 行目）。
// 1 回の通信で読めたときは、同じ通信で操作記録（T_操作記録）も読み、見出しと一緒に
// trainingApplyRecordContext_ で runRecordedOperation_ へ渡す（見出し・操作記録を表ごとに読み直さない）
function readTrainingApplySnap_(ss) {
  var restNames = ['T_会員', 'T_事業所職員', 'T_外部申込者', 'T_研修申込', OPERATION_RECORD_TABLE_];
  var values = fetchSheetsValuesBatch_(ss, restNames.map(function(n) { return "'" + n + "'"; }), 'ROWS');
  if (!values) return getRowsAsObjectsBatch_(ss, TRAINING_APPLY_READ_TABLES_);
  var trainingSheet = ss.getSheetByName('T_研修');
  var trainingValues = trainingSheet ? trainingSheet.getDataRange().getValues() : [];
  var snap = { 'T_研修': rowsFromValues_(trainingValues) };
  var headers = { 'T_研修': (trainingValues[0] || []).map(String) };
  for (var i = 0; i < restNames.length; i += 1) {
    if (restNames[i] !== OPERATION_RECORD_TABLE_) snap[restNames[i]] = rowsFromValues_(values[i]);
    headers[restNames[i]] = (values[i][0] || []).map(String);
  }
  // 表名 → 行の配列の形を崩さないよう、列挙されない印として持つ
  Object.defineProperty(snap, '__recordContext', {
    value: { headers: headers, operationRows: rowsFromValues_(values[restNames.length - 1]) }, enumerable: false,
  });
  return snap;
}

// runRecordedOperation_ の ctx に足す見出しと操作記録（1 回の通信で読めなかったときは空・今まで通り表から読む）
function trainingApplyRecordContext_(snap) {
  return (snap && snap.__recordContext) || {};
}

// ── D2: 書いた後に定員を数え直す（2026-12-19 operator 決定・TRD §3.3 W7・docs/340 §6）──────────
// 鍵はプロジェクトごとなので、公開・会員・管理からの申込は互いに並ばない（鍵を持つ間は実測 2.4〜5 秒）。
// 申込を書いた後に、申込の表を Sheets API で読み直し（同じ実行の SpreadsheetApp は一括書き込みの後を返さない）、
// その研修の有効な申込を行の順（書かれた順）に並べる。自分の申込が定員より後ろなら、自分の申込だけを取り消す。
// どの経路も同じ順で判定するので、超えた分だけが取り消される。管理画面の名簿の追加は、定員を超えても事務局の判断で入れるので対象外。
var TRAINING_CAPACITY_OVERFLOW_NOTE_ = '定員超過のため自動で取り消し（同時に届いた申込）';

// found: { index, row }（書く前に読んだ研修の行）、writtenApplicants: さっき書いた申込者数（表示用の写し）
// 戻り値: { checked: 数え直せたか, overflow: 自分の申込を取り消したか }
function settleTrainingCapacityAfterCommit_(ss, found, applyId, writtenApplicants, nowIso) {
  var capacity = Number(found.row['定員'] || 0);
  if (!(capacity > 0)) return { checked: true, overflow: false };
  var fresh = readTrainingApplyRowsViaApi_(ss, found.row);
  if (!fresh) return { checked: false, overflow: false };
  var applyRows = fresh['T_研修申込'];
  var applied = getTrainingApplicationRows_(ss, {
    appliedOnly: true, trainingId: String(found.row['研修ID'] || ''),
    context: buildTrainingApplicationRelationContextFromRows_(fresh), rows: applyRows,
  });
  var rank = -1;
  for (var i = 0; i < applied.length; i += 1) if (String(applied[i]['申込ID'] || '') === applyId) { rank = i; break; }
  if (rank < 0) return { checked: false, overflow: false };
  if (rank < capacity) return { checked: true, overflow: false };

  var tx = createSheetWriteTx_(ss);
  var aHeaders = txHeaders_(tx, 'T_研修申込');
  var needed = ['申込状態コード', '取消日時', '更新日時', '備考'];
  for (var n = 0; n < needed.length; n += 1) if (aHeaders.indexOf(needed[n]) < 0) return { checked: false, overflow: false };
  var rowIndex = applyRows.indexOf(applied[rank]);
  var aOrig = aHeaders.map(function(h) { return applied[rank][h] === undefined ? '' : applied[rank][h]; });
  var aNext = aOrig.slice();
  aNext[aHeaders.indexOf('申込状態コード')] = 'CANCELED';
  aNext[aHeaders.indexOf('取消日時')] = nowIso;
  aNext[aHeaders.indexOf('更新日時')] = nowIso;
  aNext[aHeaders.indexOf('備考')] = TRAINING_CAPACITY_OVERFLOW_NOTE_;
  txUpdateRow_(tx, 'T_研修申込', rowIndex + 2, aOrig, aNext);
  // 申込者数（表示用の写し）は、さっき書いた値から数え直した値へ
  var tHeaders = txHeaders_(tx, 'T_研修');
  var countCol = tHeaders.indexOf('申込者数');
  if (countCol >= 0) {
    var tOrig = tHeaders.map(function(h) { return found.row[h] === undefined ? '' : found.row[h]; });
    tOrig[countCol] = writtenApplicants;
    var tNext = tOrig.slice();
    tNext[countCol] = applied.length - 1;
    txUpdateRow_(tx, 'T_研修', found.index + 2, tOrig, tNext);
  }
  var commit = txCommit_(tx);
  if (commit.status === 'APPLIED') return { checked: true, overflow: true };
  // 取り消せなかった（定員を 1 人超えたまま）。申込は有効なので受け付けとして返し、事務局が名簿で気づけるよう記録する
  console.error('[capacity] 定員超過の申込を取り消せませんでした（研修ID ' + String(found.row['研修ID'] || '') + '・' + commit.status + '）');
  return { checked: true, overflow: false, compensationFailed: true };
}

// 数え直しに使う 4 表を Sheets API の 1 回の通信で読む（失敗したら null・SpreadsheetApp では読まない）。T_研修 は書く前に読んだ行を使う
function readTrainingApplyRowsViaApi_(ss, trainingRow) {
  var restNames = ['T_会員', 'T_事業所職員', 'T_外部申込者', 'T_研修申込'];
  var values = fetchSheetsValuesBatch_(ss, restNames.map(function(n) { return "'" + n + "'"; }), 'ROWS');
  if (!values) return null;
  var out = { 'T_研修': [trainingRow] };
  for (var i = 0; i < restNames.length; i += 1) out[restNames[i]] = rowsFromValues_(values[i]);
  return out;
}

// 送り直し（同じ操作ID）で、最初の申込が定員超過で取り消されていたか（読んだ行で）
function isCapacityOverflowCanceledInSnap_(snap, applyId) {
  var rows = snap['T_研修申込'] || [];
  for (var i = 0; i < rows.length; i += 1) {
    if (String(rows[i]['申込ID'] || '') !== applyId) continue;
    return String(rows[i]['申込状態コード'] || '') === 'CANCELED' && String(rows[i]['備考'] || '') === TRAINING_CAPACITY_OVERFLOW_NOTE_;
  }
  return false;
}

function applyTraining_(payload) {
  return runMemberTrainingWrite_(payload, 'applyTraining', planMemberTrainingApplication_);
}

/**
 * 申込済み研修をキャンセルする（研修のキャンセル可否を確かめ、APPLIED の申込を CANCELED にし、申込者数を数え直す）。
 */
function cancelTraining_(payload) {
  return runMemberTrainingWrite_(payload, 'cancelTraining', planMemberTrainingCancel_);
}

function runMemberTrainingWrite_(payload, actionName, planFn) {
  if (!payload) throw new Error('payload が空です。');
  var input = {
    trainingId: String(payload.trainingId || '').trim(),
    memberId: String(payload.memberId || '').trim(),
    staffId: String(payload.staffId || '').trim(),
  };
  if (!input.trainingId) throw new Error('trainingId が未指定です。');
  if (!input.memberId) throw new Error('memberId が未指定です。');
  var operationId = normalizeOperationId_(payload.operationId);
  var actorId = operationActorOf_(payload);

  var outcome;
  var overflow = false;
  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_WAIT_TIMEOUT_MS);
  try {
    var ss = getOrCreateDatabase_();
    var snap = readTrainingApplySnap_(ss);
    var nowIso = new Date().toISOString();
    var recordContext = trainingApplyRecordContext_(snap);
    outcome = runRecordedOperation_({
      ss: ss, operationId: operationId, actionName: actionName, boundary: APP_SECURITY_BOUNDARY, actorId: actorId,
      headers: recordContext.headers, operationRows: recordContext.operationRows,
    }, function(tx) {
      return planFn(tx, snap, input, nowIso);
    });
    // D2: 新しく申込を書いたときだけ定員を数え直す。送り直しは最初の申込が取り消されていたかを見る
    var applied = outcome.result || {};
    if (actionName === 'applyTraining' && applied.applicationId && !applied.duplicate) {
      if (outcome.alreadyApplied) {
        overflow = isCapacityOverflowCanceledInSnap_(snap, String(applied.applicationId));
      } else {
        overflow = settleTrainingCapacityAfterCommit_(ss, findTrainingInSnap_(snap, input.trainingId),
          String(applied.applicationId), applied.applicants, nowIso).overflow;
      }
    }
  } finally {
    lock.releaseLock();
  }
  if (!outcome.alreadyApplied || overflow) {
    clearAllDataCache_();
    clearAdminDashboardCache_();
    clearTrainingManagementCache_();
  }
  if (overflow) throw new Error('定員に達したため、申し込みできません。');
  return outcome.result;
}

// 読んだ行の中の研修（削除されていないもの）。位置 index はシートの index + 2 行目
function findTrainingInSnap_(snap, trainingId) {
  var trainings = snap['T_研修'] || [];
  for (var i = 0; i < trainings.length; i += 1) {
    if (String(trainings[i]['研修ID'] || '') === trainingId && !toBoolean_(trainings[i]['削除フラグ'])) {
      return { index: i, row: trainings[i] };
    }
  }
  return null;
}

// 会員（と職員）が実在し、職員がその会員に属するか（assertTrainingMemberApplicationWritable_ と同じ規則を読んだ行で）
function assertMemberApplicantInSnap_(snap, memberId, staffId) {
  var member = (snap['T_会員'] || []).filter(function(row) {
    return !toBoolean_(row['削除フラグ']) && String(row['会員ID'] || '') === memberId;
  });
  if (!member.length) throw new Error('対象会員が見つかりません。');
  if (!staffId) return;
  var staff = (snap['T_事業所職員'] || []).filter(function(row) {
    return !toBoolean_(row['削除フラグ']) && String(row['職員ID'] || '') === staffId;
  });
  if (!staff.length) throw new Error('対象職員が見つかりません。');
  if (String(staff[0]['会員ID'] || '') !== memberId) throw new Error('職員IDと会員IDの紐付けが一致しません。');
}

// 研修の申込者数（表示用の写し）と更新日時を書き込み計画に予約する
function txTrainingApplicantCount_(tx, found, applicants, nowIso) {
  var headers = txHeaders_(tx, 'T_研修');
  var orig = headers.map(function(h) { return found.row[h] === undefined ? '' : found.row[h]; });
  var next = orig.slice();
  if (headers.indexOf('申込者数') >= 0) next[headers.indexOf('申込者数')] = applicants;
  if (headers.indexOf('更新日時') >= 0) next[headers.indexOf('更新日時')] = nowIso;
  txUpdateRow_(tx, 'T_研修', found.index + 2, orig, next);
}

function appliedRowsInSnap_(tx, snap, trainingId) {
  return getTrainingApplicationRows_(tx.ss, {
    appliedOnly: true, trainingId: trainingId,
    context: buildTrainingApplicationRelationContextFromRows_(snap), rows: snap['T_研修申込'] || [],
  });
}

function planMemberTrainingApplication_(tx, snap, input, nowIso) {
  assertMemberApplicantInSnap_(snap, input.memberId, input.staffId);
  var found = findTrainingInSnap_(snap, input.trainingId);
  if (!found) throw new Error('対象研修が見つかりません。');
  var headers = txHeaders_(tx, 'T_研修');
  ['申込開始日', '申込締切日', '定員', '申込者数'].forEach(function(h) {
    if (headers.indexOf(h) < 0) throw new Error('T_研修 に必要な列がありません: ' + h);
  });
  var availability = computeTrainingAvailability_(found.row);
  if (!availability.isApplicationOpen) throw new Error(availability.applicationStatusReason || 'この研修は受付期間外です。');

  // 重複・定員の判定は 3 経路で同じルール（数え方は countAppliedApplicants_ と同じ）
  var applied = appliedRowsInSnap_(tx, snap, input.trainingId);
  for (var i = 0; i < applied.length; i += 1) {
    if (isMemberApplicationRecord_(applied[i], input.trainingId, input.memberId, input.staffId)) {
      return { applicationId: String(applied[i]['申込ID'] || ''), applicants: applied.length, duplicate: true };
    }
  }
  var capacity = Number(found.row['定員'] || 0);
  if (capacity > 0 && applied.length >= capacity) throw new Error('定員に達したため、申し込みできません。');

  var applicationId = generateTrainingApplyId_();
  txAppend_(tx, 'T_研修申込', {
    '申込ID': applicationId, '研修ID': input.trainingId, '会員ID': input.memberId,
    '申込者区分コード': 'MEMBER', '申込者ID': input.memberId, '職員ID': input.staffId,
    '申込状態コード': 'APPLIED', '申込日時': nowIso, '取消日時': '', '備考': '',
    '作成日時': nowIso, '更新日時': nowIso, '削除フラグ': false,
  });
  var applicants = applied.length + 1;
  txTrainingApplicantCount_(tx, found, applicants, nowIso);
  return { applicationId: applicationId, applicants: applicants, duplicate: false };
}

function planMemberTrainingCancel_(tx, snap, input, nowIso) {
  var found = findTrainingInSnap_(snap, input.trainingId);
  if (!found) throw new Error('対象研修が見つかりません。');
  var tHeaders = txHeaders_(tx, 'T_研修');
  var tCols = {};
  tHeaders.forEach(function(h, idx) { tCols[h] = idx; });
  var tRow = tHeaders.map(function(h) { return found.row[h] === undefined ? '' : found.row[h]; });
  if (!isTrainingCancelable_(tRow, tCols)) throw new Error('この研修はキャンセルできません。');

  var applies = snap['T_研修申込'] || [];
  var aIndex = -1;
  for (var r = 0; r < applies.length; r += 1) {
    var row = applies[r];
    if (toBoolean_(row['削除フラグ'])) continue;
    if (!isMemberApplicationRecord_(row, input.trainingId, input.memberId, input.staffId)) continue;
    if (String(row['申込状態コード'] || '') !== 'APPLIED') continue;
    aIndex = r;
    break;
  }
  if (aIndex < 0) throw new Error('キャンセル対象の申込が見つかりません。');
  var aHeaders = txHeaders_(tx, 'T_研修申込');
  ['研修ID', '職員ID', '申込状態コード', '取消日時', '更新日時', '削除フラグ'].forEach(function(h) {
    if (aHeaders.indexOf(h) < 0) throw new Error('T_研修申込 に必要な列がありません: ' + h);
  });
  var target = applies[aIndex];
  var aOrig = aHeaders.map(function(h) { return target[h] === undefined ? '' : target[h]; });
  var aNext = aOrig.slice();
  aNext[aHeaders.indexOf('申込状態コード')] = 'CANCELED';
  aNext[aHeaders.indexOf('取消日時')] = nowIso;
  aNext[aHeaders.indexOf('更新日時')] = nowIso;
  txUpdateRow_(tx, 'T_研修申込', aIndex + 2, aOrig, aNext);

  var targetId = String(target['申込ID'] || '');
  var applicants = appliedRowsInSnap_(tx, snap, input.trainingId).filter(function(a) {
    return String(a['申込ID'] || '') !== targetId;
  }).length;
  txTrainingApplicantCount_(tx, found, applicants, nowIso);
  return { canceled: true, applicants: applicants };
}

function isTrainingCancelable_(trainingRow, trainingCols) {
  var idx = trainingCols['項目設定JSON'];
  if (idx == null) return false;
  var options = parseTrainingOptions_(trainingRow[idx]);
  if (options.cancelAllowed !== true) return false;
  // 2026-10-13: 開催日を過ぎた研修は取り消せない（以前は開催後でも取り消せ、受講済みの記録が「取消」に変わった）。
  // 2026-11-02（operator 決定・BR-22）: 受付と同じく開催日の当日 23:59（日本時間）まで。以前は開始時刻で締めていた
  // 2026-11-03: 開催日の列が無い・空・読めないときは取り消させない（以前は日付を確かめずに通していた・fail-closed）。
  var dateIdx = trainingCols['開催日'];
  var eventEndMs = dateIdx == null ? null : jstDayEndMs_(trainingRow[dateIdx]);
  if (eventEndMs == null) return false;
  if (new Date().getTime() > eventEndMs) return false;
  return true;
}

function countAppliedApplicants_(ss, trainingId) {
  return getTrainingApplicationRows_(ss, { appliedOnly: true, trainingId: String(trainingId || '') }).length;
}

// ── 研修申込の共通ルール ────────────────────────────────────────────────
//
// 2026-09-27: 申込の入口は 3 つある（会員マイページ / 公開ポータル / 管理画面の名簿追加）。
// 以前はそれぞれが独自に判定しており、管理画面からの追加には重複検査も定員検査も無く、
// 公開申込は同じメールの人でも申込のたびに T_外部申込者 を作り直していた。
// 「どこから登録しても 1 人の申込は 1 人」を守るため、判定をここに集める。
// 入口ごとの手続き（本人確認・権限・メール）は別物なので共通化しない。

// 外部申込者の同一性はメールアドレスで見る。氏名は表記ゆれが避けられず、
// 同姓同名もありうるので鍵にしない。メールが無い場合だけ新規に起こす。
function normalizeApplicantEmailKey_(email) {
  return String(email == null ? '' : email).trim().toLowerCase();
}

// 既存の外部申込者を返す。無ければ 1 件だけ作る。
// 連絡先が変わっていれば最新で上書きする（同じ人を増やさない）。
function resolveOrCreateExternalApplicant_(ss, info) {
  var sheet = ss.getSheetByName('T_外部申込者');
  if (!sheet) throw new Error('T_外部申込者 シートが見つかりません。');
  var emailKey = normalizeApplicantEmailKey_(info && info.email);
  var nowIso = new Date().toISOString();

  if (emailKey) {
    var found = null;
    var rows = getRowsAsObjectsFromSheet_(sheet);
    for (var i = 0; i < rows.length; i += 1) {
      if (toBoolean_(rows[i]['削除フラグ'])) continue;
      if (normalizeApplicantEmailKey_(rows[i]['メールアドレス']) !== emailKey) continue;
      found = rows[i];
      break;
    }
    if (found) {
      var externalId = String(found['外部申込者ID'] || '');
      updateExternalApplicantContact_(ss, externalId, info, nowIso);
      return { externalId: externalId, created: false };
    }
  }

  var newId = 'EXT-' + Utilities.getUuid().slice(0, 8).toUpperCase();
  appendRowsByHeaders_(ss, 'T_外部申込者', [{
    '外部申込者ID': newId,
    '氏名': String((info && info.name) || ''),
    'フリガナ': String((info && info.kana) || ''),
    'メールアドレス': String((info && info.email) || ''),
    '電話番号': String((info && info.phone) || ''),
    '事業所名': String((info && info.officeName) || ''),
    '同意日時': nowIso,
    '作成日時': nowIso,
    '更新日時': nowIso,
    '削除フラグ': false,
  }]);
  return { externalId: newId, created: true };
}

// 既存の外部申込者の連絡先を、空でない値だけ更新する。
// 空で上書きすると、管理画面のゲスト追加（メール任意）が既存の連絡先を消してしまう。
function updateExternalApplicantContact_(ss, externalId, info, nowIso) {
  try {
    var sheet = ss.getSheetByName('T_外部申込者');
    var found = findRowByColumnValue_(sheet, '外部申込者ID', String(externalId || ''));
    if (!found) return;
    var cols = found.columns;
    var row = found.row;
    var updates = {
      '氏名': (info && info.name) || '',
      'フリガナ': (info && info.kana) || '',
      '電話番号': (info && info.phone) || '',
      '事業所名': (info && info.officeName) || '',
    };
    var changed = false;
    for (var key in updates) {
      if (!Object.prototype.hasOwnProperty.call(updates, key)) continue;
      var value = String(updates[key] || '').trim();
      if (!value || cols[key] == null) continue;
      // 2026-10-13: 登録済みの値は上書きしない（空欄だけ埋める）。この経路は匿名の公開申込で、
      // メールアドレスを知っていれば他人の氏名・電話を書き換えられた（名簿にそのまま出る）。
      // 連絡先の変更は事務局が名簿で行う。
      if (String(row[cols[key]] || '').trim() !== '') continue;
      row[cols[key]] = value;
      changed = true;
    }
    if (!changed) return;
    if (cols['更新日時'] != null) row[cols['更新日時']] = nowIso;
    sheet.getRange(found.rowNumber, 1, 1, row.length).setValues([row]);
  } catch (e) {
    Logger.log('[updateExternalApplicantContact_] ' + externalId + ': ' + e.message);
  }
}

// 同じ研修に同じ人の有効な申込が既にあるか。無ければ null。
// applicant: { kind: 'MEMBER'|'EXTERNAL', memberId, staffId, externalId }
function findExistingTrainingApplication_(ss, trainingId, applicant) {
  var rows = getTrainingApplicationRows_(ss, { appliedOnly: true, trainingId: String(trainingId || '') });
  var kind = String((applicant && applicant.kind) || '');
  for (var i = 0; i < rows.length; i += 1) {
    var row = rows[i];
    if (kind === 'MEMBER') {
      if (isMemberApplicationRecord_(row, trainingId, applicant.memberId, applicant.staffId)) return row;
      continue;
    }
    if (String(row['申込者区分コード'] || '') !== 'EXTERNAL') continue;
    var target = String((applicant && applicant.externalId) || '');
    if (!target) continue;
    // 申込者ID と 外部申込者ID のどちらに入っているかは経路によって違う（申込者解決の 2 モデル）。
    if (String(row['申込者ID'] || '') === target || String(row['外部申込者ID'] || '') === target) return row;
  }
  return null;
}

// 研修IDだけ分かっている呼び出し元（管理画面の名簿追加）向け。
function evaluateTrainingCapacityForTraining_(ss, trainingId) {
  var capacityValue = 0;
  try {
    var found = findRowByColumnValue_(ss.getSheetByName('T_研修'), '研修ID', String(trainingId || ''));
    if (found && found.columns['定員'] != null) capacityValue = found.row[found.columns['定員']];
  } catch (e) {
    Logger.log('[evaluateTrainingCapacityForTraining_] ' + trainingId + ': ' + e.message);
  }
  return evaluateTrainingCapacity_(ss, trainingId, capacityValue);
}

// 定員の判定。数え方は countAppliedApplicants_ に一本化する。
// 管理画面からは意図的に超過させられるが、超えたことは呼び出し元へ返して伝える
// （運用の基本は定員そのものを広げること）。
function evaluateTrainingCapacity_(ss, trainingId, capacityValue) {
  var capacity = Number(capacityValue || 0);
  var applicants = countAppliedApplicants_(ss, trainingId);
  return {
    capacity: capacity,
    applicants: applicants,
    isFull: capacity > 0 && applicants >= capacity,
  };
}

function isMemberApplicationRecord_(rowObj, trainingId, memberId, staffId) {
  if (String(rowObj['研修ID'] || '') !== String(trainingId || '')) return false;
  if (String(rowObj['職員ID'] || '') !== String(staffId || '')) return false;
  var applicantType = getApplicationApplicantType_(rowObj);
  var applicantId = getApplicationApplicantId_(rowObj);
  if (applicantType || applicantId) {
    return applicantType === 'MEMBER' && applicantId === String(memberId || '');
  }
  return String(rowObj['会員ID'] || '') === String(memberId || '');
}

function backfillApplicationApplicantIdentity_(ss) {
  var appSheet = ss.getSheetByName('T_研修申込');
  if (!appSheet || appSheet.getLastRow() < 2) return 0;

  var headers = appSheet.getRange(1, 1, 1, appSheet.getLastColumn()).getValues()[0];
  var cols = {};
  for (var i = 0; i < headers.length; i += 1) cols[String(headers[i] || '')] = i;
  if (cols['申込者区分コード'] == null || cols['申込者ID'] == null || cols['会員ID'] == null) return 0;

  var rows = appSheet.getRange(2, 1, appSheet.getLastRow() - 1, appSheet.getLastColumn()).getValues();
  var nowIso = new Date().toISOString();
  var updated = 0;

  for (var r = 0; r < rows.length; r += 1) {
    var row = rows[r];
    var applicantType = String(row[cols['申込者区分コード']] || '').trim();
    var applicantId = String(row[cols['申込者ID']] || '').trim();
    var memberId = String(row[cols['会員ID']] || '').trim();
    var changed = false;

    if (!applicantType && !applicantId && memberId) {
      row[cols['申込者区分コード']] = 'MEMBER';
      row[cols['申込者ID']] = memberId;
      changed = true;
    } else if (applicantType === 'MEMBER' && !applicantId && memberId) {
      row[cols['申込者ID']] = memberId;
      changed = true;
    }

    if (changed) {
      if (cols['更新日時'] != null) row[cols['更新日時']] = nowIso;
      appSheet.getRange(r + 2, 1, 1, row.length).setValues([row]);
      updated += 1;
    }
  }
  return updated;
}

// ============================================================
// 【申込者解決ヘルパーの使い分け — 重要・v376.21 ガードレール】
//
// 申込者の解決には用途の異なる 2 モデルが併存する。混同禁止:
//
//  (1) getCanonicalApplicantRef_  … v360 正本・STAFF を独立 type として返す。
//      「実際に申込んだのは誰か（送信先メール・名簿表示・本人解決）」を求める用途は
//      必ずこちら。STAFF 申込を職員個人として正しく解決する。
//
//  (2) getApplicationApplicantType_ / getApplicationApplicantId_ /
//      getMemberIdFromApplication_  … legacy「MEMBER + 別途 職員ID」モデル。
//      整合性検証 (getTrainingApplicationIntegrityIssues_) と会員申込フィルタが
//      この前提で組まれているため温存している。STAFF 申込を独立解決しない。
//
// ⚠️ 禁止: (2) を「送信先・名簿・本人」の解決に使わないこと。STAFF 申込が
//    会員として誤解決され、事業所代表メールへ誤送信される（v376.12 で実際に発生）。
//    送信先・表示・本人解決は必ず (1) getCanonicalApplicantRef_ を使う。
// ============================================================
/**
 * @deprecated v376.52〜（docs/248 是正）。legacy「MEMBER + 別途 職員ID」モデル。
 * 用途は整合性検証・会員申込フィルタに限定（上記ガードレール参照）。
 * 送信先・名簿・本人解決に使うことは禁止。新規呼出は追加しない（v377 で撤去予定）。
 */
function getApplicationApplicantType_(rowObj) {
  // legacy モデル: 3-FK XOR を優先評価し、空ならば legacy 申込者区分コードへフォールバック。
  // STAFF を独立解決しない（送信先・名簿解決には使わない / 上記ガードレール参照）。
  var externalId = String(rowObj['外部申込者ID'] || '').trim();
  if (externalId) return 'EXTERNAL';
  var applicantType = String(rowObj['申込者区分コード'] || '').trim();
  if (applicantType) return applicantType;
  return String(rowObj['会員ID'] || '').trim() ? 'MEMBER' : '';
}

function getApplicationApplicantId_(rowObj) {
  // legacy モデル（getApplicationApplicantType_ と対。送信先・名簿解決には使わない）
  var externalId = String(rowObj['外部申込者ID'] || '').trim();
  if (externalId) return externalId;
  var applicantId = String(rowObj['申込者ID'] || '').trim();
  if (applicantId) return applicantId;
  return String(rowObj['会員ID'] || '').trim();
}

// v360: 申込者の正本参照を取得（3-FK XOR 優先・STAFF を独立 type として返す）。
// 送信先メール・名簿表示・本人解決はすべてこの関数を使うこと（上記ガードレール参照）。
function getCanonicalApplicantRef_(rowObj) {
  var memberId = String(rowObj['会員ID'] || '').trim();
  var staffId = String(rowObj['職員ID'] || '').trim();
  var externalId = String(rowObj['外部申込者ID'] || '').trim();
  if (externalId) return { type: 'EXTERNAL', id: externalId };
  if (staffId) return { type: 'STAFF', id: staffId };
  if (memberId) return { type: 'MEMBER', id: memberId };
  // フォールバック: legacy データ
  var legacyId = String(rowObj['申込者ID'] || '').trim();
  var legacyType = String(rowObj['申込者区分コード'] || '').trim();
  if (legacyId && legacyType === 'EXTERNAL') return { type: 'EXTERNAL', id: legacyId };
  if (legacyId) return { type: 'MEMBER', id: legacyId };
  return { type: '', id: '' };
}

// legacy モデル: 会員申込フィルタ専用（MEMBER 以外は '' を返す）。
// 送信先・名簿・本人解決には使わない（getCanonicalApplicantRef_ を使う / 上記ガードレール参照）。
function getMemberIdFromApplication_(rowObj) {
  var applicantType = getApplicationApplicantType_(rowObj);
  if (applicantType !== 'MEMBER') return '';
  return getApplicationApplicantId_(rowObj);
}

function buildTrainingApplicationRelationContext_(ss) {
  return buildTrainingApplicationRelationContextFromRows_(getRowsAsObjectsBatch_(ss, [
    'T_研修',
    'T_会員',
    'T_事業所職員',
    'T_外部申込者',
  ]));
}

function getTrainingApplicationIntegrityIssues_(rowObj, context) {
  var issues = [];
  var trainingId = String(rowObj['研修ID'] || '').trim();
  var rawApplicantType = String(rowObj['申込者区分コード'] || '').trim();
  var rawApplicantId = String(rowObj['申込者ID'] || '').trim();
  var applicantType = getApplicationApplicantType_(rowObj);
  var applicantId = getApplicationApplicantId_(rowObj);
  var memberId = String(rowObj['会員ID'] || '').trim();
  var staffId = String(rowObj['職員ID'] || '').trim();

  if (!trainingId || !context.trainingMap[trainingId]) {
    issues.push('研修ID参照不正');
  }

  if (!rawApplicantType) {
    issues.push('申込者区分コード未設定');
  }
  if (!rawApplicantId && memberId) {
    issues.push('申込者ID未設定');
  }

  if (applicantType === 'MEMBER') {
    var effectiveMemberId = applicantId || memberId;
    if (!effectiveMemberId) {
      issues.push('会員申込なのに会員IDが空');
    } else if (!context.memberMap[effectiveMemberId]) {
      issues.push('会員ID参照不正');
    }
    if (memberId && effectiveMemberId && memberId !== effectiveMemberId) {
      issues.push('会員IDと申込者IDが不一致');
    }
    if (staffId) {
      var staffRow = context.staffMap[staffId];
      if (!staffRow) {
        issues.push('職員ID参照不正');
      } else if (effectiveMemberId && String(staffRow['会員ID'] || '') !== effectiveMemberId) {
        issues.push('職員IDと会員IDの関連不一致');
      }
    }
  } else if (applicantType === 'EXTERNAL') {
    if (!applicantId) {
      issues.push('外部申込者IDが空');
    } else if (!context.externalMap[applicantId]) {
      issues.push('外部申込者ID参照不正');
    }
    if (staffId) {
      issues.push('外部申込に職員IDが設定されている');
    }
  } else {
    issues.push('申込者区分コード不正');
  }

  return issues;
}

function isTrainingApplicationRowValid_(rowObj, context) {
  return getTrainingApplicationIntegrityIssues_(rowObj, context).length === 0;
}

function getTrainingApplicationRows_(ss, options) {
  var opts = options || {};
  var context = opts.context || buildTrainingApplicationRelationContext_(ss);
  var sourceRows = opts.rows || getRowsAsObjects_(ss, 'T_研修申込');
  return sourceRows.filter(function(row) {
    if (toBoolean_(row['削除フラグ'])) return false;
    if (opts.appliedOnly && String(row['申込状態コード'] || '') !== 'APPLIED') return false;
    if (opts.trainingId && String(row['研修ID'] || '') !== String(opts.trainingId)) return false;
    if (!isTrainingApplicationRowValid_(row, context)) return false;
    if (opts.memberId && getMemberIdFromApplication_(row) !== String(opts.memberId)) return false;
    return true;
  });
}

function assertTrainingMemberApplicationWritable_(ss, memberId, staffId) {
  var normalizedMemberId = String(memberId || '').trim();
  var normalizedStaffId = String(staffId || '').trim();
  if (!normalizedMemberId) {
    throw new Error('memberId が未指定です。');
  }

  var memberRows = getRowsAsObjects_(ss, 'T_会員').filter(function(row) {
    return !toBoolean_(row['削除フラグ']) && String(row['会員ID'] || '') === normalizedMemberId;
  });
  if (!memberRows.length) {
    throw new Error('対象会員が見つかりません。');
  }

  if (!normalizedStaffId) return;

  var staffRows = getRowsAsObjects_(ss, 'T_事業所職員').filter(function(row) {
    return !toBoolean_(row['削除フラグ']) && String(row['職員ID'] || '') === normalizedStaffId;
  });
  if (!staffRows.length) {
    throw new Error('対象職員が見つかりません。');
  }
  if (String(staffRows[0]['会員ID'] || '') !== normalizedMemberId) {
    throw new Error('職員IDと会員IDの紐付けが一致しません。');
  }
}

function buildRepairNote_(currentNote, message) {
  var existing = String(currentNote || '').trim();
  return existing ? existing + ' | ' + message : message;
}

// 研修の登録と受付期間のルールの単一情報源 src/shared/trainingRules.mjs を、
// build（injectTrainingRulesPlaceholders）が下記マーカー間へ toJstYmd_ / jstDayStartMs_ / jstDayEndMs_ /
// validateTrainingRegistration_ として注入する（2026-11-02・BR-22）。
// 日付は日本時間で区切る。以前は setHours（スクリプトのタイムゾーン America/New_York）で区切っており、
// 申込締切日が日本時間 13:59 に終わり、日付型の申込開始日は前日 14:00 に始まっていた。
// __TRAINING_RULES_BUILD_INJECT_START__
function toJstYmd_(value) {
  throw new Error('toJstYmd_ is not injected — run build:gas (injectTrainingRulesPlaceholders)');
}
function jstDayStartMs_(value) {
  throw new Error('jstDayStartMs_ is not injected — run build:gas (injectTrainingRulesPlaceholders)');
}
function jstDayEndMs_(value) {
  throw new Error('jstDayEndMs_ is not injected — run build:gas (injectTrainingRulesPlaceholders)');
}
function validateTrainingRegistration_(input) {
  throw new Error('validateTrainingRegistration_ is not injected — run build:gas (injectTrainingRulesPlaceholders)');
}
// __TRAINING_RULES_BUILD_INJECT_END__

function rowToObjectByColumns_(row, columns) {
  var result = {};
  Object.keys(columns || {}).forEach(function(name) {
    result[name] = row[columns[name]];
  });
  return result;
}

function normalizeTrainingLifecycleStatus_(raw) {
  var status = String(raw || '').trim().toUpperCase();
  if (status === 'DRAFT') return 'DRAFT';
  if (status === 'CANCELLED' || status === 'CANCELED') return 'CANCELLED';
  if (status === 'ARCHIVED') return 'ARCHIVED';
  // Legacy OPEN/CLOSED only described application availability. Treat them as visible trainings.
  return 'PUBLISHED';
}

// 日付の欄に何か入っているか（空欄は「未設定」、値があって読めないものは「確認できない」と分けるため）。
function hasTrainingDateValue_(value) {
  if (value == null) return false;
  if (Object.prototype.toString.call(value) === '[object Date]') return true;
  return String(value).trim() !== '';
}

function computeTrainingAvailability_(trainingRow, options) {
  var now = options && options.now ? options.now : new Date();
  var nowMs = now.getTime();
  var lifecycleStatus = normalizeTrainingLifecycleStatus_(trainingRow && trainingRow['研修状態コード']);
  // 日付は日本時間で区切る（BR-22）。受付は開催日の当日 23:59 まで（2026-11-01 operator 決定。以前は開始時刻で終了）
  var openStartMs = jstDayStartMs_(trainingRow && trainingRow['申込開始日']);
  var closeEndMs = jstDayEndMs_(trainingRow && trainingRow['申込締切日']);
  var eventEndMs = jstDayEndMs_(trainingRow && trainingRow['開催日']);
  var capacity = Number(trainingRow && trainingRow['定員'] || 0);
  var applicants = Number(trainingRow && trainingRow['申込者数'] || 0);

  if (lifecycleStatus !== 'PUBLISHED') {
    return { lifecycleStatus: lifecycleStatus, applicationStatus: 'UNAVAILABLE', isApplicationOpen: false, applicationStatusReason: '研修が公開状態ではありません。' };
  }
  // 2026-11-03: 日付を確かめられないときは受け付けない（fail-closed）。以前は開催日が空・読めないと
  // 開催日の判定を飛ばし、申込開始日・締切日も値があって読めなければ制限なしとして受け付けていた。
  // 申込開始日・締切日は任意項目なので、空は今までどおり制限なし。
  if (eventEndMs == null) {
    return { lifecycleStatus: lifecycleStatus, applicationStatus: 'UNAVAILABLE', isApplicationOpen: false, applicationStatusReason: '開催日を確認できないため受け付けていません。' };
  }
  if ((openStartMs == null && hasTrainingDateValue_(trainingRow && trainingRow['申込開始日']))
      || (closeEndMs == null && hasTrainingDateValue_(trainingRow && trainingRow['申込締切日']))) {
    return { lifecycleStatus: lifecycleStatus, applicationStatus: 'UNAVAILABLE', isApplicationOpen: false, applicationStatusReason: '申込期間を確認できないため受け付けていません。' };
  }
  if (nowMs > eventEndMs) {
    return { lifecycleStatus: lifecycleStatus, applicationStatus: 'CLOSED', isApplicationOpen: false, applicationStatusReason: '開催日を過ぎています。' };
  }
  if (openStartMs != null && nowMs < openStartMs) {
    return { lifecycleStatus: lifecycleStatus, applicationStatus: 'NOT_STARTED', isApplicationOpen: false, applicationStatusReason: '申込開始日前です。' };
  }
  if (closeEndMs != null && nowMs > closeEndMs) {
    return { lifecycleStatus: lifecycleStatus, applicationStatus: 'CLOSED', isApplicationOpen: false, applicationStatusReason: '申込締切日を過ぎています。' };
  }
  if (capacity > 0 && applicants >= capacity) {
    return { lifecycleStatus: lifecycleStatus, applicationStatus: 'FULL', isApplicationOpen: false, applicationStatusReason: '定員に達しています。' };
  }
  return { lifecycleStatus: lifecycleStatus, applicationStatus: 'OPEN', isApplicationOpen: true, applicationStatusReason: '' };
}

function buildTrainingSaveResponse_(payload, lifecycleStatus, applicants) {
  var response = {};
  Object.keys(payload || {}).forEach(function(key) {
    response[key] = payload[key];
  });
  var availability = computeTrainingAvailability_({
    '研修状態コード': lifecycleStatus,
    '申込開始日': response.applicationOpenDate,
    '申込締切日': response.applicationCloseDate,
    '開催日': response.date,
    '定員': response.capacity,
    '申込者数': applicants,
  });
  response.status = availability.isApplicationOpen ? 'OPEN' : 'CLOSED';
  response.lifecycleStatus = availability.lifecycleStatus;
  response.applicationStatus = availability.applicationStatus;
  response.applicationStatusReason = availability.applicationStatusReason;
  response.isApplicationOpen = availability.isApplicationOpen;
  return response;
}

// ─── 申込者数ヘルパー ────────────────────────────────────────────────────────

function updateTrainingApplicantCount_(db, trainingId) {
  var count = countAppliedApplicants_(db, trainingId);
  var trainingSheet = db.getSheetByName('T_研修');
  updateRowByKey_(trainingSheet, テーブル定義.T_研修, '研修ID', trainingId, { '申込者数': count, '更新日時': new Date().toISOString() });
}

// ── v264 変更申請キュー ここまで ────────────────────────────────────────────

function getTrainingApplicants_(payload) {
  if (!checkAdminBySession_()) return JSON.stringify({ success: false, error: 'unauthorized' });
  if (!payload) return JSON.stringify({ success: false, error: 'trainingId required' });
  var trainingId = String(payload.trainingId || '').trim();
  if (!trainingId) return JSON.stringify({ success: false, error: 'trainingId required' });

  // v376.12: getCanonicalApplicantRef_ で 3-FK XOR 正本判定。事業所職員 (STAFF) を職員IDで解決し、
  //   送信先メールが事業所代表ではなく職員個人になるよう修正。
  var db = SpreadsheetApp.openById(DB_SPREADSHEET_ID_FIXED);
  backfillApplicationApplicantIdentity_(db);
  var applyRows = getTrainingApplicationRows_(db, { trainingId: trainingId });

  var memberSheet = db.getSheetByName('T_会員');
  var memberRows = getRowsAsObjectsFromSheet_(memberSheet);
  var memberMap = {};
  memberRows.forEach(function(r) { memberMap[String(r['会員ID'] || '')] = r; });

  var staffSheet = db.getSheetByName('T_事業所職員');
  var staffMap = {};
  (staffSheet ? getRowsAsObjectsFromSheet_(staffSheet) : []).forEach(function(r) { staffMap[String(r['職員ID'] || '')] = r; });

  var externalSheet = db.getSheetByName('T_外部申込者');
  var externalRows = getRowsAsObjectsFromSheet_(externalSheet);
  var externalMap = {};
  externalRows.forEach(function(r) { externalMap[String(r['外部申込者ID'] || '')] = r; });

  var result = applyRows.map(function(r) {
    var ref = getCanonicalApplicantRef_(r);
    var name = '(不明)', email = '', officeName = '';
    if (ref.type === 'STAFF') {
      var staffInfo = staffMap[ref.id];
      if (staffInfo) {
        name = (String(staffInfo['姓'] || '') + ' ' + String(staffInfo['名'] || '')).trim() || String(staffInfo['氏名'] || '');
        email = String(staffInfo['メールアドレス'] || '');
        var parentMember = memberMap[String(staffInfo['会員ID'] || '')];
        officeName = parentMember ? String(parentMember['勤務先名'] || '') : '';
      }
    } else if (ref.type === 'MEMBER') {
      var memberInfo = memberMap[ref.id];
      if (memberInfo) {
        name = (String(memberInfo['姓'] || '') + ' ' + String(memberInfo['名'] || '')).trim() || String(memberInfo['氏名'] || '');
        email = String(memberInfo['代表メールアドレス'] || '');
        officeName = String(memberInfo['勤務先名'] || '');
      }
    } else if (ref.type === 'EXTERNAL') {
      var extInfo = externalMap[ref.id];
      if (extInfo) {
        name = String(extInfo['氏名'] || '');
        email = String(extInfo['メールアドレス'] || '');
        officeName = String(extInfo['事業所名'] || '');
      }
    }
    return {
      applyId: String(r['申込ID'] || ''),
      trainingId: String(r['研修ID'] || ''),
      applicantType: ref.type || 'MEMBER',
      applicantId: ref.id,
      name: name,
      email: email,
      officeName: officeName,
      status: String(r['申込状態コード'] || ''),
      applyDate: String(r['申込日時'] || ''),
    };
  });

  return JSON.stringify({ success: true, data: result });
}

// v373.7 (S5 Phase 2): migrateRosterTemplateLibraryCategoryForV360_ 撤去（操作者確認済み）

/**
 * T_研修申込 の 3-FK XOR 違反を検出（v360 以降の不変条件）。
 * Strict-XOR は外部申込者ID/会員ID/職員ID のいずれか1つだけ non-empty。
 * legacy 行（外部申込者ID 空 + 申込者ID 持ち）は warning 扱い。
 */
// ─── v360: 研修名簿管理 API ─────────────────────────────────────────────

/**
 * 研修詳細名簿取得（管理者専用）。
 * 既存 getTrainingApplicants_ を拡張し、出欠状態・事務局メモ・申込者サブ種別情報を追加する。
 */
function getTrainingRosterDetail_(payload) {
  if (!checkAdminBySession_()) return { error: 'unauthorized' };
  if (!payload) return { error: 'trainingId required' };
  var trainingId = String(payload.trainingId || '').trim();
  if (!trainingId) return { error: 'trainingId required' };

  var db = SpreadsheetApp.openById(DB_SPREADSHEET_ID_FIXED);
  var applyRows = getTrainingApplicationRows_(db, { trainingId: trainingId });

  var memberRows = getRowsAsObjects_(db, 'T_会員');
  var memberMap = {};
  memberRows.forEach(function(r) { memberMap[String(r['会員ID'] || '')] = r; });

  var staffRows = getRowsAsObjects_(db, 'T_事業所職員');
  var staffMap = {};
  staffRows.forEach(function(r) { staffMap[String(r['職員ID'] || '')] = r; });

  var externalRows = getRowsAsObjects_(db, 'T_外部申込者');
  var externalMap = {};
  externalRows.forEach(function(r) { externalMap[String(r['外部申込者ID'] || '')] = r; });

  var result = applyRows.map(function(r) {
    var ref = getCanonicalApplicantRef_(r);
    var info, name = '(不明)', email = '', officeName = '', phone = '';
    if (ref.type === 'EXTERNAL') {
      info = externalMap[ref.id];
      if (info) {
        name = String(info['氏名'] || '');
        email = String(info['メールアドレス'] || '');
        officeName = String(info['事業所名'] || '');
        phone = String(info['電話番号'] || '');
      }
    } else if (ref.type === 'STAFF') {
      info = staffMap[ref.id];
      if (info) {
        name = (String(info['姓'] || '') + ' ' + String(info['名'] || '')).trim() || String(info['氏名'] || '');
        email = String(info['メールアドレス'] || '');
        var officeMember = memberMap[String(info['会員ID'] || '')];
        officeName = officeMember ? String(officeMember['勤務先名'] || '') : '';
      }
    } else if (ref.type === 'MEMBER') {
      info = memberMap[ref.id];
      if (info) {
        name = (String(info['姓'] || '') + ' ' + String(info['名'] || '')).trim() || String(info['氏名'] || '');
        email = String(info['代表メールアドレス'] || '');
        officeName = String(info['勤務先名'] || '');
        phone = String(info['携帯電話番号'] || '');
      }
    }
    return {
      applyId: String(r['申込ID'] || ''),
      trainingId: String(r['研修ID'] || ''),
      applicantType: ref.type,
      applicantId: ref.id,
      name: name,
      email: email,
      officeName: officeName,
      phone: phone,
      status: String(r['申込状態コード'] || ''),
      applyDate: String(r['申込日時'] || ''),
      cancelDate: String(r['取消日時'] || ''),
      attendanceStatus: String(r['出欠状態コード'] || 'UNRECORDED'),
      attendanceRecordedAt: String(r['出欠記録日時'] || ''),
      attendanceRecordedBy: String(r['出欠記録者メール'] || ''),
      adminMemo: String(r['事務局メモ'] || ''),
      remarks: String(r['備考'] || ''),
      // BR-21: 会員かどうか。会員・職員として記録された申込（マイページ・管理画面の追加）は会員。
      // 外部申込は照合結果。この列ができる前の外部申込は空（照合していない）。
      membershipCode: ref.type === 'EXTERNAL' ? String(r['会員照合結果コード'] || '') : 'MEMBER',
      matchedMemberId: String(r['照合会員ID'] || ''),
      matchedStaffId: String(r['照合職員ID'] || ''),
      declaredCmNumber: String(r['申告介護支援専門員番号'] || ''),
    };
  });
  return { applicants: result };
}

/**
 * 出欠状態を 1 件記録。
 */
function saveAttendance_(payload) {
  if (!checkAdminBySession_()) return { error: 'unauthorized' };
  if (!payload || !payload.applyId || !payload.status) return { error: 'invalid payload' };
  var ss = getOrCreateDatabase_();
  if (!isKnownMasterCode_(ss, 'M_出欠状態', payload.status)) return { error: 'invalid status' };
  var sheet = ss.getSheetByName('T_研修申込');
  if (!sheet) return { error: 'sheet missing' };
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var cols = {};
  for (var i = 0; i < headers.length; i++) cols[String(headers[i] || '')] = i;
  if (cols['申込ID'] == null || cols['出欠状態コード'] == null) return { error: 'columns missing' };
  // 2026-10-02: payload.status を無検証でセルに書いていた（docs/294 §2-6）。
  // シートの入力規則は setValues を止めないので、ここで M_出欠状態 と突き合わせる。
  var attendanceStatus = String((payload && payload.status) || '').trim();
  if (!attendanceStatus) return { error: '出欠状態コードが未指定です' };
  if (!isKnownMasterCode_(ss, 'M_出欠状態', attendanceStatus)) {
    return { error: '未知の出欠状態コードです: ' + attendanceStatus };
  }
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return { error: 'no data' };
  var data = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  var operatorEmail = Session.getActiveUser().getEmail();
  var now = new Date().toISOString();
  for (var r = 0; r < data.length; r++) {
    if (String(data[r][cols['申込ID']] || '') === String(payload.applyId)) {
      data[r][cols['出欠状態コード']] = payload.status;
      if (cols['出欠記録日時'] != null) data[r][cols['出欠記録日時']] = now;
      if (cols['出欠記録者メール'] != null) data[r][cols['出欠記録者メール']] = operatorEmail;
      if (cols['更新日時'] != null) data[r][cols['更新日時']] = now;
      sheet.getRange(r + 2, 1, 1, data[r].length).setValues([data[r]]);
      clearAllDataCache_();
      return { ok: true, applyId: payload.applyId, status: payload.status, recordedAt: now };
    }
  }
  return { error: 'applyId not found' };
}

/**
 * 出欠を一括更新（全員出席セット等）。
 * 2026-12-19 docs/340 段 2（TRD §3.3 W2・W8）: 以前は 1 件ごとに申込表を全部読み直して 1 行ずつ書いていた
 * （途中で失敗すると一部だけ保存された）。1 回読んで、確かめてから、1 回の一括書き込みで全員分を書く。
 * 同じ値の上書きなので操作ID は使わない（データ・IF §15.1 の対象外）。結果の形（results）は以前と同じ。
 */
function saveAttendanceBatch_(payload) {
  if (!checkAdminBySession_()) return { error: 'unauthorized' };
  if (!payload || !Array.isArray(payload.entries)) return { error: 'invalid payload' };
  var ss = getOrCreateDatabase_();
  var rows = getRowsAsObjects_(ss, 'T_研修申込');
  var indexById = {};
  for (var i = 0; i < rows.length; i += 1) indexById[String(rows[i]['申込ID'] || '')] = i;
  var tx = createSheetWriteTx_(ss);
  var headers = txHeaders_(tx, 'T_研修申込');
  if (headers.indexOf('申込ID') < 0 || headers.indexOf('出欠状態コード') < 0) return { error: 'columns missing' };
  var operatorEmail = Session.getActiveUser().getEmail();
  var now = new Date().toISOString();
  var results = [];
  var touched = {};
  payload.entries.forEach(function(entry) {
    var applyId = String((entry && entry.applyId) || '');
    var status = String((entry && entry.status) || '').trim();
    if (!applyId || !status) { results.push({ error: 'invalid payload' }); return; }
    if (!isKnownMasterCode_(ss, 'M_出欠状態', status)) { results.push({ error: '未知の出欠状態コードです: ' + status }); return; }
    if (!Object.prototype.hasOwnProperty.call(indexById, applyId)) { results.push({ error: 'applyId not found' }); return; }
    if (touched[applyId]) { results.push({ error: '同じ申込が 2 回指定されています' }); return; }
    touched[applyId] = true;
    var idx = indexById[applyId];
    var orig = headers.map(function(h) { return rows[idx][h] === undefined ? '' : rows[idx][h]; });
    var next = orig.slice();
    next[headers.indexOf('出欠状態コード')] = status;
    if (headers.indexOf('出欠記録日時') >= 0) next[headers.indexOf('出欠記録日時')] = now;
    if (headers.indexOf('出欠記録者メール') >= 0) next[headers.indexOf('出欠記録者メール')] = operatorEmail;
    if (headers.indexOf('更新日時') >= 0) next[headers.indexOf('更新日時')] = now;
    txUpdateRow_(tx, 'T_研修申込', idx + 2, orig, next);
    results.push({ ok: true, applyId: applyId, status: status, recordedAt: now });
  });
  var commit = txCommit_(tx);
  if (commit.status === 'NOT_APPLIED') throw new Error('出欠を保存できませんでした。データは変わっていません。もう一度お試しください。');
  if (commit.status !== 'APPLIED') throw new Error('出欠を保存できたか確認できませんでした。名簿を開き直して確かめてください。');
  clearAllDataCache_();
  return { results: results };
}

// ── 名簿の書き込み（管理画面・2026-12-19 docs/340 段 2・TRD §3.3 W1〜W8・データ・IF §15）─────────────
// 以前は鍵を取らず、申込行・外部申込者・申込者数を別々に書き、数え直しのたびに関係表を読み直していた。
// 追加・ゲスト追加・取消を、読むのは 1 回、申込（と外部申込者）・申込者数・操作記録を 1 回の一括書き込みにする。
// 同じ操作ID の 2 回目は書かずに前の結果を返す。断るとき（重複・見つからない）は以前と同じ { error } を返す。

function rosterRefusal_(result) {
  var e = new Error(String(result && result.error || 'refused'));
  e.rosterRefusal = result;
  return e;
}

function runRosterWrite_(payload, actionName, planFn) {
  var operationId = normalizeOperationId_(payload.operationId);
  var actorId = operationActorOf_(payload);
  var operatorEmail = Session.getActiveUser().getEmail();
  var outcome;
  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_WAIT_TIMEOUT_MS);
  try {
    var ss = getOrCreateDatabase_();
    var snap = readTrainingApplySnap_(ss);
    var recordContext = trainingApplyRecordContext_(snap);
    outcome = runRecordedOperation_({
      ss: ss, operationId: operationId, actionName: actionName, boundary: APP_SECURITY_BOUNDARY, actorId: actorId,
      headers: recordContext.headers, operationRows: recordContext.operationRows,
    }, function(tx) {
      return planFn(tx, snap, { operatorEmail: operatorEmail }, new Date().toISOString());
    });
  } catch (e) {
    if (e && e.rosterRefusal) return e.rosterRefusal;
    throw e;
  } finally {
    lock.releaseLock();
  }
  if (!outcome.alreadyApplied) {
    clearAllDataCache_();
    clearAdminDashboardCache_();
    clearTrainingManagementCache_();
  }
  return outcome.result;
}

// 外部申込者をメールアドレスで探し、いれば空欄だけ埋め、いなければ作る（書き込み計画に予約するだけ）。
// メールアドレスが空なら必ず新しく作る（resolveOrCreateExternalApplicant_ と同じ規則）。登録済みの値は上書きしない
function txResolveExternalApplicant_(tx, snap, info, nowIso) {
  var externals = snap['T_外部申込者'] || [];
  var emailKey = normalizeApplicantEmailKey_(info.email);
  var exIndex = -1;
  if (emailKey) {
    for (var x = 0; x < externals.length; x += 1) {
      if (toBoolean_(externals[x]['削除フラグ'])) continue;
      if (normalizeApplicantEmailKey_(externals[x]['メールアドレス']) === emailKey) { exIndex = x; break; }
    }
  }
  if (exIndex >= 0) {
    var exHeaders = txHeaders_(tx, 'T_外部申込者');
    var exOrig = exHeaders.map(function(h) { return externals[exIndex][h] === undefined ? '' : externals[exIndex][h]; });
    var exNext = exOrig.slice();
    var fills = { '氏名': info.name, 'フリガナ': info.kana, '電話番号': info.phone, '事業所名': info.officeName };
    var filled = false;
    Object.keys(fills).forEach(function(h) {
      var col = exHeaders.indexOf(h);
      var value = String(fills[h] || '').trim();
      if (col < 0 || !value || String(exOrig[col] == null ? '' : exOrig[col]).trim() !== '') return;
      exNext[col] = value;
      filled = true;
    });
    if (filled && exHeaders.indexOf('更新日時') >= 0) exNext[exHeaders.indexOf('更新日時')] = nowIso;
    if (filled) txUpdateRow_(tx, 'T_外部申込者', exIndex + 2, exOrig, exNext);
    return { externalId: String(externals[exIndex]['外部申込者ID'] || ''), created: false };
  }
  var externalId = 'EXT-' + Utilities.getUuid().slice(0, 8).toUpperCase();
  txAppend_(tx, 'T_外部申込者', {
    '外部申込者ID': externalId, '氏名': String(info.name || ''), 'フリガナ': String(info.kana || ''),
    'メールアドレス': String(info.email || ''), '電話番号': String(info.phone || ''), '事業所名': String(info.officeName || ''),
    '同意日時': nowIso, '作成日時': nowIso, '更新日時': nowIso, '削除フラグ': false,
  });
  return { externalId: externalId, created: true };
}

/**
 * 管理者による申込者の手動追加（会員・職員）。
 * payload: { trainingId, memberId? | staffId?, memo?, operationId }
 */
function addRosterEntry_(payload) {
  if (!checkAdminBySession_()) return { error: 'unauthorized' };
  if (!payload || !payload.trainingId) return { error: 'trainingId required' };
  var trainingId = String(payload.trainingId).trim();
  var memberId = String(payload.memberId || '').trim();
  var staffId = String(payload.staffId || '').trim();
  if (!memberId && !staffId) return { error: 'memberId or staffId required' };
  if (memberId && staffId) return { error: 'memberId and staffId are mutually exclusive' };
  return runRosterWrite_(payload, 'addRosterEntry', function(tx, snap, ctx, nowIso) {
    return planRosterMemberAdd_(tx, snap, { trainingId: trainingId, memberId: memberId, staffId: staffId, memo: String(payload.memo || ''), operatorEmail: ctx.operatorEmail }, nowIso);
  });
}

function planRosterMemberAdd_(tx, snap, input, nowIso) {
  var found = findTrainingInSnap_(snap, input.trainingId);
  if (!found) throw rosterRefusal_({ error: 'training not found' });
  // 2026-12-20: 職員ID だけで来たら、その職員の事業所の会員ID を補う（会員の申込と同じ形・申込者ID は会員ID）。
  // 以前は申込者ID に職員ID を入れ、名簿の整合の検査（会員ID参照不正）で行が見えなくなっていた
  var memberId = input.memberId;
  if (!memberId && input.staffId) {
    var staffRows = snap['T_事業所職員'] || [];
    for (var s = 0; s < staffRows.length; s += 1) {
      if (String(staffRows[s]['職員ID'] || '') === input.staffId && !toBoolean_(staffRows[s]['削除フラグ'])) {
        memberId = String(staffRows[s]['会員ID'] || '');
        break;
      }
    }
    if (!memberId) throw rosterRefusal_({ error: 'staff not found' });
  }
  var applied = appliedRowsInSnap_(tx, snap, input.trainingId);
  // 2026-09-27: 入口が違っても「1 人の申込は 1 人」。重複は必ず弾く
  for (var i = 0; i < applied.length; i += 1) {
    if (isMemberApplicationRecord_(applied[i], input.trainingId, memberId, input.staffId)) {
      throw rosterRefusal_({ error: 'already_applied', applyId: String(applied[i]['申込ID'] || '') });
    }
  }
  // 定員は管理画面からなら越えられる。ただし越えたことを返す（画面が「定員そのものを広げて」と出す）
  var capacity = Number(found.row['定員'] || 0);
  var applyId = generateTrainingApplyId_();
  txAppend_(tx, 'T_研修申込', {
    '申込ID': applyId, '研修ID': input.trainingId, '会員ID': memberId, '職員ID': input.staffId, '外部申込者ID': '',
    '申込者区分コード': 'MEMBER', '申込者ID': memberId, '申込状態コード': 'APPLIED',
    '申込日時': nowIso, '取消日時': '', '備考': '管理者により手動追加 (' + input.operatorEmail + ')',
    '出欠状態コード': 'UNRECORDED', '出欠記録日時': '', '出欠記録者メール': '', '事務局メモ': input.memo,
    '作成日時': nowIso, '更新日時': nowIso, '削除フラグ': false,
  });
  var applicants = applied.length + 1;
  txTrainingApplicantCount_(tx, found, applicants, nowIso);
  return { ok: true, applyId: applyId, capacityExceeded: capacity > 0 && applied.length >= capacity, capacity: capacity, applicants: applicants };
}

/**
 * 管理者によるゲスト（非会員）申込追加。外部申込者と申込を 1 回の一括書き込みで作る。
 * payload: { trainingId, guest: { name, kana?, email?, phone?, officeName? }, memo?, operationId }
 */
function addGuestRosterEntry_(payload) {
  if (!checkAdminBySession_()) return { error: 'unauthorized' };
  if (!payload || !payload.trainingId) return { error: 'trainingId required' };
  if (!payload.guest || !payload.guest.name) return { error: 'guest.name required' };
  var guest = {
    name: String(payload.guest.name), kana: String(payload.guest.kana || ''), email: String(payload.guest.email || ''),
    phone: String(payload.guest.phone || ''), officeName: String(payload.guest.officeName || ''),
  };
  return runRosterWrite_(payload, 'addGuestRosterEntry', function(tx, snap, ctx, nowIso) {
    return planRosterGuestAdd_(tx, snap, { trainingId: String(payload.trainingId), guest: guest, memo: String(payload.memo || ''), operatorEmail: ctx.operatorEmail }, nowIso);
  });
}

function planRosterGuestAdd_(tx, snap, input, nowIso) {
  var found = findTrainingInSnap_(snap, input.trainingId);
  if (!found) throw rosterRefusal_({ error: 'training not found' });
  var applied = appliedRowsInSnap_(tx, snap, input.trainingId);
  // 公開ポータルから申し込んだ人を管理画面でゲスト追加しても、同じ人を 2 人にしない（メールアドレスで見る）
  var emailKey = normalizeApplicantEmailKey_(input.guest.email);
  if (emailKey) {
    var externals = snap['T_外部申込者'] || [];
    var known = {};
    externals.forEach(function(e) {
      if (!toBoolean_(e['削除フラグ']) && normalizeApplicantEmailKey_(e['メールアドレス']) === emailKey) known[String(e['外部申込者ID'] || '')] = true;
    });
    for (var i = 0; i < applied.length; i += 1) {
      var a = applied[i];
      if (String(a['申込者区分コード'] || '') !== 'EXTERNAL') continue;
      var target = String(a['申込者ID'] || '') || String(a['外部申込者ID'] || '');
      if (known[String(a['申込者ID'] || '')] || known[String(a['外部申込者ID'] || '')]) {
        throw rosterRefusal_({ error: 'already_applied', applyId: String(a['申込ID'] || ''), externalId: target });
      }
    }
  }
  var resolved = txResolveExternalApplicant_(tx, snap, input.guest, nowIso);
  var capacity = Number(found.row['定員'] || 0);
  var applyId = generateTrainingApplyId_();
  txAppend_(tx, 'T_研修申込', {
    '申込ID': applyId, '研修ID': input.trainingId, '会員ID': '', '職員ID': '', '外部申込者ID': resolved.externalId,
    '申込者区分コード': 'EXTERNAL', '申込者ID': resolved.externalId, '申込状態コード': 'APPLIED',
    '申込日時': nowIso, '取消日時': '', '備考': '管理者によりゲスト追加 (' + input.operatorEmail + ')',
    '出欠状態コード': 'UNRECORDED', '出欠記録日時': '', '出欠記録者メール': '', '事務局メモ': input.memo,
    '作成日時': nowIso, '更新日時': nowIso, '削除フラグ': false,
  });
  var applicants = applied.length + 1;
  txTrainingApplicantCount_(tx, found, applicants, nowIso);
  return { ok: true, applyId: applyId, externalId: resolved.externalId, reusedExternal: !resolved.created,
    capacityExceeded: capacity > 0 && applied.length >= capacity, capacity: capacity, applicants: applicants };
}

/**
 * 管理者による申込キャンセル。物理削除はせず、申込状態=CANCELED + 取消日時 を記録。
 * 2026-12-19: 申込中のものだけ取り消す（以前は取消済みでも取消日時を書き換え、備考に重ねて書いていた）
 */
function cancelRosterEntry_(payload) {
  if (!checkAdminBySession_()) return { error: 'unauthorized' };
  if (!payload || !payload.applyId) return { error: 'applyId required' };
  var applyId = String(payload.applyId);
  var reason = String(payload.reason || '');
  return runRosterWrite_(payload, 'cancelRosterEntry', function(tx, snap, ctx, nowIso) {
    return planRosterCancel_(tx, snap, { applyId: applyId, reason: reason, operatorEmail: ctx.operatorEmail }, nowIso);
  });
}

function planRosterCancel_(tx, snap, input, nowIso) {
  var applies = snap['T_研修申込'] || [];
  var aIndex = -1;
  for (var r = 0; r < applies.length; r += 1) {
    if (String(applies[r]['申込ID'] || '') === input.applyId) { aIndex = r; break; }
  }
  if (aIndex < 0) throw rosterRefusal_({ error: 'applyId not found' });
  var target = applies[aIndex];
  if (String(target['申込状態コード'] || '') !== 'APPLIED') throw rosterRefusal_({ error: 'この申込は既に取り消されています' });
  var aHeaders = txHeaders_(tx, 'T_研修申込');
  var aOrig = aHeaders.map(function(h) { return target[h] === undefined ? '' : target[h]; });
  var aNext = aOrig.slice();
  aNext[aHeaders.indexOf('申込状態コード')] = 'CANCELED';
  if (aHeaders.indexOf('取消日時') >= 0) aNext[aHeaders.indexOf('取消日時')] = nowIso;
  if (aHeaders.indexOf('備考') >= 0) {
    aNext[aHeaders.indexOf('備考')] = String(target['備考'] || '') + ' / 管理者キャンセル(' + input.operatorEmail + '): ' + input.reason;
  }
  if (aHeaders.indexOf('更新日時') >= 0) aNext[aHeaders.indexOf('更新日時')] = nowIso;
  txUpdateRow_(tx, 'T_研修申込', aIndex + 2, aOrig, aNext);
  // 取消後の申込者数（公開側の定員判定が古い件数のまま残らないように）
  var trainingId = String(target['研修ID'] || '');
  var found = findTrainingInSnap_(snap, trainingId);
  if (found) {
    var applicants = appliedRowsInSnap_(tx, snap, trainingId).filter(function(a) {
      return String(a['申込ID'] || '') !== input.applyId;
    }).length;
    txTrainingApplicantCount_(tx, found, applicants, nowIso);
  }
  return { ok: true };
}

/**
 * 申込レコードの編集（事務局メモのみ変更可能 - データ整合性のため）。
 */
function updateRosterEntry_(payload) {
  if (!checkAdminBySession_()) return { error: 'unauthorized' };
  if (!payload || !payload.applyId) return { error: 'applyId required' };
  var ss = getOrCreateDatabase_();
  var sheet = ss.getSheetByName('T_研修申込');
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var cols = {};
  for (var i = 0; i < headers.length; i++) cols[String(headers[i] || '')] = i;
  var data = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
  var now = new Date().toISOString();
  for (var r = 0; r < data.length; r++) {
    if (String(data[r][cols['申込ID']] || '') === String(payload.applyId)) {
      if (payload.adminMemo !== undefined && cols['事務局メモ'] != null) {
        data[r][cols['事務局メモ']] = String(payload.adminMemo || '').slice(0, 1000);
      }
      if (cols['更新日時'] != null) data[r][cols['更新日時']] = now;
      sheet.getRange(r + 2, 1, 1, data[r].length).setValues([data[r]]);
      clearAllDataCache_();
      return { ok: true };
    }
  }
  return { error: 'applyId not found' };
}

/**
 * 研修の集計指標を返す（残席・区分内訳・出欠率・事業所別）。
 */
function getTrainingStats_(payload) {
  if (!checkAdminBySession_()) return { error: 'unauthorized' };
  if (!payload || !payload.trainingId) return { error: 'trainingId required' };
  var trainingId = String(payload.trainingId).trim();
  var detail = getTrainingRosterDetail_({ trainingId: trainingId });
  if (detail.error) return detail;
  var applicants = detail.applicants;

  var ss = getOrCreateDatabase_();
  var trainingRows = getRowsAsObjects_(ss, 'T_研修');
  var training = null;
  for (var i = 0; i < trainingRows.length; i++) {
    if (String(trainingRows[i]['研修ID'] || '') === trainingId) { training = trainingRows[i]; break; }
  }
  var capacity = training ? Number(training['定員'] || 0) : 0;

  var applied = applicants.filter(function(a) { return a.status === 'APPLIED'; });
  var typeBreakdown = { MEMBER: 0, STAFF: 0, EXTERNAL: 0 };
  // 出欠ごとの件数。出欠の一覧は M_出欠状態（出席率などの計算で使うコードは仕様としてコードに持つ）
  var attendanceBreakdown = {};
  readMasterOptions_(null, 'M_出欠状態').forEach(function(o) { attendanceBreakdown[o.code] = 0; });
  var officeBreakdown = {};
  applied.forEach(function(a) {
    typeBreakdown[a.applicantType] = (typeBreakdown[a.applicantType] || 0) + 1;
    attendanceBreakdown[a.attendanceStatus] = (attendanceBreakdown[a.attendanceStatus] || 0) + 1;
    var office = a.officeName || '(未設定)';
    officeBreakdown[office] = (officeBreakdown[office] || 0) + 1;
  });
  var officeList = Object.keys(officeBreakdown).map(function(k) { return { officeName: k, count: officeBreakdown[k] }; });
  officeList.sort(function(a, b) { return b.count - a.count; });

  var recorded = applied.length - (attendanceBreakdown.UNRECORDED || 0);
  var attended = (attendanceBreakdown.PRESENT || 0) + (attendanceBreakdown.LATE || 0);
  return {
    trainingId: trainingId,
    capacity: capacity,
    applicantCount: applied.length,
    canceledCount: applicants.length - applied.length,
    remainingSlots: Math.max(capacity - applied.length, 0),
    typeBreakdown: typeBreakdown,
    attendanceBreakdown: attendanceBreakdown,
    attendanceRate: recorded > 0 ? Math.round((attended / recorded) * 1000) / 10 : null,
    cancellationRate: recorded > 0 ? Math.round(((attendanceBreakdown.SAMEDAY_CANCEL || 0) / recorded) * 1000) / 10 : null,
    officeBreakdown: officeList,
  };
}

/**
 * 会員ごとの受講履歴を返す。
 * payload: { memberId? | staffId? | externalId? }
 */
function getMemberTrainingHistory_(payload) {
  if (!checkAdminBySession_()) return { error: 'unauthorized' };
  if (!payload) return { error: 'invalid payload' };
  var memberId = String(payload.memberId || '').trim();
  var staffId = String(payload.staffId || '').trim();
  var externalId = String(payload.externalId || '').trim();
  if (!memberId && !staffId && !externalId) return { error: 'memberId/staffId/externalId required' };

  var ss = getOrCreateDatabase_();
  var apps = getRowsAsObjects_(ss, 'T_研修申込').filter(function(r) {
    if (toBoolean_(r['削除フラグ'])) return false;
    var ref = getCanonicalApplicantRef_(r);
    if (memberId && ref.type === 'MEMBER' && ref.id === memberId) return true;
    if (staffId && ref.type === 'STAFF' && ref.id === staffId) return true;
    if (externalId && ref.type === 'EXTERNAL' && ref.id === externalId) return true;
    return false;
  });
  var trainingRows = getRowsAsObjects_(ss, 'T_研修');
  var trainingMap = {};
  trainingRows.forEach(function(t) { trainingMap[String(t['研修ID'] || '')] = t; });
  var history = apps.map(function(r) {
    var t = trainingMap[String(r['研修ID'] || '')] || {};
    return {
      applyId: String(r['申込ID'] || ''),
      trainingId: String(r['研修ID'] || ''),
      trainingName: String(t['研修名'] || ''),
      trainingDate: String(t['開催日'] || ''),
      location: String(t['開催場所'] || ''),
      status: String(r['申込状態コード'] || ''),
      attendanceStatus: String(r['出欠状態コード'] || 'UNRECORDED'),
      applyDate: String(r['申込日時'] || ''),
    };
  });
  history.sort(function(a, b) { return (b.trainingDate || '').localeCompare(a.trainingDate || ''); });
  return { history: history };
}

function auditTrainingApplicationsAfterV360_(ss) {
  var sheet = ss.getSheetByName('T_研修申込');
  if (!sheet || sheet.getLastRow() < 2) return { rows: 0, xorViolations: 0, legacyWarnings: 0 };
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var cols = {};
  for (var i = 0; i < headers.length; i++) cols[String(headers[i] || '')] = i;
  var data = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
  var xorViolations = 0;
  var legacyWarnings = 0;
  var sample = [];
  for (var r = 0; r < data.length; r++) {
    if (toBoolean_(data[r][cols['削除フラグ']])) continue;
    var memberId = String(data[r][cols['会員ID']] || '').trim();
    var staffId = String(data[r][cols['職員ID']] || '').trim();
    var externalId = String(data[r][cols['外部申込者ID']] || '').trim();
    var setCount = (memberId ? 1 : 0) + (staffId ? 1 : 0) + (externalId ? 1 : 0);
    if (setCount === 0) {
      // legacy: 申込者ID に頼っている行
      var legacyId = String(data[r][cols['申込者ID']] || '').trim();
      if (legacyId) {
        legacyWarnings++;
      } else {
        xorViolations++;
        if (sample.length < 5) sample.push({ row: r + 2, applyId: data[r][cols['申込ID']], issue: 'all FKs empty' });
      }
    } else if (setCount > 1) {
      // 会員ID + 職員ID 併存は legacy STAFF 申込の正常状態として許容（既存 §4.12 と同パターン）
      // 外部申込者ID + 他併存は違反
      if (externalId && (memberId || staffId)) {
        xorViolations++;
        if (sample.length < 5) sample.push({ row: r + 2, applyId: data[r][cols['申込ID']], issue: 'external + internal combined' });
      }
    }
  }
  return { rows: data.length, xorViolations: xorViolations, legacyWarnings: legacyWarnings, violationSample: sample };
}
