// 送信中の二重押しと「戻る」「閉じる」を止める React の部品（UI/UX §7「送信中の操作」・TRD §3.3 W4・docs/340 段 1）。
// 二重押しの判定は createSubmitGuard の同期的な印で行い、busy は画面の表示（ボタン・入力欄を止める）にだけ使う。
// 使い方: const { busy, run } = useSubmitGuard();
//         onSubmit = () => run(async () => { ...送信... });
//         <fieldset disabled={busy}> で入力欄と「戻る」を包み、送信ボタンも disabled={busy} にする
import { useRef, useState } from 'react';
import { createOperationIdsByAction, createSubmitGuard } from './operationOutcome.ts';

export function useSubmitGuard() {
  const [busy, setBusy] = useState(false);
  const guardRef = useRef<ReturnType<typeof createSubmitGuard> | null>(null);
  if (!guardRef.current) guardRef.current = createSubmitGuard(setBusy);
  return { busy, run: guardRef.current.run };
}

// 送り直しで同じ操作ID を使う（画面が開いている間だけ持つ・createOperationIdsByAction）。
// 使い方: const opIds = useRetainedOperationIds();
//         api.x({ ...payload, operationId: opIds.idFor('save') }); 成功したら opIds.done('save')
export function useRetainedOperationIds() {
  const keeperRef = useRef<ReturnType<typeof createOperationIdsByAction> | null>(null);
  if (!keeperRef.current) keeperRef.current = createOperationIdsByAction();
  return keeperRef.current;
}
