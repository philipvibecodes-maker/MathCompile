import type { MathJson } from '../ir';
import { CONSTANTS, LEAF_SETS, SETISH_SYMBOLS } from '../notation';
import { isStr, isArr, headOf, isNum, numText, asInt } from './nodes';

export function isVariableName(node: MathJson | undefined): node is string {
  return isStr(node) && node !== 'Nothing' && node !== 'e' && !node.startsWith("'") &&
    !Object.hasOwn(CONSTANTS, node) && !Object.hasOwn(LEAF_SETS, node) &&
    !SETISH_SYMBOLS.has(node);
}

// Free symbol names inside an expression — used to infer the variable of
// an integral written without a differential. Constants, the CE 'Nothing'
// marker, and callee names (f in f(t), call heads) don't count.
export function freeNames(node: MathJson): string[] {
  const names = new Set<string>();
  const visit = (value: MathJson, bound: ReadonlySet<string>): void => {
    if (isStr(value)) {
      if (!bound.has(value) && isVariableName(value))
        names.add(value);
      return;
    }
    if (!isArr(value)) return;
    const h = headOf(value);
    const body = (expr: MathJson, vars: MathJson[]) =>
      visit(expr, new Set([...bound, ...vars.filter(isStr)]));
    if (h === 'Function') {
      body(value[1], value.slice(2));
      return;
    }
    if (h === 'Sum' || h === 'Product' || h === 'Integrate' ||
        h === 'BigUnion' || h === 'BigIntersection') {
      const spec = value[2];
      if (isArr(spec) && (spec[0] === 'Limits' || spec[0] === 'Element')) {
        // An indefinite integral still depends on its integration variable.
        const indefinite = h === 'Integrate' && (spec.length < 3 || spec[2] === 'Nothing');
        const integrand = isArr(value[1]) && value[1][0] === 'Function' ? value[1][1] : value[1];
        body(integrand, indefinite ? [] : [spec[1]]);
        for (const limit of spec.slice(2)) visit(limit, bound);
        return;
      }
    }
    if ((h === 'Limit' && !(isArr(value[1]) && value[1][0] === 'Function')) ||
        h === 'Minimum' || h === 'Maximum') {
      body(value[1], [value[2]]);
      for (const arg of value.slice(3)) visit(arg, bound);
      return;
    }
    const skip = h === 'Limits' || h === 'Apply' || h === 'call' ? 1 : 0;
    for (const child of value.slice(1 + skip)) visit(child, bound);
  };
  visit(node, new Set());
  return [...names];
}

// int-valued literals: num nodes plus (integer) Negates, products, sums, and
// powers of them — `10^6/3` must emit `Rational(10**6, 3)`
// so it stays exact instead of a float.
export function isIntExpr(v: MathJson | undefined): boolean {
  if (v !== undefined && isNum(v)) return /^[+-]?\d+(?:e\+?\d+)?$/i.test(numText(v));
  if (!isArr(v)) return false;
  const h = headOf(v);
  if (h === 'Negate') return isIntExpr(v[1]);
  if (h === 'Power') {
    const exponent = asInt(v[2]);
    return exponent !== undefined && exponent >= 0 && isIntExpr(v[2]) && isIntExpr(v[1]);
  }
  if (h === 'Multiply' || h === 'Add')
    return v.slice(1).every(isIntExpr);
  return false;
}

// Every bare name token under the node — cellBody uses it to reserve the
// cell's names so constants of integration never shadow them.
export function allNames(node: MathJson, acc: Set<string>): void {
  if (isStr(node)) {
    acc.add(node);
    return;
  }
  if (isArr(node)) for (const child of node) allNames(child, acc);
}

// The next constant-of-integration letter: first capital not in `used`
// (C, else D, E, …). `used` is mutated — the returned letter is claimed.
// Exhausted alphabet falls back to reusing C — nothing else is left to
// give. Shared with the interim engine so both pick the same letter
// for the same cell.
export function firstFreeCapital(used: Set<string>): string {
  for (let code = 'C'.charCodeAt(0); code <= 'Z'.charCodeAt(0); code++) {
    const name = String.fromCharCode(code);
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
  }
  return 'C';
}
