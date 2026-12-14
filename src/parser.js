// parser.js - Pratt (top-down operator precedence) parser producing an AST.
//
// Precedence, lowest to highest (matches Excel):
//   comparison  = <> < > <= >=
//   concat      &
//   additive    + -
//   multiply    * /
//   power       ^            (left-associative, as in Excel)
//   prefix      - +          (binds tighter than ^ : -2^2 = 4)
//   postfix     %
//   range       :

import { ERR, err } from './errors.js';
import { tokenize } from './tokenizer.js';

const BINARY = {
  '=': 10, '<>': 10, '<': 10, '>': 10, '<=': 10, '>=': 10,
  '&': 20,
  '+': 30, '-': 30,
  '*': 40, '/': 40,
  '^': 50,
};
const PREFIX_BP = 60;
const PERCENT_BP = 70;
const RANGE_BP = 80;

export function parse(src) {
  const tokens = tokenize(src);
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  const expect = (type) => {
    const t = next();
    if (t.type !== type) throw err(ERR.PARSE, `expected ${type} but found '${t.value ?? 'end'}'`);
    return t;
  };

  function nud(t) {
    switch (t.type) {
      case 'num':
        return { type: 'num', value: t.value };
      case 'str':
        return { type: 'str', value: t.value };
      case 'bool':
        return { type: 'bool', value: t.value };
      case 'ref':
        return { type: 'ref', ...t.value };
      case 'name':
        return { type: 'name', name: t.value };
      case 'error':
        return { type: 'error', code: t.value };
      case 'func': {
        expect('lparen');
        const args = [];
        if (peek().type !== 'rparen') {
          do args.push(expr(0));
          while (peek().type === 'comma' && next());
        }
        expect('rparen');
        return { type: 'call', name: t.value, args };
      }
      case 'lparen': {
        const inner = expr(0);
        expect('rparen');
        return inner;
      }
      case 'op':
        if (t.value === '-' || t.value === '+') return { type: 'unary', op: t.value, arg: expr(PREFIX_BP) };
        break;
      default:
        break;
    }
    throw err(ERR.PARSE, `unexpected '${t.value ?? 'end of formula'}'`);
  }

  function expr(minBp) {
    let left = nud(next());
    for (;;) {
      const t = peek();
      if (t.type !== 'op') break;
      if (t.value === '%') {
        if (PERCENT_BP < minBp) break;
        next();
        left = { type: 'percent', arg: left };
        continue;
      }
      if (t.value === ':') {
        if (RANGE_BP < minBp) break;
        next();
        const right = nud(next());
        if (left.type !== 'ref' || right.type !== 'ref') throw err(ERR.PARSE, 'ranges must join two cell references');
        left = { type: 'range', start: left, end: right };
        continue;
      }
      const bp = BINARY[t.value];
      if (bp === undefined || bp <= minBp) break;
      next();
      left = { type: 'binary', op: t.value, left, right: expr(bp) };
    }
    return left;
  }

  const ast = expr(0);
  if (peek().type !== 'eof') throw err(ERR.PARSE, `unexpected '${peek().value}'`);
  return ast;
}

/** Every cell a formula reads, with ranges expanded: [[row, col], ...]. */
export function references(ast, out = []) {
  switch (ast.type) {
    case 'ref':
      out.push([ast.row, ast.col]);
      break;
    case 'range': {
      const r0 = Math.min(ast.start.row, ast.end.row), r1 = Math.max(ast.start.row, ast.end.row);
      const c0 = Math.min(ast.start.col, ast.end.col), c1 = Math.max(ast.start.col, ast.end.col);
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push([r, c]);
      break;
    }
    case 'unary':
    case 'percent':
      references(ast.arg, out);
      break;
    case 'binary':
      references(ast.left, out);
      references(ast.right, out);
      break;
    case 'call':
      for (const a of ast.args) references(a, out);
      break;
    default:
      break;
  }
  return out;
}
