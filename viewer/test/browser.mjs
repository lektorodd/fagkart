// Helper for the browser tests: builds one map with build.mjs into a temp folder and opens it in Chromium (playwright-core).
// The tests are skipped when no Chromium is installed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const viewerDir = path.join(here, '..');
export const chromiumPath = process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium';
export const skip = fs.existsSync(chromiumPath) ? false : `no Chromium at ${chromiumPath}`;

// The walk-throughs (src/gjennomgang.js; student and teacher) would cover the page in the tests: these tests start as if it was done.
// Pass opts.gjennomgang = true to see it. Browser contexts that a test makes itself: await ctx.addInitScript(TOUR_DONE).
export const TOUR_DONE = "try { localStorage.setItem('fagkart.gjennomgang', 'ferdig'); localStorage.setItem('fagkart.gjennomgang.laerar', 'ferdig'); localStorage.setItem('fagkart.gjennomgang.linjer', 'ferdig'); } catch (e) {}";
// The overview starts as the line map (Linjer). Most tests are about the zoom surface: they start there, as a viewer who chose "Kart".
// Pass opts.linjer = true to start on the line map. Browser contexts that a test makes itself: await ctx.addInitScript(KART_FIRST).
export const KART_FIRST = "try { if (!localStorage.getItem('fagkart.oversikt')) localStorage.setItem('fagkart.oversikt', 'kart'); } catch (e) {}";

// jsonPath is relative to viewer/; extra = more build.mjs arguments (--lag=…); opts.viewport / opts.colorScheme / opts.reducedMotion / opts.init (a script that runs before the page) / opts.linjer (start on the line map) for the page
export async function openMap(jsonPath, extra = [], opts = {}) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fagkart-test-'));
  const code = path.basename(jsonPath, '.json');
  // --adresse= (empty) overrides publisering.json: a test page never asks the real server about versions
  execFileSync(process.execPath, ['build.mjs', `--out=${out}`, '--adresse=', ...extra, jsonPath], { cwd: viewerDir, stdio: 'pipe' });
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox', '--allow-file-access-from-files'] });
  const close = async () => { await browser.close(); fs.rmSync(out, { recursive: true, force: true }); };
  try {
    const page = await browser.newPage({ viewport: opts.viewport || { width: 1400, height: 900 }, colorScheme: opts.colorScheme || 'light', reducedMotion: opts.reducedMotion || 'no-preference' });
    if (!opts.gjennomgang) await page.addInitScript(TOUR_DONE);
    if (!opts.linjer) await page.addInitScript(KART_FIRST);
    if (opts.init) await page.addInitScript(opts.init);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(m.text()); });
    await page.goto(pathToFileURL(path.join(out, `${code}.html`)).href);
    await page.waitForSelector('html[data-ready="1"]');
    await page.waitForTimeout(300);
    return { page, errors, close };
  } catch (e) { await close(); throw e; }
}

// The side panel (#side), as the screen offers it. On a wide screen the tool rail (#rail) opens one section at a time, beside the map; on a
// narrow screen "Meny" opens it all as a sheet; in host mode "Fleire val" (tools and finders) and the cog (settings) open it as a drop-down.
// key: the id of a layer with a section (eigenvurdering, nestesteg, stiar, markering, kommentarar …), the id of a core section (filterSec,
// kmSec, allSec), or 'innstillingar' for the settings (Vising, the file buttons of the marks, the poster). The section is open afterwards.
export const railShown = (page) => page.evaluate(() => { const r = document.getElementById('rail'); return !!r && getComputedStyle(r).display !== 'none'; });
export const sideOpen = (page) => page.evaluate(() => document.getElementById('app').dataset.more === 'open');
export async function openSide(page, key = 'innstillingar', opts = {}) {
  const press = (sel) => (opts.tap ? page.tap(sel) : page.click(sel));
  const host = await page.evaluate(() => 'host' in document.getElementById('app').dataset);
  if (await railShown(page)) {
    const finn = ['filterSec', 'kmSec', 'allSec'].includes(key); // the finders share one button, "Finn"
    const sel = `#rail [data-rail-for="${key === 'visningSec' ? 'innstillingar' : finn ? 'finn' : key}"]`;
    if ((await page.getAttribute(sel, 'aria-expanded')) !== 'true') await press(sel);
    if (finn) await page.evaluate((k) => { document.getElementById(k).open = true; }, key);
  } else {
    // a phone: "Meny" has every section; host mode keeps "Fleire val" and the cog
    const btn = host && (key === 'innstillingar' || key === 'visningSec' || key === 'eigenvurdering-fil') ? '#setBtn' : '#moreBtn';
    if ((await page.getAttribute(btn, 'aria-expanded')) !== 'true') await press(btn);
    const sec = key === 'innstillingar' ? 'visningSec' : key;
    // a closed section in "Meny" opens with a tap on its heading, as a person does (a layer may answer that tap, as Markering does)
    if (!host && await page.evaluate((k) => { const s = document.querySelector(`#side > .sec[data-layer="${k}"]`) || document.getElementById(k); return !!s && s.tagName === 'DETAILS' && !s.open; }, sec)) {
      const target = await page.$(`#side > .sec[data-layer="${sec}"] > summary`) || await page.$(`#side > #${sec} > summary`);
      if (target) { await target.scrollIntoViewIfNeeded(); await (opts.tap ? target.tap() : target.click()); }
    }
    await page.evaluate((k) => { const s = document.querySelector(`#side .sec[data-layer="${k}"]`) || document.getElementById(k); if (s && s.tagName === 'DETAILS') { s.open = true; s.scrollIntoView({ block: 'start' }); } }, sec);
  }
  // the rare switches of "Vising" are folded: open the fold, so a test can reach them
  if (key === 'innstillingar' || key === 'visningSec') await page.evaluate(() => { const f = document.getElementById('vFold'); if (f) f.open = true; });
  await page.waitForTimeout(200);
}
// "Lukk" in the head of the panel beside the map (a tool, not an overlay: Escape closes it only from inside it); Escape for the drop-down
// and the sheet. Either way the focus goes back to the button that opened it.
export async function closeSide(page) {
  if (!(await sideOpen(page))) return;
  if (await railShown(page)) await page.click('#moreClose'); else await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
}
// "Vis kartet for: Lærar | Elev" is in "Vising": open it, pick, close it again
export async function pickMode(page, m) {
  await openSide(page, 'innstillingar');
  await page.click(`#modeSeg [data-mode="${m}"]`);
  await closeSide(page);
}
// the switch is offered (not the student link, not host mode)
export const modeShown = (page) => page.evaluate(() => !document.getElementById('modeRow').hidden);
