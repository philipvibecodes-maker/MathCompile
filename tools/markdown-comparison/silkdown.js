import { EditorView, minimalSetup } from 'codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { Compartment } from '@codemirror/state';
import { collapseOnSelectionFacet, mouseSelectingField, mathPlugin, blockMathField } from 'codemirror-live-markdown';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { silkdown } from './node_modules/silkdown-source/packages/core/src/index.ts';
import './node_modules/silkdown-source/packages/core/src/theme.css';
import { sample } from './sample.js';

window.katex = katex;

const makeEditor = (id, extensions) => new EditorView({
  doc: sample,
  extensions,
  parent: document.getElementById(id),
});

const silkMode = new Compartment();
const silkPreview = [silkdown(), collapseOnSelectionFacet.of(true), mouseSelectingField, mathPlugin, blockMathField];
const silk = makeEditor('silkdown', [silkMode.of(silkPreview)]);
document.getElementById('raw').addEventListener('change', (event) => {
  const raw = event.currentTarget.checked;
  silk.dispatch({
    effects: silkMode.reconfigure(raw ? [minimalSetup, EditorView.lineWrapping, markdown()] : silkPreview),
  });
});

document.getElementById('reset').addEventListener('click', () => {
  silk.dispatch({ changes: { from: 0, to: silk.state.doc.length, insert: sample } });
});
