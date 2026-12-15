// Task 20f, the teacher's experience: "Markering" on the rail (wide) or in the top bar (narrow) starts "Ny markering" (Årsplan), the answer to "Lag" sits under the
// buttons, the words about saving, the coverage table with the words of the goals (a row opens the goal), no keys on a touch screen, the help box
// for the teacher, and one press outside "Fleire val" only closes it. The walk-through itself is in gjennomgang.browser.test.mjs.
// Screenshots go to skjermbilete/20f. Skipped when no Chromium is installed. Run with: npm test (in viewer/)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openMap, skip, viewerDir, TOUR_DONE, pickMode, modeShown, openSide } from './browser.mjs';

const MAP = 'fixtures/DEMO-01.json';
const OUT = path.join(viewerDir, 'skjermbilete', '20f');
const D = (id) => `DEMO-01/${id}`;
const shot = (page, name) => { fs.mkdirSync(OUT, { recursive: true }); return page.screenshot({ path: path.join(OUT, name) }); };
const ready = (page) => page.waitForSelector('html[data-ready="1"]').then(() => page.waitForTimeout(250));
const inView = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.bottom <= innerHeight; }, sel);
const below = (page, a, b) => page.evaluate(([x, y]) => document.querySelector(x).getBoundingClientRect().top >= document.querySelector(y).getBoundingClientRect().bottom - 1, [a, b]);
// wide screen: the button "Markering" on the rail; narrow screen (phone, iPad) and host mode: the same button in the top bar
const MK = '#rail [data-rail-for="markering"]';
const lag = async (page) => { await page.click(MK); if (await page.isHidden('#side [data-mk-ny]')) await page.click('#side [data-mk-act="ny"]'); await page.click('#side [data-mk-act="lag"]'); await page.waitForTimeout(150); };

// a second browser context: a phone or an iPad with touch (pointer: coarse)
async function touchPage(first, viewport) {
  const ctx = await first.page.context().browser().newContext({ viewport, hasTouch: true, isMobile: true });
  await ctx.addInitScript(TOUR_DONE);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(first.page.url().split('?')[0]);
  await ready(page);
  return { ctx, page, errors };
}

test('"Markering" on the rail, then "Ny markering": Årsplan Årsplan, "Lag", and the answer is in view under the buttons', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    assert.equal((await page.textContent(MK)).trim(), 'Markering');
    assert.equal(await page.isHidden('[data-layer-btn="markering"]'), true, 'the top bar button is for host mode: a phone has «Meny»');
    await page.click(MK);
    assert.equal(await page.isVisible('#side [data-mk-act="opne"]'), true, 'the rail opens the section as it is: "Ny markering" and "Hent frå fil"');
    await page.click('#side [data-mk-act="ny"]');
    assert.equal(await page.isVisible('#side [data-mk-ny]'), true);
    assert.equal(await page.getAttribute('#side [data-mk-skala="aarsplan"]', 'aria-checked'), 'true', 'Årsplan is chosen');
    assert.match(await page.textContent('#side [data-layer="markering"]'), /Planlagt, Undervist, Vurdert/);
    await shot(page, 'pc-ny-markering.png');
    await page.click('#side [data-mk-act="lag"]');
    await page.waitForTimeout(150);
    const msg = await page.textContent('#side .mk-sec .ev-msg');
    assert.equal(msg.includes('Trykk på eit omgrep i kartet og vel Planlagt, Undervist eller Vurdert.'), true, msg);
    assert.equal(await inView(page, '#side .mk-sec .ev-msg'), true, 'visible without scrolling');
    assert.equal(await below(page, '#side .mk-sec .ev-msg', '#side [data-mk-act="lagre"]'), true, 'right under the buttons');
    assert.match(await page.textContent('#side .mk-file'), /^Hugsa i nettlesaren, ikkje lagra som fil enno/);
    assert.deepEqual((await page.$$eval('#side .mk-open > .mk-actions button', (b) => b.map((x) => x.textContent))), ['Lagre kopi (fil)', 'Lagre som', 'Hent frå fil', 'Ny', 'Slutt å markere']);
    await shot(page, 'pc-etter-lag.png');
    // a second press on the button closes the panel and does not start a new one; with a marking it just opens the section
    await page.click(MK);
    assert.equal(await page.isHidden('#side'), true);
    await page.click(MK);
    assert.equal(await page.isHidden('#side [data-mk-ny]'), true);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('saving: the status line says when, and the file is in Nedlastingar', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP, [], { init: 'delete window.showSaveFilePicker; delete window.showOpenFilePicker; window.showSaveFilePicker = undefined; window.showOpenFilePicker = undefined;' });
  try {
    await lag(page);
    await page.fill('#side [data-mk-notat], #side [data-mk-nytt-namn]', '').catch(() => {});
    await page.evaluate((id) => window.__fk.select(id, { center: false }), D('varians'));
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    await page.keyboard.press('1');
    // the panel beside the map is a tool and stays open while a node is chosen and marked
    if (await page.isHidden('#side')) await page.click(MK);
    assert.match(await page.textContent('#side .mk-file'), /ikkje lagra som fil enno$/);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#side [data-mk-act="lagre"]')]);
    assert.equal(dl.suggestedFilename(), 'markering-DEMO-01-arsplan.json');
    assert.match(await page.textContent('#side .mk-sec .ev-msg'), /Fila markering-DEMO-01-arsplan\.json ligg i Nedlastingar\./);
    assert.match(await page.textContent('#side .mk-file'), /^Hugsa i nettlesaren, sist lagra som fil: i dag \d\d\.\d\d$/);
    await page.reload();
    await ready(page);
    await page.click(MK);
    assert.match(await page.textContent('#side .mk-file'), /sist lagra som fil: i dag \d\d\.\d\d/, 'also after a reload');
    // "Slutt å markere" always asks
    await page.click('#side [data-mk-act="lukk"]');
    assert.equal(await page.isVisible('#side [data-mk-act="ja"]'), true);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('the coverage table shows the first words of each goal, and a row opens the goal card', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    await lag(page);
    const first = await page.textContent('#side [data-mk-dekning] tr[data-km] th');
    assert.match(first, /^km01 \S+ \S+/, first);
    assert.ok(first.split(/\s+/).length <= 9, 'at most about 7 words after the code');
    assert.equal(await page.textContent('#side [data-mk-sub-dekning] summary'), 'Oversikt per kompetansemål');
    await page.click(`#side [data-mk-km-open="${D('km01')}"]`);
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => window.__fk.state.km), D('km01'), 'the goal is chosen');
    assert.match(await page.textContent('#panel'), /km01/);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('the help box for the teacher: three lines, "Kopier elevlenkje", "Hjelp" on the button; not in the student view', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    assert.equal(await page.getAttribute('#helpBtn', 'aria-label'), 'Hjelp');
    assert.equal(await page.getAttribute('#helpBtn', 'title'), 'Hjelp');
    await page.click('#helpBtn');
    assert.equal((await page.$$('#helpLaerar li')).length, 3);
    assert.match(await page.textContent('#helpLaerar'), /Ctrl\+P/);
    assert.equal(await page.evaluate(() => document.getElementById('nyttBox').open), false, '"Kva er nytt" is closed');
    assert.equal(await page.isVisible('#helpElevLenkje button'), true);
    await shot(page, 'pc-hjelp.png');
    await page.click('#helpElevLenkje button');
    await page.waitForTimeout(200);
    const t = await page.textContent('#helpElevLenkje .kopi');
    assert.match(t, /Kopier elevlenkje/);
    assert.match(t, /Lenkja er kopiert|Kopier lenkja i feltet/);
    await page.click('#helpClose');
    await pickMode(page, 'elev');
    await page.click('#helpBtn');
    assert.equal(await page.isHidden('#helpLaerar'), true, 'not for students');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('"Kvit = ikkje markert enno" in the legend while the marking is on', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    await page.click('#helpBtn');
    assert.equal(await page.$('#legend [data-mk-leg]'), null);
    await page.click('#helpClose');
    await lag(page);
    await page.click('#helpBtn');
    assert.match(await page.textContent('#legend [data-mk-leg]'), /Kvit = ikkje markert enno/);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('host mode: one press on the map with "Fleire val" open only closes it', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    // only the drop-down of host mode closes on a press outside; the panel beside the map on a wide screen stays (it is a tool)
    await page.goto(page.url().split('?')[0] + '?vising=faglogg');
    await ready(page);
    await page.click('#moreBtn');
    assert.equal(await page.isVisible('#side'), true);
    // a press on a node of the map
    await page.evaluate(() => { window.__fk.goLevel('detalj'); });
    await page.waitForTimeout(600);
    const spot = await page.evaluate(() => {
      const n = window.__cy.getElementById('DEMO-01/varians');
      const r = document.getElementById('cy').getBoundingClientRect(), p = n.renderedPosition();
      return { x: r.left + p.x, y: r.top + p.y };
    });
    assert.ok(spot);
    await page.mouse.click(spot.x, spot.y);
    await page.waitForTimeout(300);
    assert.equal(await page.isHidden('#side'), true, 'the panel closed');
    assert.equal(await page.evaluate(() => window.__fk.state.sel), null, 'and nothing was chosen under the pointer');
    assert.equal(await page.evaluate(() => window.__fk.state.tema), null, 'and no tema opened');
    await page.mouse.click(spot.x, spot.y);
    await page.waitForTimeout(300);
    assert.ok(await page.evaluate(() => !!(window.__fk.state.sel || window.__fk.state.tema)), 'the next press works as before');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('touch (iPad 820×1180): no key numbers or key tips in the marking; 44 px buttons', { skip }, async () => {
  const first = await openMap(MAP);
  let t = null;
  try {
    t = await touchPage(first, { width: 820, height: 1180 });
    const { page } = t;
    assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true);
    await openSide(page, 'markering', { tap: true });
    await page.tap('#side [data-mk-act="lag"]');
    await page.waitForTimeout(200);
    assert.equal(await page.isHidden('#side [data-mk-sub-tastar]'), true, '"Hurtigtastar" is gone');
    assert.equal(await page.$('#side .mk-legend kbd'), null, 'no numbers in the legend');
    await page.evaluate((id) => window.__fk.select(id, { center: false }), D('varians'));
    await page.waitForTimeout(200);
    assert.equal(await page.isVisible('#panel .mk-key'), false, 'no numbers on the buttons of the card');
    assert.equal(await page.getAttribute('#panel .mk-btn', 'title'), null);
    const small = await page.$$eval('#side .mk-open .btn, #side .mk-btn', (bs) => bs.filter((b) => b.offsetParent && b.getBoundingClientRect().height < 43.5).map((b) => b.textContent));
    assert.deepEqual(small, [], 'every button is at least 44 px');
    await page.evaluate(() => { document.querySelector('#panel .close').click(); });
    await openSide(page, 'markering', { tap: true });
    await page.waitForTimeout(300);
    await shot(page, 'ipad-markering.png');
    assert.deepEqual(t.errors, []);
  } finally { if (t) await t.ctx.close(); await first.close(); }
});

test('screenshots: the walk-through, the marking after "Lag", the coverage table, the help box (PC 1366×768 and iPad 820×1180)', { skip }, async () => {
  const first = await openMap(MAP, [], { gjennomgang: true, viewport: { width: 1366, height: 768 } });
  let t = null;
  try {
    const { page } = first;
    await page.waitForSelector('.fktour');
    await page.waitForTimeout(500);
    await shot(page, 'pc-gjennomgang-1.png');
    await page.click('[data-t="next"]');
    await page.waitForTimeout(500);
    await shot(page, 'pc-gjennomgang-2.png');
    await page.click('[data-t="skip"]');
    await lag(page);
    await page.evaluate(() => { document.querySelector('#side [data-mk-sub-dekning]').open = true; document.querySelector('#side [data-mk-sub-dekning]').scrollIntoView(); });
    await page.waitForTimeout(200);
    await shot(page, 'pc-dekning.png');
    t = await touchPage(first, { width: 820, height: 1180 });
    const p = t.page;
    await openSide(p, 'markering', { tap: true });
    await p.tap('#side [data-mk-act="lag"]');
    await p.waitForTimeout(300);
    await shot(p, 'ipad-etter-lag.png');
    await p.evaluate(() => { const d = document.querySelector('#side [data-mk-sub-dekning]'); d.open = true; d.scrollIntoView(); });
    await p.waitForTimeout(200);
    await shot(p, 'ipad-dekning.png');
    await p.keyboard.press('Escape');
    await p.tap('#helpBtn');
    await p.waitForTimeout(200);
    await shot(p, 'ipad-hjelp.png');
    await first.page.keyboard.press('Escape');
    await first.page.click('#helpBtn');
    await first.page.waitForTimeout(200);
    await shot(first.page, 'pc-hjelp-merking.png');
  } finally { if (t) await t.ctx.close(); await first.close(); }
});
