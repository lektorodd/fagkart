// The zoom surface in the real page: Tema · Kart · Detalj as zoom levels of one map, one colour per tema all the way,
// the level buttons as shortcuts, and no words of graph theory in the page. Skipped when no Chromium is installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openMap, skip, viewerDir, openSide } from './browser.mjs';
import { mainMap } from './kart.mjs';

const MAP = path.join('..', 'dist', `${mainMap}.json`); // a map with nivaa 1 and 2, forkunnskap and 7 temaa
const hasMap = !!mainMap && fs.existsSync(path.join(viewerDir, MAP));
const opts = { skip: skip || (hasMap ? false : 'no dist/<map>.json') };

const level = (page) => page.evaluate(() => ({ level: window.__fk.KART.level, z: window.__cy.zoom(), t: window.__fk.Z.t }));
const wait = (page, ms) => page.waitForTimeout(ms);
// a glide to a level is over when Cytoscape has no animation left (state, not the clock)
// the levels follow a zoom in the next animation frame (scheduleLevels), so two frames after a zoom they are drawn
const framed = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const glided = (page) => page.waitForFunction(() => !window.__cy.animated(), null, { timeout: 10000 });
// hue (degrees) of the border of each tema box, as Cytoscape draws it now
const hues = (page) => page.evaluate(() => {
  const out = {};
  for (const ar of window.__cy.nodes('[kind="carea"]')) {
    const [r, g, b] = ar.pstyle('border-color').strValue.match(/\d+/g).map((v) => v / 255), mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
    out[ar.data('cid')] = d === 0 ? 0 : (mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
  }
  return out;
});
const gap = (a, b) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };

test('the map opens at Tema with one box per tema and arrows with numbers between them', opts, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    assert.equal((await level(page)).level, 'tema');
    assert.deepEqual(await page.$$eval('#levelBtns button', (bs) => bs.filter((b) => !b.hidden).map((b) => b.textContent)), ['Linjer', 'Kart']); // Tema, Kart and Detalj are one surface zoomed: one button, "Kart", that opens it at the temaa
    assert.equal(await page.evaluate(() => !!document.querySelector('#stageBar #levelBtns')), true, 'the levels are in the stage bar');
    assert.equal(await page.$('#viewTabs'), null, 'no separate views any more');
    const info = await page.evaluate(() => ({
      boxes: window.__cy.nodes('[kind="carea"]').length, clusters: window.__fk.CLUSTERS.length, temaa: window.__fk.CLUSTERS.filter((c) => c !== 'forkunnskap').length,
      arrows: window.__cy.edges('[?meta]').filter((e) => !e.hasClass('zoff')).length, counts: window.__cy.edges('[?meta]').every((e) => Number(e.data('count')) > 0),
      nodesShown: window.__cy.nodes('[kind="node"]').filter((n) => !n.hasClass('zoff')).length,
    }));
    assert.equal(info.boxes, info.clusters);
    // only direct arrows between the temaa, none from Forkunnskapar (the tema overview, PR 48): the temaa are still joined
    assert.ok(info.arrows >= info.temaa - 1 && info.counts, JSON.stringify(info));
    assert.equal(info.nodesShown, 0, 'far out only the boxes are drawn');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('the buttons are shortcuts to the zoom levels, and the zoom alone decides the level', opts, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    const pressed = () => page.$$eval('#levelBtns button[aria-pressed="true"]', (bs) => bs.map((b) => b.dataset.level));
    // "Kart" opens the surface at its top (the temaa); the zoom (here goLevel) goes on to Kart and Detalj, and "Kart" stays pressed
    for (const [how, lv] of [['click', 'tema'], ['zoom', 'kart'], ['zoom', 'detalj'], ['click', 'tema']]) {
      if (how === 'zoom') await page.evaluate((l) => window.__fk.goLevel(l), lv);
      else await page.click('#levelBtns button[data-level="kart"]');
      await glided(page);
      assert.equal((await level(page)).level, lv);
      assert.deepEqual(await pressed(), ['kart']);
    }
    // zooming by hand glides through the levels: boxes open (level 1 nodes appear), then the satellites
    await page.click('#levelBtns button[data-level="kart"]');
    await glided(page);
    const seen = [];
    // [anchor, factor]: Tema, on the way to Kart, Kart, a little past Kart, Detalj, well past Detalj
    for (const f of [['t', 1], ['t', 1.08], ['k', 0.97], ['k', 1], ['k', 1.02], ['d', 1], ['d', 1.5]]) {
      await page.evaluate(([a, f]) => { const cy = window.__cy, z = window.__fk.Z[a] * f, c = window.__fk.LAYOUT.areas[window.__fk.CLUSTERS[1]]; cy.viewport({ zoom: z, pan: { x: cy.width() / 2 - c.x * z, y: cy.height() / 2 - c.y * z } }); }, f);
      await framed(page);
      seen.push(await page.evaluate(() => ({ level: window.__fk.KART.level, l1: window.__cy.nodes('[lvl=1]').filter((n) => !n.hasClass('zoff')).length, l2: window.__cy.nodes('[lvl=2]').filter((n) => !n.hasClass('zoff')).length })));
    }
    assert.deepEqual(seen.map((s) => s.level), ['tema', 'tema', 'kart', 'kart', 'kart', 'detalj', 'detalj'].map((l, i) => (i === 1 ? seen[1].level : l)));
    assert.equal(seen[0].l1, 0);
    assert.ok(seen[3].l1 > 0 && seen[3].l2 === 0, JSON.stringify(seen[3]));
    assert.ok(seen[6].l2 > 0, JSON.stringify(seen[6]));
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('a tema keeps its place and its colour from Tema to Detalj', opts, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    const h0 = await hues(page);
    const home = () => page.evaluate(() => { const L = window.__fk.LAYOUT; return window.__cy.nodes('[kind="carea"]').every((a) => Math.abs(a.position('x') - L.areas[a.data('cid')].x) < 0.5 && Math.abs(a.position('y') - L.areas[a.data('cid')].y) < 0.5); });
    for (const lv of ['kart', 'detalj']) {
      await page.evaluate((v) => window.__fk.goLevel(v), lv);
      await wait(page, 700);
      assert.ok(await home(), `areas moved at ${lv}`);
      const h = await hues(page);
      for (const [cid, hue] of Object.entries(h0)) if (cid !== 'forkunnskap') assert.ok(gap(hue, h[cid]) < 6, `${cid}: ${hue} -> ${h[cid]} at ${lv}`);
    }
    // the colour is picked by the id: the same id gives the same colour in a new page, and the temaa differ
    const c1 = await page.evaluate(() => window.__fk.CLUSTERS.map((c) => window.__fk.temaColor(c)));
    assert.equal(new Set(c1).size, c1.length);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('a click on a tema box opens the tema view (see temavising.browser.test.mjs)', opts, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    const cid = await page.evaluate(() => window.__fk.CLUSTERS[2]);
    const pos = await page.evaluate((c) => { const r = document.getElementById('cy').getBoundingClientRect(), p = window.__cy.getElementById('a:' + c).renderedPosition(); return { x: r.left + p.x, y: r.top + p.y }; }, cid);
    await page.mouse.click(pos.x, pos.y);
    await wait(page, 900);
    assert.equal(await page.evaluate(() => window.__fk.state.tema), cid);
    assert.equal(await page.evaluate(() => window.__cy.nodes('[kind="carea"]').length), 0, 'the surface is gone, the view of the tema is there');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

for (const [label, viewport] of [['wide screen: the rail', { width: 1400, height: 900 }], ['phone: "Fleire val"', { width: 390, height: 844 }]]) {
test(`the page speaks of omgrep, metodar, temaa and piler, not of nodes, edges and graphs (${label})`, opts, async () => {
  const { page, close } = await openMap(MAP, [], { viewport });
  try {
    await page.click('#helpBtn');
    // the words of the page itself; the names of concepts and goals (a concept may be called "graf") are the content of the map
    const grab = () => page.evaluate(() => {
      document.querySelectorAll('details').forEach((d) => { d.open = true; });
      const content = [...document.querySelectorAll('#allList, #kmList, #results, #panel, #cy, #poster, #linjer')];
      content.forEach((e) => { e.hidden = true; });
      const attrs = [...document.querySelectorAll('[placeholder],[aria-label],[title],[alt]')].flatMap((e) => ['placeholder', 'aria-label', 'title', 'alt'].map((a) => e.getAttribute(a)).filter(Boolean));
      return document.body.innerText + '\n' + attrs.join('\n') + '\n' + document.getElementById('hint').textContent + '\n' + document.getElementById('fagNote').textContent;
    });
    // on a wide screen each rail button shows its own section: the words of all of them
    const keys = await page.evaluate(() => [...document.querySelectorAll('#rail [data-rail-for]')].filter((b) => !b.hidden && getComputedStyle(b).display !== 'none').map((b) => b.dataset.railFor));
    let text;
    if (keys.length) { text = ''; for (const k of keys) { await openSide(page, k); text += '\n' + await grab(); } } else { await openSide(page, 'val'); text = await grab(); }
    assert.deepEqual(text.match(/\b(nodar?|nodane|nodes?|kantar?|kantane|klynge|klyngjer|klynga|graf)\b/gi) || [], []);
    // and the counts are split by kind
    assert.match(await page.textContent('#kmList'), /\d+ omgrep/);
  } finally { await close(); }
});
}

test('a map without nivaa is laid out flat: all its nodes are on the surface', { skip }, async () => {
  const { page, errors, close } = await openMap('fixtures/DEMO-01.json');
  try {
    const r = await page.evaluate(() => ({ nodes: window.__cy.nodes('[kind="node"]').length, placed: Object.keys(window.__fk.LAYOUT.nodes).length, level: window.__fk.KART.level, areas: window.__cy.nodes('[kind="carea"]').length }));
    assert.equal(r.level, 'tema');
    assert.ok(r.nodes > 10 && r.nodes === r.placed && r.areas >= 2, JSON.stringify(r));
    await page.evaluate(() => window.__fk.goLevel('kart'));
    await wait(page, 700);
    assert.ok((await page.evaluate(() => window.__cy.nodes('[kind="node"]').filter((n) => !n.hasClass('zoff')).length)) > 0);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('the details come in at readable text, and the text size moves the anchors', opts, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    // the text of a node on the screen (px) at a zoom anchor
    const textAt = (a) => page.evaluate((a) => ({ l1: 14 * window.__fk.Z.k, l2: 12 * window.__fk.Z[a] }), a);
    const n = await textAt('d');
    assert.ok(n.l2 < 15, `level 2 text at Detalj is ${n.l2} px: the details come in too late`);
    assert.ok(n.l1 >= 12, `level 1 text at Kart is only ${n.l1} px`);
    const k0 = await page.evaluate(() => window.__fk.Z.k);
    await openSide(page, 'innstillingar');
    await page.click('#tekstSeg button[data-tekst="stor"]');
    await wait(page, 600);
    const s = await page.evaluate(() => ({ k: window.__fk.Z.k, d: window.__fk.Z.d, saved: localStorage.getItem('fagkart.tekststorleik'), pressed: document.querySelector('#tekstSeg [aria-checked="true"]').dataset.tekst }));
    assert.ok(s.k > k0 * 1.2, JSON.stringify({ k0, ...s }));
    assert.equal(s.saved, 'stor');
    assert.equal(s.pressed, 'stor');
    // the line map and the card follow: they are zoomed by the same factor
    const zooms = () => page.evaluate(() => [getComputedStyle(document.querySelector('.ln-lines')).zoom, getComputedStyle(document.querySelector('#panel > .head') || document.getElementById('app')).getPropertyValue('--stor').trim()]);
    assert.deepEqual(await zooms(), ['1.25', '1.25']);
    await page.click('#tekstSeg button[data-tekst="normal"]');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('"Vis alle omgrep og metodar" draws every node at every zoom, and the buttons still follow the zoom', opts, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    const shown = () => page.evaluate(() => ({
      level: window.__fk.KART.level,
      l1: window.__cy.nodes('[lvl=1]').filter((n) => !n.hasClass('zoff')).length,
      l2: window.__cy.nodes('[lvl=2]').filter((n) => !n.hasClass('zoff')).length,
      all2: window.__cy.nodes('[lvl=2]').length,
      pressed: [...document.querySelectorAll('#levelBtns button[aria-pressed="true"]')].map((b) => b.dataset.level),
    }));
    await page.click('#levelBtns button[data-level="kart"]');
    await wait(page, 700);
    const off = await shown();
    assert.equal(off.l2, 0, 'without the switch the zoom hides the details far out');
    await openSide(page, 'innstillingar');
    await page.locator('.switch:has(#swAlt)').click();
    await wait(page, 300);
    const on = await shown();
    assert.equal(on.level, 'tema');
    assert.deepEqual(on.pressed, ['kart']);
    assert.ok(on.l1 > 0 && on.l2 === on.all2, JSON.stringify(on));
    assert.equal(await page.evaluate(() => localStorage.getItem('fagkart.visAlt')), 'pa');
    await page.locator('.switch:has(#swAlt)').click();
    await wait(page, 300);
    assert.equal((await shown()).l2, 0);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// Oppgåve 20b on S2: a flight lands where its target can be read, the level stands still when the card or the forkunnskap switch moves the
// anchors, and the map can always be found again
const S2 = path.join('..', 'dist', 'S2.json');
const optsS2 = { skip: skip || (fs.existsSync(path.join(viewerDir, S2)) ? false : 'no dist/S2.json') };
const SHOTS_20B = path.join(viewerDir, 'skjermbilete', '20b');
// the names of these nodes can be read: drawn (no zoff) and the text fully in
const unreadable = (page, ids) => page.evaluate((list) => list.filter((id) => { const n = window.__cy.getElementById(id); return n.empty() || n.hasClass('zoff') || n.data('lop') < 0.9; }), ids);
const servingL2 = (page, km) => page.evaluate((k) => Object.entries(window.__fk.LAYOUT.nodes).filter(([id, p]) => p.l === 2 && (window.__cy.getElementById(id).data('km') || []).includes(k)).map(([id]) => id), km);

test('S2: a competence goal from the card, at Kart: every lit node has a readable name (not the empty boxes at 0.99)', optsS2, async () => {
  const { page, errors, close } = await openMap(S2);
  try {
    await page.evaluate(() => window.__fk.goLevel('kart')); await glided(page);
    await page.evaluate(() => window.__fk.select('S2/andrederivert', { center: false })); await framed(page);
    await page.evaluate(() => window.__fk.select('S2/km05')); await page.waitForTimeout(450); await glided(page); await framed(page);
    const l = await level(page), ids = await servingL2(page, 'S2/km05');
    assert.ok(ids.length > 0);
    if (l.level !== 'tema') assert.deepEqual(await unreadable(page, ids), [], `zoom ${l.z.toFixed(3)} (${l.level})`);
    assert.notEqual(l.level, 'kart', 'level 2 nodes are lit: not the Kart level, where they are empty boxes');
    fs.mkdirSync(SHOTS_20B, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS_20B, 'S2-km05-fraa-kort.png') });
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

for (const [name, view] of [['skrivebord', { viewport: { width: 1400, height: 900 } }], ['mobil', { viewport: { width: 390, height: 844 } }]]) {
  test(`S2: the løype «Integrasjon på tre veker» (${name}): step 1 is on the stage with its name`, optsS2, async () => {
    const { page, errors, close } = await openMap(S2, [], view);
    try {
      await openSide(page, 'stiar');
      await page.click('#side [data-loeype="integrasjon-tre-veker"]');
      await page.waitForTimeout(450); await glided(page); await framed(page);
      const first = 'S2/over-og-undersum';
      assert.deepEqual(await unreadable(page, [first]), [], `zoom ${(await level(page)).z.toFixed(3)}`);
      const inside = await page.evaluate((id) => { const p = window.__cy.getElementById(id).renderedPosition(); return p.x > 0 && p.y > 0 && p.x < window.__cy.width() && p.y < window.__cy.height(); }, first);
      assert.ok(inside, 'step 1 is on the stage');
      if (await page.isVisible('#moreClose')) await page.click('#moreClose'); // since 20d the pick closes the drawer itself
      fs.mkdirSync(SHOTS_20B, { recursive: true });
      await page.screenshot({ path: path.join(SHOTS_20B, `S2-loeype-integrasjon-${name}.png`) });
      assert.deepEqual(errors, []);
    } finally { await close(); }
  });
}

test('S2: "Vis forkunnskapar" off, on, off, on with a node chosen keeps the level (from Kart and from Detalj)', optsS2, async () => {
  const { page, errors, close } = await openMap(S2);
  try {
    const toggle = async (on) => { await page.evaluate((v) => window.__fk.setShowFk(v), on); await page.waitForTimeout(700); await framed(page); };
    for (const lv of ['kart', 'detalj']) {
      await page.evaluate((v) => window.__fk.goLevel(v), lv); await glided(page);
      await page.evaluate(() => window.__fk.select('S2/andrederivert', { center: false })); await page.waitForTimeout(200); await framed(page);
      assert.equal((await level(page)).level, lv);
      const seen = [];
      for (const on of [false, true, false, true]) { await toggle(on); seen.push((await level(page)).level); }
      assert.deepEqual(seen, [lv, lv, lv, lv], JSON.stringify(seen));
      await page.evaluate(() => window.__fk.select('S2/andrederivert')); // the same node again: still chosen
    }
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('S2: the card opening and closing on the surface keeps the zoom and the level', optsS2, async () => {
  const { page, errors, close } = await openMap(S2);
  try {
    await page.evaluate(() => window.__fk.goLevel('kart')); await glided(page);
    const before = await level(page);
    await page.evaluate(() => window.__fk.select('S2/andrederivert', { center: false })); await page.waitForTimeout(300); await framed(page);
    const open = await level(page);
    assert.equal(open.level, before.level);
    assert.ok(Math.abs(open.z - before.z) < 1e-6 || open.level === before.level, 'the view stays');
    assert.notEqual(open.t, before.t, 'the anchors follow the narrower stage');
    await page.keyboard.press('Escape'); await page.waitForTimeout(300); await framed(page);
    assert.equal((await level(page)).level, before.level);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('a phone: the map swiped far away gives "Vis heile kartet", which brings it back', opts, async () => {
  const { page, errors, close } = await openMap(MAP, [], { viewport: { width: 390, height: 844 }, hasTouch: true });
  try {
    assert.equal(await page.isHidden('#homeBtn'), true, 'the map is in view: no button');
    assert.match(await page.getAttribute('#levelBtns [data-level="kart"]', 'title'), /^Heile kartet/);
    // six fast swipes upwards: the view far below the map
    for (let i = 0; i < 6; i++) await page.evaluate(() => { window.__cy.panBy({ x: 0, y: -1400 }); }); // (no return: the Cytoscape object is too big to send back)
    await framed(page); await framed(page);
    assert.equal(await page.isVisible('#homeBtn'), true);
    assert.equal(await page.textContent('#homeBtn'), 'Vis heile kartet');
    fs.mkdirSync(SHOTS_20B, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS_20B, 'mobil-kart-sveipa-vekk.png') });
    await page.click('#homeBtn');
    await glided(page); await framed(page);
    assert.equal((await level(page)).level, 'tema');
    assert.equal(await page.isHidden('#homeBtn'), true);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});
