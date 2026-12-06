import { expect, it } from 'vitest';
import { compileCellForCalc } from './codegen';
import { parseCellLatex } from './ir';

it.each([
  ['1-(2+2)', -3],
  ['1-(2-2)', 1],
  ['1-(2-(3+4))', 6],
  ['-(1+2)+3', 0],
  ['-(1-(2+3))+4', 8],
  ['(1+2)-(3+4)-(5-6)', -3],
  ['(1+2)(3-(4+5))', -18],
  ['2-(3(4-(5+6))+7)', 16],
  ['(2-(3+4))^2', 25],
  ['3-(2-(4-5)^2)^3', 2],
  ['1-(2-(3-(4-(5-(6+7)))))', -10],
  ['(2+(3-(4+(5-6))))(7-(8-(9+1)))', 18],
  [String.raw`\overset{2}{1+2}`, 9],
  [String.raw`\overset{2}{\overset{2}{1+1}+1}`, 25],
] as const)('preserves arithmetic operand boundaries in %s', (latex, expected) => {
  const result = compileCellForCalc({ json: parseCellLatex(latex) });
  const code = result.statements[0].code.match(/clean_and_simplify\((.*)\)$/)?.[1];
  // These fixtures use integer arithmetic whose operators agree in Python and JS.
  expect(code).toMatch(/^[\d+*()\s-]+$/);
  expect(Function(`return (${code})`)()).toBe(expected);
});
