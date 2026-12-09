import { expect, test, type Page } from '@playwright/test';
import { resetApp, sharedPage } from './helpers';

let page: Page;
test.beforeAll(async ({ browser }, info) => { page = await sharedPage(browser, info); });
test.afterAll(async () => { await page.close(); });
test.beforeEach(async () => { await resetApp(page); });

const block = (...lines: string[]) => String.raw`\displaylines{${lines.join(String.raw`\\`)}}`;

async function evaluate(latex: string) {
  await page.locator('math-field').first().evaluate((el, value) => {
    (el as { value: string }).value = value;
  }, latex);
  await page.locator('.target-select select').selectOption('calculator');
  const results = page.locator('.calc-rows').first();
  await expect(results).toBeAttached({ timeout: 90_000 });
  await expect(results).not.toHaveClass(/pending/, { timeout: 90_000 });
  return results.locator('.calc-row .calc-math > .mq-root-block');
}

test('evaluates nested arithmetic and a locally grouped evaluation bar', async () => {
  test.setTimeout(120_000);
  const rows = await evaluate(block(
    '1-(2+2)', '2-(3(4-(5+6))+7)', String.raw`\frac{x|_{x=6}}{2}`,
    String.raw`\overset{2}{1+2}`,
  ));
  for (const [i, value] of ['−3', '16', '3', '9'].entries())
    await expect(rows.nth(i)).toHaveText(value);
});

test('keeps ordinary solutions, identities, inconsistent equations and empty bases distinct', async () => {
  test.setTimeout(120_000);
  const rows = await evaluate(block(
    String.raw`\text{solve} x^2=1,x`, String.raw`\text{solve} x^2=x^2,x`,
    String.raw`\text{solve} x=x+1,x`, String.raw`\ker I_2`,
  ));
  await expect(rows.nth(0)).toHaveText(/x=−1,\s*1/);
  await expect(rows.nth(1)).toContainText('ℂ');
  await expect(rows.nth(2)).toContainText('∅');
  await expect(rows.nth(3)).toContainText('span');
});

test('evaluates vector sums, tuple members, and a bound two-dimensional field', async () => {
  test.setTimeout(120_000);
  const rows = await evaluate(block(
    '(u,v)=([1,2,3],[4,5,6])', String.raw`u\bullet v`,
    String.raw`(u+v)\bullet[1,1,1]`,
    String.raw`F=\begin{pmatrix}x^2\\y^2\end{pmatrix}`,
    String.raw`\nabla\cdot F`,
  ));
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toHaveText('32');
  await expect(rows.nth(1)).toHaveText('21');
  await expect(rows.nth(2)).toHaveText(/2x\+2y/);
});

test('rejects conflicting initial conditions before solving', async () => {
  test.setTimeout(120_000);
  await evaluate(String.raw`\text{dsolve}\frac{dy}{dx}=y,y(0)=1,y(0)=2`);
  await expect(page.locator('.calc-issues')).toContainText('incompatible initial conditions');
});

test('evaluates callable assignments and keeps the full order of subscript derivatives', async () => {
  test.setTimeout(120_000);
  const rows = await evaluate(block(
    String.raw`\text{def} f(x)=x+1`, String.raw`\text{def} g(x)=2x`,
    String.raw`h=f\circ g`, 'h(3)',
    String.raw`j=(x\mapsto x^2)`, 'j(3)',
    'k_a=2', String.raw`\text{dsolve}\frac{dy}{dx}=k_a y`,
    String.raw`\text{dsolve} \D_{xxx} z=0`,
  ));
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toHaveText('7');
  await expect(rows.nth(1)).toHaveText('9');
  await expect(rows.nth(2)).toContainText('2x');
  await expect(rows.nth(3)).toContainText('C3');
});

test('evaluates concrete-only methods and rejects non-vector field shapes', async () => {
  test.setTimeout(120_000);
  const rows = await evaluate(block(
    String.raw`A=\begin{pmatrix}2&1\\1&2\end{pmatrix}`,
    'B=A^T', String.raw`\mathrm{rank}(B)`,
    'C=A^{-1}', String.raw`\mathrm{rank}(C)`,
    String.raw`D=A^\dagger`, String.raw`\mathrm{rank}(D)`,
    String.raw`\nabla\cdot\nabla(x^2+y^2+z^2)`,
    String.raw`\int I_2 dx`,
    String.raw`\nabla\times A`,
  ));
  await expect(rows).toHaveCount(5);
  for (const i of [0, 1, 2]) await expect(rows.nth(i)).toHaveText('2');
  await expect(rows.nth(3)).toHaveText('6');
  await expect(rows.nth(4)).toContainText('E');
  await expect(page.locator('.calc-issues')).toContainText('curl needs a 3-vector field');
});

test('plots tuple-valued cases as a two-dimensional field', async () => {
  test.setTimeout(120_000);
  await evaluate(String.raw`\text{plot}\ \begin{cases}\left(x,y\right)&x<0\\\left(-y,x\right)&x\ \ge0\end{cases}`);
  const plot = page.locator('.js-plotly-plot');
  await expect(plot).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.calc-issues .issue-error')).toHaveCount(0);
  const samples = await plot.evaluate((el) => {
    const figure = el as Element & {
      data: { type: string; name: string; x: number[]; y: number[]; u: number[]; v: number[] }[];
    };
    const field = figure.data.find((trace) => trace.name === 'field');
    if (field?.type !== 'quiver') return undefined;
    return [-3, 3].map((x) => {
      const i = field.x.findIndex((value, j) => value === x && field.y[j] === -2.25);
      return [field.u[i], field.v[i]];
    });
  });
  expect(samples).toEqual([[-3, -2.25], [2.25, 3]]);
});
