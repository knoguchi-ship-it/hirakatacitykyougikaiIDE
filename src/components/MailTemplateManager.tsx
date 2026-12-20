/**
 * v376.42: 全メール種別共通のテンプレート管理パネル。
 * 名前付きスナップショットの 一覧/読込/上書き保存/新規保存/削除 を提供する。
 * カテゴリ単位で自前に一覧を取得し、global state を共有しない（複数カードの並置で衝突しない）。
 *
 * 上書き保存: 「読み込む」した テンプレートの id を保持し、「上書き保存」で同 id を update。
 * 新規保存:   名前を付けて別テンプレートとして insert。
 * runtime のメール本文は呼出側（System設定の <CAT>_SUBJECT/BODY）が正本で、本パネルは保存/読込のみ。
 */
import React, { useEffect, useState } from 'react';
import { ApiClient } from '../services/api';
import { EmailTemplate } from '../types';
import { useSubmitGuard } from '../shared/useSubmitGuard';

interface MailTemplateManagerProps {
  api: ApiClient;
  category: string;
  /** 現在の編集中の件名・本文（保存対象） */
  subject: string;
  body: string;
  /** テンプレート読込時に呼ぶ。件名・本文を呼出側 state へ反映する。 */
  onLoad: (subject: string, body: string) => void;
  /** 任意: 「デフォルトに戻す」で本文をこの値へ戻す（未指定ならボタン非表示） */
  /** 任意: 「デフォルトに戻す」で件名もこの値へ戻す */
}

const MailTemplateManager: React.FC<MailTemplateManagerProps> = ({
  api, category, subject, body, onLoad,
}) => {
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [loadedId, setLoadedId] = useState<string>('');
  const [showNew, setShowNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string>('');
  const [err, setErr] = useState<string | null>(null);
  // 2026-12-20（TRD §3.3 W4・docs/340 §13）: 保存・削除の二重押しを、再描画を待たない同期の印で止める
  const guard = useSubmitGuard();
  const failure = (label: string, e: unknown) => `${label}${e instanceof Error && e.message ? `（${e.message}）` : ''}`;

  useEffect(() => {
    let alive = true;
    api.listMailTemplates(category)
      .then((r) => { if (alive) setTemplates((r && r.templates) || []); })
      .catch(() => { if (alive) setErr('テンプレート一覧の取得に失敗しました'); });
    return () => { alive = false; };
  }, [api, category]);

  const loadedTemplate = templates.find((t) => t.id === loadedId) || null;
  const overwriteReasonId = `${React.useId()}-overwrite-reason`;

  const handleOverwrite = async () => {
    if (!loadedTemplate) return;
    if (!window.confirm(`テンプレート「${loadedTemplate.name}」を現在の件名・本文で上書き保存しますか？`)) return;
    await guard.run(async () => {
      setSaving(true); setErr(null);
      try {
        const saved = await api.saveMailTemplate({ id: loadedTemplate.id, category, name: loadedTemplate.name, subject, body });
        setTemplates((prev) => prev.map((t) => (t.id === saved.id ? saved : t)));
      } catch (e) { setErr(failure('上書き保存に失敗しました', e)); } finally { setSaving(false); }
    });
  };

  const handleSaveNew = async () => {
    if (!newName.trim()) return;
    await guard.run(async () => {
      setSaving(true); setErr(null);
      try {
        const saved = await api.saveMailTemplate({ category, name: newName.trim(), subject, body });
        // 同じ操作の 2 回目（前に受け付け済み）は一覧に 2 件並べない
        setTemplates((prev) => [saved, ...prev.filter((t) => t.id !== saved.id)]);
        setLoadedId(saved.id);
        setShowNew(false); setNewName('');
      } catch (e) { setErr(failure('保存に失敗しました', e)); } finally { setSaving(false); }
    });
  };

  const handleLoad = (t: EmailTemplate) => {
    if (!window.confirm(`「${t.name}」を読み込みますか？\n現在の件名・本文が置き換わります。`)) return;
    onLoad(t.subject, t.body);
    setLoadedId(t.id);
  };

  const handleDelete = async (t: EmailTemplate) => {
    if (!window.confirm(`「${t.name}」を削除しますか？`)) return;
    await guard.run(async () => {
      setDeleting(t.id); setErr(null);
      try {
        await api.deleteMailTemplate(t.id);
        setTemplates((prev) => prev.filter((x) => x.id !== t.id));
        if (loadedId === t.id) setLoadedId('');
      } catch (e) { setErr(failure('削除に失敗しました', e)); } finally { setDeleting(''); }
    });
  };

  return (
    <div className="mt-2 border border-slate-200 rounded-lg p-3 bg-slate-50">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <span className="text-xs font-semibold text-slate-700">テンプレート管理</span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!loadedTemplate || saving || guard.busy}
            className="text-xs px-2 py-1 rounded border border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-40"
            title={loadedTemplate ? `「${loadedTemplate.name}」を上書き` : '先にテンプレートを読み込むと上書きできます'}
            aria-describedby={loadedTemplate ? undefined : overwriteReasonId}
            onClick={handleOverwrite}
          >{saving ? '保存中…' : '上書き保存'}</button>
          <button
            type="button"
            className="text-xs px-2 py-1 rounded bg-primary-50 border border-primary-300 text-primary-700 hover:bg-primary-100"
            onClick={() => { setShowNew((f) => !f); setNewName(''); }}
          >＋ 新規保存</button>
        </div>
      </div>

      {/* 上書き保存が押せない理由を画面に出す（title はタッチ操作では見えない） */}
      {!loadedTemplate && (
        <p id={overwriteReasonId} className="text-[11px] text-slate-500 mb-2">上書き保存は、保存済みのテンプレートを「読み込む」と使えます。</p>
      )}
      {loadedTemplate && (
        <p className="text-[11px] text-emerald-700 mb-2">編集中のテンプレート: <span className="font-semibold">{loadedTemplate.name}</span>。画面下部の「設定を保存」でこの通知へ適用されます。</p>
      )}

      {showNew && (
        <div className="flex flex-wrap gap-2 mb-2">
          <input
            type="text" value={newName} onChange={(e) => setNewName(e.target.value)}
            placeholder="新しいテンプレート名" maxLength={50}
            aria-label="新しいテンプレート名"
            className="flex-1 min-w-[160px] border border-slate-300 rounded px-2 py-1 text-xs"
          />
          <button
            type="button" disabled={saving || guard.busy || !newName.trim()}
            className="px-3 py-1 text-xs rounded bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-50"
            onClick={handleSaveNew}
          >{saving ? '保存中…' : '保存'}</button>
          <button
            type="button" className="px-2 py-1 text-xs rounded border border-slate-300 text-slate-500 hover:bg-slate-100"
            onClick={() => { setShowNew(false); setNewName(''); }}
          >キャンセル</button>
        </div>
      )}

      {err && <p className="text-xs text-rose-600 mb-2">{err}</p>}

      {templates.length === 0 ? (
        <p className="text-xs text-slate-400">保存済みテンプレートはありません</p>
      ) : (
        <ul className="space-y-1">
          {templates.map((t) => (
            <li
              key={t.id}
              className={`flex flex-wrap items-center gap-2 text-xs border rounded px-2 py-1.5 bg-white ${t.id === loadedId ? 'border-emerald-300' : 'border-slate-200'}`}
            >
              <span className="flex-1 min-w-[120px] font-medium text-slate-700 truncate">{t.name}</span>
              <span className="text-slate-400 shrink-0">{String(t.savedAt || '').slice(0, 10)}</span>
              <button
                type="button"
                className="px-2 py-0.5 rounded border border-primary-300 text-primary-700 hover:bg-primary-50 whitespace-nowrap"
                onClick={() => handleLoad(t)}
              >読み込む</button>
              <button
                type="button" disabled={deleting === t.id}
                className="px-2 py-0.5 rounded border border-red-300 text-red-600 hover:bg-red-50 whitespace-nowrap disabled:opacity-50"
                onClick={() => handleDelete(t)}
              >{deleting === t.id ? '…' : '削除'}</button>
            </li>
          ))}
        </ul>
      )}

    </div>
  );
};

export default MailTemplateManager;
