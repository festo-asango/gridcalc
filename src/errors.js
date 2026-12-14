// errors.js - spreadsheet error values (#DIV/0!, #REF!, ...).
// They are thrown during evaluation and caught at the cell boundary, which
// gives Excel's "errors propagate through formulas" behaviour for free.

export class FormulaError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code} ${detail}` : code);
    this.code = code;
    this.detail = detail;
  }
  toString() {
    return this.code;
  }
}

export const ERR = Object.freeze({
  DIV0: '#DIV/0!',
  VALUE: '#VALUE!',
  REF: '#REF!',
  NAME: '#NAME?',
  NUM: '#NUM!',
  NA: '#N/A',
  CIRC: '#CIRC!',
  PARSE: '#ERROR!',
});

export const err = (code, detail) => new FormulaError(code, detail);
export const isError = (v) => v instanceof FormulaError;
