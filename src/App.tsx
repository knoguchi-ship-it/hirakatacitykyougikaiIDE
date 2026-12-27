import React, { useState, useEffect, useMemo, useRef, useCallback, useDeferredValue } from 'react';
import { memberTypeLabel as sharedMemberTypeLabel } from './shared/memberTypes.mjs';
import { setMemberTypeMaster, getMemberTypeMaster, useMemberTypeMaster } from './shared/memberTypeMaster';
import { masterLabel, setMasterOptions, useMasterOptions } from './shared/masterOptions';
import { takeAdminBoot, refreshNoticeAgeMinutes } from './utils/adminBoot';
import { KeepAliveHostContext, type KeepAliveHost, type KeepAliveRefreshState } from './shared/viewKeepAlive';
import { getDataGeneration, getWritesInFlight, msSinceLastApiFailure, PREFETCH_PAUSE_AFTER_FAILURE_MS, shouldRevalidateOnReturn, subscribeApiActivity, waitForWritesIdle, type ViewDataStamp } from './shared/dataGeneration';
import { computeTenureYears } from './shared/memberTenure';
import Sidebar from './components/Sidebar';
import RolePreviewBar from './components/RolePreviewBar';
import MemberBatchEditor from './MemberBatchEditor';
import MemberForm from './components/MemberForm';
import TrainingManagement from './components/TrainingManagement';
import TrainingApply from './components/TrainingApply';
import AnnualFeeManagement from './components/AnnualFeeManagement';
import BulkMailSender from './components/BulkMailSender';
import RosterDesigner from './components/RosterDesigner';
import MailingListExport from './components/MailingListExport';
import LinePostConsole from './components/LinePostConsole';
import OfficerMasterSettings from './components/OfficerMasterSettings';
import OfficerManagement from './components/OfficerManagement';
import PaymentHistoryConsole from './components/PaymentHistoryConsole';
import ClaimManagementConsole from './components/ClaimManagementConsole';
import MemberDeleteConsole from './components/MemberDeleteConsole';
import DataExportConsole from './components/DataExportConsole';
import ChangeRequestConsole from './components/ChangeRequestConsole';
import { RoleManagementPanel } from './components/RoleManagementPanel';
import MemberDetailAdmin from './components/MemberDetailAdmin';
import StaffDetailAdmin from './components/StaffDetailAdmin';
import { AdminDashboardData, AdminDashboardMemberRow, AdminDashboardStaffRow, AdminPermissionData, AdminPermissionEntry, AdminPermissionLevel, Member, MemberType, Staff, StaffRole, SystemSettings, Training, TrainingFieldConfig, DEFAULT_FIELD_CONFIG, RoleDefinition, MenuRegistryEntry, Regulation, ScreenTextTemplate, ScreenTextTemplatePurpose } from './types';
import { TRAINING_OPTIONAL_FIELD_DEFS } from './components/TrainingManagement';
import { api, type AdminLoginResult, type MemberLoginResult, type MemberPortalLookup } from './services/api';
import { useRetainedOperationIds, useSubmitGuard } from './shared/useSubmitGuard';
import { createOperationIdKeeper, createSubmitGuard } from './shared/operationOutcome';
import ScreenTextTemplatePicker from './components/ScreenTextTemplatePicker';
import { canAccessMenu, canUseLinePost, canManageLinePost } from './shared/rbac-util';
import { callApi, setApiPreviewRole } from './shared/api-base';
import { callWithConnectionRetry, isConnectionGaveUp } from './shared/connectionRetry';
import ConnectionRetryNotice from './components/ConnectionRetryNotice';
import PublicAssetFolderSetup from './components/PublicAssetFolderSetup';
import { EmailCard, MailCategoryPicker, MailGroupHeader, MasterOffBanner, ToggleSwitch } from './components/EmailSettingsCard';
import type { MailCategoryKey } from './shared/mailCategories';
import MailTemplateManager from './components/MailTemplateManager';
import { computeMemberFiscalStatus } from './shared/memberFiscalStatus.mjs';
import { matchesSearchQuery } from './utils/search';
import { DEFAULT_WITHDRAWAL_CONFIRMATION_ITEMS, normalizeWithdrawalConfirmationItems, type WithdrawalConfirmationItem } from './shared/withdrawalConfirmation';
import { MAIL_DELIVERY_OPTIONS, resolveMailDeliveryState, type MailDeliveryState } from './shared/mailDeliveryState';
import { formatTrainingDateJa } from './shared/trainingDate.mjs';

type Role = 'ADMIN' | 'MEMBER';
type View = 'profile' | 'training-apply' | 'admin' | 'annual-fee-manage' | 'training-manage' | 'bulk-mail' | 'roster-export' | 'mailing-list-export' | 'template-help' | 'member-detail' | 'staff-detail' | 'system-permissions' | 'admin-settings' | 'member-delete' | 'change-requests' | 'officer-management' | 'payment-history' | 'claim-management' | 'line-post' | 'data-export' | 'no-admin-access';
type AuthTab = 'member' | 'admin';
type PendingAnnualFeeAction = { type: 'view'; view: View } | { type: 'logout' } | null;
type MemberListFilter = 'ALL' | string;
type MemberStatusFilter = 'ALL' | 'ACTIVE' | 'WITHDRAWAL_SCHEDULED' | 'WITHDRAWN' | 'TRANSFERRED';
type MemberSortKey = 'memberId' | 'displayName' | 'memberType' | 'trainingCount' | 'tenure' | 'status';
type MemberSortDir = 'asc' | 'desc';
type DisplayMemberStatus = Exclude<MemberStatusFilter, 'ALL'>;
type AppShellMode = 'integrated' | 'member' | 'admin';
type AdminMemberViewMode = 'all' | 'business';
type StaffStatus = 'ENROLLED' | 'LEFT';
type BusinessStaffRoleFilter = 'ALL' | StaffRole;
type BusinessStaffStatusFilter = 'ALL' | StaffStatus;
type BusinessStaffDraft = {
  name: string;
  kana: string;
  email: string;
  role: StaffRole;
  status: StaffStatus;
  mailingPreference: string;
};
type BusinessStaffDirectoryMember = Pick<Member, 'id' | 'officeName' | 'officeNumber'>;
type BusinessStaffDirectoryRow = {
  member: BusinessStaffDirectoryMember;
  staff: Staff;
  dashboardRow?: AdminDashboardMemberRow;
  draft: BusinessStaffDraft;
  original: BusinessStaffDraft;
  fiscalStatus: StaffStatus | null;
  searchableValues: unknown[];
};
const DEFAULT_MEMBER_PAGE_SIZE = 50;
const getFiscalYearForDate = (date: Date) => (date.getMonth() < 3 ? date.getFullYear() - 1 : date.getFullYear());
const DEFAULT_MEMBER_FISCAL_YEAR_FILTER = getFiscalYearForDate(new Date()).toString();
const DEFAULT_MEMBER_STATUS_FILTER: MemberStatusFilter = 'ACTIVE';
const parseDateString = (value?: string): Date | null => {
  const text = String(value || '').trim();
  if (!text) return null;

  const ymdMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymdMatch) {
    const [, y, m, d] = ymdMatch;
    const parsed = new Date(Number(y), Number(m) - 1, Number(d), 12, 0, 0, 0);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;

  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 12, 0, 0, 0);
};

const getFiscalYearBounds = (fiscalYear: number) => ({
  start: new Date(fiscalYear, 3, 1, 12, 0, 0, 0),
  end: new Date(fiscalYear + 1, 2, 31, 12, 0, 0, 0),
});

// システム設定は画面で編集したキーだけを送る。未変更キーを同時編集で上書きしないため、
// 比較対象は最後にサーバーから取得・保存した設定だけに限定する。
const buildSystemSettingsPatch = (baseline: SystemSettings | null, candidate: SystemSettings): Partial<SystemSettings> => {
  const patch: Partial<SystemSettings> = {};
  (Object.keys(candidate) as Array<keyof SystemSettings>).forEach((key) => {
    if (!baseline || JSON.stringify(candidate[key]) !== JSON.stringify(baseline[key])) {
      patch[key] = candidate[key] as never;
    }
  });
  return patch;
};

// 日付文字列を 'YYYY-MM-DD'（不正/空は ''）へ正規化。単一情報源 computeMemberFiscalStatus 入力用。
const toIsoDateString = (value?: string): string => {
  const d = parseDateString(value);
  if (!d) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// v376.46: 会計年度ステータス判定は単一情報源 computeMemberFiscalStatus に委譲（宛先リストと同一ロジック）。
const getMemberStatusAtFiscalYear = (
  member: AdminDashboardMemberRow,
  fiscalYear: number | null,
  currentFiscalYear: number,
): DisplayMemberStatus | null => {
  if (fiscalYear === null) return member.status;
  const r = computeMemberFiscalStatus(
    { status: member.status, joinedDate: toIsoDateString(member.joinedDate), withdrawnDate: toIsoDateString(member.withdrawnDate) },
    fiscalYear,
    currentFiscalYear,
  );
  return r.status === 'NOT_IN_YEAR' ? null : (r.status as DisplayMemberStatus);
};

const getStaffStatusAtFiscalYear = (
  staff: Staff,
  fiscalYear: number | null,
  currentFiscalYear: number,
): 'ENROLLED' | 'LEFT' | null => {
  if (fiscalYear === null) return staff.status === 'LEFT' ? 'LEFT' : 'ENROLLED';

  const joined = parseDateString(staff.joinedDate);
  const { start, end } = getFiscalYearBounds(fiscalYear);
  if (joined && joined > end) return null;

  const withdrawn = parseDateString(staff.withdrawnDate);
  if (withdrawn) {
    if (withdrawn < start) return null;
    if (withdrawn <= end) return 'LEFT';
  }

  if (staff.status === 'LEFT' && !withdrawn) {
    return 'LEFT';
  }

  return 'ENROLLED';
};

interface LoginIdentity {
  id: string;
  label: string;
  memberId: string;
  staffId?: string;
  type: MemberType;
  staffRole?: 'REPRESENTATIVE' | 'ADMIN' | 'STAFF';
}

interface AuthenticatedContext {
  memberId: string;
  staffId?: string;
  memberPortalLoginId?: string;
}

const isActiveMemberIdentity = (member: Member): boolean => member.status !== 'WITHDRAWN' && member.status !== 'TRANSFERRED';

const isActiveStaffIdentity = (staff: NonNullable<Member['staff']>[number]): boolean => staff.status !== 'LEFT';

// 名称は M_職員権限 / M_職員状態（src/shared/masterOptions.ts）
const businessStaffRoleLabel = (role: StaffRole): string => masterLabel('M_職員権限', role);
const businessStaffStatusLabel = (status: StaffStatus): string => masterLabel('M_職員状態', status);
const businessStaffMailingPreferenceLabel = (preference: string): string => (preference === 'NO' ? '配信しない' : '配信する');

const normalizeBusinessStaffDraft = (staff: Staff): BusinessStaffDraft => ({
  name: staff.name || [staff.lastName, staff.firstName].filter(Boolean).join(' '),
  kana: staff.kana || [staff.lastKana, staff.firstKana].filter(Boolean).join(' '),
  email: staff.email || '',
  role: (staff.role || 'STAFF') as StaffRole,
  status: (staff.status === 'LEFT' ? 'LEFT' : 'ENROLLED') as StaffStatus,
  mailingPreference: staff.mailingPreference === 'NO' ? 'NO' : 'YES',
});

const mapAdminDashboardStaffRow = (row: AdminDashboardStaffRow): { member: BusinessStaffDirectoryMember; staff: Staff } => ({
  member: {
    id: row.memberId,
    officeName: row.officeName || '',
    officeNumber: row.officeNumber || '',
  },
  staff: {
    id: row.staffId,
    careManagerNumber: row.careManagerNumber || '',
    lastName: row.lastName || '',
    firstName: row.firstName || '',
    lastKana: row.lastKana || '',
    firstKana: row.firstKana || '',
    name: row.name || [row.lastName, row.firstName].filter(Boolean).join(' '),
    kana: row.kana || [row.lastKana, row.firstKana].filter(Boolean).join(' '),
    email: row.email || '',
    role: (row.role || 'STAFF') as StaffRole,
    status: row.status === 'LEFT' ? 'LEFT' : 'ENROLLED',
    joinedDate: row.joinedDate || '',
    withdrawnDate: row.withdrawnDate || '',
    mailingPreference: row.mailingPreference || 'YES',
  },
});

const businessStaffDraftEquals = (a: BusinessStaffDraft, b: BusinessStaffDraft): boolean => (
  a.name.trim() === b.name.trim()
  && a.kana.trim() === b.kana.trim()
  && a.email.trim() === b.email.trim()
  && a.role === b.role
  && a.status === b.status
  && a.mailingPreference === b.mailingPreference
);

declare global {
  interface Window {
    google?: any;
  }
}

const buildLoginIdentities = (members: Member[]): LoginIdentity[] =>
  members.flatMap((member): LoginIdentity[] => {
    if (!isActiveMemberIdentity(member)) {
      return [];
    }
    if (member.type !== MemberType.BUSINESS) {
      return [{
        id: member.id,
        label: `${sharedMemberTypeLabel(member.type)}: ${member.lastName} ${member.firstName}`,
        memberId: member.id,
        type: member.type,
      }];
    }
    return (member.staff || []).filter(isActiveStaffIdentity).map((staff) => ({
      id: `${member.id}-${staff.id}`,
      label: `${sharedMemberTypeLabel(MemberType.BUSINESS)}: ${member.officeName} - ${staff.name} (${businessStaffRoleLabel(staff.role)})`,
      memberId: member.id,
      staffId: staff.id,
      staffRole: staff.role,
      type: MemberType.BUSINESS,
    }));
  });

// v376.64: 会費設定（画面入力の初期値。実値は GAS の M_会員種別.年会費金額 が正本）

// 2026-10-19: 会費欄の種別・名称・既定額は M_会員種別（src/shared/memberTypeMaster.ts）から描く

// 2026-10-26: 設定から、用途ごとに選ばれている定型文の ID を取り出す（保存済みの選択）
const screenTextTemplateIdsOf = (src: Partial<SystemSettings>): Record<ScreenTextTemplatePurpose, string> => ({
  COMPLETION_GUIDANCE_SENT: src.publicPortalCompletionGuidanceTemplateIdWhenCredentialSent ?? '',
  COMPLETION_GUIDANCE_NOT_SENT: src.publicPortalCompletionGuidanceTemplateIdWhenCredentialNotSent ?? '',
  COMPLETION_LOGIN_INFO_SENT: src.publicPortalCompletionLoginInfoTemplateIdWhenCredentialSent ?? '',
  COMPLETION_LOGIN_INFO_NOT_SENT: src.publicPortalCompletionLoginInfoTemplateIdWhenCredentialNotSent ?? '',
});

// 2026-10-25 docs/313: 文面（見出し・説明・ボタン名・案内文）の既定は持たない。DB が正本で、見出しは空欄で保存できない・案内文は定型文から選ぶ。
// ここにあるのは表示する・しないの初期値だけ。
const PUBLIC_PORTAL_DEFAULTS = {
  // 既定は空。URL はコードではなく設定（T_システム設定）で持つ。空ならリンクを出さない。
  privacyPolicyUrl: '',
  heroBadgeEnabled: false,
  heroDescriptionEnabled: false,
  membershipBadgeEnabled: true,
  membershipTitleEnabled: true,
  membershipDescriptionEnabled: true,
  completionGuidanceVisible: true,
  completionLoginInfoBlockVisible: true,
  completionLoginInfoVisible: true,
  trainingBadgeEnabled: true,
  trainingTitleEnabled: true,
  trainingDescriptionEnabled: true,
  memberUpdateMenuEnabled: true,
  memberUpdateBadgeEnabled: true,
  memberUpdateTitleEnabled: true,
  memberUpdateDescriptionEnabled: true,
  withdrawalMenuEnabled: true,
  withdrawalBadgeEnabled: true,
  withdrawalTitleEnabled: true,
  withdrawalDescriptionEnabled: true,
} as const;

const ADMIN_SETTINGS_SECTION_CLASS = 'rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden';

// v319: パンくずマップ（グループ名 › コンソール名）
const BREADCRUMB_MAP: Record<string, { group: string; label: string }> = {
  'admin':              { group: '会員管理',   label: '会員一覧' },
  'member-detail':      { group: '会員管理',   label: '会員詳細' },
  'staff-detail':       { group: '会員管理',   label: '事業所職員詳細' },
  'change-requests':    { group: '会員管理',   label: '変更申請管理' },
  'annual-fee-manage':  { group: '財務・帳票', label: '年会費管理' },
  'payment-history':    { group: '財務・帳票', label: '支払い履歴管理' },
  'claim-management':   { group: '財務・帳票', label: '請求管理' },
  'roster-export':      { group: '財務・帳票', label: '名簿出力' },
  'mailing-list-export':{ group: '財務・帳票', label: '宛名リスト出力' },
  'template-help':      { group: '財務・帳票', label: 'テンプレートヘルプ' },
  'training-manage':    { group: '研修・通知', label: '研修管理' },
  'bulk-mail':          { group: '研修・通知', label: '一括メール送信' },
  'line-post':          { group: '研修・通知', label: '📱 公式LINE投稿依頼' },
  'officer-management': { group: '組織管理',   label: '役員管理' },
  'admin-settings':     { group: 'システム',   label: 'システム設定' },
  'system-permissions': { group: 'システム',   label: '権限管理' },
  'member-delete':      { group: 'システム',   label: 'データ管理' },
  'data-export':        { group: 'システム',   label: 'データ出力（CSV）' },
  'no-admin-access':    { group: '管理画面',   label: '利用できる画面がありません' },
};

type AdminSettingsSectionProps = {
  id: string;
  title: string;
  description: string;
  badge?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
};

const AdminSettingsSection: React.FC<AdminSettingsSectionProps> = ({
  id,
  title,
  description,
  badge,
  defaultOpen = false,
  children,
}) => (
  <details id={id} open={defaultOpen} className={`${ADMIN_SETTINGS_SECTION_CLASS} group scroll-mt-24`}>
    <summary className="list-none cursor-pointer px-5 py-4 sm:px-6 sm:py-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold text-slate-900 sm:text-lg">{title}</h3>
            {badge && (
              <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                {badge}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm leading-6 text-slate-600">{description}</p>
        </div>
        <span className="mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-500 transition group-open:rotate-180">
          <svg viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4" aria-hidden="true">
            <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.168l3.71-3.938a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z" clipRule="evenodd" />
          </svg>
        </span>
      </div>
    </summary>
    <div className="border-t border-slate-200 px-5 py-5 sm:px-6 sm:py-6">{children}</div>
  </details>
);

// 2026-12-27 TRD §1.3.2・docs/341: メニューを切り替えても待たない。
// データを自分で取る画面は、一度組み立てたら別のメニューへ移っても消さずに隠す（keep-alive）。
const KEEP_ALIVE_VIEWS: readonly View[] = [
  'change-requests', 'annual-fee-manage', 'payment-history', 'claim-management', 'roster-export',
  'mailing-list-export', 'officer-management', 'bulk-mail', 'line-post', 'member-delete', 'data-export',
];
const isKeepAliveView = (view: string): view is View => (KEEP_ALIVE_VIEWS as readonly string[]).includes(view);
// 先読み（docs/341 §3.3）: 最初の画面が出て手が空いたら、許可された画面を隠したまま組み立てる。遅い画面から。
// データ管理は開いてから検索する画面なので先読みしない。問題が出たら PREFETCH_ENABLED を false にしてリリースする。
const PREFETCH_ENABLED = true;
// 3 つの web アプリはデプロイした人として実行するので、同時実行の上限（1 人 30 本）は利用者全員と定期実行の合計。1 画面ずつ取る（docs/341 §9 C5）
const PREFETCH_ORDER: readonly View[] = [
  'payment-history', 'claim-management', 'change-requests', 'annual-fee-manage', 'officer-management',
  'mailing-list-export', 'roster-export', 'line-post', 'bulk-mail', 'data-export',
];
const PREFETCH_CONCURRENCY = 1;
// 初めての読込の終わりを知らせない画面（一括メールなど）で先読みが止まらないための上限
const PREFETCH_READY_TIMEOUT_MS = 20 * 1000;
// renderContent が「残した画面を出す」ことを示す印（同じものかどうかで比べる）
const KEEP_ALIVE_SLOT = <React.Fragment />;
const stampNow = (): ViewDataStamp => ({ generation: getDataGeneration(), at: Date.now() });

interface KeptViewFrameProps {
  view: string;
  active: boolean;
  onLoaded: (view: string) => void;
  onRefreshState: (view: string, state: KeepAliveRefreshState) => void;
  children: React.ReactNode;
}
const KeptViewFrameInner: React.FC<KeptViewFrameProps> = ({ view, active, onLoaded, onRefreshState, children }) => {
  const host = useMemo<KeepAliveHost>(() => ({
    active,
    onLoaded: () => onLoaded(view),
    onRefreshState: (state: KeepAliveRefreshState) => onRefreshState(view, state),
  }), [active, view, onLoaded, onRefreshState]);
  return (
    <div hidden={!active} data-keep-alive-view={view}>
      <KeepAliveHostContext.Provider value={host}>{children}</KeepAliveHostContext.Provider>
    </div>
  );
};
/** 隠れている間は、親（App）の描き直しで描き直さない（docs/341 §9 C3）。表示に戻るときに最新の props で描く */
const keptViewFramePropsEqual = (prev: KeptViewFrameProps, next: KeptViewFrameProps): boolean =>
  !prev.active && !next.active && prev.view === next.view;
const KeptViewFrame = React.memo(KeptViewFrameInner, keptViewFramePropsEqual);

const App: React.FC = () => {
  // ラベルと入力欄を結び付ける id（見えているラベルだけでは支援技術に伝わらない）
  const uid = React.useId();
  const appShellMode: AppShellMode = import.meta.env.VITE_APP === 'admin'
    ? 'admin'
    : import.meta.env.VITE_APP === 'member'
    ? 'member'
    : 'integrated';
  const isMemberShell = appShellMode === 'member';
  const isAdminShell = appShellMode === 'admin';
  const defaultAuthTab: AuthTab = isAdminShell ? 'admin' : 'member';
  const [userRole, setUserRole] = useState<Role>('MEMBER');
  const [currentView, setCurrentView] = useState<View>('profile');
  const [annualFeeHasUnsavedChanges, setAnnualFeeHasUnsavedChanges] = useState(false);
  const [pendingAnnualFeeAction, setPendingAnnualFeeAction] = useState<PendingAnnualFeeAction>(null);

  const [members, setMembers] = useState<Member[]>([]);
  const [trainings, setTrainings] = useState<Training[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [fullDataLoaded, setFullDataLoaded] = useState(false);
  const [memberPortalLoaded, setMemberPortalLoaded] = useState(false);
  const [adminDashboardData, setAdminDashboardData] = useState<AdminDashboardData | null>(null);
  const [adminDashboardLoading, setAdminDashboardLoading] = useState(false);
  const [adminDashboardError, setAdminDashboardError] = useState<string | null>(null);
  // 2026-11-15 docs/332 §13・UI/UX SCR-20: 埋め込みの内容が古いときだけ、裏で確かめる間の案内（refreshing）と失敗の案内（failed）
  const [adminBootNotice, setAdminBootNotice] = useState<{ kind: 'refreshing' | 'failed'; minutes: number } | null>(null);
  const [trainingManagementLoaded, setTrainingManagementLoaded] = useState(false);
  const [trainingManagementLoading, setTrainingManagementLoading] = useState(false);
  const [trainingManagementError, setTrainingManagementError] = useState<string | null>(null);
  const [adminPermissionData, setAdminPermissionData] = useState<AdminPermissionData | null>(null);
  const [adminPermissionLoading, setAdminPermissionLoading] = useState(false);
  const [adminPermissionError, setAdminPermissionError] = useState<string | null>(null);
  const [adminPermissionQuery, setAdminPermissionQuery] = useState('');
  const [adminPermissionFilterLevel, setAdminPermissionFilterLevel] = useState<AdminPermissionLevel | 'ALL'>('ALL');
  const [adminPermissionSortKey, setAdminPermissionSortKey] = useState<'googleEmail' | 'permissionLevel' | 'updatedByAt'>('permissionLevel');
  const [adminPermissionSortDir, setAdminPermissionSortDir] = useState<'asc' | 'desc'>('asc');
  const [editingPermissionId, setEditingPermissionId] = useState<string | null>(null);
  const [newPermissionIdentitySearch, setNewPermissionIdentitySearch] = useState('');
  const [editPermissionIdentitySearches, setEditPermissionIdentitySearches] = useState<Record<string, string>>({});
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [adminPermissionDrafts, setAdminPermissionDrafts] = useState<Record<string, {
    googleEmail: string;
    linkedAuthId: string;
    permissionLevel: AdminPermissionLevel;
    roleId?: string; // docs/246 Phase 2-C
    enabled: boolean;
  }>>({});
  const [newAdminPermission, setNewAdminPermission] = useState({
    googleEmail: '',
    linkedAuthId: '',
    permissionLevel: 'ADMIN' as AdminPermissionLevel,
    roleId: '' as string, // docs/246 Phase 2-C: 新 RBAC ロール選択
    enabled: true,
  });
  const [adminPermissionLevel, setAdminPermissionLevel] = useState<AdminPermissionLevel | null>(null);
  // docs/246 Phase 3: 動的 Sidebar / routing 用に session の RBAC 情報を保持
  const [adminSessionRbac, setAdminSessionRbac] = useState<{
    isMaster: boolean;
    allowedMenus: string[];
    roleName?: string;
    trainingEditScope?: 'ALL' | 'OWN';
    personName?: string;
    // 2026-11-02: 研修登録者が自分の研修かを見分けるため（登録者メールと比べる）
    loginId?: string;
  } | null>(null);
  // docs/246 View-as-role: MASTER 専用「ロール視点プレビュー」。サーバー権限は MASTER のまま、
  // フロント描画（Sidebar / routing / 機能可視）だけを選択ロールの見え方に切替える。
  const [previewRoleId, setPreviewRoleId] = useState<string | null>(null);
  const [previewRoles, setPreviewRoles] = useState<RoleDefinition[] | null>(null);
  const [previewMenuRegistry, setPreviewMenuRegistry] = useState<MenuRegistryEntry[] | null>(null);
  const [previewRolesLoading, setPreviewRolesLoading] = useState(false);
  // プレビュー中はこのロールの見え方を実効値として使う（未選択時は実セッション）。
  const previewedRole = previewRoleId && previewRoles
    ? (previewRoles.find((r) => r.roleId === previewRoleId && !r.isMaster) || null)
    : null;
  const effectiveRbac = previewedRole
    ? {
        isMaster: false,
        allowedMenus: previewedRole.allowedMenus,
        roleName: previewedRole.roleName,
        trainingEditScope: previewedRole.trainingEditScope,
        loginId: adminSessionRbac?.loginId,
      }
    : adminSessionRbac;
  const [systemSettingsLoaded, setSystemSettingsLoaded] = useState(false);
  const [systemSettingsBaseline, setSystemSettingsBaseline] = useState<SystemSettings | null>(null);
  // 請求管理の「支払い登録へ」から渡す請求（支払い登録で明細に結び付ける）
  const [paymentInitialClaim, setPaymentInitialClaim] = useState<{ claimId: string; memberId: string; staffId?: string; amount: number; typeCode: string } | null>(null);
  // 2026-10-13: システム設定の取得失敗。以前は既定値で埋めて「読み込み済み」にしており、
  // その画面で一度保存すると配信状態を含む全項目が既定値で上書きされた。失敗したら保存させない。
  const [systemSettingsError, setSystemSettingsError] = useState<string | null>(null);
  const annualFeeLeaveDialogRef = useRef<HTMLDialogElement | null>(null);
  const appDataRequestRef = useRef<Promise<{ members: Member[]; trainings: Training[] }> | null>(null);
  const memberPortalRequestRef = useRef<Promise<{ members: Member[]; trainings: Training[] }> | null>(null);
  const adminDashboardRequestRef = useRef<Promise<AdminDashboardData> | null>(null);
  const trainingManagementRequestRef = useRef<Promise<Training[]> | null>(null);
  const adminPermissionRequestRef = useRef<Promise<AdminPermissionData> | null>(null);

  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [authTab, setAuthTab] = useState<AuthTab>(defaultAuthTab);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [memberLoginId, setMemberLoginId] = useState('');
  const [memberPassword, setMemberPassword] = useState('');
  const [rememberLoginId, setRememberLoginId] = useState(false);
  const [showMemberPassword, setShowMemberPassword] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetLoginId, setResetLoginId] = useState('');
  const [resetEmail, setResetEmail] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [resetStep, setResetStep] = useState<'request' | 'complete'>('request');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);
  // 管理者 shell 自動認証: ページロード時にセッション確認を自動実行
  const [adminAutoAuthDone, setAdminAutoAuthDone] = useState(false);
  const [adminAutoAuthFailed, setAdminAutoAuthFailed] = useState(false);
  const [trainingFileFolderIdInput, setTrainingFileFolderIdInput] = useState('');
  const [claimAttachmentFolderIdInput, setClaimAttachmentFolderIdInput] = useState('');
  // 2026-11-29 docs/337: LINE 投稿資材の保存先は表示だけ（保存は設定画面のボタン）
  const [linePostAssetsFolderId, setLinePostAssetsFolderId] = useState('');
  const [defaultBusinessStaffLimit, setDefaultBusinessStaffLimit] = useState(10);
  const [globalLimitInput, setGlobalLimitInput] = useState('10');
  const [trainingHistoryLookbackMonths, setTrainingHistoryLookbackMonths] = useState(18);
  const [historyLookbackInput, setHistoryLookbackInput] = useState('18');
  const [annualFeePaymentGuidance, setAnnualFeePaymentGuidance] = useState('');
  const [annualFeePaymentGuidanceInput, setAnnualFeePaymentGuidanceInput] = useState('');
  const emptyAnnualFeeTransferAccount: SystemSettings['annualFeeTransferAccount'] = {
    bankName: '',
    branchName: '',
    accountType: '普通',
    accountNumber: '',
    accountName: '',
    note: '',
  };
  const [annualFeeTransferAccount, setAnnualFeeTransferAccount] = useState<SystemSettings['annualFeeTransferAccount']>(emptyAnnualFeeTransferAccount);
  const [annualFeeTransferAccountInput, setAnnualFeeTransferAccountInput] = useState<SystemSettings['annualFeeTransferAccount']>(emptyAnnualFeeTransferAccount);
  // v376.65（案C Phase 1）: 規程・重要事項（正本は T_規程）。一括保存バーではなく行単位で保存する。
  const [regulations, setRegulations] = useState<Regulation[]>([]);
  const [regulationsLoading, setRegulationsLoading] = useState(false);
  const [regulationsError, setRegulationsError] = useState<string | null>(null);
  const [regulationDraft, setRegulationDraft] = useState<Regulation | null>(null);
  const [regulationBusy, setRegulationBusy] = useState(false);
  // v376.82: 既定は「公開中のみ」。運用でふだん見たいのは実際に申込画面へ出ている文面のため。
  const [regulationShowHidden, setRegulationShowHidden] = useState(false);
  // v376.86: 規程も設定画面の「一括保存」に載せる。
  // 追加・編集・削除・並べ替えは画面上で完結させ、保存を押したときに 1 往復でまとめて送る。
  // 以前は操作のたびに GAS を往復しており、並べ替え 1 回で 15〜20 秒待たされていた。
  const [regulationsDraft, setRegulationsDraft] = useState<Regulation[] | null>(null);
  const [regulationsDeleted, setRegulationsDeleted] = useState<string[]>([]);
  // 画面に出すのは「編集中の内容」。未編集ならサーバーから読んだものをそのまま使う。
  const regulationsView = regulationsDraft ?? regulations;
  const regulationsHasChanges = regulationsDraft !== null || regulationsDeleted.length > 0;
  // v376.82: 表示順を画面から入れ替える。同じ対象会員種別のなかで隣と表示順を交換する。
  // 版数は内容が変わったときだけ上がる実装なので、並べ替えでは版数は増えない。
  // 並べ替えは画面の中だけで完結させる（保存を押すまでサーバーへ送らない）。
  // 同じ対象会員種別のなかで、隣と表示順を入れ替える。
  const moveRegulation = (item: Regulation, direction: -1 | 1) => {
    const base = regulationsView;
    const siblings = base
      .filter((r) => r.target === item.target)
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
    const index = siblings.findIndex((r) => r.id === item.id);
    const swapWith = siblings[index + direction];
    if (!swapWith) return;
    setRegulationsDraft(base.map((r) => {
      if (r.id === item.id) return { ...r, sortOrder: swapWith.sortOrder };
      if (r.id === swapWith.id) return { ...r, sortOrder: item.sortOrder };
      return r;
    }));
    setSettingsIsDirty(true);
  };

  // 編集モーダルの「保存」も画面の中だけ。実際の書き込みは一括保存でまとめて行う。
  const commitRegulationDraft = (draft: Regulation) => {
    const base = regulationsView;
    const exists = base.some((r) => r.id === draft.id && draft.id);
    setRegulationsDraft(exists
      ? base.map((r) => (r.id === draft.id ? { ...draft } : r))
      : [...base, { ...draft, id: draft.id || `new-${Date.now()}` }]);
    setSettingsIsDirty(true);
  };

  const removeRegulationLocally = (item: Regulation) => {
    setRegulationsDraft(regulationsView.filter((r) => r.id !== item.id));
    // 既存行だけ削除対象に積む（画面で追加しただけの行はサーバーに無い）
    if (!item.id.startsWith('new-')) setRegulationsDeleted((prev) => [...prev, item.id]);
    setSettingsIsDirty(true);
  };

  const discardRegulationChanges = () => {
    setRegulationsDraft(null);
    setRegulationsDeleted([]);
  };
  const loadRegulations = React.useCallback(async () => {
    setRegulationsLoading(true);
    setRegulationsError(null);
    try {
      const list = await api.listRegulations();
      setRegulations(Array.isArray(list) ? list : []);
    } catch (e) {
      setRegulationsError(e instanceof Error ? e.message : '規程の取得に失敗しました。');
    } finally {
      setRegulationsLoading(false);
    }
  }, []);
  // v376.64: 会費設定（金額の正本は M_会員種別.年会費金額）
  const [memberTypeAnnualFeesInput, setMemberTypeAnnualFeesInput] = useState<Record<string, string>>({});
  const [membershipFeePublicVisibleInput, setMembershipFeePublicVisibleInput] = useState(true);
  const [membershipFeeNoteInput, setMembershipFeeNoteInput] = useState('');
  const [trainingDefaultFieldConfig, setTrainingDefaultFieldConfig] = useState<TrainingFieldConfig>({ ...DEFAULT_FIELD_CONFIG });
  const [trainingDefaultFieldConfigInput, setTrainingDefaultFieldConfigInput] = useState<TrainingFieldConfig>({ ...DEFAULT_FIELD_CONFIG });
  const [settingsBusy, setSettingsBusy] = useState(false);
  // 2026-12-20 docs/340 §14: 設定の保存は同期の印で二重押しを止める（W4）。規程の一括保存は同じ内容の送り直しで同じ操作ID（W3）
  const settingsSubmit = useSubmitGuard();
  const regulationOpIdsRef = useRef<ReturnType<typeof createOperationIdKeeper> | null>(null);
  if (!regulationOpIdsRef.current) regulationOpIdsRef.current = createOperationIdKeeper();
  const regulationOpIds = regulationOpIdsRef.current;
  const [settingsIsDirty, setSettingsIsDirty] = useState(false);
  // v317: システム設定サブナビ
  const applyMemberTypeAnnualFeesToInputs = React.useCallback((fees: SystemSettings['memberTypeAnnualFees']) => {
    setMemberTypeAnnualFeesInput(Object.fromEntries(
      getMemberTypeMaster().map((t) => [t.code, String(fees?.[t.code] ?? t.annualFee)]),
    ));
  }, []);
  const [settingsSub, setSettingsSub] = useState<'basic' | 'fees' | 'regulations' | 'output' | 'email' | 'chat' | 'portal' | 'masters'>('basic');
  // メール通知タブは 14 枚のカードを持つ。全部並べると画面が長くなりすぎるため、
  // 系統を選んでその系統だけ出す。切り替えても入力値は state に残り、保存は一括で行う。
  const [emailCategoryTab, setEmailCategoryTab] = useState<MailCategoryKey>('ENROLLMENT');
  // v376.65: 規程タブを開いたときに一覧を取得する（初回のみ・失敗時は再読込ボタン）
  React.useEffect(() => {
    if (settingsSub !== 'regulations') return;
    if (regulations.length > 0 || regulationsLoading || regulationsError) return;
    void loadRegulations();
  }, [settingsSub, regulations.length, regulationsLoading, regulationsError, loadRegulations]);
  // v319: 変更申請 PENDING バッジカウント
  const [pendingChangeRequestCount, setPendingChangeRequestCount] = useState<number>(0);
  // v194: PDF名簿出力 & 一括メール送信設定
  // v373.7 (S5 Phase 2): rosterTemplateSsIdInput / reminderTemplateSsIdInput state 撤去
  // v373.6 (S5): 旧 RosterExport テンプレートライブラリ state は撤去。
  // GAS 側の T_システム設定.ROSTER_TEMPLATE_LIST は次セッションで撤去予定。
  const [bulkMailAutoAttachFolderIdInput, setBulkMailAutoAttachFolderIdInput] = useState('');
  const [emailLogViewerRoleInput, setEmailLogViewerRoleInput] = useState('MASTER');
  // v209: 入会時認証情報メール設定
  const [credentialEmailEnabledInput, setCredentialEmailEnabledInput] = useState(true);
  const [credentialEmailFromInput, setCredentialEmailFromInput] = useState('');
  const [credentialEmailSubjectInput, setCredentialEmailSubjectInput] = useState('');
  const [credentialEmailBodyInput, setCredentialEmailBodyInput] = useState('');
  const [credentialEmailAliases, setCredentialEmailAliases] = useState<string[]>([]);
  const [credentialEmailAliasWarning, setCredentialEmailAliasWarning] = useState<string | null>(null);
  const [credentialEmailAliasLoading, setCredentialEmailAliasLoading] = useState(false);
  // v219: 入会メール テンプレート管理
  const [emailTemplates, setEmailTemplates] = useState<import('./types').EmailTemplate[]>([]);
  const [templateListLoaded, setTemplateListLoaded] = useState(false);
  const [templateSaveNameInput, setTemplateSaveNameInput] = useState('');
  const [showTemplateSaveForm, setShowTemplateSaveForm] = useState(false);
  const [templateSaving, setTemplateSaving] = useState(false);
  const [templateDeleting, setTemplateDeleting] = useState<string | null>(null);
  // v210: 公開ポータル メニュー表示設定
  const [publicPortalTrainingMenuEnabledInput, setPublicPortalTrainingMenuEnabledInput] = useState(true);
  const [publicPortalMembershipMenuEnabledInput, setPublicPortalMembershipMenuEnabledInput] = useState(true);
  const [publicPortalPrivacyPolicyUrlInput, setPublicPortalPrivacyPolicyUrlInput] = useState(PUBLIC_PORTAL_DEFAULTS.privacyPolicyUrl);
  const [publicPortalHeroBadgeEnabledInput, setPublicPortalHeroBadgeEnabledInput] = useState(PUBLIC_PORTAL_DEFAULTS.heroBadgeEnabled);
  const [publicPortalHeroBadgeLabelInput, setPublicPortalHeroBadgeLabelInput] = useState('');
  const [publicPortalHeroTitleInput, setPublicPortalHeroTitleInput] = useState('');
  const [publicPortalHeroDescriptionEnabledInput, setPublicPortalHeroDescriptionEnabledInput] = useState(PUBLIC_PORTAL_DEFAULTS.heroDescriptionEnabled);
  const [publicPortalHeroDescriptionInput, setPublicPortalHeroDescriptionInput] = useState('');
  const [publicPortalMembershipBadgeEnabledInput, setPublicPortalMembershipBadgeEnabledInput] = useState(PUBLIC_PORTAL_DEFAULTS.membershipBadgeEnabled);
  const [publicPortalMembershipBadgeLabelInput, setPublicPortalMembershipBadgeLabelInput] = useState('');
  const [publicPortalMembershipTitleEnabledInput, setPublicPortalMembershipTitleEnabledInput] = useState(PUBLIC_PORTAL_DEFAULTS.membershipTitleEnabled);
  const [publicPortalMembershipTitleInput, setPublicPortalMembershipTitleInput] = useState('');
  const [publicPortalMembershipDescriptionEnabledInput, setPublicPortalMembershipDescriptionEnabledInput] = useState(PUBLIC_PORTAL_DEFAULTS.membershipDescriptionEnabled);
  const [publicPortalMembershipDescriptionInput, setPublicPortalMembershipDescriptionInput] = useState('');
  const [publicPortalMembershipCtaLabelInput, setPublicPortalMembershipCtaLabelInput] = useState('');
  const [publicPortalCompletionGuidanceVisibleInput, setPublicPortalCompletionGuidanceVisibleInput] = useState(PUBLIC_PORTAL_DEFAULTS.completionGuidanceVisible);
  const [publicPortalCompletionGuidanceTemplateIdWhenCredentialSentInput, setPublicPortalCompletionGuidanceTemplateIdWhenCredentialSentInput] = useState('');
  const [publicPortalCompletionGuidanceTemplateIdWhenCredentialNotSentInput, setPublicPortalCompletionGuidanceTemplateIdWhenCredentialNotSentInput] = useState('');
  const [publicPortalCompletionLoginInfoBlockVisibleInput, setPublicPortalCompletionLoginInfoBlockVisibleInput] = useState(PUBLIC_PORTAL_DEFAULTS.completionLoginInfoBlockVisible);
  const [publicPortalCompletionLoginInfoVisibleInput, setPublicPortalCompletionLoginInfoVisibleInput] = useState(PUBLIC_PORTAL_DEFAULTS.completionLoginInfoVisible);
  const [publicPortalCompletionLoginInfoTemplateIdWhenCredentialSentInput, setPublicPortalCompletionLoginInfoTemplateIdWhenCredentialSentInput] = useState('');
  const [publicPortalCompletionLoginInfoTemplateIdWhenCredentialNotSentInput, setPublicPortalCompletionLoginInfoTemplateIdWhenCredentialNotSentInput] = useState('');
  // 2026-10-25 docs/313: 案内文の定型文の一覧（選ぶ・追加・編集・削除）と、選んだ定型文が見つからないときの警告
  const [screenTextTemplates, setScreenTextTemplates] = useState<ScreenTextTemplate[]>([]);
  const [screenTextTemplateWarnings, setScreenTextTemplateWarnings] = useState<string[]>([]);
  // 2026-10-26: 保存済みの選択（公開ポータルに今出ているもの）。選択部品の「使用中」に使う
  const [savedScreenTextTemplateIds, setSavedScreenTextTemplateIds] = useState(() => screenTextTemplateIdsOf({}));
  const [publicPortalTrainingBadgeEnabledInput, setPublicPortalTrainingBadgeEnabledInput] = useState(PUBLIC_PORTAL_DEFAULTS.trainingBadgeEnabled);
  const [publicPortalTrainingBadgeLabelInput, setPublicPortalTrainingBadgeLabelInput] = useState('');
  const [publicPortalTrainingTitleEnabledInput, setPublicPortalTrainingTitleEnabledInput] = useState(PUBLIC_PORTAL_DEFAULTS.trainingTitleEnabled);
  const [publicPortalTrainingTitleInput, setPublicPortalTrainingTitleInput] = useState('');
  const [publicPortalTrainingDescriptionEnabledInput, setPublicPortalTrainingDescriptionEnabledInput] = useState(PUBLIC_PORTAL_DEFAULTS.trainingDescriptionEnabled);
  const [publicPortalTrainingDescriptionInput, setPublicPortalTrainingDescriptionInput] = useState('');
  const [publicPortalTrainingCtaLabelInput, setPublicPortalTrainingCtaLabelInput] = useState('');
  const [publicPortalMemberUpdateMenuEnabledInput, setPublicPortalMemberUpdateMenuEnabledInput] = useState(PUBLIC_PORTAL_DEFAULTS.memberUpdateMenuEnabled);
  const [publicPortalMemberUpdateBadgeEnabledInput, setPublicPortalMemberUpdateBadgeEnabledInput] = useState(PUBLIC_PORTAL_DEFAULTS.memberUpdateBadgeEnabled);
  const [publicPortalMemberUpdateBadgeLabelInput, setPublicPortalMemberUpdateBadgeLabelInput] = useState('');
  const [publicPortalMemberUpdateTitleEnabledInput, setPublicPortalMemberUpdateTitleEnabledInput] = useState(PUBLIC_PORTAL_DEFAULTS.memberUpdateTitleEnabled);
  const [publicPortalMemberUpdateTitleInput, setPublicPortalMemberUpdateTitleInput] = useState('');
  const [publicPortalMemberUpdateDescriptionEnabledInput, setPublicPortalMemberUpdateDescriptionEnabledInput] = useState(PUBLIC_PORTAL_DEFAULTS.memberUpdateDescriptionEnabled);
  const [publicPortalMemberUpdateDescriptionInput, setPublicPortalMemberUpdateDescriptionInput] = useState('');
  const [publicPortalMemberUpdateCtaLabelInput, setPublicPortalMemberUpdateCtaLabelInput] = useState('');
  const [publicPortalWithdrawalMenuEnabledInput, setPublicPortalWithdrawalMenuEnabledInput] = useState(PUBLIC_PORTAL_DEFAULTS.withdrawalMenuEnabled);
  const [publicPortalWithdrawalBadgeEnabledInput, setPublicPortalWithdrawalBadgeEnabledInput] = useState(PUBLIC_PORTAL_DEFAULTS.withdrawalBadgeEnabled);
  const [publicPortalWithdrawalBadgeLabelInput, setPublicPortalWithdrawalBadgeLabelInput] = useState('');
  const [publicPortalWithdrawalTitleEnabledInput, setPublicPortalWithdrawalTitleEnabledInput] = useState(PUBLIC_PORTAL_DEFAULTS.withdrawalTitleEnabled);
  const [publicPortalWithdrawalTitleInput, setPublicPortalWithdrawalTitleInput] = useState('');
  const [publicPortalWithdrawalDescriptionEnabledInput, setPublicPortalWithdrawalDescriptionEnabledInput] = useState(PUBLIC_PORTAL_DEFAULTS.withdrawalDescriptionEnabled);
  const [publicPortalWithdrawalDescriptionInput, setPublicPortalWithdrawalDescriptionInput] = useState('');
  const [publicPortalWithdrawalCtaLabelInput, setPublicPortalWithdrawalCtaLabelInput] = useState('');
  const [withdrawalConfirmationItemsInput, setWithdrawalConfirmationItemsInput] = useState<WithdrawalConfirmationItem[]>(DEFAULT_WITHDRAWAL_CONFIRMATION_ITEMS);
  // v265: 個人・賛助会員メール ON/OFF
  const [indSuppEmailEnabledInput, setIndSuppEmailEnabledInput] = useState(true);
  // v265: 事業所メール設定
  const [bizRepEmailEnabledInput, setBizRepEmailEnabledInput] = useState(true);
  const [bizRepEmailSubjectInput, setBizRepEmailSubjectInput] = useState('');
  const [bizRepEmailBodyInput, setBizRepEmailBodyInput] = useState('');
  // v369: 変更申請ワークフローメール（受付確認・承認通知・却下通知）
  const [applicationReceiptEnabledInput, setApplicationReceiptEnabledInput] = useState(true);
  const [applicationReceiptSubjectInput, setApplicationReceiptSubjectInput] = useState('');
  const [applicationReceiptBodyInput, setApplicationReceiptBodyInput] = useState('');
  const [approvalNotificationEnabledInput, setApprovalNotificationEnabledInput] = useState(true);
  const [approvalNotificationSubjectInput, setApprovalNotificationSubjectInput] = useState('');
  const [approvalNotificationBodyInput, setApprovalNotificationBodyInput] = useState('');
  const [rejectionNotificationEnabledInput, setRejectionNotificationEnabledInput] = useState(true);
  const [rejectionNotificationSubjectInput, setRejectionNotificationSubjectInput] = useState('');
  const [rejectionNotificationBodyInput, setRejectionNotificationBodyInput] = useState('');
  // Google Chat の接続先は UI / DB に保存しない。本文と通知種別だけをここで管理する。
  const [chatMembershipNotificationEnabledInput, setChatMembershipNotificationEnabledInput] = useState(false);
  const [chatMembershipRequestEnabledInput, setChatMembershipRequestEnabledInput] = useState(true);
  const [chatMembershipFinalEnabledInput, setChatMembershipFinalEnabledInput] = useState(true);
  const [chatMembershipAnomalyEnabledInput, setChatMembershipAnomalyEnabledInput] = useState(true);
  const [chatMembershipRequestBodyInput, setChatMembershipRequestBodyInput] = useState('');
  const [chatMembershipFinalBodyInput, setChatMembershipFinalBodyInput] = useState('');
  const [chatMembershipAnomalyBodyInput, setChatMembershipAnomalyBodyInput] = useState('');
  // メール配信状態は停止・通常送信・テスト集約の一つだけを正本にする。
  const [mailDeliveryStateInput, setMailDeliveryStateInput] = useState<MailDeliveryState>('STOPPED');
  const [mailRedirectAllowlistInput, setMailRedirectAllowlistInput] = useState('');
  const [trainingApplyReceiptEnabledInput, setTrainingApplyReceiptEnabledInput] = useState(true);
  const [trainingReminderEnabledInput, setTrainingReminderEnabledInput] = useState(true);
  const [bulkMailEnabledInput, setBulkMailEnabledInput] = useState(true);
  const [authOtpEnabledInput, setAuthOtpEnabledInput] = useState(true);
  const [memberUpdateConfirmEnabledInput, setMemberUpdateConfirmEnabledInput] = useState(true);
  const [withdrawalConfirmEnabledInput, setWithdrawalConfirmEnabledInput] = useState(true);
  const [passwordResetEnabledInput, setPasswordResetEnabledInput] = useState(true);
  const [loginIdChangedEnabledInput, setLoginIdChangedEnabledInput] = useState(true);
  const [contactEmailChangedEnabledInput, setContactEmailChangedEnabledInput] = useState(true);
  // v376.43 (Phase B): 従来ハードコード6メールの件名/本文（差し込みタグ対応）。既定件名はサーバ既定と一致。
  const [trainingApplyReceiptSubjectInput, setTrainingApplyReceiptSubjectInput] = useState('');
  const [trainingApplyReceiptBodyInput, setTrainingApplyReceiptBodyInput] = useState('');
  const [trainingReminderSubjectInput, setTrainingReminderSubjectInput] = useState('');
  const [trainingReminderBodyInput, setTrainingReminderBodyInput] = useState('');
  const [authOtpSubjectInput, setAuthOtpSubjectInput] = useState('');
  const [authOtpBodyInput, setAuthOtpBodyInput] = useState('');
  const [memberUpdateConfirmSubjectInput, setMemberUpdateConfirmSubjectInput] = useState('');
  const [memberUpdateConfirmBodyInput, setMemberUpdateConfirmBodyInput] = useState('');
  const [withdrawalConfirmSubjectInput, setWithdrawalConfirmSubjectInput] = useState('');
  const [withdrawalConfirmBodyInput, setWithdrawalConfirmBodyInput] = useState('');
  const [passwordResetSubjectInput, setPasswordResetSubjectInput] = useState('');
  const [passwordResetBodyInput, setPasswordResetBodyInput] = useState('');
  const [loginIdChangedSubjectInput, setLoginIdChangedSubjectInput] = useState('');
  const [loginIdChangedBodyInput, setLoginIdChangedBodyInput] = useState('');
  const [contactEmailChangedSubjectInput, setContactEmailChangedSubjectInput] = useState('');
  const [contactEmailChangedBodyInput, setContactEmailChangedBodyInput] = useState('');
  const [bizStaffEmailEnabledInput, setBizStaffEmailEnabledInput] = useState(true);
  const [bizStaffEmailSubjectInput, setBizStaffEmailSubjectInput] = useState('');
  const [bizStaffEmailBodyInput, setBizStaffEmailBodyInput] = useState('');
  const [staffAddStaffEmailEnabledInput, setStaffAddStaffEmailEnabledInput] = useState(true);
  const [staffAddStaffEmailSubjectInput, setStaffAddStaffEmailSubjectInput] = useState('');
  const [staffAddStaffEmailBodyInput, setStaffAddStaffEmailBodyInput] = useState('');
  const [staffAddRepEmailEnabledInput, setStaffAddRepEmailEnabledInput] = useState(true);
  const [staffAddRepEmailSubjectInput, setStaffAddRepEmailSubjectInput] = useState('');
  const [staffAddRepEmailBodyInput, setStaffAddRepEmailBodyInput] = useState('');
  const [adminMemberViewMode, setAdminMemberViewMode] = useState<AdminMemberViewMode>('all');
  const [memberListQuery, setMemberListQuery] = useState('');
  const [memberListFilter, setMemberListFilter] = useState<MemberListFilter>('ALL');
  const memberTypeOptions = useMemberTypeMaster();
  const memberStatusMaster = useMasterOptions('M_会員状態');
  const staffRoleMaster = useMasterOptions('M_職員権限');
  const staffStatusMaster = useMasterOptions('M_職員状態');
  const adminPermissionMaster = useMasterOptions('M_管理者権限');
  const [memberListStatusFilter, setMemberListStatusFilter] = useState<MemberStatusFilter>(DEFAULT_MEMBER_STATUS_FILTER);
  const [memberListFiscalYearFilter, setMemberListFiscalYearFilter] = useState<string>(DEFAULT_MEMBER_FISCAL_YEAR_FILTER);
  const [memberListPage, setMemberListPage] = useState(1);
  const [memberListPageSize, setMemberListPageSize] = useState(DEFAULT_MEMBER_PAGE_SIZE);
  const [memberSortKey, setMemberSortKey] = useState<MemberSortKey>('displayName');
  const [memberSortDir, setMemberSortDir] = useState<MemberSortDir>('asc');
  const [businessMemberQuery, setBusinessMemberQuery] = useState('');
  const [businessMemberPage, setBusinessMemberPage] = useState(1);
  const [businessStaffRoleFilter, setBusinessStaffRoleFilter] = useState<BusinessStaffRoleFilter>('ALL');
  const [businessStaffStatusFilter, setBusinessStaffStatusFilter] = useState<BusinessStaffStatusFilter>('ALL');
  const [businessStaffDrafts, setBusinessStaffDrafts] = useState<Record<string, BusinessStaffDraft>>({});
  const [businessStaffSaving, setBusinessStaffSaving] = useState(false);
  // 2026-12-20（UI/UX §7・TRD §3.3 W4・docs/340 §11）: 職員の一覧の保存は、再描画を待たない印で 2 回目の押下を止める（操作ID は api.updateStaff がつける）
  const businessStaffSaveGuardRef = useRef<ReturnType<typeof createSubmitGuard> | null>(null);
  if (!businessStaffSaveGuardRef.current) businessStaffSaveGuardRef.current = createSubmitGuard();
  const [businessStaffSaveMessage, setBusinessStaffSaveMessage] = useState<string | null>(null);
  const [businessStaffSaveError, setBusinessStaffSaveError] = useState<string | null>(null);
  const [selectedMemberForDetailId, setSelectedMemberForDetailId] = useState<string | null>(null);
  const [selectedMemberForDetailSnapshot, setSelectedMemberForDetailSnapshot] = useState<Member | null>(null);
  // v363.2: 会員詳細をモーダル表示するためのフラグ。trueなら overlay 表示、currentView は元のまま維持
  const [memberDetailModalOpen, setMemberDetailModalOpen] = useState(false);
  const [selectedStaffForDetail, setSelectedStaffForDetail] = useState<{ memberId: string; staffId: string } | null>(null);
  const [staffSaveToast, setStaffSaveToast] = useState<string | null>(null);
  // 会員詳細の操作（退会・移行など）の結果。操作が終わると詳細を閉じるので、一覧の上に出す
  const [memberActionNotice, setMemberActionNotice] = useState<string | null>(null);
  // 別の会員を開いたら、前の操作の結果は消す（どの会員の話か分からなくなるため）
  useEffect(() => {
    if (selectedMemberForDetailId) setMemberActionNotice(null);
  }, [selectedMemberForDetailId]);
  const [withdrawingMemberId, setWithdrawingMemberId] = useState<string | null>(null);

  const [selectedIdentityId, setSelectedIdentityId] = useState<string>('');
  const [authenticatedContext, setAuthenticatedContext] = useState<AuthenticatedContext | null>(null);

  const applySystemSettings = (systemSettings: SystemSettings) => {
    setTrainingFileFolderIdInput(systemSettings.trainingFileFolderId || '');
    setLinePostAssetsFolderId(systemSettings.linePostAssetsFolderId || '');
    setClaimAttachmentFolderIdInput(systemSettings.claimAttachmentFolderId || '');
    const limit = Number(systemSettings.defaultBusinessStaffLimit || 10);
    const lookback = Number(systemSettings.trainingHistoryLookbackMonths || 18);
    const guidance = String(systemSettings.annualFeePaymentGuidance || '');
    const transferAccount = systemSettings.annualFeeTransferAccount || emptyAnnualFeeTransferAccount;
    const normalizedLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 10;
    const normalizedLookback = Number.isFinite(lookback) && lookback > 0 ? Math.floor(lookback) : 18;
    setDefaultBusinessStaffLimit(normalizedLimit);
    setGlobalLimitInput(String(normalizedLimit));
    setTrainingHistoryLookbackMonths(normalizedLookback);
    setHistoryLookbackInput(String(normalizedLookback));
    setAnnualFeePaymentGuidance(guidance);
    setAnnualFeePaymentGuidanceInput(guidance);
    setAnnualFeeTransferAccount(transferAccount);
    setAnnualFeeTransferAccountInput(transferAccount);
    setMemberTypeMaster(systemSettings.memberTypes);
    applyMemberTypeAnnualFeesToInputs(systemSettings.memberTypeAnnualFees);
    setMembershipFeePublicVisibleInput(systemSettings.membershipFeePublicVisible ?? true);
    setMembershipFeeNoteInput(systemSettings.membershipFeeNote ?? '');
    const tdfConfig = systemSettings.trainingDefaultFieldConfig ?? { ...DEFAULT_FIELD_CONFIG };
    setTrainingDefaultFieldConfig(tdfConfig);
    setTrainingDefaultFieldConfigInput(tdfConfig);
    // v194
    setBulkMailAutoAttachFolderIdInput(systemSettings.bulkMailAutoAttachFolderId ?? '');
    setEmailLogViewerRoleInput(systemSettings.emailLogViewerRole ?? 'MASTER');
    // v209
    setCredentialEmailEnabledInput(systemSettings.credentialEmailEnabled ?? true);
    setCredentialEmailFromInput(systemSettings.credentialEmailFrom ?? '');
    setCredentialEmailSubjectInput(systemSettings.credentialEmailSubject ?? '');
    setCredentialEmailBodyInput(systemSettings.credentialEmailBody ?? '');
    // v210
    setPublicPortalTrainingMenuEnabledInput(systemSettings.publicPortalTrainingMenuEnabled ?? true);
    setPublicPortalMembershipMenuEnabledInput(systemSettings.publicPortalMembershipMenuEnabled ?? true);
    setPublicPortalPrivacyPolicyUrlInput(systemSettings.publicPortalPrivacyPolicyUrl ?? PUBLIC_PORTAL_DEFAULTS.privacyPolicyUrl);
    setPublicPortalHeroBadgeEnabledInput(systemSettings.publicPortalHeroBadgeEnabled ?? PUBLIC_PORTAL_DEFAULTS.heroBadgeEnabled);
    setPublicPortalHeroBadgeLabelInput(systemSettings.publicPortalHeroBadgeLabel ?? '');
    setPublicPortalHeroTitleInput(systemSettings.publicPortalHeroTitle ?? '');
    setPublicPortalHeroDescriptionEnabledInput(systemSettings.publicPortalHeroDescriptionEnabled ?? PUBLIC_PORTAL_DEFAULTS.heroDescriptionEnabled);
    setPublicPortalHeroDescriptionInput(systemSettings.publicPortalHeroDescription ?? '');
    setPublicPortalMembershipBadgeEnabledInput(systemSettings.publicPortalMembershipBadgeEnabled ?? PUBLIC_PORTAL_DEFAULTS.membershipBadgeEnabled);
    setPublicPortalMembershipBadgeLabelInput(systemSettings.publicPortalMembershipBadgeLabel ?? '');
    setPublicPortalMembershipTitleEnabledInput(systemSettings.publicPortalMembershipTitleEnabled ?? PUBLIC_PORTAL_DEFAULTS.membershipTitleEnabled);
    setPublicPortalMembershipTitleInput(systemSettings.publicPortalMembershipTitle ?? '');
    setPublicPortalMembershipDescriptionEnabledInput(systemSettings.publicPortalMembershipDescriptionEnabled ?? PUBLIC_PORTAL_DEFAULTS.membershipDescriptionEnabled);
    setPublicPortalMembershipDescriptionInput(systemSettings.publicPortalMembershipDescription ?? '');
    setPublicPortalMembershipCtaLabelInput(systemSettings.publicPortalMembershipCtaLabel ?? '');
    setPublicPortalCompletionGuidanceVisibleInput(systemSettings.publicPortalCompletionGuidanceVisible ?? PUBLIC_PORTAL_DEFAULTS.completionGuidanceVisible);
    setPublicPortalCompletionGuidanceTemplateIdWhenCredentialSentInput(systemSettings.publicPortalCompletionGuidanceTemplateIdWhenCredentialSent ?? '');
    setPublicPortalCompletionGuidanceTemplateIdWhenCredentialNotSentInput(systemSettings.publicPortalCompletionGuidanceTemplateIdWhenCredentialNotSent ?? '');
    setPublicPortalCompletionLoginInfoBlockVisibleInput(systemSettings.publicPortalCompletionLoginInfoBlockVisible ?? PUBLIC_PORTAL_DEFAULTS.completionLoginInfoBlockVisible);
    setPublicPortalCompletionLoginInfoVisibleInput(systemSettings.publicPortalCompletionLoginInfoVisible ?? PUBLIC_PORTAL_DEFAULTS.completionLoginInfoVisible);
    setPublicPortalCompletionLoginInfoTemplateIdWhenCredentialSentInput(systemSettings.publicPortalCompletionLoginInfoTemplateIdWhenCredentialSent ?? '');
    setPublicPortalCompletionLoginInfoTemplateIdWhenCredentialNotSentInput(systemSettings.publicPortalCompletionLoginInfoTemplateIdWhenCredentialNotSent ?? '');
    setScreenTextTemplates(systemSettings.screenTextTemplates ?? []);
    setSavedScreenTextTemplateIds(screenTextTemplateIdsOf(systemSettings));
    setScreenTextTemplateWarnings(systemSettings.screenTextTemplateWarnings ?? []);
    setPublicPortalTrainingBadgeEnabledInput(systemSettings.publicPortalTrainingBadgeEnabled ?? PUBLIC_PORTAL_DEFAULTS.trainingBadgeEnabled);
    setPublicPortalTrainingBadgeLabelInput(systemSettings.publicPortalTrainingBadgeLabel ?? '');
    setPublicPortalTrainingTitleEnabledInput(systemSettings.publicPortalTrainingTitleEnabled ?? PUBLIC_PORTAL_DEFAULTS.trainingTitleEnabled);
    setPublicPortalTrainingTitleInput(systemSettings.publicPortalTrainingTitle ?? '');
    setPublicPortalTrainingDescriptionEnabledInput(systemSettings.publicPortalTrainingDescriptionEnabled ?? PUBLIC_PORTAL_DEFAULTS.trainingDescriptionEnabled);
    setPublicPortalTrainingDescriptionInput(systemSettings.publicPortalTrainingDescription ?? '');
    setPublicPortalTrainingCtaLabelInput(systemSettings.publicPortalTrainingCtaLabel ?? '');
    setPublicPortalMemberUpdateMenuEnabledInput(systemSettings.publicPortalMemberUpdateMenuEnabled ?? PUBLIC_PORTAL_DEFAULTS.memberUpdateMenuEnabled);
    setPublicPortalMemberUpdateBadgeEnabledInput(systemSettings.publicPortalMemberUpdateBadgeEnabled ?? PUBLIC_PORTAL_DEFAULTS.memberUpdateBadgeEnabled);
    setPublicPortalMemberUpdateBadgeLabelInput(systemSettings.publicPortalMemberUpdateBadgeLabel ?? '');
    setPublicPortalMemberUpdateTitleEnabledInput(systemSettings.publicPortalMemberUpdateTitleEnabled ?? PUBLIC_PORTAL_DEFAULTS.memberUpdateTitleEnabled);
    setPublicPortalMemberUpdateTitleInput(systemSettings.publicPortalMemberUpdateTitle ?? '');
    setPublicPortalMemberUpdateDescriptionEnabledInput(systemSettings.publicPortalMemberUpdateDescriptionEnabled ?? PUBLIC_PORTAL_DEFAULTS.memberUpdateDescriptionEnabled);
    setPublicPortalMemberUpdateDescriptionInput(systemSettings.publicPortalMemberUpdateDescription ?? '');
    setPublicPortalMemberUpdateCtaLabelInput(systemSettings.publicPortalMemberUpdateCtaLabel ?? '');
    setPublicPortalWithdrawalMenuEnabledInput(systemSettings.publicPortalWithdrawalMenuEnabled ?? PUBLIC_PORTAL_DEFAULTS.withdrawalMenuEnabled);
    setPublicPortalWithdrawalBadgeEnabledInput(systemSettings.publicPortalWithdrawalBadgeEnabled ?? PUBLIC_PORTAL_DEFAULTS.withdrawalBadgeEnabled);
    setPublicPortalWithdrawalBadgeLabelInput(systemSettings.publicPortalWithdrawalBadgeLabel ?? '');
    setPublicPortalWithdrawalTitleEnabledInput(systemSettings.publicPortalWithdrawalTitleEnabled ?? PUBLIC_PORTAL_DEFAULTS.withdrawalTitleEnabled);
    setPublicPortalWithdrawalTitleInput(systemSettings.publicPortalWithdrawalTitle ?? '');
    setPublicPortalWithdrawalDescriptionEnabledInput(systemSettings.publicPortalWithdrawalDescriptionEnabled ?? PUBLIC_PORTAL_DEFAULTS.withdrawalDescriptionEnabled);
    setPublicPortalWithdrawalDescriptionInput(systemSettings.publicPortalWithdrawalDescription ?? '');
    setPublicPortalWithdrawalCtaLabelInput(systemSettings.publicPortalWithdrawalCtaLabel ?? '');
    setWithdrawalConfirmationItemsInput(normalizeWithdrawalConfirmationItems(systemSettings.withdrawalConfirmationItems));
    // v265: 個人・賛助会員メール ON/OFF
    setIndSuppEmailEnabledInput(systemSettings.indSuppEmailEnabled ?? true);
    // v265: 事業所メール設定ロード
    setBizRepEmailEnabledInput(systemSettings.bizRepEmailEnabled ?? true);
    setBizRepEmailSubjectInput(systemSettings.bizRepEmailSubject ?? '');
    setBizRepEmailBodyInput(systemSettings.bizRepEmailBody ?? '');
    // v369: 変更申請ワークフローメール
    setApplicationReceiptEnabledInput(systemSettings.applicationReceiptEnabled ?? true);
    setApplicationReceiptSubjectInput(systemSettings.applicationReceiptSubject ?? '');
    setApplicationReceiptBodyInput(systemSettings.applicationReceiptBody ?? '');
    setApprovalNotificationEnabledInput(systemSettings.approvalNotificationEnabled ?? true);
    setApprovalNotificationSubjectInput(systemSettings.approvalNotificationSubject ?? '');
    setApprovalNotificationBodyInput(systemSettings.approvalNotificationBody ?? '');
    setRejectionNotificationEnabledInput(systemSettings.rejectionNotificationEnabled ?? true);
    setRejectionNotificationSubjectInput(systemSettings.rejectionNotificationSubject ?? '');
    setRejectionNotificationBodyInput(systemSettings.rejectionNotificationBody ?? '');
    setChatMembershipNotificationEnabledInput(systemSettings.chatMembershipNotificationEnabled ?? false);
    setChatMembershipRequestEnabledInput(systemSettings.chatMembershipRequestEnabled ?? true);
    setChatMembershipFinalEnabledInput(systemSettings.chatMembershipFinalEnabled ?? true);
    setChatMembershipAnomalyEnabledInput(systemSettings.chatMembershipAnomalyEnabled ?? true);
    setChatMembershipRequestBodyInput(systemSettings.chatMembershipRequestBody ?? '');
    setChatMembershipFinalBodyInput(systemSettings.chatMembershipFinalBody ?? '');
    setChatMembershipAnomalyBodyInput(systemSettings.chatMembershipAnomalyBody ?? '');
    // v376.43 (Phase B): 従来ハードコード6メールの件名/本文ロード
    setTrainingApplyReceiptSubjectInput(systemSettings.trainingApplyReceiptSubject ?? '');
    setTrainingApplyReceiptBodyInput(systemSettings.trainingApplyReceiptBody ?? '');
    setTrainingReminderSubjectInput(systemSettings.trainingReminderSubject ?? '');
    setTrainingReminderBodyInput(systemSettings.trainingReminderBody ?? '');
    setAuthOtpSubjectInput(systemSettings.authOtpSubject ?? '');
    setAuthOtpBodyInput(systemSettings.authOtpBody ?? '');
    setMemberUpdateConfirmSubjectInput(systemSettings.memberUpdateConfirmSubject ?? '');
    setMemberUpdateConfirmBodyInput(systemSettings.memberUpdateConfirmBody ?? '');
    setWithdrawalConfirmSubjectInput(systemSettings.withdrawalConfirmSubject ?? '');
    setWithdrawalConfirmBodyInput(systemSettings.withdrawalConfirmBody ?? '');
    setPasswordResetSubjectInput(systemSettings.passwordResetSubject ?? '');
    setPasswordResetBodyInput(systemSettings.passwordResetBody ?? '');
    setLoginIdChangedSubjectInput(systemSettings.loginIdChangedSubject ?? '');
    setLoginIdChangedBodyInput(systemSettings.loginIdChangedBody ?? '');
    setContactEmailChangedSubjectInput(systemSettings.contactEmailChangedSubject ?? '');
    setContactEmailChangedBodyInput(systemSettings.contactEmailChangedBody ?? '');
    setBizStaffEmailEnabledInput(systemSettings.bizStaffEmailEnabled ?? true);
    setBizStaffEmailSubjectInput(systemSettings.bizStaffEmailSubject ?? '');
    setBizStaffEmailBodyInput(systemSettings.bizStaffEmailBody ?? '');
    setStaffAddStaffEmailEnabledInput(systemSettings.staffAddStaffEmailEnabled ?? true);
    setStaffAddStaffEmailSubjectInput(systemSettings.staffAddStaffEmailSubject ?? '');
    setStaffAddStaffEmailBodyInput(systemSettings.staffAddStaffEmailBody ?? '');
    setStaffAddRepEmailEnabledInput(systemSettings.staffAddRepEmailEnabled ?? true);
    setStaffAddRepEmailSubjectInput(systemSettings.staffAddRepEmailSubject ?? '');
    setStaffAddRepEmailBodyInput(systemSettings.staffAddRepEmailBody ?? '');
    setMailDeliveryStateInput(resolveMailDeliveryState(systemSettings));
    setMailRedirectAllowlistInput(systemSettings.mailRedirectAllowlist ?? '');
    setTrainingApplyReceiptEnabledInput(systemSettings.trainingApplyReceiptEnabled ?? true);
    setTrainingReminderEnabledInput(systemSettings.trainingReminderEnabled ?? true);
    setBulkMailEnabledInput(systemSettings.bulkMailEnabled ?? true);
    setAuthOtpEnabledInput(systemSettings.authOtpEnabled ?? true);
    setMemberUpdateConfirmEnabledInput(systemSettings.memberUpdateConfirmEnabled ?? true);
    setWithdrawalConfirmEnabledInput(systemSettings.withdrawalConfirmEnabled ?? true);
    setPasswordResetEnabledInput(systemSettings.passwordResetEnabled ?? true);
    setLoginIdChangedEnabledInput(systemSettings.loginIdChangedEnabled ?? true);
    setContactEmailChangedEnabledInput(systemSettings.contactEmailChangedEnabled ?? true);
    setSystemSettingsBaseline(systemSettings);
    setSettingsIsDirty(false);
    setSystemSettingsLoaded(true);
  };

  const loadCredentialEmailAliases = useCallback(async () => {
    setCredentialEmailAliasLoading(true);
    try {
      const { aliases, warning } = await api.getAdminEmailAliases();
      setCredentialEmailAliases(Array.from(new Set((aliases || []).map((value) => String(value || '').trim()).filter(Boolean))));
      setCredentialEmailAliasWarning(warning || null);
    } catch (error) {
      setCredentialEmailAliasWarning(error instanceof Error ? error.message : '送信元アドレス一覧の取得に失敗しました。');
    } finally {
      setCredentialEmailAliasLoading(false);
    }
  }, []);

  // v219 のテンプレート一覧は設定画面でしか使わない。以前は設定の読込直後に取得しており、
  // 管理画面の起動が「認証 → 初期データ → テンプレート」の 3 段直列になっていた。設定画面を開いたときに取る。
  const templateListRequestedRef = useRef(false);
  useEffect(() => {
    if (!isAuthenticated || userRole !== 'ADMIN' || currentView !== 'admin-settings') return;
    if (templateListLoaded || templateListRequestedRef.current) return;
    templateListRequestedRef.current = true;
    api.getCredentialEmailTemplates().then(ts => {
      setEmailTemplates(ts);
      setTemplateListLoaded(true);
    }).catch(() => {
      templateListRequestedRef.current = false;
    });
  }, [isAuthenticated, userRole, currentView, templateListLoaded]);

  useEffect(() => {
    if (!isAuthenticated || userRole !== 'ADMIN' || currentView !== 'admin-settings') return;
    if (credentialEmailAliases.length > 0 || credentialEmailAliasLoading) return;
    void loadCredentialEmailAliases();
  }, [isAuthenticated, userRole, currentView, credentialEmailAliases.length, credentialEmailAliasLoading, loadCredentialEmailAliases]);

  const credentialEmailFromOptions = useMemo(() => {
    return Array.from(new Set([credentialEmailFromInput, ...credentialEmailAliases].map((value) => String(value || '').trim()).filter(Boolean)));
  }, [credentialEmailFromInput, credentialEmailAliases]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const savedLoginId = window.localStorage.getItem('hcmn.member.loginId') || '';
      if (savedLoginId) {
        setMemberLoginId(savedLoginId);
        setResetLoginId(savedLoginId);
        setRememberLoginId(true);
      }
    } catch {
      // ローカル保存が使えない環境では通常入力にフォールバックする。
    }
  }, []);

  const loadAppData = async (
    options: { includeAdminSettings?: boolean; force?: boolean; silent?: boolean } = {},
  ): Promise<{ members: Member[]; trainings: Training[] }> => {
    const { includeAdminSettings = false, force = false, silent = false } = options;
    if (!force && appDataRequestRef.current) {
      return appDataRequestRef.current;
    }

    const request = (async () => {
      try {
        if (!silent) setIsLoading(true);
        if (!silent) setInitError(null);
        const [{ members: nextMembers, trainings: nextTrainings }, systemSettings] = await Promise.all([
          api.fetchAllData(),
          includeAdminSettings
            ? api.getSystemSettings().catch((e: unknown) => {
                setSystemSettingsError(e instanceof Error ? e.message : 'システム設定を取得できませんでした。');
                return null;
              })
            : Promise.resolve(null),
        ]);
        setMembers(nextMembers);
        setTrainings(nextTrainings);
        setFullDataLoaded(true);
        if (userRole !== 'ADMIN') {
          setMemberPortalLoaded(true);
        }
        setTrainingManagementLoaded(true);
        if (systemSettings) {
          setSystemSettingsError(null);
          applySystemSettings(systemSettings);
        }
        return { members: nextMembers, trainings: nextTrainings };
      } catch (error) {
        console.error('Initialization failed:', error);
        if (!silent) {
          setInitError(error instanceof Error ? error.message : 'データの読み込みに失敗しました。');
        }
        throw error;
      } finally {
        if (!silent) setIsLoading(false);
      }
    })();

    appDataRequestRef.current = request;
    try {
      return await request;
    } finally {
      if (appDataRequestRef.current === request) {
        appDataRequestRef.current = null;
      }
    }
  };

  const loadMemberPortalData = async (
    lookup: MemberPortalLookup,
    options: { force?: boolean } = {},
  ): Promise<{ members: Member[]; trainings: Training[] }> => {
    const { force = false } = options;
    if (!lookup.loginId && !lookup.memberId) {
      throw new Error('loginId または memberId が未指定です。');
    }
    if (!force && memberPortalRequestRef.current) {
      return memberPortalRequestRef.current;
    }

    const request = (async () => {
      try {
        setIsLoading(true);
        setInitError(null);
        const next = await callWithConnectionRetry(() => api.getMemberPortalData(lookup));
        setMembers(next.members);
        setTrainings(next.trainings);
        setMemberPortalLoaded(true);
        // v235: バックエンドが解決した memberId/staffId がセッションと異なる場合（ロール変換後など）
        // authenticatedContext を自動補正してマイページが正しい種別で表示されるようにする
        if (next.resolvedMemberId) {
          setAuthenticatedContext(prev => {
            if (!prev) return prev;
            if (prev.memberId === next.resolvedMemberId && (prev.staffId || '') === (next.resolvedStaffId || '')) return prev;
            return { ...prev, memberId: next.resolvedMemberId!, staffId: next.resolvedStaffId || undefined };
          });
          // selectedIdentityId も更新（ロール変換後に正しい Identity が選択されるよう）
          const newIdentityId = next.resolvedStaffId
            ? `${next.resolvedMemberId}-${next.resolvedStaffId}`
            : next.resolvedMemberId;
          setSelectedIdentityId(newIdentityId);
        }
        return next;
      } catch (error) {
        console.error('Member portal initialization failed:', error);
        setInitError(error instanceof Error ? error.message : '会員ページの読み込みに失敗しました。');
        throw error;
      } finally {
        setIsLoading(false);
      }
    })();

    memberPortalRequestRef.current = request;
    try {
      return await request;
    } finally {
      if (memberPortalRequestRef.current === request) {
        memberPortalRequestRef.current = null;
      }
    }
  };

  const loadAdminDashboardData = async (
    options: { force?: boolean } = {},
  ): Promise<AdminDashboardData> => {
    const { force = false } = options;
    if (!force && adminDashboardRequestRef.current) {
      return adminDashboardRequestRef.current;
    }

    const request = (async () => {
      try {
        setAdminDashboardLoading(true);
        setAdminDashboardError(null);
        const next = await api.getAdminDashboardData();
        setAdminDashboardData(next);
        return next;
      } catch (error) {
        console.error('Admin dashboard initialization failed:', error);
        setAdminDashboardError(error instanceof Error ? error.message : '管理コンソールの読み込みに失敗しました。');
        throw error;
      } finally {
        setAdminDashboardLoading(false);
      }
    })();

    adminDashboardRequestRef.current = request;
    try {
      return await request;
    } finally {
      if (adminDashboardRequestRef.current === request) {
        adminDashboardRequestRef.current = null;
      }
    }
  };

  const loadTrainingManagementData = async (
    options: { force?: boolean } = {},
  ): Promise<Training[]> => {
    const { force = false } = options;
    if (!force && trainingManagementRequestRef.current) {
      return trainingManagementRequestRef.current;
    }

    const request = (async () => {
      try {
        setTrainingManagementLoading(true);
        setTrainingManagementError(null);
        const next = await api.getTrainingManagementData();
        setTrainings(next);
        setTrainingManagementLoaded(true);
        return next;
      } catch (error) {
        console.error('Training management initialization failed:', error);
        setTrainingManagementError(error instanceof Error ? error.message : '研修管理コンソールの読み込みに失敗しました。');
        throw error;
      } finally {
        setTrainingManagementLoading(false);
      }
    })();

    trainingManagementRequestRef.current = request;
    try {
      return await request;
    } finally {
      if (trainingManagementRequestRef.current === request) {
        trainingManagementRequestRef.current = null;
      }
    }
  };

  const loadAdminPermissionData = async (
    options: { force?: boolean } = {},
  ): Promise<AdminPermissionData> => {
    const { force = false } = options;
    if (!force && adminPermissionRequestRef.current) {
      return adminPermissionRequestRef.current;
    }

    const request = (async () => {
      try {
        setAdminPermissionLoading(true);
        setAdminPermissionError(null);
        const next = await api.getAdminPermissionData();
        setAdminPermissionData(next);
        return next;
      } catch (error) {
        console.error('Admin permission initialization failed:', error);
        setAdminPermissionError(error instanceof Error ? error.message : 'システム権限データの読み込みに失敗しました。');
        throw error;
      } finally {
        setAdminPermissionLoading(false);
      }
    })();

    adminPermissionRequestRef.current = request;
    try {
      return await request;
    } finally {
      if (adminPermissionRequestRef.current === request) {
        adminPermissionRequestRef.current = null;
      }
    }
  };

  const loadSystemSettings = async (force = false) => {
    if (systemSettingsLoaded && !force) {
      return;
    }
    try {
      const settings = await api.getSystemSettings();
      setSystemSettingsError(null);
      applySystemSettings(settings);
    } catch (e) {
      // 既定値で埋めない（systemSettingsLoaded が false のままなので保存ボタンは押せない）
      setSystemSettingsError(e instanceof Error ? e.message : 'システム設定を取得できませんでした。');
    }
  };

  useEffect(() => {
    const next: Record<string, {
      googleEmail: string;
      linkedAuthId: string;
      permissionLevel: AdminPermissionLevel;
      enabled: boolean;
    }> = {};
    (adminPermissionData?.entries || []).forEach((entry) => {
      next[entry.id] = {
        googleEmail: entry.googleEmail || '',
        linkedAuthId: entry.linkedAuthId || '',
        permissionLevel: entry.permissionLevel || 'ADMIN',
        enabled: entry.enabled,
      };
    });
    setAdminPermissionDrafts(next);
  }, [adminPermissionData]);

  const refreshAllData = async () => {
    const tasks: Promise<unknown>[] = [];
    const portalLookup = authenticatedContext?.memberPortalLoginId
      ? { loginId: authenticatedContext.memberPortalLoginId }
      : authenticatedContext?.memberId
        ? { memberId: authenticatedContext.memberId }
        : null;
    if (userRole !== 'ADMIN' && portalLookup && memberPortalLoaded) {
      tasks.push(loadMemberPortalData(portalLookup, { force: true }));
    }
    if (fullDataLoaded) {
      tasks.push(loadAppData({ includeAdminSettings: userRole === 'ADMIN', force: true, silent: userRole === 'ADMIN' }));
    }
    if (userRole === 'ADMIN') {
      tasks.push(loadAdminDashboardData({ force: true }));
      if (trainingManagementLoaded) {
        tasks.push(loadTrainingManagementData({ force: true }));
      }
    }
    await Promise.all(tasks);
  };


  // ダッシュボードの初期データは「ダッシュボードに入ったとき 1 回」だけ取る。
  // 下の effect は systemSettingsLoaded など多くの値に依存しており、取得結果を反映した
  // （applySystemSettings が systemSettingsLoaded を true にする）だけで再実行される。
  // 以前はそこで読み込み中表示に戻して同じ 221KB を取り直し、表示が毎回約 5 秒遅れていた（docs/301）。
  const adminInitFetchedRef = useRef(false);
  // TRD §1.3.2: 会員一覧（ダッシュボード）・研修管理・権限管理に戻ったときの取り直しの判断（取り始めの世代と時刻）
  const adminInitStampRef = useRef<ViewDataStamp | null>(null);
  const trainingManageStampRef = useRef<ViewDataStamp | null>(null);
  const permissionStampRef = useRef<ViewDataStamp | null>(null);
  const adminDashboardDataRef = useRef<AdminDashboardData | null>(null);
  adminDashboardDataRef.current = adminDashboardData;
  useEffect(() => {
    if (!isAuthenticated) {
      adminInitFetchedRef.current = false;
      return;
    }
    if (currentView !== 'admin') {
      adminInitFetchedRef.current = false;
    }
    const activeIdentities = buildLoginIdentities(members);
    const activeIdentity = activeIdentities.find((identity) => identity.id === selectedIdentityId) || activeIdentities[0];
    const activeMemberId = activeIdentity?.memberId || authenticatedContext?.memberId;

    if (userRole === 'ADMIN' && currentView === 'admin') {
      if (adminInitFetchedRef.current) return;
      adminInitFetchedRef.current = true;
      // 起動時に先行取得した結果があれば 1 回だけ使う。失敗（権限なし等）なら通常どおり取り直し、
      // エラーはこちらの呼び出しで表に出す。
      const prefetched = adminInitPrefetchRef.current;
      adminInitPrefetchRef.current = null;
      // TRD §1.3.2: 戻ってきたとき（表示するデータがある）は、表示はそのまま裏で取り直す（前の取り直しから 10 秒以内で
      // 書き込みが無ければ省く）。読込の表示は初めての読込だけ。書き込みが走っていれば終わるまで待つ。
      const returning = !prefetched && adminDashboardDataRef.current !== null;
      if (returning && adminInitStampRef.current && !shouldRevalidateOnReturn(adminInitStampRef.current, stampNow())) return;
      adminInitStampRef.current = stampNow();
      // v150: 統合APIで1回のround-tripでdashboard+settingsを取得
      (async () => {
        try {
          if (!returning) {
            setAdminDashboardLoading(true);
            setAdminDashboardError(null);
          } else {
            await waitForWritesIdle();
            setKeptViewRefreshState('admin', 'refreshing');
          }
          const { dashboard, settings } = (prefetched && await prefetched) || await callWithConnectionRetry(() => api.getAdminInitData());
          setAdminDashboardData(dashboard);
          applySystemSettings(settings);
          if (returning) setKeptViewRefreshState('admin', 'ok');
        } catch (error) {
          console.error('Admin init failed:', error);
          if (returning) setKeptViewRefreshState('admin', 'failed');
          else setAdminDashboardError(error instanceof Error ? error.message : '管理コンソールの読み込みに失敗しました。');
        } finally {
          if (!returning) setAdminDashboardLoading(false);
        }
      })();
      return;
    }

    if (userRole === 'ADMIN' && currentView === 'training-manage') {
      // TRD §1.3.2: 取ってあれば、書き込みがあったか 60 秒を超えたときだけ取り直す（表示は前のまま）
      if (trainingManagementLoaded && trainingManageStampRef.current && !shouldRevalidateOnReturn(trainingManageStampRef.current, stampNow())) return;
      trainingManageStampRef.current = stampNow();
      loadTrainingManagementData().catch(() => undefined);
      return;
    }

    if (userRole === 'ADMIN' && !systemSettingsLoaded) {
      loadSystemSettings(false).catch(() => undefined);
    }

    if (currentView === 'annual-fee-manage' || currentView === 'member-detail' || currentView === 'staff-detail' || currentView === 'officer-management' || currentView === 'no-admin-access') {
      return;
    }

    if (userRole === 'ADMIN' && (currentView === 'admin-settings' || currentView === 'bulk-mail' || currentView === 'roster-export' || currentView === 'mailing-list-export')) {
      loadSystemSettings(false).catch(() => undefined);
      return;
    }

    // v376.41: 公式LINE投稿依頼コンソールは「研修の投稿」ピッカーに T_研修 が必要なため、
    // systemSettings に加えて loadAppData（trainings）も読み込む（早期 return しない）。
    if (userRole === 'ADMIN' && currentView === 'line-post') {
      loadSystemSettings(false).catch(() => undefined);
      if (!fullDataLoaded) {
        loadAppData({ includeAdminSettings: false, force: true, silent: true }).catch(() => undefined);
      }
      return;
    }

    // TRD §1.3.2: 残す画面はデータを自分で取る。会員・研修の全件（fetchAllData）は要らない。
    // 以前はここを素通りして全件を取り、読込中の骨組みで画面全体を覆っていた（2026-12-27 ステージングで実測・初回 3.4 秒）
    if (userRole === 'ADMIN' && isKeepAliveView(currentView)) {
      return;
    }

    if (userRole === 'ADMIN' && currentView === 'system-permissions') {
      // TRD §1.3.2: 取ってあれば、書き込みがあったか 60 秒を超えたときだけ取り直す（表示は前のまま）
      if (adminPermissionData && permissionStampRef.current && !shouldRevalidateOnReturn(permissionStampRef.current, stampNow())) return;
      permissionStampRef.current = stampNow();
      loadAdminPermissionData().catch(() => undefined);
      return;
    }

    if (!isAdminShell && (currentView === 'profile' || currentView === 'training-apply')) {
      const portalLookup = authenticatedContext?.memberPortalLoginId
        ? { loginId: authenticatedContext.memberPortalLoginId }
        : authenticatedContext?.memberId
          ? { memberId: authenticatedContext.memberId }
          : null;
      if (portalLookup && !memberPortalLoaded) {
        loadMemberPortalData(portalLookup, { force: true }).catch(() => undefined);
      }
      return;
    }

    if (!fullDataLoaded) {
      loadAppData({ includeAdminSettings: userRole === 'ADMIN', force: true }).catch(() => undefined);
    }
  }, [authenticatedContext, currentView, fullDataLoaded, isAuthenticated, memberPortalLoaded, members, selectedIdentityId, systemSettingsLoaded, userRole]);

  const loginIdentities: LoginIdentity[] = useMemo(() => buildLoginIdentities(members), [members]);

  useEffect(() => {
    if (!loginIdentities.length) return;
    if (!selectedIdentityId) {
      setSelectedIdentityId(loginIdentities[0].id);
      return;
    }
    if (!loginIdentities.some((i) => i.id === selectedIdentityId)) {
      setSelectedIdentityId(loginIdentities[0].id);
    }
  }, [loginIdentities, selectedIdentityId]);
  const currentIdentity = loginIdentities.find((i) => i.id === selectedIdentityId) || loginIdentities[0];
  const currentUser = currentIdentity ? members.find((m) => m.id === currentIdentity.memberId) : undefined;
  const adminMemberRows = adminDashboardData?.memberRows || [];
  const deferredMemberListQuery = useDeferredValue(memberListQuery);
  const deferredBusinessMemberQuery = useDeferredValue(businessMemberQuery);
  const currentFiscalYear = adminDashboardData?.currentFiscalYear ?? getFiscalYearForDate(new Date());
  const adminMemberRowById = useMemo(() => {
    const map = new Map<string, AdminDashboardMemberRow>();
    adminMemberRows.forEach(row => map.set(row.memberId, row));
    return map;
  }, [adminMemberRows]);
  const selectedFiscalYear = useMemo(() => {
    if (memberListFiscalYearFilter === 'ALL') return null;
    const fiscalYear = Number(memberListFiscalYearFilter);
    return Number.isFinite(fiscalYear) ? fiscalYear : null;
  }, [memberListFiscalYearFilter]);
  const getDisplayMemberStatus = useCallback((member: AdminDashboardMemberRow) => (
    getMemberStatusAtFiscalYear(member, selectedFiscalYear, currentFiscalYear)
  ), [currentFiscalYear, selectedFiscalYear]);

  // 2026-11-01: 暦で満年数を数える（以前は入会当日の正午より前に「-1年」と出た）
  const computeTenure = useCallback((joinedDate: string): number => (
    computeTenureYears(parseDateString(joinedDate), new Date())
  ), []);

  const filteredAdminMemberRows = useMemo(() => {
    return adminMemberRows.filter((member) => {
      if (memberListFilter !== 'ALL' && member.memberType !== memberListFilter) return false;
      const displayStatus = getMemberStatusAtFiscalYear(member, selectedFiscalYear, currentFiscalYear);
      if (selectedFiscalYear !== null && !displayStatus) return false;
      if (memberListStatusFilter !== 'ALL' && displayStatus !== memberListStatusFilter) return false;
      return matchesSearchQuery(deferredMemberListQuery, [
        member.memberId,
        member.displayName,
        member.kana || '', // v362: フリガナ検索（ひらがな/全角カナ/半角カナ いずれもヒット）
        member.officeName,
      ]);
    });
  }, [adminMemberRows, currentFiscalYear, deferredMemberListQuery, memberListFilter, memberListStatusFilter, selectedFiscalYear]);

  const businessMemberDirectoryRows = useMemo((): BusinessStaffDirectoryRow[] => {
    const dashboardStaffRows = adminDashboardData?.staffRows || [];
    const sourceRows = dashboardStaffRows.length > 0
      ? dashboardStaffRows.map(mapAdminDashboardStaffRow)
      : members
        .filter(member => member.type === MemberType.BUSINESS)
        .flatMap(member => (member.staff || []).map(staff => ({
          member: {
            id: member.id,
            officeName: member.officeName,
            officeNumber: member.officeNumber,
          },
          staff,
        })));

    return sourceRows
      .map(({ member, staff }) => {
        const dashboardRow = adminMemberRowById.get(member.id);
        const key = `${member.id}:${staff.id}`;
        const original = normalizeBusinessStaffDraft(staff);
        const draft = businessStaffDrafts[key] || original;
        const fiscalStatus = getStaffStatusAtFiscalYear(staff, selectedFiscalYear, currentFiscalYear);
        return {
          member,
          staff,
          dashboardRow,
          draft,
          original,
          fiscalStatus,
          searchableValues: [
            member.id,
            member.officeNumber,
            member.officeName,
            staff.id,
            staff.name,
            staff.lastName,
            staff.firstName,
            staff.kana,
            staff.lastKana,
            staff.firstKana,
            staff.email,
            staff.careManagerNumber,
            businessStaffRoleLabel(draft.role),
            businessStaffStatusLabel(draft.status),
            businessStaffMailingPreferenceLabel(draft.mailingPreference),
          ],
        };
      })
      .sort((a, b) => (
        (a.member.officeName || '').localeCompare(b.member.officeName || '', 'ja')
        || a.draft.name.localeCompare(b.draft.name, 'ja')
        || a.staff.id.localeCompare(b.staff.id)
      ));
  }, [adminDashboardData?.staffRows, adminMemberRowById, businessStaffDrafts, currentFiscalYear, members, selectedFiscalYear]);

  const filteredBusinessMemberRows = useMemo(() => {
    return businessMemberDirectoryRows.filter((row) => {
      if (selectedFiscalYear !== null && !row.fiscalStatus) return false;
      if (businessStaffRoleFilter !== 'ALL' && row.draft.role !== businessStaffRoleFilter) return false;
      const effectiveStatus = row.fiscalStatus || row.draft.status;
      if (businessStaffStatusFilter !== 'ALL' && effectiveStatus !== businessStaffStatusFilter) return false;
      return matchesSearchQuery(deferredBusinessMemberQuery, row.searchableValues);
    });
  }, [businessMemberDirectoryRows, businessStaffRoleFilter, businessStaffStatusFilter, deferredBusinessMemberQuery, selectedFiscalYear]);

  const dirtyBusinessStaffRows = useMemo(() => (
    businessMemberDirectoryRows.filter(row => !businessStaffDraftEquals(row.draft, row.original))
  ), [businessMemberDirectoryRows]);

  const businessMemberTotalPages = Math.max(1, Math.ceil(filteredBusinessMemberRows.length / memberListPageSize));
  const pagedBusinessMemberRows = useMemo(() => {
    const start = (businessMemberPage - 1) * memberListPageSize;
    return filteredBusinessMemberRows.slice(start, start + memberListPageSize);
  }, [businessMemberPage, filteredBusinessMemberRows, memberListPageSize]);

  const sortedAdminMemberRows = useMemo(() => {
    const rows = [...filteredAdminMemberRows];
    const dir = memberSortDir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      switch (memberSortKey) {
        case 'memberId': return dir * a.memberId.localeCompare(b.memberId);
        case 'displayName': return dir * a.displayName.localeCompare(b.displayName);
        case 'memberType': return dir * a.memberType.localeCompare(b.memberType);
        case 'trainingCount': return dir * (a.trainingCount - b.trainingCount);
        case 'tenure': return dir * (computeTenure(a.joinedDate) - computeTenure(b.joinedDate));
        case 'status': return dir * (getDisplayMemberStatus(a) || a.status).localeCompare(getDisplayMemberStatus(b) || b.status);
        default: return 0;
      }
    });
    return rows;
  }, [computeTenure, filteredAdminMemberRows, getDisplayMemberStatus, memberSortDir, memberSortKey]);

  const memberListTotalPages = Math.max(1, Math.ceil(sortedAdminMemberRows.length / memberListPageSize));
  const pagedAdminMemberRows = useMemo(() => {
    const start = (memberListPage - 1) * memberListPageSize;
    return sortedAdminMemberRows.slice(start, start + memberListPageSize);
  }, [sortedAdminMemberRows, memberListPage, memberListPageSize]);

  const filteredDashboardBusinessStaffCount = useMemo(() => {
    return filteredAdminMemberRows
      .filter((member) => member.memberType === MemberType.BUSINESS)
      .reduce((sum, member) => sum + (member.enrolledStaffCount ?? 0), 0);
  }, [filteredAdminMemberRows]);

  const filteredDashboardMetrics = useMemo(() => {
    const joinedCount = filteredAdminMemberRows.filter((member) => {
      const joined = parseDateString(member.joinedDate);
      if (!joined) return false;
      if (selectedFiscalYear === null) return true;
      const { start, end } = getFiscalYearBounds(selectedFiscalYear);
      return joined >= start && joined <= end;
    }).length;

    const withdrawnCount = filteredAdminMemberRows.filter((member) => {
      const withdrawn = parseDateString(member.withdrawnDate);
      if (!withdrawn) return false;
      if (selectedFiscalYear === null) return true;
      const { start, end } = getFiscalYearBounds(selectedFiscalYear);
      return withdrawn >= start && withdrawn <= end;
    }).length;

    return {
      memberCount: filteredAdminMemberRows.length,
      individualCount: filteredAdminMemberRows.filter((member) =>
        member.memberType === MemberType.INDIVIDUAL || member.memberType === MemberType.SUPPORT,
      ).length,
      businessCount: filteredAdminMemberRows.filter((member) => member.memberType === MemberType.BUSINESS).length,
      businessStaffCount: filteredDashboardBusinessStaffCount,
      currentYearJoinedCount: joinedCount,
      currentYearWithdrawnCount: withdrawnCount,
      fiscalYearLabel: selectedFiscalYear === null ? '全期間' : `${selectedFiscalYear}年度`,
      hasFilteredView:
        memberListFilter !== 'ALL' ||
        memberListStatusFilter !== DEFAULT_MEMBER_STATUS_FILTER ||
        memberListFiscalYearFilter !== DEFAULT_MEMBER_FISCAL_YEAR_FILTER ||
        memberListQuery.trim().length > 0,
    };
  }, [
    filteredAdminMemberRows,
    filteredDashboardBusinessStaffCount,
    memberListFilter,
    memberListFiscalYearFilter,
    memberListQuery,
    memberListStatusFilter,
    selectedFiscalYear,
  ]);

  const availableFiscalYears = useMemo(() => {
    // 会計年度（4月〜翌3月）の範囲を算出
    const toFiscalYear = (d: Date) => d.getMonth() < 3 ? d.getFullYear() - 1 : d.getFullYear();
    let minFY = Infinity;
    adminMemberRows.forEach(m => {
      if (m.joinedDate) {
        const d = parseDateString(m.joinedDate);
        if (d) {
          const fy = toFiscalYear(d);
          if (fy < minFY) minFY = fy;
        }
      }
    });
    if (!isFinite(minFY)) return [currentFiscalYear];
    const years: number[] = [];
    for (let y = currentFiscalYear; y >= minFY; y--) years.push(y);
    return years;
  }, [adminMemberRows, currentFiscalYear]);

  const toggleMemberSort = useCallback((key: MemberSortKey) => {
    if (memberSortKey === key) {
      setMemberSortDir(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setMemberSortKey(key);
      setMemberSortDir('asc');
    }
    setMemberListPage(1);
  }, [memberSortKey]);

  const MemberSortIndicator: React.FC<{ sortKey: MemberSortKey }> = ({ sortKey }) => {
    if (memberSortKey !== sortKey) return <span className="text-slate-300 ml-1">&#8693;</span>;
    return <span className="text-primary-600 ml-1">{memberSortDir === 'asc' ? '\u25B2' : '\u25BC'}</span>;
  };

  const handleWithdrawMember = async (memberId: string) => {
    if (!confirm(`会員 ${memberId} を退会処理しますか？この操作は会員の状態を「退会済」に変更します。`)) return;
    try {
      setWithdrawingMemberId(memberId);
      await api.withdrawMember(memberId);
      await loadAdminDashboardData({ force: true });
    } catch (e) {
      alert(e instanceof Error ? e.message : '退会処理に失敗しました。');
    } finally {
      setWithdrawingMemberId(null);
    }
  };

  // v363.2: 会員詳細をモーダル overlay で表示する。currentView は変更せず元画面を維持。
  // 新タブ方式（v363）は GAS DOMAIN 認証で毎回ログイン画面に戻る問題のため廃止。
  const openMemberDetail = async (memberId: string) => {
    try {
      const loadedMember = members.find(m => m.id === memberId);
      if (fullDataLoaded && loadedMember) {
        setSelectedMemberForDetailId(memberId);
        setSelectedMemberForDetailSnapshot(loadedMember);
        setMemberDetailModalOpen(true);
        return;
      }
      // v376.9 perf: 会員詳細を開くだけなので getSystemSettings は不要（initial load 時に取得済み）
      const { members: freshMembers } = await loadAppData({ force: true });
      const found = freshMembers.find(m => m.id === memberId);
      if (!found) {
        alert('会員データの取得に失敗しました。');
        return;
      }
      setSelectedMemberForDetailId(found.id);
      setSelectedMemberForDetailSnapshot(found);
      setMemberDetailModalOpen(true);
    } catch (e) {
      alert(e instanceof Error ? e.message : '会員データの読み込みに失敗しました。');
    }
  };

  // v363.2: モーダル閉じる処理
  const closeMemberDetailModal = () => {
    setMemberDetailModalOpen(false);
    setSelectedMemberForDetailId(null);
    setSelectedMemberForDetailSnapshot(null);
    setSelectedStaffForDetail(null);
  };

  // ESC キーでモーダルを閉じる
  useEffect(() => {
    if (!memberDetailModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMemberDetailModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberDetailModalOpen]);

  useEffect(() => {
    setMemberListPage(1);
  }, [memberListFilter, memberListStatusFilter, memberListFiscalYearFilter, memberListQuery, memberListPageSize]);

  useEffect(() => {
    setBusinessMemberPage(1);
  }, [businessMemberQuery, businessStaffRoleFilter, businessStaffStatusFilter, memberListFiscalYearFilter, memberListPageSize]);

  useEffect(() => {
    if (memberListPage > memberListTotalPages) {
      setMemberListPage(memberListTotalPages);
    }
  }, [memberListPage, memberListTotalPages]);

  useEffect(() => {
    if (businessMemberPage > businessMemberTotalPages) {
      setBusinessMemberPage(businessMemberTotalPages);
    }
  }, [businessMemberPage, businessMemberTotalPages]);

  const updateBusinessStaffDraft = (memberId: string, staff: Staff, patch: Partial<BusinessStaffDraft>) => {
    const key = `${memberId}:${staff.id}`;
    setBusinessStaffSaveMessage(null);
    setBusinessStaffSaveError(null);
    setBusinessStaffDrafts((prev) => {
      const original = normalizeBusinessStaffDraft(staff);
      const nextDraft = { ...(prev[key] || original), ...patch };
      const next = { ...prev };
      if (businessStaffDraftEquals(nextDraft, original)) {
        delete next[key];
      } else {
        next[key] = nextDraft;
      }
      return next;
    });
  };

  const openBusinessStaffDetail = (memberId: string, staffId: string) => {
    setStaffSaveToast(null);
    setSelectedMemberForDetailId(memberId);
    setSelectedMemberForDetailSnapshot(members.find(m => m.id === memberId) || null);
    setSelectedStaffForDetail({ memberId, staffId });
    setCurrentView('staff-detail');
  };

  const saveBusinessStaffDrafts = () => businessStaffSaveGuardRef.current!.run(async () => {
    if (dirtyBusinessStaffRows.length === 0 || businessStaffSaving) return;
    const invalidRow = dirtyBusinessStaffRows.find(row => (
      !row.draft.name.trim()
      || !row.draft.kana.trim()
      || (!!row.draft.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.draft.email.trim()))
    ));
    if (invalidRow) {
      setBusinessStaffSaveMessage(null);
      setBusinessStaffSaveError('未入力またはメール形式が不正な行があります。氏名、カナ、メールを確認してください。');
      return;
    }
    setBusinessStaffSaving(true);
    setBusinessStaffSaveMessage(null);
    setBusinessStaffSaveError(null);
    let savedCount = 0;
    try {
      for (const row of dirtyBusinessStaffRows) {
        await api.updateStaff({
          staffId: row.staff.id,
          memberId: row.member.id,
          name: row.draft.name.trim(),
          kana: row.draft.kana.trim(),
          email: row.draft.email.trim(),
          role: row.draft.role,
          status: row.draft.status,
          mailingPreference: row.draft.mailingPreference,
        });
        savedCount += 1;
      }
      setBusinessStaffDrafts({});
      setBusinessStaffSaveMessage(`${savedCount}件の職員情報を保存しました。`);
      loadAdminDashboardData({ force: true }).catch(() => undefined);
      // v376.9 perf: 職員情報保存では SystemSettings は不変。getSystemSettings の往復を省略
      await loadAppData({ force: true, silent: true });
    } catch (e) {
      setBusinessStaffSaveError(e instanceof Error ? e.message : '職員情報の保存に失敗しました。');
      if (savedCount > 0) {
        setBusinessStaffSaveMessage(`${savedCount}件は保存済みです。未保存の行を確認してください。`);
      }
      loadAdminDashboardData({ force: true }).catch(() => undefined);
      // v376.9 perf: 同上（保存失敗パスでも settings は不変）
      loadAppData({ force: true, silent: true }).catch(() => undefined);
    } finally {
      setBusinessStaffSaving(false);
    }
  });

  const memberPageTypeLabel = useMemo(() => {
    if (!currentIdentity) return '未選択';
    let label = sharedMemberTypeLabel(currentIdentity.type);
    if (currentIdentity.type === MemberType.BUSINESS) {
      label = `${label}（${businessStaffRoleLabel(currentIdentity.staffRole || 'STAFF')}）`;
    }
    return label;
  }, [currentIdentity]);

  const selectedMemberForDetail = selectedMemberForDetailId
    ? members.find(m => m.id === selectedMemberForDetailId)
      || (selectedMemberForDetailSnapshot?.id === selectedMemberForDetailId ? selectedMemberForDetailSnapshot : undefined)
    : undefined;

  const resolveIdentityId = (
    ctx: { memberId: string; staffId?: string; canAccessAdminPage: boolean },
    identities: LoginIdentity[],
  ): string => {
    const targetId = ctx.staffId ? `${ctx.memberId}-${ctx.staffId}` : ctx.memberId;
    const found = identities.find((identity) => identity.id === targetId);
    return found ? found.id : (identities[0]?.id || targetId);
  };

  const applyAuthContext = (
    ctx: Pick<MemberLoginResult | AdminLoginResult, 'authMethod' | 'memberId' | 'staffId' | 'loginId' | 'canAccessAdminPage'> & {
      adminPermissionLevel?: AdminPermissionLevel;
      sessionToken?: string;
      // docs/246 Phase 3: ロール解決後の RBAC 情報（admin session のみ）
      isMaster?: boolean;
      allowedMenus?: string[];
      roleName?: string;
      trainingEditScope?: 'ALL' | 'OWN';
      personName?: string;
    },
    availableMembers: Member[] = members,
  ) => {
    const identities = buildLoginIdentities(availableMembers);
    setAuthenticatedContext({
      memberId: ctx.memberId,
      staffId: ctx.staffId,
      memberPortalLoginId: ctx.authMethod === 'PASSWORD' ? ctx.loginId : undefined,
    });
    if (ctx.authMethod === 'PASSWORD' && ctx.sessionToken) {
      api.setMemberSessionToken(ctx.sessionToken);
    }
    setSelectedIdentityId(resolveIdentityId(ctx, identities));
    const permLevel = ctx.adminPermissionLevel || null;
    setAdminPermissionLevel(permLevel);
    // docs/246 Phase 3: RBAC 情報を session state へ
    if (ctx.allowedMenus && typeof ctx.isMaster === 'boolean') {
      setAdminSessionRbac({
        isMaster: ctx.isMaster,
        allowedMenus: ctx.allowedMenus,
        roleName: ctx.roleName,
        trainingEditScope: ctx.trainingEditScope,
        personName: ctx.personName,
        loginId: ctx.loginId,
      });
    } else {
      setAdminSessionRbac(null);
    }
    // docs/246 Phase 3-B: 初期 view を allowedMenus に基づいて選択。管理画面を使えない人は、
    // 管理 shell では「使える画面なし」、それ以外（統合 shell）では会員マイページへ。
    if (permLevel === 'GENERAL' || !ctx.canAccessAdminPage) {
      setUserRole('MEMBER');
      setCurrentView(isAdminShell ? 'no-admin-access' : 'profile');
    } else {
      setUserRole('ADMIN');
      const initial = pickInitialAdminView(ctx.isMaster, ctx.allowedMenus, permLevel);
      setCurrentView(initial);
    }
    setIsAuthenticated(true);
    setAuthError(null);
  };

  // docs/246 Phase 3-B: ログイン直後の初期 view 選択。
  // 優先度: members-list（admin） → training-manage → admin-settings → 最初の許可メニュー → 'no-admin-access'（開ける画面が無い）。
  // session に allowedMenus が無い場合は legacy 二択 fallback。
  function pickInitialAdminView(
    isMaster: boolean | undefined,
    allowedMenus: string[] | undefined,
    legacyLevel: AdminPermissionLevel | null,
  ): string {
    if (allowedMenus && typeof isMaster === 'boolean') {
      const rbacView = { isMaster, allowedMenus };
      const ok = (menuId: string) => canAccessMenu(rbacView, menuId);
      const preferred: Array<[string, string]> = [
        ['members-list', 'admin'],
        ['training-manage', 'training-manage'],
        ['annual-fee', 'annual-fee-manage'],
        ['admin-settings', 'admin-settings'],
      ];
      for (const [menu, view] of preferred) {
        if (ok(menu)) return view;
      }
      // 上記いずれも無い場合、allowedMenus 最初のものから view 解決
      const menuToView: Record<string, string> = {
        'members-list': 'admin', 'change-requests': 'change-requests',
        'annual-fee': 'annual-fee-manage', 'payment-history': 'payment-history',
        'claim-management': 'claim-management', 'roster-export': 'roster-export',
        'mailing-list-export': 'mailing-list-export',
        'training-manage': 'training-manage', 'bulk-mail': 'bulk-mail', 'line-post': 'line-post',
        'officer-management': 'officer-management',
        'admin-settings': 'admin-settings', 'system-permissions': 'system-permissions',
        'data-management': 'member-delete',
        'data-export': 'data-export',
      };
      for (const m of allowedMenus) {
        if (menuToView[m]) return menuToView[m];
      }
      // 開ける管理画面が 1 つも無いロール（一般・画面メニューを外したカスタムロール）。
      // 以前は 'profile'（会員マイページ）を返し、会員データを読まない管理画面で読み込み中のまま止まっていた。
      return 'no-admin-access';
    }
    // legacy fallback
    if (legacyLevel === 'TRAINING_MANAGER' || legacyLevel === 'TRAINING_REGISTRAR') return 'training-manage';
    return 'admin';
  }

  // 管理者 shell: ページロード時にGoogle セッションを自動確認し認証を試みる。
  // 成功 → 管理ダッシュボードへ即遷移。失敗 → 404 表示（管理機能の存在を隠蔽）。
  // 管理者 shell の起動では、認証確認と同時に初期データ（ダッシュボード＋設定）を先行取得する。
  // 初期データ API はサーバ側で毎回認証・認可を通すため、先に投げても権限の無い人には何も返らない。
  // 直列（認証 → 初期データ）だと呼び出し 1 回分（約 2 秒の固定費）だけ表示が遅れていた。
  const adminInitPrefetchRef = useRef<Promise<Awaited<ReturnType<typeof api.getAdminInitData>> | null> | null>(null);
  // docs/330 §3: 先行取得した初期データに同梱された未処理件数。ダッシュボードが先行取得を消費しても失われないよう別に持つ
  const adminInitCountRef = useRef<Promise<number | null> | null>(null);
  useEffect(() => {
    if (!isAdminShell) return;
    let cancelled = false;
    // 認証の結果を画面に入れる（API の経路と埋め込みの経路で同じ）
    const applyAdminAutoAuth = (auth: AdminLoginResult) => {
      setFullDataLoaded(false);
      setMemberPortalLoaded(false);
      setAdminDashboardData(null);
      setTrainingManagementLoaded(false);
      setTrainingManagementError(null);
      setAdminPermissionData(null);
      setAdminPermissionError(null);
      setSystemSettingsLoaded(false);
      // applyAuthContext はこの effect 内で直接呼べないため、個々の setter を呼ぶ
      const identities = buildLoginIdentities([]);
      setAuthenticatedContext({ memberId: auth.memberId, staffId: auth.staffId, memberPortalLoginId: undefined });
      setSelectedIdentityId(resolveIdentityId(auth, identities));
      const permLevel = auth.adminPermissionLevel || null;
      setAdminPermissionLevel(permLevel);
      // docs/246 Phase 3: RBAC 情報も保存
      if (auth.allowedMenus && typeof auth.isMaster === 'boolean') {
        setAdminSessionRbac({
          isMaster: auth.isMaster,
          allowedMenus: auth.allowedMenus,
          roleName: auth.roleName,
          trainingEditScope: auth.trainingEditScope,
          personName: auth.personName,
          loginId: auth.loginId,
        });
      } else {
        setAdminSessionRbac(null);
      }
      const initialView = permLevel === 'GENERAL' || !auth.canAccessAdminPage
        ? 'no-admin-access'
        : pickInitialAdminView(auth.isMaster, auth.allowedMenus, permLevel);
      // 先行取得はダッシュボードで始まる人のためのもの。それ以外では後で古い結果を使わないよう捨てる。
      if (initialView !== 'admin') adminInitPrefetchRef.current = null;
      setUserRole('ADMIN');
      setCurrentView(initialView as View);
      setIsAuthenticated(true);
      setAuthError(null);
    };

    // 2026-11-15 docs/332 §13・データ・IF §5.6: doGet が埋め込んだ認証・マスタ・初期データがあれば、起動の API を呼ばずに描く。
    // 表示の後に refreshAdminBoot を 1 回だけ呼び、ログイン成功の記録・最新の権限とマスタ・変わっていれば初期データを受け取る。
    const boot = takeAdminBoot();
    if (boot) {
      setMasterOptions(boot.auth.masters);
      if (boot.init) {
        const init = boot.init;
        adminInitPrefetchRef.current = Promise.resolve(init);
        adminInitCountRef.current = Promise.resolve(typeof init.pendingChangeRequestCount === 'number' ? init.pendingChangeRequestCount : null);
      } else {
        adminInitPrefetchRef.current = null;
        adminInitCountRef.current = null;
      }
      applyAdminAutoAuth(boot.auth);
      setAdminAutoAuthDone(true);
      const noticeMinutes = refreshNoticeAgeMinutes(boot, Date.now());
      if (noticeMinutes !== null) setAdminBootNotice({ kind: 'refreshing', minutes: noticeMinutes });
      // 常時計測（docs/332 §13.11）: iframe の読み込み開始から埋め込みで描くまで。doGet と外側の読み込みは含まない
      const renderedMs = Math.round(performance.now());
      callWithConnectionRetry(() => api.refreshAdminBoot(boot.initVersion || '', renderedMs))
        .then((refreshed) => {
          if (cancelled) return;
          const latest = refreshed.auth;
          // 画面の場所は動かさない。権限の表示だけ最新にする（以後の操作はすべてサーバーで認可する）
          setAdminPermissionLevel(latest.adminPermissionLevel || null);
          if (latest.allowedMenus && typeof latest.isMaster === 'boolean') {
            setAdminSessionRbac({
              isMaster: latest.isMaster,
              allowedMenus: latest.allowedMenus,
              roleName: latest.roleName,
              trainingEditScope: latest.trainingEditScope,
              personName: latest.personName,
              loginId: latest.loginId,
            });
          }
          if (refreshed.init) {
            const fresh = refreshed.init;
            // ダッシュボードがまだ埋め込みを使っていなければ、新しい方を使わせる
            if (adminInitPrefetchRef.current) adminInitPrefetchRef.current = Promise.resolve(fresh);
            setAdminDashboardData(fresh.dashboard);
            applySystemSettings(fresh.settings);
            if (typeof fresh.pendingChangeRequestCount === 'number') setPendingChangeRequestCount(fresh.pendingChangeRequestCount);
          }
          setAdminBootNotice(null);
        })
        .catch((error) => {
          // 404 にはしない（一時的な不調で締め出さない）。古い内容を出しているときだけ案内する
          console.warn('refreshAdminBoot failed:', error);
          if (!cancelled && noticeMinutes !== null) setAdminBootNotice({ kind: 'failed', minutes: noticeMinutes });
        });
      return () => { cancelled = true; };
    }

    const attemptAutoAuth = async () => {
      try {
        const initPrefetch = callWithConnectionRetry(() => api.getAdminInitData()).catch(() => null);
        adminInitPrefetchRef.current = initPrefetch;
        adminInitCountRef.current = initPrefetch.then((init) => (init && typeof init.pendingChangeRequestCount === 'number' ? init.pendingChangeRequestCount : null));
        const auth = await callWithConnectionRetry(() => api.checkAdminBySession());
        if (cancelled) return;
        applyAdminAutoAuth(auth);
      } catch (error) {
        // 接続をあきらめた場合は 404（管理機能の隠蔽）を出さず、ConnectionRetryNotice の案内に任せる。
        if (isConnectionGaveUp(error)) return;
        if (!cancelled) setAdminAutoAuthFailed(true);
      } finally {
        if (!cancelled) setAdminAutoAuthDone(true);
      }
    };
    attemptAutoAuth();
    return () => { cancelled = true; };
  }, [isAdminShell]); // eslint-disable-line react-hooks/exhaustive-deps

  // v319: 管理者ログイン後に変更申請 PENDING カウントを取得
  // 2026-11-12 docs/330 §3: 起動時の初期データに同梱された件数があればそれを使う（直列の往復を 1 本減らす）。
  // 同梱が無い（権限が無い・先行取得していない・失敗した）ときだけ個別に取る。
  useEffect(() => {
    if (!isAuthenticated || userRole !== 'ADMIN') return;
    let cancelled = false;
    const bundled = adminInitCountRef.current;
    adminInitCountRef.current = null;
    (async () => {
      const count = bundled ? await bundled.catch(() => null) : null;
      if (cancelled) return;
      if (typeof count === 'number') {
        setPendingChangeRequestCount(count);
        return;
      }
      callApi<{ status: string }[]>('getAdminChangeRequests', { status: 'PENDING' })
        .then((reqs) => { if (!cancelled) setPendingChangeRequestCount(reqs.filter((r) => r.status === 'PENDING').length); })
        .catch(() => { /* サイレント失敗 */ });
    })();
    return () => { cancelled = true; };
  }, [isAuthenticated, userRole]);

  // v192: 管理者ログインをセッション認証のみに分離（getMemberPortalData_ を呼ばない）
  // adminLoginWithData は checkAdminBySession + getMemberPortalData を1呼び出しで実行していたため
  // 管理者ログインに 15〜18 秒かかっていた。checkAdminBySession のみに変更し即時遷移。
  const handleAdminSessionLogin = async () => {
    try {
      setAuthBusy(true);
      setAuthError(null);
      const auth = await callWithConnectionRetry(() => api.checkAdminBySession());
      setFullDataLoaded(false);
      setMemberPortalLoaded(false);
      setAdminDashboardData(null);
      setTrainingManagementLoaded(false);
      setTrainingManagementError(null);
      setAdminPermissionData(null);
      setAdminPermissionError(null);
      setSystemSettingsLoaded(false);
      applyAuthContext(auth, []);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Google認証に失敗しました。');
    } finally {
      setAuthBusy(false);
    }
  };

  // v359: 会員ログインは認証だけ先に完了し、ポータルデータは遅延ロードして体感待ち時間を短縮する。
  const handleMemberLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setAuthBusy(true);
      setAuthError(null);
      const loginId = memberLoginId.trim();
      const auth = await api.memberLogin(loginId, memberPassword);
      if (typeof window !== 'undefined') {
        try {
          if (rememberLoginId) {
            window.localStorage.setItem('hcmn.member.loginId', loginId);
          } else {
            window.localStorage.removeItem('hcmn.member.loginId');
          }
        } catch {
          // 保存に失敗してもログイン自体は継続する。
        }
      }
      setMembers([]);
      setTrainings([]);
      setMemberPortalLoaded(false);
      applyAuthContext(auth, []);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'ログインに失敗しました。');
    } finally {
      setAuthBusy(false);
    }
  };

  const openPasswordReset = () => {
    setResetModalOpen(true);
    setResetStep('request');
    setResetLoginId(memberLoginId.trim());
    setResetEmail('');
    setResetCode('');
    setResetNewPassword('');
    setResetConfirmPassword('');
    setResetMessage(null);
    setResetError(null);
  };

  const handlePasswordResetRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setResetBusy(true);
      setResetError(null);
      setResetMessage(null);
      const result = await api.requestPasswordReset(resetLoginId.trim(), resetEmail.trim());
      setResetStep('complete');
      setResetMessage(result.message || `手続き用メールを送信しました。${result.expiresInMinutes}分以内に確認コードを入力してください。`);
    } catch (error) {
      setResetError(error instanceof Error ? error.message : 'パスワード再設定メールの送信に失敗しました。');
    } finally {
      setResetBusy(false);
    }
  };

  const handlePasswordResetComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetNewPassword !== resetConfirmPassword) {
      setResetError('新しいパスワードと確認用パスワードが一致しません。');
      return;
    }
    try {
      setResetBusy(true);
      setResetError(null);
      setResetMessage(null);
      const result = await api.completePasswordReset(resetLoginId.trim(), resetCode.trim(), resetNewPassword);
      setMemberLoginId(resetLoginId.trim());
      setMemberPassword('');
      setResetMessage(result.message || 'パスワードを再設定しました。新しいパスワードでログインしてください。');
      setResetCode('');
      setResetNewPassword('');
      setResetConfirmPassword('');
    } catch (error) {
      setResetError(error instanceof Error ? error.message : 'パスワード再設定に失敗しました。');
    } finally {
      setResetBusy(false);
    }
  };


  const handleTrainingSave = async (training: Training): Promise<Training> => {
    const saved = await api.saveTraining(training);
    setTrainings((prev) => {
      const exists = prev.some((t) => t.id === saved.id);
      if (exists) return prev.map((t) => (t.id === saved.id ? saved : t));
      return [...prev, saved];
    });
    if (userRole === 'ADMIN') {
      loadAdminDashboardData({ force: true }).catch(() => undefined);
    }
    return saved;
  };

  // v376.7: 研修 soft delete / restore（admin のみ）
  const handleTrainingDelete = async (trainingId: string): Promise<void> => {
    await api.softDeleteTraining(trainingId);
    setTrainings((prev) => prev.map((t) => (t.id === trainingId ? { ...t, isDeleted: true } : t)));
    if (userRole === 'ADMIN') {
      loadAdminDashboardData({ force: true }).catch(() => undefined);
    }
  };
  const handleTrainingRestore = async (trainingId: string): Promise<void> => {
    await api.restoreTraining(trainingId);
    setTrainings((prev) => prev.map((t) => (t.id === trainingId ? { ...t, isDeleted: false } : t)));
    if (userRole === 'ADMIN') {
      loadAdminDashboardData({ force: true }).catch(() => undefined);
    }
  };

  const handleTrainingApply = async (trainingId: string): Promise<void> => {
    if (!currentIdentity) {
      throw new Error('ログイン情報が見つかりません。');
    }
    await api.applyTraining({
      trainingId,
      memberId: currentIdentity.memberId,
      staffId: currentIdentity.staffId,
    });
    await refreshAllData();
  };

  const handleTrainingCancel = async (trainingId: string): Promise<void> => {
    if (!currentIdentity) {
      throw new Error('ログイン情報が見つかりません。');
    }
    await api.cancelTraining({
      trainingId,
      memberId: currentIdentity.memberId,
      staffId: currentIdentity.staffId,
    });
    await refreshAllData();
  };

  // 2026-10-13: 保存できたかを返す。以前はエラーを中で握りつぶしていたため、呼び出し側が
  // 失敗の後に「保存しました」と出し、画面の値も保存されていないまま残っていた。
  const handleMemberSave = async (updatedMember: Member): Promise<boolean> => {
    const previous = members.find((m) => m.id === updatedMember.id);
    setMembers((prev) => prev.map((m) => (m.id === updatedMember.id ? updatedMember : m)));
    try {
      if (userRole === 'ADMIN') {
        await api.updateMember(updatedMember);
        loadAdminDashboardData({ force: true }).catch(() => undefined);
      } else {
        const memberPortalLoginId = authenticatedContext?.memberPortalLoginId || memberLoginId;
        if (!memberPortalLoginId) {
          throw new Error('会員マイページのログインIDを解決できません。');
        }
        await api.updateMemberSelf(updatedMember, memberPortalLoginId);
      }
      return true;
    } catch (e) {
      console.error('Sync failed:', e);
      // 画面の値を保存前に戻す（保存されていない値を保存済みに見せない）
      if (previous) setMembers((prev) => prev.map((m) => (m.id === previous.id ? previous : m)));
      alert('保存に失敗しました。' + (e instanceof Error && e.message ? '\n' + e.message : ''));
      return false;
    }
  };

  const logout = () => {
    setIsAuthenticated(false);
    setUserRole('MEMBER');
    setCurrentView('profile');
    setAnnualFeeHasUnsavedChanges(false);
    setPendingAnnualFeeAction(null);
    setAuthTab(defaultAuthTab);
    setAuthError(null);
    setMemberPassword('');
    setSelectedIdentityId('');
    api.setMemberSessionToken(null);
    setAuthenticatedContext(null);
    setSelectedMemberForDetailId(null);
    setSelectedMemberForDetailSnapshot(null);
    setSelectedStaffForDetail(null);
    setStaffSaveToast(null);
    setMembers([]);
    setTrainings([]);
    setFullDataLoaded(false);
    setMemberPortalLoaded(false);
    setAdminDashboardData(null);
    setAdminDashboardError(null);
    setTrainingManagementLoaded(false);
    setTrainingManagementError(null);
    setAdminPermissionData(null);
    setAdminPermissionError(null);
    setAdminPermissionQuery('');
    setAdminPermissionDrafts({});
    setNewAdminPermission({
      googleEmail: '',
      linkedAuthId: '',
      permissionLevel: 'ADMIN' as AdminPermissionLevel,
      enabled: true,
    });
    setAdminPermissionLevel(null);
    setAdminSessionRbac(null); // docs/246 Phase 3
    setSystemSettingsLoaded(false);
  };

  useEffect(() => {
    const dialog = annualFeeLeaveDialogRef.current;
    if (!dialog) return;
    if (!pendingAnnualFeeAction) {
      if (dialog.open) dialog.close();
      return;
    }
    if (!dialog.open) dialog.showModal();
  }, [pendingAnnualFeeAction]);

  // docs/246 Phase 3-B: view id → menu id 逆引き（permission-aware routing で使用）
  const viewToMenuId: Record<string, string> = {
    'admin': 'members-list', 'member-detail': 'members-list', 'staff-detail': 'members-list',
    'change-requests': 'change-requests',
    'annual-fee-manage': 'annual-fee', 'payment-history': 'payment-history',
    'claim-management': 'claim-management',
    'roster-export': 'roster-export', 'mailing-list-export': 'mailing-list-export',
    'training-manage': 'training-manage', 'bulk-mail': 'bulk-mail', 'line-post': 'line-post',
    'officer-management': 'officer-management',
    'admin-settings': 'admin-settings', 'system-permissions': 'system-permissions',
    'member-delete': 'data-management',
    'data-export': 'data-export',
    // member-side views（admin role でも触れる）は menuId 無しで素通り
    'profile': '', 'training-apply': '',
  };

  const isViewAllowed = (view: string): boolean => {
    if (!effectiveRbac) return true; // session 未取得時は素通り（legacy 互換）
    const menuId = viewToMenuId[view];
    if (!menuId) return true; // mapping 無しは常に許可（member ページや未定義 view）
    return canAccessMenu(effectiveRbac, menuId);
  };

  // ── TRD §1.3.2・docs/341: 開いた画面を残す（keep-alive）・戻ったら裏で取り直す・先読み ──────────────
  const keepAliveEnabled = isAdminShell && isAuthenticated && userRole === 'ADMIN';
  const [keptViews, setKeptViews] = useState<View[]>([]);
  // 裏の取り直しの状態（画面ごと）。'refreshing' は「最新の内容に更新しています…」、'failed' は「確認できませんでした」を出す
  const [keptViewRefreshStates, setKeptViewRefreshStates] = useState<Record<string, KeepAliveRefreshState>>({});
  const setKeptViewRefreshState = useCallback((view: string, state: KeepAliveRefreshState) => {
    setKeptViewRefreshStates((prev) => (prev[view] === state ? prev : { ...prev, [view]: state }));
  }, []);
  const prefetchPendingRef = useRef<Set<string>>(new Set());
  const [prefetchArmed, setPrefetchArmed] = useState(false);
  const [prefetchTick, setPrefetchTick] = useState(0);
  const handleKeptViewLoaded = useCallback((view: string) => {
    if (prefetchPendingRef.current.delete(view)) setPrefetchTick((t) => t + 1);
  }, []);
  // 先読みは、書き込みが終わったとき・失敗から時間がたったときにも進め直す（C4）
  useEffect(() => subscribeApiActivity(() => setPrefetchTick((t) => t + 1)), []);

  // 開いた画面を残す（組み立ては描画のときに足すので、ここは状態をそろえるだけ）
  useEffect(() => {
    if (!keepAliveEnabled || !isKeepAliveView(currentView)) return;
    setKeptViews((prev) => (prev.includes(currentView) ? prev : [...prev, currentView]));
  }, [keepAliveEnabled, currentView]);

  // ロール視点プレビューのロールを替えた・ログアウトしたら、残した画面と先読みをすべて捨てる（R4）
  useEffect(() => {
    setKeptViews([]);
    setKeptViewRefreshStates({});
    prefetchPendingRef.current = new Set();
    setPrefetchArmed(false);
  }, [previewRoleId, keepAliveEnabled]);

  // 先読みを始める: 最初の画面が出て、手が空いたら（R6）
  useEffect(() => {
    if (!PREFETCH_ENABLED || !keepAliveEnabled || prefetchArmed || adminDashboardLoading || !effectiveRbac) return;
    const arm = () => setPrefetchArmed(true);
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const handle = w.requestIdleCallback(arm, { timeout: 5000 });
      return () => w.cancelIdleCallback?.(handle);
    }
    const timer = window.setTimeout(arm, 3000);
    return () => window.clearTimeout(timer);
  }, [keepAliveEnabled, prefetchArmed, adminDashboardLoading, effectiveRbac]);

  // 研修管理（データは App の状態）も、先読みを始めたら 1 回だけ取っておく（2026-12-27 ステージング実測: 初回 1.3 秒）
  useEffect(() => {
    if (!prefetchArmed || !keepAliveEnabled || trainingManagementLoaded || !isViewAllowed('training-manage')) return;
    trainingManageStampRef.current = stampNow();
    loadTrainingManagementData().catch(() => undefined);
  }, [prefetchArmed, keepAliveEnabled, trainingManagementLoaded]);

  // 先読みを進める: 1 画面ずつ、取り終えたら次へ。書き込みの最中と、失敗から 60 秒の間は始めない（C4・C5）
  useEffect(() => {
    if (!prefetchArmed || !keepAliveEnabled) return;
    if (prefetchPendingRef.current.size >= PREFETCH_CONCURRENCY) return;
    if (getWritesInFlight() > 0) return;
    const sinceFailure = msSinceLastApiFailure();
    if (sinceFailure < PREFETCH_PAUSE_AFTER_FAILURE_MS) {
      const timer = window.setTimeout(() => setPrefetchTick((t) => t + 1), PREFETCH_PAUSE_AFTER_FAILURE_MS - sinceFailure + 50);
      return () => window.clearTimeout(timer);
    }
    const next = PREFETCH_ORDER.find((view) => view !== currentView && !keptViews.includes(view) && isViewAllowed(view));
    if (!next) return;
    prefetchPendingRef.current.add(next);
    setKeptViews((prev) => (prev.includes(next) ? prev : [...prev, next]));
    window.setTimeout(() => handleKeptViewLoaded(next), PREFETCH_READY_TIMEOUT_MS);
  }, [prefetchArmed, prefetchTick, keptViews, currentView, keepAliveEnabled]);

  // docs/246 View-as-role: ロール一覧の遅延ロード（プレビューバーの初回操作時）。
  const loadPreviewRoles = () => {
    if (previewRoles !== null || previewRolesLoading) return;
    setPreviewRolesLoading(true);
    api.listRoles()
      .then((res) => {
        setPreviewRoles(res.roles || []);
        setPreviewMenuRegistry(res.menuRegistry || null);
      })
      .catch((e) => {
        console.warn('[RolePreview] listRoles failed', e);
        setPreviewRoles([]); // 再フェッチループ回避（必要なら再読込）
      })
      .finally(() => setPreviewRolesLoading(false));
  };

  // ロール選択（null=MASTER 復帰＝プレビュー終了）。以降のサーバー呼び出しにロールIDを載せ
  // （サーバーがそのロールの権限で判定・実行する）、許可外 view にいた場合は許可内 view へ退避する。
  const handleSelectPreviewRole = (roleId: string | null) => {
    setPreviewRoleId(roleId);
    setApiPreviewRole(roleId);
    // 「使える画面なし」はロールに依存する画面なので、ロールが変われば必ず選び直す。
    const onNoAccess = currentView === 'no-admin-access';
    if (roleId && previewRoles) {
      const role = previewRoles.find((r) => r.roleId === roleId && !r.isMaster);
      if (role) {
        const menuId = viewToMenuId[currentView];
        if (onNoAccess || (menuId && role.allowedMenus.indexOf(menuId) === -1)) {
          setCurrentView(pickInitialAdminView(false, role.allowedMenus, adminPermissionLevel) as View);
        }
      }
    } else if (!roleId && onNoAccess && adminSessionRbac) {
      // プレビュー終了: MASTER 本人の画面へ戻す
      setCurrentView(pickInitialAdminView(adminSessionRbac.isMaster, adminSessionRbac.allowedMenus, adminPermissionLevel) as View);
    }
  };

  // ログアウト・非 MASTER 化でプレビューを必ず解除（module 変数の取り残し防止）。
  useEffect(() => {
    if (!isAuthenticated || userRole !== 'ADMIN' || !adminSessionRbac?.isMaster) {
      if (previewRoleId !== null) setPreviewRoleId(null);
      setApiPreviewRole(null);
    }
  }, [isAuthenticated, userRole, adminSessionRbac?.isMaster, previewRoleId]);

  const handleViewChange = (view: string) => {
    const nextView = view as View;
    if (currentView === 'annual-fee-manage' && annualFeeHasUnsavedChanges && nextView !== currentView) {
      setPendingAnnualFeeAction({ type: 'view', view: nextView });
      return;
    }
    // docs/246 Phase 3-B: 許可外 view への遷移を弾く（Sidebar からは届かないが念のため）
    if (userRole === 'ADMIN' && !isViewAllowed(view)) {
      console.warn('[Phase 3-B] denied view change to', view, '(not in allowedMenus)');
      return;
    }
    setCurrentView(nextView);
  };

  const handleLogoutClick = () => {
    if (currentView === 'annual-fee-manage' && annualFeeHasUnsavedChanges) {
      setPendingAnnualFeeAction({ type: 'logout' });
      return;
    }
    logout();
  };

  const cancelPendingAnnualFeeAction = () => {
    setPendingAnnualFeeAction(null);
  };

  const confirmPendingAnnualFeeAction = () => {
    const action = pendingAnnualFeeAction;
    setPendingAnnualFeeAction(null);
    setAnnualFeeHasUnsavedChanges(false);
    if (!action) return;
    // 未保存の変更を破棄した年会費の画面は残さない（次に開いたときは取り直した内容から・TRD §1.3.2）
    setKeptViews((prev) => prev.filter((view) => view !== 'annual-fee-manage'));
    if (action.type === 'view') {
      setCurrentView(action.view);
      return;
    }
    logout();
  };

  // v376.67: 会員種別ラベルの単一情報源（src/shared/memberTypes.mjs）
  const memberTypeLabel = (type: string) => sharedMemberTypeLabel(type);

  const filteredAdminPermissions = useMemo(() => {
    let list = (adminPermissionData?.entries || []).filter((e) => e.permissionLevel !== 'GENERAL');
    if (adminPermissionFilterLevel !== 'ALL') {
      list = list.filter((e) => e.permissionLevel === adminPermissionFilterLevel);
    }
    const normalized = adminPermissionQuery.trim().toLowerCase();
    if (normalized) {
      list = list.filter((entry) =>
        [entry.googleEmail, entry.displayName, entry.linkedIdentityLabel, entry.linkedRoleCode, entry.permissionLevel]
          .join(' ')
          .toLowerCase()
          .includes(normalized)
      );
    }
    // 権限の並びは M_管理者権限 の表示順
    const permOrder: Record<string, number> = Object.fromEntries(adminPermissionMaster.map((o, i) => [o.code, i + 1]));
    const sorted = [...list].sort((a, b) => {
      let cmp = 0;
      if (adminPermissionSortKey === 'googleEmail') {
        cmp = (a.googleEmail || '').localeCompare(b.googleEmail || '');
      } else if (adminPermissionSortKey === 'permissionLevel') {
        cmp = (permOrder[a.permissionLevel] || 9) - (permOrder[b.permissionLevel] || 9);
      } else if (adminPermissionSortKey === 'updatedByAt') {
        cmp = (a.updatedByAt || '').localeCompare(b.updatedByAt || '');
      }
      return adminPermissionSortDir === 'asc' ? cmp : -cmp;
    });
    return sorted;
  }, [adminPermissionData, adminPermissionQuery, adminPermissionFilterLevel, adminPermissionSortKey, adminPermissionSortDir, adminPermissionMaster]);

  const adminPermissionOptionLabel = (authId: string) =>
    adminPermissionData?.identityOptions.find((option) => option.authId === authId)?.label || '';

  const updateAdminPermissionDraft = (
    id: string,
    patch: Partial<{ googleEmail: string; linkedAuthId: string; permissionLevel: AdminPermissionLevel; roleId: string; enabled: boolean }>,
  ) => {
    setAdminPermissionDrafts((prev) => ({
      ...prev,
      [id]: {
        googleEmail: '',
        linkedAuthId: '',
        permissionLevel: 'ADMIN' as AdminPermissionLevel,
        enabled: true,
        ...(prev[id] || {}),
        ...patch,
      },
    }));
  };

  // 2026-12-20 docs/340 §14: 追加・削除は操作ID をつけて送り（送り直しは同じ操作ID）、送信中は同期の印で止める（W3・W4）
  const adminPermissionSubmit = useSubmitGuard();
  const adminPermissionOpIds = useRetainedOperationIds();
  const saveAdminPermission = async (payload: {
    id?: string;
    googleEmail: string;
    linkedAuthId: string;
    permissionLevel: AdminPermissionLevel;
    roleId?: string; // docs/246 Phase 2-C
    enabled: boolean;
  }) => {
    if (payload.id) {
      await api.saveAdminPermission(payload);
    } else {
      await api.saveAdminPermission({ ...payload, operationId: adminPermissionOpIds.idFor('add') });
      adminPermissionOpIds.done('add');
    }
    await loadAdminPermissionData({ force: true });
  };

  const deleteAdminPermission = async (id: string) => {
    const key = `delete:${id}`;
    await api.deleteAdminPermission(id, adminPermissionOpIds.idFor(key));
    adminPermissionOpIds.done(key);
    await loadAdminPermissionData({ force: true });
  };

  // 権限の選択肢と名称は M_管理者権限（表示順）
  const permissionLevelLabel = (level: AdminPermissionLevel) => masterLabel('M_管理者権限', level);

  const permissionLevelOptions = adminPermissionMaster.map((o) => o.code as AdminPermissionLevel);

  const filterIdentityOptions = (query: string) => {
    const opts = adminPermissionData?.identityOptions || [];
    if (!query.trim()) return opts;
    return opts.filter((o) => matchesSearchQuery(query, [o.label, o.loginId, o.memberId, o.staffId || '']));
  };

  const isEntryEditable = (entry: AdminPermissionEntry) => {
    if (adminPermissionLevel === 'MASTER') return true;
    if (entry.permissionLevel === 'MASTER') return false;
    if (entry.googleEmail === adminPermissionData?.currentSessionEmail) return false;
    return true;
  };

  const missingNewAdminFields = [
    !newAdminPermission.googleEmail.trim() && 'Googleメールアドレス',
    !newAdminPermission.linkedAuthId && '紐づく会員アカウント',
    adminPermissionData?.roles && adminPermissionData.roles.length > 0 && !newAdminPermission.roleId && 'ロール',
  ].filter(Boolean);

  const renderSystemPermissionPage = () => (
    <div className="space-y-6">
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div>
            <h2 className="text-2xl font-bold text-slate-800">管理コンソール（システム権限）</h2>
            <p className="text-slate-600 mt-2 leading-relaxed">
              管理者ログインに使う Google アカウントと、紐づく会員アカウント・権限を管理します。
            </p>
            <p className="text-xs text-slate-500 mt-2">
              表示名は紐づく会員名と権限から自動で導出されます。
            </p>
          </div>
          <div className="text-xs text-slate-500 md:text-right">
            <div>セッション: {adminPermissionData?.currentSessionEmail || '未取得'}</div>
            <div>権限: {adminPermissionLevel ? permissionLevelLabel(adminPermissionLevel) : '-'}</div>
            <button
              type="button"
              className="mt-2 px-3 py-2 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700"
              onClick={() => loadAdminPermissionData({ force: true }).catch(() => undefined)}
            >
              再読み込み
            </button>
          </div>
        </div>
      </div>

      {adminPermissionError && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded p-3">{adminPermissionError}</div>
      )}

      {/* docs/246 Phase 2-B: ロール管理（権限マトリクス） */}
      <RoleManagementPanel
        initialRoles={adminPermissionData?.roles}
        initialMenuRegistry={adminPermissionData?.menuRegistry}
        currentPermissionLevel={adminPermissionLevel}
        onChanged={() => loadAdminPermissionData({ force: true }).catch(() => undefined)}
      />

      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
        <h3 className="text-lg font-bold text-slate-800 mb-4">管理者権限を追加</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label htmlFor={`${uid}-f1`} className="block text-sm font-medium text-slate-700 mb-1">Googleメールアドレス</label>
            <input
              id={`${uid}-f1`}
              type="email"
              value={newAdminPermission.googleEmail}
              onChange={(e) => setNewAdminPermission((prev) => ({ ...prev, googleEmail: e.target.value }))}
              className="w-full border border-slate-300 rounded px-3 py-2"
              placeholder="admin@example.com"
            />
          </div>
          <div>
            <label htmlFor={`${uid}-f2`} className="block text-sm font-medium text-slate-700 mb-1">紐づく会員アカウント</label>
            <input
              id={`${uid}-f2`}
              type="text"
              value={newPermissionIdentitySearch}
              onChange={(e) => {
                setNewPermissionIdentitySearch(e.target.value);
                setNewAdminPermission((prev) => ({ ...prev, linkedAuthId: '' }));
              }}
              className="w-full border border-slate-300 rounded px-3 py-2"
              placeholder="名前・ログインID・会員IDで検索"
            />
            {newPermissionIdentitySearch.trim() && !newAdminPermission.linkedAuthId && (
              <div className="mt-1 max-h-40 overflow-y-auto border border-slate-200 rounded bg-white shadow-sm">
                {filterIdentityOptions(newPermissionIdentitySearch).map((option) => (
                  <button
                    key={option.authId}
                    type="button"
                    className="w-full text-left px-3 py-2 text-sm hover:bg-slate-100 border-b border-slate-100 last:border-b-0"
                    onClick={() => {
                      setNewAdminPermission((prev) => ({ ...prev, linkedAuthId: option.authId }));
                      setNewPermissionIdentitySearch(option.label);
                    }}
                  >
                    {option.label}
                  </button>
                ))}
                {filterIdentityOptions(newPermissionIdentitySearch).length === 0 && (
                  <p className="px-3 py-2 text-xs text-slate-500">該当なし</p>
                )}
              </div>
            )}
            {newAdminPermission.linkedAuthId && (
              <p className="text-xs text-green-700 mt-1">選択済: {adminPermissionOptionLabel(newAdminPermission.linkedAuthId)}</p>
            )}
          </div>
          <div>
            <label htmlFor={`${uid}-new-admin-role`} className="block text-sm font-medium text-slate-700 mb-1">ロール</label>
            {adminPermissionData?.roles && adminPermissionData.roles.length > 0 ? (
              <select
                id={`${uid}-new-admin-role`}
                value={newAdminPermission.roleId || ''}
                onChange={(e) => {
                  const roleId = e.target.value;
                  // ロール選択時、対応する legacy permissionLevel を逆引きして同期（後方互換）
                  const role = adminPermissionData?.roles?.find((r) => r.roleId === roleId);
                  const legacyMap: Record<string, AdminPermissionLevel> = {
                    'role-master-builtin': 'MASTER',
                    'role-admin-initial': 'ADMIN',
                    'role-training-manager-initial': 'TRAINING_MANAGER',
                    'role-training-registrar-initial': 'TRAINING_REGISTRAR',
                    'role-general-initial': 'GENERAL',
                  };
                  const fallbackLevel: AdminPermissionLevel = legacyMap[roleId] || (role?.isMaster ? 'MASTER' : 'ADMIN');
                  setNewAdminPermission((prev) => ({ ...prev, roleId, permissionLevel: fallbackLevel }));
                }}
                className="w-full border border-slate-300 rounded px-3 py-2"
              >
                <option value="">— ロールを選択 —</option>
                {adminPermissionData.roles
                  .filter((r) => r.roleId !== 'role-general-initial') // GENERAL は admin login 不可
                  .map((r) => (
                    <option key={r.roleId} value={r.roleId}>
                      {r.roleName}{r.isBuiltIn ? ' [組込]' : ''}{r.description ? ` — ${r.description}` : ''}
                    </option>
                  ))}
              </select>
            ) : (
              // Phase 1-A 互換 fallback: roles データが取得できない場合は legacy permissionLevel ドロップダウン
              <select
                id={`${uid}-new-admin-role`}
                value={newAdminPermission.permissionLevel}
                onChange={(e) => setNewAdminPermission((prev) => ({ ...prev, permissionLevel: e.target.value as AdminPermissionLevel }))}
                className="w-full border border-slate-300 rounded px-3 py-2"
              >
                {permissionLevelOptions.map((level) => (
                  <option key={level} value={level}>{permissionLevelLabel(level)}</option>
                ))}
              </select>
            )}
          </div>
        </div>
        <div className="mt-4 flex items-center justify-between gap-4">
          <label className="inline-flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={newAdminPermission.enabled}
              onChange={(e) => setNewAdminPermission((prev) => ({ ...prev, enabled: e.target.checked }))}
            />
            有効にする
          </label>
          <button
            type="button"
            className="px-4 py-2 rounded bg-slate-800 text-white disabled:opacity-50"
            disabled={missingNewAdminFields.length > 0 || adminPermissionSubmit.busy}
            aria-describedby={missingNewAdminFields.length > 0 ? `${uid}-new-admin-required` : undefined}
            onClick={() => void adminPermissionSubmit.run(async () => {
              try {
                await saveAdminPermission({
                  googleEmail: newAdminPermission.googleEmail.trim(),
                  linkedAuthId: newAdminPermission.linkedAuthId,
                  permissionLevel: newAdminPermission.permissionLevel,
                  roleId: newAdminPermission.roleId || undefined, // Phase 2-C: 選択されていれば送信
                  enabled: newAdminPermission.enabled,
                });
                setNewAdminPermission({
                  googleEmail: '',
                  linkedAuthId: '',
                  permissionLevel: 'ADMIN' as AdminPermissionLevel,
                  roleId: '',
                  enabled: true,
                });
                setNewPermissionIdentitySearch('');
                alert('管理者権限を追加しました。');
              } catch (error) {
                alert(error instanceof Error ? error.message : '管理者権限の追加に失敗しました。');
              }
            })}
          >
            {adminPermissionSubmit.busy ? '送信中…' : '管理者権限を追加'}
          </button>
        </div>
        {missingNewAdminFields.length > 0 && (
          <p id={`${uid}-new-admin-required`} className="mt-2 text-sm text-slate-600">追加するには、{missingNewAdminFields.join('・')}を入力または選択してください。</p>
        )}
      </div>

      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
        <div className="flex flex-col gap-3 mb-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <h3 className="text-lg font-bold text-slate-800">登録済み管理者アカウント</h3>
              <p className="text-sm text-slate-600 mt-1">
                {filteredAdminPermissions.length} 件{adminPermissionFilterLevel !== 'ALL' || adminPermissionQuery.trim() ? '（絞り込み中）' : ''}
              </p>
            </div>
            <input
              value={adminPermissionQuery}
              aria-label="管理者アカウントを検索"
              onChange={(e) => setAdminPermissionQuery(e.target.value)}
              className="w-full md:w-64 border border-slate-300 rounded px-3 py-2 text-sm"
              placeholder="メール・表示名・紐付け先で検索"
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label htmlFor={`${uid}-f3`} className="text-xs text-slate-600 whitespace-nowrap">権限</label>
              <select
                id={`${uid}-f3`}
                value={adminPermissionFilterLevel}
                onChange={(e) => setAdminPermissionFilterLevel(e.target.value as AdminPermissionLevel | 'ALL')}
                className="border border-slate-300 rounded px-2 py-1 text-sm"
              >
                <option value="ALL">すべて</option>
                {permissionLevelOptions.filter((l) => l !== 'GENERAL').map((level) => (
                  <option key={level} value={level}>{permissionLevelLabel(level)}</option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor={`${uid}-f4`} className="text-xs text-slate-600 whitespace-nowrap">並び順</label>
              <select
                id={`${uid}-f4`}
                value={adminPermissionSortKey}
                onChange={(e) => setAdminPermissionSortKey(e.target.value as 'googleEmail' | 'permissionLevel' | 'updatedByAt')}
                className="border border-slate-300 rounded px-2 py-1 text-sm"
              >
                <option value="permissionLevel">権限</option>
                <option value="googleEmail">メールアドレス</option>
                <option value="updatedByAt">変更日時</option>
              </select>
              <button
                type="button"
                className="px-2 py-1 border border-slate-300 rounded text-xs hover:bg-slate-50"
                onClick={() => setAdminPermissionSortDir((d) => d === 'asc' ? 'desc' : 'asc')}
              >
                {adminPermissionSortDir === 'asc' ? '昇順' : '降順'}
              </button>
            </div>
          </div>
        </div>
        {adminPermissionLoading && !adminPermissionData && (
          <p className="text-sm text-slate-500">システム権限データを読み込み中です...</p>
        )}
        {!adminPermissionLoading && filteredAdminPermissions.length === 0 && (
          <p className="text-sm text-slate-500">表示できる管理者アカウントがありません。</p>
        )}
        {filteredAdminPermissions.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 text-left text-xs text-slate-600 tracking-wider">
                  <th className="px-3 py-2 border-b border-slate-200">Googleメール</th>
                  <th className="px-3 py-2 border-b border-slate-200">表示名</th>
                  <th className="px-3 py-2 border-b border-slate-200">紐付け先</th>
                  <th className="px-3 py-2 border-b border-slate-200">権限</th>
                  <th className="px-3 py-2 border-b border-slate-200">状態</th>
                  <th className="px-3 py-2 border-b border-slate-200">変更者</th>
                  <th className="px-3 py-2 border-b border-slate-200">変更日時</th>
                  <th className="px-3 py-2 border-b border-slate-200">操作</th>
                </tr>
              </thead>
              <tbody>
                {filteredAdminPermissions.map((entry) => {
                  const editable = isEntryEditable(entry);
                  const isEditing = editingPermissionId === entry.id;
                  const draft = adminPermissionDrafts[entry.id] || {
                    googleEmail: entry.googleEmail || '',
                    linkedAuthId: entry.linkedAuthId || '',
                    permissionLevel: entry.permissionLevel || 'ADMIN',
                    roleId: entry.roleId || '',
                    enabled: entry.enabled,
                  };
                  const editSearch = editPermissionIdentitySearches[entry.id] ?? '';
                  const permBadgeColor: Record<string, string> = {
                    MASTER: 'bg-purple-100 text-purple-700',
                    ADMIN: 'bg-primary-100 text-primary-700',
                    TRAINING_MANAGER: 'bg-teal-100 text-teal-700',
                    TRAINING_REGISTRAR: 'bg-cyan-100 text-cyan-700',
                    GENERAL: 'bg-slate-100 text-slate-600',
                  };
                  return (
                    <React.Fragment key={entry.id}>
                      <tr className={`border-b border-slate-100 ${isEditing ? 'bg-primary-50' : 'hover:bg-slate-50'}`}>
                        <td className="px-3 py-2 font-medium text-slate-800 whitespace-nowrap">{entry.googleEmail}</td>
                        <td className="px-3 py-2 text-slate-600">{entry.displayName || '(未解決)'}</td>
                        <td className="px-3 py-2 text-slate-600 text-xs">{entry.linkedIdentityLabel || '未設定'}</td>
                        <td className="px-3 py-2">
                          <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${permBadgeColor[entry.permissionLevel] || 'bg-slate-100 text-slate-600'}`}>
                            {permissionLevelLabel(entry.permissionLevel)}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${entry.enabled ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                            {entry.enabled ? '有効' : '無効'}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-xs text-slate-500">{entry.updatedByEmail || '-'}</td>
                        <td className="px-3 py-2 text-xs text-slate-500 whitespace-nowrap">{entry.updatedByAt || '-'}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {editable && !isEditing && (
                            <button
                              type="button"
                              className="px-3 py-1 text-xs rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700"
                              onClick={() => {
                                setEditingPermissionId(entry.id);
                                setEditPermissionIdentitySearches((prev) => ({ ...prev, [entry.id]: '' }));
                                updateAdminPermissionDraft(entry.id, {
                                  googleEmail: entry.googleEmail || '',
                                  linkedAuthId: entry.linkedAuthId || '',
                                  permissionLevel: entry.permissionLevel || 'ADMIN',
                                  enabled: entry.enabled,
                                });
                              }}
                            >
                              編集
                            </button>
                          )}
                          {isEditing && (
                            <button
                              type="button"
                              className="px-3 py-1 text-xs rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700"
                              onClick={() => setEditingPermissionId(null)}
                            >
                              閉じる
                            </button>
                          )}
                          {!editable && (
                            <span className="text-xs text-slate-400">-</span>
                          )}
                        </td>
                      </tr>
                      {isEditing && editable && (
                        <tr className="bg-primary-50 border-b border-slate-200">
                          <td colSpan={8} className="px-4 py-4">
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                              <div>
                                <label htmlFor={`${uid}-f5-${entry.id}`} className="block text-sm font-medium text-slate-700 mb-1">Googleメールアドレス</label>
                                <input
                                  id={`${uid}-f5-${entry.id}`}
                                  type="email"
                                  value={draft.googleEmail}
                                  onChange={(e) => updateAdminPermissionDraft(entry.id, { googleEmail: e.target.value })}
                                  className="w-full border border-slate-300 rounded px-3 py-2 text-sm"
                                />
                              </div>
                              <div className="relative">
                                <label htmlFor={`${uid}-f6-${entry.id}`} className="block text-sm font-medium text-slate-700 mb-1">紐づく会員アカウント</label>
                                <input
                                  id={`${uid}-f6-${entry.id}`}
                                  type="text"
                                  value={editSearch || (draft.linkedAuthId ? adminPermissionOptionLabel(draft.linkedAuthId) : '')}
                                  onChange={(e) => {
                                    setEditPermissionIdentitySearches((prev) => ({ ...prev, [entry.id]: e.target.value }));
                                    updateAdminPermissionDraft(entry.id, { linkedAuthId: '' });
                                  }}
                                  className="w-full border border-slate-300 rounded px-3 py-2 text-sm"
                                  placeholder="名前・ログインID・会員IDで検索"
                                />
                                {editSearch.trim() && !draft.linkedAuthId && (
                                  <div className="absolute z-10 mt-1 w-full max-h-40 overflow-y-auto border border-slate-200 rounded bg-white shadow-lg">
                                    {filterIdentityOptions(editSearch).map((option) => (
                                      <button
                                        key={option.authId}
                                        type="button"
                                        className="w-full text-left px-3 py-2 text-sm hover:bg-slate-100 border-b border-slate-100 last:border-b-0"
                                        onClick={() => {
                                          updateAdminPermissionDraft(entry.id, { linkedAuthId: option.authId });
                                          setEditPermissionIdentitySearches((prev) => ({ ...prev, [entry.id]: '' }));
                                        }}
                                      >
                                        {option.label}
                                      </button>
                                    ))}
                                    {filterIdentityOptions(editSearch).length === 0 && (
                                      <p className="px-3 py-2 text-xs text-slate-500">該当なし</p>
                                    )}
                                  </div>
                                )}
                                {draft.linkedAuthId && (
                                  <p className="text-xs text-green-700 mt-1">選択済: {adminPermissionOptionLabel(draft.linkedAuthId)}</p>
                                )}
                              </div>
                              <div>
                                <label htmlFor={`${uid}-admin-role-${entry.id}`} className="block text-sm font-medium text-slate-700 mb-1">ロール</label>
                                {adminPermissionData?.roles && adminPermissionData.roles.length > 0 ? (
                                  <select
                                    id={`${uid}-admin-role-${entry.id}`}
                                    value={draft.roleId || ''}
                                    onChange={(e) => {
                                      const roleId = e.target.value;
                                      const legacyMap: Record<string, AdminPermissionLevel> = {
                                        'role-master-builtin': 'MASTER',
                                        'role-admin-initial': 'ADMIN',
                                        'role-training-manager-initial': 'TRAINING_MANAGER',
                                        'role-training-registrar-initial': 'TRAINING_REGISTRAR',
                                        'role-general-initial': 'GENERAL',
                                      };
                                      const role = adminPermissionData?.roles?.find((r) => r.roleId === roleId);
                                      const fallbackLevel: AdminPermissionLevel = legacyMap[roleId] || (role?.isMaster ? 'MASTER' : 'ADMIN');
                                      updateAdminPermissionDraft(entry.id, { roleId, permissionLevel: fallbackLevel });
                                    }}
                                    className="w-full border border-slate-300 rounded px-3 py-2 text-sm"
                                  >
                                    <option value="">— ロールを選択 —</option>
                                    {adminPermissionData.roles
                                      .filter((r) => r.roleId !== 'role-general-initial')
                                      .map((r) => (
                                        <option key={r.roleId} value={r.roleId}>
                                          {r.roleName}{r.isBuiltIn ? ' [組込]' : ''}
                                        </option>
                                      ))}
                                  </select>
                                ) : (
                                  <select
                                    id={`${uid}-admin-role-${entry.id}`}
                                    value={draft.permissionLevel}
                                    onChange={(e) => updateAdminPermissionDraft(entry.id, { permissionLevel: e.target.value as AdminPermissionLevel })}
                                    className="w-full border border-slate-300 rounded px-3 py-2 text-sm"
                                  >
                                    {permissionLevelOptions.map((level) => (
                                      <option key={level} value={level}>{permissionLevelLabel(level)}</option>
                                    ))}
                                  </select>
                                )}
                              </div>
                            </div>
                            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between mt-4">
                              <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                                <input
                                  type="checkbox"
                                  checked={draft.enabled}
                                  onChange={(e) => updateAdminPermissionDraft(entry.id, { enabled: e.target.checked })}
                                />
                                有効にする
                              </label>
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  className="px-4 py-2 rounded bg-slate-800 text-white text-sm disabled:opacity-50"
                                  disabled={!draft.googleEmail.trim() || !draft.linkedAuthId || adminPermissionSubmit.busy}
                                  onClick={() => void adminPermissionSubmit.run(async () => {
                                    try {
                                      await saveAdminPermission({
                                        id: entry.id,
                                        googleEmail: draft.googleEmail.trim(),
                                        linkedAuthId: draft.linkedAuthId,
                                        permissionLevel: draft.permissionLevel,
                                        roleId: draft.roleId || undefined, // Phase 2-C
                                        enabled: draft.enabled,
                                      });
                                      setEditingPermissionId(null);
                                      alert('管理者権限を更新しました。');
                                    } catch (error) {
                                      alert(error instanceof Error ? error.message : '管理者権限の更新に失敗しました。');
                                    }
                                  })}
                                >
                                  変更を保存
                                </button>
                                <button
                                  type="button"
                                  className="px-4 py-2 rounded border border-red-300 text-red-700 bg-red-50 text-sm disabled:opacity-50"
                                  disabled={adminPermissionSubmit.busy}
                                  onClick={() => void adminPermissionSubmit.run(async () => {
                                    if (!confirm(`管理者権限 ${entry.googleEmail} を削除しますか？`)) return;
                                    try {
                                      await deleteAdminPermission(entry.id);
                                      setEditingPermissionId(null);
                                      alert('管理者権限を削除しました。');
                                    } catch (error) {
                                      alert(error instanceof Error ? error.message : '管理者権限の削除に失敗しました。');
                                    }
                                  })}
                                >
                                  削除
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );

  const renderMemberList = () => (
    <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm mt-6">
      {/* 2026-11-01: 会員詳細の操作（退会・移行など）は終わると詳細を閉じるので、結果はここに出す */}
      {memberActionNotice && (
        <div role="status" className="mb-4 flex items-start justify-between gap-3 rounded border border-green-200 bg-green-50 p-3">
          <p className="text-sm font-medium text-green-700">{memberActionNotice}</p>
          <button type="button" onClick={() => setMemberActionNotice(null)} className="min-h-[24px] min-w-[24px] text-green-600 hover:text-green-800" aria-label="お知らせを閉じる">&times;</button>
        </div>
      )}
      <div className="mb-4 inline-flex rounded border border-slate-300 bg-white p-1">
        <button
          type="button"
          className={`px-3 py-1.5 text-sm rounded ${adminMemberViewMode === 'all' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
          onClick={() => setAdminMemberViewMode('all')}
        >
          会員一覧
        </button>
        <button
          type="button"
          className={`px-3 py-1.5 text-sm rounded ${adminMemberViewMode === 'business' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
          onClick={() => setAdminMemberViewMode('business')}
        >
          事業所職員
        </button>
      </div>

      {/* フィルタエリア */}
      <div className="flex flex-wrap items-end gap-3 mb-4">
        {adminMemberViewMode === 'all' && (
          <div>
            <label htmlFor={`${uid}-f7`} className="block text-xs font-medium text-slate-600 mb-1">会員種別</label>
            <select id={`${uid}-f7`} className="border border-slate-300 rounded px-3 py-2 bg-white text-sm" value={memberListFilter} onChange={(e) => setMemberListFilter(e.target.value as MemberListFilter)}>
              <option value="ALL">全種別</option>
              {memberTypeOptions.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
            </select>
          </div>
        )}
        {adminMemberViewMode === 'business' ? (
          <>
            <div>
              <label htmlFor={`${uid}-f8`} className="block text-xs font-medium text-slate-600 mb-1">区分</label>
              <select id={`${uid}-f8`} className="border border-slate-300 rounded px-3 py-2 bg-white text-sm" value={businessStaffRoleFilter} onChange={(e) => setBusinessStaffRoleFilter(e.target.value as BusinessStaffRoleFilter)}>
                <option value="ALL">全区分</option>
                {staffRoleMaster.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={`${uid}-f9`} className="block text-xs font-medium text-slate-600 mb-1">在籍状況</label>
              <select id={`${uid}-f9`} className="border border-slate-300 rounded px-3 py-2 bg-white text-sm" value={businessStaffStatusFilter} onChange={(e) => setBusinessStaffStatusFilter(e.target.value as BusinessStaffStatusFilter)}>
                <option value="ALL">全状態</option>
                {staffStatusMaster.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
              </select>
            </div>
          </>
        ) : (
          <div>
            <label htmlFor={`${uid}-f10`} className="block text-xs font-medium text-slate-600 mb-1">会員状態</label>
            <select id={`${uid}-f10`} className="border border-slate-300 rounded px-3 py-2 bg-white text-sm" value={memberListStatusFilter} onChange={(e) => setMemberListStatusFilter(e.target.value as MemberStatusFilter)}>
              <option value="ALL">全状態</option>
              {memberStatusMaster.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
            </select>
          </div>
        )}
        <div>
          <label htmlFor={`${uid}-f11`} className="block text-xs font-medium text-slate-600 mb-1">対象年度</label>
          <select id={`${uid}-f11`} className="border border-slate-300 rounded px-3 py-2 bg-white text-sm" value={memberListFiscalYearFilter} onChange={(e) => setMemberListFiscalYearFilter(e.target.value)}>
            <option value="ALL">全年度</option>
            {availableFiscalYears.map(y => <option key={y} value={String(y)}>{y}年度</option>)}
          </select>
        </div>
        <div className="min-w-[240px]">
          <label htmlFor={`${uid}-f12`} className="block text-xs font-medium text-slate-600 mb-1">キーワード検索</label>
          <input
            id={`${uid}-f12`}
            className="w-full border border-slate-300 rounded px-3 py-2 text-sm"
            value={adminMemberViewMode === 'business' ? businessMemberQuery : memberListQuery}
            onChange={(e) => adminMemberViewMode === 'business' ? setBusinessMemberQuery(e.target.value) : setMemberListQuery(e.target.value)}
            placeholder={adminMemberViewMode === 'business' ? '事業所名・氏名・フリガナ・メール・CM番号' : '会員番号・氏名・フリガナ・事業所名（勤務先含む）'}
          />
        </div>
        <div>
          <label htmlFor={`${uid}-f13`} className="block text-xs font-medium text-slate-600 mb-1">表示件数</label>
          <select id={`${uid}-f13`} className="border border-slate-300 rounded px-3 py-2 bg-white text-sm" value={memberListPageSize} onChange={(e) => setMemberListPageSize(Number(e.target.value))}>
            <option value={25}>25 件</option>
            <option value={50}>50 件</option>
            <option value={100}>100 件</option>
          </select>
        </div>
      </div>

      {/* フィルタチップ */}
      {(adminMemberViewMode === 'all' ? (memberListFilter !== 'ALL' || memberListStatusFilter !== 'ALL' || memberListFiscalYearFilter !== 'ALL' || memberListQuery) : (businessStaffRoleFilter !== 'ALL' || businessStaffStatusFilter !== 'ALL' || memberListFiscalYearFilter !== 'ALL' || businessMemberQuery)) && (
        <div className="flex flex-wrap gap-2 mb-4">
          <span className="text-xs text-slate-500">適用中:</span>
          {adminMemberViewMode === 'all' && memberListFilter !== 'ALL' && (
            <span className="inline-flex items-center gap-1 bg-primary-50 text-primary-700 text-xs px-2 py-1 rounded-full">
              {memberTypeLabel(memberListFilter)}
              <button onClick={() => setMemberListFilter('ALL')} className="hover:text-primary-900">&times;</button>
            </span>
          )}
          {adminMemberViewMode === 'all' && memberListStatusFilter !== 'ALL' && (
            <span className="inline-flex items-center gap-1 bg-primary-50 text-primary-700 text-xs px-2 py-1 rounded-full">
              {masterLabel('M_会員状態', memberListStatusFilter)}
              <button onClick={() => setMemberListStatusFilter('ALL')} className="hover:text-primary-900">&times;</button>
            </span>
          )}
          {adminMemberViewMode === 'business' && businessStaffRoleFilter !== 'ALL' && (
            <span className="inline-flex items-center gap-1 bg-primary-50 text-primary-700 text-xs px-2 py-1 rounded-full">
              {businessStaffRoleLabel(businessStaffRoleFilter)}
              <button onClick={() => setBusinessStaffRoleFilter('ALL')} className="hover:text-primary-900">&times;</button>
            </span>
          )}
          {adminMemberViewMode === 'business' && businessStaffStatusFilter !== 'ALL' && (
            <span className="inline-flex items-center gap-1 bg-primary-50 text-primary-700 text-xs px-2 py-1 rounded-full">
              {businessStaffStatusLabel(businessStaffStatusFilter)}
              <button onClick={() => setBusinessStaffStatusFilter('ALL')} className="hover:text-primary-900">&times;</button>
            </span>
          )}
          {memberListFiscalYearFilter !== 'ALL' && (
            <span className="inline-flex items-center gap-1 bg-primary-50 text-primary-700 text-xs px-2 py-1 rounded-full">
              {memberListFiscalYearFilter}年度
              <button onClick={() => setMemberListFiscalYearFilter('ALL')} className="hover:text-primary-900">&times;</button>
            </span>
          )}
          {adminMemberViewMode === 'all' && memberListQuery && (
            <span className="inline-flex items-center gap-1 bg-primary-50 text-primary-700 text-xs px-2 py-1 rounded-full">
              &quot;{memberListQuery}&quot;
              <button onClick={() => setMemberListQuery('')} className="hover:text-primary-900">&times;</button>
            </span>
          )}
          {adminMemberViewMode === 'business' && businessMemberQuery && (
            <span className="inline-flex items-center gap-1 bg-primary-50 text-primary-700 text-xs px-2 py-1 rounded-full">
              &quot;{businessMemberQuery}&quot;
              <button onClick={() => setBusinessMemberQuery('')} className="hover:text-primary-900">&times;</button>
            </span>
          )}
        </div>
      )}

      {adminMemberViewMode === 'business' ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4 mb-3">
            <div>
              <h3 className="text-lg font-bold text-slate-800">事業所職員一覧</h3>
              <p className="text-sm text-slate-500 mt-1">
                {filteredBusinessMemberRows.length === 0
                  ? '該当データなし'
                  : `${(businessMemberPage - 1) * memberListPageSize + 1} - ${Math.min(businessMemberPage * memberListPageSize, filteredBusinessMemberRows.length)} 件を表示 / 全 ${filteredBusinessMemberRows.length} 件`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <button type="button" disabled={businessMemberPage <= 1} onClick={() => setBusinessMemberPage(1)} className="px-2 py-1 rounded border border-slate-300 bg-white text-sm disabled:opacity-50">&laquo;</button>
                <button type="button" disabled={businessMemberPage <= 1} onClick={() => setBusinessMemberPage(p => Math.max(1, p - 1))} className="px-3 py-1 rounded border border-slate-300 bg-white text-sm disabled:opacity-50">前へ</button>
                <span className="text-sm text-slate-600">{businessMemberPage} / {businessMemberTotalPages}</span>
                <button type="button" disabled={businessMemberPage >= businessMemberTotalPages} onClick={() => setBusinessMemberPage(p => Math.min(businessMemberTotalPages, p + 1))} className="px-3 py-1 rounded border border-slate-300 bg-white text-sm disabled:opacity-50">次へ</button>
                <button type="button" disabled={businessMemberPage >= businessMemberTotalPages} onClick={() => setBusinessMemberPage(businessMemberTotalPages)} className="px-2 py-1 rounded border border-slate-300 bg-white text-sm disabled:opacity-50">&raquo;</button>
              </div>
              <button
                type="button"
                onClick={() => void saveBusinessStaffDrafts()}
                disabled={businessStaffSaving || dirtyBusinessStaffRows.length === 0}
                aria-busy={businessStaffSaving}
                className="min-w-[150px] rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
              >
                {businessStaffSaving ? '保存中...' : dirtyBusinessStaffRows.length > 0 ? `変更を保存（${dirtyBusinessStaffRows.length}件）` : '変更なし'}
              </button>
            </div>
          </div>

          <div aria-live="polite" className="mb-3 min-h-[1.5rem]">
            {businessStaffSaveMessage && (
              <p className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-3 py-2">{businessStaffSaveMessage}</p>
            )}
            {businessStaffSaveError && (
              <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">{businessStaffSaveError}</p>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-2 text-left text-xs font-medium text-slate-500">事業所名</th>
                  <th className="px-4 py-2 text-left text-xs font-medium text-slate-500">氏名</th>
                  <th className="px-4 py-2 text-left text-xs font-medium text-slate-500">カナ</th>
                  <th className="px-4 py-2 text-left text-xs font-medium text-slate-500">メール</th>
                  <th className="px-4 py-2 text-left text-xs font-medium text-slate-500">区分</th>
                  <th className="px-4 py-2 text-left text-xs font-medium text-slate-500">在籍状況</th>
                  <th className="px-4 py-2 text-left text-xs font-medium text-slate-500">メール配信</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-slate-200">
                {pagedBusinessMemberRows.map(({ member, staff, draft, original }) => {
                  const rowKey = `${member.id}:${staff.id}`;
                  const isDirty = !businessStaffDraftEquals(draft, original);
                  const inputClass = `w-full rounded border px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 ${isDirty ? 'border-amber-300 bg-amber-50' : 'border-slate-300 bg-white'}`;
                  return (
                    <tr
                      key={rowKey}
                      className={`hover:bg-slate-50 ${isDirty ? 'bg-amber-50/40' : ''}`}
                    >
                      <td className="px-4 py-3 text-sm">
                        <button
                          type="button"
                          className="text-left font-semibold text-primary-700 underline-offset-2 hover:underline focus:outline-none focus:ring-2 focus:ring-primary-500 rounded"
                          onClick={() => openBusinessStaffDetail(member.id, staff.id)}
                        >
                          {member.officeName || '（事業所名未設定）'}
                        </button>
                        <div className="mt-1 text-xs text-slate-500">
                          <span>事業所番号: {member.officeNumber || '-'}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm min-w-[160px]">
                        <div className="font-medium text-slate-900">{draft.name || '-'}</div>
                      </td>
                      <td className="px-4 py-3 text-sm min-w-[150px]">
                        <div className="text-slate-700">{draft.kana || '-'}</div>
                      </td>
                      <td className="px-4 py-3 text-sm min-w-[220px]">
                        <input
                          className={inputClass}
                          type="email"
                          value={draft.email}
                          aria-label={`${member.officeName || '事業所'} ${staff.id} メール`}
                          onChange={(e) => updateBusinessStaffDraft(member.id, staff, { email: e.target.value })}
                        />
                      </td>
                      <td className="px-4 py-3 text-sm min-w-[130px]">
                        <select
                          className={inputClass}
                          value={draft.role}
                          aria-label={`${member.officeName || '事業所'} ${staff.id} 区分`}
                          onChange={(e) => updateBusinessStaffDraft(member.id, staff, { role: e.target.value as StaffRole })}
                        >
                          {staffRoleMaster.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
                        </select>
                      </td>
                      <td className="px-4 py-3 text-sm min-w-[120px]">
                        <select
                          className={inputClass}
                          value={draft.status}
                          aria-label={`${member.officeName || '事業所'} ${staff.id} 在籍状況`}
                          onChange={(e) => updateBusinessStaffDraft(member.id, staff, { status: e.target.value as StaffStatus })}
                        >
                          {staffStatusMaster.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
                        </select>
                      </td>
                      <td className="px-4 py-3 text-sm min-w-[140px]">
                        <select
                          className={inputClass}
                          value={draft.mailingPreference}
                          aria-label={`${member.officeName || '事業所'} ${staff.id} メール配信`}
                          onChange={(e) => updateBusinessStaffDraft(member.id, staff, { mailingPreference: e.target.value })}
                        >
                          <option value="YES">配信する</option>
                          <option value="NO">配信しない</option>
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!adminDashboardLoading && filteredBusinessMemberRows.length === 0 && <p className="mt-4 text-sm text-slate-500">条件に一致する事業所職員がありません。</p>}
        </>
      ) : (
        <>
      {/* ヘッダー行 */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-3">
        <div>
          <h3 className="text-lg font-bold text-slate-800">会員一覧</h3>
          <p className="text-sm text-slate-500 mt-1">
            {sortedAdminMemberRows.length === 0
              ? '該当データなし'
              : `${(memberListPage - 1) * memberListPageSize + 1} - ${Math.min(memberListPage * memberListPageSize, sortedAdminMemberRows.length)} 件を表示 / 全 ${sortedAdminMemberRows.length} 件`}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <button type="button" disabled={memberListPage <= 1} onClick={() => setMemberListPage(1)} className="px-2 py-1 rounded border border-slate-300 bg-white text-sm disabled:opacity-50">&laquo;</button>
            <button type="button" disabled={memberListPage <= 1} onClick={() => setMemberListPage(p => Math.max(1, p - 1))} className="px-3 py-1 rounded border border-slate-300 bg-white text-sm disabled:opacity-50">前へ</button>
            <span className="text-sm text-slate-600">{memberListPage} / {memberListTotalPages}</span>
            <button type="button" disabled={memberListPage >= memberListTotalPages} onClick={() => setMemberListPage(p => Math.min(memberListTotalPages, p + 1))} className="px-3 py-1 rounded border border-slate-300 bg-white text-sm disabled:opacity-50">次へ</button>
            <button type="button" disabled={memberListPage >= memberListTotalPages} onClick={() => setMemberListPage(memberListTotalPages)} className="px-2 py-1 rounded border border-slate-300 bg-white text-sm disabled:opacity-50">&raquo;</button>
          </div>
        </div>
      </div>

      {/* テーブル */}
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200">
          <thead className="bg-slate-50">
            <tr>
              <th className="px-4 py-2 text-left text-xs font-medium text-slate-500 cursor-pointer select-none" onClick={() => toggleMemberSort('memberId')}>会員番号<MemberSortIndicator sortKey="memberId" /></th>
              <th className="px-4 py-2 text-left text-xs font-medium text-slate-500 cursor-pointer select-none" onClick={() => toggleMemberSort('displayName')}>氏名/事業所<MemberSortIndicator sortKey="displayName" /></th>
              <th className="px-4 py-2 text-left text-xs font-medium text-slate-500 cursor-pointer select-none" onClick={() => toggleMemberSort('memberType')}>種別<MemberSortIndicator sortKey="memberType" /></th>
              <th className="px-4 py-2 text-left text-xs font-medium text-slate-500 cursor-pointer select-none" onClick={() => toggleMemberSort('trainingCount')}>研修参加数<MemberSortIndicator sortKey="trainingCount" /></th>
              <th className="px-4 py-2 text-left text-xs font-medium text-slate-500 cursor-pointer select-none" onClick={() => toggleMemberSort('tenure')}>継続年数<MemberSortIndicator sortKey="tenure" /></th>
              <th className="px-4 py-2 text-left text-xs font-medium text-slate-500 cursor-pointer select-none" onClick={() => toggleMemberSort('status')}>状態<MemberSortIndicator sortKey="status" /></th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-slate-200">
            {pagedAdminMemberRows.map((member) => (
              <tr key={member.memberId} className="hover:bg-slate-50 cursor-pointer" onClick={() => openMemberDetail(member.memberId)}>
                <td className="px-4 py-3 text-sm font-mono text-slate-600">{member.memberId}</td>
                <td className="px-4 py-3 text-sm text-slate-900">{member.displayName}</td>
                <td className="px-4 py-3 text-sm"><span className={`px-2 py-0.5 rounded text-xs font-medium ${member.memberType === MemberType.BUSINESS ? 'bg-indigo-100 text-indigo-700' : member.memberType === MemberType.SUPPORT ? 'bg-pink-100 text-pink-700' : 'text-slate-600'}`}>{memberTypeLabel(member.memberType)}</span></td>
                <td className="px-4 py-3 text-sm text-slate-600 text-center">{member.trainingCount}</td>
                <td className="px-4 py-3 text-sm text-slate-600">{member.joinedDate ? `${computeTenure(member.joinedDate)}年` : '-'}</td>
                <td className="px-4 py-3 text-sm">{(() => {
                  const displayStatus = getDisplayMemberStatus(member) || member.status;
                  // 色は状態ごとの見た目（コード側）、文字は M_会員状態 の名称
                  const tone = displayStatus === 'WITHDRAWN' ? 'text-red-500'
                    : displayStatus === 'WITHDRAWAL_SCHEDULED' ? 'text-amber-600'
                      : displayStatus === 'TRANSFERRED' ? 'text-slate-500' : 'text-green-600';
                  return <span className={tone}>{masterLabel('M_会員状態', displayStatus)}</span>;
                })()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {adminDashboardLoading && (
        <div className="mt-4 space-y-3 animate-pulse">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="h-10 bg-slate-100 rounded"></div>
          ))}
        </div>
      )}
      {!adminDashboardLoading && !adminDashboardData?.memberRows.length && <p className="mt-4 text-sm text-slate-500">表示できる会員データがありません。</p>}

      {/* 下部ページネーション */}
      {sortedAdminMemberRows.length > 0 && (
        <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-4">
          <p className="text-sm text-slate-500">行クリックで詳細画面に遷移します。</p>
          <div className="flex items-center gap-2">
            <button type="button" disabled={memberListPage <= 1} onClick={() => setMemberListPage(1)} className="px-2 py-1 rounded border border-slate-300 bg-white text-sm disabled:opacity-50">&laquo;</button>
            <button type="button" disabled={memberListPage <= 1} onClick={() => setMemberListPage(p => Math.max(1, p - 1))} className="px-3 py-1 rounded border border-slate-300 bg-white text-sm disabled:opacity-50">前へ</button>
            <span className="text-sm text-slate-600">{memberListPage} / {memberListTotalPages}</span>
            <button type="button" disabled={memberListPage >= memberListTotalPages} onClick={() => setMemberListPage(p => Math.min(memberListTotalPages, p + 1))} className="px-3 py-1 rounded border border-slate-300 bg-white text-sm disabled:opacity-50">次へ</button>
            <button type="button" disabled={memberListPage >= memberListTotalPages} onClick={() => setMemberListPage(memberListTotalPages)} className="px-2 py-1 rounded border border-slate-300 bg-white text-sm disabled:opacity-50">&raquo;</button>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );

  const renderTrainingSummary = () => (
    <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
      <div className="flex items-center justify-between gap-4 mb-4">
        <div>
          <h3 className="text-lg font-bold text-slate-800">研修サマリー</h3>
          <p className="text-sm text-slate-600 mt-1">
            管理トップでは一覧だけ先に表示します。詳細編集は研修管理コンソールで行います。
          </p>
        </div>
        <button
          type="button"
          className="px-4 py-2 rounded bg-slate-800 text-white"
          onClick={() => setCurrentView('training-manage')}
        >
          研修管理コンソールを開く
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200">
          <thead className="bg-slate-50">
            <tr>
              <th className="px-4 py-2 text-left text-xs font-medium text-slate-500">研修名</th>
              <th className="px-4 py-2 text-left text-xs font-medium text-slate-500">開催日</th>
              <th className="px-4 py-2 text-left text-xs font-medium text-slate-500">状態</th>
              <th className="px-4 py-2 text-left text-xs font-medium text-slate-500">申込数</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-slate-200">
            {(adminDashboardData?.trainingRows || []).map((training) => (
              <tr key={training.trainingId}>
                <td className="px-4 py-3 text-sm text-slate-900">{training.title}</td>
                <td className="px-4 py-3 text-sm text-slate-600">{formatTrainingDateJa(training.date, training.endTime) || '-'}</td>
                <td className="px-4 py-3 text-sm text-slate-600">{(training.isApplicationOpen ?? training.status === 'OPEN') ? '受付中' : '受付終了'}</td>
                <td className="px-4 py-3 text-sm text-slate-600">{training.applicants} / {training.capacity}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {adminDashboardLoading && (
        <div className="mt-4 space-y-3 animate-pulse">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="h-10 bg-slate-100 rounded"></div>
          ))}
        </div>
      )}
      {!adminDashboardLoading && !adminDashboardData?.trainingRows.length && (
        <p className="mt-4 text-sm text-slate-500">表示できる研修データがありません。</p>
      )}
    </div>
  );

  const renderAdminPage = () => {
    const d = filteredDashboardMetrics;
    const loading = adminDashboardLoading;
    const val = (v: number | undefined) => loading ? '...' : (v ?? 0);
    const refreshAdminMembers = async () => {
      await Promise.all([
        loadAdminDashboardData({ force: true }),
        loadAppData({ includeAdminSettings: true, force: true }),
      ]);
    };
    return (
      <div className="space-y-6">
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
          <h2 className="text-2xl font-bold text-slate-800">管理コンソール（会員管理）</h2>
          <p className="text-slate-600 mt-2 leading-relaxed">
            会員の入会・退会・編集を管理します。年会費は年会費管理コンソールで管理します。
          </p>
          <p className="text-sm text-slate-500 mt-3">
            ダッシュボードの数値は会員一覧の抽出条件と連動します。基準年度は <span className="font-medium text-slate-700">{d.fiscalYearLabel}</span> です。
            {d.hasFilteredView ? ' 現在は絞り込み結果を表示しています。' : d.fiscalYearLabel === '全期間' ? ' 現在は全期間の全件を表示しています。' : ' 現在は当該年度の全件を表示しています。'}
          </p>
        </div>
        {adminBootNotice && (
          <div
            role="status"
            className={adminBootNotice.kind === 'failed'
              ? 'text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-3'
              : 'text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded p-3'}
          >
            {adminBootNotice.kind === 'failed'
              ? `最新の内容を確認できませんでした（${adminBootNotice.minutes}分前の内容を表示中）。再読み込みしてください。`
              : `${adminBootNotice.minutes}分前の内容を表示しています。最新の内容に更新しています…`}
          </div>
        )}
        {adminDashboardError && (
          <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded p-3">{adminDashboardError}</div>
        )}
        {keptViewRefreshStates.admin === 'refreshing' && (
          <p role="status" className="text-xs text-slate-500">最新の内容に更新しています…</p>
        )}
        {keptViewRefreshStates.admin === 'failed' && (
          <div role="status" className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-3">
            最新の内容を確認できませんでした（前の内容を表示中）。「再読み込み」か、ブラウザの再読み込みで取り直してください。
          </div>
        )}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5">
            <p className="text-xs text-emerald-700 font-medium mb-1">{d.fiscalYearLabel} 対象会員数</p>
            <p className="text-2xl font-bold text-emerald-800">{val(d?.memberCount)}</p>
          </div>
          <div className="rounded-xl border border-slate-200 p-5 bg-white">
            <p className="text-xs text-slate-500 mb-1">{d.fiscalYearLabel} 個人会員</p>
            <p className="text-2xl font-bold text-primary-600">{val(d?.individualCount)}</p>
          </div>
          <div className="rounded-xl border border-slate-200 p-5 bg-white">
            <p className="text-xs text-slate-500 mb-1">{d.fiscalYearLabel} 事業所会員</p>
            <p className="text-2xl font-bold text-indigo-600">{val(d?.businessCount)}</p>
          </div>
          <div className="rounded-xl border border-slate-200 p-5 bg-white">
            <p className="text-xs text-slate-500 mb-1">{d.fiscalYearLabel} 事業所職員</p>
            <p className="text-2xl font-bold text-purple-600">{val(d?.businessStaffCount)}</p>
          </div>
          <div className="rounded-xl border border-slate-200 p-5 bg-white">
            <p className="text-xs text-slate-500 mb-1">{d.fiscalYearLabel} 入会数</p>
            <p className="text-2xl font-bold text-green-600">{val(d?.currentYearJoinedCount)}</p>
          </div>
          <div className="rounded-xl border border-slate-200 p-5 bg-white">
            <p className="text-xs text-slate-500 mb-1">{d.fiscalYearLabel} 退会数</p>
            <p className="text-2xl font-bold text-red-500">{val(d?.currentYearWithdrawnCount)}</p>
          </div>
        </div>
        {renderMemberList()}
        <MemberBatchEditor
          onOpenDetail={(memberId) => {
            void openMemberDetail(memberId);
          }}
        />
        {renderTrainingSummary()}
      </div>
    );
  };

  // TRD §1.3.2: 残す画面の中身（権限の判定は今までと同じ）。view ごとに 1 度組み立て、隠しても消さない
  const renderKeepAliveView = (view: View): React.ReactNode => {
    // 会員 split には管理画面を入れない（ビルド時の定数で閉じ、以降の管理用コンポーネントを会員バンドルから落とす）
    if (import.meta.env.VITE_APP === 'member') return null;
    if (view === 'change-requests') {
      if (userRole !== 'ADMIN') {
        return <div className="text-red-500 p-4">この機能は管理者専用です。</div>;
      }
      return <ChangeRequestConsole />;
    }

    if (view === 'annual-fee-manage') {
      if (userRole !== 'ADMIN' || !['MASTER', 'ADMIN'].includes(adminPermissionLevel || '')) {
        return <div className="text-red-500 p-4">管理者ページへのアクセス権限がありません。</div>;
      }
      return <AnnualFeeManagement onChanged={refreshAllData} onDirtyChange={setAnnualFeeHasUnsavedChanges} onOpenMember={(memberId) => { void openMemberDetail(memberId); }} adminPermissionLevel={adminPermissionLevel} />;
    }

    if (view === 'payment-history') {
      if (userRole !== 'ADMIN' || !['MASTER', 'ADMIN'].includes(adminPermissionLevel || '')) {
        return <div className="text-red-500 p-4">管理者ページへのアクセス権限がありません。</div>;
      }
      return <PaymentHistoryConsole api={api} initialClaim={paymentInitialClaim} onInitialClaimConsumed={() => setPaymentInitialClaim(null)} />;
    }

    if (view === 'claim-management') {
      if (userRole !== 'ADMIN' || !['MASTER', 'ADMIN'].includes(adminPermissionLevel || '')) {
        return <div className="text-red-500 p-4">管理者ページへのアクセス権限がありません。</div>;
      }
      return (
        <ClaimManagementConsole
          api={api}
          // 2026-10-13: 請求を支払い登録へ渡す。以前は請求IDを捨てており、支払っても請求が
          // 「承認済み」のまま残った（二重払いの恐れ）。
          onOpenPaymentConsole={(claim) => { setPaymentInitialClaim(claim); setCurrentView('payment-history'); }}
        />
      );
    }

    if (view === 'roster-export') {
      if (userRole !== 'ADMIN' || !['MASTER', 'ADMIN'].includes(adminPermissionLevel || '')) {
        return <div className="text-red-500 p-4">管理者ページへのアクセス権限がありません。</div>;
      }
      // v372 S1: 新 Visual Designer 採用。旧 RosterExport は S5 で削除予定（コード保持）。
      return <RosterDesigner api={api} />;
    }

    if (view === 'mailing-list-export') {
      if (userRole !== 'ADMIN' || !['MASTER', 'ADMIN'].includes(adminPermissionLevel || '')) {
        return <div className="text-red-500 p-4">管理者ページへのアクセス権限がありません。</div>;
      }
      return <MailingListExport api={api} />;
    }

    if (view === 'officer-management') {
      if (userRole !== 'ADMIN' || !['MASTER', 'ADMIN'].includes(adminPermissionLevel || '')) {
        return <div className="text-red-500 p-4">管理者ページへのアクセス権限がありません。</div>;
      }
      return <OfficerManagement api={api} />;
    }

    if (view === 'bulk-mail') {
      if (userRole !== 'ADMIN' || !['MASTER', 'ADMIN'].includes(adminPermissionLevel || '')) {
        return <div className="text-red-500 p-4">管理者ページへのアクセス権限がありません。</div>;
      }
      const bulkMailSettings = {
        defaultBusinessStaffLimit: defaultBusinessStaffLimit,
        trainingHistoryLookbackMonths: trainingHistoryLookbackMonths,
        annualFeePaymentGuidance: annualFeePaymentGuidance,
        annualFeeTransferAccount: annualFeeTransferAccount,
        bulkMailAutoAttachFolderId: bulkMailAutoAttachFolderIdInput,
        emailLogViewerRole: emailLogViewerRoleInput,
        // 一括メールの警告は、設定画面と同じ単一の配信状態を使う。
        mailDeliveryState: mailDeliveryStateInput,
        mailRedirectAllowlist: mailRedirectAllowlistInput,
      };
      return (
        <BulkMailSender
          api={api}
          settings={bulkMailSettings}
          adminPermissionLevel={adminPermissionLevel}
          onOpenMailSettings={() => handleViewChange('admin-settings')}
        />
      );
    }

    // v374.1: 公式LINE投稿依頼
    if (view === 'line-post') {
      // v376.45: メニュー単位 RBAC に整合（isMaster or allowedMenus に line-post / legacy MASTER・ADMIN）
      const lineAllowed = effectiveRbac
        ? canUseLinePost(effectiveRbac)
        : ['MASTER', 'ADMIN'].includes(adminPermissionLevel || '');
      if (userRole !== 'ADMIN' || !lineAllowed) {
        return <div className="text-red-500 p-4">管理者ページへのアクセス権限がありません。</div>;
      }
      const canManageLine = effectiveRbac
        ? canManageLinePost(effectiveRbac)
        : ['MASTER', 'ADMIN'].includes(adminPermissionLevel || '');
      return <LinePostConsole api={api} trainings={trainings} canManage={canManageLine} />;
    }

    if (view === 'member-delete') {
      if (userRole !== 'ADMIN' || adminPermissionLevel !== 'MASTER') {
        return <div className="text-red-500 p-4">この機能はMASTER権限専用です。</div>;
      }
      return <MemberDeleteConsole />;
    }

    // v376.68: 汎用データエクスポート（CSV）。既定は MASTER のみで、
    // 事務局へ渡す場合は MASTER が 権限管理 から data-export メニューを付与する。
    if (view === 'data-export') {
      if (userRole !== 'ADMIN' || !isViewAllowed('data-export')) {
        return <div className="text-red-500 p-4">この機能を利用する権限がありません。</div>;
      }
      return <DataExportConsole />;
    }

    return null;
  };

  const renderContent = () => {
    // ── 管理者 shell 専用: 自動認証フロー ────────────────────────────────────
    if (isAdminShell && !isAuthenticated) {
      // 自動認証中: フルスクリーンスケルトン（ログインフォームは表示しない）
      if (!adminAutoAuthDone) {
        return (
          <div className="fixed inset-0 flex flex-col items-center justify-center bg-slate-50 gap-6" aria-live="polite" aria-label="認証確認中">
            <div className="flex flex-col items-center gap-4">
              <svg className="w-10 h-10 text-slate-300 animate-spin" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
              </svg>
              <p className="text-sm text-slate-400 tracking-wide">認証を確認しています…</p>
            </div>
          </div>
        );
      }
      // 自動認証失敗: 404 ページ（管理機能の存在を隠蔽）
      if (adminAutoAuthFailed) {
        return (
          <div className="fixed inset-0 flex flex-col items-center justify-center bg-white select-none">
            <div className="text-center space-y-4 px-6 max-w-sm">
              <p className="text-8xl font-black text-slate-100 tracking-tight leading-none">404</p>
              <h1 className="text-xl font-bold text-slate-700">ページが見つかりません</h1>
              <p className="text-sm text-slate-400 leading-relaxed">
                お探しのページは存在しないか、移動した可能性があります。
              </p>
              <a
                href="/"
                className="inline-block mt-2 rounded-full border border-slate-200 bg-white px-6 py-2.5 text-sm font-medium text-slate-600 shadow-sm transition hover:bg-slate-50"
              >
                トップへ戻る
              </a>
            </div>
          </div>
        );
      }
    }
    // ─────────────────────────────────────────────────────────────────────────

    if (!isAuthenticated) {
      const showMemberAuth = !isAdminShell;
      const showAdminAuth = !isMemberShell;
      return (
        <div className="max-w-lg mx-auto mt-20 bg-white border border-slate-200 shadow-sm rounded-xl p-6">
          <h1 className="text-xl font-bold text-slate-800 mb-1">ログイン</h1>
          <p className="text-sm text-slate-600 mb-5">
            {isAdminShell
              ? '管理者はGoogle認証を使用します。'
              : isMemberShell
              ? '会員はログインIDとパスワードを使用します。'
              : '会員はログインID/パスワード、管理者のみGoogle認証を使用します。'}
          </p>
          <fieldset disabled={authBusy} className={authBusy ? 'opacity-60' : ''}>
            {showMemberAuth && showAdminAuth && (
            <div className="flex gap-2 mb-4">
              <button type="button" className={`px-3 py-2 rounded ${authTab === 'member' ? 'bg-slate-800 text-white' : 'bg-slate-100'}`} onClick={() => setAuthTab('member')}>
                会員ログイン
              </button>
              <button type="button" className={`px-3 py-2 rounded ${authTab === 'admin' ? 'bg-slate-800 text-white' : 'bg-slate-100'}`} onClick={() => setAuthTab('admin')}>
                管理者ログイン
              </button>
            </div>
            )}

            {showMemberAuth && (isMemberShell || authTab === 'member') && (
              <form className="space-y-3" onSubmit={handleMemberLogin}>
                <div>
                  <label className="sr-only" htmlFor="member-login-id">ログインID</label>
                  <input
                    id="member-login-id"
                    className="w-full min-h-[44px] border border-slate-300 rounded px-3 py-2"
                    placeholder="ログインID"
                    value={memberLoginId}
                    onChange={(e) => setMemberLoginId(e.target.value)}
                    autoComplete="username"
                    inputMode="numeric"
                  />
                </div>
                <div>
                  <label className="sr-only" htmlFor="member-password">パスワード</label>
                  <div className="relative">
                    <input
                      id="member-password"
                      className="w-full min-h-[44px] border border-slate-300 rounded px-3 py-2 pr-20"
                      type={showMemberPassword ? 'text' : 'password'}
                      placeholder="パスワード"
                      value={memberPassword}
                      onChange={(e) => setMemberPassword(e.target.value)}
                      autoComplete="current-password"
                    />
                    <button
                      type="button"
                      className="absolute inset-y-0 right-1 min-h-[44px] min-w-[64px] rounded px-3 text-sm font-bold text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-500"
                      onClick={() => setShowMemberPassword((value) => !value)}
                      aria-label={showMemberPassword ? 'パスワードを隠す' : 'パスワードを表示'}
                    >
                      {showMemberPassword ? '隠す' : '表示'}
                    </button>
                  </div>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <label className="inline-flex min-h-[44px] items-center gap-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      className="h-5 w-5 rounded border-slate-300"
                      checked={rememberLoginId}
                      onChange={(e) => setRememberLoginId(e.target.checked)}
                    />
                    ログインIDを保存する
                  </label>
                  <button
                    type="button"
                    className="min-h-[44px] rounded px-2 text-left text-sm font-bold text-slate-700 underline decoration-slate-300 underline-offset-4 hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-500"
                    onClick={openPasswordReset}
                  >
                    パスワードを忘れた方
                  </button>
                </div>
                <button className="w-full min-h-[44px] bg-slate-800 text-white rounded px-3 py-2 inline-flex items-center justify-center gap-2 disabled:opacity-50" type="submit">
                  {authBusy ? (<><span className="animate-spin inline-block h-4 w-4 border-2 border-white border-t-transparent rounded-full"></span>ログイン中...</>) : 'ログイン'}
                </button>
                {/* v376.71: 時限ロックの案内。ロック中かどうかは伝えない（docs/261 T-04 #6）。 */}
                <p className="text-xs text-slate-500 leading-relaxed">
                  パスワードを続けて間違えると、しばらくの間ログインできなくなります。
                  時間をおくと自動で解除されます。
                </p>
              </form>
            )}
            {showAdminAuth && (isAdminShell || authTab === 'admin') && (
              <div className="space-y-3">
                <button
                  type="button"
                  className="w-full min-h-[44px] bg-slate-800 text-white rounded px-3 py-2 inline-flex items-center justify-center gap-2 disabled:opacity-50"
                  onClick={handleAdminSessionLogin}
                >
                  {authBusy ? (<><span className="animate-spin inline-block h-4 w-4 border-2 border-white border-t-transparent rounded-full"></span>認証中...</>) : 'Googleアカウントで管理者ログイン'}
                </button>
              </div>
            )}
          </fieldset>
          {authBusy && <p className="mt-3 text-sm text-slate-500 text-center" role="status" aria-live="assertive">認証処理を実行しています...</p>}
          {authError && <div className="mt-3 text-sm text-red-600 bg-red-50 border border-red-200 rounded p-2" role="alert">{authError}</div>}
          {resetModalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="presentation">
              <div role="dialog" aria-modal="true" aria-labelledby="password-reset-title" className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl">
                <div className="mb-4 flex items-start justify-between gap-3">
                  <div>
                    <h2 id="password-reset-title" className="text-lg font-bold text-slate-900">パスワード再設定</h2>
                    <p className="mt-1 text-sm text-slate-600">ログインIDと登録メールアドレスを確認し、手続き用メールを送信します。</p>
                  </div>
                  <button
                    type="button"
                    className="min-h-[44px] min-w-[44px] rounded text-slate-600 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-500"
                    onClick={() => setResetModalOpen(false)}
                    aria-label="閉じる"
                  >
                    ×
                  </button>
                </div>
                {resetError && <div className="mb-3 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">{resetError}</div>}
                {resetMessage && <div className="mb-3 rounded border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800" role="status">{resetMessage}</div>}

                {resetStep === 'request' ? (
                  <form className="space-y-3" onSubmit={handlePasswordResetRequest}>
                    <div>
                      <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="reset-login-id">ログインID</label>
                      <input
                        id="reset-login-id"
                        className="w-full min-h-[44px] rounded border border-slate-300 px-3 py-2"
                        value={resetLoginId}
                        onChange={(e) => setResetLoginId(e.target.value)}
                        autoComplete="username"
                        inputMode="numeric"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="reset-email">登録メールアドレス</label>
                      <input
                        id="reset-email"
                        className="w-full min-h-[44px] rounded border border-slate-300 px-3 py-2"
                        type="email"
                        value={resetEmail}
                        onChange={(e) => setResetEmail(e.target.value)}
                        autoComplete="email"
                      />
                    </div>
                    <button type="submit" disabled={resetBusy} className="w-full min-h-[44px] rounded bg-slate-800 px-3 py-2 font-bold text-white disabled:opacity-50">
                      {resetBusy ? '送信中...' : '手続きメールを送信'}
                    </button>
                  </form>
                ) : (
                  <form className="space-y-3" onSubmit={handlePasswordResetComplete}>
                    <div>
                      <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="reset-code">確認コード</label>
                      <input
                        id="reset-code"
                        className="w-full min-h-[44px] rounded border border-slate-300 px-3 py-2 tracking-[0.25em]"
                        value={resetCode}
                        onChange={(e) => setResetCode(e.target.value)}
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="reset-new-password">新しいパスワード</label>
                      <input
                        id="reset-new-password"
                        className="w-full min-h-[44px] rounded border border-slate-300 px-3 py-2"
                        type="password"
                        value={resetNewPassword}
                        onChange={(e) => setResetNewPassword(e.target.value)}
                        autoComplete="new-password"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="reset-confirm-password">新しいパスワード（確認）</label>
                      <input
                        id="reset-confirm-password"
                        className="w-full min-h-[44px] rounded border border-slate-300 px-3 py-2"
                        type="password"
                        value={resetConfirmPassword}
                        onChange={(e) => setResetConfirmPassword(e.target.value)}
                        autoComplete="new-password"
                      />
                    </div>
                    <button type="submit" disabled={resetBusy} className="w-full min-h-[44px] rounded bg-slate-800 px-3 py-2 font-bold text-white disabled:opacity-50">
                      {resetBusy ? '再設定中...' : 'パスワードを再設定'}
                    </button>
                  </form>
                )}
              </div>
            </div>
          )}
        </div>
      );
    }

    if (isLoading) {
      return (
        <div className="space-y-6 animate-pulse" role="status" aria-live="polite" aria-label="データを読み込み中です">
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
            <div className="h-7 bg-slate-200 rounded w-48 mb-4"></div>
            <div className="h-4 bg-slate-200 rounded w-72 mb-6"></div>
            <div className="grid grid-cols-3 gap-4">
              <div className="h-20 bg-slate-100 rounded-lg"></div>
              <div className="h-20 bg-slate-100 rounded-lg"></div>
              <div className="h-20 bg-slate-100 rounded-lg"></div>
            </div>
          </div>
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
            <div className="h-5 bg-slate-200 rounded w-32 mb-4"></div>
            {[...Array(5)].map((_, i) => (
              <div key={i} className="flex gap-4 mb-3">
                <div className="h-4 bg-slate-100 rounded w-20"></div>
                <div className="h-4 bg-slate-100 rounded w-40"></div>
                <div className="h-4 bg-slate-100 rounded w-24"></div>
              </div>
            ))}
          </div>
        </div>
      );
    }

    if (initError) {
      return <div className="text-red-500 p-4 border border-red-200 bg-red-50 rounded">{initError}</div>;
    }

    // 会員 split は管理画面へ到達しない（管理者ログインを出さず、サーバも管理 action を持たない）。
    // ビルド時に定数へ置き換わる条件でここを閉じると、以降の管理画面の分岐と管理用コンポーネントが
    // 会員バンドルから落ちる（会員と管理で同じ 2.4MB を配信していた）。
    if (import.meta.env.VITE_APP === 'member') {
      return renderMemberView();
    }

    // 管理画面で開ける画面が無いとき。会員 split には来ないので、上の早期 return より後ろに置く
    // （会員バンドルからこの表示を落とすため）。
    if (currentView === 'no-admin-access') {
      return renderNoAdminAccess();
    }

    if (currentView === 'admin') {
      if (userRole !== 'ADMIN' || !['MASTER', 'ADMIN'].includes(adminPermissionLevel || '')) {
        return <div className="text-red-500 p-4">管理者ページへのアクセス権限がありません。</div>;
      }
      return renderAdminPage();
    }

    if (currentView === 'member-detail') {
      if (userRole !== 'ADMIN' || !['MASTER', 'ADMIN'].includes(adminPermissionLevel || '')) {
        return <div className="text-red-500 p-4">管理者ページへのアクセス権限がありません。</div>;
      }
      if (!selectedMemberForDetail) {
        return <div className="text-red-500 p-4">会員データが見つかりません。</div>;
      }
      return (
        <MemberDetailAdmin
          member={selectedMemberForDetail}
          businessMembers={adminMemberRows.filter(r => r.memberType === MemberType.BUSINESS)}
          individualMembers={adminMemberRows.filter(r => r.memberType !== MemberType.BUSINESS)}
          onBack={() => {
            setSelectedStaffForDetail(null);
            setSelectedMemberForDetailId(null);
            setSelectedMemberForDetailSnapshot(null);
            setCurrentView('admin');
          }}
          onSaved={(updatedMember) => {
            if (updatedMember) {
              setMembers((prev) => prev.map((member) => (member.id === updatedMember.id ? updatedMember : member)));
              setSelectedMemberForDetailSnapshot(updatedMember);
            }
            loadAdminDashboardData({ force: true }).catch(() => undefined);
            loadAppData({ force: true, silent: true }).catch(() => undefined);
          }}
          onOpenStaffDetail={(mId, sId) => {
            setStaffSaveToast(null);
            setSelectedMemberForDetailId(mId);
            setSelectedMemberForDetailSnapshot(members.find((member) => member.id === mId) || null);
            setSelectedStaffForDetail({ memberId: mId, staffId: sId });
            setCurrentView('staff-detail');
          }}
          staffSaveToast={staffSaveToast}
          onDismissStaffSaveToast={() => setStaffSaveToast(null)}
          onActionDone={setMemberActionNotice}
        />
      );
    }

    if (currentView === 'staff-detail') {
      if (userRole !== 'ADMIN' || !['MASTER', 'ADMIN'].includes(adminPermissionLevel || '')) {
        return <div className="text-red-500 p-4">管理者ページへのアクセス権限がありません。</div>;
      }
      const parentMember = selectedStaffForDetail
        ? members.find(m => m.id === selectedStaffForDetail.memberId)
        : undefined;
      const directoryRow = selectedStaffForDetail
        ? businessMemberDirectoryRows.find(row => row.member.id === selectedStaffForDetail.memberId && row.staff.id === selectedStaffForDetail.staffId)
        : undefined;
      const targetStaff = parentMember?.staff?.find(s => s.id === selectedStaffForDetail?.staffId) || directoryRow?.staff;
      return (
        <StaffDetailAdmin
          staff={targetStaff}
          memberId={selectedStaffForDetail?.memberId || ''}
          officeName={parentMember?.officeName || directoryRow?.member.officeName || ''}
          onBack={() => {
            setSelectedStaffForDetail(null);
            setSelectedMemberForDetailId(null);
            setSelectedMemberForDetailSnapshot(null);
            setAdminMemberViewMode('business');
            setCurrentView('admin');
          }}
          onSaved={async () => {
            setStaffSaveToast('職員情報を保存しました');
            loadAdminDashboardData({ force: true }).catch(() => undefined);
            try {
              await loadAppData({ force: true, silent: true });
            } catch {
              // Keep the current detail view visible even if the background refresh fails.
            }
          }}
        />
      );
    }

    // v373.6 (S5): template-help view 撤去（旧 TemplateHelpPage 削除に伴う）

    if (currentView === 'admin-settings') {
      if (userRole !== 'ADMIN' || !['MASTER', 'ADMIN'].includes(adminPermissionLevel || '')) {
        return <div className="text-red-500 p-4">管理者ページへのアクセス権限がありません。</div>;
      }
      // v317: 設定ページ サブナビ定義
      const settingsSubNav: { id: typeof settingsSub; label: string; desc: string }[] = [
        { id: 'basic',   label: '基本設定',     desc: '上限・研修フォーム既定' },
        { id: 'fees',    label: '会費設定',     desc: '種別ごとの年会費・納入案内' },
        { id: 'regulations', label: '規程・重要事項', desc: '入会申込画面の掲載文' },
        { id: 'output',  label: '帳票出力',     desc: 'テンプレート・Drive' },
        { id: 'email',   label: 'メール通知',   desc: '配信状態・文面・自動メール' },
        { id: 'chat',    label: 'Google Chat',  desc: '会員手続き・異常通知' },
        { id: 'portal',  label: '公開ポータル', desc: 'カード設定・文言' },
        { id: 'masters', label: 'マスタ管理',   desc: '役員・事業所個別上限' },
      ];
      return (
        <div className="pb-24">
          {/* ページヘッダー */}
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-2xl font-bold text-slate-900">設定</h2>
              <p className="mt-0.5 text-xs text-slate-500">運用で使う共通値、通知、公開ポータル、マスタを管理します。</p>
            </div>
            <div className="flex items-center gap-3">
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${settingsIsDirty ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}>
                {settingsIsDirty ? '未保存の変更あり' : '保存済み'}
              </span>
              {!systemSettingsLoaded && (
                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-500">読み込み中...</span>
              )}
            </div>
          </div>

          {/* 2カラムレイアウト（モバイルでは縦積み） */}
          <div className="flex flex-col md:flex-row gap-4 md:gap-6 items-start">
            {/* 左サブナビ（モバイル時は横スクロールのタブバー） */}
            <nav className="w-full md:w-44 md:shrink-0 md:sticky md:top-4 flex md:flex-col gap-2 md:gap-0 md:space-y-1 overflow-x-auto md:overflow-x-visible -mx-1 px-1 md:mx-0 md:px-0">
              {settingsSubNav.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSettingsSub(item.id)}
                  className={`shrink-0 md:w-full md:shrink text-left px-3 py-2.5 rounded-lg transition-colors ${
                    settingsSub === item.id
                      ? 'bg-primary-50 border border-primary-200 text-primary-800'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-800'
                  }`}
                >
                  <p className={`text-sm font-semibold whitespace-nowrap md:whitespace-normal ${settingsSub === item.id ? 'text-primary-700' : 'text-slate-700'}`}>{item.label}</p>
                  <p className="hidden md:block text-[11px] text-slate-400 mt-0.5 leading-tight">{item.desc}</p>
                </button>
              ))}
            </nav>

            {/* 右コンテンツ */}
            <div className="flex-1 min-w-0 space-y-5">

          {!systemSettingsLoaded && (systemSettingsError ? (
            <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-700 shadow-sm">
              <p className="font-semibold">システム設定を読み込めませんでした。保存はできません。</p>
              <p className="mt-1">{systemSettingsError}</p>
              <button type="button" onClick={() => { setSystemSettingsError(null); void loadSystemSettings(true); }}
                className="mt-3 rounded-full border border-red-300 bg-white px-4 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100">
                もう一度読み込む
              </button>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white px-5 py-4 text-sm text-slate-500 shadow-sm">
              システム設定を読み込み中です...
            </div>
          ))}

          {/* ── 基本設定 ── */}
          {settingsSub === 'basic' && <AdminSettingsSection
            id="settings-core"
            title="基本設定"
            description="日常運用で使う共通値です。全体上限、研修履歴の表示期間、研修フォームの既定項目をここで管理します。年会費は「会費設定」にあります。"
            badge="頻出"
            defaultOpen
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
              <div>
                <label htmlFor={`${uid}-f14`} className="block text-sm font-medium text-slate-700 mb-1">全体デフォルト上限</label>
                <input id={`${uid}-f14`} type="number" min={1} max={200} value={globalLimitInput} onChange={(e) => { setGlobalLimitInput(e.target.value); setSettingsIsDirty(true); }} className="w-full border border-slate-300 rounded px-3 py-2" />
              </div>
              <div>
                <label htmlFor={`${uid}-f15`} className="block text-sm font-medium text-slate-700 mb-1">研修履歴の表示期間（月）</label>
                <input id={`${uid}-f15`} type="number" min={1} max={60} value={historyLookbackInput} onChange={(e) => { setHistoryLookbackInput(e.target.value); setSettingsIsDirty(true); }} className="w-full border border-slate-300 rounded px-3 py-2" />
              </div>
            </div>
            <div>
              <h4 className="text-sm font-semibold text-slate-800 mb-1">研修フォーム　項目表示デフォルト設定</h4>
              <p className="text-sm text-slate-600 mb-3">新規研修登録時に表示する項目のデフォルトを設定します。研修ごとに個別変更可能です。</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {TRAINING_OPTIONAL_FIELD_DEFS.map(({ key, label }) => (
                  <label key={key} className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={trainingDefaultFieldConfigInput[key] !== false}
                      onChange={(e) => { setTrainingDefaultFieldConfigInput((prev) => ({ ...prev, [key]: e.target.checked })); setSettingsIsDirty(true); }}
                      className="accent-primary-600"
                    />
                    <span className="text-sm text-slate-700">{label}</span>
                  </label>
                ))}
              </div>
            </div>
          </AdminSettingsSection>}

          {/* ── 規程・重要事項（v376.65・案C Phase 1） ── */}
          {settingsSub === 'regulations' && <AdminSettingsSection
            id="settings-regulations"
            title="規程・重要事項"
            description="入会申込で会員種別を選んだ次に出る「注意事項」ステップの文面です。保存するとすぐ申込画面に反映されます。"
            badge="公開文面"
            defaultOpen
          >
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">

                <div className="flex flex-wrap items-center gap-2">
                  {/* v376.82: 既定は「公開中のみ」。ふだん見たいのは実際に申込画面へ出ている文面。 */}
                  <div className="flex overflow-hidden rounded-full border border-slate-300">
                    <button
                      type="button"
                      aria-pressed={!regulationShowHidden}
                      onClick={() => setRegulationShowHidden(false)}
                      className={`min-h-[44px] px-4 text-sm ${!regulationShowHidden ? 'bg-primary-600 font-semibold text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}
                    >
                      公開中のみ
                    </button>
                    <button
                      type="button"
                      aria-pressed={regulationShowHidden}
                      onClick={() => setRegulationShowHidden(true)}
                      className={`min-h-[44px] border-l border-slate-300 px-4 text-sm ${regulationShowHidden ? 'bg-primary-600 font-semibold text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}
                    >
                      非公開も表示
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => { void loadRegulations(); }}
                    disabled={regulationsLoading}
                    className="min-h-[44px] rounded border border-slate-300 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {regulationsLoading ? '読込中...' : '再読込'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRegulationDraft({
                      id: '', kind: 'NOTICE', title: '', body: '', linkUrl: '', linkLabel: '',
                      target: 'ALL', version: 1, effectiveDate: '',
                    // 末尾に置く（同じ種別の中で最大 + 1）。並べ替えは ▲▼ で後から変えられる。
                    sortOrder: Math.max(0, ...regulationsView.map((r) => r.sortOrder || 0)) + 1, published: true,
                    })}
                    className="min-h-[44px] rounded bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
                  >
                    ＋ 新規追加
                  </button>
                </div>
              </div>

              {/* v376.81: 「知っている前提」で書かない。どこに出るか・何が変わるかを画面上で説明する。 */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
                <p className="font-semibold text-slate-800">申込画面のどこに出るか</p>
                <div className="mt-2 space-y-1 text-slate-600">
                  <p>① 会員種別を選ぶ → <span className="font-semibold text-slate-800">② 注意事項</span> → ③ 基本情報 → ④ 住所・連絡先 → ⑤ 入力確認</p>
                  <p>②の画面は上下 2 段です。上段に「すべての会員に出す」、下段に「選んだ種別にだけ出す」が並びます（下段は折りたたみ）。</p>
                </div>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <div className="rounded-lg border border-sky-200 bg-sky-50 p-3">
                    <p className="text-xs font-semibold text-sky-800">重要事項（本文カード）</p>
                    <p className="mt-1 text-xs text-slate-600">タイトルと本文がそのまま読み物として並びます。ふつうはこちらを使います。</p>
                  </div>
                  <div className="rounded-lg border border-violet-200 bg-violet-50 p-3">
                    <p className="text-xs font-semibold text-violet-800">規程・定款（リンク枠）</p>
                    <p className="mt-1 text-xs text-slate-600">外部ページへのボタン付きで、②の下部にまとめて出ます。定款など別サイトを見せたいときに使います。</p>
                  </div>
                </div>
                <p className="mt-3 text-xs text-slate-500">
                  順番は各項目の <span className="font-semibold">▲▼</span> で入れ替えられます。<span className="font-semibold">非公開</span>にした文面は申込画面に出ません（消さずに一時的に隠せます）。
                </p>
              </div>

              {regulationsHasChanges && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <span>
                  この画面に<span className="font-semibold">未保存の変更</span>があります。反映するには、画面下の「設定を保存」を押してください。
                </span>
                <button
                  type="button"
                  onClick={() => { discardRegulationChanges(); }}
                  className="min-h-[44px] rounded border border-amber-400 bg-white px-3 text-sm text-amber-800 hover:bg-amber-100"
                >
                  変更を取り消す
                </button>
              </div>
            )}

            {regulationsError && (
                <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{regulationsError}</p>
              )}

              {regulations.length === 0 && !regulationsLoading && !regulationsError && (
                <p className="rounded border border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-600">
                  規程がまだ登録されていません。「再読込」を押すか、管理画面を開き直すと初期文面が自動登録されます。
                </p>
              )}

          {/* v376.81: 一覧を「どの申込画面に出るか」でグループ分けする。
              以前は種別の区別が画面に出ておらず、対象会員種別を知っている人にしか読めなかった。 */}
          {(() => {
            // 種別の並びと名称は M_会員種別。色は表示順で割り当てる（種別に意味を持たせない）
            const TONES = ['border-sky-300 bg-sky-50', 'border-amber-300 bg-amber-50', 'border-emerald-300 bg-emerald-50', 'border-violet-300 bg-violet-50', 'border-rose-300 bg-rose-50'];
            const GROUPS: Array<{ target: Regulation['target']; title: string; where: string; tone: string }> = [
              { target: 'ALL', title: 'すべての会員に出す', where: `${memberTypeOptions.map((t) => t.label).join('・')}の ${memberTypeOptions.length} 種別すべての申込で表示されます`, tone: 'border-slate-300 bg-slate-50' },
              ...memberTypeOptions.map((t, i) => ({
                target: t.code, title: `${t.label}にだけ出す`, where: `会員種別で「${t.label}」を選んだときだけ表示されます`, tone: TONES[i % TONES.length],
              })),
            ];
            return (
              <div className="space-y-6">
                {GROUPS.map((g) => {
                  // 表示順で並べたうえで、非公開を隠すかどうかを適用する。
                  // 順位（1 番目・2 番目）は「申込画面に出る順番」なので、公開中だけで数える。
                  const all = regulationsView
                    .filter((r) => r.target === g.target)
                    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
                  const publishedOrder = all.filter((r) => r.published);
                  const items = regulationShowHidden ? all : publishedOrder;
                  const hiddenCount = all.length - publishedOrder.length;
                  return (
                    <section key={g.target} className={`rounded-xl border ${g.tone} p-4`}>
                      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                        <div>
                          <h4 className="text-sm font-bold text-slate-800">{g.title}</h4>
                          <p className="mt-0.5 text-xs text-slate-600">{g.where}</p>
                        </div>
                        <span className="text-xs text-slate-500">
                          {all.length === 0
                            ? '登録なし'
                            : `公開中 ${publishedOrder.length} 件${hiddenCount > 0 ? ` ／ 非公開 ${hiddenCount} 件` : ''}`}
                        </span>
                      </div>

                      {items.length === 0 && (
                        <p className="rounded-lg border border-dashed border-slate-300 bg-white px-3 py-4 text-center text-xs text-slate-500">
                          この種別だけに出す文面はまだありません。「新規追加」で対象会員種別に「{g.title.replace('にだけ出す', '').replace('すべての会員に出す', 'すべての会員')}」を選ぶとここに入ります。
                        </p>
                      )}

                      <div className="space-y-3">
                        {items.map((item) => (
                          <div key={item.id} className="rounded-lg border border-slate-200 bg-white p-4">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${item.kind === 'REGULATION' ? 'bg-violet-100 text-violet-700' : 'bg-sky-100 text-sky-700'}`}>
                                    {item.kind === 'REGULATION' ? '規程・定款（リンク枠）' : '重要事項（本文カード）'}
                                  </span>
                                  <span className={`rounded-full px-2 py-0.5 text-xs ${item.published ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}>
                                    {item.published ? '公開中' : '非公開（申込画面に出ません）'}
                                  </span>
                                  <span className="text-xs text-slate-500">第 {item.version} 版</span>
                                  {/* v376.82: 以前は表示順の内部値をそのまま「上から 103 番目」と出していた。
                                      利用者に意味が無い数字なので、申込画面に出る実際の順番に直した。 */}
                                  {item.published && (
                                    <span className="text-xs text-slate-400">
                                      申込画面で {publishedOrder.findIndex((r) => r.id === item.id) + 1} 番目に表示
                                    </span>
                                  )}
                                </div>
                                <p className="mt-2 text-sm font-semibold text-slate-800">{item.title}</p>
                                <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-600">{item.body}</p>
                                {/[{][{][^}]*[}][}]/.test(item.body) && (
                                  <p className="mt-1 text-xs text-primary-700">
                                    ⓘ 二重かっこの部分は、表示するときに実際の値へ置き換わります（例: 年会費）。
                                  </p>
                                )}
                                {item.linkUrl && (
                                  <p className="mt-1 break-all text-xs text-slate-500">{item.linkLabel || 'リンク'}: {item.linkUrl}</p>
                                )}
                              </div>
                              <div className="flex shrink-0 gap-2">
                                {/* v376.82: 表示順を画面から変えられるようにした。
                                    同じ種別のなかで隣と入れ替える。端では押せない。 */}
                                <div className="flex flex-col gap-1">
                                  <button
                                    type="button"
                                    aria-label="ひとつ上へ"
                                    title="ひとつ上へ"
                                    disabled={all.findIndex((r) => r.id === item.id) === 0}
                                    onClick={() => moveRegulation(item, -1)}
                                    className="min-h-[22px] rounded border border-slate-300 px-2 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-30"
                                  >
                                    ▲
                                  </button>
                                  <button
                                    type="button"
                                    aria-label="ひとつ下へ"
                                    title="ひとつ下へ"
                                    disabled={all.findIndex((r) => r.id === item.id) === all.length - 1}
                                    onClick={() => moveRegulation(item, 1)}
                                    className="min-h-[22px] rounded border border-slate-300 px-2 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-30"
                                  >
                                    ▼
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setRegulationDraft({ ...item })}
                                  className="min-h-[44px] rounded border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
                                >
                                  編集
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!window.confirm(`「${item.title}」を一覧から外します。\n実際に削除されるのは、画面下の「一括保存」を押したときです。`)) return;
                                    removeRegulationLocally(item);
                                  }}
                                  className="min-h-[44px] rounded border border-red-300 px-3 py-2 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50"
                                >
                                  削除
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  );
                })}
              </div>
            );
          })()}

              {/* v376.82: 編集はモーダルで開く（UI/UX §7 の規約）。
                  以前は一覧の下にフォームを出しており、一覧が長くなった結果
                  「編集を押しても何も起きない」ように見えていた。 */}
              {regulationDraft && (
                <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/45 p-4">
                  <div
                    role="dialog"
                    aria-modal="true"
                    aria-label={regulationDraft.id ? '文面を編集' : '文面を追加'}
                    className="my-8 w-full max-w-3xl rounded-2xl border border-slate-200 bg-white p-5 shadow-xl"
                  >
                  <div className="mb-3 flex items-start justify-between gap-3">
                    <div>
                      <h4 className="text-base font-bold text-slate-900">
                        {regulationDraft.id ? '文面を編集' : '文面を追加'}
                      </h4>
                      <p className="mt-0.5 text-xs text-slate-500">
                        保存すると、入会申込の「注意事項」ステップにすぐ反映されます。
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setRegulationDraft(null)}
                      aria-label="閉じる"
                      className="min-h-[44px] min-w-[44px] rounded-full border border-slate-300 px-3 text-sm text-slate-600 hover:bg-slate-50"
                    >
                      閉じる
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor={`${uid}-f16`} className="mb-1 block text-sm font-medium text-slate-700">出し方</label>
                      <select
                        id={`${uid}-f16`}
                        value={regulationDraft.kind}
                        onChange={(e) => setRegulationDraft({ ...regulationDraft, kind: e.target.value as Regulation['kind'] })}
                        className="w-full rounded border border-slate-300 bg-white px-3 py-2"
                      >
                        <option value="NOTICE">重要事項（本文カード）— タイトルと本文をそのまま読ませる</option>
                        <option value="REGULATION">規程・定款（リンク枠）— 外部ページへのボタンを出す</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor={`${uid}-f17`} className="mb-1 block text-sm font-medium text-slate-700">どの会員に出すか</label>
                      <select
                        id={`${uid}-f17`}
                        value={regulationDraft.target}
                        onChange={(e) => setRegulationDraft({ ...regulationDraft, target: e.target.value as Regulation['target'] })}
                        className="w-full rounded border border-slate-300 bg-white px-3 py-2"
                      >
                        <option value="ALL">すべての会員 — {memberTypeOptions.length} 種別すべての申込に出す</option>
                        {memberTypeOptions.map((t) => <option key={t.code} value={t.code}>{t.label}だけ</option>)}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor={`${uid}-f18`} className="mb-1 block text-sm font-medium text-slate-700">タイトル</label>
                      <input
                        id={`${uid}-f18`}
                        type="text"
                        value={regulationDraft.title}
                        onChange={(e) => setRegulationDraft({ ...regulationDraft, title: e.target.value })}
                        className="w-full rounded border border-slate-300 px-3 py-2"
                        placeholder="例: 会費の返還について"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor={`${uid}-f19`} className="mb-1 block text-sm font-medium text-slate-700">本文</label>
                      <textarea
                        id={`${uid}-f19`}
                        value={regulationDraft.body}
                        onChange={(e) => setRegulationDraft({ ...regulationDraft, body: e.target.value })}
                        rows={5}
                        className="w-full rounded border border-slate-300 px-3 py-2"
                        placeholder="申込者に伝える内容を入力します。改行はそのまま表示されます。"
                      />
                    </div>
                    <div>
                      <label htmlFor={`${uid}-f20`} className="mb-1 block text-sm font-medium text-slate-700">外部リンク（任意・https のみ）</label>
                      <input
                        id={`${uid}-f20`}
                        type="text"
                        value={regulationDraft.linkUrl}
                        onChange={(e) => setRegulationDraft({ ...regulationDraft, linkUrl: e.target.value })}
                        className="w-full rounded border border-slate-300 px-3 py-2"
                        placeholder="https://..."
                      />
                    </div>
                    <div>
                      <label htmlFor={`${uid}-f21`} className="mb-1 block text-sm font-medium text-slate-700">リンクのボタン文言</label>
                      <input
                        id={`${uid}-f21`}
                        type="text"
                        value={regulationDraft.linkLabel}
                        onChange={(e) => setRegulationDraft({ ...regulationDraft, linkLabel: e.target.value })}
                        className="w-full rounded border border-slate-300 px-3 py-2"
                        placeholder="例: 定款を確認する"
                      />
                    </div>
                    <div>
                      <label htmlFor={`${uid}-f22`} className="mb-1 block text-sm font-medium text-slate-700">施行日（任意）</label>
                      <input
                        id={`${uid}-f22`}
                        type="date"
                        value={regulationDraft.effectiveDate}
                        onChange={(e) => setRegulationDraft({ ...regulationDraft, effectiveDate: e.target.value })}
                        className="w-full rounded border border-slate-300 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label htmlFor={`${uid}-f23`} className="mb-1 block text-sm font-medium text-slate-700">表示順</label>
                      <input
                        id={`${uid}-f23`}
                        type="number"
                        min={0}
                        max={999}
                        value={regulationDraft.sortOrder}
                        onChange={(e) => setRegulationDraft({ ...regulationDraft, sortOrder: Number(e.target.value || 0) })}
                        className="w-full rounded border border-slate-300 px-3 py-2"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="flex cursor-pointer select-none items-center gap-2">
                        <input
                          type="checkbox"
                          checked={regulationDraft.published}
                          onChange={(e) => setRegulationDraft({ ...regulationDraft, published: e.target.checked })}
                          className="accent-primary-600"
                        />
                        <span className="text-sm text-slate-700">公開ポータルの入会申込画面に表示する</span>
                      </label>
                    </div>
                  </div>
                  <p className="mt-3 text-xs text-slate-500">
                    タイトル・本文・リンクを変更して保存すると版数が 1 つ上がります（どの版を掲示していたかを追えるようにするため）。
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        commitRegulationDraft(regulationDraft);
                        setRegulationDraft(null);
                      }}
                      className="min-h-[44px] rounded bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
                    >
                      内容を反映（保存は下の「一括保存」）
                    </button>
                    <button
                      type="button"
                      onClick={() => setRegulationDraft(null)}
                      className="min-h-[44px] rounded border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50"
                    >
                      キャンセル
                    </button>
                  </div>
                  </div>
                </div>
              )}
            </div>
          </AdminSettingsSection>}

          {/* ── 会費設定（v376.64） ── */}
          {settingsSub === 'fees' && <AdminSettingsSection
            id="settings-fees"
            title="会費設定"
            description="会員種別ごとの年会費と、未納会員向けの納入案内・振込先をここで管理します。年会費は入会申込画面の会員種別カードにも表示されます。"
            badge="会費"
            defaultOpen
          >
            <div className="mb-4 rounded-lg border border-slate-200 p-4">
              <h4 className="text-sm font-semibold text-slate-800 mb-1">会員種別ごとの年会費</h4>
              <p className="text-sm text-slate-600 mb-3">
                ここで保存した金額が、公開ポータルの入会申込画面・年会費請求・メール差し込みのすべてで使われます（保存先はマスタ「M_会員種別」の年会費金額）。
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {memberTypeOptions.map(({ code, label }) => (
                  <div key={code}>
                    <label htmlFor={`${uid}-fee-${code}`} className="block text-sm font-medium text-slate-700 mb-1">{label}</label>
                    <div className="flex items-center gap-2">
                      <input
                        id={`${uid}-fee-${code}`}
                        type="number"
                        min={0}
                        max={1000000}
                        step={100}
                        value={memberTypeAnnualFeesInput[code] ?? ''}
                        onChange={(e) => { setMemberTypeAnnualFeesInput((prev) => ({ ...prev, [code]: e.target.value })); setSettingsIsDirty(true); }}
                        className="w-full border border-slate-300 rounded px-3 py-2"
                      />
                      <span className="shrink-0 text-sm text-slate-600">円</span>
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-4 space-y-3">
                <ToggleSwitch
                  color="emerald"
                  enabled={membershipFeePublicVisibleInput}
                  onToggle={() => { setMembershipFeePublicVisibleInput((v) => !v); setSettingsIsDirty(true); }}
                  onLabel="入会申込画面に年会費を表示する"
                  offLabel="入会申込画面に年会費を表示しない"
                />
                <div>
                  <label htmlFor={`${uid}-f24`} className="block text-sm font-medium text-slate-700 mb-1">入会申込画面に添える補足</label>
                  <input
                    id={`${uid}-f24`}
                    type="text"
                    value={membershipFeeNoteInput}
                    onChange={(e) => { setMembershipFeeNoteInput(e.target.value); setSettingsIsDirty(true); }}
                    className="w-full border border-slate-300 rounded px-3 py-2"
                    placeholder="例: 年会費は入会後、事務局からのご案内にしたがってお納めください。"
                  />
                  <p className="mt-2 text-sm text-slate-600">空欄のときは既定の案内文が表示されます。</p>
                </div>
              </div>
            </div>
            <div className="mb-4">
              <label htmlFor={`${uid}-f25`} className="block text-sm font-medium text-slate-700 mb-1">年会費の納入案内</label>
              <textarea
                id={`${uid}-f25`}
                value={annualFeePaymentGuidanceInput}
                onChange={(e) => { setAnnualFeePaymentGuidanceInput(e.target.value); setSettingsIsDirty(true); }}
                rows={5}
                className="w-full border border-slate-300 rounded px-3 py-2"
                placeholder={'例:\n年会費が未納の場合は、下記口座へお振り込みください。\n振込名義は会員番号と氏名を記載してください。'}
              />
              <p className="mt-2 text-sm text-slate-600">
                会員マイページで未納会員にだけ表示する共通案内です。改行はそのまま反映されます。
              </p>
            </div>
            <div className="mb-4 border border-slate-200 rounded-lg p-4">
              <h4 className="text-sm font-semibold text-slate-800 mb-3">年会費の共通振込先</h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor={`${uid}-f26`} className="block text-sm font-medium text-slate-700 mb-1">銀行名</label>
                  <input
                    id={`${uid}-f26`}
                    type="text"
                    value={annualFeeTransferAccountInput.bankName}
                    onChange={(e) => { setAnnualFeeTransferAccountInput((prev) => ({ ...prev, bankName: e.target.value })); setSettingsIsDirty(true); }}
                    className="w-full border border-slate-300 rounded px-3 py-2"
                  />
                </div>
                <div>
                  <label htmlFor={`${uid}-f27`} className="block text-sm font-medium text-slate-700 mb-1">支店名</label>
                  <input
                    id={`${uid}-f27`}
                    type="text"
                    value={annualFeeTransferAccountInput.branchName}
                    onChange={(e) => { setAnnualFeeTransferAccountInput((prev) => ({ ...prev, branchName: e.target.value })); setSettingsIsDirty(true); }}
                    className="w-full border border-slate-300 rounded px-3 py-2"
                  />
                </div>
                <div>
                  <label htmlFor={`${uid}-f28`} className="block text-sm font-medium text-slate-700 mb-1">口座種別</label>
                  <select
                    id={`${uid}-f28`}
                    value={annualFeeTransferAccountInput.accountType}
                    onChange={(e) => { setAnnualFeeTransferAccountInput((prev) => ({ ...prev, accountType: e.target.value as '普通' | '当座' })); setSettingsIsDirty(true); }}
                    className="w-full border border-slate-300 rounded px-3 py-2"
                  >
                    <option value="普通">普通</option>
                    <option value="当座">当座</option>
                  </select>
                </div>
                <div>
                  <label htmlFor={`${uid}-f29`} className="block text-sm font-medium text-slate-700 mb-1">口座番号</label>
                  <input
                    id={`${uid}-f29`}
                    type="text"
                    value={annualFeeTransferAccountInput.accountNumber}
                    onChange={(e) => { setAnnualFeeTransferAccountInput((prev) => ({ ...prev, accountNumber: e.target.value })); setSettingsIsDirty(true); }}
                    className="w-full border border-slate-300 rounded px-3 py-2"
                  />
                </div>
                <div className="md:col-span-2">
                  <label htmlFor={`${uid}-f30`} className="block text-sm font-medium text-slate-700 mb-1">口座名義</label>
                  <input
                    id={`${uid}-f30`}
                    type="text"
                    value={annualFeeTransferAccountInput.accountName}
                    onChange={(e) => { setAnnualFeeTransferAccountInput((prev) => ({ ...prev, accountName: e.target.value })); setSettingsIsDirty(true); }}
                    className="w-full border border-slate-300 rounded px-3 py-2"
                  />
                </div>
                <div className="md:col-span-2">
                  <label htmlFor={`${uid}-f31`} className="block text-sm font-medium text-slate-700 mb-1">補足</label>
                  <textarea
                    id={`${uid}-f31`}
                    value={annualFeeTransferAccountInput.note || ''}
                    onChange={(e) => { setAnnualFeeTransferAccountInput((prev) => ({ ...prev, note: e.target.value })); setSettingsIsDirty(true); }}
                    rows={3}
                    className="w-full border border-slate-300 rounded px-3 py-2"
                    placeholder="例: 振込手数料は会員負担です。"
                  />
                </div>
              </div>
              <p className="mt-2 text-sm text-slate-600">
                `T_システム設定.ANNUAL_FEE_TRANSFER_ACCOUNT` に保存され、未納会員の納入方法表示に利用されます。
              </p>
            </div>
          </AdminSettingsSection>}

          {/* ── 帳票出力 ── */}
          {settingsSub === 'output' && <AdminSettingsSection
            id="settings-mail-assets"
            title="帳票・一括メール"
            description="名簿出力、一括メール、自動添付に使う外部リソースや閲覧権限を管理します。頻度は低めですが、誤設定の影響が大きい領域です。"
            badge="管理者向け"
          >
            {/* v373.6 (S5): 旧テンプレートライブラリ UI 撤去（外部 Google Sheets テンプレ依存型）。新名簿 Visual Designer に統合済み。 */}
            <div className="border-t border-slate-200 pt-4 space-y-4">
              <div>
                <label htmlFor={`${uid}-f32`} className="block text-sm font-medium text-slate-700 mb-1">一括メール自動添付DriveフォルダID</label>
                <input
                  id={`${uid}-f32`}
                  type="text"
                  value={bulkMailAutoAttachFolderIdInput}
                  onChange={(e) => { setBulkMailAutoAttachFolderIdInput(e.target.value); setSettingsIsDirty(true); }}
                  className="w-full border border-slate-300 rounded px-3 py-2 font-mono text-sm"
                  placeholder="DriveフォルダID（URLの /folders/〜 の部分）"
                />
                <p className="mt-1 text-xs text-slate-500">ファイル名に姓名（スペースなし）が含まれるファイルを受信者へ自動添付します。</p>
              </div>
              {adminPermissionLevel === 'MASTER' && (
                <div>
                  <label htmlFor={`${uid}-f33`} className="block text-sm font-medium text-slate-700 mb-1">メール送信ログ閲覧権限</label>
                  <select
                    id={`${uid}-f33`}
                    value={emailLogViewerRoleInput}
                    onChange={(e) => { setEmailLogViewerRoleInput(e.target.value); setSettingsIsDirty(true); }}
                    className="border border-slate-300 rounded px-3 py-2 text-sm"
                  >
                    <option value="MASTER">マスターのみ</option>
                    <option value="MASTER,ADMIN">マスター・管理者</option>
                  </select>
                  <p className="mt-1 text-xs text-slate-500">この設定はマスター権限のみ変更できます。</p>
                </div>
              )}
            </div>
          </AdminSettingsSection>}

          {/* ── 公開ポータル ── */}
          {settingsSub === 'portal' && <AdminSettingsSection
            id="settings-portal"
            title="公開ポータル"
            description="匿名利用者に見せる導線と文言をまとめて管理します。トップ表示、入会カード、完了画面の見え方をここで調整します。"
            badge="公開導線"
            defaultOpen
          >
            <div className="space-y-4">
              <div>
                <h4 className="text-sm font-semibold text-slate-800 mb-1">サイト情報</h4>
                <p className="text-sm text-slate-600 mb-3">
                  公開ポータル全体で使う外部リンクです。掲載先が変わったらここを直します（リリース不要）。
                </p>
                <div>
                  <label htmlFor={`${uid}-f34`} className="block text-sm font-medium text-slate-700 mb-1">プライバシーポリシーの掲載先 URL</label>
                  <input
                    id={`${uid}-f34`}
                    type="url"
                    value={publicPortalPrivacyPolicyUrlInput}
                    onChange={(e) => { setPublicPortalPrivacyPolicyUrlInput(e.target.value); setSettingsIsDirty(true); }}
                    className="w-full border border-slate-300 rounded px-3 py-2"
                    placeholder="例: https://sites.google.com/view/starhirakata/privacy-policy"
                  />
                  <p className="mt-1 text-xs text-slate-500">
                    フッターと研修申込画面からリンクします。
                    <strong>空にするとリンク自体を出しません</strong>（押せるのにどこへも飛ばない状態を作らないため）。
                  </p>
                </div>
              </div>
              <div>
                <h4 className="text-sm font-semibold text-slate-800 mb-1">公開ポータル メニュー表示設定</h4>
                <p className="text-sm text-slate-600 mb-3">
                  公開ポータルのトップページに表示するメニューカードを選択します。
                  OFF にしたカードは完全に非表示となり、利用者はそのページへ進めません。
                </p>
                <div className="space-y-3">
                  <label className="flex items-center gap-3 cursor-pointer w-fit">
                    <div className="relative">
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={publicPortalTrainingMenuEnabledInput}
                        onChange={(e) => { setPublicPortalTrainingMenuEnabledInput(e.target.checked); setSettingsIsDirty(true); }}
                      />
                      <div className={`w-11 h-6 rounded-full transition-colors ${publicPortalTrainingMenuEnabledInput ? 'bg-sky-600' : 'bg-slate-300'}`} />
                      <div className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${publicPortalTrainingMenuEnabledInput ? 'translate-x-5' : 'translate-x-0'}`} />
                    </div>
                    <span className="text-sm font-medium text-slate-700">
                      研修申込メニュー（「研修を申し込む」カード）を表示する
                    </span>
                  </label>
                  <label className="flex items-center gap-3 cursor-pointer w-fit">
                    <div className="relative">
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={publicPortalMembershipMenuEnabledInput}
                        onChange={(e) => { setPublicPortalMembershipMenuEnabledInput(e.target.checked); setSettingsIsDirty(true); }}
                      />
                      <div className={`w-11 h-6 rounded-full transition-colors ${publicPortalMembershipMenuEnabledInput ? 'bg-emerald-600' : 'bg-slate-300'}`} />
                      <div className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${publicPortalMembershipMenuEnabledInput ? 'translate-x-5' : 'translate-x-0'}`} />
                    </div>
                    <span className="text-sm font-medium text-slate-700">
                      入会申込メニュー（「新規入会を申し込む」カード）を表示する
                    </span>
                  </label>
                  <label className="flex items-center gap-3 cursor-pointer w-fit">
                    <div className="relative">
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={publicPortalMemberUpdateMenuEnabledInput}
                        onChange={(e) => { setPublicPortalMemberUpdateMenuEnabledInput(e.target.checked); setSettingsIsDirty(true); }}
                      />
                      <div className={`w-11 h-6 rounded-full transition-colors ${publicPortalMemberUpdateMenuEnabledInput ? 'bg-violet-600' : 'bg-slate-300'}`} />
                      <div className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${publicPortalMemberUpdateMenuEnabledInput ? 'translate-x-5' : 'translate-x-0'}`} />
                    </div>
                    <span className="text-sm font-medium text-slate-700">
                      登録情報変更メニュー（「会員登録情報を変更する」カード）を表示する
                    </span>
                  </label>
                  <label className="flex items-center gap-3 cursor-pointer w-fit">
                    <div className="relative">
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={publicPortalWithdrawalMenuEnabledInput}
                        onChange={(e) => { setPublicPortalWithdrawalMenuEnabledInput(e.target.checked); setSettingsIsDirty(true); }}
                      />
                      <div className={`w-11 h-6 rounded-full transition-colors ${publicPortalWithdrawalMenuEnabledInput ? 'bg-amber-600' : 'bg-slate-300'}`} />
                      <div className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${publicPortalWithdrawalMenuEnabledInput ? 'translate-x-5' : 'translate-x-0'}`} />
                    </div>
                    <span className="text-sm font-medium text-slate-700">
                      退会申込メニュー（「退会を申し込む」カード）を表示する
                    </span>
                  </label>
                </div>
                {(!publicPortalTrainingMenuEnabledInput || !publicPortalMembershipMenuEnabledInput || !publicPortalMemberUpdateMenuEnabledInput || !publicPortalWithdrawalMenuEnabledInput) && (
                  <p className="mt-2 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                    {[
                      !publicPortalTrainingMenuEnabledInput && '研修申込',
                      !publicPortalMembershipMenuEnabledInput && '入会申込',
                      !publicPortalMemberUpdateMenuEnabledInput && '登録情報変更',
                      !publicPortalWithdrawalMenuEnabledInput && '退会申込',
                    ].filter(Boolean).join('・') + ' メニューが OFF です。該当カードは公開ポータルに表示されません。'}
                  </p>
                )}
              </div>
              <div className="border border-slate-200 rounded-lg p-4 space-y-4">
                <div>
                  <h5 className="text-sm font-semibold text-slate-800 mb-1">公開ポータル文言設定</h5>
                  <p className="text-sm text-slate-600">
                    トップの案内文と入会申込カードの見出し・説明文・ボタン文言を変更できます。不要な補助文言は非表示にできます。
                  </p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={publicPortalHeroBadgeEnabledInput}
                      onChange={(e) => { setPublicPortalHeroBadgeEnabledInput(e.target.checked); setSettingsIsDirty(true); }}
                      className="accent-primary-600"
                    />
                    <span className="text-sm text-slate-700">トップ補助ラベルを表示する</span>
                  </label>
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={publicPortalHeroDescriptionEnabledInput}
                      onChange={(e) => { setPublicPortalHeroDescriptionEnabledInput(e.target.checked); setSettingsIsDirty(true); }}
                      className="accent-primary-600"
                    />
                    <span className="text-sm text-slate-700">トップ説明文を表示する</span>
                  </label>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor={`${uid}-f35`} className="block text-sm font-medium text-slate-700 mb-1">トップ補助ラベル<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                    <input
                      id={`${uid}-f35`}
                      type="text"
                      value={publicPortalHeroBadgeLabelInput}
                      aria-invalid={systemSettingsLoaded && !publicPortalHeroBadgeLabelInput.trim()}
                      onChange={(e) => { setPublicPortalHeroBadgeLabelInput(e.target.value); setSettingsIsDirty(true); }}
                      className="w-full border border-slate-300 rounded px-3 py-2"
                      placeholder="例: お申込みポータル"
                    />
                    {systemSettingsLoaded && !publicPortalHeroBadgeLabelInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。表示しない場合は、文言を残したまま「表示する」のチェックを外してください。</p>}
                  </div>
                  <div>
                    <label htmlFor={`${uid}-f36`} className="block text-sm font-medium text-slate-700 mb-1">トップ見出し<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                    <input
                      id={`${uid}-f36`}
                      type="text"
                      value={publicPortalHeroTitleInput}
                      aria-invalid={systemSettingsLoaded && !publicPortalHeroTitleInput.trim()}
                      onChange={(e) => { setPublicPortalHeroTitleInput(e.target.value); setSettingsIsDirty(true); }}
                      className="w-full border border-slate-300 rounded px-3 py-2"
                      placeholder="例: 研修申込・申込取消・新規入会申込を受け付けています"
                    />
                    {systemSettingsLoaded && !publicPortalHeroTitleInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。</p>}
                  </div>
                </div>
                <div>
                  <label htmlFor={`${uid}-f37`} className="block text-sm font-medium text-slate-700 mb-1">トップ説明文<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                  <textarea
                    id={`${uid}-f37`}
                    value={publicPortalHeroDescriptionInput}
                    aria-invalid={systemSettingsLoaded && !publicPortalHeroDescriptionInput.trim()}
                    onChange={(e) => { setPublicPortalHeroDescriptionInput(e.target.value); setSettingsIsDirty(true); }}
                    rows={3}
                    className="w-full border border-slate-300 rounded px-3 py-2"
                    placeholder="例: ご希望の手続きを選択し、そのまま申込画面へ進んでください。"
                  />
                  {systemSettingsLoaded && !publicPortalHeroDescriptionInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。表示しない場合は、文言を残したまま「表示する」のチェックを外してください。</p>}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={publicPortalMembershipBadgeEnabledInput}
                      onChange={(e) => { setPublicPortalMembershipBadgeEnabledInput(e.target.checked); setSettingsIsDirty(true); }}
                      className="accent-primary-600"
                    />
                    <span className="text-sm text-slate-700">入会カードの補助ラベルを表示する</span>
                  </label>
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={publicPortalMembershipTitleEnabledInput}
                      onChange={(e) => { setPublicPortalMembershipTitleEnabledInput(e.target.checked); setSettingsIsDirty(true); }}
                      className="accent-primary-600"
                    />
                    <span className="text-sm text-slate-700">入会カードの見出しを表示する</span>
                  </label>
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={publicPortalMembershipDescriptionEnabledInput}
                      onChange={(e) => { setPublicPortalMembershipDescriptionEnabledInput(e.target.checked); setSettingsIsDirty(true); }}
                      className="accent-primary-600"
                    />
                    <span className="text-sm text-slate-700">入会カードの説明文を表示する</span>
                  </label>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor={`${uid}-f38`} className="block text-sm font-medium text-slate-700 mb-1">入会カードの補助ラベル<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                    <input
                      id={`${uid}-f38`}
                      type="text"
                      value={publicPortalMembershipBadgeLabelInput}
                      aria-invalid={systemSettingsLoaded && !publicPortalMembershipBadgeLabelInput.trim()}
                      onChange={(e) => { setPublicPortalMembershipBadgeLabelInput(e.target.value); setSettingsIsDirty(true); }}
                      className="w-full border border-slate-300 rounded px-3 py-2"
                      placeholder="例: 入会申込"
                    />
                    {systemSettingsLoaded && !publicPortalMembershipBadgeLabelInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。表示しない場合は、文言を残したまま「表示する」のチェックを外してください。</p>}
                  </div>
                  <div>
                    <label htmlFor={`${uid}-f39`} className="block text-sm font-medium text-slate-700 mb-1">入会カードの見出し<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                    <input
                      id={`${uid}-f39`}
                      type="text"
                      value={publicPortalMembershipTitleInput}
                      aria-invalid={systemSettingsLoaded && !publicPortalMembershipTitleInput.trim()}
                      onChange={(e) => { setPublicPortalMembershipTitleInput(e.target.value); setSettingsIsDirty(true); }}
                      className="w-full border border-slate-300 rounded px-3 py-2"
                      placeholder="例: 新規入会を申し込む"
                    />
                    {systemSettingsLoaded && !publicPortalMembershipTitleInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。表示しない場合は、文言を残したまま「表示する」のチェックを外してください。</p>}
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor={`${uid}-f40`} className="block text-sm font-medium text-slate-700 mb-1">入会カードの説明文<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                    <textarea
                      id={`${uid}-f40`}
                      value={publicPortalMembershipDescriptionInput}
                      aria-invalid={systemSettingsLoaded && !publicPortalMembershipDescriptionInput.trim()}
                      onChange={(e) => { setPublicPortalMembershipDescriptionInput(e.target.value); setSettingsIsDirty(true); }}
                      rows={3}
                      className="w-full border border-slate-300 rounded px-3 py-2"
                      placeholder="例: 個人会員・事業所会員・賛助会員の入会申込を受け付けています。"
                    />
                    {systemSettingsLoaded && !publicPortalMembershipDescriptionInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。表示しない場合は、文言を残したまま「表示する」のチェックを外してください。</p>}
                  </div>
                  <div>
                    <label htmlFor={`${uid}-f41`} className="block text-sm font-medium text-slate-700 mb-1">入会カードのボタン文言<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                    <input
                      id={`${uid}-f41`}
                      type="text"
                      value={publicPortalMembershipCtaLabelInput}
                      aria-invalid={systemSettingsLoaded && !publicPortalMembershipCtaLabelInput.trim()}
                      onChange={(e) => { setPublicPortalMembershipCtaLabelInput(e.target.value); setSettingsIsDirty(true); }}
                      className="w-full border border-slate-300 rounded px-3 py-2"
                      placeholder="例: 入会申込へ進む"
                    />
                    {systemSettingsLoaded && !publicPortalMembershipCtaLabelInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。</p>}
                  </div>
                </div>

                {/* 研修カード文言設定 */}
                <div className="border-t border-slate-200 pt-4">
                  <h6 className="text-sm font-semibold text-slate-700 mb-3 flex items-center gap-2">
                    <span className="inline-flex rounded-full bg-sky-600 px-2 py-0.5 text-xs font-semibold text-white">研修</span>
                    研修カードの文言
                  </h6>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-3">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={publicPortalTrainingBadgeEnabledInput} onChange={(e) => { setPublicPortalTrainingBadgeEnabledInput(e.target.checked); setSettingsIsDirty(true); }} className="accent-primary-600" />
                      <span className="text-sm text-slate-700">補助ラベルを表示する</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={publicPortalTrainingTitleEnabledInput} onChange={(e) => { setPublicPortalTrainingTitleEnabledInput(e.target.checked); setSettingsIsDirty(true); }} className="accent-primary-600" />
                      <span className="text-sm text-slate-700">見出しを表示する</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={publicPortalTrainingDescriptionEnabledInput} onChange={(e) => { setPublicPortalTrainingDescriptionEnabledInput(e.target.checked); setSettingsIsDirty(true); }} className="accent-primary-600" />
                      <span className="text-sm text-slate-700">説明文を表示する</span>
                    </label>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor={`${uid}-f42`} className="block text-sm font-medium text-slate-700 mb-1">補助ラベル<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                      <input id={`${uid}-f42`} type="text" value={publicPortalTrainingBadgeLabelInput} aria-invalid={systemSettingsLoaded && !publicPortalTrainingBadgeLabelInput.trim()} onChange={(e) => { setPublicPortalTrainingBadgeLabelInput(e.target.value); setSettingsIsDirty(true); }} className="w-full border border-slate-300 rounded px-3 py-2" placeholder="例: 研修申込" />
                      {systemSettingsLoaded && !publicPortalTrainingBadgeLabelInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。表示しない場合は、文言を残したまま「表示する」のチェックを外してください。</p>}
                    </div>
                    <div>
                      <label htmlFor={`${uid}-f43`} className="block text-sm font-medium text-slate-700 mb-1">見出し<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                      <input id={`${uid}-f43`} type="text" value={publicPortalTrainingTitleInput} aria-invalid={systemSettingsLoaded && !publicPortalTrainingTitleInput.trim()} onChange={(e) => { setPublicPortalTrainingTitleInput(e.target.value); setSettingsIsDirty(true); }} className="w-full border border-slate-300 rounded px-3 py-2" placeholder="例: 研修を申し込む" />
                      {systemSettingsLoaded && !publicPortalTrainingTitleInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。表示しない場合は、文言を残したまま「表示する」のチェックを外してください。</p>}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-3">
                    <div>
                      <label htmlFor={`${uid}-f44`} className="block text-sm font-medium text-slate-700 mb-1">説明文<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                      <textarea id={`${uid}-f44`} value={publicPortalTrainingDescriptionInput} aria-invalid={systemSettingsLoaded && !publicPortalTrainingDescriptionInput.trim()} onChange={(e) => { setPublicPortalTrainingDescriptionInput(e.target.value); setSettingsIsDirty(true); }} rows={3} className="w-full border border-slate-300 rounded px-3 py-2" placeholder="例: 受付中の研修一覧を確認し、そのまま申込できます。" />
                      {systemSettingsLoaded && !publicPortalTrainingDescriptionInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。表示しない場合は、文言を残したまま「表示する」のチェックを外してください。</p>}
                    </div>
                    <div>
                      <label htmlFor={`${uid}-f45`} className="block text-sm font-medium text-slate-700 mb-1">ボタン文言<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                      <input id={`${uid}-f45`} type="text" value={publicPortalTrainingCtaLabelInput} aria-invalid={systemSettingsLoaded && !publicPortalTrainingCtaLabelInput.trim()} onChange={(e) => { setPublicPortalTrainingCtaLabelInput(e.target.value); setSettingsIsDirty(true); }} className="w-full border border-slate-300 rounded px-3 py-2" placeholder="例: 進む" />
                      {systemSettingsLoaded && !publicPortalTrainingCtaLabelInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。</p>}
                    </div>
                  </div>
                </div>

                {/* 登録情報変更カード文言設定 */}
                <div className="border-t border-slate-200 pt-4">
                  <h6 className="text-sm font-semibold text-slate-700 mb-3 flex items-center gap-2">
                    <span className="inline-flex rounded-full bg-violet-600 px-2 py-0.5 text-xs font-semibold text-white">登録情報変更</span>
                    登録情報変更カードの文言
                  </h6>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-3">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={publicPortalMemberUpdateBadgeEnabledInput} onChange={(e) => { setPublicPortalMemberUpdateBadgeEnabledInput(e.target.checked); setSettingsIsDirty(true); }} className="accent-primary-600" />
                      <span className="text-sm text-slate-700">補助ラベルを表示する</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={publicPortalMemberUpdateTitleEnabledInput} onChange={(e) => { setPublicPortalMemberUpdateTitleEnabledInput(e.target.checked); setSettingsIsDirty(true); }} className="accent-primary-600" />
                      <span className="text-sm text-slate-700">見出しを表示する</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={publicPortalMemberUpdateDescriptionEnabledInput} onChange={(e) => { setPublicPortalMemberUpdateDescriptionEnabledInput(e.target.checked); setSettingsIsDirty(true); }} className="accent-primary-600" />
                      <span className="text-sm text-slate-700">説明文を表示する</span>
                    </label>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor={`${uid}-f46`} className="block text-sm font-medium text-slate-700 mb-1">補助ラベル<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                      <input id={`${uid}-f46`} type="text" value={publicPortalMemberUpdateBadgeLabelInput} aria-invalid={systemSettingsLoaded && !publicPortalMemberUpdateBadgeLabelInput.trim()} onChange={(e) => { setPublicPortalMemberUpdateBadgeLabelInput(e.target.value); setSettingsIsDirty(true); }} className="w-full border border-slate-300 rounded px-3 py-2" placeholder="例: 登録情報変更" />
                      {systemSettingsLoaded && !publicPortalMemberUpdateBadgeLabelInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。表示しない場合は、文言を残したまま「表示する」のチェックを外してください。</p>}
                    </div>
                    <div>
                      <label htmlFor={`${uid}-f47`} className="block text-sm font-medium text-slate-700 mb-1">見出し<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                      <input id={`${uid}-f47`} type="text" value={publicPortalMemberUpdateTitleInput} aria-invalid={systemSettingsLoaded && !publicPortalMemberUpdateTitleInput.trim()} onChange={(e) => { setPublicPortalMemberUpdateTitleInput(e.target.value); setSettingsIsDirty(true); }} className="w-full border border-slate-300 rounded px-3 py-2" placeholder="例: 会員登録情報を変更する" />
                      {systemSettingsLoaded && !publicPortalMemberUpdateTitleInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。表示しない場合は、文言を残したまま「表示する」のチェックを外してください。</p>}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-3">
                    <div>
                      <label htmlFor={`${uid}-f48`} className="block text-sm font-medium text-slate-700 mb-1">説明文<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                      <textarea id={`${uid}-f48`} value={publicPortalMemberUpdateDescriptionInput} aria-invalid={systemSettingsLoaded && !publicPortalMemberUpdateDescriptionInput.trim()} onChange={(e) => { setPublicPortalMemberUpdateDescriptionInput(e.target.value); setSettingsIsDirty(true); }} rows={3} className="w-full border border-slate-300 rounded px-3 py-2" placeholder="例: 住所・電話番号・メールアドレスなど、ご登録情報の変更を申し込めます。" />
                      {systemSettingsLoaded && !publicPortalMemberUpdateDescriptionInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。表示しない場合は、文言を残したまま「表示する」のチェックを外してください。</p>}
                    </div>
                    <div>
                      <label htmlFor={`${uid}-f49`} className="block text-sm font-medium text-slate-700 mb-1">ボタン文言<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                      <input id={`${uid}-f49`} type="text" value={publicPortalMemberUpdateCtaLabelInput} aria-invalid={systemSettingsLoaded && !publicPortalMemberUpdateCtaLabelInput.trim()} onChange={(e) => { setPublicPortalMemberUpdateCtaLabelInput(e.target.value); setSettingsIsDirty(true); }} className="w-full border border-slate-300 rounded px-3 py-2" placeholder="例: 変更手続きへ進む" />
                      {systemSettingsLoaded && !publicPortalMemberUpdateCtaLabelInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。</p>}
                    </div>
                  </div>
                </div>

                {/* 退会カード文言設定 */}
                <div className="border-t border-slate-200 pt-4">
                  <h6 className="text-sm font-semibold text-slate-700 mb-3 flex items-center gap-2">
                    <span className="inline-flex rounded-full bg-amber-600 px-2 py-0.5 text-xs font-semibold text-white">退会</span>
                    退会カードの文言
                  </h6>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-3">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={publicPortalWithdrawalBadgeEnabledInput} onChange={(e) => { setPublicPortalWithdrawalBadgeEnabledInput(e.target.checked); setSettingsIsDirty(true); }} className="accent-primary-600" />
                      <span className="text-sm text-slate-700">補助ラベルを表示する</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={publicPortalWithdrawalTitleEnabledInput} onChange={(e) => { setPublicPortalWithdrawalTitleEnabledInput(e.target.checked); setSettingsIsDirty(true); }} className="accent-primary-600" />
                      <span className="text-sm text-slate-700">見出しを表示する</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={publicPortalWithdrawalDescriptionEnabledInput} onChange={(e) => { setPublicPortalWithdrawalDescriptionEnabledInput(e.target.checked); setSettingsIsDirty(true); }} className="accent-primary-600" />
                      <span className="text-sm text-slate-700">説明文を表示する</span>
                    </label>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor={`${uid}-f50`} className="block text-sm font-medium text-slate-700 mb-1">補助ラベル<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                      <input id={`${uid}-f50`} type="text" value={publicPortalWithdrawalBadgeLabelInput} aria-invalid={systemSettingsLoaded && !publicPortalWithdrawalBadgeLabelInput.trim()} onChange={(e) => { setPublicPortalWithdrawalBadgeLabelInput(e.target.value); setSettingsIsDirty(true); }} className="w-full border border-slate-300 rounded px-3 py-2" placeholder="例: 退会" />
                      {systemSettingsLoaded && !publicPortalWithdrawalBadgeLabelInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。表示しない場合は、文言を残したまま「表示する」のチェックを外してください。</p>}
                    </div>
                    <div>
                      <label htmlFor={`${uid}-f51`} className="block text-sm font-medium text-slate-700 mb-1">見出し<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                      <input id={`${uid}-f51`} type="text" value={publicPortalWithdrawalTitleInput} aria-invalid={systemSettingsLoaded && !publicPortalWithdrawalTitleInput.trim()} onChange={(e) => { setPublicPortalWithdrawalTitleInput(e.target.value); setSettingsIsDirty(true); }} className="w-full border border-slate-300 rounded px-3 py-2" placeholder="例: 退会を申し込む" />
                      {systemSettingsLoaded && !publicPortalWithdrawalTitleInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。表示しない場合は、文言を残したまま「表示する」のチェックを外してください。</p>}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-3">
                    <div>
                      <label htmlFor={`${uid}-f52`} className="block text-sm font-medium text-slate-700 mb-1">説明文<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                      <textarea id={`${uid}-f52`} value={publicPortalWithdrawalDescriptionInput} aria-invalid={systemSettingsLoaded && !publicPortalWithdrawalDescriptionInput.trim()} onChange={(e) => { setPublicPortalWithdrawalDescriptionInput(e.target.value); setSettingsIsDirty(true); }} rows={3} className="w-full border border-slate-300 rounded px-3 py-2" placeholder="例: 退会申請を行います。年度末退会または即時退会を選択できます。" />
                      {systemSettingsLoaded && !publicPortalWithdrawalDescriptionInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。表示しない場合は、文言を残したまま「表示する」のチェックを外してください。</p>}
                    </div>
                    <div>
                      <label htmlFor={`${uid}-f53`} className="block text-sm font-medium text-slate-700 mb-1">ボタン文言<span className="ml-1 text-xs font-normal text-red-700">（必須）</span></label>
                      <input id={`${uid}-f53`} type="text" value={publicPortalWithdrawalCtaLabelInput} aria-invalid={systemSettingsLoaded && !publicPortalWithdrawalCtaLabelInput.trim()} onChange={(e) => { setPublicPortalWithdrawalCtaLabelInput(e.target.value); setSettingsIsDirty(true); }} className="w-full border border-slate-300 rounded px-3 py-2" placeholder="例: 退会手続きへ進む" />
                      {systemSettingsLoaded && !publicPortalWithdrawalCtaLabelInput.trim() && <p className="mt-1 text-xs text-red-700">空欄にできません。</p>}
                    </div>
                  </div>
                  <div className="mt-5 border-t border-slate-200 pt-5">
                    <h6 className="text-sm font-semibold text-slate-800">退会確認欄の表示内容</h6>
                    <p className="mt-1 text-xs leading-5 text-slate-600">退会方式の選択結果に応じて、会員に表示する5項目の表示・項目名・説明文を設定します。</p>
                    <div className="mt-3 space-y-3">
                      {withdrawalConfirmationItemsInput.map((item) => (
                        <div key={item.id} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                            <input
                              type="checkbox"
                              checked={item.enabled}
                              onChange={(e) => {
                                setWithdrawalConfirmationItemsInput((items) => items.map((current) => current.id === item.id ? { ...current, enabled: e.target.checked } : current));
                                setSettingsIsDirty(true);
                              }}
                              className="h-4 w-4 accent-primary-600"
                            />
                            この項目を表示する
                          </label>
                          <div className="mt-3 grid gap-3 sm:grid-cols-3">
                            <label className="block text-sm text-slate-700">
                              <span className="mb-1 block">項目名</span>
                              <input type="text" value={item.label} maxLength={80} onChange={(e) => { setWithdrawalConfirmationItemsInput((items) => items.map((current) => current.id === item.id ? { ...current, label: e.target.value } : current)); setSettingsIsDirty(true); }} className="w-full rounded border border-slate-300 px-3 py-2" />
                            </label>
                            <label className="block text-sm text-slate-700">
                              <span className="mb-1 block">年度末退会時の説明</span>
                              <input type="text" value={item.fiscalYearEndText} maxLength={300} onChange={(e) => { setWithdrawalConfirmationItemsInput((items) => items.map((current) => current.id === item.id ? { ...current, fiscalYearEndText: e.target.value } : current)); setSettingsIsDirty(true); }} className="w-full rounded border border-slate-300 px-3 py-2" />
                            </label>
                            <label className="block text-sm text-slate-700">
                              <span className="mb-1 block">即時退会時の説明</span>
                              <input type="text" value={item.immediateText} maxLength={300} onChange={(e) => { setWithdrawalConfirmationItemsInput((items) => items.map((current) => current.id === item.id ? { ...current, immediateText: e.target.value } : current)); setSettingsIsDirty(true); }} className="w-full rounded border border-slate-300 px-3 py-2" />
                            </label>
                          </div>
                        </div>
                      ))}
                    </div>
                    <p className="mt-3 text-xs leading-5 text-slate-500">5項目は固定です。任意項目の追加・削除は、手続きに必要な説明との整合を確認してからの今後の検討事項とします。</p>
                  </div>
                </div>
              </div>
            </div>

          </AdminSettingsSection>}

          {settingsSub === 'email' && <AdminSettingsSection
            id="settings-mail-delivery"
            title="メール配信"
            description="メールを送る状態はここで一つだけ選びます。個別のメールを送るかどうかや文面は、下の通知カードで設定します。"
            badge="配信状態"
            defaultOpen
          >
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {MAIL_DELIVERY_OPTIONS.map((option) => (
                  <label key={option.value} className={`flex min-h-[88px] cursor-pointer items-start gap-2 rounded-xl border-2 p-3 transition-colors ${mailDeliveryStateInput === option.value ? 'border-primary-500 bg-primary-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
                    <input type="radio" name="mailDeliveryState" value={option.value} checked={mailDeliveryStateInput === option.value}
                      onChange={() => { setMailDeliveryStateInput(option.value); setSettingsIsDirty(true); }} className="mt-1" />
                    <span>
                      <span className="block text-sm font-semibold text-slate-800">{option.label}</span>
                      <span className="mt-1 block text-xs leading-5 text-slate-600">{option.description}</span>
                    </span>
                  </label>
                ))}
              </div>
              {mailDeliveryStateInput === 'STOPPED' && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">現在、すべての自動メールは停止しています。</p>}
              {mailDeliveryStateInput === 'REDIRECT' && (
                <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-4 space-y-2">
                  <label htmlFor={`${uid}-redirect-allowlist`} className="block text-sm font-semibold text-slate-800">テスト集約先</label>
                  <p id={`${uid}-redirect-allowlist-hint`} className="text-xs leading-5 text-slate-600">指定した宛先だけへ集約して送信します。複数指定する場合はカンマで区切ります。</p>
                  <input id={`${uid}-redirect-allowlist`} aria-describedby={`${uid}-redirect-allowlist-hint`} type="text" value={mailRedirectAllowlistInput}
                    onChange={(e) => { setMailRedirectAllowlistInput(e.target.value); setSettingsIsDirty(true); }}
                    className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm"
                    placeholder="例: test@example.com" />
                  {!mailRedirectAllowlistInput.trim() && <p className="text-xs font-medium text-red-700">テスト集約先が未入力です。保存前に入力してください。</p>}
                </div>
              )}
            </div>
          </AdminSettingsSection>}

          {settingsSub === 'chat' && <AdminSettingsSection
            id="settings-chat-membership"
            title="Google Chat 通知"
            description="会員手続きの受付・処理完了・要確認通知を管理します。Webhook接続は既に秘密設定で管理されており、この画面では編集しません。"
            badge="会員手続き"
            defaultOpen
          >
            <div className="space-y-4">
              <div className="rounded-xl border-2 border-violet-200 bg-violet-50 p-4">
                <ToggleSwitch color="violet" enabled={chatMembershipNotificationEnabledInput}
                  onToggle={() => { setChatMembershipNotificationEnabledInput(v => !v); setSettingsIsDirty(true); }}
                  onLabel="Google Chat 通知を送信する（有効）"
                  offLabel="Google Chat 通知を停止中（無効）" />
                <p className="mt-2 text-xs leading-5 text-slate-600">受付通知と処理完了通知は、同じ申請IDのスレッドにまとめます。</p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <ToggleSwitch color="violet" enabled={chatMembershipRequestEnabledInput}
                  onToggle={() => { setChatMembershipRequestEnabledInput(v => !v); setSettingsIsDirty(true); }}
                  onLabel="受付通知（有効）" offLabel="受付通知（無効）" />
                <ToggleSwitch color="violet" enabled={chatMembershipFinalEnabledInput}
                  onToggle={() => { setChatMembershipFinalEnabledInput(v => !v); setSettingsIsDirty(true); }}
                  onLabel="処理完了通知（有効）" offLabel="処理完了通知（無効）" />
                <ToggleSwitch color="violet" enabled={chatMembershipAnomalyEnabledInput}
                  onToggle={() => { setChatMembershipAnomalyEnabledInput(v => !v); setSettingsIsDirty(true); }}
                  onLabel="要確認通知（有効）" offLabel="要確認通知（無効）" />
              </div>
              <p className="text-xs leading-5 text-slate-600">差し込みタグ: <code>{'{{通知種別}}'}</code> <code>{'{{手続種別}}'}</code> <code>{'{{会員種別}}'}</code> <code>{'{{会員名}}'}</code> <code>{'{{会員ID}}'}</code> <code>{'{{申請ID}}'}</code> <code>{'{{日時}}'}</code> <code>{'{{変更内容}}'}</code> <code>{'{{異常内容}}'}</code></p>
              <label className="block text-sm font-medium text-slate-700">受付通知の本文
                <textarea value={chatMembershipRequestBodyInput}
                  onChange={(e) => { setChatMembershipRequestBodyInput(e.target.value); setSettingsIsDirty(true); }}
                  rows={5} className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm" />
              </label>
              <label className="block text-sm font-medium text-slate-700">処理完了通知の本文
                <textarea value={chatMembershipFinalBodyInput}
                  onChange={(e) => { setChatMembershipFinalBodyInput(e.target.value); setSettingsIsDirty(true); }}
                  rows={5} className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm" />
              </label>
              <label className="block text-sm font-medium text-slate-700">要確認通知の本文
                <textarea value={chatMembershipAnomalyBodyInput}
                  onChange={(e) => { setChatMembershipAnomalyBodyInput(e.target.value); setSettingsIsDirty(true); }}
                  rows={5} className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm" />
              </label>
            </div>
          </AdminSettingsSection>}

          {/* ── メール通知 ── */}
          {settingsSub === 'email' && <AdminSettingsSection
            id="settings-all-email"
            title="メール通知の内容"
            description="会員手続き、入会・登録、研修・認証など、個別の自動メールを設定します。"
            badge="メール設定"
            defaultOpen
          >
            {/* EmailCard / ToggleSwitch / MasterOffBanner / MergeTags は
                EmailSettingsCard.tsx に定義。差し込みタグはカード内の挿入ボタンが
                メール種別から引く。App 内 IIFE での定義は
                毎レンダーで新型が生成されフォーカスが失われるため禁止。 */}
            <div className="space-y-6">
                {/* ─── 系統の選択 ─── */}
                <div className="space-y-2">
                  <p className="text-sm text-slate-600">
                    設定したい系統を選びます。選んだ系統のカードだけを表示します。
                    <span className="text-slate-500">系統を切り替えても入力中の内容は保持され、保存は下の「一括保存」でまとめて行います。</span>
                  </p>
                  <MailCategoryPicker
                    value={emailCategoryTab}
                    onChange={setEmailCategoryTab}
                    counts={{
                      ENROLLMENT: [[indSuppEmailEnabledInput, bizRepEmailEnabledInput, bizStaffEmailEnabledInput].filter(Boolean).length, 3],
                      STAFF: [[staffAddStaffEmailEnabledInput, staffAddRepEmailEnabledInput].filter(Boolean).length, 2],
                      WORKFLOW: [[applicationReceiptEnabledInput, approvalNotificationEnabledInput, rejectionNotificationEnabledInput].filter(Boolean).length, 3],
                      TRAINING: [[trainingApplyReceiptEnabledInput, trainingReminderEnabledInput].filter(Boolean).length, 2],
                      MEMBER_PROCEDURE: [[memberUpdateConfirmEnabledInput, withdrawalConfirmEnabledInput, contactEmailChangedEnabledInput].filter(Boolean).length, 3],
                      SECURITY: [[authOtpEnabledInput, passwordResetEnabledInput, loginIdChangedEnabledInput].filter(Boolean).length, 3],
                    }}
                  />
                </div>

                {/* ─── 送信元アドレス（共通） ─── */}
                <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
                  <div className="flex items-center justify-between">
                  <p id={`${uid}-notice-from-label`} className="text-xs font-semibold text-slate-500 tracking-wide">自動通知の送信元アドレス（共通）</p>
                    <button type="button" onClick={() => { void loadCredentialEmailAliases(); }}
                      disabled={credentialEmailAliasLoading}
                      className="px-2 py-1 text-xs rounded border border-slate-300 text-slate-500 hover:bg-slate-50 disabled:opacity-50">
                      {credentialEmailAliasLoading ? '読込中...' : '更新'}
                    </button>
                  </div>
                  <p className="text-xs text-slate-500">受付・承認・却下・入会完了・本人確認コードなどの自動通知に共通で使います。Gmail の「送信元アドレス（Send mail as）」に登録済みのアドレスから選べます。一括メールは送信画面で個別に選択します。</p>
                  <select aria-labelledby={`${uid}-notice-from-label`} value={credentialEmailFromInput}
                    onChange={(e) => { setCredentialEmailFromInput(e.target.value); setSettingsIsDirty(true); }}
                    className="w-full border border-slate-300 rounded px-3 py-2 text-sm bg-white"
                    disabled={credentialEmailAliasLoading && credentialEmailFromOptions.length === 0}>
                    {credentialEmailFromOptions.length > 0
                      ? credentialEmailFromOptions.map(a => <option key={a} value={a}>{a}</option>)
                      : <option value="">{credentialEmailAliasLoading ? '取得中...' : '利用可能なアドレスがありません'}</option>}
                  </select>
                  {credentialEmailAliasWarning && (
                    <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">{credentialEmailAliasWarning}</p>
                  )}
                </div>


                {(emailCategoryTab === 'ENROLLMENT' || emailCategoryTab === 'STAFF') && (
                <div className="space-y-4">
                {/* ─── 入会・登録情報メールの共通スイッチ ─── */}
                <div className="rounded-xl border-2 border-slate-300 bg-white p-4 space-y-3">
                  <p className="text-xs font-semibold text-slate-500 tracking-wide">入会・登録情報メールの共通スイッチ</p>
                  <p className="text-xs text-slate-500">無効にすると、下の入会完了・事業所登録・職員追加メールが停止されます。受付・承認・却下などの変更申請通知は、それぞれのカードで設定します。すべての自動メールを止める場合は、上部の「メール配信」で「停止」を選びます。</p>
                  <ToggleSwitch color="emerald"
                    enabled={credentialEmailEnabledInput}
                    onToggle={() => { setCredentialEmailEnabledInput(v => !v); setSettingsIsDirty(true); }}
                    onLabel="入会・登録メールを送信する（有効）"
                    offLabel="入会・登録情報メール停止中（無効）— 準備が整ったら有効へ戻してください" />
                  {!credentialEmailEnabledInput && (
                    <p className="text-xs text-red-600">現在は無効です。このグループの入会・登録情報メールは送信されません。</p>
                  )}
                </div>

                <MasterOffBanner masterEnabled={credentialEmailEnabledInput} />
                </div>
                )}


                {/* ─── 入会申し込み時のメール ─── */}
                {emailCategoryTab === 'ENROLLMENT' && (
                <div className="space-y-3">
                  <MailGroupHeader category="ENROLLMENT" title="入会申し込み時のメール" count={3} />

                  {/* 個人・賛助会員 */}
                  <EmailCard category="ENROLLMENT" templateCategory="CREDENTIAL" badge="個人・賛助会員" title="個人会員・賛助会員向け"
                    enabled={indSuppEmailEnabledInput}
                    onToggle={() => { setIndSuppEmailEnabledInput(v => !v); setSettingsIsDirty(true); }}
                    subject={credentialEmailSubjectInput}
                    onSubjectChange={v => { setCredentialEmailSubjectInput(v); setSettingsIsDirty(true); }}
                    body={credentialEmailBodyInput}
                    onBodyChange={v => { setCredentialEmailBodyInput(v); setSettingsIsDirty(true); }}
                    extra={
                      <MailTemplateManager
                        api={api}
                        category="CREDENTIAL"
                        subject={credentialEmailSubjectInput}
                        body={credentialEmailBodyInput}
                        onLoad={(s, b) => { setCredentialEmailSubjectInput(s); setCredentialEmailBodyInput(b); setSettingsIsDirty(true); }}
                      />
                    } />

                  {/* 事業所 代表者 */}
                  {/* v376.66: 事業所メールも 会員種別 / 年会費 の差し込みに対応 */}
                  <EmailCard category="ENROLLMENT" templateCategory="BIZ_REP" badge="事業所・代表者" title="事業所会員 代表者向け"
                    enabled={bizRepEmailEnabledInput}
                    onToggle={() => { setBizRepEmailEnabledInput(v => !v); setSettingsIsDirty(true); }}
                    subject={bizRepEmailSubjectInput}
                    onSubjectChange={v => { setBizRepEmailSubjectInput(v); setSettingsIsDirty(true); }}
                    body={bizRepEmailBodyInput}
                    onBodyChange={v => { setBizRepEmailBodyInput(v); setSettingsIsDirty(true); }}
                    extra={
                      <MailTemplateManager api={api} category="BIZ_REP"
                        subject={bizRepEmailSubjectInput} body={bizRepEmailBodyInput}
                        onLoad={(s, b) => { setBizRepEmailSubjectInput(s); setBizRepEmailBodyInput(b); setSettingsIsDirty(true); }} />
                    } />
                  <EmailCard category="ENROLLMENT" templateCategory="BIZ_STAFF" badge="事業所・メンバー" title="事業所会員 メンバー（代表者以外）向け"
                    enabled={bizStaffEmailEnabledInput}
                    onToggle={() => { setBizStaffEmailEnabledInput(v => !v); setSettingsIsDirty(true); }}
                    subject={bizStaffEmailSubjectInput}
                    onSubjectChange={v => { setBizStaffEmailSubjectInput(v); setSettingsIsDirty(true); }}
                    body={bizStaffEmailBodyInput}
                    onBodyChange={v => { setBizStaffEmailBodyInput(v); setSettingsIsDirty(true); }}
                    extra={
                      <MailTemplateManager api={api} category="BIZ_STAFF"
                        subject={bizStaffEmailSubjectInput} body={bizStaffEmailBodyInput}
                        onLoad={(s, b) => { setBizStaffEmailSubjectInput(s); setBizStaffEmailBodyInput(b); setSettingsIsDirty(true); }} />
                    } />
                </div>
                )}

                {/* ─── 職員追加承認時のメール ─── */}
                {emailCategoryTab === 'STAFF' && (
                <div className="space-y-3">
                  <MailGroupHeader category="STAFF" title="職員追加申請 承認時のメール" count={2} />
                  <EmailCard category="STAFF" templateCategory="STAFF_ADD_STAFF" badge="追加職員" title="追加された職員へのメール"
                    enabled={staffAddStaffEmailEnabledInput}
                    onToggle={() => { setStaffAddStaffEmailEnabledInput(v => !v); setSettingsIsDirty(true); }}
                    subject={staffAddStaffEmailSubjectInput}
                    onSubjectChange={v => { setStaffAddStaffEmailSubjectInput(v); setSettingsIsDirty(true); }}
                    body={staffAddStaffEmailBodyInput}
                    onBodyChange={v => { setStaffAddStaffEmailBodyInput(v); setSettingsIsDirty(true); }}
                    extra={
                      <MailTemplateManager api={api} category="STAFF_ADD_STAFF"
                        subject={staffAddStaffEmailSubjectInput} body={staffAddStaffEmailBodyInput}
                        onLoad={(s, b) => { setStaffAddStaffEmailSubjectInput(s); setStaffAddStaffEmailBodyInput(b); setSettingsIsDirty(true); }} />
                    } />
                  <EmailCard category="STAFF" templateCategory="STAFF_ADD_REP" badge="代表者通知" title="事業所代表者への追加通知メール"
                    enabled={staffAddRepEmailEnabledInput}
                    onToggle={() => { setStaffAddRepEmailEnabledInput(v => !v); setSettingsIsDirty(true); }}
                    subject={staffAddRepEmailSubjectInput}
                    onSubjectChange={v => { setStaffAddRepEmailSubjectInput(v); setSettingsIsDirty(true); }}
                    body={staffAddRepEmailBodyInput}
                    onBodyChange={v => { setStaffAddRepEmailBodyInput(v); setSettingsIsDirty(true); }}
                    extra={
                      <MailTemplateManager api={api} category="STAFF_ADD_REP"
                        subject={staffAddRepEmailSubjectInput} body={staffAddRepEmailBodyInput}
                        onLoad={(s, b) => { setStaffAddRepEmailSubjectInput(s); setStaffAddRepEmailBodyInput(b); setSettingsIsDirty(true); }} />
                    } />
                </div>
                )}

                {/* v369: ─── 変更申請ワークフロー (受付・承認・却下) のメール ─── */}
                {emailCategoryTab === 'WORKFLOW' && (
                <div className="space-y-3">
                  <MailGroupHeader category="WORKFLOW" title="変更申請ワークフロー（受付・承認・却下）のメール" count={3} />
                  {/* 差込変数をここに直書きすると、カードの挿入ボタン（メール種別で引く）と
                      二重管理になり、実際には使えないタグまで載る。列挙は置かない。 */}
                  <p className="text-xs text-slate-500">公開ポータルからの入会・変更・退会・職員追加/除籍の申請受付時、および管理者の承認/却下時に申請者へ送信されるメールです。使える差し込みはカードごとに違うため、各カードの「差し込み」ボタンから入れてください。</p>
                  <EmailCard category="WORKFLOW" templateCategory="APPLICATION_RECEIPT" badge="①受付確認" title="申請受付時：受付確認メール（申請者へ）"
                    enabled={applicationReceiptEnabledInput}
                    onToggle={() => { setApplicationReceiptEnabledInput(v => !v); setSettingsIsDirty(true); }}
                    subject={applicationReceiptSubjectInput}
                    onSubjectChange={v => { setApplicationReceiptSubjectInput(v); setSettingsIsDirty(true); }}
                    body={applicationReceiptBodyInput}
                    onBodyChange={v => { setApplicationReceiptBodyInput(v); setSettingsIsDirty(true); }}
                    extra={
                      <MailTemplateManager api={api} category="APPLICATION_RECEIPT"
                        subject={applicationReceiptSubjectInput} body={applicationReceiptBodyInput}
                        onLoad={(s, b) => { setApplicationReceiptSubjectInput(s); setApplicationReceiptBodyInput(b); setSettingsIsDirty(true); }} />
                    } />
                  <EmailCard category="WORKFLOW" templateCategory="APPROVAL_NOTIFICATION" badge="②承認通知" title="管理者承認時：承認通知メール（申請者へ）"
                    enabled={approvalNotificationEnabledInput}
                    onToggle={() => { setApprovalNotificationEnabledInput(v => !v); setSettingsIsDirty(true); }}
                    subject={approvalNotificationSubjectInput}
                    onSubjectChange={v => { setApprovalNotificationSubjectInput(v); setSettingsIsDirty(true); }}
                    body={approvalNotificationBodyInput}
                    onBodyChange={v => { setApprovalNotificationBodyInput(v); setSettingsIsDirty(true); }}
                    extra={
                      <MailTemplateManager api={api} category="APPROVAL_NOTIFICATION"
                        subject={approvalNotificationSubjectInput} body={approvalNotificationBodyInput}
                        onLoad={(s, b) => { setApprovalNotificationSubjectInput(s); setApprovalNotificationBodyInput(b); setSettingsIsDirty(true); }} />
                    } />
                  <EmailCard category="WORKFLOW" templateCategory="REJECTION_NOTIFICATION" badge="③却下通知" title="管理者却下時：却下通知メール（申請者へ）"
                    enabled={rejectionNotificationEnabledInput}
                    onToggle={() => { setRejectionNotificationEnabledInput(v => !v); setSettingsIsDirty(true); }}
                    subject={rejectionNotificationSubjectInput}
                    onSubjectChange={v => { setRejectionNotificationSubjectInput(v); setSettingsIsDirty(true); }}
                    body={rejectionNotificationBodyInput}
                    onBodyChange={v => { setRejectionNotificationBodyInput(v); setSettingsIsDirty(true); }}
                    extra={
                      <MailTemplateManager api={api} category="REJECTION_NOTIFICATION"
                        subject={rejectionNotificationSubjectInput} body={rejectionNotificationBodyInput}
                        onLoad={(s, b) => { setRejectionNotificationSubjectInput(s); setRejectionNotificationBodyInput(b); setSettingsIsDirty(true); }} />
                    } />
                </div>
                )}

                {/* v376.43 (Phase B): 従来ハードコードだった自動通知を差し込み化。
                    「その他」1 グループ 6 枚では種類が読み取れなかったため、
                    研修 / 認証・セキュリティ / 会員手続き の 3 グループへ分割した。 */}
                {emailCategoryTab === 'TRAINING' && (
                <div className="space-y-3">
                  <MailGroupHeader category="TRAINING" title="研修のメール" count={2} />
                  <p className="text-xs text-slate-500">各カードで送信の有無、件名、本文を設定できます。本文は差し込みタグに対応し、テンプレート管理（上書き保存／新規保存）も利用できます。</p>

                  <EmailCard category="TRAINING" templateCategory="TRAINING_APPLY_RECEIPT" badge="研修申込確認" title="研修申込確認メール（外部申込者へ）"
                    enabled={trainingApplyReceiptEnabledInput}
                    onToggle={() => { setTrainingApplyReceiptEnabledInput(v => !v); setSettingsIsDirty(true); }}
                    subject={trainingApplyReceiptSubjectInput}
                    onSubjectChange={v => { setTrainingApplyReceiptSubjectInput(v); setSettingsIsDirty(true); }}
                    body={trainingApplyReceiptBodyInput}
                    onBodyChange={v => { setTrainingApplyReceiptBodyInput(v); setSettingsIsDirty(true); }}
                    extra={
                      <MailTemplateManager api={api} category="TRAINING_APPLY_RECEIPT"
                        subject={trainingApplyReceiptSubjectInput} body={trainingApplyReceiptBodyInput}
                        onLoad={(s, b) => { setTrainingApplyReceiptSubjectInput(s); setTrainingApplyReceiptBodyInput(b); setSettingsIsDirty(true); }} />
                    } />

                  <EmailCard category="TRAINING" templateCategory="TRAINING_REMINDER" badge="研修リマインダー" title="研修リマインダー・研修管理からのメール（申込者へ）※無効にすると研修管理の「メール送信」も止まります"
                    enabled={trainingReminderEnabledInput}
                    onToggle={() => { setTrainingReminderEnabledInput(v => !v); setSettingsIsDirty(true); }}
                    subject={trainingReminderSubjectInput}
                    onSubjectChange={v => { setTrainingReminderSubjectInput(v); setSettingsIsDirty(true); }}
                    body={trainingReminderBodyInput}
                    onBodyChange={v => { setTrainingReminderBodyInput(v); setSettingsIsDirty(true); }}
                    extra={
                      <MailTemplateManager api={api} category="TRAINING_REMINDER"
                        subject={trainingReminderSubjectInput} body={trainingReminderBodyInput}
                        onLoad={(s, b) => { setTrainingReminderSubjectInput(s); setTrainingReminderBodyInput(b); setSettingsIsDirty(true); }} />
                    } />

                </div>
                )}

                {/* ─── 認証・セキュリティのメール ─── */}
                {emailCategoryTab === 'SECURITY' && (
                <div className="space-y-3">
                  <MailGroupHeader category="SECURITY" title="認証・セキュリティのメール" count={3} />
                  <p className="text-xs text-slate-500"><strong>本人確認コード・パスワード再設定コードの本文には、該当する差し込みタグを残してください。設定が不完全なメールは送信せずに止まります。</strong></p>

                  <EmailCard category="SECURITY" templateCategory="AUTH_OTP" badge="公開ポータルOTP" title="公開ポータル 本人確認コード（OTP）メール"
                    enabled={authOtpEnabledInput}
                    onToggle={() => { setAuthOtpEnabledInput(v => !v); setSettingsIsDirty(true); }}
                    subject={authOtpSubjectInput}
                    onSubjectChange={v => { setAuthOtpSubjectInput(v); setSettingsIsDirty(true); }}
                    body={authOtpBodyInput}
                    onBodyChange={v => { setAuthOtpBodyInput(v); setSettingsIsDirty(true); }}
                    extra={
                      <MailTemplateManager api={api} category="AUTH_OTP"
                        subject={authOtpSubjectInput} body={authOtpBodyInput}
                        onLoad={(s, b) => { setAuthOtpSubjectInput(s); setAuthOtpBodyInput(b); setSettingsIsDirty(true); }} />
                    } />

                  <EmailCard category="SECURITY" templateCategory="PASSWORD_RESET" badge="パスワード再設定" title="パスワード再設定コードメール（会員へ）"
                    enabled={passwordResetEnabledInput}
                    onToggle={() => { setPasswordResetEnabledInput(v => !v); setSettingsIsDirty(true); }}
                    subject={passwordResetSubjectInput}
                    onSubjectChange={v => { setPasswordResetSubjectInput(v); setSettingsIsDirty(true); }}
                    body={passwordResetBodyInput}
                    onBodyChange={v => { setPasswordResetBodyInput(v); setSettingsIsDirty(true); }}
                    extra={
                      <MailTemplateManager api={api} category="PASSWORD_RESET"
                        subject={passwordResetSubjectInput} body={passwordResetBodyInput}
                        onLoad={(s, b) => { setPasswordResetSubjectInput(s); setPasswordResetBodyInput(b); setSettingsIsDirty(true); }} />
                    } />

                  <EmailCard category="SECURITY" templateCategory="LOGIN_ID_CHANGED" badge="ログインID変更" title="ログインID変更のお知らせ（本人へ）"
                    enabled={loginIdChangedEnabledInput}
                    onToggle={() => { setLoginIdChangedEnabledInput(v => !v); setSettingsIsDirty(true); }}
                    subject={loginIdChangedSubjectInput}
                    onSubjectChange={v => { setLoginIdChangedSubjectInput(v); setSettingsIsDirty(true); }}
                    body={loginIdChangedBodyInput}
                    onBodyChange={v => { setLoginIdChangedBodyInput(v); setSettingsIsDirty(true); }}
                    extra={
                      <MailTemplateManager api={api} category="LOGIN_ID_CHANGED"
                        subject={loginIdChangedSubjectInput} body={loginIdChangedBodyInput}
                        onLoad={(s, b) => { setLoginIdChangedSubjectInput(s); setLoginIdChangedBodyInput(b); setSettingsIsDirty(true); }} />
                    } />
                </div>
                )}

                {/* ─── 会員手続きの確認メール ─── */}
                {emailCategoryTab === 'MEMBER_PROCEDURE' && (
                <div className="space-y-3">
                  <MailGroupHeader category="MEMBER_PROCEDURE" title="会員手続きの確認メール" count={3} />

                  <EmailCard category="MEMBER_PROCEDURE" templateCategory="MEMBER_UPDATE_CONFIRM" badge="会員情報変更確認" title="会員情報変更確認メール（個人会員の自己変更時）"
                    enabled={memberUpdateConfirmEnabledInput}
                    onToggle={() => { setMemberUpdateConfirmEnabledInput(v => !v); setSettingsIsDirty(true); }}
                    subject={memberUpdateConfirmSubjectInput}
                    onSubjectChange={v => { setMemberUpdateConfirmSubjectInput(v); setSettingsIsDirty(true); }}
                    body={memberUpdateConfirmBodyInput}
                    onBodyChange={v => { setMemberUpdateConfirmBodyInput(v); setSettingsIsDirty(true); }}
                    extra={
                      <MailTemplateManager api={api} category="MEMBER_UPDATE_CONFIRM"
                        subject={memberUpdateConfirmSubjectInput} body={memberUpdateConfirmBodyInput}
                        onLoad={(s, b) => { setMemberUpdateConfirmSubjectInput(s); setMemberUpdateConfirmBodyInput(b); setSettingsIsDirty(true); }} />
                    } />

                  <EmailCard category="MEMBER_PROCEDURE" templateCategory="WITHDRAWAL_CONFIRM" badge="退会申請受付" title="退会申請受付確認メール（申請会員へ）"
                    enabled={withdrawalConfirmEnabledInput}
                    onToggle={() => { setWithdrawalConfirmEnabledInput(v => !v); setSettingsIsDirty(true); }}
                    subject={withdrawalConfirmSubjectInput}
                    onSubjectChange={v => { setWithdrawalConfirmSubjectInput(v); setSettingsIsDirty(true); }}
                    body={withdrawalConfirmBodyInput}
                    onBodyChange={v => { setWithdrawalConfirmBodyInput(v); setSettingsIsDirty(true); }}
                    extra={
                      <MailTemplateManager api={api} category="WITHDRAWAL_CONFIRM"
                        subject={withdrawalConfirmSubjectInput} body={withdrawalConfirmBodyInput}
                        onLoad={(s, b) => { setWithdrawalConfirmSubjectInput(s); setWithdrawalConfirmBodyInput(b); setSettingsIsDirty(true); }} />
                    } />

                  <EmailCard category="MEMBER_PROCEDURE" templateCategory="CONTACT_EMAIL_CHANGED" badge="メールアドレス変更" title="メールアドレス変更のお知らせ（旧・新の両方へ）"
                    enabled={contactEmailChangedEnabledInput}
                    onToggle={() => { setContactEmailChangedEnabledInput(v => !v); setSettingsIsDirty(true); }}
                    subject={contactEmailChangedSubjectInput}
                    onSubjectChange={v => { setContactEmailChangedSubjectInput(v); setSettingsIsDirty(true); }}
                    body={contactEmailChangedBodyInput}
                    onBodyChange={v => { setContactEmailChangedBodyInput(v); setSettingsIsDirty(true); }}
                    extra={
                      <MailTemplateManager api={api} category="CONTACT_EMAIL_CHANGED"
                        subject={contactEmailChangedSubjectInput} body={contactEmailChangedBodyInput}
                        onLoad={(s, b) => { setContactEmailChangedSubjectInput(s); setContactEmailChangedBodyInput(b); setSettingsIsDirty(true); }} />
                    } />

                </div>
                )}
              </div>
          </AdminSettingsSection>}

          {settingsSub === 'portal' && <AdminSettingsSection
            id="settings-portal-completion"
            title="入会完了画面の文言設定"
            description="公開ポータルで入会申込完了後に表示される「今後のご案内」とログイン情報カードの文言を設定します。メール送信設定とは独立しています。"
            badge="完了画面"
          >
            <div className="space-y-4">
              <div>
                {screenTextTemplateWarnings.length > 0 && (
                  <div role="alert" className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                    {screenTextTemplateWarnings.map((w) => <p key={w}>{w}</p>)}
                  </div>
                )}
                {/* ① 入会完了画面 - 今後のご案内 */}
                <div className="rounded-lg border border-slate-200 bg-white px-4 py-4 space-y-3">
                  <p className="text-xs font-semibold text-slate-500 tracking-wide">② 入会完了画面 — 今後のご案内</p>
                  <p className="text-xs text-slate-500">完了画面の「今後のご案内」ブロック全体の表示有無と本文を設定します。本文はメール送信の有効時・無効時で分けて管理します。</p>
                  <label className="flex items-center gap-3 cursor-pointer w-fit">
                    <div className="relative">
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={publicPortalCompletionGuidanceVisibleInput}
                        onChange={(e) => { setPublicPortalCompletionGuidanceVisibleInput(e.target.checked); setSettingsIsDirty(true); }}
                      />
                      <div className={`w-11 h-6 rounded-full transition-colors ${publicPortalCompletionGuidanceVisibleInput ? 'bg-emerald-600' : 'bg-slate-300'}`} />
                      <div className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${publicPortalCompletionGuidanceVisibleInput ? 'translate-x-5' : 'translate-x-0'}`} />
                    </div>
                    <span className="text-sm font-medium text-slate-700">「今後のご案内」ブロックを表示する</span>
                  </label>
                  <ScreenTextTemplatePicker
                    id={`${uid}-guidance-on`}
                    purpose="COMPLETION_GUIDANCE_SENT"
                    label="送信ON時の案内文（定型文から選ぶ）"
                    templates={screenTextTemplates}
                    selectedId={publicPortalCompletionGuidanceTemplateIdWhenCredentialSentInput}
                    savedSelectedId={savedScreenTextTemplateIds.COMPLETION_GUIDANCE_SENT}
                    onSelect={(value) => { setPublicPortalCompletionGuidanceTemplateIdWhenCredentialSentInput(value); setSettingsIsDirty(true); }}
                    onTemplatesChange={setScreenTextTemplates}
                  />
                  <ScreenTextTemplatePicker
                    id={`${uid}-guidance-off`}
                    purpose="COMPLETION_GUIDANCE_NOT_SENT"
                    label="送信OFF時の案内文（定型文から選ぶ）"
                    templates={screenTextTemplates}
                    selectedId={publicPortalCompletionGuidanceTemplateIdWhenCredentialNotSentInput}
                    savedSelectedId={savedScreenTextTemplateIds.COMPLETION_GUIDANCE_NOT_SENT}
                    onSelect={(value) => { setPublicPortalCompletionGuidanceTemplateIdWhenCredentialNotSentInput(value); setSettingsIsDirty(true); }}
                    onTemplatesChange={setScreenTextTemplates}
                  />
                </div>

                {/* ③ ログイン情報カードの表示・非表示 */}
                <div className="rounded-lg border border-slate-200 bg-white px-4 py-4 space-y-4">
                  <p className="text-xs font-semibold text-slate-500 tracking-wide mb-3">③ ログイン情報カードの表示・非表示</p>
                  <p className="text-xs text-slate-500">ログイン情報ブロック全体の表示有無、ログインID自体を画面に出すか、補足本文を設定します。</p>
                  <label className="flex items-center gap-3 cursor-pointer w-fit">
                    <div className="relative">
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={publicPortalCompletionLoginInfoBlockVisibleInput}
                        onChange={(e) => { setPublicPortalCompletionLoginInfoBlockVisibleInput(e.target.checked); setSettingsIsDirty(true); }}
                      />
                      <div className={`w-11 h-6 rounded-full transition-colors ${publicPortalCompletionLoginInfoBlockVisibleInput ? 'bg-emerald-600' : 'bg-slate-300'}`} />
                      <div className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${publicPortalCompletionLoginInfoBlockVisibleInput ? 'translate-x-5' : 'translate-x-0'}`} />
                    </div>
                    <span className="text-sm font-medium text-slate-700">ログイン情報ブロックを表示する</span>
                  </label>
                  <label className="flex items-center gap-3 cursor-pointer w-fit">
                    <div className="relative">
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={publicPortalCompletionLoginInfoVisibleInput}
                        onChange={(e) => { setPublicPortalCompletionLoginInfoVisibleInput(e.target.checked); setSettingsIsDirty(true); }}
                      />
                      <div className={`w-11 h-6 rounded-full transition-colors ${publicPortalCompletionLoginInfoVisibleInput ? 'bg-emerald-600' : 'bg-slate-300'}`} />
                      <div className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${publicPortalCompletionLoginInfoVisibleInput ? 'translate-x-5' : 'translate-x-0'}`} />
                    </div>
                    <span className="text-sm font-medium text-slate-700">
                      入会申込完了画面でログイン情報を表示する
                    </span>
                  </label>
                  <p className="mt-2 text-xs text-slate-500">
                    OFF の場合はログインID・パスワードを画面に表示せず、メール送信状況のみ案内します。会員ページ公開時に ON へ戻してください。
                  </p>
                  <ScreenTextTemplatePicker
                    id={`${uid}-logininfo-on`}
                    purpose="COMPLETION_LOGIN_INFO_SENT"
                    label="メール送信ON時の補足本文（定型文から選ぶ）"
                    templates={screenTextTemplates}
                    selectedId={publicPortalCompletionLoginInfoTemplateIdWhenCredentialSentInput}
                    savedSelectedId={savedScreenTextTemplateIds.COMPLETION_LOGIN_INFO_SENT}
                    onSelect={(value) => { setPublicPortalCompletionLoginInfoTemplateIdWhenCredentialSentInput(value); setSettingsIsDirty(true); }}
                    onTemplatesChange={setScreenTextTemplates}
                  />
                  <ScreenTextTemplatePicker
                    id={`${uid}-logininfo-off`}
                    purpose="COMPLETION_LOGIN_INFO_NOT_SENT"
                    label="メール送信OFF時の補足本文（定型文から選ぶ）"
                    templates={screenTextTemplates}
                    selectedId={publicPortalCompletionLoginInfoTemplateIdWhenCredentialNotSentInput}
                    savedSelectedId={savedScreenTextTemplateIds.COMPLETION_LOGIN_INFO_NOT_SENT}
                    onSelect={(value) => { setPublicPortalCompletionLoginInfoTemplateIdWhenCredentialNotSentInput(value); setSettingsIsDirty(true); }}
                    onTemplatesChange={setScreenTextTemplates}
                  />
                </div>
              </div>
              <div className="hidden">
                <div className="flex items-center justify-between gap-3 mb-1">
                  <label htmlFor={`${uid}-legacy-from`} className="block text-sm font-medium text-slate-700">送信元メールアドレス</label>
                  <button
                    type="button"
                    onClick={() => { void loadCredentialEmailAliases(); }}
                    disabled={credentialEmailAliasLoading}
                    className="px-2 py-1 text-xs rounded border border-slate-300 text-slate-500 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {credentialEmailAliasLoading ? '読込中...' : '更新'}
                  </button>
                </div>
                <p className="text-xs text-slate-500 mb-2">
                  Gmail の「メールアドレスを追加」「Send mail as」に登録済みの主メールアドレス・送信エイリアスから選択します。
                </p>
                <select
                  id={`${uid}-legacy-from`}
                  value={credentialEmailFromInput}
                  onChange={(e) => { setCredentialEmailFromInput(e.target.value); setSettingsIsDirty(true); }}
                  className="w-full border border-slate-300 rounded px-3 py-2 text-sm bg-white"
                  disabled={credentialEmailAliasLoading && credentialEmailFromOptions.length === 0}
                >
                  {credentialEmailFromOptions.length > 0 ? (
                    credentialEmailFromOptions.map((address) => (
                      <option key={address} value={address}>{address}</option>
                    ))
                  ) : (
                    <option value="">{credentialEmailAliasLoading ? '送信元アドレスを取得中...' : '利用可能な送信元アドレスがありません'}</option>
                  )}
                </select>
                {credentialEmailAliasWarning && (
                  <p className="mt-2 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                    {credentialEmailAliasWarning}
                  </p>
                )}
              </div>
              <div>
                <label htmlFor={`${uid}-credential-subject`} className="block text-sm font-medium text-slate-700 mb-1">メール件名</label>
                <div className="flex gap-2 items-start">
                  <input
                    id={`${uid}-credential-subject`}
                    type="text"
                    value={credentialEmailSubjectInput}
                    onChange={(e) => { setCredentialEmailSubjectInput(e.target.value); setSettingsIsDirty(true); }}
                    className="flex-1 border border-slate-300 rounded px-3 py-2 text-sm"
                    placeholder="メール件名を入力"
                  />
                </div>
              </div>
              <div>
                <label htmlFor={`${uid}-credential-body`} className="block text-sm font-medium text-slate-700 mb-1">メール本文</label>
                <p className="text-xs text-slate-500 mb-2">
                  利用可能なマージタグ：
                  {[
                    ['{{氏名}}', '会員氏名'],
                    ['{{ログインID}}', 'ログインID'],
                    ['{{パスワード}}', '初期パスワード'],
                    ['{{会員マイページURL}}', '会員マイページURL'],
                    ['{{会員種別}}', '個人会員・事業所会員など'],
                    ['{{年会費}}', '3,000円など'],
                  ].map(([tag, desc]) => (
                    <span key={tag} className="inline-flex items-center gap-0.5 mx-0.5">
                      <button
                        type="button"
                        title={`クリックで本文に挿入（${desc}）`}
                        className="bg-slate-100 hover:bg-primary-100 border border-slate-300 px-1 rounded text-xs font-mono transition-colors cursor-pointer"
                        onClick={() => {
                          setCredentialEmailBodyInput(prev => prev + tag);
                          setSettingsIsDirty(true);
                        }}
                      >{tag}</button>
                    </span>
                  ))}
                  <span className="text-slate-400 ml-1">（クリックで本文末尾に挿入）</span>
                </p>
                <textarea
                  id={`${uid}-credential-body`}
                  value={credentialEmailBodyInput}
                  onChange={(e) => { setCredentialEmailBodyInput(e.target.value); setSettingsIsDirty(true); }}
                  rows={12}
                  className="w-full border border-slate-300 rounded px-3 py-2 text-sm font-mono leading-relaxed resize-y"
                  placeholder="メール本文を入力（マージタグを使用可能）"
                />
                {/* v219: テンプレート保存・読み込み */}
                <div className="mt-2 border border-slate-200 rounded-lg p-3 bg-slate-50">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-slate-700">テンプレート管理</span>
                    <button
                      type="button"
                      className="text-xs px-2 py-1 rounded bg-primary-50 border border-primary-300 text-primary-700 hover:bg-primary-100 transition-colors"
                      onClick={() => { setShowTemplateSaveForm(f => !f); setTemplateSaveNameInput(''); }}
                    >＋ 現在の内容を保存</button>
                  </div>
                  {showTemplateSaveForm && (
                    <div className="flex gap-2 mb-2">
                      <input
                        type="text"
                        value={templateSaveNameInput}
                        aria-label="テンプレート名"
                        onChange={e => setTemplateSaveNameInput(e.target.value)}
                        placeholder="テンプレート名（例：基本テンプレート）"
                        className="flex-1 border border-slate-300 rounded px-2 py-1 text-xs"
                        maxLength={50}
                      />
                      <button
                        type="button"
                        disabled={templateSaving || !templateSaveNameInput.trim()}
                        className="px-3 py-1 text-xs rounded bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-50 whitespace-nowrap"
                        onClick={async () => {
                          if (!templateSaveNameInput.trim()) return;
                          setTemplateSaving(true);
                          try {
                            const saved = await api.saveCredentialEmailTemplate({
                              name: templateSaveNameInput.trim(),
                              subject: credentialEmailSubjectInput,
                              body: credentialEmailBodyInput,
                            });
                            setEmailTemplates(prev => {
                              const idx = prev.findIndex(t => t.id === saved.id);
                              return idx >= 0 ? prev.map(t => t.id === saved.id ? saved : t) : [...prev, saved];
                            });
                            setShowTemplateSaveForm(false);
                            setTemplateSaveNameInput('');
                          } catch { alert('保存に失敗しました'); }
                          finally { setTemplateSaving(false); }
                        }}
                      >{templateSaving ? '保存中…' : '保存'}</button>
                      <button
                        type="button"
                        className="px-2 py-1 text-xs rounded border border-slate-300 text-slate-500 hover:bg-slate-100"
                        onClick={() => { setShowTemplateSaveForm(false); setTemplateSaveNameInput(''); }}
                      >キャンセル</button>
                    </div>
                  )}
                  {emailTemplates.length === 0 ? (
                    <p className="text-xs text-slate-400">保存済みテンプレートはありません</p>
                  ) : (
                    <ul className="space-y-1">
                      {emailTemplates.map(t => (
                        <li key={t.id} className="flex items-center gap-2 text-xs border border-slate-200 rounded px-2 py-1.5 bg-white">
                          <span className="flex-1 font-medium text-slate-700 truncate">{t.name}</span>
                          <span className="text-slate-400 shrink-0">{t.savedAt.slice(0, 10)}</span>
                          <button
                            type="button"
                            className="px-2 py-0.5 rounded border border-primary-300 text-primary-700 hover:bg-primary-50 whitespace-nowrap"
                            onClick={() => {
                              if (!window.confirm(`「${t.name}」を読み込みますか？\n現在の件名・本文が上書きされます。`)) return;
                              setCredentialEmailSubjectInput(t.subject);
                              setCredentialEmailBodyInput(t.body);
                              setSettingsIsDirty(true);
                            }}
                          >読み込む</button>
                          <button
                            type="button"
                            disabled={templateDeleting === t.id}
                            className="px-2 py-0.5 rounded border border-red-300 text-red-600 hover:bg-red-50 whitespace-nowrap disabled:opacity-50"
                            onClick={async () => {
                              if (!window.confirm(`「${t.name}」を削除しますか？`)) return;
                              setTemplateDeleting(t.id);
                              try {
                                await api.deleteCredentialEmailTemplate(t.id);
                                setEmailTemplates(prev => prev.filter(x => x.id !== t.id));
                              } catch { alert('削除に失敗しました'); }
                              finally { setTemplateDeleting(null); }
                            }}
                          >{templateDeleting === t.id ? '…' : '削除'}</button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          </AdminSettingsSection>}

          {/* v266: 事業所メール設定は settings-all-email に統合済み - このセクションは非表示 */}
          <div className="hidden">
          <AdminSettingsSection
            id="settings-biz-email"
            title="事業所会員メール設定（統合済み）"
            description=""
            badge=""
          >
            {(() => {
              const tagDesc = [
                ['{{氏名}}', '受信者の氏名'], ['{{ログインID}}', 'ログインID'], ['{{パスワード}}', '初期パスワード'],
                ['{{会員マイページURL}}', '会員マイページURL'], ['{{事業所名}}', '事業所名'],
              ];
              const tagDescWithStaff = [...tagDesc, ['{{追加職員氏名}}', '追加された職員の氏名（複数の場合は読点区切り）']];
              const TagList = ({ tags }: { tags: string[][] }) => (
                <p className="text-xs text-slate-500 mb-2">
                  利用可能なマージタグ：
                  {tags.map(([tag, desc]) => (
                    <span key={tag} className="inline-flex items-center gap-0.5 mx-0.5">
                      <code className="bg-slate-100 text-violet-700 px-1 rounded text-[11px]">{tag}</code>
                      <span className="text-slate-400 text-[11px]">({desc})</span>
                    </span>
                  ))}
                </p>
              );
              const ToggleRow = ({ label, enabled, onToggle }: { label: string; enabled: boolean; onToggle: () => void }) => (
                <label className="flex items-center gap-3 cursor-pointer">
                  <div className="relative inline-block w-11 h-6 flex-shrink-0">
                    <input type="checkbox" className="sr-only" checked={enabled} onChange={onToggle} />
                    <div className={`w-11 h-6 rounded-full transition-colors ${enabled ? 'bg-violet-600' : 'bg-slate-300'}`} />
                    <div className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${enabled ? 'translate-x-5' : 'translate-x-0'}`} />
                  </div>
                  <span className="text-sm text-slate-700">{label}</span>
                </label>
              );
              const EmailBlock = ({ title, badge, enabled, onToggle, subject, onSubjectChange, body, onBodyChange }: {
                title: string; badge: string; enabled: boolean; onToggle: () => void;
                subject: string; onSubjectChange: (v: string) => void;
                body: string; onBodyChange: (v: string) => void;
                tags?: string[][];
              }) => (
                <div className="border border-slate-200 rounded-xl p-4 space-y-4">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="inline-flex rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-700">{badge}</span>
                    <span className="text-sm font-semibold text-slate-800">{title}</span>
                  </div>
                  <ToggleRow label={enabled ? 'メールを送信する（ON）' : '送信しない（OFF）'} enabled={enabled} onToggle={onToggle} />
                  {enabled && (
                    <>
                      <div>
                        <label htmlFor={`${uid}-email-${badge}-subject`} className="block text-sm font-medium text-slate-700 mb-1">件名（必須）</label>
                        <input id={`${uid}-email-${badge}-subject`} type="text" value={subject} onChange={e => onSubjectChange(e.target.value)}
                          className="w-full border border-slate-300 rounded px-3 py-2 text-sm" placeholder="メール件名" />
                      </div>
                      <div>
                        <label htmlFor={`${uid}-email-${badge}-body`} className="block text-sm font-medium text-slate-700 mb-1">本文（必須）</label>
                        <textarea id={`${uid}-email-${badge}-body`} value={body} onChange={e => onBodyChange(e.target.value)} rows={8}
                          className="w-full border border-slate-300 rounded px-3 py-2 text-sm font-mono leading-relaxed resize-y"
                          placeholder="メール本文（マージタグ使用可能）" />
                      </div>
                    </>
                  )}
                </div>
              );
              return (
                <div className="space-y-6 mt-4">
                  {!credentialEmailEnabledInput && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700">
                      全体フラグ「入会時ログイン情報メール」が OFF のため、以下の設定に関わらず全メールが停止されます。
                    </div>
                  )}

                  <div>
                    <h4 className="text-sm font-semibold text-slate-700 mb-1">▍入会申し込み時のメール</h4>
                    <TagList tags={tagDesc} />
                    <div className="space-y-4">
                      <EmailBlock title="代表者向けメール" badge="代表者" enabled={bizRepEmailEnabledInput}
                        onToggle={() => { setBizRepEmailEnabledInput(v => !v); setSettingsIsDirty(true); }}
                        subject={bizRepEmailSubjectInput} onSubjectChange={v => { setBizRepEmailSubjectInput(v); setSettingsIsDirty(true); }}
                        body={bizRepEmailBodyInput} onBodyChange={v => { setBizRepEmailBodyInput(v); setSettingsIsDirty(true); }}
                        />
                      <EmailBlock title="メンバー（代表者以外）向けメール" badge="メンバー" enabled={bizStaffEmailEnabledInput}
                        onToggle={() => { setBizStaffEmailEnabledInput(v => !v); setSettingsIsDirty(true); }}
                        subject={bizStaffEmailSubjectInput} onSubjectChange={v => { setBizStaffEmailSubjectInput(v); setSettingsIsDirty(true); }}
                        body={bizStaffEmailBodyInput} onBodyChange={v => { setBizStaffEmailBodyInput(v); setSettingsIsDirty(true); }}
                        />
                    </div>
                  </div>

                  <div>
                    <h4 className="text-sm font-semibold text-slate-700 mb-1">▍職員追加申請が承認されたときのメール</h4>
                    <TagList tags={tagDescWithStaff} />
                    <div className="space-y-4">
                      <EmailBlock title="追加された職員へのメール" badge="追加職員" enabled={staffAddStaffEmailEnabledInput}
                        onToggle={() => { setStaffAddStaffEmailEnabledInput(v => !v); setSettingsIsDirty(true); }}
                        subject={staffAddStaffEmailSubjectInput} onSubjectChange={v => { setStaffAddStaffEmailSubjectInput(v); setSettingsIsDirty(true); }}
                        body={staffAddStaffEmailBodyInput} onBodyChange={v => { setStaffAddStaffEmailBodyInput(v); setSettingsIsDirty(true); }}
                        />
                      <EmailBlock title="代表者への追加通知メール" badge="代表者通知" enabled={staffAddRepEmailEnabledInput}
                        onToggle={() => { setStaffAddRepEmailEnabledInput(v => !v); setSettingsIsDirty(true); }}
                        subject={staffAddRepEmailSubjectInput} onSubjectChange={v => { setStaffAddRepEmailSubjectInput(v); setSettingsIsDirty(true); }}
                        body={staffAddRepEmailBodyInput} onBodyChange={v => { setStaffAddRepEmailBodyInput(v); setSettingsIsDirty(true); }}
                        />
                    </div>
                  </div>
                </div>
              );
            })()}
          </AdminSettingsSection>
          </div>

          {settingsSub === 'output' && <AdminSettingsSection
            id="settings-training-folder"
            title="研修ファイル保存先フォルダ"
            description="研修案内PDFなどのアップロード先 Google Drive フォルダを設定します。公開リンクで共有するため、公開用の共有ドライブ（【システム】公開データ）の決まった場所に置きます。未設定または開けないフォルダのときは、アップロードやサムネイル作成は止まります（フォルダを勝手に作りません）。下のボタンで設定してください。"
            badge="Drive設定"
          >
            <div className="space-y-4 mt-2">
              <div>
                <label htmlFor={`${uid}-training-folder`} className="block text-sm font-medium text-slate-700 mb-1">保存先フォルダ ID</label>
                <p id={`${uid}-training-folder-hint`} className="text-xs text-slate-500 mb-2">
                  通常は下のボタンで設定します。障害時などは Google Drive のフォルダURLの末尾の文字列（例: <code className="bg-slate-100 px-1 rounded">1abc...xyz</code>）を入力して「設定を保存」を押してください。
                </p>
                <div className="flex gap-2">
                  <input
                    id={`${uid}-training-folder`}
                    aria-describedby={`${uid}-training-folder-hint`}
                    type="text"
                    value={trainingFileFolderIdInput}
                    onChange={e => { setTrainingFileFolderIdInput(e.target.value); setSettingsIsDirty(true); }}
                    placeholder="Drive フォルダ ID"
                    className="flex-1 border border-slate-300 rounded px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
              <div>
                <PublicAssetFolderSetup
                  action="setupTrainingFileFolder"
                  label="研修ファイル"
                  onDone={(r) => setTrainingFileFolderIdInput(r.folderId)}
                />
                {trainingFileFolderIdInput && (
                  <p className="mt-2 text-xs text-slate-500 break-all">
                    設定済みフォルダID: <code className="bg-slate-100 px-1 rounded">{trainingFileFolderIdInput}</code>
                    {' '}
                    <a href={'https://drive.google.com/drive/folders/' + trainingFileFolderIdInput} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">Drive で確認 →</a>
                  </p>
                )}
              </div>

              {/* 2026-11-29 docs/337: 公式LINE投稿の添付ファイルの保存先（公開用の共有ドライブ） */}
              <div className="mt-6 border-t border-slate-200 pt-5">
                <h4 className="mb-2 text-sm font-semibold text-slate-800">公式LINE投稿の添付ファイル保存先</h4>
                <p className="mb-3 text-xs text-slate-500">
                  LINE投稿依頼でアップロードする画像・PDFの保存先です。公開リンクで共有するため、公開用の共有ドライブに置きます。
                  未設定または開けないフォルダのときは、アップロードは止まります（フォルダを勝手に作りません）。
                </p>
                <PublicAssetFolderSetup
                  action="setupLinePostAssetsFolder"
                  label="公式LINE投稿の添付ファイル"
                  onDone={(r) => setLinePostAssetsFolderId(r.folderId)}
                />
                <p className="mt-2 text-xs text-slate-500 break-all">
                  {linePostAssetsFolderId ? (
                    <>
                      設定済みフォルダID: <code className="bg-slate-100 px-1 rounded">{linePostAssetsFolderId}</code>
                      {' '}
                      <a href={'https://drive.google.com/drive/folders/' + linePostAssetsFolderId} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">Drive で確認 →</a>
                    </>
                  ) : '未設定です。上のボタンで設定してください。'}
                </p>
              </div>

              {/* v296: 請求添付ファイルフォルダ */}
              <div className="mt-6 border-t border-slate-200 pt-5">
                <h4 className="mb-2 text-sm font-semibold text-slate-800">請求添付ファイル保存先（v296）</h4>
                <p className="mb-3 text-xs text-slate-500">
                  役員が請求時にアップロードする領収書・明細書の保存先フォルダです。
                  未設定の場合、最初のアップロード時に「請求添付ファイル」フォルダが自動作成されます。
                </p>
                <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="claim-folder-id">フォルダ ID（空白 = 自動作成）</label>
                <input
                  id="claim-folder-id"
                  type="text"
                  value={claimAttachmentFolderIdInput}
                  onChange={(e) => { setClaimAttachmentFolderIdInput(e.target.value); setSettingsIsDirty(true); }}
                  placeholder="Drive フォルダ ID（URLの /folders/〜 の部分）"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                />
                {claimAttachmentFolderIdInput && (
                  <p className="mt-1 text-xs text-slate-500">
                    <a href={`https://drive.google.com/drive/folders/${claimAttachmentFolderIdInput}`} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">Drive で確認 →</a>
                  </p>
                )}
              </div>
            </div>
          </AdminSettingsSection>}

          {/* ── マスタ管理 ── */}
          {settingsSub === 'masters' && <AdminSettingsSection
            id="settings-business-limits"
            title="事業所ごとの個別上限"
            description="通常は全体デフォルト上限を使い、特定事業所だけ例外設定する場合に利用します。全件読込が必要なため単独セクションに分けています。"
            badge="個別調整"
          >
            <div className="mt-4 border-t border-slate-200 pt-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h4 className="text-sm font-semibold text-slate-800">事業所ごとの個別上限</h4>
                  <p className="text-sm text-slate-600 mt-1">個別上限の編集は会員データ全件が必要です。</p>
                </div>
                {!fullDataLoaded && (
                  <button type="button" className="px-4 py-2 rounded bg-slate-100 hover:bg-slate-200 text-sm" onClick={() => loadAppData({ includeAdminSettings: true, force: true }).catch(() => undefined)}>読み込む</button>
                )}
              </div>
              {fullDataLoaded && (
                <div className="space-y-2 mt-4">
                  {members.filter((m) => m.type === MemberType.BUSINESS).map((m) => {
                    const effective = m.staffLimit ?? defaultBusinessStaffLimit;
                    return (
                      <div key={m.id} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end border border-slate-200 rounded p-3">
                        <div className="md:col-span-2">
                          <p className="text-sm font-semibold text-slate-800">{m.officeName}</p>
                          <p className="text-xs text-slate-500">会員ID: {m.id} / 現在有効上限: {effective}</p>
                        </div>
                        <div>
                          <label htmlFor={`${uid}-f55-${m.id}`} className="block text-xs text-slate-600 mb-1">個別上限（空で全体適用）</label>
                          <input id={`${uid}-f55-${m.id}`} type="number" min={1} max={200} defaultValue={m.staffLimit ?? ''} className="w-full border border-slate-300 rounded px-2 py-1 text-sm" onBlur={(e) => {
                            const raw = e.target.value.trim();
                            // 空欄は null（undefined だと送信時に項目が消え、サーバは前の値を残していた）
                            const nextMember: Member = { ...m, staffLimit: raw ? Math.floor(Number(raw)) : null };
                            setMembers((prev) => prev.map((x) => (x.id === m.id ? nextMember : x)));
                          }} />
                        </div>
                        <div>
                          <button type="button" className="px-3 py-2 rounded bg-slate-100 hover:bg-slate-200 text-sm" onClick={async () => {
                            const target = members.find((x) => x.id === m.id) || m;
                            if (await handleMemberSave(target)) alert('事業所個別上限を保存しました。');
                          }}>個別設定を保存</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </AdminSettingsSection>}

          {settingsSub === 'masters' && <AdminSettingsSection
            id="settings-officer-masters"
            title="役員マスタ管理"
            description="役員管理で使用する組織・役職・支払い種別を定義します。追加・編集・削除はこのセクションから行えます。"
            badge="役員管理"
          >
            <OfficerMasterSettings api={api} />
          </AdminSettingsSection>}

          {/* 保存ボタン */}
          <div className="sticky bottom-4 z-10 rounded-2xl border border-slate-200 bg-white/95 px-4 py-3 shadow-[0_12px_32px_rgba(15,23,42,0.12)] backdrop-blur sm:px-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-slate-700">一括保存</p>
                <p className="text-xs text-slate-500">変更はセクションをまたいでまとめて保存されます。保存前に各セクションを閉じても入力値は保持されます。</p>
              </div>
              <div className="flex items-center justify-end gap-3">
                <span className={`text-xs font-medium ${settingsIsDirty ? 'text-amber-700' : 'text-slate-500'}`}>
                  {settingsIsDirty ? '未保存の変更があります' : '変更はありません'}
                </span>
                <button
                  type="button"
                  disabled={settingsBusy || settingsSubmit.busy || !systemSettingsLoaded || !settingsIsDirty}
                  onClick={() => void settingsSubmit.run(async () => {
                    try {
                      setSettingsBusy(true);
                      const candidate: SystemSettings = {
                        trainingFileFolderId: trainingFileFolderIdInput,
                        claimAttachmentFolderId: claimAttachmentFolderIdInput,
                        defaultBusinessStaffLimit: Number(globalLimitInput || 10),
                        trainingHistoryLookbackMonths: Number(historyLookbackInput || 18),
                        annualFeePaymentGuidance: annualFeePaymentGuidanceInput,
                        annualFeeTransferAccount: annualFeeTransferAccountInput,
                        memberTypeAnnualFees: Object.fromEntries(
                          memberTypeOptions.map((t) => [t.code, Number(memberTypeAnnualFeesInput[t.code] || 0)]),
                        ),
                        membershipFeePublicVisible: membershipFeePublicVisibleInput,
                        membershipFeeNote: membershipFeeNoteInput,
                        trainingDefaultFieldConfig: trainingDefaultFieldConfigInput,
                        bulkMailAutoAttachFolderId: bulkMailAutoAttachFolderIdInput,
                        emailLogViewerRole: emailLogViewerRoleInput,
                        credentialEmailEnabled: credentialEmailEnabledInput,
                        credentialEmailFrom: credentialEmailFromInput,
                        credentialEmailSubject: credentialEmailSubjectInput,
                        credentialEmailBody: credentialEmailBodyInput,
                        publicPortalTrainingMenuEnabled: publicPortalTrainingMenuEnabledInput,
                        publicPortalMembershipMenuEnabled: publicPortalMembershipMenuEnabledInput,
                        publicPortalHeroBadgeEnabled: publicPortalHeroBadgeEnabledInput,
                        publicPortalHeroBadgeLabel: publicPortalHeroBadgeLabelInput,
                        publicPortalPrivacyPolicyUrl: publicPortalPrivacyPolicyUrlInput,
                        publicPortalHeroTitle: publicPortalHeroTitleInput,
                        publicPortalHeroDescriptionEnabled: publicPortalHeroDescriptionEnabledInput,
                        publicPortalHeroDescription: publicPortalHeroDescriptionInput,
                        publicPortalMembershipBadgeEnabled: publicPortalMembershipBadgeEnabledInput,
                        publicPortalMembershipBadgeLabel: publicPortalMembershipBadgeLabelInput,
                        publicPortalMembershipTitleEnabled: publicPortalMembershipTitleEnabledInput,
                        publicPortalMembershipTitle: publicPortalMembershipTitleInput,
                        publicPortalMembershipDescriptionEnabled: publicPortalMembershipDescriptionEnabledInput,
                        publicPortalMembershipDescription: publicPortalMembershipDescriptionInput,
                        publicPortalMembershipCtaLabel: publicPortalMembershipCtaLabelInput,
                        publicPortalCompletionGuidanceVisible: publicPortalCompletionGuidanceVisibleInput,
                        publicPortalCompletionGuidanceTemplateIdWhenCredentialSent: publicPortalCompletionGuidanceTemplateIdWhenCredentialSentInput,
                        publicPortalCompletionGuidanceTemplateIdWhenCredentialNotSent: publicPortalCompletionGuidanceTemplateIdWhenCredentialNotSentInput,
                        publicPortalCompletionLoginInfoBlockVisible: publicPortalCompletionLoginInfoBlockVisibleInput,
                        publicPortalCompletionLoginInfoVisible: publicPortalCompletionLoginInfoVisibleInput,
                        publicPortalCompletionLoginInfoTemplateIdWhenCredentialSent: publicPortalCompletionLoginInfoTemplateIdWhenCredentialSentInput,
                        publicPortalCompletionLoginInfoTemplateIdWhenCredentialNotSent: publicPortalCompletionLoginInfoTemplateIdWhenCredentialNotSentInput,
                        publicPortalTrainingBadgeEnabled: publicPortalTrainingBadgeEnabledInput,
                        publicPortalTrainingBadgeLabel: publicPortalTrainingBadgeLabelInput,
                        publicPortalTrainingTitleEnabled: publicPortalTrainingTitleEnabledInput,
                        publicPortalTrainingTitle: publicPortalTrainingTitleInput,
                        publicPortalTrainingDescriptionEnabled: publicPortalTrainingDescriptionEnabledInput,
                        publicPortalTrainingDescription: publicPortalTrainingDescriptionInput,
                        publicPortalTrainingCtaLabel: publicPortalTrainingCtaLabelInput,
                        publicPortalMemberUpdateMenuEnabled: publicPortalMemberUpdateMenuEnabledInput,
                        publicPortalMemberUpdateBadgeEnabled: publicPortalMemberUpdateBadgeEnabledInput,
                        publicPortalMemberUpdateBadgeLabel: publicPortalMemberUpdateBadgeLabelInput,
                        publicPortalMemberUpdateTitleEnabled: publicPortalMemberUpdateTitleEnabledInput,
                        publicPortalMemberUpdateTitle: publicPortalMemberUpdateTitleInput,
                        publicPortalMemberUpdateDescriptionEnabled: publicPortalMemberUpdateDescriptionEnabledInput,
                        publicPortalMemberUpdateDescription: publicPortalMemberUpdateDescriptionInput,
                        publicPortalMemberUpdateCtaLabel: publicPortalMemberUpdateCtaLabelInput,
                        publicPortalWithdrawalMenuEnabled: publicPortalWithdrawalMenuEnabledInput,
                        publicPortalWithdrawalBadgeEnabled: publicPortalWithdrawalBadgeEnabledInput,
                        publicPortalWithdrawalBadgeLabel: publicPortalWithdrawalBadgeLabelInput,
                        publicPortalWithdrawalTitleEnabled: publicPortalWithdrawalTitleEnabledInput,
                        publicPortalWithdrawalTitle: publicPortalWithdrawalTitleInput,
                        publicPortalWithdrawalDescriptionEnabled: publicPortalWithdrawalDescriptionEnabledInput,
                        publicPortalWithdrawalDescription: publicPortalWithdrawalDescriptionInput,
                        publicPortalWithdrawalCtaLabel: publicPortalWithdrawalCtaLabelInput,
                        withdrawalConfirmationItems: withdrawalConfirmationItemsInput,
                        // v265: 個人・賛助会員メール ON/OFF
                        indSuppEmailEnabled: indSuppEmailEnabledInput,
                        // v265: 事業所メール設定
                        bizRepEmailEnabled: bizRepEmailEnabledInput,
                        bizRepEmailSubject: bizRepEmailSubjectInput,
                        bizRepEmailBody: bizRepEmailBodyInput,
                        bizStaffEmailEnabled: bizStaffEmailEnabledInput,
                        bizStaffEmailSubject: bizStaffEmailSubjectInput,
                        bizStaffEmailBody: bizStaffEmailBodyInput,
                        staffAddStaffEmailEnabled: staffAddStaffEmailEnabledInput,
                        staffAddStaffEmailSubject: staffAddStaffEmailSubjectInput,
                        staffAddStaffEmailBody: staffAddStaffEmailBodyInput,
                        staffAddRepEmailEnabled: staffAddRepEmailEnabledInput,
                        staffAddRepEmailSubject: staffAddRepEmailSubjectInput,
                        staffAddRepEmailBody: staffAddRepEmailBodyInput,
                        // v369: 変更申請ワークフローメール
                        applicationReceiptEnabled: applicationReceiptEnabledInput,
                        applicationReceiptSubject: applicationReceiptSubjectInput,
                        applicationReceiptBody: applicationReceiptBodyInput,
                        approvalNotificationEnabled: approvalNotificationEnabledInput,
                        approvalNotificationSubject: approvalNotificationSubjectInput,
                        approvalNotificationBody: approvalNotificationBodyInput,
                        rejectionNotificationEnabled: rejectionNotificationEnabledInput,
                        rejectionNotificationSubject: rejectionNotificationSubjectInput,
                        rejectionNotificationBody: rejectionNotificationBodyInput,
                        chatMembershipNotificationEnabled: chatMembershipNotificationEnabledInput,
                        chatMembershipRequestEnabled: chatMembershipRequestEnabledInput,
                        chatMembershipFinalEnabled: chatMembershipFinalEnabledInput,
                        chatMembershipAnomalyEnabled: chatMembershipAnomalyEnabledInput,
                        chatMembershipRequestBody: chatMembershipRequestBodyInput,
                        chatMembershipFinalBody: chatMembershipFinalBodyInput,
                        chatMembershipAnomalyBody: chatMembershipAnomalyBodyInput,
                        // v376.43 (Phase B): 従来ハードコード6メールの件名/本文
                        trainingApplyReceiptSubject: trainingApplyReceiptSubjectInput,
                        trainingApplyReceiptBody: trainingApplyReceiptBodyInput,
                        trainingReminderSubject: trainingReminderSubjectInput,
                        trainingReminderBody: trainingReminderBodyInput,
                        authOtpSubject: authOtpSubjectInput,
                        authOtpBody: authOtpBodyInput,
                        memberUpdateConfirmSubject: memberUpdateConfirmSubjectInput,
                        memberUpdateConfirmBody: memberUpdateConfirmBodyInput,
                        withdrawalConfirmSubject: withdrawalConfirmSubjectInput,
                        withdrawalConfirmBody: withdrawalConfirmBodyInput,
                        passwordResetSubject: passwordResetSubjectInput,
                        passwordResetBody: passwordResetBodyInput,
                        loginIdChangedSubject: loginIdChangedSubjectInput,
                        loginIdChangedBody: loginIdChangedBodyInput,
                        contactEmailChangedSubject: contactEmailChangedSubjectInput,
                        contactEmailChangedBody: contactEmailChangedBodyInput,
                        mailDeliveryState: mailDeliveryStateInput,
                        mailRedirectAllowlist: mailRedirectAllowlistInput,
                        trainingApplyReceiptEnabled: trainingApplyReceiptEnabledInput,
                        trainingReminderEnabled: trainingReminderEnabledInput,
                        bulkMailEnabled: bulkMailEnabledInput,
                        authOtpEnabled: authOtpEnabledInput,
                        memberUpdateConfirmEnabled: memberUpdateConfirmEnabledInput,
                        withdrawalConfirmEnabled: withdrawalConfirmEnabledInput,
                        passwordResetEnabled: passwordResetEnabledInput,
                        loginIdChangedEnabled: loginIdChangedEnabledInput,
                        contactEmailChangedEnabled: contactEmailChangedEnabledInput,
                      };
                      const saved = await api.updateSystemSettings(buildSystemSettingsPatch(systemSettingsBaseline, candidate));
                      setSystemSettingsBaseline(saved);
                      setDefaultBusinessStaffLimit(saved.defaultBusinessStaffLimit);
                      setGlobalLimitInput(String(saved.defaultBusinessStaffLimit));
                      setTrainingHistoryLookbackMonths(saved.trainingHistoryLookbackMonths);
                      setHistoryLookbackInput(String(saved.trainingHistoryLookbackMonths));
                      setAnnualFeePaymentGuidance(saved.annualFeePaymentGuidance);
                      setAnnualFeePaymentGuidanceInput(saved.annualFeePaymentGuidance);
                      setAnnualFeeTransferAccount(saved.annualFeeTransferAccount);
                      setAnnualFeeTransferAccountInput(saved.annualFeeTransferAccount);
                      setMemberTypeMaster(saved.memberTypes);
                      applyMemberTypeAnnualFeesToInputs(saved.memberTypeAnnualFees);
                      setMembershipFeePublicVisibleInput(saved.membershipFeePublicVisible ?? true);
                      setMembershipFeeNoteInput(saved.membershipFeeNote ?? '');
                      const tdfSaved = saved.trainingDefaultFieldConfig ?? { ...DEFAULT_FIELD_CONFIG };
                      setTrainingDefaultFieldConfig(tdfSaved);
                      setTrainingDefaultFieldConfigInput(tdfSaved);
                      setBulkMailAutoAttachFolderIdInput(saved.bulkMailAutoAttachFolderId ?? '');
                      setEmailLogViewerRoleInput(saved.emailLogViewerRole ?? 'MASTER');
                      setCredentialEmailEnabledInput(saved.credentialEmailEnabled ?? true);
                      setCredentialEmailFromInput(saved.credentialEmailFrom ?? '');
                      setCredentialEmailSubjectInput(saved.credentialEmailSubject ?? '');
                      setCredentialEmailBodyInput(saved.credentialEmailBody ?? '');
                      setPublicPortalTrainingMenuEnabledInput(saved.publicPortalTrainingMenuEnabled ?? true);
                      setPublicPortalMembershipMenuEnabledInput(saved.publicPortalMembershipMenuEnabled ?? true);
                      setPublicPortalHeroBadgeEnabledInput(saved.publicPortalHeroBadgeEnabled ?? PUBLIC_PORTAL_DEFAULTS.heroBadgeEnabled);
                      setPublicPortalHeroBadgeLabelInput(saved.publicPortalHeroBadgeLabel ?? '');
                      setPublicPortalPrivacyPolicyUrlInput(saved.publicPortalPrivacyPolicyUrl ?? PUBLIC_PORTAL_DEFAULTS.privacyPolicyUrl);
                      setPublicPortalHeroTitleInput(saved.publicPortalHeroTitle ?? '');
                      setPublicPortalHeroDescriptionEnabledInput(saved.publicPortalHeroDescriptionEnabled ?? PUBLIC_PORTAL_DEFAULTS.heroDescriptionEnabled);
                      setPublicPortalHeroDescriptionInput(saved.publicPortalHeroDescription ?? '');
                      setPublicPortalMembershipBadgeEnabledInput(saved.publicPortalMembershipBadgeEnabled ?? PUBLIC_PORTAL_DEFAULTS.membershipBadgeEnabled);
                      setPublicPortalMembershipBadgeLabelInput(saved.publicPortalMembershipBadgeLabel ?? '');
                      setPublicPortalMembershipTitleEnabledInput(saved.publicPortalMembershipTitleEnabled ?? PUBLIC_PORTAL_DEFAULTS.membershipTitleEnabled);
                      setPublicPortalMembershipTitleInput(saved.publicPortalMembershipTitle ?? '');
                      setPublicPortalMembershipDescriptionEnabledInput(saved.publicPortalMembershipDescriptionEnabled ?? PUBLIC_PORTAL_DEFAULTS.membershipDescriptionEnabled);
                      setPublicPortalMembershipDescriptionInput(saved.publicPortalMembershipDescription ?? '');
                      setPublicPortalMembershipCtaLabelInput(saved.publicPortalMembershipCtaLabel ?? '');
                      setPublicPortalCompletionGuidanceVisibleInput(saved.publicPortalCompletionGuidanceVisible ?? PUBLIC_PORTAL_DEFAULTS.completionGuidanceVisible);
                      setPublicPortalCompletionGuidanceTemplateIdWhenCredentialSentInput(saved.publicPortalCompletionGuidanceTemplateIdWhenCredentialSent ?? '');
                      setPublicPortalCompletionGuidanceTemplateIdWhenCredentialNotSentInput(saved.publicPortalCompletionGuidanceTemplateIdWhenCredentialNotSent ?? '');
                      setPublicPortalCompletionLoginInfoBlockVisibleInput(saved.publicPortalCompletionLoginInfoBlockVisible ?? PUBLIC_PORTAL_DEFAULTS.completionLoginInfoBlockVisible);
                      setPublicPortalCompletionLoginInfoVisibleInput(saved.publicPortalCompletionLoginInfoVisible ?? PUBLIC_PORTAL_DEFAULTS.completionLoginInfoVisible);
                      setPublicPortalCompletionLoginInfoTemplateIdWhenCredentialSentInput(saved.publicPortalCompletionLoginInfoTemplateIdWhenCredentialSent ?? '');
                      setPublicPortalCompletionLoginInfoTemplateIdWhenCredentialNotSentInput(saved.publicPortalCompletionLoginInfoTemplateIdWhenCredentialNotSent ?? '');
                      setScreenTextTemplates(saved.screenTextTemplates ?? []);
                      setSavedScreenTextTemplateIds(screenTextTemplateIdsOf(saved));
                      setScreenTextTemplateWarnings(saved.screenTextTemplateWarnings ?? []);
                      setPublicPortalTrainingBadgeEnabledInput(saved.publicPortalTrainingBadgeEnabled ?? PUBLIC_PORTAL_DEFAULTS.trainingBadgeEnabled);
                      setPublicPortalTrainingBadgeLabelInput(saved.publicPortalTrainingBadgeLabel ?? '');
                      setPublicPortalTrainingTitleEnabledInput(saved.publicPortalTrainingTitleEnabled ?? PUBLIC_PORTAL_DEFAULTS.trainingTitleEnabled);
                      setPublicPortalTrainingTitleInput(saved.publicPortalTrainingTitle ?? '');
                      setPublicPortalTrainingDescriptionEnabledInput(saved.publicPortalTrainingDescriptionEnabled ?? PUBLIC_PORTAL_DEFAULTS.trainingDescriptionEnabled);
                      setPublicPortalTrainingDescriptionInput(saved.publicPortalTrainingDescription ?? '');
                      setPublicPortalTrainingCtaLabelInput(saved.publicPortalTrainingCtaLabel ?? '');
                      setPublicPortalMemberUpdateMenuEnabledInput(saved.publicPortalMemberUpdateMenuEnabled ?? PUBLIC_PORTAL_DEFAULTS.memberUpdateMenuEnabled);
                      setPublicPortalMemberUpdateBadgeEnabledInput(saved.publicPortalMemberUpdateBadgeEnabled ?? PUBLIC_PORTAL_DEFAULTS.memberUpdateBadgeEnabled);
                      setPublicPortalMemberUpdateBadgeLabelInput(saved.publicPortalMemberUpdateBadgeLabel ?? '');
                      setPublicPortalMemberUpdateTitleEnabledInput(saved.publicPortalMemberUpdateTitleEnabled ?? PUBLIC_PORTAL_DEFAULTS.memberUpdateTitleEnabled);
                      setPublicPortalMemberUpdateTitleInput(saved.publicPortalMemberUpdateTitle ?? '');
                      setPublicPortalMemberUpdateDescriptionEnabledInput(saved.publicPortalMemberUpdateDescriptionEnabled ?? PUBLIC_PORTAL_DEFAULTS.memberUpdateDescriptionEnabled);
                      setPublicPortalMemberUpdateDescriptionInput(saved.publicPortalMemberUpdateDescription ?? '');
                      setPublicPortalMemberUpdateCtaLabelInput(saved.publicPortalMemberUpdateCtaLabel ?? '');
                      setPublicPortalWithdrawalMenuEnabledInput(saved.publicPortalWithdrawalMenuEnabled ?? PUBLIC_PORTAL_DEFAULTS.withdrawalMenuEnabled);
                      setPublicPortalWithdrawalBadgeEnabledInput(saved.publicPortalWithdrawalBadgeEnabled ?? PUBLIC_PORTAL_DEFAULTS.withdrawalBadgeEnabled);
                      setPublicPortalWithdrawalBadgeLabelInput(saved.publicPortalWithdrawalBadgeLabel ?? '');
                      setPublicPortalWithdrawalTitleEnabledInput(saved.publicPortalWithdrawalTitleEnabled ?? PUBLIC_PORTAL_DEFAULTS.withdrawalTitleEnabled);
                      setPublicPortalWithdrawalTitleInput(saved.publicPortalWithdrawalTitle ?? '');
                      setPublicPortalWithdrawalDescriptionEnabledInput(saved.publicPortalWithdrawalDescriptionEnabled ?? PUBLIC_PORTAL_DEFAULTS.withdrawalDescriptionEnabled);
                      setPublicPortalWithdrawalDescriptionInput(saved.publicPortalWithdrawalDescription ?? '');
                      setPublicPortalWithdrawalCtaLabelInput(saved.publicPortalWithdrawalCtaLabel ?? '');
                      setWithdrawalConfirmationItemsInput(normalizeWithdrawalConfirmationItems(saved.withdrawalConfirmationItems));
                      setMailDeliveryStateInput(resolveMailDeliveryState(saved));
                      setMailRedirectAllowlistInput(saved.mailRedirectAllowlist ?? '');
                      setTrainingApplyReceiptEnabledInput(saved.trainingApplyReceiptEnabled ?? true);
                      setTrainingReminderEnabledInput(saved.trainingReminderEnabled ?? true);
                      setBulkMailEnabledInput(saved.bulkMailEnabled ?? true);
                      setAuthOtpEnabledInput(saved.authOtpEnabled ?? true);
                      setMemberUpdateConfirmEnabledInput(saved.memberUpdateConfirmEnabled ?? true);
                      setWithdrawalConfirmEnabledInput(saved.withdrawalConfirmEnabled ?? true);
                      setPasswordResetEnabledInput(saved.passwordResetEnabled ?? true);
                      setLoginIdChangedEnabledInput(saved.loginIdChangedEnabled ?? true);
                      setContactEmailChangedEnabledInput(saved.contactEmailChangedEnabled ?? true);
                      // v376.86: 規程の変更（追加・編集・削除・並べ替え）も同じ保存でまとめて送る。
                      // GAS は 1 往復 1.8〜5 秒かかるため、件数によらず 1 回にまとめる。
                      if (regulationsHasChanges) {
                        const original = new Map<string, Regulation>(regulations.map((r) => [r.id, r] as [string, Regulation]));
                        const upserts = regulationsView
                          .filter((r) => {
                            const before = original.get(r.id);
                            if (!before) return true; // 画面で追加した行
                            return before.title !== r.title || before.body !== r.body
                              || before.kind !== r.kind || before.target !== r.target
                              || before.sortOrder !== r.sortOrder || before.published !== r.published
                              || before.linkUrl !== r.linkUrl || before.linkLabel !== r.linkLabel
                              || before.effectiveDate !== r.effectiveDate;
                          })
                          .map((r) => ({
                            op: 'upsert' as const,
                            item: r.id.startsWith('new-') ? { ...r, id: '' } : r,
                          }));
                        const deletes = regulationsDeleted.map((id) => ({ op: 'delete' as const, item: { id } }));
                        const changes = [...upserts, ...deletes];
                        if (changes.length > 0) {
                          await api.saveRegulationsBatch(changes, regulationOpIds.idFor(JSON.stringify(changes)));
                          regulationOpIds.reset();
                        }
                        discardRegulationChanges();
                        await loadRegulations();
                      }
                      setSettingsIsDirty(false);
                      alert('設定を保存しました。');
                    } catch (e) {
                      alert(e instanceof Error ? e.message : '設定の保存に失敗しました。');
                    } finally {
                      setSettingsBusy(false);
                    }
                  })}
                  className="px-8 py-2.5 rounded-xl bg-primary-600 hover:bg-primary-700 active:bg-primary-800 text-white font-semibold text-base disabled:opacity-50 transition-colors shadow-sm"
                >{settingsBusy ? '保存中...' : settingsIsDirty ? '設定を保存' : '変更なし'}</button>
              </div>
            </div>
          </div>
        </div>{/* /右コンテンツ */}
      </div>{/* /2カラム */}
        </div>
      );
    }

    if (currentView === 'system-permissions') {
      if (userRole !== 'ADMIN' || !['MASTER', 'ADMIN'].includes(adminPermissionLevel || '')) {
        return <div className="text-red-500 p-4">管理者ページへのアクセス権限がありません。</div>;
      }
      return renderSystemPermissionPage();
    }

    // TRD §1.3.2: 残す画面は renderKeepAliveView で描き、ここでは印だけを返す（描画の場所で隠した画面と一緒に出す）
    if (isKeepAliveView(currentView)) {
      return KEEP_ALIVE_SLOT;
    }

    if (currentView === 'training-manage') {
      if (userRole !== 'ADMIN' || !['MASTER', 'ADMIN', 'TRAINING_MANAGER', 'TRAINING_REGISTRAR'].includes(adminPermissionLevel || '')) {
        return <div className="text-red-500 p-4">管理者ページへのアクセス権限がありません。</div>;
      }
      if (trainingManagementLoading && !trainingManagementLoaded) {
        return (
          <div className="flex flex-col items-center justify-center h-64 text-slate-500">
            <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary-500 mb-4"></div>
            <p>研修管理データを読み込み中です...</p>
          </div>
        );
      }
      if (trainingManagementError && !trainingManagementLoaded) {
        return <div className="text-red-500 p-4 border border-red-200 bg-red-50 rounded">{trainingManagementError}</div>;
      }
      // 2026-11-02（docs/319 §5.9）: 研修の削除・復元は、編集範囲が「自分の研修のみ」のロールには出さない（サーバーも同じ条件で止める）。
      // ロール視点プレビュー中はそのロールの見え方にする。
      const canDeleteTraining = !!effectiveRbac && (effectiveRbac.isMaster || effectiveRbac.trainingEditScope === 'ALL');
      // 2026-11-02（operator 決定）: 研修登録者は自分が登録した研修だけ操作できる（他の研修は閲覧のみ）。
      // 判定できないとき（権限情報・ログインIDが無い）は閲覧のみにする。サーバーも同じ条件で止める
      const operatorLoginId = String(effectiveRbac?.loginId || '').trim().toLowerCase();
      const canOperateTraining = (t: Training): boolean => {
        if (!effectiveRbac) return false;
        if (effectiveRbac.isMaster || effectiveRbac.trainingEditScope === 'ALL') return true;
        return !!operatorLoginId && String(t.registrarEmail || '').trim().toLowerCase() === operatorLoginId;
      };
      return (
        <TrainingManagement
          trainings={trainings}
          onSave={handleTrainingSave}
          onDelete={canDeleteTraining ? handleTrainingDelete : undefined}
          onRestore={canDeleteTraining ? handleTrainingRestore : undefined}
          defaultFieldConfig={trainingDefaultFieldConfig}
          canOperateTraining={canOperateTraining}
        />
      );
    }

    // v373.6 (S5): roster-export-legacy view 撤去（旧 RosterExport 削除に伴う）

    return renderMemberView();
  };

  // 管理画面で開ける画面が 1 つも無いとき（一般ロール・画面メニューを外したロール）。
  // 読み込み中のまま止めず、理由と次の操作を示す。プレビュー中は本番でどう見えるかも伝える。
  const renderNoAdminAccess = () => {
    const inPreview = previewRoleId !== null;
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-sm" role="status">
        <h2 className="text-lg font-bold text-slate-900">利用できる管理画面がありません</h2>
        {inPreview ? (
          <p className="mt-3 text-sm leading-7 text-slate-700">
            「{previewedRole?.roleName || 'このロール'}」ロールで使える管理画面はありません。
            本番では、このロールの人は管理画面に入れず、会員マイページ（ログインID・パスワード）を使います。
          </p>
        ) : (
          <p className="mt-3 text-sm leading-7 text-slate-700">
            このアカウントで使える管理画面はありません。権限の設定については、管理者（MASTER）にお問い合わせください。
          </p>
        )}
        <button
          type="button"
          onClick={inPreview ? () => handleSelectPreviewRole(null) : handleLogoutClick}
          className="mt-5 inline-flex min-h-[44px] items-center rounded-full bg-slate-800 px-5 text-sm font-semibold text-white hover:bg-slate-700"
        >
          {inPreview ? 'プレビューを終了' : 'ログアウト'}
        </button>
      </div>
    );
  };

  // 会員マイページの表示（研修申込・プロフィール）。会員 split はここだけを描く。
  const renderMemberView = () => {
    // 管理 split は会員マイページを表示しない（v250 確定・管理と会員の完全分離）。
    // 管理 split には会員データ取得の API が無く、ここへ来ても表示できない。
    // ビルド時の定数で閉じると、会員マイページ一式（HEIC 変換 1.3MB を含む）が管理バンドルから落ちる。
    if (import.meta.env.VITE_APP === 'admin') {
      return renderNoAdminAccess();
    }
    if (!memberPortalLoaded) {
      return (
        <div className="flex flex-col items-center justify-center h-64 text-slate-500">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary-500 mb-4"></div>
          <p>必要なデータを読み込み中です...</p>
        </div>
      );
    }
    if (currentView === 'training-apply') {
      if (!currentUser) {
        return <div className="p-8 text-center text-slate-500">会員データが見つかりません。</div>;
      }
      return (
        <TrainingApply
          member={currentUser}
          activeStaffId={currentIdentity?.staffId}
          trainings={trainings}
          historyLookbackMonths={trainingHistoryLookbackMonths}
          onApply={handleTrainingApply}
          onCancel={handleTrainingCancel}
          onRefresh={refreshAllData}
        />
      );
    }

    if (!currentUser) {
      return <div className="p-8 text-center text-slate-500">会員データが見つかりません。</div>;
    }

    return (
      <MemberForm
        initialMember={currentUser}
        activeStaffId={currentIdentity?.staffId}
        activeStaffRole={currentIdentity?.staffRole}
        loginId={authenticatedContext?.memberPortalLoginId || memberLoginId}
        isAdmin={userRole === 'ADMIN'}
        defaultBusinessStaffLimit={defaultBusinessStaffLimit}
        historyLookbackMonths={trainingHistoryLookbackMonths}
        annualFeePaymentGuidance={annualFeePaymentGuidance}
        annualFeeTransferAccount={annualFeeTransferAccount}
        trainings={trainings}
        onSave={handleMemberSave}
        onLogout={logout}
      />
    );
  };

  return (
    <div className="flex flex-col h-screen overflow-hidden bg-slate-50 font-sans">
      <ConnectionRetryNotice />
      {/* docs/246 View-as-role: MASTER 本人のみ表示（プレビュー中も実 isMaster を見るので退出可能） */}
      {isAuthenticated && isAdminShell && userRole === 'ADMIN' && !!adminSessionRbac?.isMaster && (
        <RolePreviewBar
          roles={previewRoles}
          loading={previewRolesLoading}
          previewRoleId={previewRoleId}
          onRequestRoles={loadPreviewRoles}
          onSelectRole={handleSelectPreviewRole}
          menuRegistryCount={previewMenuRegistry?.length}
        />
      )}
      <div className="flex flex-1 min-h-0 overflow-hidden">
      {isAuthenticated && (
        <Sidebar
          currentView={currentView}
          onChangeView={handleViewChange}
          role={userRole}
          currentUser={currentUser}
          currentStaffName={
            currentIdentity?.staffId && currentUser?.staff
              ? (currentUser.staff.find(s => s.id === currentIdentity.staffId)?.name || '')
              : ''
          }
          memberPageTypeLabel={memberPageTypeLabel}
          showAdminPage={userRole === 'ADMIN'}
          showMemberPages={!isAdminShell}
          adminPermissionLevel={adminPermissionLevel}
          isMaster={effectiveRbac?.isMaster}
          allowedMenus={effectiveRbac?.allowedMenus}
          roleName={effectiveRbac?.roleName}
          adminPersonName={adminSessionRbac?.personName}
          pendingChangeRequestCount={pendingChangeRequestCount}
          onLogout={handleLogoutClick}
          mobileOpen={mobileMenuOpen}
          onMobileClose={() => setMobileMenuOpen(false)}
        />
      )}
      <main className="flex-1 min-w-0 p-4 md:p-8 overflow-y-auto relative overscroll-contain">
        {/* Mobile hamburger — only shown when authenticated and sidebar is closed */}
        {isAuthenticated && (
          <button
            type="button"
            aria-label="メニューを開く"
            onClick={() => setMobileMenuOpen(true)}
            className="md:hidden mb-3 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-slate-300 bg-white px-3 text-slate-700 shadow-sm hover:bg-slate-50"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
            <span className="ml-2 text-sm font-medium">メニュー</span>
          </button>
        )}
        {/* v319: パンくずリスト（管理者ビューのみ） */}
        {isAuthenticated && userRole === 'ADMIN' && BREADCRUMB_MAP[currentView] && (
          <nav aria-label="パンくず" className="mb-4 flex items-center gap-1.5 text-xs text-slate-400">
            <span>{BREADCRUMB_MAP[currentView].group}</span>
            <span aria-hidden="true">›</span>
            <span className="font-medium text-slate-600">{BREADCRUMB_MAP[currentView].label}</span>
          </nav>
        )}
        {(() => {
          const content = renderContent();
          const showKept = content === KEEP_ALIVE_SLOT;
          // 描画のときに今の画面も足す（状態をそろえるのを待たずに 1 回目から出す）
          const views = keepAliveEnabled && import.meta.env.VITE_APP !== 'member'
            ? (isKeepAliveView(currentView) && !keptViews.includes(currentView) ? [...keptViews, currentView] : keptViews)
            : [];
          return (
            <div className="max-w-6xl mx-auto">
              {showKept ? null : content}
              {showKept && keptViewRefreshStates[currentView] === 'refreshing' && (
                <p role="status" className="mb-2 text-xs text-slate-500">最新の内容に更新しています…</p>
              )}
              {showKept && keptViewRefreshStates[currentView] === 'failed' && (
                <div role="status" className="mb-4 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-3">
                  最新の内容を確認できませんでした（前の内容を表示中）。画面の再読み込みボタンか、ブラウザの再読み込みで取り直してください。
                </div>
              )}
              {views.map((view) => (
                <KeptViewFrame
                  key={`${view}:${previewRoleId ?? ''}`}
                  view={view}
                  active={showKept && view === currentView}
                  onLoaded={handleKeptViewLoaded}
                  onRefreshState={setKeptViewRefreshState}
                >
                  {renderKeepAliveView(view)}
                </KeptViewFrame>
              ))}
            </div>
          );
        })()}
        {/* v363.2: 会員詳細モーダル（新タブ方式は GAS DOMAIN 認証で動かないため dialog 方式に変更） */}
        {memberDetailModalOpen && (() => {
          const targetMember = selectedMemberForDetailId
            ? (members.find(m => m.id === selectedMemberForDetailId) || selectedMemberForDetailSnapshot)
            : null;
          if (!targetMember) {
            return (
              <div
                className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
                onClick={closeMemberDetailModal}
              >
                <div className="bg-white rounded-xl p-6 max-w-md text-red-600" onClick={(e) => e.stopPropagation()}>
                  会員データが見つかりません。
                  <button onClick={closeMemberDetailModal} className="ml-4 px-3 py-1 border rounded">閉じる</button>
                </div>
              </div>
            );
          }
          return (
            <div
              className="fixed inset-0 z-50 bg-slate-900/50 flex items-start justify-center p-2 sm:p-4 overflow-y-auto"
              onClick={closeMemberDetailModal}
              role="dialog"
              aria-modal="true"
              aria-label={`${(targetMember.lastName || '') + (targetMember.firstName || '') || targetMember.officeName || '会員'} の詳細`}
            >
              <div
                className="bg-white rounded-xl shadow-2xl w-full max-w-5xl my-4 max-h-[calc(100dvh-2rem)] overflow-y-auto"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="sticky top-0 bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between z-10">
                  <h2 className="text-base sm:text-lg font-bold text-slate-800 truncate">
                    会員詳細 — {(targetMember.lastName || '') + (targetMember.firstName || '') || targetMember.officeName || '(未設定)'}
                  </h2>
                  <button
                    type="button"
                    onClick={closeMemberDetailModal}
                    aria-label="閉じる"
                    className="ml-2 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                </div>
                <div className="p-4 sm:p-6">
                  <MemberDetailAdmin
                    member={targetMember}
                    businessMembers={adminMemberRows.filter(r => r.memberType === MemberType.BUSINESS)}
                    individualMembers={adminMemberRows.filter(r => r.memberType !== MemberType.BUSINESS)}
                    onBack={closeMemberDetailModal}
                    onSaved={(updatedMember) => {
                      if (updatedMember) {
                        setMembers((prev) => prev.map((m) => (m.id === updatedMember.id ? updatedMember : m)));
                        setSelectedMemberForDetailSnapshot(updatedMember);
                      }
                      loadAdminDashboardData({ force: true }).catch(() => undefined);
                      loadAppData({ force: true, silent: true }).catch(() => undefined);
                    }}
                    onOpenStaffDetail={(mId, sId) => {
                      setStaffSaveToast(null);
                      setSelectedMemberForDetailId(mId);
                      setSelectedMemberForDetailSnapshot(members.find((member) => member.id === mId) || null);
                      setSelectedStaffForDetail({ memberId: mId, staffId: sId });
                      setMemberDetailModalOpen(false);
                      setCurrentView('staff-detail');
                    }}
                    onActionDone={setMemberActionNotice}
                  />
                </div>
              </div>
            </div>
          );
        })()}
        <dialog
          ref={annualFeeLeaveDialogRef}
          onClose={() => {
            if (pendingAnnualFeeAction && annualFeeLeaveDialogRef.current?.returnValue !== 'confirm') {
              setPendingAnnualFeeAction(null);
            }
          }}
          className="w-full max-w-md rounded-2xl border border-slate-200 p-0 shadow-2xl backdrop:bg-slate-900/30"
        >
          <div className="p-6 space-y-4">
            <div>
              <h3 className="text-lg font-bold text-slate-800">未保存の変更があります</h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                年会費一覧の変更が保存されていません。このまま移動すると未保存の入力は破棄されます。
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={cancelPendingAnnualFeeAction}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={confirmPendingAnnualFeeAction}
                className="px-4 py-2 rounded-lg bg-amber-600 text-white hover:bg-amber-700"
              >
                破棄して移動
              </button>
            </div>
          </div>
        </dialog>
      </main>
      </div>
    </div>
  );
};

export default App;
