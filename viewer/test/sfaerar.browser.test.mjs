// The "Sfærar" overview (node field `sfaerar`: the home sphere first, then the spheres of the interplay) and the marks of the spheres in
// the node card. Only a map with the field has them. Skipped when no Chromium is installed. Run with: npm test (in viewer/)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openMap, skip, viewerDir, pickMode } from './browser.mjs';

const GEO = path.join('..', 'dist', 'GEO1.json');
const opts = { skip: skip || (fs.existsSync(path.join(viewerDir, GEO)) ? false : 'no dist/GEO1.json') };
const FLAT = path.join('fixtures', 'DEMO-01.json'); // a map without the field
const nodesOf = (f) => JSON.parse(fs.readFileSync(path.join(viewerDir, f), 'utf8')).nodar;

test('Sfærar: every node once in its home sphere, the arcs open the interplay, the chips open the card', opts, async () => {
  const { page, errors, close } = await openMap(GEO);
  try {
    const btn = page.locator('#levelBtns button[data-level="sfaerar"]');
    assert.equal(await btn.isVisible(), true, 'a map with the field has the button');
    await btn.click();
    assert.equal(await page.evaluate(() => document.getElementById('app').dataset.over), 'sfaerar');
    assert.equal(await page.locator('.sf-sphere').count(), 5);
    const sum = await page.$$eval('.sf-sphere .sf-count', (ts) => ts.reduce((a, t) => a + Number(t.textContent), 0));
    const tvers = Number((await page.locator('.sf-tvers').last().innerText()).match(/: (\d+)/)[1]);
    const all = nodesOf(GEO).filter((x) => x.type !== 'kompetansemaal' && !x.utgaatt).length;
    assert.equal(sum + tvers, all, 'the circles and "på tvers" add up to the whole map');
    const pill = page.locator('.sf-pill').first(), n = Number(await pill.textContent());
    await pill.click();
    assert.match(await page.locator('.sf-title').innerText(), / og /);
    assert.equal(await page.locator('.sf-chip').count(), n, 'the list holds the nodes of the arc');
    await page.locator('.sf-chip').first().click();
    const marks = page.locator('#panel .sf-mark');
    assert.ok(await marks.count() >= 2, 'the card shows the spheres of the node');
    assert.equal(await marks.first().evaluate((e) => e.classList.contains('home')), true, 'the home sphere first');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('the card: the letters sit in the middle of their circles, and a goal code opens the goal view', opts, async () => {
  const { page, errors, close } = await openMap(GEO);
  try {
    await pickMode(page, 'laerar');
    const id = nodesOf(GEO).find((x) => (x.sfaerar || []).length >= 3 && (x.km || []).length && (x.nivaa || 1) === 1).id;
    await page.evaluate((i) => window.__fk.select(i, { center: true }), id);
    await page.waitForSelector('#panel .sf-mark');
    // the box of the letter (its advance and the capital height) against the centre of the circle, in px
    const off = await page.$$eval('#panel .sf-mark', (ms) => ms.map((m) => {
      const c = m.querySelector('circle').getBoundingClientRect(), t = m.querySelector('text'), b = t.getBBox(), k = c.width / 22;
      const ctx = document.createElement('canvas').getContext('2d'); ctx.font = getComputedStyle(t).font;
      const q = ctx.measureText(t.textContent), h = ctx.measureText('H').actualBoundingBoxAscent, x = Number(t.getAttribute('x')), y = Number(t.getAttribute('y'));
      return [(x + (q.actualBoundingBoxRight - q.actualBoundingBoxLeft) / 2 - 11) * k, (y - h / 2 - 11) * k, b.width > 0];
    }));
    for (const [dx, dy, drawn] of off) { assert.ok(drawn); assert.ok(Math.abs(dx) < 0.1 && Math.abs(dy) < 0.1, `off centre: ${dx}, ${dy}`); }
    await page.locator('#panel .kmcode').first().click();
    await page.waitForFunction(() => !document.getElementById('malBar').hidden);
    assert.equal(await page.evaluate(() => document.getElementById('app').dataset.over), 'linjer', 'the goal view is the line map');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('a map without the field has no Sfærar button and no marks in the card', { skip }, async () => {
  const { page, errors, close } = await openMap(FLAT);
  try {
    assert.equal(await page.locator('#levelBtns button[data-level="sfaerar"]').isVisible(), false);
    await page.evaluate((i) => window.__fk.select(i, { center: true }), nodesOf(FLAT).find((x) => x.type !== 'kompetansemaal').id);
    await page.waitForSelector('#panel h2');
    assert.equal(await page.locator('#panel .sf-mark').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});
