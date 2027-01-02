<script lang="ts">
  import { alignAnswers } from "../editor/align-answers";
  import {
    calcEngine,
    evaluate,
    interimEvaluate,
    type CalcRow,
  } from '../calc/calculator.svelte.ts';
  import { latexToStatementStrings } from '../compile/ir';
  import { mountStaticMath } from '../editor/static-math';
  import { highlightPython } from '../calc/python-highlight';
  import { appStore, type Cell } from '../state/store.svelte';
  import PlotView from '../plot/PlotView.svelte';
  import CopyButton from './CopyButton.svelte';

  // Both evaluation layouts use the worksheet prefix and return one
  // result row per top-level statement. Drop stale responses via seq.
  let { cell, index, sideBySide }: {
    cell: Cell;
    index: number;
    sideBySide: boolean;
  } = $props();

  let rows = $state<CalcRow[]>([]);
  const groups = $derived.by(() => {
    const result: CalcRow[][] = [];
    for (const row of rows) {
      const previous = result.at(-1);
      if (sideBySide && cell.kind === 'math' && !row.ok && row.line !== undefined &&
          previous && !previous[0].ok && previous[0].line === row.line) {
        previous.push(row);
      } else {
        result.push([row]);
      }
    }
    return result;
  });
  let pending = $state(false);
  // True while the shown rows came from the interim engine —
  // they're estimates, so the UI marks them until SymPy rows land.
  let interim = $state(false);
  // Per-cell opt-in to the generated-code block at the end of the cell.
  let showCode = $state(false);
  // The exact emitted program executed for this cell, including visible
  // `_mc_display_value` result capture.
  let cellCode = $state('');
  // Folded body of the clean_and_simplify helper block in the code block.
  let showHelpers = $state(false);
  // For the Copied flash on the code block's copy button.
  let copied = $state(false);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  function copyGeneratingCode(code: string) {
    // A denied copy rejects the promise — swallow it.
    navigator.clipboard.writeText(code).catch(() => {});
    copied = true;
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => (copied = false), 1200);
  }

  const statusLabel = $derived(
    calcEngine.status === 'loading'
      ? 'Loading SymPy engine…'
      : calcEngine.status === 'error'
        ? 'SymPy engine failed to load'
        : '…',
  );

  let seq = 0;
  $effect(() => {
    // This cell evaluates in the context of every cell above it — an
    // edit anywhere in the prefix re-triggers this cell's eval, so the
    // subscription covers the whole prefix's latex, not just ours.
    const prefix = appStore.cells
      .slice(0, index + 1)
      .map(({ kind, latex }) => ({ kind, latex }));
    const latex = cell.latex;
    // Read here so toggling the (a,b) pref re-triggers the eval below.
    const pairTuple = appStore.pairTuple;
    const subscriptDerivatives = appStore.subscriptDerivatives;
    // Same for the import-* pref: it rewrites the emitted program's
    // import line + qualifiers, so the eval must re-run with it.
    const importAll = appStore.importAll;
    const mine = ++seq;
    if (
      cell.kind === 'python'
        ? latex.trim() === ''
        : latexToStatementStrings(latex).length === 0
    ) {
      rows = [];
      pending = false;
      interim = false;
      cellCode = '';
      return;
    }
    pending = true;
    const timer = setTimeout(() => {
      if (mine !== seq) return;
      // While the engine boots, show CE's instant best-effort
      // result — rendered dimmed since the real eval is still pending.
      // The `pending` guard keeps a late interim from overwriting real
      // rows that already landed.
      if (calcEngine.status !== 'ready' && cell.kind === 'math') {
        // The interim engine only parses math, but the subscription
        // above also tracks Python source for the real evaluation.
        const priorMath = prefix.slice(0, -1).map((c) =>
          c.kind === 'math' ? c.latex : '',
        );
        interimEvaluate(latex, priorMath, {
          pairTuple,
          subscriptDerivatives,
        }).then((r) => {
          if (mine === seq && pending && r.length > 0) {
            rows = r;
            interim = true;
          }
        });
      }
      evaluate(appStore.cells.slice(0, index + 1), {
        pairTuple,
        subscriptDerivatives,
        importAll,
        // The registry spans the whole worksheet so a def below the
        // call still resolves (with the ordering note).
        worksheetCells: appStore.cells,
      }).then(
        (r) => {
          if (mine !== seq) return;
          rows = r.rows;
          cellCode = r.code ?? '';
          pending = false;
          interim = false;
        },
        (e) => {
          if (mine !== seq) return;
          rows = [{ ok: false, error: e instanceof Error ? e.message : String(e) }];
          pending = false;
          interim = false;
          cellCode = '';
        },
      );
    }, 200);
    return () => clearTimeout(timer);
  });

  // Split shown code around the emitted helper definitions
  // (clean_and_simplify, _mc_plot): head is everything before the
  // first `def`, sig is the def line itself, body is the indented
  // suites, rest is the remainder of the program.
  function splitHelperBlock(
    code: string,
  ): { head: string; sig: string; body: string; rest: string } | null {
    const lines = code.split('\n');
    const i = lines.findIndex((l) =>
      l.startsWith('def clean_and_simplify('),
    );
    if (i < 0) return null;
    let j = i + 1;
    // Swallow the helper suite plus any further top-level `def _mc_*`
    // helpers that follow it (the fold covers the whole prelude).
    while (j < lines.length) {
      while (j < lines.length && (lines[j] === '' || lines[j].startsWith(' ')))
        j++;
      if (!lines[j]?.startsWith('def _mc_')) break;
      j++;
    }
    return {
      head: lines.slice(0, i).join('\n'),
      sig: lines[i],
      body: lines.slice(i + 1, j).join('\n'),
      rest: lines.slice(j).join('\n'),
    };
  }

  // Split the post-helper program on its `# cell N` markers — one
  // section per cell. A single-cell program has no markers: the whole
  // rest is this cell's code (one section with an empty marker).
  function splitCellSections(
    code: string,
  ): { marker: string; body: string }[] {
    const sections: { marker: string; lines: string[] }[] = [];
    const lead: string[] = [];
    for (const l of code.split('\n')) {
      if (/^# cell \d+$/.test(l)) sections.push({ marker: l, lines: [] });
      else if (sections.length > 0)
        sections[sections.length - 1].lines.push(l);
      else lead.push(l);
    }
    if (sections.length === 0) return [{ marker: '', body: code }];
    sections[sections.length - 1].lines.unshift(...lead);
    return sections.map(({ marker, lines }) => ({
      marker,
      body: lines.join('\n'),
    }));
  }

  // The shown program and its folded regions: the helper block and
  // every prior cell's section start collapsed; this cell's section
  // always stays expanded.
  let openGraphs = $state<Record<string, boolean>>({});
  const shownCode = $derived(cellCode);
  const codeSplit = $derived(splitHelperBlock(shownCode));
  const codeSections = $derived(
    codeSplit === null ? [] : splitCellSections(codeSplit.rest),
  );
  // Index-keyed fold state for prior-cell sections — a fold stays open
  // across edits; stale indices just settle closed on next render.
  let openCells = $state<boolean[]>([]);

  function staticMath(el: HTMLElement, latex: string) {
    const sm = mountStaticMath(el);
    sm.set(latex);
    return { update: (next: string) => sm.set(next) };
  }
</script>

<div
  class="cell-output calc-output"
  class:calc-stacked={!sideBySide}
  class:empty={rows.length === 0 && !pending && cellCode === ''}
>
  <div class="calc-output-body">
    {#if rows.length > 0}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users need to focus the scroll region.) -->
      <div
        class="calc-rows"
        use:alignAnswers={sideBySide && cell.kind === 'math' ? groups.map(group => group[0].line) : []}
        class:pending={pending}
        role="region"
        aria-label="Calculator results"
        tabindex="0"
      >
        {#each groups as group, i (i)}
          {@const row = group[0]}
          <div class="calc-row" class:updating={i === 0 && pending && !interim}>
            {#if sideBySide && cell.kind === 'math' && !row.stdout && (!row.ok || row.plot === undefined)}
              <span class="calc-operator">{row.ok && row.equalsResult ? '=' : '⇒'}</span>
            {/if}
            <div class="calc-row-content">
              {#if row.stdout}
                <pre class="calc-stdout">{row.stdout}</pre>
              {/if}
              {#if row.ok && !row.stdout}
                {#if row.plot !== undefined}
                  <PlotView plot={row.plot} />
                {:else}
                  <div class="calc-result">
                    {#if row.latex !== undefined && row.latex !== ''}
                      <span class="calc-math" use:staticMath={row.latex ?? ''}
                      ></span>
                    {:else}
                      <code class="calc-text">{row.text ?? ''}</code>
                    {/if}
                    {#if row.approx !== undefined}
                      <span class="calc-approx">≈ {row.approx}</span>
                    {/if}
                  </div>
                {/if}
              {:else if !row.ok}
                {#each group as issue}
                  {#if !issue.ok}
                    <div
                      class="issue-line issue-{(issue.severity ?? 'error') === 'error'
                        ? 'error'
                        : 'note'}"
                    >
                      {#if (issue.severity ?? 'error') === 'error'}
                        <span class="parse-error-icon" aria-hidden="true">!</span>
                      {:else}
                        <span class="note-icon" aria-hidden="true">i</span>
                      {/if}
                      <code class="issue-text">{issue.line === undefined ? issue.error : `Line ${issue.line + 1}: ${issue.error}`}</code>
                      <CopyButton text={issue.error} />
                    </div>
                  {/if}
                {/each}
              {/if}
            </div>
            {#if i === 0 && pending && !interim}
              <span class="calc-stale" role="status">Updating…</span>
            {/if}
          </div>
        {/each}
        {#if interim}
          <span
            class="calc-interim"
            title="Estimate from the interim engine (Compute Engine) — replaced by the SymPy result once the engine finishes loading."
            >estimate · SymPy still loading</span
          >
        {/if}
      </div>
    {:else if pending}
      <!-- Empty cells and complete-but-empty results render nothing — a
           bare '…' reads as "still evaluating" forever. -->
      <span class="calc-status">{statusLabel}</span>
    {/if}
  </div>
  {#if cellCode !== ''}
    <div class="calc-code-toggle">
      <label>
        <input type="checkbox" bind:checked={showCode} />
        Show generating code
      </label>
      <button
        type="button"
        class="info-icon"
        aria-label="About the generating code"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <line x1="12" y1="11" x2="12" y2="16.5" />
          <circle cx="12" cy="7.5" r="0.75" fill="currentColor" />
        </svg>
        <span class="info-tip" role="tooltip" aria-hidden="true">
          The Python program MathCompile generated for this cell.
        </span>
      </button>
    </div>
  {/if}
  {#if showCode && cellCode !== ''}
      {#if codeSplit}
        <pre class="calc-code has-fold"><button
            type="button"
            class="code-copy"
            title="Copy the code that generates this cell's results"
            onclick={() => copyGeneratingCode(shownCode)}
            >{copied ? 'Copied' : 'Copy generating code'}</button
          ><code
            >{#each highlightPython(codeSplit.head) as tok, j (j)}<span
                class={tok.cls ? `tok-${tok.cls}` : undefined}
                >{tok.text}</span
              >{/each}{codeSplit.head === '' ? '' : '\n'}<button
              type="button"
              class="code-fold"
              title="Toggle the clean_and_simplify helper definitions"
              aria-expanded={showHelpers}
              onclick={() => (showHelpers = !showHelpers)}
              >{showHelpers ? '▾' : '▸'}</button
            ><span class="code-helper">{#each highlightPython(
                codeSplit.sig,
              ) as tok, j (j)}<span
                  class={tok.cls ? `tok-${tok.cls}` : undefined}
                  >{tok.text}</span
                >{/each}</span
            >{#if !showHelpers}<span
                class="code-elide"> ⋯</span>{/if}{'\n'}{#if showHelpers}{#each highlightPython(
                  codeSplit.body + '\n',
                ) as tok, j (j)}<span
                  class={tok.cls ? `tok-${tok.cls}` : undefined}
                  >{tok.text}</span
                >{/each}{/if}{#each codeSections as sec, s (s)}{#if s <
                  codeSections.length - 1 && sec.body.trim() !== ''}<button
                  type="button"
                  class="code-fold"
                  title="Toggle this cell's code"
                  aria-expanded={!!openCells[s]}
                  onclick={() => (openCells[s] = !openCells[s])}
                  >{openCells[s] ? '▾' : '▸'}</button
                >{/if}{#each highlightPython(
                  sec.marker,
                ) as tok, j (j)}<span
                  class={tok.cls ? `tok-${tok.cls}` : undefined}
                  >{tok.text}</span
                >{/each}{#if s === codeSections.length - 1 || openCells[s]}{#if sec.marker !==
                    '' && sec.body !== ''}{'\n'}{/if}{#each sec.body.split(/^# Graphing helpers\n([\s\S]*?)^# End graphing helpers/m) as part, k}{@const key = s + ':' + k}{#if k % 2}<button type="button" class="code-fold"
                      title="Toggle graphing helpers"
                      aria-expanded={!!openGraphs[key]}
                      onclick={() => (openGraphs[key] = !openGraphs[key])}
                      >{openGraphs[key] ? '▾' : '▸'}</button
                    ><span class="code-helper"># Graphing helpers</span>{#if !openGraphs[key]}<span class="code-elide"> ⋯</span>{/if}{/if}{#if k % 2 === 0 || openGraphs[key]}{#each highlightPython(
                    k % 2 ? '\n' + part.trimEnd() : part,
                  ) as tok, j (j)}<span
                    class={tok.cls ? `tok-${tok.cls}` : undefined}
                    >{tok.text}</span
                  >{/each}{/if}{/each}{:else if sec.body !== ''}<span
                  class="code-elide"> ⋯</span>{/if}{#if s <
                codeSections.length - 1}{'\n'}{/if}{/each}</code
          ></pre>
      {:else}
        <pre class="calc-code"><button
            type="button"
            class="code-copy"
            title="Copy the code that generates this cell's results"
            onclick={() => copyGeneratingCode(shownCode)}
            >{copied ? 'Copied' : 'Copy generating code'}</button
          ><code
            >{#each highlightPython(shownCode) as tok, j (j)}<span
                class={tok.cls ? `tok-${tok.cls}` : undefined}
                >{tok.text}</span
              >{/each}</code
          ></pre>
      {/if}
  {/if}
</div>
