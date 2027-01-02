import { describe, expect, it } from 'vitest';
import { parseCellLatex } from './ir';
import { compileCellsForCalc, compileWorksheet } from './codegen';

const code = (latex: string) => compileCellsForCalc([{ json: parseCellLatex(latex) }])
  .cells[0].statements[0].code;

describe('set plots', () => {
  it('treats pairs inside a plotted finite set as points', () => {
    expect(code(String.raw`\text{plot} \{(1,2),(3,4)\}`))
      .toBe('_mc_display_value = _mc_plot(FiniteSet((1, 2), (3, 4)))');
  });
  it('handles editor-sized braces in either pair mode', () => {
    for (const pairTuple of ['interval', 'matrix'] as const) {
      const out = compileCellsForCalc([{ json: parseCellLatex(String.raw`\text{plot} \left\{\left(x,y\right):x^2+y^2<1\right\}`) }], { pairTuple });
      expect(out.cells[0].statements[0].code).toBe('_mc_display_value = _mc_plot(ConditionSet((x, y), Lt(x**2 + y**2, 1)))');
    }
  });
  it('supports triples and vector points', () => {
    expect(code(String.raw`\text{plot} \{(1,2,3),(4,5,6)\}`))
      .toBe('_mc_display_value = _mc_plot(FiniteSet((1, 2, 3), (4, 5, 6)))');
  });
  it('emits coordinate condition sets and bounds', () => {
    expect(code(String.raw`\text{plot} \{(x,y) : x^2+y^2 < 1\} \text{ for } -2 < x < 2`))
      .toBe('_mc_display_value = _mc_plot(ConditionSet((x, y), Lt(x**2 + y**2, 1)), {"x": (-2, 2)})');
    expect(code(String.raw`\text{plot} \{(x,y,z) : x^2+y^2+z^2 = 1\}`))
      .toBe('_mc_display_value = _mc_plot(ConditionSet((x, y, z), Eq(x**2 + y**2 + z**2, 1)))');
  });
  it('joins domain constraints with the smart-mode and keyword', () => {
    const plot = String.raw`\text{plot} x^2+y^2=1 \text{for} -2<x<2`;
    expect(code(String.raw`\text{plot} x^2+y^2=1,-2<x<2,-3<y<3`)).toEqual(code(plot + String.raw`\text{ and }-3<y<3`));
    expect(code(plot + String.raw`\text{ and }-3<y<3`))
      .toContain('{"x": (-2, 2), "y": (-3, 3)}');
  });
  it('accepts implicit equations and inequalities', () => {
    expect(code(String.raw`\text{plot} x^2+y^2 = 1`))
      .toBe('_mc_display_value = _mc_plot(Eq(x**2 + y**2, 1))');
    expect(code(String.raw`\text{plot} x^2+y^2+z^2 < 1`))
      .toBe('_mc_display_value = _mc_plot(Lt(x**2 + y**2 + z**2, 1))');
    const out = compileWorksheet([{ json: parseCellLatex(String.raw`\text{plot} x^2+y^2=1`) }], 'python', { importAll: false });
    expect(out.cellLines[0]).toContain('plot_value = sp.ConditionSet((x, y), sp.Eq(x**2 + y**2, 1))');
    expect(out.cellLines[0]).toContain('plot_domain = {}');
    expect(out.cellLines[0]).toContain('    resolution=plot_resolution,');
  });
  it('passes per-axis resolution through the calculator and standalone Python exporters', () => {
    const latex = String.raw`\text{plot} x^2+y^2+z^2=1 \text{ for } -2<x<2 \text{ resolution } 65`;
    expect(code(latex)).toBe('_mc_display_value = dict(_mc_plot(Eq(x**2 + y**2 + z**2, 1), {"x": (-2, 2)}), resolution=65)');
    const out = compileWorksheet([{ json: parseCellLatex(latex) }], 'python', { importAll: false });
    expect(out.cellLines[0]).toContainEqual(expect.stringContaining('plot_resolution = 65'));
    expect(out.cellLines[0]).toContain('plot_value = sp.ConditionSet((x, y, z), sp.Eq(x**2 + y**2 + z**2, 1))');
    expect(out.cellLines[0]).toContain('plot_domain = {"x": (-2, 2)}');
    expect(out.cellLines[0]).toContain('    resolution=plot_resolution,');
  });
  it('supports resolution on a set-builder with the explicit plot shortcut space', () => {
    expect(code(String.raw`\text{plot}\ \{(x,y,z): x^2+y^2+z^2<1\}\text{resolution}\ 25`))
      .toContain('dict(_mc_plot(ConditionSet((x, y, z), Lt(x**2 + y**2 + z**2, 1))), resolution=25)');
  });
  it('reports invalid resolution instead of passing it to the plotting engine', () => {
    const json = parseCellLatex(String.raw`\text{plot} x^2+y^2+z^2=1 \text{ resolution } 30.5`);
    const out = compileWorksheet([{ json }], 'python', { importAll: false });
    expect(out.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ severity: 'error', message: expect.stringContaining('resolution must be a whole number') }),
    ]));
  });
  it('keeps coordinate binders local after a worksheet assignment', () => {
    const out = compileCellsForCalc([
      { json: parseCellLatex('x=5') },
      { json: parseCellLatex(String.raw`\text{plot} \{(x,y):x^2+y^2<1\}`) },
      { json: parseCellLatex('x+1') },
    ]);
    expect(out.cells[1].statements[0].code).toContain('_mc_bound_0_0 = Dummy("x")');
    expect(out.cells[1].statements[0].code).toContain('ConditionSet((_mc_bound_0_0, y), Lt(_mc_bound_0_0**2 + y**2, 1))');
    expect(out.cells[2].statements[0].code).toContain('x + 1');
  });
  it('exports executable set plotting code', () => {
    const out = compileWorksheet([{ json: parseCellLatex(String.raw`\text{plot} \{(1,2),(3,4)\}`) }], 'python', { importAll: false });
    expect(out.cellLines[0]).toContain('plot_value = sp.FiniteSet((1, 2), (3, 4))');
    expect(out.cellLines[0]).toContain('plot_domain = {}');
    expect(out.cellLines[0]).toContain('fig.show()');
    expect(out.issues.filter(i => i.severity === 'error')).toEqual([]);
  });
});
