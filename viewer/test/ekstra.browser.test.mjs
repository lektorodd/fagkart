// nivaa2: ekstra (Geofag 1): the mark "Kjerne" / "Ekstra" in the node card, "ekstra" in the line map, the list and the surface; a map without
// the field (S2) has none of it. Skipped when no Chromium is installed or the maps are not built. Run with: node --test test/ekstra.browser.test.mjs (in viewer/)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openMap, skip, viewerDir } from './browser.mjs';

const GEO = path.join('..', 'dist', 'GEO1.json');
const S2 = path.join('..', 'dist', 'S2.json');
const has = (f) => fs.existsSync(path.join(viewerDir, f));
const opts = (f) => ({ skip: skip || (has(f) ? false : `no ${f}`) });
const idOf = (page, short) => page.evaluate((s) => window.__cy.nodes('[kind="node"]').map((n) => n.id()).find((id) => id.endsWith('/' + s)), short);

test('GEO1: the card says Kjerne for level 1 and Ekstra for level 2', opts(GEO), async () => {
  const { page, errors, close } = await openMap(GEO);
  try {
    await page.evaluate(() => window.__fk.setShowAll(true));
    for (const [short, word] of [['surge', 'Kjerne'], ['antropocen', 'Ekstra']]) {
      const id = await page.evaluate((s) => JSON.parse(document.getElementById('fagkart-data').textContent).nodar.find((n) => n.id.endsWith('/' + s)).id, short);
      await page.evaluate((i) => window.__fk.select(i, { center: false }), id);
      await page.waitForSelector('#panel .pill-niva');
      assert.equal(await page.locator('#panel .pill-niva').count(), 1);
      assert.equal(await page.locator('#panel .pill-niva').innerText(), word, short);
    }
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('GEO1: "ekstra" under the level 2 nodes, in the list and in the line map', opts(GEO), async () => {
  const { page, close } = await openMap(GEO, [], { linjer: true });
  try {
    assert.ok((await page.locator('#linjer .ln-more').count()) > 0, 'the line map has +N');
    assert.match(await page.locator('#linjer .ln-more').first().innerText(), /^\+\d+\s+ekstra$/);
    assert.match(await page.locator('#linjer .ln-more').first().getAttribute('title'), /ekstra/);
    assert.match(await page.locator('#linjer .ln-legend').innerText(), /\+N: ekstrastoff, i temaet\./);
    assert.ok((await page.locator('#allList .ek-word').count()) > 0, 'ekstra in the list');
    assert.equal(await page.locator('#allList .ek-word').first().innerText(), 'ekstra');
    const ek = await page.evaluate(() => ({ nodes: window.__cy.nodes('[?ek]').length, ghosts: window.__cy.nodes('.ghost[role="ek"]').length }));
    assert.ok(ek.nodes > 0 && ek.nodes === ek.ghosts, `ekstra nodes and their word: ${JSON.stringify(ek)}`);
  } finally { await close(); }
});

test('S2: no marks without nivaa2: ekstra', opts(S2), async () => {
  const { page, close } = await openMap(S2);
  try {
    const n = await page.evaluate(() => window.__cy.nodes('[?ek]').length + window.__cy.nodes('.ghost[role="ek"]').length);
    assert.equal(n, 0);
    const id = await page.evaluate(() => JSON.parse(document.getElementById('fagkart-data').textContent).nodar.find((x) => x.nivaa === 1).id);
    await page.evaluate((i) => window.__fk.select(i, { center: false }), id);
    await page.waitForSelector('#panel h2');
    assert.equal(await page.locator('#panel .pill-niva').count(), 0);
    assert.equal(await page.locator('#allList .ek-word').count(), 0);
  } finally { await close(); }
});
