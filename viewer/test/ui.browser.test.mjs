// The page as a person meets it: only the top bar and the map at the start, everything else behind "Fleire val", the card with closed
// sections, and no arrow through a box. Skipped when no Chromium is installed. Run with: npm test (in viewer/)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openMap, skip, viewerDir, openSide, closeSide, sideOpen, railShown, pickMode, modeShown } from './browser.mjs';
import { mainMap, realMaps } from './kart.mjs';

const MAP = path.join('..', 'dist', `${mainMap}.json`);
const hasMap = !!mainMap && fs.existsSync(path.join(viewerDir, MAP));
const opts = { skip: skip || (hasMap ? false : 'no dist/<map>.json') };
const FAG = hasMap ? JSON.parse(fs.readFileSync(path.join(viewerDir, MAP), 'utf8')).forkunnskapsfag : []; // the subjects (or roads, 1P-S1) the students come from: the buttons of "Fleire val"
const PHONE = { viewport: { width: 390, height: 844 } }; // "Fleire val" and the cog are for a narrow screen; the wide screen has the tool rail
const wait = (page, ms) => page.waitForTimeout(ms);
const visible = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); return getComputedStyle(e).display !== 'none' && !e.hidden && r.width > 0 && r.height > 0; }, sel);
// one node with a misconception, so the card has a closed section to open
const pickNode = (page) => page.evaluate(() => {
  const d = JSON.parse(document.getElementById('fagkart-data').textContent);
  return d.nodar.find((n) => !n.forkunnskap && n.type !== 'kompetansemaal' && n.misoppfatning && n.tekst_laerar && n.tekst_elev).id;
});

const topKids = (page) => page.evaluate(() => [...document.querySelector('.top').children].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map((e) => e.id || e.className.split(' ')[0]));

test('at the start only the top bar, the stage bar, the rail and the map are there (wide screen)', opts, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    assert.deepEqual(await topKids(page), ['brand', 'search'], 'Lærar | Elev is under Vising');
    assert.equal(await visible(page, '#stageBar'), true);
    assert.equal(await visible(page, '#levelBtns'), true, 'the levels are in the stage bar');
    assert.equal(await page.evaluate(() => !!document.querySelector('.top #levelBtns')), false, 'and not in the top bar');
    assert.equal(await railShown(page), true);
    for (const sel of ['#side', '#panel', '#helpBox', '#focusChip', '#backdrop', '#moreBtn', '#setBtn']) assert.equal(await visible(page, sel), false, sel + ' is closed');
    assert.equal(await visible(page, '#cy'), true);
    assert.equal(await page.locator('#rail [aria-expanded="true"]').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('at the start only the top bar and the map are there (phone)', opts, async () => {
  const { page, errors, close } = await openMap(MAP, [], PHONE);
  try {
    const kids = await topKids(page);
    assert.deepEqual(kids, ['brand', 'malBtn', 'sokBtn', 'moreBtn'], 'one row: the title, "Mål", the search icon and "Meny"');
    assert.equal(await page.textContent('#moreBtn'), 'Meny');
    assert.equal(await railShown(page), false, 'no rail on a phone');
    for (const sel of ['#side', '#panel', '#helpBox', '#focusChip', '#backdrop']) assert.equal(await visible(page, sel), false, sel + ' is closed');
    assert.equal(await visible(page, '#cy'), true);
    assert.equal(await page.getAttribute('#moreBtn', 'aria-expanded'), 'false');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('"Meny" holds everything that was in the side panel, and closes again (phone)', opts, async () => {
  const { page, errors, close } = await openMap(MAP, [], PHONE);
  try {
    await page.click('#moreBtn');
    assert.equal(await visible(page, '#side'), true);
    assert.equal(await page.getAttribute('#moreBtn', 'aria-expanded'), 'true');
    const has = (sel) => page.$(`#side ${sel}`).then(Boolean);
    for (const sel of [...FAG.map((f) => `#fagSeg button[data-fag="${f}"]`), '#modeSeg', '#swFk', '#swImpl', '#chKlynge .chip', '#chType .chip', '#chKjerne .chip', '#kmList .kmitem', '#allList button', '#printBtn', '#allQ']) assert.ok(await has(sel), sel);
    // no explanation text under the switches
    assert.equal(await page.$$eval('#side .switch small', (e) => e.length), 0);
    assert.equal(await visible(page, '#fagNote'), false);
    // a menu: the sections are closed; "Vising" opens in place
    assert.equal(await page.evaluate(() => document.getElementById('visningSec').open), false);
    await page.click('#visningSec > summary');
    assert.equal(await visible(page, '#fagSeg'), true);
    assert.equal(await visible(page, '#modeSeg'), true, 'Lærar | Elev is in "Vising"');
    assert.equal(await visible(page, '#printBtn'), false, 'the poster is for a wide screen (CSS hides it on a phone; the rail test checks it)');
    await page.keyboard.press('Escape');
    assert.equal(await visible(page, '#side'), false);
    // a click on the map closes it as well
    await page.click('#moreBtn');
    await page.mouse.click(300, 120); // above the sheet (at most 78 % of the height)
    await wait(page, 150);
    assert.equal(await visible(page, '#side'), false);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('the rail: one button per tool, "Finn" for the finders and "Vising"; each opens beside the map and closes again (wide screen)', opts, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    const keys = await page.evaluate(() => [...document.querySelectorAll('#rail [data-rail-for]')].filter((b) => !b.hidden).map((b) => b.dataset.railFor));
    for (const k of ['finn', 'innstillingar']) assert.ok(keys.includes(k), `${k} has a button: ${keys}`);
    for (const k of ['filterSec', 'kmSec', 'allSec']) assert.ok(!keys.includes(k), `${k} is in "Finn": ${keys}`);
    assert.equal(keys.at(-1), 'innstillingar', '"Vising" is last');
    const has = (sel) => page.$(`#side ${sel}`).then(Boolean);
    const cases = [
      ['finn', ['#chKlynge .chip', '#chType .chip', '#chKjerne .chip', '#allList button', '#allQ'], ['#fagSeg', '#tekstSeg', '#kmList']],
      ['innstillingar', [...FAG.map((f) => `#fagSeg button[data-fag="${f}"]`), '#modeSeg', '#swFk', '#swImpl', '#printBtn'], ['#allQ', '#kmList']],
    ];
    for (const [key, shown, hidden] of cases) {
      if ((await page.getAttribute(`#rail [data-rail-for="${key}"]`, 'aria-expanded')) !== 'true') await page.click(`#rail [data-rail-for="${key}"]`);
      await page.evaluate(() => { document.querySelectorAll('#side details').forEach((d) => { d.open = true; }); });
      assert.equal(await sideOpen(page), true, key);
      assert.equal(await page.getAttribute(`#rail [data-rail-for="${key}"]`, 'aria-expanded'), 'true', key);
      assert.equal(await page.locator('#rail [aria-expanded="true"]').count(), 1, 'one open at a time');
      for (const sel of shown) { assert.ok(await has(sel), sel); assert.equal(await visible(page, `#side ${sel}`), true, `${key}: ${sel} shows`); }
      for (const sel of hidden) assert.equal(await visible(page, `#side ${sel}`), false, `${key}: ${sel} stays out of the way`);
    }
    assert.equal(await page.textContent('#moreTitle'), 'Vising');
    assert.equal(await visible(page, '#visningSec > summary'), false, 'one heading: the head of the panel');
    // the same button closes it
    await page.click('#rail [data-rail-for="innstillingar"]');
    assert.equal(await sideOpen(page), false);
    assert.equal(await visible(page, '#side'), false);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

for (const [label, o, wide] of [['wide screen: the rail', {}, true], ['phone: "Meny"', PHONE, false]]) {
  test(`the choices still work (${label}): subject, implied arrows, filter, goals, the list of everything and Lærar | Elev`, opts, async () => {
    const { page, errors, close } = await openMap(MAP, [], o);
    try {
      await openSide(page, 'innstillingar');
      // subject
      await page.click(`#fagSeg button[data-fag="${FAG[0]}"]`);
      assert.ok((await page.evaluate(() => window.__cy.nodes('.ghost[role^="pill-"]').length)) > 0, `badges for ${FAG[0]}`);
      assert.ok((await page.textContent('#stView')).startsWith(FAG[0].split('-')[0]), 'the status line names the subject');
      // implied arrows
      const arrows = () => page.evaluate(() => window.__cy.edges('[?kart]').filter((e) => !e.hasClass('hide')).length);
      const before = await arrows();
      await page.click('.switch:has(#swImpl)');
      assert.ok((await arrows()) > before, 'implied arrows show');
      await page.click('.switch:has(#swImpl)');
      // filter
      await openSide(page, 'filterSec');
      await page.evaluate(() => document.querySelector('#filterSec').open = true);
      await page.locator('#chType .chip').first().click();
      assert.match(await page.textContent('#stFilter'), /1 aktive/);
      // a dot on the button while a filter is on (the rail button, or "Fleire val" on a phone)
      assert.equal(await visible(page, wide ? '#rail [data-rail-for="finn"] .dot-on' : '#moreDot'), true, 'a dot on the button while a filter is on');
      assert.equal(await visible(page, '#chipRow [data-chip="filter"]'), true, 'and a chip over the map');
      await page.click('#clearFilters');
      // the list of everything: filter it, choose one
      await openSide(page, 'allSec');
      await page.evaluate(() => document.querySelectorAll('#side details.sec').forEach((d) => { d.open = true; }));
      const all = () => page.$$eval('#allList li[data-q]:not([hidden])', (l) => l.length);
      const n0 = await all();
      assert.ok(n0 > 50);
      await page.fill('#allQ', 'derivert');
      const n1 = await all();
      assert.ok(n1 >= 1 && n1 < n0, `${n1} of ${n0}`);
      await page.locator('#allList li:not([hidden]) button').first().click();
      await wait(page, 700);
      assert.ok(await page.evaluate(() => !!window.__fk.state.sel), 'a click in the list chooses the node');
      // a sheet on a phone closes to show the card; the column of the rail stays beside the map
      assert.equal(await visible(page, '#side'), wide, wide ? 'the panel of the rail stays open' : 'and closes the drawer');
      assert.equal(await visible(page, '#panel'), true);
      // goals
      await page.keyboard.press('Escape');
      await closeSide(page);
      // goals: "Mål" (the rail, or the top bar of a phone) goes into the goal view at the first goal; › and ‹ step, × leaves
      await page.click(wide ? '#rail [data-rail-mal]' : '#malBtn');
      await wait(page, 500);
      const km = () => page.evaluate(() => window.__fk.state.km);
      const first = await km();
      assert.ok(first, 'a goal is chosen');
      assert.equal(await visible(page, '#malBar'), true, 'the chosen goal is shown over the map');
      assert.equal(await visible(page, '#panel'), false, 'no card: the goal is in the bar');
      await page.click('#malBar .mal-step >> nth=1');
      assert.notEqual(await km(), first, '› goes to the next goal');
      await page.click('#malBar .mal-step >> nth=0');
      assert.equal(await km(), first, '‹ goes back');
      await page.click('#malBar .mal-close');
      assert.equal(await visible(page, '#malBar'), false);
      assert.equal(await km(), null);
      // Lærar | Elev
      assert.equal(await page.getAttribute('#modeSeg button[data-mode="laerar"]', 'aria-checked'), 'true');
      await pickMode(page, 'elev');
      assert.equal(await page.evaluate(() => window.__fk.state.elev), true);
      assert.equal(await page.getAttribute('#modeSeg button[data-mode="elev"]', 'aria-checked'), 'true');
      await pickMode(page, 'laerar');
      assert.equal(await page.evaluate(() => window.__fk.state.elev), false);
      assert.deepEqual(errors, []);
    } finally { await close(); }
  });
}

test('the legend is a "?" in the corner of the map, with the arrows that are drawn now', opts, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    assert.equal(await visible(page, '#hintbar'), false);
    assert.equal(await page.$('#hintbar'), null, 'no fixed text at the bottom of the map');
    await page.click('#helpBtn');
    assert.equal(await visible(page, '#helpBox'), true);
    const kinds = () => page.evaluate(() => [...document.querySelectorAll('#legend .legrow')].map((r) => r.dataset.et));
    assert.deepEqual(await kinds(), ['byggjer_paa']);
    assert.equal(await page.$('#legend input'), null, 'the legend has no switches');
    // "Vis andre koplingar" brings the other four arrows, on the map and in the legend
    await openSide(page, 'innstillingar');
    await page.click('.switch:has(#swKopl)');
    assert.deepEqual(await kinds(), ['byggjer_paa', 'brukar', 'doeme_paa', 'representerast_som', 'forvekslast_med']);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('the card: the teacher has tabs, the student has the explanation, the example and "Pass på"; the chosen tab and the open folds are remembered', opts, async () => {
  const { page, errors, close } = await openMap(MAP);
  try {
    const id = await pickNode(page);
    await page.evaluate((nid) => window.__fk.select(nid, { center: false }), id);
    const tabs = () => page.evaluate(() => [...document.querySelectorAll('#panel .cardtabs [role="tab"]')].map((b) => [b.dataset.tab, b.getAttribute('aria-selected') === 'true']));
    const callouts = () => page.evaluate(() => [...document.querySelectorAll('#cardTabBody .callout .t')].map((e) => e.textContent));
    const folds = () => page.evaluate(() => [...document.querySelectorAll('#panel .fold')].map((d) => [d.dataset.fold, d.open]));
    // the teacher: the place in the map first, then the tabs, the explanation open
    assert.ok(await page.locator('#panel .place').count(), '"Plass i kartet" is in the card');
    let t = await tabs();
    for (const k of ['forklaring', 'doeme', 'misoppfatning']) assert.ok(t.some(([x]) => x === k), k + ' is a tab');
    assert.deepEqual(t.filter(([, on]) => on).map(([k]) => k), ['forklaring'], 'the explanation is open first');
    assert.deepEqual(await callouts(), ['Forklaring til lærar']);
    assert.equal(await page.locator('#panel .seg.textfor [data-textfor]').count(), 2, 'the text for the teacher or for the student');
    await page.click('#panel .seg.textfor [data-textfor="elev"]');
    assert.deepEqual(await callouts(), ['Forklaring til eleven']);
    await page.click('#panel .seg.textfor [data-textfor="laerar"]');
    // the student: the student's text is the explanation, the misconception is "Pass på", the curriculum is folded
    await pickMode(page, 'elev');
    assert.equal(await page.locator('#panel .cardtabs').count(), 0, 'no tabs for the student');
    assert.equal(await page.locator('#panel .lead').count(), 1);
    assert.equal(await page.textContent('#panel .cardsec h3'), 'Døme');
    assert.equal(await page.locator('#panel .cardmeta').count(), 0, 'the codes of the goals and the level are for the teacher');
    const f = await folds();
    for (const k of ['misoppfatning', 'opnar', 'km']) assert.ok(f.some(([x]) => x === k), k + ' is a section');
    assert.equal(await page.textContent('#panel .fold[data-fold="misoppfatning"] > summary'), '!Pass på', '"Pass på" is a folded section');
    assert.equal(await page.locator('#panel .place .prow-post').count(), 0, '"Opnar for" is folded for the student');
    assert.ok(f.length >= 1 && f.every(([, open]) => !open), JSON.stringify(f));
    // open one: it stays open on the next node and after a reload
    await page.click('#panel .fold[data-fold="km"] > summary');
    const other = await page.evaluate((nid) => { const d = JSON.parse(document.getElementById('fagkart-data').textContent); return d.nodar.find((n) => n.id !== nid && !n.forkunnskap && n.type !== 'kompetansemaal' && n.misoppfatning && n.km && n.km.length).id; }, id);
    await page.evaluate((nid) => window.__fk.select(nid, { center: false }), other);
    assert.equal(await page.evaluate(() => document.querySelector('#panel .fold[data-fold="km"]').open), true);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('fagkart.opneSeksjonar')).includes('km')), true);
    await pickMode(page, 'laerar');
    // the chosen tab is remembered on the next node and after a reload
    await page.click('#panel .cardtabs [data-tab="misoppfatning"]');
    assert.deepEqual((await tabs()).filter(([, on]) => on).map(([k]) => k), ['misoppfatning']);
    await page.evaluate((nid) => window.__fk.select(nid, { center: false }), id);
    assert.deepEqual((await tabs()).filter(([, on]) => on).map(([k]) => k), ['misoppfatning'], 'the same tab on the next node');
    assert.deepEqual(await callouts(), ['Vanleg misoppfatning']);
    assert.equal(await page.evaluate(() => localStorage.getItem('fagkart.kortfane')), 'misoppfatning');
    await page.reload();
    await page.waitForSelector('html[data-ready="1"]');
    await page.evaluate((nid) => window.__fk.select(nid, { center: false }), id);
    assert.deepEqual((await tabs()).filter(([, on]) => on).map(([k]) => k), ['misoppfatning'], 'remembered after a reload');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('the card works when the browser blocks localStorage', opts, async () => {
  const { page, errors, close } = await openMap(MAP, [], { init: () => { try { sessionStorage.setItem('fagkart.gjennomgang', 'ferdig'); sessionStorage.setItem('fagkart.gjennomgang.laerar', 'ferdig'); } catch (e) {} Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }); } });
  try {
    const id = await pickNode(page);
    await page.evaluate((nid) => window.__fk.select(nid, { center: false }), id);
    await page.click('#panel .cardtabs [data-tab="misoppfatning"]');
    assert.equal(await page.getAttribute('#panel .cardtabs [data-tab="misoppfatning"]', 'aria-selected'), 'true');
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#cardTabBody .callout .t')].map((e) => e.textContent)), ['Vanleg misoppfatning']);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// the arrows as drawn: no arrow goes through a box that is drawn
async function arrowsThroughBoxes(page) {
  return page.evaluate(() => {
    const cy = window.__cy, out = [];
    const rects = cy.nodes('[kind="node"]').filter((n) => !n.hasClass('zoff') && !n.hasClass('hide') && n.data('op') > 0.05).map((n) => { const p = n.position(), w = n.data('cw'), h = n.data('ch'); return { id: n.id(), x1: p.x - w / 2, y1: p.y - h / 2, x2: p.x + w / 2, y2: p.y + h / 2 }; });
    let drawn = 0;
    for (const e of cy.edges().filter((x) => x.data('kart') && !x.hasClass('zoff') && !x.hasClass('hide') && x.data('op') > 0.02)) {
      drawn++;
      const pts = e._private.rscratch.allpts;
      if (!e.data('rt') || !pts || pts.length < 4) { out.push(e.id() + ' has no route'); continue; }
      for (let i = 2; i + 1 < pts.length; i += 2) {
        const x1 = Math.min(pts[i - 2], pts[i]), x2 = Math.max(pts[i - 2], pts[i]), y1 = Math.min(pts[i - 1], pts[i + 1]), y2 = Math.max(pts[i - 1], pts[i + 1]);
        for (const r of rects) if (x1 < r.x2 - 1.5 && x2 > r.x1 + 1.5 && y1 < r.y2 - 1.5 && y2 > r.y1 + 1.5) out.push(`${e.id()} through ${r.id}`);
      }
    }
    return { drawn, bad: [...new Set(out)] };
  });
}
for (const [label, viewport] of [['wide', { width: 1400, height: 900 }], ['upright phone', { width: 390, height: 844 }]]) {
  for (const code of realMaps.slice(-2)) { // the two last maps
    test(`${code} (${label}): at Kart no arrow goes through a box, and at Detalj neither`, { skip: skip || (fs.existsSync(path.join(viewerDir, '..', 'dist', code + '.json')) ? false : 'no dist') }, async () => {
      const { page, errors, close } = await openMap(path.join('..', 'dist', code + '.json'), [], { viewport });
      try {
        for (const level of ['kart', 'detalj']) {
          await page.evaluate((lv) => window.__fk.goLevel(lv), level);
          await wait(page, 800);
          const r = await arrowsThroughBoxes(page);
          assert.ok(r.drawn > 30, `${level}: ${r.drawn} arrows`);
          assert.deepEqual(r.bad.slice(0, 5), [], level);
        }
        assert.deepEqual(errors, []);
      } finally { await close(); }
    });
  }
}

for (const code of realMaps) test(`${code}: Tema on an upright phone: the whole map is in the screen, no arrow goes through a box and no number sits on a box or on another number`, { skip: skip || (fs.existsSync(path.join(viewerDir, '..', 'dist', code + '.json')) ? false : 'no dist') }, async () => {
  const { page, errors, close } = await openMap(path.join('..', 'dist', code + '.json'), [], { viewport: { width: 390, height: 844 } });
  try {
    const r = await page.evaluate(() => {
      const cy = window.__cy, L = window.__fk.LAYOUT, st = document.getElementById('cy').getBoundingClientRect(), b = cy.nodes('[kind="carea"]').renderedBoundingBox();
      const boxes = Object.entries(window.__fk.TM).map(([cid, t]) => { const a = L.areas[cid]; return { cid, x1: a.x - t.cw / 2, x2: a.x + t.cw / 2, y1: a.y - t.ch / 2, y2: a.y + t.ch / 2 }; });
      const bad = [];
      for (const e of cy.edges('[?meta]').filter((x) => !x.hasClass('zoff'))) {
        const pts = e._private.rscratch.allpts;
        for (let i = 2; i + 1 < pts.length; i += 2) for (const bx of boxes) {
          if (Math.min(pts[i - 2], pts[i]) < bx.x2 - 1 && Math.max(pts[i - 2], pts[i]) > bx.x1 + 1 && Math.min(pts[i - 1], pts[i + 1]) < bx.y2 - 1 && Math.max(pts[i - 1], pts[i + 1]) > bx.y1 + 1) bad.push(`${e.id()} through ${bx.cid}`);
        }
      }
      const labs = cy.nodes('[kind="mlab"]').filter((x) => !x.hasClass('zoff')).toArray();
      labs.forEach((n, i) => {
        const p = n.position(), w = n.data('w'), h = n.data('h');
        for (const bx of boxes) if (p.x - w / 2 < bx.x2 && p.x + w / 2 > bx.x1 && p.y - h / 2 < bx.y2 && p.y + h / 2 > bx.y1) bad.push(`number ${n.id()} on ${bx.cid}`);
        for (const m of labs.slice(i + 1)) { const q = m.position(); if (Math.abs(p.x - q.x) < (w + m.data('w')) / 2 && Math.abs(p.y - q.y) < (h + m.data('h')) / 2) bad.push(`numbers ${n.id()} and ${m.id()} overlap`); }
      });
      return { inside: b.x1 >= -1 && b.y1 >= -1 && b.x2 <= st.width + 1 && b.y2 <= st.height + 1, upright: L.bounds.x2 - L.bounds.x1 < L.bounds.y2 - L.bounds.y1, bad: [...new Set(bad)] };
    });
    assert.equal(r.upright, true, 'the layout for a tall stage');
    assert.equal(r.inside, true, 'the whole map fits');
    assert.deepEqual(r.bad.slice(0, 5), []);
    // "Fleire val" is a sheet from the bottom on a phone
    await page.click('#moreBtn');
    const sheet = await page.evaluate(() => { const r = document.getElementById('side').getBoundingClientRect(); return { bottom: Math.round(r.bottom), width: Math.round(r.width), vh: window.innerHeight }; });
    assert.equal(sheet.bottom, sheet.vh);
    assert.equal(sheet.width, 390);
    assert.equal(await visible(page, '#backdrop'), true);
    await page.click('#moreClose');
    assert.equal(await visible(page, '#side'), false);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('no grid shines through the areas: the map is plain paper and the areas are solid', opts, async () => {
  const { page, close } = await openMap(MAP);
  try {
    await page.evaluate(() => window.__fk.goLevel('kart'));
    await wait(page, 800);
    const r = await page.evaluate(() => ({
      bg: getComputedStyle(document.getElementById('cy')).backgroundColor, bodyGrid: getComputedStyle(document.body).backgroundImage,
      ops: window.__cy.nodes('[kind="carea"]').map((a) => a.pstyle('background-opacity').value),
    }));
    assert.notEqual(r.bg, 'rgba(0, 0, 0, 0)');
    assert.equal(r.bodyGrid, 'none');
    assert.ok(r.ops.every((o) => o >= 0.99), JSON.stringify(r.ops));
  } finally { await close(); }
});

// Oppgåve 20a: the card closes with a "×" on every width, a competence goal card opens at the top, the help box has "Lukk"
const SHOTS_20A = path.join(viewerDir, 'skjermbilete', '20a');

test('the card has a "×" on a wide screen (1366 px), and a competence goal card from the card opens at the top', opts, async () => {
  const { page, errors, close } = await openMap(MAP, [], { viewport: { width: 1366, height: 768 } });
  try {
    const id = await pickNode(page);
    await page.evaluate((i) => window.__fk.select(i, { center: false }), id);
    await wait(page, 300);
    assert.equal(await visible(page, '#panel .close'), true, 'the "×" shows on a wide screen');
    assert.equal(await page.textContent('#panel .close'), '×');
    assert.equal(await page.getAttribute('#panel .close', 'aria-label'), 'Lukk');
    assert.equal(await page.getAttribute('#panel .close', 'title'), 'Esc lukkar');
    fs.mkdirSync(SHOTS_20A, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS_20A, 'kort-med-x-1366.png') });
    // a competence goal from the card, with the card scrolled down: the goal card starts at the top
    await page.click('#panel .cardtabs [data-tab="laereplan"]');
    await page.evaluate(() => { const p = document.getElementById('panel'); p.scrollTop = p.scrollHeight; });
    assert.ok(await page.evaluate(() => document.getElementById('panel').scrollTop > 0), 'the card is long enough to scroll');
    await page.click('#cardTabBody .kmitem');
    await wait(page, 300);
    assert.ok(await page.evaluate(() => !!window.__fk.state.km), 'a competence goal is chosen');
    assert.equal(await page.evaluate(() => document.getElementById('panel').scrollTop), 0);
    assert.equal(await visible(page, '#panel .close'), true);
    // the "×" closes the card; the empty panel says nothing about Escape any more
    await page.click('#panel .close');
    await wait(page, 200);
    // the goal stays in the bar over the map (the goal view); its × lets it go
    assert.equal(await page.evaluate(() => window.__fk.state.sel), null);
    assert.ok(await page.evaluate(() => !!window.__fk.state.km), 'the goal stays');
    assert.equal(await visible(page, '#panel'), false);
    assert.equal(await visible(page, '#malBar'), true);
    await page.click('#malBar .mal-close');
    assert.equal(await page.evaluate(() => window.__fk.state.km), null);
    assert.doesNotMatch(await page.textContent('#panel'), /Escape/);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('the help box closes with "Lukk", with a tap outside it, and with Escape (the focus goes back to "?"); "Kva er nytt" is folded', opts, async () => {
  const { page, errors, close } = await openMap(MAP, [], { viewport: { width: 390, height: 844 } });
  try {
    await page.click('#helpBtn');
    assert.equal(await visible(page, '#helpBox'), true);
    assert.equal(await visible(page, '#helpClose'), true, '"Lukk" in the help box on a phone');
    if (await page.$('#nyttBox:not([hidden])')) assert.equal(await page.evaluate(() => document.getElementById('nyttBox').open), false, '"Kva er nytt" starts folded');
    fs.mkdirSync(SHOTS_20A, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS_20A, 'hjelpeboks-mobil.png') });
    await page.click('#helpClose');
    assert.equal(await visible(page, '#helpBox'), false);
    assert.equal(await page.getAttribute('#helpBtn', 'aria-expanded'), 'false');
    // a tap outside (on the top bar) closes it
    await page.click('#helpBtn');
    assert.equal(await visible(page, '#helpBox'), true);
    await page.click('.brand');
    assert.equal(await visible(page, '#helpBox'), false);
    // Escape closes it, and the focus is on "?" again
    await page.click('#helpBtn');
    await page.keyboard.press('Escape');
    assert.equal(await visible(page, '#helpBox'), false);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'helpBtn');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('on a phone the head of "Fleire val" stays at the top while the sheet scrolls, so "Lukk" is always in view', opts, async () => {
  const { page, errors, close } = await openMap(MAP, [], { viewport: { width: 390, height: 844 } });
  try {
    await page.click('#moreBtn');
    await wait(page, 300);
    await page.evaluate(() => { const s = document.getElementById('side'); s.scrollTop = s.scrollHeight; });
    await wait(page, 100);
    const r = await page.evaluate(() => { const s = document.getElementById('side').getBoundingClientRect(), b = document.getElementById('moreClose').getBoundingClientRect(); return { top: s.top, bottom: s.bottom, b: b.top, bb: b.bottom }; });
    assert.ok(r.b >= r.top && r.bb <= r.bottom, `"Lukk" is inside the sheet: ${JSON.stringify(r)}`);
    fs.mkdirSync(SHOTS_20A, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS_20A, 'fleire-val-mobil-rulla.png') });
    await page.click('#moreClose');
    assert.equal(await page.getAttribute('#moreBtn', 'aria-expanded'), 'false');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});
