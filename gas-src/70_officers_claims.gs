// gas-src/70_officers_claims.gs — 役員・口座・支払い・請求。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

// ============================================================
// v295: 役員管理 — マスタ管理 / 役員割当て / 口座 / 支払い
// ============================================================

// ---------- 役員マスタデータ一括取得 ----------

function getOfficerMasterData_() {
  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var orgs = getRowsAsObjects_(ss, 'M_組織マスタ').filter(function(r) { return !toBoolean_(r['削除フラグ']); });
  var roles = getRowsAsObjects_(ss, 'M_役職マスタ').filter(function(r) { return !toBoolean_(r['削除フラグ']); });
  var paymentTypes = getRowsAsObjects_(ss, 'M_支払い種別マスタ').filter(function(r) { return !toBoolean_(r['削除フラグ']); });
  var workCategories = getRowsAsObjects_(ss, 'M_業務分類').filter(function(r) { return !toBoolean_(r['削除フラグ']); });
  return { organizations: orgs, roles: roles, paymentTypes: paymentTypes, workCategories: workCategories };
}

// 2026-11-29（docs/307 B20・RD BR-09）: 入口の振り分け。管理者の経路は従来どおり全列を返す。
// 会員の経路は現役役員だけに、請求フォームが使う列だけを返す（支払い種別は使わないので返さない）。
// 以前は会員側の許可リストにあるだけで、役員でない会員にも 4 マスタを全列返していた。
// 削除されていない行は有効でなくても返す（過去の請求の組織名・業務分類名を表示するため）。
// 管理者かどうかは配信の境界（APP_SECURITY_BOUNDARY）で決める。payload の __adminSession は
// 依頼側が書き込めてしまう（会員 split では上書きされない）ので、判定に使わない。
function getOfficerMasterDataForRequest_(payload) {
  var p = payload || {};
  if (APP_SECURITY_BOUNDARY === 'admin') return getOfficerMasterData_();
  var session = p.__memberSession;
  var memberId = String((session && session.memberId) || '').trim();
  var staffId = String((session && session.staffId) || '').trim();
  if (!memberId && !staffId) throw new Error('セッション情報が無効です。');
  if (!isActiveOfficer_(memberId, staffId, getOrCreateDatabase_())) {
    throw new Error('請求の選択肢は役員のみ取得できます。');
  }
  var all = getOfficerMasterData_();
  function pick(rows, keys) {
    return (rows || []).map(function(r) {
      var out = {};
      for (var i = 0; i < keys.length; i += 1) {
        if (Object.prototype.hasOwnProperty.call(r, keys[i])) out[keys[i]] = r[keys[i]];
      }
      return out;
    });
  }
  return {
    organizations: pick(all.organizations, ['組織コード', '組織名', '表示順', '全役員表示フラグ', '有効フラグ', '削除フラグ']),
    roles: pick(all.roles, ['役職コード', '役職名', '組織コード', '表示順', '有効フラグ', '削除フラグ']),
    paymentTypes: [],
    workCategories: pick(all.workCategories, ['業務分類コード', '業務分類名', '組織コード', '単価', '表示順', '有効フラグ', '削除フラグ']),
  };
}

// ---------- M_組織マスタ CRUD ----------

function saveOrganization_(payload) {
  var id           = String(payload.organizationCode || '').trim().toUpperCase();
  var name         = String(payload.organizationName || '').trim();
  var type         = String(payload.organizationType || '').trim();
  var displayOrder = Number(payload.displayOrder || 0);
  var allOfficerVisible = toBoolean_(payload.allOfficerVisible);
  if (!id)   throw new Error('組織コードは必須です。');
  if (!name) throw new Error('組織名は必須です。');

  var ss     = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var sheet  = ss.getSheetByName('M_組織マスタ');
  if (!sheet) throw new Error('M_組織マスタ が見つかりません。');
  var found  = findRowByColumnValue_(sheet, '組織コード', id);
  var nowIso = new Date().toISOString();

  if (found) {
    var row = found.row.slice();
    row[found.columns['組織名']]    = name;
    row[found.columns['組織種別']]  = type;
    row[found.columns['表示順']]    = displayOrder;
    if (found.columns['全役員表示フラグ'] != null) row[found.columns['全役員表示フラグ']] = allOfficerVisible;
    row[found.columns['有効フラグ']] = toBoolean_(payload.enabled !== false);
    row[found.columns['更新日時']]  = nowIso;
    sheet.getRange(found.rowNumber, 1, 1, row.length).setValues([row]);
  } else {
    appendRowsByHeaders_(ss, 'M_組織マスタ', [{
      '組織コード': id, '組織名': name, '組織種別': type,
      '表示順': displayOrder, '全役員表示フラグ': allOfficerVisible, '有効フラグ': true,
      '削除フラグ': false, '作成日時': nowIso, '更新日時': nowIso,
    }]);
  }
  invalidateMasterOptionsCache_();
  return { organizationCode: id };
}

function deleteOrganization_(payload) {
  var id = String(payload.organizationCode || '').trim();
  if (!id) throw new Error('組織コードは必須です。');

  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);

  var roles = getRowsAsObjects_(ss, 'M_役職マスタ').filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && String(r['組織コード'] || '') === id;
  });
  if (roles.length > 0) throw new Error('この組織に役職が登録されています。先に役職を削除してください。');
  var workCategories = getRowsAsObjects_(ss, 'M_業務分類').filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && String(r['組織コード'] || '') === id;
  });
  if (workCategories.length > 0) throw new Error('この組織に業務分類が登録されています。先に業務分類を削除してください。');

  var sheet = ss.getSheetByName('M_組織マスタ');
  var found = findRowByColumnValue_(sheet, '組織コード', id);
  if (!found) throw new Error('削除対象の組織が見つかりません。');

  var row = found.row.slice();
  row[found.columns['有効フラグ']] = false;
  row[found.columns['削除フラグ']] = true;
  row[found.columns['更新日時']]   = new Date().toISOString();
  sheet.getRange(found.rowNumber, 1, 1, row.length).setValues([row]);
  invalidateMasterOptionsCache_();
  return { deleted: true, organizationCode: id };
}

// ---------- M_役職マスタ CRUD ----------

function saveOfficerRole_(payload) {
  var id      = String(payload.roleCode         || '').trim().toUpperCase();
  var name    = String(payload.roleName         || '').trim();
  var orgCode = String(payload.organizationCode || '').trim();
  var isChair = toBoolean_(payload.isChairman);
  var displayOrder = Number(payload.displayOrder || 0);
  if (!id)      throw new Error('役職コードは必須です。');
  if (!name)    throw new Error('役職名は必須です。');
  if (!orgCode) throw new Error('組織コードは必須です。');

  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);

  var org = findRowByColumnValue_(ss.getSheetByName('M_組織マスタ'), '組織コード', orgCode);
  if (!org || toBoolean_(org.row[org.columns['削除フラグ']])) throw new Error('指定された組織が見つかりません。');

  var sheet  = ss.getSheetByName('M_役職マスタ');
  if (!sheet) throw new Error('M_役職マスタ が見つかりません。');
  var found  = findRowByColumnValue_(sheet, '役職コード', id);
  var nowIso = new Date().toISOString();

  if (found) {
    var row = found.row.slice();
    row[found.columns['役職名']]     = name;
    row[found.columns['組織コード']] = orgCode;
    row[found.columns['委員長フラグ']] = isChair;
    row[found.columns['表示順']]     = displayOrder;
    row[found.columns['有効フラグ']] = toBoolean_(payload.enabled !== false);
    row[found.columns['更新日時']]   = nowIso;
    sheet.getRange(found.rowNumber, 1, 1, row.length).setValues([row]);
  } else {
    appendRowsByHeaders_(ss, 'M_役職マスタ', [{
      '役職コード': id, '役職名': name, '組織コード': orgCode,
      '委員長フラグ': isChair, '表示順': displayOrder, '有効フラグ': true,
      '削除フラグ': false, '作成日時': nowIso, '更新日時': nowIso,
    }]);
  }
  invalidateMasterOptionsCache_();
  return { roleCode: id };
}

function deleteOfficerRole_(payload) {
  var id = String(payload.roleCode || '').trim();
  if (!id) throw new Error('役職コードは必須です。');

  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);

  var officers = getRowsAsObjects_(ss, 'T_役員').filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && String(r['役職コード'] || '') === id;
  });
  if (officers.length > 0) throw new Error('この役職に役員が登録されています。先に役員割当てを解除してください。');

  var sheet = ss.getSheetByName('M_役職マスタ');
  var found = findRowByColumnValue_(sheet, '役職コード', id);
  if (!found) throw new Error('削除対象の役職が見つかりません。');

  var row = found.row.slice();
  row[found.columns['有効フラグ']] = false;
  row[found.columns['削除フラグ']] = true;
  row[found.columns['更新日時']]   = new Date().toISOString();
  sheet.getRange(found.rowNumber, 1, 1, row.length).setValues([row]);
  invalidateMasterOptionsCache_();
  return { deleted: true, roleCode: id };
}

// ---------- M_支払い種別マスタ CRUD ----------

function savePaymentType_(payload) {
  var id           = String(payload.typeCode     || '').trim().toUpperCase();
  var name         = String(payload.typeName     || '').trim();
  var scope        = String(payload.scope        || '両方').trim();
  var displayOrder = Number(payload.displayOrder || 0);
  if (!id)   throw new Error('種別コードは必須です。');
  if (!name) throw new Error('種別名は必須です。');

  var ss     = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var sheet  = ss.getSheetByName('M_支払い種別マスタ');
  if (!sheet) throw new Error('M_支払い種別マスタ が見つかりません。');
  var found  = findRowByColumnValue_(sheet, '種別コード', id);
  var nowIso = new Date().toISOString();

  if (found) {
    var row = found.row.slice();
    row[found.columns['種別名']]    = name;
    row[found.columns['対象区分']]  = scope;
    row[found.columns['表示順']]    = displayOrder;
    row[found.columns['有効フラグ']] = toBoolean_(payload.enabled !== false);
    row[found.columns['更新日時']]  = nowIso;
    sheet.getRange(found.rowNumber, 1, 1, row.length).setValues([row]);
  } else {
    appendRowsByHeaders_(ss, 'M_支払い種別マスタ', [{
      '種別コード': id, '種別名': name, '対象区分': scope,
      '表示順': displayOrder, '有効フラグ': true,
      '削除フラグ': false, '作成日時': nowIso, '更新日時': nowIso,
    }]);
  }
  invalidateMasterOptionsCache_();
  return { typeCode: id };
}

function deletePaymentType_(payload) {
  var id = String(payload.typeCode || '').trim();
  if (!id) throw new Error('種別コードは必須です。');

  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);

  var lines  = getRowsAsObjects_(ss, 'T_支払い明細').filter(function(r) { return !toBoolean_(r['削除フラグ']) && String(r['種別コード'] || '') === id; });
  var claims = getRowsAsObjects_(ss, 'T_請求').filter(function(r) { return !toBoolean_(r['削除フラグ']) && String(r['種別コード'] || '') === id; });
  if (lines.length > 0 || claims.length > 0) throw new Error('この種別は使用中のため削除できません。');

  var sheet = ss.getSheetByName('M_支払い種別マスタ');
  var found = findRowByColumnValue_(sheet, '種別コード', id);
  if (!found) throw new Error('削除対象の支払い種別が見つかりません。');

  var row = found.row.slice();
  row[found.columns['有効フラグ']] = false;
  row[found.columns['削除フラグ']] = true;
  row[found.columns['更新日時']]   = new Date().toISOString();
  sheet.getRange(found.rowNumber, 1, 1, row.length).setValues([row]);
  invalidateMasterOptionsCache_();
  return { deleted: true, typeCode: id };
}

// ---------- M_業務分類 CRUD ----------

function saveWorkCategory_(payload) {
  var id           = String(payload.categoryCode || '').trim().toUpperCase();
  var name         = String(payload.categoryName || '').trim();
  var orgCode      = String(payload.organizationCode || '').trim();
  var unitPrice    = Number(payload.unitPrice || 0);
  var displayOrder = Number(payload.displayOrder || 0);
  if (!id)      throw new Error('業務分類コードは必須です。');
  if (!name)    throw new Error('業務分類名は必須です。');
  if (!orgCode) throw new Error('組織は必須です。');
  if (unitPrice < 0 || !isFinite(unitPrice)) throw new Error('単価は0円以上の数値で入力してください。');

  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var org = findRowByColumnValue_(ss.getSheetByName('M_組織マスタ'), '組織コード', orgCode);
  if (!org || toBoolean_(org.row[org.columns['削除フラグ']])) throw new Error('指定された組織が見つかりません。');

  var sheet = ss.getSheetByName('M_業務分類');
  if (!sheet) throw new Error('M_業務分類 が見つかりません。');
  var found = findRowByColumnValue_(sheet, '業務分類コード', id);
  var nowIso = new Date().toISOString();

  if (found) {
    var row = found.row.slice();
    row[found.columns['業務分類名']] = name;
    row[found.columns['組織コード']] = orgCode;
    row[found.columns['単価']] = unitPrice;
    row[found.columns['表示順']] = displayOrder;
    row[found.columns['有効フラグ']] = toBoolean_(payload.enabled !== false);
    row[found.columns['更新日時']] = nowIso;
    sheet.getRange(found.rowNumber, 1, 1, row.length).setValues([row]);
  } else {
    appendRowsByHeaders_(ss, 'M_業務分類', [{
      '業務分類コード': id,
      '業務分類名': name,
      '組織コード': orgCode,
      '単価': unitPrice,
      '表示順': displayOrder,
      '有効フラグ': true,
      '削除フラグ': false,
      '作成日時': nowIso,
      '更新日時': nowIso,
    }]);
  }
  invalidateMasterOptionsCache_();
  return { categoryCode: id };
}

function deleteWorkCategory_(payload) {
  var id = String(payload.categoryCode || '').trim();
  if (!id) throw new Error('業務分類コードは必須です。');

  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);

  var claims = getRowsAsObjects_(ss, 'T_請求').filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && String(r['業務分類コード'] || '') === id;
  });
  if (claims.length > 0) throw new Error('この業務分類は請求で使用中のため削除できません。');

  var sheet = ss.getSheetByName('M_業務分類');
  var found = findRowByColumnValue_(sheet, '業務分類コード', id);
  if (!found) throw new Error('削除対象の業務分類が見つかりません。');

  var row = found.row.slice();
  row[found.columns['有効フラグ']] = false;
  row[found.columns['削除フラグ']] = true;
  row[found.columns['更新日時']] = new Date().toISOString();
  sheet.getRange(found.rowNumber, 1, 1, row.length).setValues([row]);
  invalidateMasterOptionsCache_();
  return { deleted: true, categoryCode: id };
}

// ---------- 役員ステータス確認ヘルパー ----------

// 役員まわりで人物（会員ID か 職員ID）を参照する表。紐づけ変更・人物の統合はこの 4 表をまとめて付け替える。
var OFFICER_PERSON_TABLES_ = ['T_役員', 'T_振込口座', 'T_請求', 'T_支払い'];

// 2026-10-25: 役員まわり（T_役員・T_振込口座・T_請求・T_支払い）の人物の参照を 1 か所で決める。
// 個人・賛助会員は会員ID、事業所職員は職員ID だけで人を指す（XOR）。事業所職員のセッションは会員ID に
// 事業所の会員ID も持つが、人を決めるのは職員ID。以前は約 20 の関数がこの判定を個別に書き、
// 支払いだけ職員を扱えなかった（docs/307 F31）。判定はここを通す（test:officer-person が直書きを落とす）。
function officerPersonRef_(memberId, staffId) {
  var sid = String(staffId || '').trim();
  if (sid) return { memberId: '', staffId: sid };
  return { memberId: String(memberId || '').trim(), staffId: '' };
}

function officerPersonKey_(memberId, staffId) {
  var ref = officerPersonRef_(memberId, staffId);
  if (ref.staffId) return 'staff:' + ref.staffId;
  return ref.memberId ? 'member:' + ref.memberId : '';
}

// 行（会員ID・職員ID 列を持つ）がこの人物のものか
function rowBelongsToOfficerPerson_(row, memberId, staffId) {
  var key = officerPersonKey_(memberId, staffId);
  return !!key && officerPersonKey_(row['会員ID'], row['職員ID']) === key;
}

// シートの見出しでの列の位置（無ければ -1）
function getSheetHeaderIndex_(ss, tableName, header) {
  var sheet = ss.getSheetByName(tableName);
  if (!sheet || sheet.getLastColumn() < 1) return -1;
  return sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].indexOf(header);
}

// 人物の表示名と所属（会員・職員の行から引く）
function officerPersonDisplay_(ref, memberMap, staffMap) {
  if (ref.staffId) {
    var st = staffMap[ref.staffId] || {};
    var office = memberMap[String(st['会員ID'] || '')] || {};
    return {
      displayName: String(st['氏名'] || (String(st['姓'] || '') + ' ' + String(st['名'] || '')).trim() || ref.staffId),
      officeName: String(office['勤務先名'] || ''),
    };
  }
  var m = memberMap[ref.memberId] || {};
  return {
    displayName: (String(m['姓'] || '') + ' ' + String(m['名'] || '')).trim() || ref.memberId,
    officeName: String(m['勤務先名'] || ''),
  };
}

// v297: memberId（個人/賛助）または staffId（事業所職員）のいずれかでチェック
// officerRows（任意）: 同じリクエストで読んだ T_役員 の行（読み直さない・TRD §3.3 W8）
function isActiveOfficer_(memberId, staffId, ss, officerRows) {
  var officers = (officerRows || getRowsAsObjects_(ss, 'T_役員')).filter(function(r) {
    if (toBoolean_(r['削除フラグ'])) return false;
    if (r['退任日'] && String(r['退任日'] || '') !== '') return false;
    return rowBelongsToOfficerPerson_(r, memberId, staffId);
  });
  return officers.length > 0;
}

// ---------- T_役員 管理 ----------

function getOfficerManagementData_() {
  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);

  var orgs     = getRowsAsObjects_(ss, 'M_組織マスタ').filter(function(r) { return !toBoolean_(r['削除フラグ']); });
  var roles    = getRowsAsObjects_(ss, 'M_役職マスタ').filter(function(r) { return !toBoolean_(r['削除フラグ']); });
  var officers = getRowsAsObjects_(ss, 'T_役員').filter(function(r) { return !toBoolean_(r['削除フラグ']); });
  var members  = getRowsAsObjects_(ss, 'T_会員').filter(function(r) { return !toBoolean_(r['削除フラグ']); });
  var staffRows = getRowsAsObjects_(ss, 'T_事業所職員').filter(function(r) { return !toBoolean_(r['削除フラグ']); });

  var memberMap = {};
  members.forEach(function(m) { memberMap[String(m['会員ID'] || '')] = m; });
  var staffMap = {};
  staffRows.forEach(function(s) { staffMap[String(s['職員ID'] || '')] = s; });

  var candidates = [];
  members.forEach(function(m) {
    var memberStatus = String(m['会員状態コード'] || 'ACTIVE');
    if (memberStatus !== 'ACTIVE' && memberStatus !== 'WITHDRAWAL_SCHEDULED') return;
    var memberType = String(m['会員種別コード'] || '');
    if (memberType === 'BUSINESS') return;
    var memberIdForCandidate = String(m['会員ID'] || '');
    var memberDisplayName = (String(m['姓'] || '') + ' ' + String(m['名'] || '')).trim() || memberIdForCandidate;
    var memberOfficeName = String(m['勤務先名'] || '');
    candidates.push({
      key: 'member-' + memberIdForCandidate,
      memberId: memberIdForCandidate,
      staffId: '',
      displayName: memberDisplayName,
      officeName: memberOfficeName,
      label: memberDisplayName + '（' + memberIdForCandidate + '）' + (memberOfficeName ? ' ' + memberOfficeName : ''),
    });
  });
  staffRows.forEach(function(s) {
    if (String(s['職員状態コード'] || 'ENROLLED') !== 'ENROLLED') return;
    var staffIdForCandidate = String(s['職員ID'] || '');
    var parentBiz = memberMap[String(s['会員ID'] || '')] || {};
    var staffDisplayName = String(s['氏名'] || (String(s['姓'] || '') + ' ' + String(s['名'] || '')).trim() || staffIdForCandidate);
    var staffOfficeName = String(parentBiz['勤務先名'] || '');
    candidates.push({
      key: 'staff-' + staffIdForCandidate,
      memberId: '',
      staffId: staffIdForCandidate,
      displayName: staffDisplayName,
      officeName: staffOfficeName,
      label: staffDisplayName + '（' + staffOfficeName + '）',
    });
  });

  var enriched = officers.map(function(o) {
    var ref = officerPersonRef_(o['会員ID'], o['職員ID']);
    var shown = officerPersonDisplay_(ref, memberMap, staffMap);
    var memberType = ref.staffId ? 'BUSINESS_STAFF' : String((memberMap[ref.memberId] || {})['会員種別コード'] || '');
    var displayName = shown.displayName;
    var officeName = shown.officeName;

    return {
      役員ID: o['役員ID'],
      会員ID: ref.memberId,
      職員ID: ref.staffId,
      人物キー: officerPersonKey_(ref.memberId, ref.staffId), // 役職を 2 つ持つ人も 1 人として数えるためのキー
      表示名: displayName,
      所属名: officeName,
      会員種別コード: memberType,
      役職コード: o['役職コード'], 組織コード: o['組織コード'],
      就任日: normalizeDateInput_(o['就任日']), 退任日: normalizeDateInput_(o['退任日']), 備考: o['備考'],
      作成日時: o['作成日時'], 更新日時: o['更新日時'],
    };
  });
  return { organizations: orgs, roles: roles, officers: enriched, candidates: candidates };
}

function assignOfficer_(payload) {
  var memberId      = String(payload.memberId      || '').trim();
  var staffId       = String(payload.staffId       || '').trim();
  var roleCode      = String(payload.roleCode      || '').trim();
  var appointedDate = String(payload.appointedDate || '').trim();
  var note          = String(payload.note          || '').trim();

  // XOR バリデーション
  if (!memberId && !staffId) throw new Error('会員IDまたは職員IDのいずれかが必要です。');
  if (memberId && staffId)   throw new Error('会員IDと職員IDは同時に指定できません。');
  if (!roleCode) throw new Error('役職コードは必須です。');

  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);

  // 存在確認
  if (memberId) {
    var member = findRowByColumnValue_(ss.getSheetByName('T_会員'), '会員ID', memberId);
    if (!member || toBoolean_(member.row[member.columns['削除フラグ']])) throw new Error('対象会員が見つかりません。');
  } else {
    var staffRec = findRowByColumnValue_(ss.getSheetByName('T_事業所職員'), '職員ID', staffId);
    if (!staffRec || toBoolean_(staffRec.row[staffRec.columns['削除フラグ']])) throw new Error('対象職員が見つかりません。');
    if (String(staffRec.row[staffRec.columns['職員状態コード']] || '') === 'LEFT') throw new Error('退職済みの職員は役員に就任できません。');
  }

  var roleSheet = ss.getSheetByName('M_役職マスタ');
  var role = findRowByColumnValue_(roleSheet, '役職コード', roleCode);
  if (!role || toBoolean_(role.row[role.columns['削除フラグ']])) throw new Error('役職が見つかりません。');
  var orgCode = String(role.row[role.columns['組織コード']] || '');

  // 現職二重就任チェック
  var dup = getRowsAsObjects_(ss, 'T_役員').filter(function(r) {
    if (toBoolean_(r['削除フラグ'])) return false;
    if (r['退任日'] && String(r['退任日'] || '') !== '') return false;
    if (String(r['役職コード'] || '') !== roleCode) return false;
    return rowBelongsToOfficerPerson_(r, memberId, staffId);
  });
  if (dup.length > 0) throw new Error('すでに同じ役職に就任中です。');

  var nowIso = new Date().toISOString();
  var officerId = Utilities.getUuid();
  appendRowsByHeaders_(ss, 'T_役員', [{
    '役員ID': officerId, '会員ID': memberId, '職員ID': staffId,
    '役職コード': roleCode, '組織コード': orgCode,
    '就任日': appointedDate, '退任日': '', '備考': note,
    '削除フラグ': false, '作成日時': nowIso, '更新日時': nowIso,
  }]);
  clearAllDataCache_();
  return { officerId: officerId };
}

function resignOfficer_(payload) {
  var officerId       = String(payload.officerId       || '').trim();
  var resignationDate = String(payload.resignationDate || '').trim();
  if (!officerId) throw new Error('役員IDは必須です。');

  var ss    = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var sheet = ss.getSheetByName('T_役員');
  var found = findRowByColumnValue_(sheet, '役員ID', officerId);
  if (!found || toBoolean_(found.row[found.columns['削除フラグ']])) throw new Error('役員レコードが見つかりません。');

  var row = found.row.slice();
  row[found.columns['退任日']]  = resignationDate || new Date().toISOString().substring(0, 10);
  row[found.columns['更新日時']] = new Date().toISOString();
  sheet.getRange(found.rowNumber, 1, 1, row.length).setValues([row]);
  clearAllDataCache_();
  return { resigned: true, officerId: officerId };
}

function updateOfficerRecord_(payload) {
  var officerId = String(payload.officerId || '').trim();
  if (!officerId) throw new Error('役員IDは必須です。');

  var roleCode = String(payload.roleCode || '').trim();
  var appointedDate = String(payload.appointedDate || '').trim();
  var resignationDate = String(payload.resignationDate || '').trim();
  var note = String(payload.note || '').trim();

  function assertDateString_(value, label, allowBlank) {
    if (!value) {
      if (allowBlank) return;
      throw new Error(label + 'は必須です。');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || isNaN(new Date(value + 'T00:00:00+09:00').getTime())) {
      throw new Error(label + 'は YYYY-MM-DD 形式で指定してください。');
    }
  }

  assertDateString_(appointedDate, '就任日', true);
  assertDateString_(resignationDate, '退任日', true);
  if (appointedDate && resignationDate && resignationDate < appointedDate) {
    throw new Error('退任日は就任日以降の日付を指定してください。');
  }

  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var sheet = ss.getSheetByName('T_役員');
  var found = findRowByColumnValue_(sheet, '役員ID', officerId);
  if (!found || toBoolean_(found.row[found.columns['削除フラグ']])) throw new Error('役員レコードが見つかりません。');

  var row = found.row.slice();
  if (roleCode) {
    var roleSheet = ss.getSheetByName('M_役職マスタ');
    var role = findRowByColumnValue_(roleSheet, '役職コード', roleCode);
    if (!role || toBoolean_(role.row[role.columns['削除フラグ']])) throw new Error('役職が見つかりません。');
    row[found.columns['役職コード']] = roleCode;
    row[found.columns['組織コード']] = String(role.row[role.columns['組織コード']] || '');
  }
  var nextRoleCode = String(row[found.columns['役職コード']] || '');
  var nextMemberId = String(row[found.columns['会員ID']] || '');
  var nextStaffId = String(row[found.columns['職員ID']] || '');
  if (!resignationDate) {
    var activeDup = getRowsAsObjects_(ss, 'T_役員').filter(function(r) {
      if (toBoolean_(r['削除フラグ'])) return false;
      if (String(r['役員ID'] || '') === officerId) return false;
      if (String(r['役職コード'] || '') !== nextRoleCode) return false;
      if (String(r['退任日'] || '')) return false;
      return rowBelongsToOfficerPerson_(r, nextMemberId, nextStaffId);
    });
    if (activeDup.length > 0) throw new Error('同じ担当者が同じ役職で現職になっているレコードが既にあります。');
  }
  if (found.columns['就任日'] != null) row[found.columns['就任日']] = appointedDate;
  if (found.columns['退任日'] != null) row[found.columns['退任日']] = resignationDate;
  if (found.columns['備考'] != null) row[found.columns['備考']] = note;
  row[found.columns['更新日時']] = new Date().toISOString();
  sheet.getRange(found.rowNumber, 1, 1, row.length).setValues([row]);
  clearAllDataCache_();
  return { updated: true, officerId: officerId };
}

// ---------- T_振込口座 管理 ----------

function getBankAccount_(payload) {
  var memberId = String(payload.memberId || '').trim();
  var staffId  = String(payload.staffId  || '').trim();
  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var rows = getRowsAsObjects_(ss, 'T_振込口座').filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && rowBelongsToOfficerPerson_(r, memberId, staffId);
  });
  return rows.length > 0 ? rows[0] : null;
}

// ── 振込口座・活動報告と経費請求の書き込み（2026-12-20・TRD §3.3 W1〜W8・データ・IF §15.7・docs/340 §10）────
// 会員の口座・請求・添付と、管理の口座・承認・却下・削除の 10 本が共有する。
// - 操作ID 必須。鍵の中で、読む → 確かめる → 計画 → 本体の行と操作記録を 1 回の一括書き込み（runRecordedOperation_）
// - 状態の確認は計画の中（同じ操作ID の 2 回目は確かめずに前の結果を返す）。入力の形は鍵を取る前に確かめる
// - キャッシュの消去・Drive の操作は書けた後・鍵の外（W5）。結果の要約に口座番号・名義・金額・内容・ファイル名を入れない
// - initializeSchemaIfNeeded_ は鍵を取る前に呼ぶ（中で同じスクリプトの鍵を取って手放すため）
// ※ build pruner の罠を避けるため、正規表現リテラルと引数名 action を使わない（gas-admin-tool §4）
var CLAIM_TABLE_ = 'T_請求';
var BANK_ACCOUNT_TABLE_ = 'T_振込口座';
var CLAIM_BASE_COLUMNS_ = ['請求ID', '会員ID', '職員ID', '請求状態', '削除フラグ', '更新日時'];
var CLAIM_CONTENT_COLUMNS_ = ['役職コード', '組織コード', '種別コード', '請求金額', '活動日', '活動内容', '添付ファイルURL'];
var CLAIM_DECISION_COLUMNS_ = ['承認者メール', '承認日時', '却下理由'];
var BANK_ACCOUNT_COLUMNS_ = ['口座ID', '会員ID', '職員ID', '金融機関名', '金融機関コード', '支店名', '支店コード', '口座種別', '口座番号', '口座名義カナ', '備考', '削除フラグ', '作成日時', '更新日時'];
// runRecordedOperation_ が「一括書き込みが拒否された（何も書いていない）」ときに返す文面の一部。
// 添付のアップロードで、作ったファイルを片付けてよいか（行が指していないと言えるか）の判定にだけ使う
var OFFICER_MONEY_NOT_APPLIED_TEXT_ = 'データは変わっていません';

// 鍵の中で、記録つきの 1 操作を実行する。planFn(tx, ss) は確かめてから計画に積み、結果の要約（個人情報なし）を返す
function runOfficerMoneyWrite_(payload, actionName, planFn) {
  var operationId = normalizeOperationId_(payload && payload.operationId);
  var actorId = operationActorOf_(payload);
  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_WAIT_TIMEOUT_MS);
  try {
    return runRecordedOperation_({
      ss: ss, operationId: operationId, actionName: actionName, boundary: APP_SECURITY_BOUNDARY, actorId: actorId,
    }, function(tx) { return planFn(tx, ss); });
  } finally {
    lock.releaseLock();
  }
}

// 応答: 結果の要約 + 書けた後の作用の結果 + operationId・alreadyApplied（データ・IF §15.7）
function officerMoneyAnswer_(outcome, extra) {
  return Object.assign({}, outcome.result, extra || {}, { operationId: outcome.operationId, alreadyApplied: outcome.alreadyApplied });
}

// データの異常（列の欠け・ID の重複）は要確認通知に出してから止める（W6）。通常の入力の誤りは通知しない
function failOfficerMoneyAnomaly_(ss, message) {
  notifyMembershipChatSafely_(ss, 'ANOMALY', {
    '手続種別': '役員の振込口座・請求',
    '異常内容': message + ' 管理者がデータ構造を確認してください。',
  });
  throw new Error(message + ' 管理者に連絡してください（データは変わっていません）。');
}

function assertOfficerMoneyColumns_(ss, tableName, headers, names) {
  var missing = [];
  for (var i = 0; i < names.length; i += 1) if (headers.indexOf(names[i]) < 0) missing.push(names[i]);
  if (missing.length) failOfficerMoneyAnomaly_(ss, '表「' + tableName + '」に列「' + missing.join('」「') + '」がありません。');
}

// 読んだ行（found: { index, row }。行の位置 index はシートの index + 2 行目）の列を変える計画を積む（差分セルだけ）。
// changes の列が表に無ければ書かない（必須の列は呼ぶ側が assertOfficerMoneyColumns_ で確かめる）
function txUpdateOfficerMoneyRow_(tx, tableName, found, changes) {
  var headers = txHeaders_(tx, tableName);
  var orig = headers.map(function(h) { return found.row[h] === undefined ? '' : found.row[h]; });
  var next = orig.slice();
  Object.keys(changes).forEach(function(key) {
    var c = headers.indexOf(key);
    if (c >= 0) next[c] = changes[key];
  });
  txUpdateRow_(tx, tableName, found.index + 2, orig, next);
}

// 数字だけで minLen〜maxLen 文字か（正規表現を使わない）
function isDigitsOfLength_(s, minLen, maxLen) {
  if (s.length < minLen || s.length > maxLen) return false;
  for (var i = 0; i < s.length; i += 1) {
    var ch = s.charCodeAt(i);
    if (ch < 48 || ch > 57) return false;
  }
  return true;
}

// 口座の入力を整えて確かめる。画面（OfficerManagement・OfficerStatusCard）と同じ形を確かめる。画面の検査だけを防御にしない（AGENTS §6）
function bankAccountFieldsFromPayload_(payload) {
  var f = {
    bankName: String(payload.bankName || '').trim(),
    bankCode: String(payload.bankCode || '').trim(),
    branchName: String(payload.branchName || '').trim(),
    branchCode: String(payload.branchCode || '').trim(),
    accountType: String(payload.accountType || '普通').trim(),
    accountNumber: String(payload.accountNumber || '').trim(),
    accountHolderKana: String(payload.accountHolderKana || '').trim(),
    note: String(payload.note || '').trim(),
  };
  if (!isDigitsOfLength_(f.bankCode, 4, 4)) throw new Error('金融機関コードは4桁の数字で入力してください。');
  if (!isDigitsOfLength_(f.branchCode, 3, 3)) throw new Error('支店コードは3桁の数字で入力してください。');
  if (!isDigitsOfLength_(f.accountNumber, 1, 7)) throw new Error('口座番号は1〜7桁の数字で入力してください。');
  return f;
}

// その人の削除されていない口座（最初の 1 行・今どおり）。{ index, row } か null
function findActiveBankAccount_(ss, person) {
  var rows = getRowsAsObjects_(ss, BANK_ACCOUNT_TABLE_);
  for (var i = 0; i < rows.length; i += 1) {
    if (toBoolean_(rows[i]['削除フラグ'])) continue;
    if (rowBelongsToOfficerPerson_(rows[i], person.memberId, person.staffId)) return { index: i, row: rows[i] };
  }
  return null;
}

// 口座の保存を計画に積む（無ければ行を足し、あれば差分セル）。person は officerPersonRef_ 済み
function planBankAccountSave_(tx, ss, person, fields) {
  assertOfficerMoneyColumns_(ss, BANK_ACCOUNT_TABLE_, txHeaders_(tx, BANK_ACCOUNT_TABLE_), BANK_ACCOUNT_COLUMNS_);
  var found = findActiveBankAccount_(ss, person);
  var nowIso = new Date().toISOString();
  var values = {
    '会員ID': person.memberId, '職員ID': person.staffId,
    '金融機関名': fields.bankName, '金融機関コード': fields.bankCode,
    '支店名': fields.branchName, '支店コード': fields.branchCode,
    '口座種別': fields.accountType, '口座番号': fields.accountNumber,
    '口座名義カナ': fields.accountHolderKana, '備考': fields.note,
    '削除フラグ': false, '更新日時': nowIso,
  };
  if (found) {
    if (!found.row['作成日時']) values['作成日時'] = nowIso;
    txUpdateOfficerMoneyRow_(tx, BANK_ACCOUNT_TABLE_, found, values);
    return { accountId: String(found.row['口座ID'] || ''), created: false };
  }
  var accountId = Utilities.getUuid();
  txAppend_(tx, BANK_ACCOUNT_TABLE_, Object.assign({ '口座ID': accountId, '作成日時': nowIso }, values));
  return { accountId: accountId, created: true };
}

// 管理画面の口座の保存（saveAdminBankAccount・対象の人は payload の memberId / staffId）
function saveBankAccount_(payload) {
  var memberId = String(payload.memberId || '').trim();
  var staffId  = String(payload.staffId  || '').trim();
  if (!memberId && !staffId) throw new Error('会員IDまたは職員IDが必要です。');
  var fields = bankAccountFieldsFromPayload_(payload);
  var person = officerPersonRef_(memberId, staffId);
  var outcome = runOfficerMoneyWrite_(payload, 'saveAdminBankAccount', function(tx, ss) {
    return planBankAccountSave_(tx, ss, person, fields);
  });
  return officerMoneyAnswer_(outcome);
}

// 管理画面の口座の削除（deleteAdminBankAccount・削除フラグ）
function deleteBankAccount_(payload) {
  var memberId = String(payload.memberId || '').trim();
  var staffId  = String(payload.staffId  || '').trim();
  if (!officerPersonKey_(memberId, staffId)) throw new Error('会員IDまたは職員IDが必要です。');
  var person = officerPersonRef_(memberId, staffId);
  var outcome = runOfficerMoneyWrite_(payload, 'deleteAdminBankAccount', function(tx, ss) {
    assertOfficerMoneyColumns_(ss, BANK_ACCOUNT_TABLE_, txHeaders_(tx, BANK_ACCOUNT_TABLE_), BANK_ACCOUNT_COLUMNS_);
    var found = findActiveBankAccount_(ss, person);
    if (!found) throw new Error('口座情報が見つかりません。');
    txUpdateOfficerMoneyRow_(tx, BANK_ACCOUNT_TABLE_, found, { '削除フラグ': true, '更新日時': new Date().toISOString() });
    return { deleted: true, accountId: String(found.row['口座ID'] || '') };
  });
  return officerMoneyAnswer_(outcome);
}

// 会員自身の役員ステータス + 口座取得（会員ポータル用）
// processApiRequest で sessionToken 検証済み → memberId・staffId が確定済み
function getMemberOfficerStatus_(payload) {
  var memberId = String(payload.memberId || '').trim();
  var staffId  = String(payload.staffId  || '').trim();
  if (!memberId && !staffId) throw new Error('セッション情報が無効です。');

  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var isOfficer  = isActiveOfficer_(memberId, staffId, ss);
  var activeRoles = [];

  if (isOfficer) {
    var officers = getRowsAsObjects_(ss, 'T_役員').filter(function(r) {
      if (toBoolean_(r['削除フラグ'])) return false;
      if (r['退任日'] && String(r['退任日'] || '') !== '') return false;
      return rowBelongsToOfficerPerson_(r, memberId, staffId);
    });
    var roleMap = {};
    getRowsAsObjects_(ss, 'M_役職マスタ').forEach(function(r) { roleMap[String(r['役職コード'] || '')] = r; });
    var orgMap = {};
    getRowsAsObjects_(ss, 'M_組織マスタ').forEach(function(o) { orgMap[String(o['組織コード'] || '')] = o; });

    activeRoles = officers.map(function(o) {
      var role = roleMap[String(o['役職コード'] || '')] || {};
      var org  = orgMap[String(o['組織コード']  || '')] || {};
      return {
        officerId:        o['役員ID'],
        roleCode:         o['役職コード'],
        roleName:         String(role['役職名'] || ''),
        organizationCode: o['組織コード'],
        organizationName: String(org['組織名']  || ''),
        appointedDate:    o['就任日'],
      };
    });
  }

  var bankAccount = isOfficer ? getBankAccount_(officerPersonRef_(memberId, staffId)) : null;
  return { isOfficer: isOfficer, activeRoles: activeRoles, bankAccount: bankAccount };
}

function getOfficerSelectableOrganizationCodes_(memberId, staffId, ss, officerRows) {
  var codes = {};
  (officerRows || getRowsAsObjects_(ss, 'T_役員')).forEach(function(r) {
    if (toBoolean_(r['削除フラグ'])) return;
    if (r['退任日'] && String(r['退任日'] || '') !== '') return;
    if (rowBelongsToOfficerPerson_(r, memberId, staffId) && r['組織コード']) codes[String(r['組織コード'])] = true;
  });
  getRowsAsObjects_(ss, 'M_組織マスタ').forEach(function(o) {
    if (toBoolean_(o['削除フラグ']) || !toBoolean_(o['有効フラグ'])) return;
    if (toBoolean_(o['全役員表示フラグ'])) codes[String(o['組織コード'])] = true;
  });
  return codes;
}

function normalizeClaimRecord_(record) {
  var out = Object.assign({}, record);
  if (!String(out['請求種別'] || '').trim()) out['請求種別'] = 'EXPENSE_CLAIM';
  if (!String(out['数量'] || '').trim()) out['数量'] = 1;
  if (!String(out['単価'] || '').trim()) out['単価'] = Number(out['請求金額'] || 0);
  if (!String(out['業務分類コード'] || '').trim()) out['業務分類コード'] = '';
  // 活動日はシートで日付の値になる（文字列の日付も日付として書くため）。そのまま返すと
  // 画面に UTC の時刻（東京の前日の 15 時）が出る。東京の日付の文字列にして返す。
  if (Object.prototype.toString.call(out['活動日']) === '[object Date]') {
    out['活動日'] = Utilities.formatDate(out['活動日'], 'Asia/Tokyo', 'yyyy-MM-dd');
  }
  return out;
}

function saveMemberBankAccount_(payload) {
  var memberId = String(payload.memberId || '').trim();
  var staffId  = String(payload.staffId  || '').trim();
  if (!memberId && !staffId) throw new Error('セッション情報が無効です。');
  var fields = bankAccountFieldsFromPayload_(payload);
  var person = officerPersonRef_(memberId, staffId);
  // 役員かどうかは計画の中で確かめる（同じ操作ID の 2 回目は確かめずに前の結果を返す・docs/340 §10）
  var outcome = runOfficerMoneyWrite_(payload, 'saveMyBankAccount', function(tx, ss) {
    if (!isActiveOfficer_(memberId, staffId, ss)) throw new Error('役員のみ口座情報を登録できます。');
    return planBankAccountSave_(tx, ss, person, fields);
  });
  return officerMoneyAnswer_(outcome);
}

// ---------- T_支払い / T_支払い明細 / T_請求 管理 ----------

function getPaymentHistory_(payload) {
  var ss       = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var filterPersonKey = payload ? officerPersonKey_(payload.memberId, payload.staffId) : '';

  var payments = getRowsAsObjects_(ss, 'T_支払い').filter(function(r) {
    if (toBoolean_(r['削除フラグ'])) return false;
    if (filterPersonKey && officerPersonKey_(r['会員ID'], r['職員ID']) !== filterPersonKey) return false;
    return true;
  });
  var lines = getRowsAsObjects_(ss, 'T_支払い明細').filter(function(r) { return !toBoolean_(r['削除フラグ']); });
  var lineMap = {};
  lines.forEach(function(l) {
    var pid = String(l['支払いID'] || '');
    if (!lineMap[pid]) lineMap[pid] = [];
    lineMap[pid].push(l);
  });

  var memberMap = {};
  getRowsAsObjects_(ss, 'T_会員').forEach(function(m) { memberMap[String(m['会員ID'] || '')] = m; });
  var staffMap = {};
  getRowsAsObjects_(ss, 'T_事業所職員').forEach(function(st) { staffMap[String(st['職員ID'] || '')] = st; });

  return payments.map(function(p) {
    var ref = officerPersonRef_(p['会員ID'], p['職員ID']);
    var shown = officerPersonDisplay_(ref, memberMap, staffMap);
    var displayName = shown.displayName + (ref.staffId && shown.officeName ? '（' + shown.officeName + '）' : '');
    return Object.assign({}, p, { 職員ID: ref.staffId, 表示名: displayName, 明細: lineMap[String(p['支払いID'] || '')] || [] });
  });
}

function savePayment_(payload) {
  // 2026-10-25: 受取人は役員本人（operator 決定）。事業所職員の役員は職員ID で受け取る。
  // 以前は会員ID しか持てず、職員の役員（本番の現役役員の多く）に支払いを記録できなかった（docs/307 F31）。
  var payee = officerPersonRef_(payload.memberId, payload.staffId);
  if (!payee.memberId && !payee.staffId) throw new Error('受取人（役員）は必須です。');

  var lines = payload.lines || [];
  if (!lines.length) throw new Error('支払い明細は1件以上必要です。');

  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);

  if (payee.staffId) {
    var staffRec = findRowByColumnValue_(ss.getSheetByName('T_事業所職員'), '職員ID', payee.staffId);
    if (!staffRec || toBoolean_(staffRec.row[staffRec.columns['削除フラグ']])) throw new Error('対象職員が見つかりません。');
  } else {
    var member = findRowByColumnValue_(ss.getSheetByName('T_会員'), '会員ID', payee.memberId);
    if (!member || toBoolean_(member.row[member.columns['削除フラグ']])) throw new Error('対象会員が見つかりません。');
  }
  // 職員ID を持たない古い表へ書くと、職員ID が黙って落ちて受取人の無い支払いになる
  if (payee.staffId && getSheetHeaderIndex_(ss, 'T_支払い', '職員ID') < 0) {
    throw new Error('T_支払い に「職員ID」の列がありません。スキーマ整備の完了後に登録してください。');
  }

  var lineTotal = lines.reduce(function(sum, l) { return sum + Number(l.amount || 0); }, 0);
  if (Number(payload.totalAmount || 0) !== lineTotal) {
    throw new Error('合計金額（' + payload.totalAmount + '）と明細合計（' + lineTotal + '）が一致しません。');
  }

  var bankAccount  = getBankAccount_(payee);
  var bankSnapshot = bankAccount ? JSON.stringify({
    金融機関名: bankAccount['金融機関名'], 金融機関コード: bankAccount['金融機関コード'],
    支店名: bankAccount['支店名'], 支店コード: bankAccount['支店コード'],
    口座種別: bankAccount['口座種別'], 口座番号: bankAccount['口座番号'],
    口座名義カナ: bankAccount['口座名義カナ'],
  }) : '';

  var nowIso     = new Date().toISOString();
  var paymentId  = Utilities.getUuid();
  var actorEmail = String(Session.getActiveUser().getEmail() || '').toLowerCase();

  var lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    appendRowsByHeaders_(ss, 'T_支払い', [{
      '支払いID': paymentId, '会員ID': payee.memberId, '職員ID': payee.staffId,
      '支払い日':   String(payload.paymentDate   || '').trim(),
      '支払い方法': String(payload.paymentMethod || '振込').trim(),
      '合計金額':   lineTotal,
      '振込先口座JSON': bankSnapshot,
      '登録者メール': actorEmail,
      '備考': String(payload.note || '').trim(),
      '削除フラグ': false, '作成日時': nowIso, '更新日時': nowIso,
    }]);

    var claimsToUpdate = [];
    lines.forEach(function(l) {
      var claimId = String(l.claimId || '').trim();
      appendRowsByHeaders_(ss, 'T_支払い明細', [{
        '明細ID': Utilities.getUuid(), '支払いID': paymentId, '請求ID': claimId,
        '役職コード':   String(l.roleCode         || '').trim(),
        '組織コード':   String(l.organizationCode  || '').trim(),
        '種別コード':   String(l.typeCode          || '').trim(),
        '金額':         Number(l.amount            || 0),
        '対象期間FROM': String(l.periodFrom        || '').trim(),
        '対象期間TO':   String(l.periodTo          || '').trim(),
        '摘要':         String(l.note             || '').trim(),
        '削除フラグ': false, '作成日時': nowIso, '更新日時': nowIso,
      }]);
      if (claimId) claimsToUpdate.push(claimId);
    });

    if (claimsToUpdate.length > 0) {
      var claimSheet = ss.getSheetByName('T_請求');
      if (claimSheet) {
        claimsToUpdate.forEach(function(claimId) {
          var cf = findRowByColumnValue_(claimSheet, '請求ID', claimId);
          if (cf && !toBoolean_(cf.row[cf.columns['削除フラグ']])) {
            var cr = cf.row.slice();
            cr[cf.columns['請求状態']] = '支払い済み';
            cr[cf.columns['更新日時']] = nowIso;
            claimSheet.getRange(cf.rowNumber, 1, 1, cr.length).setValues([cr]);
          }
        });
      }
    }

    clearAllDataCache_();
    return { paymentId: paymentId, totalAmount: lineTotal };
  } finally {
    lock.releaseLock();
  }
}

function deletePayment_(payload) {
  var paymentId = String(payload.paymentId || '').trim();
  if (!paymentId) throw new Error('支払いIDは必須です。');

  var ss     = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var nowIso = new Date().toISOString();

  var paymentSheet = ss.getSheetByName('T_支払い');
  var pFound = findRowByColumnValue_(paymentSheet, '支払いID', paymentId);
  if (!pFound || toBoolean_(pFound.row[pFound.columns['削除フラグ']])) throw new Error('支払いレコードが見つかりません。');

  var pRow = pFound.row.slice();
  pRow[pFound.columns['削除フラグ']] = true;
  pRow[pFound.columns['更新日時']]   = nowIso;
  paymentSheet.getRange(pFound.rowNumber, 1, 1, pRow.length).setValues([pRow]);

  var lineSheet  = ss.getSheetByName('T_支払い明細');
  var claimSheet = ss.getSheetByName('T_請求');
  if (lineSheet) {
    var lines = getRowsAsObjects_(ss, 'T_支払い明細').filter(function(r) {
      return !toBoolean_(r['削除フラグ']) && String(r['支払いID'] || '') === paymentId;
    });
    lines.forEach(function(l) {
      var lf = findRowByColumnValue_(lineSheet, '明細ID', l['明細ID']);
      if (lf) {
        var lr = lf.row.slice();
        lr[lf.columns['削除フラグ']] = true;
        lr[lf.columns['更新日時']]   = nowIso;
        lineSheet.getRange(lf.rowNumber, 1, 1, lr.length).setValues([lr]);
      }
      var claimId = String(l['請求ID'] || '');
      if (claimId && claimSheet) {
        var cf = findRowByColumnValue_(claimSheet, '請求ID', claimId);
        if (cf && !toBoolean_(cf.row[cf.columns['削除フラグ']])) {
          var cr = cf.row.slice();
          cr[cf.columns['請求状態']] = '承認済み';
          cr[cf.columns['更新日時']] = nowIso;
          claimSheet.getRange(cf.rowNumber, 1, 1, cr.length).setValues([cr]);
        }
      }
    });
  }

  clearAllDataCache_();
  return { deleted: true, paymentId: paymentId };
}

// ============================================================
// v296: 請求管理 — Drive フォルダ / 請求 CRUD / ファイル管理
// ============================================================

var CLAIM_ALLOWED_MIMES = ['application/pdf', 'image/jpeg', 'image/png'];
var CLAIM_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

// ---------- Drive フォルダ ----------

function getOrCreateClaimAttachmentFolder_(ss) {
  var storedId = ss ? getSystemSettingValue_(ss, 'CLAIM_ATTACHMENT_FOLDER_ID') : '';
  if (storedId && String(storedId).trim()) {
    var opened = null;
    try { opened = DriveApp.getFolderById(String(storedId).trim()); } catch (e) {
      Logger.log('getOrCreateClaimAttachmentFolder_: stored ID invalid, recreating. ' + e.message);
    }
    // 2026-11-29 docs/337 §3.6: 個人情報を含むので、公開用の共有ドライブを指していたら止める（確かめられないときも止める）
    if (opened) {
      assertFolderNotInPublicDrive_(opened.getId(), '請求添付ファイル');
      return opened;
    }
  }
  var newFolder = DriveApp.getRootFolder().createFolder('請求添付ファイル');
  newFolder.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  var newFolderId = newFolder.getId();
  PropertiesService.getScriptProperties().setProperty('CLAIM_ATTACHMENT_FOLDER_ID', newFolderId);
  try {
    batchUpsertSystemSettings_(ss, [{ key: 'CLAIM_ATTACHMENT_FOLDER_ID', value: newFolderId, description: '請求添付ファイル保存先 Google Drive フォルダ ID' }]);
  } catch (e) { Logger.log('getOrCreateClaimAttachmentFolder_: batchUpsert failed: ' + e.message); }
  Logger.log('getOrCreateClaimAttachmentFolder_: created ' + newFolderId);
  return newFolder;
}

// ---------- 請求 CRUD ----------

// 会員マイページの本人（セッションから決める。payload の申告は信じない）
function claimSessionPerson_(payload) {
  var ms = (payload && payload.__memberSession) || {};
  return { memberId: String(ms.memberId || '').trim(), staffId: String(ms.staffId || '').trim() };
}

// 請求の行を探す。同じ請求ID が 2 行ならデータの異常で止める。無い・削除済みは「見つかりません」
function findClaimForWrite_(tx, ss, claimId) {
  assertOfficerMoneyColumns_(ss, CLAIM_TABLE_, txHeaders_(tx, CLAIM_TABLE_), CLAIM_BASE_COLUMNS_);
  var rows = getRowsAsObjects_(ss, CLAIM_TABLE_);
  var found = null;
  for (var i = 0; i < rows.length; i += 1) {
    if (String(rows[i]['請求ID'] || '') !== claimId) continue;
    if (found) failOfficerMoneyAnomaly_(ss, '表「' + CLAIM_TABLE_ + '」に同じ請求IDの行が 2 行あります。');
    found = { index: i, row: rows[i] };
  }
  if (!found || toBoolean_(found.row['削除フラグ'])) throw new Error('請求が見つかりません。');
  return found;
}

function parseClaimAttachments_(json) {
  var text = String(json || '');
  if (!text) return [];
  try {
    var parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

// 請求の提出・申請中の編集（submitClaim・docs/340 §10・データ・IF §15.7）
function saveClaim_(payload) {
  var person = claimSessionPerson_(payload);
  if (!person.memberId && !person.staffId) throw new Error('セッション情報が無効です。');

  var claimId  = String(payload.claimId  || '').trim();
  var claimType = String(payload.claimType || payload['請求種別'] || 'EXPENSE_CLAIM').trim();
  if (claimType !== 'ACTIVITY_REPORT' && claimType !== 'EXPENSE_CLAIM') claimType = 'EXPENSE_CLAIM';
  var roleCode = String(payload.roleCode || '').trim();
  var orgCode  = String(payload.organizationCode || '').trim();
  var typeCode = String(payload.typeCode || '').trim();
  var categoryCode = String(payload.workCategoryCode || payload.categoryCode || '').trim();
  var amount   = Number(payload.amount   || 0);
  var quantity = 1;
  var actDate  = String(payload.activityDate        || '').trim();
  var actDesc  = String(payload.activityDescription || '').trim();
  var declared = (payload.attachmentsJson && Array.isArray(payload.attachmentsJson)) ? payload.attachmentsJson : [];

  if (!orgCode)              throw new Error('活動部（組織）は必須です。');
  if (!actDate)              throw new Error('活動日は必須です。');
  if (claimType === 'EXPENSE_CLAIM') {
    if (amount <= 0) throw new Error('請求金額は1円以上を入力してください。');
    if (!actDesc || actDesc.length < 5) throw new Error('請求内容は5文字以上入力してください。');
    if (declared.length <= 0) throw new Error('経費請求には領収書等の添付ファイルが必要です。');
  }
  if (claimType === 'ACTIVITY_REPORT' && !categoryCode) throw new Error('業務分類は必須です。');

  var outcome = runOfficerMoneyWrite_(payload, 'submitClaim', function(tx, ss) {
    // 役員チェック（T_役員 は 1 回だけ読む・W8）
    var officerRows = getRowsAsObjects_(ss, 'T_役員');
    if (!isActiveOfficer_(person.memberId, person.staffId, ss, officerRows)) throw new Error('役員のみ請求を提出できます。');
    var selectableOrgs = getOfficerSelectableOrganizationCodes_(person.memberId, person.staffId, ss, officerRows);
    if (!selectableOrgs[orgCode]) throw new Error('選択できない活動部です。');

    // 2026-10-02: 役職コードを payload のまま T_請求 へ書いていた（docs/294 §2-6）。
    if (roleCode && !isKnownMasterCode_(ss, 'M_役職マスタ', roleCode)) {
      throw new Error('指定された役職が見つかりません。');
    }

    var attachmentsJson = '';
    var unitPrice = amount;
    var rowTypeCode = typeCode;
    var rowCategoryCode = categoryCode;
    var rowAmount = amount;
    var rowDesc = actDesc;
    if (claimType === 'EXPENSE_CLAIM') {
      // 2026-10-02: 添付は件数しか見ておらず、アップロード済みのファイルに対応しているか
      // 確かめていなかった（docs/294 §2-5）。BR-09 は「保存時にサーバー側でも添付の有無を
      // 検証する」と定めており、件数だけでは成立しない。実体を引けるかどうかで判定する。
      // 2026-10-13: 存在するかだけでなく、請求の添付フォルダにあるファイルかを確かめる。
      // 以前は画面から送られた任意の fileId（他人の領収書・無関係なファイル）を付けられた。
      var claimFolderId = getOrCreateClaimAttachmentFolder_(ss).getId();
      var verifiedAttachments = [];
      for (var ai = 0; ai < declared.length; ai += 1) {
        var fileId = String((declared[ai] && declared[ai].fileId) || '').trim();
        if (!fileId) throw new Error('添付ファイルの情報が不正です。アップロードし直してください。');
        var inClaimFolder = false;
        var claimFile = null;
        try {
          claimFile = DriveApp.getFileById(fileId);
          var parents = claimFile.getParents();
          while (parents.hasNext()) { if (parents.next().getId() === claimFolderId) { inClaimFolder = true; break; } }
        } catch (attachErr) {
          throw new Error('添付ファイルが見つかりません。アップロードし直してください。');
        }
        if (!inClaimFolder) throw new Error('添付ファイルが見つかりません。アップロードし直してください。');
        // URL・形式は画面の値ではなく Drive の実体から取る（任意の URL を保存させない）
        verifiedAttachments.push({
          name: String(declared[ai].name || claimFile.getName()),
          url: claimFile.getUrl(),
          fileId: fileId,
          mimeType: claimFile.getMimeType(),
          uploadedAt: String(declared[ai].uploadedAt || ''),
        });
      }
      attachmentsJson = verifiedAttachments.length > 0 ? JSON.stringify(verifiedAttachments) : '';
      rowCategoryCode = '';
    } else {
      var category = findRowByColumnValue_(ss.getSheetByName('M_業務分類'), '業務分類コード', categoryCode);
      if (!category || toBoolean_(category.row[category.columns['削除フラグ']]) || !toBoolean_(category.row[category.columns['有効フラグ']])) {
        throw new Error('指定された業務分類が見つかりません。');
      }
      var categoryOrg = String(category.row[category.columns['組織コード']] || '');
      if (categoryOrg !== orgCode) throw new Error('活動部と業務分類の組み合わせが正しくありません。');
      unitPrice = Number(category.row[category.columns['単価']] || 0);
      rowAmount = unitPrice;
      rowTypeCode = '';
      rowDesc = String(category.row[category.columns['業務分類名']] || '');
    }

    assertOfficerMoneyColumns_(ss, CLAIM_TABLE_, txHeaders_(tx, CLAIM_TABLE_), CLAIM_BASE_COLUMNS_.concat(CLAIM_CONTENT_COLUMNS_));
    var nowIso = new Date().toISOString();
    // 請求種別・業務分類コード・単価・数量は列があるときだけ書く（今どおり・古い表を止めない）
    var content = {
      '役職コード': roleCode, '組織コード': orgCode, '種別コード': rowTypeCode,
      '請求種別': claimType, '業務分類コード': rowCategoryCode, '単価': unitPrice, '数量': quantity,
      '請求金額': rowAmount, '活動日': actDate, '活動内容': rowDesc, '更新日時': nowIso,
    };
    if (claimId) {
      // 更新（申請中のみ可・本人の請求だけ）
      var found = findClaimForWrite_(tx, ss, claimId);
      if (!rowBelongsToOfficerPerson_(found.row, person.memberId, person.staffId)) throw new Error('他の会員の請求は編集できません。');
      if (String(found.row['請求状態'] || '') !== '申請中') throw new Error('申請中以外の請求は編集できません。');
      if (attachmentsJson) content['添付ファイルURL'] = attachmentsJson;
      txUpdateOfficerMoneyRow_(tx, CLAIM_TABLE_, found, content);
      return { claimId: claimId, created: false };
    }
    var newClaimId = Utilities.getUuid();
    var ref = officerPersonRef_(person.memberId, person.staffId);
    txAppend_(tx, CLAIM_TABLE_, Object.assign({
      '請求ID': newClaimId, '会員ID': ref.memberId, '職員ID': ref.staffId,
      '添付ファイルURL': attachmentsJson, '請求状態': '申請中', '却下理由': '', '承認者メール': '', '承認日時': '',
      '削除フラグ': false, '作成日時': nowIso,
    }, content));
    return { claimId: newClaimId, created: true };
  });
  if (!outcome.alreadyApplied) clearAllDataCache_();
  return officerMoneyAnswer_(outcome);
}

function getMyClaims_(payload) {
  var memberId = String((payload.__memberSession && payload.__memberSession.memberId) ? payload.__memberSession.memberId : '').trim();
  var staffId  = String((payload.__memberSession && payload.__memberSession.staffId)  ? payload.__memberSession.staffId  : '').trim();
  if (!memberId && !staffId) throw new Error('セッション情報が無効です。');

  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);

  var claims = getRowsAsObjects_(ss, 'T_請求').filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && rowBelongsToOfficerPerson_(r, memberId, staffId);
  });
  return claims.map(normalizeClaimRecord_).sort(function(a, b) { return (b['作成日時'] || '').localeCompare(a['作成日時'] || ''); });
}

function getClaims_(payload) {
  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);

  var filterStatus   = payload && payload.status   ? String(payload.status).trim()   : '';
  // 2026-10-25: 以前は会員ID だけで絞り込み、職員の役員の請求は絞り込めなかった
  var filterPersonKey = payload ? officerPersonKey_(payload.memberId, payload.staffId) : '';

  var claims = getRowsAsObjects_(ss, 'T_請求').filter(function(r) {
    if (toBoolean_(r['削除フラグ'])) return false;
    if (filterStatus   && String(r['請求状態'] || '') !== filterStatus)   return false;
    if (filterPersonKey && officerPersonKey_(r['会員ID'], r['職員ID']) !== filterPersonKey) return false;
    return true;
  });

  var memberMap = {};
  getRowsAsObjects_(ss, 'T_会員').forEach(function(m) { memberMap[String(m['会員ID'] || '')] = m; });

  // 2026-10-13: 職員の役員が出した請求は会員IDが空で、請求者名が空欄になっていた。職員から名前を引く。
  var staffMap = {};
  getRowsAsObjects_(ss, 'T_事業所職員').forEach(function(st) { staffMap[String(st['職員ID'] || '')] = st; });

  return claims.map(function(c) {
    c = normalizeClaimRecord_(c);
    var ref = officerPersonRef_(c['会員ID'], c['職員ID']);
    var shown = officerPersonDisplay_(ref, memberMap, staffMap);
    var displayName = shown.displayName + (ref.staffId && shown.officeName ? '（' + shown.officeName + '）' : '');
    return Object.assign({}, c, { 表示名: displayName });
  }).sort(function(a, b) { return (b['作成日時'] || '').localeCompare(a['作成日時'] || ''); });
}

// 管理画面の請求の承認・却下・削除（approveClaim・rejectClaim・adminDeleteClaim）が共有する。
// changesFn(found, nowIso) は確かめてから変える列を返す
function decideClaimByAdmin_(payload, actionName, columns, changesFn, resultOf) {
  var claimId = String(payload.claimId || '').trim();
  if (!claimId) throw new Error('請求IDは必須です。');
  var outcome = runOfficerMoneyWrite_(payload, actionName, function(tx, ss) {
    var found = findClaimForWrite_(tx, ss, claimId);
    if (columns.length) assertOfficerMoneyColumns_(ss, CLAIM_TABLE_, txHeaders_(tx, CLAIM_TABLE_), columns);
    txUpdateOfficerMoneyRow_(tx, CLAIM_TABLE_, found, changesFn(found, new Date().toISOString()));
    return resultOf(claimId);
  });
  if (!outcome.alreadyApplied) clearAllDataCache_();
  return officerMoneyAnswer_(outcome);
}

function approveClaim_(payload) {
  var approver = String(Session.getActiveUser().getEmail() || '').toLowerCase();
  return decideClaimByAdmin_(payload, 'approveClaim', CLAIM_DECISION_COLUMNS_, function(found, nowIso) {
    if (String(found.row['請求状態'] || '') === '支払い済み') throw new Error('支払い済みの請求は状態を変更できません。');
    return { '請求状態': '承認済み', '承認者メール': approver, '承認日時': nowIso, '却下理由': '', '更新日時': nowIso };
  }, function(claimId) { return { approved: true, claimId: claimId }; });
}

function rejectClaim_(payload) {
  var reason  = String(payload.reason  || '').trim();
  if (!String(payload.claimId || '').trim()) throw new Error('請求IDは必須です。');
  if (reason.length < 5) throw new Error('却下理由は5文字以上入力してください。');
  var approver = String(Session.getActiveUser().getEmail() || '').toLowerCase();
  // 却下理由は行にだけ書き、結果の要約（操作記録）には入れない
  return decideClaimByAdmin_(payload, 'rejectClaim', CLAIM_DECISION_COLUMNS_, function(found, nowIso) {
    if (String(found.row['請求状態'] || '') === '支払い済み') throw new Error('支払い済みの請求は却下できません。');
    return { '請求状態': '却下', '却下理由': reason, '承認者メール': approver, '承認日時': nowIso, '更新日時': nowIso };
  }, function(claimId) { return { rejected: true, claimId: claimId }; });
}

// 会員の取下げ（deleteMyClaim・本人の申請中の請求だけ）
function deleteMyClaim_(payload) {
  var person = claimSessionPerson_(payload);
  var claimId  = String(payload.claimId || '').trim();
  if (!person.memberId && !person.staffId) throw new Error('セッション情報が無効です。');
  if (!claimId)  throw new Error('請求IDは必須です。');
  var outcome = runOfficerMoneyWrite_(payload, 'deleteMyClaim', function(tx, ss) {
    var found = findClaimForWrite_(tx, ss, claimId);
    if (!rowBelongsToOfficerPerson_(found.row, person.memberId, person.staffId)) throw new Error('他の会員の請求は削除できません。');
    if (String(found.row['請求状態'] || '') !== '申請中') throw new Error('申請中の請求のみ取り下げできます。');
    txUpdateOfficerMoneyRow_(tx, CLAIM_TABLE_, found, { '削除フラグ': true, '更新日時': new Date().toISOString() });
    return { deleted: true, claimId: claimId };
  });
  if (!outcome.alreadyApplied) clearAllDataCache_();
  return officerMoneyAnswer_(outcome);
}

function adminDeleteClaim_(payload) {
  return decideClaimByAdmin_(payload, 'adminDeleteClaim', [], function(found, nowIso) {
    return { '削除フラグ': true, '更新日時': nowIso };
  }, function(claimId) { return { deleted: true, claimId: claimId }; });
}

// ---------- 添付ファイル管理 ----------

// data URL の先頭（data:…;base64,）を外す（正規表現を使わない）
function stripDataUrlPrefix_(s) {
  if (s.indexOf('data:') !== 0) return s;
  var marker = s.indexOf(';base64,');
  return marker >= 0 ? s.slice(marker + 8) : s;
}

// 添付のアップロード（uploadClaimAttachment・docs/340 §10.3）。
// Drive のファイルは一括書き込みに入らないので、失敗しても行は残らず、残るのは高々非公開のファイル 1 つになる順にする:
//   確かめる → ファイルを非公開で作る → 請求の行の添付の列（保存前の請求は操作記録だけ）を 1 回で書く → 鍵の外で公開
function uploadClaimAttachment_(payload) {
  var person = claimSessionPerson_(payload);
  var claimId  = String(payload.claimId  || '').trim();
  var base64   = stripDataUrlPrefix_(String(payload.base64 || ''));
  var filename = String(payload.filename || 'attachment');
  var mimeType = String(payload.mimeType || 'application/octet-stream');

  // MIMEタイプ検証
  if (CLAIM_ALLOWED_MIMES.indexOf(mimeType) === -1) {
    throw new Error('許可されていないファイル形式です。PDF・JPG・PNG のみアップロードできます。');
  }
  // サイズ検証
  var bytes = Utilities.base64Decode(base64);
  if (bytes.length > CLAIM_MAX_BYTES) {
    throw new Error('ファイルサイズが 10MB を超えています。');
  }
  // 2026-10-13: 役員かどうか・請求の所有者かどうかを、ファイルを作る前に確かめる。
  if (!person.memberId && !person.staffId) throw new Error('ログインが必要です。');

  var created = null;  // このリクエストで作ったファイル
  var planned = false; // 計画を積み終えた（この後の失敗は一括書き込みの失敗）
  var outcome;
  try {
    outcome = runOfficerMoneyWrite_(payload, 'uploadClaimAttachment', function(tx, ss) {
      if (!isActiveOfficer_(person.memberId, person.staffId, ss)) throw new Error('役員のみ添付ファイルをアップロードできます。');
      var found = null;
      if (claimId) {
        found = findClaimForWrite_(tx, ss, claimId);
        assertOfficerMoneyColumns_(ss, CLAIM_TABLE_, txHeaders_(tx, CLAIM_TABLE_), ['添付ファイルURL']);
        if (!rowBelongsToOfficerPerson_(found.row, person.memberId, person.staffId)) throw new Error('他の会員の請求にはファイルを追加できません。');
        if (String(found.row['請求状態'] || '') !== '申請中') throw new Error('申請中以外の請求にはファイルを追加できません。');
      }
      // 保存先は非公開のフォルダ。公開（リンクを知っている全員）は書けた後に鍵の外で行う
      created = getOrCreateClaimAttachmentFolder_(ss).createFile(Utilities.newBlob(bytes, mimeType, filename));
      var uploadedAt = new Date().toISOString();
      if (found) {
        var attachments = parseClaimAttachments_(found.row['添付ファイルURL']);
        attachments.push({ name: filename, url: created.getUrl(), fileId: created.getId(), mimeType: mimeType, uploadedAt: uploadedAt });
        txUpdateOfficerMoneyRow_(tx, CLAIM_TABLE_, found, { '添付ファイルURL': JSON.stringify(attachments), '更新日時': uploadedAt });
      }
      planned = true;
      // 結果の要約にファイル名・URL を入れない（データ・IF §15.7）
      return { fileId: created.getId(), mimeType: mimeType, uploadedAt: uploadedAt, claimId: claimId };
    });
  } catch (e) {
    if (created) settleUnwrittenClaimAttachment_(created, planned, e, String(payload.operationId || ''));
    throw e;
  }

  // 書けた（または同じ操作ID の 2 回目）。公開の設定は冪等なので 2 回目でも確かめ直す
  var file = created;
  if (!file) {
    try { file = DriveApp.getFileById(String(outcome.result.fileId || '')); } catch (openErr) { file = null; }
  }
  var extra = { name: file ? String(file.getName() || filename) : filename, url: file ? file.getUrl() : '' };
  try {
    if (!file) throw new Error('添付ファイルを開けませんでした。');
    if (!file.isTrashed()) file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (shareErr) {
    console.error('[uploadClaimAttachment] 添付ファイルを公開にできませんでした（ファイルID ' + String(outcome.result.fileId || '') + '）');
    extra.sharingFailed = true;
  }
  return officerMoneyAnswer_(outcome, extra);
}

// 書けなかった（または書けたか分からない）ときに、作ったファイルを片付けるか知らせる（docs/340 §10.3）
function settleUnwrittenClaimAttachment_(file, planned, err, operationId) {
  var fileId = String(file.getId() || '');
  var notApplied = !planned || String((err && err.message) || '').indexOf(OFFICER_MONEY_NOT_APPLIED_TEXT_) >= 0;
  if (notApplied) {
    // 行は書かれていない（計画の途中で止まった・一括書き込みが拒否された）。どこからも指されないので消す
    try {
      file.setTrashed(true);
      return;
    } catch (trashErr) {
      console.error('[uploadClaimAttachment] 書けなかった添付ファイルをゴミ箱へ移せませんでした（ファイルID ' + fileId + '）');
    }
  } else {
    // 結果が不明。行が指しているかもしれないので消さない（非公開のまま）
    console.error('[uploadClaimAttachment] 書けたか分からない添付ファイルを残しました（操作ID ' + operationId + '・ファイルID ' + fileId + '）');
  }
  notifyMembershipChatSafely_(getOrCreateDatabase_(), 'ANOMALY', {
    '手続種別': '役員の請求の添付ファイル',
    '異常内容': (notApplied ? '保存できなかった添付ファイルをゴミ箱へ移せず、非公開のまま残っています'
      : '添付ファイルを保存できたか確かめられず、非公開のファイルが残っています')
      + '（操作ID ' + operationId + '・ファイルID ' + fileId + '）。どの請求の添付にも無ければ Drive から削除してください。',
  });
}

// 添付の削除（removeClaimAttachment）。行から外して書けた後・鍵の外でゴミ箱へ移す（以前は書く前に移していた）
function removeClaimAttachment_(payload) {
  var person = claimSessionPerson_(payload);
  var claimId  = String(payload.claimId  || '').trim();
  var fileId   = String(payload.fileId   || '').trim();
  if (!claimId || !fileId) throw new Error('claimId と fileId は必須です。');
  // 2026-10-13: 会員セッションが無いときに所有確認を飛ばしていた。セッションが無ければ拒否する。
  if (!person.memberId && !person.staffId) throw new Error('ログインが必要です。');

  var outcome = runOfficerMoneyWrite_(payload, 'removeClaimAttachment', function(tx, ss) {
    var found = findClaimForWrite_(tx, ss, claimId);
    assertOfficerMoneyColumns_(ss, CLAIM_TABLE_, txHeaders_(tx, CLAIM_TABLE_), ['添付ファイルURL']);
    if (!rowBelongsToOfficerPerson_(found.row, person.memberId, person.staffId)) throw new Error('他の会員の請求からはファイルを削除できません。');
    if (String(found.row['請求状態'] || '') !== '申請中') throw new Error('申請中以外の請求からはファイルを削除できません。');
    // 2026-10-13: この請求の添付一覧にある fileId だけを消す（会員側はデプロイした人の権限で動くため、任意のファイルを消させない）
    var attachments = parseClaimAttachments_(found.row['添付ファイルURL']);
    var rest = attachments.filter(function(a) { return !(a && a.fileId === fileId); });
    if (rest.length === attachments.length) throw new Error('この請求の添付ファイルではありません。');
    txUpdateOfficerMoneyRow_(tx, CLAIM_TABLE_, found, {
      '添付ファイルURL': rest.length > 0 ? JSON.stringify(rest) : '',
      '更新日時': new Date().toISOString(),
    });
    return { removed: true, fileId: fileId };
  });

  var extra = {};
  if (!outcome.alreadyApplied) {
    try {
      DriveApp.getFileById(fileId).setTrashed(true);
    } catch (e) {
      // 行からは外れた（どの請求も指さない）が、ファイルは残った。知らせて片付けてもらう
      console.error('[removeClaimAttachment] 添付ファイルをゴミ箱へ移せませんでした（ファイルID ' + fileId + '）');
      extra.fileTrashFailed = true;
      notifyMembershipChatSafely_(getOrCreateDatabase_(), 'ANOMALY', {
        '手続種別': '役員の請求の添付ファイル',
        '異常内容': '請求から外した添付ファイルをゴミ箱へ移せませんでした（ファイルID ' + fileId + '）。Drive から削除してください。',
      });
    }
  }
  return officerMoneyAnswer_(outcome, extra);
}

// ============================================================
// v297: 役員紐づけ変更 / 退職自動退任
// ============================================================

/**
 * 役員の紐づけを変更する（個人会員↔事業所職員の双方向対応）。
 * 2026-10-25: 人単位で、役員まわり 4 表（役職・振込口座・請求・支払い）をまとめて付け替える。
 * 以前は T_請求 を元の紐づけのまま残していたが、それでは本人のマイページに過去の請求が出ず、
 * 古い会員を削除すると請求も一緒にアーカイブへ移った。人物の統合（migratePersonOwnedReferences_）と同じ扱いにする。
 */
function updateOfficerLinkage_(payload) {
  var officerId    = String(payload.officerId    || '').trim();
  var newMemberId  = String(payload.newMemberId  || '').trim();
  var newStaffId   = String(payload.newStaffId   || '').trim();
  if (!officerId)                    throw new Error('役員IDは必須です。');
  if (!newMemberId && !newStaffId)   throw new Error('新しい会員IDまたは職員IDが必要です。');
  if (newMemberId && newStaffId)     throw new Error('会員IDと職員IDは同時に指定できません。');

  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);

  var officerSheet = ss.getSheetByName('T_役員');
  var oFound = findRowByColumnValue_(officerSheet, '役員ID', officerId);
  if (!oFound || toBoolean_(oFound.row[oFound.columns['削除フラグ']])) throw new Error('役員レコードが見つかりません。');

  // 新しい人物の存在確認
  if (newMemberId) {
    var memCheck = findRowByColumnValue_(ss.getSheetByName('T_会員'), '会員ID', newMemberId);
    if (!memCheck || toBoolean_(memCheck.row[memCheck.columns['削除フラグ']])) throw new Error('指定した会員が見つかりません。');
  } else {
    var stfCheck = findRowByColumnValue_(ss.getSheetByName('T_事業所職員'), '職員ID', newStaffId);
    if (!stfCheck || toBoolean_(stfCheck.row[stfCheck.columns['削除フラグ']])) throw new Error('指定した職員が見つかりません。');
    if (String(stfCheck.row[stfCheck.columns['職員状態コード']] || '') === 'LEFT') throw new Error('退職済みの職員には紐づけ変更できません。');
  }

  // 2026-10-25: 紐づけ変更は「人」の付け替え。以前はこの役職の 1 行だけを変え、同じ人の他の役職は古い ID のまま、
  // 振込口座だけ新しい ID へ移っていた（役職を 2 つ持つ人で食い違う）。役員まわり 4 表のこの人の行をまとめて付け替える。
  var oldPerson = officerPersonRef_(oFound.row[oFound.columns['会員ID']], oFound.columns['職員ID'] != null ? oFound.row[oFound.columns['職員ID']] : '');
  var newPerson = officerPersonRef_(newMemberId, newStaffId);
  if (officerPersonKey_(oldPerson.memberId, oldPerson.staffId) === officerPersonKey_(newPerson.memberId, newPerson.staffId)) {
    throw new Error('今と同じ人物です。');
  }

  // 書き込む前に止める: 付け替えると同じ人が同じ役職で 2 つ現職になる・口座が 2 つになる
  var officerRows = getRowsAsObjects_(ss, 'T_役員').filter(function(r) { return !toBoolean_(r['削除フラグ']); });
  var isCurrent = function(r) { return !String(r['退任日'] || ''); };
  var newPersonRoles = {};
  officerRows.forEach(function(r) {
    if (isCurrent(r) && rowBelongsToOfficerPerson_(r, newPerson.memberId, newPerson.staffId)) newPersonRoles[String(r['役職コード'] || '')] = true;
  });
  var clash = officerRows.filter(function(r) {
    return isCurrent(r) && rowBelongsToOfficerPerson_(r, oldPerson.memberId, oldPerson.staffId) && newPersonRoles[String(r['役職コード'] || '')];
  });
  if (clash.length > 0) throw new Error('付け替え先の人物は、同じ役職にすでに就任しています。先にどちらかを退任にしてください。');
  if (getBankAccount_(oldPerson) && getBankAccount_(newPerson)) {
    throw new Error('付け替え先の人物にも振込口座が登録されています。先にどちらかの口座を削除してください。');
  }

  var nowIso = new Date().toISOString();
  var counts = {};
  OFFICER_PERSON_TABLES_.forEach(function(tableName) {
    counts[tableName] = rebindPersonReferenceTable_(ss, tableName, oldPerson.memberId, oldPerson.staffId, newPerson.memberId, newPerson.staffId, nowIso);
  });

  clearAllDataCache_();
  return { updated: true, officerId: officerId, counts: counts };
}

/**
 * 職員が退職（LEFT）になった時に現職の役員レコードを自動退任させる。
 * updateStaff_ から呼び出される。
 */
// 2026-12-20（docs/340 §11）: planTx（書き込み計画）を渡すと、その場で書かずに差分セルを計画に積む（管理画面の職員の保存が 1 回の一括書き込みで書く）
function autoRetireOfficerByStaffId_(ss, staffId, nowIso, planTx) {
  var officerSheet = ss.getSheetByName('T_役員');
  if (!officerSheet) return;
  var activeOfficers = getRowsAsObjects_(ss, 'T_役員').filter(function(r) {
    return !toBoolean_(r['削除フラグ']) &&
      rowBelongsToOfficerPerson_(r, '', staffId) &&
      (!r['退任日'] || String(r['退任日'] || '') === '');
  });
  activeOfficers.forEach(function(o) {
    var found = findRowByColumnValue_(officerSheet, '役員ID', o['役員ID']);
    if (found) {
      var row = found.row.slice();
      row[found.columns['退任日']]  = nowIso.substring(0, 10);
      row[found.columns['更新日時']] = nowIso;
      if (planTx) txUpdateRow_(planTx, 'T_役員', found.rowNumber, found.row, row);
      else officerSheet.getRange(found.rowNumber, 1, 1, row.length).setValues([row]);
    }
  });
}
