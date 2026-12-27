// 2026-12-27 TRD §1.3.2・docs/341 §3.1〜3.3: 開いた画面を残す（keep-alive）ときの共通の部品。
// 管理 shell は、残した画面ごとに KeepAliveHostContext で「今表示しているか」と知らせ先を渡す。
// 画面は useRefreshOnReturn で、隠れていた後に戻ったとき、必要なら裏で取り直す。
import { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import { getDataGeneration, shouldRevalidateOnReturn, type ViewDataStamp } from './dataGeneration.ts';

export interface KeepAliveHost {
  /** 今表示しているか。keep-alive の外（会員 split など）では常に true */
  active: boolean;
  /** 初めての読込が終わった（成功・失敗とも）。先読みの順番を進める */
  onLoaded: () => void;
  /** 戻ったときの裏の取り直しの結果。失敗なら shell が「最新の内容を確認できませんでした」を出す */
  onRefreshResult: (ok: boolean) => void;
}

const noop = () => {};
export const KeepAliveHostContext = createContext<KeepAliveHost>({ active: true, onLoaded: noop, onRefreshResult: noop });

export function useViewActive(): boolean {
  return useContext(KeepAliveHostContext).active;
}

const stampNow = (): ViewDataStamp => ({ generation: getDataGeneration(), at: Date.now() });

/**
 * 隠れていた画面に戻ったとき、取ってから書き込みがあったか 60 秒を超えていれば refresh を呼ぶ（R2）。
 * refresh は読込の表示を出さずに取り直し、失敗したら reject すること（R3）。
 * 「取った」時刻は取り始め（組み立てたとき・取り直しを始めたとき）。取っている間の書き込みも次に拾う。
 * 戻り値 notifyLoaded は、初めての読込が終わったら（成功・失敗とも）呼ぶ。
 */
export function useRefreshOnReturn(refresh: () => unknown): { notifyLoaded: () => void } {
  const host = useContext(KeepAliveHostContext);
  const { active } = host;
  const stampRef = useRef<ViewDataStamp>(stampNow());
  const wasActiveRef = useRef(active);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const hostRef = useRef(host);
  hostRef.current = host;
  const loadedRef = useRef(false);

  useEffect(() => {
    const wasActive = wasActiveRef.current;
    wasActiveRef.current = active;
    if (!active || wasActive) return;
    const now = stampNow();
    if (!shouldRevalidateOnReturn(stampRef.current, now)) return;
    stampRef.current = now;
    Promise.resolve()
      .then(() => refreshRef.current())
      .then(
        () => hostRef.current.onRefreshResult(true),
        (error: unknown) => {
          console.warn('[keep-alive] 裏の取り直しに失敗しました', error);
          hostRef.current.onRefreshResult(false);
        },
      );
  }, [active]);

  const notifyLoaded = useCallback(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    hostRef.current.onLoaded();
  }, []);

  return { notifyLoaded };
}
