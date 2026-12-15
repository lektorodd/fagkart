// Tests for the line map (src/linjekart.js): the order of the stations and the ties to other temaa. Run with: npm test (in viewer/)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lineMap, lineNeighbours, applyHyphens } from '../src/linjekart.js';
import { makeGraph, reach } from '../src/graph.js';

const here = path.dirname(fileURLToPath(import.meta.url));

test('the stations follow the prerequisites, ties in the order of the map', () => {
  // c builds on a, b is free: a before c, b keeps its place between them by the order of the map
  const pre = { a: [], b: [], c: ['a'], d: ['x'] };
  const before = (id) => new Set({ a: [], b: [], c: ['a'], d: ['x'] }[id]);
  const map = lineMap([{ cid: 'T', ids: ['c', 'b', 'a'] }, { cid: 'U', ids: ['d'] }, { cid: 'X', ids: ['x'] }], before, (id) => pre[id] || [], (id) => ({ a: 'T', b: 'T', c: 'T', d: 'U', x: 'X' }[id]));
  assert.deepEqual(map[0].stations.map((s) => s.id), ['b', 'a', 'c']);
  assert.deepEqual(map[1].stations[0].deps, ['X'], 'd builds on the line X');
  assert.deepEqual(map[0].stations.map((s) => s.deps), [[], [], []]);
});

test('a tema that is not a line is no dependency', () => {
  const map = lineMap([{ cid: 'U', ids: ['d'] }], () => new Set(), () => ['x'], (id) => (id === 'x' ? 'gone' : 'U'));
  assert.deepEqual(map[0].stations[0].deps, []);
});

test('a cycle still gives every station once', () => {
  const before = (id) => new Set({ a: ['b'], b: ['a'] }[id]);
  const map = lineMap([{ cid: 'T', ids: ['a', 'b'] }], before, () => [], () => 'T');
  assert.deepEqual(map[0].stations.map((s) => s.id).sort(), ['a', 'b']);
});

test('neighbours of a station: before and after it, only stations', () => {
  const pre = { a: [], c: ['a', 'z'], e: ['c'] };
  const map = [{ cid: 'T', stations: [{ id: 'a' }, { id: 'c' }, { id: 'e' }] }];
  assert.deepEqual(lineNeighbours(map, 'c', (id) => pre[id] || []), { pre: ['a'], post: ['e'] });
});

test('S2: every level 1 node is a station once, and the order never puts a prerequisite after what builds on it', { skip: !fs.existsSync(path.join(here, '..', '..', 'dist', 'S2.json')) }, () => {
  const data = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'dist', 'S2.json'), 'utf8'));
  const layout = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'dist', 'S2.layout.json'), 'utf8')).layout;
  const byId = new Map(data.nodar.map((n) => [n.id, n]));
  const groupOf = (id) => (byId.get(id).forkunnskap ? 'forkunnskap' : byId.get(id).klynge);
  const g = makeGraph(data.nodar.map((n) => n.id), data.kantar);
  const l1 = Object.entries(layout.nodes).filter(([, p]) => p.l === 1).map(([id]) => id);
  const cids = ['forkunnskap', ...data.klyngjer.map((k) => k.id)].filter((c, i, a) => a.indexOf(c) === i);
  const lines = cids.map((cid) => ({ cid, ids: data.nodar.map((n) => n.id).filter((id) => l1.includes(id) && groupOf(id) === cid) })).filter((l) => l.ids.length);
  const pre = (id) => data.oversiktskantar.filter((k) => k.fra === id).map((k) => k.til);
  const map = lineMap(lines, (id) => new Set(reach(g, [id])), pre, groupOf);
  const all = map.flatMap((l) => l.stations.map((s) => s.id));
  assert.equal(all.length, l1.length);
  assert.equal(new Set(all).size, l1.length);
  for (const l of map) {
    const ids = l.stations.map((s) => s.id);
    ids.forEach((b, j) => ids.slice(j + 1).forEach((later) => assert.ok(!reach(g, [b]).includes(later), `${later} comes after ${b}, which builds on it`)));
  }
  const fund = map.find((l) => l.cid === 'integrasjon').stations.find((s) => s.id === 'S2/bestemt-integral');
  assert.deepEqual(fund.deps, ['forkunnskap'], 'the definite integral builds on grenseverdi, a forkunnskap');
});

test('applyHyphens: the words of the dictionary get their soft hyphens, maths and unknown words stay as they are', () => {
  const S = '­', dict = { Punktestimat: `Punk${S}tes${S}ti${S}mat`, Nullhypotese: `Null${S}hy${S}po${S}te${S}se` };
  assert.equal(applyHyphens('Punktestimat', dict), `Punk${S}tes${S}ti${S}mat`);
  assert.equal(applyHyphens('Nullhypotese og alternativ', dict), `Null${S}hy${S}po${S}te${S}se og alternativ`);
  assert.equal(applyHyphens('Punktestimat for $\\mathrm{Punktestimat}$', dict), `Punk${S}tes${S}ti${S}mat for $\\mathrm{Punktestimat}$`);
  assert.equal(applyHyphens('Punktestimat', null), 'Punktestimat');
});
