// functions.js - built-in spreadsheet functions.
// Non-lazy functions receive evaluated arguments (scalars or RangeValue).
// Lazy ones (IF, IFERROR, AND, OR) receive AST nodes plus an evaluate callback,
// so untaken branches are never computed, which is how Excel avoids errors there.

import { ERR, err, isError } from './errors.js';
// evaluator.js also imports this module. The cycle is safe because these
// bindings are only used when a function runs, never at load time.
import { RangeValue, compare, scalar, toBool, toNumber, toText } from './evaluator.js';

/** Flatten arguments; inside ranges skip text/booleans/empties, like Excel's SUM. */
function numbers(args, { strict = true } = {}) {
  const out = [];
  for (const a of args) {
    if (a instanceof RangeValue) {
      for (const v of a.values()) {
        if (isError(v)) throw v;
        if (typeof v === 'number') out.push(v);
      }
    } else if (a !== null) {
      if (isError(a)) throw a;
      if (strict || typeof a === 'number') out.push(toNumber(a));
    }
  }
  return out;
}

function flat(args) {
  const out = [];
  for (const a of args) {
    if (a instanceof RangeValue) out.push(...a.values());
    else out.push(a);
  }
  return out;
}

const num = (v) => toNumber(scalar(v));
const text = (v) => toText(scalar(v));

/** Criteria like ">10", "<>apple", "=5", "app*" used by SUMIF / COUNTIF. */
function matcher(criteria) {
  const c = scalar(criteria);
  if (typeof c === 'number' || typeof c === 'boolean') return (v) => v === c;
  const m = /^(<=|>=|<>|<|>|=)?(.*)$/.exec(String(c));
  const op = m[1] || '=';
  const rhsRaw = m[2];
  const rhsNum = rhsRaw.trim() !== '' && Number.isFinite(Number(rhsRaw)) ? Number(rhsRaw) : null;
  const wildcard = op === '=' && /[*?]/.test(rhsRaw)
    ? new RegExp('^' + rhsRaw.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i')
    : null;
  return (v) => {
    if (isError(v)) return false;
    if (wildcard) return typeof v === 'string' && wildcard.test(v);
    const rhs = rhsNum !== null && (typeof v === 'number' || v === null) ? rhsNum : rhsRaw;
    const cmp = compare(v ?? (rhsNum !== null ? 0 : ''), rhs);
    switch (op) {
      case '=': return cmp === 0;
      case '<>': return cmp !== 0;
      case '<': return cmp < 0;
      case '>': return cmp > 0;
      case '<=': return cmp <= 0;
      default: return cmp >= 0;
    }
  };
}

function round(x, digits) {
  const f = 10 ** digits;
  return (Math.sign(x) * Math.round(Math.abs(x) * f + Number.EPSILON)) / f;
}

export const FUNCTIONS = {
  // ---- maths
  SUM: { impl: (...a) => numbers(a).reduce((s, x) => s + x, 0) },
  PRODUCT: { impl: (...a) => numbers(a).reduce((s, x) => s * x, 1) },
  AVERAGE: {
    impl: (...a) => {
      const xs = numbers(a);
      if (!xs.length) throw err(ERR.DIV0, 'AVERAGE of no numbers');
      return xs.reduce((s, x) => s + x, 0) / xs.length;
    },
  },
  MIN: { impl: (...a) => (numbers(a).length ? Math.min(...numbers(a)) : 0) },
  MAX: { impl: (...a) => (numbers(a).length ? Math.max(...numbers(a)) : 0) },
  MEDIAN: {
    impl: (...a) => {
      const xs = numbers(a).sort((p, q) => p - q);
      if (!xs.length) throw err(ERR.NUM);
      const m = xs.length >> 1;
      return xs.length % 2 ? xs[m] : (xs[m - 1] + xs[m]) / 2;
    },
  },
  STDEV: {
    impl: (...a) => {
      const xs = numbers(a);
      if (xs.length < 2) throw err(ERR.DIV0);
      const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
      return Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / (xs.length - 1));
    },
  },
  COUNT: { impl: (...a) => numbers(a, { strict: false }).length },
  COUNTA: { impl: (...a) => flat(a).filter((v) => v !== null && v !== '').length },
  COUNTBLANK: { impl: (...a) => flat(a).filter((v) => v === null || v === '').length },
  ABS: { impl: (x) => Math.abs(num(x)) },
  SQRT: {
    impl: (x) => {
      const v = num(x);
      if (v < 0) throw err(ERR.NUM, 'square root of a negative number');
      return Math.sqrt(v);
    },
  },
  POWER: { impl: (x, y) => num(x) ** num(y) },
  MOD: {
    impl: (x, y) => {
      const d = num(y);
      if (d === 0) throw err(ERR.DIV0);
      const n = num(x);
      return n - d * Math.floor(n / d); // sign follows the divisor, as in Excel
    },
  },
  ROUND: { impl: (x, d = 0) => round(num(x), num(d)) },
  FLOOR: { impl: (x) => Math.floor(num(x)) },
  CEILING: { impl: (x) => Math.ceil(num(x)) },
  INT: { impl: (x) => Math.floor(num(x)) },
  PI: { impl: () => Math.PI },
  SUMIF: {
    impl: (range, criteria, sumRange) => {
      const test = matcher(criteria);
      const keys = [...range.values()];
      const vals = sumRange ? [...sumRange.values()] : keys;
      let s = 0;
      keys.forEach((k, i) => {
        if (test(k) && typeof vals[i] === 'number') s += vals[i];
      });
      return s;
    },
  },
  COUNTIF: { impl: (range, criteria) => [...range.values()].filter(matcher(criteria)).length },

  // ---- logic (lazy)
  IF: {
    lazy: true,
    impl: ([cond, yes, no], evaluate) => {
      if (!cond) throw err(ERR.VALUE, 'IF needs a condition');
      const c = toBool(scalar(evaluate(cond)));
      if (c) return yes ? scalar(evaluate(yes)) : true;
      return no ? scalar(evaluate(no)) : false;
    },
  },
  IFERROR: {
    lazy: true,
    impl: ([value, fallback], evaluate) => {
      try {
        const v = scalar(evaluate(value));
        if (isError(v)) throw v;
        return v;
      } catch (e) {
        if (!isError(e)) throw e;
        return fallback ? scalar(evaluate(fallback)) : '';
      }
    },
  },
  AND: { lazy: true, impl: (args, evaluate) => args.every((a) => flatBools(evaluate(a)).every(Boolean)) },
  OR: { lazy: true, impl: (args, evaluate) => args.some((a) => flatBools(evaluate(a)).some(Boolean)) },
  NOT: { impl: (x) => !toBool(scalar(x)) },

  // ---- text
  CONCAT: { impl: (...a) => flat(a).map((v) => toText(v)).join('') },
  LEN: { impl: (x) => text(x).length },
  UPPER: { impl: (x) => text(x).toUpperCase() },
  LOWER: { impl: (x) => text(x).toLowerCase() },
  TRIM: { impl: (x) => text(x).trim().replace(/\s+/g, ' ') },
  LEFT: { impl: (x, n = 1) => text(x).slice(0, num(n)) },
  RIGHT: { impl: (x, n = 1) => (num(n) <= 0 ? '' : text(x).slice(-num(n))) },

  // ---- lookup
  VLOOKUP: {
    impl: (needle, table, colIndex, approximate = true) => {
      const want = scalar(needle);
      const col = num(colIndex);
      if (!(table instanceof RangeValue)) throw err(ERR.VALUE, 'VLOOKUP needs a range');
      if (col < 1 || col > table.width) throw err(ERR.REF, 'column index out of range');
      const exact = !toBool(scalar(approximate));
      let found = -1;
      for (let r = 0; r < table.height; r++) {
        const cmp = compare(table.rows[r][0], want);
        if (cmp === 0) { found = r; break; }
        if (!exact && cmp < 0) found = r; // sorted ascending: last row <= needle
        if (!exact && cmp > 0) break;
      }
      if (found < 0) throw err(ERR.NA, 'value not found');
      return table.rows[found][col - 1];
    },
  },
};

function flatBools(v) {
  if (v instanceof RangeValue) {
    return [...v.values()].filter((x) => x !== null && typeof x !== 'string').map((x) => toBool(x));
  }
  return [toBool(v)];
}
