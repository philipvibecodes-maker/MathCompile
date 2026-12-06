import type { MathJson } from '../ir';
import { callableParameters, isDefNode } from '../ir/normalized';
import type { Scope } from './scope';
import type { StatementOut } from './types';
import { isArr, isStr, isHead, headOf } from './nodes';
import { isVariableName, freeNames, isIntExpr } from './analysis';
import { emitPlotPython, plotComponents, plotDomainBounds, plotVariables } from './plotting';

interface StatementEmitter {
  scope: Scope;
  emit(node: MathJson | undefined, minPrec?: number): string;
  emitAssumption(node: MathJson): StatementOut;
  emitSymbolProperties(name: MathJson, properties: MathJson): StatementOut;
  isSympyScalar(node: MathJson | undefined): boolean;
  concreteMatrix(node: MathJson | undefined): boolean;
  matrixValued(node: MathJson | undefined, minted?: boolean): boolean;
  isSetish(node: MathJson | undefined): boolean;
  isFiniteSet(node: MathJson | undefined): boolean;
  emitMember(node: MathJson): string;
  relationalDomain(node: MathJson | undefined, variable?: string): [string, string] | undefined;
}

const CALC_LAYOUT_WORDS: Record<string, string> = {
  nullspace: 'span',
  Kernel: 'span',
  ker: 'span',
  columnspace: 'span',
  eigenvects: 'eigenvects',
};

function calcDisplayLayout(node: MathJson): string | undefined {
  if (!isArr(node)) return undefined;
  const h = headOf(node);
  if (h !== 'call' && h !== 'MatrixMethod') return undefined;
  const w = isStr(node[1]) ? node[1] : undefined;
  return w !== undefined && Object.hasOwn(CALC_LAYOUT_WORDS, w) ? CALC_LAYOUT_WORDS[w] : undefined;
}

// Emit a single expression statement, dropping it when emission flagged
// an error — a broken statement produces `sp.Error(...)`/`None` fragments
// that just repeat what the issues list already says.
function emitExprStatement(node: MathJson, emitter: StatementEmitter): StatementOut {
  const before = emitter.scope.errorCount;
  const line = emitter.emit(node);
  if (emitter.scope.errorCount !== before) return { lines: [] };
  // Structured results (a basis, eigen-triples) eval through the
  // runtime's layout markers on the calculator path — the python
  // target keeps the plain SymPy call.
  const layout = calcDisplayLayout(node);
  if (layout !== undefined)
    return {
      lines: [line],
      calcLines: [`clean_and_simplify(${line}, layout='${layout}')`],
    };
  return { lines: [line] };
}

// `a = 5` shows `a = 5` — a fresh Symbol for the target renders the raw
// name (`x_{1}` shows subscripted, not `x_1`). Matrix/set RHSs need
// evaluate=False: Eq(Symbol, Matrix|FiniteSet) collapses to literal False.
function assignDisplay(
  sp: string,
  name: string,
  rhs: string,
  matrixRhs = false,
): string {
  const uneval = matrixRhs ? ', evaluate=False' : '';
  return `${sp}Eq(${sp}Symbol(${JSON.stringify(name)}), ${rhs}${uneval})`;
}

// Python cells are intentionally opaque to the TypeScript compiler. Enforce
// the same immutable binding rule at the one place that knows their actual
// namespace: the visible generated Python program.
export const immutableGuard = (pairs: readonly (readonly [string, string])[]): string => {
  const present = pairs
    .map(([, ident]) => `${JSON.stringify(ident)} in globals()`)
    .join(' or ');
  const names = pairs.map(([raw]) => raw).join(', ');
  return `if ${present}: raise NameError(${JSON.stringify(`math binding is immutable: ${names}`)})`;
};

const guardedBinding = (
  emitter: StatementEmitter,
  pairs: readonly (readonly [string, string])[],
  lines: string[],
): string[] =>
  emitter.scope.hasPythonCells
    ? [immutableGuard(pairs), ...lines]
    : lines;

function recordMatrixReturn(emitter: StatementEmitter, name: string, body: MathJson): void {
  const sequence = isHead(body, 'List') || isHead(body, 'Tuple');
  const literal = sequence || isHead(body, 'Matrix');
  if (sequence || emitter.matrixValued(body, true))
    emitter.scope.noteMatrixReturn(
      name,
      sequence || emitter.concreteMatrix(body),
      literal ? plotComponents(body)?.length : undefined,
    );
}

export function emitStatement(node: MathJson, emitter: StatementEmitter): StatementOut {
  const sp = emitter.scope.qualified ? 'sp.' : '';
  if (!isArr(node)) return emitExprStatement(node, emitter);
  const h = headOf(node);
  if (h === 'Let') return emitter.emitAssumption(node[1]);
  if (h === 'LetProperties') return emitter.emitSymbolProperties(node[1], node[2]);
  if (h === 'Assign') {
    // RHS emits first so `x = x + 1` collects x as a symbol; the Assign
    // then marks `x` bound for later statements/cells.
    const before = emitter.scope.errorCount;
    const source = node[2];
    const facts = (value: MathJson, text?: string) => {
      const jacobian = isHead(value, 'TotalD') && text?.includes('.jacobian(') === true;
      const matrix = jacobian || emitter.matrixValued(value, true);
      return {
        matrix,
        abstract: matrix && !jacobian && !emitter.concreteMatrix(value),
        list: isHead(value, 'List') || (isStr(value) && emitter.scope.hasKind('listNames', value)),
        set: emitter.isSetish(value),
        finite: emitter.isFiniteSet(value),
        scalar: emitter.isSympyScalar(value) || isIntExpr(value),
      };
    };
    const plotBinding = (value: MathJson) => {
      if (emitter.scope.plotTarget !== 'python') return undefined;
      if (isStr(value) && emitter.scope.plotBindings.has(value))
        return emitter.scope.plotBindings.get(value);
      const vector = isHead(value, 'Matrix') || isHead(value, 'List') || isHead(value, 'Tuple');
      return {
        vars: plotVariables(value, emitter.scope),
        components: vector ? plotComponents(value)?.length : undefined,
      };
    };
    const emitValue = (value: MathJson) => {
      const text = emitter.emit(value);
      return isIntExpr(value) && !emitter.isSympyScalar(value) ? `${sp}Integer(${text})` : text;
    };
    const unpack = isHead(node[1], 'List') && (isHead(source, 'List') || isHead(source, 'Tuple'))
      && node[1].length === source.length ? source.slice(1) : undefined;
    const unpackTexts = unpack?.map(emitValue);
    const rhs = unpackTexts ? `[${unpackTexts.join(', ')}]` : emitValue(source);
    if (emitter.scope.errorCount > before) return { lines: [] };
    // (x, y) = (1, 2) — python tuple-unpack; every member binds.
    if (isHead(node[1], 'List')) {
      const members = node[1].slice(1).filter(isStr);
      if (!emitter.scope.canDefine(members)) return { lines: [] };
      const kinds = unpack?.map((value, i) => facts(value, unpackTexts?.[i]));
      const plots = unpack?.map(plotBinding);
      members.forEach((name, i) => {
        const plot = plots?.[i];
        if (plot) emitter.scope.plotBindings.set(name, plot);
        const kind = kinds?.[i];
        if (kind) emitter.scope.bindAssigned(name, kind);
        else emitter.scope.markDefined(name);
      });
      emitter.scope.commitDefinitions(members);
      const idents = members.map((m) => emitter.scope.ident(m)).join(', ');
      const values = members.map((m, i) => {
        const ident = emitter.scope.ident(m);
        return kinds?.[i].list ? `${sp}Matrix(${ident})` : ident;
      });
      return {
        lines: guardedBinding(
          emitter,
          members.map((m) => [m, emitter.scope.ident(m)] as const),
          [`${idents} = ${rhs}`],
        ),
        display: `${sp}Eq(${sp}Tuple(${members
          .map((m) => `${sp}Symbol(${JSON.stringify(m)})`)
          .join(', ')}), ${sp}Tuple(${values.join(', ')}), evaluate=False)`,
      };
    }
    const name = isStr(node[1]) ? node[1] : 'result';
    if (!emitter.scope.canDefine([name])) return { lines: [] };
    // `f = x \mapsto body` binds a callable — later `f(…)` call-folds
    // like a def'd name instead of flagging a bound-value call.
    const callable = callableParameters(source);
    if (callable !== undefined) emitter.scope.declareFn(name);
    const value = facts(source, rhs);
    const plot = plotBinding(source);
    if (plot) emitter.scope.plotBindings.set(name, plot);
    if (isStr(node[1])) emitter.scope.bindAssigned(name, value);
    // The lambda's params are the callable's declared signature — after
    // bindAssigned so the record isn't cleared, and kept out of `fnArgs`
    // (which carries observed call-site args that merge across sites).
    // A later `\D f`/`\nabla f` applies f at its own arity.
    if (callable !== undefined) {
      emitter.scope.emit.lambdaParams.set(name, callable);
      if (isHead(source, 'Function'))
        emitter.scope.withBoundOnly(callable.filter(isStr), () => recordMatrixReturn(emitter, name, source[1]));
    }
    if (emitter.scope.errorCount > before) return { lines: [] };
    emitter.scope.commitDefinitions([name]);
    // A python-list RHS binds a raw list (`u = [1, 2, 3]`), which
    // Eq can't sympify — display it as the column vector the ops
    // treat it as, unevaluated like other matrix/set RHSes.
    return {
      lines: guardedBinding(
        emitter,
        [[name, emitter.scope.ident(name)]],
        [`${emitter.scope.ident(name)} = ${rhs}`],
      ),
      display: assignDisplay(
        sp,
        name,
        value.list && !value.matrix
          ? `${sp}Matrix(${emitter.scope.ident(name)})`
          : emitter.scope.ident(name),
        value.matrix || value.set || value.list,
      ),
    };
  }
  // `\text{def} f(x)` — a declaration without a body: f binds an
  // undefined function so `f'(x)` and operand uses still apply it.
  if (h === 'Declare') {
    const name = isStr(node[1]) ? node[1] : 'f';
    const params = isHead(node[2], 'List')
      ? node[2].slice(1).filter(isStr)
      : [];
    if (!emitter.scope.canDefine([name])) return { lines: [] };
    emitter.scope.claimFunction(name, params);
    emitter.scope.commitDefinitions([name]);
    return {
      lines: guardedBinding(
        emitter,
        [[name, emitter.scope.ident(name)]],
        [`${emitter.scope.ident(name)} = ${sp}Function(${JSON.stringify(name)})`],
      ),
      // Zero params: show `f` (the function itself), not `f()`.
      display:
        params.length === 0
          ? `${sp}Function(${JSON.stringify(name)})`
          : `${sp}Function(${JSON.stringify(name)})(${params
              .map((p) => `${sp}Symbol(${JSON.stringify(p)})`)
              .join(', ')})`,
    };
  }
  if (h === 'Def') {
    const checked = isDefNode(node) ? node : undefined;
    const name = checked ? checked[1] : isStr(node[1]) ? node[1] : 'f';
    const params = checked
      ? checked[2].slice(1)
      : isHead(node[2], 'List') ? node[2].slice(1).filter(isStr) : [];
    if (!emitter.scope.canDefine([name])) return { lines: [] };
    const before = emitter.scope.errorCount;
    const { body, idents } = emitter.scope.withParameters(params, () =>
      emitter.scope.withBoundOnly(params, () => ({
        body: isHead(node[3], 'List') || isHead(node[3], 'Tuple')
          ? `${sp}Matrix(${emitter.emit(node[3])})`
          : emitter.emit(node[3]),
        idents: params.map((p) => emitter.scope.ident(p)).join(', '),
      })),
    );
    if (emitter.scope.errorCount > before) return { lines: [] };
    // Commit signature and return-shape facts only after the body emitted.
    // Failed definitions must not influence later statements.
    emitter.scope.claimFunction(name, params);
    emitter.scope.withBoundOnly(params, () => recordMatrixReturn(emitter, name, node[3]));
    emitter.scope.commitDefinitions([name]);
    // Show only the signature. Re-evaluating the body for presentation can
    // call stateful or numeric-only Python helpers before the user invokes f.
    const display =
      params.length === 0
        ? `${sp}Function(${JSON.stringify(name)})()`
        : `${sp}Function(${JSON.stringify(name)})(${params
            .map((p) => `${sp}Symbol(${JSON.stringify(p)})`)
            .join(', ')})`;
    return {
      lines: guardedBinding(
        emitter,
        [[name, emitter.scope.ident(name)]],
        [`def ${emitter.scope.ident(name)}(${idents}):`, `    return ${body}`],
      ),
      display,
    };
  }
  // `f: x ↦ body` — the colon names the lambda's result; bind it (like
  // `f = x ↦ x²`) or a later `f(2)` stays unevaluated. Normalization
  // rewrites the typed signature two ways: a single param wraps into the
  // Function node as `call Typed(f, x)`, several params split out as a
  // top-level `call Colon(f, Function(body, x, y))`.
  if (h === 'Function' && node.length === 3) {
    const typed = node[2];
    if (
      isArr(typed) &&
      headOf(typed) === 'call' &&
      typed[1] === 'Typed' &&
      isStr(typed[2])
    ) {
      const name = typed[2];
      if (!emitter.scope.canDefine([name])) return { lines: [] };
      const sig = isStr(typed[3]) ? typed[3] : 'x';
      const before = emitter.scope.errorCount;
      const rhs = emitter.emit(['Function', node[1], sig]);
      if (emitter.scope.errorCount > before) return { lines: [] };
      emitter.scope.claimFunction(name, [sig]);
      if (
        isHead(node[1], 'List') ||
        isHead(node[1], 'Tuple') ||
        emitter.matrixValued(node[1], true)
      )
        emitter.scope.emit.matrixFns.add(name);
      emitter.scope.commitDefinitions([name]);
      return {
        lines: guardedBinding(
          emitter,
          [[name, emitter.scope.ident(name)]],
          [`${emitter.scope.ident(name)} = ${rhs}`],
        ),
        display: assignDisplay(sp, name, emitter.scope.ident(name)),
      };
    }
  }
  if (
    h === 'call' &&
    node[1] === 'Colon' &&
    isStr(node[2]) &&
    isHead(node[3], 'Function')
  ) {
    const name = node[2];
    if (!emitter.scope.canDefine([name])) return { lines: [] };
    const before = emitter.scope.errorCount;
    const rhs = emitter.emit(node[3]);
    const colonParams = node[3].slice(2).filter(isStr);
    if (emitter.scope.errorCount > before) return { lines: [] };
    emitter.scope.claimFunction(name, colonParams);
    const body = node[3][1];
    emitter.scope.withBoundOnly(colonParams, () => recordMatrixReturn(emitter, name, body));
    emitter.scope.commitDefinitions([name]);
    return {
      lines: guardedBinding(
        emitter,
        [[name, emitter.scope.ident(name)]],
        [`${emitter.scope.ident(name)} = ${rhs}`],
      ),
      display: assignDisplay(sp, name, emitter.scope.ident(name)),
    };
  }
  // `\text{plot} <expr>` — the calculator's worker samples the value's
  // signature (free symbols × output shape) and the frontend renders it;
  // the python target emits the `sp.plot*` call the statically known
  // signature admits.
  if (h === 'Plot') {
    const before = emitter.scope.errorCount;
    const body = emitter.emit(node[1]);
    // A `\text{for}` domain carries per-variable (lo, hi) bounds —
    // either end may be absent (a one-sided bound keeps the signature's
    // default end; the worker fills None with its default).
    const bounds = plotDomainBounds(node[2], (name) => !emitter.scope.isValueBound(name));
    const domain = new Map<string, { lo?: string; hi?: string }>(
      bounds.map(
        ({ v, lo, hi }): [string, { lo?: string; hi?: string }] => [
          v,
          {
            lo: lo === undefined ? undefined : emitter.emit(lo),
            hi: hi === undefined ? undefined : emitter.emit(hi),
          },
        ],
      ),
    );
    if (node[2] !== undefined && domain.size === 0)
      emitter.scope.flag(
        'note',
        'plot: the \\text{for} condition gave no usable variable bounds — plotting over the default window',
      );
    if (emitter.scope.errorCount > before) return { lines: [] };
    if (emitter.scope.plotTarget === 'calc') {
      const dom =
        domain.size === 0
          ? ''
          : `, {${[...domain]
              .map(
                ([v, { lo, hi }]) =>
                  `${JSON.stringify(v)}: (${lo ?? 'None'}, ${hi ?? 'None'})`,
              )
              .join(', ')}}`;
      return { lines: [`_mc_plot(${body}${dom})`], plot: true };
    }
    return emitPlotPython(node[1], body, emitter, domain);
  }
  // `\text{solve}` / `\text{dsolve}` / `\text{pdesolve}` statements.
  // IR: ['Solve', eqs, vars, domain?] — eqs a node or List, vars a List
  // of bare names, domain the `\text{for}` condition (Element or a
  // relational bound). ['DSolve'|'PDESolve', eqs, depVars, ics] — depVars
  // a List of ['DepVar', name, var…], ics a List of
  // ['IC', name, order|'Nothing', pt, rhs].
  if (h === 'Solve') {
    const eqNodes = isHead(node[1], 'List') ? node[1].slice(1) : [node[1]];
    const varNames = isHead(node[2], 'List')
      ? node[2].slice(1).filter(isStr)
      : [];
    const before = emitter.scope.errorCount;
    const eqTexts = eqNodes.map((e) => emitter.emit(e));
    if (emitter.scope.errorCount !== before) return { lines: [] };
    const eqText =
      eqTexts.length === 1 ? eqTexts[0] : `[${eqTexts.join(', ')}]`;
    // The names the answer row displays on the left of `x = a1, a2, …` —
    // explicit solve vars, or the `\text{for}` domain variable.
    let dispVars = varNames;
    let call: string;
    let setSolve = false;
    const domain = node[3];
    let rd: [string, string] | undefined;
    if (domain !== undefined) {
      // `eq \text{ for } x \in S` / `x > a` — solveset over the domain.
      if (isHead(domain, 'Element') && isVariableName(domain[1])) {
        setSolve = true;
        call = `${sp}solveset(${eqText}, ${emitter.emit(domain[1])}, domain=${emitter.emit(domain[2])})`;
        if (dispVars.length === 0) dispVars = [domain[1]];
      } else if ((rd = emitter.relationalDomain(domain, varNames.length === 1 ? varNames[0] : undefined)) !== undefined) {
        setSolve = true;
        call = `${sp}solveset(${eqText}, ${emitter.emit(rd[1])}, domain=${rd[0]})`;
        if (dispVars.length === 0) dispVars = [rd[1]];
      } else if (isStr(domain)) {
        // `eq \text{ for } x` — a bare variable is just the solve-var.
        call = `${sp}solve(${eqText}, ${emitter.emit(domain)})`;
        if (dispVars.length === 0) dispVars = [domain];
      } else {
        emitter.scope.flag(
          'note',
          'the \\text{for} condition could not be read as a domain — solving without one',
        );
        call = '';
      }
    } else call = '';
    if (call === '') {
      const vs = varNames.map((v) => emitter.emit(v));
      const varText =
        vs.length === 0
          ? ''
          : `, ${vs.length === 1 ? vs[0] : `[${vs.join(', ')}]`}`;
      call = `${sp}solve(${eqText}${varText})`;
    }
    if (dispVars.length === 0) {
      // `\text{solve} x^2 = 1` with no var — let SymPy infer it like
      // before, but still name the answer `x = …` when the equation
      // has exactly one free symbol.
      const free = [
        ...new Set(eqNodes.flatMap((e) => freeNames(e))),
      ].filter(
        (n) =>
          !emitter.scope.decls.declaredFns.has(n) &&
          !emitter.scope.emit.functions.has(n) &&
          !emitter.scope.emit.matrices.has(n),
      );
      if (free.length === 1) dispVars = free;
    }
    const varExpr =
      dispVars.length === 0
        ? 'None'
        : dispVars.length === 1
          ? emitter.emit(dispVars[0])
          : `${sp}Tuple(${dispVars.map((v) => emitter.emit(v)).join(', ')})`;
    return {
      lines: [call],
      // Calculator rows show the answer as `x = a1, a2, …` — the calc
      // line carries the solve var as clean_and_simplify's second arg.
      calcLines: [setSolve
        ? `clean_and_simplify(${call}, ${varExpr})`
        : `_mc_solve(${eqText}, ${varExpr}${varNames.length === 0 && !isStr(domain) ? ', infer=True' : ''})`],
    };
  }
  if (h === 'DSolve' || h === 'PDESolve') {
    const fn = h === 'DSolve' ? 'dsolve' : 'pdsolve';
    const depSpecs = isHead(node[2], 'List') ? node[2].slice(1) : [];
    // Claim the unknowns first: every D site and bare name in the eqs
    // then applies the declared arg list (u(t,x), not u(t) and u(x)).
    const targets: string[] = [];
    const specIvars = new Map<string, string[]>();
    for (const d of depSpecs) {
      if (!isArr(d) || headOf(d) !== 'DepVar' || !isStr(d[1])) continue;
      const vars = d.slice(2).filter(isStr);
      specIvars.set(d[1], vars);
      emitter.scope.claimDepVar(d[1], vars);
      // The declared signature is authoritative for arg order — a
      // `u(x,t)` spec emits u(x,t) at every site even when the
      // derivative sites first saw `D(u,t)` (the seeded union's order).
      if (vars.length > 0) emitter.scope.emit.fnArgs.set(d[1], vars);
      // dsolve/pdsolve want the applied unknown `y(x)` — an unapplied
      // `y` raises TypeError, so a var-less spec contributes no target
      // (sympy then infers the unknown from the equation).
      if (vars.length > 0)
        targets.push(
          `${emitter.scope.emit.functions.get(d[1])!}(${vars
            .map((v) => emitter.emit(v))
            .join(', ')})`,
        );
    }
    const eqNodes = isHead(node[1], 'List') ? node[1].slice(1) : [node[1]];
    const before = emitter.scope.errorCount;
    const eqTexts = eqNodes.map((e) => emitter.emit(e));
    if (emitter.scope.errorCount !== before) return { lines: [] };
    if (h === 'PDESolve' && eqTexts.length > 1) {
      emitter.scope.flag(
        'error',
        'pdsolve solves a single equation — a system is not supported',
      );
      return { lines: [] };
    }
    const eqText =
      eqTexts.length === 1 ? eqTexts[0] : `[${eqTexts.join(', ')}]`;
    // SymPy accepts a scalar func only for a single equation — a list of
    // eqs needs a list of funcs, even a one-element list.
    const targetText =
      targets.length === 0
        ? ''
        : targets.length === 1 && eqTexts.length === 1
          ? `, ${targets[0]}`
          : `, [${targets.join(', ')}]`;
    const icNodes = isHead(node[3], 'List') ? node[3].slice(1) : [];
    const icEntries: [string, string][] = [];
    for (const ic of icNodes) {
      if (!isArr(ic) || headOf(ic) !== 'IC' || !isStr(ic[1])) continue;
      const ident =
        emitter.scope.emit.functions.get(ic[1]) ?? emitter.scope.ident(ic[1]);
      const pt = emitter.emit(ic[3]);
      const rhs = emitter.emit(ic[4]);
      const order = ic[2];
      if (order === 'Nothing' || order === undefined) {
        icEntries.push([`${ident}(${pt})`, rhs]);
      } else {
        // `f^{(k)}(pt)=rhs` — the derivative is in the unknown's first
        // variable, evaluated at the point.
        const v0 = emitter.emit(specIvars.get(ic[1])?.[0] ?? 'x');
        icEntries.push([
          `${sp}diff(${ident}(${v0}), ${v0}, ${emitter.emit(order)}).subs(${v0}, ${pt})`, rhs,
        ]);
      }
    }
    if (h === 'PDESolve' && icEntries.length > 0) {
      emitter.scope.flag(
        'note',
        'pdsolve takes no boundary/initial conditions — the equation is solved without them',
      );
      icEntries.length = 0;
    }
    let icsText = '';
    if (icEntries.length === 1) {
      const [[key, value]] = icEntries;
      icsText = `, ics={${key}: ${value}}`;
    } else if (icEntries.length > 1) {
      emitter.scope.needsInitialConditions = true;
      icsText = `, ics=_mc_initial_conditions([${icEntries.map(([key, value]) => `(${key}, ${value})`).join(', ')}])`;
    }
    return { lines: [`${sp}${fn}(${eqText}${targetText}${icsText})`] };
  }
  // `\python{ ... }` — verbatim user source. Python is never split,
  // re-evaluated, or given notebook-style trailing-expression semantics.
  // It executes exactly once and produces no implicit result row.
  if (h === 'PythonSource') {
    const code = isStr(node[1]) ? node[1] : '';
    if (code.trim() === '') return { lines: [] };
    return { lines: [code], silent: true };
  }
  if (h === 'Block' || h === 'WhereBlock')
    return {
      lines: node.slice(1).flatMap((s) => emitStatement(s, emitter).lines),
    };
  return emitExprStatement(node, emitter);
}

// Walk normalized IR for heads that only lower to Python.
