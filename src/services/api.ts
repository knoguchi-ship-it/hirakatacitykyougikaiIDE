import { Member, Training, AdminPermissionLevel, AdminPersonRow, ConvertMemberTypePayload, ConvertMemberTypeResult, SystemSettings, SharedMemo, SharedMemoSaveResult } from '../types';
import {
  TrainingApplicantRow,
  BulkMailRecipient,
  EmailSendLog,
  MailingListFilterType,
  MailingListExcelResult,
  MailingListTargetsResult,
  // v360
  TrainingRosterRow,
  TrainingStats,
  AttendanceStatus,
  // v374.1: 公式LINE投稿依頼
  LinePostRequest,
  LinePostStatus,
  LinePostTargetType,
  LinePostAttachmentKind,
  LinePostAttachmentUploadResult,
} from '../shared/types';
import { EMAIL_PATTERN, PHONE_PATTERN, CARE_MANAGER_NO_PATTERN } from '../shared/validators';
import { callGcpApi, withPreviewRole } from '../shared/api-base';
import { GasTransportError, convertWithOutcomeCheck } from '../shared/memberConversionOutcome';
import { createOperationIdKeeper, createOperationIdsByAction, submitWithOutcomeCheck, type OperationLookup } from '../shared/operationOutcome';
import { setMasterOptions } from '../shared/masterOptions';
import { beginApiAction } from '../shared/dataGeneration';
import type { LinePostNotification } from '../shared/linePostNotice';
import { AdminDashboardData, AdminPermissionData, AnnualFeeAdminData, AnnualFeeAdminRecord, RoleDefinition, MenuRegistryEntry } from '../types';

/** 管理の初期データ（docs/330 §3）。pendingChangeRequestCount は変更申請の権限があるときだけ数、それ以外・数えられないときは null */
export interface AdminInitData {
  dashboard: AdminDashboardData;
  settings: SystemSettings;
  pendingChangeRequestCount?: number | null;
}

export interface TrainingMailPayload {
  trainingId: string;
  targetApplyIds: string[];
  from: string;
  subject: string;
  body: string;
  commonAttachBase64?: string;
  commonAttachFilename?: string;
  commonAttachMime?: string;
}

/** 研修メール送信の結果。sent は実際に送った件数（抑止・失敗は含まない） */
export interface TrainingMailResult extends MailSendProgress {
  sent: number;
  suppressed?: number;        // 配信停止・カテゴリ無効で送らなかった件数
  suppressedReason?: string;  // 抑止の理由コード（category_disabled 等）
  notFound?: number;          // 選んだが見つからなかった申込の件数
  errors: string[];
}

/**
 * メールの送信の進み具合（2026-12-20・データ・IF §15.10・docs/340 §13.3）。
 * status: DONE（全部に送った・送れなかったものは errors）／PARTIAL（時間の上限で残りを送っていない）／
 * SENDING（前の送信の途中で結果が分からなくなった。誰に届いたか分からないので、同じ内容を送り直さない）。
 * retryKeys は「送れなかった宛先だけを選ぶ」で選び直すキー（研修は申込ID・一括は宛先キー）
 */
export interface MailSendProgress {
  unsent?: number;
  unsentNames?: string[];
  retryKeys?: string[];
  status?: 'DONE' | 'PARTIAL' | 'SENDING' | string;
  operationId?: string;
  alreadyApplied?: boolean;
  resultRecordFailed?: boolean;
  recovered?: boolean;
}

/** 照会（getOperationResult）で戻った送信の記録（件数だけ）を、画面が読む結果の形にする */
function mailResultFromRecord(record: Record<string, unknown>): MailSendProgress & { sent: number; suppressed: number; notFound: number; errors: string[]; total: number; excluded: number } {
  return {
    sent: Number(record.sent || 0),
    suppressed: Number(record.suppressed || 0),
    notFound: Number(record.notFound || 0),
    total: Number(record.total || 0),
    excluded: Number(record.excluded || 0),
    errors: [],
    unsent: Number(record.unsent || 0),
    unsentNames: [],
    retryKeys: [],
    status: String(record.status || ''),
    alreadyApplied: true,
    recovered: true,
  };
}

/** 一括メール送信の結果（データ・IF §15.10。logId は操作ID と同じ） */
export interface BulkMailSendResult extends MailSendProgress {
  sent: number;
  total: number;
  errors: string[];
  autoAttachMissed: string[];
  logId: string;
  deliveryMode?: string;
  suppressedCount?: number;
  excludedCount?: number;
}

export interface MemberLoginResult {
  authMethod: 'PASSWORD';
  loginId: string;
  memberId: string;
  staffId?: string;
  roleCode: string;
  canAccessAdminPage: boolean;
  sessionToken: string;
  authenticatedAt: string;
}

export interface AdminLoginResult {
  authMethod: 'GOOGLE';
  loginId: string;
  memberId: string;
  staffId?: string;
  roleCode: string;
  canAccessAdminPage: boolean;
  adminPermissionLevel?: AdminPermissionLevel;
  // docs/246 Phase 1-B 以降: ロール解決後の RBAC 情報（後方互換のため optional）
  roleId?: string;
  roleName?: string;
  isMaster?: boolean;
  allowedMenus?: string[];
  trainingEditScope?: 'ALL' | 'OWN';
  displayName?: string;
  /** 本人の名前だけ（画面表示用）。displayName は「名前（権限）」で記録・通知用。 */
  personName?: string;
  authenticatedAt: string;
}

/** refreshAdminBoot の応答（データ・IF §5.6） */
export interface AdminBootRefreshResult {
  auth: AdminLoginResult & { masters?: unknown };
  init: AdminInitData | null;
  initVersion: string | null;
  initUnchanged: boolean;
}

export interface AdminEmailAliasesResult {
  aliases: string[];
  warning?: string;
}

export interface MemberPortalLookup {
  loginId?: string;
  memberId?: string;
}

// GAS環境で提供される google.script.run の型定義（簡易版）
declare const google: {
  script: {
    run: {
      withSuccessHandler(callback: (result: any) => void): any;
      withFailureHandler(callback: (error: Error) => void): any;
      [functionName: string]: any;
    };
  };
};

export interface ApiClient {
  setMemberSessionToken(token: string | null): void;
  fetchAllData(): Promise<{ members: Member[], trainings: Training[] }>;
  getMemberPortalData(lookup: MemberPortalLookup): Promise<{ members: Member[], trainings: Training[], resolvedMemberId?: string, resolvedStaffId?: string }>;
  getAdminDashboardData(): Promise<AdminDashboardData>;
  getAdminInitData(): Promise<AdminInitData>;
  getTrainingManagementData(): Promise<Training[]>;
  updateMember(member: Member): Promise<{ updated: boolean; memberId: string; auditLogFailed?: boolean } & RecordedWriteOutput>;
  updateMemberSelf(member: Member, loginId: string): Promise<void>;
  changePassword(loginId: string, currentPassword: string, newPassword: string): Promise<void>;
  getMemberAuthAccounts(memberId: string): Promise<Array<{ issued: boolean; authId: string; loginId: string; method: string; active: boolean; locked: boolean; unit: 'MEMBER' | 'STAFF'; memberId: string; staffId: string; personName: string }>>;
  adminResetMemberPassword(authId: string): Promise<{ loginId: string; newPassword: string; resetAt: string }>;
  // v376.78: ログインロックの解除（パスワードは変えない）
  adminUnlockMemberAccount(authId: string): Promise<{ authId: string; loginId: string; wasLocked: boolean; failedCountBefore: number; unlockedAt: string }>;
  adminIssueMemberCredential(memberId: string, staffId?: string): Promise<{ authId: string; loginId: string; newPassword: string; issuedAt: string; personName: string }>;
  requestPasswordReset(loginId: string, email: string): Promise<{ message: string; expiresInMinutes: number }>;
  completePasswordReset(loginId: string, code: string, newPassword: string): Promise<{ message: string; updatedAt: string }>;
  getSystemSettings(): Promise<SystemSettings>;
  updateSystemSettings(settings: Partial<SystemSettings>): Promise<SystemSettings>;
  getAnnualFeeAdminData(year?: number): Promise<AnnualFeeAdminData>;
  saveAnnualFeeRecord(record: {
    id?: string;
    memberId: string;
    year: number;
    status: 'PAID' | 'UNPAID';
    confirmedDate?: string;
    note?: string;
  }): Promise<AnnualFeeAdminRecord & RecordedWriteOutput>;
  saveAnnualFeeRecordsBatch(records: Array<{
    id?: string;
    memberId: string;
    year: number;
    status: 'PAID' | 'UNPAID' | 'WITHDRAW';
    confirmedDate?: string;
    note?: string;
  }>): Promise<AnnualFeeBatchResult>;
  memberLogin(loginId: string, password: string): Promise<MemberLoginResult>;
  checkAdminBySession(): Promise<AdminLoginResult>;
  refreshAdminBoot(knownInitVersion: string, renderedMs?: number): Promise<AdminBootRefreshResult>;
  getAdminPermissionData(): Promise<AdminPermissionData>;
  saveAdminPermission(payload: {
    id?: string;
    googleEmail: string;
    linkedAuthId: string;
    permissionLevel: AdminPermissionLevel;
    roleId?: string; // docs/246 Phase 2-A: 新 RBAC ロールID（後方互換）
    enabled: boolean;
  } & RecordedWriteInput): Promise<{ saved: boolean; id: string } & RecordedWriteOutput>;
  deleteAdminPermission(id: string, operationId?: string): Promise<{ deleted: boolean; id: string } & RecordedWriteOutput>;
  // docs/246 Phase 2-A: ロール CRUD
  listRoles(): Promise<{ roles: RoleDefinition[]; menuRegistry: MenuRegistryEntry[] }>;
  saveRole(payload: {
    roleId?: string;
    roleName: string;
    description?: string;
    allowedMenus: string[];
    trainingEditScope: 'ALL' | 'OWN';
  } & RecordedWriteInput): Promise<{ saved: true; roleId: string; isNew: boolean; auditLogFailed?: boolean } & RecordedWriteOutput>;
  deleteRole(roleId: string, operationId?: string): Promise<{ deleted: true; roleId: string; auditLogFailed?: boolean } & RecordedWriteOutput>;
  duplicateRole(payload: { sourceRoleId: string; newRoleName?: string } & RecordedWriteInput): Promise<{ saved: true; roleId: string; isNew: boolean; auditLogFailed?: boolean } & RecordedWriteOutput>;
  saveTraining(training: Training): Promise<Training>;
  // v376.7: 研修 soft delete / restore
  softDeleteTraining(trainingId: string): Promise<{ trainingId: string; applicantCount: number; deleted: true; alreadyDeleted?: boolean }>;
  restoreTraining(trainingId: string): Promise<{ trainingId: string; restored: true; alreadyActive?: boolean }>;
  uploadTrainingFile(base64: string, filename: string, mimeType: string): Promise<{ url: string; driveFileId?: string; thumbnailUrl?: string; thumbnailGenerationStatus?: 'generated' | 'pending' | 'failed' | 'skipped' }>;
  // v344: 案内PDF サムネイルを GAS proxy 経由で base64 data URL として取得（hotlink 制限回避）
  // v358: 第2引数 size を渡すと高解像度版（Drive thumbnailLink を w<size> で再取得）を返す
  getFileThumbnail(fileUrl: string, size?: number): Promise<string | null>;
  // v350: 案内PDF サムネイル手動再生成（編集モーダルから 1 クリック）
  regenerateThumbnailForTraining(trainingId: string): Promise<{ trainingId: string; thumbnailUrl: string; thumbnailGenerationStatus: 'generated' | 'pending' | 'failed' | 'skipped'; reason?: string }>;
  applyTraining(request: { trainingId: string; memberId: string; staffId?: string }): Promise<{ applicationId: string; applicants: number; duplicate?: boolean }>;
  cancelTraining(request: { trainingId: string; memberId: string; staffId?: string }): Promise<{ canceled: boolean; applicants: number }>;
  getTrainingApplicants(trainingId: string): Promise<TrainingApplicantRow[]>;
  getAdminEmailAliases(): Promise<AdminEmailAliasesResult>;
  sendTrainingMail(payload: TrainingMailPayload): Promise<TrainingMailResult>;
  // ── v360: 研修名簿・出欠・受講履歴・一括メール明細 ────────────────
  getTrainingRosterDetail(trainingId: string): Promise<{ applicants: TrainingRosterRow[] }>;
  saveAttendance(payload: { applyId: string; status: AttendanceStatus }): Promise<{ ok: boolean; recordedAt?: string; error?: string }>;
  saveAttendanceBatch(entries: Array<{ applyId: string; status: AttendanceStatus }>): Promise<{ results: any[] }>;
  addRosterEntry(payload: { trainingId: string; memberId?: string; staffId?: string; memo?: string }): Promise<{ ok: boolean; applyId?: string; error?: string; capacityExceeded?: boolean; capacity?: number; applicants?: number }>;
  addGuestRosterEntry(payload: { trainingId: string; guest: { name: string; kana?: string; email?: string; phone?: string; officeName?: string }; memo?: string }): Promise<{ ok: boolean; applyId?: string; externalId?: string; error?: string; reusedExternal?: boolean; capacityExceeded?: boolean; capacity?: number; applicants?: number }>;
  cancelRosterEntry(payload: { applyId: string; reason?: string }): Promise<{ ok: boolean; error?: string }>;
  updateRosterEntry(payload: { applyId: string; adminMemo?: string }): Promise<{ ok: boolean; error?: string }>;
  getTrainingStats(trainingId: string): Promise<TrainingStats>;
  withdrawMember(memberId: string, withdrawnDate?: string, midYearWithdrawal?: boolean): Promise<{ withdrawn: boolean; memberId: string; withdrawnDate: string } & RecordedWriteOutput>;
  withdrawSelf(loginId: string, password: string, memberId: string): Promise<{ scheduled: boolean; memberId: string; withdrawnDate: string }>;
  cancelWithdrawalSelf(loginId: string, password: string, memberId: string): Promise<{ canceled: boolean; memberId: string } & RecordedWriteOutput>;
  submitMemberApplication(payload: any): Promise<any>;
  // v125: 除籍・フラット人物リスト・種別変更
  removeStaffFromOffice(memberId: string, staffId: string): Promise<{ removed: boolean; staffId: string; memberId?: string; withdrawnDate?: string } & RecordedWriteOutput>;
  getAdminPersonList(): Promise<{ persons: AdminPersonRow[] }>;
  updatePersonsBatch(records: Array<Record<string, any>>): Promise<{ updatedCount: number; auditLogFailed?: boolean } & RecordedWriteOutput>;
  convertMemberType(payload: ConvertMemberTypePayload): Promise<ConvertMemberTypeResult>;
  getMemberConversionResult(operationId: string): Promise<{ found: boolean; result?: ConvertMemberTypeResult }>;
  // v126: 予約退会・キャンセル・職員個別更新
  scheduleWithdrawMember(memberId: string): Promise<{ scheduled: boolean; memberId: string; withdrawnDate: string } & RecordedWriteOutput>;
  cancelScheduledWithdraw(memberId: string): Promise<{ cancelled: boolean; memberId: string } & RecordedWriteOutput>;
  updateStaff(payload: { staffId: string; memberId: string; lastName?: string; firstName?: string; lastKana?: string; firstKana?: string; name?: string; kana?: string; email?: string; careManagerNumber?: string; role?: string; status?: string; joinedDate?: string; withdrawnDate?: string; mailingPreference?: string }): Promise<{ updated: boolean; staffId: string; memberId: string; status?: string; role?: string } & RecordedWriteOutput>;
  // v188: AI案内メール生成（GASサーバー側でGemini APIを呼ぶ）
  generateTrainingEmail(payload: { training: Training; recipientName?: string }): Promise<{ ok: boolean; text: string }>;
  // v194: 会員一括メール送信
  getMembersForBulkMail(payload: {
    memberTypes?: string[];
    memberStatus?: string;
    staffStatus?: string;
    mailingFilter?: string;
    excludeNoEmail?: boolean;
  }): Promise<BulkMailRecipient[]>;
  sendBulkMemberMail(payload: {
    recipientKeys: string[];
    from: string;
    subject: string;
    body: string;
    commonAttachments?: Array<{ name: string; mimeType: string; base64: string }>;
    individualAttachments?: Record<string, { name: string; mimeType: string; base64: string }>;
    useAutoAttach?: boolean;
    memberTypes?: string[];
    memberStatus?: string;
    staffStatus?: string;
    mailingFilter?: string;
    excludeNoEmail?: boolean;
  }): Promise<BulkMailSendResult>;
  getEmailSendLog(): Promise<EmailSendLog[]>;
  // v207: 宛名リスト Excel 出力
  getMailingListTargets(payload: { filterType: MailingListFilterType; year?: number }): Promise<MailingListTargetsResult>;
  generateMailingListExcel(payload: { filterType: MailingListFilterType; year?: number; targetKeys?: string[] }): Promise<MailingListExcelResult>;
  // v219: 入会メール テンプレート管理
  getCredentialEmailTemplates(): Promise<import('../types').EmailTemplate[]>;
  saveCredentialEmailTemplate(payload: { id?: string; name: string; subject: string; body: string }): Promise<import('../types').EmailTemplate>;
  deleteCredentialEmailTemplate(id: string): Promise<{ deletedId: string }>;
  // v376.42: 全メール種別 テンプレート管理（汎用・カテゴリ別）
  // v376.68: 汎用データエクスポート（CSV）
  listExportableTables(): Promise<{ tables: Array<{ name: string; kind: 'TABLE' | 'MASTER'; masterOnly: boolean; exists: boolean }>; maxRows: number }>;
  exportTableCsv(tableName: string, includeDeleted: boolean): Promise<{ tableName: string; filename: string; csv: string; rowCount: number; skippedDeleted: number; truncated: boolean; maxRows: number }>;
  // v376.65: 規程・重要事項マスタ
  listRegulations(): Promise<import('../types').Regulation[]>;
  saveRegulation(payload: Partial<import('../types').Regulation> & RecordedWriteInput): Promise<{ id: string; version: number; created: boolean } & RecordedWriteOutput>;
  // v376.86: 設定画面の一括保存（追加・更新・削除・並べ替えを 1 往復で反映する）
  // 2026-12-20 docs/340 §14: 追加・削除を含むので操作ID をつけて送る（送り直しは同じ操作ID・データ・IF §15.11）
  saveRegulationsBatch(changes: Array<{ op: 'upsert' | 'delete'; item: Partial<import('../types').Regulation> }>, operationId?: string): Promise<{ applied: number; items: Array<{ id: string; op: string }> } & RecordedWriteOutput>;
  deleteRegulation(id: string, operationId?: string): Promise<{ id: string; deleted: boolean } & RecordedWriteOutput>;
  // 2026-10-25 docs/313: 公開ポータルの案内文の定型文。結果には保存後の一覧が入る（新規と削除は操作ID つき・2026-12-20 docs/340 §14）
  saveScreenTextTemplate(payload: { id?: string; purpose: import('../types').ScreenTextTemplatePurpose; name: string; body: string; sortOrder?: number } & RecordedWriteInput): Promise<{ id: string; templates: import('../types').ScreenTextTemplate[] } & RecordedWriteOutput>;
  deleteScreenTextTemplate(id: string, operationId?: string): Promise<{ id: string; deleted: boolean; templates: import('../types').ScreenTextTemplate[] } & RecordedWriteOutput>;
  listMailTemplates(category: string): Promise<{ templates: import('../types').EmailTemplate[] }>;
  saveMailTemplate(payload: { id?: string; category: string; name: string; subject: string; body: string }): Promise<import('../types').EmailTemplate>;
  deleteMailTemplate(id: string): Promise<{ deletedId: string }>;
  // v224: 一括メール テンプレート管理
  getBulkMailTemplates(): Promise<import('../types').EmailTemplate[]>;
  saveBulkMailTemplate(payload: { id?: string; name: string; subject: string; body: string }): Promise<import('../types').EmailTemplate>;
  deleteBulkMailTemplate(id: string): Promise<{ deletedId: string }>;
  // v258: 論理削除コンソール（MASTER専用）
  searchMembersForDelete(query: string): Promise<MemberDeleteSearchResult[]>;
  previewDeleteMember(targetKeys: string[]): Promise<MemberDeletePreview>;
  executeDeleteMember(targetKeys: string[], confirmText: string): Promise<MemberDeleteResult>;
  getDeleteLogs(limit?: number): Promise<DeleteLogEntry[]>;
  // v233: 重複職員レコード修復（MASTER専用）
  repairDuplicateStaffRecords(): Promise<{ repaired: number }>;
  // v234: 研修申込の申込者ID不整合修復（MASTER専用）
  repairTrainingApplicationApplicantIds(): Promise<{ repaired: number; skipped: number }>;
  // v237: 会員CM番号重複修復（MASTER専用）
  repairMemberCareManagerDuplicates(): Promise<{ repaired: number; details: { memberId: string; careManagerNumber: string }[] }>;
  // v295: 役員管理マスタ
  getOfficerMasterData(): Promise<import('../shared/types').OfficerMasterData>;
  // 2026-12-20 docs/340 §12・データ・IF §15.9: マスタの保存は操作ID の対象外（1 行の上書き・created は行を足したか）。削除は操作ID をつけて送る
  saveOrganization(payload: { organizationCode: string; organizationName: string; organizationType?: string; displayOrder?: number; allOfficerVisible?: boolean; enabled?: boolean }): Promise<{ organizationCode: string; created?: boolean }>;
  deleteOrganization(payload: { organizationCode: string }): Promise<{ deleted: boolean; organizationCode: string } & RecordedWriteOutput>;
  saveOfficerRole(payload: { roleCode: string; roleName: string; organizationCode: string; isChairman?: boolean; displayOrder?: number; enabled?: boolean }): Promise<{ roleCode: string; created?: boolean }>;
  deleteOfficerRole(payload: { roleCode: string }): Promise<{ deleted: boolean; roleCode: string } & RecordedWriteOutput>;
  savePaymentType(payload: { typeCode: string; typeName: string; scope?: string; displayOrder?: number; enabled?: boolean }): Promise<{ typeCode: string; created?: boolean }>;
  deletePaymentType(payload: { typeCode: string }): Promise<{ deleted: boolean; typeCode: string } & RecordedWriteOutput>;
  saveWorkCategory(payload: { categoryCode: string; categoryName: string; organizationCode: string; unitPrice: number; displayOrder?: number; enabled?: boolean }): Promise<{ categoryCode: string; created?: boolean }>;
  deleteWorkCategory(payload: { categoryCode: string }): Promise<{ deleted: boolean; categoryCode: string } & RecordedWriteOutput>;
  // v295: 役員割当て管理
  getOfficerManagementData(): Promise<import('../shared/types').OfficerManagementData>;
  // 2026-12-20 docs/340 §12: 割当て・退任・紐づけ変更は操作ID をつけて送る。役員情報の編集は対象外（1 行の上書き）
  assignOfficer(payload: { memberId?: string; staffId?: string; roleCode: string; appointedDate?: string; note?: string }): Promise<{ officerId: string } & RecordedWriteOutput>;
  resignOfficer(payload: { officerId: string; resignationDate?: string }): Promise<{ resigned: boolean; officerId: string; resignationDate?: string } & RecordedWriteOutput>;
  updateOfficerLinkage(payload: { officerId: string; newMemberId?: string; newStaffId?: string }): Promise<{ updated: boolean; officerId: string; counts?: Record<string, number> } & RecordedWriteOutput>;
  updateOfficerRecord(payload: { officerId: string; roleCode?: string; appointedDate?: string; resignationDate?: string; note?: string }): Promise<{ updated: boolean; officerId: string }>;
  // v295: 振込口座管理（管理者用）
  getAdminBankAccount(payload: { memberId?: string; staffId?: string }): Promise<import('../shared/types').BankAccount | null>;
  // 2026-12-20 docs/340 §10・データ・IF §15.7: 振込口座・請求の書き込み 10 本は操作ID をつけて送る（送り直しは同じ ID を渡す）
  saveAdminBankAccount(payload: import('../shared/types').SaveBankAccountPayload & RecordedWriteInput): Promise<BankAccountWriteResult>;
  deleteAdminBankAccount(payload: { memberId?: string; staffId?: string } & RecordedWriteInput): Promise<{ deleted: boolean; accountId?: string } & RecordedWriteOutput>;
  // v295: 支払い履歴管理
  getPaymentHistory(payload?: { memberId?: string; staffId?: string }): Promise<import('../shared/types').PaymentRecord[]>;
  // 2026-12-20 docs/340 §12: 支払いの登録・削除は操作ID をつけて送る。照会で戻った登録の結果には合計金額（totalAmount）が無い
  savePayment(payload: import('../shared/types').SavePaymentPayload): Promise<{ paymentId: string; totalAmount?: number; lineCount?: number; paidClaimCount?: number } & RecordedWriteOutput>;
  deletePayment(payload: { paymentId: string }): Promise<{ deleted: boolean; paymentId: string; revertedClaimCount?: number } & RecordedWriteOutput>;
  // v295: 会員自己サービス（役員のみ）— sessionToken は API クライアントが自動付与
  getMyOfficerStatus(): Promise<import('../shared/types').MemberOfficerStatus>;
  saveMyBankAccount(payload: Omit<import('../shared/types').SaveBankAccountPayload, 'memberId'> & RecordedWriteInput): Promise<BankAccountWriteResult>;
  // v296: 請求（会員自己サービス）
  getMyClaims(): Promise<import('../shared/types').ClaimRecord[]>;
  submitClaim(payload: import('../shared/types').SaveClaimPayload & RecordedWriteInput): Promise<{ claimId: string; created?: boolean } & RecordedWriteOutput>;
  deleteMyClaim(payload: { claimId: string } & RecordedWriteInput): Promise<{ deleted: boolean; claimId: string } & RecordedWriteOutput>;
  uploadClaimAttachment(payload: { claimId?: string; base64: string; filename: string; mimeType: string } & RecordedWriteInput): Promise<ClaimAttachmentUploadResult>;
  removeClaimAttachment(payload: { claimId: string; fileId: string } & RecordedWriteInput): Promise<{ removed: boolean; fileId: string; fileTrashFailed?: boolean } & RecordedWriteOutput>;
  // v296: 請求管理（管理者）
  getClaims(payload?: { status?: string; memberId?: string; staffId?: string }): Promise<import('../shared/types').ClaimRecord[]>;
  approveClaim(payload: { claimId: string } & RecordedWriteInput): Promise<{ approved: boolean; claimId: string } & RecordedWriteOutput>;
  rejectClaim(payload: { claimId: string; reason: string } & RecordedWriteInput): Promise<{ rejected: boolean; claimId: string } & RecordedWriteOutput>;
  adminDeleteClaim(payload: { claimId: string } & RecordedWriteInput): Promise<{ deleted: boolean; claimId: string } & RecordedWriteOutput>;
  // v309: 共有メモ（申し送りホワイトボード）
  getSharedMemo(key: string): Promise<SharedMemo>;
  saveSharedMemo(key: string, content: string, version: number): Promise<SharedMemoSaveResult>;
  // v372: 名簿出力 Visual Template Designer
  getRosterFieldDictionary(): Promise<import('../types').RosterFieldDef[]>;
  getRosterDesignerData(payload: { memberTypes?: string[]; memberStatus?: string; year?: number; outputUnit?: import('../types').RosterOutputUnit }): Promise<{ rows: import('../types').RosterDesignerRow[]; years: number[]; year: number; outputUnit?: import('../types').RosterOutputUnit }>;
  loadRosterTemplatesV2(): Promise<{ templates: import('../types').RosterTemplateV2[] }>;
  saveRosterTemplateV2(template: import('../types').RosterTemplateV2): Promise<{ ok: boolean; templates: import('../types').RosterTemplateV2[] }>;
  deleteRosterTemplateV2(id: string): Promise<{ ok: boolean; templates: import('../types').RosterTemplateV2[] }>;
  duplicateRosterTemplateV2(id: string, operationId?: string): Promise<{ ok: boolean; id?: string; templates: import('../types').RosterTemplateV2[] } & RecordedWriteOutput>;
  // 2026-12-19 操作ID の結果の照会（読むだけ・通信が失敗したときだけ呼ぶ・データ・IF §15.3）
  getOperationResult(operationId: string): Promise<OperationLookup<Record<string, unknown>>>;
  // v374.1: 公式LINE投稿依頼。2026-12-19: 新規・状態の変更・削除は操作ID をつけて送る（データ・IF §15.5・docs/340 §8）
  listLinePostRequests(payload: { status?: LinePostStatus | ''; targetType?: LinePostTargetType | ''; keyword?: string; limit?: number }): Promise<{ items: LinePostRequest[]; total: number; hasMore?: boolean; canManage?: boolean }>;
  getLinePostRequest(id: string): Promise<{ item: LinePostRequest }>;
  saveLinePostRequest(payload: {
    /** 新規（id なし）のときの操作ID。送り直しで同じ値を渡す。省略すると 1 回ごとに作る */
    operationId?: string;
    id?: string;
    text: string;
    trainingApplyUrl?: string;
    attachmentUrl?: string;
    attachmentKind?: LinePostAttachmentKind;
    attachmentName?: string;
    targetType: LinePostTargetType;
    targetId?: string;
    memo?: string;
    clearAttachment?: boolean;
    submitRequest?: boolean;
  }): Promise<LinePostWriteResult>;
  uploadLinePostAttachment(payload: { base64: string; mimeType: string; fileName: string }): Promise<LinePostAttachmentUploadResult>;
  transitionLinePostRequest(payload: { id: string; action: 'request' | 'post' | 'withdraw' }): Promise<LinePostWriteResult>;
  deleteLinePostRequest(id: string): Promise<{ ok: boolean; id: string; operationId?: string; alreadyApplied?: boolean; recovered?: boolean }>;
}

/**
 * 公式LINE投稿依頼の保存・状態の変更の応答（データ・IF §15.5）。
 * 同じ操作ID の 2 回目（alreadyApplied）と、通信の失敗の後に照会で分かったとき（recovered）は item と notification が無い。
 */
// 操作ID つきで送る書き込みの入出力（データ・IF §15.2・§15.7）。送り直しには同じ operationId を渡す
export interface RecordedWriteInput {
  operationId?: string;
}
export interface RecordedWriteOutput {
  operationId?: string;
  alreadyApplied?: boolean;
  recovered?: boolean;
}
// 年会費の一括保存の結果（docs/340 §12・データ・IF §15.9）。savedRecords は新しく書いたときだけ（照会で戻った・2 回目は件数だけ）
export interface AnnualFeeBatchResult extends RecordedWriteOutput {
  savedCount: number;
  withdrawnCount: number;
  withdrawnMemberIds: string[];
  savedRecords?: AnnualFeeAdminRecord[];
  auditLogFailed?: boolean;
}
export type BankAccountWriteResult = { accountId: string; created?: boolean } & RecordedWriteOutput;
// 添付のアップロードの結果。照会で戻ったとき（recovered）は記録にファイル名・URL が無いので、名前は選んだファイル、URL は空
export type ClaimAttachmentUploadResult = import('../shared/types').ClaimAttachment & RecordedWriteOutput & { sharingFailed?: boolean };

export interface LinePostWriteResult {
  id?: string;
  status?: LinePostStatus;
  item?: LinePostRequest;
  notification?: LinePostNotification;
  operationId?: string;
  alreadyApplied?: boolean;
  recovered?: boolean;
}

export interface MemberDeleteSearchResult {
  targetKey: string;
  targetKind: 'MEMBER' | 'STAFF';
  memberId: string;
  staffId?: string;
  displayName: string;
  memberType: string;
  memberStatus: string;
  staffRole?: string;
  staffStatus?: string;
  loginId: string;
  isDeleted: boolean;
}

export interface MemberDeletePreview {
  targets: Array<{
    targetKey: string;
    targetKind: 'MEMBER' | 'STAFF';
    memberId: string;
    staffId?: string;
    displayName: string;
    memberType: string;
    memberStatus: string;
    staffRole?: string;
    staffStatus?: string;
    loginId?: string;
  }>;
  counts: Record<string, number>;
  retainedCounts: Record<string, number>;
  totalRows: number;
  totalUpdatedRows: number;
  unpaidClaimCount?: number;          // 申請中・承認済みの請求（一緒にアーカイブへ移る）
  pendingChangeRequestCount?: number; // 未処理の変更申請（一緒にアーカイブへ移る）
}

export interface MemberDeleteResult {
  logId: string;
  archivedTargetKeys: string[];
  affectedCounts: Record<string, number>;
  retainedCounts: Record<string, number>;
}

export interface DeleteLogEntry {
  logId: string;
  operatedAt: string;
  operatorEmail: string;
  memberIdList: string;
  totalAffectedRows: number;
}


const seedToDigit = (seed: string): string => {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return String(hash % 100000000).padStart(8, '0');
};

const buildSupportLoginId = (seed: string): string => `9${seedToDigit(seed)}`;

const resolveLoginIdByRule = (candidate: string | undefined, fallbackSeed: string): string => {
  const normalized = String(candidate || '').trim();
  if (CARE_MANAGER_NO_PATTERN.test(normalized)) return normalized;
  if (/^9\d{8}$/.test(normalized)) return normalized;
  return buildSupportLoginId(fallbackSeed);
};

const normalizeMemberLoginIds = (members: Member[]): Member[] =>
  members.map((member) => {
    const baseLoginId = resolveLoginIdByRule(member.careManagerNumber || member.loginId || member.id, `member-${member.id}`);
    if (member.type !== 'BUSINESS') {
      return { ...member, loginId: baseLoginId };
    }
    const normalizedStaff = (member.staff || []).map((staff) => ({
      ...staff,
      loginId: resolveLoginIdByRule(staff.careManagerNumber || staff.loginId, `staff-${member.id}-${staff.id}`),
    }));
    return { ...member, loginId: baseLoginId, staff: normalizedStaff };
  });

const deriveTrainingStatusByCloseDate = (applicationCloseDate?: string): 'OPEN' | 'CLOSED' => {
  const raw = String(applicationCloseDate || '').trim();
  if (!raw) return 'OPEN';
  const close = new Date(raw);
  if (Number.isNaN(close.getTime())) return 'OPEN';
  close.setHours(23, 59, 59, 999);
  return Date.now() > close.getTime() ? 'CLOSED' : 'OPEN';
};

const normalizeInquiryContactForTraining = (training: Training): Training => {
  const organizer = String(training.organizer || '').trim();
  if (!organizer) {
    throw new Error('主催者を入力してください。');
  }
  const location = String(training.location || '').trim();
  if (!location) {
    throw new Error('開催場所を入力してください。');
  }
  const summary = String(training.summary || '').trim();
  if (!summary) {
    throw new Error('研修概要を入力してください。');
  }

  const inquiryPerson = String(training.inquiryPerson || '').trim();
  if (!inquiryPerson) {
    throw new Error('問い合わせ窓口の担当者を入力してください。');
  }
  const contactValue = String(training.inquiryContactValue || '').trim();
  if (!contactValue) {
    throw new Error('問い合わせ窓口の連絡先を入力してください。');
  }
  if (!EMAIL_PATTERN.test(contactValue) && !PHONE_PATTERN.test(contactValue)) {
    throw new Error('問い合わせ窓口の連絡先は電話番号またはメールアドレス形式で入力してください。');
  }
  return {
    ...training,
    organizer,
    location,
    summary,
    status: deriveTrainingStatusByCloseDate(training.applicationCloseDate),
    inquiryPerson,
    inquiryContactValue: contactValue,
    inquiryContactType: EMAIL_PATTERN.test(contactValue) ? 'EMAIL' : 'PHONE',
  };
};

const GAS_RUNTIME_REQUIRED_MESSAGE = 'この画面は Google Apps Script Web アプリ上でのみ利用できます。ローカルのモック運用は廃止しました。';

// --- GAS Implementation (Production) ---
class GasApiClient implements ApiClient {
  private memberSessionToken: string | null = null;
  // 2026-12-20（データ・IF §15.6・docs/340 §9.5 段 4 の 6 回目）: 公開の入会申込と会員本人の操作の操作ID。
  // 同じ内容の送り直しには同じ操作ID を使い、受け付けられたら新しくする（サーバーは同じ操作ID の 2 回目を書かない）
  private readonly memberApplicationOps = createOperationIdKeeper();
  private readonly withdrawSelfOps = createOperationIdKeeper();
  private readonly updateMemberSelfOps = createOperationIdKeeper();
  // 2026-12-20（docs/340 §12・データ・IF §15.9）: 管理の年会費・支払い・役員・マスタの削除の操作ID（action ごと・内容ごと）
  private readonly contentKeyedOps = new Map<string, ReturnType<typeof createOperationIdKeeper>>();

  // 2026-12-20（データ・IF §15.10・docs/340 §13）: 研修の新規登録・メールの書式の新規は内容で操作ID を持つ（同じ内容の送り直しは同じ ID）。
  // 削除・復元は操作（action と ID）ごとに持つ。メールの送信は内容で持ち、サーバーが答えたら捨てる（通信の失敗のときだけ持ち続ける）
  private readonly createOpsByAction = new Map<string, ReturnType<typeof createOperationIdKeeper>>();
  private readonly adminWriteOps = createOperationIdsByAction();
  private readonly mailSendOps = createOperationIdKeeper();

  // 2026-12-20（データ・IF §15.8・docs/340 §11）: 会員・職員の管理の書き込みと会員本人の退会の取消の操作ID。
  // action と送る内容ごとに 1 つ持ち、受け付けられたら捨てる（失敗・結果不明なら同じ内容の送り直しで同じ ID）
  private readonly memberAdminOps = createOperationIdsByAction();

  setMemberSessionToken(token: string | null): void {
    this.memberSessionToken = token;
  }

  private memberSessionPayload(): { sessionToken?: string } {
    return this.memberSessionToken ? { sessionToken: this.memberSessionToken } : {};
  }

  async fetchAllData(): Promise<{ members: Member[], trainings: Training[] }> {
    return new Promise((resolve, reject) => {
      if (typeof google === 'undefined' || !google.script) {
        reject(new Error(GAS_RUNTIME_REQUIRED_MESSAGE));
        return;
      }
      
      google.script.run
        .withSuccessHandler((result: string) => {
          try {
            const parsed = JSON.parse(result);
            if (parsed.success) {
              const data = parsed.data || { members: [], trainings: [] };
              setMasterOptions(data.masters);
              resolve({
                members: normalizeMemberLoginIds(data.members || []),
                trainings: data.trainings || [],
              });
            } else {
              reject(new Error(parsed.error || 'API Error'));
            }
          } catch (e) {
            reject(new Error('Failed to parse response from GAS'));
          }
        })
        .withFailureHandler((error: Error) => {
          reject(error);
        })
        .processApiRequest('fetchAllData', withPreviewRole(null));
    });
  }

  async getMemberPortalData(lookup: MemberPortalLookup): Promise<{ members: Member[], trainings: Training[], resolvedMemberId?: string, resolvedStaffId?: string }> {
    return new Promise((resolve, reject) => {
      if (typeof google === 'undefined' || !google.script) {
        reject(new Error(GAS_RUNTIME_REQUIRED_MESSAGE));
        return;
      }

      google.script.run
        .withSuccessHandler((result: string) => {
          try {
            const parsed = JSON.parse(result);
            if (parsed.success) {
              const data = parsed.data || { members: [], trainings: [] };
              setMasterOptions(data.masters);
              resolve({
                members: normalizeMemberLoginIds(data.members || []),
                trainings: data.trainings || [],
                resolvedMemberId: data.resolvedMemberId,
                resolvedStaffId: data.resolvedStaffId,
              });
            } else {
              reject(new Error(parsed.error || 'API Error'));
            }
          } catch {
            reject(new Error('Failed to parse response from GAS'));
          }
        })
        .withFailureHandler((error: Error) => reject(error))
        .processApiRequest('getMemberPortalData', withPreviewRole(JSON.stringify({ ...lookup, ...this.memberSessionPayload() })));
    });
  }

  async getAdminDashboardData(): Promise<AdminDashboardData> {
    return new Promise((resolve, reject) => {
      if (typeof google === 'undefined' || !google.script) {
        reject(new Error(GAS_RUNTIME_REQUIRED_MESSAGE));
        return;
      }

      google.script.run
        .withSuccessHandler((result: string) => {
          try {
            const parsed = JSON.parse(result);
            if (parsed.success) {
              resolve(parsed.data || {
                memberCount: 0,
                paidCount: 0,
                unpaidCount: 0,
                emailCount: 0,
                postCount: 0,
                openTrainingCount: 0,
                memberRows: [],
                trainingRows: [],
              });
            } else {
              reject(new Error(parsed.error || 'API Error'));
            }
          } catch {
            reject(new Error('Failed to parse response from GAS'));
          }
        })
        .withFailureHandler((error: Error) => reject(error))
        .processApiRequest('getAdminDashboardData', withPreviewRole(null));
    });
  }

  // v150: 管理者初期データ統合API（1回のround-tripでdashboard+settingsを取得）
  // 2026-11-12 docs/330 §3: 未処理件数を同梱（変更申請の権限があるときだけ数・それ以外は null）
  async getAdminInitData(): Promise<AdminInitData> {
    return this.callAction('getAdminInitData', null);
  }

  async getTrainingManagementData(): Promise<Training[]> {
    return new Promise((resolve, reject) => {
      if (typeof google === 'undefined' || !google.script) {
        reject(new Error(GAS_RUNTIME_REQUIRED_MESSAGE));
        return;
      }

      google.script.run
        .withSuccessHandler((result: string) => {
          try {
            const parsed = JSON.parse(result);
            if (parsed.success) {
              resolve(parsed.data || []);
            } else {
              reject(new Error(parsed.error || 'API Error'));
            }
          } catch {
            reject(new Error('Failed to parse response from GAS'));
          }
        })
        .withFailureHandler((error: Error) => reject(error))
        .processApiRequest('getTrainingManagementData', withPreviewRole(null));
    });
  }

  async updateMember(member: Member): Promise<{ updated: boolean; memberId: string; auditLogFailed?: boolean } & RecordedWriteOutput> {
    return this.submitMemberAdminWrite('updateMember', member);
  }

  async updateMemberSelf(member: Member, loginId: string): Promise<void> {
    type R = { updated: boolean; memberId: string };
    const request = { ...member, loginId };
    const operationId = this.updateMemberSelfOps.idFor(JSON.stringify(request));
    await submitWithOutcomeCheck<typeof request & { operationId?: string }, R>({ ...request, operationId }, {
      send: (p) => this.callAction<R>('updateMemberSelf', { ...p, ...this.memberSessionPayload() }),
      lookup: (id) => this.callAction<OperationLookup<R>>('getOperationResult', { operationId: id, ...this.memberSessionPayload() }),
    });
    this.updateMemberSelfOps.reset();
  }

  async changePassword(loginId: string, currentPassword: string, newPassword: string): Promise<void> {
    return this.callAction('changePassword', { loginId, currentPassword, newPassword, ...this.memberSessionPayload() });
  }

  async getMemberAuthAccounts(memberId: string): Promise<Array<{ issued: boolean; authId: string; loginId: string; method: string; active: boolean; locked: boolean; unit: 'MEMBER' | 'STAFF'; memberId: string; staffId: string; personName: string }>> {
    return this.callAction('getMemberAuthAccounts', { memberId });
  }

  async adminResetMemberPassword(authId: string): Promise<{ loginId: string; newPassword: string; resetAt: string }> {
    return this.callAction('adminResetMemberPassword', { authId });
  }

  async adminUnlockMemberAccount(authId: string): Promise<{ authId: string; loginId: string; wasLocked: boolean; failedCountBefore: number; unlockedAt: string }> {
    return this.callAction('adminUnlockMemberAccount', { authId });
  }

  async adminIssueMemberCredential(memberId: string, staffId?: string): Promise<{ authId: string; loginId: string; newPassword: string; issuedAt: string; personName: string }> {
    return this.callAction('adminIssueMemberCredential', { memberId, staffId: staffId || '' });
  }

  async getSystemSettings(): Promise<SystemSettings> {
    return new Promise((resolve, reject) => {
      if (typeof google === 'undefined' || !google.script) {
        reject(new Error(GAS_RUNTIME_REQUIRED_MESSAGE));
        return;
      }
      google.script.run
        .withSuccessHandler((result: string) => {
          try {
            const parsed = JSON.parse(result);
            if (parsed.success) {
              // マスタの選択肢・名称はここで受け取り、画面は masterOptions から引く
              setMasterOptions(parsed.data?.masters);
              resolve(parsed.data || { defaultBusinessStaffLimit: 10, trainingHistoryLookbackMonths: 18, annualFeePaymentGuidance: '' });
            }
            else reject(new Error(parsed.error || 'API Error'));
          } catch {
            reject(new Error('Failed to parse response from GAS'));
          }
        })
        .withFailureHandler((error: Error) => reject(error))
        .processApiRequest('getSystemSettings', withPreviewRole(null));
    });
  }

  async updateSystemSettings(settings: Partial<SystemSettings>): Promise<SystemSettings> {
    return new Promise((resolve, reject) => {
      if (typeof google === 'undefined' || !google.script) {
        reject(new Error(GAS_RUNTIME_REQUIRED_MESSAGE));
        return;
      }
      const endAction = beginApiAction('updateSystemSettings');
      google.script.run
        .withSuccessHandler((result: string) => {
          try {
            const parsed = JSON.parse(result);
            if (parsed.success) {
              // マスタの選択肢・名称はここで受け取り、画面は masterOptions から引く
              setMasterOptions(parsed.data?.masters);
              endAction(true);
              resolve(parsed.data || { defaultBusinessStaffLimit: 10, trainingHistoryLookbackMonths: 18, annualFeePaymentGuidance: '' });
            }
            else {
              endAction(false);
              reject(new Error(parsed.error || 'API Error'));
            }
          } catch {
            endAction(false);
            reject(new Error('Failed to parse response from GAS'));
          }
        })
        .withFailureHandler((error: Error) => {
          endAction(false);
          reject(error);
        })
        .processApiRequest('updateSystemSettings', withPreviewRole(JSON.stringify(settings)));
    });
  }

  async getAnnualFeeAdminData(year?: number): Promise<AnnualFeeAdminData> {
    return new Promise((resolve, reject) => {
      if (typeof google === 'undefined' || !google.script) {
        reject(new Error(GAS_RUNTIME_REQUIRED_MESSAGE));
        return;
      }
      google.script.run
        .withSuccessHandler((result: string) => {
          try {
            const parsed = JSON.parse(result);
            if (parsed.success) {
              resolve(parsed.data || { selectedYear: new Date().getFullYear(), records: [], years: [], auditLogs: [], summary: { eligibleCount: 0, paidCount: 0, unpaidCount: 0, paidAmount: 0, unpaidAmount: 0, memberTypeBreakdown: [] } });
            } else {
              reject(new Error(parsed.error || 'API Error'));
            }
          } catch {
            reject(new Error('Failed to parse response from GAS'));
          }
        })
        .withFailureHandler((error: Error) => reject(error))
        .processApiRequest('getAnnualFeeAdminData', withPreviewRole(JSON.stringify({ year })));
    });
  }

  async saveAnnualFeeRecord(record: {
    id?: string;
    memberId: string;
    year: number;
    status: 'PAID' | 'UNPAID';
    confirmedDate?: string;
    note?: string;
  }): Promise<AnnualFeeAdminRecord & RecordedWriteOutput> {
    return this.submitContentKeyedWrite('saveAnnualFeeRecord', record);
  }

  async saveAnnualFeeRecordsBatch(records: Array<{
    id?: string;
    memberId: string;
    year: number;
    status: 'PAID' | 'UNPAID' | 'WITHDRAW';
    confirmedDate?: string;
    note?: string;
  }>): Promise<AnnualFeeBatchResult> {
    return this.submitContentKeyedWrite('saveAnnualFeeRecordsBatch', { records });
  }

  async memberLogin(loginId: string, password: string): Promise<MemberLoginResult> {
    return this.callAction('memberLogin', { loginId, password });
  }

  async requestPasswordReset(loginId: string, email: string): Promise<{ message: string; expiresInMinutes: number }> {
    return this.callAction('requestPasswordReset', { loginId, email });
  }

  async completePasswordReset(loginId: string, code: string, newPassword: string): Promise<{ message: string; updatedAt: string }> {
    return this.callAction('completePasswordReset', { loginId, code, newPassword });
  }

  async checkAdminBySession(): Promise<AdminLoginResult> {
    const result = await this.callAction<AdminLoginResult & { masters?: unknown }>('checkAdminBySession', null);
    // ログインの応答に乗るマスタ（全権限に届く。getSystemSettings は MASTER/ADMIN だけ）
    setMasterOptions(result?.masters);
    return result;
  }

  // 2026-11-15 docs/332 §13・データ・IF §5.6: doGet の埋め込みで描いた後の取り直し。ログイン成功の記録を含む。
  // 版（knownInitVersion）が変わっていたときだけ init が入る（initUnchanged: true なら init は null）
  // renderedMs: 埋め込みで描くまでの画面の計時（常時計測のログにだけ使う・docs/332 §13.11）
  async refreshAdminBoot(knownInitVersion: string, renderedMs?: number): Promise<AdminBootRefreshResult> {
    const result = await this.callAction<AdminBootRefreshResult>('refreshAdminBoot', { knownInitVersion, renderedMs });
    setMasterOptions(result?.auth?.masters);
    return result;
  }

  async getAdminPermissionData(): Promise<AdminPermissionData> {
    return new Promise((resolve, reject) => {
      if (typeof google === 'undefined' || !google.script) {
        reject(new Error(GAS_RUNTIME_REQUIRED_MESSAGE));
        return;
      }
      google.script.run
        .withSuccessHandler((result: string) => {
          try {
            const parsed = JSON.parse(result);
            if (parsed.success) {
              resolve(parsed.data || { entries: [], identityOptions: [], currentSessionEmail: '' });
            } else {
              reject(new Error(parsed.error || 'API Error'));
            }
          } catch {
            reject(new Error('Failed to parse response from GAS'));
          }
        })
        .withFailureHandler((error: Error) => reject(error))
        .processApiRequest('getAdminPermissionData', withPreviewRole(null));
    });
  }

  async saveAdminPermission(payload: {
    id?: string;
    googleEmail: string;
    linkedAuthId: string;
    permissionLevel: AdminPermissionLevel;
    roleId?: string;
    enabled: boolean;
  } & RecordedWriteInput): Promise<{ saved: boolean; id: string } & RecordedWriteOutput> {
    // 2026-12-20 docs/340 §14: 新規（ID なし・サーバーが行を足す）は操作ID つき。ID ありの保存は 1 行の上書きなので今の送り方（データ・IF §15.11）
    if (payload.id) return this.callAction('saveAdminPermission', payload);
    return this.submitRecordedWrite('saveAdminPermission', payload, false);
  }

  async deleteAdminPermission(id: string, operationId?: string): Promise<{ deleted: boolean; id: string } & RecordedWriteOutput> {
    return this.submitRecordedWrite('deleteAdminPermission', { id, operationId }, false);
  }

  // docs/246 Phase 2-A: ロール CRUD（汎用 dispatcher で簡潔に）
  // callAction と同一実装だった重複 helper を委譲に一本化（2026-07-05 DRY 是正・docs/248 行5）
  private async runAction<T>(action: string, payload: object | null): Promise<T> {
    return this.callAction<T>(action, payload);
  }

  async listRoles(): Promise<{ roles: RoleDefinition[]; menuRegistry: MenuRegistryEntry[] }> {
    return this.runAction('listRoles', {});
  }

  async saveRole(payload: {
    roleId?: string;
    roleName: string;
    description?: string;
    allowedMenus: string[];
    trainingEditScope: 'ALL' | 'OWN';
  } & RecordedWriteInput): Promise<{ saved: true; roleId: string; isNew: boolean; auditLogFailed?: boolean } & RecordedWriteOutput> {
    // 2026-12-20 docs/340 §14: 新規は操作ID つき。更新（roleId あり）は 1 行の上書きなので今の送り方
    if (payload.roleId) return this.runAction('saveRole', payload);
    return this.submitRecordedWrite('saveRole', payload, false);
  }

  async deleteRole(roleId: string, operationId?: string): Promise<{ deleted: true; roleId: string; auditLogFailed?: boolean } & RecordedWriteOutput> {
    return this.submitRecordedWrite('deleteRole', { roleId, operationId }, false);
  }

  async duplicateRole(payload: { sourceRoleId: string; newRoleName?: string } & RecordedWriteInput): Promise<{ saved: true; roleId: string; isNew: boolean; auditLogFailed?: boolean } & RecordedWriteOutput> {
    return this.submitRecordedWrite('duplicateRole', payload, false);
  }

  // 2026-12-20（データ・IF §15.10）: 新規は操作ID をつけて送り、通信が途切れたら送り直さずに照会する（研修を 2 件にしない）。変更は今どおり
  async saveTraining(training: Training): Promise<Training> {
    if (training.id) return this.callAction('saveTraining', training);
    const result = await this.submitAdminCreate<Training & { trainingId?: string }>('saveTraining', training);
    // 照会で戻ったときは研修ID だけが返る。送った内容に研修ID を合わせて返す
    if (result.recovered) return { ...training, id: String(result.trainingId || ''), applicants: 0 };
    return result;
  }

  // v376.7: 研修 soft delete（2026-12-20: 操作ID をつけて送る）
  async softDeleteTraining(trainingId: string): Promise<{ trainingId: string; applicantCount: number; deleted: true; alreadyDeleted?: boolean }> {
    return this.submitAdminRecordedWrite('softDeleteTraining', { trainingId }, `softDeleteTraining:${trainingId}`);
  }

  // v376.7: 研修 restore（削除取消）（2026-12-20: 操作ID をつけて送る）
  async restoreTraining(trainingId: string): Promise<{ trainingId: string; restored: true; alreadyActive?: boolean }> {
    return this.submitAdminRecordedWrite('restoreTraining', { trainingId }, `restoreTraining:${trainingId}`);
  }

  // 管理の記録つきの書き込み（データ・IF §15.10）: 操作（key）ごとの操作ID をつけて送り、通信が途切れたら送り直さずに照会する。
  // 成功したら操作ID を捨てる。断られた・結果が分からないときは持ち続ける（押し直しで同じ操作ID。サーバーは 2 回目を書かない）
  private async submitAdminRecordedWrite<R extends object>(action: string, payload: object, key: string): Promise<R & { recovered?: boolean }> {
    const operationId = this.adminWriteOps.idFor(key);
    const result = await submitWithOutcomeCheck<{ operationId?: string }, R>({ ...payload, operationId }, {
      send: (p) => this.callAction<R>(action, p),
      lookup: (id) => this.callAction<OperationLookup<R>>('getOperationResult', { operationId: id }),
    });
    this.adminWriteOps.done(key);
    return result;
  }

  // 新規の作成（研修・メールの書式）: 内容で操作ID を持つ。同じ内容の送り直しは同じ操作ID（2 件にしない）、受け付けられたら新しくする
  private async submitAdminCreate<R extends object>(action: string, payload: object): Promise<R & { recovered?: boolean }> {
    let keeper = this.createOpsByAction.get(action);
    if (!keeper) {
      keeper = createOperationIdKeeper();
      this.createOpsByAction.set(action, keeper);
    }
    const operationId = keeper.idFor(JSON.stringify(payload));
    const result = await submitWithOutcomeCheck<{ operationId?: string }, R>({ ...payload, operationId }, {
      send: (p) => this.callAction<R>(action, p),
      lookup: (id) => this.callAction<OperationLookup<R>>('getOperationResult', { operationId: id }),
    });
    keeper.reset();
    return result;
  }

  // メールの送信（データ・IF §15.10・docs/340 §13.3）: 操作ID をつけて送る。サーバーが答えたら（成功でも断りでも）操作ID を捨てる
  // （断られたときは 1 通も送っていない。同じ ID で押し直すと前の答えが返るだけなので）。通信が途切れたときだけ持ち続けて照会し、
  // 照会でも分からなければ、押し直しは同じ操作ID になる（サーバーは 2 回目を送らない）
  private async submitMailSend<R extends object>(action: string, payload: object): Promise<R & { recovered?: boolean }> {
    const operationId = this.mailSendOps.idFor(JSON.stringify({ action, payload }));
    let answered = false;
    try {
      const result = await submitWithOutcomeCheck<{ operationId?: string }, R>({ ...payload, operationId }, {
        send: async (p) => {
          try {
            return await this.callAction<R>(action, p);
          } catch (error) {
            if (!(error instanceof GasTransportError)) answered = true;
            throw error;
          }
        },
        lookup: (id) => this.callAction<OperationLookup<R>>('getOperationResult', { operationId: id }),
      });
      answered = true;
      return result;
    } finally {
      if (answered) this.mailSendOps.reset();
    }
  }

  async uploadTrainingFile(base64: string, filename: string, mimeType: string): Promise<{ url: string; driveFileId?: string; thumbnailUrl?: string; thumbnailGenerationStatus?: 'generated' | 'pending' | 'failed' | 'skipped' }> {
    return this.callAction('uploadTrainingFile', { base64, filename, mimeType });
  }

  async regenerateThumbnailForTraining(trainingId: string): Promise<{ trainingId: string; thumbnailUrl: string; thumbnailGenerationStatus: 'generated' | 'pending' | 'failed' | 'skipped'; reason?: string }> {
    return this.callAction('regenerateThumbnailForTraining', { trainingId });
  }

  async getFileThumbnail(fileUrl: string, size?: number): Promise<string | null> {
    return new Promise((resolve, reject) => {
      if (typeof google === 'undefined' || !google.script) {
        reject(new Error(GAS_RUNTIME_REQUIRED_MESSAGE));
        return;
      }
      google.script.run
        .withSuccessHandler((result: string) => {
          try {
            const parsed = JSON.parse(result);
            if (parsed.success) {
              resolve((parsed.data && parsed.data.thumbnail) || null);
            } else {
              reject(new Error(parsed.error || 'API Error'));
            }
          } catch {
            reject(new Error('Failed to parse response from GAS'));
          }
        })
        .withFailureHandler((error: Error) => reject(error))
        .processApiRequest('getFileThumbnail', withPreviewRole(JSON.stringify({ fileUrl, size: size || 0, ...this.memberSessionPayload() })));
    });
  }

  // 2026-12-19 docs/340 段 2・データ・IF §15: 操作ID をつけて送り、通信が途切れたら送り直さずに結果を照会する
  async applyTraining(request: { trainingId: string; memberId: string; staffId?: string }): Promise<{ applicationId: string; applicants: number; duplicate?: boolean }> {
    type R = { applicationId: string; applicants: number; duplicate?: boolean };
    return submitWithOutcomeCheck<typeof request & { operationId?: string }, R>(request, {
      send: (p) => this.callAction<R>('applyTraining', { ...p, ...this.memberSessionPayload() }),
      lookup: (operationId) => this.callAction<OperationLookup<R>>('getOperationResult', { operationId, ...this.memberSessionPayload() }),
    });
  }

  async cancelTraining(request: { trainingId: string; memberId: string; staffId?: string }): Promise<{ canceled: boolean; applicants: number }> {
    type R = { canceled: boolean; applicants: number };
    return submitWithOutcomeCheck<typeof request & { operationId?: string }, R>(request, {
      send: (p) => this.callAction<R>('cancelTraining', { ...p, ...this.memberSessionPayload() }),
      lookup: (operationId) => this.callAction<OperationLookup<R>>('getOperationResult', { operationId, ...this.memberSessionPayload() }),
    });
  }

  async getTrainingApplicants(trainingId: string): Promise<TrainingApplicantRow[]> {
    return new Promise((resolve, reject) => {
      if (typeof google === 'undefined' || !google.script) {
        reject(new Error(GAS_RUNTIME_REQUIRED_MESSAGE));
        return;
      }
      google.script.run
        .withSuccessHandler((result: string) => {
          try {
            const parsed = JSON.parse(result);
            if (parsed.success) resolve(parsed.data || []);
            else reject(new Error(parsed.error || 'API Error'));
          } catch {
            reject(new Error('Failed to parse response from GAS'));
          }
        })
        .withFailureHandler((error: Error) => reject(error))
        .processApiRequest('getTrainingApplicants', withPreviewRole(JSON.stringify({ trainingId })));
    });
  }

  async getAdminEmailAliases(): Promise<AdminEmailAliasesResult> {
    return new Promise((resolve, reject) => {
      if (typeof google === 'undefined' || !google.script) {
        reject(new Error(GAS_RUNTIME_REQUIRED_MESSAGE));
        return;
      }
      google.script.run
        .withSuccessHandler((result: string) => {
          try {
            const parsed = JSON.parse(result);
            if (parsed.success) resolve(parsed.data || { aliases: [], warning: '' });
            else reject(new Error(parsed.error || 'API Error'));
          } catch {
            reject(new Error('Failed to parse response from GAS'));
          }
        })
        .withFailureHandler((error: Error) => reject(error))
        .processApiRequest('getAdminEmailAliases', withPreviewRole(null));
    });
  }

  // 2026-12-20（データ・IF §15.10）: 操作ID をつけて送る。同じ操作ID の 2 回目はサーバーが送らない（二重送信を止める）
  async sendTrainingMail(payload: TrainingMailPayload): Promise<TrainingMailResult> {
    const result = await this.submitMailSend<TrainingMailResult>('sendTrainingMail', payload);
    return result.recovered ? mailResultFromRecord(result as unknown as Record<string, unknown>) : result;
  }

  // ── v360: 研修名簿管理 API ──────────────────────────────────────
  private callAction<T>(action: string, payload: unknown): Promise<T> {
    return new Promise((resolve, reject) => {
      if (typeof google === 'undefined' || !google.script) {
        reject(new Error(GAS_RUNTIME_REQUIRED_MESSAGE));
        return;
      }
      // 書き込みは走っている間数え（先読み・裏の取り直しを待たせる）、成功したらデータの世代を進める（TRD §1.3.2）
      const endAction = beginApiAction(action);
      google.script.run
        .withSuccessHandler((result: string) => {
          try {
            const parsed = JSON.parse(result);
            if (parsed.success) {
              endAction(true);
              resolve(parsed.data);
            }
            else {
              endAction(false);
              reject(new Error(parsed.error || 'API Error'));
            }
          } catch {
            endAction(false);
            reject(new Error('Failed to parse response from GAS'));
          }
        })
        // 通信の失敗（答えが返らない）はサーバーの答え（success:false）と区別する（移行の結果不明の判定・docs/316 §6）
        .withFailureHandler((error: Error) => {
          endAction(false);
          reject(new GasTransportError(error && error.message ? error.message : String(error)));
        })
        .processApiRequest(action, withPreviewRole(payload === null ? null : JSON.stringify(payload)));
    });
  }

  getTrainingRosterDetail(trainingId: string) {
    return this.callAction<{ applicants: TrainingRosterRow[] }>('getTrainingRosterDetail', { trainingId });
  }
  saveAttendance(payload: { applyId: string; status: AttendanceStatus }) {
    return this.callAction<{ ok: boolean; recordedAt?: string; error?: string }>('saveAttendance', payload);
  }
  saveAttendanceBatch(entries: Array<{ applyId: string; status: AttendanceStatus }>) {
    return this.callAction<{ results: any[] }>('saveAttendanceBatch', { entries });
  }
  // 2026-12-19 docs/340 段 2・データ・IF §15: 名簿の追加・取消は操作ID をつけ、通信が途切れたら送り直さずに照会する
  private submitRosterWrite<P extends object, R extends object>(action: string, payload: P): Promise<R> {
    return submitWithOutcomeCheck<P & { operationId?: string }, R>(payload, {
      send: (p) => this.callAction<R>(action, p),
      lookup: (operationId) => this.callAction<OperationLookup<R>>('getOperationResult', { operationId }),
    });
  }
  // 操作ID をつけて送り、通信が途切れたら送り直さずに照会する（データ・IF §15.2・§15.3）。
  // payload.operationId があればそれを使う（送り直しで同じ ID）。会員の操作はセッションをつけて送り・照会する（同じ会員にだけ答える）
  private submitRecordedWrite<P extends object, R extends object>(action: string, payload: P, withMemberSession: boolean): Promise<R> {
    const session = withMemberSession ? this.memberSessionPayload() : {};
    return submitWithOutcomeCheck<P & { operationId?: string }, R>(payload, {
      send: (p) => this.callAction<R>(action, { ...p, ...session }),
      lookup: (operationId) => this.callAction<OperationLookup<R>>('getOperationResult', { operationId, ...session }),
    });
  }
  // 同じ内容の送り直しには同じ操作ID を使い、受け付けられたら次は新しくする（action ごと・createOperationIdKeeper）。
  // サーバーが断った（データは変わっていない）ときは捨てない（直さずに押し直しても同じ操作ID で、また断られるだけ）
  private async submitContentKeyedWrite<P extends object, R extends object>(action: string, payload: P): Promise<R & RecordedWriteOutput> {
    let keeper = this.contentKeyedOps.get(action);
    if (!keeper) {
      keeper = createOperationIdKeeper();
      this.contentKeyedOps.set(action, keeper);
    }
    const operationId = keeper.idFor(JSON.stringify(payload));
    const result = await this.submitRecordedWrite<P & { operationId: string }, R>(action, { ...payload, operationId }, false);
    keeper.reset();
    return result;
  }

  // 会員・職員の管理の書き込み（データ・IF §15.8）: 同じ内容の送り直しには同じ操作ID をつけ（submitWithOutcomeCheck で通信が途切れたら照会）、
  // 受け付けられたら操作ID を捨てる。key は操作ID を分ける鍵（既定は送る内容。パスワードを入れない操作は呼ぶ側が渡す）
  private async submitMemberAdminWrite<P extends object, R extends object>(action: string, payload: P, withMemberSession = false, key: string = JSON.stringify(payload)): Promise<R & RecordedWriteOutput> {
    const opKey = `${action}|${key}`;
    const operationId = this.memberAdminOps.idFor(opKey);
    const result = await this.submitRecordedWrite<P & RecordedWriteInput, R & RecordedWriteOutput>(action, { ...payload, operationId }, withMemberSession);
    this.memberAdminOps.done(opKey);
    return result;
  }
  addRosterEntry(payload: { trainingId: string; memberId?: string; staffId?: string; memo?: string }) {
    return this.submitRosterWrite<typeof payload, { ok: boolean; applyId?: string; error?: string; capacityExceeded?: boolean; capacity?: number; applicants?: number }>('addRosterEntry', payload);
  }
  addGuestRosterEntry(payload: { trainingId: string; guest: { name: string; kana?: string; email?: string; phone?: string; officeName?: string }; memo?: string }) {
    return this.submitRosterWrite<typeof payload, { ok: boolean; applyId?: string; externalId?: string; error?: string; reusedExternal?: boolean; capacityExceeded?: boolean; capacity?: number; applicants?: number }>('addGuestRosterEntry', payload);
  }
  cancelRosterEntry(payload: { applyId: string; reason?: string }) {
    return this.submitRosterWrite<typeof payload, { ok: boolean; error?: string }>('cancelRosterEntry', payload);
  }
  updateRosterEntry(payload: { applyId: string; adminMemo?: string }) {
    return this.callAction<{ ok: boolean; error?: string }>('updateRosterEntry', payload);
  }
  getTrainingStats(trainingId: string) {
    return this.callAction<TrainingStats>('getTrainingStats', { trainingId });
  }
  async submitMemberApplication(payload: any): Promise<any> {
    const operationId = this.memberApplicationOps.idFor(JSON.stringify(payload));
    const result = await submitWithOutcomeCheck<any, any>({ ...payload, operationId }, {
      send: (p) => this.callAction('submitMemberApplication', p),
      lookup: (id) => this.callAction<OperationLookup<any>>('getOperationResult', { operationId: id }),
    });
    this.memberApplicationOps.reset();
    return result;
  }

  async withdrawMember(memberId: string, withdrawnDate?: string, midYearWithdrawal?: boolean): Promise<{ withdrawn: boolean; memberId: string; withdrawnDate: string } & RecordedWriteOutput> {
    return this.submitMemberAdminWrite('withdrawMember', { memberId, withdrawnDate, midYearWithdrawal });
  }

  async withdrawSelf(loginId: string, password: string, memberId: string): Promise<{ scheduled: boolean; memberId: string; withdrawnDate: string }> {
    type R = { scheduled: boolean; memberId: string; withdrawnDate: string };
    // 退会の申請は内容が 1 つなので、パスワードを操作ID の鍵に入れない（同じ会員の送り直しは同じ操作ID）
    const operationId = this.withdrawSelfOps.idFor(`${loginId}|${memberId}`);
    const result = await submitWithOutcomeCheck<{ loginId: string; password: string; memberId: string; operationId?: string }, R>({ loginId, password, memberId, operationId }, {
      send: (p) => this.callAction<R>('withdrawSelf', { ...p, ...this.memberSessionPayload() }),
      lookup: (id) => this.callAction<OperationLookup<R>>('getOperationResult', { operationId: id, ...this.memberSessionPayload() }),
    });
    this.withdrawSelfOps.reset();
    return result;
  }

  async cancelWithdrawalSelf(loginId: string, password: string, memberId: string): Promise<{ canceled: boolean; memberId: string } & RecordedWriteOutput> {
    // 退会の取消は内容が 1 つなので、パスワードを操作ID の鍵に入れない（同じ会員の送り直しは同じ操作ID）
    return this.submitMemberAdminWrite('cancelWithdrawalSelf', { loginId, password, memberId }, true, `${loginId}|${memberId}`);
  }

  // v125: 事業所職員の除籍
  async removeStaffFromOffice(memberId: string, staffId: string): Promise<{ removed: boolean; staffId: string; memberId?: string; withdrawnDate?: string } & RecordedWriteOutput> {
    return this.submitMemberAdminWrite('removeStaffFromOffice', { memberId, staffId });
  }

  // v125: フラット人物リスト取得
  async getAdminPersonList(): Promise<{ persons: AdminPersonRow[] }> {
    return this.callAction('getAdminPersonList', {});
  }

  // v125: フラット人物一括更新
  // 2026-12-20（データ・IF §15.8）: 全員分を 1 回で書く（1 人でも止まれば誰も保存しない）。応答は { updatedCount }
  async updatePersonsBatch(records: Array<Record<string, any>>): Promise<{ updatedCount: number; auditLogFailed?: boolean } & RecordedWriteOutput> {
    return this.submitMemberAdminWrite('updatePersonsBatch', { records });
  }

  // v125: 会員種別変更
  // 2026-10-31: 操作IDを付けて送り、答えが返らなければ操作IDで 1 回だけ照会する（送り直さない・docs/316 §6）
  async convertMemberType(payload: ConvertMemberTypePayload): Promise<ConvertMemberTypeResult> {
    return convertWithOutcomeCheck(payload, {
      convert: (p) => this.callAction<ConvertMemberTypeResult>('convertMemberType', p),
      lookup: (operationId) => this.getMemberConversionResult(operationId),
    });
  }

  async getMemberConversionResult(operationId: string): Promise<{ found: boolean; result?: ConvertMemberTypeResult }> {
    return this.callAction('getMemberConversionResult', { operationId });
  }

  // v126: 事業所会員の予約退会
  async scheduleWithdrawMember(memberId: string): Promise<{ scheduled: boolean; memberId: string; withdrawnDate: string } & RecordedWriteOutput> {
    return this.submitMemberAdminWrite('scheduleWithdrawMember', { memberId });
  }

  // v126: 予約退会キャンセル
  async cancelScheduledWithdraw(memberId: string): Promise<{ cancelled: boolean; memberId: string } & RecordedWriteOutput> {
    return this.submitMemberAdminWrite('cancelScheduledWithdraw', { memberId });
  }

  // v127: 職員個別更新（status 対応追加）/ v133: mailingPreference 追加
  async updateStaff(payload: { staffId: string; memberId: string; lastName?: string; firstName?: string; lastKana?: string; firstKana?: string; name?: string; kana?: string; email?: string; careManagerNumber?: string; role?: string; status?: string; joinedDate?: string; withdrawnDate?: string; mailingPreference?: string }): Promise<{ updated: boolean; staffId: string; memberId: string; status?: string; role?: string } & RecordedWriteOutput> {
    return this.submitMemberAdminWrite('updateStaff', payload);
  }

  // v188: AI案内メール生成（GASサーバー側でGemini APIを呼ぶ）
  async generateTrainingEmail(payload: { training: Training; recipientName?: string }): Promise<{ ok: boolean; text: string }> {
    return this.callAction('generateTrainingEmail', payload);
  }

  // v194: 会員一括メール送信
  async getMembersForBulkMail(payload: {
    memberTypes?: string[];
    memberStatus?: string;
    staffStatus?: string;
    mailingFilter?: string;
    excludeNoEmail?: boolean;
  }): Promise<BulkMailRecipient[]> {
    return this.callAction('getMembersForBulkMail', payload);
  }

  async sendBulkMemberMail(payload: {
    recipientKeys: string[];
    from: string;
    subject: string;
    body: string;
    commonAttachments?: Array<{ name: string; mimeType: string; base64: string }>;
    individualAttachments?: Record<string, { name: string; mimeType: string; base64: string }>;
    useAutoAttach?: boolean;
    memberTypes?: string[];
    memberStatus?: string;
    staffStatus?: string;
    mailingFilter?: string;
    excludeNoEmail?: boolean;
  }): Promise<BulkMailSendResult> {
    // 2026-12-20（データ・IF §15.10）: 操作ID をつけて送る。同じ操作ID の 2 回目はサーバーが送らない（二重送信を止める）
    const result = await this.submitMailSend<BulkMailSendResult>('sendBulkMemberMail', payload);
    if (!result.recovered) return result;
    const record = mailResultFromRecord(result as unknown as Record<string, unknown>);
    return { ...record, autoAttachMissed: [], logId: String(result.operationId || ''), suppressedCount: record.suppressed, excludedCount: record.excluded };
  }

  async getEmailSendLog(): Promise<EmailSendLog[]> {
    return this.callAction('getEmailSendLog', {});
  }

  // v207/v291: 宛名リスト対象取得・Excel 出力
  async getMailingListTargets(payload: { filterType: MailingListFilterType; year?: number }): Promise<MailingListTargetsResult> {
    return this.callAction('getMailingListTargets', payload);
  }

  async generateMailingListExcel(payload: { filterType: MailingListFilterType; year?: number; targetKeys?: string[] }): Promise<MailingListExcelResult> {
    return this.callAction('generateMailingListExcel', payload);
  }

  // v219: 入会メール テンプレート管理
  async getCredentialEmailTemplates(): Promise<import('../types').EmailTemplate[]> {
    return this.callAction('getCredentialEmailTemplates', {});
  }

  // 2026-12-20（データ・IF §15.10）: 新規・削除は操作ID をつけて送る。変更は今どおり
  async saveCredentialEmailTemplate(payload: { id?: string; name: string; subject: string; body: string }): Promise<import('../types').EmailTemplate> {
    return this.saveTemplateVia('saveCredentialEmailTemplate', payload);
  }

  async deleteCredentialEmailTemplate(id: string): Promise<{ deletedId: string }> {
    return this.submitAdminRecordedWrite('deleteCredentialEmailTemplate', { id }, `deleteCredentialEmailTemplate:${id}`);
  }

  // メールの書式の保存（3 つの画面で共通）。新規は操作ID つき。照会で戻ったときは送った内容に ID と保存日時を合わせて返す
  private async saveTemplateVia(action: string, payload: { id?: string; name: string; subject: string; body: string; category?: string }): Promise<import('../types').EmailTemplate> {
    if (payload.id) return this.callAction(action, payload);
    type R = import('../types').EmailTemplate & { created?: boolean };
    const result = await this.submitAdminCreate<R>(action, payload);
    if (result.recovered) return { ...payload, id: String(result.id || ''), savedAt: String(result.savedAt || ''), isDefault: false };
    return result;
  }

  // v376.42: 全メール種別 テンプレート管理（汎用・カテゴリ別）
  async listExportableTables(): Promise<{ tables: Array<{ name: string; kind: 'TABLE' | 'MASTER'; masterOnly: boolean; exists: boolean }>; maxRows: number }> {
    return this.callAction('listExportableTables', {});
  }

  async exportTableCsv(tableName: string, includeDeleted: boolean): Promise<{ tableName: string; filename: string; csv: string; rowCount: number; skippedDeleted: number; truncated: boolean; maxRows: number }> {
    return this.callAction('exportTableCsv', { tableName, includeDeleted });
  }

  async listRegulations(): Promise<import('../types').Regulation[]> {
    return this.callAction('listRegulations', {});
  }

  async saveRegulation(payload: Partial<import('../types').Regulation> & RecordedWriteInput): Promise<{ id: string; version: number; created: boolean } & RecordedWriteOutput> {
    // 2026-12-20 docs/340 §14: 新規は操作ID つき。更新（id あり）は 1 行の上書きなので今の送り方
    if (payload.id) return this.callAction('saveRegulation', payload);
    return this.submitRecordedWrite('saveRegulation', payload, false);
  }

  async saveRegulationsBatch(changes: Array<{ op: 'upsert' | 'delete'; item: Partial<import('../types').Regulation> }>, operationId?: string): Promise<{ applied: number; items: Array<{ id: string; op: string }> } & RecordedWriteOutput> {
    // 照会で戻ったとき（記録に items がある）もそのまま返す。画面は保存の後に一覧を読み直す
    return this.submitRecordedWrite('saveRegulationsBatch', { changes, operationId }, false);
  }

  async deleteRegulation(id: string, operationId?: string): Promise<{ id: string; deleted: boolean } & RecordedWriteOutput> {
    return this.submitRecordedWrite('deleteRegulation', { id, operationId }, false);
  }

  // 照会で戻ったとき（記録に一覧が無い）は、設定から定型文の一覧を読み直して返す（2026-12-20 docs/340 §14）
  private async withScreenTextTemplates<R extends { templates?: import('../types').ScreenTextTemplate[] }>(result: R): Promise<R & { templates: import('../types').ScreenTextTemplate[] }> {
    if (Array.isArray(result.templates)) return result as R & { templates: import('../types').ScreenTextTemplate[] };
    const settings = await this.getSystemSettings();
    return { ...result, templates: settings.screenTextTemplates ?? [] };
  }

  async saveScreenTextTemplate(payload: { id?: string; purpose: import('../types').ScreenTextTemplatePurpose; name: string; body: string; sortOrder?: number } & RecordedWriteInput): Promise<{ id: string; templates: import('../types').ScreenTextTemplate[] } & RecordedWriteOutput> {
    // 新規（id なし）は操作ID つき。編集は 1 行の上書きなので今の送り方
    if (payload.id) return this.callAction('saveScreenTextTemplate', payload);
    const raw = await this.submitRecordedWrite<typeof payload, { id: string; templates?: import('../types').ScreenTextTemplate[] } & RecordedWriteOutput>('saveScreenTextTemplate', payload, false);
    return this.withScreenTextTemplates(raw);
  }

  async deleteScreenTextTemplate(id: string, operationId?: string): Promise<{ id: string; deleted: boolean; templates: import('../types').ScreenTextTemplate[] } & RecordedWriteOutput> {
    const raw = await this.submitRecordedWrite<{ id: string; operationId?: string }, { id: string; deleted: boolean; templates?: import('../types').ScreenTextTemplate[] } & RecordedWriteOutput>('deleteScreenTextTemplate', { id, operationId }, false);
    return this.withScreenTextTemplates(raw);
  }

  async listMailTemplates(category: string): Promise<{ templates: import('../types').EmailTemplate[] }> {
    return this.callAction('listMailTemplates', { category });
  }

  async saveMailTemplate(payload: { id?: string; category: string; name: string; subject: string; body: string }): Promise<import('../types').EmailTemplate> {
    return this.saveTemplateVia('saveMailTemplate', payload);
  }

  async deleteMailTemplate(id: string): Promise<{ deletedId: string }> {
    return this.submitAdminRecordedWrite('deleteMailTemplate', { id }, `deleteMailTemplate:${id}`);
  }

  // v224: 一括メール テンプレート管理
  async getBulkMailTemplates(): Promise<import('../types').EmailTemplate[]> {
    return this.callAction('getBulkMailTemplates', {});
  }

  async saveBulkMailTemplate(payload: { id?: string; name: string; subject: string; body: string }): Promise<import('../types').EmailTemplate> {
    return this.saveTemplateVia('saveBulkMailTemplate', payload);
  }

  async deleteBulkMailTemplate(id: string): Promise<{ deletedId: string }> {
    return this.submitAdminRecordedWrite('deleteBulkMailTemplate', { id }, `deleteBulkMailTemplate:${id}`);
  }

  // v258: 論理削除
  async searchMembersForDelete(query: string): Promise<import('./api').MemberDeleteSearchResult[]> {
    return this.callAction('searchMembersForDelete', { query });
  }

  async previewDeleteMember(targetKeys: string[]): Promise<import('./api').MemberDeletePreview> {
    return this.callAction('previewDeleteMember', { targetKeys });
  }

  async executeDeleteMember(targetKeys: string[], confirmText: string): Promise<import('./api').MemberDeleteResult> {
    return this.callAction('executeDeleteMember', { targetKeys, confirmText });
  }

  async getDeleteLogs(limit = 20): Promise<import('./api').DeleteLogEntry[]> {
    return this.callAction('getDeleteLogs', { limit });
  }

  async repairDuplicateStaffRecords(): Promise<{ repaired: number }> {
    return this.callAction('repairDuplicateStaffRecords', {});
  }

  async repairTrainingApplicationApplicantIds(): Promise<{ repaired: number; skipped: number }> {
    return this.callAction('repairTrainingApplicationApplicantIds', {});
  }

  async repairMemberCareManagerDuplicates(): Promise<{ repaired: number; details: { memberId: string; careManagerNumber: string }[] }> {
    return this.callAction('repairMemberCareManagerDuplicates', {});
  }

  // ---- v295: 役員管理マスタ ----

  async getOfficerMasterData(): Promise<import('../shared/types').OfficerMasterData> {
    return this.callAction('getOfficerMasterData', this.memberSessionPayload());
  }

  async saveOrganization(payload: { organizationCode: string; organizationName: string; organizationType?: string; displayOrder?: number; allOfficerVisible?: boolean; enabled?: boolean }): Promise<{ organizationCode: string; created?: boolean }> {
    return this.callAction('saveOrganization', payload);
  }

  async deleteOrganization(payload: { organizationCode: string }): Promise<{ deleted: boolean; organizationCode: string } & RecordedWriteOutput> {
    return this.submitContentKeyedWrite('deleteOrganization', payload);
  }

  async saveOfficerRole(payload: { roleCode: string; roleName: string; organizationCode: string; isChairman?: boolean; displayOrder?: number; enabled?: boolean }): Promise<{ roleCode: string; created?: boolean }> {
    return this.callAction('saveOfficerRole', payload);
  }

  async deleteOfficerRole(payload: { roleCode: string }): Promise<{ deleted: boolean; roleCode: string } & RecordedWriteOutput> {
    return this.submitContentKeyedWrite('deleteOfficerRole', payload);
  }

  async savePaymentType(payload: { typeCode: string; typeName: string; scope?: string; displayOrder?: number; enabled?: boolean }): Promise<{ typeCode: string; created?: boolean }> {
    return this.callAction('savePaymentType', payload);
  }

  async deletePaymentType(payload: { typeCode: string }): Promise<{ deleted: boolean; typeCode: string } & RecordedWriteOutput> {
    return this.submitContentKeyedWrite('deletePaymentType', payload);
  }

  async saveWorkCategory(payload: { categoryCode: string; categoryName: string; organizationCode: string; unitPrice: number; displayOrder?: number; enabled?: boolean }): Promise<{ categoryCode: string; created?: boolean }> {
    return this.callAction('saveWorkCategory', payload);
  }

  async deleteWorkCategory(payload: { categoryCode: string }): Promise<{ deleted: boolean; categoryCode: string } & RecordedWriteOutput> {
    return this.submitContentKeyedWrite('deleteWorkCategory', payload);
  }

  // ---- v295: 役員割当て管理 ----

  async getOfficerManagementData(): Promise<import('../shared/types').OfficerManagementData> {
    return this.callAction('getOfficerManagementData', {});
  }

  async updateOfficerLinkage(payload: { officerId: string; newMemberId?: string; newStaffId?: string }): Promise<{ updated: boolean; officerId: string; counts?: Record<string, number> } & RecordedWriteOutput> {
    return this.submitContentKeyedWrite('updateOfficerLinkage', payload);
  }

  async assignOfficer(payload: { memberId?: string; staffId?: string; roleCode: string; appointedDate?: string; note?: string }): Promise<{ officerId: string } & RecordedWriteOutput> {
    return this.submitContentKeyedWrite('assignOfficer', payload);
  }

  async resignOfficer(payload: { officerId: string; resignationDate?: string }): Promise<{ resigned: boolean; officerId: string; resignationDate?: string } & RecordedWriteOutput> {
    return this.submitContentKeyedWrite('resignOfficer', payload);
  }

  async updateOfficerRecord(payload: { officerId: string; roleCode?: string; appointedDate?: string; resignationDate?: string; note?: string }): Promise<{ updated: boolean; officerId: string }> {
    return this.callAction('updateOfficerRecord', payload);
  }

  // ---- v295: 振込口座管理（管理者用）----

  async getAdminBankAccount(payload: { memberId?: string; staffId?: string }): Promise<import('../shared/types').BankAccount | null> {
    return this.callAction('getAdminBankAccount', payload);
  }

  async saveAdminBankAccount(payload: import('../shared/types').SaveBankAccountPayload & RecordedWriteInput): Promise<BankAccountWriteResult> {
    return this.submitRecordedWrite('saveAdminBankAccount', payload, false);
  }

  async deleteAdminBankAccount(payload: { memberId?: string; staffId?: string } & RecordedWriteInput): Promise<{ deleted: boolean; accountId?: string } & RecordedWriteOutput> {
    return this.submitRecordedWrite('deleteAdminBankAccount', payload, false);
  }

  // ---- v295: 支払い履歴管理 ----

  async getPaymentHistory(payload?: { memberId?: string; staffId?: string }): Promise<import('../shared/types').PaymentRecord[]> {
    return new Promise((resolve, reject) => {
      if (typeof google === 'undefined' || !google.script) { reject(new Error(GAS_RUNTIME_REQUIRED_MESSAGE)); return; }
      google.script.run
        .withSuccessHandler((result: string) => {
          try { const p = JSON.parse(result); if (p.success) resolve(p.data); else reject(new Error(p.error || 'API Error')); }
          catch { reject(new Error('Failed to parse response from GAS')); }
        })
        .withFailureHandler((error: Error) => reject(error))
        .processApiRequest('getPaymentHistory', withPreviewRole(JSON.stringify(payload || {})));
    });
  }

  async savePayment(payload: import('../shared/types').SavePaymentPayload): Promise<{ paymentId: string; totalAmount?: number; lineCount?: number; paidClaimCount?: number } & RecordedWriteOutput> {
    return this.submitContentKeyedWrite('savePayment', payload);
  }

  async deletePayment(payload: { paymentId: string }): Promise<{ deleted: boolean; paymentId: string; revertedClaimCount?: number } & RecordedWriteOutput> {
    return this.submitContentKeyedWrite('deletePayment', payload);
  }

  // ---- v295: 会員自己サービス（役員のみ）----

  async getMyOfficerStatus(): Promise<import('../shared/types').MemberOfficerStatus> {
    return this.callAction('getMyOfficerStatus', this.memberSessionPayload());
  }

  async getMyClaims(): Promise<import('../shared/types').ClaimRecord[]> {
    return this.callAction('getMyClaims', this.memberSessionPayload());
  }

  async submitClaim(payload: import('../shared/types').SaveClaimPayload & RecordedWriteInput): Promise<{ claimId: string; created?: boolean } & RecordedWriteOutput> {
    return this.submitRecordedWrite('submitClaim', payload, true);
  }

  async deleteMyClaim(payload: { claimId: string } & RecordedWriteInput): Promise<{ deleted: boolean; claimId: string } & RecordedWriteOutput> {
    return this.submitRecordedWrite('deleteMyClaim', payload, true);
  }

  async uploadClaimAttachment(payload: { claimId?: string; base64: string; filename: string; mimeType: string } & RecordedWriteInput): Promise<ClaimAttachmentUploadResult> {
    type Raw = Partial<import('../shared/types').ClaimAttachment> & RecordedWriteOutput & { sharingFailed?: boolean };
    const raw = await this.submitRecordedWrite<typeof payload, Raw>('uploadClaimAttachment', payload, true);
    // 照会で戻ったとき（記録にファイル名・URL が無い）は、選んだファイルの名前で表示し、リンクは一覧を読み直すまで開けない
    return {
      name: raw.name || payload.filename,
      url: raw.url || '',
      fileId: String(raw.fileId || ''),
      mimeType: raw.mimeType || payload.mimeType,
      uploadedAt: raw.uploadedAt || '',
      operationId: raw.operationId,
      alreadyApplied: raw.alreadyApplied,
      recovered: raw.recovered,
      sharingFailed: raw.sharingFailed,
    };
  }

  async removeClaimAttachment(payload: { claimId: string; fileId: string } & RecordedWriteInput): Promise<{ removed: boolean; fileId: string; fileTrashFailed?: boolean } & RecordedWriteOutput> {
    return this.submitRecordedWrite('removeClaimAttachment', payload, true);
  }

  async getClaims(payload?: { status?: string; memberId?: string; staffId?: string }): Promise<import('../shared/types').ClaimRecord[]> {
    return new Promise((resolve, reject) => {
      if (typeof google === 'undefined' || !google.script) { reject(new Error(GAS_RUNTIME_REQUIRED_MESSAGE)); return; }
      google.script.run
        .withSuccessHandler((r: string) => { try { const p = JSON.parse(r); if (p.success) resolve(p.data); else reject(new Error(p.error || 'API Error')); } catch { reject(new Error('Failed to parse response from GAS')); } })
        .withFailureHandler((e: Error) => reject(e))
        .processApiRequest('getClaims', withPreviewRole(JSON.stringify(payload || {})));
    });
  }

  async approveClaim(payload: { claimId: string } & RecordedWriteInput): Promise<{ approved: boolean; claimId: string } & RecordedWriteOutput> {
    return this.submitRecordedWrite('approveClaim', payload, false);
  }

  async rejectClaim(payload: { claimId: string; reason: string } & RecordedWriteInput): Promise<{ rejected: boolean; claimId: string } & RecordedWriteOutput> {
    return this.submitRecordedWrite('rejectClaim', payload, false);
  }

  async adminDeleteClaim(payload: { claimId: string } & RecordedWriteInput): Promise<{ deleted: boolean; claimId: string } & RecordedWriteOutput> {
    return this.submitRecordedWrite('adminDeleteClaim', payload, false);
  }

  // v372: 名簿出力 Visual Template Designer
  async getRosterFieldDictionary(): Promise<import('../types').RosterFieldDef[]> {
    return this.callAction('getRosterFieldDictionary', {});
  }

  async getRosterDesignerData(payload: { memberTypes?: string[]; memberStatus?: string; year?: number; outputUnit?: import('../types').RosterOutputUnit }): Promise<{ rows: import('../types').RosterDesignerRow[]; years: number[]; year: number; outputUnit?: import('../types').RosterOutputUnit }> {
    return this.callAction('getRosterDesignerData', payload);
  }

  async loadRosterTemplatesV2(): Promise<{ templates: import('../types').RosterTemplateV2[] }> {
    return this.callAction('loadRosterTemplatesV2', {});
  }

  async saveRosterTemplateV2(template: import('../types').RosterTemplateV2): Promise<{ ok: boolean; templates: import('../types').RosterTemplateV2[] }> {
    return this.callAction('saveRosterTemplateV2', { template });
  }

  async deleteRosterTemplateV2(id: string): Promise<{ ok: boolean; templates: import('../types').RosterTemplateV2[] }> {
    return this.callAction('deleteRosterTemplateV2', { id });
  }

  async duplicateRosterTemplateV2(id: string, operationId?: string): Promise<{ ok: boolean; id?: string; templates: import('../types').RosterTemplateV2[] } & RecordedWriteOutput> {
    // 2026-12-20 docs/340 §14: 複製は書式を 1 つ足すので操作ID つき。照会で戻ったとき（記録に一覧が無い）は一覧を読み直す
    const raw = await this.submitRecordedWrite<{ id: string; operationId?: string }, { ok: boolean; id?: string; templates?: import('../types').RosterTemplateV2[] } & RecordedWriteOutput>('duplicateRosterTemplateV2', { id, operationId }, false);
    if (Array.isArray(raw.templates)) return { ...raw, templates: raw.templates };
    const loaded = await this.loadRosterTemplatesV2();
    return { ...raw, templates: loaded.templates };
  }

  // v374.1: 公式LINE投稿依頼
  async listLinePostRequests(payload: { status?: LinePostStatus | ''; targetType?: LinePostTargetType | ''; keyword?: string; limit?: number }) {
    return this.callAction<{ items: LinePostRequest[]; total: number; hasMore?: boolean; canManage?: boolean }>('listLinePostRequests', payload);
  }
  async getLinePostRequest(id: string) {
    return this.callAction<{ item: LinePostRequest }>('getLinePostRequest', { id });
  }
  async getOperationResult(operationId: string): Promise<OperationLookup<Record<string, unknown>>> {
    return this.callAction('getOperationResult', { operationId });
  }
  async saveLinePostRequest(payload: {
    operationId?: string;
    id?: string;
    text: string;
    trainingApplyUrl?: string;
    attachmentUrl?: string;
    attachmentKind?: LinePostAttachmentKind;
    attachmentName?: string;
    targetType: LinePostTargetType;
    targetId?: string;
    memo?: string;
    clearAttachment?: boolean;
    submitRequest?: boolean;
  }): Promise<LinePostWriteResult> {
    // 下書きの編集は 1 行の上書き（操作記録の対象外・データ・IF §15.1）。新規だけ操作ID をつけて送る
    if (payload.id) {
      const { operationId: _unused, ...rest } = payload;
      return this.callAction<LinePostWriteResult>('saveLinePostRequest', rest);
    }
    return submitWithOutcomeCheck(payload, {
      send: (p) => this.callAction<LinePostWriteResult>('saveLinePostRequest', p),
      lookup: (operationId) => this.getOperationResult(operationId) as Promise<OperationLookup<LinePostWriteResult>>,
    });
  }
  async uploadLinePostAttachment(payload: { base64: string; mimeType: string; fileName: string }) {
    return this.callAction<LinePostAttachmentUploadResult>('uploadLinePostAttachment', payload);
  }
  async transitionLinePostRequest(payload: { id: string; action: 'request' | 'post' | 'withdraw' }): Promise<LinePostWriteResult> {
    return submitWithOutcomeCheck(payload as { id: string; action: 'request' | 'post' | 'withdraw'; operationId?: string }, {
      send: (p) => this.callAction<LinePostWriteResult>('transitionLinePostRequest', p),
      lookup: (operationId) => this.getOperationResult(operationId) as Promise<OperationLookup<LinePostWriteResult>>,
    });
  }
  async deleteLinePostRequest(id: string) {
    type DeleteResult = { ok: boolean; id: string; operationId?: string; alreadyApplied?: boolean };
    return submitWithOutcomeCheck({ id } as { id: string; operationId?: string }, {
      send: (p) => this.callAction<DeleteResult>('deleteLinePostRequest', p),
      lookup: (operationId) => this.getOperationResult(operationId) as Promise<OperationLookup<DeleteResult>>,
    });
  }

  async getSharedMemo(key: string): Promise<SharedMemo> {
    return this.callAction('getSharedMemo', { key });
  }

  async saveSharedMemo(key: string, content: string, version: number): Promise<SharedMemoSaveResult> {
    return this.callAction('saveSharedMemo', { key, content, version });
  }

  async saveMyBankAccount(payload: Omit<import('../shared/types').SaveBankAccountPayload, 'memberId'> & RecordedWriteInput): Promise<BankAccountWriteResult> {
    return this.submitRecordedWrite('saveMyBankAccount', payload, true);
  }
}

// --- GCP Implementation (docs/250 Phase 1: transport の器のみ・実 API 接続は Phase 2) ---
const GCP_RUNTIME_NOT_IMPLEMENTED_MESSAGE =
  'GCP API runtime は未実装です（docs/250 Phase 2 で接続予定）。現行の GAS 版をご利用ください。';

// declaration merging: 実装本体は下の stub 導出ループが張るため、型面だけ ApiClient を満たす。
interface GcpApiClient extends ApiClient {}
class GcpApiClient {
  /** Phase 2 で Cloud Run API への Authorization 付与に使用する（現段階では保持のみ） */
  memberSessionToken: string | null = null;
  /** GCP runtime 専用の API base URL（Phase 2 で fetch 先として使用） */
  readonly apiBaseUrl: string;

  // parameter property は Node --experimental-strip-types 非対応構文のため使わない（unit test で import するため）
  constructor(apiBaseUrl: string) {
    this.apiBaseUrl = apiBaseUrl;
  }

  setMemberSessionToken(token: string | null): void {
    this.memberSessionToken = token;
  }

  // docs/250 Phase 3: read-only action に限る fetch transport（PHASE3_DESIGN §3）。
  // allowlist（GCP_READ_ACTIONS）外は callGcpApi 側で deny-by-default reject するため、
  // ApiClient interface の各 method は下の stub 導出ループの「未実装」reject のまま変わらない。
  // member read 拡張（PHASE3_DESIGN §6）はこの呼び口に Authorization を差し替えて使う。
  callAction<T>(action: string, payload: unknown): Promise<T> {
    return callGcpApi<T>(action, payload, {
      apiRuntime: 'gcp',
      apiBaseUrl: this.apiBaseUrl,
      apiAuthToken: typeof window !== 'undefined' ? window.__APP_CONFIG__?.apiAuthToken : undefined,
    });
  }
}
// ApiClient 全 method の stub を GasApiClient の prototype から導出して張る。
// 手書きの写経をしないことで、interface へ method が増えても GCP 側が型ごと追随し
// keep-list ドリフト（feedback_admin_editor_keep_list と同種）を起こさない。
for (const name of Object.getOwnPropertyNames(GasApiClient.prototype)) {
  if (name === 'constructor') continue;
  if (Object.prototype.hasOwnProperty.call(GcpApiClient.prototype, name)) continue;
  (GcpApiClient.prototype as unknown as Record<string, unknown>)[name] =
    function gcpRuntimeNotImplemented(): Promise<never> {
      return Promise.reject(new Error(GCP_RUNTIME_NOT_IMPLEMENTED_MESSAGE));
    };
}

// --- Runtime selection (docs/250 Phase 1: GAS / GCP transport 分離) ---
export type ApiRuntime = 'gas' | 'gcp';

export interface AppRuntimeConfig {
  apiRuntime?: ApiRuntime;
  /** GCP runtime 専用の API base URL。GAS 配信では設定しない */
  apiBaseUrl?: string;
  /** GCP runtime のローカル検証専用 Bearer token。build 生成物には決して注入しない（PHASE3_DESIGN §3） */
  apiAuthToken?: string;
}

declare global {
  interface Window {
    __APP_CONFIG__?: AppRuntimeConfig;
  }
}

// 既定は 'gas'（現行本番）。'gcp' は config で明示された場合のみ選択する。
export function createApiClient(config?: AppRuntimeConfig): ApiClient {
  if (config?.apiRuntime === 'gcp') {
    return new GcpApiClient(config.apiBaseUrl || '');
  }
  return new GasApiClient();
}

// GAS 配信時は build 時に window.__APP_CONFIG__={apiRuntime:'gas'} が注入される（scripts/compress-html.mjs）。
// 未注入の環境（vite dev 等）でも既定 'gas' に fallback するため従来挙動と同一。
// ローカルモック運用は廃止済みのため、GAS 実行環境外では従来どおり実行時エラーとなる。
export const api: ApiClient = createApiClient(typeof window !== 'undefined' ? window.__APP_CONFIG__ : undefined);

// ── ロール視点プレビュー（MASTER 専用） ───────────────────────────────────
// 2026-10-10: 以前はここで書き込み系 API をクライアント側で止める「閲覧のみ」だった。
// プレビューはそのロールで実際に操作して確かめるためのものなので、止めるのをやめ、
// サーバーがそのロールの権限で判定・実行する方式へ改めた（shared/api-base.ts withPreviewRole /
// gas-src buildPreviewAdminSession_）。callApi を直接使う画面は止められておらず、
// 「閲覧のみ」と表示しながら変更申請の承認が実行されていた（docs/302 §2）。
