// "Fleire val" and the cog: the groups of the side panel, the words in it at the start, and a layer that places itself through `group`.
// Skipped when no Chromium is installed. Run with: npm test (in viewer/)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openMap, skip, viewerDir } from './browser.mjs';
import { realMaps } from './kart.mjs';

const hasMaps = realMaps.length > 0 && realMaps.every((k) => fs.existsSync(path.join(viewerDir, '..', 'dist', `${k}.json`)));
const opts = { skip: skip || (hasMaps ? false : 'no dist/<map>.json') };
const PHONE = { viewport: { width: 390, height: 844 } }; // "Fleire val" and the cog are the panel of a narrow screen; a wide screen has the rail (below)
const demo = (extra, o) => openMap('fixtures/DEMO-01.json', extra, o);
const visible = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); return getComputedStyle(e).display !== 'none' && !e.hidden && r.width > 0 && r.height > 0; }, sel);
// the sections that are on show in the panel, by layer id or core id
const shown = (page) => page.evaluate(() => [...document.querySelectorAll('#side > .sec, #side > .morefoot')].filter((e) => getComputedStyle(e).display !== 'none' && !e.hidden).map((e) => e.dataset.layer || e.id || e.className.split(' ')[0]));
// the words the panel shows at the start (the lists of everything and of goals are closed, the section of a layer is not a list)
const words = (page) => page.evaluate(() => document.getElementById('side').innerText.split(/\s+/).filter(Boolean).length);
const student = (page) => page.evaluate(() => { document.querySelector('#modeSeg [data-mode="elev"]').click(); });

for (const code of realMaps) {
  test(`${code}: words in "Fleire val" at the start, student under 120 and teacher under 150`, opts, async () => {
    const { page, errors, close } = await openMap(path.join('..', 'dist', `${code}.json`), [], PHONE);
    try {
      await page.click('#moreBtn');
      const teacher = await words(page);
      assert.ok(teacher < 150, `teacher: ${teacher} words`);
      await page.keyboard.press('Escape');
      await student(page);
      await page.click('#moreBtn');
      const elev = await words(page);
      assert.ok(elev < 120, `student: ${elev} words`);
      assert.deepEqual(errors, []);
    } finally { await close(); }
  });
}

test('the cog opens the settings alone; "Fleire val" has no settings; the student view has no teacher section', opts, async () => {
  const { page, errors, close } = await openMap(path.join('..', 'dist', `${realMaps.at(-1)}.json`), [], PHONE);
  try {
    assert.equal(await page.getAttribute('#setBtn', 'aria-label'), 'Innstillingar');
    await page.click('#setBtn');
    assert.deepEqual((await shown(page)).filter((s) => s !== 'morefoot'), ['visningSec']);
    assert.equal(await page.getAttribute('#setBtn', 'aria-expanded'), 'true');
    assert.equal(await page.getAttribute('#moreBtn', 'aria-expanded'), 'false');
    assert.equal(await visible(page, '#tekstSeg'), true, 'the text size is one tap from the cog');
    assert.equal(await page.textContent('#moreTitle'), 'Innstillingar');
    // the cog again closes it; "Fleire val" opens the other group
    await page.click('#setBtn');
    assert.equal(await visible(page, '#side'), false);
    await page.click('#moreBtn');
    assert.ok(!(await shown(page)).includes('visningSec'));
    assert.equal(await visible(page, '#tekstSeg'), false);
    assert.equal(await page.textContent('#moreTitle'), 'Fleire val');
    // teacher view: Markering first
    assert.equal((await shown(page))[0], 'markering');
    await page.keyboard.press('Escape');
    await student(page);
    await page.click('#moreBtn');
    const stud = await shown(page);
    assert.equal(stud[0], 'eigenvurdering');
    assert.ok(!stud.includes('markering'), 'no teacher section in the student view');
    await page.keyboard.press('Escape');
    // the file buttons of the markings are under the cog in the student view
    await page.click('#setBtn');
    assert.deepEqual((await shown(page)).filter((s) => s !== 'morefoot'), ['visningSec', 'eigenvurdering-fil']);
    assert.equal(await visible(page, '[data-ev-act="ned"]'), true);
    assert.equal(await visible(page, '[data-ev-act="opne"]'), true);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('a layer with group places itself without a change in the core, and `button` opens its section alone', opts, async () => {
  const { page, errors, close } = await demo(['--lag=test/lag/gruppelag.js'], PHONE);
  try {
    await page.click('#moreBtn');
    const val = await shown(page);
    assert.ok(val.includes('gr-verktoy') && val.includes('gr-finn') && !val.includes('gr-innst'));
    assert.ok(val.indexOf('gr-verktoy') < val.indexOf('filterSec'), 'tools come before the finders');
    assert.ok(val.indexOf('filterSec') < val.indexOf('gr-finn'), 'a finder comes after the core finders');
    await page.keyboard.press('Escape');
    await page.click('#setBtn');
    const inst = await shown(page);
    assert.deepEqual(inst.filter((s) => s !== 'morefoot'), ['visningSec', 'gr-innst']);
    await page.click('#setBtn');
    // its own button: only that section
    assert.equal(await page.textContent('#layerBtns [data-layer-btn="gr-verktoy"]'), 'Mitt verktøy');
    assert.equal(await page.locator('#layerBtns [data-layer-btn="gr-finn"]').count(), 0, 'only tools get a button');
    await page.click('[data-layer-btn="gr-verktoy"]');
    assert.deepEqual(await shown(page), ['gr-verktoy']);
    assert.equal(await page.textContent('#moreTitle'), 'Verktøy-lag');
    await page.keyboard.press('Escape');
    assert.equal(await visible(page, '#side'), false);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.layerBtn), 'gr-verktoy', 'the focus goes back to the button');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// The same on a wide screen: the rail has one button per section, "Vising" opens the settings group, and a button opens its section alone
test('wide screen: the rail opens the settings and a layer section alone; the student view has no teacher button', opts, async () => {
  const { page, errors, close } = await demo(['--lag=test/lag/gruppelag.js']);
  try {
    assert.equal(await visible(page, '#rail'), true);
    assert.equal(await visible(page, '#moreBtn'), false, '"Fleire val" is not on a wide screen');
    assert.equal(await visible(page, '#setBtn'), false);
    await page.click('#rail [data-rail-for="innstillingar"]');
    assert.deepEqual((await shown(page)).filter((s) => s !== 'morefoot'), ['visningSec', 'gr-innst']);
    assert.equal(await page.getAttribute('#rail [data-rail-for="innstillingar"]', 'aria-expanded'), 'true');
    assert.equal(await visible(page, '#tekstSeg'), true);
    await page.click('#rail [data-rail-for="innstillingar"]');
    assert.equal(await visible(page, '#side'), false);
    await page.click('#rail [data-rail-for="gr-verktoy"]');
    assert.deepEqual(await shown(page), ['gr-verktoy']);
    assert.equal(await page.textContent('#moreTitle'), 'Verktøy-lag');
    assert.equal(await visible(page, '#rail [data-rail-for="gr-innst"]'), false, 'a settings layer has no button of its own');
    // the panel is no overlay: Escape with the focus on the map leaves it, Escape from inside it closes it
    await page.locator('#cy').focus();
    await page.keyboard.press('Escape');
    assert.equal(await visible(page, '#side'), true, 'Escape outside the panel leaves it open');
    await page.focus('#moreClose');
    await page.keyboard.press('Escape');
    assert.equal(await visible(page, '#side'), false);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.railFor), 'gr-verktoy', 'the focus goes back to the rail button');
    assert.equal(await visible(page, '#rail [data-rail-for="eigenvurdering"]'), false, 'teacher view: no student button');
    assert.equal(await visible(page, '#rail [data-rail-for="markering"]'), true);
    await student(page);
    assert.equal(await visible(page, '#rail [data-rail-for="markering"]'), false, 'student view: no teacher button');
    assert.equal(await visible(page, '#rail [data-rail-for="eigenvurdering"]'), true);
    await page.click('#rail [data-rail-for="innstillingar"]');
    assert.ok((await shown(page)).includes('eigenvurdering-fil'), 'the file buttons of the marks are under "Vising"');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});
