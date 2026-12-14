# ▦ gridcalc

**A spreadsheet engine in plain JavaScript, with the formula language, dependency graph and
incremental recalculation behind Excel and Google Sheets. Zero dependencies.**

![CI](https://github.com/festo-asango/gridcalc/actions/workflows/ci.yml/badge.svg)
![JavaScript](https://img.shields.io/badge/JavaScript-ES2022-f7df1e?logo=javascript&logoColor=black)
![Dependencies](https://img.shields.io/badge/dependencies-zero-brightgreen)
![License](https://img.shields.io/badge/license-MIT-green)

### ▶ [Try the live demo](https://festo-asango.github.io/gridcalc/)

<p align="center">
  <img src="docs/screenshot.png" width="860" alt="gridcalc in the browser: a budget sheet whose dependent cells flash green after an edit">
</p>

*Changing B4 recalculated exactly the 11 cells that depend on it (flashing green), in 0.2 ms.
Selecting D9 highlights what it reads (blue) and what reads it (orange).*

## Features

**Formula language**
- Hand-written **tokenizer** and **Pratt parser** with Excel's precedence rules, including
  the odd ones: `-2^2 = 4`, left-associative `^`, postfix `%`, and `&` for joining text.
- Cell references `A1`, absolute and mixed references `$A$1` `A$1`, and ranges `B2:D9`.
- **34 functions**: `SUM AVERAGE MIN MAX MEDIAN STDEV COUNT COUNTA COUNTIF SUMIF IF IFERROR
  AND OR NOT ROUND MOD SQRT POWER VLOOKUP CONCAT LEFT RIGHT LEN UPPER LOWER TRIM …`
- `IF`, `IFERROR`, `AND` and `OR` are **lazy**: the branch that isn't taken is never
  evaluated, so `=IF(A1=0, 0, 1/A1)` never divides by zero.
- Spreadsheet **error values** that propagate through formulas: `#DIV/0!` `#VALUE!` `#REF!`
  `#NAME?` `#NUM!` `#N/A` `#CIRC!`.
- Excel comparison semantics: text is case-insensitive, and numbers sort before text.

**Engine**
- **Dependency graph**: every formula records the cells it reads, and the sheet keeps the
  reverse edges.
- **Incremental recalculation**: a change only recomputes the cells reachable from it,
  in **topological order** (Kahn's algorithm), so each is evaluated exactly once after its
  inputs. A diamond `A1 → B1, B2 → C1` costs 3 evaluations, not 4.
- **Cycle detection**: cells on or downstream of a circular reference become `#CIRC!`, and
  they recover as soon as the loop is broken.
- **Copy/paste with reference shifting**: relative references move and `$`-anchored ones
  stay. References pushed off the grid become `#REF!`.
- JSON save/load and CSV export.

**Performance**: a 20,000-cell dependency chain recalculates in about **25 ms** in Chrome
(press **Benchmark** in the demo).

## How it works

```mermaid
flowchart LR
    RAW["=SUM(B4:B8)*2"] --> TOK[tokenizer] --> PAR[Pratt parser] --> AST[(AST)]
    AST --> REFS[extract references] --> G[(dependency graph)]
    EDIT[user edits B4] --> G
    G --> AFF[cells reachable from B4] --> TOPO[topological sort] --> EVAL[evaluate each once]
    TOPO -- "can't be ordered" --> CIRC["#CIRC!"]
```

```js
import { Sheet } from './src/sheet.js';

const s = new Sheet();
s.set('A1', '12000');
s.set('A2', '=A1*12');
s.set('A3', '=IF(A2>100000, "big", "small")');

s.get('A3');          // 'big'
s.set('A1', '5000');  // returns ['A1', 'A2', 'A3']: what was recalculated, in order
s.get('A3');          // 'small'

s.set('B1', '=B2+1');
s.set('B2', '=B1+1');
s.display('B1');      // '#CIRC!'
```

| File | Purpose |
|---|---|
| `src/tokenizer.js` | Numbers, strings with `""` escapes, refs, functions, error literals |
| `src/parser.js` | Pratt parser to AST, plus reference extraction |
| `src/evaluator.js` | Tree-walking evaluator, type coercion, comparisons |
| `src/functions.js` | Built-in function library (lazy and eager) |
| `src/sheet.js` | Cells, dependency graph, incremental recalc, cycles, copy-shift, CSV |
| `index.html`, `app.js`, `style.css` | Browser UI: keyboard navigation, formula bar, highlighting |

## Run it

```bash
npm test               # 22 test groups, Node's built-in runner, no install needed
npx serve .            # or any static server, then open http://localhost:3000
```

## Testing

The tests cover precedence edge cases, comparison semantics, every error type, every
function family, incremental recalculation (checking **which** cells were evaluated and **how
many times**), diamond dependencies, cycle detection and recovery, dependency rewiring when a
formula is edited, reference shifting, JSON/CSV round-trips, and a 20,000-cell performance
test. CI runs them on Node 18, 20 and 22 on Linux and Windows.

## Roadmap

- [ ] Range-aware dependency index, so `SUM(A1:A100000)` doesn't add 100k graph edges
- [ ] Multiple sheets and cross-sheet references (`Sheet2!A1`)
- [ ] Number formats (currency, percent, dates)
- [ ] Undo/redo

## License

MIT
