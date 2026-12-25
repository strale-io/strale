/** Reused between calls, so comparing many short strings does not allocate per pair. */
let row = new Uint32Array(256);

/** Levenshtein distance between two strings, keeping one row in memory instead of the full table. */
export function editDistance(a: string, b: string): number {
  const width = b.length;
  if (row.length <= width) row = new Uint32Array(width + 1);
  const cells = row;
  for (let j = 0; j <= width; j++) cells[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const ch = a.charCodeAt(i - 1);
    let diagonal = i - 1;
    let left = i;
    cells[0] = i;
    for (let j = 1; j <= width; j++) {
      const above = cells[j]!;
      let best = ch === b.charCodeAt(j - 1) ? diagonal : diagonal + 1;
      if (above + 1 < best) best = above + 1;
      if (left + 1 < best) best = left + 1;
      diagonal = above;
      left = best;
      cells[j] = best;
    }
  }
  return cells[width]!;
}
