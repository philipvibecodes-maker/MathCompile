import { expect, it } from 'vitest';
import { compileCellForCalc } from './codegen';
import { parseCellLatex } from './ir';

it.each([
  ['x=x', '_mc_solve(Eq(x, x), x, infer=True)'],
  ['x^2=x^2,x', '_mc_solve(Eq(x**2, x**2), x)'],
  ['0=0,x', '_mc_solve(Eq(0, 0), x)'],
  ['x=x+1,x', '_mc_solve(Eq(x, x + 1), x)'],
  [String.raw`x=x\text{ for }x\in\mathbb{R}`, 'solveset(Eq(x, x), x, domain=S.Reals)'],
])('passes the equation and domain information to the solver for %s', (equation, code) => {
  const result = compileCellForCalc({ json: parseCellLatex(String.raw`\text{solve} ${equation}`) });
  expect(result.statements[0]?.code).toContain(code);
});
