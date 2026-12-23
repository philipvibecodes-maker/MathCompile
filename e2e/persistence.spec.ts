import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { Locator } from '@playwright/test';
import { clearFirstCell, sharedPage, resetApp } from './helpers';

// Persistence: worksheet cells and prefs survive a reload. Writes are
// debounced (~300ms), so tests wait on the storage key before reloading
// rather than racing the timer.

const cell = (page: import('@playwright/test').Page, i: number): Locator =>
  page.locator('math-field').nth(i);

const cellValue = (mf: Locator): Promise<string> =>
  mf.evaluate((el) => (el as unknown as { value: string }).value);

const waitStored = (page: import('@playwright/test').Page, latex: string) =>
  page.waitForFunction(
    (needle) => localStorage.getItem('mathcompile-worksheets')?.includes(needle),
    latex,
  );

let page: Page;
test.beforeAll(async ({ browser }, testInfo) => {
  page = await sharedPage(browser, testInfo);
});

test.beforeEach(async () => {
  await resetApp(page);
  await clearFirstCell(page);
});

test('typed cells are restored after reload', { tag: '@smoke' }, async () => {
  await cell(page, 0).pressSequentially('x+1', { delay: 40 });
  await page.locator('.add-expr').click();
  await cell(page, 1).pressSequentially('y^2', { delay: 40 });
  await waitStored(page, 'y');

  await page.reload();
  await page.waitForSelector('math-field');

  await expect(page.locator('math-field')).toHaveCount(2);
  expect(await cellValue(cell(page, 0))).toBe('x+1');
  expect(await cellValue(cell(page, 1))).toBe('y^{2}');
});

test('numeric undo and redo sync the editor, output and saved source', async () => {
  const field = cell(page, 0);
  const output = page.locator('.cell-latex').first();
  await field.focus();
  await page.keyboard.type('1');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('2');
  await expect(output).toHaveText('21');

  await page.keyboard.press('ControlOrMeta+z');
  await expect(output).toHaveText('1');
  expect(await cellValue(field)).toBe('1');
  await waitStored(page, '"latex":"1"');

  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(output).toHaveText('21');
  expect(await cellValue(field)).toBe('21');
  await waitStored(page, '"latex":"21"');

  await page.keyboard.press('ControlOrMeta+z');
  await waitStored(page, '"latex":"1"');
  await page.reload();
  await expect(output).toHaveText('1');
  expect(await cellValue(field)).toBe('1');
});

test('deleted cells stay deleted after reload', async () => {
  await page.locator('.add-expr').click();
  await cell(page, 1).pressSequentially('z', { delay: 40 });
  await page.locator('.expr-delete').first().click();
  await page.waitForFunction(
    () => !localStorage.getItem('mathcompile-worksheets')?.includes('},{'),
  );

  await page.reload();
  await page.waitForSelector('math-field');
  await expect(page.locator('math-field')).toHaveCount(1);
  expect(await cellValue(cell(page, 0))).toBe('z');
});

test('unparseable stored latex does not linger in the output column', async () => {
  // A persisted value the field can't accept gets wiped on hydration —
  // the store must learn that so .cell-latex doesn't show text the
  // field doesn't contain ('a}b' is a permanently unparseable stray
  // close-brace). Seeds the legacy single-worksheet key so the test
  // also covers the migration into 'mathcompile-worksheets'.
  // One-shot seed (the shared page keeps addInitScript armed for every
  // later navigation — it must not leak into other tests).
  await page.evaluate(() => {
    localStorage.setItem(
      'mathcompile-cells',
      JSON.stringify([{ id: 1, latex: 'a}b' }]),
    );
  });
  await page.reload();
  await page.waitForSelector('math-field');
  const mf = page.locator('math-field').first();
  expect(await cellValue(mf)).toBe('');
  await expect(page.locator('.cell-latex').first()).toHaveText('');
});

test('guide collapsed state survives reload', async () => {
  const guide = page.locator('details.howto');
  await expect(guide).toHaveAttribute('open', '');
  await guide.locator('summary').click();
  await page.waitForFunction(() =>
    localStorage.getItem('mathcompile-prefs')?.includes('"guideOpen":false'),
  );

  await page.reload();
  await page.waitForSelector('math-field');
  await expect(page.locator('details.howto')).not.toHaveAttribute('open', '');
});

test('smart mode preference survives reload', async () => {
  const box = page.locator('.option-checkbox input');
  await box.uncheck();
  await page.waitForFunction(() =>
    localStorage.getItem('mathcompile-prefs')?.includes('false'),
  );

  await page.reload();
  await page.waitForSelector('math-field');
  await expect(page.locator('.option-checkbox input')).not.toBeChecked();
});

for (const failure of ['getter', 'getItem', 'setItem'] as const) {
  test(`the worksheet and theme remain usable when storage ${failure} throws`, async () => {
    await page.keyboard.type('z+2');
    await waitStored(page, 'z+2');
    await page.evaluate(() => localStorage.removeItem('mathcompile-theme'));
    const errors: Error[] = [];
    const onError = (error: Error) => errors.push(error);
    page.on('pageerror', onError);
    await page.emulateMedia({ colorScheme: 'dark' });
    const property = failure === 'getter' ? 'localStorage' : failure;
    const descriptor = failure === 'getter' ? 'get' : 'value';
    try {
      await page.route(page.url(), async route => {
        const response = await route.fetch();
        const html = await response.text();
        await route.fulfill({
          response,
          body: html.replace('<head>', `<head><script>
            Object.defineProperty(${failure === 'getter' ? 'window' : 'Storage.prototype'}, '${property}', {
              ${descriptor}() { throw new DOMException('Storage denied', 'SecurityError'); }
            });
          </script>`),
        });
      }, { times: 1 });
      await page.reload();
      const theme = page.locator('html');
      await expect(theme).toHaveAttribute('data-theme', 'dark');
      await clearFirstCell(page);
      await page.keyboard.type('x+1');
      expect(await cellValue(cell(page, 0))).toBe('x+1');
      await page.locator('.theme-toggle').click();
      await expect(theme).toHaveAttribute('data-theme', 'light');
      await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
      expect(errors).toEqual([]);
    } finally {
      page.off('pageerror', onError);
      await page.emulateMedia({ colorScheme: null });
      await page.reload();
    }
    await expect.poll(() => cellValue(cell(page, 0))).toBe('z+2');
  });
}

test('a stale tab cannot overwrite the saved output target', async () => {
  const [staleTab] = await Promise.all([
    page.waitForEvent('popup'),
    page.evaluate(() => { window.open(location.href); }),
  ]);
  try {
    const target = page.locator('.col-head-right > .target-select select');
    const staleTarget = staleTab.locator('.col-head-right > .target-select select');
    await expect(staleTarget).toHaveValue('latex');
    await target.selectOption('calculator');
    await expect(target).toHaveValue('calculator');

    await staleTab.locator('.option-checkbox input').uncheck();
    await staleTab.waitForFunction(() =>
      localStorage.getItem('mathcompile-prefs')?.includes('"smartMode":false'),
    );
    await page.reload();
    await expect(target).toHaveValue('calculator');
  } finally {
    await staleTab.close();
  }
});
