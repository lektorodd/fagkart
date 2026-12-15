// The line map (linjekart): the overview of a subject as lines, one per tema, with its level 1 nodes as stations in learning order.
// Pure functions, no DOM, so the order is testable in Node. The page draws the result (app.js renderLinjer); the build inlines this file
// after removing the `export` keywords, so keep it to plain declarations without imports.

// lines: [{ cid, ids }] where ids are the nodes of the tema on the line, in the order of the map (the tie-break)
// before(id): the set of every node id comes after (all its prerequisites, transitively); only ids on the same line count
// pre(id): the ids it builds on directly at the overview level (oversiktskantar, or the explicit byggjer_paa edges of a flat map)
// groupOf(id): the tema of a node
// Returns [{ cid, stations: [{ id, deps }] }]: the stations in learning order, and deps the other temaa a station builds on directly,
// in the order of `lines` (a tema that is not a line, such as a hidden forkunnskap, is left out).
export function lineMap(lines, before, pre, groupOf) {
  const lineOrder = new Map(lines.map((l, i) => [l.cid, i]));
  return lines.map(({ cid, ids }) => {
    const rank = new Map(ids.map((id, i) => [id, i]));
    const set = new Set(ids);
    // a before b when a is among the prerequisites of b: Kahn's algorithm, ties to the order of the map
    const need = new Map(ids.map((b) => [b, ids.filter((a) => a !== b && before(b).has(a))]));
    const left = new Set(ids), out = [];
    while (left.size) {
      let pick = null;
      for (const id of left) {
        if (need.get(id).some((a) => left.has(a))) continue;
        if (pick == null || rank.get(id) < rank.get(pick)) pick = id;
      }
      if (pick == null) pick = [...left].sort((a, b) => rank.get(a) - rank.get(b))[0]; // a cycle: the first one in the map goes first
      left.delete(pick);
      out.push(pick);
    }
    return {
      cid,
      stations: out.map((id) => {
        const deps = [...new Set(pre(id).filter((p) => !set.has(p)).map(groupOf))]
          .filter((g) => g !== cid && lineOrder.has(g))
          .sort((a, b) => lineOrder.get(a) - lineOrder.get(b));
        return { id, deps };
      }),
    };
  });
}

// The stations a chosen station is tied to on the map: what it builds on (pre) and what builds on it (post), among the stations shown
export function lineNeighbours(map, id, pre) {
  const on = new Set(map.flatMap((l) => l.stations.map((s) => s.id)));
  const before = pre(id).filter((p) => on.has(p) && p !== id);
  const after = [...on].filter((s) => s !== id && pre(s).includes(id));
  return { pre: [...new Set(before)], post: after };
}

// Soft hyphens (U+00AD) in the long words of a station name, so a narrow station breaks "Sen-tral-grense-teo-re-met" with a hyphen and not
// "Sentralgrense/teoremet" without one: not every browser hyphenates nynorsk by itself (hyphens: auto). The breaks come from the build
// (build.mjs, the TeX patterns for nynorsk) as a dictionary word -> word with soft hyphens; maths ($...$) is left alone.
export function applyHyphens(text, dict) {
  if (!dict) return text;
  return String(text).split(/(\$[^$]*\$)/).map((part) => (part.length > 1 && part.startsWith('$') && part.endsWith('$') ? part : part.replace(/\p{L}+/gu, (w) => dict[w] || w))).join('');
}
