// 2026-12-27 TRD §1.3.2・docs/341 §3.1〜3.3・§9: 開いた画面を残す（keep-alive）ときの共通の部品。
// 管理 shell は、残した画面ごとに KeepAliveHostContext で「今表示しているか」と知らせ先を渡す。
// 画面は useRefreshOnReturn で、戻ったとき・保存の後に、表示はそのまま裏で取り直す。
import { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import { createSerialRunner, getDataGeneration, shouldRevalidateOnReturn, waitForWritesIdle, type ViewDataStamp } from './dataGeneration.ts';

export type KeepAliveRefreshState = 'refreshing' | 'ok' | 'failed';

export interface KeepAliveHost {
  /** 今表示しているか。keep-alive の外（会員 split など）では常に true */
  active: boolean;
  /** 初めての読込が終わった（成功・失敗とも）。先読みの順番を進める */
  onLoaded: () => void;
  /** 裏の取り直しの状態。shell が「最新の内容に更新しています…」「最新の内容を確認できませんでした」を出す */
  onRefreshState: (state: KeepAliveRefreshState) => void;
}

const noop = () => {};
export const KeepAliveHostContext = createContext<KeepAliveHost>({ active: true, onLoaded: noop, onRefreshState: noop });

export function useViewActive(): boolean {
  return useContext(KeepAliveHostContext).active;
}

const stampNow = (): ViewDataStamp => ({ generation: getDataGeneration(), at: Date.now() });

export interface RefreshOnReturn {
  /** 初めての読込が終わったら（成功・失敗とも）呼ぶ */
  notifyLoaded: () => void;
  /** 表示はそのまま裏で取り直す（保存の後など）。同じ画面では 1 本だけ走らせ、走っている間の求めは終わった後に 1 回続ける */
  refreshSilently: () => Promise<void>;
  /** 読み込みの始めに呼ぶ。戻り値が false を返したら、後から始めた読み込みがあるので結果を画面に入れない（C2） */
  beginRequest: () => () => boolean;
}

/**
 * 隠れていた画面に戻ったら、表示はそのまま裏で取り直す（C1: 毎回。前の取り直しから 10 秒以内で書き込みが無ければ省く）。
 * refresh は読込の表示を出さずに取り直し、失敗したら reject すること（R3）。
 * 書き込みが走っている間は待ってから始める（C4）。「取った」時刻は取り始め（組み立てたとき・取り直しを始めたとき）。
 */
export function useRefreshOnReturn(refresh: () => unknown): RefreshOnReturn {
  const host = useContext(KeepAliveHostContext);
  const { active } = host;
  const stampRef = useRef<ViewDataStamp>(stampNow());
  const wasActiveRef = useRef(active);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const hostRef = useRef(host);
  hostRef.current = host;
  const loadedRef = useRef(false);
  const seqRef = useRef(0);

  // 同じ画面の取り直しは 1 本だけ（docs/341 §9 C2）。書き込みが走っていれば終わるまで待ってから読む（C4）
  const runnerRef = useRef<(() => Promise<void>) | null>(null);
  if (runnerRef.current === null) {
    runnerRef.current = createSerialRunner(async () => {
      await waitForWritesIdle();
      stampRef.current = stampNow();
      hostRef.current.onRefreshState('refreshing');
      try {
        await refreshRef.current();
        hostRef.current.onRefreshState('ok');
      } catch (error) {
        console.warn('[keep-alive] 裏の取り直しに失敗しました', error);
        hostRef.current.onRefreshState('failed');
      }
    });
  }
  const refreshSilently = useCallback((): Promise<void> => runnerRef.current!(), []);

  useEffect(() => {
    const wasActive = wasActiveRef.current;
    wasActiveRef.current = active;
    if (!active || wasActive) return;
    if (!shouldRevalidateOnReturn(stampRef.current, stampNow())) return;
    void refreshSilently();
  }, [active, refreshSilently]);

  const notifyLoaded = useCallback(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    hostRef.current.onLoaded();
  }, []);

  const beginRequest = useCallback(() => {
    seqRef.current += 1;
    const mine = seqRef.current;
    return () => mine === seqRef.current;
  }, []);

  return { notifyLoaded, refreshSilently, beginRequest };
}
