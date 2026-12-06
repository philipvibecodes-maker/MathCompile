import { expect, it } from 'vitest';
import { compileCellForCalc } from './codegen';
import { parseCellLatex } from './ir';

it.each([
  [String.raw`\text{dsolve}y_{x}=0`, 'diff(y(x), x)'],
  [String.raw`\text{dsolve}y_{xx}=0`, 'diff(y(x), x, x)'],
  [String.raw`\text{dsolve}y_{xxx}=0`, 'diff(y(x), x, x, x)'],
  [String.raw`\text{dsolve}y'''=0`, 'diff(y(x), x, 3)'],
  [String.raw`\text{pdesolve}u_{xyt}=0`, 'diff(u(x, y, t), x, y, t)'],
])('emits every differentiation variable or order in %s', (latex, code) => {
  const result = compileCellForCalc({ json: parseCellLatex(latex) });
  expect(result.statements[0]?.code).toContain(code);
});
