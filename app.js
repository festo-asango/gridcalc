// app.js - browser front-end for the gridcalc engine.
import { colToLetters, key, parseRef } from './src/address.js';
import { isError } from './src/errors.js';
import { FUNCTIONS } from './src/functions.js';
import { Sheet, shiftFormula } from './src/sheet.js';

const ROWS = 60;
const COLS = 14;
const STORAGE_KEY = 'gridcalc:v1';

const DEMO = {
  A1: '🚀 Startup budget: edit any number and watch the sheet update',
  A3: 'Item', B3: 'Monthly', C3: 'Months', D3: 'Total', E3: 'Share',
  A4: 'Salaries', B4: '12000', C4: '12',
  A5: 'Cloud hosting', B5: '850', C5: '12',
  A6: 'Office', B6: '2400', C6: '12',
  A7: 'Marketing', B7: '3000', C7: '6',
  A8: 'Software', B8: '400', C8: '12',
  A9: 'Total', B9: '=SUM(B4:B8)', D9: '=SUM(D4:D8)',
  A11: 'Budget cap', C11: '250000',
  A12: 'Status', C12: '=IF(D9<=C11, "✅ under budget", "⚠️ over by " & (D9-C11))',
  A13: 'Runway (months)', C13: '=ROUND(C11/B9, 1)',

  G3: 'Score from', H3: 'Grade',
  G4: '0', H4: 'F', G5: '50', H5: 'C', G6: '70', H6: 'B', G7: '90', H7: 'A',
  J3: 'Student', K3: 'Score', L3: 'Grade', M3: 'Passed?',
  J4: 'Amani', K4: '91', J5: 'Brian', K5: '67', J6: 'Wanjiru', K6: '78', J7: 'Otieno', K7: '45', J8: 'Zawadi', K8: '88',
  J10: 'Average', K10: '=ROUND(AVERAGE(K4:K8), 1)',
  J11: 'Best', K11: '=MAX(K4:K8)',
  J12: 'Passed', K12: '=COUNTIF(K4:K8, ">=50") & " of " & COUNT(K4:K8)',
};
for (let r = 4; r <= 8; r++) {
  DEMO[`D${r}`] = `=B${r}*C${r}`;
  DEMO[`E${r}`] = `=ROUND(D${r}/$D$9*100, 1) & "%"`;
  DEMO[`L${r}`] = `=VLOOKUP(K${r}, $G$4:$H$7, 2)`;
  DEMO[`M${r}`] = `=IF(K${r}>=50, "yes", "no")`;
}

// ------------------------------------------------------------------ state
let sheet = new Sheet();
let sel = { row: 0, col: 0 };
let editing = null; // { input, original }
let clipboard = null; // { raw, row, col }

const $ = (id) => document.getElementById(id);
const grid = $('grid');
const formulaInput = $('formula-input');
const tds = []; // tds[row][col]

// ------------------------------------------------------------------- grid
function buildGrid() {
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  hr.appendChild(Object.assign(document.createElement('th'), { className: 'corner' }));
  for (let c = 0; c < COLS; c++) hr.appendChild(Object.assign(document.createElement('th'), { textContent: colToLetters(c) }));
  thead.appendChild(hr);
  const tbody = document.createElement('tbody');
  for (let r = 0; r < ROWS; r++) {
    const tr = document.createElement('tr');
    tr.appendChild(Object.assign(document.createElement('th'), { textContent: r + 1 }));
    tds[r] = [];
    for (let c = 0; c < COLS; c++) {
      const td = document.createElement('td');
      td.dataset.row = r;
      td.dataset.col = c;
      tr.appendChild(td);
      tds[r][c] = td;
    }
    tbody.appendChild(tr);
  }
  grid.append(thead, tbody);

  grid.addEventListener('mousedown', (e) => {
    const td = e.target.closest('td');
    if (!td || td.classList.contains('editing')) return;
    commitEdit();
    select(+td.dataset.row, +td.dataset.col);
  });
  grid.addEventListener('dblclick', (e) => {
    if (e.target.closest('td')) startEdit();
  });
}

function renderCell(r, c) {
  const td = tds[r]?.[c];
  if (!td || td.classList.contains('editing')) return;
  const k = key(r, c);
  const v = sheet.get(k);
  td.textContent = sheet.display(k);
  td.classList.toggle('num', typeof v === 'number');
  td.classList.toggle('bool', typeof v === 'boolean');
  td.classList.toggle('err', isError(v));
  td.classList.toggle('formula', sheet.getRaw(k).startsWith('='));
  // like a real spreadsheet, text spills into the next cell when that cell is empty
  const rightEmpty = c + 1 >= COLS || sheet.get(key(r, c + 1)) === null;
  td.classList.toggle('spill', typeof v === 'string' && rightEmpty);
  td.title = isError(v) ? v.message : '';
}

function renderAll() {
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) renderCell(r, c);
}

function flash(keys) {
  for (const k of keys) {
    const { row, col } = parseRef(k);
    const td = tds[row]?.[col];
    if (!td) continue;
    td.classList.remove('flash');
    void td.offsetWidth; // restart the CSS animation
    td.classList.add('flash');
  }
}

// -------------------------------------------------------------- selection
function select(row, col) {
  sel = { row: Math.max(0, Math.min(ROWS - 1, row)), col: Math.max(0, Math.min(COLS - 1, col)) };
  for (const td of grid.querySelectorAll('td.sel, td.prec, td.dep')) td.classList.remove('sel', 'prec', 'dep');
  for (const th of grid.querySelectorAll('th.hl')) th.classList.remove('hl');
  const td = tds[sel.row][sel.col];
  td.classList.add('sel');
  td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  grid.tHead.rows[0].cells[sel.col + 1].classList.add('hl');
  grid.tBodies[0].rows[sel.row].cells[0].classList.add('hl');

  const k = key(sel.row, sel.col);
  $('cell-name').textContent = k;
  if (document.activeElement !== formulaInput) formulaInput.value = sheet.getRaw(k);

  const precedents = sheet.precedentsOf(k);
  const dependents = sheet.dependentsOf(k);
  for (const p of precedents) mark(p, 'prec');
  for (const d of dependents) mark(d, 'dep');
  const v = sheet.get(k);
  $('info-value').textContent = v === null ? '(empty)' : isError(v) ? `${v.code}  ${v.detail}` : JSON.stringify(v);
  $('info-precedents').innerHTML = chips(precedents);
  $('info-dependents').innerHTML = chips(dependents);
}

function mark(k, cls) {
  const { row, col } = parseRef(k);
  tds[row]?.[col]?.classList.add(cls);
}

function chips(keys) {
  if (!keys.length) return '–';
  const shown = keys.slice(0, 24).map((k) => `<span>${k}</span>`).join('');
  return keys.length > 24 ? `${shown}<span>+${keys.length - 24}</span>` : shown;
}

// ---------------------------------------------------------------- editing
function commit(k, raw) {
  const t0 = performance.now();
  const order = sheet.set(k, raw);
  const ms = performance.now() - t0;
  for (const kk of order) {
    const { row, col } = parseRef(kk);
    renderCell(row, col);
    if (col > 0) renderCell(row, col - 1); // its left neighbour may now spill, or stop spilling
  }
  flash(order.filter((kk) => kk !== k));
  status(`${k} updated · recalculated ${order.length} cell${order.length === 1 ? '' : 's'} in ${ms.toFixed(2)} ms`);
  save();
  select(sel.row, sel.col);
}

function startEdit(initial) {
  if (editing) return;
  const td = tds[sel.row][sel.col];
  const k = key(sel.row, sel.col);
  const input = Object.assign(document.createElement('input'), { className: 'cell-editor', spellcheck: false });
  input.value = initial ?? sheet.getRaw(k);
  td.textContent = '';
  td.classList.add('editing');
  td.appendChild(input);
  editing = { input, k };
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  input.addEventListener('input', () => (formulaInput.value = input.value));
}

function commitEdit() {
  if (!editing) return false;
  const { input, k } = editing;
  const td = input.parentElement;
  editing = null;
  td.classList.remove('editing');
  td.textContent = '';
  if (input.value !== sheet.getRaw(k)) commit(k, input.value);
  else {
    const { row, col } = parseRef(k);
    renderCell(row, col);
  }
  return true;
}

function cancelEdit() {
  if (!editing) return;
  const { input, k } = editing;
  editing = null;
  input.parentElement.classList.remove('editing');
  const { row, col } = parseRef(k);
  renderCell(row, col);
  formulaInput.value = sheet.getRaw(k);
}

document.addEventListener('keydown', (e) => {
  if (document.activeElement === formulaInput) return;
  const mod = e.ctrlKey || e.metaKey;
  if (editing) {
    if (e.key === 'Enter') { e.preventDefault(); commitEdit(); select(sel.row + 1, sel.col); }
    else if (e.key === 'Tab') { e.preventDefault(); commitEdit(); select(sel.row, sel.col + (e.shiftKey ? -1 : 1)); }
    else if (e.key === 'Escape') cancelEdit();
    return;
  }
  const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
  if (moves[e.key]) {
    e.preventDefault();
    select(sel.row + moves[e.key][0], sel.col + moves[e.key][1]);
  } else if (e.key === 'Tab') {
    e.preventDefault();
    select(sel.row, sel.col + (e.shiftKey ? -1 : 1));
  } else if (e.key === 'Enter' || e.key === 'F2') {
    e.preventDefault();
    startEdit();
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    commit(key(sel.row, sel.col), '');
  } else if (mod && e.key.toLowerCase() === 'c') {
    clipboard = { raw: sheet.getRaw(key(sel.row, sel.col)), ...sel };
    status(`copied ${key(sel.row, sel.col)}`);
  } else if (mod && e.key.toLowerCase() === 'v' && clipboard) {
    e.preventDefault();
    commit(key(sel.row, sel.col), shiftFormula(clipboard.raw, sel.row - clipboard.row, sel.col - clipboard.col));
  } else if (e.key.length === 1 && !mod && !e.altKey) {
    e.preventDefault();
    startEdit(e.key); // typing replaces the cell, like a real spreadsheet
  }
});

formulaInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    commit(key(sel.row, sel.col), formulaInput.value);
    formulaInput.blur();
    select(sel.row + 1, sel.col);
  } else if (e.key === 'Escape') {
    formulaInput.value = sheet.getRaw(key(sel.row, sel.col));
    formulaInput.blur();
  }
});

// ------------------------------------------------------------ persistence
function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sheet.toJSON()));
  } catch {
    /* storage can be unavailable (private mode, sandboxed previews) */
  }
}

function load(data) {
  sheet = Sheet.fromJSON(data);
  renderAll();
  select(sel.row, sel.col);
}

function initialData() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return JSON.parse(saved);
  } catch {
    /* fall through to the demo */
  }
  return DEMO;
}

// ---------------------------------------------------------------- buttons
function status(msg) {
  $('status').textContent = msg;
}

$('btn-demo').addEventListener('click', () => {
  load(DEMO);
  save();
  status('demo sheet loaded');
});

$('btn-clear').addEventListener('click', () => {
  load({});
  save();
  status('sheet cleared');
});

$('btn-csv').addEventListener('click', () => {
  const blob = new Blob([sheet.toCSV()], { type: 'text/csv' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'gridcalc.csv' });
  a.click();
  URL.revokeObjectURL(a.href);
});

$('btn-bench').addEventListener('click', () => {
  status('benchmarking…');
  setTimeout(() => {
    const n = 20000;
    const s = new Sheet();
    const entries = [['A1', '1']];
    for (let i = 2; i <= n; i++) entries.push([`A${i}`, `=A${i - 1}+1`]);
    let t0 = performance.now();
    s.setMany(entries);
    const build = performance.now() - t0;
    t0 = performance.now();
    s.set('A1', '1000');
    const recalc = performance.now() - t0;
    status(`benchmark: built a ${n.toLocaleString()}-cell chain in ${build.toFixed(0)} ms · ` +
           `changing A1 recalculated ${n.toLocaleString()} cells in ${recalc.toFixed(1)} ms · A${n} = ${s.get(`A${n}`)}`);
  }, 30);
});

// ------------------------------------------------------------------- boot
buildGrid();
$('fn-list').textContent = Object.keys(FUNCTIONS).sort().join(' ');
load(initialData());
select(3, 1);
status(`Ready · ${sheet.cells.size} cells · select a cell to see what it reads and what reads it`);
