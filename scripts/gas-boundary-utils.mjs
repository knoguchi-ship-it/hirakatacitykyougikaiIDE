// （ADMIN_OPERATOR_TOOL_FUNCTIONS 参照）。
export const ADMIN_TOP_LEVEL_FUNCTIONS = [
  'doGet',
  'processApiRequest',
  // v349/v350: サムネイル backfill（clasp run 専用）/ time-based trigger / 1 回登録
  'regenerateAllThumbnails',
  'processPendingThumbnails',
  'refreshSnapshotsJob',
  'setupPendingThumbnailsTrigger',
  // 2026-05-17: dryRun synthetic transaction test runner（clasp run 専用）
  'dryRunApplicationScenarios',
  // v373.5: Secret Manager 連携ヘルスチェック（operator 実行用）
  'healthCheckPasswordPepper',
  // v376.1〜.4: フリガナ backfill + テストデータ棚卸し（kana form 前検証が入るまで再利用）
  'backfillKanaToFullwidth',
  'backfillKanaToFullwidth_APPLY',
  // 2026-10-11: テストデータ（★＋@example.invalid）の物理削除。後片付けの旧ツール 7 本を置き換えた（docs/303）
  'previewTestDataPurge_LOG',
  'executeTestDataPurge_APPLY',
  // 2026-10-25: 先頭の 0 が消えた電話番号を戻す（確認 → 実行・docs/311 §5.5）
  'previewPhoneZeroRepair_LOG',
  'executePhoneZeroRepair_APPLY',
  // 2026-11-03: テスト研修の物理削除（docs/319 §7・確認 → 実行）と、既存のデモ研修の一度きりの削除（消し終えたら撤去）
  'previewTrainingTestDataPurge_LOG',
  'executeTrainingTestDataPurge_APPLY',
  // 2026-11-12: 読み込みの遅さの内訳を計る一度きりのツール（docs/325 手順 0・計り終えたら撤去）
  'profileLoadCost_LOG',
  'profileStoreWriteCost_APPLY',
  'probeDriveModifiedLag_APPLY',
  'profileDoGetCost_LOG',
  // 2026-11-15 docs/334 D1: Drive の整理の棚卸し（読むだけ）
  'inventoryDriveAssets_LOG',
  // 2026-11-15 docs/334 §9: Drive の整理（確認 → 実行 → 戻し・試し）
  'previewDriveReorg_LOG',
  'executeDriveReorg_APPLY',
  'restoreDriveReorg_APPLY',
  'rehearseDriveReorgRoundTrip_APPLY',
  'setupStagingStores_APPLY',
  'seedStagingTestData_APPLY',
  // v376.30: スキーマ初期化フラグの救済ツール（汎用・再利用）
  'forceMarkSchemaInitializedToCurrent',
  // 2026-10-19 docs/307 S18: スキーマ整備を本番 DB のコピーで流し、全セルを前後で突き合わせる
  'rehearseSchemaMigrationOnCopy_APPLY',
  // v376.52: 会員系削除 cascade アーカイブ（docs/249）— 診断/バッチ一覧/復元/dryRun E2E/掃除
  'diagnoseMemberDeleteDebt_LOG',
  'listArchiveBatches_LOG',
  'restoreLastArchiveBatch_APPLY',
  // v376.54 (GCP Phase B / docs/250 §10-6): GAS→Cloud Run 接続の事前診断（operator 実行用・token/pepper 値は出力しない）
  'dryRunGcpPhaseB_LOG',
  // 2026-10-19: DB の状態（行数・定義との差・ID 参照の孤児）を数えるだけの診断（読むだけ）
  'describeDatabaseState_LOG',
  // 2026-12-21 TRD §3.2.1: 完成品とキャッシュを鮮度を見ずに捨てて今の DB から作り直す（DB を替えた・写しがおかしいとき）
  'rebuildAllSnapshots_APPLY',
  // 2026-10-31 docs/317 P: Sheets API 一括更新の実地確認（一時スプレッドシートだけ・最後にゴミ箱へ）
  'probeSheetsBatchUpdate_APPLY',
  // 2026-10-31 docs/317 E: 会員・職員移行の隔離 E2E（一時スプレッドシートだけ・2 回に分けて実行）
  'e2eMemberConversionIsolated_APPLY',
  // 2026-09-27: 定期ジョブは管理者 split に置く。
  // 公開プロジェクトは匿名アクセスで、トップレベル関数は google.script.run から
  // 誰でも呼べてしまうため、業務バッチを置いてはいけない（この配列が守っている境界）。
  // 以前は統合/公開プロジェクトに warmUp と日次ジョブのトリガーが登録されていたが、
  // ハンドラ本体が pruning で生成物から消えており、5 分ごとに失敗し続けていた。
  'dailyWithdrawalPolicyTrigger',
  'setupScheduledTriggers',
  'checkScheduledJobHealth',
];

// 2026-09-27: 本番で動く定期ジョブと、その設定・死活確認は gas/admin/jobs.gs へ分ける。
// dryrun.gs は「診断 / dryRun / backfill」の置き場で、本番のトリガーが叩く関数を
// そこに置くと役割を誤解する（消してよいものに見える）。実際、トリガーのハンドラが
// pruning で生成物から消えていたことに長期間気づけなかった。
export const ADMIN_SCHEDULED_JOB_FUNCTIONS = [
  // 時間主導トリガーが叩くハンドラ
  'dailyWithdrawalPolicyTrigger',
  'processPendingThumbnails',
  'refreshSnapshotsJob',
  // トリガーを作り直す設定関数（editor から手動で 1 回実行）
  'setupScheduledTriggers',
  'setupPendingThumbnailsTrigger',
  // 死活確認（editor から引数なしで実行）
  'checkScheduledJobHealth',
];

// 2026-09-28: 本番データを書き換える保守ツールは gas/admin/maintenance.gs へ分ける。
// dryrun.gs という名前は「試すだけ」に見えるが、deleteTestData_APPLY のような
// 破壊的なツールが同居していた。ファイル名が役割を偽るのは、
// トリガーハンドラが dryrun.gs に居たのと同じ形の危うさ。
//
// preview（_LOG）と apply（_APPLY）の対は、同じ機能なので分けずに同居させる。
// 片方を別ファイルに置くと、実行前に確認するはずの preview を探しに行かなくなる。
export const ADMIN_MAINTENANCE_TOOL_FUNCTIONS = [
  // サムネイル backfill（引数なし実行で実際に生成・保存する）
  'regenerateAllThumbnails',
  // フリガナ backfill（無印は dryRun 既定 true、_APPLY が実書き込み）
  'backfillKanaToFullwidth',
  'backfillKanaToFullwidth_APPLY',
  // スキーマ初期化フラグの救済（ScriptProperties を書き換える）
  'forceMarkSchemaInitializedToCurrent',
  // 2026-10-19 docs/307 S18: スキーマ整備を本番 DB のコピーで流し、全セルを前後で突き合わせる
  'rehearseSchemaMigrationOnCopy_APPLY',
  // 会員系削除の cascade アーカイブ — 一覧と復元
  'listArchiveBatches_LOG',
  'restoreLastArchiveBatch_APPLY',
  'diagnoseMemberDeleteDebt_LOG',
  // テストデータ（★＋@example.invalid）の物理削除（確認 → 実行）
  'previewTestDataPurge_LOG',
  'executeTestDataPurge_APPLY',
  // 先頭の 0 が消えた電話番号を戻す（確認 → 実行）
  'previewPhoneZeroRepair_LOG',
  'executePhoneZeroRepair_APPLY',
  // 2026-11-03: テスト研修の物理削除（docs/319 §7・確認 → 実行）と、既存のデモ研修の一度きりの削除（消し終えたら撤去）
  'previewTrainingTestDataPurge_LOG',
  'executeTrainingTestDataPurge_APPLY',
  // 2026-11-12: 読み込みの遅さの内訳を計る一度きりのツール（docs/325 手順 0・計り終えたら撤去）
  'profileLoadCost_LOG',
  'profileStoreWriteCost_APPLY',
  'probeDriveModifiedLag_APPLY',
  'profileDoGetCost_LOG',
  // 2026-11-15 docs/334 §9: Drive の整理（確認 → 実行 → 戻し・試し）
  'previewDriveReorg_LOG',
  'executeDriveReorg_APPLY',
  'restoreDriveReorg_APPLY',
  'rehearseDriveReorgRoundTrip_APPLY',
  'setupStagingStores_APPLY',
  'seedStagingTestData_APPLY',
  // 2026-12-21 TRD §3.2.1: 完成品の強制的な作り直し
  'rebuildAllSnapshots_APPLY',
];

// gas/admin/dryrun.gs に分離する（editor で見つけやすくするため）。
// doGet / processApiRequest と、jobs.gs / maintenance.gs へ回すものを除いた残り。
// 残るのは dryRun E2E（作って自分で消す）と、読み取り専用の診断だけ。
export const ADMIN_OPERATOR_TOOL_FUNCTIONS = ADMIN_TOP_LEVEL_FUNCTIONS.filter(
  (name) => name !== 'doGet'
    && name !== 'processApiRequest'
    && ADMIN_SCHEDULED_JOB_FUNCTIONS.indexOf(name) === -1
    && ADMIN_MAINTENANCE_TOOL_FUNCTIONS.indexOf(name) === -1,
);

// 以前は build-admin-gas.mjs と audit-admin-boundary.mjs に同一配列が二重管理されていた。
export const ADMIN_FORBIDDEN_TOP_LEVEL_FUNCTIONS = [
  'rebuildDatabaseSchema',
  'cleanupDatabaseSheets',
  'buildDefinedScopeOnly',
  'getDbInfo',
  'seedDemoData',
  'addDeleteLogSheet',
];

// ここを正本とし、build と audit の双方が import する。新 action 追加/削除はこの 1 箇所のみ更新する。
export const PUBLIC_ALLOWED_ACTIONS_LIST = [
  'submitMemberApplication',
  'getPublicTrainings',
  'getFileThumbnail',
  'getPublicPortalSettings',
  'applyTrainingExternal',
  'cancelTrainingExternal',
  'sendPublicOtp',
  'verifyPublicOtp',
  'verifyMemberIdentityForPublic',
  'submitPublicChangeRequest',
  'checkPublicStaffMatch',
  'refreshPublicBoot', // 2026-11-29 docs/332 §14: 埋め込みで描いた後の取り直し（読み取りのみ）
  'getPublicTrainingThumbnails', // 2026-11-29 docs/338 J4: 研修一覧のサムネイルのまとめ取り（読み取りのみ）
  'getOperationResult', // 2026-12-19 データ・IF §15: 操作ID で結果を照会（読み取りのみ）
];

export const MEMBER_ALLOWED_ACTIONS_LIST = [
  'memberLogin',
  'requestPasswordReset',
  'completePasswordReset',
  'getMemberPortalData',
  'updateMemberSelf',
  'changePassword',
  'applyTraining',
  'cancelTraining',
  'withdrawSelf',
  'cancelWithdrawalSelf',
  // v295: 役員自己サービス（役員のみ — サーバー側で isActiveOfficer_ を追加検証）
  'getMyOfficerStatus',
  'saveMyBankAccount',
  // v296: 請求（役員のみ）
  'getMyClaims',
  'submitClaim',
  'deleteMyClaim',
  'uploadClaimAttachment',
  'removeClaimAttachment',
  // v331: 請求フォームの選択肢（読み取り専用、会員公開でも安全）
  'getOfficerMasterData',
  // v344: 案内PDFサムネイル Drive proxy
  'getFileThumbnail',
  'getOperationResult', // 2026-12-19 データ・IF §15: 操作ID で結果を照会（読み取りのみ）
];

// 管理者ログイン専用アクション（Session.getActiveUser() で自己完結認証・事前 session 検証不要）
export const ADMIN_LOGIN_ACTIONS_LIST = [
  'checkAdminBySession',
  'refreshAdminBoot',
];

export const ADMIN_ALLOWED_ACTIONS_LIST = [
  'getDbInfo',
  'getSystemSettings',
  'checkSystemSettingsPatch',
  'updateSystemSettings',
  'saveScreenTextTemplate',
  'deleteScreenTextTemplate',
  'getAdminPermissionData',
  'saveAdminPermission',
  'deleteAdminPermission',
  // docs/246 Phase 2-A: ロール CRUD
  'listRoles',
  'saveRole',
  'deleteRole',
  'duplicateRole',
  'getAdminDashboardData',
  'getAdminInitData',
  'updateMember',
  // v376.55/56: 会員認証アカウント一覧（read）+ パスワードリセット + 新規発行
  'getMemberAuthAccounts',
  'adminResetMemberPassword',
  // v376.78: ログインロックの解除（パスワードは変えない・SOW U-26）
  'adminUnlockMemberAccount',
  'adminIssueMemberCredential',
  'withdrawMember',
  'scheduleWithdrawMember',
  'cancelScheduledWithdraw',
  'removeStaffFromOffice',
  'updateStaff',
  'getAdminPersonList',
  'updatePersonsBatch',
  'convertMemberType',
  'getMemberConversionResult',
  'getOperationResult', // 2026-12-19 データ・IF §15: 操作ID で結果を照会（読み取りのみ）
  'getAnnualFeeAdminData',
  'saveAnnualFeeRecord',
  'saveAnnualFeeRecordsBatch',
  'saveTraining',
  // v376.7: 研修 soft delete / restore
  'softDeleteTraining',
  'restoreTraining',
  'uploadTrainingFile',
  'setupTrainingFileFolder',
  // 2026-11-29 docs/337: 公式LINE投稿の添付の保存先を公開用の共有ドライブの標準の場所に設定する
  'setupLinePostAssetsFolder',
  'getTrainingManagementData',
  'getTrainingApplicants',
  'sendTrainingReminder',
  'getAdminEmailAliases',
  'sendTrainingMail',
  'generateTrainingEmail',
  'getMembersForBulkMail',
  'sendBulkMemberMail',
  'getEmailSendLog',
  'getCredentialEmailTemplates',
  'saveCredentialEmailTemplate',
  'deleteCredentialEmailTemplate',
  'listMailTemplates',
  'saveMailTemplate',
  'deleteMailTemplate',
  // v376.68: 汎用データエクスポート（CSV）
  'listExportableTables',
  'exportTableCsv',
  // v376.65（案C Phase 1）: 規程・重要事項マスタ CRUD
  'listRegulations',
  'saveRegulation',
  // v376.86: 設定画面の一括保存（往復を 1 回にまとめる）
  'saveRegulationsBatch',
  'deleteRegulation',
  'getBulkMailTemplates',
  'saveBulkMailTemplate',
  'deleteBulkMailTemplate',
  'searchMembersForDelete',
  'previewDeleteMember',
  'executeDeleteMember',
  'getDeleteLogs',
  'repairDuplicateStaffRecords',
  'repairTrainingApplicationApplicantIds',
  'repairMemberCareManagerDuplicates',
  'fetchAllData',
  'getMailingListTargets',
  'generateMailingListExcel',
  'getAdminChangeRequests',
  'approveAdminChangeRequest',
  'rejectAdminChangeRequest',
  // v296: 請求管理
  'getClaims',
  'approveClaim',
  'rejectClaim',
  'adminDeleteClaim',
  // v295: 役員管理マスタ
  'getOfficerMasterData',
  'saveOrganization',
  'deleteOrganization',
  'saveOfficerRole',
  'deleteOfficerRole',
  'savePaymentType',
  'deletePaymentType',
  'saveWorkCategory',
  'deleteWorkCategory',
  'backupMigrationTargets',
  // v295: 役員割当て管理
  'getOfficerManagementData',
  'assignOfficer',
  'resignOfficer',
  'updateOfficerLinkage',
  'updateOfficerRecord',
  // v295: 振込口座管理
  'getAdminBankAccount',
  'saveAdminBankAccount',
  'deleteAdminBankAccount',
  // v295: 支払い履歴管理
  'getPaymentHistory',
  'savePayment',
  'deletePayment',
  // v309: 共有メモ（申し送りホワイトボード）
  'getSharedMemo',
  'saveSharedMemo',
  // v372: 名簿出力 Visual Template Designer
  'getRosterFieldDictionary',
  'getRosterDesignerData',
  'loadRosterTemplatesV2',
  'saveRosterTemplateV2',
  'deleteRosterTemplateV2',
  'duplicateRosterTemplateV2',
  // v374.1: 公式LINE投稿依頼
  'listLinePostRequests',
  'getLinePostRequest',
  'saveLinePostRequest',
  'uploadLinePostAttachment',
  'transitionLinePostRequest',
  'deleteLinePostRequest',
  // v344: 案内PDFサムネイル Drive proxy
  'getFileThumbnail',
  // v350: 失敗時の手動サムネイル再生成
  'regenerateThumbnailForTraining',
  // v360: 研修名簿・出欠・受講履歴・一括メール明細
  'getTrainingRosterDetail',
  'saveAttendance',
  'saveAttendanceBatch',
  'addRosterEntry',
  'addGuestRosterEntry',
  'cancelRosterEntry',
  'updateRosterEntry',
  'getTrainingStats',
];

// マーカー自体は残す（再 build で再注入可能）。
export function injectMarkerBlock(source, startMarker, endMarker, serialized, label) {
  const startIdx = source.indexOf(startMarker);
  const endIdx = source.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1) {
    throw new Error(`${label || 'build inject'} placeholders が見つかりません（gas-src/*.gs の構造変更を確認）`);
  }
  const before = source.slice(0, startIdx + startMarker.length);
  const after = source.slice(endIdx);
  return `${before}\n${serialized}\n${after}`;
}

export function injectMenuRegistryPlaceholders(source, serialized) {
  return injectMarkerBlock(
    source,
    '// __MENU_REGISTRY_BUILD_INJECT_START__',
    '// __MENU_REGISTRY_BUILD_INJECT_END__',
    serialized,
    'MENU_REGISTRY',
  );
}

// v376.46: 会計年度ステータス判定 computeMemberFiscalStatus を単一情報源から注入。
export function injectMemberFiscalStatusPlaceholders(source, serialized) {
  return injectMarkerBlock(
    source,
    '// __MEMBER_FISCAL_STATUS_BUILD_INJECT_START__',
    '// __MEMBER_FISCAL_STATUS_BUILD_INJECT_END__',
    serialized,
    'MEMBER_FISCAL_STATUS',
  );
}

// 研修の日付表記（src/shared/trainingDate.mjs の formatTrainingDateJa）を formatTrainingDateJa_ として注入する
export function injectTrainingDatePlaceholders(source, serialized) {
  return injectMarkerBlock(
    source,
    '// __TRAINING_DATE_BUILD_INJECT_START__',
    '// __TRAINING_DATE_BUILD_INJECT_END__',
    serialized,
    'TRAINING_DATE',
  );
}

// 研修の登録と受付期間のルール（src/shared/trainingRules.mjs・2026-11-02・BR-22）
export function injectTrainingRulesPlaceholders(source, serialized) {
  return injectMarkerBlock(
    source,
    '// __TRAINING_RULES_BUILD_INJECT_START__',
    '// __TRAINING_RULES_BUILD_INJECT_END__',
    serialized,
    'TRAINING_RULES',
  );
}

export function injectMemberTypesPlaceholders(source, serialized) {
  return injectMarkerBlock(
    source,
    '// __MEMBER_TYPES_BUILD_INJECT_START__',
    '// __MEMBER_TYPES_BUILD_INJECT_END__',
    serialized,
    'MEMBER_TYPES',
  );
}

// Drive の URL からファイル ID を取り出す処理（src/shared/driveFile.mjs・2026-11-29・docs/337 §3.5）
export function injectDriveFilePlaceholders(source, serialized) {
  return injectMarkerBlock(
    source,
    '// __DRIVE_FILE_BUILD_INJECT_START__',
    '// __DRIVE_FILE_BUILD_INJECT_END__',
    serialized,
    'DRIVE_FILE',
  );
}

export function replaceObjectLiteral(source, name, replacement) {
  const pattern = new RegExp(`var ${name} = \\{[\\s\\S]*?\\n\\};`);
  if (!pattern.test(source)) {
    throw new Error(`Could not find ${name} object literal in Code.gs`);
  }
  return source.replace(pattern, `var ${name} = ${replacement};`);
}

export function findBlockEnd(source, openBraceIndex) {
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let i = openBraceIndex; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];

    if (lineComment) {
      if (ch === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === '*' && next === '/') {
        blockComment = false;
        i += 1;
      }
      continue;
    }
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        quote = '';
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      lineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      blockComment = true;
      i += 1;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  throw new Error('Could not find block end');
}

export function collectFunctionDeclarations(source) {
  const declarations = [];
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];

    if (lineComment) {
      if (ch === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === '*' && next === '/') {
        blockComment = false;
        i += 1;
      }
      continue;
    }
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        quote = '';
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      lineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      blockComment = true;
      i += 1;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }

    if (depth === 0 && source.startsWith('function ', i)) {
      const header = source.slice(i).match(/^function\s+([A-Za-z0-9_]+)\s*\(/);
      if (!header) continue;
      const name = header[1];
      const start = i;
      const openBraceIndex = source.indexOf('{', i + header[0].length);
      if (openBraceIndex === -1) throw new Error(`Could not find function body for ${name}`);
      const end = findBlockEnd(source, openBraceIndex);
      const afterEnd = source[end] === '\r' && source[end + 1] === '\n'
        ? end + 2
        : source[end] === '\n'
        ? end + 1
        : end;
      declarations.push({ name, start, end: afterEnd, body: source.slice(openBraceIndex + 1, end - 1) });
      i = afterEnd - 1;
      continue;
    }

    if (ch === '{') depth += 1;
    if (ch === '}') depth -= 1;
  }
  return declarations;
}

export function collectTopLevelStatements(source, declarations) {
  const declarationRanges = declarations.map((decl) => [decl.start, decl.end]);
  const statements = [];
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  let statementStart = 0;

  function declarationRangeAt(index) {
    return declarationRanges.find(([start, end]) => index >= start && index < end);
  }

  for (let i = 0; i < source.length; i += 1) {
    const range = declarationRangeAt(i);
    if (range) {
      if (statementStart < range[0] && source.slice(statementStart, range[0]).trim()) {
        statements.push({ start: statementStart, end: range[0], text: source.slice(statementStart, range[0]) });
      }
      statementStart = range[1];
      i = range[1] - 1;
      continue;
    }

    const ch = source[i];
    const next = source[i + 1];

    if (lineComment) {
      if (ch === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === '*' && next === '/') {
        blockComment = false;
        i += 1;
      }
      continue;
    }
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        quote = '';
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      lineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      blockComment = true;
      i += 1;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }

    if (ch === '{' || ch === '[' || ch === '(') depth += 1;
    if (ch === '}' || ch === ']' || ch === ')') depth -= 1;
    if (depth === 0 && ch === ';') {
      const end = source[i + 1] === '\r' && source[i + 2] === '\n'
        ? i + 3
        : source[i + 1] === '\n'
        ? i + 2
        : i + 1;
      const text = source.slice(statementStart, end);
      if (text.trim()) statements.push({ start: statementStart, end, text });
      statementStart = end;
    }
  }
  if (statementStart < source.length && source.slice(statementStart).trim()) {
    statements.push({ start: statementStart, end: source.length, text: source.slice(statementStart) });
  }
  return statements;
}

export function collectReachableFunctions(source, seedNames) {
  const declarations = collectFunctionDeclarations(source);
  const declarationByName = new Map(declarations.map((decl) => [decl.name, decl]));
  const declaredNames = new Set(declarationByName.keys());
  const reachable = new Set(seedNames.filter((name) => declaredNames.has(name)));
  const queue = [...reachable];
  // 2026-09-27: この解析は build-admin-gas.mjs / build-member-gas.mjs にも複製されており、
  // 「Keep the three in step」と申し送られていたが実際には揃っていなかった
  // （公開ビルドだけ v292/v296 の修正が入っていなかった）。本ファイルへ一本化した。
  //
  // 値として渡される関数（rows.map(recordFromRow_) など）も本物の参照である。
  // 呼び出し構文だけを数えると、そうした helper が全 split から消え、
  // v376.42〜v376.61 の本番で listMailTemplates が動かなくなった。
  const callPattern = /\b([A-Za-z0-9_]+)\s*\(/g;
  const referencePattern = /(^|[^.\w$])([A-Za-z0-9_]+)\b(?!\s*\()/g;

  while (queue.length) {
    const name = queue.shift();
    const declaration = declarationByName.get(name);
    if (!declaration) continue;
    const bodyForCalls = maskCommentsAndStrings(declaration.body);
    const visit = (callee) => {
      if (declaredNames.has(callee) && !reachable.has(callee)) {
        reachable.add(callee);
        queue.push(callee);
      }
    };
    callPattern.lastIndex = 0;
    let match;
    while ((match = callPattern.exec(bodyForCalls)) !== null) visit(match[1]);
    referencePattern.lastIndex = 0;
    let reference;
    while ((reference = referencePattern.exec(bodyForCalls)) !== null) visit(reference[2]);
  }
  return { declarations, reachable };
}

export function maskCommentsAndStrings(source) {
  let result = '';
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];

    if (lineComment) {
      if (ch === '\n') {
        lineComment = false;
        result += '\n';
      } else {
        result += ' ';
      }
      continue;
    }
    if (blockComment) {
      if (ch === '*' && next === '/') {
        blockComment = false;
        result += '  ';
        i += 1;
      } else {
        result += ch === '\n' ? '\n' : ' ';
      }
      continue;
    }
    if (quote) {
      if (escaped) {
        escaped = false;
        result += ' ';
      } else if (ch === '\\') {
        escaped = true;
        result += ' ';
      } else if (ch === quote) {
        quote = '';
        result += ' ';
      } else {
        result += ch === '\n' ? '\n' : ' ';
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      lineComment = true;
      result += '  ';
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      blockComment = true;
      result += '  ';
      i += 1;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch;
      result += ' ';
      continue;
    }
    result += ch;
  }
  return result;
}

export function pruneUnreachableFunctionDeclarations(source, seedNames, label) {
  const { declarations, reachable } = collectReachableFunctions(source, seedNames);
  const removable = declarations.filter((decl) => !reachable.has(decl.name));
  const removableNames = new Set(removable.map((decl) => decl.name));
  // 文字列リテラルを除去してからマッチ:
  // - 'getDbInfo' のような文字列キーへの誤マッチを防ぐ（v292 修正）
  // - = someFunc_ のような値参照も正しく検出する（v296 修正）
  const removableTopLevelStatements = collectTopLevelStatements(source, declarations).filter((statement) => {
    // 2026-10-13: コメントも除く。以前は配列の中のコメントに除去対象の関数名が書かれていると
    // （例: 入力規則定義 のコメント「isKnownMasterCode_ 側で行い」）、配列ごと消えていた。
    // 公開 split で 入力規則定義 が消え、applyDataValidationRules_ が ReferenceError になっていた
    // （test:gas-integrity で検出）。文字列を先に潰すので、文字列中の // は誤って拾わない。
    const stripped = statement.text.replace(/'[^']*'/g, "''").replace(/"[^"]*"/g, '""').replace(/`[^`]*`/g, '``')
      .replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
    return [...removableNames].some((name) => new RegExp(`\\b${name}\\b`).test(stripped));
  });
  const rangesToRemove = [
    ...removable.map((decl) => ({ start: decl.start, end: decl.end })),
    ...removableTopLevelStatements.map((statement) => ({ start: statement.start, end: statement.end })),
  ].sort((a, b) => a.start - b.start);
  let result = '';
  let cursor = 0;

  for (const range of rangesToRemove) {
    if (range.start < cursor) continue;
    result += source.slice(cursor, range.start);
    cursor = range.end;
  }
  result += source.slice(cursor);
  console.log(`[${label}] Pruned ${removable.length} unreachable function declarations and ${removableTopLevelStatements.length} dependent top-level statements`);
  return result;
}

export function removeTopLevelFunctionDeclarations(source, namesToRemove, label) {
  const declarations = collectFunctionDeclarations(source);
  const removeNames = new Set(namesToRemove);
  const rangesToRemove = declarations
    .filter((decl) => removeNames.has(decl.name))
    .map((decl) => ({ start: decl.start, end: decl.end, name: decl.name }))
    .sort((a, b) => a.start - b.start);

  let result = '';
  let cursor = 0;
  const removed = [];
  for (const range of rangesToRemove) {
    if (range.start < cursor) continue;
    result += source.slice(cursor, range.start);
    cursor = range.end;
    removed.push(range.name);
  }
  result += source.slice(cursor);
  if (removed.length) {
    console.log(`[${label}] Removed top-level functions: ${removed.join(', ')}`);
  }
  return result;
}

export function assertAllowedTopLevelFunctions(source, allowedNames, label) {
  const allowed = new Set(allowedNames);
  const publicTopLevel = collectFunctionDeclarations(source)
    .map((decl) => decl.name)
    .filter((name) => !name.endsWith('_'));
  const disallowed = publicTopLevel.filter((name) => !allowed.has(name));
  if (disallowed.length) {
    throw new Error(`[${label}] Disallowed public top-level functions: ${disallowed.join(', ')}`);
  }
  console.log(`[${label}] Public top-level functions: ${publicTopLevel.join(', ')}`);
}

export function removeDisallowedActionHandlers(source, allowedActions) {
  const allowed = new Set(allowedActions);
  const actionPattern = /[ \t]*if \(action === '([^']+)'\) \{/g;
  let result = '';
  let cursor = 0;
  let match;

  while ((match = actionPattern.exec(source)) !== null) {
    const action = match[1];
    const blockStart = match.index;
    const openBraceIndex = actionPattern.lastIndex - 1;
    const blockEnd = findBlockEnd(source, openBraceIndex);
    const afterBlock = source[blockEnd] === '\r' && source[blockEnd + 1] === '\n'
      ? blockEnd + 2
      : source[blockEnd] === '\n'
      ? blockEnd + 1
      : blockEnd;

    if (allowed.has(action)) {
      result += source.slice(cursor, afterBlock);
    } else {
      result += source.slice(cursor, blockStart);
    }
    cursor = afterBlock;
    actionPattern.lastIndex = afterBlock;
  }
  return result + source.slice(cursor);
}

export function removeIfBlock(source, conditionText) {
  const marker = `if (${conditionText}) {`;
  const start = source.indexOf(marker);
  if (start === -1) return source;
  const openBraceIndex = start + marker.length - 1;
  const end = findBlockEnd(source, openBraceIndex);
  const afterEnd = source[end] === '\r' && source[end + 1] === '\n'
    ? end + 2
    : source[end] === '\n'
    ? end + 1
    : end;
  return source.slice(0, start) + source.slice(afterEnd);
}

export function replaceScriptRoutesWithPublicOnly(source) {
  // routeIdMember 宣言〜最後の SCRIPT_ID_ROUTES 代入までを public-only 版に置換する。
  const pattern = /var routeIdMember = [\s\S]*?SCRIPT_ID_ROUTES\[routeIdPublic\] = \{[^}]*\};/;
  const replacement = [
    "var routeIdPublic = '11YRlyWVgWRFw5_zByfLnA_vUlZzLeBSgiaanQCvZZoHMAfay8yK7RdkL';",
    '  try {',
    '    var routeProps = PropertiesService.getScriptProperties();',
    "    routeIdPublic = routeProps.getProperty('SCRIPT_ID_PUBLIC') || routeIdPublic;",
    '  } catch (routeErr) {}',
    '  var SCRIPT_ID_ROUTES = {};',
    "  SCRIPT_ID_ROUTES[routeIdPublic] = { file: 'index_public', title: '研修・入会申込ポータル｜枚方市ケアマネ協議会', favicon: 'public' };",
  ].join('\n');
  if (!pattern.test(source)) {
    throw new Error('Could not find SCRIPT_ID_ROUTES dynamic block in Code.gs');
  }
  return source.replace(pattern, replacement);
}

// ── 生成物の鮮度（2026-10-02 新設）────────────────────────────────────────────
// gas-src を編集したまま build を忘れて push する事故を防ぐ。
// 2026-10-02 に実際に踏んだ: gas-src を編集した状態で prerelease が exit 0 で通り、
// backend/Code.gs 等は古いままだった。既存の test:gas-artifact-refs は
// 「生成物の内部で参照が解決するか」を見ており、入力とのずれは誰も見ていない。
//
// 方式: ビルドの入力をハッシュし、生成物の先頭に 1 行刻む。
// test:gas-build-sync が入力を再ハッシュして突き合わせる。

export const BUILD_FINGERPRINT_PREFIX = '// BUILD_INPUT_SHA256: ';

const FINGERPRINT_ESCAPED = BUILD_FINGERPRINT_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 入力文字列の配列から指紋を作る（順序も内容の一部として扱う） */
export function buildInputFingerprint(createHash, inputs) {
  const h = createHash('sha256');
  for (const value of inputs) {
    h.update(String(value ?? ''));
    h.update('-- --'); // 連結の境界を混ぜない
  }
  return h.digest('hex');
}

/** 既存の指紋行を落とす。member/admin は backend/Code.gs を入力にするため混入する */
export function stripBuildFingerprint(code) {
  return String(code).replace(new RegExp('^' + FINGERPRINT_ESCAPED + '[0-9a-f]{64}\\r?\\n', 'gm'), '');
}

/** 生成物の先頭に指紋を刻む */
export function stampBuildFingerprint(code, fingerprint) {
  return BUILD_FINGERPRINT_PREFIX + fingerprint + '\n' + stripBuildFingerprint(code);
}

/** 生成物から指紋を読む。無ければ null */
export function readBuildFingerprint(code) {
  const m = String(code).match(new RegExp('^' + FINGERPRINT_ESCAPED + '([0-9a-f]{64})', 'm'));
  return m ? m[1] : null;
}
