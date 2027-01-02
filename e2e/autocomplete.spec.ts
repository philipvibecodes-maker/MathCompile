import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { clearFirstCell, sharedPage, resetApp } from './helpers';

// Autocomplete: the dropdown (`.mc-ac`) tracks the typed `\`-command
// prefix or a 2+ letter word-run; the symbol picker (`.mc-pick`) opens
// on Ctrl+Space. Both are DOM-only contracts inside <math-field>.

const cell = (page: Page, i: number): Locator =>
  page.locator('math-field').nth(i);

const cellValue = (mf: Locator): Promise<string> =>
  mf.evaluate((el) => (el as unknown as { value: string }).value);

const menu = (page: Page) => page.locator('.mc-ac');
const menuNames = (page: Page) =>
  page.locator('.mc-ac-item .mc-ac-name').allTextContents();
const picker = (page: Page) => page.locator('.mc-pick');
const cardNames = (page: Page) =>
  page.locator('.mc-pick-card .mc-pick-name').allTextContents();

let page: Page;
test.beforeAll(async ({ browser }, testInfo) => {
  page = await sharedPage(browser, testInfo);
});

test.beforeEach(async () => {
  await resetApp(page);
  await clearFirstCell(page);
});

test('typing a \\ prefix shows matching commands', { tag: '@smoke' }, async () => {
  await cell(page, 0).focus();
  await page.keyboard.type('\\sq');
  await expect(menu(page)).toBeVisible();
  expect(await menuNames(page)).toContain('sqrt');
});

for (const theme of ['light', 'dark']) {
  test('autocomplete keeps the wrapped selection visible in ' + theme + ' mode', async () => {
    if (theme === 'dark') await page.locator('.theme-toggle').click();
    await cell(page, 0).focus();
    await page.keyboard.type('\\');
    const list = menu(page);
    const isVisibleInList = () => list.evaluate(el => {
      const row = el.querySelector('.sel')?.getBoundingClientRect();
      const top = el.getBoundingClientRect().top + el.clientTop;
      return !!row && row.top >= top - 1 && row.bottom <= top + el.clientHeight + 1;
    });
    await expect(list).toBeVisible();
    await page.keyboard.press('ArrowUp');
    await expect(list.locator('.mc-ac-item').last()).toHaveClass(/\bsel\b/);
    await expect.poll(isVisibleInList).toBe(true);
    await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await page.keyboard.press('ArrowDown');
    await expect(list.locator('.mc-ac-item').first()).toHaveClass(/\bsel\b/);
    await expect.poll(isVisibleInList).toBe(true);
  });
}

test('\\mathrm completes from the menu and appears in the picker', async () => {
  await cell(page, 0).focus();
  await page.keyboard.type('\\mathr');
  await expect(menu(page)).toBeVisible();
  expect(await menuNames(page)).toContain('mathrm');
  await page.keyboard.press('Enter');
  await expect.poll(() => cellValue(cell(page, 0))).toContain('\\mathrm{ }');
  // The symbol picker draws from the same list.
  await page.keyboard.press('Control+Space');
  await expect(picker(page)).toBeVisible();
  await page.keyboard.type('roman');
  expect(await cardNames(page)).toContain('mathrm');
  await page.keyboard.press('Escape');
});

test('arrows + Enter accept a command completion', async () => {
  await cell(page, 0).focus();
  await page.keyboard.type('\\sq');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect.poll(() => cellValue(cell(page, 0))).toContain('\\sqrt');
  await expect(menu(page)).not.toBeVisible();
});

test('the symbol picker finds and inserts cancellation commands', async () => {
  for (const [name, expected] of [
    ['cancel', '\\cancel{ }'],
    ['cancelto', '\\cancelto{ }{ }'],
  ]) {
    await clearFirstCell(page);
    await page.keyboard.press('Control+Space');
    await picker(page).locator('input').fill('cross out');
    const card = picker(page).locator(`.mc-pick-card[title="${name}"]`);
    await card.click();
    await expect.poll(() => cellValue(cell(page, 0))).toBe(expected);
  }
});

test('a fuzzy command replaces the typed name and keeps the selected math', async () => {
  await page.keyboard.type('x+1');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('\\nthrt');
  await expect(menu(page).locator('.sel .mc-ac-name')).toHaveText('nthroot');
  await page.keyboard.press('Enter');
  await expect.poll(() => cellValue(cell(page, 0))).toBe('\\sqrt[x+1]{}');
});

test('clicking a command completion uses its case with the caret inside the name', async () => {
  await page.keyboard.type('\\ome');
  await page.keyboard.press('ArrowLeft');
  await menu(page).locator('.mc-ac-name').filter({ hasText: /^Omega$/ }).click();
  await expect.poll(() => cellValue(cell(page, 0))).toBe('\\Omega');
});

test('Shift+Enter adds a cell without accepting the visible suggestion', async () => {
  await page.keyboard.type('\\sq');
  await expect(menu(page)).toBeVisible();
  const pending = await cellValue(cell(page, 0));
  await page.keyboard.press('Shift+Enter');
  await expect(page.locator('math-field')).toHaveCount(2);
  await expect.poll(() => cellValue(cell(page, 0))).toBe(pending);
});

test('Escape dismisses the menu until the next keystroke', async () => {
  await cell(page, 0).focus();
  await page.keyboard.type('\\sq');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu(page)).not.toBeVisible();
  // Focus returns to the field's MathQuill textarea.
  await expect(
    cell(page, 0).locator('.mq-editable-field'),
  ).toHaveClass(/mq-focused/);
});

test('environment names complete and accept opens the grid', async () => {
  await cell(page, 0).focus();
  await page.keyboard.type('\\ali');
  await expect(menu(page)).toBeVisible();
  const names = await menuNames(page);
  expect(names).toContain('align');
  expect(names).toContain('aligned');
  // Exact name + Enter inserts the env shortcut, which resolves to the
  // aligned grid (latexOpen writes the canonical \begin{aligned}).
  await page.keyboard.type('gn');
  await page.keyboard.press('Enter');
  await expect
    .poll(() => cellValue(cell(page, 0)))
    .toContain('\\begin{aligned}');
});

test('a plain letter-run offers word completions', async () => {
  await cell(page, 0).focus();
  await page.keyboard.type('sq');
  await expect(menu(page)).toBeVisible();
  expect(await menuNames(page)).toContain('sqrt');
  await page.keyboard.press('Enter');
  await expect.poll(() => cellValue(cell(page, 0))).toContain('\\sqrt');
});

test('Ctrl+Space opens the picker; typing filters and Enter inserts', async () => {
  await cell(page, 0).focus();
  await page.keyboard.press('Control+Space');
  await expect(picker(page)).toBeVisible();
  await page.keyboard.type('omeg');
  expect(await cardNames(page)).toEqual(['omega', 'Omega']);
  await page.keyboard.press('Enter');
  await expect(picker(page)).not.toBeVisible();
  await expect.poll(() => cellValue(cell(page, 0))).toContain('\\omega');
});

const matrixCommands = ['pmatrix', 'matrix', 'bmatrix', 'Bmatrix', 'vmatrix', 'Vmatrix', 'smallmatrix'];
for (const [index, name] of matrixCommands.entries()) {
  test('selecting ' + name + ' in the picker opens its dimensions menu', async () => {
    await cell(page, 0).focus();
    await page.keyboard.press('Control+Space');
    await picker(page).locator('input').fill(name);
    const card = picker(page).locator('.mc-pick-card').filter({
      has: page.locator('.mc-pick-name').filter({ hasText: new RegExp('^' + name + '$') }),
    });
    if (index % 2 === 0) {
      await expect(card).toHaveClass(/\bsel\b/);
      await page.keyboard.press('Enter');
    } else {
      await card.click();
    }
    const dimensions = cell(page, 0).locator('.mc-mat');
    const rows = dimensions.getByRole('textbox', { name: 'rows' });
    await expect(picker(page)).toBeHidden();
    await expect(rows).toBeFocused();
    await rows.fill('3');
    await page.keyboard.press('Enter');
    await expect(dimensions).toBeHidden();
    const grid = cell(page, 0).locator('.mq-editable-field .mq-matrix');
    await expect(grid.locator('tr')).toHaveCount(3);
    await expect(grid.locator('td')).toHaveCount(6);
    const environment = name === 'matrix' ? 'pmatrix' : name;
    await expect.poll(() => cellValue(cell(page, 0))).toContain('\\begin{' + environment + '}');
  });
}

test('the dimensions menu opened by the picker can be cancelled', async () => {
  await cell(page, 0).focus();
  await page.keyboard.press('Control+Space');
  await picker(page).locator('input').fill('pmatrix');
  await page.keyboard.press('Enter');
  const dimensions = cell(page, 0).locator('.mc-mat');
  await expect(dimensions.getByRole('textbox', { name: 'rows' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dimensions).toBeHidden();
  await expect(cell(page, 0).locator('.mq-editable-field textarea')).toBeFocused();
  expect(await cellValue(cell(page, 0))).toBe('');
});

test('Escape on the picker closes it and refocuses the field', async () => {
  await cell(page, 0).focus();
  await page.keyboard.press('Control+Space');
  await expect(picker(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picker(page)).not.toBeVisible();
  await expect(
    cell(page, 0).locator('.mq-editable-field'),
  ).toHaveClass(/mq-focused/);
});

test('keyboard and wheel scrolling keep the symbol picker open', async () => {
  await page.keyboard.press('Control+Space');
  const grid = picker(page).locator('.mc-pick-grid');
  for (let row = 0; row < 7; row++) await page.keyboard.press('ArrowDown');
  await expect.poll(() => grid.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  const previousTop = await grid.evaluate(el => el.scrollTop);
  await grid.hover();
  await page.mouse.wheel(0, 200);
  await expect.poll(() => grid.evaluate(el => el.scrollTop)).toBeGreaterThan(previousTop);
  await expect(picker(page).locator('input')).toBeFocused();
  await page.keyboard.type('omeg');
  await page.keyboard.press('Enter');
  await expect.poll(() => cellValue(cell(page, 0))).toBe('\\omega');
});

test('symbol picker fits the viewport and moves down a row on narrow screens', async () => {
  const original = page.viewportSize()!;
  try {
    for (const width of [original.width, 280]) {
      await page.setViewportSize({ width, height: original.height });
      await cell(page, 0).focus();
      await page.keyboard.press('Control+Space');
      const popup = picker(page);
      const grid = popup.locator('.mc-pick-grid');
      await expect(grid).toBeVisible();
      expect(await grid.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
      const bounds = (await popup.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);

      const firstCard = grid.locator('.mc-pick-card').first();
      const nextRow = await firstCard.evaluate((el) => {
        const top = el.getBoundingClientRect().top;
        return Array.from(el.parentElement!.children).findIndex(
          (card) => card.getBoundingClientRect().top > top,
        );
      });
      expect(nextRow).toBeGreaterThan(0);
      await page.keyboard.press('ArrowDown');
      await expect(grid.locator('.mc-pick-card').nth(nextRow)).toHaveClass(/\bsel\b/);
      await page.keyboard.press('Escape');
    }
  } finally {
    await page.setViewportSize(original);
  }
});

test('clicking the picker\'s padding keeps focus in its search', async () => {
  await cell(page, 0).focus();
  await page.keyboard.press('Control+Space');
  await expect(picker(page)).toBeVisible();
  // Padding between the wrap edge and the search/grid — must not blur
  // the search input and strand focus on <body>.
  const box = await picker(page).boundingBox();
  await page.mouse.click(box!.x + 3, box!.y + 3);
  await expect(picker(page)).toBeVisible();
  await expect(picker(page).locator('.mc-pick-q')).toBeFocused();
});

test('opening the picker while the menu is up leaves the picker usable', async () => {
  await cell(page, 0).focus();
  await page.keyboard.type('\\in');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Control+Space');
  await expect(picker(page)).toBeVisible();
  await expect(menu(page)).not.toBeVisible();
  // Picker keys go to the picker, not the menu: Escape closes it and
  // arrows/Enter would select a card, not navigate the hidden menu.
  await page.keyboard.press('Escape');
  await expect(picker(page)).not.toBeVisible();
});

// Vimium's insert-mode Escape calls activeElement.blur() and swallows
// the keydown (window-capture + stopImmediatePropagation) — the only
// signal the page sees is a pointer-less blur to nowhere.
test('a programmatic blur refocuses the cell (Vimium Escape)', async () => {
  await cell(page, 0).focus();
  // .mc-mat-prev (the matrix-menu preview) mounts a second, hidden MQ
  // instance inside math-field — scope to the editable field's textarea.
  await cell(page, 0)
    .locator('.mq-editable-field > .mq-textarea textarea')
    .evaluate((el: HTMLElement) => el.blur());
  await expect(
    cell(page, 0).locator('.mq-editable-field'),
  ).toHaveClass(/mq-focused/);
});

test('a programmatic blur on the picker search closes and refocuses', async () => {
  await cell(page, 0).focus();
  await page.keyboard.press('Control+Space');
  await expect(picker(page)).toBeVisible();
  await picker(page)
    .locator('.mc-pick-q')
    .evaluate((el: HTMLElement) => el.blur());
  await expect(picker(page)).not.toBeVisible();
  await expect(
    cell(page, 0).locator('.mq-editable-field'),
  ).toHaveClass(/mq-focused/);
});

test('Backspace in the picker search does not delete an empty cell', async () => {
  await cell(page, 0).focus();
  await page.keyboard.press('Control+Space');
  await expect(picker(page)).toBeVisible();
  await page.keyboard.type('zz');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(cell(page, 0)).toHaveCount(1);
  await expect(picker(page)).toBeVisible();
});

test('resolution completes in a plot and accepts a sample count', async () => {
  const field = page.locator('math-field').first();
  await field.click();
  await page.keyboard.type('plotx=y res');
  await expect(menu(page).locator('.mc-ac-name').first()).toHaveText('resolution');
  await page.keyboard.press('Enter');
  await page.keyboard.type('70');
  expect(await field.evaluate(el => (el as HTMLElement & { value: string }).value))
    .toContain(String.raw`\text{ resolution }70`);
});
