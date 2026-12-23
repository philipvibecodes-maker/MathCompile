<script lang="ts">
  import { onMount } from 'svelte';
  import { EditorView } from '@codemirror/view';
  import { syntaxTree } from '@codemirror/language';
  import { createTypodown, type Typodown } from '@vemonet/typodown';
  import '@vemonet/typodown/style.css';
  import 'katex/dist/katex.min.css';
  import { pointerRecentlyDown } from '../editor/math-field';
  import type { FieldHandle } from '../editor/attach-field';
  import { appStore, type Cell } from '../state/store.svelte';

  let { cell }: { cell: Cell } = $props();
  let host: HTMLDivElement;
  let editor = $state.raw<Typodown>();

  const safeUrl = (url: string) =>
    /^(?:https?:|mailto:|#|\/(?!\/))/i.test(url.trim()) ? url.trim() : '#';

  onMount(() => {
    const id = cell.id;
    // Tell Typodown the locally bundled KaTeX stylesheet is available.
    if (!document.head.querySelector('[data-td-katex]')) {
      const marker = document.createElement('meta');
      marker.dataset.tdKatex = '';
      document.head.append(marker);
    }
    const instance = createTypodown(host, {
      value: cell.latex,
      theme: appStore.darkMode ? 'dark' : 'light',
      placeholder: 'Write Markdown…',
      html: false,
      toolbar: 'hidden',
      outline: false,
      openLink: (url) => {
        const href = safeUrl(url);
        if (href !== '#') window.open(href, '_blank', 'noopener,noreferrer');
      },
      resolveImageSrc: safeUrl,
      onChange: (value) => {
        if (value !== cell.latex) appStore.setLatex(id, value);
      },
    });
    editor = instance;
    const view = EditorView.findFromDOM(instance.wrapper.querySelector<HTMLElement>('.cm-editor')!)!;
    const onPointerDown = (event: MouseEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      const widget = event.target.closest('.cm-td-math:not(.cm-td-math-block)');
      if (!widget) return;
      const pos = view.posAtDOM(widget);
      let start: number | undefined;
      syntaxTree(view.state).iterate({
        from: Math.max(0, pos - 1),
        to: Math.min(view.state.doc.length, pos + 1),
        enter(node) {
          if (node.name === 'MathInline' && node.from <= pos && pos <= node.to) {
            start = node.from + 1;
          }
        },
      });
      if (start === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      view.focus();
      view.dispatch({ selection: { anchor: start } });
    };
    const onFocus = () => appStore.noteFocus(id);
    let refocusTimer: ReturnType<typeof setTimeout> | undefined;
    const onBlur = (event: FocusEvent) => {
      // Typodown reveals syntax at its remembered selection even after blur.
      // Move it to the start when the user leaves the cell.
      queueMicrotask(() => {
        if (host?.isConnected && !host.contains(document.activeElement)) {
          view.dispatch({ selection: { anchor: 0 } });
        }
      });
      if (event.relatedTarget !== null || pointerRecentlyDown()) return;
      refocusTimer = setTimeout(() => {
        if (host?.isConnected && appStore.focusedId === id &&
            document.activeElement === document.body &&
            !appStore.paletteOpen && !appStore.helpSearchOpen) instance.focus();
      });
    };
    const onKeydown = (event: KeyboardEvent) => {
      if (event.isComposing || event.target !== view.contentDOM) return;
      const { doc, selection } = view.state;
      if (event.key === 'Enter' && event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        appStore.addCell(id);
        return;
      }
      if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
      if ((event.key === 'Backspace' || event.key === 'Delete') && !instance.getValue().trim()) {
        event.preventDefault();
        event.stopPropagation();
        appStore.deleteFocused(event.key === 'Backspace' ? 'backward' : 'forward');
      } else if (selection.ranges.length === 1 && selection.main.empty) {
        const line = doc.lineAt(selection.main.head);
        const direction = event.key === 'ArrowUp' && line.number === 1 ? 'up'
          : event.key === 'ArrowDown' && line.number === doc.lines ? 'down' : undefined;
        if (direction) {
          event.preventDefault();
          event.stopPropagation();
          appStore.moveOut(id, direction);
        }
      }
    };
    const handle: FieldHandle = {
      focus: (edge) => {
        instance.focus();
        view.dispatch({ selection: { anchor: edge === 'start' ? 0 : view.state.doc.length } });
      },
      getValue: () => instance.getValue(),
      setValue: (value) => instance.setValue(value),
      setSmartMode: () => {},
      lineAnchors: () => [],
      dispose: () => {
        clearTimeout(refocusTimer);
        host.removeEventListener('focusin', onFocus);
        host.removeEventListener('focusout', onBlur);
        host.removeEventListener('keydown', onKeydown, true);
        host.removeEventListener('mousedown', onPointerDown, true);
        instance.destroy();
      },
    };
    host.addEventListener('focusin', onFocus);
    host.addEventListener('focusout', onBlur);
    host.addEventListener('keydown', onKeydown, true);
    host.addEventListener('mousedown', onPointerDown, true);
    appStore.registerField(id, handle);
    return () => { appStore.unregisterField(id); handle.dispose(); };
  });

  $effect(() => {
    const value = cell.latex;
    if (editor && editor.getValue() !== value) editor.setValue(value);
  });

  $effect(() => editor?.setTheme(appStore.darkMode ? 'dark' : 'light'));
</script>

<div class="md-field">
  <span class="md-tag" aria-hidden="true">md</span>
  <div bind:this={host} class="md-editor"></div>
</div>
