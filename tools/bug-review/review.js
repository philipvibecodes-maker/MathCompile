import { marked } from 'marked';
import { recipes } from './recipes.js';
import { CELL_KINDS, RESOLUTION_FIELDS, cellProblems, removeFindings, validateAnnotations } from './schema.js';

const $ = id => document.getElementById(id);
const blank = priority => ({ priority, status: 'unreviewed', behavior: 'unspecified', observed: '', desired: '', notes: '' });
let catalog, documentData, findingIds, selected, saveTimer, saveCell, pending = false, saving = false;
const rowCells = new WeakMap();
const draftKey = 'mathcompile-bug-review-draft-v1';
const fields = ['priority', 'status', 'behavior', 'observed', 'desired', 'notes'];
const statusLabels = { unreviewed: 'Unreviewed', reproduced: 'Reproduced', 'not-reproduced': 'Not reproduced', 'needs-decision': 'Needs decision', 'not-a-bug': 'Not a bug' };
const escape = text => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const renderer = new marked.Renderer();
renderer.html = ({ text }) => /^<br\s*\/?>$/i.test(text) ? '<br>' : escape(text);
const displaySave = (message, error = false) => { $('save-state').textContent = message; $('save-state').dataset.error = String(error); };
async function api(path, options) {
  let response;
  try { response = await fetch(`/__bug-review/${path}`, options); }
  catch { throw new Error('Could not reach the review server. Check that npm run bugs is still running.'); }
  const result = await response.json().catch(() => {
    throw new Error(`Unexpected response from the review server (HTTP ${response.status}). Check that this is the URL printed by npm run bugs.`);
  });
  if (!response.ok) throw Object.assign(new Error(result.error ?? response.statusText), { cell: result.cell });
  return result;
}
function showSaveFailure(error) {
  saveCell = error.cell;
  const jump = $('save-cell');
  jump.hidden = !saveCell;
  if (saveCell) {
    jump.textContent = `Go to ${saveCell.id}, input cell ${saveCell.index + 1}`;
    displaySave(`Reviews are unsaved. ${error.message} Fix the cell to resume saving.`, true);
  } else {
    displaySave(`Could not save reviews. ${error.message} Use Export reviews to download a copy.`, true);
  }
  renderCellErrors();
}
function changed() {
  pending = true;
  saveCell = undefined;
  $('save-cell').hidden = true;
  renderCellErrors();
  try {
    localStorage.setItem(draftKey, JSON.stringify(documentData));
    displaySave('Unsaved changes…');
  } catch { displaySave('Browser backup unavailable. Trying to save to file…', true); }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 350);
}
async function save() {
  if (saving || !pending) return;
  saving = true;
  pending = false;
  const snapshot = JSON.stringify(documentData);
  displaySave('Saving…');
  try {
    validateAnnotations(documentData, findingIds);
    await api('annotations', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: snapshot });
    if (snapshot === JSON.stringify(documentData)) {
      pending = false;
      try { localStorage.removeItem(draftKey); } catch { /* The file save succeeded. */ }
      displaySave('Saved to annotations.json');
    }
  } catch (error) {
    pending = true;
    if (snapshot === JSON.stringify(documentData)) showSaveFailure(error);
  }
  finally { saving = false; }
  // A fresh edit during the request gets its own save. A failed request
  // stays visible and retries on the next edit or explicit export.
  if (pending && snapshot !== JSON.stringify(documentData)) await save();
}
function currentRecord() {
  return documentData.findings[selected.id] ??= blank(selected.severity);
}
function readSetup() {
  return {
    cells: [...$('cells').children].map(row => rowCells.get(row)),
    target: $('target').value,
    importAll: $('import-all').checked,
  };
}
function storeSetup() { currentRecord().setup = readSetup(); changed(); }
function renderCellErrors() {
  for (const [index, row] of [...$('cells').children].entries()) {
    row.querySelector('.cell-heading span').textContent = `Input cell ${index + 1}`;
    const problems = saveCell?.id === selected?.id && saveCell?.index === index
      ? saveCell.problems : cellProblems(rowCells.get(row));
    for (const [key, control] of [['kind', row.querySelector('select')], ['latex', row.querySelector('textarea')]]) {
      const message = row.querySelector(`[data-for="${key}"]`);
      message.id = `cell-${index + 1}-${key}-error`;
      message.textContent = problems[key] ?? '';
      message.hidden = !problems[key];
      if (problems[key]) {
        control.setAttribute('aria-invalid', 'true');
        control.setAttribute('aria-describedby', message.id);
      } else {
        control.removeAttribute('aria-invalid');
        control.removeAttribute('aria-describedby');
      }
    }
  }
}
function addCell(cell = { kind: 'math', latex: '' }, persist = true) {
  const row = document.createElement('div'); row.className = 'cell-editor';
  rowCells.set(row, cell);
  const heading = document.createElement('div'); heading.className = 'cell-heading';
  const label = document.createElement('span');
  const kind = document.createElement('select'); kind.setAttribute('aria-label', 'Cell kind');
  kind.append(new Option('Choose a cell type', '', true, true));
  kind.options[0].disabled = true;
  for (const value of CELL_KINDS) { const option = document.createElement('option'); option.value = value; option.textContent = value; kind.append(option); }
  kind.value = CELL_KINDS.includes(cell?.kind) ? cell.kind : '';
  const remove = document.createElement('button'); remove.textContent = 'Remove'; remove.onclick = () => { row.remove(); storeSetup(); };
  const source = document.createElement('textarea'); source.value = typeof cell?.latex === 'string' ? cell.latex : ''; source.setAttribute('aria-label', 'Cell source');
  const update = (key, value) => {
    rowCells.set(row, { ...rowCells.get(row), [key]: value });
    storeSetup();
  };
  kind.onchange = () => update('kind', kind.value);
  source.oninput = () => update('latex', source.value);
  const errorMessage = key => {
    const message = document.createElement('p');
    message.className = 'cell-error'; message.dataset.for = key; message.hidden = true;
    return message;
  };
  heading.append(label, kind, remove); row.append(heading, errorMessage('kind'), source, errorMessage('latex')); $('cells').append(row);
  if (persist) storeSetup();
}
function filtered() {
  const query = $('search').value.toLowerCase();
  const area = $('area').value;
  const status = $('filter-status').value;
  const resolution = RESOLUTION_FIELDS.map(key => [key, $(`filter-${key}`).value]);
  return catalog.findings.filter(f => {
    const record = documentData.findings[f.id];
    return (!area || f.area === area)
      && (!status || (record?.status ?? 'unreviewed') === status)
      && resolution.every(([key, value]) => !value || (record?.[key] ?? false) === (value === 'true'))
      && (!query || `${f.id} ${f.markdown}`.toLowerCase().includes(query));
  });
}
function renderList() {
  const list = filtered();
  const reviewed = Object.values(documentData.findings).filter(f => f.status !== 'unreviewed').length;
  $('progress').textContent = `${reviewed} / ${catalog.findings.length} reviewed · ${list.length} shown`;
  $('findings').replaceChildren();
  for (const finding of list) {
    const button = document.createElement('button');
    button.setAttribute('aria-current', String(finding.id === selected?.id));
    const title = document.createElement('span'); title.textContent = `${finding.id} · ${finding.title}`;
    const record = documentData.findings[finding.id];
    const priority = record?.priority ?? finding.severity;
    const state = document.createElement('small'); state.textContent = `${priority} · ${statusLabels[record?.status ?? 'unreviewed']}`;
    button.append(title, state); button.onclick = () => select(finding.id); $('findings').append(button);
  }
}
function select(id) {
  selected = catalog.findings.find(f => f.id === id) ?? catalog.findings[0];
  history.replaceState(null, '', `#${selected.id}`);
  const record = documentData.findings[selected.id] ?? blank(selected.severity);
  const recipe = recipes[selected.id];
  const setup = record.setup ?? recipe ?? { cells: [] };
  $('title').textContent = `${selected.id} · ${selected.title}`;
  $('source').textContent = `Report priority: ${selected.severity} · ${selected.path}:${selected.line}`;
  $('recipe-note').textContent = setup.cells.some(cell => cell?.kind === 'markdown')
    ? 'Load the starting worksheet and follow the instructions in its Markdown cell.'
    : recipe?.note ?? (setup.cells.length ? 'Representative worksheet setup. Follow the original finding below for additional actions, expected results, and validation limits.' : 'Manual reproduction. Follow the original finding below. Add cells yourself or choose input snippets; some findings require typing, browser configuration, pure-helper checks, or fault injection.');
  $('cells').replaceChildren();
  for (const cell of setup.cells ?? []) addCell(cell, false);
  renderCellErrors();
  $('target').value = setup.target ?? 'calculator'; $('import-all').checked = setup.importAll ?? true;
  fields.forEach(key => { $(key).value = key === 'priority' ? (record.priority ?? selected.severity) : record[key]; });
  for (const key of RESOLUTION_FIELDS) $(key).checked = record[key] ?? false;
  $('capture-info').textContent = record.evidence ? `Captured ${record.evidence.at} · ${record.evidence.revision.slice(0, 8)} · ${record.evidence.target}` : 'No observation captured yet. Capture records the current worksheet, settings, visible app text, and code revision.';
  $('report').innerHTML = marked.parse(selected.markdown, { renderer });
  for (const link of $('report').querySelectorAll('a')) {
    const raw = link.getAttribute('href') ?? '';
    if (raw.startsWith('/workspace/')) { link.removeAttribute('href'); link.title = 'Historical artifact path; not present in this checkout'; }
    else if (!/^(https?:|#)/i.test(raw)) { link.removeAttribute('href'); }
    else { link.target = '_blank'; link.rel = 'noopener noreferrer'; }
  }
  $('snippets').replaceChildren();
  const snippets = new Map();
  marked.walkTokens(marked.lexer(selected.markdown), token => {
    if (token.type === 'codespan' && token.text.length < 2500) snippets.set(token.text, 'math');
    if (token.type === 'code' && token.text.length < 10000) snippets.set(token.text, token.lang === 'python' ? 'python' : 'math');
  });
  for (const [text, kind] of snippets) {
    const button = document.createElement('button'); button.textContent = `${kind}: ${text}`; button.onclick = () => addCell({ kind, latex: text }); $('snippets').append(button);
  }
  $('run-state').textContent = 'Loading inputs prepares the worksheet; follow the report’s actions to reproduce the finding.';
  renderList();
}
function appHook() {
  const hook = $('app').contentWindow?.__mc;
  if (!hook) throw new Error('App is still loading or unavailable. Wait for the worksheet, or restart the app.');
  return hook;
}
async function loadSetup() {
  const setup = readSetup();
  if (!setup.cells.length) { $('run-state').textContent = 'Add an input cell, or follow the manual reproduction instructions.'; return; }
  if (setup.cells.some(cell => Object.keys(cellProblems(cell)).length)) {
    $('run-state').textContent = 'Fix the highlighted input cells before loading the setup.';
    return;
  }
  try {
    const { store, flushPendingCells } = appHook();
    store.paletteOpen = false; store.helpSearchOpen = false;
    store.target = 'latex'; store.importAll = setup.importAll; store.pairTuple = 'interval'; store.smartMode = true;
    store.importWorksheet(`${selected.id} review`, setup.cells.map((cell, index) => ({ ...cell, id: index + 1 })));
    store.target = setup.target;
    flushPendingCells();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    store.focusCell(store.cells[0].id);
    currentRecord().lastLoaded = { at: new Date().toISOString(), ...catalog.current, setup };
    changed();
    const instructions = setup.cells.some(cell => cell.kind === 'markdown') ? 'worksheet’s Markdown instructions' : 'report’s instructions';
    $('run-state').textContent = `Setup loaded for ${selected.id}. Follow the ${instructions}, then record what you observe.`;
  } catch (error) { $('run-state').textContent = `Setup failed: ${error.message}`; }
}
function capture() {
  try {
    const { store } = appHook();
    const win = $('app').contentWindow;
    const evidence = {
      at: new Date().toISOString(), ...catalog.current,
      target: store.target, importAll: store.importAll, pairTuple: store.pairTuple,
      worksheet: store.worksheetSnapshot(),
      viewport: { width: win.innerWidth, height: win.innerHeight },
      visibleText: win.document.body.innerText.slice(0, 30000),
    };
    currentRecord().evidence = evidence; changed();
    $('capture-info').textContent = `Captured ${evidence.at} · ${evidence.revision.slice(0, 8)} · ${evidence.target}. Saved with the review; your verdict remains unchanged.`;
  } catch (error) { $('capture-info').textContent = `Capture failed: ${error.message}`; }
}
function navigate(offset, unreviewed = false) {
  const list = filtered(); if (!list.length) return;
  const index = list.findIndex(f => f.id === selected.id);
  for (let n = 1; n <= list.length; n++) {
    const finding = list[((index + offset * n) % list.length + list.length) % list.length];
    if (!unreviewed || !documentData.findings[finding.id] || documentData.findings[finding.id].status === 'unreviewed') { select(finding.id); return; }
  }
  $('run-state').textContent = 'No unreviewed findings in the current filters.';
}
function download(name, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function start() {
  [catalog, documentData] = await Promise.all([api('catalog'), api('annotations')]);
  findingIds = new Set(catalog.findings.map(f => f.id));
  const fixedIds = new Set(catalog.fixed ?? []);
  // A review file may predate this checkout's fixes. Retire only IDs declared
  // by the server; arbitrary unknown IDs must still fail validation.
  documentData = removeFindings(documentData, fixedIds);
  validateAnnotations(documentData, findingIds, { allowInvalidCells: true });
  documentData.source ??= catalog.source;
  const backup = localStorage.getItem(draftKey);
  if (backup) {
    // Drafts created before a finding was retired can still be recovered.
    // Remove only server-declared fixed IDs; arbitrary unknown IDs remain a
    // validation error instead of being silently accepted.
    const recovered = validateAnnotations(removeFindings(JSON.parse(backup), fixedIds), findingIds, { allowInvalidCells: true });
    if (confirm('A browser draft from an unfinished save is available. Restore it over the saved review file?')) {
      documentData = recovered; changed();
    } else { localStorage.removeItem(draftKey); }
  }
  // The editor treats pointerless blur as Vimium Escape and reclaims focus.
  // Pointer events in the outer review document do not reach the iframe.
  // Forward only the outer focus-transfer signal; app-local key/focus behavior
  // remains intact for reproductions.
  const outerInteraction = () => {
    const win = $('app').contentWindow;
    win?.document.dispatchEvent(new win.PointerEvent('pointerdown', { bubbles: true }));
  };
  document.addEventListener('pointerdown', outerInteraction, true);
  const connectFrame = () => {
    const win = $('app').contentWindow;
    win.addEventListener('blur', event => { if (event.target === win) outerInteraction(); });
  };
  $('app').addEventListener('load', connectFrame);
  connectFrame();
  $('provenance').textContent = `Reports: ${catalog.source.branch} · Reviewing: ${catalog.current.branch} @ ${catalog.current.revision.slice(0, 8)}`;
  for (const id of ['search', 'area', 'filter-status', ...RESOLUTION_FIELDS.map(key => `filter-${key}`)])
    $(id).addEventListener('input', renderList);
  [...fields, ...RESOLUTION_FIELDS].forEach(key => $(key).addEventListener('input', event => {
    const record = currentRecord();
    const input = event.currentTarget;
    record[key] = input.type === 'checkbox' ? input.checked : input.value;
    record.updatedAt = new Date().toISOString();
    changed();
    renderList();
  }));
  $('annotation').onsubmit = event => event.preventDefault();
  $('target').onchange = storeSetup; $('import-all').onchange = storeSetup;
  $('add-math').onclick = () => addCell(); $('add-python').onclick = () => addCell({ kind: 'python', latex: '' });
  $('add-markdown').onclick = () => addCell({ kind: 'markdown', latex: '' });
  $('load').onclick = loadSetup; $('capture').onclick = capture;
  $('restart').onclick = () => { $('app').contentWindow.location.reload(); $('run-state').textContent = 'App and worker restarted. The current review worksheet is retained; snapshot caches have been reset.'; };
  $('prev').onclick = () => navigate(-1); $('next').onclick = () => navigate(1); $('next-unreviewed').onclick = () => navigate(1, true);
  $('save-cell').onclick = () => {
    if (!saveCell) return;
    if (selected.id !== saveCell.id) select(saveCell.id);
    const row = $('cells').children[saveCell.index];
    row?.closest('details')?.setAttribute('open', '');
    row?.querySelector('[aria-invalid="true"]')?.focus();
  };
  $('export').onclick = () => { download('mathcompile-bug-reviews.json', { ...documentData, source: catalog.source }); save(); };
  $('import-button').onclick = () => $('import').click();
  $('import').onchange = async () => {
    try {
      const file = $('import').files[0]; if (!file) return;
      const incoming = validateAnnotations(removeFindings(JSON.parse(await file.text()), fixedIds), findingIds);
      if (!confirm(`Merge ${Object.keys(incoming.findings).length} reviews? Imported entries replace matching IDs. Other reviews are kept.`)) return;
      Object.assign(documentData.findings, incoming.findings); changed(); select(selected.id);
    } catch (error) { displaySave(`Import failed: ${error.message}`, true); }
    finally { $('import').value = ''; }
  };
  window.addEventListener('beforeunload', event => { if (pending || saving) { event.preventDefault(); event.returnValue = ''; } });
  window.addEventListener('hashchange', () => select(location.hash.slice(1)));
  select(location.hash.slice(1));
  if (!pending) displaySave('Reviews loaded · changes save to file');
}
start().catch(error => { $('fatal').hidden = false; $('fatal').textContent = `Unable to start bug review: ${error.message}. Run npm run bugs and open the printed URL.`; displaySave('Review unavailable', true); });
