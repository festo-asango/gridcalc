import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Sheet, shiftFormula } from '../src/sheet.js';

test('literals are typed', () => {
  const s = new Sheet();
  s.setMany([['A1', '42'], ['A2', '3.5e2'], ['A3', '15%'], ['A4', 'true'], ['A5', 'hello'], ['A6', '']]);
  assert.equal(s.get('A1'), 42);
  assert.equal(s.get('A2'), 350);
  assert.equal(s.get('A3'), 0.15);
  assert.equal(s.get('A4'), true);
  assert.equal(s.get('A5'), 'hello');
  assert.equal(s.get('A6'), null);
});

test('formulas update when their inputs change', () => {
  const s = new Sheet();
  s.set('A1', '2');
  s.set('A2', '=A1*10');
  s.set('A3', '=A2+A1');
  assert.equal(s.get('A3'), 22);
  s.set('A1', '5');
  assert.equal(s.get('A2'), 50);
  assert.equal(s.get('A3'), 55);
});

test('formulas may reference cells that are filled in later', () => {
  const s = new Sheet();
  s.set('B1', '=SUM(A1:A3)');
  assert.equal(s.get('B1'), 0);
  s.set('A2', '7');
  assert.equal(s.get('B1'), 7);
});

test('recalculation is incremental and in dependency order', () => {
  const s = new Sheet();
  s.setMany([['A1', '1'], ['B1', '=A1+1'], ['C1', '=B1+A1'], ['Z9', '=100'], ['Z10', '=Z9*2']]);
  s.stats.evaluations = 0;
  const order = s.set('A1', '10');
  assert.deepEqual(order, ['A1', 'B1', 'C1']); // Z9/Z10 untouched
  assert.equal(s.stats.evaluations, 2);
  assert.equal(s.get('C1'), 21);
});

test('diamond dependencies evaluate each cell exactly once', () => {
  const s = new Sheet();
  s.setMany([['A1', '1'], ['B1', '=A1*2'], ['B2', '=A1*3'], ['C1', '=B1+B2']]);
  s.stats.evaluations = 0;
  s.set('A1', '2');
  assert.equal(s.stats.evaluations, 3);
  assert.equal(s.get('C1'), 10);
});

test('errors propagate through dependents and recover', () => {
  const s = new Sheet();
  s.setMany([['A1', '0'], ['B1', '=10/A1'], ['C1', '=B1+1'], ['D1', '=IFERROR(C1, -1)']]);
  assert.equal(s.display('B1'), '#DIV/0!');
  assert.equal(s.display('C1'), '#DIV/0!');
  assert.equal(s.get('D1'), -1);
  s.set('A1', '5');
  assert.equal(s.get('C1'), 3);
  assert.equal(s.get('D1'), 3);
});

test('cycles are detected and cleared when broken', () => {
  const s = new Sheet();
  s.setMany([['A1', '=C1+1'], ['B1', '=A1+1'], ['C1', '=B1+1'], ['D1', '=C1*2'], ['E1', '5']]);
  for (const k of ['A1', 'B1', 'C1', 'D1']) assert.equal(s.display(k), '#CIRC!', k);
  assert.equal(s.get('E1'), 5);
  s.set('C1', '10'); // break the loop
  assert.equal(s.get('A1'), 11);
  assert.equal(s.get('B1'), 12);
  assert.equal(s.get('D1'), 20);
});

test('self reference is a cycle', () => {
  const s = new Sheet();
  s.set('A1', '=A1+1');
  assert.equal(s.display('A1'), '#CIRC!');
});

test('parse errors show #ERROR! and dependents see the error', () => {
  const s = new Sheet();
  s.setMany([['A1', '=1+'], ['A2', '=A1*2']]);
  assert.equal(s.display('A1'), '#ERROR!');
  assert.equal(s.display('A2'), '#ERROR!');
});

test('editing a formula rewires its dependencies', () => {
  const s = new Sheet();
  s.setMany([['A1', '1'], ['B1', '2'], ['C1', '=A1']]);
  assert.deepEqual(s.dependentsOf('A1'), ['C1']);
  s.set('C1', '=B1');
  assert.deepEqual(s.dependentsOf('A1'), []);
  assert.deepEqual(s.dependentsOf('B1'), ['C1']);
  s.set('A1', '100');
  assert.equal(s.get('C1'), 2);
});

test('shiftFormula moves relative references and keeps anchored ones', () => {
  assert.equal(shiftFormula('=A1+$B$1+C$2+$D3', 2, 1), '=B3+$B$1+D$2+$D5');
  assert.equal(shiftFormula('=SUM(A1:A3)*"A1"', 1, 0), '=SUM(A2:A4)*"A1"'); // strings untouched
  assert.equal(shiftFormula('=A1', -1, 0), '=#REF!');
  assert.equal(shiftFormula('plain text', 3, 3), 'plain text');
  const s = new Sheet();
  s.set('A1', shiftFormula('=A1', -1, 0));
  assert.equal(s.display('A1'), '#REF!');
});

test('JSON and CSV export', () => {
  const s = new Sheet();
  s.setMany([['A1', 'name'], ['B1', 'total'], ['A2', 'x, y'], ['B2', '=2*21']]);
  assert.deepEqual(Sheet.fromJSON(s.toJSON()).toJSON(), s.toJSON());
  assert.equal(s.toCSV(), 'name,total\n"x, y",42');
});

test('a 20,000-cell dependency chain recalculates quickly', () => {
  const s = new Sheet();
  const n = 20000;
  const entries = [['A1', '1']];
  for (let i = 2; i <= n; i++) entries.push([`A${i}`, `=A${i - 1}+1`]);
  s.setMany(entries);
  assert.equal(s.get(`A${n}`), n);
  const t0 = performance.now();
  s.set('A1', '1000');
  const ms = performance.now() - t0;
  assert.equal(s.get(`A${n}`), n + 999);
  assert.ok(ms < 2000, `recalc took ${ms.toFixed(1)} ms`);
});
