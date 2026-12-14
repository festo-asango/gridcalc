// tokenizer.js - turns formula text (without the leading "=") into tokens.

import { parseRef } from './address.js';
import { ERR, err } from './errors.js';

const TWO_CHAR_OPS = new Set(['<=', '>=', '<>']);
const ONE_CHAR_OPS = new Set(['+', '-', '*', '/', '^', '&', '=', '<', '>', '%', ':']);

/**
 * Token: { type, value, start, end }
 * types: num, str, bool, error, ref, func, name, op, lparen, rparen, comma, eof
 */
export function tokenize(src) {
  const tokens = [];
  let i = 0;
  const push = (type, value, start) => tokens.push({ type, value, start, end: i });

  while (i < src.length) {
    const ch = src[i];
    const start = i;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    // number: 12, 3.5, .5, 1e3, 2.5E-2
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) {
      i += num[0].length;
      push('num', Number(num[0]), start);
      continue;
    }
    if (ch === '"') {
      // strings use "" to escape a quote, as in Excel
      let s = '';
      i++;
      for (;;) {
        if (i >= src.length) throw err(ERR.PARSE, 'unterminated string');
        if (src[i] === '"') {
          if (src[i + 1] === '"') {
            s += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        s += src[i++];
      }
      push('str', s, start);
      continue;
    }
    if (ch === '$' || /[A-Za-z_]/.test(ch)) {
      const word = /^\$?[A-Za-z_][A-Za-z0-9_.]*\$?\d*/.exec(src.slice(i))[0];
      i += word.length;
      const upper = word.toUpperCase();
      if (src[i] === '(' && !word.includes('$')) push('func', upper, start);
      else if (parseRef(word)) push('ref', parseRef(word), start);
      else if (upper === 'TRUE' || upper === 'FALSE') push('bool', upper === 'TRUE', start);
      else push('name', word, start);
      continue;
    }
    if (ch === '#') {
      // error literals such as #REF! appear after copying a reference off the grid
      const code = Object.values(ERR).find((c) => src.startsWith(c, i));
      if (!code) throw err(ERR.PARSE, `unexpected '#' at ${i}`);
      i += code.length;
      push('error', code, start);
      continue;
    }
    const two = src.slice(i, i + 2);
    if (TWO_CHAR_OPS.has(two)) {
      i += 2;
      push('op', two, start);
      continue;
    }
    if (ONE_CHAR_OPS.has(ch)) {
      i++;
      push('op', ch, start);
      continue;
    }
    if (ch === '(' || ch === ')' || ch === ',') {
      i++;
      push(ch === '(' ? 'lparen' : ch === ')' ? 'rparen' : 'comma', ch, start);
      continue;
    }
    throw err(ERR.PARSE, `unexpected character '${ch}' at ${i}`);
  }
  tokens.push({ type: 'eof', value: null, start: i, end: i });
  return tokens;
}
