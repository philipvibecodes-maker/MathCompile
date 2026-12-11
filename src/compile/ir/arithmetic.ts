import type { MathJson } from './types';

const arithmeticHeads = new Set([
  'Add', 'Subtract', 'Multiply', 'Divide', 'Rational', 'Negate',
  'Power', 'Square', 'Sqrt', 'Root', 'Abs', 'Factorial',
]);

// A literal scalar calculation can be read as an equality. Commands,
// equations, and expressions involving symbolic names use an implication.
export function isLiteralArithmetic(node: MathJson): boolean {
  if (typeof node === 'number') return Number.isFinite(node);
  if (Array.isArray(node)) {
    const [head, ...args] = node;
    return typeof head === 'string' && arithmeticHeads.has(head) &&
      args.length > 0 && args.every(isLiteralArithmetic);
  }
  return node !== null && typeof node === 'object' &&
    typeof node.num === 'string' && Number.isFinite(Number(node.num));
}
