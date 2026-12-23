import { expect, it } from 'vitest';
import { compileCellsForCalc, compileWorksheet } from './codegen';
import { normalizeIR, parseCellLatex } from './ir';

it.each([
  [String.raw`h=(x\mapsto x^2)`],
  [String.raw`\displaylines{\text{def} f(x)=x+1\\\text{def} g(x)=2x\\h=f\circ g}`],
])('calls the assigned callable in %s in the same cell and the next', (setup) => {
  const merged = setup.startsWith('\\displaylines')
    ? `${setup.slice(0, -1)}\\\\h(3)}` : `\\displaylines{${setup}\\\\h(3)}`;
  for (const cells of [[setup, 'h(3)'], [merged]]) {
    const result = compileCellsForCalc(cells.map((latex) => ({ json: parseCellLatex(latex) })));
    expect(result.cells.at(-1)?.statements.at(-1)?.code).toContain('h(3)');
  }
});

it.each([
  ['def ready(): return 7', String.raw`\mathrm{ready}()`, 'ready'],
  ['def f(): return 7', String.raw`\mathrm{f}()`, 'f'],
  ['def default(a=7): return a', String.raw`\mathrm{default}()`, 'default'],
  ['# @latex \\mathcal{F}\ndef get_value(): return 7', String.raw`\mathcal{F}()`, 'get_value'],
])('emits zero-argument calls to %s', (source, latex, name) => {
  const result = compileCellsForCalc([
    { json: ['PythonSource', source], kind: 'python' },
    { json: parseCellLatex(latex) },
  ]);
  expect(result.cells[1].statements[0]?.code).toContain(`${name}()`);
});

it('preserves an empty matrix row and a zero-argument word call', () => {
  expect(normalizeIR(parseCellLatex('[]')).ir).toEqual(['Matrix', ['List', ['List']]]);
  expect(normalizeIR(parseCellLatex(String.raw`\mathrm{foo}()`)).ir).toEqual(['call', 'foo']);
});

it.each([
  [String.raw`t\mapsto\begin{pmatrix}\cos t\\\sin t\end{pmatrix}`, 'plot_parametric(cos(t), sin(t), (t, -10, 10))'],
  [String.raw`(v,u)\mapsto u^2`, 'plot3d(u**2, (v, -3, 3), (u, -3, 3))'],
])('exports an inline lambda plot using its explicit signature %s', (expr, plot) => {
  const result = compileWorksheet([{ json: parseCellLatex(String.raw`\text{plot} (${expr})`) }], 'python');
  expect(result.program).toContain(plot);
});
