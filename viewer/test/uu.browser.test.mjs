// Universal design (task 20g): short messages instead of a live card, focus that follows the action, a symbol per level of "Kva kan eg?",
// motion that can be switched off, the contrast of the switch, the search as a combobox and the sheet as a dialog. Uses the demo map.
// Skipped when no Chromium is installed. Run with: npm test (in viewer/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { openMap, skip, openSide, sideOpen } from './browser.mjs';

const MAP = 'fixtures/DEMO-01.json';
const VARIANS = 'DEMO-01/varians';
const lum = (rgb) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]); };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const rgbOf = (s) => s.match(/[\d.]+/g).slice(0, 3).map(Number);

test('the card is not a live region; #srStatus says "… opna" and "Valet fjerna"', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    assert.equal(await page.getAttribute('#panel', 'aria-live'), null);
    assert.equal(await page.getAttribute('#srStatus', 'role'), 'status');
    await page.fill('#q', 'varians');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    assert.match(await page.textContent('#srStatus'), /opna$/);
    assert.equal(await page.evaluate(() => document.activeElement.tagName + ':' + document.activeElement.closest('#panel')?.id), 'H2:panel', 'the focus is on the heading of the card');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => !!document.activeElement.closest('#panel')), true, 'Tab goes on in the card, not back to the top bar');
    await page.evaluate(() => document.querySelector('#panel h2').focus());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    assert.equal(await page.textContent('#srStatus'), 'Valet fjerna');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'q', 'Escape gives the focus back to the search');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('a tap on the map keeps the focus where it is; the map and the skip link have names', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    assert.equal(await page.getAttribute('#cy', 'role'), 'img');
    assert.match(await page.getAttribute('#cy', 'aria-label'), /Fleire val/);
    assert.equal(await page.getAttribute('#moreBtn', 'aria-haspopup'), null);
    assert.equal(await page.evaluate(() => document.body.querySelector('a, button, input').id), 'skipLink', 'the skip link is first');
    await page.evaluate((id) => window.__fk.select(id, { center: false }), VARIANS);
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true);
    assert.match(await page.textContent('#srStatus'), /opna$/);
    await page.focus('#skipLink');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'allQ');
    assert.equal(await sideOpen(page), true, 'the skip link opens the list of everything (the rail button on a wide screen)');
    assert.equal(await page.getAttribute('#rail [data-rail-for="allSec"]', 'aria-expanded'), 'true');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('the search is a combobox that follows the arrows with aria-activedescendant', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    assert.equal(await page.getAttribute('#q', 'role'), 'combobox');
    assert.equal(await page.getAttribute('#q', 'aria-autocomplete'), 'list');
    await page.fill('#q', 'v');
    assert.match(await page.textContent('#resCount'), /^\d+ treff$/);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    const id = await page.getAttribute('#q', 'aria-activedescendant');
    assert.equal(id, 'res-1');
    assert.equal(await page.getAttribute('#' + id, 'aria-selected'), 'true');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('the levels of "Kva kan eg?" have a symbol on the node, and the legend shows the four states', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP, [], { viewport: { width: 1400, height: 900 } });
  try {
    await page.goto(page.url().split('?')[0] + '?vising=elev');
    await page.waitForSelector('html[data-ready="1"]');
    await page.waitForTimeout(250);
    if (await page.$('#evBtn[aria-pressed="false"]')) await page.click('#evBtn');
    assert.equal(await page.textContent('#srStatus'), 'Kva kan eg? er på');
    await page.evaluate((id) => window.__fk.select(id, { center: false }), VARIANS);
    await page.click('#panel [data-ev="heilt"]');
    await page.waitForTimeout(200);
    assert.match(await page.textContent('#srStatus'), /^Markert: Godt$/);
    const labels = await page.evaluate(() => window.__cy.nodes('.ghost[role^="pill-"]').map((n) => n.data('label')));
    assert.ok(labels.includes('✓'), JSON.stringify(labels));
    await page.click('#panel [data-ev="delvis"]');
    await page.waitForTimeout(200);
    assert.ok((await page.evaluate(() => window.__cy.nodes('.ghost[role^="pill-"]').map((n) => n.data('label')))).includes('~'));
    await page.click('#panel [data-ev="ikkje"]');
    await page.waitForTimeout(200);
    assert.ok((await page.evaluate(() => window.__cy.nodes('.ghost[role^="pill-"]').map((n) => n.data('label')))).includes('○'));
    await page.click('#helpBtn');
    assert.equal(await page.$$eval('#legend .legev', (e) => e.length), 4);
    // the border of "godt" is 3:1 or more against the surface
    const c = await page.evaluate(() => { const s = getComputedStyle(document.documentElement); return [s.getPropertyValue('--lo-green').trim(), s.getPropertyValue('--lo-surface').trim()]; });
    const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    assert.ok(ratio(hex(c[0]), hex(c[1])) >= 3);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('prefers-reduced-motion: the level buttons, + and − change the zoom at once', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP, [], { reducedMotion: 'reduce' });
  try {
    const zoom = () => page.evaluate(() => window.__cy.zoom());
    await page.evaluate(() => { window.__steps = 0; window.__cy.on('zoom', () => { window.__steps++; }); });
    const z0 = await zoom();
    await page.click('#zIn');
    await page.waitForTimeout(80);
    const z1 = await zoom();
    assert.ok(z1 > z0, 'the zoom changed');
    assert.equal(await page.evaluate(() => window.__steps), 1, 'in one step, no steps between');
    await page.click('#zOut');
    await page.waitForTimeout(80);
    assert.ok(await zoom() < z1);
    assert.equal(await page.evaluate(() => window.__steps), 2);
    const animated = await page.evaluate(() => { let max = 0; const cy = window.__cy, a = cy.animate.bind(cy); cy.animate = (p, o) => { max = Math.max(max, (o && o.duration) || 0); return a(p, o); }; window.__maxDur = () => max; });
    void animated;
    await page.evaluate(() => window.__fk.goLevel('detalj'));
    await page.waitForTimeout(100);
    await page.click('#levelBtns [data-level="tema"]');
    await page.waitForTimeout(100);
    await page.fill('#q', 'varians');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => window.__maxDur()), 0, 'no animation with a duration over 0 ms');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('the track of the switch is 3:1 against the surface, and the search has the focus ring', { skip }, async () => {
  for (const scheme of ['light', 'dark']) {
    const { page, errors, close } = await openMap(MAP, [], { colorScheme: scheme });
    try {
      await openSide(page, 'innstillingar');
      const r = await page.evaluate(() => {
        const tr = document.querySelector('#swAlt + .tr'), cs = getComputedStyle(tr), bg = getComputedStyle(document.querySelector('#side')).backgroundColor;
        return { edge: cs.borderTopColor, bg, w: cs.borderTopWidth };
      });
      assert.ok(ratio(rgbOf(r.edge), rgbOf(r.bg)) >= 3, `${scheme}: ${r.edge} on ${r.bg}`);
      await page.focus('#q');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      assert.notEqual(await page.evaluate(() => getComputedStyle(document.querySelector('#q')).outlineStyle), 'none');
      assert.deepEqual(errors, []);
    } finally { await close(); }
  }
});

test('on a phone: the sheet is a dialog with the focus kept inside, and the touch targets are 44 px', { skip }, async () => {
  const { page, errors, close } = await openMap(MAP, [], { viewport: { width: 390, height: 800 } });
  try {
    await page.click('#moreBtn');
    assert.equal(await page.getAttribute('#side', 'role'), 'dialog');
    assert.equal(await page.getAttribute('#side', 'aria-modal'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'moreClose');
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => !!document.activeElement.closest('#side')), true, `Tab ${i} stays in the sheet`);
    }
    await page.keyboard.press('Escape');
    assert.equal(await page.getAttribute('#side', 'role'), null);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'moreBtn');
    const small = await page.evaluate(() => [...document.querySelectorAll('.top button, .top input, .zoom .btn, #helpBtn, #levelBtns button')]
      .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 43.5; }).map((e) => (e.id || e.className) + ':' + Math.round(e.getBoundingClientRect().height)));
    assert.deepEqual(small, []);
    await page.evaluate((id) => window.__fk.select(id, { center: false }), VARIANS);
    const small2 = await page.evaluate(() => [...document.querySelectorAll('#panel button, #panel summary')]
      .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 43.5; }).map((e) => (e.className || e.tagName) + ':' + Math.round(e.getBoundingClientRect().height)));
    assert.deepEqual(small2, []);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('ariaSnapshot of the top bar, the rail and the card (wide screen)', { skip }, async () => {
  const { page, close } = await openMap(MAP);
  try {
    await page.evaluate((id) => window.__fk.select(id, { center: true }), VARIANS);
    const top = await page.locator('header.top').first().ariaSnapshot();
    assert.match(top, /combobox "Søk i omgrep og metodar"/);
    assert.doesNotMatch(top, /haspopup/);
    const rail = await page.locator('#rail').ariaSnapshot();
    assert.match(rail, /button "Vising"/);
    assert.match(rail, /button "Filter"/);
    const card = await page.locator('#panel').ariaSnapshot();
    assert.match(card, /heading ".+" \[level=2\]/);
    assert.match(card, /button "Lukk"/);
  } finally { await close(); }
});

test('ariaSnapshot of the top bar and the card (phone)', { skip }, async () => {
  const { page, close } = await openMap(MAP, [], { viewport: { width: 390, height: 844 } });
  try {
    await page.evaluate((id) => window.__fk.select(id, { center: true }), VARIANS);
    const top = await page.locator('header.top').first().ariaSnapshot();
    assert.match(top, /combobox "Søk i omgrep og metodar"/);
    assert.match(top, /button "Fleire val"/);
    assert.doesNotMatch(top, /haspopup/);
    const card = await page.locator('#panel').ariaSnapshot();
    assert.match(card, /heading ".+" \[level=2\]/);
    assert.match(card, /button "Lukk"/);
  } finally { await close(); }
});
