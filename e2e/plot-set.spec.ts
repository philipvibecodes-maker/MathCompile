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
  ['implicit sphere', String.raw`\text{plot} x^2+y^2+z^2=1 \text{ resolution }70`, 'mesh3d', 3],
  ['sphere', String.raw`\text{plot} \{(x,y,z): x^2+y^2+z^2=1\}`, 'mesh3d', 3],
  ['implicit double torus', String.raw`\text{plot} \left(\left(x^2+y^2\right)^2-2\left(x^2-y^2\right)\right)^2+z^2=\frac{1}{4} \text{ for } x\in[-1.6,1.6]\land y\in[-1.6,1.6]\land z\in[-1.6,1.6]\text{ resolution }35`, 'mesh3d', 3],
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
    if (label === 'implicit double torus') {
      await page.getByLabel('Show generating code').check();
      const code = page.locator('.calc-code');
      const fold = code.getByTitle('Toggle graphing helpers');
      await expect(fold).toHaveAttribute('aria-expanded', 'false');
      await expect(code).not.toContainText('def _mc_set_figure');
      await expect(code).toContainText('resolution=plot_resolution,');
      await expect(code).toContainText('**');
      await expect(code).not.toContainText('Pow(');
      await expect(code).not.toContainText('Add(');
      const preview = await code.locator('code').innerText();
      expect(preview).toMatch(/# Graphing helpers ⋯\n\S/);
      expect(preview.indexOf('# Graphing helpers')).toBeLessThan(preview.indexOf('plot_value ='));
      await fold.click();
      await expect(code).toContainText('def _mc_set_figure');
    }
    const trace = await page.evaluate(() => {
      const gd = document.querySelector('.js-plotly-plot') as unknown as { data: Record<string, unknown>[] };
      return gd.data.find((item) =>
        ['set', 'set (sampled)', 'surf'].includes(String(item.name ?? ''))
      )!;
    });
    if (label === 'implicit sphere') {
      const slider = page.locator('.slider-group');
      await expect(slider).toContainText('Vertex threshold: 1e-13');
      const lighting = page.locator('.updatemenu-header').filter({ hasText: 'Lighting:' }).first();
      const menuBox = (await lighting.boundingBox())!;
      const sliderBox = (await slider.boundingBox())!;
      const toolbar = (await page.locator('.modebar').first().boundingBox())!;
      expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(sliderBox.x);
      expect(sliderBox.x + sliderBox.width).toBeLessThan(toolbar.x);
      expect(Math.abs(menuBox.y + menuBox.height / 2 - sliderBox.y - sliderBox.height / 2)).toBeLessThan(4);
      expect(trace.lighting).toMatchObject({ facenormalsepsilon: 1e-15, vertexnormalsepsilon: 1e-13 });
      // Headless Chromium can overlay the controls with Plotly's WebGL warning.
      for (const fraction of [0.99, 0.01]) {
        await slider.locator('.slider-rail-touch-rect').evaluate((rail, fraction) => {
          const box = rail.getBoundingClientRect();
          const mouse = {
            bubbles: true, clientX: box.left + box.width * fraction,
            clientY: box.top + box.height / 2,
          };
          rail.dispatchEvent(new MouseEvent('mousedown', mouse));
          window.dispatchEvent(new MouseEvent('mouseup', mouse));
        }, fraction);
        await expect.poll(() => page.evaluate(() => {
          const gd = document.querySelector('.js-plotly-plot') as unknown as {
            data: { name: string; lighting: Record<string, number> }[];
          };
          return gd.data.find(t => t.name === 'surf')?.lighting;
        })).toMatchObject({
          facenormalsepsilon: 1e-15,
          vertexnormalsepsilon: fraction > 0.5 ? 1e-11 : 1e-15,
        });
      }
    }
    if (type.startsWith('scatter')) {
      expect(trace.mode).toBe('markers');
      const xs = trace.x as number[];
      expect(xs.length).toBeGreaterThan(0);
      if (label.endsWith('points')) expect(xs).toEqual([1, dim === 2 ? 3 : 4]);
      else {
        const ys = trace.y as number[], zs = trace.z as number[];
        expect(xs.every((x, i) => x*x + ys[i]**2 + zs[i]**2 < 1)).toBe(true);
      }
    }
    if (type === 'mesh3d') {
      expect(trace).toMatchObject({ flatshading: false });
      const indices = (axis: string) => {
        const data = trace[axis] as { dtype: string; bdata: string };
        expect(data.dtype).toBe('i4');
        return new Int32Array(Uint8Array.from(atob(data.bdata), ch => ch.charCodeAt(0)).buffer);
      };
      const a = indices('i'), b = indices('j'), c = indices('k');
      const vertices = new Set<number>();
      const edges = new Map<string, number>();
      for (let i = 0; i < a.length; ++i) {
        vertices.add(a[i]).add(b[i]).add(c[i]);
        for (const [u, v] of [[a[i], b[i]], [b[i], c[i]], [c[i], a[i]]]) {
          const key = u < v ? `${u}:${v}` : `${v}:${u}`;
          edges.set(key, (edges.get(key) ?? 0) + 1);
        }
      }
      // A closed surface shares each edge between exactly two faces.
      expect(new Set(edges.values())).toEqual(new Set([2]));
      expect(vertices.size - edges.size + a.length).toBe(label === 'implicit double torus' ? -2 : 2);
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
    if (label === 'implicit sphere') {
      const slider = page.locator('.slider-group');
      const lighting = page.locator('.updatemenu-header').filter({ hasText: 'Lighting:' }).first();
      for (const width of [560, 360]) {
        await page.locator('.plot-view').first().evaluate((el, w) => {
          el.style.width = w + 'px';
        }, width);
        await expect.poll(async () => {
          const control = (await slider.boundingBox())!;
          const menu = (await lighting.boundingBox())!;
          const plot = (await page.locator('.plot-view').first().boundingBox())!;
          return control.y + control.height <= menu.y && control.x + control.width <= plot.x + width;
        }).toBe(true);
      }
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

const radiusSquared = (x: number, y: number, z: number) => x*x + y*y + z*z;
const r2 = String.raw`x^2+y^2+z^2`;
const sampleCube = String.raw` \text{ for } x\in[-1.0625,1.0625] \land y\in[-1.0625,1.0625] \land z\in[-1.0625,1.0625]`;
for (const [label, expr, contains] of [
  ['open ball', `${r2}<1`, (x: number, y: number, z: number) => radiusSquared(x,y,z) < 1],
  ['closed ball', `${r2}\\le 1`, (x: number, y: number, z: number) => radiusSquared(x,y,z) <= 1],
  ['ball complement', `${r2}>1`, (x: number, y: number, z: number) => radiusSquared(x,y,z) > 1],
  ['inclusive exterior', `${r2}\\ge 1`, (x: number, y: number, z: number) => radiusSquared(x,y,z) >= 1],
  ['reversed ball', `1>${r2}`, (x: number, y: number, z: number) => 1 > radiusSquared(x,y,z)],
  ['spherical shell', String.raw`\frac{1}{4}<${r2} \land ${r2}<1`, (x: number, y: number, z: number) => radiusSquared(x,y,z) > 0.25 && radiusSquared(x,y,z) < 1],
  ['half space', 'x+2y+3z<1', (x: number, y: number, z: number) => x+2*y+3*z < 1],
  ['punctured ball', String.raw`\frac{1}{${r2}}>1`, (x: number, y: number, z: number) => radiusSquared(x,y,z) > 0 && radiusSquared(x,y,z) < 1],
] as const) {
  test(`samples 3D ${label} with a boundary reference`, async () => {
    test.setTimeout(120_000);
    await page.evaluate(latex => {
      const { store } = (window as unknown as { __mc: { store: import('../src/state/store.svelte').AppStore } }).__mc;
      store.setLatex(store.cells[0].id, latex);
      store.target = 'calculator';
    }, String.raw`\text{plot} ${expr}${sampleCube}` +
      (label === 'ball complement' ? String.raw` \text{ resolution } 25` : ''));
    const plot = page.locator('.js-plotly-plot');
    await expect(plot).toBeVisible({ timeout: 90_000 });
    const readTraces = () => plot.evaluate(el =>
      (el as unknown as { data?: Record<string, unknown>[] }).data ?? [],
    );
    await expect.poll(async () => (await readTraces()).some(
      t => t.name === 'set (sampled)' && t.type === 'scatter3d',
    ), { timeout: 30_000 }).toBe(true);
    const traces = await readTraces();
    const points = traces.find(t => t.name === 'set (sampled)')!;
    expect(points.type).toBe('scatter3d');
    expect(points.mode).toBe('markers');
    const xs = points.x as number[], ys = points.y as number[], zs = points.z as number[];
    expect(xs.length).toBeGreaterThan(0);
    const n = label === 'ball complement' ? 25 : 35;
    expect(xs.length).toBeLessThanOrEqual(n ** 3);
    expect((points.marker as {opacity: number}).opacity).toBeLessThanOrEqual(0.23);
    expect(ys.length).toBe(xs.length);
    expect(zs.length).toBe(xs.length);
    expect(xs.every((x, i) => [x, ys[i], zs[i]].every(
      v => Number.isFinite(v) && Math.abs(v) <= 17 / 16,
    ))).toBe(true);
    expect(xs.every((x, i) => contains(x, ys[i], zs[i]))).toBe(true);
    // Use binary-exact grid coordinates so NumPy and JavaScript agree
    // on points on the boundary, including the six axis poles.
    const boundary = traces.find(t => t.name === 'set boundary')!;
    const sample = label === 'ball complement'
      ? [...new Set(boundary.x as number[])]
      : Array.from({ length: n }, (_, i) => (i - 17) / 16);
    expect(sample).toHaveLength(n);
    let expected = 0;
    for (const x of sample) for (const y of sample) for (const z of sample)
      if (contains(x,y,z)) expected++;
    expect(xs.length).toBe(expected);
    expect(boundary).toMatchObject({ type: 'isosurface', opacity: 0.16, isomin: 0, isomax: 0, flatshading: false, hoverinfo: 'skip' });
    expect((boundary.value as unknown[]).length).toBe(n ** 3);
    expect(boundary.caps).toMatchObject({ x: { show: false }, y: { show: false }, z: { show: false } });
    if (label === 'punctured ball') expect(boundary.value).toContain(null);
    expect(traces.filter(t => t.type === 'surface').map(t => t.name)).toEqual(['xysheet']);
    await expect(page.locator('.calc-error')).toHaveCount(0);
  });
}
