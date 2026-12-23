import { expect, it } from 'vitest';
import { normalizeIR, parseCellLatex } from './ir';

const ir = (latex: string) => normalizeIR(parseCellLatex(latex)).ir;

it.each(['A', 'F', 'g'])('normalizes the explicit definition of %s', (name) => {
  expect(ir(`\\text{def} ${name}(x)=x^2`)).toEqual(['Def', name, ['List', 'x'], ['Power', 'x', 2]]);
  expect(ir(`\\text{def} ${name}()=5`)).toEqual(['Def', name, ['List'], 5]);
});

it('accepts applied heads in ODE signatures and initial conditions', () => {
  expect(ir(String.raw`\text{dsolve}\frac{dA}{dx}=A,A(0)=1,A(x)`)).toEqual([
    'DSolve', ['Equal', ['D', 'A', 'x'], 'A'], ['List', ['DepVar', 'A', 'x']],
    ['List', ['IC', 'A', 'Nothing', 0, 1]],
  ]);
});

it.each(['a_b', 'a_{1}', 'a_{max}', 'a_{n+1}', 'x_{-}', 'x_{+}'])(
  'uses one name for assignment and reference of %s', (name) => {
    const reference = ir(name);
    expect(ir(`${name}:=2`)).toEqual(['Assign', reference, 2]);
    expect(ir(`${name}=2`)).toEqual(['Assign', reference, 2]);
  },
);
