import React from 'react';
import { buildDriveDownloadUrl } from '../shared/driveFile.mjs';

// 2026-11-29 docs/337 §3.5: 公開リンクの Drive ファイルを手元に保存するリンク。
// Drive の公開ダウンロードの URL へ新しいタブで飛ぶだけで、Apps Script は呼ばない（速さに影響なし）。
// Drive のファイルの URL でなければ何も出さない。

type Props = {
  url: string | undefined | null;
  children: React.ReactNode;
  ariaLabel?: string;
  className?: string;
};

const DriveDownloadLink: React.FC<Props> = ({ url, children, ariaLabel, className }) => {
  const href = buildDriveDownloadUrl(url);
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={ariaLabel}
      className={className ?? 'inline-flex min-h-[44px] items-center justify-center gap-1 px-2 text-xs font-medium text-primary-700 hover:bg-primary-50 hover:underline rounded-md'}
    >
      <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5 5-5M12 15V3" />
      </svg>
      {children}
    </a>
  );
};

export default DriveDownloadLink;
