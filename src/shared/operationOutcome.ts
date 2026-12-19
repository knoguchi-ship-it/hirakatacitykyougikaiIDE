// 書き込みの送信を全画面で同じ形にする共通部品（2026-12-19・データ・IF §15・TRD §3.3 W3・W4・UI/UX §7・docs/340 段 1）。
//
// 会員種別の移行（memberConversionOutcome.ts・docs/316 §6）の形を、機能に依らない形にした。
// - 画面が操作ID を作って送る。サーバーは同じ操作ID の 2 回目を実行せず、前の結果を返す
// - 通信が失敗したら（GasTransportError）、送り直さずに操作ID で結果を 1 回だけ照会する
// - 照会でも分からなければ、推測せず「結果を確認できませんでした」と操作ID を示して止める
// - 送信中の二重押しは、画面の再描画を待たない同期的な印で止める（createSubmitGuard）
//
// 通信の失敗（google.script.run の failure handler）とサーバーの答え（success:false）は GasTransportError で区別する。

export class GasTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GasTransportError';
  }
}

export function isGasTransportError(error: unknown): boolean {
  return error instanceof GasTransportError;
}

export function newOperationId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  // randomUUID が無い環境の代わり（一意性だけが目的。秘密ではない）。形はサーバーの normalizeOperationId_ が受け付ける英数字とハイフン
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * 同じ送信の送り直しに同じ操作ID を使うための入れ物（データ・IF §15.2・UI/UX §7・2026-12-20 docs/340 §9.5 段 4 の 6 回目）。
 * 内容（key）が前の送信と同じ間は同じ操作ID を返す。内容を変えたら新しい操作ID。受け付けられたら reset して次は新しくする。
 * 「結果を確認できませんでした」の後に同じ内容でもう一度押すと、サーバーは最初の送信が書けていればその結果を返す（2 件にならない）。
 */
export function createOperationIdKeeper(newId: () => string = newOperationId) {
  let current: { id: string; key: string } | null = null;
  return {
    idFor(key: string): string {
      if (!current || current.key !== key) current = { id: newId(), key };
      return current.id;
    },
    reset(): void {
      current = null;
    },
  };
}

export function operationOutcomeUnknownMessage(operationId: string): string {
  return `通信が途切れたため、結果を確認できませんでした（操作ID: ${operationId}）。`
    + '画面を開き直して状態を確かめてから、必要な場合だけもう一度お試しください。';
}

export interface OperationLookup<R> {
  found: boolean;
  result?: R;
}

/**
 * 操作ID をつけて送り、通信が失敗したときだけ結果を照会する。
 * send が受け取る payload には必ず operationId が入る（呼ぶ側が渡せばそれを使う＝送り直しで同じ ID）。
 */
export async function submitWithOutcomeCheck<P extends { operationId?: string }, R extends object>(
  payload: P,
  deps: {
    send: (payload: P & { operationId: string }) => Promise<R>;
    lookup: (operationId: string) => Promise<OperationLookup<R>>;
    newId?: () => string;
    unknownMessage?: (operationId: string) => string;
  },
): Promise<R & { operationId?: string; recovered?: boolean }> {
  const operationId = payload.operationId || (deps.newId || newOperationId)();
  try {
    return await deps.send({ ...payload, operationId });
  } catch (error) {
    if (!isGasTransportError(error)) throw error; // サーバーの答え（入力不備・満員・未反映など）はそのまま見せる
    try {
      const found = await deps.lookup(operationId);
      if (found && found.found && found.result) return { ...found.result, recovered: true };
    } catch {
      // 照会も届かなければ結果不明のまま
    }
    throw new Error((deps.unknownMessage || operationOutcomeUnknownMessage)(operationId));
  }
}

/**
 * 送信中の二重押しを止める印（UI/UX §7「送信中の操作」・TRD §3.3 W4）。
 * React の状態は再描画まで反映されないため、2 回目の押下を同期的に弾くのはこの印で行う。
 * run の間 onBusyChange(true) を呼ぶ。画面はそれで送信ボタン・「戻る」・「閉じる」・入力欄を止める。
 */
export function createSubmitGuard(onBusyChange?: (busy: boolean) => void) {
  let inFlight = false;
  return {
    isBusy: () => inFlight,
    async run<T>(task: () => Promise<T>): Promise<T | undefined> {
      if (inFlight) return undefined; // 送信中の 2 回目は何もしない
      inFlight = true;
      onBusyChange?.(true);
      try {
        return await task();
      } finally {
        inFlight = false;
        onBusyChange?.(false);
      }
    },
  };
}

/**
 * 操作ごと（キー）に送り直しで同じ操作ID を使うための入れ物。内容で切り替える createOperationIdKeeper とは別（データ・IF §15.2「同じ操作の送り直しには同じ操作ID を使う」・docs/340 §10）。
 * 操作（キー。例: 'save'・'delete:請求ID'）ごとに操作ID を 1 つ持ち、成功するまで同じ ID を返す。
 * 成功したら done(key) で捨てる（次の操作は新しい ID）。失敗・結果不明のときは捨てない（押し直しで同じ ID）。
 */
export function createOperationIdsByAction(newId: () => string = newOperationId) {
  const ids = new Map<string, string>();
  return {
    idFor(key: string): string {
      let id = ids.get(key);
      if (!id) {
        id = newId();
        ids.set(key, id);
      }
      return id;
    },
    done(key: string): void {
      ids.delete(key);
    },
  };
}
