import { expect, it } from 'vitest';
import { compileCellsForCalc } from './codegen';
import { parseCellLatex } from './ir';

it.each(['k_a', 'u_{max}', 'k_1'])('keeps the assigned coefficient %s in differential equations', (name) => {
  const assign = `${name}=2`;
  const solve = String.raw`\text{dsolve}\frac{dy}{dx}=${name}y`;
  for (const sources of [[assign, solve], [`\\displaylines{${assign}\\\\${solve}}`]]) {
    const result = compileCellsForCalc(sources.map((latex) => ({ json: parseCellLatex(latex) })));
    const code = result.cells.at(-1)?.statements.at(-1)?.code;
    expect(code).toContain('dsolve(');
    expect(code).toContain(`${name.replace(/[{}]/g, '')} * y(x)`);
    expect(code).not.toContain('), [y(x)');
  }
});
