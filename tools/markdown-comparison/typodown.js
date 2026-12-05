import { createTypodown } from '@vemonet/typodown';
import '@vemonet/typodown/style.css';
import { sample } from './sample.js';

const source = sample
  .replace('`$E = mc^2$`', '$E = mc^2$')
  .replace('```math', () => '$$')
  .replace('\n```\n', () => '\n$$\n');
const editor = createTypodown(document.getElementById('typodown'), {
  value: source,
  theme: 'light',
});

document.getElementById('reset').addEventListener('click', () => editor.setValue(source));
