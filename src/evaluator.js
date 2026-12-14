// evaluator.js - walks the AST. Values are number | string | boolean | null (empty).
// Errors are thrown as FormulaError and caught by the sheet at the cell boundary.

import { ERR, err, isError } from './errors.js';
import { FUNCTIONS } from './functions.js';

/** A rectangular block of values produced by a range like A1:B3. */
export class RangeValue {
  constructor(rows) {
    this.rows = rows; // 2D array
  }
  *values() {
    for (const row of this.rows) yield* row;
  }
  get height() {
    return this.rows.length;
  }
  get width() {
    return this.rows[0]?.length ?? 0;
  }
}

export function toNumber(v) {
  if (isError(v)) throw v;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null || v === '') return 0;
  if (typeof v === 'string') {
    const n = Number(v.trim());
    if (v.trim() !== '' && Number.isFinite(n)) return n;
  }
  throw err(ERR.VALUE, `expected a number, got ${JSON.stringify(v)}`);
}

export function toText(v) {
  if (isError(v)) throw v;
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return formatNumber(v);
  return String(v);
}

export function toBool(v) {
  if (isError(v)) throw v;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (v === null) return false;
  const s = String(v).toUpperCase();
  if (s === 'TRUE') return true;
  if (s === 'FALSE') return false;
  throw err(ERR.VALUE, 'expected TRUE or FALSE');
}

/** Hide binary floating-point noise: 0.1 + 0.2 shows as 0.3. */
export function formatNumber(n) {
  if (!Number.isFinite(n)) return n > 0 ? '∞' : n < 0 ? '-∞' : 'NaN';
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toPrecision(12)));
}

function checkNumber(n) {
  if (!Number.isFinite(n)) throw err(ERR.NUM, 'result is not a finite number');
  return n;
}

// Excel ordering for comparisons: numbers < text < booleans; text is case-insensitive.
function compare(a, b) {
  const rank = (v) => (typeof v === 'number' || v === null ? 0 : typeof v === 'string' ? 1 : 2);
  const ra = rank(a), rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 0) return (a ?? 0) - (b ?? 0);
  if (ra === 1) {
    const x = a.toLowerCase(), y = b.toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  }
  return Number(a) - Number(b);
}

/**
 * ctx: { cell(row, col) -> value }
 * Returns a scalar, or a RangeValue when the node is a bare range.
 */
export function evaluate(node, ctx) {
  switch (node.type) {
    case 'num':
    case 'str':
    case 'bool':
      return node.value;
    case 'ref': {
      const v = ctx.cell(node.row, node.col);
      if (isError(v)) throw v;
      return v;
    }
    case 'range': {
      const r0 = Math.min(node.start.row, node.end.row), r1 = Math.max(node.start.row, node.end.row);
      const c0 = Math.min(node.start.col, node.end.col), c1 = Math.max(node.start.col, node.end.col);
      const rows = [];
      for (let r = r0; r <= r1; r++) {
        const row = [];
        for (let c = c0; c <= c1; c++) row.push(ctx.cell(r, c));
        rows.push(row);
      }
      return new RangeValue(rows);
    }
    case 'name':
      throw err(ERR.NAME, `unknown name '${node.name}'`);
    case 'error':
      throw err(node.code);
    case 'unary': {
      const v = toNumber(scalar(evaluate(node.arg, ctx)));
      return node.op === '-' ? -v : v;
    }
    case 'percent':
      return toNumber(scalar(evaluate(node.arg, ctx))) / 100;
    case 'binary':
      return binary(node.op, scalar(evaluate(node.left, ctx)), scalar(evaluate(node.right, ctx)));
    case 'call': {
      const fn = FUNCTIONS[node.name];
      if (!fn) throw err(ERR.NAME, `unknown function ${node.name}()`);
      if (fn.lazy) return fn.impl(node.args, (n) => evaluate(n, ctx));
      return fn.impl(...node.args.map((a) => evaluate(a, ctx)));
    }
    default:
      throw err(ERR.PARSE, `unknown node ${node.type}`);
  }
}

/** A bare range used where one value is expected is only valid if it is a single cell. */
export function scalar(v) {
  if (v instanceof RangeValue) {
    if (v.height === 1 && v.width === 1) {
      const x = v.rows[0][0];
      if (isError(x)) throw x;
      return x;
    }
    throw err(ERR.VALUE, 'a range cannot be used as a single value');
  }
  return v;
}

function binary(op, a, b) {
  switch (op) {
    case '+':
      return checkNumber(toNumber(a) + toNumber(b));
    case '-':
      return checkNumber(toNumber(a) - toNumber(b));
    case '*':
      return checkNumber(toNumber(a) * toNumber(b));
    case '/': {
      const d = toNumber(b);
      if (d === 0) throw err(ERR.DIV0);
      return checkNumber(toNumber(a) / d);
    }
    case '^':
      return checkNumber(toNumber(a) ** toNumber(b));
    case '&':
      return toText(a) + toText(b);
    case '=':
      return compare(a, b) === 0;
    case '<>':
      return compare(a, b) !== 0;
    case '<':
      return compare(a, b) < 0;
    case '>':
      return compare(a, b) > 0;
    case '<=':
      return compare(a, b) <= 0;
    case '>=':
      return compare(a, b) >= 0;
    default:
      throw err(ERR.PARSE, `unknown operator ${op}`);
  }
}

export { compare };
