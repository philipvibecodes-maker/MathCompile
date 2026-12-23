import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { sharedPage, resetApp } from './helpers';

let page: Page;
test.beforeAll(async ({ browser }, info) => { page = await sharedPage(browser, info); });
test.beforeEach(async () => resetApp(page));
test.afterAll(async () => page?.close());

for (const [label, latex, type, dim] of [
  ['2D points', String.raw`\text{plot} \{(1,2),(3,4)\}`, 'scatter', 2],
  ['3D points', String.raw`\text{plot} \{(1,2,3),(4,5,6)\}`, 'scatter3d', 3],
  ['disk', String.raw`\text{plot} \{(x,y): x^2+y^2<1\}`, 'contour', 2],
  ['implicit disk', String.raw`\text{plot} x^2+y^2<1`, 'contour', 2],
  ['circle', String.raw`\text{plot} \{(x,y): x^2+y^2=1\}`, 'contour', 2],
  ['ball', String.raw`\text{plot} \{(x,y,z): x^2+y^2+z^2<1\}`, 'scatter3d', 3],
  ['sphere', String.raw`\text{plot} \{(x,y,z): x^2+y^2+z^2=1\}`, 'isosurface', 3],
] as const) {
  test(`plots ${label}`, async () => {
    test.setTimeout(180_000);
    await page.evaluate((value) => {
      const { store } = (window as unknown as { __mc: { store: import('../src/state/store.svelte').AppStore } }).__mc;
      store.setLatex(store.cells[0].id, value);
      store.target = 'calculator';
    }, latex);
    await expect(page.locator('.engine-chip-text')).toContainText('SymPy ready', { timeout: 120_000 });
    await expect(page.locator('.js-plotly-plot')).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => page.evaluate(() => {
      const gd = document.querySelector('.js-plotly-plot') as unknown as { data?: { type?: string }[] };
      return gd?.data?.find((trace) =>
        ['set', 'set (sampled)', 'surf'].includes((trace as { name?: string }).name ?? '')
      )?.type;
    }), { timeout: 30_000 }).toBe(type);
    await expect(page.locator('.calc-error')).toHaveCount(0);
    const trace = await page.evaluate(() => {
      const gd = document.querySelector('.js-plotly-plot') as unknown as { data: Record<string, unknown>[] };
      return gd.data.find((item) =>
        ['set', 'set (sampled)', 'surf'].includes(String(item.name ?? ''))
      )!;
    });
    if (type.startsWith('scatter')) {
      expect(trace.mode).toBe('markers');
      const xs = trace.x as number[];
      expect(xs.length).toBeGreaterThan(0);
      if (label.endsWith('points')) expect(xs).toEqual([1, dim === 2 ? 3 : 4]);
      else expect(xs.every(x => Math.abs(x) < 1)).toBe(true);
    }
    if (type === 'contour') {
      const contours = trace.contours as Record<string, unknown>;
      if (label === 'circle') {
        expect(contours).toMatchObject({ start: 0, end: 0, coloring: 'lines' });
      } else {
        expect(contours).toMatchObject({ type: 'constraint', operation: '>=', value: 0 });
        expect(trace.fillcolor).toBe('rgba(59,130,246,0.45)');
        expect(trace.line).toMatchObject({ width: 0 });
        const xs = trace.x as number[], ys = trace.y as number[], z = trace.z as number[][];
        const middle = Math.floor(xs.length / 2);
        expect(z[middle][middle]).toBeCloseTo(-1);
        expect(z[0][0]).toBeCloseTo(xs[0] ** 2 + ys[0] ** 2 - 1);
      }
    }
    if (dim === 3) {
      const names = await page.evaluate(() => {
        const gd = document.querySelector('.js-plotly-plot') as unknown as { data: { name?: string }[] };
        return gd.data.map((item) => item.name);
      });
      expect(names).toEqual(expect.arrayContaining(['wallgrid', 'box', 'axis', 'xysheet']));
      await expect.poll(() => page.evaluate(() => {
        const gd = document.querySelector('.js-plotly-plot') as unknown as {
          layout?: { scene?: { xaxis?: { visible?: boolean }; camera?: { eye?: { x?: number } } } };
        };
        return [gd.layout?.scene?.xaxis?.visible, gd.layout?.scene?.camera?.eye?.x];
      })).toEqual([false, 0.35]);
    }
  });
}

// Check both inequality directions and boundary inclusion through the real
// worker. Residual values also pin x/y orientation on a non-symmetric region.
for (const [label, latex, operation, width, center, corner] of [
  ['inclusive disk', String.raw`\text{plot} x^2+y^2\le 1`, '>', 2, -1, 17],
  ['exterior', String.raw`\text{plot} x^2+y^2>1`, '<=', 0, -1, 17],
  ['inclusive exterior', String.raw`\text{plot} x^2+y^2\ge 1`, '<', 2, -1, 17],
  ['reversed sides', String.raw`\text{plot} 1>x^2+y^2`, '<=', 0, 1, -17],
  ['half plane', String.raw`\text{plot} x+2y<1`, '>=', 0, -1, -10],
  ['annulus', String.raw`\text{plot} x^2+y^2>1 \land x^2+y^2<4`, '>=', 0, 1, 1],
] as const) {
  test(`fills ${label} with a constraint contour`, async () => {
    test.setTimeout(120_000);
    await page.evaluate(value => {
      const { store } = (window as unknown as { __mc: { store: import('../src/state/store.svelte').AppStore } }).__mc;
      store.setLatex(store.cells[0].id, value);
      store.target = 'calculator';
    }, latex);
    const plot = page.locator('.js-plotly-plot');
    await expect(plot).toBeVisible({ timeout: 90_000 });
    const trace = await plot.evaluate(el => {
      const gd = el as unknown as { data: Record<string, unknown>[] };
      return gd.data.find(t => t.name === 'set')!;
    });
    expect(trace.type).toBe('contour');
    expect(trace.contours).toMatchObject({ type: 'constraint', operation, value: 0 });
    expect(trace.line).toMatchObject({ width });
    const xs = trace.x as number[], ys = trace.y as number[], z = trace.z as number[][];
    expect(z[Math.floor(ys.length / 2)][Math.floor(xs.length / 2)]).toBeCloseTo(center);
    expect(z[0][0]).toBeCloseTo(corner);
    if (label === 'half plane') {
      expect(z[0][xs.length - 1]).toBeCloseTo(-4);
      expect(z[ys.length - 1][0]).toBeCloseTo(2);
    }
    if (label === 'annulus') {
      const x = xs.findIndex(v => v >= 1.5);
      expect(z[Math.floor(ys.length / 2)][x]).toBe(-1);
    }
    await expect(page.locator('.calc-error')).toHaveCount(0);
  });
}
