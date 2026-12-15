// The version of the viewer and the build id (build.mjs): versjon.json and kart.json carry `visning` (package.json) and `bygg`
// (7 hex digits over the inlined code); the same code gives the same id, a changed app.js a new one. Needs the node_modules of viewer/.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { viewerDir } from './browser.mjs';

const pkg = JSON.parse(fs.readFileSync(path.join(viewerDir, 'package.json'), 'utf8'));
const fixture = path.join(viewerDir, 'fixtures', 'DEMO-01.json');

function buildIn(dir, out) {
  execFileSync(process.execPath, ['build.mjs', `--out=${out}`, '--adresse=', '--offentlege=', fixture], { cwd: dir, stdio: 'pipe' });
  const flat = JSON.parse(fs.readFileSync(path.join(out, 'DEMO-01.versjon.json'), 'utf8'));
  const pub = JSON.parse(fs.readFileSync(path.join(out, 'publiser', 'demo-01', 'DEMO-01.versjon.json'), 'utf8'));
  const kart = JSON.parse(fs.readFileSync(path.join(out, 'publiser', 'kart.json'), 'utf8'));
  const html = fs.readFileSync(path.join(out, 'DEMO-01.html'), 'utf8');
  return { flat, pub, kart, html };
}

test('versjon.json and kart.json carry the viewer version and the build id; two builds give the same id', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fagkart-visning-'));
  try {
    const a = buildIn(viewerDir, path.join(tmp, 'a'));
    const b = buildIn(viewerDir, path.join(tmp, 'b'));
    assert.equal(a.flat.visning, pkg.version);
    assert.match(a.flat.bygg, /^[0-9a-f]{7}$/);
    assert.deepEqual(Object.keys(a.flat), ['kart', 'versjon', 'visning', 'bygg', 'fil']);
    // the page in publiser/ is built without rooms and comments: its own id, the one kart.json names
    assert.deepEqual({ ...a.pub, bygg: a.flat.bygg }, { ...a.flat, fil: 'index.html' });
    assert.match(a.pub.bygg, /^[0-9a-f]{7}$/);
    assert.equal(a.kart[0].visning, pkg.version);
    assert.equal(a.kart[0].bygg, a.pub.bygg);
    assert.equal(b.flat.bygg, a.flat.bygg, 'same code, same id');
    assert.ok(a.html.includes(`<meta name="fagkart-visning" content="${pkg.version}+${a.flat.bygg}">`));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('a changed app.js gives a new build id', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fagkart-visning-'));
  try {
    const copy = path.join(tmp, 'viewer');
    fs.mkdirSync(copy);
    for (const f of ['build.mjs', 'layout.mjs', 'temalayout.mjs', 'metrics.mjs', 'package.json']) if (fs.existsSync(path.join(viewerDir, f))) fs.copyFileSync(path.join(viewerDir, f), path.join(copy, f));
    fs.cpSync(path.join(viewerDir, 'src'), path.join(copy, 'src'), { recursive: true });
    fs.cpSync(path.join(viewerDir, 'fixtures'), path.join(copy, 'fixtures'), { recursive: true });
    fs.symlinkSync(path.join(viewerDir, 'node_modules'), path.join(copy, 'node_modules'));
    const before = buildIn(copy, path.join(tmp, 'a')).flat.bygg;
    fs.appendFileSync(path.join(copy, 'src', 'app.js'), '\n// changed\n');
    const after = buildIn(copy, path.join(tmp, 'b')).flat.bygg;
    assert.notEqual(after, before);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
