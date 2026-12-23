import { expect, it } from 'vitest';
import { compileCellForCalc } from './codegen';
import { normalizeIR, parseCellLatex } from './ir';

it.each([
  [String.raw`\text{dsolve}\D_x y=0`, 'diff(y(x), x)'],
  [String.raw`\text{dsolve}\D_{xx} y=0`, 'diff(y(x), x, x)'],
  [String.raw`\text{dsolve}\D_{xxx} y=0`, 'diff(y(x), x, x, x)'],
  [String.raw`\text{dsolve}y'''=0`, 'diff(y(x), x, 3)'],
  [String.raw`\text{pdesolve}\D_{xyt} u=0`, 'diff(u(x, y, t), x, y, t)'],
  [String.raw`\D_{xyx} f`, 'diff(f(x, y), x, y, x)'],
  [String.raw`\D_{xy}(x^2y)`, 'diff(x**2 * y, x, y)'],
])('emits every differentiation variable or order in %s', (latex, code) => {
  const result = compileCellForCalc({ json: parseCellLatex(latex) });
  expect(result.statements[0]?.code).toContain(code);
});

it.each(['', String.raw`\text{dsolve}`, String.raw`\text{pdesolve}`])(
  'uses the worksheet shorthand setting with prefix %s',
  (prefix) => {
    const json = parseCellLatex(`${prefix}y_{xxx}=0`);
    const off = normalizeIR(json);
    expect(JSON.stringify(off.ir)).toContain('"y_xxx"');
    expect(JSON.stringify(off.ir)).not.toContain('"D"');
    const on = normalizeIR(json, undefined, { subscriptDerivatives: true });
    expect(JSON.stringify(on.ir)).toContain('["Equal",["D","y","x","x","x"],0]');
    expect(on.issues).toContainEqual(expect.objectContaining({
      severity: 'note',
      message: expect.stringContaining('y_xxx is a partial derivative'),
    }));
  },
);
