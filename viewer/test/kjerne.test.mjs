// "Berre kjernen" in the build (oppgåve 22): temaMembers with berreKjerne, and the layout carries temaKjerne only when there is level 2 to hide.
import test from 'node:test';
import assert from 'node:assert/strict';
import { temaMembers } from '../src/kartkantar.js';
import { hasLevel2 } from '../layout.mjs';

const n = (id, klynge, nivaa, extra = {}) => ({ id, namn: id, type: 'omgrep', klynge, nivaa, ...extra });
const data = {
  nodar: [n('a', 'x', 1), n('b', 'x', 2), n('c', 'x', 1), n('d', 'y', 1), n('e', 'y', 2), { id: 'km01', type: 'kompetansemaal', namn: 'km01' }],
  // a -> b -> c inside x (c builds on b builds on a); d builds on e, e builds on c
  kantar: [{ fra: 'b', til: 'a', type: 'byggjer_paa' }, { fra: 'c', til: 'b', type: 'byggjer_paa' }, { fra: 'e', til: 'c', type: 'byggjer_paa' }, { fra: 'd', til: 'e', type: 'byggjer_paa' }],
  // the overview: the chains through the level 2 nodes drawn together
  oversiktskantar: [{ fra: 'c', til: 'a', type: 'byggjer_paa' }, { fra: 'd', til: 'c', type: 'byggjer_paa' }],
};

test('temaMembers without berreKjerne: level 1 and 2, the real arrows', () => {
  const M = temaMembers(data, 'x');
  assert.deepEqual(M.own.sort(), ['a', 'b', 'c']);
  assert.deepEqual(M.after, ['e']);
  assert.ok(M.edges.every((e) => e.key.startsWith('e')));
});

test('temaMembers with berreKjerne: level 1 only, the overview arrows, level 1 grey neighbours', () => {
  const M = temaMembers(data, 'x', { berreKjerne: true });
  assert.deepEqual(M.own.sort(), ['a', 'c']);
  assert.deepEqual(M.after, ['d']);
  assert.deepEqual(M.edges.map((e) => e.key).sort(), ['o0', 'o1']);
  assert.ok(M.edges.every((e) => e.key.startsWith('o')));
});

test('a flat map (no nivaa, no oversiktskantar) has nothing to hide', () => {
  const flat = { nodar: [{ id: 'a', type: 'omgrep', klynge: 'x' }, { id: 'b', type: 'omgrep', klynge: 'x' }], kantar: [] };
  assert.equal(hasLevel2(flat), false);
  assert.equal(hasLevel2(data), true);
  assert.deepEqual(temaMembers(flat, 'x', { berreKjerne: true }).own.sort(), ['a', 'b']);
});
