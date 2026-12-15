// Pure helpers for the tema (klynge) boxes of the zoom surface: the colour slot of a tema and the "4 omgrep · 2 metodar" counts.
// No DOM, so the tests run in Node. The build inlines this file into the page after removing the `export` keywords.

// The colour of a tema depends on its id alone, never on the order or on the other temaa of the map, so it is the same
// in every map and on every visit. The palette (app.js) has TEMA_SLOTS colours; SALT was picked so that the temaa of the
// maps we have (S2, DEMO-01, Geofag 1 and the two private maps) all get different colours inside each map. Changing SALT recolours everything.
export const TEMA_SLOTS = 14; // Fjord: seven colours, each in a full and a light tone (Geofag 1 colours its temaa by group instead, see groupTone)
const SALT = 1859092;

export function temaSlot(id) {
  let h = 2166136261; // FNV-1a over "<salt>:<id>", then the murmur3 finaliser so that the low bits are usable
  for (const ch of `${SALT}:${id}`) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) % TEMA_SLOTS;
}

// When the map has temagrupper (meta.yaml), the colour of a tema is the colour of its group instead, so it means something
// (in Geofag 1: the part of the book). The first tema of a group gets the full tone, the last the light tone, and the ones
// between are spread evenly. Returns {farge, w} with w the weight of the full tone (1 = full, 0 = light), or null.
export const FJORD = ['havbla', 'tare', 'lyng', 'molte', 'tyttebaer', 'petrol', 'blabaer'];
export function groupTone(groups, id) {
  for (const g of groups || []) {
    const i = (g.klyngjer || []).indexOf(id);
    if (i >= 0 && FJORD.includes(g.farge)) return { farge: g.farge, w: g.klyngjer.length > 1 ? 1 - i / (g.klyngjer.length - 1) : 1 };
  }
  return null;
}

// What the UI calls a node: omgrep and metodar (procedures); the other two kinds keep their own names.
const COUNT_NAMES = [['omgrep', 'omgrep', 'omgrep'], ['prosedyre', 'metode', 'metodar'], ['forklaring', 'forklaring', 'forklaringar'], ['representasjon', 'representasjon', 'representasjonar']];

// ["4 omgrep", "2 metodar"] for a list of nodes (kompetansemaal are not counted); [] for an empty list.
export function countParts(list) {
  const n = {};
  for (const x of list) n[x.type] = (n[x.type] || 0) + 1;
  return COUNT_NAMES.filter(([t]) => n[t]).map(([t, one, many]) => `${n[t]} ${n[t] === 1 ? one : many}`);
}
// "4 omgrep, 2 metodar"
export const countText = (list) => countParts(list).join(', ');
// One short line for a tema: how many omgrep and metodar it has ("14 omgrep og metodar"); forklaringar and representasjonar are
// not counted, they hang on the omgrep. A tema with none of the two gets the full count instead.
export function summaryText(list) {
  const n = list.filter((x) => x.type === 'omgrep' || x.type === 'prosedyre').length;
  if (!n) return countText(list);
  return `${n} ${n === 1 ? 'omgrep eller metode' : 'omgrep og metodar'}`;
}
