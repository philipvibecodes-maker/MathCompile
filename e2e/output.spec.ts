import { execSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { clearFirstCell, sharedPage, resetApp } from './helpers';

// The toolbar above the cell list holds the smart mode toggle and the
// target select. Specs pin the latex target via resetApp; a fresh load
// defaults to calculator.

const cell = (page: Page, i: number) => page.locator('math-field').nth(i);

// Smart mode maps to MQ autoCommands (non-empty list = on).
const smartModeOn = (page: Page, i = 0): Promise<boolean> =>
  cell(page, i).evaluate(
    (el) =>
      ((el as unknown as { options: { autoCommands?: string } }).options
        .autoCommands ?? '') !== '',
  );

let page: Page;
test.beforeAll(async ({ browser }, testInfo) => {
  page = await sharedPage(browser, testInfo);
});

test.beforeEach(async () => {
  await resetApp(page);
  await clearFirstCell(page);
});

test('latex target hides the python import controls', async () => {
  await expect(page.locator('.output-import-all')).toHaveCount(0);
});

test('a fresh load defaults to the calculator target', async () => {
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator('.target-select select')).toHaveValue(
    'calculator',
  );
  // resetApp's latex pin is re-established for the next test.
});

// Disabled <option>s can't be picked via selectOption; dispatch a change
// the way the control's onchange would see it.
const setTarget = (page: Page, value: string) =>
  page.locator('.target-select select').evaluate((s, v) => {
    (s as HTMLSelectElement).value = v;
    s.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);

test('header shows the commands button, smart mode sits above the input column', async () => {
  const header = page.locator('.app-header');
  await expect(header.locator('.option-checkbox input')).toHaveCount(0);
  await expect(header.locator('.palette-button')).toBeVisible();
  const colField = page.locator('.col-field');
  await expect(colField.locator('.option-checkbox input')).toHaveCount(1);
  await expect(colField).toContainText('Smart mode');
});

test(
  'dev header shows the git branch badge',
  { tag: '@smoke' },
  async () => {
    // e2e runs against `vite dev`, which bakes the checked-out branch
    // into __APP_BRANCH__; production builds compile it out entirely.
    const badge = page.locator('.app-header .branch-badge');
    await expect(badge).toBeVisible();
    const branch = execSync('git rev-parse --abbrev-ref HEAD')
      .toString()
      .trim();
    if (branch !== 'HEAD') await expect(badge).toHaveText(branch);
  },
);

test('the output divider can be tabbed to and resized with keys or a pointer', async () => {
  await page.keyboard.type('1+2');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('x');
  await cell(page, 0).focus();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Tab');

  const dividers = page.getByRole('separator', { name: 'Resize output column' });
  const divider = dividers.first();
  const output = page.locator('.cell-output').first();
  const width = () => output.evaluate(el => el.getBoundingClientRect().width);
  await expect(divider).toBeFocused();
  await expect(divider).toHaveAttribute('aria-valuemin', '15');
  await expect(divider).toHaveAttribute('aria-valuemax', '60');
  await expect(divider).toHaveAttribute('aria-controls', (await output.getAttribute('id'))!);
  const startWidth = await width();
  await page.keyboard.press('ArrowLeft');
  await expect(divider).toHaveAttribute('aria-valuenow', '55');
  await expect(dividers.last()).toHaveAttribute('aria-valuenow', '55');
  await expect.poll(width).toBeGreaterThan(startWidth);
  await page.keyboard.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '50');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '15');
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await expect(divider).toHaveAttribute('aria-valuenow', '60');

  const maxWidth = await width();
  const { x, y, height } = (await divider.boundingBox())!;
  await page.mouse.move(x + 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 52, y + height / 2);
  await page.mouse.up();
  await expect.poll(width).toBeLessThan(maxWidth);
  await expect(dividers.last()).toHaveAttribute('aria-valuenow', (await divider.getAttribute('aria-valuenow'))!);
  await expect(page.locator('.cell-latex').first()).toHaveText('1+2');
});

test('output select sits at the right end of the output column', async () => {
  const colHead = page.locator('.col-output-head');
  const select = colHead.locator('.target-select');
  await expect(select.locator('select')).toBeVisible();
  await expect(colHead).toContainText('Output');

  // Pinned to the column's right edge.
  const head = await colHead.boundingBox();
  const sel = await select.boundingBox();
  expect(head && sel).toBeTruthy();
  expect(sel!.x + sel!.width).toBeGreaterThan(head!.x + head!.width - 12);
});

test('target select offers both evaluation modes and enabled exports', async () => {
  await expect(page.locator('.target-select option')).toHaveText([
    'LaTeX',
    'Calculator',
    'Worksheet',
    'Python',
    'JavaScript',
    'GLSL',
    'C',
  ]);
  await expect(page.locator('.target-select select')).toHaveValue('latex');
  const disabled = await page
    .locator('.target-select option')
    .evaluateAll((opts) =>
      opts.map((o) => [(o as HTMLOptionElement).value, o.disabled] as const),
    );
  expect(disabled).toEqual([
    ['latex', false],
    ['calculator', false],
    ['worksheet', false],
    ['python', false],
    ['javascript', true],
    ['glsl', true],
    ['c', true],
  ]);
});

test('smart mode checkbox drives the math-field autoCommands option', async () => {
  const box = page.locator('.option-checkbox input');
  await expect(box).toBeChecked();
  expect(await smartModeOn(page)).toBe(true);
  await box.click();
  await expect(box).not.toBeChecked();
  expect(await smartModeOn(page)).toBe(false);
  await box.click();
  expect(await smartModeOn(page)).toBe(true);
});

test('calculator output follows its input; latex and python keep resizable columns', async () => {
  test.setTimeout(120_000); // cold engine boot on this page
  await cell(page, 0).click();
  await cell(page, 0).pressSequentially('x+1', { delay: 40 });
  await expect(page.locator('.cell-latex').first()).toHaveText('x+1');

  const input0 = await page
    .locator('.expr-row .cell-input')
    .first()
    .boundingBox();
  // Latex and python sit in a framed output column right of the input,
  // separated by the draggable divider.
  for (const target of ['latex', 'python'] as const) {
    if (target === 'python') await setTarget(page, 'python');
    const out = await page
      .locator('.expr-row .cell-output')
      .first()
      .boundingBox();
    expect(input0 && out).toBeTruthy();
    expect(out!.x).toBeGreaterThan(input0!.x + input0!.width - 1);
    await expect(page.locator('.col-resize').first()).toBeVisible();
  }

  // The calculator answer starts beside the expression with space for the operator.
  await setTarget(page, 'calculator');
  await expect(
    page.locator('.calc-row .calc-math').first(),
  ).toContainText('x', { timeout: 90_000 });
  const input = await page
    .locator('.expr-row .cell-input')
    .first()
    .boundingBox();
  const output = await page
    .locator('.expr-row .calc-output-body')
    .first()
    .boundingBox();
  expect(input && output).toBeTruthy();
  expect(output!.y).toBeLessThan(input!.y + input!.height);
  const gap = output!.x - input!.x - input!.width;
  expect(gap).toBeGreaterThanOrEqual(20);
  await expect(page.locator('.col-resize')).toHaveCount(0);

  await expect(page.locator('.calc-rows').first()).toHaveCSS('overflow-y', 'hidden');

  const surface = page.locator('.calc-side').first();
  const styles = await surface.evaluate((el) => ({
    fieldBorder: getComputedStyle(el.querySelector('math-field')!).borderTopWidth,
    surfaceBackground: getComputedStyle(el).backgroundColor,
    answerBackground: getComputedStyle(el.querySelector('.calc-row-content')!).backgroundColor,
  }));
  expect(styles.fieldBorder).toBe('0px');
  expect(styles.answerBackground).not.toBe('rgba(0, 0, 0, 0)');
  expect(styles.answerBackground).not.toBe(styles.surfaceBackground);

  const bounds = (await surface.boundingBox())!;
  await surface.click({ position: { x: bounds.width - 16, y: 12 } });
  await expect.poll(() => cell(page, 0).evaluate(
    (el) => el.contains(document.activeElement),
  )).toBe(true);
});

test('latex target shows per-cell output with a copy button',
  { tag: '@smoke' },
  async () => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const output = page.locator('.cell-output').first();
  const copy = page.locator('.cell-copy').first();
  await expect(output).toBeVisible();
  await expect(copy).toBeDisabled();

  await cell(page, 0).click();
  await cell(page, 0).pressSequentially('x+1', { delay: 40 });
  await expect(page.locator('.cell-latex').first()).toHaveText('x+1');

  await copy.click();
  await expect(copy).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('x+1');

  // The python target swaps the per-cell output for generated code
  // (symbol defs included — x is defined in this cell).
  await setTarget(page, 'python');
  await expect(page.locator('.cell-latex')).toHaveCount(0);
  await expect(page.locator('.cell-python').first()).toContainText('x + 1');
});

test('python target shows standalone per-cell scripts', { tag: '@smoke' }, async () => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await cell(page, 0).click();
  await cell(page, 0).pressSequentially('a=x+1', { delay: 40 });
  await setTarget(page, 'python');

  // Each cell's output is a standalone script: the import line, then the
  // Symbol definition for names the cell uses, then the statement. The
  // default `from sympy import *` mode emits unqualified names.
  const first = page.locator('.cell-python').first();
  await expect(first).toContainText('from sympy import *');
  await expect(first).toContainText('x = Symbol("x")');
  await expect(first).toContainText('a = x + 1');

  // The head Copy script button copies the whole worksheet as one
  // script — the import once, then each cell's body.
  await page.locator('.col-output-head .cell-copy').click();
  const script = await page.evaluate(() => navigator.clipboard.readText());
  expect(script).toBe(
    'from sympy import *\n\n# cell 1\nx = Symbol("x")\na = x + 1',
  );

  // Switching back to latex removes the code output and the controls.
  await setTarget(page, 'latex');
  await expect(page.locator('.cell-python')).toHaveCount(0);
  await expect(page.locator('.output-import-all')).toHaveCount(0);
});

test('import-all checkbox switches between import * and sp. qualifiers', async () => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await cell(page, 0).click();
  await cell(page, 0).pressSequentially('a=x+1', { delay: 40 });
  await setTarget(page, 'python');

  // The toggle lives in the settings menu.
  await page.locator('.settings-btn').click();
  const toggle = page.locator('.output-import-all input');
  const first = page.locator('.cell-python').first();

  // Default: checked — each cell's script starts with `from sympy import *`
  // and emits unqualified names.
  await expect(toggle).toBeChecked();
  await expect(first).toContainText('from sympy import *');
  await expect(first).toContainText('x = Symbol("x")');

  // Unchecked: `import sympy as sp` and sp.-qualified output.
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(first).toContainText('import sympy as sp');
  await expect(first).toContainText('x = sp.Symbol("x")');
});

test('Python output spells sign subscripts as readable identifiers', async () => {
  await cell(page, 0).evaluate((el) => {
    (el as { value: string }).value = 'x_{-}-x_{+}';
  });
  await setTarget(page, 'python');
  const output = page.locator('.cell-python').first();
  await expect(output).toContainText('x_minus_ = Symbol("x_{-}")');
  await expect(output).toContainText('x_plus_ = Symbol("x_{+}")');
  await expect(output).toContainText('x_minus_ - x_plus_');
});

test('Python output rejects a second math binding', async () => {
  await cell(page, 0).evaluate((el) => {
    (el as { value: string }).value = 'a=2';
  });
  await page.locator('.add-expr').click();
  await cell(page, 1).evaluate((el) => {
    (el as { value: string }).value = 'a=3';
  });
  await setTarget(page, 'python');
  const row = page.locator('.expr-row').nth(1);
  await expect(row.locator('.cell-python')).not.toContainText('a = 3');
  await expect(row.locator('.cell-issues')).toContainText('math bindings are immutable');
});

// \antid is an insertion alias for a boundless indefinite ∫ — the latex
// output view (and its copy) shows the canonical \int, which is also what
// a pasted-elsewhere LaTeX doc needs. \iint is a real boundless ∬ sign,
// not an alias — it round-trips verbatim.
test('latex output shows \\antid as \\int, keeps \\iint verbatim', async () => {
  const mf = cell(page, 0);
  await mf.click();
  await mf.pressSequentially('antid', { delay: 60 });
  await mf.pressSequentially('xdx', { delay: 40 });
  await expect(page.locator('.cell-latex').first()).toHaveText('\\int xdx');

  // \iint with sibling SupSub bounds stays \iint_{a}^{b}.
  await page.locator('.add-expr').click();
  await cell(page, 1).pressSequentially('iint_a', { delay: 60 });
  await page.keyboard.press('ArrowRight');
  await cell(page, 1).pressSequentially('^b', { delay: 60 });
  await page.keyboard.press('ArrowRight');
  await cell(page, 1).pressSequentially('xdx', { delay: 40 });
  await expect(page.locator('.cell-latex').nth(1)).toHaveText(
    '\\iint_{a}^{b}xdx',
  );
});

// \left.…\right| evaluation bars use the invisible null delimiter — the
// field must parse them (not wipe) and keep the bar's latex verbatim.
test('latex output round-trips \\left. evaluation bars', async () => {
  const mf = cell(page, 0);
  await mf.evaluate(
    (el) =>
      ((el as { value: string }).value =
        '\\left.\\frac{a}{b}\\right|_{x=1}'),
  );
  await expect(page.locator('.cell-latex').first()).toHaveText(
    '\\left.\\frac{a}{b}\\right|_{x=1}',
  );

  // The left null delimiter renders zero-width; the right pipe shows.
  const dims = await mf.evaluate((el) => {
    const l = el.querySelector('.mq-bracket-l');
    const r = el.querySelector('.mq-bracket-r');
    const rect = (n: Element | null) => n?.getBoundingClientRect().width;
    return { left: rect(l), right: rect(r) };
  });
  expect(dims.left).toBe(0);
  expect(dims.right).toBeGreaterThan(0);
});

// \begin{cases} is a real environment — the field must parse it (not
// wipe) and the output column keeps the latex verbatim.
test('latex output round-trips \\begin{cases}', async () => {
  const mf = cell(page, 0);
  await mf.evaluate(
    (el) =>
      ((el as { value: string }).value =
        '\\begin{cases}x&x>0\\\\-x&x\\le0\\end{cases}'),
  );
  await expect(page.locator('.cell-latex').first()).toHaveText(
    '\\begin{cases}x&x>0\\\\\n-x&x\\le0\\end{cases}',
  );
});

// `\,` `\;` `\:` `\!` spacing commands parse (previously `\,` degraded
// to a literal comma and the rest wiped the field).
test('latex output round-trips \\, \\; \\: \\! spacing', async () => {
  const mf = cell(page, 0);
  await mf.evaluate(
    (el) => ((el as { value: string }).value = '\\int_{a}^{b}x\\,dx'),
  );
  await expect(page.locator('.cell-latex').first()).toHaveText(
    '\\int_{a}^{b}x\\, dx',
  );
});

// Escaped delimiters and standalone angle/norm delimiters parse
// (previously each wiped the whole field to a blank cell).
test('latex output round-trips escaped delimiters and set literals', async () => {
  const mf = cell(page, 0);
  await mf.evaluate(
    (el) =>
      ((el as { value: string }).value =
        '\\{x\\in\\mathbb{R}:\\lVert x\\rVert\\ge0\\}'),
  );
  await expect(page.locator('.cell-latex').first()).toHaveText(
    '\\{ x\\in\\mathbb{R}:\\lVert x\\rVert\\ge0\\} ',
  );
});

// Common latex constructs that previously blanked the field now
// round-trip: fonts/accents, negated relations, mod, boxed, overset.
test('latex output round-trips fonts, negations, mod, boxed, overset', async () => {
  const cases: [string, string][] = [
    ['\\mathcal{F}x', '\\mathcal{F}x'],
    ['x\\not\\in A', 'x\\notin A'],
    ['x\\pmod{m}', 'x\\pmod{m}'],
    ['\\boxed{x=1}', '\\boxed{x=1}'],
    ['\\sum\\limits_{i=0}^{n}x', '\\sum\\limits_{i=0}^{n}x'],
    ['\\bigl(x\\bigr)', '\\bigl(x\\bigr)'],
    ['\\mathbb{F}', '\\mathbb{F}'],
    ['\\left(x\\middle|y\\right)', '\\left(x\\middle|y\\right)'],
    ['\\underbrace{x+y}_{n}', '\\underbrace{x+y}_{n}'],
    ['\\begin{gathered}a\\\\b\\end{gathered}', '\\begin{gathered}a\\\\ b\\end{gathered}'],
    // a bare \\ in the field is a line break — the output column
    // displays it as a newline (normalized to a space by toHaveText)
    ['x\\\\y', 'x\\\\ y'],
  ];
  const mf = cell(page, 0);
  const out = page.locator('.cell-latex').first();
  for (const [input, expected] of cases) {
    await mf.evaluate(
      (el, latex) => ((el as { value: string }).value = latex),
      input,
    );
    await expect(out).toHaveText(expected);
  }
});

test('latex output shows multi-line cells as separate lines', async () => {
  const mf = cell(page, 0);
  await mf.click();
  await mf.pressSequentially('x', { delay: 40 });
  await page.keyboard.press('Enter');
  await mf.pressSequentially('y', { delay: 40 });
  // The field serializes multi-line content as \displaylines{...}; the
  // output shows the rows unwrapped, one per line with the \\ kept
  // (toHaveText would normalize the newline away, so read textContent).
  expect(await mf.evaluate((el) => (el as { value: string }).value)).toBe(
    '\\displaylines{x\\\\ y}',
  );
  const text = await page
    .locator('.cell-latex')
    .first()
    .evaluate((el) => el.textContent);
  expect(text).toBe('x\\\\\ny');
});

test('let declares an assumption while a bare comparison stays symbolic', async () => {
  await setTarget(page, 'python');
  await cell(page, 0).pressSequentially('a>0');
  const output = page.locator('.cell-python').first();
  await expect(output).toContainText('Symbol("a")');
  await expect(output).toContainText('Gt(a, 0)');

  await clearFirstCell(page);
  await cell(page, 0).pressSequentially('leta>0');
  await expect(output).toContainText('Symbol("a", positive=True)');
});

test('subscript derivatives are opt-in per worksheet, while explicit partials always work', async () => {
  const output = page.locator('.cell-python').first();
  const toggle = page.getByRole('checkbox', { name: 'Subscript derivatives' });
  await cell(page, 0).evaluate((el) => {
    (el as { value: string }).value = 'u_{xy}=0';
  });
  await setTarget(page, 'python');
  await expect(output).toContainText('u_xy = Integer(0)');

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await expect(output).toContainText('diff(u(x, y), x, y)');
  await expect(page.locator('.cell-issues')).toContainText('u_xy is a partial derivative');

  await page.reload();
  await expect(output).toContainText('diff(u(x, y), x, y)');
  await page.locator('.worksheets-btn').click();
  await page.locator('.ws-action', { hasText: 'New worksheet' }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(toggle).not.toBeChecked();
  await page.getByRole('button', { name: 'Close settings' }).click();

  await cell(page, 0).evaluate((el) => {
    (el as { value: string }).value = String.raw`\D_{xy} u`;
  });
  await expect(output).toContainText('diff(u(x, y), x, y)');
});
