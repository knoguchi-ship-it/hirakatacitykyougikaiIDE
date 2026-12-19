import React, { useState } from 'react';
import { callApi } from '../shared/api-base';
import { useSubmitGuard } from '../shared/useSubmitGuard';

// 2026-11-29 docs/337 §3.2: 研修案内状・公式LINE投稿の添付の保存先を、公開用の共有ドライブの標準の場所に設定するボタン。
// サーバー（ensurePublicAssetFolder_）が探し・作り・前の値を監査ログに残して設定へ保存する。マイドライブには作らない。

export type PublicAssetFolderSetupResult = {
  folderId: string;
  folderUrl: string;
  location: string;
  previousFolderId: string;
  unchanged: boolean;
  created: string[];
};

type Props = {
  action: 'setupTrainingFileFolder' | 'setupLinePostAssetsFolder';
  /** 何の保存先か（エラー表示用） */
  label: string;
  onDone: (result: PublicAssetFolderSetupResult) => void;
};

const PublicAssetFolderSetup: React.FC<Props> = ({ action, label, onDone }) => {
  // 2 回押しは同期的な印で弾く（再描画を待たない・UI/UX §7「送信中の操作」・TRD §3.3 W4）。
  // 操作ID は付けない: 名前で探して無い段だけ作るので、2 回届いても同じフォルダになる（docs/340 §8）
  const { busy, run: runGuarded } = useSubmitGuard();
  const [result, setResult] = useState<PublicAssetFolderSetupResult | null>(null);
  const [error, setError] = useState('');

  const run = () => runGuarded(async () => {
    setResult(null);
    setError('');
    try {
      const r = await callApi<PublicAssetFolderSetupResult>(action, {});
      setResult(r);
      onDone(r);
    } catch (e) {
      setError(`${label}の保存先を設定できませんでした: ${e instanceof Error ? e.message : String(e)}`);
    }
  });

  return (
    <div>
      <button
        type="button"
        disabled={busy}
        onClick={run}
        className="min-h-[44px] px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
      >
        {busy ? '設定中...' : '公開用の共有ドライブに保存先を設定する'}
      </button>
      {error && (
        <p role="alert" className="mt-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 break-words">{error}</p>
      )}
      {result && (
        <div role="status" className="mt-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm break-words">
          <p className="font-medium text-green-800">
            {result.unchanged ? 'すでにこの場所に設定されています' : '保存先を設定しました（設定に保存済み）'}
          </p>
          <p className="text-green-700 mt-1">場所: {result.location}</p>
          {result.created.length > 0 && (
            <p className="text-green-700 text-xs mt-1">新しく作ったフォルダ: {result.created.join(' / ')}</p>
          )}
          {!result.unchanged && result.previousFolderId && (
            <p className="text-green-700 text-xs mt-1">前の値（監査ログにも記録）: <code className="bg-green-100 px-1 rounded break-all">{result.previousFolderId}</code></p>
          )}
          <a href={result.folderUrl} target="_blank" rel="noopener noreferrer" className="text-green-700 underline text-xs">
            Drive でフォルダを開く →
          </a>
        </div>
      )}
    </div>
  );
};

export default PublicAssetFolderSetup;
