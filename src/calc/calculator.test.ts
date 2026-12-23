import { describe, expect, it } from 'vitest';
import { compileCellForCalc, compileCellsForCalc } from '../compile/codegen';
import { parseCellLatex } from '../compile/ir';
import {
  interimEvaluate,
  shownPrograms,
  type CalcRow,
} from './calculator.svelte.ts';
// Assertions below pin the `import sympy as sp` (qualified) emission —
// the helpers pass importAll:false; import-* mode has its own describe.
const calc = (latex: string) =>
  compileCellForCalc({ json: parseCellLatex(latex) }, { importAll: false });
const calcAll = (...latexs: string[]) =>
  compileCellsForCalc(
    latexs.map((latex) => ({ json: parseCellLatex(latex) })),
    { importAll: false },
  );
// The calc pipeline wraps every evaluated expression — expectations
// spell the inner emitted expression; F() applies the worker's
// clean_and_simplify wrap.
const F = (e: string) => `_mc_display_value = clean_and_simplify(${e})`;

const withDummies = (code: string, ...names: string[]) =>
  [...names.map((name) => `_${name} = sp.Dummy("${name}")`), F(code)].join('\n');

describe('compileCellForCalc (cell latex -> evaluable SymPy program)', () => {
  it('compiles an expression to a prelude + one eval statement', () => {
    const prog = calc('x+1');
    expect(prog.issues).toEqual([]);
    expect(prog.prelude).toEqual([
      'import sympy as sp',
      // The emitted program defines its own pipeline helper so the
      // shown code runs standalone.
      expect.stringContaining('def clean_and_simplify'),
      'x = sp.Symbol("x")',
    ]);
    expect(prog.statements).toEqual([{ code: F('x + 1'), equalsResult: true }]);
  });

  it.each([
    String.raw`5\%2`,
    String.raw`5\%\,2`,
    String.raw`5\%x`,
    String.raw`5\%\left(2\right)`,
  ])('requires an operator after a percent before a factor in %s', (latex) => {
    const prog = calc(latex);
    expect(prog.issues).toContainEqual({
      severity: 'error',
      message: 'Expected an operator after %. Use * to multiply, or replace % with \\mod for the remainder.',
    });
    expect(prog.statements.every(({ code }) => !code)).toBe(true);
  });

  it('accepts postfix percent, explicit multiplication, and binary mod', () => {
    expect(calc(String.raw`5\%`).statements[0].code).toBe(F('sp.Float("0.05", 15)'));
    const product = calc(String.raw`5\%\times2`);
    expect(product.issues).toEqual([]);
    expect(product.statements[0].code).toBe(F('sp.Float("0.05", 15) * 2'));
    expect(calc(String.raw`5\bmod 2`).statements[0].code).toBe(F('sp.Mod(5, 2)'));
    expect(calc(String.raw`\text{5\%2}`).issues).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ message: expect.stringContaining('Expected an operator') })]),
    );
  });

  it('emits per-statement rows for multi-line cells', () => {
    const prog = calc('1+1\\\\ 2+3');
    expect(prog.statements).toEqual([
      { code: F('1 + 1'), equalsResult: true },
      { code: F('2 + 3'), equalsResult: true },
    ]);
  });

  it('executes an assignment without capturing a result', () => {
    const prog = calc('a = 5');
    // Assignments bind a python name — no Symbol def is emitted.
    expect(prog.prelude).toEqual([
      'import sympy as sp',
      expect.stringContaining('def clean_and_simplify'),
    ]);
    expect(prog.statements).toEqual([
      { code: 'a = sp.Integer(5)', silent: true, declaration: true },
    ]);
  });

  it('defines a function without capturing a result', () => {
    const prog = calc('\\text{def} f(x) = x^2');
    expect(prog.statements).toEqual([
      {
        code: 'def f(x):\n    return x**2',
        silent: true,
        declaration: true,
      },
    ]);
  });

  it('lowers integrals/sums to sympy calls like the python target', () => {
    const prog = calc('\\int_{0}^{1}x\\,dx');
    expect(prog.statements[0].code).toBe(withDummies('sp.integrate(_x, (_x, 0, 1))', 'x'));
    expect(calc('\\sum_{i=0}^{n}\\binom{i}{n}').statements[0].code).toBe(
      withDummies('sp.summation(sp.binomial(_i, n), (_i, 0, n))', 'i'),
    );
  });

  it('passes the equation and solve variable to the calculator runtime', () => {
    // The python target keeps the bare `sp.solve(…)` line; the calc
    // statement carries the solved-for name as a second arg.
    expect(calc('\\text{solve} x^2-5x+6=0, x').statements[0].code).toBe(
      '_mc_display_value = _mc_solve(sp.Eq(x**2 - 5 * x + 6, 0), x)',
    );
    expect(
      calc('\\text{solve} x+y=3, x-y=1, x, y').statements[0].code,
    ).toBe(
      '_mc_display_value = _mc_solve([sp.Eq(x + y, 3), sp.Eq(x - y, 1)], sp.Tuple(x, y))',
    );
    expect(
      calc('\\text{solve} x^2=1 \\text{ for } x>0').statements[0].code,
    ).toBe(
      F('sp.solveset(sp.Eq(x**2, 1), x, domain=sp.Interval.open(0, sp.oo)), x'),
    );
    // No var named — the lone free symbol still labels the answers.
    expect(calc('\\text{solve} x^2-5x+6=0').statements[0].code).toBe(
      '_mc_display_value = _mc_solve(sp.Eq(x**2 - 5 * x + 6, 0), x, infer=True)',
    );
    // dsolve/pdesolve rows keep the plain pipeline — a `y(x) = …`
    // equation already reads as an answer.
    expect(calc('\\text{dsolve} \\frac{dy}{dx}=y').statements[0].code).toBe(
      F('sp.dsolve(sp.Eq(sp.diff(y(x), x), y(x)), y(x))'),
    );
  });

  it('gives an indefinite integral a constant of integration', () => {
    expect(calc('\\int x\\,dx').statements[0].code).toBe(
      F('sp.integrate(x, x) + sp.Symbol("C")'),
    );
  });

  it('surfaces normalization errors instead of statements', () => {
    const prog = calc('x +');
    expect(prog.issues.some((i) => i.severity === 'error')).toBe(true);
  });

  it('returns no statements for empty input', () => {
    expect(calc('').statements).toEqual([]);
    expect(calc('').prelude).toEqual([]);
  });

  it('emits two-sided limits (dir +-), keeping variable and direction', () => {
    // sp.limit's default dir='+' would silently right-hand a bare \lim.
    expect(calc('\\lim_{x\\to0}\\frac{1}{x}').statements[0].code).toBe(
      withDummies('sp.limit(sp.sympify(1) / _x, _x, 0, dir=\'+-\')', 'x'),
    );
    expect(calc('\\lim_{x\\to0^{+}}\\frac{1}{x}').statements[0].code).toBe(
      withDummies(`sp.limit(sp.sympify(1) / _x, _x, 0, dir='+')`, 'x'),
    );
    expect(calc('\\lim_{x\\to0^{-}}\\frac{1}{x}').statements[0].code).toBe(
      withDummies(`sp.limit(sp.sympify(1) / _x, _x, 0, dir='-')`, 'x'),
    );
  });

  it('lowers eval bars to .subs', () => {
    expect(calc('\\left.x^{2}\\right|_{x=3}').statements[0].code).toBe(
      F('sp.sympify(x**2).subs(x, 3)'),
    );
    expect(calc('\\left.x^{2}\\right|_{1}^{3}').statements[0].code).toBe(
      F('sp.sympify(x**2).subs(x, 3) - sp.sympify(x**2).subs(x, 1)'),
    );
  });

  it('calls unknown functions through a Function fallback, not sp.<name>', () => {
    // `f(3)` is f·3 — parens multiply. An upright word callee keeps the
    // call path: sp.foo would AttributeError — foo may not exist on sympy.
    expect(calc('f(3)').prelude).toContain('f = sp.Symbol("f")');
    expect(calc('f(3)').statements[0].code).toBe(F('f * 3'));
    expect(calc('\\operatorname{foo}(x)').prelude).toContain(
      'foo = sp.Function("foo")',
    );
    expect(calc('\\operatorname{foo}(x)').statements[0].code).toBe(F('foo(x)'));
  });

  it('maps \\sin^{-1} to asin; f^{-1} is a plain power factor', () => {
    expect(calc('\\sin^{-1}(x)').statements[0].code).toBe(F('sp.asin(x)'));
    expect(calc('f^{-1}(x)').statements[0].code).toBe(
      F('sp.Pow(f, -1) * x'),
    );
  });

  it('requires let for sign and membership assumptions', () => {
    const comparison = calc('a>0');
    expect(comparison.prelude).toContain('a = sp.Symbol("a")');
    expect(comparison.statements[0].code).toBe(F('sp.Gt(a, 0)'));
    expect(calc('x\\in\\mathbb{R}').prelude).toContain('x = sp.Symbol("x")');

    const assumption = calc('\\text{let}\\ a>0');
    expect(assumption.prelude).toContain('a = sp.Symbol("a", positive=True)');
    expect(calc('let 0\\le a').prelude).toContain('a = sp.Symbol("a", nonnegative=True)');

    const ordered = calc('\\displaylines{a>0\\\\let a>0\\\\a>0}');
    expect(ordered.prelude).toContain('a = sp.Symbol("a")');
    expect(ordered.statements[0].code).toBe(F('sp.Gt(a, 0)'));
    expect(ordered.statements[1].code).toContain('a = sp.Symbol("a", positive=True)');
    expect(ordered.statements[2].code).toBe(F('sp.Gt(a, 0)'));
  });

  it('declares and refines symbol assumptions without result expressions', () => {
    const prog = calc(String.raw`\text{let}\ m\in\mathbb{R}\\
      \text{let}\ m\ \ne0`);
    expect(prog.prelude).toContain('m = sp.Symbol("m", real=True)');
    expect(prog.statements).toEqual([
      { code: '', silent: true, declaration: true },
      { code: 'm = sp.Symbol("m", real=True, zero=False)', silent: true, declaration: true },
    ]);
  });

  it('passes the full requested Symbol assumption dictionary to SymPy', () => {
    const assumptions = {
      algebraic: true, commutative: true, complex: true, extended_negative: false,
      extended_nonnegative: true, extended_nonpositive: false, extended_nonzero: true,
      extended_positive: true, extended_real: true, finite: true, hermitian: true,
      imaginary: false, infinite: false, integer: true, irrational: false, negative: false,
      noninteger: false, nonnegative: true, nonpositive: false, nonzero: true,
      positive: true, rational: true, real: true, transcendental: false, zero: false,
    };
    const entries = Object.entries(assumptions);
    const text = entries.map(([key, value]) => value ? key : `not ${key}`).join(', ');
    const kwargs = entries.map(([key, value]) => `${key}=${value ? 'True' : 'False'}`).join(', ');
    const prog = calc(String.raw`\text{let} a\text{is ${text}}`);
    expect(prog.issues).toEqual([]);
    expect(prog.prelude).toContain(`a = sp.Symbol("a", ${kwargs})`);
  });

  it('combines named assumptions with regular let declarations', () => {
    const prog = calcAll('a', 'let a > 0', 'let a is integer, negative=False');
    expect(prog.cells[0].defs).toEqual(['a = sp.Symbol("a")']);
    expect(prog.cells[2].statements[0].code).toContain(
      'a = sp.Symbol("a", positive=True, integer=True, negative=False)',
    );
    expect(calc('let a = 0').prelude).toContain('a = sp.Symbol("a", zero=True)');
    expect(calc('let a is commutative=false').prelude).toContain(
      'a = sp.Symbol("a", commutative=False)',
    );
  });

  it('rejects unsupported or contradictory properties before changing the symbol', () => {
    const prog = calc(String.raw`\displaylines{let a is integer, not integer\\ let a is made_up\\ a+1}`);
    expect(prog.prelude).toContain('a = sp.Symbol("a")');
    expect(prog.statements[0].error).toContain('conflicting assumptions');
    expect(prog.statements[1].error).toContain('unknown Symbol assumption');
    expect(prog.statements[2].code).toBe(F('a + 1'));
    expect(calc('let I_2 is real').statements[0].error).toContain('unassigned scalar symbol');
  });

  it('declares set-membership assumptions on the symbol def', () => {
    const prog = calc('let x\\in\\mathbb{R}');
    expect(prog.statements[0]).toMatchObject({ code: '', silent: true });
    expect(prog.prelude).toContain('x = sp.Symbol("x", real=True)');
    // \notin asserts non-membership — it must NOT add the assumption.
    const neg = calc('x\\notin\\mathbb{R}');
    expect(neg.statements[0].code).toBe(
      F('sp.Not(sp.Contains(x, sp.S.Reals))'),
    );
    expect(neg.prelude).toContain('x = sp.Symbol("x")');
    expect(calc('let k\\in\\mathbb{N}').prelude).toContain(
      'k = sp.Symbol("k", integer=True, nonnegative=True)',
    );
  });

  it('lowers set literals, intervals, and congruences', () => {
    expect(calc('\\{1,2,3\\}').statements[0].code).toBe(
      F('sp.FiniteSet(1, 2, 3)'),
    );
    expect(calc('\\{x:x>0\\}').statements[0].code).toBe(
      F('sp.ConditionSet(x, sp.Gt(x, 0))'),
    );
    expect(calc('[1,2]\\cap[0,3)').statements[0].code).toBe(
      F('sp.Intersection(sp.Interval(1, 2), sp.Interval(0, 3, right_open=True))'),
    );
    expect(calc('x\\equiv1\\mod2').statements[0].code).toBe(
      F('sp.Eq(sp.Mod(x - 1, 2), 0)'),
    );
    const mem = calc('let x\\in\\left[0,\\infty\\right)');
    expect(mem.prelude).toContain('x = sp.Symbol("x", real=True)');
    expect(mem.statements[0]).toMatchObject({ code: '', silent: true });
  });

  it('reads a bare i as the imaginary unit, except bound operator vars', () => {
    expect(calc('e^{i\\pi}').statements[0].code).toBe(F('sp.E**(sp.I * sp.pi)'));
    expect(calc('i^{2}').statements[0].code).toBe(F('sp.I**2'));
    // The index is bound by the operator — it stays a plain symbol.
    expect(calc('\\sum_{i=0}^{n}i').statements[0].code).toBe(
      withDummies('sp.summation(_i, (_i, 0, n))', 'i'),
    );
  });

  it('uses mangled names for summation and finite extrema', () => {
    const prog = calc(String.raw`\displaylines{7\\ \sum_{i=1}^{10}i^2\\\min_{i=1}^{3}2\\\min_{j=1}^{3}j^{2}}`);
    expect(prog.prelude.some((line) => line.includes(' = sp.Dummy('))).toBe(false);
    expect(prog.prelude.some((line) => /^[ij] = /.test(line))).toBe(false);
    expect(prog.statements.map((s) => s.code)).toEqual([
      F('7'),
      withDummies('sp.summation(_i**2, (_i, 1, 10))', 'i'),
      F('2'),
      F('sp.Min(*[_j**2 for _j in sp.Range(1, 4)])'),
    ]);
  });

  it('keeps int/int division exact as Rational', () => {
    expect(calc('\\frac{10^{6}}{3}').statements[0].code).toBe(
      F('sp.Rational(10**6, 3)'),
    );
    expect(calc('\\frac{x}{3}').statements[0].code).toBe(F('x / sp.sympify(3)'));
  });

  it('strips \\limits so \\sum\\limits parses', () => {
    const prog = calc('\\sum\\limits_{i=1}^{n}i');
    expect(prog.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(prog.statements[0].code).toBe(withDummies('sp.summation(_i, (_i, 1, n))', 'i'));
  });

  it('flags half-empty bounds on sums like integrals', () => {
    const prog = calc('\\sum_{i=0}^{ }i');
    expect(prog.statements).toEqual([
      { code: '', display: undefined, error: expect.any(String), line: expect.any(Number) },
    ]);
  });

  it('parses unbracketed/bmatrix environments and ignores marker args', () => {
    expect(calc('\\begin{matrix}a&b\\\\c&d\\end{matrix}').statements[0].code).toBe(
      F('sp.Matrix([[a, b], [c, d]])'),
    );
    expect(calc('\\begin{bmatrix}1\\\\0\\end{bmatrix}').statements[0].code).toBe(
      F('sp.Matrix([[1], [0]])'),
    );
  });

  it('drops \\, spacing and unwraps \\text{d} differentials', () => {
    expect(calc('x\\,y').statements[0].code).toBe(F('x * y'));
    expect(calc('\\int x^{2}\\text{d}x').statements[0].code).toBe(
      F('sp.integrate(x**2, x) + sp.Symbol("C")'),
    );
  });

  it('emits \\min_{x} f as sp.minimum over the variable', () => {
    expect(calc('\\min_{x}x^{2}').statements[0].code).toBe(
      withDummies('sp.minimum(_x**2, _x)', 'x'),
    );
  });

  it('mangles the sp module alias out of the way', () => {
    // \text{sp} is a single symbol named 'sp' — it can't share the
    // `import sympy as sp` name.
    const prog = calc('\\text{sp}=5');
    expect(prog.statements[0].code).toBe(F('sp.Eq(sp_, 5)'));
    expect(prog.prelude).toContain('sp_ = sp.Symbol("sp")');
    // Bare `sp` is juxtaposed s·p — an equation, never a `def` of the
    // InvisibleOperator head.
    expect(calc('sp=5').statements[0].code).toBe(F('sp.Eq(s * p, 5)'));
  });

  it('mangles user names colliding with the mc_* pipeline helpers', () => {
    // A symbol named like a pipeline helper would shadow it in the eval
    // namespace — every wrapped expression then calls a Symbol instead.
    const prog = calc('\\text{mc_order}+1');
    expect(prog.prelude).toContain('mc_order_ = sp.Symbol("mc_order")');
    expect(prog.statements[0].code).toBe(F('mc_order_ + 1'));
    // Equations and call names take the same mangle.
    expect(calc('\\text{mc_simplify}=2').statements[0].code).toBe(
      F('sp.Eq(mc_simplify_, 2)'),
    );
    expect(calc('\\text{mc_doit}(x)=x^{2}').statements[0].code).toBe(
      F('sp.Eq(mc_doit_(x), x**2)'),
    );
    // The composed helper name is reserved too.
    expect(calc('\\text{clean_and_simplify}+1').statements[0].code).toBe(
      F('clean_and_simplify_ + 1'),
    );
  });

  it('lowers \\setminus, \\emptyset, and \\pmod congruences', () => {
    expect(calc('\\emptyset').statements[0].code).toBe(F('sp.EmptySet'));
    expect(calc('\\{1,2\\}\\setminus\\{2\\}').statements[0].code).toBe(
      F('sp.Complement(sp.FiniteSet(1, 2), sp.FiniteSet(2))'),
    );
    expect(calc('x\\equiv3\\pmod{7}').statements[0].code).toBe(
      F('sp.Eq(sp.Mod(x - 3, 7), 0)'),
    );
  });

  it.each([
    [String.raw`8\equiv5\pmod{3}`, '8 - 5, 3'],
    [String.raw`5\equiv8\pmod{3}`, '5 - 8, 3'],
    [String.raw`2\equiv-1\pmod{3}`, '2 - -1, 3'],
    [String.raw`-1\equiv2\pmod{3}`, '-1 - 2, 3'],
    [String.raw`8\equiv5\mod3`, '8 - 5, 3'],
    [String.raw`x\equiv(y+1)\pmod{m}`, 'x - (y + 1), m'],
  ])('tests divisibility of the difference for %s', (latex, modArgs) => {
    const prog = calc(latex);
    expect(prog.issues).toEqual([]);
    expect(prog.statements[0].code).toBe(F(`sp.Eq(sp.Mod(${modArgs}), 0)`));
  });

  it('uses the same divisibility check for call-tier Congruent', () => {
    const prog = compileCellForCalc(
      { json: ['call', 'Congruent', 5, 8, 3] },
      { importAll: false },
    );
    expect(prog.issues).toEqual([]);
    expect(prog.statements[0].code).toBe(F('sp.Eq(sp.Mod(5 - 8, 3), 0)'));
  });

  it('distributes differentials across iterated integrals', () => {
    // CE nests ∫∫ and parks every 'd v' in the innermost body — the last
    // pair binds the outermost sign.
    expect(
      calc('\\int_{0}^{1}\\int_{0}^{x}y\\text{d}y\\text{d}x').statements[0].code,
    ).toBe(withDummies('sp.integrate(sp.integrate(_y, (_y, 0, _x)), (_x, 0, 1))', 'x', 'y'));
  });

  it('folds multiple differentials on one sign into an iterated integral', () => {
    // \iint is a single Integrate node — the `d v` pairs all sit in its
    // body; leftmost is the innermost variable. Indefinite iterated
    // integrals emit a nested call per level so each `+ C` integrates
    // through (F + C·y + D).
    expect(calc('\\iint xy\\text{d}x\\text{d}y').statements[0].code).toBe(
      F('sp.integrate(sp.integrate(x * y, x) + sp.Symbol("C"), y) + sp.Symbol("D")'),
    );
    expect(
      calc('\\iiint x\\text{d}x\\text{d}y\\text{d}z').statements[0].code,
    ).toBe(
      F(
        'sp.integrate(sp.integrate(sp.integrate(x, x) + sp.Symbol("C"), y) + sp.Symbol("D"), z) + sp.Symbol("E")',
      ),
    );
  });

  it('declares MatrixSymbol for \\det/\\tr on a bare name', () => {
    const det = calc('\\det A');
    expect(det.prelude).toContain(
      'A = sp.MatrixSymbol("A", sp.Symbol("n", integer=True, positive=True), sp.Symbol("n", integer=True, positive=True))',
    );
    expect(det.statements[0].code).toBe(F('sp.Determinant(A)'));
    expect(calc('\\operatorname{tr}(A)').statements[0].code).toBe(
      F('sp.Trace(A)'),
    );
  });

  it('lowers \\mapsto to sp.Lambda, not a raw python lambda', () => {
    expect(calc('x\\mapsto x^{2}').statements[0].code).toBe(
      F('sp.Lambda(x, x**2)'),
    );
  });

  it('binds the `f:` colon form so later references resolve', () => {
    // `f: x ↦ x²` emitted `sp.Lambda(x, x**2)` bare — `f` stayed an
    // unapplied Function and a following `f(2)` showed `f(2)`, not `4`.
    const prog = calc('f: x \\mapsto x^{2}');
    expect(prog.statements[0]).toEqual({
      code: 'def f(x):\n    return x**2',
      silent: true,
      declaration: true,
    });
    expect(calc('f: (x,y) \\mapsto x + y').statements[0]).toEqual({
      code: 'def f(x, y):\n    return x + y',
      silent: true,
      declaration: true,
    });
  });

  it('emits a ConditionSet for \\{x \\in S : cond\\}', () => {
    expect(
      calc('\\{x\\in\\mathbb{R}:x>0\\}').statements[0].code,
    ).toBe(F('sp.ConditionSet(x, sp.Gt(x, 0), sp.S.Reals)'));
  });

  it('lowers `expr \\text{ for } x \\in S` to sp.imageset', () => {
    expect(
      calc('2x \\text{ for } x \\in \\{1,2,3\\}').statements[0].code,
    ).toBe(F('sp.imageset(sp.Lambda(x, 2 * x), sp.FiniteSet(1, 2, 3))'));
    // `x for x \\in S` / `x for x>0` is just the domain itself.
    expect(calc('x \\text{ for } x \\in \\{1,2\\}').statements[0].code).toBe(
      F('sp.FiniteSet(1, 2)'),
    );
    expect(calc('x \\text{ for } x>0').statements[0].code).toBe(
      F('sp.Interval.open(0, sp.oo)'),
    );
    // Relational conditions become real domains so imageset evaluates.
    expect(calc('x+1 \\text{ for } x>0').statements[0].code).toBe(
      F('sp.imageset(sp.Lambda(x, x + 1), sp.Interval.open(0, sp.oo))'),
    );
    expect(calc('2x \\text{ for } x>0').statements[0].code).toBe(
      F('sp.imageset(sp.Lambda(x, 2 * x), sp.Interval.open(0, sp.oo))'),
    );
    expect(calc('x^{2} \\text{ for } 0<x').statements[0].code).toBe(
      F('sp.imageset(sp.Lambda(x, x**2), sp.Interval.open(0, sp.oo))'),
    );
    expect(calc('x+1 \\text{ for } x=2').statements[0].code).toBe(
      F('sp.imageset(sp.Lambda(x, x + 1), sp.FiniteSet(2))'),
    );
    // `\forall` is a different input — a predicate, not a set-builder:
    // `∀x∈S, p` is "False not in the predicate's image" (vacuous truth
    // included); `∃x∈S, p` is "True in the image".
    expect(
      calc('\\forall x \\in \\mathbb{R}, x > x + 1').statements[0].code,
    ).toBe(
      F('sp.Not(sp.Contains(sp.false, sp.ImageSet(sp.Lambda(x, sp.Gt(x, x + 1)), sp.S.Reals), evaluate=False))'),
    );
    expect(
      calc('\\exists x \\in \\mathbb{R}, x^{2}=2').statements[0].code,
    ).toBe(
      F('sp.Contains(sp.true, sp.ImageSet(sp.Lambda(x, sp.Eq(x**2, 2)), sp.S.Reals), evaluate=False)'),
    );
    // Finite-set domains iterate so the answer evaluates at exec —
    // names bound to a Set literal (A = {1,2,4}) iterate the same way.
    expect(calc('\\forall x \\in \\{1,2\\}, x>0').statements[0].code).toBe(
      F('sp.And(*[(sp.Gt(x, 0)).subs(x, _e) for _e in sp.FiniteSet(1, 2)])'),
    );
  });

  it('singleton-wraps non-set operands so set ops compute', () => {
    // `x \cup y` emitted a flagged `Union(x, y)` Function stub — the
    // union of two bare names is the two-element set.
    expect(calc('x \\cup y').statements[0].code).toBe(
      F('sp.Union(sp.FiniteSet(x), sp.FiniteSet(y))'),
    );
    expect(calc('x \\cap y').statements[0].code).toBe(
      F('sp.Intersection(sp.FiniteSet(x), sp.FiniteSet(y))'),
    );
    expect(calc('x \\setminus y').statements[0].code).toBe(
      F('sp.Complement(sp.FiniteSet(x), sp.FiniteSet(y))'),
    );
    // Set-ish operands keep the direct emission.
    expect(calc('\\mathbb{R} \\cup \\mathbb{Z}').statements[0].code).toBe(
      F('sp.Union(sp.S.Reals, sp.S.Integers)'),
    );
  });

  it('lowers signed/starred leaf sets to real SymPy sets', () => {
    // `\mathbb{Z}^+` was a bare `PositiveIntegers` symbol; `S^±` on a
    // non-Real set hit a flagged stub, and `S^*` emitted
    // `conjugate(Integers)` — TypeError on a Set.
    expect(calc('\\mathbb{Z}^{+}').statements[0].code).toBe(F('sp.S.Naturals'));
    expect(calc('\\mathbb{Z}^{-}').statements[0].code).toBe(
      F('sp.Intersection(sp.S.Integers, sp.Interval.open(-sp.oo, 0))'),
    );
    expect(calc('\\mathbb{Z}^{*}').statements[0].code).toBe(
      F('sp.Complement(sp.S.Integers, sp.FiniteSet(0))'),
    );
    expect(calc('\\mathbb{R}^{+}').statements[0].code).toBe(
      F('sp.Interval.open(0, sp.oo)'),
    );
    expect(calc('\\mathbb{Q}^{-}').statements[0].code).toBe(
      F('sp.Intersection(sp.S.Rationals, sp.Interval.open(-sp.oo, 0))'),
    );
    expect(calc('x \\in \\mathbb{Z}^{+}').statements[0].code).toBe(
      F('sp.Contains(x, sp.S.Naturals)'),
    );
  });

  it('lowers \\operatorname{arsinh}-family calls to a-prefixed sympy', () => {
    // `arsinh(x)`/`Arsinh(x)` showed an unevaluated Function stub —
    // sympy spells them asinh/acosh/atanh.
    expect(calc('\\operatorname{arsinh}(x)').statements[0].code).toBe(
      F('sp.asinh(x)'),
    );
    expect(calc('\\operatorname{asinh}(x)').statements[0].code).toBe(
      F('sp.asinh(x)'),
    );
    expect(calc('\\operatorname{acosh}(x)').statements[0].code).toBe(
      F('sp.acosh(x)'),
    );
  });

  it('lowers \\Re/\\Im/\\arg/\\operatorname{erf} to real sympy names', () => {
    // These parse to Real/Imaginary/Argument/Erf — `sp.<Head>` doesn't
    // exist, so each row raised 'module sympy has no attribute'.
    expect(calc('\\Re(z)').statements[0].code).toBe(F('sp.re(z)'));
    expect(calc('\\Im(z)').statements[0].code).toBe(F('sp.im(z)'));
    expect(calc('\\arg(z)').statements[0].code).toBe(F('sp.arg(z)'));
    expect(calc('\\operatorname{erf}(x)').statements[0].code).toBe(
      F('sp.erf(x)'),
    );
  });

  it('lowers `x!!` to sp.factorial2 and `f \\circ g` to composition', () => {
    expect(calc('x!!').statements[0].code).toBe(F('sp.factorial2(x)'));
    const prog = calc('f\\circ g');
    expect(prog.statements[0].code).toBe(
      F('sp.Lambda(sp.Symbol("a"), f(g(sp.Symbol("a"))))'),
    );
    expect(prog.prelude).toContain('f = sp.Function("f")');
    expect(prog.prelude).toContain('g = sp.Function("g")');
  });

  it('folds \\text{d} quotients into D() instead of dividing by d', () => {
    // \frac{\text{d}}{\text{d}t}t^2 was emitted as `d / (d*t) * t**2`
    // — the `d` factors cancel and the result is `t`, not `2t`.
    expect(calc('\\frac{\\text{d}}{\\text{d}t}t^{2}').statements[0].code).toBe(
      F('sp.diff(t**2, t)'),
    );
    expect(calc('\\frac{\\text{d}f}{\\text{d}x}').statements[0].code).toBe(
      F('sp.diff(f(x), x)'),
    );
    expect(
      calc('\\frac{\\text{d}^{2}}{\\text{d}x^{2}}x^{3}').statements[0].code,
    ).toBe(F('sp.diff(x**3, x, 2)'));
  });

  it('lowers A^T to Transpose on a MatrixSymbol, not the crashing .T', () => {
    const prog = calc('A^{T}');
    expect(prog.prelude).toContain(
      'A = sp.MatrixSymbol("A", sp.Symbol("n", integer=True, positive=True), sp.Symbol("n", integer=True, positive=True))',
    );
    expect(prog.statements[0].code).toBe(F('sp.Transpose(A)'));
  });

  it('lowers \\varphi(n) to totient, not the uncallable GoldenRatio', () => {
    expect(calc('\\varphi(n)').statements[0].code).toBe(F('sp.totient(n)'));
  });

  it('nested boundless integrals take +C per level', () => {
    // \int\int\int nests three Integrate nodes — each level's constant
    // integrates into a real term of the antiderivative.
    expect(
      calc('\\int\\int\\int xyz\\text{d}x\\text{d}y\\text{d}z').statements[0]
        .code,
    ).toBe(
      F(
        'sp.integrate(sp.integrate(sp.integrate(x * y * z, x) + sp.Symbol("C"), y) + sp.Symbol("D"), z) + sp.Symbol("E")',
      ),
    );
  });

  it('gives \\mathbb{C} membership a complex=True assumption', () => {
    expect(calc('let x\\in\\mathbb{C}').prelude).toContain(
      'x = sp.Symbol("x", complex=True)',
    );
  });

  it('flags a stray differential under \\prod at compile time', () => {
    const prog = calc('\\prod x^{2}\\text{d}x');
    expect(prog.statements).toEqual([
      { code: '', display: undefined, error: expect.any(String), line: expect.any(Number) },
    ]);
  });

  it('reads bare `^{(n)}` as a derivative only on a function base', () => {
    // A paren exponent means the nth derivative only when the base is a
    // function: `x^{(2)}`/`5^{(2)}` are ordinary powers. `f^{(3)}` after
    // a def still diffs; `f^{(3)}(x)` diffs because the call itself
    // makes f a function.
    expect(calc('x^{(2)}').statements[0].code).toBe(F('x**2'));
    expect(calc('5^{(2)}').statements[0].code).toBe(F('5**2'));
    expect(calc('(x+1)^{(2)}').statements[0].code).toBe(F('(x + 1)**2'));
    expect(calc('f^{(3)}').statements[0].code).toBe(F('f**3'));
    expect(calc('x^{(n)}').statements[0].code).toBe(F('x**n'));
    expect(calc('f^{(3)}(x)').statements[0].code).toBe(
      F('sp.diff(f(x), x, 3)'),
    );
    expect(calc('g: x \\mapsto x^{2} \\\\ g^{(2)}').statements[1].code).toBe(
      F('sp.diff(g(x), x, 2)'),
    );
  });

  it('routes \\partial_{v} subscript form through D() instead of gluing factors', () => {
    // `\partial_{x}x^{2}` parsed to `x**x * 2` — CE dropped the
    // operator and glued the subscript var onto the next factor.
    expect(calc('\\partial_{x}x^{2}').statements[0].code).toBe(
      F('sp.diff(x**2, x)'),
    );
    expect(calc('\\partial_{t}y').statements[0].code).toBe(
      F('sp.diff(y(t), t)'),
    );
  });

  it('singleton-wraps a bare name in \\in/\\notin like the set ops', () => {
    // `x \in S` echoed a `Element(x, S)` call stub; `x \in {S}` is the
    // honest reading and matches `x \cup y` -> `{x, y}`.
    expect(calc('x \\in S').statements[0].code).toBe(
      F('sp.Contains(x, sp.FiniteSet(S_))'),
    );
    expect(calc('x \\notin S').statements[0].code).toBe(
      F('sp.Not(sp.Contains(x, sp.FiniteSet(S_)))'),
    );
    expect(calc('x \\in \\mathbb{R}').statements[0].code).toBe(
      F('sp.Contains(x, sp.S.Reals)'),
    );
  });

  it('subset ops emit Union/Eq on set operands, error on abstract ones', () => {
    // Subset relations lower through Union/Eq — `.is_subset` returns
    // None on undecidable operands and `sp.Not(None)` raises
    // AttributeError in the worker. Non-set operands flag an error:
    // sympy has no set-typed symbol, and FiniteSet(A) would read as
    // the singleton (membership), not subset.
    expect(calc('A \\subseteq B').statements[0].error).toBe(
      'subset/superset needs concrete set operands — sympy has no set-typed symbols',
    );
    expect(calc('\\mathbb{Z} \\subseteq \\mathbb{R}').statements[0].code).toBe(
      F('sp.Eq(sp.Union(sp.S.Integers, sp.S.Reals), sp.S.Reals)'),
    );
    expect(calc('A \\not\\subseteq B').statements[0].error).toBe(
      'subset/superset needs concrete set operands — sympy has no set-typed symbols',
    );
  });

  it('names greek-variant symbols after their glyph, not the CE id', () => {
    // `\varepsilon` emitted `Symbol("epsilonSymbol")` — the row showed
    // the word "epsilonSymbol".
    expect(calc('\\varepsilon').prelude).toContain(
      'epsilonSymbol = sp.Symbol("\\\\varepsilon")',
    );
    expect(calc('\\varsigma').prelude).toContain(
      'finalSigma = sp.Symbol("\\\\varsigma")',
    );
    // `hbar` not `\hbar` — sympy prints the name `hbar` as `\hbar`,
    // but accent-splits a literal `\hbar` symbol name to `\bar{\h}`.
    expect(calc('\\hbar').prelude).toContain('hBar = sp.Symbol("hbar")');
  });

  it('flags a symbolic derivative order on a function base', () => {
    // `f^{(n)}` on a function has no sympy form (`diff(f, x, n)`
    // differentiates by n too — → 0, and `diff(f, (x, n))` hard-aborts
    // this pyodide's sympy). An honest error row is the only safe
    // answer. On a non-function base it is just a power (`x^{(n)}`).
    for (const l of ['f^{(n)}(x)', 'f^{(n)}(2)']) {
      const prog = calc(l);
      expect(prog.statements).toHaveLength(1);
      expect(prog.statements[0].error).toMatch(/derivative order/);
    }
    expect(
      calc('f: x \\mapsto x^{2} \\\\ f^{(n)}').statements[1].error,
    ).toMatch(/derivative order/);
  });

  it('chains comparisons pairwise — sympy relationals take two operands', () => {
    // `Lt(x,y,z)` is a TypeError in sympy; the honest form is And(pairs).
    expect(calc('x < y < z').statements[0].code).toBe(
      F('sp.And(sp.Lt(x, y), sp.Lt(y, z))'),
    );
    expect(calc('a < b < c < d').statements[0].code).toBe(
      F('sp.And(sp.Lt(a, b), sp.Lt(b, c), sp.Lt(c, d))'),
    );
    // Mixed chains normalize as relation-inside-relation — pairwise And.
    expect(calc('1 < x \\le 2').statements[0].code).toBe(
      F('sp.And(sp.Lt(1, x), sp.Le(x, 2))'),
    );
    expect(calc('x > y > z').statements[0].code).toBe(
      F('sp.And(sp.Gt(x, y), sp.Gt(y, z))'),
    );
    expect(calc('2 \\ge x > 0').statements[0].code).toBe(
      F('sp.And(sp.Ge(2, x), sp.Gt(x, 0))'),
    );
    expect(calc('x \\ne 0 \\ne 1').statements[0].code).toBe(
      F('sp.And(sp.Ne(x, 0), sp.Ne(0, 1))'),
    );
    expect(calc('x < y = z').statements[0].code).toBe(
      F('sp.And(sp.Lt(x, y), sp.Eq(y, z))'),
    );
  });

  it('fuses bare sgn into sign(next) inside products', () => {
    // `\operatorname{sgn}x` flattens to Multiply(Sign, x) — `Sign` is a
    // name, not signum, so `a sgn b` must emit a * sign(b), not a*S·b.
    expect(calc('\\operatorname{sgn}x').statements[0].code).toBe(F('sp.sign(x)'));
    expect(calc('a \\operatorname{sgn} b').statements[0].code).toBe(
      F('a * sp.sign(b)'),
    );
    expect(calc('x \\operatorname{sgn} y').statements[0].code).toBe(
      F('x * sp.sign(y)'),
    );
    expect(calc('2 \\operatorname{sgn}(x+1)').statements[0].code).toBe(
      F('2 * sp.sign(x + 1)'),
    );
    // \gcd/\lcm are binary infix — they take the factor on BOTH sides.
    expect(calc('a \\gcd b').statements[0].code).toBe(F('sp.gcd(a, b)'));
    expect(calc('a \\operatorname{lcm} b').statements[0].code).toBe(
      F('sp.lcm(a, b)'),
    );
    expect(calc('x \\gcd y \\cdot z').statements[0].code).toBe(
      F('sp.gcd(x, y) * z'),
    );
  });

  it('lowers mathbb{S}^±/^*/_0 variants to set operations', () => {
    // `x ∈ Z^-` emitted Contains(x, FiniteSet(Intersection(...))) —
    // membership of a singleton-holding-a-set, always False.
    expect(calc('x \\in \\mathbb{Z}^{-}').statements[0].code).toBe(
      F('sp.Contains(x, sp.Intersection(sp.S.Integers, sp.Interval.open(-sp.oo, 0)))'),
    );
    expect(calc('x \\in \\mathbb{Z}_{0}^{+}').statements[0].code).toBe(
      F('sp.Contains(x, sp.Intersection(sp.S.Integers, sp.Interval(0, sp.oo)))'),
    );
    expect(calc('x \\in \\mathbb{R}_{0}^{-}').statements[0].code).toBe(
      F('sp.Contains(x, sp.Intersection(sp.S.Reals, sp.Interval(-sp.oo, 0)))'),
    );
    expect(calc('x \\in \\mathbb{Z}^{*}').statements[0].code).toBe(
      F('sp.Contains(x, sp.Complement(sp.S.Integers, sp.FiniteSet(0)))'),
    );
    // `A^{+}` — Moore–Penrose pseudoinverse (a MatrixBase method in
    // sympy 1.14 — no sp.pinv, and MatrixSymbol has no pinv either, so
    // only a concrete matrix operand can exec; a bare `A^{+}` flags).
    const pinv = calc('A^{+}');
    expect(pinv.statements[0].error).toContain(
      "sympy doesn't support pinv for abstract matrices",
    );
  });

  it('emits .pinv() for concrete-matrix pseudoinverse operands', () => {
    // `A` bound to a pmatrix in the same cell → `(A).pinv()` execs.
    const out = calc(
      'A = \\begin{pmatrix}1&0\\\\0&1\\end{pmatrix} \\\\ A^{+}',
    );
    expect(out.statements.at(-1)!.code).toBe(F('(A).pinv()'));
    // A matrix literal operand likewise.
    expect(
      calc('\\begin{pmatrix}1&0\\\\0&1\\end{pmatrix}^{+}').statements[0]
        .code,
    ).toBe(F('(sp.Matrix([[1, 0], [0, 1]])).pinv()'));
  });

  it('executes matrix and row-vector assignments without display code', () => {
    const prog = calc(String.raw`\displaylines{A=\begin{pmatrix}1&0\\0&1\end{pmatrix}\\ B=A\\ a=I_2\\ u=[1,2,3]\\ v=u}`);
    expect(prog.statements).toEqual([
      'A = sp.Matrix([[1, 0], [0, 1]])',
      'B = A',
      'a = sp.eye(2)',
      'u = sp.Matrix([[1, 2, 3]])',
      'v = u',
    ].map((code) => ({ code, silent: true, declaration: true })));
  });

  it('executes a chained definition inside a multiline cell without display code', () => {
    const prog = calc(String.raw`\displaylines{x := y := 5\\ x+y}`);
    expect(prog.statements).toEqual([
      { code: 'y = sp.Integer(5)\nx = y', silent: true, declaration: true },
      { code: F('x + y'), equalsResult: true },
    ]);
  });

  it('marks an `a = I_2` binding matrix-typed for later ops', () => {
    // `det a` reads `a` as its bound DenseMatrix, not a new MatrixSymbol.
    const prog = calc('a = I_2 \\ \\\\ \\ \\det a');
    expect(prog.statements[1].code).toBe(F('sp.Determinant(a)'));
  });

  it('peels a differential nested inside the integrand argument', () => {
    // `\int \sin\theta\text{d}\theta` — CE binds the dθ inside the
    // trig arg: Sin(θ·d·θ). The pair peels from the last argument.
    expect(calc('\\int \\sin\\theta\\text{d}\\theta').statements[0].code).toBe(
      F('sp.integrate(sp.sin(theta), theta) + sp.Symbol("C")'),
    );
    expect(calc('\\int \\ln u\\text{d}u').statements[0].code).toBe(
      F('sp.integrate(sp.log(u), u) + sp.Symbol("C")'),
    );
    // `x\sin x\,dx` — the pair is inside the Sin arg, itself a factor.
    expect(calc('\\int x\\sin x\\text{d}x').statements[0].code).toBe(
      F('sp.integrate(x * sp.sin(x), x) + sp.Symbol("C")'),
    );
    // `\sin^{2}x\,dx` — inside Sin's arg, inside Power's base.
    expect(calc('\\int \\sin^{2}x\\text{d}x').statements[0].code).toBe(
      F('sp.integrate(sp.sin(x)**2, x) + sp.Symbol("C")'),
    );
    expect(calc('\\int \\sec^{2}x\\text{d}x').statements[0].code).toBe(
      F('sp.integrate(sp.sec(x)**2, x) + sp.Symbol("C")'),
    );
    // `\int x³+x²+x+1 dx` — CE files the integral as an Add's first
    // term and spills the integrand into siblings; it folds back.
    expect(
      calc('\\int x^{3} + x^{2} + x + 1\\text{d}x').statements[0].code,
    ).toBe(F('sp.integrate(x**3 + x**2 + x + 1, x) + sp.Symbol("C")'));
    expect(calc('\\int 2x + \\sin x\\text{d}x').statements[0].code).toBe(
      F('sp.integrate(2 * x + sp.sin(x), x) + sp.Symbol("C")'),
    );
  });

  it('strips thin-space commands instead of emitting InvisibleOperator', () => {
    for (const l of ['\\int x\\,dx', '\\int x\\;dx', '\\int x\\!dx', '\\int x\\ dx'])
      expect(calc(l).statements[0].code).toBe(
        F('sp.integrate(x, x) + sp.Symbol("C")'),
      );
    // `\\ ` after a statement break stays a statement break.
    expect(calc('a = 2 \\\\ b = a + 1').statements).toHaveLength(2);
  });

  it('restores f(x) calls inside integrals for defined functions', () => {
    // CE flattens `f(x)` inside `\int` to `f·x` factors — a defined
    // `f` must fold back into a call or `∫f(x)dx` integrates `f·x`.
    expect(
      calc('\\displaylines{f: x \\mapsto x^{2} \\\\ \\int f(x)\\text{d}x}')
        .statements[1].code,
    ).toBe(F('sp.integrate(f(x), x) + sp.Symbol("C")'));
    expect(
      calc('\\displaylines{\\text{def} f(x) = x^{2} \\\\ \\int f(x)\\text{d}x}')
        .statements[1].code,
    ).toBe(F('sp.integrate(f(x), x) + sp.Symbol("C")'));
    // A scalar binding is not a call — `a x` stays `a*x`.
    expect(
      calc('\\displaylines{a = 5 \\\\ \\int a x\\text{d}x}').statements[1].code,
    ).toBe(F('sp.integrate(a * x, x) + sp.Symbol("C")'));
    // An undefined `f` reads as `f·x` (Desmos convention).
    expect(calc('\\int f(x)\\text{d}x').statements[0].code).toBe(
      F('sp.integrate(f * x, x) + sp.Symbol("C")'),
    );
  });

  it('keeps plain \\ rows in written order; \\text{where} still flips', () => {
    // `x>0 \\ x+1` is two written statements — the where-block reorder
    // must not flip it to [x+1, x>0].
    expect(calc('x>0\\\\ x+1').statements.map((s) => s.code)).toEqual([
      F('sp.Gt(x, 0)'),
      F('x + 1'),
    ]);
    // `x^2 \text{ where } x>0` is one statement CE splits — body first.
    expect(
      calc('x^{2}\\ \\text{where}\\ x>0').statements.map((s) => s.code),
    ).toEqual([F('x**2'), F('sp.Gt(x, 0)')]);
  });

  it('binds lambda params as symbols, not constants (i \\mapsto i^2)', () => {
    // `i \mapsto i^2` emitted Lambda(sp.I, sp.I**2) — Lambda can't take
    // the imaginary constant as its bound variable.
    const prog = calc('i \\mapsto i^{2}');
    expect(prog.statements[0].code).toBe(F('sp.Lambda(i, i**2)'));
    expect(prog.prelude).toContain('i = sp.Symbol("i")');
  });

  it('takes an assigned set name as a set operand, not FiniteSet(A)', () => {
    // `A = {1,2}` then `A \cup {3}` emitted Union(FiniteSet(A), {3}) —
    // a nested singleton { {1,2}, 3 } instead of {1,2,3}.
    expect(
      calc('\\displaylines{A=\\left\\{1,2\\right\\}\\\\ A\\cup\\left\\{3\\right\\}}')
        .statements[1].code,
    ).toBe(F('sp.Union(A, sp.FiniteSet(3))'));
    // Scalar assigns still wrap — `A = 5` then `A ∪ {3}` is {5,3}.
    expect(
      calc('\\displaylines{A=5\\\\ A\\cup\\left\\{3\\right\\}}')
        .statements[1].code,
    ).toBe(F('sp.Union(sp.FiniteSet(A), sp.FiniteSet(3))'));
  });

  it('emits negative-integer powers as sp.Pow so Rational stays exact', () => {
    // `Rational(3**-1, 2)` fed sympy a float 0.333… — a giant binary
    // fraction instead of 1/6.
    expect(calc('\\frac{3^{-1}}{2}').statements[0].code).toBe(
      F('sp.Pow(3, -1) / 2'),
    );
    expect(calc('2^{-1}').statements[0].code).toBe(F('sp.Pow(2, -1)'));
  });

  it('keeps a zero-padded negative exponent python-legal', () => {
    // `sp.Pow(x, -007)` is invalid Python — the integer value is emitted.
    expect(calc('x^{-007}').statements[0].code).toBe(F('sp.Pow(x, -7)'));
    expect(
      compileCellForCalc(
        { json: ['Power', 'x', ['Negate', { num: '007' }]] },
        { importAll: false },
      ).statements[0].code,
    ).toBe(F('sp.Pow(x, -7)'));
  });

  it('folds a negative literal into subtraction', () => {
    expect(calc('x + -2').statements[0].code).toBe(F('x - 2'));
    expect(calc('x - 2').statements[0].code).toBe(F('x - 2'));
  });

  it('reports an unparseable statement via the issue list, not a row', () => {
    // `emit` flags a dropped Error node with a "statement skipped"
    // placeholder — redundant with the normalizer's real diagnostic,
    // which rides the issue list (the python overlay also never shows
    // the placeholder as text, only as a ! icon).
    const prog = calc(
      '\\displaylines{\\foo\\left(1\\right)\\\\ x+1}',
    );
    expect(prog.statements).toEqual([
      { code: F('x + 1'), equalsResult: true, error: undefined },
    ]);
    expect(prog.issues).toEqual([
      {
        severity: 'error',
        message: 'incomplete or unsupported command "\\foo"',
        line: 0,
      },
    ]);
  });
});

describe('compileCellsForCalc (worksheet cells share one scope)', () => {
  it('emits one shared prelude plus a program per cell', () => {
    const prog = calcAll('x+1', 'y+2');
    expect(prog.prelude).toEqual([
      'import sympy as sp',
      expect.stringContaining('def clean_and_simplify'),
    ]);
    expect(prog.cells).toHaveLength(2);
    expect(prog.cells[0].defs).toEqual([
      'x = sp.Symbol("x")',
    ]);
    expect(prog.cells[1].defs).toEqual([
      'y = sp.Symbol("y")',
    ]);
    expect(prog.cells[0].statements).toEqual([
      { code: F('x + 1'), equalsResult: true },
    ]);
    expect(prog.cells[1].statements).toEqual([
      { code: F('y + 2'), equalsResult: true },
    ]);
  });

  it('puts a def from an earlier cell in scope for the cells below', () => {
    // Cell 2 defines g — cell 3 calls it as a function instead of
    // juxtaposing g·4 and instead of shadowing it with a Function decl.
    const prog = calcAll('\\text{def} g(x) = 2x', 'g(4)');
    expect(prog.cells[0].statements[0].code).toContain('def g(x):\n    return 2 * x');
    expect(prog.cells[1].defs).toEqual([]);
    expect(prog.cells[1].statements).toEqual([
      { code: F('g(4)'), equalsResult: true },
    ]);
  });

  it('lets cells below see an assignment from an earlier cell', () => {
    const prog = calcAll('a = 5', 'a+1');
    // No Symbol("a") decl below — a is already bound by cell 1.
    expect(prog.cells[1].defs).toEqual([]);
    expect(prog.cells[1].statements[0].code).toBe(F('a + 1'));
  });

  it.each([true, false])('converts known math scalars once (importAll=%s)', (importAll) => {
    const sp = importAll ? '' : 'sp.';
    const prog = compileCellsForCalc([
      { json: parseCellLatex(String.raw`\displaylines{a=2\\ \frac{1}{a}}`) },
      { json: parseCellLatex('b=a+1') },
      { json: parseCellLatex(String.raw`\frac{1}{b}`) },
    ], { importAll });
    expect(prog.cells[0].statements[0].code).toContain(`a = ${sp}Integer(2)`);
    expect(prog.cells[0].statements[1].code).toBe(F('1 / a'));
    expect(prog.cells[1].statements[0].code).toContain('b = a + 1');
    expect(prog.cells[2].statements[0].code).toBe(F('1 / b'));
  });

  it('converts at division for a parameter or an opaque Python value', () => {
    const body = calc(String.raw`\text{def} f(x)=\frac{1}{x}`);
    expect(body.statements[0].code).toContain('return sp.sympify(1) / x');
    const prog = compileCellsForCalc([
      { json: ['PythonSource', 'a = 2'] },
      { json: parseCellLatex(String.raw`\frac{1}{a}`) },
    ], { importAll: false });
    expect(prog.cells[0].statements[0].code).toBe('a = 2');
    expect(prog.cells[1].statements[0].code).toBe(F('sp.sympify(1) / a'));
  });

  it('does not leak a later cell\'s declarations upward', () => {
    // g(4) sits ABOVE the def — there g is unbound, so parens multiply
    // and g gets its own decl there.
    const prog = calcAll('g(4)', '\\text{def} g(x) = 2x');
    expect(prog.cells[0].defs).toEqual([
      'g = sp.Symbol("g")',
    ]);
    expect(prog.cells[0].statements[0].code).toBe(F('g * 4'));
  });

  it('declares a name in the first cell that needs it, not twice', () => {
    const prog = calcAll('x+1', 'x+2');
    expect(prog.cells[0].defs).toEqual([
      'x = sp.Symbol("x")',
    ]);
    expect(prog.cells[1].defs).toEqual([]);
    expect(prog.cells[1].statements[0].code).toBe(F('x + 2'));
  });

  it('keeps each cell\'s issues and statement lines on its own program', () => {
    const prog = calcAll('\\foo', 'x+1');
    expect(prog.cells[0].issues.some((i) => i.severity === 'error')).toBe(
      true,
    );
    expect(prog.cells[1].issues).toEqual([]);
    expect(prog.cells[1].statementLines).toEqual([0]);
  });

  describe('derivatives over names bound in earlier cells', () => {
    // `decls.defined` used to conflate a `sp.Symbol` def line — still a
    // free symbolic variable — with a concrete value binding, so `\D`
    // and `\nabla` below saw no free variables (or a shrunken
    // coordinate basis).
    it('total-differentiates over symbols bound above', () => {
      const prog = calcAll('x + y', '\\text{D}xy^{2}');
      expect(prog.cells[1].defs).toEqual([]);
      expect(prog.cells[1].statements).toEqual([
        {
          code: F('sp.Matrix([x * y**2]).jacobian([x, y])'),
          equalsResult: true,
        },
      ]);
    });

    it('gradients a coordinate symbol bound above to (1, 0, 0)', () => {
      const prog = calcAll('x + y', '\\nabla x');
      expect(prog.cells[1].defs).toEqual([
        'z = sp.Symbol("z")',
      ]);
      expect(prog.cells[1].statements).toEqual([
        {
          code: F('sp.Matrix([x]).jacobian([x, y, z])'),
          equalsResult: true,
        },
      ]);
    });

    it('gradients a product over the full (x, y, z) basis', () => {
      for (const [latex, expected] of [
        ['\\nabla xy', 'sp.Matrix([x * y]).jacobian([x, y, z])'],
        ['\\nabla xyz', 'sp.Matrix([x * y * z]).jacobian([x, y, z])'],
      ] as const) {
        const prog = calcAll('x + y', latex);
        expect(prog.cells[1].statements).toEqual([
          { code: F(expected), equalsResult: true },
        ]);
      }
    });

    it('a value-bound coordinate differentiates as its value: ∇x = (0,0,0)', () => {
      const prog = calcAll('x = 5', '\\nabla x');
      expect(prog.cells[1].statements).toEqual([
        {
          code: F('sp.Matrix([[0, sp.diff(x, y), sp.diff(x, z)]])'),
          equalsResult: true,
        },
      ]);
    });

    it('still flags a value-bound name inside the gradient body', () => {
      const prog = calcAll('x = 5', '\\nabla xy');
      expect(prog.cells[1].statements[0].error).toContain(
        'bound to a value',
      );
    });

    it('applies a lambda-bound name at its declared signature', () => {
      // `f = x \mapsto x^2` binds a one-param Lambda — `\nabla f` is
      // f(x)'s gradient, not f(x, y, z)'s.
      const prog = calcAll('f = x\\mapsto x^2', '\\nabla f');
      expect(prog.cells[1].statements).toEqual([
        {
          code: F('sp.Matrix([f(x)]).jacobian([x, y, z])'),
          equalsResult: true,
        },
      ]);
      const prog2 = calcAll(
        'f = \\left(x,y\\right)\\mapsto x+y',
        '\\nabla f',
      );
      expect(prog2.cells[1].statements).toEqual([
        {
          code: F('sp.Matrix([f(x, y)]).jacobian([x, y, z])'),
          equalsResult: true,
        },
      ]);
    });

    it('applies a lambda-bound name under \\D at its own arity', () => {
      const prog = calcAll('f = x\\mapsto x^2', '\\D f');
      expect(prog.cells[1].statements).toEqual([
        { code: F('sp.diff(f(x), x)'), equalsResult: true },
      ]);
    });

  });
});

describe('codegen edge cases', () => {
  it('reads a bare prime as a primed variable name', () => {
    const p = calc("x'");
    expect(p.statements[0]?.code).toBe(F('x_prime_'));
    expect(p.prelude).toContain("x_prime_ = sp.Symbol(\"x'\")");
  });

  it('applies nested calls, not a literal call(f, x)', () => {
    const p = calc('\\mathrm{hh}(\\mathrm{kk}(x))');
    expect(p.statements[0]?.code).toBe(F('hh(kk(x))'));
    expect(p.prelude).toContain('kk = sp.Function("kk")');
    expect(p.prelude).toContain('hh = sp.Function("hh")');
  });

  it('keeps a comma subscript in the symbol name', () => {
    const p = calc('P_{5,2}');
    expect(p.prelude.join()).toContain('Symbol("P_{5,2}")');
    expect(p.statements[0]?.code).not.toBe('P');
  });

  it('reads z^{*} as adjoint/conjugate', () => {
    const p = calc('z^{*}');
    expect(p.statements[0]?.code).toContain('conjugate');
  });

  it('keeps i a symbol inside a Kronecker delta', () => {
    const p = calc('\\delta_{ij}');
    expect(p.statements[0]?.code).toContain('KroneckerDelta(i, j)');
    expect(p.statements[0]?.code).not.toContain('sp.I');
  });
  it("evaluates f'(0) at 0 instead of differentiating a constant", () => {
    const p = calc("f'(0)");
    expect(p.statements[0]?.code).toContain('.subs(a, 0)');
    expect(p.statements[0]?.code).not.toContain('diff(f(0), 0)');
  });

  it('treats the typed `f\\prime` form identically to `f\'`', () => {
    // `f\prime(2)` (typed \prime) and `f^{\prime}(2)` parse to the same
    // Apply(Derivative(f, 1), 2) as `f'(2)` — the derivative evaluated
    // at the point, not diff(f(2), 2).
    for (const l of ['f\\prime(2)', 'f^{\\prime}(2)']) {
      const p = calc(l);
      expect(p.statements[0]?.code).toContain('diff(f(a), a)');
      expect(p.statements[0]?.code).toContain('.subs(a, 2)');
    }
    expect(calc('f\\prime\\prime(2)').statements[0]?.code).toBe(
      F('sp.diff(f(a), a, 2).subs(a, 2)'),
    );
  });

  it("keeps f'(x) as the derivative in x", () => {
    const p = calc("f'(x)");
    expect(p.statements[0]?.code).toContain('diff(f(x), x)');
  });
});

describe('function applied to a set emits its image', () => {
  it('maps a defd function elementwise over a set arg', () => {
    // f(\{1,2,3\}) is the image {f(1), f(2), f(3)} — f(FiniteSet) would
    // raise TypeError at exec.
    const prog = calcAll(
      '\\text{def} f(x) = x^2',
      'f\\left(\\{1,2,3\\}\\right)',
    );
    expect(prog.cells[1].statements).toEqual([
      {
        code: F(
          'sp.imageset(sp.Lambda(sp.Symbol("a"), f(sp.Symbol("a"))), sp.FiniteSet(1, 2, 3))',
        ),
        equalsResult: true,
      },
    ]);
  });

  it('maps a call-tier function name elementwise', () => {
    const p = calc('\\operatorname{foo}\\left(\\{1,2\\}\\right)');
    expect(p.prelude).toContain('foo = sp.Function("foo")');
    expect(p.statements[0]?.code).toBe(
      F(
        'sp.imageset(sp.Lambda(sp.Symbol("a"), foo(sp.Symbol("a"))), sp.FiniteSet(1, 2))',
      ),
    );
  });

  it('maps over a set-bound name the same way', () => {
    const prog = calcAll(
      'S = \\{1,2,3\\}',
      '\\text{def} f(x) = x^2',
      'f\\left(S\\right)',
    );
    expect(prog.cells[2].statements[0]?.code).toBe(
      F('sp.imageset(sp.Lambda(sp.Symbol("a"), f(sp.Symbol("a"))), S_)'),
    );
  });

  it('keeps non-set args fixed and maps several sets over their product', () => {
    const prog = calcAll(
      '\\text{def} g(x,y) = x + y',
      'g\\left(\\{1,2\\}, y\\right)',
      'g\\left(\\{1,2\\}, \\{3,4\\}\\right)',
    );
    expect(prog.cells[1].statements[0]?.code).toBe(
      F(
        'sp.imageset(sp.Lambda(sp.Symbol("a"), g(sp.Symbol("a"), y)), sp.FiniteSet(1, 2))',
      ),
    );
    expect(prog.cells[2].statements[0]?.code).toBe(
      F(
        'sp.imageset(sp.Lambda((sp.Symbol("a"), sp.Symbol("b")), g(sp.Symbol("a"), sp.Symbol("b"))), sp.FiniteSet(1, 2), sp.FiniteSet(3, 4))',
      ),
    );
  });

  it('maps over infinite and compound set args', () => {
    const prog = calcAll(
      '\\text{def} f(x) = x^2',
      'f\\left(\\mathbb{R}\\right)',
      'f\\left(\\{1,2\\} \\cup \\{3\\}\\right)',
    );
    expect(prog.cells[1].statements[0]?.code).toBe(
      F('sp.imageset(sp.Lambda(sp.Symbol("a"), f(sp.Symbol("a"))), sp.S.Reals)'),
    );
    expect(prog.cells[2].statements[0]?.code).toBe(
      F(
        'sp.imageset(sp.Lambda(sp.Symbol("a"), f(sp.Symbol("a"))), sp.Union(sp.FiniteSet(1, 2), sp.FiniteSet(3)))',
      ),
    );
  });

  it('maps a derivative or lambda callee over the set', () => {
    const prog = calcAll(
      '\\text{def} f(x) = x^2',
      "f'\\left(\\{1,2\\}\\right)",
      '\\left(x \\mapsto x^2\\right)\\left(\\{3,4\\}\\right)',
    );
    expect(prog.cells[1].statements[0]?.code).toBe(
      F('sp.imageset(sp.Lambda(a, sp.diff(f(a), a)), sp.FiniteSet(1, 2))'),
    );
    expect(prog.cells[2].statements[0]?.code).toBe(
      F(
        'sp.imageset(sp.Lambda(sp.Symbol("b"), sp.Lambda(x, x**2)(sp.Symbol("b"))), sp.FiniteSet(3, 4))',
      ),
    );
  });

  it('maps an inverse function over the set', () => {
    expect(calc('\\sin^{-1}\\left(\\{0,1\\}\\right)').statements[0]?.code).toBe(
      F(
        'sp.imageset(sp.Lambda(sp.Symbol("a"), sp.asin(sp.Symbol("a"))), sp.FiniteSet(0, 1))',
      ),
    );
  });

  it('names Lambda params the first unused lowercase letters', () => {
    // `g(\{1,2\}, x)` — `x` is free beside the set, so it can't bind
    // the element variable; `a` is the first unused letter. A letter
    // bound anywhere in the program (`a = 5`) is also skipped — the
    // param would resolve to the bound value.
    const prog = calcAll(
      'a = 5',
      '\\text{def} g(x,y) = x + y',
      'g\\left(\\{1,2\\}, x\\right)',
      'g\\left(\\{1,2\\}, \\{3,4\\}\\right)',
    );
    expect(prog.cells[2].statements[0]?.code).toBe(
      F(
        'sp.imageset(sp.Lambda(sp.Symbol("b"), g(sp.Symbol("b"), x)), sp.FiniteSet(1, 2))',
      ),
    );
    expect(prog.cells[3].statements[0]?.code).toBe(
      F(
        'sp.imageset(sp.Lambda((sp.Symbol("b"), sp.Symbol("c")), g(sp.Symbol("b"), sp.Symbol("c"))), sp.FiniteSet(1, 2), sp.FiniteSet(3, 4))',
      ),
    );
  });
});

describe('interimEvaluate (Compute Engine fallback while SymPy boots)', () => {
  it('evaluates arithmetic to its latex form', async () => {
    expect(await interimEvaluate('2+2')).toEqual([
      { ok: true, latex: '4', equalsResult: true },
    ]);
  });

  it('renders a symbolic expression as tex', async () => {
    const rows = await interimEvaluate('x+\\sqrt{2}');
    expect(rows).toHaveLength(1);
    expect(rows[0].ok).toBe(true);
    expect((rows[0] as { latex?: string }).latex).toContain('\\sqrt{2}');
  });

  it('evaluates a definite integral', async () => {
    const rows = await interimEvaluate('\\int_{0}^{1}x');
    expect(rows[0].ok).toBe(true);
    expect((rows[0] as { latex?: string }).latex).toBe('\\frac{1}{2}');
  });

  it('shows + C on an indefinite integral interim too', async () => {
    const rows = await interimEvaluate('\\int x dx');
    expect(rows[0].ok).toBe(true);
    const latex = (rows[0] as { latex?: string }).latex ?? '';
    expect(latex).toContain('x^2');
    expect(latex).toContain('C');
  });

  it('uses the next free capital for the constant (mirrors codegen)', async () => {
    const rows = await interimEvaluate('\\int C dx');
    expect(rows[0].ok).toBe(true);
    expect((rows[0] as { latex?: string }).latex).toContain('D');
  });

  it('evaluates a derivative', async () => {
    const rows = await interimEvaluate('\\frac{d }{d x}x^2');
    expect(rows[0].ok).toBe(true);
    expect((rows[0] as { latex?: string }).latex).toBe('2x');
  });

  it('evaluates limits, sums, products, binomials, and nth roots', async () => {
    expect((await interimEvaluate('\\lim_{x\\to 0}\\frac{\\sin x}{x}'))[0])
      .toMatchObject({ ok: true, latex: '1' });
    expect((await interimEvaluate('\\sum_{i=1}^{10}i'))[0]).toMatchObject({
      ok: true,
      latex: '55',
    });
    expect((await interimEvaluate('\\prod_{i=1}^{4}i'))[0]).toMatchObject({
      ok: true,
      latex: '24',
    });
    expect((await interimEvaluate('\\binom{5}{2}'))[0]).toMatchObject({
      ok: true,
      latex: '10',
    });
    expect((await interimEvaluate('\\sqrt[3]{8}'))[0]).toMatchObject({
      ok: true,
      latex: '2',
    });
  });

  it('keeps a symbolic sum unevaluated like the old interim', async () => {
    const rows = await interimEvaluate('\\sum_{i=0}^{n}\\binom{i}{n}');
    expect(rows[0].ok).toBe(true);
    expect((rows[0] as { latex?: string }).latex).toContain('\\sum');
  });

  it('binds `name = rhs` for the rows below it within the cell', async () => {
    // Mirrors codegen's statement binding: a = 5 then a+1 → 6, like the
    // real engine's shared worksheet namespace.
    const rows = await interimEvaluate('a = 5\\\\ a+1');
    expect(rows).toEqual([{ ok: true, latex: '6', equalsResult: true }]);
  });

  it.each([
    'x = \\frac{1}{2}',
    '\\text{def} g(x) = x^2',
    'f: x \\mapsto x^2',
    '(u,v) = (1,2)',
  ])('produces no interim result for %s', async (source) => {
    expect(await interimEvaluate(source)).toEqual([]);
  });

  it('cleans CE-only serializer names MathQuill cannot render', async () => {
    // e^{x} evaluates to \exponentialE^{x} — rendered as plain e.
    const rows = await interimEvaluate('e^{x}');
    expect(rows[0].ok).toBe(true);
    expect((rows[0] as { latex?: string }).latex).toBe('e^{x}');
  });

  it('maps \\vert absolute bars to a pipe MathQuill renders', async () => {
    // CE emits \ln(\vert x\vert) for integrate(1/x) — MathQuill shows
    // "vertical bar" literally, so the interim maps it to a plain |.
    const rows = await interimEvaluate('\\int\\frac{1}{x}dx');
    const latex = (rows[0] as { latex?: string }).latex ?? '';
    expect(latex).not.toContain('\\vert');
    expect(latex).toContain('| x|');
  });

  it('evaluates iterated integrals with per-level constants', async () => {
    const rows = await interimEvaluate('\\int\\int x dxdy');
    expect(rows[0].ok).toBe(true);
    const latex = (rows[0] as { latex?: string }).latex ?? '';
    expect(latex).toContain('C');
    expect(latex).toContain('D');
  });

  it('evaluates a boundless \\iint as an iterated integrate', async () => {
    // CE parses \iint natively — the `d v` pairs park on the Integrate
    // body and the emitter nests an integrate per level, +C each.
    const rows = await interimEvaluate('\\iint x\\,dx\\,dy');
    expect(rows).toHaveLength(1);
    expect(rows[0].ok).toBe(true);
    const latex = (rows[0] as { latex?: string }).latex ?? '';
    expect(latex).toContain('x^2');
    expect(latex).toContain('C');
    expect(latex).toContain('D');
  });

  it('keeps the one-row-per-statement shape of the real engine', async () => {
    const rows = await interimEvaluate('1+1\\\\ 2+3');
    expect(rows).toEqual([
      { ok: true, latex: '2', equalsResult: true },
      { ok: true, latex: '5', equalsResult: true },
    ]);
  });

  it('shows no interim result for half-empty operator bounds', async () => {
    // A definite-integral lower bound alone is an error on the real
    // engine — the interim must not guess an indefinite one either.
    expect(await interimEvaluate('\\int_{0}^{ }x')).toEqual([]);
    expect(await interimEvaluate('\\sum_{i=0}^{ }i')).toEqual([]);
  });

  it('does not let one bad row sink the others', async () => {
    // A matrix row can't be CE-evaluated — the plain rows around
    // it must still get interim results.
    const rows = await interimEvaluate('1+1\\\\ x+1');
    expect(rows).toEqual([
      { ok: true, latex: '2', equalsResult: true },
      { ok: true, latex: 'x+1', equalsResult: true },
    ]);
  });

  it('splits multi-statement cells through environment-aware rows', async () => {
    // A naive split on \\\\ breaks matrix rows into bogus statements.
    const rows = await interimEvaluate('2+2\\\\ 3+3');
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.ok)).toBe(true);
  });

  it('returns [] for empty input', async () => {
    expect(await interimEvaluate('')).toEqual([]);
  });

  it('treats chained equality as an equation, not an assignment', async () => {
    // a=b=c normalizes to a multi-arg Equal — the real engine emits
    // comparisons, so the interim must not bind `a` for the rows below.
    const rows = await interimEvaluate('a=b=c\\\\ a+1');
    expect(rows).toEqual([
      { ok: true, latex: 'a=b=c' },
      { ok: true, latex: 'a+1', equalsResult: true },
    ]);
  });

  it('peels \\text{d} differentials out of the integrand', async () => {
    const rows = await interimEvaluate('\\int x^{2}\\text{d}x');
    expect(rows[0].ok).toBe(true);
    const latex = (rows[0] as { latex?: string }).latex ?? '';
    expect(latex).toContain('x^3');
    expect(latex).toContain('C');
  });

  it('peels differentials nested inside the integrand tail', async () => {
    const rows = await interimEvaluate('\\int \\sin x\\text{d}x');
    expect(rows[0].ok).toBe(true);
    expect((rows[0] as { latex?: string }).latex ?? '').toContain('\\cos(x)');
  });

  it('expands a where-block into body and condition rows', async () => {
    const rows = await interimEvaluate('x^{2}\\text{ where }x>0');
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.ok)).toBe(true);
  });

  it('infers the integration variable past named constants', async () => {
    // \int \pi x has one real free variable — Pi is a constant, not a
    // candidate (codegen's freeNames excludes it).
    const rows = await interimEvaluate('\\int \\pi x');
    expect(rows[0].ok).toBe(true);
    expect((rows[0] as { latex?: string }).latex ?? '').toContain('\\pi');
  });

  it('evaluates a matrix literal row', async () => {
    const rows = await interimEvaluate(
      '\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].ok).toBe(true);
  });

  it('renders evaluated matrices as \\begin{pmatrix}, not \\lbrack lists', async () => {
    // CE evaluates a Matrix to a List of row Lists whose serializer
    // emits \bigl\lbrack…\bigr\rbrack — MathQuill has no \lbrack
    // sized-delimiter glyph and prints "lbrack" literally. The interim
    // reboxes list-of-lists as Matrix so the grid renders.
    for (const s of [
      '\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}',
      '\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}^{-1}',
      '\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}^{T}',
      '\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}\\begin{pmatrix}5&6\\\\7&8\\end{pmatrix}',
      '\\begin{pmatrix}x&y\\\\z&w\\end{pmatrix}',
    ]) {
      const rows = await interimEvaluate(s);
      expect(rows).toHaveLength(1);
      expect(rows[0].ok).toBe(true);
      const latex = (rows[0] as { latex?: string }).latex ?? '';
      expect(latex).toContain('\\begin{pmatrix}');
      expect(latex).not.toContain('lbrack');
    }
  });

  it('resolves a matrix assignment in a later row without echoing it', async () => {
    const rows = await interimEvaluate(
      'A = \\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}\\\\ A^{-1}',
    );
    expect(rows).toHaveLength(1);
    expect((rows[0] as { latex?: string }).latex).toContain('\\begin{pmatrix}');
  });

  it('still renders flat list results with real brackets', async () => {
    // Non-matrix List results (intervals, tuples, sets) serialize with
    // \lbrack/\lbrace — map them to the delimiters MathQuill knows.
    const rows = await interimEvaluate('\\{1,2,3\\}');
    const latex = (rows[0] as { latex?: string }).latex ?? '';
    expect(latex).not.toContain('lbrace');
    expect(latex).not.toContain('lbrack');
  });

  it('suppresses rows whose result is a CE Error node', async () => {
    // \det on a scalar-bound name produces an Error tree — serializing
    // it would emit \mathtip{\error{…}} junk MathQuill can't read.
    const rows = await interimEvaluate('a = 2\\\\ \\det a');
    expect(rows).toEqual([]);
  });

  it('shows no row for a call on a skipped def', async () => {
    // \text{def} statements don't bind in the interim, so g(3) can't be
    // evaluated honestly — no row rather than a wrong one.
    expect(await interimEvaluate('\\text{def} g(x)=x^{2}\\\\ g(3)')).toEqual([]);
  });

  it('groups power bases — (2^3)^2 is 64, -2^2 squares the group', async () => {
    expect((await interimEvaluate('\\left(2^3\\right)^2'))[0])
      .toEqual({ ok: true, latex: '64', equalsResult: true });
    expect((await interimEvaluate('\\left(-2\\right)^{2}'))[0])
      .toEqual({ ok: true, latex: '4', equalsResult: true });
  });

  it('evaluates \\log like codegen — base 10', async () => {
    const latex = (await interimEvaluate('\\log(100)'))[0] as { latex?: string };
    expect(latex.latex).toBe('2');
  });

  it('keeps the binomial quotient atomic under division', async () => {
    const latex = (await interimEvaluate('1/\\binom{5}{2}'))[0] as { latex?: string };
    expect(latex.latex).toBe('\\frac{1}{10}');
  });

  it('shows no interim for extrema over a bound variable', async () => {
    // min(body, x) would compare the wrong operands — no row is better.
    expect(await interimEvaluate('\\min_{x}x^2')).toEqual([]);
    expect(await interimEvaluate('\\max_{x}x^2')).toEqual([]);
  });

  it('evaluates one-sided limits in the right direction', async () => {
    // CE reads the direction superscript — a wrong-sided or two-sided
    // guess would contradict the real engine.
    expect(await interimEvaluate('\\lim_{x\\to 0^{-}}\\frac{1}{x}')).toEqual([
      { ok: true, latex: '-\\infty', equalsResult: true },
    ]);
    expect(await interimEvaluate('\\lim_{x\\to 0^{+}}\\frac{1}{x}')).toEqual([
      { ok: true, latex: '\\infty', equalsResult: true },
    ]);
  });

  it('does not leak `name = rhs` bindings into later cells', async () => {
    // Each call gets a fresh engine — an `a = 5` in one cell can't bind
    // `a` in another's interim (CE Assign survives popScope on a shared
    // engine, which flipped earlier cells' +C to +7 in the UI).
    expect(await interimEvaluate('a = 5')).toEqual([]);
    expect(await interimEvaluate('a+1')).toEqual([
      { ok: true, latex: 'a+1', equalsResult: true },
    ]);
  });

  it('shows no interim row for a \\python cell', async () => {
    // PythonSource is a statement the interim can't evaluate — boxing
    // it would echo PythonSource(...) junk; silent-empty instead.
    expect(await interimEvaluate('\\python{x = 3\nx * 2}')).toEqual([]);
  });

  it('reserves declared names from cells above for + C letters', async () => {
    // With `C = 7` bound above, the real engine picks D for the
    // constant of integration — interim must match.
    const rows = await interimEvaluate('\\int x dx', ['C = 7']);
    const latex = (rows[0] as { latex?: string }).latex ?? '';
    expect(latex).toContain('D');
    expect(latex).not.toContain('C');
    // Unrelated names don't reserve letters.
    const rows2 = await interimEvaluate('\\int x dx', ['a = 7']);
    expect((rows2[0] as { latex?: string }).latex ?? '').toContain('C');
  });

  describe('plot statements (CE-sampled interim figure)', () => {
    const plotRow = (rows: CalcRow[]) =>
      rows[0].ok && rows[0].plot !== undefined ? rows[0].plot : undefined;

    it('samples a 1-D expression into a 1x1 scatter figure', async () => {
      const plot = plotRow(await interimEvaluate('\\text{plot} x^2'));
      expect(plot?.kind).toBe('1x1');
      expect(plot?.vars).toEqual(['x']);
      const tr = plot?.figure.data[0] as {
        type: string;
        x: number[];
        y: number[];
      };
      expect(tr.type).toBe('scatter');
      expect(tr.x).toHaveLength(600);
      expect(tr.y[0]).toBeCloseTo(100);
      expect(tr.y[300]).toBeCloseTo(0);
    });

    it('leaves gaps where the sampled value is not real-finite', async () => {
      // √x is complex for x < 0 — the left half of the [-10,10] grid
      // comes back as gaps (plotly/echarts break the trace on them).
      const plot = plotRow(await interimEvaluate('\\text{plot} \\sqrt{x}'));
      const tr = plot?.figure.data[0] as { y: number[] };
      expect(Number.isFinite(tr.y[150])).toBe(false); // x ≈ -5
      expect(tr.y[599]).toBeCloseTo(Math.sqrt(10));
    });

    it('reads a column vector as a parametric 1x2 curve', async () => {
      const plot = plotRow(
        await interimEvaluate(
          '\\text{plot} \\begin{pmatrix} \\cos t \\\\ \\sin t \\end{pmatrix}',
        ),
      );
      expect(plot?.kind).toBe('1x2');
      expect(plot?.vars).toEqual(['t']);
      const tr = plot?.figure.data[0] as { x: number[]; y: number[] };
      // Unit circle — every sample's radius is 1.
      for (let i = 0; i < tr.x.length; i += 97)
        expect(Math.hypot(tr.x[i], tr.y[i])).toBeCloseTo(1, 5);
    });

    it('reads a 3-vector as a 1x3 curve trace', async () => {
      const plot = plotRow(
        await interimEvaluate(
          '\\text{plot} \\begin{pmatrix} \\cos t \\\\ \\sin t \\\\ t \\end{pmatrix}',
        ),
      );
      expect(plot?.kind).toBe('1x3');
      const tr = plot?.figure.data[0] as { type: string; z: number[] };
      expect(tr.type).toBe('scatter3d');
      expect(tr.z[0]).toBeCloseTo(-10);
    });

    it('samples a 2-D scalar into a surface plus hidden heatmap', async () => {
      const plot = plotRow(
        await interimEvaluate('\\text{plot} x^{2}+y^{2}'),
      );
      expect(plot?.kind).toBe('2x1');
      expect(plot?.vars).toEqual(['x', 'y']);
      const types = plot?.figure.data.map((t) => t.type);
      expect(types).toEqual(['surface', 'heatmap']);
      const z = (plot!.figure.data[0] as { z: number[][] }).z;
      // Corner of the [-3,3]² grid: (-3,-3) → 18.
      expect(z[0][0]).toBeCloseTo(18);
    });

    it('reads a 2-var 3-vector as a parametric surface on the 3-D window', async () => {
      const plot = plotRow(
        await interimEvaluate(
          '\\text{plot} \\begin{pmatrix} u \\\\ v \\\\ u^2+v^2 \\end{pmatrix}',
        ),
      );
      expect(plot?.kind).toBe('2x3');
      expect(plot?.vars).toEqual(['u', 'v']);
      const tr = plot?.figure.data[0] as {
        type: string;
        x: number[][];
        y: number[][];
        z: number[][];
      };
      expect(tr.type).toBe('surface');
      // The grids are the image of [-3,3]²: (u,v)=(-3,-3) → (-3,-3,18),
      // (u,v)=(3,3) → (3,3,18).
      expect(tr.x[0][0]).toBeCloseTo(-3);
      expect(tr.y[0][0]).toBeCloseTo(-3);
      expect(tr.z[0][0]).toBeCloseTo(18);
      expect(tr.x[79][79]).toBeCloseTo(3);
      expect(tr.y[79][79]).toBeCloseTo(3);
      expect(tr.z[79][79]).toBeCloseTo(18);
    });

    it('samples a \\text{for} domain instead of the default window', async () => {
      const plot = plotRow(
        await interimEvaluate(
          '\\text{plot} x^2 \\text{ for } x \\in (0, 5)',
        ),
      );
      const tr = plot?.figure.data[0] as { x: number[]; y: number[] };
      expect(tr.x[0]).toBeCloseTo(0);
      expect(tr.x[599]).toBeCloseTo(5);
      expect(tr.y[599]).toBeCloseTo(25);
      // A two-sided chain resolves the same way; a one-sided bound
      // keeps the default end.
      const chainTr = plotRow(
        await interimEvaluate(
          '\\text{plot} x^2 \\text{ for } 0 \\le x \\le 5',
        ),
      )?.figure.data[0] as { x: number[] };
      expect(chainTr.x[599]).toBeCloseTo(5);
      const one = plotRow(
        await interimEvaluate('\\text{plot} x^2 \\text{ for } x > 0'),
      )?.figure.data[0] as { x: number[] };
      expect(one.x[0]).toBeCloseTo(0);
      expect(one.x[599]).toBeCloseTo(10);
    });

    it('applies a multi-variable domain to a parametric surface', async () => {
      const plot = plotRow(
        await interimEvaluate(
          '\\text{plot} \\begin{pmatrix} u \\cos v \\\\ u \\sin v \\\\ v \\end{pmatrix}' +
            ' \\text{ for } u \\in (0,1) \\land v \\in (0, 2\\pi)',
        ),
      );
      expect(plot?.kind).toBe('2x3');
      const tr = plot?.figure.data[0] as {
        x: number[][];
        y: number[][];
        z: number[][];
      };
      // v sweeps [0, 2π]: the (1, 2π) corner is x = cos(2π) = 1,
      // z = 2π — not the default-window corner 3cos(3)/3.
      expect(tr.x[79][79]).toBeCloseTo(1);
      expect(tr.y[79][79]).toBeCloseTo(Math.sin(2 * Math.PI));
      expect(tr.z[79][79]).toBeCloseTo(2 * Math.PI);
    });

    it('applies a (u,v) ∈ I₁×I₂ product domain and broadcasts a constant component', async () => {
      const plot = plotRow(
        await interimEvaluate(
          '\\text{plot} \\left(u,v,1\\right) \\text{ for }' +
            ' \\left(u,v\\right) \\in \\left[0,1\\right]' +
            ' \\times \\left[0,2\\pi\\right]',
        ),
      );
      expect(plot?.kind).toBe('2x3');
      const tr = plot?.figure.data[0] as {
        x: number[][];
        y: number[][];
        z: number[][];
      };
      expect(tr.x[0][0]).toBeCloseTo(0);
      expect(tr.x[79][79]).toBeCloseTo(1);
      expect(tr.y[0][0]).toBeCloseTo(0);
      expect(tr.y[79][79]).toBeCloseTo(2 * Math.PI);
      expect(tr.z[79][79]).toBeCloseTo(1);
    });

    it('reads the product domain when (a,b) lowers to a row matrix', async () => {
      // pair-matrix mode turns the membership lhs into Matrix — the
      // bounds must survive that lowering too.
      const plot = plotRow(
        await interimEvaluate(
          '\\text{plot} \\left(u,v,1\\right) \\text{ for }' +
            ' \\left(u,v\\right) \\in \\left[0,1\\right]' +
            ' \\times \\left[0,2\\pi\\right]',
          [],
          { pairTuple: 'matrix' },
        ),
      );
      const tr = plot?.figure.data[0] as {
        x: number[][];
        y: number[][];
      };
      expect(tr.x[79][79]).toBeCloseTo(1);
      expect(tr.y[79][79]).toBeCloseTo(2 * Math.PI);
    });

    it('an (a,b) paren domain gives no bounds in pair-matrix mode', async () => {
      // Under pair-matrix semantics (0,5) is a 1×2 matrix — Contains
      // membership in {0,5}, not a range.
      const plot = plotRow(
        await interimEvaluate('\\text{plot} x^2 \\text{ for } x \\in (0, 5)', [], {
          pairTuple: 'matrix',
        }),
      );
      const tr = plot?.figure.data[0] as { x: number[] };
      expect(tr.x[0]).toBeCloseTo(-10);
      expect(tr.x[599]).toBeCloseTo(10);
    });

    it('an unreadable \\text{for} condition keeps the default window', async () => {
      const plot = plotRow(
        await interimEvaluate(
          '\\text{plot} x^2 \\text{ for } x \\in \\{1,2,3\\}',
        ),
      );
      const tr = plot?.figure.data[0] as { x: number[] };
      expect(tr.x[0]).toBeCloseTo(-10);
      expect(tr.x[599]).toBeCloseTo(10);
    });

    it('stays empty for unplottable or unknowable signatures', async () => {
      // Def'd names don't bind in the interim — g(x) can't be sampled.
      expect(
        await interimEvaluate('\\text{plot} g(x)', ['\\text{def} g(x)=x^2']),
      ).toEqual([]);
      // A name bound by a cell above is unknowable to the interim.
      expect(await interimEvaluate('\\text{plot} a*x', ['a = 2'])).toEqual([]);
      // Constants / too many vars: the worker's error row lands.
      expect(await interimEvaluate('\\text{plot} 5')).toEqual([]);
      expect(
        await interimEvaluate('\\text{plot} x+y+z'),
      ).toEqual([]);
    });

    it('folds same-cell assignments before sampling', async () => {
      const rows = await interimEvaluate('a = 2\\\\ \\text{plot} a*x');
      expect(rows).toHaveLength(1);
      const plot = rows[0].ok ? rows[0].plot : undefined;
      expect(plot?.kind).toBe('1x1');
      const tr = plot?.figure.data[0] as { y: number[] };
      expect(tr.y[599]).toBeCloseTo(20);
    });
  });
});


describe('shownPrograms (generating-code block assembly)', () => {
  it('adds display capture only to result-producing statements', () => {
    const prog = calcAll(
      'a = 5',
      '\\text{def} f(x) = x^2',
      '\\text{def} g(y)',
      'h: x \\mapsto x^2',
      'a + 1',
    );
    expect(prog.cells.flatMap((c) => c.statements).map((s) =>
      s.code.includes('_mc_display_value ='),
    )).toEqual([false, false, false, false, true]);
  });

  it('shows the one executable generated program', () => {
    const prog = calcAll('a = 5', '\\text{def} f(x) = x^2', 'a + 1');
    const { code } = shownPrograms(prog);
    expect(code).toContain('_mc_display_value = clean_and_simplify(a + 1)');
    expect(code).toContain('a = sp.Integer(5)');
    expect(code).toContain('def f(x):');
    expect(code).not.toContain('sp.Eq(sp.Symbol("a"), a)');
    expect(code).not.toContain('sp.Function("f")');
  });

  it('keeps Python source verbatim and adds no implicit result capture', () => {
    const prog = calcAll('\\python{x = 3\nx * 2}');
    const { code } = shownPrograms(prog);
    expect(code).toContain('x = 3\nx * 2');
    expect(code).not.toContain('_mc_display_value');
  });

  it('splices worker-supplied code into the last cell only', () => {
    // A plot row's literal program replaces the opaque _mc_plot
    // statement in both views; rowCode indexes the last cell's
    // statements (the worker only returns rows for the cell it just
    // evaluated), so earlier cells keep their emitted text.
    const prog = calcAll('x + 1', '\\text{plot} x^2');
    const plotCode = 'fnum = sp.lambdify((x,), [x**2])\nfig.to_json()';
    const { code } = shownPrograms(prog, [plotCode]);
    expect(code).toContain(plotCode);
    // The statement call is gone — `def _mc_plot` in the runtime
    // prelude stays.
    expect(code).not.toContain('_mc_plot(x**2)');
    expect(code).toContain(plotCode);
    expect(code).not.toContain('_mc_plot(x**2)');
    expect(code).toContain('x + 1');
  });

  it('leaves earlier cells on emitted text when rows only cover the last', () => {
    const prog = calcAll('\\text{plot} x^2', 'x + 1');
    const { code } = shownPrograms(prog, ['x + 1']);
    // Cell 1's plot statement stays the opaque marker — the worker only
    // returns rows for the cell it just evaluated.
    expect(code).toContain('_mc_plot(x**2)');
    expect(code).toContain('x + 1');
  });
});

describe('calculator import-* mode (from sympy import *)', () => {
  // Same option as compileWorksheet: importAll:true (also the default)
  // emits a star import + unqualified names; the worker execs the
  // prelude itself so the namespace gets every bare name.
  const calcStar = (latex: string) =>
    compileCellForCalc({ json: parseCellLatex(latex) }, { importAll: true });
  const calcAllStar = (...latexs: string[]) =>
    compileCellsForCalc(
      latexs.map((latex) => ({ json: parseCellLatex(latex) })),
      { importAll: true },
    );

  it('is the default emission', () => {
    expect(compileCellForCalc({ json: parseCellLatex('x+1') }).prelude[0]).toBe(
      'from sympy import *',
    );
    expect(
      compileCellsForCalc([{ json: parseCellLatex('x+1') }]).prelude[0],
    ).toBe('from sympy import *');
  });

  it('emits unqualified names through the whole program', () => {
    const prog = calcStar('x + \\sin(y) + \\sqrt{2}');
    expect(prog.prelude[0]).toBe('from sympy import *');
    // Multi-name cells batch into one symbols() decl, like qualified
    // mode's sp.symbols('x y').
    expect(prog.prelude).toContain("x, y = symbols('x y')");
    expect(prog.statements).toEqual([
      { code: F('x + sin(y) + sqrt(2)'), equalsResult: true },
    ]);
  });

  it('dequalifies the runtime helper so the shown program runs standalone', () => {
    const prog = calcStar('x+1');
    const helper = prog.prelude.find((l) =>
      l.includes('def clean_and_simplify'),
    );
    expect(helper).toBeDefined();
    expect(helper).not.toContain('sp.');
    expect(helper).toContain('Poly(');
    expect(helper).toContain('simplify(');
  });

  it('emits unqualified set heads', () => {
    const prog = calcStar('\\{1,2\\} \\cup \\{3\\}');
    expect(prog.statements[0].code).toBe(
      F('Union(FiniteSet(1, 2), FiniteSet(3))'),
    );
  });

  it('emits an unqualified imageset for a function applied to a set', () => {
    const prog = calcAllStar(
      '\\text{def} f(x) = x^2',
      'f\\left(\\{1,2,3\\}\\right)',
    );
    expect(prog.cells[1].statements[0].code).toBe(
      F('imageset(Lambda(Symbol("a"), f(Symbol("a"))), FiniteSet(1, 2, 3))'),
    );
  });

  it('shared-scope defs stay unqualified down the worksheet', () => {
    const prog = calcAllStar('a = 5', 'a + 1');
    expect(prog.cells[0].statements).toEqual([
      {
        code: 'a = Integer(5)',
        silent: true,
        declaration: true,
      },
    ]);
    expect(prog.cells[1].statements).toEqual([
      { code: F('a + 1'), equalsResult: true },
    ]);
  });
});
