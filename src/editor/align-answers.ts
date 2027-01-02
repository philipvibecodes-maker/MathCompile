import { applyLatexRules } from '../compile/latex';

export function alignAnswers(body: HTMLElement, initial: (number | undefined)[]) {
  let cleanup = () => {};

  function update(lines: (number | undefined)[]) {
    cleanup();
    const field = body.closest('.calc-side')?.querySelector<HTMLElement & { value: string }>('math-field');
    if (!field || !lines.length || body.querySelector('.plot-view')) return;
    const answers = Array.from(body.children) as HTMLElement[];
    let inputs: HTMLTableRowElement[] = [];

    function reset() {
      for (const input of inputs) input.style.height = '';
      for (const answer of answers) answer.style.marginTop = '';
    }

    function layout() {
      reset();
      const source = field!.value;
      if (applyLatexRules(source, ['displaylines-unwrap']) === source) return;
      const table = field!.querySelector(
        '.mq-root-block > .mq-displaylines > table, .mq-root-block > .mq-selection > .mq-displaylines > table',
      );
      if (!(table instanceof HTMLTableElement)) return;
      inputs = Array.from(table.rows);
      const populated = inputs.filter(input => !input.cells[0]?.classList.contains("mq-empty"));
      const slots = populated.length === lines.length ? populated : inputs;
      let bottom = body.getBoundingClientRect().top;
      for (const [i, answer] of answers.entries()) {
        const input = slots === inputs ? inputs[lines[i] ?? i] : slots[i];
        if (!input) continue;
        const height = answer.getBoundingClientRect().height;
        const rect = input.getBoundingClientRect();
        if (height > rect.height) input.style.height = height + 'px';
        const top = input.getBoundingClientRect().top;
        const offset = Math.max(0, top - bottom);
        answer.style.marginTop = offset + 'px';
        bottom += offset + height + 2;
      }
    }

    const observer = new ResizeObserver(layout);
    observer.observe(field);
    for (const answer of answers) observer.observe(answer);
    cleanup = () => {
      observer.disconnect();
      reset();
    };
  }

  update(initial);
  return { update, destroy: () => cleanup() };
}
