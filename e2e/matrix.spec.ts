import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { clearFirstCell, sharedPage, resetApp } from './helpers';

const cell = (page: Page, i = 0): Locator =>
  page.locator('math-field').nth(i);

const cellValue = (mf: Locator): Promise<string> =>
  mf.evaluate((el) => (el as unknown as { value: string }).value);

const setValue = (mf: Locator, latex: string) =>
  mf.evaluate(
    (el, l) => ((el as unknown as { value: string }).value = l),
    latex,
  );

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

test('a new line after a matrix keeps the matrix column spacing', async () => {
  const mf = cell(page);
  await setValue(mf, '\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}');
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  expect(await cellValue(mf)).toBe(
    '\\displaylines{\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}\\\\ }',
  );
  // Nested inside \displaylines, the matrix's own td padding and table
  // border-spacing must not be overridden by the outer grid's styles.
  const metrics = await mf.evaluate((el) => {
    const table = el.querySelector<HTMLElement>(
      '.mq-editable-field .mq-matrix > table',
    );
    const td = table?.querySelector<HTMLElement>(':scope > tr > td');
    if (!table || !td) return null;
    return {
      spacing: getComputedStyle(table).borderSpacing,
      padding: getComputedStyle(td).padding,
    };
  });
  expect(metrics?.spacing).toBe('3px');
  expect(metrics?.padding).not.toBe('1.84px 0px');
});

test('nested grids keep calculator issues beside their outer source line', async () => {
  test.setTimeout(120_000);
  const mf = cell(page);
  const incompatible = String.raw`\begin{pmatrix}1&2\end{pmatrix}+\begin{pmatrix}1\\2\end{pmatrix}`;
  const middle = [
    String.raw`\begin{gathered}x\\y\end{gathered}`,
    'x+y',
  ];
  await setValue(mf, String.raw`\displaylines{a=1\\${middle[0]}\\${incompatible}}`);
  await page.locator('.target-select select').selectOption('calculator');
  await expect(page.locator('.engine-chip')).toContainText('SymPy ready', { timeout: 90_000 });
  const chip = page.locator('.cell-input .calc-issues-inline li').filter({ hasText: 'Matrix size mismatch' });
  const distanceFromLastRow = () => chip.evaluate((el) => {
    const grid = el.closest('.cell-input')!.querySelector<HTMLTableElement>(
      'math-field .mq-root-block > .mq-displaylines > table',
    )!;
    const row = grid.rows[grid.rows.length - 1].getBoundingClientRect();
    const issue = el.getBoundingClientRect();
    return Math.abs(row.top + row.height / 2 - issue.top - issue.height / 2);
  });
  await expect.poll(distanceFromLastRow).toBeLessThan(1);

  await setValue(mf, String.raw`\displaylines{a=1\\${middle[1]}\\${incompatible}}`);
  await expect.poll(distanceFromLastRow).toBeLessThan(1);
});
