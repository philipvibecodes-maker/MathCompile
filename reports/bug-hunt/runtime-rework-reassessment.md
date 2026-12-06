# Runtime rework reassessment

Reassessment date: 2026-11-06

Branch: `codex/bug-review-workflow`

Scope: all 124 findings active after PR #114 removed CG-02, CG-16, and CG-21.

## Result

| Classification | Count |
| --- | ---: |
| Resolved | 6 |
| Superseded / no longer applicable under the new Python-cell contract | 3 |
| Partially addressed | 0 |
| Still open | 115 |
| **Total** | **124** |

“Still open — source” means the reported defective implementation and path are
unchanged by the runtime rework. It is not a claim that all 115 findings were
manually replayed in a browser. Changed execution-boundary findings were replayed
against the running app; the remaining findings were reassessed by tracing their
reported root cause against the current diff and current source.

Validation of the finished architecture included 1,130 unit tests, the 202-test
Playwright suite (198 passed, one pre-existing skip, and three stale expectations
updated for immutable bindings/Markdown; all three targeted reruns passed), the
four bug-review workflow checks, Svelte checking, compiler-boundary checking,
lint, and a production build. New real-worker browser regressions cover the
resolved CG-08, CG-11, and RENDER-13 paths. CG-09 and UI-16 retain their earlier
real-browser evidence; CG-38 has focused compiler regressions for both failed
assignments and failed definitions.

The reassessment does not modify `annotations.json` or erase prior reviewer
decisions.

## Findings affected by the rework

| ID | Classification | Current evidence |
| --- | --- | --- |
| CG-08 | Resolved | Assignment displays read the bound result. Function-definition displays now show only the signature and do not evaluate the body. A real-worker counter stayed at zero until the function was explicitly called. |
| CG-09 | Resolved | Two Python cells proved the first cell's trailing `next(it)` ran once: the second cell observed the next value as `2`, not `3`. Python cells no longer receive a second trailing-expression evaluation. |
| CG-11 | Resolved | Shared-runtime declarations use the live namespace rather than replacing it. Real-worker checks preserve Python scalars, matrices, `i`, and `e`; math attempts to replace Python bindings fail the immutable-binding guard. The registry now ignores nested/conditional/string-contained fake definitions and accepts Unicode and continued top-level definitions. |
| CG-38 | Resolved | Assignment and function metadata commit only after successful emission. Regression tests cover failed assignments and a failed fresh function definition followed by a valid definition and call. Immutable bindings also remove the reported invalid-reassignment transition. |
| RENDER-02 | Superseded | Python cells no longer create an implicit result row, so a bare string is not passed through mathematical cleanup. The string-rendering operation was removed rather than repaired. |
| RENDER-07 | Superseded | A bare Python string is no longer converted to result LaTeX, so the inverse-trig text rewrite is not reached. The formatter itself remains unchanged. |
| RENDER-13 | Resolved | Generated code now renders independently of result-row count. A silent definition-only Python cell exposes its exact source when “Show generating code” is checked. |
| RENDER-16 | Superseded | Python cells no longer implicitly display a returned tensor expression. Tensor slot rendering itself was not repaired. |
| UI-16 | Resolved | Real Alt+M conversion of a focused math field completed with no `pageerror`; teardown writes are deferred and guarded by component lifetime. |

## Complete compiler/calculator matrix

| ID | Status | Basis |
| --- | --- | --- |
| CG-01 | Still open | Source root unchanged |
| CG-03 | Still open | Source root unchanged |
| CG-04 | Still open | Source root unchanged |
| CG-05 | Still open | Source root unchanged |
| CG-06 | Still open | Source root unchanged |
| CG-07 | Still open | Snapshot implementation unchanged |
| CG-08 | Resolved | Unit and real-worker browser regression |
| CG-09 | Resolved | Replayed against real worker |
| CG-10 | Still open | Congruence lowering unchanged |
| CG-11 | Resolved | Unit and real-worker browser regressions |
| CG-12 | Still open | Tuple kind propagation unchanged |
| CG-13 | Still open | Higher-derivative lowering unchanged |
| CG-14 | Still open | Solver variable selection unchanged |
| CG-15 | Still open | Matrix integration lowering unchanged |
| CG-17 | Still open | Matrix-valued word-operation kind propagation unchanged |
| CG-18 | Still open | Standalone dependency closure unchanged |
| CG-19 | Still open | Identity-solver result protocol unchanged |
| CG-20 | Still open | Callable-result normalization unchanged |
| CG-22 | Still open | Applied-head definition normalization unchanged |
| CG-23 | Still open | Free-name analysis unchanged |
| CG-24 | Still open | Declared/observed call-argument tracking unchanged |
| CG-25 | Still open | Assignment-target normalization unchanged |
| CG-26 | Still open | Piecewise eager evaluation unchanged |
| CG-27 | Still open | Worker snapshot/prelude cache unchanged |
| CG-28 | Still open | Vector-field shape propagation unchanged |
| CG-29 | Still open | Curl coordinate inference unchanged |
| CG-30 | Still open | Duplicate initial-condition handling unchanged |
| CG-31 | Still open | Cross-cell assumption installation unchanged |
| CG-32 | Still open | Differential subscript reinterpretation unchanged |
| CG-33 | Still open | Third-subscript derivative parsing unchanged |
| CG-34 | Still open | Zero-argument Python-call lowering unchanged |
| CG-35 | Still open | Chained-negated-relation normalization unchanged |
| CG-36 | Still open | Integration-constant exhaustion unchanged |
| CG-37 | Still open | Native-list vector arithmetic unchanged |
| CG-38 | Resolved | Failed assignment/definition metadata regressions |
| CG-39 | Still open | Prototype-bearing lookup tables unchanged |

## Complete plotting matrix

The runtime rework did not alter the plotting samplers, bounds/domain analysis,
Plotly export, ECharts conversion, or plot retry lifecycle. Result capture around
`_mc_plot` changed, but none of the reported root causes did.

| ID | Status | Basis |
| --- | --- | --- |
| PLOT-01 | Still open | Source root unchanged |
| PLOT-02 | Still open | Source root unchanged |
| PLOT-03 | Still open | Source root unchanged |
| PLOT-04 | Still open | Source root unchanged |
| PLOT-05 | Still open | Source root unchanged |
| PLOT-06 | Still open | Source root unchanged |
| PLOT-07 | Still open | Source root unchanged |
| PLOT-08 | Still open | Source root unchanged |
| PLOT-09 | Still open | Source root unchanged |
| PLOT-10 | Still open | Source root unchanged |
| PLOT-11 | Still open | Source root unchanged |
| PLOT-12 | Still open | Source root unchanged |
| PLOT-13 | Still open | Source root unchanged |
| PLOT-14 | Still open | Source root unchanged |
| PLOT-15 | Still open | Source root unchanged |
| PLOT-16 | Still open | Plot identifier emission unchanged |
| PLOT-17 | Still open | Renderer retry lifecycle unchanged |
| PLOT-18 | Still open | Array sampling/lambdify behavior unchanged |

## Complete rendering matrix

| ID | Status | Basis |
| --- | --- | --- |
| RENDER-01 | Still open | Static result renderer unchanged |
| RENDER-02 | Superseded | Implicit Python result operation removed |
| RENDER-03 | Still open | Python-result path removed, but text escape/round-trip defect remains |
| RENDER-04 | Still open | Python-result path removed, but generic text parser still blanks valid braces |
| RENDER-05 | Still open | MathQuill mathspeak implementation unchanged |
| RENDER-06 | Still open | Tall-delimiter caret layout unchanged |
| RENDER-07 | Superseded | Implicit Python result operation removed |
| RENDER-08 | Still open | Color-model CSS construction unchanged |
| RENDER-09 | Still open | Narrow layout unchanged |
| RENDER-10 | Still open | Paired-script width layout unchanged |
| RENDER-11 | Still open | Fraktur font assets/fallback unchanged |
| RENDER-12 | Still open | Blackboard command dispatch unchanged |
| RENDER-13 | Resolved | Replayed in browser with silent Python source |
| RENDER-14 | Still open | Empty-span formatting unchanged |
| RENDER-15 | Still open | Cached issue-anchor geometry unchanged |
| RENDER-16 | Superseded | Implicit Python tensor result operation removed |
| RENDER-17 | Still open | Code-section parsing still scans user source for `# cell N` |
| RENDER-18 | Still open | Output overflow layout unchanged |
| RENDER-19 | Still open | Array column specifications unchanged |
| RENDER-20 | Still open | Text-table parsing unchanged |
| RENDER-21 | Still open | Gathered alignment unchanged |
| RENDER-22 | Still open | Annotation body grouping unchanged |
| RENDER-23 | Still open | LaTeX source display rewriting unchanged |
| RENDER-24 | Still open | Missing bold typography unchanged |
| RENDER-25 | Still open | Cancel-to renderer unchanged |
| RENDER-26 | Still open | Vertical caret-hop positioning unchanged |
| RENDER-27 | Still open | Python exceptions still use outer statement line zero |
| RENDER-28 | Still open | Nested-grid anchor mapping unchanged |
| RENDER-29 | Still open | Verbatim macro fallback unchanged |
| RENDER-30 | Still open | Symbol glyph mappings unchanged |
| RENDER-31 | Still open | Parser-depth rejection/selection behavior unchanged |
| RENDER-32 | Still open | Evaluation-bar rewriting unchanged |
| RENDER-33 | Still open | Canonical command cleanup unchanged |
| RENDER-34 | Still open | Aligned cell-style conflict unchanged |
| RENDER-35 | Still open | Null-delimiter serialization unchanged |
| RENDER-36 | Still open | Sized-delimiter suffix serialization unchanged |

## Complete UI matrix

| ID | Status | Basis |
| --- | --- | --- |
| UI-01 | Still open | Python-to-math canonicalization path unchanged |
| UI-02 | Still open | Focused-row deletion state unchanged |
| UI-03 | Still open | Autocomplete selection logic unchanged |
| UI-04 | Still open | Picker scroll dismissal unchanged |
| UI-05 | Still open | Python overlay refocus behavior unchanged |
| UI-06 | Still open | Python Alt+Shift+Enter handlers unchanged |
| UI-07 | Still open | In-memory behavior after persistence failure unchanged |
| UI-08 | Still open | Initial localStorage failure path unchanged |
| UI-09 | Still open | Compound help insertion unchanged |
| UI-10 | Still open | Picker/matrix-menu pointer ordering unchanged |
| UI-11 | Still open | Delayed palette refocus unchanged |
| UI-12 | Still open | Multiline clipboard normalization unchanged |
| UI-13 | Still open | Matrix-menu cancellation during conversion unchanged |
| UI-14 | Still open | IME composition handling unchanged |
| UI-15 | Still open | Worksheet-menu Escape/same-sheet focus unchanged |
| UI-16 | Resolved | Replayed with page-error capture |
| UI-17 | Still open | Autocomplete scroll-into-view behavior unchanged |
| UI-18 | Still open | Search-overlay selection settling unchanged |
| UI-19 | Still open | Raw-text insertion path unchanged |
| UI-20 | Still open | Clipboard success indication unchanged |
| UI-21 | Still open | Cross-worksheet editor-history identity unchanged |
| UI-22 | Still open | Legacy migration removal ordering unchanged |
| UI-23 | Still open | Matrix dimension display bounds unchanged |
| UI-24 | Still open | Worksheet filename suffix stripping unchanged |
| UI-25 | Still open | Help ranking tiers unchanged |
| UI-26 | Still open | Physical-code shortcut matching unchanged |
| UI-27 | Still open | Native numeric undo/store synchronization unchanged |
| UI-28 | Still open | Undo caret snapshot behavior unchanged |
| UI-29 | Still open | Tooltip accessibility metadata unchanged |
| UI-30 | Still open | Completion active-descendant state unchanged |
| UI-31 | Still open | Palette prompt ARIA references unchanged |
| UI-32 | Still open | Matrix contextual instructions unchanged |
| UI-33 | Still open | Output resizing remains pointer-only |
| UI-34 | Still open | Debounced help-selection clamping unchanged |

## Architectural conclusion

The finished rework removes the duplicated Python trailing-expression path,
hidden definition-display execution, Python/math namespace replacement, failed
statement metadata leaks, silent-cell code hiding, and the focused-field teardown
exception. Python and math now execute against one authoritative runtime
namespace; the compiler defers unknown declarations to that namespace and math
bindings are immutable.

It does **not** broadly repair unrelated parsing, mathematical lowering,
plotting, rendering, or editor defects: 115 findings remain open. Every active
ID is listed above. The unchanged entries are source-traced carryforwards, not
claims of 115 fresh browser reproductions.
