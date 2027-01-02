import { expect, test, type Page } from '@playwright/test';
import { resetApp, sharedPage } from './helpers';

// The calculator target evaluates each cell through SymPy on Pyodide
// (loaded from the CDN on first use). First engine boot pulls the wasm
// runtime + sympy wheels, so specs get a long timeout.
//
// Shared page: the file runs serial on ONE page — each test used to
// `goto('/')` fresh and pay a full Pyodide boot (~4s warm-CDN, up to
// ~45s cold), ~12 boots per run. Now the boot happens once in
// beforeAll; tests reset worksheet state without a reload (a reload
// would kill the worker) via the shared resetApp helper.
//
// Ordering matters: the two cold-boot UX tests exploit the shared
// page's lifecycle — the banner test runs first on the pristine load
// (its boot is genuinely cold), the interim test reloads once for a
// cold boot of its own, and the persistence test's mid-test reload
// comes last so its re-boot can't slow down anyone else.
test.describe.configure({ mode: 'serial' });

let page: Page;

test.beforeAll(async ({ browser }, testInfo) => {
  page = await sharedPage(browser, testInfo);
});

test.afterAll(async () => {
  await page.close();
});

const cell = (i: number) => page.locator('math-field').nth(i);

const setTarget = (value: string) =>
  page.locator('.target-select select').selectOption(value);

// Reload-free reset: resetApp wipes persisted state, drops the
// in-memory target back to 'latex' (selectOption only fires `change`
// on a real transition, and the prefs $effect only writes on change —
// a stale 'calculator' would leave the reload test's persisted-prefs
// wait hanging), and leaves one empty focused cell.
test.beforeEach(async () => {
  await resetApp(page);
});

// --- cold-boot UX (each needs a real engine boot) ---

test('flags interim results and the engine-loading banner while SymPy boots', async () => {
  test.setTimeout(120_000);
  // First test on the shared page's initial load — the engine boot it
  // triggers is genuinely cold.
  await setTarget('calculator');

  const mf = cell(0);
  await mf.click();
  await mf.pressSequentially('2+2', { delay: 40 });

  // While Pyodide boots, the output column header's engine chip says
  // it's still loading and names the interim engine, and each interim
  // row is tagged as an estimate.
  const chip = page.locator('.engine-chip');
  await expect(chip).toContainText('SymPy loading');
  await expect(chip).toContainText('Compute Engine');
  await expect(page.locator('.calc-interim').first()).toBeVisible({
    timeout: 10_000,
  });

  // The chip's info icon explains on hover why an interim engine runs.
  await chip.locator('.info-icon').hover();
  await expect(chip.locator('.info-tip')).toBeVisible();
  await expect(chip.locator('.info-tip')).toContainText('Compute Engine');

  // The chip flips to ready and the tag clears once the real SymPy
  // result lands.
  await expect(chip).toContainText('SymPy ready', { timeout: 90_000 });
  await expect(page.locator('.calc-interim')).toHaveCount(0);
  await expect(page.locator('.calc-row').first()).toContainText('4');
});

test('calculator shows an instant Compute Engine result while SymPy boots', async () => {
  test.setTimeout(120_000);
  // The first test's boot already ran — reload once for a fresh cold
  // boot (this kills the shared worker; later tests re-boot once and
  // stay warm for the rest of the file).
  await page.reload();
  await page.waitForSelector('math-field');
  await setTarget('calculator');

  const mf = cell(0);
  await mf.click();
  await mf.pressSequentially('2+2', { delay: 40 });

  // The Compute Engine interim row lands long before the ~4s engine boot and
  // stays dimmed (.pending) until the real SymPy result replaces it.
  const rows = page.locator('.calc-rows');
  await expect(rows.first()).toContainText('4', { timeout: 10_000 });
  await expect(rows.first()).toHaveClass(/pending/);
  await expect(rows.first()).not.toHaveClass(/pending/, {
    timeout: 90_000,
  });
  await expect(page.locator('.calc-row').first()).toContainText('4', {
    timeout: 90_000,
  });
});

// --- warm-worker tests (one boot serves them all) ---

test('calculator evaluates a typed expression through SymPy', async () => {
  await setTarget('calculator');

  await cell(0).click();
  await cell(0).pressSequentially('2+2', { delay: 40 });

  // MathQuill StaticMath renders the sympy result as math.
  await expect(
    page.locator('.calc-row .calc-math').first(),
  ).toContainText('4');
});

test('nested exponents fit inside the shaded calculator result', async () => {
  test.setTimeout(90_000);
  await setTarget('calculator');
  await cell(0).evaluate((el) => {
    (el as HTMLElement & { value: string }).value = String.raw`\left(x^{2}\right)^{P}`;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const rows = page.locator('.calc-rows:not(.pending)').first();
  const exponent = rows.locator('.mq-sup var').filter({ hasText: 'P' }).first();
  await expect(exponent).toBeVisible({ timeout: 60_000 });
  const inputX = cell(0).locator('var').filter({ hasText: 'x' }).first();
  const outputX = rows.locator('.calc-math var').filter({ hasText: 'x' }).first();
  const input = (await inputX.boundingBox())!;
  const output = (await outputX.boundingBox())!;
  expect(Math.abs(input.y + input.height / 2 - output.y - output.height / 2)).toBeLessThan(2);
  const background = rows.locator('.calc-row-content').first();
  const stack = page.locator(".cell-stack.calc-side").first();
  expect((await background.boundingBox())!.y).toBeGreaterThanOrEqual(
    (await stack.boundingBox())!.y + 4,
  );
  expect((await exponent.boundingBox())!.y).toBeGreaterThanOrEqual(
    (await background.boundingBox())!.y + 3,
  );
});

test('a transposed matrix stays centered on the calculator operator', async () => {
  test.setTimeout(90_000);
  await setTarget('calculator');
  await cell(0).evaluate((el) => {
    (el as HTMLElement & { value: string }).value = String.raw`\begin{pmatrix}1&2\\3&4\end{pmatrix}^{T}`;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const row = page.locator('.calc-rows:not(.pending) .calc-row').first();
  await expect(row.locator('.mq-matrix')).toBeVisible({ timeout: 60_000 });
  const operator = (await row.locator('.calc-operator').boundingBox())!;
  for (const matrix of [cell(0).locator('.mq-matrix'), row.locator('.mq-matrix')]) {
    const box = (await matrix.boundingBox())!;
    expect(Math.abs(box.y + box.height / 2 - operator.y - operator.height / 2)).toBeLessThan(2);
  }
});

test('calculator renders an approximate value for irrationals', async () => {
  await setTarget('calculator');

  const mf = cell(0);
  await mf.click();
  // Smart mode (on by default) converts 'sqrt' into the \sqrt template.
  await mf.pressSequentially('sqrt', { delay: 40 });
  await mf.pressSequentially('2', { delay: 40 });

  await expect(page.locator('.calc-approx').first()).toContainText('1.4142');
});

test('calculator evaluates each statement row of a multi-line cell', async () => {
  const mf = cell(0);
  await mf.click();
  await mf.pressSequentially('1+1', { delay: 40 });
  await page.keyboard.press('Enter');
  await mf.pressSequentially('2+3', { delay: 40 });
  await setTarget('calculator');

  // Two \\ rows compile to two statements — one result row each.
  const rows = page.locator('.calc-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('2');
  await expect(rows.nth(1)).toContainText('5');
});

test('Worksheet restores stacked results and multiline math editing', async () => {
  await setTarget('worksheet');
  await expect(page.locator('.engine-chip')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  const mf = cell(0);
  await mf.click();
  await page.keyboard.type('2+2');
  await page.keyboard.press('Enter');
  await page.keyboard.type('2+3');
  await expect(page.locator('math-field')).toHaveCount(1);
  await expect(mf.locator('.mq-editable-field .mq-displaylines tr')).toHaveCount(2);

  const answers = page.locator('.calc-row .calc-math .mq-root-block');
  await expect(answers).toHaveText(['4', '5']);
  await expect(page.locator('.calc-operator')).toHaveCount(0);
  const inputBox = (await mf.boundingBox())!;
  const answerBox = (await answers.first().boundingBox())!;
  expect(answerBox.y).toBeGreaterThanOrEqual(inputBox.y + inputBox.height);

  await page.keyboard.press('Shift+Enter');
  await expect(page.locator('math-field')).toHaveCount(2);
  await expect.poll(() => page.evaluate(
    () => JSON.parse(localStorage.getItem('mathcompile-prefs') ?? '{}').target,
  )).toBe('worksheet');
});

test('Enter opens and focuses the next calculator input', async () => {
  await setTarget('calculator');
  const first = cell(0);
  await first.click();
  await page.keyboard.type('1+1');
  await page.keyboard.press('Enter');
  await expect(page.locator('math-field')).toHaveCount(2);
  await expect.poll(() => cell(1).evaluate(
    (el) => el.contains(document.activeElement),
  )).toBe(true);
  await page.keyboard.type('2+3');
  await expect.poll(() => first.evaluate((el) => (el as { value: string }).value)).toBe('1+1');
  await expect.poll(() => cell(1).evaluate((el) => (el as { value: string }).value)).toBe('2+3');
});

test('Enter accepts a command and adds matrix rows inside the calculator input', async () => {
  await setTarget('calculator');
  const mf = cell(0);
  await mf.click();
  await page.keyboard.type('\\frac');
  await page.keyboard.press('Enter');
  await expect(mf.locator('.mq-editable-field .mq-fraction')).toBeVisible();
  await expect(page.locator('math-field')).toHaveCount(1);

  await mf.evaluate((el) => {
    (el as { value: string }).value = String.raw`\begin{pmatrix}a&b\\c&d\end{pmatrix}`;
  });
  const matrixRows = mf.locator('.mq-editable-field .mq-matrix > table > tr');
  await matrixRows.first().locator('td').first().click();
  await page.keyboard.press('Enter');
  await expect(matrixRows).toHaveCount(3);
  await expect(page.locator('math-field')).toHaveCount(1);
});

test('right-hand answers follow each expression and use its result operator', async () => {
  test.setTimeout(120_000);
  await setTarget('calculator');
  await cell(0).evaluate((el) => {
    (el as { value: string }).value = '1+1';
  });
  await page.locator('.add-expr').click();
  await cell(1).evaluate((el) => {
    (el as { value: string }).value = String.raw`\text{solve} x^2-15x+56=0`;
  });

  const operators = page.locator('.calc-operator');
  await expect(operators).toHaveText(['=', '⇒'], { timeout: 90_000 });
  const positions = await page.locator('.calc-row-content').evaluateAll((answers) =>
    answers.map((answer) => {
      const input = answer.closest('.expr-row')!.querySelector('math-field')!;
      const operator = answer.parentElement!.querySelector('.calc-operator')!;
      const answerBox = answer.getBoundingClientRect();
      const operatorBox = operator.getBoundingClientRect();
      return {
        left: answerBox.left,
        beforeOperator: operatorBox.left - input.getBoundingClientRect().right,
        afterOperator: answerBox.left - operatorBox.right,
      };
    }),
  );
  for (const { beforeOperator, afterOperator } of positions) {
    expect(beforeOperator).toBeGreaterThanOrEqual(20);
    expect(afterOperator).toBeGreaterThanOrEqual(12);
  }
  expect(positions[1].left).toBeGreaterThan(positions[0].left + 20);
});

test('a tall formula, operator, and answer share a vertical center', async () => {
  test.setTimeout(45_000);
  await setTarget('calculator');
  await cell(0).evaluate((el) => {
    (el as { value: string }).value = String.raw`\sum_{i=1}^{n} i`;
  });

  await expect(page.locator('.calc-code-toggle')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.calc-operator')).toHaveText('=');
  const alignment = await page.locator('.calc-side').first().evaluate((row) => {
    const center = (selector: string) => {
      const box = row.querySelector(selector)!.getBoundingClientRect();
      return box.y + box.height / 2;
    };
    return {
      input: center('math-field .mq-root-block'),
      operator: center('.calc-operator'),
      operatorFontSize: parseFloat(getComputedStyle(row.querySelector('.calc-operator')!).fontSize),
      answer: center('.calc-row-content'),
    };
  });
  expect(alignment.operatorFontSize).toBeGreaterThanOrEqual(24);
  expect(Math.abs(alignment.input - alignment.operator)).toBeLessThanOrEqual(3);
  expect(Math.abs(alignment.answer - alignment.operator)).toBeLessThanOrEqual(1);
});

// Cells evaluate sequentially in worksheet order: a name bound by a
// cell is in scope for every cell below it. Cell 2's `def g` makes `g`
// callable in cell 3, and editing the def re-evaluates the dependents.
test('a cell evaluates in the context of the cells above it', async () => {
  await setTarget('calculator');

  const mf0 = cell(0);
  await mf0.evaluate((el, v) => {
    (el as { value: string }).value = v;
  }, '\\text{def} g(x) = 2x');
  await page.locator('.add-expr').click();
  const mf1 = cell(1);
  await mf1.click();
  await mf1.pressSequentially('g(4)', { delay: 40 });

  const exprRows = page.locator('.expr-row');
  await expect(
    exprRows.nth(1).locator('.calc-row').first(),
  ).toContainText('8');

  const definition = exprRows.nth(0).locator('.calc-output');
  await definition.getByLabel('Show generating code').check();
  await expect(definition.locator('.calc-code')).toContainText('def g(x):');
  await expect(definition.locator('.calc-code')).not.toContainText('_mc_display_value');
  await expect(definition.locator('.calc-row')).toHaveCount(0);

  // Editing the def above re-evaluates the cell that uses it.
  await mf0.evaluate((el, v) => {
    (el as { value: string }).value = v;
  }, '\\text{def} g(x) = 3x');
  await expect(
    exprRows.nth(1).locator('.calc-row').first(),
  ).toContainText('12');
});

test('local sum indices coexist with worksheet values and exact division', async () => {
  test.setTimeout(120_000);
  const input = String.raw`\displaylines{x=3\\\sum_{x=1}^{x}x\\\frac{1}{x}\\\left.x\right|_{0}^{1}}`;
  await cell(0).evaluate((el, latex) => { (el as { value: string }).value = latex; }, input);
  await setTarget('calculator');
  await expect(page.locator('.engine-chip')).toContainText('SymPy ready', { timeout: 90_000 });
  const rows = page.locator('.calc-math .mq-root-block');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toHaveText('6');
  await expect(rows.nth(1).locator('.mq-numerator')).toHaveText('1');
  await expect(rows.nth(1).locator('.mq-denominator')).toHaveText('3');
  await expect(rows.nth(2)).toHaveText('0');
});

test('mangled indices preserve nested bounds and stay visible to Python', async () => {
  test.setTimeout(120_000);
  const input = String.raw`\displaylines{\sum_{i=1}^{3}\left(i+\sum_{i=1}^{i}i\right)\\\min_{i=1}^{3}2\\\min_{j=1}^{3}j^2\\i^2}`;
  await cell(0).evaluate((el, latex) => { (el as { value: string }).value = latex; }, input);
  await setTarget('calculator');
  await expect(page.locator('.engine-chip')).toContainText('SymPy ready', { timeout: 90_000 });
  const rows = page.locator('.calc-math .mq-root-block');
  await expect(rows.nth(0)).toHaveText('16');
  await expect(rows.nth(1)).toHaveText('2');
  await expect(rows.nth(2)).toHaveText('1');
  await expect(rows.nth(3)).toHaveText('−1');

  await page.locator('.add-python').click();
  await page.locator('textarea.py-input').fill('print(_i.is_Dummy)');
  await expect(page.locator('.calc-stdout')).toHaveText('True');
});

test('let membership refines a previously displayed symbol for later solves', async () => {
  test.setTimeout(120_000);
  const inputs = ['x', String.raw`\text{let} x\in\mathbb{Z}`, String.raw`\text{solve} x^2=2,x`];
  for (const [i, latex] of inputs.entries()) {
    if (i > 0) await page.locator('.add-expr').click();
    await cell(i).evaluate((el, value) => { (el as { value: string }).value = value; }, latex);
  }
  await setTarget('calculator');
  await expect(page.locator('.engine-chip')).toContainText('SymPy ready', { timeout: 90_000 });
  await expect(page.locator('.expr-row').nth(2).locator('.calc-math .mq-root-block')).toContainText('∅');
  const declaration = page.locator('.expr-row').nth(1).locator('.calc-output');
  await expect(declaration.locator('.calc-row')).toHaveCount(0);
  await declaration.getByLabel('Show generating code').check();
  const code = declaration.locator('.calc-code');
  await expect(code).toContainText('x = Symbol("x", integer=True)');
  await expect(code).not.toContainText('Contains(');
});

test('membership checks show true, false, or cannot determine', async () => {
  test.setTimeout(120_000);
  const latex = String.raw`\displaylines{x\in\mathbb{Z}\\ x\notin\mathbb{Z}\\
    2\in\mathbb{Z}\\ \frac{1}{2}\in\mathbb{Z}\\
    \text{let} y\in\mathbb{Z}\\ y\in\mathbb{Z}}`;
  await cell(0).evaluate((el, input) => {
    (el as { value: string }).value = input;
  }, latex);
  await setTarget('calculator');
  await expect(page.locator('.engine-chip')).toContainText('SymPy ready', { timeout: 90_000 });
  await expect(page.locator('.calc-text, .calc-math .mq-root-block')).toHaveText([
    'Cannot determine membership',
    'Cannot determine membership',
    'True',
    'False',
    'True',
  ]);
});

test('named Symbol assumptions reach SymPy and simplify subsequent expressions', async () => {
  test.setTimeout(120_000);
  await cell(0).evaluate((el) => {
    (el as { value: string }).value = String.raw`\text{let}a\text{is integer, not negative}`;
  });
  await page.locator('.add-expr').click();
  await cell(1).evaluate((el) => {
    (el as { value: string }).value = String.raw`\sqrt{a^2}`;
  });
  await setTarget('calculator');
  await expect(page.locator('.engine-chip')).toContainText('SymPy ready', { timeout: 90_000 });
  const result = page.locator('.expr-row').nth(1).locator('.calc-math .mq-root-block');
  await expect(result).toHaveText('a');
  await expect(page.locator('.expr-row').first().locator('.calc-row')).toHaveCount(0);
});

test('prior cells fold by default in the generating-code block', async () => {
  await setTarget('calculator');

  const mf0 = cell(0);
  await mf0.evaluate((el, v) => {
    (el as { value: string }).value = v;
  }, '\\text{def} g(x) = 2x');
  await page.locator('.add-expr').click();
  const mf1 = cell(1);
  await mf1.click();
  await mf1.pressSequentially('g(4)', { delay: 40 });

  const output1 = page.locator('.calc-output').nth(1);
  await expect(
    output1.locator('.calc-row').first(),
  ).toContainText('8');
  await expect(output1.locator('.calc-rows')).not.toHaveClass(/pending/);
  await output1.getByLabel('Show generating code').check();
  const code = output1.locator('.calc-code');

  // Every prior cell collapses behind its `# cell N` marker; this
  // cell's section stays expanded.
  await expect(code).toContainText('# cell 1');
  await expect(code).not.toContainText('def g(x)');
  await expect(code).toContainText('# cell 2');
  await expect(code).toContainText('g(4)');

  // The second fold toggles cell 1's code back in (the first is the
  // helper block's).
  await code.locator('.code-fold').nth(1).click();
  await expect(code).toContainText('def g(x)');
  await expect(code).toContainText('return 2 * x');
  await code.locator('.code-fold').nth(1).click();
  await expect(code).not.toContainText('def g(x)');
});

test('a failing statement reports the error only in the output', async () => {
  test.setTimeout(45_000);
  const mf = cell(0);
  await mf.click();
  await mf.pressSequentially('2+2', { delay: 40 });
  await page.keyboard.press('Enter');
  await mf.pressSequentially('\\sum', { delay: 40 });
  // Enter accepts the open latex command (the sum template lands with
  // the caret in the lower bound); the upper bound stays empty.
  await page.keyboard.press('Enter');
  await mf.pressSequentially('i=0', { delay: 40 });
  await setTarget('calculator');

  const rows = page.locator('.calc-row');
  await expect(rows).toHaveCount(2, { timeout: 30_000 });
  await expect(rows.nth(0).locator('.calc-math')).toContainText('4');
  await expect(rows.nth(1).locator('.parse-error-icon')).toBeVisible();
  await expect(rows.nth(1).locator('.issue-text')).toContainText('missing argument');
  await expect(page.locator('.cell-input')).not.toContainText('missing argument');
});

test('an incomplete expression keeps generating code available', async () => {
  const mf = cell(0);
  await mf.evaluate((el) => { (el as { value: string }).value = 'x+'; });
  await setTarget('calculator');
  const output = page.locator('.calc-output');
  await expect(output.locator('.issue-text')).toContainText('stray operator');
  await expect(page.locator('.cell-input')).not.toContainText('stray operator');
  await output.getByLabel('Show generating code').check();
  await expect(output.locator('.calc-code')).toContainText('from sympy import *');
});

test('a short answer and an error reserve the same output height', async () => {
  test.setTimeout(120_000);
  await setTarget('calculator');
  const mf = cell(0);
  const output = page.locator('.calc-output').first();
  const enter = (latex: string) =>
    mf.evaluate((el, value) => { (el as { value: string }).value = value; }, latex);
  const height = () => output.locator('.calc-output-body').evaluate(
    (el) => el.getBoundingClientRect().height,
  );

  await enter('2+2');
  await expect(page.locator('.engine-chip')).toContainText('SymPy ready', { timeout: 90_000 });
  await expect(output.locator('.calc-math .mq-root-block')).toHaveText('4');
  await expect(output.locator('.calc-rows')).not.toHaveClass(/pending/);
  const answerHeight = await height();

  await enter('I_2+I_3');
  await expect(output.locator('.issue-text')).toContainText('Matrix size mismatch');
  await expect(page.locator('.cell-input')).not.toContainText('Matrix size mismatch');
  expect(await height()).toBe(answerHeight);
  await output.getByLabel('Show generating code').check();
  await expect(output.locator('.calc-code')).toContainText('eye(2) + eye(3)');

  await enter('2+2');
  await expect(output.locator('.calc-math .mq-root-block')).toHaveText('4');
  expect(await height()).toBe(answerHeight);
});

test('indefinite integral shows the constant of integration last', async () => {
  await setTarget('calculator');

  const mf = cell(0);
  await mf.click();
  // \antid is the boundless (indefinite) integral sign.
  await mf.pressSequentially('\\antid', { delay: 40 });
  await page.keyboard.press('Enter');
  await mf.pressSequentially('x+1dx', { delay: 40 });

  const rows = page.locator('.calc-rows').first();
  await expect(rows).toBeAttached();
  await expect(rows).not.toHaveClass(/pending/);
  const row = page.locator('.calc-row').first();
  // x**2/2 + x + C — decreasing degree, the constant written last.
  const text = (await row.textContent()) ?? '';
  expect(text.replace(/\s/g, '')).toMatch(/x.*x.*C$/);
  expect(text.trim().endsWith('C')).toBe(true);
});

// Regression for two reported bugs on this exact input: juxtaposed
// `\sqrt{x}(x+1)` used to compile to `sqrt(x)(x + 1)` → SymPy raised
// "'Pow' object is not callable", and the result's atan rendered as
// "a tan" (MathQuill doesn't know `atan` as an operator name).
test('implicit-multiply integrand evaluates and renders arctan', async () => {
  await setTarget('calculator');

  const mf = cell(0);
  await mf.evaluate((el, v) => {
    (el as { value: string }).value = v;
  }, '\\antid \\frac{1}{\\sqrt{x}(x+1)}dx');

  const rows = page.locator('.calc-rows').first();
  await expect(rows).toBeAttached();
  await expect(rows).not.toHaveClass(/pending/);
  const row = page.locator('.calc-row').first();
  await expect(row.locator('.calc-error')).toHaveCount(0);
  // 2 arctan(sqrt(x)) + C — the arc-name renders as one operator name,
  // not "a" + "tan". \arctan typesets upright in MathQuill.
  const math = row.locator('.calc-math');
  await expect(math).toContainText('arctan');
  await expect(math).toContainText('C');
});

// \left. f \right|_{a}^{b}: the `.` delimiter used to be unparseable in
// MathQuill (the whole cell rendered blank), and the evaluation bar used
// to compile to garbage. Now it emits the substitution difference.
test('evaluation bar computes the substitution difference', async () => {
  await setTarget('calculator');

  const mf = cell(0);
  await mf.evaluate((el, v) => {
    (el as { value: string }).value = v;
  }, '\\left. x^{2} \\right|_{0}^{1}');

  const rows = page.locator('.calc-rows').first();
  await expect(rows).toBeAttached();
  await expect(rows).not.toHaveClass(/pending/);
  const row = page.locator('.calc-row').first();
  await expect(row.locator('.calc-error')).toHaveCount(0);
  await expect(row.locator('.calc-math')).toContainText('1');
});

test('show generating code toggle reveals the cell program in one block', async () => {
  test.setTimeout(120_000);
  await setTarget('calculator');

  const mf = cell(0);
  await mf.click();
  await mf.pressSequentially('x+1', { delay: 40 });

  await expect(
    page.locator('.calc-row .calc-math').first(),
  ).toContainText('x');
  // Wait for the real SymPy row — the Compute Engine interim satisfies the
  // text check while the engine boots but carries no code block.
  const calcRows = page.locator('.calc-rows').first();
  await expect(calcRows).toBeAttached();
  await expect(calcRows).not.toHaveClass(/pending/, { timeout: 90_000 });
  await expect(page.locator('.calc-code')).toHaveCount(0);

  const output0 = page.locator('.calc-output').first();
  const toggle = output0.getByLabel('Show generating code');
  await expect(toggle).toBeVisible();
  await toggle.check();

  // One consolidated block at the end of the cell: exactly the emitted
  // program, including its visible result-capture assignment.
  const code = output0.locator('.calc-code');
  await expect(code).toHaveCount(1);
  await expect(code).toContainText('Symbol("x")');
  await expect(code).toContainText('x + 1');
  await expect(code).toContainText('_mc_display_value = clean_and_simplify(');
  await expect(code.locator('.tok-call').first()).toBeAttached();
  await expect(code.locator('.tok-str').first()).toBeAttached();
  const layout = await code.evaluate((el) => {
    const surface = el.closest('.calc-side')!;
    const bounds = (selector: string) =>
      surface.querySelector(selector)!.getBoundingClientRect();
    const answer = bounds('.calc-row-content');
    const toggle = bounds('.calc-code-toggle');
    const code = el.getBoundingClientRect();
    const row = surface.getBoundingClientRect();
    return {
      toggleInset: toggle.left - row.left,
      toggleBelowInputAndAnswer: toggle.top >= Math.max(bounds('.cell-input').bottom, answer.bottom),
      codeBelowToggle: code.top >= toggle.bottom,
      codeLeftInset: code.left - row.left,
      codeRightInset: row.right - code.right,
    };
  });
  expect(layout.toggleInset).toBeLessThanOrEqual(10);
  expect(layout.toggleBelowInputAndAnswer).toBe(true);
  expect(layout.codeBelowToggle).toBe(true);
  expect(layout.codeLeftInset).toBeLessThanOrEqual(10);
  expect(layout.codeRightInset).toBeLessThanOrEqual(10);

  // A second cell's output is unaffected — the toggle is per cell.
  await page.locator('.add-expr').click();
  await cell(1).pressSequentially('2+2', { delay: 40 });
  const output1 = page.locator('.calc-output').nth(1);
  await expect(output1.locator('.calc-math').first()).toContainText('4');
  await expect(output1.locator('.calc-code')).toHaveCount(0);
  await expect(
    output1.getByLabel('Show generating code'),
  ).not.toBeChecked();

  await toggle.uncheck();
  await expect(page.locator('.calc-code')).toHaveCount(0);
});

test('wide exact results can scroll to their last digit in both layouts', async () => {
  test.setTimeout(120_000);
  const originalViewport = page.viewportSize()!;
  const enter = (latex: string) =>
    cell(0).evaluate((el, value) => { (el as { value: string }).value = value; }, latex);
  const output = page.locator('.calc-output').first();
  const scroller = output.locator('.calc-rows');
  const digits = output.locator('.calc-math .mq-digit');
  const exact = (2n ** 1000n).toString();
  try {
    for (const width of [1400, 420]) {
      await page.setViewportSize({ width, height: originalViewport.height });
      for (const target of ['calculator', 'worksheet']) {
        await setTarget(target);
        await enter('2+2');
        await expect(output.locator('.calc-math .mq-root-block')).toHaveText('4');
        await expect.poll(() => scroller.evaluate(
          (el) => el.scrollWidth - el.clientWidth,
        )).toBe(0);
        const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);

        await enter('2^{1000}');
        await expect(output.locator('.calc-math .mq-root-block')).toHaveText(exact, {
          timeout: 90_000,
        });
        await expect.poll(() => scroller.evaluate(
          (el) => el.scrollWidth - el.clientWidth,
        )).toBeGreaterThan(0);

        await scroller.hover();
        await page.mouse.wheel(10_000, 0);
        await expect.poll(() => digits.last().evaluate((digit) => {
          const viewport = digit.closest('.calc-rows')!.getBoundingClientRect();
          const end = digit.getBoundingClientRect();
          return end.left >= viewport.left && end.right <= viewport.right + 1;
        })).toBe(true);
        await expect(digits.last()).toHaveText(exact.at(-1)!);
        expect(await page.evaluate(
          () => document.documentElement.scrollWidth,
        )).toBe(pageWidth);

        const scrollEnd = await scroller.evaluate((el) => el.scrollLeft);
        await scroller.focus();
        await expect(scroller).toBeFocused();
        await page.keyboard.press('ArrowLeft');
        await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBeLessThan(scrollEnd);

        const toggle = output.locator('.calc-code-toggle');
        expect((await toggle.boundingBox())!.y).toBeGreaterThanOrEqual(
          await scroller.evaluate((el) => el.getBoundingClientRect().bottom),
        );
      }
    }
  } finally {
    await page.setViewportSize(originalViewport);
  }
});

test('wide compound results contribute their full width to the scroller', async () => {
  test.setTimeout(120_000);
  await setTarget('worksheet');
  const scroller = page.locator('.calc-rows').first();
  const exact = (2n ** 1000n).toString();
  const cases = [
    ['2^{1000}+x', '.mq-root-block'],
    ['\\frac{2^{1000}}{x}', '.mq-numerator'],
    ['\\begin{pmatrix}2^{1000}&x\\end{pmatrix}', '.mq-matrix'],
  ];
  for (const [latex, part] of cases) {
    await cell(0).evaluate((el, value) => { (el as { value: string }).value = value; }, latex);
    await expect(scroller.locator(`.calc-math ${part}`)).toContainText(exact, { timeout: 90_000 });
    await expect.poll(() => scroller.evaluate(
      (el) => el.scrollWidth - el.clientWidth,
    )).toBeGreaterThan(0);
  }
});

// Last: its mid-test reload kills the shared worker, so nothing after
// it should depend on the warm boot.
test('reload evaluates each persisted cell to its own result', async () => {
  test.setTimeout(120_000);

  // All cells eval in parallel on reload — each must get its own rows
  // back (a shared python global once handed every cell the last
  // program's results).
  await cell(0).pressSequentially('2+2', { delay: 40 });
  await page.locator('.add-expr').click();
  await cell(1).pressSequentially('9+9', { delay: 40 });
  await page.waitForFunction(() =>
    localStorage.getItem('mathcompile-worksheets')?.includes('9+9'),
  );
  await setTarget('calculator');
  await page.waitForFunction(() =>
    localStorage.getItem('mathcompile-prefs')?.includes('calculator'),
  );

  await page.reload();
  await page.waitForSelector('math-field');

  const exprRows = page.locator('.expr-row');
  await expect(
    exprRows.nth(0).locator('.calc-row').first(),
  ).toContainText('4', { timeout: 90_000 });
  await expect(
    exprRows.nth(1).locator('.calc-row').first(),
  ).toContainText('18', { timeout: 90_000 });
});

test('rightward answers leave blank lines open and clear tall results', async () => {
  test.setTimeout(120_000);
  const mf = cell(0);
  await mf.click();
  await mf.pressSequentially("1");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await mf.pressSequentially("2");
  await page.keyboard.press("Enter");
  await mf.pressSequentially("3");
  await setTarget("calculator");
  const answers = page.locator('.calc-row');
  await expect(answers).toHaveCount(3, { timeout: 90_000 });
  await answers.nth(1).evaluate(el => el.style.minHeight = '120px');
  const inputs = mf.locator(".mq-displaylines tr");
  await expect.poll(async () => {
    const second = await answers.nth(1).boundingBox();
    const third = await inputs.nth(2).boundingBox();
    const fourth = await inputs.nth(3).boundingBox();
    return Math.abs(second!.y - third!.y) < 5 && fourth!.y >= second!.y + second!.height - 1;
  }).toBe(true);
});

test('matrix errors share one arrow and clear the caret help', async () => {
  test.setTimeout(120_000);
  const mf = cell(0);
  await mf.evaluate((el) => {
    (el as { value: string }).value = String.raw`\begin{pmatrix} & \\ & \end{pmatrix}`;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await setTarget('calculator');
  await mf.locator('.mq-matrix td').first().click();
  await page.keyboard.type("x");
  await page.keyboard.press("Backspace");
  const help = mf.locator('.caret-help.on');
  await expect(help).toBeVisible();
  const errors = page.locator('.calc-row .issue-line');
  await expect(errors.nth(1)).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('.calc-operator')).toHaveCount(1);
  const last = await errors.last().boundingBox();
  expect((await help.boundingBox())!.y).toBeGreaterThanOrEqual(last!.y + last!.height);
});
