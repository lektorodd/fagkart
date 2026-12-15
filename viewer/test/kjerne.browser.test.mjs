// "Berre kjernen" (oppgåve 22): the level 2 nodes and their arrows leave every view: the zoom surface, the tema view, the search and the
// lists. Skipped when no Chromium is installed. Run with: npm test (in viewer/)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openMap, skip, viewerDir } from './browser.mjs';
import { mainMap } from './kart.mjs';

const MAP = path.join('..', 'dist', `${mainMap}.json`); // nivaa 1 and 2
const hasMap = !!mainMap && fs.existsSync(path.join(viewerDir, MAP));
const opts = { skip: skip || (hasMap ? false : 'no dist/<map>.json') };
const FLAT = path.join('fixtures', 'DEMO-01.json');

// The level 2 nodes that are drawn now, and the ones the page lists (search results, "Alle omgrep")
const shown = (page) => page.evaluate(() => {
  const fk = window.__fk, cy = window.__cy;
  const drawn = cy.nodes('[kind="node"]').map((n) => n.id());
  return { drawn, tema: fk.state.tema, kjerne: fk.state.kjerne, detaljHidden: !document.querySelector('[data-level="detalj"]') || document.querySelector('[data-level="detalj"]').hidden,
    altHidden: document.getElementById('swAlt').closest('label').hidden, row: !document.getElementById('kjSeg').hidden,
    on: document.querySelector('#kjSeg [aria-checked="true"]').dataset.kjerne === '1' };
});
const level2 = (jsonPath) => {
  const data = JSON.parse(fs.readFileSync(path.join(viewerDir, jsonPath), 'utf8'));
  return new Set(data.nodar.filter((n) => !n.utgaatt && n.type !== 'kompetansemaal' && n.nivaa !== 1).map((n) => n.id));
};

test('Berre kjernen: no level 2 node on the surface, in a tema or in the search, and back again', opts, async () => {
  const L2 = level2(MAP);
  assert.ok(L2.size > 0, 'the map has level 2 nodes');
  const { page, errors, close } = await openMap(MAP);
  try {
    let s = await shown(page);
    assert.equal(s.row, true, 'the switch is offered');
    assert.equal(s.kjerne, false);
    await page.evaluate(() => window.__fk.setShowAll(true));
    assert.ok((await shown(page)).drawn.some((id) => L2.has(id)), 'level 2 nodes are drawn before');
    await page.evaluate(() => window.__fk.setShowAll(false));
    assert.equal(await page.isVisible('#stageBar #kjSeg'), true, '"Berre kjernen | Alt" is in the bar over the map');
    await page.click('#kjSeg [data-kjerne="1"]');
    s = await shown(page);
    assert.equal(s.kjerne, true);
    assert.equal(s.on, true, '"Berre kjernen" is pressed');
    assert.deepEqual(s.drawn.filter((id) => L2.has(id)), [], 'no level 2 node on the surface');
    assert.equal(s.detaljHidden, true, 'no Detalj button');
    assert.equal(s.altHidden, true, 'no "Vis alle omgrep og metodar"');
    for (const cid of await page.evaluate(() => window.__fk.CLUSTERS.slice())) {
      await page.evaluate((c) => window.__fk.openTema(c), cid);
      await page.waitForFunction((c) => window.__fk.state.tema === c && !window.__cy.animated(), cid, { timeout: 10000 });
      const t = await shown(page);
      assert.deepEqual(t.drawn.filter((id) => L2.has(id)), [], `no level 2 node in the tema ${cid}`);
      assert.equal(await page.isVisible('#kjSeg'), true, `the switch stays in the tema ${cid}`);
      const off = await page.evaluate(() => window.__cy.edges().filter((e) => e.source().empty() || e.target().empty()).length);
      assert.equal(off, 0);
      const tight = await page.evaluate((c) => !!window.__fk.LAYOUT.temaKjerne && !!window.__fk.LAYOUT.temaKjerne[c], cid);
      assert.equal(tight, true, `the tema ${cid} has a layout of its own`);
    }
    await page.evaluate(() => window.__fk.leaveTema && window.__fk.leaveTema());
    // the search lists no level 2 node: a level 2 name without LaTeX, typed in full, gives no hit with that name
    const data = JSON.parse(fs.readFileSync(path.join(viewerDir, MAP), 'utf8'));
    const l2n = data.nodar.find((n) => L2.has(n.id) && !n.namn.includes('$') && !data.nodar.some((m) => m.id !== n.id && m.namn === n.namn));
    await page.fill('#q', l2n.namn);
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate((nm) => [...document.querySelectorAll('#results button[role="option"]')].some((b) => [...b.childNodes].some((c) => c.textContent === nm)), l2n.namn), false, `no hit for ${l2n.namn}`);
    await page.fill('#q', '');
    await page.evaluate(() => window.__fk.setKjerne(false));
    await page.evaluate(() => window.__fk.setShowAll(true));
    assert.ok((await shown(page)).drawn.some((id) => L2.has(id)), 'level 2 nodes are back');
    await page.evaluate(() => window.__fk.setShowAll(false));
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('Berre kjernen: ?kjerne=1 turns it on, and the choice is remembered per map', opts, async () => {
  const { page, close } = await openMap(MAP);
  try {
    const url = page.url();
    await page.goto(url + '?kjerne=1');
    await page.waitForSelector('html[data-ready="1"]');
    assert.equal(await page.evaluate(() => window.__fk.state.kjerne), true);
    assert.equal(await page.getAttribute('#kjSeg [data-kjerne="1"]', 'aria-checked'), 'true');
    // the link alone is not remembered; the switch is
    await page.goto(url);
    await page.waitForSelector('html[data-ready="1"]');
    assert.equal(await page.evaluate(() => window.__fk.state.kjerne), false, 'a link is not remembered');
    await page.evaluate(() => window.__fk.setKjerne(true));
    await page.goto(url);
    await page.waitForSelector('html[data-ready="1"]');
    assert.equal(await page.evaluate(() => window.__fk.state.kjerne), true, 'remembered');
    await page.goto(url + '?kjerne=0');
    await page.waitForSelector('html[data-ready="1"]');
    assert.equal(await page.evaluate(() => window.__fk.state.kjerne), false, 'the URL wins');
  } finally { await close(); }
});

test('Berre kjernen: a flat map (no nivaa) has no switch', { skip }, async () => {
  const { page, close } = await openMap(FLAT);
  try {
    assert.equal(await page.evaluate(() => document.getElementById('kjSeg').hidden), true);
    assert.equal(await page.evaluate(() => window.__fk.state.kjerne), false);
  } finally { await close(); }
});
