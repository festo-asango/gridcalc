// sheet.js - cells, the dependency graph and incremental recalculation.
//
// Every formula cell records which cells it reads (its precedents). The sheet
// keeps the reverse edges (dependents). When a cell changes, only the cells
// reachable through dependents are recomputed, in topological order (Kahn's
// algorithm), so each is evaluated exactly once after all of its inputs.
// Whatever cannot be ordered is part of, or downstream of, a cycle and gets #CIRC!.

import { formatRef, key, parseRef } from './address.js';
import { ERR, FormulaError, err, isError } from './errors.js';
import { evaluate, formatNumber, scalar } from './evaluator.js';
import { parse, references } from './parser.js';
import { tokenize } from './tokenizer.js';

function parseLiteral(raw) {
  const t = raw.trim();
  if (t === '') return null;
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) return Number(t);
  if (/^[+-]?(\d+\.?\d*|\.\d+)%$/.test(t)) return Number(t.slice(0, -1)) / 100;
  if (/^true$/i.test(t)) return true;
  if (/^false$/i.test(t)) return false;
  return raw;
}

export class Sheet {
  constructor() {
    /** key -> { raw, ast, value, precedents: Set<key> } */
    this.cells = new Map();
    /** key -> Set<key> of cells whose formulas read this key */
    this.dependents = new Map();
    this.stats = { evaluations: 0 };
  }

  // ------------------------------------------------------------ reading
  /** Computed value: number | string | boolean | null | FormulaError */
  get(ref) {
    return this.cells.get(this.#k(ref))?.value ?? null;
  }

  /** What the user typed. */
  getRaw(ref) {
    return this.cells.get(this.#k(ref))?.raw ?? '';
  }

  /** Text as a grid would display it. */
  display(ref) {
    const v = this.get(ref);
    if (v === null) return '';
    if (isError(v)) return v.code;
    if (typeof v === 'number') return formatNumber(v);
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    return v;
  }

  precedentsOf(ref) {
    return [...(this.cells.get(this.#k(ref))?.precedents ?? [])];
  }

  dependentsOf(ref) {
    return [...(this.dependents.get(this.#k(ref)) ?? [])];
  }

  // ------------------------------------------------------------ writing
  /**
   * Set a cell from user input. Returns the keys that were recalculated,
   * in evaluation order, so a UI can highlight exactly what changed.
   */
  set(ref, raw) {
    return this.setMany([[ref, raw]]);
  }

  setMany(entries) {
    const changed = [];
    for (const [ref, raw] of entries) {
      const k = this.#k(ref);
      this.#unlink(k);
      const text = raw == null ? '' : String(raw);
      if (text === '') {
        this.cells.delete(k);
      } else if (text.startsWith('=') && text.length > 1) {
        let ast = null;
        let parseError = null;
        try {
          ast = parse(text.slice(1));
        } catch (e) {
          if (!isError(e)) throw e;
          parseError = e;
        }
        const precedents = new Set(ast ? references(ast).map(([r, c]) => key(r, c)) : []);
        this.cells.set(k, { raw: text, ast, value: parseError, precedents, parseError });
        for (const p of precedents) {
          if (!this.dependents.has(p)) this.dependents.set(p, new Set());
          this.dependents.get(p).add(k);
        }
      } else {
        this.cells.set(k, { raw: text, ast: null, value: parseLiteral(text), precedents: new Set() });
      }
      changed.push(k);
    }
    return this.#recalculate(changed);
  }

  clear() {
    this.cells.clear();
    this.dependents.clear();
  }

  /** Recompute every formula (used after bulk loads). */
  recalculateAll() {
    return this.#recalculate([...this.cells.keys()]);
  }

  // ------------------------------------------------------ recalculation
  #recalculate(seeds) {
    // 1. everything reachable from the changed cells
    const affected = new Set();
    const stack = [...seeds];
    while (stack.length) {
      const k = stack.pop();
      if (affected.has(k)) continue;
      affected.add(k);
      for (const d of this.dependents.get(k) ?? []) stack.push(d);
    }
    // 2. Kahn's algorithm restricted to the affected subgraph
    const indegree = new Map();
    for (const k of affected) {
      let n = 0;
      for (const p of this.cells.get(k)?.precedents ?? []) if (affected.has(p)) n++;
      indegree.set(k, n);
    }
    const queue = [...affected].filter((k) => indegree.get(k) === 0);
    const order = [];
    for (let head = 0; head < queue.length; head++) {
      const k = queue[head];
      order.push(k);
      this.#evaluateCell(k);
      for (const d of this.dependents.get(k) ?? []) {
        if (!affected.has(d)) continue;
        indegree.set(d, indegree.get(d) - 1);
        if (indegree.get(d) === 0) queue.push(d);
      }
    }
    // 3. leftovers sit on or behind a cycle
    for (const k of affected) {
      if (indegree.get(k) > 0) {
        const cell = this.cells.get(k);
        if (cell) cell.value = err(ERR.CIRC, 'circular reference');
        order.push(k);
      }
    }
    return order;
  }

  #evaluateCell(k) {
    const cell = this.cells.get(k);
    if (!cell || !cell.ast) return; // literal, empty, or a parse error
    this.stats.evaluations++;
    const ctx = { cell: (r, c) => this.cells.get(key(r, c))?.value ?? null };
    try {
      const v = scalar(evaluate(cell.ast, ctx));
      cell.value = v === undefined ? null : v;
    } catch (e) {
      if (!(e instanceof FormulaError)) throw e;
      cell.value = e;
    }
  }

  #unlink(k) {
    const old = this.cells.get(k);
    if (!old) return;
    for (const p of old.precedents) {
      const set = this.dependents.get(p);
      set?.delete(k);
      if (set && set.size === 0) this.dependents.delete(p);
    }
  }

  #k(ref) {
    if (typeof ref !== 'string') return key(ref[0], ref[1]);
    const r = parseRef(ref);
    if (!r) throw new Error(`invalid cell reference: ${ref}`);
    return key(r.row, r.col);
  }

  // ------------------------------------------------------ import/export
  toJSON() {
    const out = {};
    for (const [k, c] of this.cells) out[k] = c.raw;
    return out;
  }

  static fromJSON(obj) {
    const s = new Sheet();
    s.setMany(Object.entries(obj));
    return s;
  }

  /** CSV of computed values for the used rectangle. */
  toCSV() {
    let maxR = -1, maxC = -1;
    for (const k of this.cells.keys()) {
      const { row, col } = parseRef(k);
      maxR = Math.max(maxR, row);
      maxC = Math.max(maxC, col);
    }
    const lines = [];
    for (let r = 0; r <= maxR; r++) {
      const cols = [];
      for (let c = 0; c <= maxC; c++) {
        const t = this.display(key(r, c));
        cols.push(/[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t);
      }
      lines.push(cols.join(','));
    }
    return lines.join('\n');
  }
}

/**
 * Re-target a formula copied by (dRow, dCol), the way spreadsheets do on paste:
 * relative parts move, $-anchored parts stay. References pushed off the grid
 * become #REF!.
 */
export function shiftFormula(raw, dRow, dCol) {
  if (!raw.startsWith('=')) return raw;
  const src = raw.slice(1);
  let tokens;
  try {
    tokens = tokenize(src);
  } catch {
    return raw;
  }
  let out = '';
  let last = 0;
  for (const t of tokens) {
    if (t.type !== 'ref') continue;
    const r = t.value;
    const row = r.absRow ? r.row : r.row + dRow;
    const col = r.absCol ? r.col : r.col + dCol;
    out += src.slice(last, t.start);
    out += row < 0 || col < 0 ? ERR.REF : formatRef({ ...r, row, col });
    last = t.end;
  }
  return '=' + out + src.slice(last);
}
