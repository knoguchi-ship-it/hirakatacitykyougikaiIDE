// 2026-12-27 TRD §1.3.2・docs/341 §3.2・§9: データの世代と、走っている書き込みの数。
// 管理画面のどこかで書き込みが成功したら世代を 1 つ進める。残した画面（keep-alive）は、戻ったときに裏で取り直す。
// 書き込みが走っている間は、先読みと裏の取り直しを始めない（書き込みを優先する）。
// 数えるのは API の入口（callApi・callAction・updateSystemSettings）。

/** 読み取りの action（名前の頭）。サーバーの PREVIEW_READ_ACTION_PREFIXES と同じ考え方 */
export const READ_ACTION_PREFIXES: readonly string[] = ['get', 'list', 'search', 'fetch', 'check', 'load', 'preview'];
/** 頭では分からない読み取りの action */
const READ_ACTIONS_EXACT: ReadonlySet<string> = new Set(['refreshAdminBoot']);

/** 読み取りの action か。分からないものは書き込みとみなす（取り直しが 1 回増えるだけで、古いものは出さない側） */
export function isReadAction(action: string): boolean {
  const name = String(action || '');
  if (READ_ACTIONS_EXACT.has(name)) return true;
  return READ_ACTION_PREFIXES.some((prefix) => {
    if (!name.startsWith(prefix)) return false;
    // get の次は大文字（getX）。「gettext」のような語を読み取りにしない
    const next = name.charAt(prefix.length);
    return next !== '' && next === next.toUpperCase() && next !== next.toLowerCase();
  });
}

let generation = 0;
let writesInFlight = 0;
let lastFailureAt = 0;
const idleWaiters: Array<() => void> = [];
const activityListeners = new Set<() => void>();

function emitActivity(): void {
  activityListeners.forEach((listener) => {
    try { listener(); } catch { /* 知らせ先の失敗で API の呼び出しを止めない */ }
  });
}

/** action が成功したことを伝える。書き込みなら世代を進める */
export function noteActionSucceeded(action: string): void {
  if (!isReadAction(action)) generation += 1;
}

/**
 * API の呼び出しを始めるときに呼ぶ。戻り値は終わったときに 1 回だけ呼ぶ（ok: サーバーが成功を返した）。
 * 書き込みは走っている数に数え、成功したら世代を進める。失敗（通信・サーバーの答え）は時刻を残す（先読みを止める）。
 */
export function beginApiAction(action: string): (ok: boolean) => void {
  const isWrite = !isReadAction(action);
  if (isWrite) writesInFlight += 1;
  let ended = false;
  return (ok: boolean) => {
    if (ended) return;
    ended = true;
    if (ok) noteActionSucceeded(action);
    else lastFailureAt = Date.now();
    if (isWrite) {
      writesInFlight = Math.max(0, writesInFlight - 1);
      if (writesInFlight === 0) idleWaiters.splice(0).forEach((resolve) => resolve());
    }
    emitActivity();
  };
}

export function getDataGeneration(): number {
  return generation;
}

export function getWritesInFlight(): number {
  return writesInFlight;
}

/** 書き込みが 1 本も走っていなくなるまで待つ（すぐなら即座に解決） */
export function waitForWritesIdle(): Promise<void> {
  if (writesInFlight === 0) return Promise.resolve();
  return new Promise((resolve) => { idleWaiters.push(resolve); });
}

/** 最後の失敗からの時間（失敗が無ければ Infinity） */
export function msSinceLastApiFailure(now: number = Date.now()): number {
  return lastFailureAt === 0 ? Infinity : now - lastFailureAt;
}

/** API の呼び出しが終わるたびに呼ばれる（先読みを進め直すため）。戻り値で解除 */
export function subscribeApiActivity(listener: () => void): () => void {
  activityListeners.add(listener);
  return () => { activityListeners.delete(listener); };
}

export function resetDataGenerationForTest(): void {
  generation = 0;
  writesInFlight = 0;
  lastFailureAt = 0;
  idleWaiters.splice(0);
  activityListeners.clear();
}

/**
 * 同じ画面の裏の取り直しを 1 本だけ走らせる（docs/341 §9 C2）。走っている間に求められたら、終わった後に 1 回だけ続けて走らせる
 * （走っている取り直しが書き込みより前に読んだかもしれないので、捨てずに後でもう 1 回読む）。何回求められても続きは 1 回。
 */
export function createSerialRunner(task: () => Promise<void>): () => Promise<void> {
  let inFlight: Promise<void> | null = null;
  let again = false;
  return () => {
    if (inFlight) {
      again = true;
      return inFlight;
    }
    inFlight = (async () => {
      do {
        again = false;
        await task();
      } while (again);
    })().finally(() => { inFlight = null; });
    return inFlight;
  };
}

/** 戻ったときに取り直さない短い間（メニューを素早く行き来したときに同じ読み込みを重ねない） */
export const VIEW_REVALIDATE_MIN_INTERVAL_MS = 10 * 1000;
/** 呼び出しが失敗した後に先読みを止める時間 */
export const PREFETCH_PAUSE_AFTER_FAILURE_MS = 60 * 1000;

export interface ViewDataStamp {
  generation: number;
  at: number;
}

/** 戻ったときに取り直すか（C1）。毎回取り直す。ただし前の取り直しから 10 秒以内で、その間に書き込みが無ければ省く */
export function shouldRevalidateOnReturn(loaded: ViewDataStamp, now: ViewDataStamp): boolean {
  if (now.generation !== loaded.generation) return true;
  return now.at - loaded.at > VIEW_REVALIDATE_MIN_INTERVAL_MS;
}
