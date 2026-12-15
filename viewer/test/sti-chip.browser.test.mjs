// Oppgåve 20d: the chip over the map for an active sti / løype, Escape, a løype that starts at step 1, and the clean-up of
// "Vis på kartet" and the search. Uses the demo map. Skipped when no Chromium is installed. Run with: npm test (in viewer/)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openMap, skip, viewerDir, TOUR_DONE, KART_FIRST, openSide, sideOpen } from './browser.mjs';

const MAP = 'fixtures/DEMO-01.json';
const P = 'DEMO-01/';
const SHOTS = path.join(viewerDir, 'skjermbilete', '20d');
const base = (page) => page.url().split('?')[0];
const ready = (page) => page.waitForSelector('html[data-ready="1"]').then(() => page.waitForTimeout(250));
const select = (page, id) => page.evaluate(([p, i]) => window.__fk.select(p + i, { center: false }), [P, id]);
const sel = (page) => page.evaluate(() => window.__fk.state.sel);
const faded = (page) => page.evaluate(() => window.__cy.nodes('[kind="node"].fl').map((n) => n.id()));
const dimmed = (page) => page.evaluate(() => window.__cy.nodes('[kind="node"].dim').map((n) => n.id()));
const evOn = async (p) => { if (await p.$('#evBtn:not([hidden])[aria-pressed="false"]')) { await p.click('#evBtn'); await p.waitForTimeout(150); } };
const mark = async (page, id, v) => { await evOn(page); await select(page, id); await page.click(`#panel [data-ev="${v}"]`); };
const openMore = (page, key = 'stiar') => openSide(page, key); // the rail on a wide screen, "Fleire val" on a phone
const ROUTE = 'spreiing-til-sd';
const STEPS = JSON.parse(fs.readFileSync(path.join(viewerDir, MAP), 'utf8')).loeyper.find((l) => l.id === ROUTE).nodar;
const shot = async (page, name) => { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, name) }); };

test('a løype: the chip stands over the map, Escape takes the sti away after the card, and the history is left as it was', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    assert.equal(await page.isHidden('#pathChip'), true, 'no path, no chip');
    const before = await page.evaluate(() => history.length);
    await openMore(page);
    await page.click(`#side [data-loeype="${ROUTE}"]`);
    await page.waitForTimeout(500);
    assert.equal(await sel(page), STEPS[0], 'step 1 is chosen');
    assert.equal(await sideOpen(page), true, 'the panel of the rail is a column beside the map: it stays open');
    assert.match(await page.textContent('#pathChip'), /Løype: .*steg 1 av 5/);
    await shot(page, 'desktop-loeype-kort.png');
    // the panel is no overlay: with the focus outside it, Escape closes the card first, the panel, the chip and the dimming stay
    await page.locator('#panel h2').focus();
    await page.keyboard.press('Escape');
    assert.equal(await sel(page), null);
    assert.equal(await sideOpen(page), true, 'the panel stays');
    assert.equal(await page.isVisible('#pathChip'), true);
    assert.ok((await faded(page)).length > 0);
    const box = await (await page.$('#pathChip')).boundingBox(), cyBox = await (await page.$('#cy')).boundingBox();
    assert.ok(box.y >= cyBox.y && box.y < cyBox.y + 80, 'the chip is at the top of the map');
    await shot(page, 'desktop-loeype-chip.png');
    // the buttons of the chip step on
    await page.click('#pathChip [data-sti-chip="neste"]');
    assert.equal(await sel(page), STEPS[1]);
    assert.match(await page.textContent('#pathChip'), /steg 2 av 5/);
    await page.keyboard.press('Escape'); // the card
    // Escape at once: the sti goes, the chip goes, the map is no longer dimmed
    await page.keyboard.press('Escape');
    assert.equal(await page.isHidden('#pathChip'), true);
    assert.deepEqual(await faded(page), []);
    assert.equal(await page.evaluate(() => window.__fk.layers.get('stiar').loeype()), null);
    await page.waitForFunction(() => !location.search.includes('loeype='), null, { timeout: 5000 }).catch(() => {});
    assert.ok(!(await page.evaluate(() => location.search)).includes('loeype='), 'the løype is out of the URL'); // the address of the page itself (page.url() can lag behind history changes)
    assert.ok((await page.evaluate(() => history.length)) <= before + 2, 'no pile of entries');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('a sti (the chain of a node): the chip says what it is, the cross takes it away, a click on the background does not', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    await select(page, 'standardavvik');
    await page.click('#panel .fold[data-fold="stiar-foer"] summary');
    await page.click('#panel [data-sti="vis"]');
    await page.keyboard.press('Escape'); // card
    const t = await page.textContent('#pathChip');
    assert.match(t, /Sti: det du må kunne før Standardavvik/);
    assert.equal(await page.$('#pathChip [data-sti-chip="neste"]'), null, 'a sti has no Førre / Neste');
    assert.ok((await faded(page)).length > 0);
    await page.evaluate(() => { document.dispatchEvent(new MouseEvent('click')); }); // nothing on the page takes the sti away by itself
    assert.equal(await page.isVisible('#pathChip'), true);
    await page.click('#pathChip [data-sti-chip="fjern"]');
    assert.equal(await page.isHidden('#pathChip'), true);
    assert.deepEqual(await faded(page), []);
    // the card is open: Escape closes the card, not the sti
    await select(page, 'standardavvik');
    if (!(await page.$('#panel .fold[data-fold="stiar-foer"][open]'))) await page.click('#panel .fold[data-fold="stiar-foer"] summary');
    await page.click('#panel [data-sti="vis"]');
    await page.keyboard.press('Escape');
    assert.equal(await page.isVisible('#pathChip'), true, 'the first Escape closes the card');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('phone: a løype is picked, the drawer closes, step 1 is open with "steg 1 av 5", outside the løype the card says where Neste leads', { skip }, async () => {
  const first = await openMap(MAP);
  let ctx;
  try {
    ctx = await first.page.context().browser().newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await ctx.addInitScript(TOUR_DONE + KART_FIRST);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(base(first.page));
    await ready(page);
    await openSide(page, 'stiar', { tap: true });
    await page.tap(`#side [data-loeype="${ROUTE}"]`);
    await page.waitForTimeout(700);
    assert.equal(await page.getAttribute('#moreBtn', 'aria-expanded'), 'false');
    assert.equal(await page.getAttribute('#app', 'data-more'), 'closed');
    assert.equal(await sel(page), STEPS[0]);
    assert.match(await page.textContent('#panel [data-sti-bar]'), /steg 1 av 5/);
    assert.ok((await (await page.$('#pathChip [data-sti-chip="fjern"]')).boundingBox()).height >= 44, 'a finger fits');
    await shot(page, 'mobil-loeype-steg1.png');
    // a node that is not a step
    await select(page, 'rekne-sd');
    await page.waitForTimeout(300);
    assert.match(await page.textContent('#panel [data-sti-outside]'), /Du er utanfor løypa\. Neste tek deg til steg 2\./);
    // the chip stays clear of the card and of the top of the map; close the card to see it on the map
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await shot(page, 'mobil-loeype-chip.png');
    await page.tap('#pathChip [data-sti-chip="fjern"]');
    assert.equal(await page.isHidden('#pathChip'), true);
    assert.deepEqual(errors, []);
  } finally { if (ctx) await ctx.close(); await first.close(); }
});

test('the chip in the tema view stays under the tema bar', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    await page.evaluate(() => window.__fk.openTema('beskrivande'));
    await page.waitForTimeout(1200);
    await openMore(page);
    await page.click(`#side [data-loeype="${ROUTE}"]`);
    await page.waitForTimeout(800);
    if (await sel(page)) await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    await shot(page, 'desktop-tema-chip.png');
    const bar = await (await page.$('#temaBar')).boundingBox(), chip = await (await page.$('#pathChip')).boundingBox();
    assert.ok(chip.y >= bar.y + bar.height - 1, 'under the tema bar');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('"Kva kan eg?" off takes "Vis på kartet" of "Neste steg" with it: nothing stays faded', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    await page.goto(base(page) + '?vising=elev'); await ready(page);
    await mark(page, 'avvik', 'heilt');
    await openMore(page, 'nestesteg');
    await page.click('#side [data-layer="nestesteg"] [data-ns-show]', { force: true }).catch(() => {});
    await page.evaluate(() => { const i = document.querySelector('[data-ns-show]'); if (!i.checked) i.click(); });
    await page.waitForTimeout(200);
    assert.ok((await faded(page)).length > 0, 'the switch fades the rest');
    await page.keyboard.press('Escape');
    await page.click('#evBtn'); // off
    await page.waitForTimeout(200);
    assert.equal(await page.getAttribute('#evBtn', 'aria-pressed'), 'false');
    assert.deepEqual(await faded(page), []);
    assert.equal(await page.evaluate(() => document.querySelector('[data-ns-show]').checked), false);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('the search is cleared when a node of the map is chosen, and Escape in an empty field goes on to the choice', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    await page.fill('#q', 'varians');
    assert.ok((await dimmed(page)).length > 0, 'the search dims what does not match');
    await page.evaluate(() => document.activeElement.blur());
    await select(page, 'histogram');
    assert.equal(await page.evaluate(() => window.__fk.state.q), '');
    assert.equal(await page.inputValue('#q'), '');
    const d = (await dimmed(page)).sort();
    await page.goto(base(page)); await ready(page);
    await select(page, 'histogram');
    assert.deepEqual(d, (await dimmed(page)).sort(), 'the same dimming as without the old search');
    // Escape in a field with text clears the text only; in an empty field it clears the choice
    await page.focus('#q');
    await page.keyboard.type('xx');
    await page.keyboard.press('Escape');
    assert.equal(await sel(page), P + 'histogram');
    assert.equal(await page.inputValue('#q'), '');
    await page.keyboard.press('Escape');
    assert.equal(await sel(page), null);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('"Neste steg": suggestions from the open tema come first, the counts agree, and "Neste forslag" in the card goes on', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    await page.goto(base(page) + '?vising=elev'); await ready(page);
    for (const id of ['avvik', 'spreiing', 'histogram', 'kvadrert-avvik', 'varians', 'standardavvik']) await mark(page, id, 'heilt');
    const names = (p) => p.$$eval('#side [data-layer="nestesteg"] [data-ns-list="ready"] li button', (b) => b.map((x) => x.textContent.trim()));
    await openMore(page);
    const flat = await names(page);
    const n = flat.length;
    assert.ok(n >= 3, 'suggestions from both temaa');
    assert.match(await page.textContent('#side [data-layer="nestesteg"] .ns-block h3'), new RegExp(`\\(${n}\\)`));
    await page.evaluate(() => { document.getElementById('moreClose').click(); });
    await page.evaluate(() => window.__fk.openTema('fordeling'));
    await page.waitForTimeout(1200);
    await openMore(page);
    const inTema = await names(page);
    assert.match(inTema[0], /Normalfordeling/i, 'the open tema first');
    assert.deepEqual([...inTema].sort(), [...flat].sort(), 'the same suggestions, only the order differs');
    assert.match(await page.textContent('#side [data-layer="nestesteg"] .ns-block h3'), new RegExp(`\\(${n}\\)`), 'the same number in the heading');
    // the card: "Neste forslag" goes to the next one without opening "Fleire val"
    await page.keyboard.press('Escape');
    await select(page, 'normalfordeling');
    const cur = await sel(page);
    await page.click('#panel [data-ns-next]');
    await page.waitForTimeout(300);
    assert.notEqual(await sel(page), cur);
    assert.equal(await page.getAttribute('#moreBtn', 'aria-expanded'), 'false');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('the hint of "Neste steg" does not ask for "Kva kan eg?" when it is on', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    await page.goto(base(page) + '?vising=elev'); await ready(page);
    await openMore(page, 'nestesteg');
    const intro = () => page.textContent('#side [data-layer="nestesteg"] .ns-sec > p.note');
    await evOn(page);
    assert.doesNotMatch(await intro(), /Slå på/);
    await page.click('#evBtn');
    await page.waitForTimeout(150);
    assert.match(await intro(), /Slå på «Kva kan eg\?»/);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});
