import { describe, expect, it } from 'vitest';
import {
  parseCellLatex,
  normalizeIR,
  latexToStatementStrings,
  extractPythonBlocks,
  NORMALIZE_RULES,
} from './ir';
import {
  compileWorksheet,
  compileCellForCalc,
  compileCellsForCalc,
} from './codegen';

// Fixture triples per the IR spec: latex -> normalized IR -> generated
// SymPy. `expectedPython` is the *cell's* def + statement lines in the
// `import sympy as sp` (qualified) mode — the emitted cellLines prepend
// the import line (cells are standalone scripts). The default
// `from sympy import *` mode emits the same lines without `sp.` — see
// the importAll describe block.
const FIXTURES: {
  latex: string;
  expectedIR?: unknown;
  expectedPython: string[];
  issues?: string[]; // expected issue message fragments
}[] = [
  {
    latex: 'x + 1',
    expectedIR: ['Add', 'x', 1],
    expectedPython: ['x = sp.Symbol("x")', 'x + 1'],
  },
  {
    latex: 'a = x + 1',
    expectedIR: ['Assign', 'a', ['Add', 'x', 1]],
    expectedPython: ['x = sp.Symbol("x")', 'a = x + 1'],
  },
  {
    latex: 'x + 1 = 2',
    expectedIR: ['Equal', ['Add', 'x', 1], 2],
    expectedPython: ['x = sp.Symbol("x")', 'sp.Eq(x + 1, 2)'],
  },
  {
    latex: '\\text{def} f(x) = x^2 + 1',
    expectedIR: ['Def', 'f', ['List', 'x'], ['Add', ['Power', 'x', 2], 1]],
    // x is a def parameter (bound), f is bound by the def itself — no defs.
    expectedPython: ['def f(x):', '    return x**2 + 1'],
  },
  {
    // Without the \text{def} marker `f(x)` is f·x — parens multiply
    // everywhere — so this is an ordinary equation.
    latex: 'f(x) = x^2 + 1',
    expectedIR: [
      'Equal',
      ['Multiply', 'f', 'x'],
      ['Add', ['Power', 'x', 2], 1],
    ],
    expectedPython: [
      "f, x = sp.symbols('f x')",
      'sp.Eq(f * x, x**2 + 1)',
    ],
  },
  {
    latex: '\\frac{x+1}{y-2}',
    expectedIR: ['Divide', ['Add', 'x', 1], ['Add', 'y', ['Negate', 2]]],
    expectedPython: ["x, y = sp.symbols('x y')", 'sp.sympify(x + 1) / sp.sympify(y - 2)'],
  },
  {
    latex: '-x + 3 - y',
    // Non-canonical Subtract folds into flat Add; input order survives.
    expectedIR: ['Add', ['Negate', 'x'], 3, ['Negate', 'y']],
    expectedPython: ["x, y = sp.symbols('x y')", '-x + 3 - y'],
  },
  {
    latex: String.raw`\displaylines{7\\ \sum_{i=1}^{3} i\\ 8\\ \prod_{k=1}^{4} k}`,
    expectedPython: [
      '7',
      '_i = sp.Dummy("i")',
      'sp.summation(_i, (_i, 1, 3))',
      '8',
      '_k = sp.Dummy("k")',
      'sp.product(_k, (_k, 1, 4))',
    ],
  },
  {
    latex: '\\int_{a}^{b} x\\,dx',
    expectedIR: ['Integrate', 'x', ['Limits', 'x', 'a', 'b']],
    expectedPython: [
      'a, b = sp.symbols(\'a b\')',
      '_x = sp.Dummy("x")',
      'sp.integrate(_x, (_x, a, b))',
    ],
  },
  {
    latex: '\\int x^2 dx',
    // Non-canonical indefinite integrals give a bare variable — folded
    // into Limits with Nothing bounds. Indefinite integrals carry the
    // constant of integration.
    expectedIR: [
      'Integrate',
      ['Power', 'x', 2],
      ['Limits', 'x', 'Nothing', 'Nothing'],
    ],
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.integrate(x**2, x) + sp.Symbol("C")',
    ],
  },
  {
    latex: '\\antid x^2 dx',
    // \antid is the boundless insertion alias for \int — ir.ts maps it
    // before ce.parse, so it compiles to the same Integrate node.
    expectedIR: [
      'Integrate',
      ['Power', 'x', 2],
      ['Limits', 'x', 'Nothing', 'Nothing'],
    ],
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.integrate(x**2, x) + sp.Symbol("C")',
    ],
  },
  {
    latex: '\\iint x^2 dx',
    // CE parses \iint natively to Integrate.
    expectedIR: [
      'Integrate',
      ['Power', 'x', 2],
      ['Limits', 'x', 'Nothing', 'Nothing'],
    ],
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.integrate(x**2, x) + sp.Symbol("C")',
    ],
  },
  {
    latex: '\\iint_{a}^{b} x\\,dx',
    expectedIR: ['Integrate', 'x', ['Limits', 'x', 'a', 'b']],
    expectedPython: [
      'a, b = sp.symbols(\'a b\')',
      '_x = sp.Dummy("x")',
      'sp.integrate(_x, (_x, a, b))',
    ],
  },
  {
    // \cdot is plain multiplication now — a real Multiply, operands in
    // user order. (The dot product lives on \bullet/\dotproduct.)
    latex: 'a \\cdot 2',
    expectedIR: ['Multiply', 'a', 2],
    expectedPython: ['a = sp.Symbol("a")', 'a * 2'],
  },
  {
    // `\bullet` is the dot product — vectors emit .dot(), scalars
    // multiply. `\dotproduct` is the insertion alias for \bullet.
    latex: '[1,2,3] \\bullet [4,5,6]',
    expectedIR: [
      'CircleMinus',
      ['List', 1, 2, 3],
      ['List', 4, 5, 6],
    ],
    expectedPython: ['sp.Matrix([1, 2, 3]).dot(sp.Matrix([4, 5, 6]))'],
  },
  {
    latex: '[1,2,3] \\dotproduct [4,5,6]',
    expectedIR: [
      'CircleMinus',
      ['List', 1, 2, 3],
      ['List', 4, 5, 6],
    ],
    expectedPython: ['sp.Matrix([1, 2, 3]).dot(sp.Matrix([4, 5, 6]))'],
  },
  {
    // \cdot is real multiplication even between vectors — bracket
    // lists wrap in sp.Matrix so `*` is a genuine matmul (a column·
    // column shape error is the honest answer, not a dot product).
    latex: '[1,2,3] \\cdot [4,5,6]',
    expectedIR: [
      'Multiply',
      ['List', 1, 2, 3],
      ['List', 4, 5, 6],
    ],
    expectedPython: ['sp.Matrix([1, 2, 3]) * sp.Matrix([4, 5, 6])'],
  },
  {
    // Implicit multiplication keeps user order too.
    latex: '2 x y',
    expectedIR: ['Multiply', 2, 'x', 'y'],
    expectedPython: ["x, y = sp.symbols('x y')", '2 * x * y'],
  },
  {
    // `u \times v` — the cross product. latex.ts rewrites \times to
    // \circledast so CE keeps it distinct from \cdot/juxtaposition:
    // vector operands emit .cross(), and scalar \times stays multiplication.
    latex: '[1,2,3] \\times [4,5,6]',
    expectedIR: [
      'CircledAst',
      ['List', 1, 2, 3],
      ['List', 4, 5, 6],
    ],
    expectedPython: ['sp.Matrix([1, 2, 3]).cross(sp.Matrix([4, 5, 6]))'],
  },
  {
    // `u \times v` on undeclared symbols — not vectors, so \times
    // flags and the statement drops (\times is never scalar
    // multiplication; \cdot or juxtaposition for that).
    latex: 'u \\times v',
    expectedIR: ['CircledAst', 'u', 'v'],
    expectedPython: ["u, v = sp.symbols('u v')"],
    issues: ['cross product needs vectors'],
  },

  {
    // pmatrix column vectors — concrete .cross() directly on the
    // emitted Matrix.
    latex:
      '\\begin{pmatrix}1\\\\2\\\\3\\end{pmatrix} \\times ' +
      '\\begin{pmatrix}4\\\\5\\\\6\\end{pmatrix}',
    expectedPython: [
      'sp.Matrix([[1], [2], [3]]).cross(sp.Matrix([[4], [5], [6]]))',
    ],
  },
  {
    // A list-bound name wraps in sp.Matrix for .cross.
    latex: 'u = [1,2,3] \\\\ u \\times [4,5,6]',
    expectedPython: ['u = [1, 2, 3]', 'sp.Matrix(u).cross(sp.Matrix([4, 5, 6]))'],
  },
  {
    // Set × set is the Cartesian product — same `*` Multiply emits.
    latex: '\\mathbb{R} \\times \\mathbb{Z}',
    expectedIR: ['CircledAst', 'RealNumbers', 'Integers'],
    expectedPython: ['sp.S.Reals * sp.S.Integers'],
  },
  {
    // Symbolic vectors declared via \mathbb{R}^{3\times1} lower through
    // .as_explicit() — MatrixSymbol has no .cross.
    latex:
      'let u \\in \\mathbb{R}^{3\\times1} \\\\ let v \\in \\mathbb{R}^{3\\times1} ' +
      '\\\\ u \\times v',
    expectedPython: [
      'u = sp.MatrixSymbol("u", 3, 1)',
      'v = sp.MatrixSymbol("v", 3, 1)',
      '(u).as_explicit().cross((v).as_explicit())',
    ],
  },
  {
    // A scalar mixed into a cross is an error — the statement drops.
    latex: 'u \\times [1,2,3]',
    expectedPython: ['u = sp.Symbol("u")'],
    issues: ['cross product needs vectors'],
  },
  {
    // \nabla \times F is the curl — the \nabla Error operand the
    // nabla-gradient rule leaves folds to the Nabla head.
    latex: '\\nabla \\times [x^2, y, z]',
    expectedIR: ['CircledAst', ['Nabla'], ['List', ['Power', 'x', 2], 'y', 'z']],
    expectedPython: [
      "x, y, z = sp.symbols('x y z')",
      'sp.Matrix([sp.diff(z, y) - sp.diff(y, z), sp.diff(x**2, z) - sp.diff(z, x), sp.diff(y, x) - sp.diff(x**2, y)])',
    ],
  },
  {
    // \nabla \cdot F is the divergence — \cdot rewrites to \bullet on
    // the way in. Literal vectors emit per-component diffs (no
    // re-emitted Matrix literal per term).
    latex: '\\nabla \\cdot [x^2, y, z]',
    expectedIR: ['CircleMinus', ['Nabla'], ['List', ['Power', 'x', 2], 'y', 'z']],
    expectedPython: [
      "x, y, z = sp.symbols('x y z')",
      "sp.diff(x**2, sp.Symbol('x')) + sp.diff(y, sp.Symbol('y')) + sp.diff(z, sp.Symbol('z'))",
    ],
  },
  {
    // A row-vector/paren-tuple field is the same 3-vector.
    latex: '\\nabla \\cdot \\begin{bmatrix}x^2&y&z\\end{bmatrix}',
    expectedPython: [
      "x, y, z = sp.symbols('x y z')",
      "sp.diff(x**2, sp.Symbol('x')) + sp.diff(y, sp.Symbol('y')) + sp.diff(z, sp.Symbol('z'))",
    ],
  },
  {
    latex: '\\nabla \\bullet [x^2, y, z]',
    expectedIR: ['CircleMinus', ['Nabla'], ['List', ['Power', 'x', 2], 'y', 'z']],
    expectedPython: [
      "x, y, z = sp.symbols('x y z')",
      "sp.diff(x**2, sp.Symbol('x')) + sp.diff(y, sp.Symbol('y')) + sp.diff(z, sp.Symbol('z'))",
    ],
  },
  {
    // `e` is Euler's constant (sp.E), never a Symbol.
    latex: 'e^x',
    expectedIR: ['Power', 'ExponentialE', 'x'],
    expectedPython: ['x = sp.Symbol("x")', 'sp.E**x'],
  },
  {
    latex: '\\sum_{i=0}^{n} i^2',
    expectedIR: ['Sum', ['Power', 'i', 2], ['Limits', 'i', 0, 'n']],
    expectedPython: [
      'n = sp.Symbol("n")',
      '_i = sp.Dummy("i")',
      'sp.summation(_i**2, (_i, 0, n))',
    ],
  },
  {
    latex: '\\prod_{k=1}^{n} k',
    expectedIR: ['Product', 'k', ['Limits', 'k', 1, 'n']],
    expectedPython: [
      'n = sp.Symbol("n")',
      '_k = sp.Dummy("k")',
      'sp.product(_k, (_k, 1, n))',
    ],
  },
  {
    // \bigcup/\bigcap compile to a comprehension — SymPy's Union/
    // Intersection take args, not bounds.
    latex: '\\bigcup_{i=1}^{n} A_i',
    expectedIR: ['BigUnion', 'A_i', ['Limits', 'i', 1, 'n']],
    expectedPython: [
      'A_i, n = sp.symbols(\'A_i n\')',
      'sp.Union(*[A_i for _i in sp.Range(1, n + 1)])',
    ],
  },
  {
    latex: '\\bigcap_{i=1}^{n} A_i',
    expectedIR: ['BigIntersection', 'A_i', ['Limits', 'i', 1, 'n']],
    expectedPython: [
      'A_i, n = sp.symbols(\'A_i n\')',
      'sp.Intersection(*[A_i for _i in sp.Range(1, n + 1)])',
    ],
  },
  {
    // `i \in S` iterates the set directly, no Range.
    latex: '\\bigcup_{i \\in S} A_i',
    expectedIR: ['BigUnion', 'A_i', ['Element', 'i', 'S']],
    expectedPython: [
      'A_i = sp.Symbol("A_i")',
      'S_ = sp.Symbol("S")',
      'sp.Union(*[A_i for _i in S_])',
    ],
  },
  {
    latex: 'A \\cup B',
    expectedIR: ['Union', 'A', 'B'],
    expectedPython: [
      "A, B = sp.symbols('A B')",
      'sp.Union(sp.FiniteSet(A), sp.FiniteSet(B))',
    ],
  },
  {
    latex: '\\lim_{x\\to 0} \\frac{\\sin x}{x}',
    // A bare \lim is two-sided — sympy's dir='+' default would silently
    // right-hand it (1/x at 0 gives oo instead of zoo).
    expectedPython: [
      '_x = sp.Dummy("x")',
      'sp.limit(sp.sympify(sp.sin(_x)) / sp.sympify(_x), _x, 0, dir=\'+-\')',
    ],
  },
  {
    latex: '\\frac{d}{dx} x^2',
    expectedIR: ['D', ['Power', 'x', 2], 'x'],
    expectedPython: ['x = sp.Symbol("x")', 'sp.diff(x**2, x)'],
  },
  {
    latex: "f'(x)",
    expectedIR: ['Apply', ['Derivative', 'f', 1], 'x'],
    expectedPython: [
      'x = sp.Symbol("x")',
      'f = sp.Function("f")',
      'sp.diff(f(x), x)',
    ],
  },
  {
    // `\D f` — the TOTAL derivative: takes no variable; for a scalar
    // field of x it is plain `diff`. `\text{D}` is what the field
    // stores after the alias.
    latex: '\\D f',
    expectedIR: ['TotalD', 'f'],
    expectedPython: [
      'x = sp.Symbol("x")',
      'f = sp.Function("f")',
      'sp.diff(f(x), x)',
    ],
  },
  {
    latex: '\\D(x*y)',
    expectedIR: ['TotalD', ['Multiply', 'x', 'y']],
    expectedPython: [
      "x, y = sp.symbols('x y')",
      'sp.Matrix([x * y]).jacobian([x, y])',
    ],
  },
  {
    // `\D^2 f` — the second total derivative.
    latex: '\\D^2 f',
    expectedIR: ['TotalD', 'f', 'Nothing', 2],
    expectedPython: [
      'x = sp.Symbol("x")',
      'f = sp.Function("f")',
      'sp.diff(f(x), x, 2)',
    ],
  },
  {
    // `\\D_x f` — a PARTIAL in x: folds to the ordinary D head, so other
    // symbols stay constants. Confusing notation, but that is how it is.
    latex: '\\D_x f',
    expectedIR: ['D', 'f', 'x'],
    expectedPython: [
      'x = sp.Symbol("x")',
      'f = sp.Function("f")',
      'sp.diff(f(x), x)',
    ],
  },
  {
    latex: '\\D_x^2 f',
    expectedIR: ['D', 'f', 'x', 2],
    expectedPython: [
      'x = sp.Symbol("x")',
      'f = sp.Function("f")',
      'sp.diff(f(x), x, 2)',
    ],
  },
  {
    latex: '\\D_t(x*y)',
    expectedIR: ['D', ['Multiply', 'x', 'y'], 't'],
    expectedPython: [
      "x, y, t = sp.symbols('x y t')",
      'sp.diff(x * y, t)',
    ],
  },
  {
    // `\frac{\D f}{\D x}` — not the total-derivative notation: flagged
    // as an error, so the statement itself is dropped.
    latex: '\\frac{\\text{D}y}{\\text{D}x}',
    expectedIR: ['TotalD', 'y', 'x'],
    expectedPython: [
      'x = sp.Symbol("x")',
      'y = sp.Function("y")',
    ],
    issues: ['not the notation'],
  },
  {
    latex: '\\frac{\\D f}{\\D x}',
    expectedIR: ['TotalD', 'f', 'x'],
    expectedPython: [
      'x = sp.Symbol("x")',
      'f = sp.Function("f")',
    ],
    issues: ['not the notation'],
  },
  {
    latex: '\\frac{\\D}{\\D x}f',
    expectedIR: ['TotalD', 'f', 'x'],
    expectedPython: [
      'x = sp.Symbol("x")',
      'f = sp.Function("f")',
    ],
    issues: ['not the notation'],
  },
  {
    // `\nabla`/`\gradient` lower to `\operatorname{grad}` pre-parse; the
    // gradient is over the canonical coordinates (x, y, z), so a
    // bare-name body reads as a field of all three.
    latex: '\\nabla f',
    expectedIR: ['Gradient', 'f'],
    expectedPython: [
      "x, y, z = sp.symbols('x y z')",
      'f = sp.Function("f")',
      'sp.Matrix([f(x, y, z)]).jacobian([x, y, z])',
    ],
  },
  {
    latex: '\\gradient f',
    expectedIR: ['Gradient', 'f'],
    expectedPython: [
      "x, y, z = sp.symbols('x y z')",
      'f = sp.Function("f")',
      'sp.Matrix([f(x, y, z)]).jacobian([x, y, z])',
    ],
  },
  {
    // `\nabla x` — the coordinate field itself: (1, 0, 0).
    latex: '\\nabla x',
    expectedIR: ['Gradient', 'x'],
    expectedPython: [
      "x, y, z = sp.symbols('x y z')",
      'sp.Matrix([x]).jacobian([x, y, z])',
    ],
  },
  {
    latex: '\\nabla (x^2+y^2)',
    expectedIR: [
      'Gradient',
      ['Add', ['Power', 'x', 2], ['Power', 'y', 2]],
    ],
    expectedPython: [
      "x, y, z = sp.symbols('x y z')",
      'sp.Matrix([x**2 + y**2]).jacobian([x, y, z])',
    ],
  },
  {
    // `\nabla^2` is laplacian, not the gradient — flagged honestly
    // rather than guessed. `\nabla \cdot F` on an opaque name can't
    // diff the field either; a concrete vector field works.
    latex: '\\nabla \\cdot F',
    expectedPython: ['F = sp.Symbol("F")'],
    issues: ['divergence needs a concrete vector field'],
  },
  {
    // A non-name "callee" is juxtaposed factors, not a call — emitting
    // `sqrt(x)(x + 1)` raised 'Pow' object is not callable in the worker.
    latex: '\\sqrt{x}(x+1)',
    expectedIR: ['Multiply', ['Sqrt', 'x'], ['Add', 'x', 1]],
    expectedPython: ['x = sp.Symbol("x")', 'sp.sqrt(x) * (x + 1)'],
  },
  {
    // `2(x+1)` hit the same bug as 'int' object is not callable.
    latex: '2(x+1)',
    expectedIR: ['Multiply', 2, ['Add', 'x', 1]],
    expectedPython: ['x = sp.Symbol("x")', '2 * (x + 1)'],
  },
  {
    latex: 'x^{2}(y+1)',
    expectedIR: ['Multiply', ['Power', 'x', 2], ['Add', 'y', 1]],
    expectedPython: ["x, y = sp.symbols('x y')", 'x**2 * (y + 1)'],
  },
  {
    // Inside an integrand: \int 1/(\sqrt{x}(x+1)) dx previously emitted
    // integrate(1/(sqrt(x)(x + 1)), x) → 'Pow' object is not callable.
    latex: '\\int \\frac{1}{\\sqrt{x}(x+1)}dx',
    expectedIR: [
      'Integrate',
      ['Divide', 1, ['Multiply', ['Sqrt', 'x'], ['Add', 'x', 1]]],
      ['Limits', 'x', 'Nothing', 'Nothing'],
    ],
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.integrate(sp.sympify(1) / (sp.sqrt(x) * (x + 1)), x) + sp.Symbol("C")',
    ],
  },
  {
    latex: '\\operatorname{foo}(x) + 1',
    expectedIR: ['Add', ['call', 'foo', 'x'], 1],
    // Unknown names become worksheet functions — sp.foo(x) would raise
    // AttributeError at eval time.
    expectedPython: [
      'x = sp.Symbol("x")',
      'foo = sp.Function("foo")',
      'foo(x) + 1',
    ],
    issues: ['unknown head "foo"'],
  },
  {
    latex: '\\mathrm{solve}(x^2 = 4, x)',
    expectedIR: ['call', 'solve', ['Equal', ['Power', 'x', 2], 4], 'x'],
    // `solve` is a real SymPy builtin — the call tier emits it sp.-bound.
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.solve(sp.Eq(x**2, 4), x)',
    ],
  },
  {
    latex: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}',
    expectedIR: ['Matrix', ['List', ['List', 'a', 'b'], ['List', 'c', 'd']]],
    expectedPython: [
      "a, b, c, d = sp.symbols('a b c d')",
      'sp.Matrix([[a, b], [c, d]])',
    ],
  },
  {
    latex: '\\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}',
    expectedPython: [
      "a, b, c, d = sp.symbols('a b c d')",
      'sp.Matrix([[a, b], [c, d]]).det()',
    ],
  },
  {
    latex:
      '\\begin{cases} x & x > 0 \\\\ -x & x \\le 0 \\end{cases}',
    // Conditions keep their written order (Greater, not flipped Less).
    expectedIR: [
      'Which',
      ['Greater', 'x', 0],
      'x',
      ['LessEqual', 'x', 0],
      ['Negate', 'x'],
    ],
    expectedPython: [
      'x = sp.Symbol("x")',
      expect.stringContaining('def _mc_piecewise(branches):'),
      '_mc_piecewise([(lambda: sp.Gt(x, 0), lambda: x), (lambda: sp.Le(x, 0), lambda: -x)])',
    ],
  },
  {
    latex: '\\binom{n}{k}',
    expectedIR: ['Binomial', 'n', 'k'],
    expectedPython: ["n, k = sp.symbols('n k')", 'sp.binomial(n, k)'],
  },
  {
    latex: '\\frac{1}{2}',
    // Non-canonical keeps Divide; codegen lowers int/int to Rational so
    // the division stays exact.
    expectedIR: ['Divide', 1, 2],
    expectedPython: ['sp.Rational(1, 2)'],
  },
  {
    latex: '\\sqrt{x} + \\sin(\\theta)',
    expectedPython: [
      "x, theta = sp.symbols('x theta')",
      'sp.sqrt(x) + sp.sin(theta)',
    ],
  },
  {
    latex: 'x \\ge 2',
    expectedIR: ['GreaterEqual', 'x', 2],
    expectedPython: ['x = sp.Symbol("x")', 'sp.Ge(x, 2)'],
  },
  {
    latex: 'x \\ne 0',
    expectedPython: ['x = sp.Symbol("x")', 'sp.Ne(x, 0)'],
  },
  {
    latex: 'a = b = c',
    expectedPython: [
      "a, b, c = sp.symbols('a b c')",
      'sp.And(sp.Eq(a, b), sp.Eq(b, c))',
    ],
  },
  {
    // Bare `a_{n+1}` collapses to just its definition line.
    latex: 'a_{n+1}',
    expectedIR: 'a_{n+1}',
    expectedPython: ['a_n_plus_1_ = sp.Symbol("a_{n+1}")'],
  },
  {
    latex: 'n!',
    expectedIR: ['Factorial', 'n'],
    expectedPython: ['n = sp.Symbol("n")', 'sp.factorial(n)'],
  },
  {
    latex: '|x|',
    expectedPython: ['x = sp.Symbol("x")', 'sp.Abs(x)'],
  },
  {
    latex: '\\ln x',
    expectedPython: ['x = sp.Symbol("x")', 'sp.log(x)'],
  },
  {
    latex: '\\log_{2} x',
    // Non-canonical Lb head folds to Log(x, 2).
    expectedIR: ['Log', 'x', 2],
    expectedPython: ['x = sp.Symbol("x")', 'sp.log(x, 2)'],
  },
  {
    // The example from the spec discussion: a cell containing just `a`
    // emits `a = sp.Symbol('a')` as its output.
    latex: 'a',
    expectedPython: ['a = sp.Symbol("a")'],
  },
  {
    // `f(x)` is f·x — parens after a bare name multiply. Calls need an
    // upright word callee (\mathrm{foo}(x)) or a \text{def}-declared name.
    latex: 'f(x)',
    expectedIR: ['Multiply', 'f', 'x'],
    expectedPython: ["f, x = sp.symbols('f x')", 'f * x'],
  },
  {
    // `a'` is a primed name, not an applied derivative — `sp.prime`
    // doesn't exist; it emits as its own symbol (a_prime_ ident so it
    // can't silently collide with `a`).
    latex: "a'",
    expectedIR: "a'",
    expectedPython: ['a_prime_ = sp.Symbol("a\'")'],
  },
  {
    latex: "x''(t)",
    expectedIR: ['Apply', ['Derivative', 'x', 2], 't'],
    expectedPython: [
      't = sp.Symbol("t")',
      'x = sp.Function("x")',
      'sp.diff(x(t), t, 2)',
    ],
  },
  {
    // \cos^{-1}(x): CE wraps the base as InverseFunction; codegen maps
    // to the arc- form. Previously emitted InverseFunction garbage.
    latex: '\\cos^{-1}(x)',
    expectedIR: ['Apply', ['InverseFunction', 'Cos'], 'x'],
    expectedPython: ['x = sp.Symbol("x")', 'sp.acos(x)'],
  },
  {
    // \det on a non-matrix emitted `3.det()` / `A.det()` — a
    // SyntaxError or wrong answer; Determinant(...) displays the form
    // and flags that it can't evaluate.
    latex: '\\det(3)',
    // sp.Determinant(non-matrix) raises TypeError at eval — a Function
    // stub displays the intended form and stays valid python.
    expectedPython: [
      'Determinant_ = sp.Function("Determinant")',
      'Determinant_(3)',
    ],
    issues: ['determinant needs a matrix'],
  },
  {
    latex: 'A^T',
    expectedPython: [
      'A = sp.MatrixSymbol("A", sp.Symbol("n", integer=True, positive=True), sp.Symbol("n", integer=True, positive=True))',
      'sp.Transpose(A)',
    ],
  },
  {
    // \left. f \right|_{lo}^{hi}: folded to EvaluateAt — the
    // substitution difference, not a mangled power.
    latex: '\\left. \\frac{x^2}{2} \\right|_{0}^{1}',
    expectedIR: ['EvaluateAt', ['Divide', ['Power', 'x', 2], 2], 0, 1],
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.sympify(x**2 / sp.sympify(2)).subs(x, 1) - sp.sympify(x**2 / sp.sympify(2)).subs(x, 0)',
    ],
  },
  {
    // \; \, spacing commands are layout, not operands — they used to
    // leak a HorizontalSpacing node into codegen.
    latex: 'x\\;y',
    expectedIR: ['Multiply', 'x', 'y'],
    expectedPython: ["x, y = sp.symbols('x y')", 'x * y'],
  },
  {
    // n!! is factorial2 in SymPy, not a `Factorial2` unknown head.
    latex: 'n!!',
    expectedPython: ['n = sp.Symbol("n")', 'sp.factorial2(n)'],
  },
  {
    latex: '\\{1, 2, 3\\}',
    expectedPython: ['sp.FiniteSet(1, 2, 3)'],
  },
  {
    latex: '\\operatorname{sign}(x)',
    expectedIR: ['Sign', 'x'],
    expectedPython: ['x = sp.Symbol("x")', 'sp.sign(x)'],
  },
  {
    // One-sided limits carry a direction arg (±1) — previously the
    // direction landed as the limit point: limit(f, 0, 1).
    latex: '\\lim_{x \\to 0^{+}} \\frac{1}{x}',
    expectedPython: [
      '_x = sp.Dummy("x")',
      'sp.limit(sp.sympify(1) / _x, _x, 0, dir=\'+\')',
    ],
  },
  {
    latex: '\\lim_{x \\to 0^{-}} \\frac{1}{x}',
    expectedPython: [
      '_x = sp.Dummy("x")',
      'sp.limit(sp.sympify(1) / _x, _x, 0, dir=\'-\')',
    ],
  },
  {
    // Comma-list subscripts keep their name — used to emit 'x_{?}'.
    latex: 'x_{i,j}',
    expectedPython: ['x_i_comma_j_ = sp.Symbol("x_{i,j}")'],
  },
  {
    // \boxed is presentational — emit the wrapped expression.
    latex: '\\boxed{x^{2}}',
    expectedPython: ['x = sp.Symbol("x")', 'x**2'],
  },
  {
    // Accent marks denote distinct variables: \hat{x} -> x_hat.
    latex: '\\hat{x} + \\vec{v}',
    expectedPython: ["x_hat, v_vec = sp.symbols('x_hat v_vec')", 'x_hat + v_vec'],
  },
  {
    // Font-styled letters mint latex-style prefixes: CE tags the letter
    // `a_upright`; the python variable reads `mathrm_a_` while the
    // Symbol's own name keeps the CE form.
    latex: '\\mathrm{a}',
    expectedPython: ['mathrm_a_ = sp.Symbol("a_upright")'],
  },
  {
    latex: '\\mathrm{a} + \\mathbf{x} + \\mathcal{A}',
    expectedPython: [
      'mathrm_a_ = sp.Symbol("a_upright")',
      'mathbf_x_ = sp.Symbol("x_bold")',
      'mathcal_A_ = sp.Symbol("A_calligraphic")',
      'mathrm_a_ + mathbf_x_ + mathcal_A_',
    ],
  },
  {
    latex: '\\mathit{u} + \\mathscr{s} + \\mathsf{v} + \\mathtt{w} + \\mathfrak{k}',
    expectedPython: [
      'mathit_u_ = sp.Symbol("u_italic")',
      'mathscr_s_ = sp.Symbol("s_script")',
      'mathsf_v_ = sp.Symbol("v_sansserif")',
      'mathtt_w_ = sp.Symbol("w_monospace")',
      'mathfrak_k_ = sp.Symbol("k_fraktur")',
      'mathit_u_ + mathscr_s_ + mathsf_v_ + mathtt_w_ + mathfrak_k_',
    ],
  },
  {
    // The tag is per name piece: `a_{\mathrm{i}}` -> `a_i_upright`.
    latex: 'a_{\\mathrm{i}}',
    expectedPython: ['a_mathrm_i_ = sp.Symbol("a_i_upright")'],
  },
  {
    latex: '\\mathrm{a}_{\\mathrm{i}}',
    expectedPython: ['mathrm_a_mathrm_i_ = sp.Symbol("a_upright_i_upright")'],
  },
  {
    // Font names bind like any symbol — \mathrm{a} = 5 assigns mathrm_a_.
    latex: '\\mathrm{a} = 5',
    expectedPython: ['mathrm_a_ = sp.Integer(5)'],
  },
  {
    latex: '\\|v\\|',
    expectedPython: ['v = sp.Symbol("v")', 'sp.Abs(v)'],
  },
  {
    // |A| of a matrix is the norm — the single-bar spelling lowers the
    // same way \|A\| does; sp.Abs would apply elementwise.
    latex:
      '\\displaylines{ A = \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix} \\\\ |A| \\\\ |A + A| }',
    expectedPython: [
      'A = sp.Matrix([[1, 2], [3, 4]])',
      '(A).norm()',
      '(A + A).norm()',
    ],
  },
  {
    latex: '|\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}|',
    expectedPython: ['(sp.Matrix([[1, 2], [3, 4]])).norm()'],
  },
  {
    // a \mid b: a divides b.
    latex: 'a \\mid b',
    expectedPython: ["b, a = sp.symbols('b a')", 'sp.Eq(sp.Mod(b, a), 0)'],
  },
  {
    // CE can't parse \underset — rewritten to \lim_{x\to0} before parse.
    latex: '\\underset{x\\to0}{\\lim} f',
    expectedPython: [
      'f = sp.Symbol("f")',
      '_x = sp.Dummy("x")',
      'sp.limit(f, _x, 0, dir=\'+-\')',
    ],
  },
  {
    // The editor serializes \lim with its own empty underscript block —
    // the rewrite fills it rather than stacking a second bound.
    latex: '\\underset{x\\to0}{\\lim_{ }} f',
    expectedPython: [
      'f = sp.Symbol("f")',
      '_x = sp.Dummy("x")',
      'sp.limit(f, _x, 0, dir=\'+-\')',
    ],
  },
  {
    // \Big( ... \Big) sizes are dropped — the parens stay an implicit
    // product, so `a\Big(b\Big)` is a·b.
    latex: 'a\\Big(b\\Big)',
    expectedPython: ["a, b = sp.symbols('a b')", 'a * b'],
  },
  {
    // \; spacing commands are stripped for codegen (implicit multiply).
    latex: 'x \\; y',
    expectedPython: ["x, y = sp.symbols('x y')", 'x * y'],
  },
  {
    latex: '\\emptyset',
    expectedPython: ['sp.EmptySet'],
  },
  {
    // \bigg|_{x=0} is the textbook "evaluated at" bar — \big* sizes are
    // stripped and the lone | wraps as \left. \right|, and an Equal bound
    // substitutes the point rather than the equation.
    latex: '\\frac{dy}{dx}\\bigg|_{x=0}',
    // dy/dx treats y as a function of x (y = sp.Function('y')) —
    // sp.diff(y(x), x) keeps the intended dy/dx reading.
    expectedPython: [
      'x = sp.Symbol("x")',
      'y = sp.Function("y")',
      'sp.sympify(sp.diff(y(x), x)).subs(x, 0)',
    ],
  },
  {
    latex: 'f\\big|_{a}^{b}',
    expectedPython: [
      "f, b, a = sp.symbols('f b a')",
      'sp.sympify(f).subs(f, b) - sp.sympify(f).subs(f, a)',
    ],
  },
  {
    // \left. \right| with an equation bound — used to emit
    // subs(x, Eq(x, a)) instead of substituting the point.
    latex: '\\left. f \\right|_{x=a}',
    expectedPython: ["f, x, a = sp.symbols('f x a')", 'sp.sympify(f).subs(x, a)'],
  },
  {
    // A primed variable is distinct from the unprimed name — the `'` must
    // survive ident mangling (x' -> x_prime_), not collapse onto `x`.
    latex: "x' + x",
    expectedPython: [
      'x = sp.Symbol("x")',
      'x_prime_ = sp.Symbol("x\'")',
      'x_prime_ + x',
    ],
  },
  {
    // Negated relation heads CE emits directly (\nmid, \nless, \ngtr)
    // emit the faithful Not(<rel>) — SymPy has no \nless builtins.
    latex: 'a \\nmid b',
    expectedPython: [
      "b, a = sp.symbols('b a')",
      'sp.Not(sp.Eq(sp.Mod(b, a), 0))',
    ],
  },
  {
    latex: 'a \\nless b',
    expectedPython: ["a, b = sp.symbols('a b')", 'sp.Not(sp.Lt(a, b))'],
  },
  {
    latex: 'a \\implies b',
    expectedPython: ["a, b = sp.symbols('a b')", 'sp.Implies(a, b)'],
  },
  {
    latex: 'a \\equiv b',
    expectedPython: ["a, b = sp.symbols('a b')", 'sp.Eq(a, b)'],
  },
  {
    // x^{\circ} is degrees — emit the radians conversion, not an
    // unknown-head flag.
    latex: 'x^{\\circ}',
    expectedPython: ['x = sp.Symbol("x")', 'x * sp.pi / 180'],
  },
  {
    // x_{-} is a subscripted name, not an unknown 'Subminus' head.
    latex: 'x_{-}',
    expectedPython: ['x_minus_ = sp.Symbol("x_{-}")'],
  },
  {
    // \min_{x} f minimizes f over x — used to emit sp.Min(_ * x * f)
    // with a garbage `_` symbol that raised NameError at runtime.
    latex: '\\min_{x} f',
    expectedPython: [
      'f = sp.Symbol("f")',
      '_x = sp.Dummy("x")',
      'sp.minimum(f, _x)',
    ],
  },
  {
    latex: '\\max_{x} f',
    expectedPython: [
      'f = sp.Symbol("f")',
      '_x = sp.Dummy("x")',
      'sp.maximum(f, _x)',
    ],
  },
  {
    // \min(x,y) keeps the elementwise sp.Min.
    latex: '\\min(x,y)',
    expectedPython: ["x, y = sp.symbols('x y')", 'sp.Min(x, y)'],
  },
  {
    // Half-open intervals map to sp.Interval; Open marks the open end.
    latex: '(a,b]',
    expectedPython: [
      "a, b = sp.symbols('a b')",
      'sp.Interval(a, b, left_open=True)',
    ],
  },
  {
    latex: '[a,b)',
    expectedPython: [
      "a, b = sp.symbols('a b')",
      'sp.Interval(a, b, right_open=True)',
    ],
  },
  {
    // \underbrace{x}_{n}: the label annotates, it isn't a subscript —
    // the statement is x + 1, not a mangled x_{n} symbol.
    latex: '\\underbrace{x+1}_{n}',
    expectedPython: ['x = sp.Symbol("x")', 'x + 1'],
  },
  {
    // \mathbb{...} number sets emit the S.* set objects, not bare
    // symbol names that raise NameError at eval time.
    latex: '\\mathbb{R}',
    expectedPython: ['sp.S.Reals'],
  },
  {
    // A let membership declares the symbol's domain.
    latex: 'let x \\in \\mathbb{R}',
    expectedPython: [
      'x = sp.Symbol("x", real=True)',
    ],
  },
  {
    // Each standard number set contributes the fullest Symbol kwargs
    // the constructor allows.
    latex: 'let x \\in \\mathbb{Z}',
    expectedPython: [
      'x = sp.Symbol("x", integer=True)',
    ],
  },
  {
    latex: 'let x \\in \\mathbb{N}',
    expectedPython: [
      'x = sp.Symbol("x", integer=True, nonnegative=True)',
    ],
  },
  {
    // Interval membership implies real=True without evaluating the bounds.
    latex: 'let x \\in (a,b]',
    expectedPython: [
      'x = sp.Symbol("x", real=True)',
    ],
  },
  {
    // A let membership leaves an assigned value in place.
    latex: '\\displaylines{ x = 1 \\\\ let x \\in (0,2] }',
    expectedPython: [
      'x = sp.Integer(1)',
    ],
  },
  {
    // \notin asserts the opposite domain — no Symbol kwargs and no
    // assuming block, only the negated Contains.
    latex: 'x \\notin \\mathbb{R}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.Not(sp.Contains(x, sp.S.Reals))',
    ],
  },
  {
    // A bare symbol is not provably a set — `x \in S` reads it as a
    // singleton `x \in {S}` rather than a TypeError or a flagged stub,
    // the same convention the set ops use (`x \cup y` -> `{x, y}`).
    latex: 'x \\in S',
    expectedPython: [
      'x = sp.Symbol("x")',
      'S_ = sp.Symbol("S")',
      'sp.Contains(x, sp.FiniteSet(S_))',
    ],
  },
  {
    latex: '\\emptyset \\cup \\mathbb{Z}',
    expectedPython: ['sp.Union(sp.EmptySet, sp.S.Integers)'],
  },
  {
    latex: 'A^{\\dagger}',
    expectedPython: [
      'A = sp.MatrixSymbol("A", sp.Symbol("n", integer=True, positive=True), sp.Symbol("n", integer=True, positive=True))',
      'sp.Adjoint(A)',
    ],
  },
  {
    // Nested parens flatten to one product — `g(f(x))` is g·f·x.
    latex: 'g(f(x))',
    expectedPython: ["g, f, x = sp.symbols('g f x')", 'g * f * x'],
  },
  {
    // Prime-set membership declares prime=True.
    latex: 'let x \\in \\mathbb{P}',
    expectedPython: [
      'x = sp.Symbol("x", prime=True)',
    ],
  },
  {
    // \mathbb{Z}^+ — CE names it PositiveIntegers; the naturals.
    latex: 'let x \\in \\mathbb{Z}^{+}',
    expectedPython: [
      'x = sp.Symbol("x", integer=True, positive=True)',
    ],
  },
  {
    // \mathbb{R}_+ — positive reals are an open interval, not an S.* set.
    latex: 'let x \\in \\mathbb{R}_{+}',
    expectedPython: [
      'x = sp.Symbol("x", positive=True)',
    ],
  },
  {
    // (x, y) is the open interval — a 2-element paren tuple behaves
    // like one, so the membership asks whether the interval is an
    // element of the real plane (evaluates False; ⊆ would be the
    // subset question).
    latex: '(x, y) \\in \\mathbb{R}^{2}',
    expectedPython: [
      "x, y = sp.symbols('x y')",
      'sp.Contains(sp.Interval(x, y, left_open=True, right_open=True), sp.S.Reals**2)',
    ],
  },
  {
    // Matrix-space membership declares a MatrixSymbol.
    latex: 'let A \\in \\mathbb{R}^{2\\times2}',
    expectedPython: [
      'A = sp.MatrixSymbol("A", 2, 2)',
    ],
  },
  {
    // Set-builder: {x | p} filters, {x ∈ D | p} a ConditionSet with base
    // set, {f(x) | x ∈ D} an ImageSet.
    latex: '\\{x : x > 0\\}',
    expectedPython: ['x = sp.Symbol("x")', 'sp.ConditionSet(x, sp.Gt(x, 0))'],
  },
  {
    latex: '\\{x \\in \\mathbb{R} : x > 0\\}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.ConditionSet(x, sp.Gt(x, 0), sp.S.Reals)',
    ],
  },
  {
    latex: '\\{x^{2} : x \\in \\mathbb{Z}\\}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.ImageSet(sp.Lambda(x, x**2), sp.S.Integers)',
    ],
  },
  {
    latex: "\\{(x,y)\\mid x+y>0\\}",
    expectedPython: [
      "x, y = sp.symbols('x y')",
      "sp.ConditionSet((x, y), sp.Gt(x + y, 0))",
    ],
  },
  {
    latex: "\\{(x,y)\\in\\mathbb{R}^2\\mid x+y>0\\}",
    expectedPython: [
      "x, y = sp.symbols('x y')",
      "sp.ConditionSet((x, y), sp.Gt(x + y, 0), sp.S.Reals**2)",
    ],
  },
  {
    latex: "\\{x+y\\mid x\\in\\{1,2\\},y\\in\\{3,4\\}\\}",
    expectedPython: [
      "x, y = sp.symbols('x y')",
      "sp.ImageSet(sp.Lambda((x, y), x + y), sp.FiniteSet(1, 2), sp.FiniteSet(3, 4))",
    ],
  },
  {
    latex: "\\{x+y\\mid x,y\\in\\mathbb{R}\\}",
    expectedPython: [
      "x, y = sp.symbols('x y')",
      "sp.ImageSet(sp.Lambda((x, y), x + y), sp.S.Reals, sp.S.Reals)",
    ],
  },
  {
    latex: "\\{(x,y)\\mid x,y\\in\\mathbb{R}\\}",
    expectedPython: [
      "x, y = sp.symbols('x y')",
      "sp.ImageSet(sp.Lambda((x, y), sp.Tuple(x, y)), sp.S.Reals, sp.S.Reals)",
    ],
  },
  {
    latex: "\\{x+y\\mid (x,y)\\in\\mathbb{R}^2\\}",
    expectedPython: [
      "x, y = sp.symbols('x y')",
      "sp.ImageSet(sp.Lambda(((x, y),), x + y), sp.S.Reals**2)",
    ],
  },
  {
    latex: "\\{x+y\\mid x\\in\\{1,2\\},y\\in\\{3,4\\},x<y\\}",
    expectedPython: [
      "x, y = sp.symbols('x y')",
      "sp.ImageSet(sp.Lambda(((x, y),), x + y), sp.ConditionSet((x, y), sp.Lt(x, y), sp.ProductSet(sp.FiniteSet(1, 2), sp.FiniteSet(3, 4))))",
    ],
  },
  {
    latex: "\\{(x,x^2)\\mid x\\in\\mathbb{R}\\}",
    expectedPython: [
      "x = sp.Symbol(\"x\")",
      "sp.ImageSet(sp.Lambda((x,), sp.Tuple(x, x**2)), sp.S.Reals)",
    ],
  },
  {
    latex: '\\{x+y\\mid (x,y)\\in\\mathbb{R}^2,x<y\\}',
    expectedPython: [
      "x, y = sp.symbols('x y')",
      'sp.ImageSet(sp.Lambda(((x, y),), x + y), sp.ConditionSet((x, y), sp.Lt(x, y), sp.S.Reals**2))',
    ],
  },
  {
    // A function applied to a set emits its image — imageset maps the
    // call elementwise (f(FiniteSet) would raise TypeError at exec).
    latex:
      '\\displaylines{\\text{def} f(x) = x^2\\\\ f\\left(\\{1,2,3\\}\\right)}',
    expectedPython: [
      'def f(x):',
      '    return x**2',
      'sp.imageset(sp.Lambda(sp.Symbol("a"), f(sp.Symbol("a"))), sp.FiniteSet(1, 2, 3))',
    ],
  },
  {
    // f'(0)/f'(\pi): sp.diff can't take a literal/constant as its
    // variable — diff at a fresh symbol, then substitute the point.
    latex: "f'(0)",
    expectedPython: [
      'a = sp.Symbol("a")',
      'f = sp.Function("f")',
      'sp.diff(f(a), a).subs(a, 0)',
    ],
  },
  {
    latex: "f'(\\pi)",
    expectedPython: [
      'a = sp.Symbol("a")',
      'f = sp.Function("f")',
      'sp.diff(f(a), a).subs(a, sp.pi)',
    ],
  },
  {
    // Chained relations emit the pairwise And — a right-nested
    // Less(x, Less(y, z)) used to emit Lt(x, Lt(y, z)) and raise
    // TypeError inside SymPy's argsort.
    latex: 'x < y < z',
    expectedPython: [
      "x, y, z = sp.symbols('x y z')",
      'sp.And(sp.Lt(x, y), sp.Lt(y, z))',
    ],
  },
  {
    latex: 'a \\ne b \\ne c',
    expectedPython: [
      "a, b, c = sp.symbols('a b c')",
      'sp.And(sp.Ne(a, b), sp.Ne(b, c))',
    ],
  },
  {
    latex: '1 \\le x < 3',
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.And(sp.Le(1, x), sp.Lt(x, 3))',
    ],
  },
  {
    // \sup_{x} f — no sp.Supremum exists; keep the readable stub.
    latex: '\\sup_{x} f',
    expectedPython: [
      "f, x = sp.symbols('f x')",
      'Supremum = sp.Function("Supremum")',
      'Supremum(f, x)',
    ],
    issues: ['Supremum'],
  },
  {
    // \min_{x \ge 0} x^2 — a relational underscript becomes the
    // optimization domain Interval.
    latex: '\\min_{x \\ge 0} x^{2}',
    expectedPython: [
      '_x = sp.Dummy("x")',
      'sp.minimum(_x**2, _x, sp.Interval(0, sp.oo))',
    ],
  },
  {
    // \min_{x} f(x) — `f(x)` is f·x, so the body is the product f*x.
    latex: '\\min_{x} f(x)',
    expectedPython: [
      'f = sp.Symbol("f")',
      '_x = sp.Dummy("x")',
      'sp.minimum(f * _x, _x)',
    ],
  },
  {
    // \dot{x} parses as D(x, t) — x is a function of t, so it emits
    // diff(x(t), t) rather than an independence-zero derivative.
    latex: '\\dot{x}',
    expectedPython: [
      't = sp.Symbol("t")',
      'x = sp.Function("x")',
      'sp.diff(x(t), t)',
    ],
  },
  {
    // Nested indefinite integrals take +C per level — an inner
    // constant integrates into a real term (f·x²/2 + C·x + D).
    latex: '\\int\\int f dx dx',
    expectedPython: [
      "f, x = sp.symbols('f x')",
      'sp.integrate(sp.integrate(f, x) + sp.Symbol("C"), x) + sp.Symbol("D")',
    ],
  },
  {
    // \overline{z} maps onto sp.conjugate — not a Conjugate stub.
    latex: '\\overline{z}',
    expectedPython: ['z = sp.Symbol("z")', 'sp.conjugate(z)'],
  },
  {
    // \Re / \Im / \arg operator names hit the sp.re/im/arg builtins.
    latex: '\\Re z',
    expectedPython: ['z = sp.Symbol("z")', 'sp.re(z)'],
  },
  {
    latex: '\\overbrace{a+b}^{c}',
    expectedPython: ["a, b = sp.symbols('a b')", 'a + b'],
  },
  {
    // \tilde{t}: CE calls the accent OverTilde — the suffix map's
    // lowercase 'Overtilde' key never matched and emitted a stub.
    latex: '\\tilde{t}',
    expectedPython: ['t_tilde = sp.Symbol("t_tilde")'],
  },
  {
    latex: 'e^{i\\pi}',
    expectedPython: ['sp.E**(sp.I * sp.pi)'],
  },
  {
    // \min_{i=1}^{n}: the sub+sup underscript folds into
    // Power(Equal(i,1),n) — an integer index range (like \sum bounds),
    // NOT a real interval. Symbolic bounds can't be iterated by sympy,
    // so it degrades to a flagged Minimum stub over sp.Range.
    latex: '\\min_{i=1}^{n} i^{2}',
    expectedPython: [
      'n = sp.Symbol("n")',
      'Minimum = sp.Function("Minimum")',
      '_i = sp.Dummy("i")',
      'Minimum(_i**2, _i, sp.Range(1, n + 1))',
    ],
    issues: ['symbolic i=lo..hi range'],
  },
  {
    // \min_{i=1}^{10}: concrete integer bounds emit Min over the
    // substituted values — the integer-domain minimum, not the
    // continuous sp.minimum over a real interval.
    latex: '\\min_{i=1}^{10} i^{2}',
    expectedPython: ['sp.Min(*[_i**2 for _i in sp.Range(1, 11)])'],
  },
  {
    // (x,y) = (1,2): a symbol-tuple target unpacks — previously emitted
    // sp.Eq([x,y],[1,2]) which SympifyError'd on the python lists.
    latex: '(x,y) = (1,2)',
    expectedPython: ['x, y = [sp.Integer(1), sp.Integer(2)]'],
  },
  {
    // A paren tuple with 3+ elements is a 1×n row matrix — the same
    // shape a one-row pmatrix literal lowers to.
    latex: '(a,b,c)',
    expectedPython: [
      "a, b, c = sp.symbols('a b c')",
      'sp.Matrix([[a, b, c]])',
    ],
  },
  {
    // An assigned tuple binds a matrix name — later statements take
    // matrix-op paths.
    latex: 'v = (a,b,c)',
    expectedPython: [
      "a, b, c = sp.symbols('a b c')",
      'v = sp.Matrix([[a, b, c]])',
    ],
  },
  {
    // A 2-element paren tuple is the open interval — same Interval
    // node CE mints for `x \in (a,b)`.
    latex: '(a,b)',
    expectedPython: [
      "a, b = sp.symbols('a b')",
      'sp.Interval(a, b, left_open=True, right_open=True)',
    ],
  },
  {
    // A bracket list is not a tuple — stays a python list.
    latex: '[a,b,c]',
    expectedPython: [
      "a, b, c = sp.symbols('a b c')",
      '[a, b, c]',
    ],
  },
  {
    // A bare comma list (no parens) stays a python list — CE marks it
    // with a ',' delimiter rather than '(,)'.
    latex: 'a,b,c',
    expectedPython: [
      "a, b, c = sp.symbols('a b c')",
      '[a, b, c]',
    ],
  },
  {
    // (x,y,z) = (a,b,c): the paren-tuple rhs still unpacks from its
    // element list.
    latex: '(x,y,z) = (a,b,c)',
    expectedPython: [
      "a, b, c = sp.symbols('a b c')",
      'x, y, z = [a, b, c]',
    ],
  },
  {
    // (a,b,c)^T transposes the row matrix — previously SympifyError'd
    // on the python list.
    latex: '(a,b,c)^T',
    expectedPython: [
      "a, b, c = sp.symbols('a b c')",
      'sp.Matrix([[a, b, c]]).T',
    ],
  },
  {
    // A tuple member of a finite-domain membership splats its elements
    // — x ∈ (a,b,c) reads as x ∈ {a,b,c}.
    latex: 'x \\in (a,b,c)',
    expectedPython: [
      "x, a, b, c = sp.symbols('x a b c')",
      'sp.Contains(x, sp.FiniteSet(*sp.Matrix([[a, b, c]])))',
    ],
  },
  {
    // A juxtaposed tuple keeps its matrix value — u·(a,b,c) is scalar
    // times row matrix, not u·a·b·c. (\cdot is plain multiplication;
    // the tuple was already a row-matrix node.)
    latex: 'u \\cdot (a,b,c)',
    expectedPython: [
      "u, a, b, c = sp.symbols('u a b c')",
      'u * sp.Matrix([[a, b, c]])',
    ],
  },
  {
    // Juxtaposition multiplies by the tuple's value: f(x,y) is f times
    // the open interval, not f·x·y.
    latex: 'f(x,y)',
    expectedPython: [
      "f, x, y = sp.symbols('f x y')",
      'f * sp.Interval(x, y, left_open=True, right_open=True)',
    ],
  },
  {
    // \widehat{AB}: CE reads the decoration as Arc(A,B); previously the
    // two-arg form emitted the bare product A*B with no mark.
    latex: '\\widehat{AB}',
    expectedPython: ['AB_arc = sp.Symbol("AB_arc")'],
  },
  {
    // A matrix integrand's constant is a same-shape MatrixSymbol —
    // `Matrix + Symbol` is a TypeError.
    latex: '\\int \\begin{pmatrix} x & 0 \\\\ 0 & x \\end{pmatrix} dx',
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.integrate(sp.Matrix([[x, 0], [0, x]]), x) + sp.MatrixSymbol("C", 2, 2)',
    ],
  },
  {
    // A \in R^{mxn}-declared name as integrand → MatrixSymbol constant
    // with the declared dims.
    latex:
      '\\displaylines{let A \\in \\mathbb{R}^{2\\times2} \\\\ \\int A\\;dx}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'A = sp.MatrixSymbol("A", 2, 2)',
      'sp.integrate(A, x) + sp.MatrixSymbol("C", 2, 2)',
    ],
  },
  {
    // x' = 1 assigns a primed variable — functionDefShape used to match
    // the Prime(x) shape and emit `def Prime(x): return 1`.
    latex: "x' = 1",
    expectedPython: ['x_prime_ = sp.Integer(1)'],
  },
  {
    // S^{-} / S^{*} / S^{\times}: decorated standard sets map to real
    // SymPy — Intersect/Complement — not Adjoint or call stubs.
    latex: 'x \\in \\mathbb{Z}^{-}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.Contains(x, sp.Intersection(sp.S.Integers, sp.Interval.open(-sp.oo, 0)))',
    ],
  },
  {
    latex: 'x \\in \\mathbb{Z}^{*}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.Contains(x, sp.Complement(sp.S.Integers, sp.FiniteSet(0)))',
    ],
  },
  {
    latex: 'x \\in \\mathbb{R}^{\\times}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.Contains(x, sp.Complement(sp.S.Reals, sp.FiniteSet(0)))',
    ],
  },
  {
    // x := y := 5 — a nested Assign isn't a value (sp.Assign doesn't
    // exist); it flattens to sequential statements.
    latex: 'x := y := 5',
    expectedPython: ['y = sp.Integer(5)', 'x = y'],
  },
  {
    // \dot{x} = f(x) is an ODE — the D operator must not read as a
    // function name; `f(x)` is f·x, and depvar x emits x(t).
    latex: '\\dot{x} = f(x)',
    expectedPython: [
      "t, f = sp.symbols('t f')",
      'x = sp.Function("x")',
      'sp.Eq(sp.diff(x(t), t), f * x(t))',
    ],
  },
  {
    latex: '\\frac{dy}{dx} = 0',
    expectedPython: [
      'x = sp.Symbol("x")',
      'y = sp.Function("y")',
      'sp.Eq(sp.diff(y(x), x), 0)',
    ],
  },
  {
    // \operatorname{sqrt}/factorial/etc. resolve to real SymPy builtins
    // rather than worksheet-Function stubs.
    latex: '\\operatorname{sqrt}(2)',
    expectedPython: ['sp.sqrt(2)'],
  },
  {
    // `f: x \mapsto x^2` is a named function declaration — bind it like
    // f(x) = x^2 instead of emitting a bare lambda that loses the name.
    latex: 'f: x \\mapsto x^2',
    expectedPython: ['def f(x):', '    return x**2'],
  },
  {
    // `g: (x,y) \mapsto x+y` — the Colon-typed declaration shape.
    latex: 'g: (x,y) \\mapsto x+y',
    expectedPython: ['def g(x, y):', '    return x + y'],
  },
  {
    // `(x \mapsto x^2)(3)` applies the lambda — `(lambda x: x**2)(3)`,
    // not `(lambda ...) * 3` (TypeError).
    latex: '(x \\mapsto x^2)(3)',
    expectedPython: ['x = sp.Symbol("x")', 'sp.Lambda(x, x**2)(3)'],
  },
  {
    // A bare-point eval bound on a multi-free body names the actual
    // fallback var (x) — and an `x=a` bound pins the var explicitly so
    // no infer note fires (\dot{x}|_{t=0} subs t, not "w.r.t. x").
    latex: '\\left. x + y \\right|_{0}',
    expectedPython: ["x, y = sp.symbols('x y')", 'sp.sympify(x + y).subs(x, 0)'],
    issues: ['evaluated w.r.t. x'],
  },
  {
    // `f(x) = x^2` is an equation now — `f(3)` is f·3, not a call.
    latex: '\\displaylines{f(x) = x^2 \\\\ f(3)}',
    expectedPython: [
      "f, x = sp.symbols('f x')",
      'sp.Eq(f * x, x**2)',
      'f * 3',
    ],
  },
  {
    // Same for g — both lines are ordinary multiply/equation forms.
    latex: '\\displaylines{g(3) \\\\ g(x) = x+1}',
    expectedPython: [
      "g, x = sp.symbols('g x')",
      'g * 3',
      'sp.Eq(g * x, x + 1)',
    ],
  },
  {
    // sp.gcd takes exactly two terms — a third arg lands in *gens and
    // raises on numbers. The list form folds over all terms.
    latex: '\\gcd(6,9,15)',
    expectedPython: ['sp.gcd([6, 9, 15])'],
  },
  {
    // sp.multinomial doesn't exist — degrade to a worksheet Function
    // stub (flagged) instead of an AttributeError.
    latex: '\\mathrm{multinomial}(2,3,1)',
    expectedPython: [
      'multinomial = sp.Function("multinomial")',
      'multinomial(2, 3, 1)',
    ],
    issues: ['unknown head "multinomial"'],
  },
  {
    // a \equiv b \pmod{m} — SymPy has no congruence relation;
    // Test divisibility of the difference.
    latex: '5 \\equiv 2 \\pmod{3}',
    expectedPython: ['sp.Eq(sp.Mod(5 - 2, 3), 0)'],
  },
  {
    // \mathrm{otherwise} in a cases condition is the default branch —
    // emit True, not a symbolic condition that can never fire.
    latex:
      'f(x) = \\begin{cases} x^2 & x > 0 \\\\ 0 & \\mathrm{otherwise} \\end{cases}',
    expectedPython: [
      "f, x = sp.symbols('f x')",
      expect.stringContaining('def _mc_piecewise(branches):'),
      'sp.Eq(f * x, _mc_piecewise([(lambda: sp.Gt(x, 0), lambda: x**2), (lambda: True, lambda: 0)]))',
    ],
  },
  {
    // \text{if } inside a cases condition fuses into an InvisibleOperator
    // application — unwrap it so the condition is the plain relation.
    latex:
      '\\begin{cases} x & \\text{if } x > 0 \\\\ -x & \\text{otherwise} \\end{cases}',
    expectedPython: [
      'x = sp.Symbol("x")',
      expect.stringContaining('def _mc_piecewise(branches):'),
      '_mc_piecewise([(lambda: sp.Gt(x, 0), lambda: x), (lambda: True, lambda: -x)])',
    ],
  },
  {
    // sp.multinomial doesn't exist — degrade to a worksheet Function
    // stub (flagged) instead of an AttributeError.
    latex: '\\mathrm{multinomial}(2,3,1)',
    expectedPython: [
      'multinomial = sp.Function("multinomial")',
      'multinomial(2, 3, 1)',
    ],
    issues: ['unknown head "multinomial"'],
  },
  {
    // \operatorname{nCk}(n,k) is unambiguous — real SymPy binomial.
    latex: '\\mathrm{nCk}(5,2)',
    expectedPython: ['sp.binomial(5, 2)'],
  },
  {
    // \operatorname{perm}(n,k) / nPr — falling factorial.
    latex: '\\mathrm{perm}(5,2)',
    expectedPython: ['sp.ff(5, 2)'],
  },
  {
    // Real SymPy functions reach through \operatorname: sp.nextprime etc.
    latex: '\\mathrm{nextprime}(5)',
    expectedPython: ['sp.nextprime(5)'],
  },
  {
    // A matrix bound by an earlier statement supports .det()/.norm()/
    // .trace() — Determinant(A) on a scalar would be wrong, but A is a
    // worksheet-declared Matrix.
    latex:
      'A = \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix} \\\\ \\det(A) \\\\ \\mathrm{trace}(A)',
    expectedPython: [
      'A = sp.Matrix([[1, 2], [3, 4]])',
      'sp.Determinant(A)',
      '(A).trace()',
    ],
  },
  {
    // \mathrm{trace}(A) fused to a matrix literal is a method call, not
    // `trace * Matrix`. A symbol operand is an honest stub — sp.trace
    // raises TypeError on non-matrices.
    latex: '\\mathrm{trace}(\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix})',
    expectedPython: ['(sp.Matrix([[1, 2], [3, 4]])).trace()'],
  },
  {
    latex: '\\mathrm{rank}(\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix})',
    expectedPython: ['(sp.Matrix([[1, 2], [3, 4]])).rank()'],
  },
  {
    // I_<n> with a whole-number subscript is the n×n identity.
    latex: 'I_3',
    expectedPython: ['sp.eye(3)'],
  },
  {
    latex: 'I_{12}',
    expectedPython: ['sp.eye(12)'],
  },
  {
    // Non-integer/bare-I subscripts keep plain symbols; an explicit
    // `I_3 = …` binding wins over the identity reading.
    latex: '\\displaylines{ I_n \\\\ I_3 = 5 \\\\ I_3 + 1 }',
    expectedPython: ['I_n = sp.Symbol("I_n")', 'I_3 = sp.Integer(5)', 'I_3 + 1'],
  },
  {
    // The identity name behaves like a matrix literal for the matrix
    // ops: .det()/.T evaluate, tr/rank take the matrix paths.
    latex:
      'I_3 + \\begin{pmatrix}1&0\\\\0&1\\end{pmatrix} \\\\ \\det(I_3) \\\\ I_3^T \\\\ \\mathrm{tr}(I_3) \\\\ \\det(I_2+I_3)',
    expectedPython: [
      'sp.eye(3) + sp.Matrix([[1, 0], [0, 1]])',
      'sp.eye(3).det()',
      'sp.eye(3).T',
      'sp.Trace(sp.eye(3))',
      '(sp.eye(2) + sp.eye(3)).det()',
    ],
  },
  {
    // A matrix-valued expression is still a matrix argument — det on a
    // sum of literals evaluates, not "the argument isn't one".
    latex:
      '\\det\\left(\\begin{pmatrix}0&0\\\\0&0\\end{pmatrix}+\\begin{pmatrix}9&9\\\\9&9\\end{pmatrix}\\right)',
    expectedPython: [
      '(sp.Matrix([[0, 0], [0, 0]]) + sp.Matrix([[9, 9], [9, 9]])).det()',
    ],
  },
  {
    // det/trace/inverse/transpose exist on sympy MatrixExpr, so they
    // emit on symbolic matrix expressions too; rank joins them —
    // concreteMatrix sees through matrix-bound names.
    latex:
      'A = \\begin{pmatrix} 1 & 0 \\\\ 0 & 1 \\end{pmatrix} \\\\ B = \\begin{pmatrix} 2 & 0 \\\\ 0 & 2 \\end{pmatrix} \\\\ \\det(A+B) \\\\ \\mathrm{tr}(A+B) \\\\ \\mathrm{inverse}(A+B) \\\\ \\mathrm{transpose}(A+B) \\\\ \\mathrm{rank}(A+B)',
    expectedPython: [
      'A = sp.Matrix([[1, 0], [0, 1]])',
      'B = sp.Matrix([[2, 0], [0, 2]])',
      '(A + B).det()',
      'sp.Trace((A + B))',
      '(A + B).inv()',
      '(A + B).T',
      '(A + B).rank()',
    ],
  },
  {
    // The \tr alias stores \mathrm{tr} — same lowering as \mathrm{trace}.
    latex: '\\mathrm{tr}(\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix})',
    expectedPython: ['(sp.Matrix([[1, 2], [3, 4]])).trace()'],
  },
  {
    // A bare name under a matrix word-op mints a MatrixSymbol (the
    // \det A convention) instead of a `word(M)` Function stub.
    latex: '\\mathrm{trace}(M)',
    expectedPython: [
      'M = sp.MatrixSymbol("M", sp.Symbol("n", integer=True, positive=True), sp.Symbol("n", integer=True, positive=True))',
      'sp.Trace(M)',
    ],
  },
  {
    // `\mathrm{eigenvects}(A)` on a bare name — same MatrixSymbol mint,
    // concrete-only methods lower through .as_explicit().
    latex: '\\mathrm{eigenvects}(A)',
    expectedPython: [
      'A = sp.MatrixSymbol("A", sp.Symbol("n", integer=True, positive=True), sp.Symbol("n", integer=True, positive=True))',
      '(A).as_explicit().eigenvects()',
    ],
  },
  {
    // The juxtaposed form folds to the same call.
    latex: '\\mathrm{eigenvects} A',
    expectedPython: [
      'A = sp.MatrixSymbol("A", sp.Symbol("n", integer=True, positive=True), sp.Symbol("n", integer=True, positive=True))',
      '(A).as_explicit().eigenvects()',
    ],
  },
  {
    // `\ker` is the kernel — CE files it as Kernel; it lowers to
    // .nullspace() like \mathrm{nullspace}.
    latex: '\\ker A',
    expectedPython: [
      'A = sp.MatrixSymbol("A", sp.Symbol("n", integer=True, positive=True), sp.Symbol("n", integer=True, positive=True))',
      '(A).as_explicit().nullspace()',
    ],
  },
  {
    latex: '\\ker(\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix})',
    expectedPython: ['(sp.Matrix([[1, 2], [3, 4]])).nullspace()'],
  },
  {
    // I_n lowers to sp.eye(n) — already a concrete matrix, so no
    // .as_explicit() (MutableDenseMatrix has no such method).
    latex: '\\ker I_{2}',
    expectedPython: ['(sp.eye(2)).nullspace()'],
  },
  {
    // A name already bound to a scalar flags an error — the broken
    // statement emits nothing (the Function decl is minted while
    // emitting, before the flag lands).
    latex: 'x = 5 \\\\ \\mathrm{rank}(x)',
    expectedPython: ['rank = sp.Function("rank")', 'x = sp.Integer(5)'],
    issues: ['rank needs a matrix'],
  },
  {
    // M^{\mathrm{T}} reads as transpose — CE wraps the text superscript
    // as a __unit__ node.
    latex: 'M^{\\mathrm{T}}',
    expectedPython: [
      'M = sp.MatrixSymbol("M", sp.Symbol("n", integer=True, positive=True), sp.Symbol("n", integer=True, positive=True))',
      'sp.Transpose(M)',
    ],
  },
  {
    // `A.is_subset(B)` returns None on undecidable operands — a `Not`
    // wrap raised AttributeError on `sp.Not(None)`. Subset relations
    // lower through `Union(A,B) == B` (+ `A != B` when strict), which
    // always yields a Boolean.
    latex: '\\{1\\} \\subseteq \\{1,2\\}',
    expectedPython: [
      'sp.Eq(sp.Union(sp.FiniteSet(1), sp.FiniteSet(1, 2)), sp.FiniteSet(1, 2))',
    ],
  },
  {
    latex: '\\mathbb{Z} \\subset \\mathbb{R}',
    expectedPython: [
      'sp.And(sp.Eq(sp.Union(sp.S.Integers, sp.S.Reals), sp.S.Reals), sp.Ne(sp.S.Integers, sp.S.Reals))',
    ],
  },
  {
    // sympy has no set-typed symbol, so `A ⊆ B` on non-set operands
    // can't name two unknown sets — error rather than emitting the
    // singleton (membership) reading.
    latex: 'A \\nsubseteq B',
    expectedPython: ["A, B = sp.symbols('A B')"],
    issues: ['subset/superset needs concrete set operands'],
  },
  {
    // A D-operator-declared name is a function of the variable — later
    // bare references emit the applied form: `x + t` / `f(x)` on an
    // UndefinedFunction raise TypeError in the worker.
    latex: 'D(x,t) = x + t',
    expectedPython: [
      't = sp.Symbol("t")',
      'x = sp.Function("x")',
      'sp.Eq(sp.diff(x(t), t), x(t) + t)',
    ],
  },
  {
    latex: '\\frac{dy}{dx} = ky',
    expectedPython: [
      "x, k = sp.symbols('x k')",
      'y = sp.Function("y")',
      'sp.Eq(sp.diff(y(x), x), k * y(x))',
    ],
  },
  {
    // A declared function name in call-arg position is the unapplied
    // function — `\mathrm{foo}(f)` emits the eta form
    // `sp.Lambda(x, f(x))` (the bare name can't sympify; `f(x)` would
    // read as the composition arg evaluated at x).
    latex: '\\displaylines{\\text{def} f(x) = x^2 \\\\ \\mathrm{foo}(f)}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'foo = sp.Function("foo")',
      'def f(x):',
      '    return x**2',
      'foo(sp.Lambda(x, f(x)))',
    ],
    issues: ['unknown head "foo"'],
  },
  {
    latex: '\\displaylines{\\text{def} f(x) = x^2 \\\\ \\sin(f)}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'def f(x):',
      '    return x**2',
      'sp.sin(sp.Lambda(x, f(x)))',
    ],
  },
  {
    // Multi-arg signatures eta-expand over the tuple; `f + 1` stays
    // applied (`f(x) + 1`) — arithmetic position is the pointwise
    // reading, not a function value.
    latex: '\\displaylines{\\text{def} f(x,y) = x+y \\\\ \\mathrm{foo}(f)}',
    expectedPython: [
      "x, y = sp.symbols('x y')",
      'foo = sp.Function("foo")',
      'def f(x, y):',
      '    return x + y',
      'foo(sp.Lambda((x, y), f(x, y)))',
    ],
    issues: ['unknown head "foo"'],
  },
  {
    // `x \in S^{+}` — the S ∩ (0,∞) reading only holds when S is ℝ or
    // ℤ; on any other operand `^{+}` is the pseudoinverse, which sympy
    // can't take on an abstract matrix (no sp.pinv, MatrixSymbol has
    // no pinv) — flag and drop.
    latex: 'x \\in \\mathbb{S}^{+}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'S_doublestruck = sp.MatrixSymbol("S_doublestruck", sp.Symbol("n", integer=True, positive=True), sp.Symbol("n", integer=True, positive=True))',
    ],
    issues: ["sympy doesn't support pinv for abstract matrices"],
  },
  {
    // `x \in A^{+}` with a concrete matrix — the pinv is real, so
    // membership emits as the singleton ({A⁺} — x = A⁺).
    latex: '\\displaylines{A = \\begin{pmatrix}1&0\\\\0&1\\end{pmatrix} \\\\ x \\in A^{+}}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'A = sp.Matrix([[1, 0], [0, 1]])',
      'sp.Contains(x, sp.FiniteSet((A).pinv()))',
    ],
  },
  {
    latex: '\\displaylines{A = \\begin{pmatrix}1&0\\\\0&1\\end{pmatrix} \\\\ A^{+}}',
    expectedPython: ['A = sp.Matrix([[1, 0], [0, 1]])', '(A).pinv()'],
  },
  {
    // sympy has no symbolic pinv — a bare `A^{+}` flags rather than
    // emitting a plausible AttributeError (`(A).pinv()` crashes on
    // Symbol AND MatrixSymbol).
    latex: 'A^{+}',
    expectedPython: [
      'A = sp.MatrixSymbol("A", sp.Symbol("n", integer=True, positive=True), sp.Symbol("n", integer=True, positive=True))',
    ],
    issues: ["sympy doesn't support pinv for abstract matrices"],
  },
  {
    // sympy 1.14 has no quantifier objects — the predicate is the
    // emitted form. `∀x, p` (no domain) emits p itself.
    latex: '\\forall x: x>0',
    expectedPython: ['x = sp.Symbol("x")', 'sp.Gt(x, 0)'],
  },
  {
    // `∀x∈S, p` is "False isn't in the predicate's image" (vacuous
    // truth included); `∃x∈S, p` is "True is in the image". The
    // imageset check carries evaluate=False — the eager containment
    // solve raises TypeError on Boolean elements.
    latex: '\\forall x \\in \\mathbb{R}, x > x + 1',
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.Not(sp.Contains(sp.false, sp.ImageSet(sp.Lambda(x, sp.Gt(x, x + 1)), sp.S.Reals), evaluate=False))',
    ],
  },
  {
    latex: '\\exists x \\in \\mathbb{R}, x^{2}=2',
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.Contains(sp.true, sp.ImageSet(sp.Lambda(x, sp.Eq(x**2, 2)), sp.S.Reals), evaluate=False)',
    ],
  },
  {
    // Finite-set domains iterate so the answer evaluates at exec —
    // `∀x∈A, p` → `And(*(p.subs(x, e) for e in A))`, `∃` → Or. Names
    // bound to a Set literal (A = {1,2,4}) iterate the same way.
    latex: '\\forall x \\in \\{1,2\\}, x>0',
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.And(*[(sp.Gt(x, 0)).subs(x, _e) for _e in sp.FiniteSet(1, 2)])',
    ],
  },
  {
    latex: '\\exists x \\in \\{1,2\\}, x^{2}=4',
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.Or(*[(sp.Eq(x**2, 4)).subs(x, _e) for _e in sp.FiniteSet(1, 2)])',
    ],
  },
  {
    latex: '\\displaylines{A=\\{1, 2, 4\\}\\\\ \\forall x\\in A,\\ x>0}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'A = sp.FiniteSet(1, 2, 4)',
      'sp.And(*[(sp.Gt(x, 0)).subs(x, _e) for _e in A])',
    ],
  },
  {
    // `I = [a,b]` / `I = (a,b)` binds an Interval, not a list — CE
    // only mints Interval in membership context, so a 2-element List
    // (or Delimiter(Sequence)) bind is rewritten at parse, brackets
    // deciding openness. Infinite domain → imageset check, not
    // iteration.
    latex: '\\displaylines{I=[0,1]\\\\ \\forall x\\in I,\\ x>0}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'I_ = sp.Interval(0, 1)',
      'sp.Not(sp.Contains(sp.false, sp.ImageSet(sp.Lambda(x, sp.Gt(x, 0)), I_), evaluate=False))',
    ],
  },
  {
    latex: '\\displaylines{I=(1,2)\\\\ x\\in I}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'I_ = sp.Interval(1, 2, left_open=True, right_open=True)',
      'sp.Contains(x, I_)',
    ],
  },
  {
    latex: '\\displaylines{I=[1,2)\\\\ x\\in I}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'I_ = sp.Interval(1, 2, right_open=True)',
      'sp.Contains(x, I_)',
    ],
  },
  {
    // A 3+-element bracket list stays a python list — finite and
    // iterable for quantifiers; Contains/set ops splat it as
    // `FiniteSet(*B)` (`FiniteSet(B)` on a list raises TypeError).
    latex: '\\displaylines{B=[1,2,3]\\\\ \\forall x\\in B,\\ x>0}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'B = [1, 2, 3]',
      'sp.And(*[(sp.Gt(x, 0)).subs(x, _e) for _e in B])',
    ],
  },
  {
    latex: '\\displaylines{B=[1,2,3]\\\\ x\\in B}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'B = [1, 2, 3]',
      'sp.Contains(x, sp.FiniteSet(*B))',
    ],
  },
  {
    // A bare `[a,b]` is the same closed interval `I = [a,b]` binds —
    // CE only mints Interval in set context (`x ∈ [a,b]`, `[a,b)`),
    // leaving the bracket pair as a 2-element List in expression
    // position; the parse-stage rewrite closes that gap everywhere.
    latex: '[0,1]',
    expectedPython: ['sp.Interval(0, 1)'],
  },
  {
    latex: '[a,b]',
    expectedPython: [
      'a, b = sp.symbols(\'a b\')',
      'sp.Interval(a, b)',
    ],
  },
  {
    // `\left[…\right]` spellings parse to the same List node.
    latex: '\\left[0,1\\right]',
    expectedPython: ['sp.Interval(0, 1)'],
  },
  {
    // Nested `[a,b]` reads as the interval too — here a finite set of
    // two closed intervals.
    latex: '\\{[0,1], [2,3]\\}',
    expectedPython: [
      'sp.FiniteSet(sp.Interval(0, 1), sp.Interval(2, 3))',
    ],
  },
  {
    // `[x,y] = [1,2]` destructures — the bound value must stay a real
    // iterable list (an Interval isn't iterable), so the rhs keeps its
    // List node.
    latex: '[x,y] = [1,2]',
    expectedPython: ['x, y = [sp.Integer(1), sp.Integer(2)]'],
  },
  {
    // Matrix rows are structural List nodes — never bracket literals.
    latex: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}',
    expectedPython: [
      'a, b, c, d = sp.symbols(\'a b c d\')',
      'sp.Matrix([[a, b], [c, d]])',
    ],
  },
  {
    // `expr \text{ for } x \in S` — set-builder notation, rewritten to
    // the Comprehension head at parse (its ForAll IR is identical to
    // `\forall`'s); a relational bound becomes a real domain.
    latex: '2x \\text{ for } x \\in \\{1,2,3\\}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.imageset(sp.Lambda(x, 2 * x), sp.FiniteSet(1, 2, 3))',
    ],
  },
  {
    latex: 'x \\text{ for } x>0',
    expectedPython: ['sp.Interval.open(0, sp.oo)'],
  },
  {
    latex: 'f \\circ g',
    expectedPython: [
      'f = sp.Function("f")',
      'g = sp.Function("g")',
      'sp.Lambda(sp.Symbol("a"), f(g(sp.Symbol("a"))))',
    ],
  },
  // ---- \text{solve}/\text{dsolve}/\text{pdesolve} statements --------
  {
    latex: '\\text{solve} x^2 = 1',
    expectedIR: ['Solve', ['Equal', ['Power', 'x', 2], 1], ['List']],
    expectedPython: ['x = sp.Symbol("x")', 'sp.solve(sp.Eq(x**2, 1))'],
  },
  {
    // Trailing bare symbols are the variables to solve for.
    latex: '\\text{solve} x^2 - 5x + 6 = 0, x',
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.solve(sp.Eq(x**2 - 5 * x + 6, 0), x)',
    ],
  },
  {
    // A comma list of equations is a system.
    latex: '\\text{solve} x + y = 3, x - y = 1, x, y',
    expectedPython: [
      "x, y = sp.symbols('x y')",
      'sp.solve([sp.Eq(x + y, 3), sp.Eq(x - y, 1)], [x, y])',
    ],
  },
  {
    // `\text{for} x > 0` reads as a solveset domain.
    latex: '\\text{solve} x^2 = 1 \\text{ for } x > 0',
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.solveset(sp.Eq(x**2, 1), x, domain=sp.Interval.open(0, sp.oo))',
    ],
  },
  {
    latex: '\\text{solve} x^2 = 1 \\text{ for } x \\in \\mathbb{R}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'sp.solveset(sp.Eq(x**2, 1), x, domain=sp.S.Reals)',
    ],
  },
  {
    // The unknown is inferred from the derivative — `y` is a function
    // of `x` everywhere, including the bare `y` on the rhs.
    latex: '\\text{dsolve} \\frac{dy}{dx} = y',
    expectedIR: [
      'DSolve',
      ['Equal', ['D', 'y', 'x'], 'y'],
      ['List', ['DepVar', 'y', 'x']],
      ['List'],
    ],
    expectedPython: [
      'x = sp.Symbol("x")',
      'y = sp.Function("y")',
      'sp.dsolve(sp.Eq(sp.diff(y(x), x), y(x)), y(x))',
    ],
  },
  {
    // `y(0)=1` with a dependent `y` is an initial condition, not an eq.
    latex: '\\text{dsolve} \\frac{dy}{dx} = y, y(0)=1',
    expectedIR: [
      'DSolve',
      ['Equal', ['D', 'y', 'x'], 'y'],
      ['List', ['DepVar', 'y', 'x']],
      ['List', ['IC', 'y', 'Nothing', 0, 1]],
    ],
    expectedPython: [
      'x = sp.Symbol("x")',
      'y = sp.Function("y")',
      'sp.dsolve(sp.Eq(sp.diff(y(x), x), y(x)), y(x), ics={y(0): 1})',
    ],
  },
  {
    // Prime notation on a dependent name rewrites to a D node.
    latex: "\\text{dsolve} y^{\\prime\\prime} + y = 0",
    expectedPython: [
      'x = sp.Symbol("x")',
      'y = sp.Function("y")',
      'sp.dsolve(sp.Eq(sp.diff(y(x), x, 2) + y(x), 0), y(x))',
    ],
  },
  {
    latex: '\\text{dsolve} \\dot{x} + x = 0, x(0)=1',
    expectedPython: [
      't = sp.Symbol("t")',
      'x = sp.Function("x")',
      'sp.dsolve(sp.Eq(sp.diff(x(t), t) + x(t), 0), x(t), ics={x(0): 1})',
    ],
  },
  {
    // An ODE system: comma-separated equations, several unknowns.
    latex: '\\text{dsolve} \\frac{dy}{dx} = z, \\frac{dz}{dx} = -y, y(0)=1',
    expectedPython: [
      'x = sp.Symbol("x")',
      'y = sp.Function("y")',
      'z = sp.Function("z")',
      'sp.dsolve([sp.Eq(sp.diff(y(x), x), z(x)), sp.Eq(sp.diff(z(x), x), -y(x))], [y(x), z(x)], ics={y(0): 1})',
    ],
  },
  {
    latex: '\\text{dsolve} \\begin{cases} \\frac{dy}{dx}=z \\\\ \\frac{dz}{dx}=y \\end{cases}',
    expectedPython: [
      'x = sp.Symbol("x")',
      'y = sp.Function("y")',
      'z = sp.Function("z")',
      'sp.dsolve([sp.Eq(sp.diff(y(x), x), z(x)), sp.Eq(sp.diff(z(x), x), y(x))], [y(x), z(x)])',
    ],
  },
  {
    // Multiple equations always emit a funcs list — SymPy rejects a
    // scalar func next to a list of eqs, even a single-function one.
    latex: "\\text{dsolve} y''=y', y'=y, y(0)=1",
    expectedPython: [
      'x = sp.Symbol("x")',
      'y = sp.Function("y")',
      'sp.dsolve([sp.Eq(sp.diff(y(x), x, 2), sp.diff(y(x), x)), sp.Eq(sp.diff(y(x), x), y(x))], [y(x)], ics={y(0): 1})',
    ],
  },
  {
    // `f^{(k)}(pt)=rhs` — a derivative initial condition.
    latex: '\\text{dsolve} \\frac{d^2y}{dx^2} = y, y^{\\prime}(0)=0',
    expectedPython: [
      'x = sp.Symbol("x")',
      'y = sp.Function("y")',
      'sp.dsolve(sp.Eq(sp.diff(sp.diff(y(x), x), x), y(x)), y(x), ics={sp.diff(y(x), x, 1).subs(x, 0): 0})',
    ],
  },
  {
    latex: '\\text{ode} \\dot{x} = -x',
    expectedPython: [
      't = sp.Symbol("t")',
      'x = sp.Function("x")',
      'sp.dsolve(sp.Eq(sp.diff(x(t), t), -x(t)), x(t))',
    ],
  },
  {
    // A `u(x,t)` spec declares the unknown's signature — every
    // derivative site applies it (u(x,t) at both sites, and the target).
    latex: '\\text{pdesolve} \\frac{\\partial u}{\\partial x} + \\frac{\\partial u}{\\partial t} = 0, u(x,t)',
    expectedPython: [
      "x, t = sp.symbols('x t')",
      'u = sp.Function("u")',
      'sp.pdsolve(sp.Eq(sp.diff(u(x, t), x) + sp.diff(u(x, t), t), 0), u(x, t))',
    ],
  },
  {
    // Explicit partial operators infer the unknown u
    // and its variables (first-seen order).
    latex: '\\text{pdesolve} \\D_x u + \\D_t u = 0',
    expectedIR: [
      'PDESolve',
      ['Equal', ['Add', ['D', 'u', 'x'], ['D', 'u', 't']], 0],
      ['List', ['DepVar', 'u', 'x', 't']],
      ['List'],
    ],
    expectedPython: [
      "x, t = sp.symbols('x t')",
      'u = sp.Function("u")',
      'sp.pdsolve(sp.Eq(sp.diff(u(x, t), x) + sp.diff(u(x, t), t), 0), u(x, t))',
    ],
  },
];

describe('solver statement markers', () => {
  const compile = (latex: string) =>
    compileWorksheet([{ json: parseCellLatex(latex) }], 'python', {
      importAll: false,
    });

  it('a marker with no equation flags an error', () => {
    const out = compile('\\text{solve}');
    expect(
      out.issues.some((i) => i.message.includes('needs an equation')),
    ).toBe(true);
  });

  it('\\text{ode} and \\text{pde} are aliases for dsolve/pdesolve', () => {
    const ir = normalizeIR(
      parseCellLatex('\\text{ode} \\frac{dx}{dt} = x'),
    ).ir;
    expect(Array.isArray(ir) && ir[0]).toBe('DSolve');
    const pir = normalizeIR(parseCellLatex('\\text{pde} \\D_t u = 0')).ir;
    expect(Array.isArray(pir) && pir[0]).toBe('PDESolve');
  });

  it('a bare \\text{solve} call still works — \\mathrm{solve}(eq, x)', () => {
    const out = compile('\\mathrm{solve}(x^2 - 1, x)');
    expect(out.cellLines[0].some((l) => l.includes('solve'))).toBe(true);
  });

  it('differentiating a symbol by itself stays a plain derivative', () => {
    // seedDepVarArgs must not claim `x` as a function of `x` — a name is
    // never a dependent of its own differentiation variable.
    const out = compile('x + \\frac{dx}{dx}');
    expect(out.cellLines[0]).toContain('x = sp.Symbol("x")');
    expect(out.cellLines[0]).toContain('x + sp.diff(x, x)');
    expect(out.cellLines[0].join('\n')).not.toContain('x(x)');
  });
});

describe('worksheet matrix tracking', () => {
  const cells = (...latex: string[]) =>
    latex.map((l) => ({ json: parseCellLatex(l) }));

  it('cross-cell matrix methods do not leak — a matrix from another cell is a bare Symbol here', () => {
    const out = compileWorksheet(
      cells(
        'A = \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}',
        '\\det(A)',
      ),
      'python',
      { importAll: false },
    );
    expect(out.cellLines[0]).toEqual([
      'import sympy as sp',
      'A = sp.Matrix([[1, 2], [3, 4]])',
    ]);
    // Cell 2's standalone program declares A as a MatrixSymbol — a bare
    // name in matrix position reads as an unknown matrix (same as
    // `\det A` on an undeclared name), not `A.det()` on a scalar Symbol.
    expect(out.cellLines[1]).toContain(
      'A = sp.MatrixSymbol("A", sp.Symbol("n", integer=True, positive=True), sp.Symbol("n", integer=True, positive=True))',
    );
    expect(out.cellLines[1]).toContain('sp.Determinant(A)');
  });

  it('word-op calls on a same-cell matrix emit methods', () => {
    const out = compileWorksheet(
      cells(
        '\\displaylines{ B = \\begin{pmatrix} 1 & 0 \\\\ 0 & 1 \\end{pmatrix} \\\\ \\mathrm{rank}(B) \\\\ \\mathrm{inverse}(B) \\\\ \\mathrm{transpose}(B) \\\\ \\mathrm{eigenvals}(B) }',
      ),
      'python',
      { importAll: false },
    );
    const lines = out.cellLines[0];
    expect(lines).toContain('(B).rank()');
    expect(lines).toContain('(B).inv()');
    expect(lines).toContain('(B).T');
    expect(lines).toContain('(B).eigenvals()');
  });

  it('a matrix name cannot be rebound to a scalar', () => {
    const out = compileWorksheet(
      cells(
        '\\displaylines{ A = \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix} \\\\ A = 5 \\\\ \\det(A) }',
      ),
      'python',
      { importAll: false },
    );
    expect(out.cellLines[0]).not.toContain('A = 5');
    expect(out.cellLines[0].join('\n')).toContain('Determinant(A)');
    expect(
      out.cellIssues[0].some(
        (i) => i.severity === 'error' && i.message.includes('immutable'),
      ),
    ).toBe(true);
  });
});

describe('matrix-returning functions', () => {
  const cells = (...latex: string[]) =>
    latex.map((l) => ({ json: parseCellLatex(l) }));

  it('D_x f \times D_y f on a vector-valued def emits .cross', () => {
    const out = compileCellsForCalc(
      cells(
        '\\text{def}\\ \\phi(x,y) = (x,\\ y,\\ x y)',
        '\\text{D}_{x}\\phi\\ \\times D_{y}\\phi',
      ),
    );
    expect(out.cells[1].statements[0].code).toBe(
      '_mc_display_value = clean_and_simplify(diff(phi(x, y), x).cross(diff(phi(x, y), y)))',
    );
  });

  it('names bound to derivative results take the cross path too', () => {
    const out = compileCellsForCalc(
      cells(
        '\\text{def}\\ \\phi(x,y) = (x,\\ y,\\ x y)',
        '\\displaylines{a=\\text{D}_{x}\\phi\\\\ b=D_{y}\\phi\\\\ a\\times b}',
      ),
    );
    const stmts = out.cells[1].statements.map((s) => s.code);
    expect(stmts[0]).toBe('a = diff(phi(x, y), x)');
    expect(stmts[1]).toBe('b = diff(phi(x, y), y)');
    expect(stmts[2]).toBe('_mc_display_value = clean_and_simplify(a.cross(b))');
  });

  it('a scalar def makes \times an error, not multiplication', () => {
    const out = compileCellsForCalc(
      cells(
        '\\text{def}\\ \\phi(x,y) = x + y',
        '\\text{D}_{x}\\phi\\ \\times D_{y}\\phi',
      ),
    );
    expect(out.cells[1].statements[0].code).toBe('');
    expect(out.cells[1].statements[0].error).toContain(
      'cross product needs vectors',
    );
  });

  it('rejecting a scalar rebind preserves the original vector function', () => {
    const out = compileCellsForCalc(
      cells(
        '\\text{def}\\ \\phi(x,y) = (x,\\ y,\\ x y)',
        '\\phi = 5',
        '\\text{D}_{x}\\phi\\ \\times D_{y}\\phi',
      ),
    );
    expect(out.cells[1].statements[0].error).toContain('immutable');
    expect(out.cells[2].statements[0].code).toContain('.cross(');
  });

  it('\\times on scalars flags instead of multiplying', () => {
    const out = compileWorksheet(
      [{ json: parseCellLatex('2 \\times 3') }],
      'python',
      { importAll: false },
    );
    expect(out.cellLines[0].join('\n')).not.toContain('2 * 3');
    expect(
      out.cellIssues[0].some(
        (i) =>
          i.severity === 'error' &&
          i.message.includes('cross product needs vectors'),
      ),
    ).toBe(true);
  });
});

describe('pair-tuple mode', () => {
  const compile = (latex: string, pairTuple?: 'interval' | 'matrix') =>
    compileWorksheet([{ json: parseCellLatex(latex) }], 'python', {
      importAll: false,
      pairTuple,
    }).cellLines[0].slice(1); // drop the import line

  it('(a,b) is the open interval by default, the 1×2 matrix in matrix mode', () => {
    expect(compile('(a,b)')).toEqual([
      "a, b = sp.symbols('a b')",
      'sp.Interval(a, b, left_open=True, right_open=True)',
    ]);
    expect(compile('(a,b)', 'interval')).toEqual(compile('(a,b)'));
    expect(compile('(a,b)', 'matrix')).toEqual([
      "a, b = sp.symbols('a b')",
      'sp.Matrix([[a, b]])',
    ]);
    // 3+-element tuples are row matrices in both modes.
    expect(compile('(a,b,c)', 'matrix')).toEqual(compile('(a,b,c)'));
  });

  it('v = (a,b) binds the matrix in matrix mode', () => {
    expect(compile('v = (a,b)', 'matrix')).toEqual([
      "a, b = sp.symbols('a b')",
      'v = sp.Matrix([[a, b]])',
    ]);
  });

  it('x ∈ (a,b) reads as membership in the matrix elements in matrix mode', () => {
    expect(compile('x \\in (a,b)', 'matrix')).toEqual([
      "x, a, b = sp.symbols('x a b')",
      'sp.Contains(x, sp.FiniteSet(*sp.Matrix([[a, b]])))',
    ]);
    // A closed [a,b] interval is unaffected by the mode — same
    // assuming-block emission as in interval mode.
    expect(compile('x \\in [a,b]', 'matrix')).toEqual(
      compile('x \\in [a,b]'),
    );
  });

  it('(x,y) ∈ ℝ² is point membership again in matrix mode', () => {
    expect(compile('(x,y) \\in \\mathbb{R}^2', 'matrix')).toEqual([
      "x, y = sp.symbols('x y')",
      'sp.Contains(sp.Tuple(x, y), sp.S.Reals**2)',
    ]);
  });

  it('(x,y) = (1,2) still unpacks in matrix mode', () => {
    expect(compile('(x,y) = (1,2)', 'matrix')).toEqual(['x, y = [sp.Integer(1), sp.Integer(2)]']);
  });

  it('f(x,y) multiplies by the matrix — no Symbol*Interval TypeError', () => {
    expect(compile('f(x,y)', 'matrix')).toEqual([
      "f, x, y = sp.symbols('f x y')",
      'f * sp.Matrix([[x, y]])',
    ]);
  });
});

describe('latexToStatementStrings', () => {
  it('splits \\displaylines rows at depth 0', () => {
    expect(latexToStatementStrings('\\displaylines{ a = 1 \\\\ b = a + 2 }')).toEqual([
      'a = 1',
      'b = a + 2',
    ]);
  });

  it('keeps \\\\ inside environments as matrix rows', () => {
    expect(
      latexToStatementStrings('\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}'),
    ).toEqual(['\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}']);
  });

  it('returns [] for empty input', () => {
    expect(latexToStatementStrings('')).toEqual([]);
    expect(latexToStatementStrings('   ')).toEqual([]);
  });
});

describe('normalizeIR', () => {
  it('statement-level = with symbol LHS becomes Assign', () => {
    const { ir } = normalizeIR(parseCellLatex('a = x + 1'));
    expect(Array.isArray(ir) && ir[0]).toBe('Assign');
  });

  it('statement-level = with f(x) LHS stays an equation', () => {
    const { ir } = normalizeIR(parseCellLatex('f(x) = x^2'));
    expect(Array.isArray(ir) && ir[0]).toBe('Equal');
  });

  it('statement-level = with \\text{def} f(x) LHS becomes Def', () => {
    const { ir } = normalizeIR(parseCellLatex('\\text{def} f(x) = x^2'));
    expect(Array.isArray(ir) && ir[0]).toBe('Def');
  });

  it('a bare \\text{def} f(x) declares f as a function', () => {
    const { ir } = normalizeIR(parseCellLatex('\\text{def} f(x)'));
    expect(ir).toEqual(['Declare', 'f', ['List', 'x']]);
  });

  it('nested = stays Equal', () => {
    const { ir } = normalizeIR(parseCellLatex('\\mathrm{solve}(x^2 = 4, x)'));
    expect(JSON.stringify(ir)).toContain('"Equal"');
    expect(JSON.stringify(ir)).not.toContain('"Assign"');
  });

  it('multi-statement cells become Block and each statement disambiguates', () => {
    const { ir } = normalizeIR(parseCellLatex('\\displaylines{ a = 1 \\\\ b = a + 2 }'));
    expect(ir).toEqual([
      'Block',
      ['Assign', 'a', 1],
      ['Assign', 'b', ['Add', 'a', 2]],
    ]);
  });

  it('Subtract normalizes to Add of Negate', () => {
    const { ir } = normalizeIR(['Subtract', 'x', 'y']);
    expect(ir).toEqual(['Add', 'x', ['Negate', 'y']]);
  });

  it('unknown heads become call nodes with a note issue', () => {
    const { ir, issues, ok } = normalizeIR(parseCellLatex('\\operatorname{foo}(x)'));
    expect(ir).toEqual(['call', 'foo', 'x']);
    expect(ok).toBe(true);
    expect(issues.some((i) => i.message.includes('foo'))).toBe(true);
  });

  it('Nothing outside Limits is an error', () => {
    const { ok, issues } = normalizeIR(['Power', 'x', 'Nothing']);
    expect(ok).toBe(false);
    expect(issues.some((i) => i.severity === 'error')).toBe(true);
  });

  it('Nothing inside Limits (indefinite integral) is not an error', () => {
    const { ok, issues } = normalizeIR(parseCellLatex('\\int x^2 dx'));
    expect(ok).toBe(true);
    expect(issues).toHaveLength(0);
  });
});

describe('NORMALIZE_RULES', () => {
  it('rule names are unique', () => {
    const names = NORMALIZE_RULES.map((r) => r.name);
    expect(new Set(names).size).toBe(names.length);
  });

  // Coverage probe: wrap every rule's `when` to record which folds fire
  // across the fixture corpus, then warn on rules that never fire. A
  // dormant rule is worth a look — dead folds should be deleted, not
  // carried (warning only: a rule can also legitimately be e2e-only).
  it('warns on rules that never fire across the fixture corpus', () => {
    const fired = new Set<string>();
    const unwrapped = NORMALIZE_RULES.map((r) => r.when);
    NORMALIZE_RULES.forEach((r, i) => {
      r.when = (h, n, c) => {
        const hit = unwrapped[i](h, n, c);
        if (hit) fired.add(r.name);
        return hit;
      };
    });
    try {
      for (const fx of FIXTURES) normalizeIR(parseCellLatex(fx.latex));
    } finally {
      NORMALIZE_RULES.forEach((r, i) => {
        r.when = unwrapped[i];
      });
    }
    const dormant = NORMALIZE_RULES.filter((r) => !fired.has(r.name)).map(
      (r) => r.name,
    );
    if (dormant.length > 0)
      console.warn(
        `normalize rules that never fire across FIXTURES: ${dormant.join(', ')}`,
      );
    expect(fired.size).toBeGreaterThan(0);
  });
});

describe('SymPy codegen fixtures', () => {
  for (const fx of FIXTURES) {
    it(`compiles ${fx.latex}`, () => {
      const json = parseCellLatex(fx.latex);
      const norm = normalizeIR(json);
      if (fx.expectedIR !== undefined) expect(norm.ir).toEqual(fx.expectedIR);
      // Fixture output pins the qualified `import sympy as sp` mode;
      // the default unqualified mode is covered below.
      const out = compileWorksheet([{ json }], 'python', {
        importAll: false,
      });
      expect(out.cellLines[0]).toEqual([
        'import sympy as sp',
        ...fx.expectedPython,
      ]);
      for (const frag of fx.issues ?? [])
        expect(
          out.issues.some((i) => i.message.includes(frag)),
        ).toBe(true);
    });
  }
});

describe('set-builder tuple preferences', () => {
  for (const pairTuple of ['interval', 'matrix'] as const) {
    it(`keeps tuple binders and values in ${pairTuple} mode`, () => {
      const json = parseCellLatex('\\{(x,y)\\mid x,y\\in\\mathbb{R}\\}');
      const out = compileWorksheet([{ json }], 'python', { importAll: false, pairTuple });
      expect(out.issues).toEqual([]);
      expect(out.cellLines[0].at(-1)).toBe(
        'sp.ImageSet(sp.Lambda((x, y), sp.Tuple(x, y)), sp.S.Reals, sp.S.Reals)',
      );
    });
  }
});

describe('error messages + resilient emission', () => {
  // Compile one cell; return its emitted lines + unprefixed issue strings.
  const compile = (latex: string) => {
    const out = compileWorksheet([{ json: parseCellLatex(latex) }], 'python', {
      importAll: false,
    });
    return {
      lines: out.cellLines[0],
      issues: out.cellIssues[0].map((i) => i.message).join('\n'),
      ok: out.ok,
    };
  };

  it('a bare \\int hints at the missing integrand, not a cryptic code', () => {
    const { lines, issues, ok } = compile('\\int');
    expect(ok).toBe(false);
    expect(issues).toContain('integral sign with no integrand');
    expect(lines).toEqual([]);
  });

  it('\\int_{ }^{ } and \\int_{a}^{b} with no body report the same', () => {
    for (const latex of ['\\int_{ }^{ }', '\\int_{a}^{b}']) {
      const { issues } = compile(latex);
      expect(issues).toContain('integral sign with no integrand');
      // No `unexpected_command`/`LatexString` symbol garbage in the output.
      expect(issues).not.toContain('text literal');
      expect(issues).not.toContain('unknown head');
    }
  });

  it('a trailing operator is a stray operator, not unparseable input', () => {
    const { lines, issues } = compile('x +');
    expect(issues).toContain('stray operator "+"');
    // The broken statement is dropped; the symbol def stays (the cell
    // still runs and names what the user wrote).
    expect(lines).toEqual(['import sympy as sp', 'x = sp.Symbol("x")']);
  });

  it('an empty argument slot says so in plain words', () => {
    for (const latex of ['x =', '\\frac{1}']) {
      const { issues } = compile(latex);
      expect(issues).toContain('empty slot — fill it in or delete it');
    }
  });

  it('an unclosed \\begin names the missing \\end', () => {
    const { issues } = compile('\\begin{pmatrix} a &');
    expect(issues).toContain('unclosed \\begin{...}');
  });

  it('an unmatched paren is a stray delimiter', () => {
    const { issues } = compile('\\sin(');
    expect(issues).toContain('stray (');
  });

  it('\\int x^2 with no dx infers the single free symbol', () => {
    const { lines, issues, ok } = compile('\\int x^2');
    expect(ok).toBe(true);
    expect(lines).toEqual([
      'import sympy as sp',
      'x = sp.Symbol("x")',
      'sp.integrate(x**2, x) + sp.Symbol("C")',
    ]);
    expect(issues).toContain('no differential — integrating w.r.t. x');
  });

  it('constant of integration steps past capitals the cell already uses', () => {
    const { lines } = compile('\\int x\\,dx \\\\ \\int C\\,dx');
    expect(lines).toEqual([
      'import sympy as sp',
      "x, C = sp.symbols('x C')",
      'sp.integrate(x, x) + sp.Symbol("D")',
      'sp.integrate(C, x) + sp.Symbol("E")',
    ]);
  });

  it('\\int_{a}^{b} x with no dx infers the variable too', () => {
    const { lines, issues } = compile('\\int_{a}^{b} x');
    expect(lines).toEqual([
      'import sympy as sp',
      'a, b = sp.symbols(\'a b\')',
      '_x = sp.Dummy("x")',
      'sp.integrate(_x, (_x, a, b))',
    ]);
    expect(issues).toContain('no differential — integrating w.r.t. x');
  });

  it('an ambiguous no-dx integral asks for a differential instead of emitting None', () => {
    const { issues, ok } = compile('\\int_{a}^{b} x y');
    expect(ok).toBe(false);
    expect(issues).toContain("can't infer the integration variable");
    expect(issues).toContain('dx');
  });

  it('a half-empty bound pair names the empty side', () => {
    expect(compile('\\int_{a}^{ } x\\,dx').issues).toContain(
      'upper bound is empty — fill it in or delete it',
    );
    expect(compile('\\int^{b} x\\,dx').issues).toContain(
      'lower bound is empty — fill it in or delete it',
    );
  });

  it('broken statements are skipped rather than emitted as sp.Error/None', () => {
    const { lines } = compile('x +');
    expect(lines.join('\n')).not.toContain('Error');
    expect(lines.join('\n')).not.toContain('None');
  });

  it('a \\sum or \\prod with missing bounds names the gap — SymPy has no boundless form', () => {
    expect(compile('\\sum i').issues).toContain(
      'sum needs an index and bounds — write \\sum_{i=1}^{n}',
    );
    expect(compile('\\prod k').issues).toContain(
      'product needs an index and bounds',
    );
    expect(compile('\\sum_{i=1}^{ }i').issues).toContain(
      'upper bound is empty — fill it in or delete it',
    );
    expect(compile('\\sum_{i= }^{n}i').issues).toContain(
      'lower bound is empty — fill it in or delete it',
    );
    // Previously these emitted Sum(i) / Sum(i, i) — every non-tuple
    // shape raises ValueError at eval time.
    expect(compile('\\sum i').lines.join('\n')).not.toContain('summation');
  });

  it('\\bigcup/\\bigcap flag missing bounds and unbounded ranges', () => {
    expect(compile('\\bigcup A').issues).toContain(
      'big union needs an index and bounds — write \\bigcup_{i=1}^{n}',
    );
    expect(compile('\\bigcap A').issues).toContain(
      'big intersection needs an index and bounds',
    );
    expect(compile('\\bigcup_{i=1}^{ }A_i').issues).toContain(
      'upper bound is empty — fill it in or delete it',
    );
    // `for i in Range(1, oo)` never finishes — flagged at compile time.
    expect(compile('\\bigcup_{i=1}^{\\infty} A_i').issues).toContain(
      "can't enumerate",
    );
  });

  it('under-arity builtins say how many args they need', () => {
    for (const [latex, frag] of [
      ['\\gcd(10)', 'gcd needs at least 2 arguments'],
      ['\\mathrm{lcm}(4)', 'lcm needs at least 2 arguments'],
    ] as const) {
      expect(compile(latex).issues).toContain(frag);
    }
  });
});

describe('worksheet program', () => {
  it('cells are independent scripts; the program joins their bodies', () => {
    const cells = [
      { json: parseCellLatex('a = x + 1') },
      { json: parseCellLatex('a * y') },
      { json: parseCellLatex('b = 5') },
    ];
    const out = compileWorksheet(cells, 'python', { importAll: false });
    expect(out.program).toBe(
      [
        'import sympy as sp',
        '',
        '# cell 1',
        'x = sp.Symbol("x")',
        'a = x + 1',
        '',
        '# cell 2',
        "a, y = sp.symbols('a y')",
        'a * y',
        '',
        '# cell 3',
        'b = sp.Integer(5)',
      ].join('\n'),
    );
    // Cells are independent: cell 2 defines `a` itself even though cell 1
    // assigned it. Per-cell output includes its own import line.
    expect(out.cellLines[1]).toEqual([
      'import sympy as sp',
      "a, y = sp.symbols('a y')",
      'a * y',
    ]);
  });

  it('a later cell cannot bind a name already used above', () => {
    const cells = [
      { json: parseCellLatex('a + 1') },
      { json: parseCellLatex('a = 2') },
    ];
    const out = compileWorksheet(cells, 'python', { importAll: false });
    expect(out.cellLines[0]).toEqual([
      'import sympy as sp',
      'a = sp.Symbol("a")',
      'a + 1',
    ]);
    expect(out.cellLines[1]).toEqual([]);
    expect(out.cellIssues[1]).toContainEqual(expect.objectContaining({
      severity: 'error', message: expect.stringContaining('immutable'),
    }));
  });

  it('non-identifier symbol names get sp.Symbol lines', () => {
    const out = compileWorksheet(
      [{ json: parseCellLatex('a_{n+1}') }],
      'python',
      { importAll: false },
    );
    expect(out.program).toContain(`# cell 1\na_n_plus_1_ = sp.Symbol("a_{n+1}")`);
  });

  it("function names (f'(x)) get sp.Function, not sp.Symbol", () => {
    const out = compileWorksheet([{ json: parseCellLatex("f'(x)") }], 'python', {
      importAll: false,
    });
    expect(out.program).toContain('f = sp.Function("f")');
    expect(out.program).not.toMatch(/sp\.Symbol\("f"\)/);
  });

  it('\\text{def} declares a function; f(3) is still f·3 in another cell', () => {
    const cells = [
      { json: parseCellLatex('\\text{def} f(x) = x^2') },
      { json: parseCellLatex('f(3)') },
    ];
    const out = compileWorksheet(cells, 'python', { importAll: false });
    expect(out.cellLines[0]).toEqual([
      'import sympy as sp',
      'def f(x):',
      '    return x**2',
    ]);
    // Each cell compiles on its own — f(3) is f·3 in the second cell.
    expect(out.cellLines[1]).toEqual([
      'import sympy as sp',
      'f = sp.Symbol("f")',
      'f * 3',
    ]);
  });

  it('a defined name applies: g(2) after \\text{def} is a call', () => {
    const out = compileWorksheet(
      [{ json: parseCellLatex('\\displaylines{\\text{def} g(x) = 5x \\\\ g(2)}') }],
      'python',
      { importAll: false },
    );
    expect(out.cellLines[0]).toEqual([
      'import sympy as sp',
      'def g(x):',
      '    return 5 * x',
      'g(2)',
    ]);
    // Without a def the same shape still multiplies.
    const out2 = compileWorksheet(
      [{ json: parseCellLatex('\\displaylines{g(x) = 5x \\\\ g(2)}') }],
      'python',
      { importAll: false },
    );
    expect(out2.cellLines[0]).toEqual([
      'import sympy as sp',
      'g, x = sp.symbols(\'g x\')',
      'sp.Eq(g * x, 5 * x)',
      'g * 2',
    ]);
  });

  it('the seed cell compiles to an equation', () => {
    const out = compileWorksheet(
      [{ json: parseCellLatex('2^n = \\sum_{i=0}^n\\binom{i}{n}') }],
      'python',
      { importAll: false },
    );
    expect(out.ok).toBe(true);
    expect(out.program).toContain('sp.Eq(2**n, sp.summation(sp.binomial(_i, n), (_i, 0, n)))');
  });
});

describe('from sympy import * (default)', () => {
  it('emits unqualified names and the import-* line', () => {
    const cells = [
      { json: parseCellLatex('a = x + 1') },
      { json: parseCellLatex('\\int_{0}^{1} x\\,dx') },
    ];
    const out = compileWorksheet(cells, 'python');
    expect(out.importLine).toBe('from sympy import *');
    // The definite integral gets a distinct mangled symbol.
    expect(out.cellLines[1]).toEqual([
      'from sympy import *',
      '_x = Dummy("x")',
      'integrate(_x, (_x, 0, 1))',
    ]);
  });

  it('symbols/functions/relations all emit bare under import *', () => {
    const out = compileWorksheet(
      [{ json: parseCellLatex("x \\ge 0 \\land f'(x)") }],
      'python',
    );
    expect(out.program).not.toContain('sp.');
    expect(out.program).toContain('Ge(x, 0)');
    expect(out.program).toContain('f = Function("f")');
    expect(out.program).toContain('diff(f(x), x)');
  });

  it('importAll: false restores sp. qualifiers everywhere', () => {
    const out = compileWorksheet(
      [{ json: parseCellLatex('x \\ge 0') }],
      'python',
      { importAll: false },
    );
    expect(out.importLine).toBe('import sympy as sp');
    expect(out.program).toContain('sp.Ge(x, 0)');
    expect(out.program).toContain('x = sp.Symbol("x")');
  });
});

describe('target gating', () => {
  const exprCell = () => [{ json: parseCellLatex('x + 1') }];
  const stmtCell = () => [{ json: parseCellLatex('a = x + 1') }];

  for (const target of ['javascript', 'glsl', 'c']) {
    it(`${target}: statement-level heads produce an error diagnostic`, () => {
      const out = compileWorksheet(stmtCell(), target);
      expect(out.ok).toBe(false);
      expect(out.program).toBe('');
      expect(
        out.issues.some(
          (i) =>
            i.severity === 'error' &&
            i.message.includes('statement-level') &&
            i.message.includes(target),
        ),
      ).toBe(true);
    });

    it(`${target}: expressions-only worksheets report not-implemented`, () => {
      const out = compileWorksheet(exprCell(), target);
      expect(out.ok).toBe(false);
      expect(
        out.issues.some((i) => i.message.includes('not implemented')),
      ).toBe(true);
    });
  }

  it('Piecewise counts as statement-level for gating', () => {
    const out = compileWorksheet(
      [
        {
          json: parseCellLatex(
            '\\begin{cases} x & x > 0 \\\\ -x & x \\le 0 \\end{cases}',
          ),
        },
      ],
      'javascript',
    );
    expect(out.ok).toBe(false);
    expect(out.issues.some((i) => i.message.includes('Piecewise'))).toBe(true);
  });
});

describe('\\python{...} source blocks', () => {
  it('lifts the body out before latex rules and the \\\\ splitter', () => {
    // \\, braces and newlines inside a \python body are code, not
    // row separators — the statements around it still split normally.
    expect(
      latexToStatementStrings(
        'a = 1 \\\\ \\python{d = {"k": 1}\nprint(d)} \\\\ b = 2',
      ),
    ).toEqual(['a = 1', '\\mcpsnippet{0}', 'b = 2']);
  });

  it('unescapes \\{ \\} \\\\ in the body and preserves everything else', () => {
    // body in latex: s = "a\}b" \\n" — the \} escape keeps the close-brace
    // inside, \\ decodes to one backslash
    const { latex, snippets } = extractPythonBlocks(
      '\\python{s = "a\\}b" \\\\n"}',
    );
    expect(latex).toBe('\\mcpsnippet{0}');
    expect(snippets).toEqual(['s = "a}b" \\n"']);
  });

  it('extracts each block in document order', () => {
    const { latex, snippets } = extractPythonBlocks(
      '\\python{x = 1} + \\python{y = 2}',
    );
    expect(latex).toBe('\\mcpsnippet{0} + \\mcpsnippet{1}');
    expect(snippets).toEqual(['x = 1', 'y = 2']);
  });

  it('parseCellLatex emits a PythonSource node carrying the code', () => {
    const j = parseCellLatex('\\python{x = 1}');
    expect(j).toEqual(['PythonSource', 'x = 1']);
    // normalization leaves the statement alone (structural head)
    const { ir } = normalizeIR(j);
    expect(ir).toEqual(['PythonSource', 'x = 1']);
  });

  it('a python statement among math statements stays in order', () => {
    const j = parseCellLatex('a = 1 \\\\ \\python{print(a)}');
    expect(Array.isArray(j) && j[0]).toBe('Block');
    expect((j as unknown[])[2]).toEqual(['PythonSource', 'print(a)']);
  });

  it('compileWorksheet emits the source verbatim', () => {
    const out = compileWorksheet(
      [{ json: parseCellLatex('\\python{x = 1\nprint(x)}') }],
      'python',
      { importAll: false },
    );
    expect(out.cellLines[0]).toEqual([
      'import sympy as sp',
      'x = 1\nprint(x)',
    ]);
    expect(out.issues).toEqual([]);
  });

  it('compileCellForCalc executes source once and produces no implicit row', () => {
    const out = compileCellForCalc({
      json: parseCellLatex('\\python{x = 1\ny = x + 1}'),
    });
    expect(out.statements).toEqual([
      {
        code: 'x = 1\ny = x + 1',
        silent: true,
      },
    ]);
  });

  it('a trailing expression stays verbatim and is not implicitly evaluated', () => {
    const out = compileCellForCalc({
      json: parseCellLatex(
        '\\python{def f(x):\n    return x + 1\nf(9)}',
      ),
    });
    expect(out.statements).toEqual([
      {
        code: 'def f(x):\n    return x + 1\nf(9)',
        silent: true,
      },
    ]);
  });

  it('an expression after statements has no notebook-style display semantics', () => {
    const out = compileCellForCalc({
      json: parseCellLatex('\\python{x = 3\nx * 2}'),
    });
    expect(out.statements[0]).toEqual({ code: 'x = 3\nx * 2', silent: true });
  });

  it('statement-ending bodies remain verbatim and silent', () => {
    // keyword-ending, assignment-ending, and suite-member endings
    for (const body of ['x = 1\ny = 2', 'if True:\n    y = 1']) {
      const out = compileCellForCalc({
        json: parseCellLatex(`\\python{${body}}`),
      });
      expect(out.statements[0]).toEqual({ code: body, silent: true });
    }
  });

  it('def-only sources exec silently — the defs never echo', () => {
    for (const body of [
      'def f(x):\n    return x + 1',
      'def f(x):\n    return x + 1\n\ndef g(x):\n    return x * 2',
      'f = lambda x: x + 1',
      '# @latex \\mathcal{F}\ndef f(x):\n    return x',
      '@deco\ndef f(x):\n    return x',
    ]) {
      const out = compileCellForCalc({
        json: parseCellLatex(`\\python{${body}}`),
      });
      expect(out.statements).toEqual([{ code: body, silent: true }]);
    }
  });

  it('a mixed source is not split into definition and display programs', () => {
    const body = 'import math\ndef f(x):\n    return math.floor(x)';
    const out = compileCellForCalc({
      json: parseCellLatex(`\\python{${body}}`),
    });
    expect(out.statements).toEqual([
      {
        code: body,
        silent: true,
      },
    ]);
  });

  it('an empty \\python{} parses to no statement at all', () => {
    expect(parseCellLatex('\\python{}')).toBeUndefined();
    const out = compileCellForCalc({ json: parseCellLatex('\\python{}') });
    expect(out.statements).toEqual([]);
    expect(out.issues).toEqual([]);
  });
});

describe('prototype-property identifiers (CG-39)', () => {
  it.each(['constructor', 'toString', '__proto__'])('preserves %s as a symbol and an unknown call head', (name) => {
    const symbol = compileCellForCalc({ json: name }, { importAll: false });
    expect(symbol.issues).toEqual([]);
    expect(symbol.prelude.at(-1)).toContain(`sp.Symbol("${name}")`);
    const json = [name, 2];
    expect(normalizeIR(json).ir).toEqual(['call', name, 2]);
    const call = compileCellForCalc({ json }, { importAll: false });
    expect(call.prelude.at(-1)).toContain(`sp.Function("${name}")`);
  });
});

describe('unsupported calculus and comparison operations', () => {
  it.each([
    '\\D^3(x^3+y^3)',
    '\\D^2(x^2,y^2,z^2)',
    '\\D^2([x^2,y^2,z^2])',
    '\\D^{1000000}(xy)',
  ])('rejects a total derivative that requires a higher-rank tensor (%s)', (latex) => {
    const cell = { json: parseCellLatex(latex) };
    expect(compileCellForCalc(cell).statements).toEqual([
      expect.objectContaining({ code: '', error: expect.stringContaining('higher-rank tensor') }),
    ]);
    const output = compileWorksheet([cell], 'python');
    expect(output.ok).toBe(false);
    expect(output.cellIssues[0]).toContainEqual(
      expect.objectContaining({ severity: 'error', message: expect.stringContaining('higher-rank tensor') }),
    );
    expect(output.program).not.toContain('.jacobian');
  });

  it.each([
    ['\\D^2(xy)', 'Matrix([x * y]).jacobian([x, y]).jacobian([x, y])'],
    ['\\D^3(x^3)', 'diff(x**3, x, 3)'],
    ['\\D(x^2,y^2,z^2)', 'Matrix([[x**2, y**2, z**2]]).jacobian([x, y, z])'],
  ])('keeps supported total derivatives working (%s)', (latex, code) => {
    expect(compileCellForCalc({ json: parseCellLatex(latex) }).statements[0].code)
      .toContain(code);
  });

  it.each([
    '2\\nless1\\nless2',
    '2\\ngtr1\\ngtr2',
    '1\\nless2<3',
    '1<2\\nless3',
  ])('rejects a chain containing a negated inequality (%s)', (latex) => {
    const cell = { json: parseCellLatex(latex) };
    expect(compileCellForCalc(cell).statements).toEqual([
      expect.objectContaining({ code: '', error: expect.stringContaining('Join separate comparisons with \\land') }),
    ]);
    const output = compileWorksheet([cell], 'python');
    expect(output.ok).toBe(false);
    expect(output.program).not.toContain('Not(');
  });

  it('accepts an explicit conjunction of individual negated inequalities', () => {
    const json = parseCellLatex('(2\\nless1)\\land(1\\nless2)');
    expect(compileCellForCalc({ json }).statements[0].code)
      .toContain('And(Not(Lt(2, 1)), Not(Lt(1, 2)))');
  });

  it('reports exhausted integration constants on the affected lines only', () => {
    const capitals = Array.from('CDEFGHIJKLMNOPQRSTUVWXYZ').join('+');
    const json = parseCellLatex(`\\displaylines{${capitals}\\\\ \\int(\\int0dx)dx\\\\ \\int xdx\\\\ 2+2}`);
    const { statements } = compileCellForCalc({ json });
    const error = 'no unused letters C through Z remain for constants of integration';
    expect(statements).toHaveLength(4);
    expect(statements[1]).toMatchObject({ code: '', error, line: 1 });
    expect(statements[2]).toMatchObject({ code: '', error, line: 2 });
    expect(statements[3].code).toContain('2 + 2');
    const output = compileWorksheet([{ json }], 'python');
    expect(output.ok).toBe(false);
    expect(output.program).not.toContain('integrate(');
  });

  it('leaves letters available after a rejected integral and accepts the last free letter', () => {
    const deep = (count: number) => '\\int('.repeat(count) + '0' + ')dx'.repeat(count);
    const json = parseCellLatex(`\\displaylines{${deep(25)}\\\\ ${deep(24)}}`);
    const { statements } = compileCellForCalc({ json });
    expect(statements[0]).toMatchObject({
      code: '',
      error: expect.stringContaining('no unused letters C through Z'),
    });
    expect(statements[1].error).toBeUndefined();
    expect(statements[1].code.match(/Symbol\("[C-Z]"\)/g)).toHaveLength(24);
    expect(statements[1].code).toContain('Symbol("Z")');
  });
});
