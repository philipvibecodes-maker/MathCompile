import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { clearFirstCell, sharedPage, resetApp } from './helpers';

// Python input cells — a plain source editor (no MathQuill) whose
// def/lambda bindings register in the worksheet's python-function
// registry, callable from math cells as \mathrm{name}(x) or via a
// `# @latex <notation>` alias on the def.

const cell = (page: Page, i: number): Locator =>
  page.locator('math-field').nth(i);

const pyInput = (page: Page): Locator => page.locator('textarea.py-input');

function chipDistanceFromPythonLine(chip: Locator, line: number) {
  return chip.evaluate((el, index) => {
    const input = el.closest('.cell-input')!.querySelector('textarea')!;
    const style = getComputedStyle(input);
    const lineHeight = parseFloat(style.lineHeight);
    const lineCenter = input.getBoundingClientRect().top
      + parseFloat(style.paddingTop) + (index + 0.5) * lineHeight;
    const rect = el.getBoundingClientRect();
    return Math.abs(rect.top + rect.height / 2 - lineCenter);
  }, line);
}

const setTarget = (page: Page, value: string) =>
  page.locator('.target-select select').evaluate((s, v) => {
    (s as HTMLSelectElement).value = v;
    s.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);

// The footer button appends a python cell and focuses its textarea.
const addPythonCell = async (page: Page) => {
  await page.locator('.add-python').click();
  await expect(pyInput(page)).toHaveCount(1);
};

// Multi-line python source — Enter is a plain newline in the textarea.
const typePython = async (page: Page, source: string) => {
  const ta = pyInput(page);
  await ta.click();
  await ta.pressSequentially(source, { delay: 10 });
  expect(await ta.inputValue()).toBe(source);
};

let page: Page;
test.beforeAll(async ({ browser }, testInfo) => {
  page = await sharedPage(browser, testInfo);
});

test.beforeEach(async () => {
  await resetApp(page);
  await clearFirstCell(page);
});

test('+ Python cell appends a source cell with the py tag',
  { tag: '@smoke' },
  async () => {
  await addPythonCell(page);
  await expect(page.locator('math-field')).toHaveCount(1);
  await expect(pyInput(page)).toBeFocused();
  await expect(page.locator('.py-tag')).toHaveText('py');
});

test('typing keeps raw source — no math editing inside', async () => {
  await addPythonCell(page);
  const source = 'def relu(x):\n    return x if x > 0 else 0';
  await typePython(page, source);
});

test('Alt+Enter inserts a python cell below the focused cell', async () => {
  await cell(page, 0).click();
  await page.keyboard.press('Alt+Enter');
  await expect(pyInput(page)).toHaveCount(1);
  await expect(pyInput(page)).toBeFocused();
  // Both cells exist: the math field plus the new python cell.
  await expect(page.locator('math-field')).toHaveCount(1);
});

test('Alt+M flips a cell between math and python kinds', async () => {
  await cell(page, 0).click();
  await page.keyboard.press('Alt+m');
  await expect(pyInput(page)).toHaveCount(1);
  await expect(pyInput(page)).toBeFocused();
  await page.keyboard.press('Alt+m');
  await expect(pyInput(page)).toHaveCount(0);
  await expect(page.locator('math-field')).toHaveCount(1);
});

test('conversion preserves Python source through a worksheet switch and reload', async () => {
  const source = 'def f(x):\n    return {"key": x, "path": r"a\\b"}';
  await addPythonCell(page);
  await pyInput(page).fill(source);
  await page.keyboard.press('Alt+m');
  await expect(page.locator('math-field')).toHaveCount(2);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('y+1');

  const worksheets = page.getByTitle('Worksheets', { exact: true });
  await worksheets.click();
  await page.locator('.ws-action', { hasText: 'New worksheet' }).click();
  await worksheets.click();
  await page.getByRole('menuitem', { name: 'Worksheet 1' }).click();
  await page.reload();
  const converted = cell(page, 1);
  await converted.focus();
  await page.keyboard.press('Alt+m');
  await expect(pyInput(page)).toHaveValue(source);
  await expect.poll(() => page.evaluate(() => {
    const workbook = JSON.parse(localStorage.getItem('mathcompile-worksheets') ?? '{}');
    return workbook.sheets?.find((sheet: { id: string }) => sheet.id === workbook.active)?.cells[1]?.latex;
  })).toBe(source);
  await page.keyboard.press('Alt+m');
  await expect.poll(() => converted.evaluate(el => (el as HTMLElement & { value: string }).value)).toBe('y+1');
});

test('closing the palette restores the Python selection', async () => {
  await addPythonCell(page);
  await pyInput(page).fill('x = 1\ny = 2');
  await pyInput(page).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 5));
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.locator('.palette')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pyInput(page)).toBeFocused();
  await page.keyboard.type('Q');
  await expect(pyInput(page)).toHaveValue('x Q\ny = 2');
});

test('Alt+Shift+Enter does not trigger either cell insertion shortcut', async () => {
  await addPythonCell(page);
  await pyInput(page).fill('x');
  await page.keyboard.press('Alt+Shift+Enter');
  await expect(page.locator('math-field')).toHaveCount(1);
  await expect(pyInput(page)).toHaveCount(1);
  await expect(pyInput(page)).toBeFocused();
});

test('Shift+Enter in a python cell adds a math cell below', async () => {
  await addPythonCell(page);
  await typePython(page, 'x = 1');
  await page.keyboard.press('Shift+Enter');
  await expect(page.locator('math-field')).toHaveCount(2);
  // The new cell is a math field and it is focused.
  await expect(cell(page, 1)).toBeVisible();
  await page.waitForFunction(() =>
    document
      .querySelectorAll('math-field')[1]
      ?.contains(document.activeElement),
  );
});

test('arrow keys move between python and math cells', async () => {
  await addPythonCell(page);
  await typePython(page, 'x = 1');
  await page.keyboard.press('ArrowUp');
  await page.waitForFunction(() =>
    document
      .querySelectorAll('math-field')[0]
      ?.contains(document.activeElement),
  );
  await page.keyboard.press('ArrowDown');
  await expect(pyInput(page)).toBeFocused();
});

test('Backspace on an empty python cell deletes it', async () => {
  await addPythonCell(page);
  await page.keyboard.press('Backspace');
  await expect(pyInput(page)).toHaveCount(0);
  await expect(page.locator('math-field')).toHaveCount(1);
});

test('a python cell\'s kind and source survive a reload', async () => {
  await addPythonCell(page);
  await typePython(page, 'def relu(x):\n    return x');
  // Debounced write — wait for the stored workbook to carry the kind.
  await page.waitForFunction(() =>
    localStorage.getItem('mathcompile-worksheets')?.includes('"kind":"python"'),
  );
  await page.reload();
  await page.waitForSelector('math-field');
  await expect(pyInput(page)).toHaveCount(1);
  await expect(pyInput(page)).toHaveValue('def relu(x):\n    return x');
});

test('python target echoes the source and resolves \\mathrm calls', async () => {
  // Cell 0 (math) stays empty; add the python cell, then a math cell
  // below that calls the def.
  await addPythonCell(page);
  await typePython(page, 'def relu(x):\n    return x');
  await page.keyboard.press('Shift+Enter');
  // \mathrm{relu} accepts on the `{`; Right steps out of the block.
  await cell(page, 1).pressSequentially('\\mathrm{relu}', { delay: 20 });
  await page.keyboard.press('ArrowRight');
  await cell(page, 1).pressSequentially('(x)', { delay: 20 });
  await setTarget(page, 'python');

  // The calling cell's standalone script inlines the def.
  const outputs = page.locator('.cell-python');
  await expect(outputs.nth(2)).toContainText('def relu(x):');
  await expect(outputs.nth(2)).toContainText('relu(x)');
  // …and it is NOT minted as a SymPy function stub.
  await expect(outputs.nth(2)).not.toContainText('Function');
});

test('# @latex aliases a def to custom notation', async () => {
  await addPythonCell(page);
  await typePython(
    page,
    '# @latex \\mathcal{F}\ndef fourier(x):\n    return 2 * x',
  );
  await page.keyboard.press('Shift+Enter');
  await cell(page, 1).pressSequentially('\\mathcal{F}', { delay: 20 });
  await page.keyboard.press('ArrowRight');
  await cell(page, 1).pressSequentially('(x)', { delay: 20 });
  await setTarget(page, 'python');

  await expect(page.locator('.cell-python').nth(2)).toContainText(
    'fourier(x)',
  );
});

test('python cells evaluate in the calculator — defs stay silent, notes surface', async () => {
  test.setTimeout(120_000);
  await addPythonCell(page);
  await typePython(page, '# @latex \\pm\ndef goo(x):\n  return x + 2');
  await setTarget(page, 'calculator');
  // The python cell's own eval produces no result row for the def —
  // defs are inputs, not results. The malformed-alias note still
  // surfaces (needs the real engine — no interim for python cells).
  const row = page.locator('.expr-row').nth(1);
  await expect(row.locator('.calc-issues .issue-note')).toContainText(
    'expands to Measurement(0, x)',
    { timeout: 90_000 },
  );
  await expect(row.locator('.calc-issues')).toContainText(
    'different # @latex name',
  );
  await expect(row.locator('.calc-result')).toHaveCount(0);

  // Silent cells still expose their exact executable source.
  await row.getByLabel('Show generating code').check();
  await expect(row.locator('.calc-code')).toContainText('def goo(x)');
  await expect(row.locator('.calc-code')).toContainText('return x + 2');
});

test('rejects math declarations that collide with live Python names', async () => {
  test.setTimeout(120_000);
  await addPythonCell(page);
  await typePython(page, 'a = 2\nb = 6');
  await page.keyboard.press('Shift+Enter');
  const field = cell(page, 1);
  await field.evaluate((el) => {
    (el as unknown as { value: string }).value = 'b=5';
  });
  await setTarget(page, 'calculator');

  const output = page.locator('.expr-row').nth(2);
  await expect(output.locator('.calc-issues')).toContainText(
    'math binding is immutable: b', { timeout: 90_000 },
  );
  await field.evaluate((el) => {
    (el as unknown as { value: string }).value = 'a+1';
  });
  await expect(output.locator('.calc-issues')).toContainText('math binding is immutable: a');

  // Removing the Python binding lets the same math declaration succeed.
  await pyInput(page).fill('b = 6');
  await expect(output.locator('.calc-math .mq-root-block')).toHaveText('a+1');
});

test('Python stdout is replaced on edit and survives a subsequent error', async () => {
  test.setTimeout(120_000);
  await addPythonCell(page);
  await pyInput(page).fill('print("<b>first</b>")\n42');
  await setTarget(page, 'calculator');
  const output = page.locator('.expr-row').nth(1).locator('.calc-output');
  const stdout = output.locator('.calc-stdout');
  await expect(stdout).toHaveJSProperty('textContent', '<b>first</b>\n', { timeout: 90_000 });
  await expect(output.locator('.calc-row')).toHaveCount(1);

  await pyInput(page).fill('print("second")\nprint("third")\nraise ValueError("stopped")');
  await expect(output.getByRole('status')).toHaveText('Updating…');
  await expect(stdout).toHaveJSProperty('textContent', 'second\nthird\n');
  await expect(output.locator('.calc-operator')).toHaveCount(0);
  const chip = page.locator('.cell-input .calc-issues-inline li').filter({ hasText: 'stopped' });
  await expect(chip).toBeVisible();
  await expect(output).not.toContainText('stopped');
  await expect.poll(() => chipDistanceFromPythonLine(chip, 2)).toBeLessThan(1);
  await expect(output.getByRole('status')).toHaveCount(0);

  await pyInput(page).fill('42');
  await expect(stdout).toHaveCount(0);
  await expect(output.locator('.calc-row')).toHaveCount(0);
});

test('Python syntax errors and function failures annotate their source lines', async () => {
  test.setTimeout(120_000);
  await addPythonCell(page);
  await setTarget(page, 'calculator');
  const chip = page.locator('.cell-input .calc-issues-inline li');
  for (const [line, source] of [
    [1, 'if :\na = 1\nb = 2'],
    [2, 'a = 1\nif :\nb = 2'],
    [3, 'a = 1\nb = 2\nif :'],
  ] as const) {
    await pyInput(page).fill(source);
    await expect(chip).toContainText(`invalid syntax (<string>, line ${line})`, { timeout: 90_000 });
    await expect.poll(() => chipDistanceFromPythonLine(chip, line - 1)).toBeLessThan(1);
  }

  await pyInput(page).fill('def fail():\n    raise ValueError("function body")\nfail()');
  await expect(chip).toContainText('function body');
  await expect.poll(() => chipDistanceFromPythonLine(chip, 1)).toBeLessThan(1);

  await pyInput(page).fill('def fail():\n    raise ValueError("earlier definition")');
  await page.locator('.add-python').click();
  await pyInput(page).last().fill('\na = 1\nfail()');
  await expect(chip).toContainText('earlier definition');
  await expect.poll(() => chipDistanceFromPythonLine(chip, 2)).toBeLessThan(1);

  await pyInput(page).last().fill('raise ValueError("first line")\na = 1');
  await expect(chip).toContainText('first line');
  await expect.poll(() => chipDistanceFromPythonLine(chip, 0)).toBeLessThan(1);

  await pyInput(page).last().fill('a = 1\n# ' + String.fromCharCode(0));
  const issuePanel = page.locator('.cell-input .calc-issues:not(.calc-issues-inline)');
  await expect(issuePanel).toContainText('source code string cannot contain null bytes');
  await expect(chip).toHaveCount(0);
});

test('editing Python refreshes downstream math and marks its old result', async () => {
  test.setTimeout(120_000);
  await addPythonCell(page);
  await typePython(page, 'def relu(x): return x + 1');
  await page.keyboard.press('Shift+Enter');
  await cell(page, 1).evaluate((el) => {
    (el as unknown as { value: string }).value = String.raw`\mathrm{relu}(2)`;
  });
  await setTarget(page, 'calculator');

  const output = page.locator('.expr-row').nth(2);
  const result = output.locator('.calc-math .mq-root-block');
  const updating = output.getByRole('status').filter({ hasText: 'Updating…' });
  await expect(output.locator('.calc-rows')).not.toHaveClass(/pending/, { timeout: 90_000 });
  await expect(result).toHaveText('3', { timeout: 90_000 });

  await pyInput(page).fill('def relu(x): return x + 4');
  await expect(updating).toBeVisible();
  await expect(result).toHaveText('3');
  await expect(result).toHaveText('6');
  await expect(updating).toHaveCount(0);
});

test('a math function definition stays silent and runs its body only when called', async () => {
  test.setTimeout(120_000);
  await addPythonCell(page);
  await typePython(
    page,
    'c = 0\ndef helper(x):\n    global c\n    c += 1\n    return x + 1\ndef count(ignored):\n    return c',
  );
  await page.keyboard.press('Shift+Enter');
  await cell(page, 1).evaluate((el) => {
    (el as unknown as { value: string }).value =
      '\\displaylines{\\text{def} f(x)=\\mathrm{helper}(x)\\\\ \\mathrm{count}(0)\\\\ f(2)\\\\ \\mathrm{count}(0)}';
  });
  await setTarget(page, 'calculator');

  const rows = page.locator('.expr-row').nth(2).locator('.calc-row');
  await expect(rows).toHaveCount(3, { timeout: 90_000 });
  await expect(rows.nth(0)).toContainText('0');
  await expect(rows.nth(1)).toContainText('3');
  await expect(rows.nth(2)).toContainText('1');
});

test('a call above its python def flags the ordering note', async () => {
  // Cell 0 calls relu before any python cell exists.
  await cell(page, 0).pressSequentially('\\mathrm{relu}', { delay: 20 });
  await page.keyboard.press('ArrowRight');
  await cell(page, 0).pressSequentially('(x)', { delay: 20 });
  await addPythonCell(page);
  await typePython(page, 'def relu(x):\n    return x');
  await setTarget(page, 'python');

  // The call resolves (no Function stub) but carries the ordering note.
  const note = page
    .locator('.expr-row')
    .first()
    .locator('.issue-note .issue-text');
  await expect(note).toContainText('must sit above this cell');
});

test('a matrix-literal argument calls the def — not implicit multiply', async () => {
  test.setTimeout(120_000);
  await addPythonCell(page);
  await typePython(
    page,
    'def addonetomatrix(A):\n  return A + eye(A.shape[0])',
  );
  // Shift+Enter drops a math cell below the def; a \left(\begin{pmatrix}
  // argument absorbs the parens, arriving Delimiter-less — the call must
  // still resolve, and each statement keeps its own argument.
  await page.keyboard.press('Shift+Enter');
  await cell(page, 1).evaluate(
    (el) =>
      ((el as unknown as { value: string }).value =
        '\\displaylines{\\mathrm{addonetomatrix}\\left(I_{1}\\right)\\\\ \\mathrm{addonetomatrix}\\left(\\begin{pmatrix}1&2\\\\2&3\\end{pmatrix}\\right)}'),
  );
  await setTarget(page, 'calculator');
  const row = page.locator('.expr-row').nth(2);
  await expect(row.locator('.calc-result')).toHaveCount(2, {
    timeout: 90_000,
  });
  await row.locator('.calc-code-toggle input').check();
  await expect(row.locator('.calc-code')).toContainText(
    'addonetomatrix(eye(1))',
  );
  await expect(row.locator('.calc-code')).toContainText(
    'addonetomatrix(Matrix([[1, 2], [2, 3]]))',
  );
});

test('editing or deleting a mutation replays the Python prefix', async () => {
  await addPythonCell(page);
  await pyInput(page).nth(0).fill('items = []\nalias = items');
  await page.locator('.add-python').click();
  await pyInput(page).nth(1).fill('alias.append(1)');
  await page.locator('.add-python').click();
  await pyInput(page).nth(2).fill('print(items)');
  await setTarget(page, 'calculator');

  const stdout = page.locator('.calc-stdout');
  await expect(stdout).toHaveJSProperty('textContent', '[1]\n');
  await pyInput(page).nth(1).fill('alias.append(2)');
  await expect(stdout).toHaveJSProperty('textContent', '[2]\n');
  await pyInput(page).nth(1).fill('');
  await pyInput(page).nth(1).press('Backspace');
  await expect(pyInput(page)).toHaveCount(2);
  await expect(stdout).toHaveJSProperty('textContent', '[]\n');
});
