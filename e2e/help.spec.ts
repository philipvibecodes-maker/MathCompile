import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { clearFirstCell, sharedPage, resetApp } from './helpers';
import { HELP_TOPICS } from '../src/help/topics';

// The "How do I…" section lists the pinned topics — the catalog's
// default set until the user customizes it; the wider catalog is
// searched through a centered overlay (Ctrl+/, the header ? button,
// or the palette's Search help command). Results pin into the
// section and rows hide — all persisted in mathcompile-prefs.

const guide = (page: Page): Locator => page.locator('details.howto');
const panel = (page: Page): Locator => page.locator('.help-panel');
const search = (page: Page): Locator => page.locator('.help-input');
const row = (page: Page, goal: string): Locator =>
  guide(page).locator('.howto-item', { hasText: goal });
const hit = (page: Page, goal: string): Locator =>
  panel(page).locator('.help-item', { hasText: goal });

// Ctrl+/ opens the overlay and focuses its input.
const openSearch = async (page: Page) => {
  await page.keyboard.press('Control+/');
  await expect(search(page)).toBeFocused();
};
// Esc clears a typed query first, then closes the overlay.
const closeSearch = async (page: Page) => {
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(panel(page)).not.toBeVisible();
};

let page: Page;
test.beforeAll(async ({ browser }, testInfo) => {
  page = await sharedPage(browser, testInfo);
});

test.beforeEach(async () => {
  await resetApp(page);
});

test('search finds topics beyond the default list and pins them', async () => {
  // 'Solve equations' is not a default row — only reachable via search.
  await expect(row(page, 'Solve equations')).toHaveCount(0);
  await openSearch(page);
  await search(page).fill('solve equations');
  await expect(hit(page, 'Solve equations')).toHaveCount(1);

  await hit(page, 'Solve equations').locator('.howto-pin').click();
  await expect(
    hit(page, 'Solve equations').locator('.howto-pin'),
  ).toHaveText('unpin');
  await closeSearch(page);

  // The new pin appends after the default set and stays until unpinned.
  await expect(guide(page).locator('.howto-item dt').last()).toContainText(
    'Solve equations',
  );
  await expect(row(page, 'Solve equations').locator('.howto-pin')).toHaveText(
    'unpin',
  );
});

test('Enter inserts the topic input into the active cell', async () => {
  await clearFirstCell(page);
  await openSearch(page);
  await search(page).fill('square root');
  await page.keyboard.press('Enter');
  await expect(panel(page)).not.toBeVisible();

  const field = page.locator('math-field').first();
  const latex = () =>
    field.evaluate(
      (el) => (el as unknown as { mq: { latex(): string } }).mq.latex(),
    );
  expect(await latex()).toBe('\\sqrt{ }');
  // The caret lands inside the radicand, where typing the command would
  // leave it.
  await page.keyboard.type('2');
  expect(await latex()).toBe('\\sqrt{2}');
});

for (const command of ['text', 'python']) {
  test(`math suggestions stay out of raw ${command} blocks`, async () => {
    // Exercise three caret positions and a fresh page load in one worksheet.
    test.setTimeout(20_000);
    const field = page.locator('math-field').first();
    const block = field.locator('.mq-editable-field .mq-text-mode');
    const latex = () => field.evaluate(el => (el as unknown as { value: string }).value);
    const errors: Error[] = [];
    const onError = (error: Error) => errors.push(error);
    page.on('pageerror', onError);
    try {
      await page.keyboard.type(`\\${command}`);
      await page.keyboard.press(command === 'python' ? '{' : 'Enter');
      await page.keyboard.type('sin');
      const original = `\\${command}{sin}`;
      expect(await latex()).toBe(original);

      for (const position of ['start', 'end', 'middle']) {
        await page.keyboard.press(position === 'end' ? 'Control+End' : 'Control+Home');
        await page.keyboard.press(position === 'end' ? 'ArrowLeft' : 'ArrowRight');
        if (position === 'middle') await page.keyboard.press('ArrowRight');
        await expect(block.locator('.mq-cursor')).toHaveCount(1);
        await expect(field.locator('.mc-ac')).toBeHidden();
        await page.keyboard.press('Control+Space');
        await expect(field.locator('.mc-pick')).toBeHidden();

        await openSearch(page);
        await search(page).fill('fraction');
        await expect(panel(page).locator('.help-foot')).toContainText('Enter pin');
        const fraction = panel(page).getByRole('option').filter({ has: page.locator('.help-goal', { hasText: /^Fraction$/i }) });
        await expect(fraction).toBeVisible();
        if (position === 'middle') await fraction.click();
        else await page.keyboard.press('Enter');
        await expect(panel(page)).toBeVisible();
        expect(await latex()).toBe(original);
        await closeSearch(page);
        await expect(block.locator('.mq-cursor')).toHaveCount(1);
      }

      await page.keyboard.type('!');
      const edited = `\\${command}{s!in}`;
      expect(await latex()).toBe(edited);
      await page.keyboard.press('Control+End');
      await page.keyboard.press('Control+Space');
      await expect(field.locator('.mc-pick')).toBeVisible();
      await page.keyboard.press('Escape');
      await page.reload();
      await expect.poll(latex).toBe(edited);
      expect(errors).toEqual([]);
    } finally {
      page.off('pageerror', onError);
    }
  });
}

test('Matrix help inserts an editable 2×2 template', async () => {
  await openSearch(page);
  await search(page).fill('matrix');
  await panel(page).locator('.help-item').filter({
    has: page.locator('.help-goal').filter({ hasText: /^Matrix$/ }),
  }).click();
  await expect(panel(page)).toBeHidden();
  const cells = page.locator('math-field .mq-editable-field .mq-matrix td');
  await expect(cells).toHaveText(['a', 'b', 'c', 'd']);
  await cells.first().click();
  await page.keyboard.press('End');
  await page.keyboard.type('z');
  await expect(cells.first()).toHaveText('az');
});

for (const topic of HELP_TOPICS.filter(t => t.insert?.startsWith('\\mathrm{'))) {
  test(topic.goal + ' help inserts an editable upright operator', async () => {
    await openSearch(page);
    await search(page).fill(topic.goal);
    await panel(page).locator('.help-item').filter({
      has: page.locator('.help-goal', { hasText: topic.goal }),
    }).click();
    await expect(panel(page)).toBeHidden();
    const operator = page.locator('math-field .mq-editable-field .mq-roman.mq-font');
    const name = topic.insert!.slice('\\mathrm{'.length, -1);
    await expect(operator).toHaveText(name);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Backspace');
    await expect(operator).toHaveText(name.slice(0, -1));
  });
}

test('Shift+Enter pins the selected result; the dialog stays open', async () => {
  await openSearch(page);
  await search(page).fill('eigenvalues');
  await page.keyboard.press('Shift+Enter');
  await expect(
    hit(page, 'Eigenvalues').locator('.howto-pin'),
  ).toHaveText('unpin');
  await closeSearch(page);
  await expect(row(page, 'Eigenvalues')).toHaveCount(1);
});

test('clicking a result row pins it', async () => {
  // 'Absolute value' has no insert input, so clicking the row falls
  // back to pinning it.
  await openSearch(page);
  await search(page).fill('absolute value');
  await hit(page, 'Absolute value').click();
  await expect(
    hit(page, 'Absolute value').locator('.howto-pin'),
  ).toHaveText('unpin');
  await closeSearch(page);
  await expect(row(page, 'Absolute value')).toHaveCount(1);
});

test('hiding a row removes it; restore default help topics brings it back', async () => {
  await expect(row(page, 'Fraction')).toHaveCount(1);
  // Hiding lives in the search overlay — a guide row's only action is
  // unpin, which already removes it.
  await openSearch(page);
  await search(page).fill('fraction');
  await hit(page, 'Fraction')
    .getByRole('button', { name: 'Hide Fraction' })
    .click();
  await closeSearch(page);
  await expect(row(page, 'Fraction')).toHaveCount(0);
  await expect(page.locator('.howto-restore')).toHaveText(
    'restore default help topics',
  );

  await page.locator('.howto-restore').click();
  await expect(row(page, 'Fraction')).toHaveCount(1);
  await expect(page.locator('.howto-restore')).toHaveCount(0);
});

test('default topics unpin like any topic; restore re-pins them', async () => {
  // There is no special featured class — a default row is just a pin
  // the section starts with, and unpin removes it like any other.
  await expect(page.locator('.howto-restore')).toHaveCount(0);
  await expect(row(page, 'Fraction')).toHaveCount(1);
  await row(page, 'Fraction').locator('.howto-pin').click();
  await expect(row(page, 'Fraction')).toHaveCount(0);
  await expect(page.locator('.howto-restore')).toHaveText(
    'restore default help topics',
  );

  await page.locator('.howto-restore').click();
  await expect(row(page, 'Fraction')).toHaveCount(1);
  await expect(page.locator('.howto-restore')).toHaveCount(0);
});

test('hidden topics still surface in search and restore from the row', async () => {
  await openSearch(page);
  await search(page).fill('greek');
  await hit(page, 'Greek letters')
    .getByRole('button', { name: 'Hide Greek letters' })
    .click();
  const g = hit(page, 'Greek letters');
  await expect(g).toHaveCount(1);
  await expect(g.locator('.howto-hidden-tag')).toHaveText('hidden');

  await page.getByRole('button', { name: 'Show Greek letters again' }).click();
  await expect(g.locator('.howto-hidden-tag')).toHaveCount(0);
  await closeSearch(page);
  await expect(row(page, 'Greek letters')).toHaveCount(1);
});

test('header guide link is visible; ? button opens the search overlay', async () => {
  const link = page.locator('.guide-link');
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', /user-guide\.pdf$/);
  await expect(link).toHaveAttribute('target', '_blank');

  await page.locator('.help-search-btn').click();
  await expect(panel(page)).toBeVisible();
  await expect(search(page)).toBeFocused();
});

test('Ctrl+/ toggles the search overlay', async () => {
  await page.keyboard.press('Control+/');
  await expect(panel(page)).toBeVisible();
  await expect(search(page)).toBeFocused();
  await page.keyboard.press('Control+/');
  await expect(panel(page)).not.toBeVisible();
});

test('palette Search help command opens the search overlay', async () => {
  await page.keyboard.press('Control+K');
  await page.locator('.palette-input').fill('search help');
  await page.keyboard.press('Enter');
  await expect(page.locator('.palette')).not.toBeVisible();
  await expect(panel(page)).toBeVisible();
  await expect(search(page)).toBeFocused();
});

test('Esc closes the overlay and refocuses the active cell', async () => {
  await openSearch(page);
  await page.keyboard.press('Escape');
  await expect(panel(page)).not.toBeVisible();
  const inside = await page.evaluate(() =>
    document.activeElement?.closest('math-field') ? true : false,
  );
  expect(inside).toBe(true);
});

test('word-level matches rank above scattered subsequence noise', async () => {
  // 'root' as a scattered subsequence matches many rows — the topic
  // containing it verbatim must lead, and its mark covers all four chars.
  await openSearch(page);
  await search(page).fill('root');
  const first = panel(page).locator('.help-item').first();
  await expect(first.locator('.help-goal')).toContainText('Square root');
  await expect(first.locator('.help-goal mark')).toHaveText('root');
});

test('matched text is highlighted in result rows', async () => {
  // 'real' marks the goal word 'Real' and the 'real' run inside \reals
  // in the visible keystroke text.
  await openSearch(page);
  await search(page).fill('real');
  const h = hit(page, 'Real numbers');
  await expect(h).toHaveCount(1);
  await expect(h.locator('.help-how mark').first()).toHaveText('real');
});

test('typing does not resize the result list', async () => {
  await openSearch(page);
  const list = page.locator('.help-list');
  const before = (await list.boundingBox())!.height;
  await search(page).fill('solve');
  await expect(hit(page, 'Solve equations')).toHaveCount(1);
  // Frozen min-height: fewer rows must not shrink the box mid-search.
  const during = (await list.boundingBox())!.height;
  expect(during).toBeGreaterThanOrEqual(before - 1);
  await search(page).fill('');
  const after = (await list.boundingBox())!.height;
  expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
});

test('pins and hidden topics persist across reload', async () => {
  await openSearch(page);
  await search(page).fill('solve equations');
  await hit(page, 'Solve equations').locator('.howto-pin').click();
  await search(page).fill('fraction');
  await hit(page, 'Fraction')
    .getByRole('button', { name: 'Hide Fraction' })
    .click();
  await closeSearch(page);
  await page.waitForFunction(
    () =>
      localStorage.getItem('mathcompile-prefs')?.includes('"pinnedHelp"') &&
      localStorage.getItem('mathcompile-prefs')?.includes('"hiddenHelp"'),
  );

  await page.reload();
  await page.waitForSelector('math-field');
  await expect(row(page, 'Solve equations')).toHaveCount(1);
  await expect(row(page, 'Fraction')).toHaveCount(0);
  await expect(page.locator('.howto-restore')).toHaveText(
    'restore default help topics',
  );
});


test('set-builder help inserts braces and mid with the caret inside', async () => {
  await clearFirstCell(page);
  await openSearch(page);
  await search(page).fill('set-builder notation');
  await hit(page, 'Set-builder notation').click();
  await expect(panel(page)).not.toBeVisible();
  const field = page.locator('math-field').first();
  const value = () => field.evaluate((el) => (el as HTMLElement & { value: string }).value);
  await expect.poll(value).toBe('\\left\\{\\mid\\right\\}');
  await page.keyboard.type('(x,y)');
  await expect.poll(value).toBe('\\left\\{\\left(x,y\\right)\\mid\\right\\}');
  const root = field.locator('.mq-editable-field > .mq-root-block');
  await expect(root.locator('.mq-bracket-l').first()).toBeVisible();
  await expect(root.locator('.mq-bracket-r').last()).toBeVisible();
});
