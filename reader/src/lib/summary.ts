// Shape of the localStorage mirror of the learning history (see client/db.ts writeSummary).
// Read synchronously by inline scripts (src/components/HistPaint*.astro) before first paint.
export const SUMMARY_VERSION = 1;
export const SUMMARY_KEY = (qual: string) => `gashin-summary-${qual}`;
export interface HistSummary {
  v: number;
  /** records with attempts > 0 */
  attempted: number;
  /** latest result correct / all_correct / incorrect (excluded not counted) */
  solved: number;
  ok: number;
  ng: number;
  /** latest result incorrect (= ng; kept separately for readability) */
  wrong: number;
  bm: number;
  /** per session: [solved, ok, ng] */
  by: Record<string, [number, number, number]>;
  updatedAt: string;
}
