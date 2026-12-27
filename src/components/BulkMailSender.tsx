import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useMemberTypeMaster, memberTypeMasterLabel } from '../shared/memberTypeMaster';
import { masterLabel } from '../shared/masterOptions';

// 宛先の在籍状態の表示。事業所会員は職員の状態（M_職員状態）、それ以外は会員の状態（M_会員状態）
const recipientStateLabel = (r: BulkMailRecipient): string => (r.memberType === 'BUSINESS'
  ? masterLabel('M_職員状態', r.staffStatus || '')
  : masterLabel('M_会員状態', r.memberStatus || ''));
import { AdminPermissionLevel, SystemSettings } from '../types';
import { BulkMailRecipient, EmailSendLog } from '../shared/types';
import { BULK_MAIL_MERGE_TAGS } from '../shared/mailTemplates';
import { ApiClient, type BulkMailSendResult } from '../services/api';
import { useSubmitGuard } from '../shared/useSubmitGuard';
import type { EmailTemplate } from '../types';
import { matchesSearchQuery } from '../utils/search';
import { resolveMailDeliveryState } from '../shared/mailDeliveryState';
import { useRefreshOnReturn } from '../shared/viewKeepAlive';

interface BulkMailSenderProps {
  api: ApiClient;
  settings: SystemSettings;
  adminPermissionLevel?: AdminPermissionLevel | null;
  /** 「メール配信を開く」アクション（システム設定画面へ遷移）。未指定時はボタン非表示 */
  onOpenMailSettings?: () => void;
}

type AttachmentBlob = { name: string; mimeType: string; base64: string };

// 差し込みタグの正本は src/shared/mailTemplates.ts（AGENTS §3）。ここで列挙しない。
const MERGE_TAGS = BULK_MAIL_MERGE_TAGS.map(([tag]) => tag);

const readFileAsBase64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.split(',')[1] ?? '');
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

const inputCls =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500';
const btnCls =
  'rounded-lg px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

const BulkMailSender: React.FC<BulkMailSenderProps> = ({ api, settings, adminPermissionLevel, onOpenMailSettings }) => {
  // ── フィルタ状態 ────────────────────────────────────────────
  // ラベルと入力欄を結び付ける id（見えているラベルだけでは支援技術に伝わらない）
  const uid = React.useId();
  const memberTypeOptions = useMemberTypeMaster();
  const [filterTypes, setFilterTypes]           = useState<string[]>(() => memberTypeOptions.map((t) => t.code));
  const [filterMemberStatus, setFilterMemberStatus] = useState('ACTIVE');
  const [filterStaffStatus, setFilterStaffStatus]   = useState('ENROLLED');
  const [filterMailing, setFilterMailing]       = useState('OPT_IN');
  const [filterNoEmail, setFilterNoEmail]       = useState(true);

  // ── 宛先一覧 ────────────────────────────────────────────────
  const [recipients, setRecipients]             = useState<BulkMailRecipient[]>([]);
  const [loading, setLoading]                   = useState(false);
  const [loadError, setLoadError]               = useState<string | null>(null);
  const [hasLoaded, setHasLoaded]               = useState(false);

  // ── 選択状態（null = 全選択） ────────────────────────────────
  const [selectedIds, setSelectedIds]           = useState<Set<string> | null>(null);
  const [excludedIds, setExcludedIds]           = useState<Set<string>>(new Set());

  // ── メール本文 ───────────────────────────────────────────────
  const [aliases, setAliases]                   = useState<string[]>([]);
  const [aliasWarning, setAliasWarning]         = useState<string | null>(null);
  const [from, setFrom]                         = useState('');
  const [subject, setSubject]                   = useState('');
  const [body, setBody]                         = useState('');
  const [commonAttachments, setCommonAttachments] = useState<AttachmentBlob[]>([]);
  const [useAutoAttach, setUseAutoAttach]       = useState(false);
  const [indvAttachments, setIndvAttachments]   = useState<Record<string, AttachmentBlob>>({});
  const [templates, setTemplates]               = useState<EmailTemplate[]>([]);
  const [templateLoadState, setTemplateLoadState] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [templateLoadAttempt, setTemplateLoadAttempt] = useState(0);
  const [showTemplateSaveForm, setShowTemplateSaveForm] = useState(false);
  const [templateSaveNameInput, setTemplateSaveNameInput] = useState('');
  const [templateSaving, setTemplateSaving]     = useState(false);
  const [templateDeleting, setTemplateDeleting] = useState<string | null>(null);

  // ── 確認・送信 ───────────────────────────────────────────────
  const [showConfirm, setShowConfirm]           = useState(false);
  const [sending, setSending]                   = useState(false);
  const [sendResult, setSendResult]             = useState<BulkMailSendResult | null>(null);
  // 2026-12-20（TRD §3.3 W4・docs/340 §13.3）: 送信・書式の保存・削除の二重押しを、再描画を待たない同期の印で止める
  const sendGuard = useSubmitGuard();
  const templateGuard = useSubmitGuard();
  // 2026-10-13: 宛先を読み込んだ時の絞り込み条件。送信時、サーバは「今の条件」で宛先を取り直し、
  // 一致しない宛先を外す。読み込み後に条件を変えると、画面の宛先と実際の宛先が食い違っていた。
  const [loadedFilterKey, setLoadedFilterKey]   = useState('');
  const [sendError, setSendError]               = useState<string | null>(null);

  // ── 宛先表示の追加絞り込み ───────────────────────────────────
  const [recipientQuery, setRecipientQuery]     = useState('');

  // ── 送信ログ ─────────────────────────────────────────────────
  const [logs, setLogs]                         = useState<EmailSendLog[]>([]);
  const [logsLoading, setLogsLoading]           = useState(false);
  const [logsError, setLogsError]               = useState<string | null>(null);

  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef    = useRef<HTMLTextAreaElement>(null);

  // ── 有効な宛先リスト ─────────────────────────────────────────
  const effectiveTargets = useMemo<BulkMailRecipient[]>(() => {
    if (selectedIds === null) {
      return recipients.filter(r => !excludedIds.has(r.recipientKey));
    }
    return recipients.filter(r => selectedIds.has(r.recipientKey));
  }, [recipients, selectedIds, excludedIds]);

  const visibleRecipients = useMemo<BulkMailRecipient[]>(() => {
    return recipients.filter(r => {
      const stateLabel = recipientStateLabel(r);
      return matchesSearchQuery(recipientQuery, [
        r.displayName,
        r.kana || '', // v362: フリガナ検索（ひらがな/全角カナ/半角カナ いずれもヒット）
        r.email,
        r.memberId,
        r.officeName,
        r.lastName,
        r.firstName,
        stateLabel,
      ]);
    });
  }, [recipients, recipientQuery]);

  const optOutCount = useMemo(
    () => effectiveTargets.filter(r => r.mailingOptOut).length,
    [effectiveTargets]
  );

  // 先読み（TRD §1.3.2）: 送信元と書式を取り終えたら知らせ、次の画面の先読みへ進める。宛先は開いてから読む画面なので、戻ったときの取り直しは無い
  const { notifyLoaded } = useRefreshOnReturn(() => undefined);

  // ── エイリアス取得（コンポーネント初期化時） ────────────────
  useEffect(() => {
    api.getAdminEmailAliases()
      .then(({ aliases: loadedAliases, warning }) => {
        setAliases(loadedAliases);
        setAliasWarning(warning || null);
        if (!from && loadedAliases.length) setFrom(loadedAliases[0]);
      })
      .catch((e: any) => {
        setAliasWarning(e?.message || '送信元アドレス一覧の取得に失敗しました。');
      });
  }, [api]);

  useEffect(() => {
    let active = true;
    setTemplateLoadState('loading');
    api.getBulkMailTemplates()
      .then((loaded) => {
        if (!active) return;
        setTemplates(loaded);
        setTemplateLoadState('loaded');
      })
      .catch(() => { if (active) setTemplateLoadState('error'); })
      .finally(notifyLoaded);
    return () => { active = false; };
  }, [api, templateLoadAttempt]);

  // ── 宛先読み込み ─────────────────────────────────────────────
  const loadRecipients = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setHasLoaded(false);
    setRecipients([]);
    setRecipientQuery('');
    setSelectedIds(null);
    setExcludedIds(new Set());
    setSendResult(null);
    setSendError(null);
    try {
      const data = await api.getMembersForBulkMail({
        memberTypes:    filterTypes,
        memberStatus:   filterMemberStatus,
        staffStatus:    filterStaffStatus,
        mailingFilter:  filterMailing,
        excludeNoEmail: filterNoEmail,
      });
      setRecipients(data);
      setLoadedFilterKey(JSON.stringify([filterTypes, filterMemberStatus, filterStaffStatus, filterMailing, filterNoEmail]));
      setHasLoaded(true);
    } catch (e: any) {
      setLoadError(e.message || '宛先の取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [filterTypes, filterMemberStatus, filterStaffStatus, filterMailing, filterNoEmail, api]);

  // ── 選択操作 ──────────────────────────────────────────────────
  const selectVisible = () => {
    const visibleKeys = visibleRecipients.map(r => r.recipientKey);
    if (!visibleKeys.length) return;
    if (selectedIds === null) {
      setExcludedIds(prev => {
        const next = new Set(prev);
        visibleKeys.forEach(key => next.delete(key));
        return next;
      });
      return;
    }
    setSelectedIds(prev => {
      const next = new Set(prev ?? []);
      visibleKeys.forEach(key => next.add(key));
      return next;
    });
  };

  const deselectVisible = () => {
    const visibleKeys = visibleRecipients.map(r => r.recipientKey);
    if (!visibleKeys.length) return;
    if (selectedIds === null) {
      setExcludedIds(prev => {
        const next = new Set(prev);
        visibleKeys.forEach(key => next.add(key));
        return next;
      });
      return;
    }
    setSelectedIds(prev => {
      const next = new Set(prev ?? []);
      visibleKeys.forEach(key => next.delete(key));
      return next;
    });
  };

  const toggleOne = (key: string) => {
    if (selectedIds === null) {
      setExcludedIds(prev => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key); else next.add(key);
        return next;
      });
    } else {
      setSelectedIds(prev => {
        const next = new Set(prev ?? []);
        if (next.has(key)) next.delete(key); else next.add(key);
        return next;
      });
    }
  };

  const isSelected = (key: string) =>
    selectedIds === null ? !excludedIds.has(key) : selectedIds.has(key);

  // ── タグ挿入 ─────────────────────────────────────────────────
  const insertTag = (tag: string, target: 'subject' | 'body') => {
    if (target === 'subject' && subjectRef.current) {
      const el = subjectRef.current;
      const start = el.selectionStart ?? subject.length;
      const end   = el.selectionEnd   ?? subject.length;
      const next  = subject.slice(0, start) + tag + subject.slice(end);
      setSubject(next);
      setTimeout(() => { el.focus(); el.setSelectionRange(start + tag.length, start + tag.length); }, 0);
    } else if (target === 'body' && bodyRef.current) {
      const el = bodyRef.current;
      const start = el.selectionStart ?? body.length;
      const end   = el.selectionEnd   ?? body.length;
      const next  = body.slice(0, start) + tag + body.slice(end);
      setBody(next);
      setTimeout(() => { el.focus(); el.setSelectionRange(start + tag.length, start + tag.length); }, 0);
    }
  };

  // ── 共通添付 ─────────────────────────────────────────────────
  const handleCommonAttach = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files: File[] = e.target.files ? Array.from(e.target.files) : [];
    const blobs = await Promise.all(files.map(async (f: File) => ({
      name: f.name, mimeType: f.type || 'application/octet-stream',
      base64: await readFileAsBase64(f),
    })));
    setCommonAttachments(prev => [...prev, ...blobs]);
    e.target.value = '';
  };

  // ── 個人追加添付 ─────────────────────────────────────────────
  const handleIndvAttach = async (key: string, file: File) => {
    const base64 = await readFileAsBase64(file);
    setIndvAttachments(prev => ({
      ...prev,
      [key]: { name: file.name, mimeType: file.type || 'application/octet-stream', base64 },
    }));
  };

  // ── 送信 ─────────────────────────────────────────────────────
  const handleSend = () => sendGuard.run(async () => {
    setShowConfirm(false);
    setSending(true);
    setSendError(null);
    setSendResult(null);
    try {
      const result = await api.sendBulkMemberMail({
        recipientKeys:        effectiveTargets.map(r => r.recipientKey),
        from,
        subject,
        body,
        commonAttachments:    commonAttachments.length ? commonAttachments : undefined,
        individualAttachments: Object.keys(indvAttachments).length ? indvAttachments : undefined,
        useAutoAttach,
        memberTypes:          filterTypes,
        memberStatus:         filterMemberStatus,
        staffStatus:          filterStaffStatus,
        mailingFilter:        'ALL',
        excludeNoEmail:       false,
      });
      setSendResult(result);
    } catch (e: any) {
      setSendError(e.message || '送信に失敗しました。');
    } finally {
      setSending(false);
    }
  });

  // 送れなかった宛先・時間の上限で送っていない宛先だけを選び直す（docs/340 §13.3。送った人に 2 通目を送らない）
  const selectRetryTargets = () => {
    if (!sendResult?.retryKeys?.length) return;
    setSelectedIds(new Set(sendResult.retryKeys));
    setExcludedIds(new Set());
    setSendResult(null);
  };

  // ── 送信ログ読み込み ─────────────────────────────────────────
  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    setLogsError(null);
    try {
      const data = await api.getEmailSendLog();
      setLogs(data);
    } catch (e: any) {
      setLogsError(e.message || '送信ログの取得に失敗しました。');
    } finally {
      setLogsLoading(false);
    }
  }, [api]);

  const canViewLog = useMemo(() => {
    const viewerRole = settings.emailLogViewerRole ?? 'MASTER';
    const allowed = viewerRole.split(',').map(s => s.trim());
    return allowed.includes(adminPermissionLevel ?? '');
  }, [settings.emailLogViewerRole, adminPermissionLevel]);

  // ── 種別チェックボックストグル ──────────────────────────────
  const toggleType = (t: string) =>
    setFilterTypes(prev => prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t]);

  const hasFolder = Boolean(settings.bulkMailAutoAttachFolderId);
  const recipientsStale = hasLoaded
    && loadedFilterKey !== JSON.stringify([filterTypes, filterMemberStatus, filterStaffStatus, filterMailing, filterNoEmail]);
  // 2026-10-13: 一括メールの有効設定（システム設定）が無効なら、送っても止まる。配信状態と別に知らせる。
  const bulkMailDisabled = settings.bulkMailEnabled === false;
  // 送信ボタンが押せない理由（以前は「宛先を選択」しか出なかった）
  const sendBlockReasons: string[] = [];
  if (effectiveTargets.length === 0) sendBlockReasons.push('宛先を選択してください');
  if (!from.trim()) sendBlockReasons.push('送信元アドレスを入力してください');
  if (!subject.trim()) sendBlockReasons.push('件名を入力してください');
  if (!body.trim()) sendBlockReasons.push('本文を入力してください');
  if (recipientsStale) sendBlockReasons.push('絞り込み条件が変わりました。「宛先を読み込む」で読み込み直してください');

  // テスト集約は宛先が許可リストに差し替わるため、送信側で常時明示する。
  //
  // 表示ポリシー（2026-07-05 確定・ユーザビリティ最優先）:
  // - この警告は「管理者以上が使う送信コンソール」専用。member/公開ポータルや、
  //   申込確認・OTP 等のユーザー向け自動返信フローには一切表示しない（エンドユーザーに
  //   意味不明な警告を見せない）。サーバー側 deliverMail_ は静かに policy を適用する。
  // - NN/g・Red Hat DS・Google Cloud Console 系のパターン準拠:
  //   sticky 常時表示 / 非 dismissible / 「何が起きるか+どうすれば直るか」明示 /
  //   解決アクションボタンは1つ / 設定権限が無いロールには連絡先案内へ出し分け。
  const mailDeliveryState = resolveMailDeliveryState(settings);
  const mailBlocked = mailDeliveryState === 'STOPPED';
  const mailRedirected = mailDeliveryState === 'REDIRECT';
  const canFixMailSettings = adminPermissionLevel === 'MASTER' || adminPermissionLevel === 'ADMIN';
  const mailModeTitle = mailBlocked
    ? 'メール送信は現在停止中です'
    : mailRedirected ? 'テスト集約で動作中です' : null;
  const mailModeBody = mailBlocked
    ? '配信状態が「停止」のため、送信しても誰にも届きません。'
    : mailRedirected
      ? `すべてのメールが検証用宛先（${settings.mailRedirectAllowlist || '未設定'}）に集約され、会員の実宛先には届きません。`
      : null;

  return (
    <div className="space-y-6">
      <h2 className="text-xl font-bold text-slate-800">一括メール送信コンソール</h2>

      {mailModeTitle && (
        <div
          role="alert"
          className={`sticky top-2 z-20 rounded-xl border-2 px-4 py-3 shadow-md ${
            mailBlocked ? 'border-red-400 bg-red-50' : 'border-amber-400 bg-amber-50'
          }`}
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span aria-hidden="true" className="text-xl leading-none">{mailBlocked ? '⛔' : '⚠️'}</span>
            <div className="flex-1 min-w-[200px]">
              <p className={`text-sm font-bold ${mailBlocked ? 'text-red-800' : 'text-amber-900'}`}>{mailModeTitle}</p>
              <p className={`text-xs mt-0.5 ${mailBlocked ? 'text-red-700' : 'text-amber-800'}`}>
                {mailModeBody}
                {!canFixMailSettings && ' 解除が必要な場合はマスター/管理者へご連絡ください。'}
              </p>
            </div>
            {canFixMailSettings && onOpenMailSettings && (
              <button
                type="button"
                onClick={onOpenMailSettings}
                className={`shrink-0 inline-flex min-h-[44px] items-center rounded-lg px-4 py-2 text-sm font-bold text-white transition-colors ${
                  mailBlocked ? 'bg-red-600 hover:bg-red-700' : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                メール配信を開く
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── フィルタパネル ── */}
      <section className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <h3 className="text-base font-semibold text-slate-700">宛先フィルタ</h3>

        {/* 会員種別 */}
        <div>
          <p className="text-sm font-medium text-slate-600 mb-2">会員種別</p>
          <div className="flex gap-4 flex-wrap">
            {memberTypeOptions.map(({ code: t, label }) => (
              <label key={t} className="flex items-center gap-2 cursor-pointer select-none text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                  checked={filterTypes.includes(t)}
                  onChange={() => toggleType(t)}
                />
                {label}
              </label>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {/* 在籍状態（個人・賛助） */}
          <div>
            <label htmlFor={`${uid}-f1`} className="block text-sm font-medium text-slate-600 mb-1">在籍状態（個人・賛助）</label>
            <select id={`${uid}-f1`} className={inputCls} value={filterMemberStatus} onChange={e => setFilterMemberStatus(e.target.value)}>
              <option value="ACTIVE">{masterLabel('M_会員状態', 'ACTIVE')}のみ</option>
              <option value="ALL">すべて</option>
            </select>
          </div>

          {/* 在籍状態（事業所職員） */}
          <div>
            <label htmlFor={`${uid}-f2`} className="block text-sm font-medium text-slate-600 mb-1">在籍状態（事業所職員）</label>
            <select id={`${uid}-f2`} className={inputCls} value={filterStaffStatus} onChange={e => setFilterStaffStatus(e.target.value)}>
              <option value="ENROLLED">{masterLabel('M_職員状態', 'ENROLLED')}のみ</option>
              <option value="ALL">すべて</option>
            </select>
          </div>

          {/* メール配信希望 */}
          <div>
            <label htmlFor={`${uid}-f3`} className="block text-sm font-medium text-slate-600 mb-1">メール配信希望（事業所職員）</label>
            <select id={`${uid}-f3`} className={inputCls} value={filterMailing} onChange={e => setFilterMailing(e.target.value)}>
              <option value="OPT_IN">希望者のみ（推奨）</option>
              <option value="ALL">全員（オプトアウト含む）</option>
            </select>
          </div>

          {/* メールアドレスなし */}
          <div className="flex items-end">
            <label className="flex items-center gap-2 cursor-pointer select-none text-sm">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                checked={filterNoEmail}
                onChange={e => setFilterNoEmail(e.target.checked)}
              />
              メールアドレス未登録を除外（推奨）
            </label>
          </div>
        </div>

        <button
          type="button"
          onClick={loadRecipients}
          disabled={loading || filterTypes.length === 0}
          className={`${btnCls} bg-primary-600 text-white hover:bg-primary-700`}
        >
          {loading ? '読み込み中…' : '宛先を読み込む'}
        </button>

        {loadError && (
          <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">{loadError}</p>
        )}
      </section>

      {/* ── 宛先一覧 ── */}
      {hasLoaded && (
        <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-sm font-semibold text-slate-700">
                宛先: {recipients.length}名 / 表示中: {visibleRecipients.length}名 / 選択中: {effectiveTargets.length}名
              </span>
              {filterMailing === 'ALL' && optOutCount > 0 && (
                <span className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
                  ⚠ オプトアウト {optOutCount}名を含みます
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={selectVisible}   className={`${btnCls} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}>表示中を全選択</button>
              <button type="button" onClick={deselectVisible} className={`${btnCls} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}>表示中を全解除</button>
            </div>
          </div>

          <div className="px-5 py-3 border-b border-slate-100 bg-slate-50/70">
            <label htmlFor={`${uid}-f4`} className="block text-sm font-medium text-slate-600 mb-1">人を絞り込む</label>
            <input
              id={`${uid}-f4`}
              type="text"
              className={inputCls}
              value={recipientQuery}
              onChange={e => setRecipientQuery(e.target.value)}
              placeholder="氏名・フリガナ・メールアドレス・会員番号・事業所名で検索"
            />
          </div>

          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 sticky top-0 z-10">
                <tr>
                  <th className="w-10 px-4 py-2 text-left"></th>
                  <th className="px-4 py-2 text-left font-medium text-slate-600">氏名</th>
                  <th className="px-4 py-2 text-left font-medium text-slate-600">種別</th>
                  <th className="px-4 py-2 text-left font-medium text-slate-600">事業所名</th>
                  <th className="px-4 py-2 text-left font-medium text-slate-600">メールアドレス</th>
                  <th className="px-4 py-2 text-left font-medium text-slate-600">状態</th>
                  <th className="px-4 py-2 text-left font-medium text-slate-600">個人添付</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleRecipients.length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">{recipients.length === 0 ? '対象者がいません。フィルタを変更して再読み込みしてください。' : '検索条件に一致する対象者がいません。'}</td></tr>
                ) : (
                  visibleRecipients.map(r => (
                    <tr
                      key={r.recipientKey}
                      className={`cursor-pointer transition-colors ${isSelected(r.recipientKey) ? 'bg-primary-50' : 'hover:bg-slate-50'}`}
                      onClick={() => toggleOne(r.recipientKey)}
                    >
                      <td className="px-4 py-2" onClick={e => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`${r.displayName}を選択`}
                          className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                          checked={isSelected(r.recipientKey)}
                          onChange={() => toggleOne(r.recipientKey)}
                        />
                      </td>
                      <td className="px-4 py-2 font-medium text-slate-800">
                        {r.displayName}
                        {r.mailingOptOut && (
                          <span className="ml-1 text-xs text-amber-600">⚠配信停止希望</span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-slate-600">{memberTypeMasterLabel(r.memberType)}</td>
                      <td className="px-4 py-2 text-slate-600">{r.officeName || '—'}</td>
                      <td className="px-4 py-2 text-slate-500 font-mono text-xs">{r.email || <span className="text-red-400">未登録</span>}</td>
                      <td className="px-4 py-2 text-slate-500 text-xs">
                        {recipientStateLabel(r)}
                      </td>
                      <td className="px-4 py-2" onClick={e => e.stopPropagation()}>
                        <label className="cursor-pointer text-xs text-primary-600 hover:underline">
                          {indvAttachments[r.recipientKey] ? indvAttachments[r.recipientKey].name : '＋追加'}
                          <input
                            type="file"
                            className="sr-only"
                            onChange={e => { const f = e.target.files?.[0]; if (f) handleIndvAttach(r.recipientKey, f); e.target.value = ''; }}
                          />
                        </label>
                        {indvAttachments[r.recipientKey] && (
                          <button
                            type="button"
                            onClick={() => setIndvAttachments(prev => { const n = { ...prev }; delete n[r.recipientKey]; return n; })}
                            className="ml-2 text-xs text-red-400 hover:text-red-600"
                          >削除</button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ── メール作成パネル ── */}
      {hasLoaded && (
        <section className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h3 className="text-base font-semibold text-slate-700">メール作成</h3>

          {/* 送信元 */}
          <div>
            <label htmlFor={`${uid}-f5`} className="block text-sm font-medium text-slate-600 mb-1">送信元アドレス</label>
            <select id={`${uid}-f5`} className={inputCls} value={from} onChange={e => setFrom(e.target.value)}>
              {aliases.map(a => <option key={a} value={a}>{a}</option>)}
              {aliases.length === 0 && <option value="">（取得中…）</option>}
            </select>
          </div>
          {aliasWarning && (
            <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">{aliasWarning}</p>
          )}

          {/* 件名 */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor={`${uid}-subject`} className="text-sm font-medium text-slate-600">件名</label>
              <div className="flex gap-1">
                {MERGE_TAGS.map(tag => (
                  <button key={tag} type="button" onClick={() => insertTag(tag, 'subject')}
                    className="text-xs px-2 py-0.5 rounded border border-primary-300 text-primary-600 hover:bg-primary-50 transition-colors">
                    {tag}
                  </button>
                ))}
              </div>
            </div>
            <input
              id={`${uid}-subject`}
              ref={subjectRef}
              type="text"
              className={inputCls}
              value={subject}
              onChange={e => setSubject(e.target.value)}
              placeholder="例: 【枚方ケアマネ協議会】{{事業所名}} {{氏名}}様へのご案内"
            />
          </div>

          {/* 本文 */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor={`${uid}-body`} className="text-sm font-medium text-slate-600">本文</label>
              <div className="flex gap-1">
                {MERGE_TAGS.map(tag => (
                  <button key={tag} type="button" onClick={() => insertTag(tag, 'body')}
                    className="text-xs px-2 py-0.5 rounded border border-primary-300 text-primary-600 hover:bg-primary-50 transition-colors">
                    {tag}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              id={`${uid}-body`}
              ref={bodyRef}
              className={`${inputCls} h-48 resize-y font-mono`}
              value={body}
              onChange={e => setBody(e.target.value)}
              placeholder={`{{氏名}} 様\n\nいつもお世話になっております。\n枚方市介護支援専門員連絡協議会です。\n\n【会員番号: {{会員番号}}】\n【事業所: {{事業所名}}】`}
            />
          </div>

          <div className="border border-slate-200 rounded-lg p-3 bg-slate-50">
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
                  placeholder="テンプレート名（例：定例案内）"
                  className="flex-1 border border-slate-300 rounded px-2 py-1 text-xs"
                  maxLength={50}
                />
                <button
                  type="button"
                  disabled={templateSaving || templateLoadState === 'loading' || !templateSaveNameInput.trim()}
                  className="px-3 py-1 text-xs rounded bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-50 whitespace-nowrap"
                  onClick={() => templateGuard.run(async () => {
                    if (!templateSaveNameInput.trim()) return;
                    setTemplateSaving(true);
                    try {
                      const saved = await api.saveBulkMailTemplate({
                        name: templateSaveNameInput.trim(),
                        subject,
                        body,
                      });
                      setTemplates(prev => {
                        const idx = prev.findIndex(t => t.id === saved.id);
                        return idx >= 0 ? prev.map(t => t.id === saved.id ? saved : t) : [...prev, saved];
                      });
                      setShowTemplateSaveForm(false);
                      setTemplateSaveNameInput('');
                    } catch (e) {
                      alert('テンプレートの保存に失敗しました。' + (e instanceof Error ? `\n${e.message}` : ''));
                    } finally {
                      setTemplateSaving(false);
                    }
                  })}
                >{templateSaving ? '保存中…' : '保存'}</button>
                <button
                  type="button"
                  className="px-2 py-1 text-xs rounded border border-slate-300 text-slate-500 hover:bg-slate-100"
                  onClick={() => { setShowTemplateSaveForm(false); setTemplateSaveNameInput(''); }}
                >キャンセル</button>
              </div>
            )}
            {templateLoadState === 'loading' ? (
              <p className="text-xs text-slate-500" role="status">テンプレートを読み込んでいます</p>
            ) : templateLoadState === 'error' ? (
              <div className="text-xs text-red-700" role="alert">
                <p>テンプレート一覧を取得できませんでした。</p>
                <button type="button" disabled={templateSaving} className="mt-1 min-h-6 px-2 underline disabled:opacity-50" onClick={() => setTemplateLoadAttempt(n => n + 1)}>再読み込み</button>
              </div>
            ) : templates.length === 0 ? (
              <p className="text-xs text-slate-400">保存済みテンプレートはありません</p>
            ) : (
              <ul className="space-y-1">
                {templates.map(t => (
                  <li key={t.id} className="flex items-center gap-2 text-xs border border-slate-200 rounded px-2 py-1.5 bg-white">
                    <span className="flex-1 font-medium text-slate-700 truncate">{t.name}</span>
                    <span className="text-slate-400 shrink-0">{t.savedAt.slice(0, 10)}</span>
                    <button
                      type="button"
                      className="px-2 py-0.5 rounded border border-primary-300 text-primary-700 hover:bg-primary-50 whitespace-nowrap"
                      onClick={() => {
                        if (!window.confirm(`「${t.name}」を読み込みますか？\n現在の件名・本文が上書きされます。`)) return;
                        setSubject(t.subject);
                        setBody(t.body);
                      }}
                    >読み込む</button>
                    <button
                      type="button"
                      disabled={templateDeleting === t.id}
                      className="px-2 py-0.5 rounded border border-red-300 text-red-600 hover:bg-red-50 whitespace-nowrap disabled:opacity-50"
                      onClick={async () => {
                        if (!window.confirm(`「${t.name}」を削除しますか？`)) return;
                        await templateGuard.run(async () => {
                          setTemplateDeleting(t.id);
                          try {
                            await api.deleteBulkMailTemplate(t.id);
                            setTemplates(prev => prev.filter(x => x.id !== t.id));
                          } catch (e) {
                            alert('テンプレートの削除に失敗しました。' + (e instanceof Error ? `\n${e.message}` : ''));
                          } finally {
                            setTemplateDeleting(null);
                          }
                        });
                      }}
                    >{templateDeleting === t.id ? '…' : '削除'}</button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* 共通添付 */}
          <div>
            {/* 見出しは「＋ファイルを追加」の入力欄に直接結び付ける（見出しだけ浮いていると読み上げで関係が伝わらない） */}
            <label htmlFor={`${uid}-common-attach`} className="block text-sm font-medium text-slate-600 mb-1">共通添付ファイル</label>
            <label className={`inline-flex cursor-pointer items-center gap-1 text-sm text-primary-600 hover:underline focus-within:ring-2 focus-within:ring-primary-400`}>
              ＋ファイルを追加
              <input id={`${uid}-common-attach`} type="file" multiple className="sr-only" onChange={handleCommonAttach} />
            </label>
            {commonAttachments.length > 0 && (
              <ul className="mt-2 space-y-1">
                {commonAttachments.map((a, i) => (
                  <li key={i} className="flex items-center gap-2 text-sm text-slate-700">
                    <span className="truncate max-w-xs">{a.name}</span>
                    <button type="button" onClick={() => setCommonAttachments(prev => prev.filter((_, j) => j !== i))}
                      className="text-red-400 hover:text-red-600 text-xs">削除</button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Drive 自動添付 */}
          <div className="flex items-center gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
            <input
              id="use-auto-attach"
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
              checked={useAutoAttach}
              onChange={e => setUseAutoAttach(e.target.checked)}
            />
            <label htmlFor="use-auto-attach" className="text-sm text-slate-700 cursor-pointer">
              Driveフォルダから個別自動添付を使用
              {hasFolder ? (
                <span className="ml-1 text-xs text-green-600">（フォルダ設定済み）</span>
              ) : (
                <span className="ml-1 text-xs text-amber-600">（フォルダ未設定 — システム設定で登録してください）</span>
              )}
            </label>
          </div>
          {useAutoAttach && hasFolder && (
            <p className="text-xs text-slate-500">
              ファイル名に「姓名（スペースなし）」が含まれるファイルを1件自動添付します。例: <code>山田太郎_申込書.pdf</code>
            </p>
          )}
        </section>
      )}

      {/* ── 送信ボタン ── */}
      {hasLoaded && (
        <div className="flex items-center gap-4">
          <button
            type="button"
            disabled={sendBlockReasons.length > 0 || sending || sendGuard.busy}
            onClick={() => setShowConfirm(true)}
            className={`${btnCls} bg-primary-600 text-white hover:bg-primary-700`}
          >
            {sending ? '送信中…' : `${effectiveTargets.length}名に送信する`}
          </button>
          {sendBlockReasons.length > 0 && (
            <ul className="text-sm text-slate-600 list-disc list-inside" role="status">
              {sendBlockReasons.map((r) => <li key={r}>{r}</li>)}
            </ul>
          )}
          {bulkMailDisabled && (
            <span className="text-sm font-semibold text-red-700">システム設定で一括メールが無効になっているため、送信しても届きません。</span>
          )}
        </div>
      )}

      {/* ── 確認ダイアログ ── */}
      {showConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="bg-white rounded-2xl shadow-2xl p-6 max-w-md w-full mx-4 space-y-4">
            <h4 className="text-lg font-bold text-slate-800">送信確認</h4>
            <div className="space-y-2 text-sm text-slate-700">
              {mailModeTitle && (
                <div className={`rounded px-3 py-2 ${mailBlocked ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}>
                  <span className="font-bold">{mailBlocked ? '⛔' : '⚠️'} {mailModeTitle}</span>
                  <span className="block text-xs mt-0.5">{mailModeBody}</span>
                </div>
              )}
              <div><span className="font-medium">宛先数:</span> {effectiveTargets.length}名</div>
              <div><span className="font-medium">送信元:</span> {from}</div>
              <div><span className="font-medium">件名:</span> {subject}</div>
              {filterMailing === 'ALL' && optOutCount > 0 && (
                <div className="text-amber-700 bg-amber-50 rounded px-2 py-1">
                  ⚠ オプトアウト {optOutCount}名が含まれます
                </div>
              )}
              {useAutoAttach && !hasFolder && (
                <div className="text-slate-400 text-xs">Drive自動添付: フォルダ未設定のためスキップされます</div>
              )}
            </div>
            <div className="flex gap-3 justify-end">
              <button type="button" onClick={() => setShowConfirm(false)}
                className={`${btnCls} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}>
                キャンセル
              </button>
              <button type="button" onClick={handleSend}
                className={`${btnCls} bg-primary-600 text-white hover:bg-primary-700`}>
                送信する
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── 送信結果 ── */}
      {(sendResult || sendError) && (
        <section className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-base font-semibold text-slate-700">送信結果</h3>
          {sendError && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">{sendError}</p>
          )}
          {sendResult && (
            <>
              {sendResult.deliveryMode === 'REDIRECT' && (
                <p role="alert" className="text-sm font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded px-3 py-2">
                  ⚠ REDIRECT モードで送信されました — 実宛先には届いていません（Redirect 宛先に集約）。LIVE に戻して再送してください。
                </p>
              )}
              {(sendResult.suppressedCount ?? 0) > 0 && (
                <p role="alert" className="text-sm font-semibold text-red-800 bg-red-50 border border-red-300 rounded px-3 py-2">
                  ⚠ {sendResult.suppressedCount}件は設定により送信されませんでした（配信状態またはメール種別設定）。
                </p>
              )}
              {(sendResult.excludedCount ?? 0) > 0 && (
                <p role="alert" className="text-sm font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded px-3 py-2">
                  ⚠ 選んだ宛先のうち {sendResult.excludedCount}名は、送信時の条件に合わなくなっていたため送っていません（退会などで条件から外れた可能性があります）。
                </p>
              )}
              <p className="text-sm">
                <span className="text-green-700 font-semibold">成功: {sendResult.sent}名</span>
                {sendResult.errors.length > 0 && (
                  <span className="ml-3 text-red-600">失敗: {sendResult.errors.length}名</span>
                )}
                <span className="ml-3 text-slate-500">（合計: {sendResult.total}名）</span>
              </p>
              {sendResult.errors.length > 0 && (
                <div className="text-sm text-red-700 bg-red-50 rounded p-3 space-y-1">
                  <p className="font-medium">送信失敗:</p>
                  <ul className="list-disc list-inside">
                    {sendResult.errors.map((e, i) => <li key={i}>{e}</li>)}
                  </ul>
                </div>
              )}
              {sendResult.autoAttachMissed.length > 0 && (
                <div className="text-sm text-amber-700 bg-amber-50 rounded p-3 space-y-1">
                  <p className="font-medium">自動添付ファイル未マッチ（送信は完了）:</p>
                  <ul className="list-disc list-inside">
                    {sendResult.autoAttachMissed.map((n, i) => <li key={i}>{n}</li>)}
                  </ul>
                </div>
              )}
              {(sendResult.unsent ?? 0) > 0 && (
                <p className="text-sm text-amber-800 bg-amber-50 rounded p-3">
                  ⚠ 時間の上限のため、{sendResult.unsent}名にはまだ送っていません{sendResult.unsentNames?.length ? `（${sendResult.unsentNames.join('、')}）` : ''}。
                </p>
              )}
              {sendResult.status === 'SENDING' && (
                <p className="text-sm text-amber-800 bg-amber-50 rounded p-3">
                  ⚠ 前の送信の途中で結果が分からなくなりました（操作ID: {sendResult.operationId || '不明'}）。誰に届いたか分からないため、同じ内容を送り直さないでください。
                </p>
              )}
              {sendResult.alreadyApplied && sendResult.status !== 'SENDING' && (
                <p className="text-sm text-slate-600">この送信は前に受け付け済みです。もう一度は送っていません。</p>
              )}
              {sendResult.resultRecordFailed && (
                <p className="text-sm text-amber-800">送信は終わりましたが、送った件数の記録を書き直せませんでした。</p>
              )}
              {(sendResult.retryKeys?.length ?? 0) > 0 && (
                <button
                  type="button"
                  onClick={selectRetryTargets}
                  className="inline-flex min-h-[44px] items-center px-3 py-2 text-xs rounded border border-slate-300 bg-white hover:bg-slate-50"
                >
                  送れなかった宛先だけを選ぶ（{sendResult.retryKeys!.length}名）
                </button>
              )}
            </>
          )}
        </section>
      )}

      {/* ── 送信ログ ── */}
      {canViewLog && (
        <section className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-700">送信ログ</h3>
            <button type="button" onClick={loadLogs} disabled={logsLoading}
              className={`${btnCls} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}>
              {logsLoading ? '読み込み中…' : '更新'}
            </button>
          </div>
          {logsError && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">{logsError}</p>
          )}
          {logs.length === 0 && !logsLoading && !logsError && (
            <p className="text-sm text-slate-400">ログがありません。「更新」ボタンで読み込んでください。</p>
          )}
          {logs.length > 0 && (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium text-slate-600">送信日時</th>
                    <th className="px-3 py-2 text-left font-medium text-slate-600">送信者</th>
                    <th className="px-3 py-2 text-left font-medium text-slate-600">件名テンプレート</th>
                    <th className="px-3 py-2 text-right font-medium text-slate-600">宛先</th>
                    <th className="px-3 py-2 text-right font-medium text-slate-600">成功</th>
                    <th className="px-3 py-2 text-right font-medium text-slate-600">失敗</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logs.map(log => (
                    <tr key={log.logId} className="hover:bg-slate-50">
                      <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{log.sentAt.replace('T', ' ').slice(0, 19)}</td>
                      <td className="px-3 py-2 text-slate-600 text-xs font-mono">{log.senderEmail}</td>
                      <td className="px-3 py-2 text-slate-700 max-w-xs truncate">{log.subjectTemplate}</td>
                      <td className="px-3 py-2 text-right text-slate-700">{log.totalCount}</td>
                      <td className="px-3 py-2 text-right text-green-700 font-medium">{log.successCount}</td>
                      <td className="px-3 py-2 text-right">
                        <span className={log.errorCount > 0 ? 'text-red-600 font-medium' : 'text-slate-400'}>{log.errorCount}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
};

export default BulkMailSender;
