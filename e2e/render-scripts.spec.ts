import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { resetApp, sharedPage } from './helpers';

let page: Page;
test.beforeAll(async ({ browser }, testInfo) => {
  page = await sharedPage(browser, testInfo);
});
test.beforeEach(async () => resetApp(page));

const matrix = String.raw`\begin{pmatrix}1\\2\end{pmatrix}`;
const bracket = String.raw`\left(\begin{matrix}1&2\\3&4\\5&6\end{matrix}\right)`;

async function setLatex(latex: string) {
  const field = page.locator('math-field').first();
  await field.evaluate((el, value) => {
    (el as HTMLElement & { value: string }).value = value;
  }, latex);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return field;
}

function scriptRects(field: Locator) {
  return field.locator('.mq-root-block').first().evaluate((root) => {
    const clip = root.getBoundingClientRect();
    const script = root.querySelector('.mq-supsub')!;
    return Array.from(
      script.querySelectorAll(':scope > .mq-sup, :scope > .mq-sub'),
      (block) => {
        const { top, bottom } = block.getBoundingClientRect();
        return { top: top - clip.top, bottom: clip.bottom - bottom };
      },
    );
  });
}

test('caret and selection leave tall-base scripts in place and unclipped', async () => {
  for (const latex of [
    bracket + '^{2}',
    String.raw`\displaylines{x\\y}^{2}`,
    String.raw`\sqrt{${bracket}^{2}}`,
  ]) {
    const field = await setLatex(latex);
    await page.keyboard.press('Control+End');
    const before = await scriptRects(field);
    const arrows = latex.startsWith('\\sqrt') ? 4 : 3;
    for (let i = 0; i < arrows; i++) await page.keyboard.press('ArrowLeft');
    await expect(field.locator('.mq-cursor + .mq-supsub')).toHaveCount(1);
    expect(await scriptRects(field)).toEqual(before);
    expect(before[0].top).toBeGreaterThanOrEqual(0);
  }

  for (const scripts of ['^{2}', '_{i}', '_{i}^{2}']) {
    const field = await setLatex(matrix + scripts);
    await page.keyboard.press('Control+Home');
    const before = await scriptRects(field);
    await page.keyboard.press('Shift+ArrowRight');
    await expect(field.locator('.mq-selection > .mq-matrix')).toHaveCount(1);
    expect(await scriptRects(field)).toEqual(before);
    await page.keyboard.press('Shift+ArrowRight');
    await expect(field.locator('.mq-selection > .mq-supsub')).toHaveCount(1);
    expect(await scriptRects(field)).toEqual(before);
    for (const block of before) {
      expect(block.top).toBeGreaterThanOrEqual(0);
      expect(block.bottom).toBeGreaterThanOrEqual(0);
    }
  }
});

function scriptSpacing(container: Locator) {
  return container.locator('.mq-root-block').first().evaluate((root) => {
    const sup = root.querySelector('.mq-supsub > .mq-sup')!;
    const sub = root.querySelector('.mq-supsub > .mq-sub')!;
    const following = sup.parentElement!.nextElementSibling!;
    const subContent = document.createRange();
    subContent.selectNodeContents(sub);
    const supRect = sup.getBoundingClientRect();
    const subRect = sub.getBoundingClientRect();
    const scriptRight = Math.max(
      supRect.right,
      subContent.getBoundingClientRect().right,
    );
    return {
      gap: following.getBoundingClientRect().left - scriptRight,
      origin: Math.abs(supRect.left - subRect.left),
      height: subRect.top - supRect.top,
    };
  });
}

async function expectAlignedPair(container: Locator) {
  await expect
    .poll(async () => {
      const { gap, origin, height } = await scriptSpacing(container);
      return gap >= -0.1 && gap <= 5 && origin <= 0.1 && height > 5;
    })
    .toBe(true);
}

test('paired scripts reserve the wider width in editable and static math', async () => {
  const staticMath = page.locator('#script-spacing-static');
  for (const [base, sub, sup] of [
    [matrix, 'i', '123456789'],
    [bracket, '123456789', 'i'],
    [matrix, '123', '456'],
  ]) {
    const latex = base + `_{${sub}}^{${sup}}` + matrix + '^{2}';
    const field = await setLatex(latex);
    await page.keyboard.press('Control+Home');
    await expectAlignedPair(field);
    await page.evaluate((value) => {
      const el = document.createElement('span');
      el.id = 'script-spacing-static';
      document.body.appendChild(el);
      const mq = (window as Window & { MathQuill: MathQuill.MathQuill })
        .MathQuill.getInterface(3);
      mq.StaticMath(el).latex(value);
    }, latex);
    try {
      await expectAlignedPair(staticMath);
    } finally {
      await staticMath.evaluate((el) => el.remove());
    }
  }
});

test('editing a paired superscript updates the space reserved before the next factor', async () => {
  const field = await setLatex(matrix + '_{i}^{1}' + matrix + '^{2}');
  const sup = field.locator('.mq-supsub > .mq-sup').first();
  const nextMatrix = field.locator('.mq-matrix').nth(1);
  const before = (await nextMatrix.boundingBox())!.x;
  await sup.locator('.mq-digit').click();
  await expect(sup.locator('.mq-cursor')).toHaveCount(1);
  await page.keyboard.type('23456789');
  await expect(sup.locator('.mq-digit')).toHaveCount(9);
  await expectAlignedPair(field);
  expect((await nextMatrix.boundingBox())!.x).toBeGreaterThan(before + 30);
});
