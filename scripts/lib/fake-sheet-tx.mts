/**
 * 検査用の偽のスプレッドシートと、偽の Sheets API batchUpdate（共通の偽物・AGENTS L3.1）。
 * 一括書き込み（createSheetWriteTx_・txCommit_）を使う処理の検査が共有する。
 * batchUpdate は docs/317 §9.1 で実測した「全部反映か、何も反映しないか」を写す。
 * もとは scripts/test-officer-person.mts の中にあった（2026-12-19 に移した・docs/340 段 1）。
 */
// ── 小さな表（見出し + 行）で Spreadsheet を差し替える ─────────────────────────
export type Table = unknown[][];
export function fakeDb(tables: Record<string, Table>) {
  const sheets: Record<string, any> = {};
  const directWrites = { count: 0 }; // その場の setValues（一括更新を使う移行では 0 のはず）
  let sheetSeq = 0;
  for (const [name, values] of Object.entries(tables)) {
    const sheetId = ++sheetSeq;
    sheets[name] = {
      values,
      getSheetId: () => sheetId,
      getLastRow: () => values.length,
      getLastColumn: () => (values[0] || []).length,
      // 行の物理削除（takeRowsByMatch_）が使う。見出し 1 行は固定（本物と同じく全行は消せない）
      getMaxRows: () => values.length,
      getFrozenRows: () => 1,
      deleteRows: (start: number, n: number) => { directWrites.count += 1; values.splice(start - 1, n); },
      getRange: (r: number, c: number, nr = 1, nc = 1) => ({
        getValues: () => values.slice(r - 1, r - 1 + nr).map((row) => row.slice(c - 1, c - 1 + nc)),
        setValues: (v: unknown[][]) => { directWrites.count += 1; v.forEach((row, i) => { values[r - 1 + i] = row.slice(); }); },
        // 1 セルずつ書く本物の setValue（updateRowByKey_ が使う）。その場の書き込みとして数える
        setValue: (v: unknown) => { directWrites.count += 1; values[r - 1][c - 1] = v; },
        clearContent: () => { directWrites.count += 1; for (let i = r - 1; i < r - 1 + nr && i < values.length; i += 1) values[i] = values[i].map(() => ''); },
      }),
    };
  }
  return { getSheetByName: (n: string) => sheets[n] || null, getId: () => 'FAKE-DB', sheets, directWrites, batchMode: 'atomic' as BatchMode, batchCalls: 0 };
}

// ── 偽の Sheets API batchUpdate（docs/317 §9.1 で実測した「全部か無しか」） ───────────────
// atomic: 全部反映 / reject: 400 で何も反映しない / noResponse: 何も反映せず応答なし（例外）
// lostResponse: 全部反映したが応答が失われた（例外）
export type BatchMode = 'atomic' | 'reject' | 'noResponse' | 'lostResponse';
export function cellValueOf(cell: any): unknown {
  const uv = (cell && cell.userEnteredValue) || {};
  if ('boolValue' in uv) return uv.boolValue;
  if ('numberValue' in uv) return uv.numberValue;
  return uv.stringValue ?? '';
}
export function applyBatch(db: any, requests: any[]) {
  db.batchCalls += 1;
  const byId = (id: number) => Object.values(db.sheets).find((s: any) => s.getSheetId() === id) as any;
  const valid = requests.every((r) => byId(r.updateCells ? r.updateCells.start.sheetId : r.appendCells.sheetId));
  if (db.batchMode === 'reject' || !valid) return { ok: false, code: 400, errorStatus: 'INVALID_ARGUMENT', replies: 0, bytes: 0, ms: 1 };
  if (db.batchMode === 'noResponse') throw new Error('Address unavailable');
  for (const r of requests) {
    if (r.updateCells) {
      const s = byId(r.updateCells.start.sheetId);
      const row = s.values[r.updateCells.start.rowIndex];
      row[r.updateCells.start.columnIndex] = cellValueOf(r.updateCells.rows[0].values[0]);
    } else {
      const s = byId(r.appendCells.sheetId);
      s.values.push(r.appendCells.rows[0].values.map(cellValueOf));
    }
  }
  if (db.batchMode === 'lostResponse') throw new Error('Timeout');
  return { ok: true, code: 200, errorStatus: '', replies: requests.length, bytes: 0, ms: 1 };
}
export const rowsOf = (db: ReturnType<typeof fakeDb>, name: string) => {
  const s = db.sheets[name];
  if (!s) return [];
  const [h, ...rows] = s.values as unknown[][];
  return rows.map((r) => Object.fromEntries((h as string[]).map((k, i) => [k, r[i]])));
};
