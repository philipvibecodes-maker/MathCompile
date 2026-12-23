import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from '@playwright/test';

// A separate port and temporary review file keep tests away from real annotations.
test('review workflow loads mixed worksheets, captures observations, saves and reopens decisions', {timeout:120000}, async t => {
  const folder = await mkdtemp(join(tmpdir(),'mc-bug-review-'));
  const file = join(folder,'reviews.json');
  const port = Number(process.env.BUG_REVIEW_TEST_PORT ?? 5575);
  const base = `http://localhost:${port}`;
  const server = spawn(process.execPath,['tools/bug-review/server.mjs'], {cwd:new URL('../../',import.meta.url),env:{...process.env,BUG_REVIEW_PORT:String(port),BUG_REVIEW_FILE:file,BUG_REVIEW_HOST:'0.0.0.0'},stdio:['ignore','pipe','pipe']});
  let logs = ''; server.stdout.on('data',chunk=>logs+=chunk); server.stderr.on('data',chunk=>logs+=chunk);
  let browser;
  t.after(async()=>{if(browser)await browser.close(); const closed=once(server,'exit');server.kill('SIGTERM');await closed;await rm(folder,{recursive:true,force:true});});
  for (let n=0;n<200;n++) {
    try {if((await fetch(`${base}/__bug-review/catalog`)).ok)break;}catch{}
    if(server.exitCode!==null)throw new Error(logs);
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  const catalog = await (await fetch(`${base}/__bug-review/catalog`)).json();
  assert.equal(catalog.findings.length,115);
  assert.ok([
    'CG-02','CG-08','CG-09','CG-11','CG-16','CG-21','CG-38',
    'RENDER-02','RENDER-07','RENDER-13','RENDER-16','UI-16',
  ].every(id => !catalog.findings.some(f => f.id === id)));
  const landing = await fetch(base, { redirect: 'manual' });
  assert.equal(landing.status, 302);
  assert.equal(landing.headers.get('location'), '/tools/bug-review/');
  // Shared browsers reach the executor through its network interface, not its loopback.
  const address = Object.values(networkInterfaces()).flat().find(a => a && !a.internal && a.family === 'IPv4')?.address;
  if (address) {
    const response = await fetch(`http://${address}:${port}/tools/bug-review/`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /MathCompile · Bug review/);
  }
  const invalid = await fetch(`${base}/__bug-review/annotations`,{method:'PUT',headers:{'Content-Type':'application/json',Origin:'https://example.com'},body:'{}'});
  assert.equal(invalid.status,403);
  browser = await chromium.launch({...(process.env.BUG_REVIEW_CHROMIUM ? {executablePath:process.env.BUG_REVIEW_CHROMIUM}:{}),headless:true});
  const page = await browser.newPage({viewport:{width:1700,height:1000}});
  // A browser draft from the previous 127-finding catalog must not make the
  // review page fatal after fixed findings are retired.
  await page.goto(`${base}/tools/bug-review/style.css`);
  await page.evaluate(() => localStorage.setItem('mathcompile-bug-review-draft-v1', JSON.stringify({
    version: 1,
    findings: {
      'CG-02': {status:'reproduced',behavior:'unspecified',observed:'old',desired:'',notes:''},
    },
  })));
  page.once('dialog', dialog => dialog.accept());
  await page.goto(`${base}/tools/bug-review/#CG-06`);
  await page.locator('#title').filter({hasText:'CG-06'}).waitFor();
  await page.locator('#fatal').waitFor({state:'hidden'});
  await page.frameLocator('#app').locator('math-field').first().waitFor({timeout:60000});
  await page.locator('#target').selectOption('python');
  await page.locator('#load').click();
  await page.locator('#run-state').filter({hasText:'Setup loaded for CG-06'}).waitFor();
  await page.waitForFunction(()=>document.querySelector('#app').contentWindow.__mc.store.cells[0].latex==='1-(2+2)');
  // Verify the generated output is reachable without pinning the historical bug.
  // A later product fix must not break the review-workflow test.
  await page.frameLocator('#app').locator('.cell-python').first().waitFor();
  const generated = await page.frameLocator('#app').locator('.cell-python').first().innerText();
  assert.ok(generated.trim().length > 0);
  const botResolved = page.getByRole('checkbox', {name:'Bot marked resolved'});
  const humanResolved = page.getByRole('checkbox', {name:'Human verified resolved'});
  assert.equal(await botResolved.isChecked(),false);
  assert.equal(await humanResolved.isChecked(),false);
  await page.locator('#capture').click();
  assert.equal(await page.locator('#status').inputValue(),'unreviewed');
  assert.equal(await page.locator('#priority').inputValue(),catalog.findings.find(f=>f.id==='CG-06').severity);
  await page.locator('#priority').selectOption('low');
  await page.locator('#observed').fill('Subtraction loses parentheses.');
  await page.locator('#desired').fill('1-(2+2) must evaluate to -3.');
  await page.locator('#behavior').selectOption('describe');
  await page.locator('#status').selectOption('reproduced');
  const humanFilter = page.getByRole('combobox', {name:'Human verification'});
  const botFilter = page.getByRole('combobox', {name:'Bot resolution'});
  const findings = page.locator('#findings button');
  const currentFinding = findings.filter({hasText:'CG-06 ·'});
  await humanResolved.check();
  assert.equal(await botResolved.isChecked(),false);
  await humanFilter.selectOption('true');
  assert.equal(await findings.count(),1);
  assert.equal(await currentFinding.count(),1);
  await botFilter.selectOption('true');
  assert.equal(await findings.count(),0);
  await botResolved.check();
  assert.equal(await currentFinding.count(),1);
  await humanResolved.uncheck();
  assert.equal(await findings.count(),0);
  await humanFilter.selectOption('false');
  assert.equal(await findings.count(),1);
  assert.equal(await currentFinding.count(),1);
  await botFilter.selectOption('false');
  assert.equal(await currentFinding.count(),0);
  assert.equal(await findings.filter({hasText:'CG-18 ·'}).count(),1);
  await humanFilter.selectOption('');
  await botFilter.selectOption('');
  await page.locator('#save-state').filter({hasText:'Saved to annotations.json'}).waitFor();
  let saved = JSON.parse(await readFile(file,'utf8'));
  assert.equal(saved.findings['CG-06'].evidence.worksheet.cells[0].latex,'1-(2+2)');
  assert.equal(saved.findings['CG-06'].status,'reproduced');
  assert.equal(saved.findings['CG-06'].botMarkedResolved,true);
  assert.equal(saved.findings['CG-06'].humanVerifiedResolved,false);
  assert.equal(saved.findings['CG-06'].priority,'low');
  assert.equal(saved.findings['CG-06'].evidence.revision,catalog.current.revision);
  assert.equal(saved.findings['CG-06'].desired,'1-(2+2) must evaluate to -3.');
  await page.reload();
  await page.locator('#desired').filter({visible:true}).waitFor();
  await page.waitForFunction(()=>document.querySelector('#desired').value==='1-(2+2) must evaluate to -3.');
  assert.equal(await page.locator('#priority').inputValue(),'low');
  assert.equal(await botResolved.isChecked(),true);
  assert.equal(await humanResolved.isChecked(),false);
  await page.locator('#findings button[aria-current="true"] small').filter({hasText:/^low ·/}).waitFor();
  await page.frameLocator('#app').locator('math-field').first().waitFor();
  await page.locator('#search').click();
  await page.locator('#search').fill('CG-18');
  await page.locator('#findings button').filter({hasText:'CG-18 ·'}).click();
  assert.equal(await botResolved.isChecked(),false);
  assert.equal(await humanResolved.isChecked(),false);
  await page.locator('#target').selectOption('latex');
  await page.getByRole('button', {name:'+ Markdown cell'}).click();
  const instructions = '## Reproduction steps\n\n1. Edit the first cell.';
  await page.getByRole('textbox', {name:'Cell source'}).last().fill(instructions);
  await page.locator('#load').click();
  await page.locator('#run-state').filter({hasText:'Setup loaded for CG-18'}).waitFor();
  assert.deepEqual(await page.evaluate(()=>document.querySelector('#app').contentWindow.__mc.store.cells.map(c=>({kind:c.kind,latex:c.latex}))),[
    {kind:'python',latex:'def helper(x): return x+1'},
    {kind:'python',latex:'def outer(x): return 2*helper(x)'},
    {kind:'math',latex:'\\mathrm{outer}(3)'},
    {kind:'markdown',latex:instructions},
  ]);
  await page.frameLocator('#app').locator('.md-editor').getByText('Edit the first cell.').waitFor();
  await page.locator('#save-state').filter({hasText:'Saved to annotations.json'}).waitFor();
  await page.reload();
  await page.locator('#title').filter({hasText:'CG-18'}).waitFor();
  assert.equal(await page.getByRole('combobox', {name:'Cell kind'}).last().inputValue(),'markdown');
  assert.equal(await page.getByRole('textbox', {name:'Cell source'}).last().inputValue(),instructions);
  // Invalid import must leave the saved decisions untouched.
  await page.locator('#import').setInputFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from('{"version":1,"findings":{"FAKE":{}}}')});
  await page.locator('#save-state').filter({hasText:'Import failed'}).waitFor();
  saved = JSON.parse(await readFile(file,'utf8'));
  assert.equal(saved.findings['CG-06'].desired,'1-(2+2) must evaluate to -3.');

  // A rejected draft can be repaired even when its bad cell is in another finding.
  const draft = structuredClone(saved);
  draft.findings['CG-18'].setup.cells[3].kind = 'unknown';
  draft.findings['CG-18'].setup.cells[1].latex = null;
  draft.findings['CG-06'].notes = 'Keep this unsaved edit.';
  const rejected = await fetch(`${base}/__bug-review/annotations`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify(draft),
  });
  assert.equal(rejected.status,422);
  assert.deepEqual((await rejected.json()).cell, {
    id: 'CG-18', index: 1, problems: { latex: 'Enter the cell source as text. A blank cell is allowed.' },
  });
  await page.evaluate(data => {
    localStorage.setItem('mathcompile-bug-review-draft-v1', JSON.stringify(data));
    history.replaceState(null, '', '#CG-06');
  }, draft);
  page.once('dialog', dialog => dialog.accept());
  await page.reload();
  const jump = page.getByRole('button', { name: 'Go to CG-18, input cell 2' });
  await jump.waitFor();
  assert.match(await page.locator('#save-state').innerText(), /Reviews are unsaved\. CG-18, input cell 2\. Enter the cell source as text/);
  await jump.click();
  const invalidSource = page.getByRole('textbox', { name: 'Cell source' }).nth(1);
  const invalidKind = page.getByRole('combobox', { name: 'Cell kind' }).last();
  assert.equal(await invalidSource.getAttribute('aria-invalid'), 'true');
  assert.equal(await invalidKind.getAttribute('aria-invalid'), 'true');
  assert.equal(await invalidSource.evaluate(el => el === document.activeElement), true);
  await page.locator('#load').click();
  assert.match(await page.locator('#run-state').innerText(), /Fix the highlighted input cells/);
  assert.equal(await page.locator('.cell-error:visible').count(), 2);
  await invalidSource.fill('def outer(x): return 2*helper(x)');
  assert.equal(await invalidSource.getAttribute('aria-invalid'), null);
  await page.getByRole('button', { name: 'Go to CG-18, input cell 4' }).waitFor();
  await invalidKind.selectOption('markdown');
  await page.locator('#save-state').filter({hasText:'Saved to annotations.json'}).waitFor();
  saved = JSON.parse(await readFile(file,'utf8'));
  assert.equal(saved.findings['CG-06'].notes, 'Keep this unsaved edit.');
  assert.equal(saved.findings['CG-18'].setup.cells[3].latex, instructions);
  assert.equal(await page.locator('.cell-error:visible').count(), 0);
  await page.screenshot({path:join(folder,'review.png')});
});
