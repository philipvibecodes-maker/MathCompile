import { expect, it } from 'vitest';
import { compileCellsForCalc, compileWorksheet } from './codegen';
import { parseCellLatex } from './ir';

const cells = (...sources: string[]) => sources.map((source) => ({ json: parseCellLatex(source) }));
const block = (...lines: string[]) => String.raw`\displaylines{${lines.join(String.raw`\\`)}}`;
const matrix = String.raw`\begin{pmatrix}2&1\\1&2\end{pmatrix}`;

it.each([
  ['[]', 'Matrix(1, 0, [])'],
  ['[1]', 'Matrix([[1]])'],
  ['[1,2]', 'Matrix([[1, 2]])'],
])('preserves the row shape of %s in calculator code', (source, expression) => {
  const result = compileCellsForCalc(cells(source));
  expect(result.cells[0].statements[0]?.code).toContain(expression);
});

it('retains row matrix, grid matrix and set kinds after tuple unpacking', () => {
  const result = compileCellsForCalc(cells(
    '(u,v)=([1,2,3],[4,5,6])', String.raw`u\bullet v`,
    `(A,B)=(${matrix},${matrix})`, String.raw`\det B`,
    String.raw`(P,Q)=(\{1,2\},\{3,4\})`, String.raw`P\bullet Q`,
  ));
  expect(result.cells[0].statements[0].code).toBe('u, v = [Matrix([[1, 2, 3]]), Matrix([[4, 5, 6]])]');
  expect(result.cells[1].statements[0].code).toContain('u.dot(v)');
  expect(result.cells[3].statements[0].code).toContain('Determinant(B)');
  expect(result.cells[5].statements[0].code).toContain('P * Q');
});

it.each(['inverse', 'transpose', 'rref', 'adjugate'])('retains matrix-valued %s results', (word) => {
  for (const value of ['A', matrix]) {
    const result = compileCellsForCalc(cells(`A=${matrix}`, String.raw`B=\mathrm{${word}}(${value})`, String.raw`\det B`));
    expect(result.cells[1].statements.at(-1)?.code).toMatch(/^B = /);
    expect(result.cells[2].statements[0]?.code).toContain('Determinant(B)');
  }
});

it.each([
  [String.raw`\int I_2 dx`, 'MatrixSymbol("C", 2, 2)'],
  [String.raw`\int(\nabla x)dx`, '.shape)'],
  [String.raw`\int I_2 dx\,dy`, 'MatrixSymbol("C", 2, 2)'],
])('uses a matrix integration constant for %s', (source, code) => {
  const result = compileCellsForCalc(cells(source));
  expect(result.cells[0].statements[0]?.code).toContain(code);
});

it('lets an explicit scalar binding override the identity shorthand', () => {
  const result = compileCellsForCalc(cells('I_2=2', String.raw`\int I_2 dx`));
  expect(result.cells[1].statements[0]?.code).toContain(' + Symbol("C")');
});

it.each([
  ['u+v', 'u + v'],
  ['u-v', 'u - v'],
  ['-u', '-u'],
  ['[1,2,3]+[4,5,6]', 'Matrix([[1, 2, 3]]) + Matrix([[4, 5, 6]])'],
  [String.raw`(u+v)\bullet[1,1,1]`, '(u + v).dot(Matrix([[1, 1, 1]]))'],
])('lowers %s as vector arithmetic', (source, code) => {
  const result = compileCellsForCalc(cells('u=[1,2,3]', 'v=[4,5,6]', source));
  expect(result.cells[2].statements[0]?.code).toContain(code);
});

it('uses row matrices for norm and keeps abstract norms and traces symbolic', () => {
  const result = compileCellsForCalc(cells(
    String.raw`let A\in\mathbb{R}^{2\times2}`, String.raw`\left\|A\right\|`,
    String.raw`\mathrm{tr}(A)`, String.raw`\left\|[1,2,3]\right\|`,
    String.raw`\text{def} f(t)=[t,t^2,t^3]`, String.raw`\left\|f(2)\right\|`,
  ));
  expect(result.cells[1].statements[0]?.code).toContain('sqrt(Trace(Adjoint(A) * A))');
  expect(result.cells[2].statements[0]?.code).toContain('Trace(A)');
  expect(result.cells[3].statements[0]?.code).toContain('(Matrix([[1, 2, 3]])).norm()');
  expect(result.cells[4].statements[0]?.code).toContain('return Matrix([[t, t**2, t**3]])');
  expect(result.cells[5].statements[0]?.code).toContain('(f(2)).norm()');
});

it('uses let to declare a matrix shape before evaluating the norm in the same cell', () => {
  const space = String.raw`A\in\mathbb{R}^{2\times2}`;
  const norm = String.raw`\left\|A\right\|`;
  const query = compileCellsForCalc(cells(block(space, norm))).cells[0];
  expect(query.issues[0]?.message).toContain('MatrixSpace stub');

  const declaration = compileCellsForCalc(cells(block(`let ${space}`, norm))).cells[0];
  expect(declaration.issues).toEqual([]);
  expect(declaration.defs).toContain('A = MatrixSymbol("A", 2, 2)');
  expect(declaration.statements).toEqual([
    { code: '', silent: true, declaration: true },
    { code: '_mc_display_value = clean_and_simplify(sqrt(Trace(Adjoint(A) * A)))', equalsResult: true },
  ]);
});

it.each([
  [String.raw`\begin{pmatrix}x^2\\y^2\end{pmatrix}`, String.raw`\nabla\cdot F`, '_mc_divergence'],
  [String.raw`\begin{pmatrix}x^2&y^2\end{pmatrix}`, String.raw`\nabla\cdot F`, '_mc_divergence'],
  [String.raw`\begin{pmatrix}y&z&x\end{pmatrix}`, String.raw`\nabla\times F`, '_mc_curl'],
  [matrix, String.raw`\nabla\times F`, '_mc_curl'],
])('validates the shape of the bound field %s in the runtime', (field, expr, helper) => {
  const result = compileCellsForCalc(cells(`F=${field}`, expr));
  expect(result.cells[1].defs.join('\n')).toContain(`def ${helper}(field, coordinates):`);
  expect(result.cells[1].statements[0]?.code).toContain(`${helper}(F,`);
});

it('rejects a non-vector literal field', () => {
  const result = compileCellsForCalc(cells(String.raw`\nabla\times ${matrix}`));
  expect(result.cells[0].statements.some(({ error }) => error?.includes('3-vector field'))).toBe(true);
});

it.each([
  [block('a=2', String.raw`\text{plot} ax`), 'plot(a * x, (x, -10, 10))'],
  [block(String.raw`v=\begin{pmatrix}\cos t\\\sin t\end{pmatrix}`, String.raw`\text{plot} v`), 'plot_parametric(v[0], v[1], (t, -10, 10))'],
  [block(String.raw`\text{def} f(t)=\begin{pmatrix}t\\t^2\end{pmatrix}`, String.raw`\text{plot} f`), 'plot_parametric(f(t)[0], f(t)[1], (t, -10, 10))'],
])('uses plot bindings in %s', (source, expected) => {
  expect(compileWorksheet(cells(source), 'python').program).toContain(expected);
});

it.each(['A^T', 'A^{-1}', String.raw`A^\dagger`])('supports concrete-only methods after assigning %s', (value) => {
  const result = compileCellsForCalc(cells(`A=${matrix}`, `B=${value}`, String.raw`\mathrm{rank}(B)`));
  expect(result.cells[2].statements[0]?.code).toMatch(/\(B\)(?:\.as_explicit\(\))?\.rank\(\)/);
});

it('uses symbolic curl coordinates even when they are absent or bound to values', () => {
  const result = compileCellsForCalc(cells('x=2', String.raw`\nabla\times[1,2,3]`));
  const code = result.cells[1].statements[0]?.code;
  for (const name of ['x', 'y', 'z']) expect(code).toContain(`Symbol("${name}")`);
});
