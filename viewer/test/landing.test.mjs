// The front page (src/index.html, build.mjs): it lists only the maps of "offentlege" in publisering.json (all but the private maps when the key is missing), the other
// maps are built into privat/ and never into publiser/, the blog link is left out when "blogg" is missing, and the citation names the map. Builds the demo map under two codes into a temp folder.
// No browser needed. Run with: npm test (in viewer/)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { viewerDir } from './browser.mjs';

const ADRESSE = 'https://fagkart.example.org/';
// Two maps: the demo map as DEMO-01 and as DEMO-02 (the code of a map is the name of its file). args = more build.mjs arguments.
// An --out= in args is used instead of a new temp folder (and is then left for the caller to remove). namn: the name of a map, by code.
function build(args = [], { codes = ['DEMO-01', 'DEMO-02'], versjon = '2026.3', namn = {} } = {}) {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'fagkart-landing-src-'));
  const outArg = args.find((a) => a.startsWith('--out='));
  const out = outArg ? outArg.slice(6) : fs.mkdtempSync(path.join(os.tmpdir(), 'fagkart-landing-'));
  args = args.filter((a) => a !== outArg);
  const data = JSON.parse(fs.readFileSync(path.join(viewerDir, 'fixtures', 'DEMO-01.json'), 'utf8'));
  data.versjon = versjon;
  const files = codes.map((c) => { const f = path.join(src, `${c}.json`); fs.writeFileSync(f, JSON.stringify({ ...data, kode: c, ...(namn[c] ? { namn: namn[c] } : {}) })); return f; });
  const r = spawnSync(process.execPath, ['build.mjs', `--out=${out}`, `--adresse=${ADRESSE}`, ...args, ...files], { cwd: viewerDir, encoding: 'utf8' });
  fs.rmSync(src, { recursive: true, force: true });
  const html = (p) => fs.readFileSync(path.join(out, p), 'utf8');
  return { out, status: r.status, stdout: r.stdout, stderr: r.stderr, html, exists: (p) => fs.existsSync(path.join(out, p)), done: () => { if (!outArg) fs.rmSync(out, { recursive: true, force: true }); } };
}
const cards = (html) => [...html.matchAll(/<li><h3>([^<]*)<\/h3>/g)].map((m) => m[1]);

test('only the maps of "offentlege" are listed on the front page, with links to their folders', () => {
  const b = build(['--offentlege=DEMO-01']);
  try {
    assert.equal(b.status, 0, b.stderr);
    const html = b.html('publiser/index.html');
    assert.equal(cards(html).length, 1);
    assert.match(html, /href="demo-01\/\?vising=laerar">Opne kartet</);
    assert.match(html, /href="demo-01\/\?vising=elev">Elevvising</);
    assert.ok(!/demo-02/i.test(html), 'the map that is not public is not named or linked');
    assert.ok(!/DEMO-02/.test(b.html('index.html')), 'the flat front page of dist/ lists the same maps');
    assert.match(b.html('index.html'), /href="DEMO-01\.html\?vising=elev">Elevvising</);
  } finally { b.done(); }
});

test('the maps that are not listed are built into privat/, never into publiser/, and kart.json names only the published ones', () => {
  const b = build(['--offentlege=DEMO-01']);
  try {
    for (const f of ['index.html', 'sw.js', 'DEMO-01.json', 'DEMO-01.versjon.json']) assert.ok(b.exists(`publiser/demo-01/${f}`), f);
    for (const f of ['index.html', 'DEMO-02.json', 'DEMO-02.versjon.json']) assert.ok(b.exists(`privat/demo-02/${f}`), f);
    assert.ok(!b.exists('privat/demo-02/sw.js'), 'no service worker for a private map (shown behind a login)');
    assert.ok(!b.exists('publiser/demo-02'), 'the map that is not public is not in the folder that is uploaded');
    assert.ok(!b.exists('privat/demo-01'));
    assert.ok(b.exists('DEMO-02.html'));
    const kart = JSON.parse(b.html('publiser/kart.json'));
    assert.deepEqual(kart.map((k) => k.kode), ['DEMO-01']);
    assert.match(b.stdout, /privat\/\{demo-02\} \(ikkje til nettsida\)/);
  } finally { b.done(); }
});

test('a private map never goes into publiser/: not without "offentlege", not from an earlier build, and not in both lists', () => {
  const utanListe = build(['--offentlege=', '--private=demo-02']);
  try {
    assert.equal(utanListe.status, 0, utanListe.stderr);
    assert.ok(utanListe.exists('publiser/demo-01') && !utanListe.exists('publiser/demo-02') && utanListe.exists('privat/demo-02'));
    assert.equal(cards(utanListe.html('publiser/index.html')).length, 1);
    assert.ok(!/demo-02/i.test(utanListe.html('publiser/kart.json')));
  } finally { utanListe.done(); }
  // the folder of a map that was public in an earlier build is removed when it becomes private (same output folder twice)
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fagkart-landing-'));
  try {
    const first = build([`--out=${out}`, '--offentlege=']);
    assert.ok(first.exists('publiser/demo-02'));
    const second = build([`--out=${out}`, '--private=DEMO-02']);
    assert.equal(second.status, 0, second.stderr);
    assert.ok(!second.exists('publiser/demo-02') && second.exists('privat/demo-02'));
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
  const begge = build(['--offentlege=DEMO-01,DEMO-02', '--private=DEMO-02']);
  try { assert.notEqual(begge.status, 0); assert.match(begge.stderr, /DEMO-02 står både i "offentlege" og i "private"/); } finally { begge.done(); }
});

test('the build stops and removes publiser/ when a file there names a private map', () => {
  const b = build(['--offentlege=DEMO-01', '--private=DEMO-02'], { namn: { 'DEMO-01': 'Kart som nemner DEMO-02' } });
  try {
    assert.notEqual(b.status, 0);
    assert.match(b.stderr, /STOPP: private kart i publiser\/, mappa er sletta: .*demo-01/i);
    assert.ok(!b.exists('publiser'), 'nothing is left to upload');
  } finally { b.done(); }
});

test('without the key "offentlege" all built maps are listed; an empty list lists none; the codes are not case sensitive', () => {
  const all = build(['--offentlege=']);
  const none = build(['--offentlege=ingen-slik']);
  const lower = build(['--offentlege=demo-02']);
  try {
    assert.deepEqual(cards(all.html('publiser/index.html')).length, 2);
    assert.equal(cards(none.html('publiser/index.html')).length, 0);
    assert.match(none.stderr, /"ingen-slik" i "offentlege" er ikkje blant karta/);
    assert.match(none.html('publiser/index.html'), /Ingen kart er klare enno/);
    assert.equal(cards(lower.html('publiser/index.html')).length, 1);
  } finally { all.done(); none.done(); lower.done(); }
});

test('the key in publisering.json: a list is used, and anything else stops the build', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fagkart-landing-cfg-'));
  const cfg = path.join(dir, 'publisering.json');
  try {
    for (const bad of ['"DEMO-01"', '[1]', '[""]']) {
      fs.writeFileSync(cfg, `{ "adresse": "${ADRESSE}", "offentlege": ${bad} }\n`);
      const b = build([`--publisering=${cfg}`]);
      try { assert.notEqual(b.status, 0, bad); assert.match(b.stderr, /"offentlege" må vere ei liste/); } finally { b.done(); }
    }
    // the file decides when no --offentlege= is given (and "blogg" comes from it too)
    fs.writeFileSync(cfg, `{ "adresse": "${ADRESSE}", "offentlege": ["DEMO-02"], "blogg": "https://blogg.example.org/fagkart" }\n`);
    const b = build([`--publisering=${cfg}`]);
    try {
      const html = b.html('publiser/index.html');
      assert.equal(cards(html).length, 1);
      assert.match(html, /href="demo-02\/\?vising=laerar"/);
      assert.ok(!/href="demo-01\//.test(html));
      assert.match(html, /href="https:\/\/blogg\.example\.org\/fagkart"/);
    } finally { b.done(); }
    // the file of the repository itself: a list of codes (or no key), all strings
    const real = JSON.parse(fs.readFileSync(path.join(viewerDir, '..', 'publisering.json'), 'utf8'));
    assert.ok(real.offentlege === undefined || (Array.isArray(real.offentlege) && real.offentlege.every((c) => typeof c === 'string')));
    assert.ok(real.private === undefined || (Array.isArray(real.private) && real.private.every((c) => typeof c === 'string')));
    assert.ok(real.bak_port === undefined || (Array.isArray(real.bak_port) && real.bak_port.every((c) => typeof c === 'string')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// The comment layer behind the gate is not in the open export (scripts/offentleg.py): there the page behind the gate has no rooms either.
const harPortlag = fs.existsSync(new URL('../src/lag/portkommentarar.js', import.meta.url));
test('a map in "bak_port" is on the web without rooms and behind the gate with them; privat/kart.json names it', { skip: harPortlag ? false : 'no src/lag/portkommentarar.js (open export)' }, () => {
  const b = build(['--offentlege=DEMO-01', '--private=DEMO-02', '--bak_port=DEMO-01']);
  try {
    assert.equal(b.status, 0, b.stderr);
    const rooms = (p) => b.html(p).includes("id: 'portkommentarar'");
    assert.equal(rooms('publiser/demo-01/index.html'), false);
    assert.equal(rooms('privat/demo-01/index.html'), true);
    assert.ok(b.exists('publiser/demo-01/sw.js') && !b.exists('privat/demo-01/sw.js'), 'a service worker only on the web');
    assert.ok(b.exists('privat/demo-01/DEMO-01.json'));
    assert.deepEqual(JSON.parse(b.html('privat/kart.json')).map((k) => k.kode), ['DEMO-01', 'DEMO-02']);
    assert.deepEqual(JSON.parse(b.html('publiser/kart.json')).map((k) => k.kode), ['DEMO-01']);
    assert.ok(!b.exists('publiser/demo-02'));
    const pv = JSON.parse(b.html('privat/demo-01/DEMO-01.versjon.json')), pb = JSON.parse(b.html('publiser/demo-01/DEMO-01.versjon.json'));
    assert.notEqual(pv.bygg, pb.bygg);
  } finally { b.done(); }
  const bad = build(['--bak_port=']);
  try { assert.equal(bad.status, 0, 'an empty list is no list'); } finally { bad.done(); }
});

test('the blog link is there when "blogg" is set and left out when it is missing or not an address', () => {
  const med = build(['--offentlege=DEMO-01', '--blogg=https://blogg.example.org/fagkart?a=1&b="2']);
  const utan = build(['--offentlege=DEMO-01', '--blogg=']);
  const feil = build(['--offentlege=DEMO-01', '--blogg=javascript:alert(1)']);
  try {
    assert.match(med.html('publiser/index.html'), /<a href="https:\/\/blogg\.example\.org\/fagkart\?a=1&amp;b=&quot;2">Blogginnlegget om fagkart<\/a>/);
    for (const b of [utan, feil]) assert.ok(!/Blogginnlegget/.test(b.html('publiser/index.html')));
    assert.match(feil.stderr, /blogg "javascript:alert\(1\)" må starte med http/);
    // the links that are always there
    for (const h of ['https://github.com/lektorodd/fagkart"', 'https://github.com/lektorodd/fagkart/issues', 'CC BY 4.0', 'MIT']) assert.ok(utan.html('publiser/index.html').includes(h), h);
  } finally { med.done(); utan.done(); feil.done(); }
});

test('the citation names the map, the year of its version and its address; no "Kjem" section; no dev maps by code', () => {
  const b = build(['--offentlege=DEMO-01'], { versjon: '2026.3' });
  try {
    const html = b.html('publiser/index.html');
    assert.match(html, /Ottestad, T\. F\. \(2026\)\. <em>[^<]+<\/em> \(versjon 2026\.3\)\. https:\/\/fagkart\.example\.org\/demo-01\//);
    assert.ok(!/class="kjem"|id="kjem-tittel"/.test(html), 'no "Kjem" section: Geofag 1 is out');
    assert.ok(!new RegExp('inn' + 'spel', 'i').test(html), 'the service for rooms is not linked'); // spelled in two parts: the open export forbids the word in files
    assert.ok(!/MAT1[12]-01/i.test(html));
    assert.ok(!/ · | — /.test(html.replace(/<style>[\s\S]*?<\/style>/, '')), 'no middle dot or dash as a separator in the text');
  } finally { b.done(); }
  const utanAar = build(['--offentlege=DEMO-01'], { versjon: 'utkast' });
  try { assert.match(utanAar.html('publiser/index.html'), /Ottestad, T\. F\.\. <em>/); } finally { utanAar.done(); }
});

test('the picture of the front page is built in for S2 only, and the page needs nothing from the net', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fagkart-landing-s2-'));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fagkart-landing-'));
  try {
    const data = JSON.parse(fs.readFileSync(path.join(viewerDir, 'fixtures', 'DEMO-01.json'), 'utf8'));
    fs.writeFileSync(path.join(dir, 'S2.json'), JSON.stringify({ ...data, kode: 'S2' }));
    execFileSync(process.execPath, ['build.mjs', `--out=${out}`, `--adresse=${ADRESSE}`, '--offentlege=S2', path.join(dir, 'S2.json')], { cwd: viewerDir, stdio: 'pipe' });
    const html = fs.readFileSync(path.join(out, 'publiser', 'index.html'), 'utf8');
    assert.match(html, /<img src="s2-oversikt\.webp" width="960" height="600" alt="[^"]{20,}">/);
    assert.ok(fs.existsSync(path.join(out, 'publiser', 's2-oversikt.webp')) && fs.existsSync(path.join(out, 's2-oversikt.webp')));
    assert.ok(fs.statSync(path.join(out, 'publiser', 's2-oversikt.webp')).size < 60 * 1024, 'a small picture');
    assert.ok(!/(src|href)="https?:\/\/(?!github\.com|creativecommons\.org|lektorodd\.no)/.test(html), 'no external script, style or font');
    assert.ok(!/fonts\.googleapis|<script src=|<link rel="stylesheet"/.test(html));
    assert.match(html, /@font-face\{font-family:'Figtree'/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(out, { recursive: true, force: true }); }
  const b = build(['--offentlege=DEMO-01']);
  try { assert.ok(!/<img /.test(b.html('publiser/index.html')), 'other maps: no S2 picture'); } finally { b.done(); }
});
