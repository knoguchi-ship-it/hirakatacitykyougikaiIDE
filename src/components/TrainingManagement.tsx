import React, { useMemo, useRef, useState } from 'react';
import { Training, TrainingFee, TrainingFieldConfig, DEFAULT_FIELD_CONFIG, DEFAULT_FEES } from '../types';
import { api } from '../services/api';
import { PlusIcon, TrashIcon } from './Icons';
import TrainingMailSender from './TrainingMailSender';
import TrainingRoster from './TrainingRoster';
import PdfThumbnail from './PdfThumbnail';
import PdfPreviewModal from './PdfPreviewModal';
import TrainingDetailModal from './TrainingDetailModal';
import LinePostEditorModal, { LinePostEditorForm } from './LinePostEditorModal';
import { buildPublicTrainingApplyUrl } from '../config/publicPortal';
import { buildTrainingLinePostDraft } from '../shared/lineTemplate';
import { formatTrainingDateJa } from '../shared/trainingDate.mjs';
import { EMAIL_PATTERN, PHONE_PATTERN } from '../shared/validators';
import { toJstYmd, validateTrainingRegistration } from '../shared/trainingRules.mjs';
import { useRevealOnChange, FIRST_ERROR_SELECTOR } from '../shared/useRevealOnChange';
import { useSubmitGuard } from '../shared/useSubmitGuard';

interface Props {
  trainings: Training[];
  onSave: (training: Training) => Promise<Training>;
  // v376.7: 削除・復元ハンドラ（admin のみ）
  onDelete?: (trainingId: string) => Promise<void>;
  onRestore?: (trainingId: string) => Promise<void>;
  defaultFieldConfig?: TrainingFieldConfig | null;
  // 2026-11-02（operator 決定）: この管理者がその研修を操作できるか。研修登録者は自分が登録した研修だけ（他は閲覧のみ）。
  // 渡されなければ全研修を操作できる（サーバーも同じ条件で止める）
  canOperateTraining?: (training: Training) => boolean;
}

// v376.7: 日本の年度（4 月開始）。開催日 "2026-03-15" → 2025 年度、"2026-04-01" → 2026 年度。
const fiscalYearOf = (eventDate: string | undefined | null): number | null => {
  if (!eventDate) return null;
  const d = new Date(eventDate);
  if (isNaN(d.getTime())) return null;
  return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
};

const currentFiscalYear = (): number => {
  const now = new Date();
  return now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
};

// 法定外研修フラグは常時表示のため除外
export const TRAINING_OPTIONAL_FIELD_DEFS: { key: keyof TrainingFieldConfig; label: string }[] = [
  { key: 'description', label: '詳細説明' },
  { key: 'instructor', label: '講師' },
  { key: 'applicationOpenDate', label: '申込開始日' },
  { key: 'applicationCloseDate', label: '申込締切日' },
  { key: 'fees', label: '研修費用' },
  { key: 'guidePdfUrl', label: '案内PDF' },
  // v376.30: 外部申込フォーム URL（Google フォーム等）
  { key: 'applicationUrl', label: '申込URL' },
  // 2026-11-02（docs/319 §5.8）: 無効＝定員なし
  { key: 'capacity', label: '定員' },
];

// 2026-11-02（docs/319 1.1 #2）: 日本時間の日付にする。以前は toISOString（UTC）で、日本時間 0〜9 時に開くと前日になった
const toDateString = (d: Date) => toJstYmd(d);
const getDefaultDates = () => {
  const today = new Date();
  const nextMonth = new Date(today);
  nextMonth.setMonth(nextMonth.getMonth() + 1);
  return { open: toDateString(today), close: toDateString(nextMonth) };
};

const buildEmptyForm = (fieldConfig: TrainingFieldConfig): Training => {
  const { open, close } = getDefaultDates();
  return {
    id: '',
    title: '',
    date: '',
    endTime: '',
    organizer: '',
    isNonMandatory: false,
    summary: '',
    description: '',
    capacity: 0,
    applicants: 0,
    fees: DEFAULT_FEES.map((f) => ({ ...f })),
    applicationOpenDate: fieldConfig.applicationOpenDate !== false ? open : '',
    applicationCloseDate: fieldConfig.applicationCloseDate !== false ? close : '',
    location: '',
    status: 'OPEN',
    instructor: '',
    guidePdfUrl: '',
    thumbnailUrl: '',
    applicationUrl: '', // v376.30: 外部申込フォーム URL
    cancelAllowed: false,
    inquiryPerson: '',
    inquiryPhone: '',
    inquiryEmail: '',
    fieldConfig: { ...fieldConfig },
  };
};


type PanelView = 'form' | 'mail' | 'roster';

const TrainingManagement: React.FC<Props> = ({ trainings, onSave, onDelete, onRestore, defaultFieldConfig, canOperateTraining }) => {
  // ラベルと入力欄を結び付ける id（見えているラベルだけでは支援技術に伝わらない）
  const uid = React.useId();
  const effectiveDefault = defaultFieldConfig ?? DEFAULT_FIELD_CONFIG;
  const [form, setForm] = useState<Training>(() => buildEmptyForm(effectiveDefault));
  const [isNew, setIsNew] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // 2026-11-02（docs/319 C）: 項目ごとの誤り。保存時にまとめて確かめ、各入力欄の横に出して最初の欄へ移る
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [errorNonce, setErrorNonce] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  useRevealOnChange(errorNonce, formRef, { selector: FIRST_ERROR_SELECTOR });
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [uploadedFileName, setUploadedFileName] = useState('');
  // v350: サムネイル生成/再生成の即時状態
  const [thumbnailStatus, setThumbnailStatus] = useState<'idle' | 'pending' | 'failed' | 'regenerating'>('idle');
  const [thumbnailStatusMsg, setThumbnailStatusMsg] = useState<string>('');
  // v355: PDF プレビュー lightbox
  const [pdfPreviewOpen, setPdfPreviewOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [panelView, setPanelView] = useState<PanelView>('form');
  // v376.11: 既存研修選択時の大画面モーダル制御
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  // v376.32: 申込ディープリンクのコピー用（クリップボード不可環境でも手動コピーできるよう URL も保持）
  const [applyLinkUrl, setApplyLinkUrl] = useState('');
  const [applyLinkMsg, setApplyLinkMsg] = useState('');
  // v376.39: 公式LINE投稿依頼を当該研修に紐づけた状態でポップアップ（null=非表示）
  const [lineEditorInitial, setLineEditorInitial] = useState<Partial<LinePostEditorForm> | null>(null);
  // v376.16: 新規登録の入力中に既存研修を選んでもデータを失わないよう、新規入力を退避する。
  // 画面を開いている間は保持し、モーダルを閉じると右ペインへ復元する。
  const [pendingNewForm, setPendingNewForm] = useState<Training | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // v376.7: 一覧フィルター（admin のみ）
  // 受付状態（OPEN/CLOSED）は締切日から計算した値で M_研修状態 ではない。一覧の表示とフィルターの名称をここ 1 つから描く
  const ACCEPT_STATUS_LABEL: Record<string, string> = { OPEN: '申込受付中', CLOSED: '締切済' };
  const [filterYear, setFilterYear] = useState<number | 'ALL'>(() => currentFiscalYear());
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'OPEN' | 'CLOSED' | 'DELETED'>('ALL');
  const [filterKeyword, setFilterKeyword] = useState('');
  const [deleting, setDeleting] = useState(false);
  // 2026-12-20（TRD §3.3 W4・docs/340 §13）: 保存・削除・復元・サムネイルの再生成の二重押しを、再描画を待たない同期の印で止める
  const saveGuard = useSubmitGuard();
  const deleteGuard = useSubmitGuard();
  const thumbnailGuard = useSubmitGuard();

  // 利用可能な年度（既存研修の開催日から派生 + 今年度を必ず含む）
  const availableYears = useMemo(() => {
    const set = new Set<number>([currentFiscalYear()]);
    for (const t of trainings) {
      const y = fiscalYearOf(t.date);
      if (y !== null) set.add(y);
    }
    return Array.from(set).sort((a, b) => b - a); // 新しい年度が先頭
  }, [trainings]);

  // フィルター適用後の一覧
  const filteredTrainings = useMemo(() => {
    const kw = filterKeyword.trim().toLowerCase();
    return trainings.filter((t) => {
      // 年度フィルター
      if (filterYear !== 'ALL') {
        const y = fiscalYearOf(t.date);
        if (y !== filterYear) return false;
      }
      // 状態フィルター
      if (filterStatus === 'DELETED') {
        if (!t.isDeleted) return false;
      } else {
        if (t.isDeleted) return false; // 削除済は通常表示で除外
        if (filterStatus === 'OPEN' && t.status !== 'OPEN') return false;
        if (filterStatus === 'CLOSED' && t.status !== 'CLOSED') return false;
      }
      // キーワード（研修名 + 主催者）
      if (kw) {
        const hay = (t.title + ' ' + (t.organizer || '')).toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [trainings, filterYear, filterStatus, filterKeyword]);

  const handleDelete = async () => {
    if (!form.id || !onDelete) return;
    const applicantCount = form.applicants || 0;
    const warning = applicantCount > 0
      ? `\n※既に申込が ${applicantCount} 件あります。申込履歴は保持されますが、研修自体は一覧から非表示になります。`
      : '';
    if (!window.confirm(`研修「${form.title}」を削除しますか?\n削除後も「削除済」フィルタから復元可能です。${warning}`)) return;
    const trainingId = form.id;
    await deleteGuard.run(async () => {
      setDeleting(true);
      try {
        await onDelete(trainingId);
        window.alert('研修を削除しました。');
        closeDetail(); // v376.16: モーダルを閉じ、退避中の新規入力を復元
      } catch (e) {
        window.alert('削除に失敗しました: ' + (e instanceof Error ? e.message : String(e)));
      } finally {
        setDeleting(false);
      }
    });
  };

  const handleRestore = async () => {
    if (!form.id || !onRestore) return;
    if (!window.confirm(`研修「${form.title}」を復元しますか?`)) return;
    const trainingId = form.id;
    await deleteGuard.run(async () => {
      setDeleting(true);
      try {
        await onRestore(trainingId);
        window.alert('研修を復元しました。');
        closeDetail(); // v376.16: モーダルを閉じ、退避中の新規入力を復元
      } catch (e) {
        window.alert('復元に失敗しました: ' + (e instanceof Error ? e.message : String(e)));
      } finally {
        setDeleting(false);
      }
    });
  };

  // 新規登録は常に操作できる。既存の研修は canOperateTraining で決める
  const readOnly = !isNew && !!form.id && !!canOperateTraining && !canOperateTraining(form);
  const fieldConfig: TrainingFieldConfig = form.fieldConfig ?? { ...effectiveDefault };
  const isFieldOn = (key: keyof TrainingFieldConfig) => fieldConfig[key] !== false;

  const clearFieldError = (key: string) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const toggleField = (key: keyof TrainingFieldConfig) => {
    clearFieldError(key);
    setForm((prev) => ({
      ...prev,
      fieldConfig: { ...(prev.fieldConfig ?? effectiveDefault), [key]: !isFieldOn(key) },
    }));
  };

  const normalizeDateTime = (v: string) => {
    if (!v) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return `${v}T00:00`;
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(v)) return v.replace(' ', 'T').substring(0, 16);
    return v;
  };

  // 申込開始日・締切日は日付だけの列だが、API は他の日付列と同じ "yyyy-MM-dd HH:mm" で返す。
  // <input type="date"> は yyyy-MM-dd 以外を受け付けず空欄で表示するため、管理者には
  // 未設定に見えていた（docs/302 §2）。読み込むときに日付の部分だけへ整える。
  const normalizeDateOnly = (v: string | undefined) => {
    if (!v) return '';
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v));
    return m ? m[1] : String(v);
  };

  // 2026-11-02（docs/319 §5.8）: 定員の切替が無かった頃の研修で定員 0（＝定員なしのつもり）は、
  // データを書き換えずに「定員の項目は無効」として読み込む。保存し直すとその形で記録される。
  const loadedFieldConfig = (training: Training): TrainingFieldConfig => {
    const base = training.fieldConfig ?? { ...effectiveDefault };
    if (base.capacity === undefined && !(Number(training.capacity) > 0)) return { ...base, capacity: false };
    return base;
  };

  const startNew = () => {
    setFieldErrors({});
    setForm(buildEmptyForm(effectiveDefault));
    setPendingNewForm(null); // v376.16: 明示的な新規開始では退避中の入力も破棄
    setIsNew(true);
    setSaveError(null);
    setSaveSuccess(false);
    setUploadedFileName('');
    setSettingsOpen(false);
    setPanelView('form');
    setDetailModalOpen(false); // v376.11: 新規登録時はモーダルを閉じる
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const loadTraining = (training: Training) => {
    // v376.16: 新規入力中だった内容を退避（既に編集モードならそのまま既存退避を維持）
    if (isNew) setPendingNewForm(form);
    setFieldErrors({});
    setForm({
      ...training,
      date: normalizeDateTime(training.date),
      applicationOpenDate: normalizeDateOnly(training.applicationOpenDate),
      applicationCloseDate: normalizeDateOnly(training.applicationCloseDate),
      fees: training.fees && training.fees.length > 0 ? training.fees : DEFAULT_FEES.map((f) => ({ ...f })),
      fieldConfig: loadedFieldConfig(training),
      // 旧データ後方互換: inquiryPhone/Email が未設定なら inquiryContactValue から復元
      inquiryPhone: training.inquiryPhone || (training.inquiryContactType === 'PHONE' ? (training.inquiryContactValue || '') : ''),
      inquiryEmail: training.inquiryEmail || (training.inquiryContactType === 'EMAIL' ? (training.inquiryContactValue || '') : ''),
    });
    setIsNew(false);
    setSaveError(null);
    setSaveSuccess(false);
    setUploadedFileName('');
    setApplyLinkUrl(''); // v376.32: 別研修の申込リンク表示を持ち越さない
    setApplyLinkMsg('');
    // v376.10: 研修選択時の既定ビューは「名簿・出欠」（業務頻度の最も高い操作）
    setPanelView('roster');
    // v376.11: 既存研修選択時は大画面モーダルで表示
    setDetailModalOpen(true);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // v376.16: 既存研修モーダルを閉じる。退避していた新規入力があれば右ペインへ復元する。
  const closeDetail = () => {
    setDetailModalOpen(false);
    setFieldErrors({});
    setForm(pendingNewForm ?? buildEmptyForm(effectiveDefault));
    setPendingNewForm(null);
    setIsNew(true);
    setSaveError(null);
    setSaveSuccess(false);
    setUploadedFileName('');
    setSettingsOpen(false);
    setPanelView('form');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    clearFieldError(name === 'inquiryPhone' || name === 'inquiryEmail' ? 'inquiryContact' : name);
    if (type === 'checkbox') {
      setForm((prev) => ({ ...prev, [name]: (e.target as HTMLInputElement).checked }));
      return;
    }
    if (type === 'number') {
      setForm((prev) => ({ ...prev, [name]: Number(value) }));
      return;
    }
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleFeeChange = (idx: number, field: keyof TrainingFee, value: string) => {
    clearFieldError('fees');
    setForm((prev) => {
      const fees = (prev.fees ?? []).map((f, i) =>
        i === idx ? { ...f, [field]: field === 'amount' ? Number(value) : value } : f,
      );
      return { ...prev, fees };
    });
  };

  const addFee = () => {
    setForm((prev) => ({ ...prev, fees: [...(prev.fees ?? []), { label: '', amount: 0 }] }));
  };

  const removeFee = (idx: number) => {
    setForm((prev) => ({ ...prev, fees: (prev.fees ?? []).filter((_, i) => i !== idx) }));
  };

  // 2026-10-18 BR-21: 会員番号を尋ねるか。触っていない間は費用から提案する（会員と非会員で金額が違えば尋ねる）。
  // 一度でも切り替えたら、その値を保存する。
  const suggestedAskMemberNumber = isFieldOn('fees')
    && new Set((form.fees ?? []).map((f) => Number(f.amount))).size >= 2;
  const effectiveAskMemberNumber = typeof form.askMemberNumber === 'boolean'
    ? form.askMemberNumber
    : suggestedAskMemberNumber;

  const readFileAsBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve((reader.result as string).split(',')[1]);
      reader.onerror = () => reject(new Error('ファイル読み込みに失敗しました。'));
      reader.readAsDataURL(file);
    });

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      setSaveError('ファイルサイズは5MB以下にしてください。');
      return;
    }

    setUploading(true);
    setSaveError(null);
    try {
      const base64 = await readFileAsBase64(file);
      // v354: v351 で導入した client (pdfjs-dist) レンダリング経路は
      // pdfjs-dist の Node-only コードに含まれる import.meta が vite-singlefile の
      // plain script bundle で SyntaxError を起こし会員/管理者シェルを破壊した
      // ため完全撤去（src/lib/pdfThumbnail.ts と pdfjs-dist 依存ごと削除）。
      // サムネイル生成は v350 のサーバサイド polling + 10 分 trigger backfill +
      // 「サムネイル再生成」ボタンで充分に賄う。
      const result = await api.uploadTrainingFile(base64, file.name, file.type);
      setForm((prev) => ({ ...prev, guidePdfUrl: result.url, thumbnailUrl: result.thumbnailUrl || '' }));
      setUploadedFileName(file.name);
      // v350: 生成状態を即時反映。
      // 'generated' = サーバ同期生成 / 'pending' = trigger 後追い / 'failed' = 手動再生成促し
      const st = result.thumbnailGenerationStatus;
      if (st === 'generated') { setThumbnailStatus('idle'); setThumbnailStatusMsg(''); }
      else if (st === 'pending') {
        setThumbnailStatus('pending');
        setThumbnailStatusMsg('サムネイル生成に時間がかかっています。10 分以内に自動生成されます。すぐ反映したい場合は「サムネイル再生成」を押してください。');
      } else if (st === 'failed') {
        setThumbnailStatus('failed');
        setThumbnailStatusMsg('サムネイル生成に失敗しました。「サムネイル再生成」で再試行してください。');
      } else {
        setThumbnailStatus('idle');
        setThumbnailStatusMsg('');
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'ファイルアップロードに失敗しました。');
    } finally {
      setUploading(false);
    }
  };

  // 項目見出しと入力欄を結び付ける id。入力欄が 1 つの項目は label の htmlFor で、
  // 複数の部品から成る項目（費用の行・ファイル選択）は見出しを group の名前にする（label にすると結び付く欄が無い）。
  const fieldId = (key: keyof TrainingFieldConfig) => `${uid}-field-${key}`;
  const fieldHeaderId = (key: keyof TrainingFieldConfig) => `${uid}-field-${key}-label`;
  const renderFieldHeader = (label: string, key: keyof TrainingFieldConfig, asGroup = false) => (
    <div className="mb-1 flex items-center justify-between gap-2">
      {asGroup || !isFieldOn(key)
        ? <p id={fieldHeaderId(key)} className="block text-sm font-medium text-slate-700">{label}</p>
        : <label id={fieldHeaderId(key)} htmlFor={fieldId(key)} className="block text-sm font-medium text-slate-700">{label}</label>}
      <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-2 py-1">
        <span className={`text-[11px] font-semibold ${isFieldOn(key) ? 'text-emerald-700' : 'text-slate-500'}`}>
          {isFieldOn(key) ? '有効' : '無効'}
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={isFieldOn(key)}
          aria-label={`${label}の有効/無効切替`}
          onClick={() => toggleField(key)}
          className={`relative inline-flex h-5 w-10 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 ${
            isFieldOn(key) ? 'bg-primary-600' : 'bg-slate-300'
          }`}
          title={isFieldOn(key) ? 'この項目を無効にする（申込画面に表示しない）' : 'この項目を有効にする'}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
              isFieldOn(key) ? 'translate-x-5' : 'translate-x-1'
            }`}
          />
        </button>
      </div>
    </div>
  );

  const renderOffHint = () => (
    <p className="text-xs text-slate-500 mt-1">この項目は<span className="font-semibold">無効</span>です。申込画面（公開ポータル）にも表示されません。スイッチをONにすると有効化され、入力・公開表示されます。</p>
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const wasNew = isNew; // v376.16: 新規作成か既存更新かを送信時点で確定

    // 2026-11-02（docs/319 C・BR-22）: 誤りを 1 件ずつではなくまとめて確かめる。確認の定義はサーバーと共有（src/shared/trainingRules.mjs）
    const inquiryPerson = String(form.inquiryPerson || '').trim();
    const inquiryPhone = String(form.inquiryPhone || '').trim();
    const inquiryEmail = String(form.inquiryEmail || '').trim();
    const found: { field: string; message: string }[] = validateTrainingRegistration({
      title: form.title,
      date: form.date,
      organizer: form.organizer,
      location: form.location,
      summary: form.summary,
      inquiryPerson,
      capacityEnabled: isFieldOn('capacity'),
      capacity: form.capacity,
      feesEnabled: isFieldOn('fees'),
      fees: form.fees ?? [],
      applicationOpenDate: isFieldOn('applicationOpenDate') ? form.applicationOpenDate : '',
      applicationCloseDate: isFieldOn('applicationCloseDate') ? form.applicationCloseDate : '',
      applicationUrl: isFieldOn('applicationUrl') ? form.applicationUrl : '',
    });
    if (!inquiryPhone && !inquiryEmail) {
      found.push({ field: 'inquiryContact', message: '問い合わせ窓口の電話番号またはメールアドレスを入力してください（どちらか必須）。' });
    }
    if (inquiryPhone && !PHONE_PATTERN.test(inquiryPhone)) {
      found.push({ field: 'inquiryContact', message: '電話番号の形式が正しくありません。' });
    }
    if (inquiryEmail && !EMAIL_PATTERN.test(inquiryEmail)) {
      found.push({ field: 'inquiryContact', message: 'メールアドレスの形式が正しくありません。' });
    }
    if (found.length > 0) {
      const grouped: Record<string, string[]> = {};
      for (const e of found) (grouped[e.field] ||= []).push(e.message);
      setFieldErrors(grouped);
      setSaveSuccess(false);
      setSaveError(null); // 入力の誤りはフォーム上部の要約と各入力欄に出す（04_UIUX §5 のエラー表示）
      setErrorNonce((n) => n + 1);
      return;
    }
    setFieldErrors({});

    // 後方互換: inquiryContactValue には電話優先で1件格納
    const primaryContact = inquiryPhone || inquiryEmail;
    const primaryType = inquiryPhone ? 'PHONE' : 'EMAIL';

    await saveGuard.run(async () => {
      setSaving(true);
      setSaveError(null);
      setSaveSuccess(false);
      try {
        const saved = await onSave({
          ...form,
          // 2026-10-13: 申込開始日・締切日を「無効」にしたら空で保存する。以前は古い日付が残り、
          // 画面に出ない締切日で受付の判定が続いていた（「締切なし」のつもりでも受付が閉じた）。
          applicationOpenDate: isFieldOn('applicationOpenDate') ? form.applicationOpenDate : '',
          applicationCloseDate: isFieldOn('applicationCloseDate') ? form.applicationCloseDate : '',
          inquiryPerson,
          inquiryPhone,
          inquiryEmail,
          inquiryContactValue: primaryContact,
          inquiryContactType: primaryType,
          askMemberNumber: effectiveAskMemberNumber,
        });
        if (wasNew) {
          // v376.16: 新規作成（inline 右ペイン）成功後は空の新規フォームへ戻し、次の登録に備える。
          // 右ペインは isNew のときのみ表示されるため、ここで isNew を維持しないと空白化する。
          setForm(buildEmptyForm(effectiveDefault));
          setUploadedFileName('');
          setSettingsOpen(false);
          if (fileInputRef.current) fileInputRef.current.value = '';
        } else {
          // 既存更新（モーダル）はモーダルを開いたまま最新値を反映
          setForm({
            ...saved,
            date: normalizeDateTime(saved.date),
            applicationOpenDate: normalizeDateOnly(saved.applicationOpenDate),
            applicationCloseDate: normalizeDateOnly(saved.applicationCloseDate),
          });
        }
        setSaveSuccess(true);
        setTimeout(() => setSaveSuccess(false), 3000);
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : '保存に失敗しました。');
      } finally {
        setSaving(false);
      }
    });
  };

  const inputCls =
    'w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500';

  // 2026-11-02（docs/319 C）: 項目ごとの誤りを入力欄に結び付ける（aria-invalid・aria-describedby・赤枠）
  const errId = (key: string) => `${uid}-err-${key}`;
  const invalidProps = (key: string) => (fieldErrors[key]
    ? { 'aria-invalid': true as const, 'aria-describedby': errId(key) }
    : {});
  const clsFor = (key: string, base = inputCls) => (fieldErrors[key] ? `${base} border-red-500 bg-red-50` : base);
  const renderFieldError = (key: string) => (fieldErrors[key] ? (
    <ul id={errId(key)} className="mt-1 space-y-0.5 text-xs text-red-600">
      {fieldErrors[key].map((m) => <li key={m}>{m}</li>)}
    </ul>
  ) : null);

  // v376.11: 編集 form JSX を関数抽出。inline (新規登録) とモーダル (既存編集) の双方で同一 form を再利用する。
  const renderEditForm = () => (
    <form ref={formRef} onSubmit={handleSubmit} noValidate className="p-6 space-y-5">
      {readOnly && (
        <p className="text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
          この研修は他の担当者が登録したため、閲覧のみです（研修登録者は自分が登録した研修だけ編集できます）。
        </p>
      )}
      <fieldset disabled={readOnly} className="space-y-5 min-w-0 border-0 p-0 m-0">
      {/* 04_UIUX: 入力エラーは赤枠・項目ごとのメッセージ・上部の要約の 3 点。要約は直すまで消さない */}
      {Object.keys(fieldErrors).length > 0 && (
        <div role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
          入力に誤りがあります（{Object.values(fieldErrors).reduce((n: number, list: string[]) => n + list.length, 0)} 件）。赤く示した項目を直してください。
        </div>
      )}
      <div className="border border-slate-200 rounded-lg overflow-hidden">
        <button
          type="button"
          onClick={() => setSettingsOpen((prev) => !prev)}
          className="w-full flex items-center justify-between px-4 py-3 bg-slate-50 hover:bg-slate-100 text-sm font-medium text-slate-700"
        >
          <span>表示項目設定（任意項目）</span>
          <span className="text-xs text-slate-500">
            {TRAINING_OPTIONAL_FIELD_DEFS.filter((f) => isFieldOn(f.key)).length}/{TRAINING_OPTIONAL_FIELD_DEFS.length}
          </span>
        </button>
        {settingsOpen && (
          <div className="px-4 py-4 border-t border-slate-200 bg-white">
            <p className="text-xs text-slate-500 mb-3">各項目の有効/無効は「有効/無効」スイッチ、または以下一覧から切り替えできます。<span className="font-semibold">無効にした項目は申込画面（公開ポータル）に表示されません</span>。<br /><span className="font-semibold">申込URL</span> を無効にすると公開ポータルで<span className="font-semibold">申込ボタン自体を表示しません（閲覧のみ）</span>。有効＋URL空＝内部申込フォーム、有効＋URL設定＝外部フォームへのリンク。</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {TRAINING_OPTIONAL_FIELD_DEFS.map(({ key, label }) => (
                <label key={key} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isFieldOn(key)}
                    onChange={() => toggleField(key)}
                    className="w-4 h-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                  />
                  {label}
                </label>
              ))}
            </div>
          </div>
        )}
      </div>

      <div>
        <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            id="isNonMandatory"
            name="isNonMandatory"
            checked={form.isNonMandatory || false}
            onChange={handleChange}
            className="w-4 h-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
          />
          法定外研修として登録する
        </label>
      </div>

      <div>
        <label htmlFor={`${uid}-f1`} className="block text-sm font-medium text-slate-700 mb-1">研修タイトル <span className="text-red-500">*</span></label>
        <input id={`${uid}-f1`} className={clsFor('title')} name="title" value={form.title} onChange={handleChange} {...invalidProps('title')} />
        {renderFieldError('title')}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor={`${uid}-f2`} className="block text-sm font-medium text-slate-700 mb-1">開催日時(開始) <span className="text-red-500">*</span></label>
          <input id={`${uid}-f2`} className={clsFor('date')} type="datetime-local" name="date" value={form.date} onChange={handleChange} {...invalidProps('date')} />
          {renderFieldError('date')}
        </div>
        <div>
          <label htmlFor={`${uid}-f3`} className="block text-sm font-medium text-slate-700 mb-1">終了時刻</label>
          <input id={`${uid}-f3`} className={inputCls} type="time" name="endTime" value={form.endTime || ''} onChange={handleChange} placeholder="例: 12:00" />
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor={`${uid}-f4`} className="block text-sm font-medium text-slate-700 mb-1">主催者 <span className="text-red-500">*</span></label>
          <input id={`${uid}-f4`} className={clsFor('organizer')} name="organizer" value={form.organizer || ''} onChange={handleChange} {...invalidProps('organizer')} />
          {renderFieldError('organizer')}
        </div>
      </div>

      <div>
        <label htmlFor={`${uid}-f5`} className="block text-sm font-medium text-slate-700 mb-1">研修概要 <span className="text-red-500">*</span></label>
        <textarea id={`${uid}-f5`} className={clsFor('summary')} name="summary" value={form.summary || ''} onChange={handleChange} rows={2} {...invalidProps('summary')} />
        {renderFieldError('summary')}
      </div>

      <div>
        {renderFieldHeader('詳細説明', 'description')}
        {isFieldOn('description') ? (
          <textarea id={fieldId('description')} className={inputCls} name="description" value={form.description || ''} onChange={handleChange} rows={4} />
        ) : (
          renderOffHint()
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor={`${uid}-f6`} className="block text-sm font-medium text-slate-700 mb-1">開催場所 <span className="text-red-500">*</span></label>
          <input id={`${uid}-f6`} className={clsFor('location')} name="location" value={form.location} onChange={handleChange} {...invalidProps('location')} />
          {renderFieldError('location')}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          {/* 2026-11-02（docs/319 §5.8）: 定員は有効なら 1 以上が必須。無効＝定員なし */}
          {renderFieldHeader('定員', 'capacity')}
          {isFieldOn('capacity') ? (
            <>
              <input id={fieldId('capacity')} aria-label="定員（人）" className={clsFor('capacity')} type="number" min={1} step={1} name="capacity" value={form.capacity} onChange={handleChange} {...invalidProps('capacity')} />
              {renderFieldError('capacity')}
            </>
          ) : (
            <p className="text-xs text-slate-500 mt-1">定員なし（満員になりません）。公開ポータルにも定員を表示しません。定員を設ける場合はスイッチをONにしてください。</p>
          )}
        </div>
      </div>

      <div>
        {renderFieldHeader('研修費用', 'fees', true)}
        {isFieldOn('fees') ? (
          <div role="group" aria-labelledby={fieldHeaderId('fees')} className="space-y-2">
            {(form.fees ?? []).map((fee, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  className={clsFor('fees', 'border border-slate-300 rounded-lg px-3 py-2 text-sm w-40')}
                  placeholder="費用名"
                  aria-label={`費用 ${idx + 1} の名称`}
                  value={fee.label}
                  onChange={(e) => handleFeeChange(idx, 'label', e.target.value)}
                  {...invalidProps('fees')}
                />
                <input
                  className={clsFor('fees', 'border border-slate-300 rounded-lg px-3 py-2 text-sm w-32')}
                  type="number"
                  min={0}
                  step={1}
                  value={fee.amount}
                  aria-label={`費用 ${idx + 1} の金額（円）`}
                  onChange={(e) => handleFeeChange(idx, 'amount', e.target.value)}
                  {...invalidProps('fees')}
                />
                <span className="text-sm text-slate-500">円</span>
                {(form.fees ?? []).length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeFee(idx)}
                    className="text-slate-400 hover:text-red-500"
                    title="削除"
                  >
                    <TrashIcon className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
            <button type="button" onClick={addFee} className="text-sm text-primary-600 hover:text-primary-700 inline-flex items-center gap-1">
              <PlusIcon className="w-4 h-4" />費用行を追加
            </button>
            {renderFieldError('fees')}
          </div>
        ) : (
          <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-3 py-2 mt-1">
            参加費無料として申込者に表示されます。費用を設定する場合はスイッチをONにしてください。
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          {renderFieldHeader('申込開始日', 'applicationOpenDate')}
          {isFieldOn('applicationOpenDate') ? (
            <>
              <input id={fieldId('applicationOpenDate')} className={clsFor('applicationOpenDate')} type="date" name="applicationOpenDate" value={form.applicationOpenDate || ''} onChange={handleChange} {...invalidProps('applicationOpenDate')} />
              {renderFieldError('applicationOpenDate')}
            </>
          ) : (
            renderOffHint()
          )}
        </div>
        <div>
          {renderFieldHeader('申込締切日', 'applicationCloseDate')}
          {isFieldOn('applicationCloseDate') ? (
            <>
              <input id={fieldId('applicationCloseDate')} className={clsFor('applicationCloseDate')} type="date" name="applicationCloseDate" value={form.applicationCloseDate || ''} onChange={handleChange} {...invalidProps('applicationCloseDate')} />
              {renderFieldError('applicationCloseDate')}
            </>
          ) : (
            renderOffHint()
          )}
        </div>
      </div>
      {/* 2026-11-02（BR-22）: 受付期間の決まりを入力欄のそばに出す */}
      <p className="text-xs text-slate-500 -mt-3">受付は開催日の当日 23:59 まで（日本時間）です。申込締切日は開催日以前、申込開始日は締切日以前にしてください。</p>

      <div>
        {renderFieldHeader('講師', 'instructor')}
        {isFieldOn('instructor') ? (
          <input id={fieldId('instructor')} className={inputCls} name="instructor" value={form.instructor || ''} onChange={handleChange} />
        ) : (
          renderOffHint()
        )}
      </div>

      <div>
        {renderFieldHeader('案内PDF(最大5MB)', 'guidePdfUrl', true)}
        {isFieldOn('guidePdfUrl') ? (
          <div role="group" aria-labelledby={fieldHeaderId('guidePdfUrl')} className="flex items-center gap-3">
            {/* input を display:none（hidden）にするとキーボードでは選べない。sr-only で Tab 到達可能にし、枠にフォーカスを表示する */}
            <label className="cursor-pointer inline-flex items-center gap-2 px-4 py-2 border border-slate-300 rounded-lg text-sm text-slate-700 hover:bg-slate-50 focus-within:ring-2 focus-within:ring-primary-400">
              {uploading ? 'アップロード中...' : 'ファイルを選択'}
              <input ref={fileInputRef} type="file" accept=".pdf,image/*" className="sr-only" aria-label="案内PDF・画像を選択" onChange={handleFileChange} disabled={uploading} />
            </label>
            {(uploadedFileName || form.guidePdfUrl) && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm text-slate-600">
                  {uploadedFileName && <span className="truncate max-w-40">{uploadedFileName}</span>}
                  {form.guidePdfUrl && (
                    <a href={form.guidePdfUrl} target="_blank" rel="noopener noreferrer" className="text-primary-600 hover:underline text-xs">
                      ファイルを開く
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setForm((prev) => ({ ...prev, guidePdfUrl: '', thumbnailUrl: '' }));
                      setUploadedFileName('');
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    className="text-slate-400 hover:text-red-500"
                    title="削除"
                  >
                    <TrashIcon className="w-4 h-4" />
                  </button>
                </div>
                {form.guidePdfUrl && (
                  <div className="max-w-sm space-y-2">
                    {form.thumbnailUrl ? (
                      <PdfThumbnail
                        thumbnailUrl={form.thumbnailUrl}
                        fileUrl={form.guidePdfUrl}
                        fetchThumbnail={api.getFileThumbnail.bind(api)}
                        height={130}
                        onPreview={form.guidePdfUrl ? () => setPdfPreviewOpen(true) : undefined}
                      />
                    ) : (
                      <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded p-2">
                        サムネイル画像はまだ生成されていません。
                      </p>
                    )}
                    {(thumbnailStatusMsg || thumbnailStatus !== 'idle') && (
                      <p className={`text-xs ${thumbnailStatus === 'failed' ? 'text-red-600' : 'text-amber-700'}`}>
                        {thumbnailStatusMsg}
                      </p>
                    )}
                    {form.id && (
                      <button
                        type="button"
                        disabled={thumbnailStatus === 'regenerating' || thumbnailGuard.busy}
                        onClick={() => thumbnailGuard.run(async () => {
                          setThumbnailStatus('regenerating');
                          setThumbnailStatusMsg('サムネイルを再生成中...');
                          try {
                            const r = await api.regenerateThumbnailForTraining(form.id!);
                            if (r.thumbnailGenerationStatus === 'generated' && r.thumbnailUrl) {
                              setForm((prev) => ({ ...prev, thumbnailUrl: r.thumbnailUrl }));
                              setThumbnailStatus('idle');
                              setThumbnailStatusMsg('サムネイルを再生成しました。');
                            } else if (r.thumbnailGenerationStatus === 'pending') {
                              setThumbnailStatus('pending');
                              setThumbnailStatusMsg('Drive 側のサムネイル生成がまだ完了していません。1〜5 分待って再試行してください。');
                            } else {
                              setThumbnailStatus('failed');
                              setThumbnailStatusMsg(`サムネイル再生成に失敗しました: ${r.reason || r.thumbnailGenerationStatus}`);
                            }
                          } catch (e) {
                            setThumbnailStatus('failed');
                            setThumbnailStatusMsg(e instanceof Error ? e.message : 'サムネイル再生成に失敗しました。');
                          }
                        })}
                        className="inline-flex min-h-[44px] items-center gap-2 px-3 py-2 text-xs rounded border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50"
                      >
                        {thumbnailStatus === 'regenerating' ? '再生成中...' : 'サムネイル再生成'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          renderOffHint()
        )}
      </div>

      {/* v376.30: 外部申込フォーム URL（Google フォーム等）。設定すると公開ポータルの「申し込む」ボタンが外部リンクに置換される */}
      <div>
        {renderFieldHeader('申込URL', 'applicationUrl')}
        {isFieldOn('applicationUrl') ? (
          <>
            <input
              id={fieldId('applicationUrl')}
              type="url"
              className={clsFor('applicationUrl')}
              name="applicationUrl"
              value={form.applicationUrl || ''}
              onChange={handleChange}
              placeholder="https://forms.gle/... または https://docs.google.com/forms/..."
              {...invalidProps('applicationUrl')}
            />
            {renderFieldError('applicationUrl')}
            <p className="text-xs text-slate-500 mt-1">
              入力すると公開ポータルの「申し込む」ボタンが外部申込フォームへのリンクに置換されます。空欄にすると内部申込フローを使用します。
            </p>
          </>
        ) : (
          renderOffHint()
        )}
      </div>

      <label className="flex items-center gap-3 text-sm text-slate-700 cursor-pointer">
        <input
          type="checkbox"
          id="cancelAllowed"
          name="cancelAllowed"
          checked={form.cancelAllowed === true}
          onChange={handleChange}
          className="w-4 h-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
        />
        この研修は申込キャンセルを許可する
      </label>

      <div>
        <label className="flex items-center gap-3 text-sm text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            id={`${uid}-askMemberNumber`}
            checked={effectiveAskMemberNumber}
            onChange={(e) => setForm((prev) => ({ ...prev, askMemberNumber: e.target.checked }))}
            aria-describedby={`${uid}-askMemberNumber-help`}
            className="w-4 h-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
          />
          申込フォームで介護支援専門員番号を尋ねる（会員かどうかを確かめる）
        </label>
        <p id={`${uid}-askMemberNumber-help`} className="text-xs text-slate-500 mt-1 ml-7">
          {typeof form.askMemberNumber === 'boolean'
            ? '番号と氏名が会員と一致した申込は、名簿で「会員」と表示されます。空欄・不一致は非会員です。'
            : `費用から自動で${suggestedAskMemberNumber ? '「尋ねる」' : '「尋ねない」'}にしています（会員と非会員で金額が違うときに尋ねます）。`}
        </p>
      </div>

      <div className="border border-slate-200 rounded-lg p-4 bg-slate-50 space-y-3">
        <p className="text-xs font-semibold text-slate-600 tracking-wide">問い合わせ窓口</p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor={`${uid}-f8`} className="block text-sm font-medium text-slate-700 mb-1">担当者 <span className="text-red-500">*</span></label>
            <input id={`${uid}-f8`} className={clsFor('inquiryPerson')} name="inquiryPerson" value={form.inquiryPerson || ''} onChange={handleChange} placeholder="例: 事務局 田中" {...invalidProps('inquiryPerson')} />
            {renderFieldError('inquiryPerson')}
          </div>
          <div>
            <label htmlFor={`${uid}-f9`} className="block text-sm font-medium text-slate-700 mb-1">
              電話番号 <span className="text-slate-400 text-xs">(どちらか必須)</span>
            </label>
            <input id={`${uid}-f9`} className={clsFor('inquiryContact')} type="tel" name="inquiryPhone" value={form.inquiryPhone || ''} onChange={handleChange} placeholder="072-000-0000" {...invalidProps('inquiryContact')} />
          </div>
          <div>
            <label htmlFor={`${uid}-f10`} className="block text-sm font-medium text-slate-700 mb-1">
              メールアドレス <span className="text-slate-400 text-xs">(どちらか必須)</span>
            </label>
            <input id={`${uid}-f10`} className={clsFor('inquiryContact')} type="email" name="inquiryEmail" value={form.inquiryEmail || ''} onChange={handleChange} placeholder="support@example.com" {...invalidProps('inquiryContact')} />
          </div>
        </div>
        {renderFieldError('inquiryContact')}
      </div>

      {saveError && <div role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg p-3">{saveError}</div>}
      {saveSuccess && <div className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg p-3">保存しました。</div>}

      {!readOnly && (
      <div className="flex justify-end pt-2">
        <button
          type="submit"
          disabled={saving || uploading || saveGuard.busy}
          className="bg-primary-600 hover:bg-primary-700 disabled:opacity-50 text-white px-6 py-2 rounded-lg text-sm font-medium"
        >
          {saving ? '保存中...' : isNew ? '登録する' : '変更を保存'}
        </button>
      </div>
      )}
      </fieldset>
    </form>
  );

  // v376.32: 申込ディープリンク（…/exec?t=<研修ID>）をコピー。
  // GAS iframe ではクリップボード API が拒否され得るため、失敗時は URL を表示して手動コピーさせる。
  const handleCopyApplyLink = async () => {
    if (!form.id) return;
    const url = buildPublicTrainingApplyUrl(form.id);
    setApplyLinkUrl(url);
    try {
      await navigator.clipboard.writeText(url);
      setApplyLinkMsg('✓ 申込リンクをコピーしました');
    } catch {
      setApplyLinkMsg('コピーできませんでした。下のリンクを選択して手動でコピーしてください。');
    }
  };

  // v376.39: 当該研修に紐づけた公式LINE投稿依頼を事前入力で開く（文脈起点の作成）。
  // 申込リンクは trainingApplyUrl に格納（本文には重複させない）。保存後は DRAFT で投稿依頼コンソールに合流。
  const handleCreateLinePost = () => {
    if (!form.id) return;
    setLineEditorInitial({
      targetType: 'TRAINING',
      targetId: form.id,
      // v376.45: 研修の申込URL→無ければ公開申込ディープリンクを自動入力
      trainingApplyUrl: String(form.applicationUrl || '').trim() || buildPublicTrainingApplyUrl(form.id),
      text: buildTrainingLinePostDraft({ title: form.title, date: formatTrainingDateJa(form.date, form.endTime), location: form.location }),
    });
  };

  // v376.11: タブ + 削除/復元 ボタン群（inline で使わず、モーダル header にのみ表示）。
  const tabsJsx = !isNew ? (
    <div className="flex flex-col gap-2">
    <div className="flex gap-1 flex-nowrap">
      <button
        type="button"
        onClick={() => setPanelView('roster')}
        className={`text-sm px-3 py-2 min-h-[44px] rounded-lg border font-medium transition-colors ${panelView === 'roster' ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-slate-300 text-slate-600 hover:bg-slate-50'}`}
      >名簿 / 出欠</button>
      {!readOnly && (
      <button
        type="button"
        onClick={() => setPanelView('mail')}
        className={`text-sm px-3 py-2 min-h-[44px] rounded-lg border font-medium transition-colors ${panelView === 'mail' ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-slate-300 text-slate-600 hover:bg-slate-50'}`}
      >メール送信</button>
      )}
      <button
        type="button"
        onClick={() => setPanelView('form')}
        className={`text-sm px-3 py-2 min-h-[44px] rounded-lg border font-medium transition-colors ${panelView === 'form' ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-slate-300 text-slate-600 hover:bg-slate-50'}`}
      >{readOnly ? '内容' : '編集'}</button>
      {!form.isDeleted && onDelete && (
        <button
          type="button"
          onClick={handleDelete}
          disabled={deleting}
          className="text-sm px-3 py-2 min-h-[44px] rounded-lg border border-red-300 text-red-600 hover:bg-red-50 font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          aria-label="この研修を削除"
        >{deleting ? '処理中...' : '🗑 削除'}</button>
      )}
      {form.isDeleted && onRestore && (
        <button
          type="button"
          onClick={handleRestore}
          disabled={deleting}
          className="text-sm px-3 py-2 min-h-[44px] rounded-lg border border-emerald-300 text-emerald-700 hover:bg-emerald-50 font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          aria-label="この研修を復元"
        >{deleting ? '処理中...' : '↺ 復元'}</button>
      )}
      {!form.isDeleted && form.id && (
        <button
          type="button"
          onClick={handleCopyApplyLink}
          className="text-sm px-3 py-2 min-h-[44px] rounded-lg border border-sky-300 text-sky-700 hover:bg-sky-50 font-medium transition-colors"
          aria-label="申込ページの共有リンク（ディープリンク）をコピー"
        >🔗 申込リンク</button>
      )}
      {!form.isDeleted && form.id && !readOnly && (
        <button
          type="button"
          onClick={handleCreateLinePost}
          className="text-sm px-3 py-2 min-h-[44px] rounded-lg border border-emerald-300 text-emerald-700 hover:bg-emerald-50 font-medium transition-colors"
          aria-label="この研修に紐づけて公式LINE投稿依頼を作成"
        >📱 LINE投稿依頼</button>
      )}
    </div>
    {applyLinkUrl && (
      <div className="text-xs text-slate-600">
        <div className="mb-1">{applyLinkMsg}</div>
        <input
          readOnly
          value={applyLinkUrl}
          onFocus={(e) => e.currentTarget.select()}
          className="w-full rounded border border-slate-300 px-2 py-1 font-mono text-[11px]"
          aria-label="申込共有リンク"
        />
      </div>
    )}
    </div>
  ) : null;

  return (
    <div className="space-y-6">
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-slate-800">研修登録・変更</h2>
          <p className="text-slate-500 text-sm mt-1">研修情報の新規登録と既存研修の編集を行います。</p>
        </div>
        <button
          type="button"
          onClick={startNew}
          className="flex items-center gap-2 bg-primary-600 hover:bg-primary-700 text-white px-4 py-2 rounded-lg text-sm font-medium"
        >
          <PlusIcon className="w-4 h-4" />
          新規登録
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-1 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-lg font-bold text-slate-800">研修一覧</h3>
              <span className="text-xs text-slate-500">
                {filteredTrainings.length} / {trainings.length} 件
              </span>
            </div>
            {/* v376.7: フィルター UI */}
            <div className="space-y-2">
              <div className="flex gap-2">
                <select
                  value={String(filterYear)}
                  onChange={(e) => setFilterYear(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))}
                  className="flex-1 text-xs border border-slate-300 rounded px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-primary-500"
                  aria-label="年度フィルター"
                >
                  {availableYears.map((y) => (
                    <option key={y} value={y}>{y} 年度{y === currentFiscalYear() ? '（今年度）' : ''}</option>
                  ))}
                  <option value="ALL">すべての年度</option>
                </select>
                <select
                  value={filterStatus}
                  onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}
                  className="flex-1 text-xs border border-slate-300 rounded px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-primary-500"
                  aria-label="状態フィルター"
                >
                  <option value="ALL">すべて</option>
                  <option value="OPEN">{ACCEPT_STATUS_LABEL.OPEN}</option>
                  <option value="CLOSED">{ACCEPT_STATUS_LABEL.CLOSED}</option>
                  <option value="DELETED">削除済</option>
                </select>
              </div>
              <input
                type="text"
                value={filterKeyword}
                onChange={(e) => setFilterKeyword(e.target.value)}
                placeholder="🔍 研修名・主催者で検索"
                className="w-full text-xs border border-slate-300 rounded px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-primary-500"
                aria-label="キーワード検索"
              />
            </div>
          </div>
          <ul className="divide-y divide-slate-100 max-h-[640px] overflow-y-auto">
            {filteredTrainings.length === 0 && (
              <li className="p-4 text-sm text-slate-400 text-center">
                {trainings.length === 0 ? '研修データがありません。' : '該当する研修がありません。'}
              </li>
            )}
            {filteredTrainings.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => loadTraining(t)}
                  className={`w-full text-left px-4 py-3 hover:bg-slate-50 ${
                    form.id === t.id && !isNew ? 'bg-primary-50 border-l-2 border-primary-500' : ''
                  } ${t.isDeleted ? 'opacity-60' : ''}`}
                >
                  <p className="text-sm font-medium text-slate-800 truncate">
                    {t.isDeleted && <span className="inline-block mr-1 px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-[10px] align-middle">削除済</span>}
                    {t.title}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">{formatTrainingDateJa(t.date, t.endTime)} / {ACCEPT_STATUS_LABEL[t.status] ?? t.status}</p>
                </button>
              </li>
            ))}
          </ul>
        </div>

        {/* v376.15: 右ペインは「新規登録専用エリア」として固定。既存研修の編集・名簿・メールは
            すべてモーダルで扱うため、右ペインはモーダル非表示時（=isNew）に新規登録フォームのみ表示する。 */}
        <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 shadow-sm">
          {isNew && (
            <>
              <div className="p-4 border-b border-slate-100">
                <h3 className="text-lg font-bold text-slate-800">新規研修登録</h3>
              </div>
              {renderEditForm()}
            </>
          )}
        </div>
      </div>

      {/* v376.11: 既存研修詳細を大画面モーダルで表示。新規登録は inline で従来通り */}
      <TrainingDetailModal
        open={detailModalOpen && !isNew}
        title={form.title || '(未入力)'}
        onClose={closeDetail}
        headerActions={tabsJsx}
      >
        {detailModalOpen && !isNew && (
          panelView === 'roster' ? (
            <TrainingRoster
              trainingId={form.id}
              trainingTitle={form.title}
              trainingDate={formatTrainingDateJa(form.date, form.endTime)}
              onBack={() => setPanelView('form')}
              readOnly={readOnly}
            />
          ) : panelView === 'mail' && !readOnly ? (
            <TrainingMailSender
              trainingId={form.id}
              trainingTitle={form.title}
              onBack={() => setPanelView('form')}
            />
          ) : (
            renderEditForm()
          )
        )}
      </TrainingDetailModal>

      {/* v358: PDF プレビュー lightbox (高解像度 PNG モーダル) */}
      <PdfPreviewModal
        open={pdfPreviewOpen}
        onClose={() => setPdfPreviewOpen(false)}
        fileUrl={form.guidePdfUrl || ''}
        title={form.title || '案内PDFプレビュー'}
        fetchHighResImage={(url) => api.getFileThumbnail(url, 2000)}
      />

      {/* v376.39: 当該研修に紐づけた公式LINE投稿依頼ポップアップ（z-[60] で研修モーダルの上に重畳） */}
      {lineEditorInitial !== null && (
        <LinePostEditorModal
          key={lineEditorInitial.targetId || 'line-new'}
          api={api}
          trainings={trainings}
          initial={lineEditorInitial}
          onClose={() => setLineEditorInitial(null)}
          onSaved={() => setLineEditorInitial(null)}
        />
      )}
    </div>
  );
};

export default TrainingManagement;
