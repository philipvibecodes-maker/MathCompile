import { mq3, type MQ, type MQConfig } from './mathquill';

export type MoveDirection = 'upward' | 'downward' | 'forward' | 'backward';

// True when a DOM event originated in MathQuill's hidden textarea —
// overlay inputs appended to the field (the symbol picker's search box)
// also live inside the host, and their keystrokes must not be treated
// as math typing by field-level keydown handlers.
export function isMqKeyTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement && target.closest('.mq-textarea') !== null
  );
}

// ms timestamp of the last real pointer press anywhere on the page.
// Vimium's insert-mode Escape calls activeElement.blur() and swallows
// the keydown entirely, so the only signal left is a blur that no
// pointerdown preceded. Key-driven blurs we must NOT fight (Tab)
// carry a relatedTarget instead — see attach-field's focusout guard.
export let lastPointerDownAt = -Infinity;
if (typeof window !== 'undefined')
  window.addEventListener(
    'pointerdown',
    () => {
      lastPointerDownAt = Date.now();
    },
    true,
  );

export function pointerRecentlyDown(): boolean {
  return Date.now() - lastPointerDownAt < 300;
}

// e2e reset: shared-page tests run back-to-back, so a click from the
// PREVIOUS test can still be inside the 300ms window when the next
// test's blur() runs — aging the clock out keeps each test's blurs
// looking pointer-less, like a fresh page load would.
export function resetLastPointerDown(): void {
  lastPointerDownAt = -Infinity;
}

export interface MoveOutDetail {
  direction: MoveDirection;
  /** true when the out-of-field move came from a selection extension. */
  selecting: boolean;
}

/**
 * Framework-free `<math-field>` custom element wrapping a vendored
 * MathQuill v3 EditableField. Owns the e2e-facing contract: a
 * `<math-field>` host that dispatches `input` on edits and `move-out`
 * (detail.direction: up/down/forward/backward) when the caret leaves
 * the field.
 *
 * Keymap contract:
 * - Enter reaches MQ first. Outside grids, the app can opt into opening
 *   a new worksheet row. The default is a MathQuill line break.
 *   LatexCommandInput Enter stays MQ-owned (command acceptance).
 * - Shift+Enter → cancelable capture-phase keydown interception →
 *   `new-cell` event; MQ never sees the keypress.
 * - move-out selecting flag lets the app suppress cell hops while
 *   shift-selecting.
 *
 * The app's FieldHandle contract and cell-level key behavior live in
 * attach-field.ts; this file only turns MQ handlers into DOM events.
 */
export class MathFieldElement extends HTMLElement {
  static readonly tag = 'math-field';

  enterAddsCell?: () => boolean;

  /** Set before/after connect; passed through to MQ `config()`. */
  private _options: MQConfig = {};
  get options(): MQConfig {
    return this._options;
  }
  set options(value: MQConfig) {
    this._mq?.config(value);
    this._options = value;
  }

  private host: HTMLSpanElement | undefined;
  private _mq: MQ | undefined;

  get mq(): MQ | undefined {
    return this._mq;
  }

  get isRawTextCaret(): boolean {
    return this._mq?.isInTextBlock() ?? false;
  }

  get value(): string {
    return this._mq?.latex() ?? '';
  }
  set value(latex: string) {
    this._mq?.latex(latex);
    // A programmatic latex() doesn't run the edit path that bubbles
    // 'reflow' — refresh reflow hooks (e.g. \python highlight ranges)
    // so hydrated blocks render like typed ones.
    this._mq?.reflow();
    this.updatePlotSpacing();
  }

  // MathQuill discards unescaped spaces in math mode. Preserve the
  // visible gap after a leading plot marker without changing its LaTeX.
  private updatePlotSpacing() {
    const isEditorOverlay = (el: Element) =>
      el.matches('.mq-cursor, .mq-latex-command-input-wrapper');
    for (const marker of this.host?.querySelectorAll('.mq-text-mode') ?? []) {
      let previous = marker.previousElementSibling;
      while (previous && isEditorOverlay(previous)) previous = previous.previousElementSibling;
      let next = marker.nextElementSibling;
      while (next && isEditorOverlay(next)) next = next.nextElementSibling;
      marker.classList.toggle('mc-plot-gap',
        !previous && marker.textContent?.trimStart() === 'plot' &&
        next !== null && next.textContent !== '\u00a0',
      );
    }
  }

  connectedCallback() {
    if (this._mq) return;
    this.host = document.createElement('span');
    this.host.className = 'mq-mount';
    this.appendChild(this.host);

    // Make the host itself focusable (off the tab order) so programmatic
    // focus() — e.g. Playwright's locator.focus() — lands somewhere real;
    // the focus listener below hands it to MQ's hidden textarea.
    if (!this.hasAttribute('tabindex')) this.tabIndex = -1;
    this.addEventListener('focus', (e) => {
      // 'focus' doesn't bubble, so this only fires for the host itself —
      // MQ-internal focus (the textarea) has a different target.
      if (e.target === this) this._mq?.focus();
    });

    const opts = this._options;
    const userHandlers = opts.handlers;
    this._mq = mq3.MathField(this.host, {
      ...opts,
      // Typed matrix commands defer to the rows/columns menu
      // (matrix-menu.ts) instead of inserting a default 2x2 grid.
      matrixDimensionsMenu: true,
      handlers: {
        ...userHandlers,
        edit: (mq) => {
          this.updatePlotSpacing();
          this.dispatchEvent(new InputEvent('input', { bubbles: true }));
          userHandlers?.edit?.(mq);
        },
        enter: (mq) => {
          if (userHandlers?.enter) {
            userHandlers.enter(mq);
          } else if (this.enterAddsCell?.() && !this.enterEditsBlock()) {
            this.emitNewCell();
          } else {
            (mq as MQ).insertLineBreak();
          }
        },
        moveOutOf: (dir, mq) => {
          this.emitMoveOut(dir === -1 ? 'backward' : 'forward');
          userHandlers?.moveOutOf?.(dir, mq);
        },
        upOutOf: (mq) => {
          this.emitMoveOut('upward');
          userHandlers?.upOutOf?.(mq);
        },
        downOutOf: (mq) => {
          this.emitMoveOut('downward');
          userHandlers?.downOutOf?.(mq);
        },
        selectOutOf: (dir, mq) => {
          this.emitMoveOut(dir === -1 ? 'backward' : 'forward', true);
          userHandlers?.selectOutOf?.(dir, mq);
        },
        deleteOutOf: (dir, mq) => {
          this.dispatchEvent(
            new CustomEvent('delete-out', {
              bubbles: true,
              detail: { direction: dir === -1 ? 'backward' : 'forward' },
            }),
          );
          userHandlers?.deleteOutOf?.(dir, mq);
        },
      },
    });

    // Handle Shift+Enter before it reaches MQ's hidden textarea.
    // MQ can reselect that textarea after the new cell takes focus.
    this.addEventListener(
      'keydown',
      (e) => {
        if (!isMqKeyTarget(e.target)) return;
        if (
          e.key === 'Enter' &&
          e.shiftKey &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey
        ) {
          e.preventDefault();
          e.stopPropagation();
          this.emitNewCell();
        }
      },
      true,
    );

    this._mq.config(this._options);
  }

  private enterEditsBlock(): boolean {
    // A selection hides the cursor. Inspect its location as well so
    // Enter still adds a grid row when part of a matrix entry is selected.
    const caret = this.host?.querySelector('.mq-cursor, .mq-selection');
    const block = caret?.closest(
      '.mq-matrix, .mq-aligned, .mq-substack, .mq-displaylines, .mq-python',
    );
    return !!block && !block.classList.contains('mq-displaylines');
  }

  private emitNewCell() {
    this.dispatchEvent(new CustomEvent('new-cell', { bubbles: true }));
  }

  private emitMoveOut(direction: MoveDirection, selecting = false) {
    this.dispatchEvent(
      new CustomEvent<MoveOutDetail>('move-out', {
        bubbles: true,
        detail: { direction, selecting },
      }),
    );
  }

  // Options extend the platform's FocusOptions so the signature stays
  // compatible with HTMLElement.focus.
  focus(opts?: FocusOptions & { edge?: 'start' | 'end' }) {
    const mq = this._mq;
    if (!mq) return;
    mq.focus();
    if (opts?.edge === 'start') mq.moveToLeftEnd();
    else if (opts?.edge === 'end') mq.moveToRightEnd();
  }

  blur() {
    this._mq?.blur();
  }

  config(options: MQConfig) {
    this.options = { ...this._options, ...options };
  }
}

export function defineMathField() {
  if (!customElements.get(MathFieldElement.tag))
    customElements.define(MathFieldElement.tag, MathFieldElement);
}
