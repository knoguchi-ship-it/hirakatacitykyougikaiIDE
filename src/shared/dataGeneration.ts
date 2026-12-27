// 2026-12-27 TRD §1.3.2・docs/341 §3.2: データの世代。
// 管理画面のどこかで書き込みが成功したら 1 つ進める。残した画面（keep-alive）は、戻ったときに
// 自分が取った後で世代が進んでいれば裏で取り直す。数えるのは API の入口（callApi・callAction・updateSystemSettings）。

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

/** action が成功したことを伝える。書き込みなら世代を進める */
export function noteActionSucceeded(action: string): void {
  if (!isReadAction(action)) generation += 1;
}

export function getDataGeneration(): number {
  return generation;
}

export function resetDataGenerationForTest(): void {
  generation = 0;
}

/** 戻ったときに取り直すまでの時間（ほかの人・公開ポータルの変更を拾う） */
export const VIEW_STALE_AFTER_MS = 60 * 1000;

export interface ViewDataStamp {
  generation: number;
  at: number;
}

/** 戻ったときに取り直すか（R2）。取ってから世代が進んだか、60 秒を超えたとき */
export function shouldRevalidateOnReturn(loaded: ViewDataStamp, now: ViewDataStamp): boolean {
  if (now.generation !== loaded.generation) return true;
  return now.at - loaded.at > VIEW_STALE_AFTER_MS;
}
