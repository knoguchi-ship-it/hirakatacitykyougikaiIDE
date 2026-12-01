// 2026-11-29 docs/332 §14・データ・IF §5.7: 公開ポータルの初期データの埋め込み。
// 公開 split の doGet が、公開プロジェクトの完成品があれば window.__PUBLIC_BOOT__ に設定と受付中の研修一覧を入れる。
// 画面はこれがあれば起動の API を呼ばずに描き、表示の後に refreshPublicBoot を 1 回だけ呼ぶ。
// 形が違う・無いときは使わず、今までの API の経路で起動する（遅くなるだけで、間違ったものは出さない）。
// 取り出しは描画の前（src/public-portal/index.tsx）で 1 回だけ行う（StrictMode の effect の二重実行で消えないように）。
import type { PublicTraining } from '../shared/types';

export interface PublicBoot {
  v: 1;
  settings: Record<string, unknown>;
  trainings: PublicTraining[];
  settingsVersion: string;
  trainingsVersion: string;
  builtAtMs: number;
}

declare global {
  interface Window {
    __PUBLIC_BOOT__?: unknown;
  }
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

export function isValidPublicBoot(x: unknown): x is PublicBoot {
  if (!isObject(x) || x.v !== 1) return false;
  if (!isObject(x.settings)) return false;
  if (!Array.isArray(x.trainings) || !x.trainings.every((t) => isObject(t) && typeof t.id === 'string' && !!t.id)) return false;
  if (typeof x.settingsVersion !== 'string' || typeof x.trainingsVersion !== 'string') return false;
  if (typeof x.builtAtMs !== 'number') return false;
  return true;
}

/** 埋め込みを 1 回だけ取り出して消す（再レンダー・2 回目の起動で古い値を使わない）。形が違えば null */
export function takePublicBoot(): PublicBoot | null {
  if (typeof window === 'undefined') return null;
  const raw = window.__PUBLIC_BOOT__;
  window.__PUBLIC_BOOT__ = undefined;
  return isValidPublicBoot(raw) ? raw : null;
}
