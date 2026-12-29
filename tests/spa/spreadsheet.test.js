/**
 * Tests for src/ts/extensions/spreadsheet.ts — CSV parsing, reference
 * resolution, blank-cell coercion, and error rendering.
 */

import { describe, it, expect } from 'vitest';
import {
  buildGrid, evaluateFormulas, resolveExpression, renderSpreadsheet,
} from '../../src/ts/extensions/spreadsheet.ts';
import PapaMod from 'papaparse';
import * as hfMod from 'hot-formula-parser';

// CJS→ESM interop under vitest: the namespace may wrap the real API
const papaMod = PapaMod?.default ?? PapaMod;
const hf = hfMod?.default ?? hfMod;
const papaParse = papaMod.default?.parse ?? papaMod.parse;
const Parser = hf.default?.Parser ?? hf.Parser;

function evalGrid(csv) {
  const g = buildGrid(csv, papaParse);
  evaluateFormulas(g, Parser);
  return g;
}

describe('buildGrid', () => {
  it('parses CSV rows into cells', () => {
    const g = buildGrid('a,b\n1,2', papaParse);
    expect(g.length).toBe(2);
    expect(g[0][0].value).toBe('a');
    expect(g[1][1].value).toBe('2');
  });

  it('splits unquoted commas inside formulas (CSV semantics)', () => {
    const g = buildGrid('=ROUND(B5-C5,2)', papaParse);
    expect(g[0][0].isFormula).toBe(true);
    expect(g[0][0].formula).toBe('=ROUND(B5-C5');
    expect(g[0][1].value).toBe('2)');
  });

  it('keeps quoted commas inside formulas', () => {
    const g = buildGrid('"=ROUND(B5-C5,2)"', papaParse);
    expect(g[0][0].isFormula).toBe(true);
    expect(g[0][0].formula).toBe('=ROUND(B5-C5,2)');
  });
});

describe('evaluateFormulas', () => {
  it('evaluates quoted comma formulas with numeric refs', () => {
    const g = evalGrid(
      'Item,B,C,D\n'
      + 'a,10,3.5,"=ROUND(B2*C2,2)"\n'
      + 'b,100.123,50.456,"=ROUND(B3-C3,2)"',
    );
    expect(g[1][3].value).toBe('35');
    expect(g[2][3].value).toBe('49.67');
  });

  it('renders errors with a single hash', () => {
    const g = evalGrid('a,1,0,\nb,1,0,"=1/0"');
    expect(g[1][3].value).toBe('#DIV/0!');
  });

  it('shows the generic syntax error from a comma-split formula', () => {
    const g = evalGrid('a,1,0,\nb,10,3.5,=ROUND(B2*C2,2)');
    // unquoted comma splits the cell; the unbalanced formula errors
    expect(g[1][3].value).toBe('#ERROR!');
  });

  it('coerces blanks to 0 in arithmetic', () => {
    const g = evalGrid('a,,,\nb,,,\nc,,,\nd,,,"=ROUND(B4-C4,2)"');
    expect(g[3][3].value).toBe('0');
  });

  it('coerces a blank whole-expression reference to 0', () => {
    const g = evalGrid('a,,,\nb,,,\nc,,,\nd,,,"=B4"');
    expect(g[3][3].value).toBe('0');
  });

  it('keeps blanks empty in string contexts', () => {
    const g = evalGrid('a,,,\nb,,,\nc,,,\nd,,,"=CONCATENATE(B4,""x"")"');
    expect(g[3][3].value).toBe('x');
  });

  it('keeps blanks empty in comparisons', () => {
    const g = evalGrid('a,,,\nb,,,\nc,,,\nd,,,"=IF(B4="""",""yes"",""no"")"');
    expect(g[3][3].value).toBe('yes');
  });

  it('omits blanks from ranges', () => {
    const sum = evalGrid(',\n,\n10\n"=SUM(A1:A3)"');
    expect(sum[3][0].value).toBe('10');
    const avg = evalGrid(',\n10\n"=AVERAGE(A1:A2)"');
    expect(avg[2][0].value).toBe('10');
  });

  it('collapses a fully blank range to 0', () => {
    const g = evalGrid(',\n,\n"=SUM(A1:A2)"');
    expect(g[2][0].value).toBe('0');
  });

  it('marks missing references as unresolved', () => {
    const g = evalGrid('"=Z99"');
    expect(g[0][0].value).toBe('#UNRESOLVED!');
  });
});

describe('resolveExpression', () => {
  const mk = (b5, c5) => {
    const g = [];
    for (let r = 0; r < 5; r++) g.push([{value: ''}, {value: ''}, {value: ''}]);
    g[4][1].value = b5;
    g[4][2].value = c5;
    return g;
  };

  it('substitutes numeric values unquoted', () => {
    expect(resolveExpression('ROUND(B5-C5,2)', mk('100.123', '50.456')))
      .toBe('ROUND(100.123-50.456,2)');
  });

  it('substitutes blanks as 0 next to arithmetic operators', () => {
    expect(resolveExpression('ROUND(B5-C5,2)', mk('', '')))
      .toBe('ROUND(0-0,2)');
  });

  it('keeps blanks as empty strings in string functions', () => {
    expect(resolveExpression('CONCATENATE(B5,"x")', mk('', '')))
      .toBe('CONCATENATE("","x")');
  });

  it('substitutes a blank whole expression as 0', () => {
    expect(resolveExpression('B5', mk('', ''))).toBe('0');
  });

  it('returns null for out-of-grid references', () => {
    expect(resolveExpression('Z99', mk('1', '2'))).toBeNull();
  });
});

describe('renderSpreadsheet', () => {
  it('renders results and marks error cells', () => {
    const html = renderSpreadsheet(
      'a,1,0,"=1/0"\nb,100.123,50.456,"=ROUND(B2-C2,2)"',
      papaParse,
      Parser,
    );
    expect(html).toContain('#DIV/0!');
    expect(html).toContain('ss-error');
    expect(html).toContain('49.67');
  });
});
