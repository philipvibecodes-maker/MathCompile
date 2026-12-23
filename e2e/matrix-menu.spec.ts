import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { clearFirstCell, sharedPage, resetApp } from './helpers';

// The matrix dimensions menu: a typed matrix-family command defers to a
// rows/columns popover (src/editor/matrix-menu.ts via the vendored
// matrixDimensionsMenu option) instead of dropping a default 2x2 grid.

const cell = (page: Page, i = 0): Locator =>
  page.locator('math-field').nth(i);

const cellValue = (mf: Locator): Promise<string> =>
  mf.evaluate((el) => (el as unknown as { value: string }).value);

const menu = (mf: Locator): Locator => mf.locator('.mc-mat');

let page: Page;
test.beforeAll(async ({ browser }, testInfo) => {
  page = await sharedPage(browser, testInfo);
});

test.beforeEach(async () => {
  await resetApp(page);
  const mf = cell(page);
  await mf.click();
  await mf.focus();
  await clearFirstCell(page);
});

test('a typed \\pmatrix opens the menu; Enter inserts the default 2x2',
  { tag: '@smoke' },
  async () => {
  const mf = cell(page);
  await page.keyboard.type('\\pmatrix');
  await page.keyboard.press('Enter');
  await expect(menu(mf)).toBeVisible();
  // The command is deferred — nothing is in the field yet.
  expect(await cellValue(mf)).toBe('');
  await page.keyboard.press('Enter');
  await expect(menu(mf)).toBeHidden();
  expect(await cellValue(mf)).toBe('\\begin{pmatrix}&\\\\&\\end{pmatrix}');
  // Caret lands in the first cell and keeps typing there.
  await page.keyboard.type('a');
  expect(await cellValue(mf)).toBe('\\begin{pmatrix}a&\\\\&\\end{pmatrix}');
});

test('entered dimensions size the grid', async () => {
  const mf = cell(page);
  await page.keyboard.type('\\pmatrix');
  await page.keyboard.press('Enter');
  await expect(menu(mf)).toBeVisible();
  await page.keyboard.type('3');
  await page.keyboard.press('Tab');
  await page.keyboard.type('4');
  await page.keyboard.press('Enter');
  expect(await cellValue(mf)).toBe(
    '\\begin{pmatrix}&&&\\\\&&&\\\\&&&\\end{pmatrix}',
  );
});

test('scrolling within a dimension input keeps the menu open', async () => {
  const mf = cell(page);
  await page.keyboard.type('\\pmatrix');
  await page.keyboard.press('Enter');
  const rows = menu(mf).getByRole('textbox', { name: 'rows' });
  await rows.fill('30');
  await rows.dispatchEvent('scroll');
  await expect(rows).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menu(mf).getByRole('textbox', { name: 'columns' })).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await cellValue(mf)).toBe(
    '\\begin{pmatrix}' + Array(30).fill('&').join('\\\\') + '\\end{pmatrix}',
  );
});

test('Tab cycles between the rows and columns inputs', async () => {
  const mf = cell(page);
  await page.keyboard.type('\\pmatrix');
  await page.keyboard.press('Enter');
  await expect(menu(mf)).toBeVisible();
  const rows = mf.locator('input[aria-label=rows]');
  const cols = mf.locator('input[aria-label=columns]');
  await expect(rows).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(cols).toBeFocused();
  // Tab at the last input wraps back to rows instead of exiting.
  await page.keyboard.press('Tab');
  await expect(rows).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(cols).toBeFocused();
});

test('the menu previews the grid as dimensions change', async () => {
  const mf = cell(page);
  await page.keyboard.type('\\pmatrix');
  await page.keyboard.press('Enter');
  await expect(menu(mf)).toBeVisible();
  const prev = menu(mf).locator('.mc-mat-prev');
  await expect(prev.locator('.mq-matrix tr')).toHaveCount(2);
  await page.keyboard.type('3');
  await page.keyboard.press('Tab');
  await page.keyboard.type('4');
  await expect(prev.locator('.mq-matrix tr')).toHaveCount(3);
  await expect(prev.locator('.mq-matrix td')).toHaveCount(12);
});

test('the preview uses the requested environment', async () => {
  const mf = cell(page);
  await page.keyboard.type('\\bmatrix');
  await page.keyboard.press('Enter');
  await expect(menu(mf)).toBeVisible();
  // bmatrix parens render as bracketed spans around the grid.
  await expect(
    menu(mf).locator('.mc-mat-prev .mq-bracket-l'),
  ).toBeVisible();
});

test('ArrowUp/ArrowDown step the focused dimension', async () => {
  const mf = cell(page);
  await page.keyboard.type('\\pmatrix');
  await page.keyboard.press('Enter');
  await expect(menu(mf)).toBeVisible();
  await page.keyboard.press('ArrowUp'); // rows 2 -> 3
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowDown'); // cols 2 -> 1
  await page.keyboard.press('Enter');
  await expect(mf.locator('.mq-editable-field .mq-matrix tr')).toHaveCount(3);
  await expect(mf.locator('.mq-editable-field .mq-matrix td')).toHaveCount(3);
});

for (const dimension of ['rows', 'columns'] as const) {
  test(`${dimension} stay within 1–50 in the input, preview, and inserted grid`, async () => {
    const mf = cell(page);
    const open = async () => {
      await page.keyboard.type('\\pmatrix');
      await page.keyboard.press('Enter');
      await expect(menu(mf)).toBeVisible();
    };
    const input = menu(mf).getByRole('textbox', { name: dimension });
    const grid = (scope: string) => mf.locator(`${scope} .mq-matrix tr`);
    const count = (scope: string) =>
      dimension === 'rows' ? grid(scope) : grid(scope).first().locator('td');

    for (const [entered, key, size] of [['0', 'ArrowDown', 1], ['99', 'ArrowUp', 50]] as const) {
      await open();
      await input.fill(entered);
      await expect(input).toHaveValue(String(size));
      await input.press(key);
      await expect(input).toHaveValue(String(size));
      await expect(count('.mc-mat-prev')).toHaveCount(size);
      await input.press('Enter');
      await expect(count('.mq-editable-field')).toHaveCount(size);
      await clearFirstCell(page);
    }
  });
}

test('Escape cancels and returns focus to the field', async () => {
  const mf = cell(page);
  await page.keyboard.type('\\pmatrix');
  await page.keyboard.press('Enter');
  await expect(menu(mf)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu(mf)).toBeHidden();
  expect(await cellValue(mf)).toBe('');
  await page.keyboard.type('x');
  expect(await cellValue(mf)).toBe('x');
});

test('converting a cell cancels pending matrix insertion and preserves selected source', async () => {
  const mf = cell(page);
  await page.keyboard.type('x+1');
  const openOverSelection = async () => {
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('\\pmatrix');
    await page.keyboard.press('Enter');
    await expect(menu(mf).locator('.mc-mat-prev td').first()).toHaveText('x+1');
  };

  await openOverSelection();
  await page.keyboard.press('Escape');
  expect(await cellValue(mf)).toBe('x+1');
  await openOverSelection();
  await page.keyboard.press('Alt+m');
  await expect(page.locator('.py-input')).toHaveValue('x+1');
  await expect(page.locator('.py-input')).toBeFocused();
  await page.keyboard.press('Alt+m');
  await expect.poll(() => cellValue(mf)).toBe('x+1');

  await page.getByTitle('Worksheets').click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'Save to file' }).click(),
  ]);
  expect(JSON.parse(await readFile((await download.path())!, 'utf8')).cells[0].latex).toBe('x+1');
  await page.reload();
  await expect.poll(() => cellValue(mf)).toBe('x+1');
});
test('a typed \\begin{bmatrix} goes through the same menu', async () => {
  const mf = cell(page);
  await page.keyboard.type('\\begin{bmatrix}');
  await expect(menu(mf)).toBeVisible();
  await page.keyboard.press('Enter');
  expect(await cellValue(mf)).toBe('\\begin{bmatrix}&\\\\&\\end{bmatrix}');
});

test('a typed \\array{spec} keeps the spec through the menu', async () => {
  const mf = cell(page);
  await page.keyboard.type('\\array{cc}');
  await expect(menu(mf)).toBeVisible();
  await page.keyboard.press('Enter');
  expect(await cellValue(mf)).toBe('\\begin{array}{cc}&\\\\&\\end{array}');
});

test('a matrix inserted over a selection keeps the selection in the first cell', async () => {
  const mf = cell(page);
  await page.keyboard.type('x+1');
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Control+Shift+End');
  await page.keyboard.type('\\pmatrix');
  await page.keyboard.press('Enter');
  await expect(menu(mf)).toBeVisible();
  await page.keyboard.press('Enter');
  expect(await cellValue(mf)).toBe('\\begin{pmatrix}x+1&\\\\&\\end{pmatrix}');
});

test('content around the caret survives the insert', async () => {
  const mf = cell(page);
  await page.keyboard.type('a+b');
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('\\pmatrix');
  await page.keyboard.press('Enter');
  await expect(menu(mf)).toBeVisible();
  await page.keyboard.press('Enter');
  expect(await cellValue(mf)).toBe(
    '\\begin{pmatrix}&\\\\&\\end{pmatrix}a+b',
  );
});

test('\\cases is not a matrix and skips the menu', async () => {
  const mf = cell(page);
  await page.keyboard.type('\\cases');
  await page.keyboard.press('Enter');
  await expect(menu(mf)).toBeHidden();
  expect(await cellValue(mf)).toBe('\\begin{cases}&\\\\&\\end{cases}');
});
