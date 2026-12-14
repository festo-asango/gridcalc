// address.js - A1-style cell addresses <-> zero-based (row, col).

export const MAX_COLS = 18278; // up to ZZZ, like Excel
export const MAX_ROWS = 1048576;

/** 0 -> "A", 25 -> "Z", 26 -> "AA" */
export function colToLetters(col) {
  let s = '';
  let n = col + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** "A" -> 0, "AA" -> 26 */
export function lettersToCol(letters) {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

const REF_RE = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/;

/** Parse "B7" / "$B$7" into { row, col, absRow, absCol }, or null. */
export function parseRef(text) {
  const m = REF_RE.exec(text);
  if (!m) return null;
  const col = lettersToCol(m[2]);
  const row = Number(m[4]) - 1;
  if (row < 0 || row >= MAX_ROWS || col >= MAX_COLS) return null;
  return { row, col, absCol: m[1] === '$', absRow: m[3] === '$' };
}

export function formatRef({ row, col, absRow = false, absCol = false }) {
  return `${absCol ? '$' : ''}${colToLetters(col)}${absRow ? '$' : ''}${row + 1}`;
}

/** Canonical key for maps: "B7" (no $ signs). */
export function key(row, col) {
  return colToLetters(col) + (row + 1);
}

export function keyToRC(k) {
  const r = parseRef(k);
  if (!r) throw new Error(`invalid cell reference: ${k}`);
  return [r.row, r.col];
}
