// The "Samanhengar" part of the node card (field `djupn`): folded by default, open in "Les stort", missing without the field, hidden for the
// student when listed in berre_laerar, a tab for the teacher. Skipped when no Chromium is installed. Run with: npm test (in viewer/)
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openMap, skip, pickMode } from './browser.mjs';

const FLAT = path.join('fixtures', 'DEMO-01.json');
const WITH = 'DEMO-01/varians', HIDDEN = 'DEMO-01/standardavvik', WITHOUT = 'DEMO-01/kvifor-kvadrat';
const pick = (page, id) => page.evaluate((i) => { window.__fk.select(i, { center: true }); }, id).then(() => page.waitForTimeout(150));
const setMode = (page, m) => pickMode(page, m).then(() => page.waitForTimeout(150));

test('Samanhengar: a folded part for the student, with the questions and KaTeX when opened', { skip }, async () => {
  const { page, errors, close } = await openMap(FLAT);
  try {
    await setMode(page, 'elev');
    await pick(page, WITH);
    const fold = page.locator('#panel details.fold[data-fold="djupn"]');
    assert.equal(await fold.count(), 1, 'the part exists');
    assert.equal(await fold.evaluate((d) => d.open), false, 'folded by default');
    assert.match(await fold.locator('summary').innerText(), /^Samanhengar/);
    const order = await page.evaluate(() => [...document.querySelectorAll('#panel details.fold')].map((d) => d.dataset.fold));
    assert.ok(order.indexOf('misoppfatning') < order.indexOf('djupn') && order.indexOf('djupn') < order.indexOf('opnar'), `order: ${order}`);
    await fold.locator('summary').click();
    assert.equal(await fold.locator('ol.djupn > li').count(), 2, 'the questions are a numbered list');
    assert.ok(await fold.locator('ol.djupn .katex').count() >= 2, 'LaTeX is rendered');
    await pick(page, WITHOUT);
    assert.equal(await page.locator('#panel [data-fold="djupn"]').count(), 0, 'no part without the field');
    await pick(page, HIDDEN);
    assert.equal(await page.locator('#panel [data-fold="djupn"]').count(), 0, 'berre_laerar hides it from the student');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('Samanhengar: open in "Les stort", a tab for the teacher', { skip }, async () => {
  const { page, errors, close } = await openMap(FLAT);
  try {
    await setMode(page, 'elev');
    await pick(page, WITH);
    await page.evaluate(() => window.__fk.setLes(true));
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#panel details[data-fold="djupn"]').count(), 0, 'not a fold in Les stort');
    assert.equal(await page.locator('#panel ol.djupn > li').count(), 2, 'the questions are shown');
    assert.ok(await page.locator('#panel ol.djupn:visible').count() === 1, 'and visible');
    await page.evaluate(() => window.__fk.setLes(false));
    await setMode(page, 'laerar');
    await pick(page, WITH);
    const tab = page.locator('#panel [data-tab="djupn"]');
    assert.equal(await tab.innerText(), 'Samanhengar');
    const tabs = await page.evaluate(() => [...document.querySelectorAll('#panel [data-tab]')].map((b) => b.dataset.tab));
    assert.equal(tabs[tabs.indexOf('misoppfatning') + 1], 'djupn', 'right after Misoppfatning');
    await tab.click();
    assert.equal(await page.locator('#panel ol.djupn > li').count(), 2);
    await pick(page, HIDDEN);
    assert.ok(await page.locator('#panel [data-tab="djupn"]').count() === 1, 'the teacher sees a berre_laerar part, tagged');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});
