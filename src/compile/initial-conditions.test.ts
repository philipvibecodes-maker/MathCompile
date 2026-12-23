import { expect, it } from 'vitest';
import { compileWorksheet } from './codegen';
import { parseCellLatex } from './ir';

it.each([
  ['y(0)=1,y(0)=2', '(y(0), 1), (y(0), 2)'],
  ['y(0)=2,y(0)=1', '(y(0), 2), (y(0), 1)'],
  ['y(0)=1,y(1-1)=1', '(y(0), 1), (y(1 - 1), 1)'],
  ['y(0)=1,y(1)=2', '(y(0), 1), (y(1), 2)'],
])('preserves every initial condition in %s up to the runtime check', (ics, entries) => {
  const json = parseCellLatex(String.raw`\text{dsolve}\frac{dy}{dx}=y,${ics}`);
  const result = compileWorksheet([{ json }], 'python');
  expect(result.program).toContain(`ics=_mc_initial_conditions([${entries}])`);
  expect(result.program).toContain('raise ValueError("incompatible initial conditions")');
});
