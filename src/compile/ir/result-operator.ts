import type { MathJson } from './types';

// Statement commands and relation queries report outcomes. A value
// expression, including a symbolic sum, displays its evaluated form.
const outcomeHeads = new Set([
  'Let', 'LetProperties', 'Assign', 'Declare', 'Def',
  'Solve', 'DSolve', 'PDESolve', 'Plot', 'PythonSource', 'Block', 'WhereBlock',
  'Equal', 'NotEqual', 'IdenticallyEqual', 'Less', 'LessEqual', 'Greater',
  'GreaterEqual', 'NotLess', 'NotLessEqual', 'NotGreater', 'NotGreaterEqual',
  'Element', 'NotElement', 'Subset', 'SubsetEqual', 'Superset', 'SupersetEqual',
  'Congruent', 'And', 'Or', 'Not', 'Implies', 'Equivalent',
]);

export function usesEqualsSign(node: MathJson): boolean {
  if (!Array.isArray(node)) return true;
  const head = node[0];
  return typeof head === 'string' && !outcomeHeads.has(head);
}
