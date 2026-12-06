import { expect, it } from 'vitest';
import { compileCellsForCalc } from './codegen';
import { parseCellLatex } from './ir';

it.each([String.raw`\D f`, String.raw`\nabla f`])('keeps formal parameters for %s after concrete calls', (operator) => {
  const sources = [String.raw`\text{def} f(x)=x^2`, 'f(2)', 'f(3)', operator];
  const result = compileCellsForCalc(sources.map((latex) => ({ json: parseCellLatex(latex) })));
  const last = result.cells.at(-1)!;
  expect(last.issues.filter((issue) => issue.severity === 'error')).toEqual([]);
  expect(last.statements[0]?.code).toContain('f(x)');
});
