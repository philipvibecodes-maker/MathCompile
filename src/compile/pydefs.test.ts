import { describe, expect, it } from 'vitest';
import { collectPyFns } from './pydefs';
import { parseCellLatex, type MathJson } from './ir';
import { compileCellsForCalc, compileWorksheet } from './codegen';

// Python cells store their source as a bare PythonSource statement.
const py = (code: string) => ({
  json: ['PythonSource', code] as MathJson,
});
const math = (latex: string) => ({ json: parseCellLatex(latex) });

describe('collectPyFns', () => {
  it('registers a top-level def under its \\mathrm name', () => {
    const r = collectPyFns([py('def relu(x):\n    return x * (x > 0)')]);
    expect(r.fns.get('relu')).toMatchObject({ ident: 'relu', cell: 0 });
  });

  it('single-letter names register only the upright form', () => {
    const r = collectPyFns([py('def f(x):\n    return x')]);
    expect(r.fns.has('f')).toBe(false);
    expect(r.fns.get('f_upright')?.ident).toBe('f');
  });

  it('picks up lambda assignments and \\python{} blocks in math cells', () => {
    // \python{} is a statement — in a multi-statement cell it nests
    // inside the Block.
    const r = collectPyFns([
      math('y = 1 \\\\ \\python{relu = lambda x: x**2}'),
    ]);
    expect(r.fns.get('relu')?.ident).toBe('relu');
  });

  it('registers # @latex aliases on comment and def lines', () => {
    const r = collectPyFns([
      py('# @latex \\mathcal{F}\ndef my_func(x):\n    return x'),
      py('def g(x):  # @latex \\tilde{g}\n    return x'),
    ]);
    expect(r.fns.get('F_calligraphic')?.ident).toBe('my_func');
    expect(r.fns.get('g_tilde')?.ident).toBe('g');
  });

  it('notes an annotation that is not a callable name', () => {
    const r = collectPyFns([py('# @latex x + 1\ndef f(x):\n    return x')]);
    expect(r.notes[0].message).toMatch(/doesn't resolve/);
  });

  it('notes when the name shadows a SymPy builtin call', () => {
    const r = collectPyFns([py('def solve(x):\n    return x')]);
    expect(r.notes.some((n) => n.message.includes('built-in'))).toBe(true);
  });

  it('notes an alias whose call form injects extra operands', () => {
    // \pm(x) parses as Measurement(0, x) — the user's parens never map
    // one-to-one onto the def's params, so every call would misfire.
    const r = collectPyFns([
      py('# @latex \\pm\ndef goo(x):\n    return x + 2'),
    ]);
    expect(r.fns.get('Measurement')?.ident).toBe('goo');
    expect(
      r.notes.some((n) =>
        n.message.includes('expands to Measurement(0, x)'),
      ),
    ).toBe(true);
  });

  it('accepts a multi-param def called through a clean \\mathrm name', () => {
    const r = collectPyFns([py('def f(a, b):\n    return a')]);
    expect(r.notes).toEqual([]);
    // …and the Tuple splat calls it with both args.
    const out = compileCellsForCalc(
      [py('def f(a, b):\n    return a'), math('\\mathrm{f}(a,b)')],
      { importAll: false },
    );
    expect(out.cells[1].statements[0].code).toBe(
      '_mc_display_value = clean_and_simplify(f(a, b))',
    );
  });
});

describe('python-def calls in math cells', () => {
  it('compileWorksheet calls the python def and inlines its source', () => {
    const out = compileWorksheet(
      [
        py('def relu(x):\n    return x ** 2'),
        math('\\mathrm{relu}(x)'),
      ],
      'python',
      { importAll: false },
    );
    // The calling cell's standalone script carries the def it calls.
    expect(out.cellLines[1]).toEqual([
      'import sympy as sp',
      'def relu(x):\n    return x ** 2',
      'x = sp.Symbol("x")',
      'relu(x)',
    ]);
    expect(out.cellIssues[1]).toEqual([]);
  });

  it('a python cell above makes later calculator cells see the def', () => {
    const out = compileCellsForCalc(
      [py('def relu(x):\n    return x ** 2'), math('\\mathrm{relu}(3)')],
      { importAll: false },
    );
    const call = out.cells[1].statements[0];
    expect(call.code).toBe('_mc_display_value = clean_and_simplify(relu(3))');
    expect(out.cells[1].issues).toEqual([]);
  });

  it('a call above its def still emits the call plus the ordering note', () => {
    const out = compileCellsForCalc(
      // The calc prefix ends at the calling cell; the worksheetCells
      // option lets the def below still resolve.
      [math('\\mathrm{relu}(3)')],
      {
        importAll: false,
        worksheetCells: [
          math('\\mathrm{relu}(3)'),
          py('def relu(x):\n    return x'),
        ],
      },
    );
    expect(out.cells[0].statements[0].code).toBe(
      '_mc_display_value = clean_and_simplify(relu(3))',
    );
    expect(
      out.cells[0].issues.some((i) => i.message.includes('python cell 2')),
    ).toBe(true);
  });

  it('a # @latex annotation makes the latex form callable', () => {
    const out = compileCellsForCalc(
      [
        py('# @latex \\mathcal{F}\ndef my_func(x):\n    return x * 2'),
        math('\\mathcal{F}(x)'),
      ],
      { importAll: false },
    );
    expect(out.cells[1].statements[0].code).toBe(
      '_mc_display_value = clean_and_simplify(my_func(x))',
    );
  });

  it('a matrix literal argument still calls — the pmatrix absorbs the parens', () => {
    // `\mathrm{f}\left(\begin{pmatrix}…\end{pmatrix}\right)` arrives
    // Delimiter-less as InvisibleOperator(f, Matrix) — the registry
    // makes it a call, not an implicit product.
    const out = compileCellsForCalc(
      [
        py('def addonetomatrix(A):\n    return A + eye(A.shape[0])'),
        math(
          '\\mathrm{addonetomatrix}\\left(\\begin{pmatrix}1&2\\\\2&3\\end{pmatrix}\\right)',
        ),
      ],
      { importAll: false },
    );
    expect(out.cells[1].statements[0].code).toBe(
      '_mc_display_value = clean_and_simplify(addonetomatrix(sp.Matrix([[1, 2], [2, 3]])))',
    );
  });

  it('each call re-reads its own args — no stale applied form', () => {
    // A bare-name operand emitting `f(<last call's args>)` is for
    // UndefinedFunction stubs; a python def is a real callable, so the
    // second statement keeps its own matrix argument.
    const out = compileCellsForCalc(
      [
        py('def addonetomatrix(A):\n    return A + eye(A.shape[0])'),
        math(
          '\\displaylines{\\mathrm{addonetomatrix}\\left(I_{1}\\right)\\\\ \\mathrm{addonetomatrix}\\left(\\begin{pmatrix}1&2\\\\2&3\\end{pmatrix}\\right)\\\\ 2\\mathrm{addonetomatrix}}',
        ),
      ],
      { importAll: false },
    );
    expect(out.cells[1].statements.map((s) => s.code)).toEqual([
      '_mc_display_value = clean_and_simplify(addonetomatrix(sp.eye(1)))',
      '_mc_display_value = clean_and_simplify(addonetomatrix(sp.Matrix([[1, 2], [2, 3]])))',
      // …and a bare py-def operand emits the callable itself.
      '_mc_display_value = clean_and_simplify(2 * addonetomatrix)',
    ]);
  });

  it('an unregistered \\mathrm name still falls back to a Function stub', () => {
    const out = compileCellsForCalc([math('\\mathrm{relu}(x)')], {
      importAll: false,
    });
    expect(out.cells[0].defs).toEqual([
      'x = sp.Symbol("x")',
      'relu = sp.Function("relu")',
    ]);
    expect(
      out.cells[0].issues.some((i) => i.message.includes('unknown head')),
    ).toBe(true);
  });

  it('ignores nested, conditional, and string-contained fake globals', () => {
    for (const code of [
      'if False:\n    def ghost(x): return x+1',
      'def outer():\n    def ghost(x): return x+1\n    return ghost',
      'text = """\ndef ghost(x): return x+1\n"""',
    ]) {
      const out = compileCellsForCalc([
        py(code),
        math('\\mathrm{ghost}(2)'),
      ], { importAll: false });
      expect(out.cells[1].defs).toEqual([
        'if "ghost" in globals(): raise NameError("math binding is immutable: ghost")',
        'ghost = sp.Function("ghost")',
      ]);
    }
  });

  it('recognizes top-level Unicode and continued function definitions', () => {
    const out = compileCellsForCalc([
      py('def α(x): return x+1\n\ndef \\\ncontinued(x): return x+2'),
      math('\\mathrm{α}(2)+\\mathrm{continued}(2)'),
    ], { importAll: false });
    expect(out.cells[1].statements[0].code).toContain('α(2)');
    expect(out.cells[1].statements[0].code).toContain('continued(2)');
  });
});

it('replays the Python dependencies of standalone math exports in worksheet order', () => {
  const snippets = [
    'import math as m\noffset = 1',
    'def helper(x): return m.floor(x) + offset',
    'def outer(x): return 2 * inner(x)',
    'def inner(x): return helper(x)',
  ];
  const output = compileWorksheet(
    [...snippets.map(py), math('\\mathrm{outer}(3)'), py('raise RuntimeError("later")')],
    'python',
  );
  expect(output.cellLines[4]).toEqual(['from sympy import *', ...snippets, 'outer(3)']);
  for (const snippet of snippets)
    expect(output.program.split(snippet)).toHaveLength(2);
});

it('keeps a same-cell Python definition in place while supplying its earlier dependencies', () => {
  const helper = 'def helper(x): return x + 1';
  const local = 'def outer(x): return 2 * helper(x)';
  const output = compileWorksheet(
    [py(helper), math(`\\python{${local}} \\\\ \\mathrm{outer}(3)`)],
    'python',
  );
  expect(output.cellLines[1]).toEqual(['from sympy import *', helper, local, 'outer(3)']);
});
