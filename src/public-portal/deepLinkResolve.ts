// 2026-11-29 docs/332 §14.2・UI/UX SCR-02: ディープリンク ?t=<研修ID> の判断。
// 埋め込みの一覧は前の訪問者が作った完成品なので、公開した直後の研修が入っていないことがある。
// 一覧に無いときは「見つかりませんでした」とすぐ言わず、表示の後の取り直し（正本を読む）の結果を待つ。
import { resolveApplyCta } from '../shared/trainingOptions.ts';

/** 取り直しの状態。none = 埋め込みが無い経路（API で正本を読んだ一覧なので待たない） */
export type PublicRefreshState = 'none' | 'pending' | 'done' | 'failed';

export type TrainingDeepLinkResult<T> =
  | { kind: 'apply'; training: T }
  | { kind: 'external'; training: T }
  | { kind: 'no-online'; training: T }
  | { kind: 'wait' }
  | { kind: 'not-found' }
  | { kind: 'check-failed' };

export function resolveTrainingDeepLink<T extends { id: string; applicationUrl?: string; fieldConfig?: string }>(
  trainingId: string,
  trainings: readonly T[],
  refreshState: PublicRefreshState,
): TrainingDeepLinkResult<T> {
  const found = trainings.find((t) => t.id === trainingId);
  if (found) {
    const cta = resolveApplyCta(found);
    if (cta === 'internal') return { kind: 'apply', training: found };
    if (cta === 'external') return { kind: 'external', training: found };
    return { kind: 'no-online', training: found };
  }
  if (refreshState === 'pending') return { kind: 'wait' };
  if (refreshState === 'failed') return { kind: 'check-failed' };
  return { kind: 'not-found' };
}
