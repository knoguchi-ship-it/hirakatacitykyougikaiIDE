// 2026-11-29 docs/338 J4・データ・IF §5.7: 公開の研修一覧のサムネイルを 1 回でまとめて取る。
// 以前は 1 枚ごとに getFileThumbnail を呼び、研修の件数分の冷えた往復が起きていた。
// まとめ取り（getPublicTrainingThumbnails）は最初に要るときに 1 回だけ。応答に無い URL（取り直しで後から増えた研修など）と、
// まとめ取りが失敗したときだけ 1 枚ずつ取る（今までの経路）。
// 呼び出しの関数は外から受け取る（action 名は呼ぶ側に書く・境界の検査が src/public-portal の callApi を見るため）。

export type ThumbnailBatchResponse = { thumbnails?: Record<string, string> } | null | undefined;

export function createThumbnailBatchLoader(
  fetchBatch: () => Promise<ThumbnailBatchResponse>,
  fetchSingle: (thumbnailUrl: string) => Promise<string | null>,
): (thumbnailUrl: string) => Promise<string | null> {
  let batch: Promise<Record<string, string> | null> | null = null;
  const loadBatch = () => {
    if (!batch) {
      batch = fetchBatch()
        .then((res) => (res && res.thumbnails && typeof res.thumbnails === 'object' ? res.thumbnails : null))
        .catch(() => null);
    }
    return batch;
  };
  return async (thumbnailUrl: string) => {
    const map = await loadBatch();
    if (map && Object.prototype.hasOwnProperty.call(map, thumbnailUrl)) return map[thumbnailUrl] || null;
    return fetchSingle(thumbnailUrl).catch(() => null);
  };
}
