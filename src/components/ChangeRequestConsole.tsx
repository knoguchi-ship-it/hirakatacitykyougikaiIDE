import React, { useState, useEffect, useCallback, useRef } from 'react';
import { memberTypeMasterLabel } from '../shared/memberTypeMaster';
import { masterLabel } from '../shared/masterOptions';
import { callApi } from '../shared/api-base';
import { useSubmitGuard } from '../shared/useSubmitGuard';
import { submitWithOutcomeCheck, type OperationLookup } from '../shared/operationOutcome';
import { useRefreshOnReturn } from '../shared/viewKeepAlive';

// ── 型定義 ────────────────────────────────────────────────────────────────────

interface ChangeData {
  applicationPayload?: Record<string, any>;
  withdrawalMethod?: string; // 退会申請: FISCAL_YEAR_END（年度末）/ IMMEDIATE（即時）
  fields?: Record<string, string>;
  staffAdd?: Array<{
    lastName: string; firstName: string; lastKana: string; firstKana: string;
    careManagerNumber: string; email: string;
  }>;
  staffRemove?: Array<{ lastName: string; firstName: string; careManagerNumber: string }>;
  // v372.5 職員情報変更。target は申請者が入力した今の氏名・番号（2026-10-13 以降の申請）。
  staffUpdate?: Array<{
    staffId: string;
    target?: { lastName: string; firstName: string; careManagerNumber: string };
    lastName?: string; firstName?: string; lastKana?: string; firstKana?: string;
    email?: string; careManagerNumber?: string;
  }>;
}

interface ChangeRequest {
  requestId: string;
  memberId: string;
  memberType: string;
  requestType: string;
  status: string;
  contactEmail: string;
  applicantName: string;
  requestedAt: string;
  processedAt: string;
  processedByEmail: string;
  processNote: string;
  changeData: ChangeData;
  // docs/307 F21: 未処理の変更申請だけに付く今の値（処理済み・入会申込は null）
  current?: ChangeCurrentValues | null;
}

interface ChangeCurrentValues {
  fields: Record<string, string>;
  staff: Record<string, Record<string, string>>;
}

// ── ラベル定義 ────────────────────────────────────────────────────────────────

const REQUEST_TYPE_LABEL: Record<string, string> = {
  MEMBER_APPLICATION: '入会申込',
  MEMBER_UPDATE: '登録情報変更',
  WITHDRAWAL: '退会申請',
  STAFF_ADD: '職員追加',
  STAFF_REMOVE: '職員除籍',
};
const STATUS_LABEL: Record<string, string> = {
  PENDING: '未処理',
  APPROVED: '承認済',
  REJECTED: '却下済',
};
const STATUS_BADGE: Record<string, string> = {
  PENDING: 'bg-amber-100 text-amber-800',
  APPROVED: 'bg-green-100 text-green-800',
  REJECTED: 'bg-red-100 text-red-800',
};

const FIELD_LABEL: Record<string, string> = {
  lastName: '氏（姓）', firstName: '名', lastKana: 'フリガナ（氏）', firstKana: 'フリガナ（名）',
  email: 'メールアドレス', mobilePhone: '携帯電話番号',
  phone: '電話番号', fax: 'FAX番号',
  officePostCode: '勤務先郵便番号', officePrefecture: '勤務先都道府県', officeCity: '勤務先市区町村',
  officeAddressLine: '勤務先番地', officeAddressLine2: '勤務先建物名',
  homePostCode: '自宅郵便番号', homePrefecture: '自宅都道府県', homeCity: '自宅市区町村',
  homeAddressLine: '自宅番地', homeAddressLine2: '自宅建物名',
  careManagerNumber: '介護支援専門員番号', officeNumber: '事業所番号', officeName: '事業所名',
  mailingPreference: '通知方法', preferredMailDestination: '郵送先区分',
  memberType: '会員種別',
};

// 2026-10-14: 本番確認で、入会申込の内容が「memberType: BUSINESS」「EMAIL」「HOME」とコードのまま出ていた。
// 会員の登録画面（MemberDetailAdmin）と同じ表記に揃える。
// 2026-10-19: 値の名称はそれぞれのマスタ（src/shared/masterOptions.ts）。項目 → マスタの対応だけをここに持つ
const FIELD_VALUE_MASTER: Record<string, string> = {
  mailingPreference: 'M_発送方法',
  preferredMailDestination: 'M_郵送先区分',
};
const formatFieldValue = (key: string, value: unknown) => {
  if (key === 'memberType') return memberTypeMasterLabel(String(value));
  return FIELD_VALUE_MASTER[key] ? masterLabel(FIELD_VALUE_MASTER[key], String(value)) : String(value);
};

// 承認するとログインIDも変わる項目（情報変更の承認 changeRequestPlanApproveMemberUpdate_ と同じ規則）。
// 個人会員は介護支援専門員番号、事業所会員は事業所番号、事業所職員は介護支援専門員番号がログインID。
const changesLoginId = (memberType: string, key: string) =>
  (memberType === 'INDIVIDUAL' && key === 'careManagerNumber') || (memberType === 'BUSINESS' && key === 'officeNumber');
const LOGIN_ID_NOTE = '承認するとログインIDも変わります';

/** 今の値 → 変更後。今の値が無い（処理済みの申請など）ときは変更後だけ */
const BeforeAfter: React.FC<{ fieldKey: string; before?: string; after: string }> = ({ fieldKey, before, after }) => (
  <>
    {before !== undefined && (
      <span className="text-slate-500">{before === '' ? '（空欄）' : formatFieldValue(fieldKey, before)} → </span>
    )}
    <span className="font-medium text-slate-800">{formatFieldValue(fieldKey, after)}</span>
  </>
);

function formatDate(iso: string) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// ── 変更内容表示コンポーネント ────────────────────────────────────────────────

const ChangeDataView: React.FC<{ data: ChangeData; requestType: string; memberType: string; current?: ChangeCurrentValues | null }> = ({ data, requestType, memberType, current }) => {
  const fields = data.fields || {};
  const staffAdd = data.staffAdd || [];
  const staffRemove = data.staffRemove || [];
  const staffUpdate = data.staffUpdate || [];
  const fieldEntries = Object.entries(fields).filter(([, v]) => v !== '');

  return (
    <div className="space-y-4">
      {fieldEntries.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-semibold tracking-wide text-slate-500">{current ? '変更する項目（今の値 → 変更後）' : '変更した項目'}</p>
          <dl className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
            {fieldEntries.map(([k, v]) => (
              <div key={k} className="flex items-start gap-3 px-4 py-2 text-sm">
                <dt className="w-48 shrink-0 text-slate-500">{FIELD_LABEL[k] || k}</dt>
                <dd className="min-w-0 break-all">
                  <BeforeAfter fieldKey={k} before={current?.fields[k]} after={v} />
                  {current && changesLoginId(memberType, k) && <p className="mt-0.5 text-xs text-amber-700">{LOGIN_ID_NOTE}</p>}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {/* 2026-10-13: 以前は退会方式を見ずに常に「年度末退会」と表示していた。
          即時退会の申請を年度末のつもりで承認すると、その日のうちに退会・ログイン停止になる。 */}
      {requestType === 'WITHDRAWAL' && (data.withdrawalMethod === 'IMMEDIATE' ? (
        <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
          <p className="font-semibold">即時退会の申請です</p>
          <p className="mt-1">承認したその日に退会となり、会員マイページにログインできなくなります。</p>
        </div>
      ) : (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          年度末退会申請（当年度末 3月31日に適用）
        </div>
      ))}

      {requestType === 'MEMBER_APPLICATION' && data.applicationPayload && (
        <div>
          <p className="mb-2 text-xs font-semibold tracking-wide text-slate-500">入会申込内容</p>
          <dl className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
            {/* 2026-10-13: 以前は 24 項目で打ち切っていた（承認の判断材料が欠ける） */}
            {Object.entries(data.applicationPayload)
              .filter(([, value]) => value !== '' && value !== null && value !== undefined && !Array.isArray(value) && typeof value !== 'object')
              .map(([k, v]) => (
                <div key={k} className="flex items-start gap-3 px-4 py-2 text-sm">
                  <dt className="w-48 shrink-0 text-slate-500">{FIELD_LABEL[k] || k}</dt>
                  <dd className="font-medium text-slate-800 break-all">{formatFieldValue(k, v)}</dd>
                </div>
              ))}
          </dl>
          {/* 2026-10-13: 以前は「職員: N名」だけで、誰にどの権限のアカウントを発行するか見えないまま承認していた */}
          {Array.isArray(data.applicationPayload.staff) && data.applicationPayload.staff.length > 0 && (
            <div className="mt-3">
              <p className="mb-2 text-xs font-semibold tracking-wide text-slate-500">職員（{data.applicationPayload.staff.length}名）</p>
              <div className="space-y-2">
                {data.applicationPayload.staff.map((st: Record<string, any>, i: number) => (
                  <div key={i} className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm">
                    <div className="font-semibold text-slate-800">
                      {st.lastName} {st.firstName}（{st.lastKana} {st.firstKana}）
                      <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">{masterLabel('M_職員権限', String(st.role || 'STAFF'))}</span>
                    </div>
                    <div className="mt-1 text-slate-600">
                      CM番号: {st.careManagerNumber}　メール: {st.email}　メール配信: {st.receiveEmail === false ? '受け取らない' : '受け取る'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {staffAdd.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-semibold tracking-wide text-slate-500">職員追加（{staffAdd.length}名）</p>
          <div className="space-y-2">
            {staffAdd.map((s, i) => (
              <div key={i} className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm">
                <div className="font-semibold text-slate-800">{s.lastName} {s.firstName}（{s.lastKana} {s.firstKana}）</div>
                <div className="mt-1 text-slate-600">CM番号: {s.careManagerNumber}　メール: {s.email}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {staffRemove.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-semibold tracking-wide text-slate-500">職員除籍（{staffRemove.length}名）</p>
          <div className="space-y-2">
            {staffRemove.map((s, i) => (
              <div key={i} className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm">
                <div className="font-semibold text-slate-800">{s.lastName} {s.firstName}</div>
                <div className="mt-1 text-slate-600">CM番号: {s.careManagerNumber}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 以前は職員情報変更を表示しておらず、内容を見ずに承認する形になっていた（2026-10-13） */}
      {staffUpdate.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-semibold tracking-wide text-slate-500">職員情報変更（{staffUpdate.length}名）</p>
          <div className="space-y-2">
            {staffUpdate.map((s, i) => {
              const changes = (['lastName', 'firstName', 'lastKana', 'firstKana', 'email', 'careManagerNumber'] as const)
                .filter((k) => s[k]);
              const staffCurrent = current?.staff[s.staffId];
              return (
                <div key={i} className="rounded-lg border border-violet-200 bg-violet-50 px-4 py-3 text-sm">
                  <div className="font-semibold text-slate-800">
                    {s.target
                      ? `${s.target.lastName} ${s.target.firstName}（CM番号: ${s.target.careManagerNumber}）`
                      : `職員ID: ${s.staffId}`}
                  </div>
                  <dl className="mt-1 space-y-0.5 text-slate-600">
                    {changes.map((k) => (
                      <div key={k} className="flex gap-2">
                        <dt className="shrink-0">{FIELD_LABEL[k] || k}:</dt>
                        <dd className="min-w-0 break-all">
                          <BeforeAfter fieldKey={k} before={staffCurrent?.[k]} after={String(s[k])} />
                          {current && k === 'careManagerNumber' && <p className="mt-0.5 text-xs text-amber-700">{LOGIN_ID_NOTE}</p>}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

// ── メインコンポーネント ───────────────────────────────────────────────────────

const ChangeRequestConsole: React.FC = () => {
  const [requests, setRequests] = useState<ChangeRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('PENDING');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // 送信中の印（UI/UX §7・TRD §3.3 W4）。承認・却下はサーバーで 1 件ずつなので、送信中はどの申請の操作も止める。
  // busyId は「処理中...」をどの申請に出すかだけに使う（二重押しの判定は run の同期的な印）
  const { busy, run } = useSubmitGuard();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<Record<string, string>>({});
  // 2026-10-13: 承認で反映できなかった内容。以前は Chat にしか出ず、画面は常に「完了」と表示していた。
  const [approvalNotice, setApprovalNotice] = useState<{ requestId: string; warnings: string[]; memberMailHeld: boolean } | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!approvalNotice || !noticeRef.current) return;
    noticeRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    noticeRef.current.focus({ preventScroll: true });
  }, [approvalNotice]);
  // 変更内容を一度でも開いた申請。開かずに承認させない（中身を見ずに承認する事故を防ぐ）。
  const [viewed, setViewed] = useState<Set<string>>(new Set());

  const { notifyLoaded, refreshSilently, beginRequest } = useRefreshOnReturn(() => loadData(true));
  // silent: 戻ったときの裏の取り直し（TRD §1.3.2）。読込の表示を出さず、失敗は呼び出し元へ投げる
  const loadData = useCallback(async (silent: boolean) => {
    const isLatest = beginRequest();
    if (!silent) {
      setLoading(true);
      setLoadError(null);
    }
    try {
      const payload: Record<string, string> = {};
      if (statusFilter) payload.status = statusFilter;
      const data = await callApi<ChangeRequest[]>('getAdminChangeRequests', payload);
      // 後から始めた読み込みがあれば、この結果は画面に入れない（docs/341 §9 C2）
      if (!isLatest()) return;
      setRequests(data ?? []);
    } catch (e) {
      if (silent) throw e;
      setLoadError(e instanceof Error ? e.message : 'データ取得に失敗しました');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [statusFilter]);
  const load = useCallback(() => loadData(false), [loadData]);

  useEffect(() => { void load().finally(notifyLoaded); }, [load, notifyLoaded]);

  const toggleExpand = (id: string) => setExpanded(prev => {
    setViewed(v => (v.has(id) ? v : new Set(v).add(id)));
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  // 承認も操作ID をつけて送り、通信が失敗したときだけ結果を照会する（データ・IF §15.6・TRD §3.3 W3）。
  // サーバーはどの申請種別でも操作ID を必須にし、1 回の一括書き込みと操作記録で承認する（docs/340 §9.5）
  const handleApprove = (req: ChangeRequest) => run(async () => {
    if (!window.confirm(`申請 ${req.requestId} を承認しますか？\n変更内容がDBに即時反映されます。`)) return;
    setBusyId(req.requestId);
    setActionError(prev => ({ ...prev, [req.requestId]: '' }));
    try {
      type ApproveResult = { success?: boolean; error?: string; warnings?: string[]; memberMailHeld?: boolean; mailFailed?: boolean; auditLogFailed?: boolean };
      const result = await submitWithOutcomeCheck<{ requestId: string; note: string; operationId?: string }, ApproveResult>(
        { requestId: req.requestId, note: note[req.requestId] || '' },
        {
          send: (p) => callApi<ApproveResult>('approveAdminChangeRequest', p),
          lookup: (operationId) => callApi<OperationLookup<ApproveResult>>('getOperationResult', { operationId }),
        },
      );
      // v367: inner success が false の場合は失敗として扱う
      if (result && result.success === false) {
        setActionError(prev => ({ ...prev, [req.requestId]: result.error || '承認に失敗しました' }));
        return;
      }
      // v376.6: 承認結果 JSON 表示は廃止（alert で完了通知済）。busy 解除は finally のみ。
      // docs/341 §9 C6: 一覧の取り直しは待たない。先にこの申請を「承認済み」に直して（再押下できない）、裏で取り直す。
      setRequests(prev => prev.map(r => (r.requestId === req.requestId ? { ...r, status: 'APPROVED' } : r)));
      const warnings: string[] = Array.isArray(result?.warnings) ? result.warnings : [];
      if (warnings.length > 0) {
        setApprovalNotice({ requestId: req.requestId, warnings, memberMailHeld: !!result?.memberMailHeld });
      } else {
        setApprovalNotice(null);
        // 承認は済んでいる。書けた後の作用（メール・監査ログ）が失敗したときはそれも伝える（TRD §3.3 W5）
        const followUps = [
          result?.mailFailed ? '申請者へのメールを送れませんでした。必要なら個別に連絡してください。' : '',
          result?.auditLogFailed ? '監査ログを書けませんでした（Chat の要確認にも知らせています）。' : '',
        ].filter(Boolean);
        window.alert([`承認処理が完了しました。\n申請ID: ${req.requestId}`, ...followUps].join('\n'));
      }
      void refreshSilently();
    } catch (e) {
      setActionError(prev => ({ ...prev, [req.requestId]: e instanceof Error ? e.message : '承認に失敗しました' }));
    } finally {
      setBusyId(null);
    }
  });

  // 却下は操作ID をつけて送り、通信が失敗したときだけ結果を照会する（データ・IF §15.6・TRD §3.3 W3）
  const handleReject = (req: ChangeRequest) => run(async () => {
    const reason = note[req.requestId]?.trim();
    if (!reason) { setActionError(prev => ({ ...prev, [req.requestId]: '却下理由を入力してください' })); return; }
    if (!window.confirm(`申請 ${req.requestId} を却下しますか？`)) return;
    setBusyId(req.requestId);
    setActionError(prev => ({ ...prev, [req.requestId]: '' }));
    try {
      type RejectResult = { success: boolean; requestId?: string };
      await submitWithOutcomeCheck<{ requestId: string; note: string; operationId?: string }, RejectResult>(
        { requestId: req.requestId, note: reason },
        {
          send: (p) => callApi<RejectResult>('rejectAdminChangeRequest', p),
          lookup: (operationId) => callApi<OperationLookup<RejectResult>>('getOperationResult', { operationId }),
        },
      );
      // docs/341 §9 C6: 一覧の取り直しは待たない。先にこの申請を「却下」に直して（再押下できない）、裏で取り直す
      setRequests(prev => prev.map(r => (r.requestId === req.requestId ? { ...r, status: 'REJECTED' } : r)));
      void refreshSilently();
    } catch (e) {
      setActionError(prev => ({ ...prev, [req.requestId]: e instanceof Error ? e.message : '却下に失敗しました' }));
    } finally {
      setBusyId(null);
    }
  });

  return (
    <div className="space-y-6">
      {/* ヘッダー */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">変更申請管理</h2>
          <p className="mt-1 text-sm text-slate-600">
            公開ポータルから送信された変更・退会申請を確認・承認します。承認するとDBに反映されます。
          </p>
        </div>
        <button onClick={load} disabled={loading || busy}
          className="rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:border-slate-400 disabled:opacity-50">
          {loading ? '読み込み中...' : '再読み込み'}
        </button>
      </div>

      {/* フィルター */}
      <div className="flex flex-wrap gap-2">
        {(['PENDING', 'APPROVED', 'REJECTED', ''] as const).map(s => (
          <button key={s} onClick={() => setStatusFilter(s)} disabled={busy}
            className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${
              statusFilter === s ? 'bg-slate-800 text-white' : 'border border-slate-300 bg-white text-slate-600 hover:border-slate-400'
            }`}>
            {s === '' ? 'すべて' : STATUS_LABEL[s]}
          </button>
        ))}
      </div>

      {loadError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {loadError}
        </div>
      )}

      {approvalNotice && (
        <div ref={noticeRef} tabIndex={-1} role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 focus:outline-none">
          <p className="font-semibold">承認しましたが、反映できなかった内容があります（申請ID: {approvalNotice.requestId}）</p>
          <ul className="mt-2 list-inside list-disc space-y-0.5">
            {approvalNotice.warnings.map((w, i) => <li key={i}>{w}</li>)}
          </ul>
          {approvalNotice.memberMailHeld && (
            <p className="mt-2">申請者への承認メールは送っていません。内容を確かめてから申請者へご連絡ください。</p>
          )}
          <button type="button" onClick={() => setApprovalNotice(null)}
            className="mt-3 rounded-full border border-amber-400 bg-white px-4 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100">
            確認しました
          </button>
        </div>
      )}

      {/* 一覧 */}
      {!loading && requests.length === 0 && !loadError && (
        <div className="rounded-2xl border border-slate-200 bg-white py-12 text-center text-slate-500">
          {statusFilter === 'PENDING' ? '未処理の申請はありません' : '申請がありません'}
        </div>
      )}

      <div className="space-y-4">
        {requests.map(req => (
          <div key={req.requestId}
            className={`rounded-2xl border bg-white shadow-sm ${req.status === 'PENDING' ? 'border-amber-200' : 'border-slate-200'}`}>
            {/* カードヘッダー */}
            <div className="flex flex-wrap items-start gap-4 p-5">
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_BADGE[req.status] || 'bg-slate-100 text-slate-600'}`}>
                    {STATUS_LABEL[req.status] || req.status}
                  </span>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                    {memberTypeMasterLabel(req.memberType)}
                  </span>
                  <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-medium text-violet-700">
                    {REQUEST_TYPE_LABEL[req.requestType] || req.requestType}
                  </span>
                </div>
                <p className="text-base font-semibold text-slate-900">{req.applicantName || req.memberId}</p>
                <div className="mt-1 space-y-0.5 text-xs text-slate-500">
                  <p>申請ID: <span className="font-mono">{req.requestId}</span></p>
                  <p>会員ID: <span className="font-mono">{req.memberId}</span></p>
                  <p>申請日時: {formatDate(req.requestedAt)}</p>
                  <p>返信先メール: {req.contactEmail}</p>
                  {req.processedAt && <p>処理日時: {formatDate(req.processedAt)}（{req.processedByEmail}）</p>}
                  {req.processNote && <p>処理備考: {req.processNote}</p>}
                </div>
              </div>
              <button onClick={() => toggleExpand(req.requestId)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100">
                {expanded.has(req.requestId) ? '▲ 閉じる' : '▼ 変更内容を確認'}
              </button>
            </div>

            {/* 変更内容詳細 */}
            {expanded.has(req.requestId) && (
              <div className="border-t border-slate-100 px-5 py-4">
                <ChangeDataView data={req.changeData} requestType={req.requestType} memberType={req.memberType} current={req.current} />
              </div>
            )}

            {/* 承認・却下操作（PENDING のみ） */}
            {req.status === 'PENDING' && (
              <div className="border-t border-slate-100 px-5 py-4">
                <div className="mb-3">
                  <label htmlFor={`cr-note-${req.requestId}`} className="mb-1 block text-xs font-medium text-slate-600">
                    備考・却下理由（却下時は必須）
                  </label>
                  <input id={`cr-note-${req.requestId}`} type="text"
                    aria-invalid={!!actionError[req.requestId]}
                    aria-describedby={actionError[req.requestId] ? `cr-note-${req.requestId}-err` : undefined}
                    value={note[req.requestId] || ''} disabled={busy}
                    onChange={e => setNote(prev => ({ ...prev, [req.requestId]: e.target.value }))}
                    placeholder="例: 書類確認済・内容相違のため却下"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-violet-500 focus:outline-none focus:ring-1 focus:ring-violet-200" />
                </div>
                {actionError[req.requestId] && (
                  <p id={`cr-note-${req.requestId}-err`} role="alert" className="mb-3 text-xs text-red-600">{actionError[req.requestId]}</p>
                )}
                {!viewed.has(req.requestId) && (
                  <p id={`cr-approve-reason-${req.requestId}`} className="mb-3 text-xs text-slate-600">「▼ 変更内容を確認」で内容を開くと、承認できるようになります。</p>
                )}
                <div className="flex flex-wrap gap-3">
                  <button onClick={() => { void handleApprove(req); }} disabled={busy || !viewed.has(req.requestId)}
                    aria-describedby={!viewed.has(req.requestId) ? `cr-approve-reason-${req.requestId}` : undefined}
                    className="rounded-full bg-green-600 px-5 py-2 text-sm font-semibold text-white transition hover:bg-green-700 disabled:cursor-not-allowed disabled:bg-slate-300">
                    {busyId === req.requestId ? '処理中...' : '承認してDBに反映'}
                  </button>
                  <button onClick={() => { void handleReject(req); }} disabled={busy}
                    className="rounded-full border border-red-300 bg-white px-5 py-2 text-sm font-semibold text-red-600 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50">
                    {busyId === req.requestId ? '処理中...' : '却下'}
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

export default ChangeRequestConsole;
