import { describe, expect, it } from 'vitest';
import { compileCellsForCalc, compileWorksheet } from './codegen';
import { parseCellLatex, type MathJson } from './ir';
import { Scope } from './codegen/scope';
import { pyIdent, pythonName } from './codegen/identifiers';

const inputs = (sources: string[]) => sources.map((latex) => ({ json: parseCellLatex(latex) }));
const scope = () => new Scope(false, new Set(), new Set(), new Set(), [], [], 0);

describe('immutable math bindings', () => {
  const immutable = (name: string) =>
    `${JSON.stringify(name)} is already defined — math bindings are immutable`;

  for (const importAll of [true, false]) {
    it(`rejects reassignment in one cell (importAll=${importAll})`, () => {
      const calc = compileCellsForCalc(inputs(['\\displaylines{a=2\\\\ a=3\\\\ a}']), { importAll });
      expect(calc.cells[0].statements[1]).toMatchObject({
        code: '', error: immutable('a'), line: 1,
      });
      expect(calc.cells[0].statements.at(-1)!.code).toContain('clean_and_simplify(a)');
      const python = compileWorksheet(inputs(['\\displaylines{a=2\\\\ a=3}']), 'python', { importAll });
      expect(python.ok).toBe(false);
      expect(python.cellIssues[0]).toContainEqual({ severity: 'error', message: immutable('a') });
    });

    it(`rejects reassignment across calculator cells (importAll=${importAll})`, () => {
      const calc = compileCellsForCalc(inputs(['a=2', 'a=3', 'a+1']), { importAll });
      expect(calc.cells[1].statements[0]).toMatchObject({ code: '', error: immutable('a') });
      expect(calc.cells[2].statements[0].code).toContain('a + 1');
      expect(compileCellsForCalc(inputs(['a=2', 'a=3', 'a+1']), { importAll })).toEqual(calc);
    });

    it(`rejects binding a previously referenced name (importAll=${importAll})`, () => {
      const calc = compileCellsForCalc(inputs([
        'A+1', 'A=\\begin{pmatrix}2&1\\\\1&2\\end{pmatrix}', '\\det A',
      ]), { importAll });
      expect(calc.cells[1].statements[0]).toMatchObject({ code: '', error: immutable('A') });
      expect(calc.cells[2].statements[0].error).toContain('matrix');
    });
  }

  it('rejects self-referential first assignment but permits bound parameters', () => {
    const calc = compileCellsForCalc(inputs(['a=a+1', '\\text{def} f(a)=a+1']));
    expect(calc.cells[0].statements[0]).toMatchObject({ code: '', error: immutable('a') });
    expect(calc.cells[1].issues).toEqual([]);
  });

  it('rejects repeated tuple members, overlapping tuple targets, and repeated defs', () => {
    const calc = compileCellsForCalc([
      { json: ['Assign', ['List', 'a', 'a'], ['List', 1, 2]] },
      { json: ['Assign', ['List', 'b', 'c'], ['List', 3, 4]] },
      { json: ['Assign', ['List', 'c', 'd'], ['List', 5, 6]] },
      ...inputs(['\\text{def} f(x)=x', '\\text{def} f(x)=x+1']),
    ]);
    expect(calc.cells[0].statements[0].error).toBe(immutable('a'));
    expect(calc.cells[2].statements[0].error).toBe(immutable('c'));
    expect(calc.cells[4].statements[0].error).toBe(immutable('f'));
  });

  it('does not count failed assignments as successful definitions', () => {
    const calc = compileCellsForCalc([
      { json: ['Assign', 'a', ['Error', "'invalid'"]] },
      ...inputs(['a=2']),
    ]);
    expect(calc.cells[1].issues).toEqual([]);
  });

  it('does not count references from failed statements or bound parameters', () => {
    const calc = compileCellsForCalc([
      { json: ['Add', 'a', ['Error', "'invalid'"]] },
      ...inputs(['a=2', '\\text{def} f(b)=b+1', 'b=3']),
    ]);
    expect(calc.cells.slice(1).flatMap((c) => c.issues)).toEqual([]);
  });

  it('drops warnings when the replacing definition is removed or renamed', () => {
    for (const sources of [['a=2', 'b=3'], ['a=2']]) {
      expect(compileCellsForCalc(inputs(sources)).cells.flatMap((c) => c.issues)).toEqual([]);
      expect(compileWorksheet(inputs(sources), 'python').issues).toEqual([]);
    }
  });

  it('defers Python-cell bindings to the one live calculator namespace', () => {
    const out = compileCellsForCalc([
      { json: ['PythonSource', 'a = 2\nA = __import__("sympy").eye(2)\ni = 3\ne = 4\nb = 6'] },
      ...inputs(['a+1', '\\det A', 'i+e', 'b=5']),
    ]);
    expect(out.cells[1].defs).toEqual([
      'if "a" in globals(): raise NameError("math binding is immutable: a")',
      'a = Symbol("a")',
    ]);
    expect(out.cells[2].defs[0]).toBe(
      'if "A" in globals(): raise NameError("math binding is immutable: A")',
    );
    expect(out.cells[2].defs[1]).toContain('A = MatrixSymbol("A"');
    expect(out.cells[3].statements[0].code).toContain(
      'globals().get("i", I) + globals().get("e", E)',
    );
    expect(out.cells[4].statements[0].code).toContain(
      'if "b" in globals(): raise NameError("math binding is immutable: b")',
    );
  });

  it('checks declarations when the full worksheet has a blank Python cell', () => {
    const cells = inputs(['x+1']);
    const out = compileCellsForCalc(cells, { worksheetCells: [...cells, { kind: 'python' }] });
    expect(out.cells[0].defs).toEqual([
      'if "x" in globals(): raise NameError("math binding is immutable: x")',
      'x = Symbol("x")',
    ]);
  });

  it('does not commit metadata from a fresh failed function definition', () => {
    const out = compileCellsForCalc([
      { json: ['Def', 'f', ['List', 'x', 'y'], ['Error', "'invalid'"]] },
      ...inputs(['\\text{def} f(x)=x^2', 'f(3)']),
    ]);
    expect(out.cells[1].issues).toEqual([]);
    expect(out.cells[1].statements[0].code).toContain('def f(x):');
    expect(out.cells[2].statements[0].code).toContain('f(3)');
  });
});

describe('readable Python identifiers', () => {
  it.each([
    ['x_{-}', 'x_minus_'], ['x_{+}', 'x_plus_'],
    ['a_{n+1}', 'a_n_plus_1_'], ['a_{n-1}', 'a_n_minus_1_'],
    ['x_{i,j}', 'x_i_comma_j_'], ['x_{a/b}', 'x_a_over_b_'],
    ['x_{a*b}', 'x_a_times_b_'], ['x_{a^2}', 'x_a_pow_2_'],
    ['x_{−}', 'x_minus_'], ['x_{±}', 'x_plusminus_'],
    ['x_{?}', 'x_question_'], ['x_{🙂}', 'x_u1f642_'],
    ["x'", 'x_prime_'], ["x''", 'x_prime_prime_'],
    ['2x', '_2x_'], ['class', 'class_'], ['x_1', 'x_1'],
    ['x_bold', 'mathbf_x_'], ['x_plus', 'x_plus'], ['x_plus_', 'x_plus_'],
  ])('spells %s as %s', (raw, expected) => {
    expect(pyIdent(raw)).toBe(expected);
    expect(expected).toMatch(/^[A-Za-z_]\w*$/);
  });

  it('still disambiguates a literal name and a spelled-out symbol', () => {
    const s = scope();
    expect(s.ident('x_plus_')).toBe('x_plus_');
    expect(s.ident('x_{+}')).toBe('x_plus_2_');
    expect(s.ident('x_{+}')).toBe('x_plus_2_');
    expect(s.ident('x_plus_2_')).toBe('x_plus_2_2_');
  });
});

describe('CG-02 protected generated names', () => {
  it('reserves user names without changing builtin target spellings', () => {
    for (const name of ['S', 'Q', 'I', 'E', 'N', 'Symbol', 'Function', 'sqrt',
      'clean_and_simplify', '_mc_plot', 'isinstance', 'list', 'Tuple']) {
      expect(pyIdent(name)).toBe(`${name}_`);
      expect(pythonName(name)).toBe(name);
    }
  });

  it('disambiguates reserved-name mangling and existing suffixes', () => {
    const s = scope();
    expect(s.ident('S')).toBe('S_');
    expect(s.ident('S_')).toBe('S_2_');
    expect(s.ident('S_2_')).toBe('S_2_2_');
    expect(s.ident('S')).toBe('S_');
  });

  it('keeps underscore-containing helper names separate from runtime calls', () => {
    // Raw IR isolates identifier policy from editor underscore parsing.
    const out = compileCellsForCalc([
      { json: ['Assign', 'clean_and_simplify', 9] },
      { json: ['Add', 'clean_and_simplify', 4] },
    ]);
    expect(out.cells[0].statements[0].code).toContain('clean_and_simplify_ = Integer(9)\n');
    expect(out.cells[1].statements[0].code).toBe('_mc_display_value = clean_and_simplify(clean_and_simplify_ + 4)');
  });
});

for (const importAll of [true, false]) {
  const sp = importAll ? '' : 'sp.';
  const calc = (sources: string[]) => compileCellsForCalc(inputs(sources), { importAll });
  describe(`CG-02/16/21 bindings (importAll=${importAll})`, () => {
    it('separates user constants from SymPy constants and membership machinery', () => {
      const out = calc(['S=2', 'x\\in\\mathbb{R}', 'I=2', 'i^2', 'E=2', 'e^2', 'Q=2', 'p\\in\\mathbb{P}']);
      expect(out.cells[0].statements[0].code).toContain(`S_ = ${sp}Integer(2)\n`);
      expect(out.cells[1].statements[0].code).toContain(`${sp}S.Reals`);
      expect(out.cells[3].statements[0].code).toContain(`${sp}I**2`);
      expect(out.cells[5].statements[0].code).toContain(`${sp}E**2`);
      expect(out.cells[7].statements[0].code).toContain(`${sp}Q.prime`);
    });

    it('retains distinct allocations across cells and rejects late assignment', () => {
      const cells = [...inputs(['x_{-}+x_{+}', 'x_{-}-x_{+}']),
        { json: ['Assign', 'x_{+}', 7] as MathJson }, ...inputs(['x_{-}-x_{+}'])];
      const out = compileCellsForCalc(cells, { importAll });
      expect(out.cells[0].defs).toEqual([
        `x_minus_ = ${sp}Symbol("x_{-}")`,
        `x_plus_ = ${sp}Symbol("x_{+}")`,
      ]);
      expect(out.cells[1].statements[0].code).toBe('_mc_display_value = clean_and_simplify(x_minus_ - x_plus_)');
      expect(out.cells[2].statements[0].error).toContain('immutable');
      expect(out.cells[3].statements[0].code).toBe('_mc_display_value = clean_and_simplify(x_minus_ - x_plus_)');
      expect(compileCellsForCalc(cells, { importAll })).toEqual(out);
    });

    it('keeps standalone cell allocations independent', () => {
      const out = compileWorksheet([
        { json: ['Add', 'x_{+}', 'x_plus_'] },
        { json: ['Add', 'x_plus_', 'x_{+}'] },
      ], 'python', { importAll });
      expect(out.cellLines[0]).toContain(`x_plus_ = ${sp}Symbol("x_{+}")`);
      expect(out.cellLines[1]).toContain(`x_plus_2_ = ${sp}Symbol("x_{+}")`);
    });

    it('uses allocated function and matrix names across cells', () => {
      const cells: { json: MathJson }[] = [
        { json: ['Block', ['Declare', 'f_{-}', ['List', 'x']], ['Declare', 'f_{+}', ['List', 'x']]] },
        { json: ['Apply', 'f_{+}', 2] },
        { json: ['Block', ['Assign', 'A_{-}', ['Matrix', ['List', ['List', 1]]]], ['Assign', 'A_{+}', ['Matrix', ['List', ['List', 2]]]]] },
        { json: ['Determinant', 'A_{+}'] },
      ];
      const out = compileCellsForCalc(cells, { importAll });
      expect(out.cells[1].statements[0].code).toContain('f_plus_(2)');
      expect(out.cells[3].statements[0].code).toContain('A_plus_');
      expect(out.cells.flatMap((c) => c.issues)).toEqual([]);
    });

    it('does not let historical symbol references become assignments', () => {
      for (const sources of [
        ['A+1', 'A=\\begin{pmatrix}2&1\\\\1&2\\end{pmatrix}', '\\det A'],
        ['\\displaylines{A+1\\\\ A=\\begin{pmatrix}2&1\\\\1&2\\end{pmatrix}\\\\ \\det A}'],
      ]) {
        const out = calc(sources);
        expect(out.cells.flatMap((c) => c.statements).some((s) =>
          s.error?.includes('"A" is already defined'),
        )).toBe(true);
        expect(out.cells.at(-1)!.statements.at(-1)!.error).toContain('matrix');
      }
    });

    it('keeps the original function kind when redefinition is rejected', () => {
      const out = calc(['\\text{def} f(x)=(x,x^2,x^3)', '\\text{def} f(x)=x^2', '|f(2)|']);
      expect(out.cells[1].statements[0].error).toContain('immutable');
      expect(out.cells[2].statements[0].code).toContain('(f(2)).norm()');
      const reverse = calc(['\\text{def} f(x)=x^2', '\\text{def} f(x)=(x,x^2,x^3)', '|f(2)|']);
      expect(reverse.cells[1].statements[0].error).toContain('immutable');
      expect(reverse.cells[2].statements[0].code).toContain(`${sp}Abs(f(2))`);
    });

    it('keeps lambda bindings differentiable as callable values', () => {
      const out = calc(['f=x\\mapsto x^2', '\\frac{df}{dx}']);
      expect(out.cells[1].issues.filter((i) => i.severity === 'error')).toEqual([]);
      expect(out.cells[1].statements[0].code).toContain(`${sp}diff(`);
    });

    it('keeps the first classification when later assignments are rejected', () => {
      const out = calc(['\\displaylines{A=2\\\\ |A|\\\\ A=\\begin{pmatrix}2&1\\\\1&2\\end{pmatrix}\\\\ |A|\\\\ A=3\\\\ |A|}']);
      expect(out.cells[0].statements[1].code).toContain(`${sp}Abs(A)`);
      expect(out.cells[0].statements[2].error).toContain('immutable');
      expect(out.cells[0].statements[3].code).toContain(`${sp}Abs(A)`);
      expect(out.cells[0].statements[4].error).toContain('immutable');
      expect(out.cells[0].statements[5].code).toContain(`${sp}Abs(A)`);
    });

    it('emits distinct parameter spellings consistently in signatures and bodies', () => {
      const out = compileCellsForCalc([{ json: ['Def', 'f', ['List', 'x_{-}', 'x_{+}'], ['Add', 'x_{-}', ['Negate', 'x_{+}']]] }], { importAll });
      expect(out.cells[0].statements[0].code).toContain('def f(x_minus_, x_plus_):\n    return x_minus_ - x_plus_\n');
      expect(out.cells[0].statements[0].code).toContain(
        `${sp}Function("f")(${sp}Symbol("x_{-}"), ${sp}Symbol("x_{+}"))`,
      );
    });

    it('retains undefined callables and rejects a later scalar replacement', () => {
      const out = calc(['\\operatorname{foo}(x)', '\\operatorname{foo}(2)']);
      expect(out.cells[1].statements[0].code).toBe('_mc_display_value = clean_and_simplify(foo(2))');
      expect(out.cells[1].issues).toEqual(expect.not.arrayContaining([expect.objectContaining({ severity: 'error' })]));
      const scalar = calc(['\\operatorname{foo}(x)', '\\operatorname{foo}=2', '\\operatorname{foo}(2)']);
      expect(scalar.cells[1].statements[0].error).toContain('immutable');
      expect(scalar.cells[2].statements[0].code).toContain('foo(2)');
    });
  });
}

describe('CG-16 parameter and binding lifetimes', () => {
  it('preserves readable parameter names locally and restores outer allocations', () => {
    const s = scope();
    s.ident('x_{+}');
    const outer = s.ident('x_{-}');
    expect(s.withParameters(['x_{-}', 'x_{+}'], () => [s.ident('x_{-}'), s.ident('x_{+}')]))
      .toEqual(['x_minus_', 'x_plus_']);
    expect(s.ident('x_{-}')).toBe(outer);
    expect(() => s.withParameters(['x_{-}'], () => { throw new Error('test'); })).toThrow('test');
    expect(s.ident('x_{-}')).toBe(outer);
  });

  it('reserves Python registry identifiers without rewriting their source', () => {
    const out = compileCellsForCalc([
      { json: ['PythonSource', 'def x_plus_(t):\n    return t+1'] },
      { json: ['Add', 'x_{-}', 'x_{+}'] },
    ]);
    expect(out.cells[0].statements[0].code).toContain('def x_plus_(t):');
    expect(out.cells[1].defs).toContain(
      'x_plus_2_ = Symbol("x_{+}")',
    );
  });

  it('does not capture a different global name with a local parameter', () => {
    const s = scope();
    expect(s.ident('x_minus_')).toBe('x_minus_');
    s.withParameters(['x_{-}'], () => {
      expect(s.ident('x_{-}')).toBe('x_minus_2_');
      expect(s.ident('x_minus_')).toBe('x_minus_');
      expect(s.ident('x_minus_2_')).toBe('x_minus_2_2_');
    });
  });
});
