import {
  isMqKeyTarget,
  pointerRecentlyDown,
  type MathFieldElement,
  type MoveOutDetail,
} from './math-field';
import { applyLatexRules, outputLatex } from '../compile/latex';
import { attachAutocompleteMenu } from './ac-menu';
import { attachSymbolPicker } from './ac-picker';
import { attachMatrixMenu } from './matrix-menu';
import { readHelpContext, type HelpContext } from './context-help';
import { SMART_AUTO_COMMANDS } from './smart-commands';

export interface FieldCallbacks {
  onChange: (latex: string) => void;
  // Create a new cell below the current one on the new-cell event.
  onNewCell?: () => void;
  enterAddsCell?: () => boolean;
  // Caret hit the top/bottom edge of the field: hop to the adjacent cell.
  onMoveOut?: (direction: 'up' | 'down') => void;
  // Backspace/Delete pressed while the field holds only a blank line.
  onDeleteOut?: (direction: 'forward' | 'backward') => void;
  onFocus?: () => void;
  // Whether this field is still the app's focused cell — gates the
  // blur-to-nowhere refocus so a cell hop already owned by another
  // field can't be stolen back.
  ownsFocus?: () => boolean;
  // Caret context for the help strip under the cell; null when the
  // caret sits in no hint-bearing position (or the field blurs).
  onCaretContext?: (ctx: HelpContext | null) => void;
}

export interface FieldHandle {
  focus: (edge?: 'start' | 'end') => void;
  getValue: () => string;
  setValue: (latex: string) => void;
  cancelPendingEdit?: () => void;
  canInsertLatex?: () => boolean;
  // Inserts LaTeX at the caret. Bare commands use the usual typing
  // behavior, including caret placement inside a newly opened slot.
  insertLatex?: (latex: string) => boolean;
  // Smart mode = MQ autoCommands + autoSubscriptNumerals.
  setSmartMode: (v: boolean) => void;
  // Per-line anchors of the rendered \\displaylines, in field-relative
  // px — the index is the \\-row index (statement order). `top`/`height`
  // frame the line; `right` is the line's content end, where an inline
  // issue tail would start. Used to pin indicators beside a line.
  lineAnchors: () => { top: number; height: number; right: number }[];
  dispose: () => void;
}

// "Only one blank line": an empty field, or a lone \displaylines wrap
// around nothing (what a single Enter-then-blank line serializes as) —
// outputLatex is the sanctioned unwrap of both forms.
const isBlank = (latex: string) => outputLatex(latex).trim() === '';

// Attach the app's editing behavior to a <math-field>: translates the
// element's DOM events into FieldCallbacks and returns the FieldHandle
// the rest of the app sees. Nothing outside src/editor/ touches
// MathQuill — math-field.ts owns MQ internals, this file owns the
// app-facing contract.
export function attachField(
  el: MathFieldElement,
  cb: FieldCallbacks,
): FieldHandle {
  el.enterAddsCell = cb.enterAddsCell;
  const reportContext = () =>
    cb.onCaretContext?.(readHelpContext(el));
  const handleInput = () => {
    cb.onChange(el.value);
    reportContext();
  };
  const handleFocusIn = () => {
    cb.onFocus?.();
    reportContext();
  };

  // A blur to nowhere that no click caused is a programmatic blur —
  // Vimium's insert-mode Escape does exactly this (and eats the
  // keydown, so the field never sees it). Refocus the cell: Escape
  // must always land the user back in the input.
  const handleFocusOut = (e: FocusEvent) => {
    cb.onCaretContext?.(null);
    if (e.relatedTarget !== null || pointerRecentlyDown()) return;
    // Vimium's Escape blurs to nowhere — but a blur-to-nothing can
    // also arrive mid-transfer while focus is heading to another cell
    // (Shift+Enter's new-cell handoff). Defer a tick and only refocus
    // if focus is still stranded by then.
    setTimeout(() => {
      const ae = document.activeElement;
      const stranded = ae === document.body || ae === el || ae === null;
      if (stranded && (cb.ownsFocus?.() ?? true)) el.mq?.focus();
    });
  };

  // move-out: hop cells on vertical edges; skip selection extensions
  // (shift-arrow dead-ends emit move-out with selecting=true).
  const handleMoveOut = (ev: Event) => {
    const detail = (ev as CustomEvent<MoveOutDetail>).detail;
    if (detail.selecting) return;
    if (detail.direction === 'upward') cb.onMoveOut?.('up');
    else if (detail.direction === 'downward') cb.onMoveOut?.('down');
  };
  const handleNewCell = () => cb.onNewCell?.();
  // Backspace/Delete on a blank cell deletes the cell — intercept before
  // MQ's hidden textarea so MQ never munges the keypress.
  const handleKeydown = (e: KeyboardEvent) => {
    if (!isMqKeyTarget(e.target)) return;
    if (
      (e.key === 'Backspace' || e.key === 'Delete') &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      isBlank(el.value)
    ) {
      e.preventDefault();
      cb.onDeleteOut?.(e.key === 'Backspace' ? 'backward' : 'forward');
    }
  };

  el.addEventListener('input', handleInput);
  el.addEventListener('focusin', handleFocusIn);
  el.addEventListener('focusout', handleFocusOut);
  el.addEventListener('move-out', handleMoveOut);
  el.addEventListener('new-cell', handleNewCell);
  el.addEventListener('keydown', handleKeydown, true);
  // Caret moves that fire no input event: arrow/home/end keys land in
  // keyup, mouse repositioning in click.
  el.addEventListener('keyup', reportContext);
  el.addEventListener('click', reportContext);

  const detachAutocomplete = attachAutocompleteMenu(el);
  const detachPicker = attachSymbolPicker(el);
  const matrixMenu = attachMatrixMenu(el);

  return {
    focus: (edge) => el.focus({ edge }),
    getValue: () => el.value,
    setValue: (latex) => {
      el.value = latex;
      // A programmatic set fires no input event — if MathQuill rejected
      // or canonicalized the value (unparseable latex wipes the field),
      // push the effective value back so the store/output column can't
      // keep displaying latex the field doesn't contain.
      if (el.value !== latex) cb.onChange(el.value);
    },
    cancelPendingEdit: () => {
      // Read after cancellation so callers get the restored source
      // before converting or flushing the outgoing worksheet.
      if (matrixMenu.cancel()) cb.onChange(el.value);
    },
    canInsertLatex: () => !!el.mq && !el.isRawTextCaret,
    insertLatex: (latex) => {
      const mq = el.mq;
      if (!mq || el.isRawTextCaret) return false;
      if (/^\\[a-z]+$/i.test(latex)) mq.cmd(latex);
      else mq.write(latex);
      return true;
    },
    setSmartMode: (v) =>
      el.config({
        autoCommands: v ? SMART_AUTO_COMMANDS : '',
        autoSubscriptNumerals: v,
      }),
    lineAnchors: () => {
      const fieldRect = el.getBoundingClientRect();
      const toAnchor = (r: DOMRect) => ({
        top: r.top - fieldRect.top,
        height: r.height,
        right: r.right - fieldRect.left,
      });
      const root = el.querySelector<HTMLElement>('.mq-root-block');
      const source = el.value;
      if (root && applyLatexRules(source, ['displaylines-unwrap']) !== source) {
        // Only the compiler's outer displaylines wrapper owns source
        // lines. Gathered expressions use the same grid styling.
        const grid = root.querySelector(
          ':scope > .mq-displaylines, :scope > .mq-selection > .mq-displaylines',
        );
        const table = grid?.querySelector(':scope > table');
        const rows = table?.querySelectorAll(':scope > tr, :scope > tbody > tr');
        if (rows?.length)
          return Array.from(rows, (row) => {
            const cell = row.querySelector(':scope > td:last-child');
            return toAnchor((cell ?? row).getBoundingClientRect());
          });
      }
      // Single-line field: the root block is the line; anchor at its
      // last rendered child's right edge so a tail hugs the expression.
      const last = root?.lastElementChild ?? el;
      return [toAnchor(last.getBoundingClientRect())];
    },
    dispose() {
      el.removeEventListener('input', handleInput);
      el.removeEventListener('focusin', handleFocusIn);
      el.removeEventListener('focusout', handleFocusOut);
      el.removeEventListener('move-out', handleMoveOut);
      el.removeEventListener('new-cell', handleNewCell);
      el.removeEventListener('keydown', handleKeydown, true);
      el.removeEventListener('keyup', reportContext);
      el.removeEventListener('click', reportContext);
      detachAutocomplete();
      detachPicker();
      matrixMenu.dispose();
    },
  };
}
