// The new interface (oppgave 21) in the real page: the tool rail and its panel beside the map, the chips over the map, the line map (Linjer),
// KaTeX in the names of the stations, the tabs of the teacher's card, the student's card and host mode. Built from dist/S2.json
// (and fixtures/DEMO-01.json for the maths). Screenshots go to skjermbilete/21/. Skipped when no Chromium is installed.
// Run with: node --test test/grensesnitt.browser.test.mjs (in viewer/)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openMap, skip, viewerDir, openSide, closeSide, sideOpen, railShown, pickMode, modeShown } from './browser.mjs';

const S2 = path.join('..', 'dist', 'S2.json');
const DEMO = 'fixtures/DEMO-01.json';
const opts = { skip: skip || (fs.existsSync(path.join(viewerDir, S2)) ? false : 'no dist/S2.json') };
const SHOTS = path.join(viewerDir, 'skjermbilete', '21');
const PHONE = { viewport: { width: 390, height: 844 } };
const STUDENT = "try { localStorage.setItem('fagkart.vising', 'elev'); } catch (e) {}";

// the node data of the map, by id (the data is in the page), and the tema of a node as the page groups them
const NODES = "const NODES = new Map(JSON.parse(document.getElementById('fagkart-data').textContent).nodar.map((n) => [n.id, n])); const temaOf = (n) => (n.forkunnskap ? 'forkunnskap' : n.klynge || 'anna');";
const wait = (page, ms) => page.waitForTimeout(ms);
const base = (page) => page.url().split('?')[0];
const ready = (page) => page.waitForSelector('html[data-ready="1"]').then(() => page.waitForTimeout(300));
const goto = async (page, query = '') => { await page.goto(base(page) + query); await ready(page); };
const shot = async (page, name) => { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, name) }); };
const visible = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); return getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && !e.hidden && r.width > 0 && r.height > 0; }, sel);
const railKeys = (page) => page.evaluate(() => [...document.querySelectorAll('#rail [data-rail-for]')].filter((b) => !b.hidden && getComputedStyle(b).display !== 'none').map((b) => b.dataset.railFor));
// the sections of #side that are on show right now, by layer id or core id
const shownSecs = (page) => page.evaluate(() => [...document.querySelectorAll('#side > .sec')].filter((e) => getComputedStyle(e).display !== 'none' && !e.hidden).map((e) => e.dataset.layer || e.id));
const sel = (page) => page.evaluate(() => window.__fk.state.sel);
const selectId = (page, id) => page.evaluate((i) => window.__fk.select(i, { center: false }), id);
const evOn = async (page) => { if (await page.$('#evBtn:not([hidden])[aria-pressed="false"]')) { await page.click('#evBtn'); await wait(page, 200); } };
const activeTab = (page) => page.evaluate(() => [...document.querySelectorAll('#panel .cardtabs [role="tab"]')].filter((b) => b.getAttribute('aria-selected') === 'true').map((b) => b.dataset.tab));
// a node with a misconception and both texts, so the card has all its tabs
const pickNode = (page) => page.evaluate(() => {
  const d = JSON.parse(document.getElementById('fagkart-data').textContent);
  return d.nodar.find((n) => !n.forkunnskap && n.type !== 'kompetansemaal' && n.misoppfatning && n.tekst_laerar && n.tekst_elev && n.km && n.km.length).id;
});

// ---------- The rail ----------

test('the rail: one button per section in the teacher view, and the student view has its own', opts, async () => {
  const { page, errors, close } = await openMap(S2);
  try {
    assert.equal(await railShown(page), true);
    let keys = await railKeys(page);
    // one button for every section of the panel that is on show in this view, and "Vising" last
    // (the finders, the finn group, share one button: "Finn")
    const secs = await page.evaluate(() => [...new Set([...document.querySelectorAll('#side > .sec')].filter((s) => !s.hidden && s.dataset.group !== 'innstillingar' && s.dataset.group !== 'mal').map((s) => (s.dataset.group === 'finn' ? 'finn' : s.dataset.layer || s.id)))]);
    assert.deepEqual(keys.filter((k) => k !== 'innstillingar'), secs);
    assert.equal(keys.at(-1), 'innstillingar');
    for (const k of ['markering', 'finn']) assert.ok(keys.includes(k), `teacher: ${k} in ${keys}`);
    for (const k of ['filterSec', 'kmSec', 'allSec']) assert.ok(!keys.includes(k), `teacher: ${k} has no button of its own`);
    assert.equal(await page.locator('#rail [data-rail-mal]').count(), 1, 'the goals have "Mål", which goes into the goal view');
    for (const k of ['eigenvurdering', 'nestesteg']) assert.ok(!keys.includes(k), `teacher: no ${k}`);
    await pickMode(page, 'elev');
    await evOn(page);
    keys = await railKeys(page);
    for (const k of ['eigenvurdering', 'nestesteg', 'stiar', 'finn', 'innstillingar']) assert.ok(keys.includes(k), `student: ${k} in ${keys}`);
    assert.ok(!keys.includes('markering'), 'student: no Markering');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

for (const mode of ['laerar', 'elev']) {
  test(`the rail (${mode}): a button opens its section alone beside the map, the panel stays when a node is chosen, the same button closes it`, opts, async () => {
    const { page, errors, close } = await openMap(S2, [], mode === 'elev' ? { init: STUDENT } : {});
    try {
      if (mode === 'elev') await evOn(page);
      const keys = await railKeys(page);
      assert.ok(keys.length >= (mode === 'elev' ? 5 : 4), String(keys));
      for (const key of keys) {
        await openSide(page, key);
        assert.equal(await sideOpen(page), true, key);
        assert.equal(await page.getAttribute(`#rail [data-rail-for="${key}"]`, 'aria-expanded'), 'true', key);
        assert.equal(await page.locator('#rail [aria-expanded="true"]').count(), 1, `${key}: one button open at a time`);
        if (key === 'innstillingar') {
          assert.equal(await page.getAttribute('#side', 'data-show'), 'innstillingar');
          assert.ok((await shownSecs(page)).includes('visningSec'), 'Vising shows');
        } else if (key === 'finn') {
          assert.equal(await page.getAttribute('#side', 'data-show'), 'finn');
          assert.deepEqual(await shownSecs(page), ['filterSec', 'allSec'], 'Finn: the finders together (the goals have "Mål")');
        } else {
          assert.equal(await page.getAttribute('#side', 'data-show'), 'sec', key);
          assert.deepEqual(await shownSecs(page), [key], `${key}: the section alone`);
          assert.equal(await page.locator('#side [data-pick]').count(), 1);
        }
        // beside the map, not over it
        const [side, cy] = await page.evaluate(() => ['side', 'cy'].map((id) => { const r = document.getElementById(id).getBoundingClientRect(); return { x1: r.left, x2: r.right, y1: r.top, y2: r.bottom }; }));
        assert.ok(side.x2 <= cy.x1 + 1 || cy.x2 <= side.x1 + 1, `${key}: #side ${JSON.stringify(side)} overlaps #cy ${JSON.stringify(cy)}`);
      }
      // a chosen node and a click in the map leave the panel as it is
      await openSide(page, 'allSec');
      const id = await pickNode(page);
      await selectId(page, id);
      await wait(page, 200);
      assert.equal(await sideOpen(page), true, 'a chosen node does not close the panel');
      assert.equal(await sel(page), id);
      const box = await page.evaluate(() => { const r = document.getElementById('cy').getBoundingClientRect(); return { x: r.left + 40, y: r.bottom - 40 }; });
      await page.mouse.click(box.x, box.y);
      await wait(page, 200);
      assert.equal(await sideOpen(page), true, 'a click in the map does not close the panel');
      await shot(page, `rail-${mode}-brei.png`);
      // the same button closes it, so does Escape
      await page.click('#rail [data-rail-for="finn"]');
      assert.equal(await sideOpen(page), false);
      assert.equal(await page.getAttribute('#rail [data-rail-for="finn"]', 'aria-expanded'), 'false');
      await openSide(page, 'innstillingar');
      await closeSide(page);
      assert.equal(await sideOpen(page), false);
      assert.deepEqual(errors, []);
    } finally { await close(); }
  });
}

// ---------- The chips over the map ----------

test('the chip "Forkunnskap frå 1P → S1" is over the map, and a tap opens "Vising"', opts, async () => {
  const { page, errors, close } = await openMap(S2);
  try {
    assert.equal(await page.locator('.lchip[data-chip="forkunnskap"]').count(), 0, 'no chip while all the subjects show');
    await openSide(page, 'innstillingar');
    await page.click('#fagSeg button[data-fag="1P-S1"]');
    await closeSide(page);
    const chip = page.locator('#layerChips .lchip[data-chip="forkunnskap"]');
    assert.equal(await chip.count(), 1);
    assert.match(await chip.textContent(), /Forkunnskap frå: 1P → S1/);
    assert.equal(await page.evaluate(() => !!document.querySelector('#chipRow #layerChips')), true, 'the chips sit in #chipRow');
    assert.equal(await visible(page, '#layerChips .lchip'), true);
    await shot(page, 'merke-forkunnskap-brei.png');
    await chip.click();
    assert.equal(await sideOpen(page), true);
    assert.equal(await page.getAttribute('#side', 'data-show'), 'innstillingar');
    assert.equal(await visible(page, '#fagSeg'), true, '"Vising" with the subjects');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// ---------- The line map ----------

const stations = (page) => page.evaluate(() => [...document.querySelectorAll('#linjer .ln-st')].map((b) => b.dataset.id));

test('Linjer: one line per tema, every level 1 node once, and a station opens the card with its neighbours', opts, async () => {
  const { page, errors, close } = await openMap(S2, [], { linjer: true });
  try {
    assert.equal(await page.getAttribute('#app', 'data-over'), 'linjer');
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('cy')).visibility), 'hidden', 'the zoom surface is under the lines');
    assert.equal(await page.getAttribute('#levelBtns [data-level="linjer"]', 'aria-pressed'), 'true');
    const r = await page.evaluate(() => {
      const L = window.__fk.LAYOUT, temaa = Object.keys(window.__fk.TM), lines = [...document.querySelectorAll('#linjer .ln-line')].map((l) => l.dataset.cid);
      const st = [...document.querySelectorAll('#linjer .ln-st')].map((b) => b.dataset.id);
      const l1 = Object.keys(L.nodes).filter((id) => L.nodes[id].l === 1);
      return { temaa, lines, st, l1, names: [...document.querySelectorAll('#linjer .ln-name')].map((e) => e.dataset.tema) };
    });
    assert.deepEqual([...r.lines].sort(), [...r.temaa].sort(), 'one line per tema');
    assert.deepEqual([...r.names].sort(), [...r.temaa].sort(), 'each line has its name');
    assert.equal(new Set(r.st).size, r.st.length, 'no station twice');
    assert.ok(r.st.every((id) => r.l1.includes(id)), 'only level 1 nodes are stations');
    assert.deepEqual([...r.st].sort(), r.l1.filter((id) => r.st.includes(id)).sort());
    const visibleL1 = await page.evaluate(`(() => { ${NODES} return ${JSON.stringify(r.l1)}.filter((id) => { const n = NODES.get(id); return n && !n.utgaatt && n.type !== 'kompetansemaal'; }).length; })()`);
    assert.equal(r.st.length, visibleL1, 'every level 1 node is a station');
    await shot(page, 'linjekart-brei.png');
    // a station: the card opens, the neighbours get ln-pre / ln-post
    let found = null;
    for (const id of r.st) {
      await page.click(`#linjer .ln-st[data-id="${id}"]`);
      await wait(page, 150);
      const n = await page.evaluate(() => ({ pre: document.querySelectorAll('#linjer .ln-pre').length, post: document.querySelectorAll('#linjer .ln-post').length }));
      if (n.pre && n.post) { found = { id, ...n }; break; }
    }
    assert.ok(found, 'a station with neighbours on both sides');
    assert.equal(await sel(page), found.id);
    assert.equal(await visible(page, '#panel .place'), true, 'the card opens with "Plass i kartet"');
    assert.equal(await page.locator(`#linjer .ln-st[data-id="${found.id}"].ln-sel`).count(), 1);
    assert.equal(await page.getAttribute('#app', 'data-over'), 'linjer', 'still on the lines');
    // a name of a pre/post neighbour in the card is a station too
    const ids = await page.evaluate(() => [...document.querySelectorAll('#panel .prow-pre .pchip[data-goto], #panel .prow-post .pchip[data-goto]')].map((b) => b.dataset.goto));
    assert.ok(ids.length > 0);
    await shot(page, 'linjekart-kort-brei.png');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('Linjer: a search for a level 2 node opens its tema', opts, async () => {
  const { page, errors, close } = await openMap(S2, [], { linjer: true });
  try {
    const pick = await page.evaluate(`(() => { ${NODES}
      const L = window.__fk.LAYOUT;
      const id = Object.keys(L.nodes).find((i) => L.nodes[i].l === 2 && NODES.has(i) && !NODES.get(i).utgaatt && !/\\$/.test(NODES.get(i).namn) && temaOf(NODES.get(i)) !== 'forkunnskap');
      const n = NODES.get(id);
      return { id, name: n.namn, cid: temaOf(n) };
    })()`);
    assert.ok(pick.id);
    assert.ok(!(await stations(page)).includes(pick.id), 'a level 2 node is not a station');
    assert.equal(await page.evaluate(() => window.__fk.state.tema), null);
    await page.fill('#q', pick.name);
    await wait(page, 300);
    await page.keyboard.press('Enter');
    await wait(page, 900);
    const st = await page.evaluate(() => ({ tema: window.__fk.state.tema, sel: window.__fk.state.sel }));
    assert.equal(st.tema, pick.cid, 'the tema of the node is open');
    assert.equal(st.sel, pick.id, 'and the node is chosen');
    assert.equal(await visible(page, '#linjer'), false, 'the lines give way to the tema');
    assert.equal(await visible(page, '#temaBack'), true);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('Linjer: "Kart" in the stage bar changes to the zoom surface, and the choice is remembered; ?oversikt=linjer wins', opts, async () => {
  const { page, errors, close } = await openMap(S2, [], { linjer: true });
  try {
    assert.equal(await page.getAttribute('#app', 'data-over'), 'linjer', 'new viewers start on the lines');
    assert.equal(await page.evaluate(() => localStorage.getItem('fagkart.oversikt')), null);
    await page.click('#levelBtns [data-level="kart"]');
    await wait(page, 700);
    assert.equal(await page.getAttribute('#app', 'data-over'), 'kart');
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('cy')).visibility), 'visible');
    assert.equal(await page.evaluate(() => window.__fk.KART.level), 'tema', '"Kart" opens the surface at its top: the temaa');
    assert.equal(await page.evaluate(() => localStorage.getItem('fagkart.oversikt')), 'kart');
    await page.reload();
    await ready(page);
    assert.equal(await page.getAttribute('#app', 'data-over'), 'kart', 'remembered after a reload');
    await goto(page, '?oversikt=linjer');
    assert.equal(await page.getAttribute('#app', 'data-over'), 'linjer', 'the address wins over what is stored');
    await goto(page, '?oversikt=kart');
    assert.equal(await page.getAttribute('#app', 'data-over'), 'kart');
    // "Linjer" goes back
    await page.click('#levelBtns [data-level="linjer"]');
    await wait(page, 300);
    assert.equal(await page.getAttribute('#app', 'data-over'), 'linjer');
    assert.equal(await page.evaluate(() => localStorage.getItem('fagkart.oversikt')), 'linjer');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('Linjer: a "+N" opens the tema, and the lines work on a phone', opts, async () => {
  const { page, errors, close } = await openMap(S2, [], { linjer: true, ...PHONE });
  try {
    assert.equal(await page.getAttribute('#app', 'data-over'), 'linjer');
    await shot(page, 'linjekart-mobil.png');
    const more = await page.evaluate(() => { const b = document.querySelector('#linjer .ln-more'); return b ? b.closest('.ln-line').dataset.cid : null; });
    assert.ok(more, 'some line has "+N"');
    await page.evaluate(() => document.querySelector('#linjer .ln-more').click());
    await wait(page, 800);
    assert.equal(await page.evaluate(() => window.__fk.state.tema), more);
    assert.equal(await visible(page, '#linjer'), false);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// a laptop (about 1370 px) with the card open beside the line map: the lines still run across, no line scrolls sideways, every dot on its track
test('Linjer: with the card open on a laptop the lines stay across', opts, async () => {
  const { page, errors, close } = await openMap(S2, [], { linjer: true, viewport: { width: 1373, height: 900 } });
  try {
    await page.locator('#linjer .ln-st').nth(3).click();
    await wait(page, 800);
    assert.equal(await page.getAttribute('#app', 'data-panel'), 'open');
    const m = await page.evaluate(() => {
      const lists = [...document.querySelectorAll('#linjer .ln-stations')];
      const off = [];
      for (const l of lists) for (const li of l.children) {
        const d = li.querySelector('.ln-dot').getBoundingClientRect(), t = getComputedStyle(li, '::before'), r = li.getBoundingClientRect();
        const trackMid = r.top + parseFloat(t.top) + parseFloat(t.height) / 2;
        if (Math.abs(d.top + d.height / 2 - trackMid) > 1) off.push(li.textContent.trim());
      }
      return { dirs: [...new Set(lists.map((l) => getComputedStyle(l).flexDirection))], scroll: lists.filter((l) => l.scrollWidth > l.clientWidth + 1).length, off };
    });
    assert.deepEqual(m.dirs, ['row']);
    assert.equal(m.scroll, 0, 'no line scrolls sideways');
    assert.deepEqual(m.off, [], 'every dot sits on its track');
    await shot(page, 'linjekart-med-kort-1373.png');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// a busy station: the lines from it end on the edge of a ring or under a name, never in the middle of a dot or on a name, and not two in one point
test('Linjer: the lines of a chosen station end on the edge of the stations, not on the dots or the names', opts, async () => {
  const { page, errors, close } = await openMap(S2, [], { linjer: true, viewport: { width: 1440, height: 900 } });
  try {
    // the station with the most ties
    const id = await page.evaluate(() => { window.__fk.select('S2/bestemt-integral', { center: false }); return window.__fk.state.sel; });
    await wait(page, 800);
    const m = await page.evaluate(() => {
      const root = document.getElementById('linjer'), r0 = root.getBoundingClientRect();
      const rel = (r) => ({ x1: r.left - r0.left + root.scrollLeft, y1: r.top - r0.top + root.scrollTop, x2: r.right - r0.left + root.scrollLeft, y2: r.bottom - r0.top + root.scrollTop });
      const dots = [...root.querySelectorAll('.ln-dot')].map((d) => rel(d.getBoundingClientRect()));
      const labels = [...root.querySelectorAll('.ln-label')].map((d) => rel(d.getBoundingClientRect()));
      const ends = [];
      for (const p of root.querySelectorAll('.ln-links path')) {
        const n = p.getAttribute('d').match(/-?\d+(?:\.\d+)?/g).map(Number);
        ends.push([n[0], n[1]], [n[n.length - 2], n[n.length - 1]]);
      }
      const inside = (q, r, pad = 0) => q[0] > r.x1 + pad && q[0] < r.x2 - pad && q[1] > r.y1 + pad && q[1] < r.y2 - pad;
      return { n: ends.length, inDot: ends.filter((q) => dots.some((r) => inside(q, r))).length, onLabel: ends.filter((q) => labels.some((r) => inside(q, r))).length,
        same: ends.filter((q, i) => ends.some((o, j) => j < i && Math.hypot(o[0] - q[0], o[1] - q[1]) < 3)).length };
    });
    assert.equal(id, 'S2/bestemt-integral');
    assert.ok(m.n >= 6, `some lines (${m.n / 2})`);
    assert.equal(m.inDot, 0, 'no line ends inside a dot');
    assert.equal(m.onLabel, 0, 'no line ends on a name');
    assert.equal(m.same, 0, 'no two lines end in the same point');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// ---------- KaTeX in the names of the stations ----------

test('Linjer: a station with maths in its name is typeset with KaTeX', { skip }, async () => {
  const { page, errors, close } = await openMap(DEMO, [], { linjer: true });
  try {
    assert.equal(await page.getAttribute('#app', 'data-over'), 'linjer', 'the demo map has lines');
    const r = await page.evaluate(`(() => { ${NODES}
      const withMath = [...document.querySelectorAll('#linjer .ln-st')].filter((b) => /\\$/.test(NODES.get(b.dataset.id).namn));
      return { n: withMath.length, plain: withMath.filter((b) => !b.querySelector('.ln-label .katex')).map((b) => b.dataset.id), raw: withMath.filter((b) => /\\$/.test(b.querySelector('.ln-label').textContent)).map((b) => b.dataset.id) };
    })()`);
    assert.ok(r.n > 0, 'a station with $…$ in the name');
    assert.deepEqual(r.plain, [], 'every one has .katex in .ln-label');
    assert.deepEqual(r.raw, [], 'and no raw dollar signs');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// ---------- The card ----------

test('the teacher card has tabs, the chosen tab is remembered after a reload; the student card has "Pass på" and no tabs; "Eg kan dette" is at the foot', opts, async () => {
  const { page, errors, close } = await openMap(S2);
  try {
    const id = await pickNode(page);
    await selectId(page, id);
    await wait(page, 200);
    const tabs = await page.evaluate(() => [...document.querySelectorAll('#panel .cardtabs [role="tab"]')].map((b) => b.dataset.tab));
    for (const k of ['forklaring', 'doeme', 'misoppfatning', 'laereplan']) assert.ok(tabs.includes(k), `${k} in ${tabs}`);
    assert.deepEqual(await activeTab(page), ['forklaring']);
    assert.equal(await page.locator('#panel .place').count(), 1);
    await shot(page, 'kort-laerar-brei.png');
    await page.click('#panel .cardtabs [data-tab="laereplan"]');
    assert.deepEqual(await activeTab(page), ['laereplan']);
    assert.ok(await page.locator('#cardTabBody .kmitem').count() > 0, 'the curriculum tab has the goals');
    await page.click('#panel .cardtabs [data-tab="misoppfatning"]');
    await page.reload();
    await ready(page);
    await selectId(page, id);
    assert.deepEqual(await activeTab(page), ['misoppfatning'], 'the tab is remembered after a reload');
    // the student
    await pickMode(page, 'elev');
    assert.equal(await page.locator('#panel .cardtabs').count(), 0, 'no tabs');
    assert.equal(await page.locator('#panel .fold-pp[data-fold="misoppfatning"]').count(), 1, '"Pass på", folded');
    assert.equal(await page.locator('#panel .cardmeta').count(), 0, 'no codes for the student');
    assert.equal(await page.locator('#panel .lead').count(), 1);
    assert.equal(await page.locator('#panel .ev-card').count(), 0, 'no "Eg kan dette" while "Kva kan eg?" is off');
    await evOn(page);
    assert.equal(await page.locator('#panel .cardfoot .ev-card').count(), 1, '"Eg kan dette" is in the foot of the card');
    assert.equal(await page.locator('#panel > .ev-card').count(), 0);
    assert.equal(await page.locator('#panel .cardfoot .ev-btn').count(), 3);
    await shot(page, 'kort-elev-brei.png');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('the student card on a phone: the explanation in the first screen, "Pass på", the foot with "Eg kan dette", the rail is gone', opts, async () => {
  const { page, errors, close } = await openMap(S2, [], { init: STUDENT, ...PHONE });
  try {
    assert.equal(await railShown(page), false);
    await evOn(page);
    const id = await pickNode(page);
    await selectId(page, id);
    await wait(page, 300);
    assert.equal(await page.locator('#panel .fold-pp').count(), 1);
    assert.equal(await page.locator('#panel .cardtabs').count(), 0);
    assert.equal(await page.locator('#panel .cardfoot .ev-card').count(), 1);
    // the explanation starts in the part of the card you see without scrolling
    const lead = await page.evaluate(() => { const p = document.getElementById('panel').getBoundingClientRect(), l = document.querySelector('#panel .lead').getBoundingClientRect(); return l.top < p.bottom - 80; });
    assert.ok(lead, 'the explanation is in the first screen of the card');
    await shot(page, 'kort-elev-mobil.png');
    // "Fleire val" is the sheet, with the sections one under the other
    await openSide(page, 'nestesteg');
    assert.equal(await sideOpen(page), true);
    assert.equal(await page.getAttribute('#moreBtn', 'aria-expanded'), 'true');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// ---------- Host mode ----------

test('host mode (?vising=faglogg): no rail, no "Linjer", "Fleire val" in the top bar', opts, async () => {
  const { page, errors, close } = await openMap(S2, [], { linjer: true });
  try {
    await goto(page, '?vising=faglogg');
    assert.equal(await visible(page, '#rail'), false, 'no rail');
    assert.equal(await railShown(page), false);
    assert.equal(await visible(page, '#levelBtns [data-level="linjer"]'), false, 'no Linjer button');
    assert.equal(await visible(page, '#linjer'), false);
    assert.equal(await page.getAttribute('#app', 'data-over'), 'kart', 'host mode draws on the zoom surface');
    assert.equal(await visible(page, '#moreBtn'), true, '"Fleire val" is in the top bar');
    assert.equal(await visible(page, '#setBtn'), true);
    await page.click('#moreBtn');
    assert.equal(await sideOpen(page), true);
    await shot(page, 'vertsmodus-brei.png');
    assert.deepEqual(errors.filter((e) => !/postMessage|parent/i.test(e)), []);
  } finally { await close(); }
});

// ---------- "Les stort" ----------

test('"Les stort": the card over the whole window with everything open; Escape and Back go back to the map with the card as it was', opts, async () => {
  const { page, errors, close } = await openMap(S2, [], { init: STUDENT });
  try {
    await evOn(page);
    const id = await pickNode(page);
    await selectId(page, id);
    await wait(page, 300);
    const n = await page.evaluate(() => history.length);
    await page.click('#panel [data-les]');
    await wait(page, 300);
    const box = await page.evaluate(() => { const r = document.getElementById('panel').getBoundingClientRect(); return { w: r.width, h: r.height, x: r.left, y: r.top }; });
    assert.deepEqual(box, { w: 1400, h: 900, x: 0, y: 0 }, 'the whole window');
    assert.equal(await page.getAttribute('#panel', 'role'), 'dialog');
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'H2', 'the focus is on the name');
    // the student's text, the example, "Pass på" and the curriculum are open; no folds for them, no tabs
    assert.equal(await page.locator('#panel .lead').count(), 1);
    assert.equal(await page.locator('#panel .passpaa').count(), 1, '"Pass på" open');
    assert.equal(await page.locator('#panel .fold[data-fold="misoppfatning"], #panel .fold[data-fold="km"], #panel .fold[data-fold="opnar"]').count(), 0);
    assert.ok(await page.locator('#panel .place .prow-post').count() <= 1, '"Opnar for" is in the place box');
    assert.equal(await page.locator('#panel .cardfoot .ev-btn').count(), 3, '"Eg kan dette" in the foot');
    // bigger text than the card
    assert.ok(await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#panel .lead')).fontSize) >= 20));
    assert.equal(await page.evaluate(() => history.length), n + 1, 'an entry of its own: Back closes it');
    await shot(page, 'les-stort-elev-brei.png');
    // a mark in the reading view is the same mark
    await page.click('#panel .cardfoot [data-ev="delvis"]');
    assert.equal(await page.getAttribute('#panel .cardfoot [data-ev="delvis"]', 'aria-checked'), 'true');
    assert.equal(await page.evaluate(() => document.getElementById('panel').classList.contains('les')), true, 'still reading');
    // a neighbour from the place box: the reading view follows
    const other = await page.getAttribute('#panel .place .pchip[data-goto]', 'data-goto');
    await page.click('#panel .place .pchip[data-goto]');
    await wait(page, 300);
    assert.equal(await sel(page), other);
    assert.equal(await page.evaluate(() => document.getElementById('panel').classList.contains('les')), true);
    // Escape: back to the map, the card is there
    await page.keyboard.press('Escape');
    await wait(page, 200);
    assert.equal(await page.evaluate(() => document.getElementById('panel').classList.contains('les')), false);
    assert.equal(await sel(page), other, 'the card stays');
    assert.equal(await page.evaluate(() => document.activeElement.hasAttribute('data-les')), true, 'the focus is back on "Les stort"');
    // Back closes it too
    await page.click('#panel [data-les]');
    await wait(page, 200);
    await page.goBack();
    await wait(page, 300);
    assert.equal(await page.evaluate(() => document.getElementById('panel').classList.contains('les')), false);
    assert.equal(await sel(page), other);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('"Les stort" for the teacher: the parts one after the other instead of tabs; on a phone the whole screen', opts, async () => {
  const { page, errors, close } = await openMap(S2);
  try {
    const id = await pickNode(page);
    await selectId(page, id);
    await page.click('#panel [data-les]');
    await wait(page, 300);
    assert.equal(await page.locator('#panel .cardtabs').count(), 0, 'no tabs');
    assert.deepEqual(await page.$$eval('#panel [data-del]', (els) => els.map((e) => e.dataset.del)), ['forklaring', 'doeme', 'misoppfatning', 'laereplan']);
    assert.equal(await page.locator('#panel .seg.textfor [data-textfor]').count(), 2, 'the choice of text stays');
    // Tab stays inside
    for (let i = 0; i < 40; i++) await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.getElementById('panel').contains(document.activeElement)), true, 'the focus stays in the reading view');
    await shot(page, 'les-stort-laerar-brei.png');
    await page.keyboard.press('Escape');
    assert.deepEqual(errors, []);
  } finally { await close(); }
  const phone = await openMap(S2, [], { init: STUDENT, ...PHONE });
  try {
    const id = await pickNode(phone.page);
    await selectId(phone.page, id);
    await phone.page.click('#panel [data-les]');
    await wait(phone.page, 300);
    const r = await phone.page.evaluate(() => { const b = document.getElementById('panel').getBoundingClientRect(); return [b.width, b.height]; });
    assert.deepEqual(r, [390, 844]);
    assert.equal(await phone.page.evaluate(() => document.documentElement.scrollWidth <= 390), true, 'nothing wider than the screen');
    await shot(phone.page, 'les-stort-elev-mobil.png');
    assert.deepEqual(phone.errors, []);
  } finally { await phone.close(); }
});

// ---------- every dot sits on its line ----------

// The centre of each dot against the centre of the track that its station draws (::before): across on a wide screen, down on a phone.
// Plain, chosen, neighbour and marked dots, the forkunnskap line (thinner, dashed) and the +N pill at the end of a wide line.
const offLine = (page) => page.evaluate(() => {
  const bad = [];
  document.querySelectorAll('#linjer .ln-stations > li').forEach((li) => {
    const t = getComputedStyle(li, '::before'), r = li.getBoundingClientRect(), d = li.querySelector('.ln-dot').getBoundingClientRect();
    const down = parseFloat(t.height) > parseFloat(t.width);
    const off = down ? d.left + d.width / 2 - (r.left + parseFloat(t.left) + parseFloat(t.width) / 2) : d.top + d.height / 2 - (r.top + parseFloat(t.top) + parseFloat(t.height) / 2);
    if (Math.abs(off) > 0.5) bad.push(`${li.querySelector('.ln-st').dataset.id} ${li.querySelector('.ln-st').className} ${off.toFixed(2)}`);
  });
  return bad;
});
for (const [name, o] of [['wide screen', {}], ['phone', PHONE]]) {
  test(`Linjer (${name}): every dot is centred on its line, also chosen, a neighbour and marked`, opts, async () => {
    const { page, errors, close } = await openMap(S2, [], { ...o, linjer: true });
    try {
      assert.deepEqual(await offLine(page), [], 'at the start');
      await page.evaluate(() => { const a = [...document.querySelectorAll('#linjer .ln-st')]; a[3].classList.add('ly-ev-heilt'); a[12].classList.add('ly-ev-delvis'); });
      assert.deepEqual(await offLine(page), [], 'marked ("Kva kan eg?"): a bigger dot');
      await page.click('#linjer .ln-st[data-id="S2/bestemt-integral"]');
      await page.waitForTimeout(500);
      assert.deepEqual(await offLine(page), [], 'a chosen station and its neighbours');
      if (!o.viewport) {
        const pill = await page.evaluate(() => [...document.querySelectorAll('#linjer .ln-line')].map((li) => {
          const m = li.querySelector('.ln-more'), d = li.querySelector('.ln-dot').getBoundingClientRect();
          if (!m) return 0;
          const b = m.getBoundingClientRect();
          return Math.abs(b.top + b.height / 2 - (d.top + d.height / 2));
        }));
        assert.ok(pill.every((x) => x <= 0.5), `the +N pill on the line: ${pill}`);
      }
      assert.deepEqual(errors, []);
    } finally { await close(); }
  });
}
