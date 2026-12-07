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
