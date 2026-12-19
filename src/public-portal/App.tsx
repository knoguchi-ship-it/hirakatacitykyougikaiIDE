import React, { useEffect, useRef, useState } from 'react';
import { setMemberTypeMaster } from '../shared/memberTypeMaster';
import { setMasterOptions } from '../shared/masterOptions';
import { PublicTraining } from '../shared/types';
import { callApi } from '../shared/api-base';
import { callWithConnectionRetry } from '../shared/connectionRetry';
import ConnectionRetryNotice from '../components/ConnectionRetryNotice';
import MemberApplicationForm from '../components/application/MemberApplicationForm';
import PublicTrainingList from './components/PublicTrainingList';
import ExternalApplyForm from './components/ExternalApplyForm';
import CancelForm from './components/CancelForm';
import MemberUpdateForm from './components/MemberUpdateForm';
import WithdrawalRequestForm from './components/WithdrawalRequestForm';
import { readDeepLink, consumeDeepLink } from '../utils/deepLink';
import type { PublicBoot } from '../utils/publicBoot';
import { resolveTrainingDeepLink, type PublicRefreshState } from './deepLinkResolve';
import {
  DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS,
  toPortalContentSettings,
  type PublicPortalContentSettings,
  type PublicPortalSettingsResponse,
} from './portalContentSettings';

type View =
  | 'home'
  | 'training-list'
  | 'training-apply'
  | 'training-cancel'
  | 'training-complete'
  | 'member-application'
  | 'member-update'
  | 'withdrawal-request';

// v376.32: ディープリンク ?p=<page> → View マッピング（別名対応・許可制）。
const PAGE_PARAM_TO_VIEW: Partial<Record<string, View>> = {
  'training-list': 'training-list',
  'trainings': 'training-list',
  'member-application': 'member-application',
  'join': 'member-application',
  'member-update': 'member-update',
  'update': 'member-update',
  'withdrawal-request': 'withdrawal-request',
  'withdraw': 'withdrawal-request',
  'training-cancel': 'training-cancel',
  'cancel': 'training-cancel',
};

type PublicBootRefreshResponse = {
  settings: PublicPortalSettingsResponse | null;
  settingsVersion: string;
  trainings: PublicTraining[] | null;
  trainingsVersion: string;
};

// ?t= が埋め込みに無く取り直しを待っている間、これを過ぎても返らなければ「確認できませんでした」と出す（表示の判断だけ。呼び出しは打ち切らない）
const DEEP_LINK_REFRESH_WAIT_LIMIT_MS = 45000;

type PublicAppProps = {
  /** doGet の埋め込み（index.tsx が描画の前に取り出す）。無ければ今までの API の経路で起動する */
  boot?: PublicBoot | null;
};

const PublicApp: React.FC<PublicAppProps> = ({ boot = null }) => {
  const [view, setView] = useState<View>('home');
  const [trainings, setTrainings] = useState<PublicTraining[]>(() => (boot ? boot.trainings : []));
  const [selectedTraining, setSelectedTraining] = useState<PublicTraining | null>(null);
  const [completedApplyId, setCompletedApplyId] = useState<string>('');
  const [trainingConfirmationMailSent, setTrainingConfirmationMailSent] = useState<boolean | null>(false);
  // 埋め込みがあれば読み込み済みから始める（骨組みを 1 フレームも出さない・docs/332 §14.5）
  const [isLoading, setIsLoading] = useState(!boot);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [deepLinkNotice, setDeepLinkNotice] = useState('');
  const [deepLinkWaiting, setDeepLinkWaiting] = useState(false);
  const deepLinkAppliedRef = useRef(false);
  // null = 未確定（ローディング中）。設定確定前は一切描画しない（FOIC防止）
  const [trainingMenuEnabled, setTrainingMenuEnabled] = useState<boolean | null>(() => (boot ? boot.settings.trainingMenuEnabled !== false : null));
  const [membershipMenuEnabled, setMembershipMenuEnabled] = useState<boolean | null>(() => (boot ? boot.settings.membershipMenuEnabled !== false : null));
  const [portalContentSettings, setPortalContentSettings] = useState<PublicPortalContentSettings | null>(
    () => (boot ? toPortalContentSettings(boot.settings as PublicPortalSettingsResponse) : null),
  );
  const [settingsLoadFailed, setSettingsLoadFailed] = useState(false);
  // 表示の後の取り直し（refreshPublicBoot）の状態。埋め込みが無い経路は 'none'
  const [refreshState, setRefreshState] = useState<PublicRefreshState>(boot ? 'pending' : 'none');
  const refreshStartedRef = useRef(false);
  const mainRef = useRef<HTMLElement>(null);
  const isFirstRender = useRef(true);

  const viewTitles: Record<View, string> = {
    'home': 'ポータルトップ',
    'training-list': '研修一覧',
    'training-apply': '研修申込',
    'training-cancel': '申込取消',
    'training-complete': '申込完了',
    'member-application': '新規入会申込',
    'member-update': '会員登録情報変更',
    'withdrawal-request': '退会申込',
  };

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    mainRef.current?.focus();
    setAnnouncement(viewTitles[view]);
    document.title = `${viewTitles[view]} | 枚方市介護支援専門員連絡協議会`;
  }, [view]);

  // 設定の応答（API・取り直し）を画面に入れる。詰め替えは toPortalContentSettings の 1 つ
  const applyPortalSettings = (value: PublicPortalSettingsResponse) => {
    setTrainingMenuEnabled(value.trainingMenuEnabled !== false);
    setMembershipMenuEnabled(value.membershipMenuEnabled !== false);
    // 会員種別（名称・年会費・表示順）は M_会員種別。入会フォームはこの一覧から種別カードを描く
    setMemberTypeMaster(value.memberTypes);
    setMasterOptions(value.masters);
    setPortalContentSettings(toPortalContentSettings(value));
  };

  useEffect(() => {
    if (boot) {
      // 2026-11-29 docs/332 §14: 埋め込みで描いた後に 1 回だけ取り直す。変わっていた方だけ黙って差し替える（「◯分前」は出さない）。
      // 冷えた状態では作り直しを含み 15 秒を超えうるので、自動再試行（callWithConnectionRetry）は通さない
      // （同じ取り直しを重ねない・docs/332 §10.6 F4）。失敗しても画面は埋め込みのまま。
      if (refreshStartedRef.current) return;
      refreshStartedRef.current = true;
      const renderedMs = Math.round(performance.now());
      let settled = false;
      const waitTimer = window.setTimeout(() => {
        if (!settled) setRefreshState((s) => (s === 'pending' ? 'failed' : s));
      }, DEEP_LINK_REFRESH_WAIT_LIMIT_MS);
      callApi<PublicBootRefreshResponse>('refreshPublicBoot', { knownSettingsVersion: boot.settingsVersion, knownTrainingsVersion: boot.trainingsVersion, renderedMs })
        .then((res) => {
          if (res && res.settings) applyPortalSettings(res.settings);
          if (res && Array.isArray(res.trainings)) setTrainings(res.trainings);
          setRefreshState('done');
        })
        .catch((error) => {
          console.warn('refreshPublicBoot failed:', error);
          setRefreshState('failed');
        })
        .finally(() => {
          settled = true;
          window.clearTimeout(waitTimer);
        });
      return;
    }
    const load = async () => {
      try {
        const [trainingsData, portalSettings] = await Promise.allSettled([
          callWithConnectionRetry(() => callApi<PublicTraining[]>('getPublicTrainings')),
          callWithConnectionRetry(() => callApi<PublicPortalSettingsResponse>('getPublicPortalSettings')),
        ]);
        if (trainingsData.status === 'fulfilled') {
          setTrainings(trainingsData.value ?? []);
        } else {
          const msg = trainingsData.reason instanceof Error ? trainingsData.reason.message : String(trainingsData.reason);
          setLoadError(msg || 'データの取得に失敗しました。');
        }
        if (portalSettings.status === 'fulfilled' && portalSettings.value) {
          applyPortalSettings(portalSettings.value);
        } else {
          // 2026-10-25 docs/313: 以前は既定の文面で全メニューを出していた（fail-open）。文面の正本は DB なので、出さずに知らせる
          setSettingsLoadFailed(true);
        }
      } finally {
        setIsLoading(false);
      }
    };
    load();
  }, []);

  // v376.32: ロード完了後に一度だけディープリンク（?t / ?p）を適用する。
  // 2026-11-29 docs/332 §14.2: ?t= が埋め込みの一覧に無いときは、取り直しの結果を待ってから判断する。
  useEffect(() => {
    if (isLoading || deepLinkAppliedRef.current) return;
    const dl = readDeepLink();
    if (dl.trainingId) {
      const result = resolveTrainingDeepLink(dl.trainingId, trainings, refreshState);
      if (result.kind === 'wait') {
        setView('training-list');
        setDeepLinkWaiting(true);
        return;
      }
      deepLinkAppliedRef.current = true;
      consumeDeepLink();
      setDeepLinkWaiting(false);
      if (result.kind === 'apply') {
        setSelectedTraining(result.training);
        setView('training-apply');
      } else if (result.kind === 'external') {
        // 外部申込フォームの研修は内部申込画面を出さず、一覧の外部リンクへ誘導する。
        setView('training-list');
        setDeepLinkNotice('この研修は外部の申込フォームをご利用ください。下の一覧の「申込フォームへ」からお進みください。');
      } else if (result.kind === 'no-online') {
        // 申込URL 無効（オンライン申込を受け付けていない＝閲覧のみ）
        setView('training-list');
        setDeepLinkNotice('この研修は現在オンライン申込を受け付けていません。一覧で内容をご確認ください。');
      } else if (result.kind === 'check-failed') {
        setView('training-list');
        setDeepLinkNotice('研修を確認できませんでした。再読み込みしてください。');
      } else {
        setView('training-list');
        setDeepLinkNotice('指定された研修が見つかりませんでした。受付中の研修からお選びください。');
      }
      return;
    }
    deepLinkAppliedRef.current = true;
    consumeDeepLink();
    if (dl.page) {
      const v = PAGE_PARAM_TO_VIEW[dl.page];
      if (v) setView(v);
    }
  }, [isLoading, trainings, refreshState]);

  const handleApplyClick = (training: PublicTraining) => {
    setDeepLinkNotice('');
    setSelectedTraining(training);
    setView('training-apply');
  };

  const handleApplySuccess = (applyId: string, confirmationMailSent: boolean | null) => {
    setCompletedApplyId(applyId);
    setTrainingConfirmationMailSent(confirmationMailSent);
    setView('training-complete');
  };

  const handleBackToHome = () => {
    setSelectedTraining(null);
    setCompletedApplyId('');
    setTrainingConfirmationMailSent(false);
    setView('home');
  };

  const handleOpenTrainingList = () => {
    setSelectedTraining(null);
    setCompletedApplyId('');
    setView('training-list');
  };

  const handleBackToTrainingList = () => {
    setSelectedTraining(null);
    setCompletedApplyId('');
    setView('training-list');
  };

  const renderHome = () => {
    // portalContentSettings が null の間はデフォルト値を一切表示しない（FOIC防止）
    const settingsReady = portalContentSettings !== null;
    const content = portalContentSettings ?? DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS;
    if (settingsLoadFailed) {
      return (
        <section role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm leading-7 text-red-700">
          画面の設定を読み込めませんでした。時間をおいてから、このページを再読み込みしてください。
        </section>
      );
    }
    return (
    <div className="space-y-8">
      <section className="rounded-[20px] border border-slate-200 bg-white px-5 py-6 shadow-sm sm:rounded-[28px] sm:px-6 sm:py-8 md:px-10">
        {!settingsReady ? (
          // ヒーローセクション スケルトン（実際の表示領域に合わせたサイズ）
          <div className="max-w-3xl animate-pulse space-y-4" aria-hidden="true">
            <div className="h-10 w-3/4 rounded-lg bg-slate-200 md:h-12" />
            <div className="space-y-2">
              <div className="h-4 w-full rounded bg-slate-100" />
              <div className="h-4 w-4/5 rounded bg-slate-100" />
            </div>
          </div>
        ) : (
          <div className="max-w-3xl space-y-4">
            {content.heroBadgeEnabled && (
              <p className="text-sm font-semibold tracking-[0.12em] text-sky-700">
                {content.heroBadgeLabel}
              </p>
            )}
            <div className="space-y-3">
              <h2 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl md:text-4xl">
                {content.heroTitle}
              </h2>
              {content.heroDescriptionEnabled && (
                <p className="max-w-2xl text-sm leading-7 text-slate-600 md:text-base">
                  {content.heroDescription}
                </p>
              )}
            </div>
          </div>
        )}
      </section>

      {/* 設定確定前は Skeleton を表示。設定未確定のまま誤ったカードを瞬間描画しない（FOIC防止） */}
      {(trainingMenuEnabled === null || membershipMenuEnabled === null) ? (
        <section className="grid gap-4 sm:gap-6 sm:grid-cols-2" aria-busy="true" aria-label="読み込み中">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="animate-pulse rounded-[28px] border border-slate-200 bg-white p-7 shadow-sm">
              <div className="mb-5 h-6 w-24 rounded-full bg-slate-200" />
              <div className="h-7 w-40 rounded-lg bg-slate-200" />
              <div className="mt-3 space-y-2">
                <div className="h-4 w-full rounded bg-slate-100" />
                <div className="h-4 w-5/6 rounded bg-slate-100" />
              </div>
              <div className="mt-6 h-4 w-32 rounded bg-slate-100" />
            </div>
          ))}
        </section>
      ) : (
        <section className="grid gap-4 sm:gap-6 sm:grid-cols-2">
          {/* 研修申込カード */}
          {trainingMenuEnabled && (
            <button
              type="button"
              onClick={handleOpenTrainingList}
              className="group rounded-[20px] border border-sky-200 bg-[linear-gradient(135deg,#eff6ff_0%,#ffffff_70%)] p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md sm:rounded-[28px] sm:p-7"
            >
              {content.trainingBadgeEnabled && (
                <div className="mb-5 inline-flex rounded-full bg-sky-700 px-3 py-1 text-xs font-semibold tracking-[0.18em] text-white">
                  {content.trainingBadgeLabel}
                </div>
              )}
              {content.trainingTitleEnabled && (
                <h3 className="text-2xl font-bold text-slate-900">{content.trainingTitle}</h3>
              )}
              {content.trainingDescriptionEnabled && (
                <p className="mt-3 text-sm leading-7 text-slate-600">{content.trainingDescription}</p>
              )}
              <div className="mt-6 flex items-center justify-between text-sm">
                <span className="font-medium text-sky-700">{`${trainings.length} 件の受付中研修`}</span>
                <span className="font-semibold text-slate-900 transition group-hover:translate-x-0.5">{content.trainingCtaLabel} →</span>
              </div>
            </button>
          )}

          {/* 入会申込カード */}
          {membershipMenuEnabled && (
            <button
              type="button"
              onClick={() => setView('member-application')}
              className="group rounded-[20px] border border-emerald-200 bg-[linear-gradient(135deg,#ecfdf5_0%,#ffffff_70%)] p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md sm:rounded-[28px] sm:p-7"
            >
              {content.membershipBadgeEnabled && (
                /* v374: WCAG 2.2 SC 1.4.3 Contrast (Minimum) — emerald-600 (#059669) on white は 4.46:1 で AA 未達。
                   emerald-700 (#047857) で 5.7:1 を確保し AA 準拠。 */
                <div className="mb-5 inline-flex rounded-full bg-emerald-700 px-3 py-1 text-xs font-semibold tracking-[0.12em] text-white">
                  {content.membershipBadgeLabel}
                </div>
              )}
              {content.membershipTitleEnabled && (
                <h3 className="text-2xl font-bold text-slate-900">{content.membershipTitle}</h3>
              )}
              {content.membershipDescriptionEnabled && (
                <p className="mt-3 text-sm leading-7 text-slate-600">
                  {content.membershipDescription}
                </p>
              )}
              <div className="mt-6 flex items-center justify-between text-sm">
                <span className="font-semibold text-slate-900 transition group-hover:translate-x-0.5">{content.membershipCtaLabel} →</span>
              </div>
            </button>
          )}

          {/* 会員登録情報変更カード */}
          {content.memberUpdateMenuEnabled && (
            <button
              type="button"
              onClick={() => setView('member-update')}
              className="group rounded-[20px] border border-violet-200 bg-[linear-gradient(135deg,#f5f3ff_0%,#ffffff_70%)] p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md sm:rounded-[28px] sm:p-7"
            >
              {content.memberUpdateBadgeEnabled && (
                <div className="mb-5 inline-flex rounded-full bg-violet-600 px-3 py-1 text-xs font-semibold tracking-[0.12em] text-white">
                  {content.memberUpdateBadgeLabel}
                </div>
              )}
              {content.memberUpdateTitleEnabled && (
                <h3 className="text-2xl font-bold text-slate-900">{content.memberUpdateTitle}</h3>
              )}
              {content.memberUpdateDescriptionEnabled && (
                <p className="mt-3 text-sm leading-7 text-slate-600">{content.memberUpdateDescription}</p>
              )}
              <div className="mt-6 text-sm">
                <span className="font-semibold text-slate-900 transition group-hover:translate-x-0.5">{content.memberUpdateCtaLabel} →</span>
              </div>
            </button>
          )}

          {/* 退会申込カード */}
          {content.withdrawalMenuEnabled && (
            <button
              type="button"
              onClick={() => setView('withdrawal-request')}
              className="group rounded-[20px] border border-amber-200 bg-[linear-gradient(135deg,#fffbeb_0%,#ffffff_70%)] p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md sm:rounded-[28px] sm:p-7"
            >
              {content.withdrawalBadgeEnabled && (
                <div className="mb-5 inline-flex rounded-full bg-amber-700 px-3 py-1 text-xs font-semibold tracking-[0.12em] text-white">
                  {content.withdrawalBadgeLabel}
                </div>
              )}
              {content.withdrawalTitleEnabled && (
                <h3 className="text-2xl font-bold text-slate-900">{content.withdrawalTitle}</h3>
              )}
              {content.withdrawalDescriptionEnabled && (
                <p className="mt-3 text-sm leading-7 text-slate-600">{content.withdrawalDescription}</p>
              )}
              <div className="mt-6 text-sm">
                <span className="font-semibold text-slate-900 transition group-hover:translate-x-0.5">{content.withdrawalCtaLabel} →</span>
              </div>
            </button>
          )}

          {/* 全カードが無効の場合のメッセージ */}
          {!trainingMenuEnabled && !membershipMenuEnabled && !content.memberUpdateMenuEnabled && !content.withdrawalMenuEnabled && (
            <div className="sm:col-span-2 rounded-[20px] border border-slate-200 bg-white px-5 py-10 shadow-sm text-center sm:rounded-[28px] sm:px-6 sm:py-12">
              <p className="text-2xl mb-3">🔧</p>
              <h3 className="text-lg font-bold text-slate-800">研修・入会申込は現在準備中です</h3>
              <p className="mt-2 text-sm text-slate-600">申込受付を一時停止しています。しばらく経ってから再度アクセスしてください。</p>
            </div>
          )}
        </section>
      )}

      {loadError && (
        <section className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          研修一覧の取得でエラーが発生しています。新規入会申込はそのまま利用できます。
          <div className="mt-1">{loadError}</div>
        </section>
      )}
    </div>
  );
  };

  const renderTrainingList = () => (
    <>
      <div className="mb-4 flex items-center justify-between gap-4">
        <div>
          <button onClick={handleBackToHome} className="mb-3 text-sm font-medium text-sky-700 hover:underline">
            ← ポータルトップへ戻る
          </button>
          <h2 className="text-2xl font-bold text-slate-900">研修申込</h2>
          <p className="mt-1 text-sm text-slate-600">
            受付中の研修を確認し、申込または取消を行えます。
          </p>
        </div>
        <button
          onClick={() => setView('training-cancel')}
          className="rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:border-sky-300 hover:text-sky-700"
        >
          申込を取消する
        </button>
      </div>

      {deepLinkNotice && (
        <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800" role="status">
          {deepLinkNotice}
        </div>
      )}

      {isLoading || deepLinkWaiting ? (
        <div className="rounded-2xl border border-slate-200 bg-white py-12 text-center text-slate-500 shadow-sm" role="status">
          読み込み中...
        </div>
      ) : loadError ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {loadError}
        </div>
      ) : (
        <PublicTrainingList trainings={trainings} onApply={handleApplyClick} />
      )}
    </>
  );

  return (
    <div className="min-h-[100dvh] overflow-x-hidden bg-[linear-gradient(180deg,#f8fbff_0%,#eef5f7_45%,#f8fafc_100%)]">
      <ConnectionRetryNotice />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-sky-700 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white focus:shadow-lg"
      >
        メインコンテンツへスキップ
      </a>
      <header className="border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-col items-start justify-between gap-3 px-4 py-4 sm:flex-row sm:items-center sm:gap-4 sm:py-5">
          <div className="min-w-0">
            <h1 className="text-base font-bold text-slate-900 sm:text-lg md:text-xl">枚方市介護支援専門員連絡協議会お申込みポータル</h1>
            <p className="text-xs text-slate-500 sm:text-sm">研修申込・申込取消・新規入会申込</p>
          </div>
          {view !== 'home' && (
            <button
              type="button"
              onClick={handleBackToHome}
              className="inline-flex min-h-[44px] shrink-0 items-center rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:border-slate-400"
            >
              トップへ戻る
            </button>
          )}
        </div>
      </header>

      <div aria-live="polite" aria-atomic="true" className="sr-only">{announcement}</div>

      <main ref={mainRef} id="main-content" tabIndex={-1} className="mx-auto max-w-5xl px-4 py-8 outline-none">
        {view === 'home' && renderHome()}

        {view === 'training-list' && renderTrainingList()}

        {view === 'training-apply' && selectedTraining && (
          <ExternalApplyForm
            training={selectedTraining}
            onSuccess={handleApplySuccess}
            onCancel={handleBackToTrainingList}
            privacyPolicyUrl={portalContentSettings?.privacyPolicyUrl ?? DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS.privacyPolicyUrl}
          />
        )}

        {view === 'training-cancel' && (
          <CancelForm onCancel={handleBackToTrainingList} />
        )}

        {view === 'training-complete' && (
          <div className="mx-auto max-w-2xl rounded-[28px] border border-slate-200 bg-white p-8 text-center shadow-sm">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-green-100 text-3xl text-green-600">
              ✓
            </div>
            <h2 className="text-2xl font-bold text-slate-900">研修申込が完了しました</h2>
            <p className="mt-3 text-sm leading-7 text-slate-600">
              {trainingConfirmationMailSent === true
                ? 'ご登録のメールアドレスに確認メールをお送りしました。'
                : trainingConfirmationMailSent === null
                  // 通信が途切れた後に結果だけ確かめた（申込は 1 件だけ受け付けている）
                  ? '申込は受け付けています。確認メールが届かない場合は、再申込はせず、お名前で事務局へお問い合わせください。'
                  : '申込は受け付けましたが、確認メールをお送りできませんでした。再申込はしないでください。ご不明な点は、お名前で事務局へお問い合わせください。このポータルから取り消すときは、下の申込IDが必要です。'}
            </p>
            {completedApplyId && (
              <div className="mt-5 rounded-2xl bg-slate-50 p-4 text-sm">
                <div className="mb-1 text-slate-500">申込ID（このポータルから取り消すときに必要です）</div>
                <div className="break-all font-mono font-medium text-slate-900">{completedApplyId}</div>
              </div>
            )}
            <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
              <button
                onClick={handleBackToTrainingList}
                className="rounded-full bg-sky-700 px-6 py-3 text-sm font-medium text-white transition hover:bg-sky-800"
              >
                研修一覧に戻る
              </button>
              <button
                onClick={handleBackToHome}
                className="rounded-full border border-slate-300 bg-white px-6 py-3 text-sm font-medium text-slate-700 transition hover:border-slate-400"
              >
                ポータルトップへ戻る
              </button>
            </div>
          </div>
        )}

        {view === 'member-update' && (
          <MemberUpdateForm onBack={handleBackToHome} />
        )}

        {view === 'withdrawal-request' && (
          <WithdrawalRequestForm onBack={handleBackToHome} confirmationItems={portalContentSettings?.withdrawalConfirmationItems} />
        )}

        {view === 'member-application' && (
          <MemberApplicationForm
            regulations={portalContentSettings?.regulations ?? DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS.regulations}
            showMemberTypeFees={portalContentSettings?.membershipFeeVisible ?? DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS.membershipFeeVisible}
            memberTypeFeeNote={portalContentSettings?.membershipFeeNote ?? DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS.membershipFeeNote}
            onBack={handleBackToHome}
            onComplete={handleBackToHome}
            title="新規入会申込"
            backLabel="ポータルトップへ戻る"
            completeLabel="ポータルトップへ戻る"
            showCompletionGuidance={portalContentSettings?.completionGuidanceVisible ?? DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS.completionGuidanceVisible}
            completionGuidanceBodyWhenCredentialSent={portalContentSettings?.completionGuidanceBodyWhenCredentialSent ?? DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS.completionGuidanceBodyWhenCredentialSent}
            completionGuidanceBodyWhenCredentialNotSent={portalContentSettings?.completionGuidanceBodyWhenCredentialNotSent ?? DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS.completionGuidanceBodyWhenCredentialNotSent}
            showCompletionLoginInfoBlock={portalContentSettings?.completionLoginInfoBlockVisible ?? DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS.completionLoginInfoBlockVisible}
            showCompletionLoginInfo={portalContentSettings?.completionLoginInfoVisible ?? DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS.completionLoginInfoVisible}
            completionLoginInfoBodyWhenCredentialSent={portalContentSettings?.completionLoginInfoBodyWhenCredentialSent ?? DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS.completionLoginInfoBodyWhenCredentialSent}
            completionLoginInfoBodyWhenCredentialNotSent={portalContentSettings?.completionLoginInfoBodyWhenCredentialNotSent ?? DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS.completionLoginInfoBodyWhenCredentialNotSent}
            credentialEmailEnabled={portalContentSettings?.credentialEmailEnabled ?? DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS.credentialEmailEnabled}
          />
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-col items-start justify-between gap-1 px-4 py-4 sm:flex-row sm:items-center sm:gap-4">
          <p className="text-xs text-slate-500">
            &copy; 枚方市介護支援専門員連絡協議会
          </p>
          {/* 設定が空ならリンク自体を出さない。押せるのにどこへも飛ばない状態を作らない。 */}
          {(portalContentSettings?.privacyPolicyUrl ?? DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS.privacyPolicyUrl) && (
            <p className="text-xs">
              <a
                href={portalContentSettings?.privacyPolicyUrl ?? DEFAULT_PUBLIC_PORTAL_CONTENT_SETTINGS.privacyPolicyUrl}
                target="_blank" rel="noopener noreferrer"
                className="inline-flex min-h-6 items-center py-1 text-slate-500 underline underline-offset-2 hover:text-violet-700">
                プライバシーポリシーについて
              </a>
            </p>
          )}
        </div>
      </footer>
    </div>
  );
};

export default PublicApp;
