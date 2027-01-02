import {
  COMPLETIONS,
  matchCompletions,
  type CompletionItem,
} from './completions';
import { mountStaticMath } from './static-math';
import { revealInPopup } from './popup-scroll';
import {
  loadCompletionUsage,
  recordCompletionUse,
} from '../state/persistence';
import { isMqKeyTarget, type MathFieldElement } from './math-field';

// On-demand symbol picker: Ctrl+Space opens a searchable grid anchored
// under the caret with rendered previews of every candidate command.
// Type to filter, arrows move within the grid, Enter/click inserts the
// command at the caret, Esc (or clicking away) closes and refocuses the
// field. Nothing pops up while typing — the picker is explicit only.
export function attachSymbolPicker(field: MathFieldElement) {
  const wrap = document.createElement('div');
  wrap.className = 'mc-pick';
  wrap.hidden = true;

  const input = document.createElement('input');
  input.className = 'mc-pick-q';
  input.placeholder = 'symbol or command…';
  input.setAttribute('spellcheck', 'false');

  const grid = document.createElement('div');
  grid.className = 'mc-pick-grid';

  wrap.append(input, grid);
  field.appendChild(wrap);

  // Clicks on the picker's own chrome (padding, grid gaps) keep the
  // search input focused; only the input takes a real mousedown.
  wrap.addEventListener('mousedown', (e) => {
    if (e.target !== input) e.preventDefault();
  });

  const cardCache = new Map<string, HTMLElement>();
  let items: CompletionItem[] = [];
  let sel = 0;

  const card = (item: CompletionItem, i: number) => {
    let el = cardCache.get(item.name);
    if (!el) {
      el = document.createElement('div');
      el.className = 'mc-pick-card';
      const prev = document.createElement('span');
      prev.className = 'mc-pick-prev';
      mountStaticMath(prev).set(item.preview ?? `\\${item.name}`);
      const name = document.createElement('span');
      name.className = 'mc-pick-name';
      name.textContent = item.name;
      el.title = item.name;
      el.append(prev, name);
      el.addEventListener('mousedown', (e) => {
        // Keep the search input focused until accept runs.
        e.preventDefault();
        accept(item);
      });
      cardCache.set(item.name, el);
    }
    el.classList.toggle('sel', i === sel);
    el.dataset.i = String(i);
    return el;
  };

  const render = () => {
    // Same scored match as the inline menu — fuzzy + hints + usage —
    // with no cap so the grid still shows every hit in rank order.
    const usage = loadCompletionUsage();
    items = input.value.trim()
      ? matchCompletions(input.value.trim(), COMPLETIONS.length, usage, field.value)
      : matchCompletions('', COMPLETIONS.length, usage, field.value);
    sel = Math.min(sel, Math.max(0, items.length - 1));
    grid.replaceChildren(...items.map(card));
    revealInPopup(grid, grid.children[sel]);
  };

  const open = () => {
    const cursor = field.querySelector<HTMLElement>('.mq-cursor');
    const anchor =
      cursor?.getBoundingClientRect() ?? field.getBoundingClientRect();
    const fr = field.getBoundingClientRect();
    const viewportRight = document.documentElement.clientWidth;
    wrap.style.maxWidth = `${viewportRight - 16}px`;
    wrap.hidden = false;
    input.value = '';
    sel = 0;
    render();
    const height = wrap.offsetHeight;
    const fitsAbove = anchor.top >= height + 4;
    const fitsBelow = window.innerHeight - anchor.bottom >= height + 4;
    const top = !fitsBelow && fitsAbove ? anchor.top - height - 4 : anchor.bottom + 4;
    wrap.style.top = `${top - fr.top}px`;
    const panelWidth = wrap.offsetWidth;
    const left = Math.max(fr.left, Math.min(anchor.left, fr.right - panelWidth - 4));
    const visibleLeft = Math.max(8, Math.min(left, viewportRight - panelWidth - 8));
    wrap.style.left = `${visibleLeft - fr.left}px`;
    input.focus({ preventScroll: true });
  };

  const close = (refocus = true) => {
    wrap.hidden = true;
    if (refocus) field.mq?.focus();
  };

  const accept = (item: CompletionItem) => {
    // Return focus to the field before insertion. A matrix command can
    // then hand it off to the dimensions menu.
    close();
    const mq = field.mq;
    if (mq && !field.isRawTextCaret) {
      mq.cmd('\\' + item.name);
      recordCompletionUse(item.name);
    }
  };

  const move = (delta: number) => {
    if (!items.length) return;
    sel = (sel + delta + items.length) % items.length;
    items.forEach((_, i) =>
      grid.children[i]?.classList.toggle('sel', i === sel),
    );
    revealInPopup(grid, grid.children[sel]);
  };

  const onFieldKeydown = (e: KeyboardEvent) => {
    if (
      e.code === 'Space' &&
      (e.ctrlKey || e.metaKey) &&
      !e.altKey &&
      !e.shiftKey
    ) {
      e.preventDefault();
      e.stopPropagation();
      if (wrap.hidden && isMqKeyTarget(e.target) && !field.isRawTextCaret) open();
    }
  };

  const onInputKeydown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
      move(e.key === 'ArrowDown' ? columns : -columns);
    }
    else if (e.key === 'ArrowRight') move(1);
    else if (e.key === 'ArrowLeft') move(-1);
    else if (e.key === 'Enter') {
      if (items[sel]) accept(items[sel]);
    } else if (e.key === 'Escape') {
      close();
      return;
    } else return;
    e.preventDefault();
  };

  const onInput = () => {
    sel = 0;
    render();
  };
  // attachField restores focus after a pointerless blur if the field
  // still owns focus. During teardown this handler only closes the picker.
  const onBlur = () => close(false);
  const onWindowChange = (e: Event) => {
    if (e.target instanceof Node && wrap.contains(e.target)) return;
    if (!wrap.hidden) close(false);
  };

  field.addEventListener('keydown', onFieldKeydown, true);
  input.addEventListener('keydown', onInputKeydown);
  input.addEventListener('input', onInput);
  input.addEventListener('blur', onBlur);
  window.addEventListener('scroll', onWindowChange, true);
  window.addEventListener('resize', onWindowChange);

  return () => {
    field.removeEventListener('keydown', onFieldKeydown, true);
    window.removeEventListener('scroll', onWindowChange, true);
    window.removeEventListener('resize', onWindowChange);
    wrap.remove();
  };
}
