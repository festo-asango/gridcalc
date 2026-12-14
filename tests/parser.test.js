import assert from 'node:assert/strict';
import { test } from 'node:test';

import { colToLetters, lettersToCol, parseRef } from '../src/address.js';
import { evaluate } from '../src/evaluator.js';
import { parse, references } from '../src/parser.js';
import { tokenize } from '../src/tokenizer.js';

const calc = (src, cells = {}) =>
  evaluate(parse(src), { cell: (r, c) => cells[`${colToLetters(c)}${r + 1}`] ?? null });

test('column letters round-trip', () => {
  for (const [n, s] of [[0, 'A'], [25, 'Z'], [26, 'AA'], [51, 'AZ'], [52, 'BA'], [701, 'ZZ'], [702, 'AAA']]) {
    assert.equal(colToLetters(n), s);
    assert.equal(lettersToCol(s), n);
  }
  assert.deepEqual(parseRef('$B$7'), { row: 6, col: 1, absCol: true, absRow: true });
  assert.equal(parseRef('B0'), null);
  assert.equal(parseRef('hello'), null);
});

test('tokenizer distinguishes refs, functions, names and literals', () => {
  const types = tokenize('SUM(A1:$B$2, total, "a""b", TRUE, 1.5e3, #REF!) <> x').map((t) => t.type);
  assert.deepEqual(types, [
    'func', 'lparen', 'ref', 'op', 'ref', 'comma', 'name', 'comma', 'str', 'comma', 'bool', 'comma',
    'num', 'comma', 'error', 'rparen', 'op', 'name', 'eof',
  ]);
  assert.equal(tokenize('"a""b"')[0].value, 'a"b');
  // as in Excel, LOG10 is a function before "(" and a cell (column LOG, row 10) otherwise
  assert.equal(tokenize('LOG10(1)')[0].type, 'func');
  assert.equal(tokenize('LOG10')[0].type, 'ref');
  assert.throws(() => tokenize('"open'));
});

test('operator precedence matches Excel', () => {
  assert.equal(calc('1+2*3'), 7);
  assert.equal(calc('(1+2)*3'), 9);
  assert.equal(calc('2^3^2'), 64); // Excel's ^ is left-associative
  assert.equal(calc('-2^2'), 4); // unary minus binds tighter than ^
  assert.equal(calc('50%*4'), 2);
  assert.equal(calc('1+2&"x"'), '3x');
  assert.equal(calc('1+1=2'), true);
  assert.equal(calc('3>2=TRUE'), true);
});

test('comparisons follow spreadsheet ordering', () => {
  assert.equal(calc('"abc"="ABC"'), true);
  assert.equal(calc('"b">"a"'), true);
  assert.equal(calc('5<"a"'), true); // numbers sort before text
  assert.equal(calc('A1=0', { A1: null }), true); // empty acts as 0
});

test('floating point noise is hidden by formatting, not by arithmetic', () => {
  assert.notEqual(calc('0.1+0.2'), 0.3);
  assert.equal(Number(calc('0.1+0.2').toPrecision(12)), 0.3);
});

test('errors', () => {
  const code = (src, cells) => {
    try {
      calc(src, cells);
      return 'no error';
    } catch (e) {
      return e.code;
    }
  };
  assert.equal(code('1/0'), '#DIV/0!');
  assert.equal(code('"a"+1'), '#VALUE!');
  assert.equal(code('foo+1'), '#NAME?');
  assert.equal(code('NOPE(1)'), '#NAME?');
  assert.equal(code('SQRT(-1)'), '#NUM!');
  assert.equal(code('A1:B2+1'), '#VALUE!');
  assert.equal(code('#REF!+1'), '#REF!');
  assert.throws(() => parse('1+'));
  assert.throws(() => parse('(1'));
  assert.throws(() => parse('1 2'));
});

test('references expands ranges', () => {
  const refs = references(parse('A1+SUM(B1:C2)'));
  assert.equal(refs.length, 5);
});

test('functions', () => {
  const cells = { A1: 10, A2: 20, A3: 'x', A4: null, A5: 30, B1: 'apple', B2: 'banana', B3: 'apricot' };
  assert.equal(calc('SUM(A1:A5)', cells), 60); // text and blanks in ranges are skipped
  assert.equal(calc('AVERAGE(A1:A5)', cells), 20);
  assert.equal(calc('COUNT(A1:A5)', cells), 3);
  assert.equal(calc('COUNTA(A1:A5)', cells), 4);
  assert.equal(calc('MAX(A1:A5, 99)', cells), 99);
  assert.equal(calc('MEDIAN(1,3,2,4)'), 2.5);
  assert.equal(calc('ROUND(2.345, 2)'), 2.35);
  assert.equal(calc('ROUND(-2.5)'), -3);
  assert.equal(calc('MOD(-7, 3)'), 2);
  assert.equal(calc('IF(A1>5, "big", 1/0)', cells), 'big'); // untaken branch never runs
  assert.equal(calc('IFERROR(1/0, "safe")'), 'safe');
  assert.equal(calc('AND(TRUE, A1>5)', cells), true);
  assert.equal(calc('OR(FALSE, A1>50)', cells), false);
  assert.equal(calc('CONCAT("a", 1, TRUE)'), 'a1TRUE');
  assert.equal(calc('UPPER(LEFT("hello", 2))'), 'HE');
  assert.equal(calc('SUMIF(A1:A5, ">15")', cells), 50);
  assert.equal(calc('COUNTIF(B1:B3, "ap*")', cells), 2);
  assert.equal(calc('COUNTIF(B1:B3, "<>banana")', cells), 2);
});

test('VLOOKUP exact and approximate', () => {
  const t = { A1: 0, B1: 'F', A2: 50, B2: 'C', A3: 70, B3: 'B', A4: 90, B4: 'A' };
  assert.equal(calc('VLOOKUP(75, A1:B4, 2)', t), 'B'); // grade bands
  assert.equal(calc('VLOOKUP(70, A1:B4, 2, FALSE)', t), 'B');
  assert.throws(() => calc('VLOOKUP(71, A1:B4, 2, FALSE)', t), /#N\/A/);
  assert.throws(() => calc('VLOOKUP(70, A1:B4, 3)', t), /#REF!/);
});
