// History and URL (20c): Back closes one step at a time, ?tema= / ?node= / ?loeype= are read at the start and written while using the map,
// and "Kopier lenkje hit" (teacher view only). Uses the demo map. Skipped when no Chromium is installed. Run with: npm test (in viewer/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { openMap, skip, openSide, closeSide, sideOpen } from './browser.mjs';

const MAP = 'fixtures/DEMO-01.json';
const SD = 'DEMO-01/standardavvik', VARIANS = 'DEMO-01/varians';
const base = (page) => page.url().split('?')[0];
const query = (page) => Object.fromEntries(new URL(page.url()).searchParams);
const settled = (page, cid) => page.waitForFunction((c) => window.__fk.state.tema === c && document.getElementById('cy').style.opacity === '' && !window.__cy.animated(), cid, { timeout: 10000 });
const goto = async (page, q) => { await page.goto(base(page) + q); await page.waitForSelector('html[data-ready="1"]'); await page.waitForTimeout(500); };
const place = (page) => page.evaluate(() => ({ tema: window.__fk.state.tema, sel: window.__fk.state.sel }));
const back = async (page) => { await page.goBack(); await page.waitForTimeout(500); };

test('Back closes the card, then the tema, and only then leaves the page', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP, [], { init: "try { localStorage.setItem('fagkart.vising', 'elev'); } catch (e) {}" });
  try {
    await page.goto(base(page) + '?vising=elev'); await page.waitForSelector('html[data-ready="1"]'); await page.waitForTimeout(400);
    const first = page.url();
    await page.evaluate(() => window.__fk.openTema('beskrivande')); await settled(page, 'beskrivande');
    assert.equal(query(page).tema, 'beskrivande');
    await page.evaluate((id) => window.__fk.select(id, { center: false }), SD);
    assert.equal(query(page).node, SD);
    assert.equal(query(page).tema, 'beskrivande');
    assert.equal(query(page).vising, 'elev', 'vising stays in the URL');
    await page.evaluate((id) => window.__fk.select(id, { center: false }), VARIANS); // another node in the same card: the same entry
    assert.equal(query(page).node, VARIANS);

    await back(page);
    assert.deepEqual(await place(page), { tema: 'beskrivande', sel: null }, 'the card is closed, the tema stays');
    assert.equal(query(page).node, undefined);
    await back(page); await settled(page, null);
    assert.deepEqual(await place(page), { tema: null, sel: null }, 'out of the tema');
    assert.equal(page.url(), first);
    await page.goForward(); await page.waitForTimeout(600);
    assert.equal((await place(page)).tema, 'beskrivande', 'Forward takes the tema back');
    await back(page);
    await back(page);
    assert.ok(!page.url().includes('vising'), 'the third Back leaves the page (to the load before the one with ?vising=)');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('Back closes "Fleire val" before anything else', { skip }, async () => {
  const { page, close } = await openMap(MAP, [], { viewport: { width: 390, height: 844 } }); // "Fleire val" is the panel of a narrow screen
  try {
    await page.evaluate((id) => window.__fk.select(id, { center: false }), SD);
    await page.click('#moreBtn');
    assert.equal(await page.getAttribute('#moreBtn', 'aria-expanded'), 'true');
    await back(page);
    assert.equal(await page.getAttribute('#moreBtn', 'aria-expanded'), 'false');
    assert.equal((await place(page)).sel, SD, 'the card stays');
    await page.click('#moreBtn'); await page.keyboard.press('Escape'); await page.waitForTimeout(300); // closed by hand: the extra entry is gone again
    await back(page);
    assert.equal((await place(page)).sel, null);
  } finally { await close(); }
});

test('the panel of the rail is a tool beside the map, not an overlay: no entry of its own, Back goes to the card', { skip }, async () => {
  const { page, close } = await openMap(MAP);
  try {
    await page.evaluate((id) => window.__fk.select(id, { center: false }), SD);
    const n = await page.evaluate(() => history.length);
    await openSide(page, 'innstillingar');
    assert.equal(await sideOpen(page), true);
    assert.equal(await page.evaluate(() => history.length), n, 'no new entry for the panel');
    await back(page);
    assert.equal((await place(page)).sel, null, 'Back closed the card');
    assert.equal(await sideOpen(page), true, 'the panel stays');
    assert.equal(await page.getAttribute('#rail [data-rail-for="innstillingar"]', 'aria-expanded'), 'true');
  } finally { await close(); }
});

test('?tema=, ?node= and ?loeype= open the place at the start; a reload keeps it', { skip }, async () => {
  const { page, close } = await openMap(MAP, [], { init: "try { localStorage.setItem('fagkart.vising', 'elev'); } catch (e) {}" });
  try {
    await goto(page, '?vising=elev&tema=beskrivande'); await settled(page, 'beskrivande');
    assert.deepEqual(await place(page), { tema: 'beskrivande', sel: null });
    await goto(page, `?vising=elev&tema=beskrivande&node=${encodeURIComponent(SD)}`); await settled(page, 'beskrivande');
    assert.deepEqual(await place(page), { tema: 'beskrivande', sel: SD });
    await page.reload(); await page.waitForSelector('html[data-ready="1"]'); await page.waitForTimeout(800);
    assert.deepEqual(await place(page), { tema: 'beskrivande', sel: SD }, 'same place after a reload');

    await goto(page, '?vising=elev&loeype=spreiing-til-sd'); await page.waitForTimeout(500);
    const r = await page.evaluate(() => ({ route: window.__fk.layers.get('stiar').loeype(), sel: window.__fk.state.sel, open: document.getElementById('app').dataset.panel }));
    assert.equal(r.route, 'spreiing-til-sd');
    assert.ok(r.sel, 'step 1 is chosen');
    assert.equal(r.open, 'open', 'the card is open');
    assert.equal(query(page).loeype, 'spreiing-til-sd');

    await goto(page, '?vising=elev&tema=finst-ikkje&node=finst-ikkje'); // unknown values do nothing, and the URL is cleaned
    assert.deepEqual(await place(page), { tema: null, sel: null });
    assert.equal(query(page).tema, undefined);
    assert.equal(query(page).node, undefined);
  } finally { await close(); }
});

test('Search for a node in another tema opens that tema, from the tema view', { skip }, async () => {
  const { page, close } = await openMap(MAP);
  try {
    await page.evaluate(() => window.__fk.openTema('forkunnskap')); await settled(page, 'forkunnskap');
    await page.evaluate((id) => window.__fk.select(id, { center: false }), 'DEMO-01/fk-gjennomsnitt');
    await page.fill('#q', 'varians'); await page.waitForTimeout(200);
    await page.keyboard.press('Enter'); await page.waitForTimeout(1200);
    const p = await place(page);
    assert.equal(p.sel, VARIANS);
    assert.equal(p.tema, 'beskrivande');
  } finally { await close(); }
});

test('"Kopier lenkje hit" only in the teacher view, and the link has ?vising=elev', { skip }, async () => {
  const { page, close } = await openMap(MAP);
  try {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    await page.evaluate(() => window.__fk.openTema('beskrivande')); await settled(page, 'beskrivande');
    await page.evaluate((id) => window.__fk.select(id, { center: false }), SD);
    await page.click('#panel [data-kopier-lenkje]');
    await page.waitForSelector('#panel [data-kopi-status]:not(:empty)');
    assert.match(await page.textContent('#panel [data-kopi-status]'), /Lenkja er kopiert|Kopier lenkja/);
    const link = await page.evaluate(() => navigator.clipboard.readText().catch(() => null));
    if (link) {
      const q = new URL(link).searchParams;
      assert.equal(q.get('vising'), 'elev');
      assert.equal(q.get('node'), SD);
      assert.equal(q.get('tema'), 'beskrivande');
    }
    await page.goto(base(page) + '?vising=elev'); await page.waitForSelector('html[data-ready="1"]');
    await page.evaluate((id) => window.__fk.select(id, { center: false }), SD);
    assert.equal(await page.$('#panel [data-kopier-lenkje]'), null, 'not in the student view');
  } finally { await close(); }
});
