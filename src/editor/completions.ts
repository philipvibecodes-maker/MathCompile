// Curated autocomplete candidates for the math field. Every `name` is a
// real LatexCmds entry in the vendored MathQuill build — inserting
// `\${name}` via mq.cmd() or the latex command input always resolves.
// Order is the fallback ranking order: structure and common operators
// first.
import { NOTATION } from '../compile/notation';
import { fuzzyScore, fuzzyTextScore } from '../fuzzy';

export interface CompletionItem {
  /** Command name without the backslash — what gets typed and inserted. */
  name: string;
  /** Short description for menus. */
  hint?: string;
  /** LaTeX rendered as the item's preview. Defaults to `\${name}`. */
  preview?: string;
}

// Palette items a notation entry carries itself — the item is generated
// from the registry so the insertion alias stays beside the notation it
// expands to; ordering stays in this list's hands via placement.
const fromRegistry = (name: string): CompletionItem => {
  const item = NOTATION.find((n) => n.completion?.name === name)?.completion;
  if (item === undefined)
    throw new Error(`no registry completion named ${name}`);
  return item;
};

export const COMPLETIONS: CompletionItem[] = [
  { name: 'frac', hint: 'fraction', preview: '\\frac{a}{b}' },
  { name: 'sqrt', hint: 'square root', preview: '\\sqrt{x}' },
  { name: 'nthroot', hint: 'nth root', preview: '\\sqrt[n]{x}' },
  { name: 'int', hint: 'definite integral', preview: '\\int_{a}^{b}' },
  { name: 'iint', hint: 'double integral (boundless)', preview: '\\iint' },
  // `\int` always renders bound blocks (empty = grey squares) — the
  // boundless `\antid` leaf renders the same ∫ glyph without them.
  { name: 'antid', hint: 'antiderivative', preview: '\\antid f(x)\\,dx' },
  { name: 'iiint', hint: 'triple integral', preview: '\\iiint' },
  { name: 'sum', hint: 'summation', preview: '\\sum_{k=1}^{n}' },
  { name: 'prod', hint: 'product', preview: '\\prod_{k=1}^{n}' },
  { name: 'lim', hint: 'limit', preview: '\\lim_{x\\to 0}' },
  // `\D` and `\gradient` are insertion aliases — they expand to
  // `\text{D}` and `\nabla`; the items come from their registry
  // entries. `D` must outrank 'derivative' — Enter accepts the first
  // prefix match, and a typed `\D` means the total derivative.
  fromRegistry('D'),
  {
    name: 'derivative',
    hint: 'd/dx operator',
    preview: '\\frac{d }{d x}',
  },
  { name: 'partial', hint: 'partial derivative', preview: '\\partial' },
  fromRegistry('gradient'),
  { name: 'binom', hint: 'binomial coefficient', preview: '\\binom{n}{k}' },
  { name: 'pmatrix', hint: 'matrix', preview: '\\pmatrix{a&b\\\\c&d}' },
  { name: 'begin', hint: 'environment (pmatrix, cases, …)' },
  { name: 'def', hint: 'function definition', preview: '\\text{def} ' },
  { name: 'mod', hint: 'remainder', preview: 'a \\bmod b' },
  { name: 'let', hint: 'declare a symbol assumption', preview: '\\text{let} ' },
  { name: 'plot', hint: 'plot a function', preview: '\\text{plot} ' },
  { name: 'resolution', hint: 'samples per plot axis', preview: '\\text{ resolution }' },
  { name: 'for', hint: 'domain condition', preview: '\\text{for} ' },
  { name: 'solve', hint: 'solve equations', preview: '\\text{solve} ' },
  { name: 'dsolve', hint: 'solve an ODE', preview: '\\text{dsolve} ' },
  { name: 'pdesolve', hint: 'solve a PDE', preview: '\\text{pdesolve} ' },
  { name: 'ode', hint: 'solve an ODE (alias)', preview: '\\text{ode} ' },
  { name: 'pde', hint: 'solve a PDE (alias)', preview: '\\text{pde} ' },
  { name: 'python', hint: 'inline Python code', preview: '\\python{x = 1}' },
  // `\tr` and the other matrix word-ops are insertion aliases — they
  // expand to `\mathrm{<word>}`; the items come from their registry
  // entries. `\ker` is a real LaTeX command (the kernel, emitted as
  // nullspace).
  fromRegistry('tr'),
  fromRegistry('rank'),
  fromRegistry('eigenvals'),
  fromRegistry('eigenvects'),
  fromRegistry('inverse'),
  fromRegistry('transpose'),
  fromRegistry('norm'),
  fromRegistry('rref'),
  fromRegistry('charpoly'),
  fromRegistry('nullspace'),
  { name: 'ker', hint: 'kernel / null space', preview: '\\ker A' },
  fromRegistry('columnspace'),
  fromRegistry('diagonalize'),
  fromRegistry('adjugate'),
  { name: 'matrix', hint: 'matrix grid', preview: '\\begin{matrix}a&b\\\\c&d\\end{matrix}' },
  { name: 'bmatrix', hint: '[ ] matrix', preview: '\\begin{bmatrix}a&b\\\\c&d\\end{bmatrix}' },
  { name: 'Bmatrix', hint: '{ } matrix', preview: '\\begin{Bmatrix}a&b\\\\c&d\\end{Bmatrix}' },
  { name: 'vmatrix', hint: '| | matrix', preview: '\\begin{vmatrix}a&b\\\\c&d\\end{vmatrix}' },
  { name: 'Vmatrix', hint: '‖ ‖ matrix', preview: '\\begin{Vmatrix}a&b\\\\c&d\\end{Vmatrix}' },
  { name: 'smallmatrix', hint: 'small matrix', preview: '\\begin{smallmatrix}a&b\\\\c&d\\end{smallmatrix}' },
  { name: 'cases', hint: 'piecewise cases', preview: '\\begin{cases}a&b\\\\c&d\\end{cases}' },
  { name: 'aligned', hint: 'aligned equations', preview: '\\begin{aligned}a&=b\\\\c&=d\\end{aligned}' },
  { name: 'align', hint: 'aligned equations', preview: '\\begin{aligned}a&=b\\\\c&=d\\end{aligned}' },
  { name: 'split', hint: 'aligned equations', preview: '\\begin{aligned}a&=b\\\\c&=d\\end{aligned}' },
  { name: 'eqnarray', hint: 'aligned equations', preview: '\\begin{aligned}a&=b\\\\c&=d\\end{aligned}' },
  { name: 'gathered', hint: 'single-column rows', preview: '\\begin{gathered}a\\\\b\\end{gathered}' },
  { name: 'gather', hint: 'single-column rows', preview: '\\begin{gathered}a\\\\b\\end{gathered}' },
  { name: 'multline', hint: 'single-column rows', preview: '\\begin{gathered}a\\\\b\\end{gathered}' },
  { name: 'flalign', hint: 'single-column rows', preview: '\\begin{gathered}a\\\\b\\end{gathered}' },
  { name: 'equation', hint: 'single-column rows', preview: '\\begin{gathered}a\\end{gathered}' },
  { name: 'displaylines', hint: 'multi-line rows', preview: '\\displaylines{a\\\\b}' },
  { name: 'array', hint: 'spec-arg grid {cc}', preview: '\\begin{array}{cc}a&b\\\\c&d\\end{array}' },
  { name: 'subarray', hint: 'spec-arg sub stack', preview: '\\begin{subarray}{c}a\\\\b\\end{subarray}' },
  { name: 'tabular', hint: 'spec-arg table {cc}', preview: '\\begin{tabular}{cc}a&b\\\\c&d\\end{tabular}' },
  { name: 'alignat', hint: 'spec-arg aligned {n}', preview: '\\begin{alignat}{2}a&=b\\\\c&=d\\end{alignat}' },
  { name: 'alignedat', hint: 'spec-arg aligned {n}', preview: '\\begin{alignedat}{2}a&=b\\\\c&=d\\end{alignedat}' },
  { name: 'substack', hint: 'stacked bound', preview: '\\substack{a\\\\b}' },
  { name: 'sin' },
  { name: 'cos' },
  { name: 'tan' },
  { name: 'sec' },
  { name: 'csc' },
  { name: 'cot' },
  { name: 'arcsin' },
  { name: 'arccos' },
  { name: 'arctan' },
  { name: 'sinh' },
  { name: 'cosh' },
  { name: 'tanh' },
  { name: 'ln' },
  { name: 'log' },
  { name: 'exp' },
  { name: 'min' },
  { name: 'max' },
  { name: 'gcd' },
  { name: 'det', hint: 'determinant' },
  { name: 'inf', hint: 'infimum' },
  { name: 'sup', hint: 'supremum' },
  { name: 'alpha' },
  { name: 'beta' },
  { name: 'gamma' },
  { name: 'delta' },
  { name: 'epsilon' },
  { name: 'varepsilon' },
  { name: 'zeta' },
  { name: 'eta' },
  { name: 'theta' },
  { name: 'vartheta' },
  { name: 'lambda' },
  { name: 'mu' },
  { name: 'nu' },
  { name: 'xi' },
  { name: 'pi' },
  { name: 'rho' },
  { name: 'sigma' },
  { name: 'tau' },
  { name: 'phi' },
  { name: 'varphi' },
  { name: 'chi' },
  { name: 'psi' },
  { name: 'omega' },
  { name: 'Gamma' },
  { name: 'Delta' },
  { name: 'Theta' },
  { name: 'Lambda' },
  { name: 'Sigma' },
  { name: 'Phi' },
  { name: 'Psi' },
  { name: 'Omega' },
  { name: 'infty', hint: 'infinity' },
  { name: 'nabla', hint: 'gradient' },
  { name: 'ell' },
  { name: 'hbar', hint: 'reduced Planck constant' },
  { name: 'aleph' },
  { name: 'leq', hint: '≤' },
  { name: 'geq', hint: '≥' },
  { name: 'neq', hint: '≠' },
  { name: 'approx', hint: '≈' },
  { name: 'equiv', hint: '≡' },
  { name: 'propto', hint: '∝' },
  { name: 'cong', hint: '≅' },
  { name: 'sim', hint: '∼' },
  { name: 'll', hint: '≪' },
  { name: 'gg', hint: '≫' },
  { name: 'to', hint: '→' },
  { name: 'mapsto', hint: '↦' },
  { name: 'rightarrow', hint: '→' },
  { name: 'leftarrow', hint: '←' },
  { name: 'Rightarrow', hint: '⇒' },
  { name: 'leftrightarrow', hint: '↔' },
  { name: 'implies', hint: '⇒' },
  { name: 'iff', hint: '⇔' },
  { name: 'pm', hint: '±' },
  { name: 'mp', hint: '∓' },
  { name: 'times', hint: '×' },
  { name: 'div', hint: '÷' },
  { name: 'cdot', hint: '· multiplication' },
  // `\dotproduct` is an insertion alias for `\bullet` — the dot product
  // (\cdot is multiplication/matrix multiplication now).
  fromRegistry('dotproduct'),
  { name: 'circ', hint: '∘' },
  { name: 'bullet', hint: '•' },
  { name: 'wedge', hint: '∧' },
  { name: 'vee', hint: '∨' },
  { name: 'oplus', hint: '⊕' },
  { name: 'otimes', hint: '⊗' },
  { name: 'cup', hint: 'union ∪' },
  { name: 'cap', hint: 'intersection ∩' },
  // Aliases for \cup/\cap — serialize as the canonical command.
  { name: 'union', hint: 'union ∪ (alias for cup)' },
  { name: 'intersect', hint: 'intersection ∩ (alias for cap)' },
  { name: 'intersection', hint: 'intersection ∩ (alias for cap)' },
  { name: 'setminus', hint: '∖' },
  { name: 'in', hint: '∈' },
  { name: 'notin', hint: '∉' },
  { name: 'ni', hint: '∋' },
  { name: 'subset', hint: '⊂' },
  { name: 'supset', hint: '⊃' },
  { name: 'subseteq', hint: '⊆' },
  { name: 'supseteq', hint: '⊇' },
  { name: 'emptyset', hint: '∅' },
  { name: 'varnothing', hint: '∅' },
  { name: 'forall', hint: '∀' },
  { name: 'exists', hint: '∃' },
  { name: 'nexists', hint: '∄' },
  { name: 'mid', hint: 'such that ∣' },
  { name: 'parallel', hint: '∥' },
  { name: 'perp', hint: '⊥' },
  { name: 'Reals', hint: 'ℝ' },
  { name: 'Naturals', hint: 'ℕ' },
  { name: 'Integers', hint: 'ℤ' },
  { name: 'Rationals', hint: 'ℚ' },
  { name: 'Complexes', hint: 'ℂ' },
  { name: 'mathbb', hint: 'blackboard bold', preview: '\\mathbb{R}' },
  { name: 'mathcal', hint: 'calligraphic', preview: '\\mathcal{F}' },
  { name: 'mathbf', hint: 'bold', preview: '\\mathbf{v}' },
  { name: 'mathrm', hint: 'upright (roman) text', preview: '\\mathrm{kg}' },
  { name: 'text', hint: 'text mode', preview: '\\text{and}' },
  { name: 'hat', hint: 'accent', preview: '\\hat{x}' },
  { name: 'bar', hint: 'accent', preview: '\\bar{x}' },
  { name: 'vec', hint: 'vector arrow', preview: '\\vec{v}' },
  { name: 'dot', hint: 'accent', preview: '\\dot{x}' },
  { name: 'ddot', hint: 'accent', preview: '\\ddot{x}' },
  { name: 'tilde', hint: 'accent', preview: '\\tilde{x}' },
  { name: 'overline', preview: '\\overline{AB}' },
  { name: 'underline', preview: '\\underline{u}' },
  { name: 'cancel', hint: 'cross out', preview: '\\cancel{x}' },
  { name: 'cancelto', hint: 'cross out with an arrow to a value', preview: '\\cancelto{0}{x}' },
  { name: 'overset', hint: 'stack above', preview: '\\overset{a}{b}' },
  { name: 'lfloor', hint: '⌊' },
  { name: 'rfloor', hint: '⌋' },
  { name: 'lceil', hint: '⌈' },
  { name: 'rceil', hint: '⌉' },
  { name: 'langle', hint: '⟨' },
  { name: 'rangle', hint: '⟩' },
  { name: 'cdots', hint: '⋯' },
  { name: 'ldots', hint: '…' },
  { name: 'vdots', hint: '⋮' },
  { name: 'ddots', hint: '⋱' },
  { name: 'therefore', hint: '∴' },
  { name: 'because', hint: '∵' },
  { name: 'angle', hint: '∠' },
  { name: 'degree', hint: '°' },
  { name: 'prime', hint: '′' },
  { name: 'quad', hint: 'wide space' },
  { name: 'qquad', hint: 'wider space' },
];

// Words a user plausibly types that aren't command-name prefixes —
// the hint text usually covers this, but a few key commands have no
// useful text hint to match ('integral' → int).
const SYNONYMS: Record<string, string[]> = {
  integral: ['int', 'iint', 'iiint', 'antid'],
  antiderivative: ['antid'],
  piecewise: ['cases'],
  element: ['in', 'notin'],
  member: ['in', 'notin'],
  arrow: ['to', 'rightarrow', 'mapsto', 'leftarrow'],
  over: ['frac'],
  divide: ['frac', 'div'],
  division: ['frac', 'div'],
  binomial: ['binom'],
  floor: ['lfloor', 'rfloor'],
  ceil: ['lceil', 'rceil'],
  ceiling: ['lceil', 'rceil'],
  emptyset: ['emptyset', 'varnothing'],
};

// Scored match, stable in catalog order within a tier. Tiers:
// exact name > name prefix > name substring > declared synonym >
// fuzzy subsequence on the name > word-level match on the hint.
// `usage` (accept counts) shifts items within a tier only — a
// frequently used lower-tier hit can never outrank a name match.
export function matchCompletions(
  prefix: string,
  limit = 8,
  usage: Record<string, number> = {},
  latex = '',
): CompletionItem[] {
  const p = prefix.toLowerCase();
  const canSetResolution = /^\s*\\text\s*\{\s*plot\s*\}/.test(latex)
    && !/\\text\s*\{\s*resolution\s*\}/.test(latex);
  const scored: { c: CompletionItem; i: number; s: number }[] = [];
  for (let i = 0; i < COMPLETIONS.length; i += 1) {
    const c = COMPLETIONS[i];
    if (c.name === 'resolution' && !canSetResolution) continue;
    if (!p) {
      scored.push({ c, i, s: 0 });
      continue;
    }
    const name = c.name.toLowerCase();
    let s: number | null;
    if (name === p) s = 10000;
    else if (name.startsWith(p)) s = 8000;
    else if (name.includes(p)) s = 6000;
    else if (SYNONYMS[p]?.includes(c.name)) s = 4000;
    else if (fuzzyScore(p, name) !== null) s = 3000;
    else if (c.hint && fuzzyTextScore(p, c.hint, false) !== null) s = 2000;
    else continue;
    // ≤200, below every tier gap; catalog order breaks the remaining ties.
    s += Math.min(usage[c.name] ?? 0, 10) * 20;
    scored.push({ c, i, s });
  }
  scored.sort((a, b) => b.s - a.s || a.i - b.i);
  return scored.slice(0, limit).map((x) => x.c);
}
