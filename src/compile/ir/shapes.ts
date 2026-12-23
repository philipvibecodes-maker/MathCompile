import type { MathJson } from './types';

export const isArray = (v: MathJson | undefined): v is MathJson[] => Array.isArray(v);
export const isString = (v: MathJson | undefined): v is string => typeof v === 'string';
export const head = (v: MathJson | undefined): string | undefined =>
  isArray(v) && isString(v[0]) ? v[0] : undefined;


// CE string literals arrive as "'text'" (e.g. \text{...}); `unquote`
// returns the inner text, or undefined for non-literals.
export const unquote = (s: string): string | undefined =>
  s.length >= 2 && s.startsWith("'") && s.endsWith("'")
    ? s.slice(1, -1)
    : undefined;
export const isTextLiteral = (v: MathJson): v is string =>
  isString(v) && unquote(v) !== undefined;

// CE marks unparseable atoms as the *quoted* symbol 'unexpected-command'
// (a string literal), e.g. `['Power', "'unexpected-command'", LatexString]
// for a bare `\int_{ }^{ }`.
export const isUnexpectedCommand = (v: MathJson): boolean =>
  v === "'unexpected-command'";


// Flatten a subscript position to symbol-name text: a_{n+1} -> 'a_{n+1}'.
// Best-effort — complex subscripts keep a readable placeholder name.
export function flattenSubscript(node: MathJson): string {
  if (isString(node)) return node;
  if (typeof node === 'number') return String(node);
  if (isArray(node)) {
    const h = head(node);
    if (h === 'Add') return node.slice(1).map(flattenSubscript).join('+');
    if (h === 'Multiply') return node.slice(1).map(flattenSubscript).join('');
    if (h === 'InvisibleOperator')
      return node.slice(1).map(flattenSubscript).join('');
    if (h === 'Negate') return `-${flattenSubscript(node[1])}`;
    if (h === 'Power')
      return `${flattenSubscript(node[1])}^${flattenSubscript(node[2])}`;
    // x_{i,j}/P_{5,2}: Sequence/Delimiter wrap the comma-list — join
    // with commas, dropping delimiter-marker text literals like '(,)'.
    if (h === 'Sequence' || h === 'Delimiter')
      return node
        .slice(1)
        .filter((c) => !isTextLiteral(c))
        .map(flattenSubscript)
        .join(',');
  }
  return '?';
}

// Is this node a plain symbol usable as an assignment target?
export const isSymbolString = (v: MathJson): v is string =>
  isString(v) && v !== '' && !v.startsWith("'");

// A parameter name slot — `x` or the quoted literal `'x'` CE puts in
// Typed declaration signatures (`f: x \mapsto x^2`). Strips the quotes
// without emitting a literal note; undefined for anything else.
export const paramName = (v: MathJson): string | undefined => {
  if (isSymbolString(v)) return v;
  return isString(v) ? unquote(v) : undefined;
};

// A Delimiter node's argument list: Delimiter(x) -> [x],
// Delimiter(Sequence(a, b), '(,)') -> [a, b] (the '(,)' marker is dropped).
export function delimiterArgs(delim: MathJson): MathJson[] {
  if (!isArray(delim)) return [delim];
  const inner = delim.slice(1).filter((a) => !isTextLiteral(a));
  if (inner.length === 1 && isArray(inner[0]) && head(inner[0]) === 'Sequence')
    return inner[0].slice(1);
  return inner;
}

// Is `last` a Delimiter/Delimiters group — the applicand of an
// InvisibleOperator application like f(x)?
export const isDelimiterGroup = (v: MathJson): v is MathJson[] =>
  isArray(v) && (head(v) === 'Delimiter' || head(v) === 'Delimiters');

// `(a, b, …)` — a paren-delimited comma list is a tuple: two elements
// are the open interval (or a 1×2 row matrix in pair-matrix mode),
// longer ones a 1×n row matrix. CE records the delimiters in the
// marker arg: '(,)' is parens; a bare `a,b` Sequence carries ',' and
// stays a List.
export const isParenTuple = (v: MathJson): v is MathJson[] =>
  isDelimiterGroup(v) &&
  isArray(v[1]) &&
  head(v[1]) === 'Sequence' &&
  isString(v[2]) &&
  unquote(v[2]) === '(,)';

// Which alternates conditions and values. Piecewise uses [value, condition]
// pairs. A trailing value with no condition is the default branch.
export function piecewiseBranches(
  h: 'Which' | 'Piecewise',
  args: MathJson[],
): { condition: MathJson; value: MathJson }[] {
  if (h === 'Piecewise')
    return args.map((piece) => isArray(piece) && head(piece) === 'List' && piece.length === 3
      ? { condition: piece[2], value: piece[1] }
      : { condition: 'True', value: piece });
  const branches: { condition: MathJson; value: MathJson }[] = [];
  for (let i = 0; i < args.length; i += 2) {
    branches.push(i + 1 < args.length
      ? { condition: args[i], value: args[i + 1] }
      : { condition: 'True', value: args[i] });
  }
  return branches;
}

// Flatten a concrete row or column matrix, preserving coordinate order.
export function vectorMatrixElements(node: MathJson): MathJson[] | undefined {
  if (!isArray(node) || head(node) !== 'Matrix' || node.length !== 2 ||
      !isArray(node[1]) || head(node[1]) !== 'List') return undefined;
  const rows = node[1].slice(1);
  if (rows.length === 0 || !rows.every((row) => isArray(row) && head(row) === 'List'))
    return undefined;
  const vectors = rows as MathJson[][];
  return vectors.length === 1 || vectors.every((row) => row.length === 2)
    ? vectors.flatMap((row) => row.slice(1))
    : undefined;
}

// TeX spacing commands CE wraps in nodes (`\,` -> HorizontalSpacing).
// They carry no value — dropped from implicit-multiplication chains so
// `x\,y` stays `x * y` instead of leaking `sp.HorizontalSpacing`.
const SPACING_HEADS = new Set([
  'HorizontalSpacing', 'Spacing', 'Space', 'TextSpace', 'Quad', 'Qquad',
]);
export const isSpacing = (v: MathJson): boolean => {
  const h = head(v);
  return h !== undefined && SPACING_HEADS.has(h);
};
