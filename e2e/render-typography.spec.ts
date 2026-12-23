import { expect, test, type Page } from '@playwright/test';
import { resetApp, sharedPage } from './helpers';

let page: Page;

test.beforeAll(async ({ browser }, testInfo) => {
  page = await sharedPage(browser, testInfo);
});

test.beforeEach(async () => {
  await resetApp(page);
});

const firstField = () => page.locator('math-field').first();
const setLatex = (source: string) =>
  firstField().evaluate((node, latex) => {
    (node as HTMLElement & { value: string }).value = latex;
  }, source);

test('Fraktur uses the bundled face for capitals and lowercase in both themes', async () => {
  await setLatex('\\mathfrak{ABCabc}+x^{\\mathfrak{g}}');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    for (const theme of ['light', 'dark']) {
      if (theme === 'dark') await page.getByRole('button', { name: 'Toggle dark mode' }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const { root } = await cdp.send('DOM.getDocument');
      const { nodeIds } = await cdp.send('DOM.querySelectorAll', {
        nodeId: root.nodeId,
        selector: 'math-field .mq-fraktur var',
      });
      expect(nodeIds).toHaveLength(7);
      for (const nodeId of nodeIds) {
        const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
        expect(fonts).toEqual([
          expect.objectContaining({ familyName: 'KaTeX_Fraktur', isCustomFont: true, glyphCount: 1 }),
        ]);
      }
      const styles = await firstField().locator('.mq-fraktur var').evaluateAll(
        (glyphs) => glyphs.map((glyph) => getComputedStyle(glyph).fontStyle),
      );
      expect(styles).toEqual(Array(7).fill('normal'));
    }
  } finally {
    await cdp.detach();
  }
});

test('bold-symbol commands apply weight and respect explicit nested typography', async () => {
  for (const [command, gammaStyle] of [
    ['boldsymbol', 'italic'],
    ['bm', 'italic'],
    ['mathbfit', 'italic'],
    ['pmb', 'normal'],
  ]) {
    const source = '\\' + command + '{x+\\Gamma+\\mathrm{N}}';
    await setLatex(source);
    const glyphs = await firstField().locator('.mq-bf').evaluate((wrapper) =>
      Array.from(wrapper.querySelectorAll('*'))
        .filter((node) => node.childElementCount === 0)
        .map((node) => {
          const style = getComputedStyle(node);
          return [node.textContent, style.fontWeight, style.fontStyle];
        }),
    );
    expect(glyphs).toContainEqual(['x', '700', 'italic']);
    expect(glyphs).toContainEqual(['+', '700', gammaStyle]);
    expect(glyphs).toContainEqual(['Γ', '700', gammaStyle]);
    expect(glyphs).toContainEqual(['N', '700', 'normal']);
  }
});

test('cancel-to places a visible arrow over the expression toward a raised target', async () => {
  const source = '\\cancelto{0}{x}+z^{\\cancelto{y}{\\frac{123456789}{2}}}+\\cancel{x}';
  await setLatex(source);
  const field = firstField();
  expect(await field.evaluate((node) => (node as HTMLElement & { value: string }).value))
    .toBe(source);

  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await page.getByRole('button', { name: 'Toggle dark mode' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const diagrams = field.locator('.mq-cancelto');
    await expect(diagrams).toHaveCount(2);
    for (const diagram of await diagrams.all()) {
      const arrow = diagram.locator(':scope > .mq-cancelto-expression > svg');
      await expect(arrow).toBeVisible();
      const geometry = await diagram.evaluate((node) => {
        const target = node.querySelector('.mq-cancelto-target')!;
        const expression = node.querySelector('.mq-cancelto-expression')!;
        const shape = expression.querySelector('path')!;
        const a = target.getBoundingClientRect();
        const b = expression.getBoundingClientRect();
        const c = shape.getBoundingClientRect();
        return {
          raised: a.top < b.top,
          toTheRight: a.left >= b.right,
          smaller: parseFloat(getComputedStyle(target).fontSize) <
            parseFloat(getComputedStyle(expression).fontSize),
          crossesExpression: c.width > b.width * 0.8 && c.height > b.height * 0.8,
          themedStroke: getComputedStyle(shape).stroke === getComputedStyle(node).color,
        };
      });
      expect(geometry).toEqual({
        raised: true, toTheRight: true, smaller: true, crossesExpression: true, themedStroke: true,
      });
    }
    await expect(field.locator('.mq-cancel-forward')).toHaveCount(1);
  }
});

test('cancel-to paints its arrow above positioned math in the second argument', async () => {
  await setLatex('\\cancelto{0}{\\frac{123}{456}}');
  const expression = firstField().locator('.mq-cancelto-expression');
  const arrowPaintsLast = await expression.evaluate((el) => {
    const operand = el.querySelector<HTMLElement>('.mq-fraction')!;
    const svg = el.querySelector('svg')!;
    const operandStyle = operand.style.cssText;
    try {
      operand.style.position = 'relative';
      operand.style.zIndex = '2';
      svg.style.pointerEvents = 'all';
      const { x, y, width, height } = operand.getBoundingClientRect();
      const stack = document.elementsFromPoint(x + width / 2, y + height / 2);
      const arrowIndex = stack.findIndex((node) => svg.contains(node));
      const operandIndex = stack.findIndex((node) => operand.contains(node));
      return arrowIndex >= 0 && operandIndex > arrowIndex;
    } finally {
      svg.style.removeProperty('pointer-events');
      operand.style.cssText = operandStyle;
    }
  });
  expect(arrowPaintsLast).toBe(true);
});
