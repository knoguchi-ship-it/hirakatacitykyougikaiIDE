// 公開ポータルの画面の設定（見出し・説明・ボタン名・案内文・メニューの表示）。
// 2026-11-29 docs/332 §14.5: API の応答・doGet の埋め込み・表示の後の取り直しの 3 か所が同じ詰め替えを使う（写しを作らない）。
// 2026-10-25 docs/313: 文面はここに持たない。DB（T_システム設定・T_画面文テンプレート）が正本で、読み込むまでは描画しない。
// ここにあるのは表示する・しないの初期の形だけ。
import type { Regulation } from '../types';
import { DEFAULT_WITHDRAWAL_CONFIRMATION_ITEMS, normalizeWithdrawalConfirmationItems, type WithdrawalConfirmationItem } from '../shared/withdrawalConfirmation';

export type PublicPortalContentSettings = {
  regulations: Regulation[];
  membershipFeeVisible: boolean;
  membershipFeeNote: string;
  /** プライバシーポリシーの掲載先。空ならリンクを出さない。 */
  privacyPolicyUrl: string;
  heroBadgeEnabled: boolean;
  heroBadgeLabel: string;
  heroTitle: string;
  heroDescriptionEnabled: boolean;
  heroDescription: string;
  membershipBadgeEnabled: boolean;
  membershipBadgeLabel: string;
  membershipTitleEnabled: boolean;
  membershipTitle: string;
  membershipDescriptionEnabled: boolean;
  membershipDescription: string;
  membershipCtaLabel: string;
  completionGuidanceVisible: boolean;
  completionGuidanceBodyWhenCredentialSent: string;
  completionGuidanceBodyWhenCredentialNotSent: string;
  completionLoginInfoBlockVisible: boolean;
  completionLoginInfoVisible: boolean;
  completionLoginInfoBodyWhenCredentialSent: string;
  completionLoginInfoBodyWhenCredentialNotSent: string;
  credentialEmailEnabled: boolean;
  trainingBadgeEnabled: boolean;
  trainingBadgeLabel: string;
  trainingTitleEnabled: boolean;
  trainingTitle: string;
  trainingDescriptionEnabled: boolean;
  trainingDescription: string;
  trainingCtaLabel: string;
  memberUpdateMenuEnabled: boolean;
  memberUpdateBadgeEnabled: boolean;
  memberUpdateBadgeLabel: string;
  memberUpdateTitleEnabled: boolean;
  memberUpdateTitle: string;
  memberUpdateDescriptionEnabled: boolean;
  memberUpdateDescription: string;
  memberUpdateCtaLabel: string;
  withdrawalMenuEnabled: boolean;
  withdrawalBadgeEnabled: boolean;
  withdrawalBadgeLabel: string;
  withdrawalTitleEnabled: boolean;
  withdrawalTitle: string;
  withdrawalDescriptionEnabled: boolean;
  withdrawalDescription: string;
  withdrawalCtaLabel: string;
  withdrawalConfirmationItems: WithdrawalConfirmationItem[];
};

/** サーバーの設定の応答（getPublicPortalSettings の data・埋め込みの settings・取り直しの settings は同じ形） */
export type PublicPortalSettingsResponse = {
  trainingMenuEnabled?: boolean;
  membershipMenuEnabled?: boolean;
  memberTypes?: unknown;
  masters?: unknown;
} & Partial<Omit<PublicPortalContentSettings, 'withdrawalConfirmationItems'>> & { withdrawalConfirmationItems?: unknown };

export const DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS: PublicPortalContentSettings = {
  regulations: [],
  membershipFeeVisible: true,
  membershipFeeNote: '',
  // 既定は空。URL はコードではなく設定（T_システム設定）で持つ。
  privacyPolicyUrl: '',
  heroBadgeEnabled: false,
  heroBadgeLabel: '',
  heroTitle: '',
  heroDescriptionEnabled: false,
  heroDescription: '',
  membershipBadgeEnabled: true,
  membershipBadgeLabel: '',
  membershipTitleEnabled: true,
  membershipTitle: '',
  membershipDescriptionEnabled: true,
  membershipDescription: '',
  membershipCtaLabel: '',
  completionGuidanceVisible: true,
  completionGuidanceBodyWhenCredentialSent: '',
  completionGuidanceBodyWhenCredentialNotSent: '',
  completionLoginInfoBlockVisible: true,
  completionLoginInfoVisible: true,
  completionLoginInfoBodyWhenCredentialSent: '',
  completionLoginInfoBodyWhenCredentialNotSent: '',
  credentialEmailEnabled: true,
  trainingBadgeEnabled: true,
  trainingBadgeLabel: '',
  trainingTitleEnabled: true,
  trainingTitle: '',
  trainingDescriptionEnabled: true,
  trainingDescription: '',
  trainingCtaLabel: '',
  memberUpdateMenuEnabled: true,
  memberUpdateBadgeEnabled: true,
  memberUpdateBadgeLabel: '',
  memberUpdateTitleEnabled: true,
  memberUpdateTitle: '',
  memberUpdateDescriptionEnabled: true,
  memberUpdateDescription: '',
  memberUpdateCtaLabel: '',
  withdrawalMenuEnabled: true,
  withdrawalBadgeEnabled: true,
  withdrawalBadgeLabel: '',
  withdrawalTitleEnabled: true,
  withdrawalTitle: '',
  withdrawalDescriptionEnabled: true,
  withdrawalDescription: '',
  withdrawalCtaLabel: '',
  withdrawalConfirmationItems: DEFAULT_WITHDRAWAL_CONFIRMATION_ITEMS,
};

/** サーバーの設定の応答を画面の設定に詰め替える。空文字を既定で上書きしない（|| ではなく ??）。 */
export function toPortalContentSettings(v: PublicPortalSettingsResponse): PublicPortalContentSettings {
  const d = DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS;
  return {
    regulations: Array.isArray(v.regulations) ? v.regulations : [],
    membershipFeeVisible: v.membershipFeeVisible ?? d.membershipFeeVisible,
    membershipFeeNote: v.membershipFeeNote ?? d.membershipFeeNote,
    // 空文字を既定で上書きしない。空＝リンクを出さない、が設定の意思。
    privacyPolicyUrl: v.privacyPolicyUrl ?? d.privacyPolicyUrl,
    heroBadgeEnabled: v.heroBadgeEnabled ?? d.heroBadgeEnabled,
    heroBadgeLabel: v.heroBadgeLabel ?? '',
    heroTitle: v.heroTitle ?? '',
    heroDescriptionEnabled: v.heroDescriptionEnabled ?? d.heroDescriptionEnabled,
    heroDescription: v.heroDescription ?? '',
    membershipBadgeEnabled: v.membershipBadgeEnabled ?? d.membershipBadgeEnabled,
    membershipBadgeLabel: v.membershipBadgeLabel ?? '',
    membershipTitleEnabled: v.membershipTitleEnabled ?? d.membershipTitleEnabled,
    membershipTitle: v.membershipTitle ?? '',
    membershipDescriptionEnabled: v.membershipDescriptionEnabled ?? d.membershipDescriptionEnabled,
    membershipDescription: v.membershipDescription ?? '',
    membershipCtaLabel: v.membershipCtaLabel ?? '',
    completionGuidanceVisible: v.completionGuidanceVisible ?? d.completionGuidanceVisible,
    completionGuidanceBodyWhenCredentialSent: v.completionGuidanceBodyWhenCredentialSent ?? '',
    completionGuidanceBodyWhenCredentialNotSent: v.completionGuidanceBodyWhenCredentialNotSent ?? '',
    completionLoginInfoBlockVisible: v.completionLoginInfoBlockVisible ?? d.completionLoginInfoBlockVisible,
    completionLoginInfoVisible: v.completionLoginInfoVisible ?? d.completionLoginInfoVisible,
    completionLoginInfoBodyWhenCredentialSent: v.completionLoginInfoBodyWhenCredentialSent ?? '',
    completionLoginInfoBodyWhenCredentialNotSent: v.completionLoginInfoBodyWhenCredentialNotSent ?? '',
    credentialEmailEnabled: v.credentialEmailEnabled ?? d.credentialEmailEnabled,
    trainingBadgeEnabled: v.trainingBadgeEnabled ?? d.trainingBadgeEnabled,
    trainingBadgeLabel: v.trainingBadgeLabel ?? '',
    trainingTitleEnabled: v.trainingTitleEnabled ?? d.trainingTitleEnabled,
    trainingTitle: v.trainingTitle ?? '',
    trainingDescriptionEnabled: v.trainingDescriptionEnabled ?? d.trainingDescriptionEnabled,
    trainingDescription: v.trainingDescription ?? '',
    trainingCtaLabel: v.trainingCtaLabel ?? '',
    memberUpdateMenuEnabled: v.memberUpdateMenuEnabled ?? d.memberUpdateMenuEnabled,
    memberUpdateBadgeEnabled: v.memberUpdateBadgeEnabled ?? d.memberUpdateBadgeEnabled,
    memberUpdateBadgeLabel: v.memberUpdateBadgeLabel ?? '',
    memberUpdateTitleEnabled: v.memberUpdateTitleEnabled ?? d.memberUpdateTitleEnabled,
    memberUpdateTitle: v.memberUpdateTitle ?? '',
    memberUpdateDescriptionEnabled: v.memberUpdateDescriptionEnabled ?? d.memberUpdateDescriptionEnabled,
    memberUpdateDescription: v.memberUpdateDescription ?? '',
    memberUpdateCtaLabel: v.memberUpdateCtaLabel ?? '',
    withdrawalMenuEnabled: v.withdrawalMenuEnabled ?? d.withdrawalMenuEnabled,
    withdrawalBadgeEnabled: v.withdrawalBadgeEnabled ?? d.withdrawalBadgeEnabled,
    withdrawalBadgeLabel: v.withdrawalBadgeLabel ?? '',
    withdrawalTitleEnabled: v.withdrawalTitleEnabled ?? d.withdrawalTitleEnabled,
    withdrawalTitle: v.withdrawalTitle ?? '',
    withdrawalDescriptionEnabled: v.withdrawalDescriptionEnabled ?? d.withdrawalDescriptionEnabled,
    withdrawalDescription: v.withdrawalDescription ?? '',
    withdrawalCtaLabel: v.withdrawalCtaLabel ?? '',
    withdrawalConfirmationItems: normalizeWithdrawalConfirmationItems(v.withdrawalConfirmationItems),
  };
}
