import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { clearFirstCell, resetApp, sharedPage } from './helpers';

let page: Page;
test.beforeAll(async ({ browser }, testInfo) => {
  page = await sharedPage(browser, testInfo);
});

test.beforeEach(async () => {
  await resetApp(page);
  await clearFirstCell(page);
});

const input = () => page.getByRole('textbox', { name: 'Markdown editor' });

test('+ Markdown cell renders formatted text and math safely', { tag: '@smoke' }, async () => {
  await page.locator('.add-markdown').click();
  await expect(input()).toBeFocused();
  await page.keyboard.insertText('# Explanation\n\n**bold** and $x^2$\n\n<script>bad()</script>');
  await page.locator('math-field').first().click();
  const editor = page.locator('.md-editor');
  await expect(editor).toContainText('Explanation');
  await expect(editor.locator('.cm-td-heading.cm-td-mark')).not.toBeVisible();
  await expect(editor.locator('.katex')).toBeVisible();
  await expect(editor.locator('script')).toHaveCount(0);
  await expect(editor).toContainText('<script>bad()</script>');
  await editor.locator('.cm-td-math').click();
  await expect(input()).toBeFocused();
  await expect(input()).toContainText('$x^2$');
  await page.locator('math-field').first().click();
  await expect(editor.locator('.katex')).toBeVisible();
});

test('Shift+Enter adds a math cell after Markdown', async () => {
  await page.locator('.add-markdown').click();
  await page.keyboard.insertText('Notes');
  await input().press('Shift+Enter');
  await expect(input()).toHaveCount(1);
  await expect(page.locator('math-field')).toHaveCount(2);
  await page.waitForFunction(() =>
    document.querySelectorAll('math-field')[1]?.contains(document.activeElement),
  );
});

test('Markdown source, including bare math delimiters, survives reload', async () => {
  await page.locator('.add-markdown').click();
  const source = '## Saved notes\n\n$x^2$';
  await page.keyboard.insertText(source);
  await page.waitForFunction((value) => {
    const workbook = JSON.parse(localStorage.getItem('mathcompile-worksheets') ?? '{}');
    return workbook.sheets?.some((sheet: { cells: { kind?: string; latex: string }[] }) =>
      sheet.cells.some((cell) => cell.kind === 'markdown' && cell.latex === value),
    );
  }, source);
  await page.reload();
  await expect(page.locator('.md-editor')).toContainText('Saved notes');
  await expect(page.locator('.md-editor .katex')).toBeVisible();
});
