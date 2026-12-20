// gas-src/21_admin_permissions.gs — 管理者権限・ロール。
// build はこのフォルダの .gs を名前順につなげてから 3 つの split を作る（scripts/lib/gas-source.mjs）。

function getAdminPermissionData_(callerSession) {
  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var callerEmail = '';
  var callerPermLevel = 'ADMIN';
  if (callerSession) {
    callerEmail = String(callerSession.loginId || '');
    callerPermLevel = String(callerSession.adminPermissionLevel || 'ADMIN');
  } else {
    callerEmail = String(Session.getActiveUser().getEmail() || '').toLowerCase();
  }
  // docs/246 Phase 2-A: roles + menuRegistry も同梱（フロントの一括取得用、後方互換のため追加フィールド）
  var rolesData = listRoles_({ __adminSession: callerSession });
  return {
    entries: getAdminPermissionEntries_(ss),
    identityOptions: getAdminPermissionIdentityOptions_(ss),
    currentSessionEmail: callerEmail,
    currentSessionPermissionLevel: callerPermLevel,
    // 追加フィールド（既存 UI は無視可、Phase 2-B 以降で利用）
    roles: rolesData.roles,
    menuRegistry: rolesData.menuRegistry,
  };
}

// 2026-12-20 docs/340 §14: 鍵の中で読む → 確かめる → 1 回の一括書き込み（W1・W2・W7）。ホワイトリストは 1 回だけ読む（W8）。
// 新規（ID なし・サーバーが採番して行を足す）は操作ID 必須。ID を指定した保存は、2 回届いても同じ行を同じ内容にするので対象外（データ・IF §15.11）。
// 権限の解決キャッシュの消去は書けた後・鍵の外（W5）
function saveAdminPermission_(payload) {
  if (!payload) throw new Error('権限データが空です。');

  // 呼出元セッション情報
  var callerSession = payload.__adminSession || null;
  var callerEmail = callerSession ? String(callerSession.loginId || '') : String(Session.getActiveUser().getEmail() || '').toLowerCase();
  var callerPerm = callerSession ? String(callerSession.adminPermissionLevel || 'ADMIN') : 'ADMIN';

  var normalizedEmail = String(payload.googleEmail || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error('Googleメールアドレスの形式が不正です。');
  }

  var linkedAuthId = String(payload.linkedAuthId || '').trim();
  if (!linkedAuthId) throw new Error('紐付け認証IDは必須です。');
  var id = String(payload.id || '').trim();
  var permissionLevel = String(payload.permissionLevel || 'ADMIN').trim();
  var audit = [];

  var outcome = runSettingsWrite_(payload, 'saveAdminPermission', !id, function(tx, ss) {
    // 権限コード検証
    if (!isKnownMasterCode_(ss, 'M_管理者権限', permissionLevel)) {
      throw new Error('無効な権限コードです: ' + permissionLevel);
    }

    // docs/246 Phase 2-A: roleId が指定されていれば validate（後方互換: 未指定なら legacy code から導出）
    var assignedRoleId = String(payload.roleId || '').trim();
    if (assignedRoleId) {
      var role = getRoleByIdCached_(ss, assignedRoleId);
      if (!role) throw new Error('無効な roleId です: ' + assignedRoleId);
    } else {
      // legacy permissionLevel から initial role id へ自動マップ（ある場合のみ）
      assignedRoleId = LEGACY_CODE_TO_INITIAL_ROLE_ID[permissionLevel] || '';
    }

    var authSheet = ss.getSheetByName('T_認証アカウント');
    if (!authSheet) throw new Error('T_認証アカウント シートが見つかりません。');
    var linkedAuth = findRowByColumnValue_(authSheet, '認証ID', linkedAuthId);
    if (!linkedAuth || toBoolean_(linkedAuth.row[linkedAuth.columns['削除フラグ']])) {
      throw new Error('紐付け認証ID が見つかりません。');
    }
    if (!toBoolean_(linkedAuth.row[linkedAuth.columns['アカウント有効フラグ']])) {
      throw new Error('紐付け先の認証アカウントが無効です。');
    }

    var linkedMemberId = String(linkedAuth.row[linkedAuth.columns['会員ID']] || '').trim();
    if (!linkedMemberId) throw new Error('紐付け先の認証アカウントに会員IDがありません。');

    if (!ss.getSheetByName('T_管理者Googleホワイトリスト')) throw new Error('T_管理者Googleホワイトリスト シートが見つかりません。');
    var table = readSettingsTableForTx_(tx, 'T_管理者Googleホワイトリスト');
    assertSettingsColumns_(ss, table, ['ホワイトリストID', 'Googleメール', '権限コード', '有効フラグ', '削除フラグ', '更新日時']);
    var existing = null;
    var duplicates = 0;
    if (id) {
      table.rows.forEach(function(found) {
        if (String(found.row['ホワイトリストID'] || '') !== id) return;
        duplicates += 1;
        if (!existing) existing = found;
      });
    }
    if (duplicates > 1) {
      throw new Error('同じホワイトリストID の行が ' + duplicates + ' 行あるため、保存できません。管理者に連絡してください（データは変わっていません）。');
    }
    var rows = table.rows.filter(function(found) { return !toBoolean_(found.row['削除フラグ']); });

    // メール重複チェック
    for (var i = 0; i < rows.length; i += 1) {
      var rowId = String(rows[i].row['ホワイトリストID'] || '');
      var rowEmail = String(rows[i].row['Googleメール'] || '').trim().toLowerCase();
      if (rowEmail && rowEmail === normalizedEmail && rowId !== id) {
        throw new Error('同じ Googleメールアドレスは既に登録されています。');
      }
    }

    // 権限制約チェック
    if (existing) {
      var existingPerm = String(existing.row['権限コード'] || '') || 'ADMIN';
      // ADMIN は MASTER レコードを編集できない
      if (callerPerm === 'ADMIN' && existingPerm === 'MASTER') {
        throw new Error('管理者権限ではマスター権限のレコードを編集できません。');
      }
      // ADMIN は自分の権限を変更できない
      var existingEmail = String(existing.row['Googleメール'] || '').toLowerCase();
      if (callerPerm === 'ADMIN' && callerEmail === existingEmail && permissionLevel !== existingPerm) {
        throw new Error('管理者権限では自分の権限レベルを変更できません。');
      }
      // 最後のマスター保護
      if (existingPerm === 'MASTER' && permissionLevel !== 'MASTER') {
        var masterCount = 0;
        for (var m = 0; m < rows.length; m += 1) {
          if (String(rows[m].row['権限コード'] || '') === 'MASTER' && toBoolean_(rows[m].row['有効フラグ'])) {
            masterCount += 1;
          }
        }
        if (masterCount <= 1) {
          throw new Error('最後のマスター権限者の権限を変更することはできません。');
        }
      }
    }

    var nowIso = new Date().toISOString();
    var nextRow = {
      ホワイトリストID: id || ('WL-' + Utilities.getUuid().slice(0, 8)),
      Googleメール: normalizedEmail,
      紐付け認証ID: linkedAuthId,
      紐付け会員ID: linkedMemberId,
      権限コード: permissionLevel, // 後方互換のため保持（rollback 用）
      ロールID: assignedRoleId,    // docs/246 Phase 2-A: authoritative
      有効フラグ: payload.enabled !== false,
      変更者メール: callerEmail,
      変更日時: nowIso,
      作成日時: existing ? String(existing.row['作成日時'] || nowIso) : nowIso,
      更新日時: nowIso,
      削除フラグ: false,
    };
    // 監査ログの前の値は、書く計画に積む前に取る（計画に積むと手元の行が新しい値になる）
    audit = adminPermissionAuditEntries_(callerEmail, existing ? 'ADMIN_PERMISSION_UPDATE' : 'ADMIN_PERMISSION_CREATE',
      nextRow['ホワイトリストID'], existing ? existing.row : null, nextRow);
    if (existing) txUpdateSettingsRow_(tx, table, existing, nextRow);
    else txAppendSettingsRow_(tx, table, nextRow);
    // 記録にはメールを入れない（データ・IF §15.4）
    return { saved: true, id: nextRow['ホワイトリストID'] };
  });

  if (outcome.alreadyApplied) return settingsWriteAnswer_(outcome);
  // 2026-12-20 operator 判断: 誰に・どの権限を与えた／変えたかを監査ログに残す（書けた後・鍵の外・1 回）。
  // 書けなくても保存は取り消さず、応答（auditLogFailed）と要確認通知で知らせる
  var extra = {};
  if (!appendSettingsAuditAfterCommit_(getOrCreateDatabase_(), audit, '管理者権限の保存')) extra.auditLogFailed = true;
  // ホワイトリスト変更時は権限解決キャッシュを両方無効化する（書けた後・鍵の外。同じ操作ID の 2 回目は書いていないので消さない）
  clearAdminPermissionCaches_();
  return settingsWriteAnswer_(outcome, extra);
}

// 管理者権限の監査ログ（T_監査ログ・op: ADMIN_PERMISSION_CREATE / UPDATE / DELETE）。
// 作成は全項目、編集は変わった項目だけ、削除は誰の権限を外したか（Googleメール・権限コード・ロールID）を残す
function adminPermissionAuditEntries_(adminEmail, op, recordId, oldRow, newRow) {
  var fields = ['Googleメール', '権限コード', 'ロールID', '紐付け認証ID', '紐付け会員ID', '有効フラグ'];
  var text = function(v) { return v === null || v === undefined ? '' : String(v); };
  var entries = [];
  fields.forEach(function(field) {
    var oldValue = oldRow ? text(oldRow[field]) : '';
    var newValue = newRow ? text(newRow[field]) : '';
    if (op === 'ADMIN_PERMISSION_UPDATE' && oldValue === newValue) return;
    if (op === 'ADMIN_PERMISSION_DELETE' && ['Googleメール', '権限コード', 'ロールID'].indexOf(field) < 0) return;
    entries.push({ operatorEmail: adminEmail, operation: op, tableName: 'T_管理者Googleホワイトリスト',
      recordId: recordId, fieldName: field, oldValue: oldValue, newValue: newValue });
  });
  return entries;
}

// 2026-12-20 docs/340 §14: 削除は状態を進めるので操作ID 必須（データ・IF §15.11）。最後のマスターの確かめと書き込みを同じ鍵の中で行う
// （以前は鍵が無く、2 人が別のマスターを同時に消すと 0 人になりえた）。ホワイトリストは 1 回だけ読む（W8）
function deleteAdminPermission_(payload) {
  var id = String(payload && payload.id || '').trim();
  if (!id) throw new Error('ホワイトリストID が未指定です。');

  // 呼出元セッション情報で変更ログを記録
  var callerSession = payload.__adminSession || null;
  var callerEmail = callerSession ? String(callerSession.loginId || '') : String(Session.getActiveUser().getEmail() || '').toLowerCase();

  var audit = [];
  var outcome = runSettingsWrite_(payload, 'deleteAdminPermission', true, function(tx, ss) {
    if (!ss.getSheetByName('T_管理者Googleホワイトリスト')) throw new Error('T_管理者Googleホワイトリスト シートが見つかりません。');
    var table = readSettingsTableForTx_(tx, 'T_管理者Googleホワイトリスト');
    assertSettingsColumns_(ss, table, ['ホワイトリストID', '権限コード', '有効フラグ', '削除フラグ', '更新日時']);
    var found = null;
    for (var f = 0; f < table.rows.length; f += 1) {
      if (String(table.rows[f].row['ホワイトリストID'] || '') === id) { found = table.rows[f]; break; }
    }
    if (!found) throw new Error('削除対象の管理者権限が見つかりません。');

    // 最後のマスター保護
    var targetPerm = String(found.row['権限コード'] || '') || 'ADMIN';
    if (targetPerm === 'MASTER') {
      var masterCount = 0;
      for (var i = 0; i < table.rows.length; i += 1) {
        var r = table.rows[i].row;
        if (!toBoolean_(r['削除フラグ']) && toBoolean_(r['有効フラグ']) && String(r['権限コード'] || '') === 'MASTER') masterCount += 1;
      }
      if (masterCount <= 1) {
        throw new Error('最後のマスター権限者を削除することはできません。');
      }
    }

    var nowIso = new Date().toISOString();
    audit = adminPermissionAuditEntries_(callerEmail, 'ADMIN_PERMISSION_DELETE', id, found.row, null);
    txUpdateSettingsRow_(tx, table, found, { '有効フラグ': false, '更新日時': nowIso, '削除フラグ': true, '変更者メール': callerEmail, '変更日時': nowIso });
    return { deleted: true, id: id };
  });
  if (outcome.alreadyApplied) return settingsWriteAnswer_(outcome);
  // 2026-12-20 operator 判断: 誰の権限を外したかを監査ログに残す（書けた後・鍵の外）
  var extra = {};
  if (!appendSettingsAuditAfterCommit_(getOrCreateDatabase_(), audit, '管理者権限の削除')) extra.auditLogFailed = true;
  // ホワイトリスト変更時は権限解決キャッシュを両方無効化する（書けた後・鍵の外）
  clearAdminPermissionCaches_();
  return settingsWriteAnswer_(outcome, extra);
}

// ─── docs/246 Phase 2-A: ロール CRUD ─────────────────────────────────

// 監査ログ（T_監査ログ）への書き込みの唯一の出口。まとめて 1 回で書く。
// entries: [{ operatorEmail, operation, tableName, recordId, fieldName, oldValue, newValue }]
// 監査ログのシートが無い（スキーマ未整備）ときは何もしない。
function appendAuditLogEntries_(entries) {
  if (!entries || entries.length === 0) return 0;
  var sheet = getLogSs_().getSheetByName('T_監査ログ');
  if (!sheet) return 0;
  var now = new Date().toISOString();
  var text = function(v) { return v === null || v === undefined ? '' : String(v); };
  var rows = entries.map(function(e) {
    return [Utilities.getUuid(), now, text(e.operatorEmail), text(e.operation), text(e.tableName),
      text(e.recordId), text(e.fieldName), text(e.oldValue), text(e.newValue)];
  });
  sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  return rows.length;
}

/**
 * T_権限ロール 全件 + メニュー定義 + 各ロールの assignedCount を返す。
 * Caller: 任意の admin（system-permissions menu アクセス権者）。
 */
function listRoles_(payload) {
  var ss = getOrCreateDatabase_();
  initializeSchemaIfNeeded_(ss);
  var roleRows = getRowsAsObjects_(ss, 'T_権限ロール').filter(function(r) { return !toBoolean_(r['削除フラグ']); });
  var wlRows = getRowsAsObjects_(ss, 'T_管理者Googleホワイトリスト').filter(function(r) {
    return !toBoolean_(r['削除フラグ']) && toBoolean_(r['有効フラグ']);
  });
  var assignedCountByRoleId = {};
  for (var i = 0; i < wlRows.length; i += 1) {
    var rid = String(wlRows[i]['ロールID'] || '');
    if (!rid) continue;
    assignedCountByRoleId[rid] = (assignedCountByRoleId[rid] || 0) + 1;
  }
  var roles = roleRows.map(function(r) {
    var rid = String(r['ロールID'] || '');
    var allowedMenus = [];
    try { var p = JSON.parse(String(r['許可メニューJSON'] || '[]')); if (Array.isArray(p)) allowedMenus = p.map(String); } catch (e) {}
    return {
      roleId: rid,
      roleName: String(r['ロール名'] || ''),
      description: String(r['説明'] || ''),
      allowedMenus: allowedMenus,
      trainingEditScope: String(r['研修編集スコープ'] || 'ALL').toUpperCase(),
      isBuiltIn: toBoolean_(r['組込フラグ']),
      isMaster: toBoolean_(r['マスターフラグ']),
      sortOrder: Number(r['表示順'] || 0),
      assignedCount: assignedCountByRoleId[rid] || 0,
    };
  }).sort(function(a, b) { return (a.sortOrder || 0) - (b.sortOrder || 0); });
  return { roles: roles, menuRegistry: MENU_REGISTRY };
}

function validateRolePayload_(payload, isUpdate) {
  var roleName = String((payload && payload.roleName) || '').trim();
  if (!roleName) throw new Error('ロール名は必須です。');
  if (roleName === 'MASTER') throw new Error('"MASTER" は予約語のため使用できません。');
  if (roleName.length > 50) throw new Error('ロール名は50文字以内にしてください。');
  var description = String((payload && payload.description) || '').trim();
  var allowedMenus = Array.isArray(payload && payload.allowedMenus) ? payload.allowedMenus.map(String) : [];
  // 未知 menu id は拒否
  var validIds = {};
  for (var i = 0; i < MENU_REGISTRY.length; i += 1) validIds[MENU_REGISTRY[i].id] = MENU_REGISTRY[i];
  var masterOnlyHit = [];
  for (var j = 0; j < allowedMenus.length; j += 1) {
    var menu = validIds[allowedMenus[j]];
    if (!menu) throw new Error('未知のメニューid: ' + allowedMenus[j]);
    if (menu.masterOnly) masterOnlyHit.push(allowedMenus[j]);
  }
  if (masterOnlyHit.length > 0) {
    throw new Error('masterOnly メニューはカスタムロールに付与できません: ' + masterOnlyHit.join(', '));
  }
  var scope = String((payload && payload.trainingEditScope) || 'ALL').toUpperCase();
  if (scope !== 'ALL' && scope !== 'OWN') throw new Error('研修編集スコープは ALL または OWN のみ。');
  return { roleName: roleName, description: description, allowedMenus: allowedMenus, trainingEditScope: scope };
}

function requireMasterForRoleWrite_(payload) {
  var session = payload && payload.__adminSession;
  if (!session) throw new Error('管理者セッションが無効です。');
  // 二重防御: server-side で MASTER 限定（特権昇格防止 — docs/246 §7）
  if (!session.isMaster && String(session.adminPermissionLevel || '') !== 'MASTER') {
    throw new Error('ロールの作成・編集・削除はマスター権限者のみ実行できます。');
  }
  return String(session.loginId || '');
}

// ロールの監査ログの 1 件（T_監査ログ・op: ROLE_CREATE / ROLE_UPDATE / ROLE_DELETE / ROLE_DUPLICATE）
function roleAuditEntry_(adminEmail, roleId, op, fieldName, oldValue, newValue) {
  return { operatorEmail: adminEmail, operation: op, tableName: 'T_権限ロール',
    recordId: roleId, fieldName: fieldName, oldValue: oldValue, newValue: newValue };
}

// ロールの作成・更新の書く計画（saveRole_ と duplicateRole_ が共有する・DB に直接書かない）。
// 返すもの: { result: 応答と記録の要約, audit: 書けた後に書く監査ログ }
function planRoleSave_(tx, ss, table, payload, callerEmail) {
  var existingRoleId = String((payload && payload.roleId) || '').trim();
  var isUpdate = !!existingRoleId;
  var v = validateRolePayload_(payload, isUpdate);
  assertSettingsColumns_(ss, table, ['ロールID', 'ロール名', '説明', '許可メニューJSON', '研修編集スコープ', '組込フラグ', '表示順', '更新日時', '削除フラグ']);
  var live = table.rows.filter(function(found) { return !toBoolean_(found.row['削除フラグ']); });

  // ロール名重複チェック（自分以外）
  for (var i = 0; i < live.length; i += 1) {
    if (String(live[i].row['ロール名'] || '').trim() === v.roleName && String(live[i].row['ロールID'] || '') !== existingRoleId) {
      throw new Error('同名のロールが既に存在します: ' + v.roleName);
    }
  }

  var nowIso = new Date().toISOString();
  if (isUpdate) {
    var found = null;
    for (var f = 0; f < table.rows.length; f += 1) {
      if (String(table.rows[f].row['ロールID'] || '') === existingRoleId) { found = table.rows[f]; break; }
    }
    if (!found) throw new Error('編集対象のロールが見つかりません: ' + existingRoleId);
    if (toBoolean_(found.row['組込フラグ'])) {
      throw new Error('組込ロール（MASTER）は編集できません。');
    }
    var oldName = String(found.row['ロール名'] || '');
    var oldDesc = String(found.row['説明'] || '');
    var oldMenus = String(found.row['許可メニューJSON'] || '');
    var oldScope = String(found.row['研修編集スコープ'] || '');
    var newMenus = JSON.stringify(v.allowedMenus);
    txUpdateSettingsRow_(tx, table, found, {
      'ロール名': v.roleName, '説明': v.description, '許可メニューJSON': newMenus, '研修編集スコープ': v.trainingEditScope, '更新日時': nowIso,
    });
    var audit = [];
    if (oldName !== v.roleName) audit.push(roleAuditEntry_(callerEmail, existingRoleId, 'ROLE_UPDATE', 'ロール名', oldName, v.roleName));
    if (oldDesc !== v.description) audit.push(roleAuditEntry_(callerEmail, existingRoleId, 'ROLE_UPDATE', '説明', oldDesc, v.description));
    if (oldMenus !== newMenus) audit.push(roleAuditEntry_(callerEmail, existingRoleId, 'ROLE_UPDATE', '許可メニューJSON', oldMenus, newMenus));
    if (oldScope !== v.trainingEditScope) audit.push(roleAuditEntry_(callerEmail, existingRoleId, 'ROLE_UPDATE', '研修編集スコープ', oldScope, v.trainingEditScope));
    return { result: { saved: true, roleId: existingRoleId, isNew: false }, audit: audit };
  }
  // 新規作成
  var newRoleId = 'role-' + Utilities.getUuid().slice(0, 8) + '-custom';
  var maxSort = 0;
  for (var s = 0; s < live.length; s += 1) {
    var so = Number(live[s].row['表示順'] || 0);
    if (so > maxSort) maxSort = so;
  }
  txAppendSettingsRow_(tx, table, {
    'ロールID': newRoleId,
    'ロール名': v.roleName,
    '説明': v.description,
    '許可メニューJSON': JSON.stringify(v.allowedMenus),
    '研修編集スコープ': v.trainingEditScope,
    '組込フラグ': false,
    'マスターフラグ': false,
    '表示順': maxSort + 10,
    '作成日時': nowIso,
    '更新日時': nowIso,
    '削除フラグ': false,
  });
  return { result: { saved: true, roleId: newRoleId, isNew: true }, audit: [roleAuditEntry_(callerEmail, newRoleId, 'ROLE_CREATE', '新規ロール', '', v.roleName)] };
}

// 2026-12-20 docs/340 §14: 鍵の中で読む → 確かめる → 1 回の一括書き込み。T_権限ロール は 1 回だけ読む（W8）。
// 新規（行を足す）は操作ID 必須、更新は 1 行の上書きなので対象外（データ・IF §15.11）。
// 監査ログ・キャッシュの消去は書けた後・鍵の外（W5・TRD §3.3 W2 の例外）。監査ログを書けなければ auditLogFailed: true
function saveRole_(payload) {
  var callerEmail = requireMasterForRoleWrite_(payload);
  var isUpdate = !!String((payload && payload.roleId) || '').trim();
  validateRolePayload_(payload, isUpdate); // 入力の形は鍵を取る前に確かめる
  var audit = [];
  var outcome = runSettingsWrite_(payload, 'saveRole', !isUpdate, function(tx, ss) {
    var planned = planRoleSave_(tx, ss, readSettingsTableForTx_(tx, 'T_権限ロール'), payload, callerEmail);
    audit = planned.audit;
    return planned.result;
  });
  if (outcome.alreadyApplied) return settingsWriteAnswer_(outcome);
  var extra = {};
  if (!appendSettingsAuditAfterCommit_(getOrCreateDatabase_(), audit, 'ロールの保存')) extra.auditLogFailed = true;
  clearAdminPermissionCaches_();
  return settingsWriteAnswer_(outcome, extra);
}

// 2026-12-20 docs/340 §14: 削除は状態を進めるので操作ID 必須。割当の確かめと書き込みを同じ鍵の中で行う
function deleteRole_(payload) {
  var callerEmail = requireMasterForRoleWrite_(payload);
  var roleId = String((payload && payload.roleId) || '').trim();
  if (!roleId) throw new Error('roleId は必須です。');
  var audit = [];
  var outcome = runSettingsWrite_(payload, 'deleteRole', true, function(tx, ss) {
    var table = readSettingsTableForTx_(tx, 'T_権限ロール');
    assertSettingsColumns_(ss, table, ['ロールID', 'ロール名', '組込フラグ', '削除フラグ', '更新日時']);
    var found = null;
    for (var f = 0; f < table.rows.length; f += 1) {
      if (String(table.rows[f].row['ロールID'] || '') === roleId) { found = table.rows[f]; break; }
    }
    if (!found) throw new Error('削除対象のロールが見つかりません: ' + roleId);
    if (toBoolean_(found.row['組込フラグ'])) {
      throw new Error('組込ロール（MASTER）は削除できません。');
    }
    // 使用中チェック
    var wlRows = getRowsAsObjects_(ss, 'T_管理者Googleホワイトリスト').filter(function(r) {
      return !toBoolean_(r['削除フラグ']) && toBoolean_(r['有効フラグ']);
    });
    var assigned = 0;
    for (var i = 0; i < wlRows.length; i += 1) {
      if (String(wlRows[i]['ロールID'] || '') === roleId) assigned += 1;
    }
    if (assigned > 0) {
      throw new Error('このロールは ' + assigned + ' 件のアカウントに割当中のため削除できません。先に再割当を行ってください。');
    }
    var oldName = String(found.row['ロール名'] || '');
    txUpdateSettingsRow_(tx, table, found, { '削除フラグ': true, '更新日時': new Date().toISOString() });
    audit = [roleAuditEntry_(callerEmail, roleId, 'ROLE_DELETE', 'ロール名', oldName, '(削除)')];
    return { deleted: true, roleId: roleId };
  });
  if (outcome.alreadyApplied) return settingsWriteAnswer_(outcome);
  var extra = {};
  if (!appendSettingsAuditAfterCommit_(getOrCreateDatabase_(), audit, 'ロールの削除')) extra.auditLogFailed = true;
  clearAdminPermissionCaches_();
  return settingsWriteAnswer_(outcome, extra);
}

// 2026-12-20 docs/340 §14: 複製は行を足すので操作ID 必須。以前は saveRole_ を呼んでから複製の監査ログを書いており、
// 応答が届かず押し直すと同じ名前で止まるか、名前を変えると 2 つ目ができた。作成と同じ計画（planRoleSave_）を 1 回の書き込みにした
function duplicateRole_(payload) {
  var callerEmail = requireMasterForRoleWrite_(payload);
  var sourceRoleId = String((payload && payload.sourceRoleId) || '').trim();
  if (!sourceRoleId) throw new Error('sourceRoleId は必須です。');
  var audit = [];
  var outcome = runSettingsWrite_(payload, 'duplicateRole', true, function(tx, ss) {
    var table = readSettingsTableForTx_(tx, 'T_権限ロール');
    var found = null;
    for (var f = 0; f < table.rows.length; f += 1) {
      if (String(table.rows[f].row['ロールID'] || '') === sourceRoleId) { found = table.rows[f]; break; }
    }
    if (!found) throw new Error('複製元ロールが見つかりません: ' + sourceRoleId);
    var srcName = String(found.row['ロール名'] || '');
    var srcDesc = String(found.row['説明'] || '');
    var srcMenus = [];
    try { var p = JSON.parse(String(found.row['許可メニューJSON'] || '[]')); if (Array.isArray(p)) srcMenus = p.map(String); } catch (e) {}
    var srcScope = String(found.row['研修編集スコープ'] || 'ALL').toUpperCase();
    var newName = String((payload && payload.newRoleName) || (srcName + ' (コピー)')).trim();
    // 作成と同じ計画 — masterOnly 等の検証を共通化
    var planned = planRoleSave_(tx, ss, table, {
      roleName: newName,
      description: srcDesc,
      allowedMenus: srcMenus,
      trainingEditScope: srcScope,
    }, callerEmail);
    audit = planned.audit.concat([roleAuditEntry_(callerEmail, planned.result.roleId, 'ROLE_DUPLICATE', '複製元', sourceRoleId, planned.result.roleId)]);
    return planned.result;
  });
  if (outcome.alreadyApplied) return settingsWriteAnswer_(outcome);
  var extra = {};
  if (!appendSettingsAuditAfterCommit_(getOrCreateDatabase_(), audit, 'ロールの複製')) extra.auditLogFailed = true;
  clearAdminPermissionCaches_();
  return settingsWriteAnswer_(outcome, extra);
}

function getAdminPermissionEntries_(ss) {
  var memberRows = getRowsAsObjects_(ss, 'T_会員').filter(function(row) { return !toBoolean_(row['削除フラグ']); });
  var staffRows = getRowsAsObjects_(ss, 'T_事業所職員').filter(function(row) { return !toBoolean_(row['削除フラグ']); });
  var authRows = getRowsAsObjects_(ss, 'T_認証アカウント').filter(function(row) { return !toBoolean_(row['削除フラグ']); });
  var memberMap = {};
  var staffMap = {};
  var authMap = {};
  for (var i = 0; i < memberRows.length; i += 1) {
    memberMap[String(memberRows[i]['会員ID'] || '')] = memberRows[i];
  }
  for (var j = 0; j < staffRows.length; j += 1) {
    staffMap[String(staffRows[j]['職員ID'] || '')] = staffRows[j];
  }
  for (var k = 0; k < authRows.length; k += 1) {
    authMap[String(authRows[k]['認証ID'] || '')] = authRows[k];
  }

  return getRowsAsObjects_(ss, 'T_管理者Googleホワイトリスト')
    .filter(function(row) { return !toBoolean_(row['削除フラグ']); })
    .map(function(row) {
      var linkedAuthId = String(row['紐付け認証ID'] || '');
      var linkedAuth = authMap[linkedAuthId];
      var linkedMemberId = String(row['紐付け会員ID'] || (linkedAuth && linkedAuth['会員ID']) || '');
      var linkedStaffId = String((linkedAuth && linkedAuth['職員ID']) || '');
      var permLevel = String(row['権限コード'] || '') || 'ADMIN';
      // 表示名を会員名/職員名 + 権限ラベルから自動導出
      var memberRow = memberMap[linkedMemberId];
      var staffRow = staffMap[linkedStaffId];
      var personName = '';
      if (memberRow) {
        personName = (String(memberRow['姓'] || '') + ' ' + String(memberRow['名'] || '')).trim();
      }
      if (!personName && staffRow) {
        personName = String(staffRow['氏名'] || '').trim();
        if (!personName) {
          personName = (String(staffRow['姓'] || '') + ' ' + String(staffRow['名'] || '')).trim();
        }
      }
      var derivedDisplayName = personName ? personName + '（' + masterLabel_(ss, 'M_管理者権限', permLevel) + '）' : masterLabel_(ss, 'M_管理者権限', permLevel);
      return {
        id: String(row['ホワイトリストID'] || ''),
        googleEmail: String(row['Googleメール'] || '').trim().toLowerCase(),
        displayName: derivedDisplayName,
        linkedAuthId: linkedAuthId,
        linkedMemberId: linkedMemberId,
        linkedStaffId: linkedStaffId,
        linkedRoleCode: String((linkedAuth && linkedAuth['システムロールコード']) || ''),
        linkedIdentityLabel: buildAdminPermissionIdentityLabel_(ss, memberMap[linkedMemberId], staffMap[linkedStaffId], linkedAuth),
        permissionLevel: permLevel,
        roleId: String(row['ロールID'] || ''), // docs/246 Phase 2-A 追加
        enabled: toBoolean_(row['有効フラグ']),
        updatedAt: String(row['更新日時'] || ''),
        updatedByEmail: String(row['変更者メール'] || ''),
        updatedByAt: String(row['変更日時'] || ''),
      };
    })
    .sort(function(a, b) {
      return String(a.googleEmail || '').localeCompare(String(b.googleEmail || ''));
    });
}

function getAdminPermissionIdentityOptions_(ss) {
  var memberRows = getRowsAsObjects_(ss, 'T_会員').filter(function(row) { return !toBoolean_(row['削除フラグ']); });
  var staffRows = getRowsAsObjects_(ss, 'T_事業所職員').filter(function(row) { return !toBoolean_(row['削除フラグ']); });
  var authRows = getRowsAsObjects_(ss, 'T_認証アカウント').filter(function(row) {
    return !toBoolean_(row['削除フラグ']) && toBoolean_(row['アカウント有効フラグ']);
  });
  var memberMap = {};
  var staffMap = {};
  for (var i = 0; i < memberRows.length; i += 1) {
    memberMap[String(memberRows[i]['会員ID'] || '')] = memberRows[i];
  }
  for (var j = 0; j < staffRows.length; j += 1) {
    staffMap[String(staffRows[j]['職員ID'] || '')] = staffRows[j];
  }

  var options = [];
  for (var k = 0; k < authRows.length; k += 1) {
    var authRow = authRows[k];
    var optionMemberId = String(authRow['会員ID'] || '').trim();
    if (!optionMemberId) continue;
    var optionStaffId = String(authRow['職員ID'] || '').trim();
    options.push({
      authId: String(authRow['認証ID'] || ''),
      authMethod: String(authRow['認証方式'] || 'PASSWORD'),
      loginId: String(authRow['ログインID'] || ''),
      memberId: optionMemberId,
      staffId: optionStaffId,
      roleCode: String(authRow['システムロールコード'] || ''),
      label: buildAdminPermissionIdentityLabel_(ss, memberMap[optionMemberId], staffMap[optionStaffId], authRow),
    });
  }
  options.sort(function(a, b) {
    return String(a.label || '').localeCompare(String(b.label || ''));
  });
  return options;
}

function buildAdminPermissionIdentityLabel_(ss, memberRow, staffRow, authRow) {
  if (!authRow) return '紐付け先不明';
  var base = buildAnnualFeeDisplayName_(memberRow);
  if (staffRow) {
    base = base + ' - ' + String(staffRow['氏名'] || '');
  }
  var suffix = [];
  var roleCode = String(authRow['システムロールコード'] || '');
  if (roleCode) suffix.push(masterLabel_(ss, 'M_システムロール', roleCode));
  var loginId = String(authRow['ログインID'] || '');
  if (loginId) suffix.push('ログインID: ' + loginId);
  return suffix.length ? base + ' (' + suffix.join(' / ') + ')' : base;
}
