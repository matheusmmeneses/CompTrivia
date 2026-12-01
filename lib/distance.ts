/**
 * Optimal string alignment distance: Levenshtein (insert, delete, substitute)
 * plus adjacent transposition counted as a single edit ("pyhton" -> "python" = 1).
 * Works on code points, so non-BMP characters count as one.
 */
export function editDistance(a: string, b: string): number {
  const s = Array.from(a);
  const t = Array.from(b);
  const n = s.length;
  const m = t.length;
  if (n === 0) return m;
  if (m === 0) return n;

  // Three rolling rows: i-2, i-1, i.
  let prevPrev = new Array<number>(m + 1).fill(0);
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  let curr = new Array<number>(m + 1).fill(0);

  for (let i = 1; i <= n; i++) {
    curr[0] = i;
    for (let j = 1; j <= m; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      let value = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        value = Math.min(value, prevPrev[j - 2]! + 1);
      }
      curr[j] = value;
    }
    [prevPrev, prev, curr] = [prev, curr, prevPrev];
  }
  return prev[m]!;
}
