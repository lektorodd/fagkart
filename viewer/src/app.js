/* Fagkart viewer. Reads the dist JSON (fagkart/1) embedded in the page and renders it with Cytoscape.
   One zoom surface with three levels, not separate views. The positions are fixed (computed by build.mjs, layout.mjs):
     Tema    far out: one box per tema (klynge) with name, counts and the arrows between the temaa
     Kart    the boxes have opened and show the level 1 nodes (concepts and rules)
     Detalj  close up: the level 2 nodes show around them
   The zoom alone decides the level (renderLevels); the buttons Tema · Kart · Detalj only fly to a level.
   A click on a tema opens the tema view (state.tema): one tema at a time, its nodes big in a frame, the nodes of other temaa it is tied to
   small and grey outside it, only the arrows between them. It has its own fixed layout (layout.tema, from temalayout.mjs) and replaces the
   elements of the surface; "Alle tema", Escape and the level buttons go back.
   The switch "Vis forkunnskapar" (state.showFk) leaves the forkunnskap nodes, their edges and their tema out of every level;
   there is a second fixed layout for it, so the map tightens instead of leaving a hole. */
(function () {
  'use strict';

  const data = JSON.parse(document.getElementById('fagkart-data').textContent);
  const KODE = data.kode || data.laereplan; // the map code (kart/<KODE>/); older builds have no kode, and there the curriculum code was the map code
  const $ = (id) => document.getElementById(id);
  // Layers (layers.js, inlined before this script) register through window.fagkart.registerLayer; see docs/ARKITEKTUR.md.
  // The built-in ones (viewer/src/lag/) and any extra ones come after this script; the page starts once the fonts are loaded.
  const LAYERS = createLayerRegistry();
  let started = false;
  // Plain-text label of a text with LaTeX (texlabel.js): the map, tema boxes, page title, search. Cached.
  const labCache = new Map();
  const lab = (s) => { let v = labCache.get(s); if (v === undefined) { v = texLabel(s); labCache.set(s, v); } return v; };
  // Positions of the map, computed by build.mjs (layout.mjs). null when the map has no nodes to draw.
  // A layout carries the one without the forkunnskap tema as `utanForkunnskap` (null when the map has no forkunnskap), and the wide one
  // carries the pair packed for a tall stage as `smal` (a phone held upright): pickLayouts() takes the pair that fits the screen.
  const ORDDELING = (() => { try { return JSON.parse($('fagkart-orddeling').textContent); } catch (e) { return null; } })(); // build.mjs: soft hyphens for the station names
  const LAYOUT_RAW = (() => { try { return JSON.parse($('fagkart-layout').textContent); } catch (e) { return null; } })();
  const PORTRAIT = window.matchMedia('(max-aspect-ratio: 19/20)');
  let LAYOUT_FULL = LAYOUT_RAW, LAYOUT_NOFK = null;
  let LAYOUT = LAYOUT_FULL; // the layout of the current state of the switch

  // ---------- Labels (Nynorsk) ----------
  const TYPE_LABEL = { omgrep: 'Omgrep', prosedyre: 'Metode', forklaring: 'Forklaring', representasjon: 'Representasjon', kompetansemaal: 'Kompetansemål' };
  const VERB_LABEL = { kjenne_til: 'Kjenne til', bruke: 'Bruke', forklare: 'Forklare', vurdere: 'Vurdere' };
  const EDGE_DEFS = [
    ['byggjer_paa', 'Byggjer på'],
    ['brukar', 'Brukar'],
    ['doeme_paa', 'Døme på'],
    ['representerast_som', 'Representerast som'],
    ['forvekslast_med', 'Forvekslast med'],
    ['dekkjer', 'Dekkjer kompetansemål'],
  ];
  const FLOW_TYPES = new Set(['byggjer_paa', 'brukar', 'doeme_paa', 'representerast_som']);

  // ---------- Data model ----------
  const nodes = data.nodar.filter((n) => !n.utgaatt);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const kantar = (data.kantar || []).filter((k) => byId.has(k.fra) && byId.has(k.til));
  const isKm = (n) => n.type === 'kompetansemaal';
  const isFk = (n) => !!n.forkunnskap;
  const groupOf = (n) => (isFk(n) ? 'forkunnskap' : n.klynge || 'anna');
  const fagList = data.forkunnskapsfag || [];
  // a background key may be a route such as '1T-S1' (1T, then S1); it is shown as '1T → S1'
  const fagLabel = (f) => String(f).replace(/-/g, ' → ');
  const kjerneNamn = new Map((data.kjerneelement || []).map((k) => [k.id, lab(k.namn)]));
  const kmNodes = nodes.filter(isKm);

  const EDGE_TYPES = new Set(EDGE_DEFS.map(([t]) => t));
  // graph.js (inlined before this script): the implied byggjer_paa edges only count while they are shown (state.showImplicit)
  const GRAPH = makeGraph(nodes.map((n) => n.id), kantar);
  const GRAPH_IMPL = makeGraph(nodes.map((n) => n.id), kantar, { implicit: true });
  const graph = () => (state.showImplicit ? GRAPH_IMPL : GRAPH);
  const relOut = (t, id) => graph().out(t, id);
  const relIn = (t, id) => graph().inn(t, id);

  function pretty(slug) {
    const s = String(slug).replace(/[-_]/g, ' ');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  const klyngeNamn = new Map((data.klyngjer || data.klynger || []).map((k) => [k.id, lab(k.namn)]));
  const klyngeLabel = (id) => lab(klyngeNamn.get(id) || '') || (id === 'forkunnskap' ? 'Forkunnskap' : pretty(id));
  const norm = (s) => String(s).toLowerCase();

  // ---------- Temaa (the klyngjer of the data) ----------
  // Order: forkunnskap first, then the order of data.klyngjer, then anything only found on nodes.
  const CLUSTERS = (() => {
    const ids = [];
    if (nodes.some(isFk)) ids.push('forkunnskap');
    for (const k of data.klyngjer || data.klynger || []) if (!ids.includes(k.id)) ids.push(k.id);
    for (const n of nodes) if (!isKm(n) && !ids.includes(groupOf(n))) ids.push(groupOf(n));
    return ids.filter((id) => nodes.some((n) => !isKm(n) && groupOf(n) === id));
  })();
  const clusterNodes = new Map(CLUSTERS.map((id) => [id, nodes.filter((n) => !isKm(n) && groupOf(n) === id)]));
  const clusterKm = new Map(CLUSTERS.map((id) => [id, new Set(clusterNodes.get(id).flatMap((n) => n.km || []))]));
  // metaCount.get("A|B") = number of explicit byggjer_paa edges from a node in A to a node in B (A != B)
  const metaCount = new Map();
  for (const k of kantar) {
    if (k.type !== 'byggjer_paa' || k.implisitt) continue;
    const a = byId.get(k.fra), b = byId.get(k.til);
    if (isKm(a) || isKm(b)) continue;
    const ga = groupOf(a), gb = groupOf(b);
    if (ga === gb) continue;
    metaCount.set(ga + '|' + gb, (metaCount.get(ga + '|' + gb) || 0) + 1);
  }
  const hasTema = CLUSTERS.length >= 2;
  const hasKart = !!(LAYOUT_RAW && LAYOUT_RAW.nodes && LAYOUT_RAW.areas && Object.keys(LAYOUT_RAW.nodes).length);
  const hasFk = nodes.some(isFk);
  // "Berre kjernen": the map has level 2 nodes (nivaa, and not every node is level 1); the switch shows only then. A flat map is all level 1.
  // nivaa2: ekstra (meta.yaml): level 2 is extra material, not "detail": the nodes, the list, the line map and the card say so. Other maps: nothing changes.
  const EKSTRA = data.nivaa2 === 'ekstra';
  const isEk = (n) => EKSTRA && !isKm(n) && n.nivaa !== 1;
  const hasL2 = (data.oversiktskantar || []).length > 0 && nodes.some((n) => !isKm(n) && n.nivaa !== 1);
  // The choice is remembered per map; ?kjerne=1 | 0 in the URL wins over it.
  const KJ_KEY = `fagkart.${KODE}.kjerne`;
  function loadKjerne() {
    if (!hasL2) return false;
    try {
      const q = new URLSearchParams(location.search).get('kjerne');
      if (q != null) { const v = q.trim().toLowerCase(); if (['0', 'av', 'nei'].includes(v)) return false; if (['1', 'pa', 'på', 'ja'].includes(v)) return true; }
    } catch (e) { /* no URL access: use the stored choice */ }
    try { return localStorage.getItem(KJ_KEY) === 'pa'; } catch (e) { return false; }
  }
  function saveKjerne(on) { try { localStorage.setItem(KJ_KEY, on ? 'pa' : 'av'); } catch (e) { /* storage blocked: the choice lasts for this visit */ } }
  // "Vis forkunnskapar": the choice is remembered per viewer; ?forkunnskap=av in the URL wins over it.
  const FK_KEY = 'fagkart.visForkunnskap';
  function loadShowFk() {
    if (!hasFk) return true;
    try {
      const q = new URLSearchParams(location.search).get('forkunnskap');
      if (q != null) { const v = q.trim().toLowerCase(); if (v === 'av') return false; if (v === 'pa' || v === 'på') return true; }
    } catch (e) { /* no URL access: use the stored choice */ }
    try { if (localStorage.getItem(FK_KEY) === 'av') return false; } catch (e) { /* storage blocked: default */ }
    return true;
  }
  function saveShowFk(on) { try { localStorage.setItem(FK_KEY, on ? 'pa' : 'av'); } catch (e) { /* storage blocked: the choice lasts for this visit */ } }
  // "Lærar | Elev": ?vising=elev or ?vising=laerar in the URL wins over the remembered choice (the link for the students has ?vising=elev)
  const VISING_KEY = 'fagkart.vising';
  // Host mode: ?vising=faglogg means the page sits in an iframe in Faglogg, which sends overlays in and gets the chosen node out (postMessage,
  // see docs/ARKITEKTUR.md § Integrasjonar). The page stores nothing of the overlay and has no "Lærar | Elev" switch; the host picks the text field.
  const HOST = (() => {
    try { const q = new URLSearchParams(location.search).get('vising'); return q != null && q.trim().toLowerCase() === 'faglogg'; } catch (e) { return false; }
  })();
  // Rooms (docs/FORMAT.md § Rom, innspel/README.md): ?rom=<id> opens the page in a room, and the layer "kommentarar" exists only then. The rooms live in
  // the service (innspel/api/, same origin as the maps): a hosted page asks it for the open rooms of this map (rom?kart=<KODE>) and remembers the list
  // (fagkart.<KODE>.romliste), so a room opens without the service too. A downloaded copy (file://) has only the remembered list. No list, no room:
  // the message "Fann ikkje rommet". The room is remembered per map (fagkart.<KODE>.rom); the URL wins. A room always opens in the teacher view.
  // Never in host mode. No network call is made unless a room is asked for (link or remembered), and nothing but the id of the room (and a name
  // for the form, &namn=) is in the URL.
  const ROM_KEY = `fagkart.${KODE}.rom`;
  const ROMLISTE_KEY = `fagkart.${KODE}.romliste`;
  const ROOM = { room: null, unknown: null, offline: false }; // set by loadRoom() before the page starts: the room, or the id of a room that was asked for and is not there
  const ROOM_ASKED = (() => { // the room in the link (as written), or null
    if (HOST) return null;
    try { const q = new URLSearchParams(location.search).get('rom'); return q != null && q.trim() ? q.trim() : null; } catch (e) { return null; }
  })();
  // A room as the service gives it, or null when it is not one for this map
  function cleanRoom(r) {
    if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(r.id) || typeof r.namn !== 'string' || !r.namn || r.kart !== KODE) return null;
    const out = { id: r.id, namn: r.namn, kart: r.kart };
    if (Array.isArray(r.kategoriar) && r.kategoriar.every((k) => typeof k === 'string' && k)) out.kategoriar = r.kategoriar;
    if (typeof r.merknad === 'string' && r.merknad) out.merknad = r.merknad;
    return out;
  }
  async function loadRoom() {
    if (HOST) return;
    let stored = null;
    try { stored = localStorage.getItem(ROM_KEY); } catch (e) { /* storage blocked: no remembered room */ }
    const want = ROOM_ASKED ? ROOM_ASKED.toLowerCase() : stored;
    if (!want) return; // no room: nothing is asked of anyone
    let rooms = null;
    const base = typeof innspelBase === 'function' ? innspelBase(location) : null; // builds without src/innspel.js have no service
    if (base) {
      try {
        const list = await innspelKall(base, `rom?kart=${encodeURIComponent(KODE)}`, { timeout: 4000 });
        if (Array.isArray(list)) {
          rooms = list.map(cleanRoom).filter(Boolean);
          try { localStorage.setItem(ROMLISTE_KEY, JSON.stringify(rooms)); } catch (e) { /* storage blocked: the list lasts for this visit */ }
        }
      } catch (e) { ROOM.offline = true; /* no service, no net: the remembered list */ }
    }
    if (!rooms) {
      try { const l = JSON.parse(localStorage.getItem(ROMLISTE_KEY) || '[]'); rooms = Array.isArray(l) ? l.map(cleanRoom).filter(Boolean) : []; } catch (e) { rooms = []; }
    }
    const found = rooms.find((r) => r.id === want) || null;
    if (ROOM_ASKED) {
      if (!found) { ROOM.unknown = ROOM_ASKED; return; }
      try { localStorage.setItem(ROM_KEY, found.id); } catch (e) { /* storage blocked: the room lasts for this visit */ }
    }
    ROOM.room = found;
  }
  // Out of the room: forget it and open the page again without ?rom= (the layer has forgotten its token first)
  function leaveRoom() {
    try { localStorage.removeItem(ROM_KEY); } catch (e) { /* storage blocked: nothing was stored */ }
    const u = new URL(location.href);
    u.searchParams.delete('rom');
    u.searchParams.delete('namn');
    location.replace(u.href);
  }
  // The student link (?vising=elev) has no "Lærar | Elev" switch: the students have no use for the teacher view. Tidying, not a lock: without
  // the parameter the page has the switch again.
  const ELEV_LINK = (() => {
    try {
      const q = new URLSearchParams(location.search).get('vising');
      if (q != null) return q.trim().toLowerCase() === 'elev';
    } catch (e) { /* no URL access: no student link */ }
    return false;
  })();
  // Lærar or elev: ?vising=elev | laerar in the URL sets the view and remembers it (localStorage), so a later link without the parameter
  // (?node=…) keeps the student in the student view. The switch "Lærar | Elev" is for this visit only: a teacher who tries "Elev"
  // gets the teacher view back on the next load. "Lærar" on the switch also forgets a remembered "elev" (a teacher who once opened
  // the student link). Without a parameter and without a remembered choice: the teacher view.
  function loadElev() {
    if (HOST) return false; // the teacher's text until the host says otherwise (fagkart:vising)
    try {
      const q = new URLSearchParams(location.search).get('vising');
      if (q != null) {
        const v = q.trim().toLowerCase();
        if (v === 'elev') { saveElev(true); return true; }
        if (v === 'laerar' || v === 'lærar') { saveElev(false); return false; }
      }
    } catch (e) { /* no URL access: use the stored choice */ }
    if (ROOM_ASKED) return false; // the link to a room opens the teacher view
    try { return localStorage.getItem(VISING_KEY) === 'elev'; } catch (e) { return false; } // storage blocked: the teacher view
  }
  function saveElev(elev) { try { localStorage.setItem(VISING_KEY, elev ? 'elev' : 'laerar'); } catch (e) { /* storage blocked: the choice lasts for this visit */ } }
  function forgetElev() { try { if (localStorage.getItem(VISING_KEY) === 'elev') localStorage.removeItem(VISING_KEY); } catch (e) { /* storage blocked: nothing was stored */ } }
  // "Tekststorleik": how big the text of the map is at Kart and Detalj (it moves the zoom anchors), remembered per viewer
  const TEXT_KEY = 'fagkart.tekststorleik';
  const TEXT_SIZES = [['liten', 'Liten', 0.85], ['normal', 'Normal', 1], ['stor', 'Stor', 1.25]];
  function loadTextSize() {
    try { const v = localStorage.getItem(TEXT_KEY); if (TEXT_SIZES.some(([k]) => k === v)) return v; } catch (e) { /* storage blocked: default */ }
    return 'normal';
  }
  // "Vis alle omgrep og metodar": every node and arrow is drawn at every zoom (the zoom no longer hides the levels), remembered per viewer
  const ALT_KEY = 'fagkart.visAlt';
  function loadShowAll() { try { return localStorage.getItem(ALT_KEY) === 'pa'; } catch (e) { return false; } }
  function saveShowAll(on) { try { localStorage.setItem(ALT_KEY, on ? 'pa' : 'av'); } catch (e) { /* storage blocked: the choice lasts for this visit */ } }
  // "Kva kan eg?" in the top bar (student view): on, the map is line work and the colours of the self-assessment are the only ones; off, the
  // plain map. Remembered per map; the first time it is off
  const EV_KEY = `fagkart.${KODE}.evvising`;
  function loadEv() { try { return localStorage.getItem(EV_KEY) === 'pa'; } catch (e) { return false; } }
  function saveEv(on) { try { localStorage.setItem(EV_KEY, on ? 'pa' : 'av'); } catch (e) { /* storage blocked: the choice lasts for this visit */ } }
  function saveTextSize(v) { try { localStorage.setItem(TEXT_KEY, v); } catch (e) { /* storage blocked: the choice lasts for this visit */ } }
  // The overview of all the temaa: "linjer" (the line map, src/linjekart.js) or "kart" (the zoom surface). Remembered per viewer;
  // ?oversikt=kart | linjer in the URL wins. Host mode always has the zoom surface (Faglogg draws on it).
  const OVER_KEY = 'fagkart.oversikt';
  function loadOver() {
    if (HOST) return 'kart';
    try { const q = (new URLSearchParams(location.search).get('oversikt') || '').trim().toLowerCase(); if (q === 'kart' || q === 'linjer' || q === 'sfaerar') return q; } catch (e) { /* no URL access */ }
    try { const v = localStorage.getItem(OVER_KEY); if (v === 'kart' || v === 'sfaerar') return v; } catch (e) { /* storage blocked: default */ }
    return 'linjer';
  }
  function saveOver(v) { try { localStorage.setItem(OVER_KEY, v); } catch (e) { /* storage blocked: the choice lasts for this visit */ } }

  // ---------- State ----------
  // The core's view state. Layers keep their own settings; the few fields a layer sets here are marked.
  const state = {
    level: 'tema', // tema | kart | detalj: set by the zoom (renderLevels), read by layers (ctx.level); always detalj in the tema view
    tema: null, // the tema that is open in the tema view (id), or null on the zoom surface; set by openTema / leaveTema, read by layers (ctx.tema)
    strek: false, // line work: the map drawn without its own colours (grey borders, plain fill, outlined temaa), so the colours of an overlay are the only ones. Host mode, while Faglogg has an overlay on; student view, while "Kva kan eg?" is on (setStrek)
    elev: loadElev(), // student view; ?vising=elev | laerar in the URL sets it and is remembered, the switch lasts for this visit. In host mode: which text the card shows (set by the host, never stored)
    ev: !HOST && loadEv(), // "Kva kan eg?" is on (student view only): read by the layer eigenvurdering, set by setEv
    showImplicit: false, // set by the layer "implisitte": graph() counts the implied edges while it is on
    showKoplingar: false, // set by the layer "koplingar": the arrows that are not byggjer_paa are drawn while it is on (the legend follows)
    tekst: loadTextSize(), // liten | normal | stor: the text size of the map
    alt: loadShowAll(), // true: all nodes at every zoom; the level (buttons, hint) still follows the zoom
    showFk: loadShowFk(), // false: the forkunnskap nodes, all their edges and their tema are left out everywhere
    kjerne: loadKjerne(), // "Berre kjernen": the level 2 nodes and their edges are left out everywhere (setKjerne); the tema view takes layout.temaKjerne
    oversikt: loadOver(), // linjer | kart | sfaerar (only a map whose nodes have sfaerar): the overview while no tema is open (setOversikt)
    les: false, // "Les stort": the card of the chosen node over the whole window (setLes); never stored
    rom: null, // the room the page is open in ({ id, namn, kart, kategoriar?, merknad? } from the service), or null: set by start(), read by the layer kommentarar
    sel: null,
    km: null, // the chosen competence goal: the goal view (Mål) while the overview is Linjer, the goal bar (#malBar) everywhere
    kmInfo: false, // the card of the chosen goal is open beside the map ("Om målet" in the goal bar)
    q: '',
  };

  function pickLayouts() {
    const base = LAYOUT_RAW && PORTRAIT.matches && LAYOUT_RAW.smal ? LAYOUT_RAW.smal : LAYOUT_RAW;
    LAYOUT_FULL = base;
    LAYOUT_NOFK = (base && base.utanForkunnskap) || null;
    LAYOUT = !state.showFk && LAYOUT_NOFK ? LAYOUT_NOFK : LAYOUT_FULL;
  }
  pickLayouts();
  state.strek = !HOST && state.elev && state.ev;
  const mode = () => (HOST ? 'faglogg' : state.elev ? 'elev' : 'laerar'); // which layers are available (registerLayer({ modes }))
  // The line map stands in for the zoom surface: overview "linjer" and no tema open. LINJER is set in init (computeLinjer), null without lines.
  let LINJER = null;
  const linjerOn = () => !!LINJER && state.oversikt === 'linjer' && !state.tema;
  // The panel of the rail is a column beside the map (wide screen, not host mode): it stays open while you work on the map
  const docked = () => !HOST && !narrow();
  // What the switch hides: every node with a `forkunnskap` field. Edges follow their nodes.
  // "Berre kjernen" hides every node that is not level 1 in the same way.
  const visNode = (n) => (state.showFk || !isFk(n)) && (!state.kjerne || n.nivaa === 1 || isKm(n));
  const activeClusters = () => (state.showFk ? CLUSTERS : CLUSTERS.filter((c) => c !== 'forkunnskap'));
  // The arrows between the tema boxes in the overview, "A|B" -> count: the outline of the map, from all the ties, so it is the same
  // with "Berre kjernen" and "Alt" (fewer ties would mean more arrows, since the indirect ones are left out; the boxes count the
  // ekstra). Only the direct ties are drawn: no arrows from Forkunnskapar (the box says what it is), of a two-way pair the stronger
  // way only, and A -> C is left out when A reaches C through another tema. The tema view and the cards still have every tie.
  function metaPairs() {
    const count = new Map();
    for (const k of kantar) {
      if (k.type !== 'byggjer_paa' || k.implisitt) continue;
      const a = byId.get(k.fra), b = byId.get(k.til);
      if (!a || !b || isKm(a) || isKm(b)) continue;
      const ga = groupOf(a), gb = groupOf(b);
      if (ga === gb || ga === 'forkunnskap' || gb === 'forkunnskap') continue;
      count.set(ga + '|' + gb, (count.get(ga + '|' + gb) || 0) + 1);
    }
    for (const [key, n] of [...count]) {
      const [a, b] = key.split('|'), back = count.get(b + '|' + a) || 0;
      if (back > n) count.delete(key);
    }
    const next = new Map();
    for (const key of count.keys()) { const [a, b] = key.split('|'); if (!next.has(a)) next.set(a, []); next.get(a).push(b); }
    const reaches = (from, to, skip) => {
      const seen = new Set(), todo = (next.get(from) || []).filter((x) => x !== skip);
      while (todo.length) { const x = todo.pop(); if (x === to) return true; if (seen.has(x)) continue; seen.add(x); todo.push(...(next.get(x) || [])); }
      return false;
    };
    return [...count].filter(([key]) => { const [a, b] = key.split('|'); return !reaches(a, b, b); });
  }

  // ---------- Tiny DOM helper ----------
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'onclick') el.addEventListener('click', v);
      else if (k === 'text') el.textContent = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
    return el;
  }

  // ---------- Math in text ----------
  // Text fields hold LaTeX ($...$, $$...$$) and `code`; everything else is plain text (never HTML).
  // segments() and texLabel() come from texlabel.js, inlined before this script.
  function rich(str) {
    const f = document.createDocumentFragment();
    for (const sg of segments(str)) {
      if (sg.kind === 'text') { f.append(document.createTextNode(sg.src)); continue; }
      if (sg.kind === 'code') { f.append(h('code', null, sg.src)); continue; }
      const disp = sg.kind === 'display';
      const el = document.createElement('span');
      try {
        if (typeof katex === 'undefined') throw new Error('KaTeX missing');
        el.innerHTML = katex.renderToString(sg.src, { throwOnError: true, displayMode: disp, strict: 'ignore', trust: false });
        el.className = disp ? 'tex tex-d' : 'tex';
      } catch (e) {
        el.className = 'tex-err';
        el.title = String(e.message || e).split('\n')[0];
        el.textContent = disp ? `$$${sg.src}$$` : `$${sg.src}$`;
      }
      f.append(el);
    }
    return f;
  }
  // search matches both the label form and the raw name
  const nameHit = (n, q) => norm(n.namn).includes(q) || norm(lab(n.namn)).includes(q);

  // ---------- Kva er nytt (endringar.js) ----------
  // The version log of the map (dist/<KODE>.endringar.json, put in the page by build.mjs), or null. The box sits in the help box ("?"), after the version;
  // it is drawn again when the view changes between teacher and student (the student view leaves the names of the changed fields out).
  const ENDRINGAR = (() => { try { return JSON.parse($('fagkart-endringar').textContent); } catch (e) { return null; } })();
  let nyttElev = null; // the view the box was drawn for
  function renderNytt() {
    const box = $('nytt');
    if (!box || nyttElev === state.elev) return;
    nyttElev = state.elev;
    const view = endringarView(ENDRINGAR, { elev: state.elev });
    box.textContent = '';
    $('nyttBox').hidden = !view; // the log sits in a closed <details> ("Kva er nytt"), so the help box starts with the help
    if (!view) return;
    // a name that is in the map is a button that chooses the node; a deleted one (or one that is gone since) is plain text
    const pick = (id) => {
      const n = byId.get(id);
      if (!n) return;
      reveal(n);
      setHelp(false);
      select(id, { center: true });
    };
    const row = (r, live) => h('li', null,
      live && byId.has(r.id) ? h('button', { class: 'linkbtn', type: 'button', onclick: () => pick(r.id) }, rich(r.namn)) : h('span', null, rich(r.namn)),
      r.felt && r.felt.length ? h('span', { class: 'note' }, `, ${r.felt.join(', ')}`) : null);
    // a long list shows its first rows, the rest is one click away
    const SHOWN = 8;
    const list = (title, rows, live) => {
      if (!rows.length) return [];
      const fold = rows.length > SHOWN + 2;
      const ul = (part) => h('ul', { class: 'nytt-liste' }, part.map((r) => row(r, live)));
      return [h('h5', null, `${title} (${rows.length})`), ul(fold ? rows.slice(0, SHOWN) : rows),
        fold ? h('details', { class: 'nytt-fleire' }, h('summary', null, `Vis ${rows.length - SHOWN} til`), ul(rows.slice(SHOWN))) : null];
    };
    const body = (v, heading) => {
      const parts = [h(heading, null, `Kva er nytt i ${v.versjon}`), h('p', { class: 'note' }, v.innspel ? `${v.dato}, etter ${v.innspel} innspel` : v.dato)];
      if (v.samandrag) parts.push(h('p', { class: 'nytt-samandrag' }, rich(v.samandrag)));
      if (!v.utrekna) return parts;
      parts.push(...list('Nytt', v.nye, true), ...list('Endra', v.endra, true), ...list('Sletta', v.sletta, false));
      if (!v.nye.length && !v.endra.length && !v.sletta.length) parts.push(h('p', { class: 'note' }, 'Ingen nodar er nye, endra eller sletta.'));
      if (v.piler.nye || v.piler.fjerna) parts.push(h('p', { class: 'note' }, `${v.piler.nye} nye piler, ${v.piler.fjerna} fjerna`));
      return parts;
    };
    box.append(h('div', { class: 'nytt-v' }, body(view.naa, 'h3')));
    if (view.eldre.length) {
      box.append(h('details', { class: 'nytt-eldre' }, h('summary', null, 'Tidlegare versjonar'),
        view.eldre.map((v) => h('div', { class: 'nytt-v' }, body(v, 'h4')))));
    }
  }
  // the help box ("?"): open or closed. Closed with "Lukk", Escape (the focus goes back to "?"), or a tap outside it
  function setHelp(open, focusBtn) {
    $('helpBox').hidden = !open;
    $('helpBtn').setAttribute('aria-expanded', String(open));
    if (!open && focusBtn) $('helpBtn').focus();
    overlayChanged();
  }

  // ---------- Colors ----------
  function tokens() {
    const css = getComputedStyle(document.documentElement);
    const t = (k) => css.getPropertyValue(k).trim();
    return {
      ink: t('--lo-ink'), inkStrong: t('--lo-ink-strong'), surface: t('--lo-surface'), white: t('--lo-white'), cream: t('--lo-cream'), subtle: t('--lo-subtle'),
      muted: t('--lo-muted'), borderStrong: t('--lo-border-strong'), red: t('--lo-red'), warn: t('--lo-warn'),
      mint: t('--lo-mint'), mintDeep: t('--lo-mint-deep'), blue: t('--lo-blue'), blueDark: t('--lo-blue-dark'), green: t('--lo-green'), violet: t('--lo-violet'),
      tavle: t('--lo-tavle'), accent: t('--lo-accent'), blabaer: t('--lo-blabaer'),
      lys: ['havbla', 'tare', 'lyng', 'molte', 'tyttebaer', 'petrol', 'blabaer'].map((k) => t(`--tema-lys-${k}`)), onAccent: t('--lo-on-accent'), tint: parseFloat(t('--tint')) || 0.14,
    };
  }
  function mix(a, b, w) {
    const p = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const A = p(a), B = p(b);
    return '#' + A.map((v, i) => Math.round(v * w + B[i] * (1 - w)).toString(16).padStart(2, '0')).join('');
  }
  // The colour of a tema: the Lektorodd palette, picked by the id alone (temaSlot in tema.js), so it is the same on the tema box,
  // the area and the poster, in every map and on every visit. Forkunnskap is always the quiet grey.
  // With temagrupper in the map, the group decides the colour and the place in the group the tone (groupTone in tema.js).
  function temaColor(cid, c) {
    c = c || tokens();
    if (cid === 'forkunnskap') return c.muted;
    const full = [c.blue, c.green, c.violet, c.warn, c.red, c.accent, c.blabaer]; // Fjord: havblå, tare, lyng, molte, tyttebær, petrol, blåbær
    const g = groupTone(data.temagrupper, cid);
    if (g) { const k = FJORD.indexOf(g.farge); return g.w >= 1 ? full[k] : g.w <= 0 ? c.lys[k] : mix(full[k], c.lys[k], g.w); }
    return [...full, ...c.lys][temaSlot(cid)]; // then the same seven in a light tone
  }

  const SANS = '"Inter", system-ui, sans-serif';
  const MONO = '"IBM Plex Mono", ui-monospace, monospace';
  const DISPLAY = '"Figtree", "Inter", sans-serif';

  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const lerp = (a, b, t) => a + (b - a) * t;

  function buildStyle() {
    const c = tokens();
    const areaCol = (cid) => temaColor(cid, c);
    // tt: how much the tema is a box of its own (1 at Tema, 0 once it has opened into its area)
    // the area is solid: the paper under it is plain, so nothing shines through
    const areaTint = (cid, tt) => mix(areaCol(cid), c.surface, lerp(cid === 'forkunnskap' ? 0.12 : c.tint * 1.5, cid === 'forkunnskap' ? 0.14 : 0.24, tt));
    const areaLine = (cid, tt) => (state.strek ? mix(c.ink, c.surface, 0.42) : mix(areaCol(cid), c.surface, lerp(0.55, 0.95, tt)));
    const typeCol = { omgrep: c.blue, prosedyre: c.green, forklaring: c.violet, representasjon: c.warn };
    // The nodes are white cards with a small mark of their type on the top left corner (A1): a circle for omgrep, a square for metode,
    // a diamond for forklaring, a triangle for representasjon. The mark has a ring in the colour of the paper, so it stands clear of the border.
    const markSvg = (t, col, ring) => {
      const shape = { omgrep: '<circle cx="10" cy="10" r="6.6"/>', prosedyre: '<rect x="3.6" y="3.6" width="12.8" height="12.8" rx="1.4"/>',
        forklaring: '<path d="M10 1.8 L18.2 10 L10 18.2 L1.8 10 Z"/>', representasjon: '<path d="M10 2.2 L18.4 17.2 L1.6 17.2 Z"/>' }[t];
      return 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20"><g fill="${col}" stroke="${ring}" stroke-width="2.6" stroke-linejoin="round">${shape}</g></svg>`);
    };
    const mark = (t, size, ring) => ({ 'background-image': markSvg(t, typeCol[t], ring || c.cream), 'background-width': size, 'background-height': size, 'background-fit': 'none',
      'background-position-x': -size * 0.42, 'background-position-y': -size * 0.42, 'background-clip': 'none', 'background-image-containment': 'over', 'bounds-expansion': size * 0.5,
      'background-image-opacity': 1 });
    // Line work (state.strek): the nodes are white cards anyway (the type is in the mark), the temaa are outlines and the arrows grey,
    // so every colour on the page comes from the overlay. The coloured arrows take their colour through eCol.
    const strek = state.strek, line = mix(c.ink, c.surface, 0.55);
    const eCol = (col) => (strek ? line : col);
    const pill = (bg, fg) => ({ 'background-opacity': 1, 'background-color': bg, color: fg, shape: 'round-rectangle', 'corner-radius': 9,
      'font-family': SANS, 'font-size': 'data(fs)', 'font-weight': 700, 'text-max-width': '400px' });
    const st = [
      { selector: 'node', style: {
        shape: 'round-rectangle', width: 'data(w)', height: 'data(h)', padding: 0, label: 'data(label)',
        'text-wrap': 'wrap', 'text-max-width': '94px', 'text-valign': 'center', 'text-halign': 'center', 'text-justification': 'center',
        'font-family': SANS, 'font-size': 14, 'font-weight': 600, 'line-height': 1.15, color: c.inkStrong,
        'background-color': c.white, 'border-width': 1.6, 'border-color': mix(c.ink, c.surface, 0.3), 'min-zoomed-font-size': 5,
        'overlay-opacity': 0, 'underlay-opacity': 0, 'underlay-color': c.mint, 'underlay-padding': 7, 'underlay-shape': 'round-rectangle',
      } },
      ...Object.keys(typeCol).map((t) => ({ selector: `node[kind="node"][type="${t}"]`, style: mark(t, 15) })),
      // forkunnskap: dashed border, the paper of the page as fill
      { selector: 'node[?fk]', style: { 'border-style': 'dashed', 'border-width': 1.8, 'background-color': c.cream, 'border-color': mix(c.ink, c.surface, 0.42) } },
      // ghost nodes carry the badges next to a real node or a tema box; they never take events
      { selector: 'node.ghost', style: { events: 'no', 'background-opacity': 0, 'border-width': 0, width: 'data(w)', height: 'data(h)', label: 'data(label)',
        'text-wrap': 'wrap', 'text-valign': 'center', 'text-halign': 'center', 'text-justification': 'center', 'overlay-opacity': 0, 'z-index': 30, 'min-zoomed-font-size': 4 } },
      { selector: 'node.ghost[role="pill-new"]', style: pill(c.blue, c.onAccent) },
      { selector: 'node.ghost[role="pill-rep"]', style: pill(c.mint, '#15202B') },
      { selector: 'node.ghost[role="pill-part"]', style: pill(c.warn, '#15202B') },
      { selector: 'node.ghost[role="pill-hole"]', style: pill(c.red, c.onAccent) },
      { selector: 'node.ghost[role="pill-ok"]', style: pill(c.mint, '#15202B') },
      { selector: 'edge', style: {
        width: 1.8, 'line-color': c.muted, 'curve-style': 'bezier', 'control-point-step-size': 36, 'target-arrow-shape': 'triangle',
        'target-arrow-color': c.muted, 'arrow-scale': 1, opacity: 0.85 } },
      { selector: 'edge[type="byggjer_paa"]', style: { width: 1.8, 'line-color': mix(c.muted, c.cream, 0.72), 'target-arrow-color': mix(c.muted, c.cream, 0.72) } },
      { selector: 'edge[type="brukar"]', style: { width: 1.7, 'line-color': eCol(c.green), 'target-arrow-color': eCol(c.green), 'target-arrow-shape': 'vee' } },
      { selector: 'edge[type="doeme_paa"]', style: { width: 2, 'line-color': eCol(c.violet), 'target-arrow-color': eCol(c.violet), 'target-arrow-shape': 'circle', 'line-style': 'dotted' } },
      { selector: 'edge[type="representerast_som"]', style: { width: 2, 'line-color': eCol(c.warn), 'target-arrow-color': eCol(c.warn), 'target-arrow-shape': 'diamond' } },
      { selector: 'edge[type="forvekslast_med"]', style: { width: 2.2, 'line-color': eCol(c.red), 'line-style': 'dashed', 'line-dash-pattern': [7, 5], 'target-arrow-shape': 'none', opacity: 0.9 } },
      { selector: 'edge[type="dekkjer"]', style: { width: 1.2, 'line-color': eCol(c.mintDeep), 'target-arrow-color': eCol(c.mintDeep), 'target-arrow-shape': 'triangle-tee', 'line-style': 'dotted', opacity: 0.8 } },
      { selector: 'edge[?fkedge]', style: { opacity: 0.38, width: 1.3 } },
      { selector: 'edge[?impl]', style: { 'line-style': 'dotted', opacity: 0.55 } },
      // ---- the arrows between the tema boxes: width and label are the number of byggjer_paa edges. cpd bends the arrow around the other boxes ----
      { selector: 'edge[?meta]', style: {
        width: 'data(w)', 'line-color': c.muted, 'line-style': 'solid', 'target-arrow-color': c.muted, 'target-arrow-shape': 'triangle', 'arrow-scale': 1.2, opacity: 'data(op)', 'z-index': 30 } },
      // the number on such an arrow is a node of its own (kind mlab), so it can sit where no other arrow or box is
      { selector: 'node[kind="mlab"]', style: {
        shape: 'round-rectangle', width: 'data(w)', height: 'data(h)', 'corner-radius': 'data(cr)', padding: 0, events: 'no', 'background-color': c.cream, 'background-opacity': 1, 'border-width': 0,
        label: 'data(label)', 'text-valign': 'center', 'text-halign': 'center', 'font-family': MONO, 'font-size': 'data(fs)', 'font-weight': 700, color: c.inkStrong,
        opacity: 'data(op)', 'z-index': 40, 'overlay-opacity': 0, 'underlay-opacity': 0, 'min-zoomed-font-size': 0 } },
      // ---- sizes, opacities and fonts of the nodes come from data that renderLevels() sets from the zoom ----
      // [cw][ch][cr][bw][lop] keep the mappings off the 1P/1T badges, which carry `kart` but none of these fields
      { selector: 'node[?kart][cw][ch][cr][bw][lop]', style: {
        width: 'data(cw)', height: 'data(ch)', 'corner-radius': 'data(cr)', 'border-width': 'data(bw)', 'font-size': 'data(fs)',
        'text-opacity': 'data(lop)', opacity: 'data(op)', 'text-max-width': '320px', 'line-height': 1.15, 'min-zoomed-font-size': 4 } },
      // level 2: the depth, a step back: the paper of the page, a lighter border, a smaller mark
      ...Object.keys(typeCol).map((t) => ({ selector: `node[?kart][lvl=2][type="${t}"]`, style: mark(t, 12) })),
      { selector: 'node[?kart][lvl=2]', style: { 'font-weight': 500, 'border-style': 'solid', shape: 'round-rectangle', color: c.ink, 'background-color': c.surface, 'border-color': mix(c.ink, c.surface, 0.2) } },
      { selector: 'node[?kart][lvl=2][?fk]', style: { 'background-color': c.cream, 'border-style': 'dashed' } },
      // nivaa2: ekstra: thin, quiet nodes (cream paper, thin solid border, muted name) with "ekstra" under the name; the dashed border stays with the nodes of other temaa
      { selector: 'node[?kart][?ek]', style: { 'text-margin-y': 'data(tmy)', color: c.muted, 'background-color': c.subtle, 'border-width': 1, 'border-style': 'solid', 'border-color': mix(c.muted, c.surface, 0.6) } },
      // the tema: a box far out that opens into its area, in one colour all the way
      { selector: 'node[kind="carea"][bgop]', style: {
        shape: 'round-rectangle', 'corner-radius': 'data(cr)', width: 'data(cw)', height: 'data(ch)', padding: 0, events: 'no',
        'background-color': (e) => areaTint(e.data('cid'), e.data('tt')), 'background-opacity': strek ? 0 : 'data(bgop)',
        'border-width': 'data(abw)', 'border-color': (e) => areaLine(e.data('cid'), e.data('tt')), 'border-opacity': 'data(bop)', 'border-style': 'solid',
        'z-index': 0, 'z-compound-depth': 'bottom', 'overlay-opacity': 0, 'underlay-opacity': 0 } },
      { selector: 'node[kind="carea"][?fk]', style: { 'border-style': 'dashed' } },
      // the name of a tema is its own node, so it can move from the middle of the box to the top of the area
      { selector: 'node[kind="clabel"]', style: {
        shape: 'rectangle', width: 2, height: 2, 'background-opacity': 0, 'border-width': 0, events: 'no', 'z-index': 60,
        label: 'data(label)', 'text-wrap': 'wrap', 'text-max-width': 'data(tmw)', 'text-valign': 'center', 'text-halign': 'center', 'text-justification': 'center',
        'font-family': DISPLAY, 'font-size': 'data(fs)', 'font-weight': 700, 'line-height': 1.12, color: c.inkStrong,
        'text-opacity': 'data(lop)', 'overlay-opacity': 0, 'min-zoomed-font-size': 0 } },
      // the counts and the kompetansemål in the box (Tema level only)
      { selector: 'node[kind="ctext"]', style: {
        shape: 'rectangle', width: 2, height: 2, 'background-opacity': 0, 'border-width': 0, events: 'no', 'z-index': 61,
        label: 'data(label)', 'text-wrap': 'wrap', 'text-max-width': 'data(tmw)', 'text-valign': 'center', 'text-halign': 'center', 'text-justification': 'center',
        'font-family': SANS, 'font-size': 'data(fs)', 'font-weight': 500, 'line-height': 1.15, color: c.muted,
        'text-opacity': 'data(lop)', 'overlay-opacity': 0, 'min-zoomed-font-size': 0 } },
      { selector: 'node[kind="ctext"][role="km"]', style: { 'font-family': MONO, 'font-weight': 500, 'line-height': 1.25, color: c.muted } },
      { selector: 'edge[?kart][op]', style: { opacity: 'data(op)', 'curve-style': 'bezier', 'arrow-scale': 0.9 } },
      // ---- the tema view: bigger boxes, the nodes of other temaa grey and small, a frame in the colour of the tema ----
      { selector: 'node[?tv][kind="node"]', style: { 'font-size': 'data(fs)', 'text-max-width': '320px', 'line-height': 1.15, 'border-width': 1.6, 'corner-radius': 9, 'min-zoomed-font-size': 4 } },
      ...Object.keys(typeCol).map((t) => ({ selector: `node[?tv][kind="node"][type="${t}"]`, style: mark(t, 17, c.surface) })),
      ...Object.keys(typeCol).map((t) => ({ selector: `node[?tv][kind="node"][lvl=2][type="${t}"]`, style: mark(t, 13, c.surface) })),
      { selector: 'node[?tv][kind="node"][lvl=2]', style: { 'font-weight': 500, 'border-width': 1.3, 'background-color': c.surface, 'border-color': mix(c.ink, c.surface, 0.2), color: c.ink } },
      { selector: 'node[?tv][kind="node"][lvl=2][?fk]', style: { 'background-color': c.cream } },
      { selector: 'node[?tv][?ek]', style: { 'text-margin-y': 'data(tmy)', color: c.muted, 'background-color': c.subtle, 'border-width': 1, 'border-style': 'solid', 'border-color': mix(c.muted, c.surface, 0.6) } },
      { selector: 'node.ghost[role="ek"]', style: { 'font-family': SANS, 'font-size': 'data(cfs)', 'font-weight': 500, 'font-style': 'italic', color: c.muted, 'min-zoomed-font-size': 3 } },
      { selector: 'node[kind="tframe"]', style: {
        shape: 'round-rectangle', 'corner-radius': 40, width: 'data(w)', height: 'data(h)', padding: 0, events: 'no',
        'background-color': (e) => mix(areaCol(e.data('cid')), c.surface, e.data('cid') === 'forkunnskap' ? 0.05 : 0.07), 'background-opacity': strek ? 0 : 1, 'border-width': 1.6, 'border-color': (e) => areaLine(e.data('cid'), 0), 'border-style': 'solid',
        'z-index': 0, 'z-compound-depth': 'bottom', 'overlay-opacity': 0, 'underlay-opacity': 0 } },
      { selector: 'node[kind="tframe"][?fk]', style: { 'border-style': 'dashed' } },
      // a node of another tema: small and grey, the name of its tema under it (a ghost node, role cap)
      { selector: 'node.grey', style: {
        shape: 'round-rectangle', 'corner-radius': 7, 'font-weight': 600, 'line-height': 1.15, 'text-max-width': '200px', 'text-margin-y': 'data(tmy)',
        color: c.ink, 'background-color': c.cream, 'border-color': mix(c.muted, c.surface, 0.7), 'border-width': 1.3, 'border-style': 'dashed', opacity: 0.95, 'background-image': 'none' } },
      { selector: 'node.grey[?fk]', style: { 'border-style': 'dashed' } },
      { selector: 'node.ghost[role="cap"]', style: { 'font-family': SANS, 'font-size': 'data(cfs)', 'font-weight': 500, 'line-height': 1.15, color: c.muted, 'text-max-width': '200px', 'min-zoomed-font-size': 3 } },
      { selector: 'edge[?tv]', style: { 'curve-style': 'bezier', 'arrow-scale': 1.05, opacity: 0.9 } },
      { selector: 'edge[?tv][?greyedge]', style: { opacity: 0.55, width: 1.5 } },
      // an arrow with a route from the build or the router runs in horizontal and vertical stretches: the ends are a place on the box
      // (percent of its size), the bends a weight along the line between the middles of the boxes and a distance from it (route.js toSegments)
      { selector: 'edge[?rt]', style: {
        'curve-style': 'round-segments', 'segment-radii': 7, 'edge-distances': 'node-position', 'segment-weights': (e) => e.data('sw'), 'segment-distances': (e) => e.data('sd'),
        'source-endpoint': (e) => e.data('se'), 'target-endpoint': (e) => e.data('te') } },
      { selector: 'node.ghost[?kart][op]', style: { opacity: 'data(op)' } },
      // layers: the plain colours of nodeStyle, then the rules of each layer in priority order. The states below win over them.
      { selector: 'node[lyFill]', style: { 'background-color': 'data(lyFill)' } },
      { selector: 'node[lyRing]', style: { 'border-color': 'data(lyRing)' } },
      ...LAYERS.all().flatMap((l) => (l.styles ? l.styles(c, { mix }) || [] : [])),
      // states
      { selector: '.match', style: { 'underlay-opacity': 0.85 } },
      { selector: '.sel', style: { 'border-width': 4, 'border-color': c.inkStrong, 'underlay-opacity': 0.55, 'z-index': 20 } },
      { selector: 'edge.nbr', style: { opacity: 1, width: 2.6, 'z-index': 15 } },
      { selector: 'edge.nbr[type="byggjer_paa"]', style: { 'line-color': c.blue, 'target-arrow-color': c.blue } },
      { selector: '.dim', style: { opacity: 0.45 } },
      { selector: '.hide', style: { display: 'none' } },
      // faded and filtered elements keep their zoom-dependent opacity
      { selector: 'node[?kart][opd].dim, edge[?kart][opd].dim', style: { opacity: 'data(opd)' } },
      { selector: 'node[?kart][opf].fl', style: { opacity: 'data(opf)' } },
      { selector: '[?tv].fl', style: { opacity: 0.15 } },
      { selector: 'edge[?kart][opn].nbr', style: { opacity: 'data(opn)', width: 2.6 } },
      { selector: '.zoff', style: { display: 'none' } },
    ];
    return st;
  }

  // ---------- The map ----------
  let cy = null;
  const narrow = () => window.matchMedia('(max-width: 1000px)').matches;
  const realNodes = () => cy.nodes('[kind="node"]');
  const ownerOf = (n) => byId.get(n.id());

  // Sizes are measured from the wrapped label, because Cytoscape's `width: label` is deprecated.
  let measureCtx = null;
  function measure(text, font, px, maxW, lineH) {
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
    measureCtx.font = font;
    const lines = [];
    for (const para of String(text).split('\n')) {
      let cur = '';
      for (const word of para.split(/\s+/)) {
        const trial = cur ? cur + ' ' + word : word;
        if (cur && measureCtx.measureText(trial).width > maxW) { lines.push(cur); cur = word; } else cur = trial;
      }
      lines.push(cur);
    }
    const w = Math.max(...lines.map((l) => measureCtx.measureText(l).width));
    return { lines, w: Math.ceil(w), h: Math.ceil(lines.length * px * lineH) };
  }
  // Lay out short parts ("4 omgrep", "km03") in lines that break between the parts only, at most `max` lines (a cut list ends in …)
  function packParts(parts, sep, font, px, maxW, lineH, max) {
    measure('x', font, px, maxW, lineH); // sets the font of the shared canvas
    const lines = [];
    let cur = '';
    for (const p of parts) {
      const t = cur ? cur + sep + p : p;
      if (cur && measureCtx.measureText(t).width > maxW) { lines.push(cur); cur = p; } else cur = t;
    }
    if (cur) lines.push(cur);
    if (lines.length > max) {
      lines.length = max;
      let last = lines[max - 1] + ' …';
      while (last.length > 4 && measureCtx.measureText(last).width > maxW) last = last.slice(0, -3).trimEnd() + ' …';
      lines[max - 1] = last;
    }
    return { lines, h: lines.length * px * lineH };
  }

  // ----- element builders -----
  // A ghost is an extra text node glued to a real node (or a tema box) at an offset; it takes part in dim/hide but never in events.
  function ghost(of, role, label, w, h, dx, dy, extra) {
    return { group: 'nodes', classes: 'ghost', data: { id: `g:${of}:${role}`, kind: 'ghost', of, role, label, w, h, dx, dy, ...extra }, position: { x: 0, y: 0 } };
  }

  // The route of an arrow (layout.routes, from the fra node to the til node) as the data the segments style reads.
  // Empty when the layout has no route for it: the arrow is then drawn as a plain line.
  function routeData(key, k, source, target) {
    const pts = LAYOUT.routes && LAYOUT.routes[key], a = LAYOUT.nodes[source], b = LAYOUT.nodes[target];
    if (!pts || !a || !b) return { rt: false };
    return { rt: true, ...toSegments(source === k.fra ? pts : pts.slice().reverse(), a, b) };
  }
  // Take in the routes of the current layout (the layout changed)
  function applyRoutes() {
    cy.batch(() => cy.edges('[?kart]').forEach((e) => {
      const info = edgeInfo(e), key = e.id();
      e.data(routeData(key, info, e.data('source'), e.data('target')));
    }));
  }

  // ----- the zoom surface -----
  // Positions, sizes and label lines come from the build (layout.mjs). The browser only draws them.
  // fade: 1 at rest; 0..1 while the forkunnskap elements fade in or out (the switch). dim: the temaa that are dimmed far out. hot: the tema under the mouse.
  const KART = { key: '', s1: 0, s2: 0, level: 'tema', fade: 1, dim: new Set(), hot: null };
  // The zoom anchors: t = the whole map in the stage (Tema), k = readable level 1 nodes (Kart), d = readable level 2 nodes (Detalj).
  // k and d follow the size of the text on the screen (level 1 at 14 px and level 2 at 12 px in the layout), not the size of the map:
  // at Normal the level 1 text is about 12.6 px at Kart, and the level 2 nodes come in at about 13 px. A big screen that already
  // shows the whole map large only pushes Kart a little past Tema, so the boxes have room to open.
  const Z = { t: 0.6, k: 0.9, d: 1.08 };
  const textScale = () => (TEXT_SIZES.find(([k]) => k === state.tekst) || TEXT_SIZES[1])[2];
  function anchorsFor(zt) {
    const k = Math.max(Math.max(zt * 1.3, 0.9) * textScale(), zt * 1.15); // Kart always a step past Tema, so the boxes can open
    return { k, d: k * 1.2 };
  }
  // A map that is not an "overview map" (no nivaa) is laid out flat: every node is level 1 and the explicit edges are the ones drawn at Kart
  const FLAT = !(data.oversiktskantar || []).length;
  const OVK = FLAT ? kantar : data.oversiktskantar;
  const inKart = (id) => !!(LAYOUT && LAYOUT.nodes[id] && byId.has(id) && visNode(byId.get(id)));
  const areaIds = () => Object.keys(LAYOUT.areas).filter((cid) => state.showFk || cid !== 'forkunnskap');

  function setAnchors(zt) {
    Z.t = zt; Object.assign(Z, anchorsFor(zt));
    if (cy) { cy.minZoom(zt * 0.7); cy.maxZoom(Math.max(2.5, Z.d * 1.4)); }
  }
  // The level a zoom gives with the anchors a (the same thresholds as renderLevels)
  function levelAt(z, a) {
    a = a || Z;
    if (smooth(z, a.t * 1.05, a.k * 0.95) < 0.5) return 'tema';
    return smooth(z, a.k * 1.03, a.d * 0.97) > 0.5 ? 'detalj' : 'kart';
  }
  // A zoom moved from the anchors a0 to the anchors a1 at the same place between them (piecewise linear over Tema, Kart and Detalj).
  // The thresholds of the levels lie at fixed fractions between two anchors, so the level never changes.
  function carryZoom(z, a0, a1) {
    if (z <= a0.t) return z * (a1.t / a0.t);
    if (z <= a0.k) return a1.t + ((z - a0.t) / (a0.k - a0.t)) * (a1.k - a1.t);
    if (z <= a0.d) return a1.k + ((z - a0.k) / (a0.d - a0.k)) * (a1.d - a1.k);
    return z * (a1.d / a0.d);
  }

  function buildKartElements() {
    const els = [];
    for (const cid of areaIds()) {
      const a = LAYOUT.areas[cid], isF = cid === 'forkunnskap';
      els.push({ group: 'nodes', data: { id: 'a:' + cid, kind: 'carea', cid, label: '', fk: isF, w: a.w, h: a.h, cw: a.w, ch: a.h, cr: 46, abw: 1.5, bgop: 0.5, bop: 1, tt: 0 }, position: { x: a.x, y: a.y } });
      els.push({ group: 'nodes', data: { id: 'l:' + cid, kind: 'clabel', cid, fk: isF, label: klyngeLabel(cid), band: a.band, fs: 22, tmw: a.w - 56, lop: 0.65 }, position: { x: a.x, y: a.y } });
      for (const role of ['meta', 'km']) els.push({ group: 'nodes', data: { id: (role === 'meta' ? 'm:' : 'q:') + cid, kind: 'ctext', role, cid, fk: isF, label: '', fs: 12, tmw: 100, lop: 0 }, position: { x: a.x, y: a.y } });
    }
    for (const [id, p] of Object.entries(LAYOUT.nodes)) {
      const n = byId.get(id);
      if (!n || !visNode(n)) continue;
      els.push({ group: 'nodes', data: {
        id, kind: 'node', kart: true, lvl: p.l, label: p.lines.join('\n'), type: n.type, fk: isFk(n), grp: groupOf(n), km: n.km || [],
        w0: p.w, h0: p.h, w: p.w, h: p.h, cw: p.w, ch: p.h, cr: 9, bw: 1.6, fs: p.l === 1 ? 14 : 12, lop: 1, op: 1, opd: 0.45, opf: 0.12, ek: EKSTRA && p.l === 2, tmy: EKSTRA && p.l === 2 ? -6 : 0 }, position: { x: p.x, y: p.y } });
      if (EKSTRA && p.l === 2) els.push(ghost(id, 'ek', 'ekstra', p.w, 11, 0, p.lines.length * 7.5 + 0.5, { kart: true, cfs: 9, nh: p.lines.length * 15, op: 1, opd: 0.45, opf: 0.12 }));
    }
    // The arrows of the map (src/kartkantar.js): the overview arrows of level 1, drawn from the prerequisite to what builds on it (in a
    // flat map all the arrows), and all the real arrows between the nodes; the ones an overview arrow already shows only keep that arrow
    // alive when zoomed in. Each gets its route from the build, so it keeps clear of the boxes.
    for (const e of kartEdges(data, inKart)) {
      const k = e.k, { source, target } = arrowEnds(k, e.ov);
      const cross = groupOf(byId.get(k.fra)) !== groupOf(byId.get(k.til));
      const fk = isFk(byId.get(k.fra)) || isFk(byId.get(k.til));
      const eb = k.type === 'forvekslast_med' ? 0.9 : e.ov ? (cross ? 0.26 : 0.85) : (cross ? 0.12 : 0.75);
      els.push({ group: 'edges', data: { id: e.key, source, target, type: k.type, kart: true, ov: e.ov, keep: e.keep, impl: !!k.implisitt, flow: FLOW_TYPES.has(k.type), fkedge: fk,
        eb, op: e.ov ? 1 : 0, opd: e.ov ? 0.45 : 0, opn: 1, ...routeData(e.key, k, source, target) } });
    }
    // the arrows between the tema boxes
    for (const [key, n] of metaPairs()) {
      const [a, b] = key.split('|'); // a builds on b: b is the prerequisite and goes first
      if (!LAYOUT.areas[a] || !LAYOUT.areas[b]) continue;
      const id = `t:${b}>${a}`, fk = a === 'forkunnskap' || b === 'forkunnskap';
      els.push({ group: 'edges', classes: 'zoff', data: { id, source: 'a:' + b, target: 'a:' + a, meta: true, src: b, dst: a, fkedge: fk, count: n, w: 2, type: 'meta', op: 0, rt: false } });
      els.push({ group: 'nodes', classes: 'zoff', data: { id: 'ml:' + id, kind: 'mlab', of: id, fk, label: String(n), w: 20, h: 14, cr: 6, fs: 12, op: 0 }, position: { x: LAYOUT.areas[a].x, y: LAYOUT.areas[a].y } });
    }
    return els;
  }

  // ----- Tema: the compact box of each tema, in model units for the current zoom -----
  // The box is drawn as big on the screen at the Tema zoom whatever the map's size, so everything is divided by Z.t.
  let TM = {};
  function buildTema() {
    const sp = 1 / Z.t, nar = narrow(), out = {};
    for (const cid of areaIds()) {
      const a = LAYOUT.areas[cid], list = clusterNodes.get(cid) || [], isF = cid === 'forkunnskap';
      const cw = Math.min(a.w - 28, (nar ? 128 : 230) * sp), pad = Math.min(11 * sp, cw * 0.07), gap = 5 * sp, room = a.h - 16, tw = cw - pad * 2;
      const name = klyngeLabel(cid), mfs = (nar ? 12 : 13) * sp, kfs = (nar ? 10.5 : 11.5) * sp;
      // the name, and under it one line: how many omgrep and metodar (forkunnskap: what it is). The km codes are in «Mål» and the card.
      // the count follows "Berre kjernen"; with "Alt" a map with ekstra stoff says how much of it there is ("10 omgrep og metodar, 2 ekstra")
      const shown = list.filter(visNode), extra = EKSTRA && !state.kjerne ? shown.filter((n) => n.nivaa !== 1 && (n.type === 'omgrep' || n.type === 'prosedyre')).length : 0;
      const metaLine = isF ? 'det faget føreset' : summaryText(EKSTRA ? shown.filter((n) => n.nivaa === 1) : shown) + (extra ? `, ${extra} ekstra` : '');
      // what the box holds, from the most to the least; the first that fits the area wins (a small area on a narrow screen holds the name only)
      const ladder = [{ meta: 1 }, { meta: 0 }];
      let res = null;
      for (let step = 0; step < ladder.length && !res; step++) {
        const cfg = ladder[step], last = step === ladder.length - 1;
        // the name as large as fits: three lines at most, no word wider than the box; it may shrink a little before the line is dropped
        for (let nfs = (nar ? 15 : 19) * sp, minNfs = (last ? 11 : (nar ? 15 : 19) * 0.8) * sp; nfs >= minNfs * 0.999; nfs *= 0.94) {
          const nm = measure(name, `700 ${nfs}px ${DISPLAY}`, nfs, tw, 1.12);
          if (nm.lines.length > 3 || nm.w > tw + 1) continue;
          const mt = cfg.meta && metaLine ? packParts([metaLine], ', ', `500 ${mfs}px ${SANS}`, mfs, tw, 1.15, 2) : { lines: [], h: 0 };
          const km = { lines: [], h: 0 };
          const nameH = nm.lines.length * nfs * 1.12;
          const ch = pad + nameH + (mt.h ? gap + mt.h : 0) + (km.h ? gap + km.h : 0) + pad;
          if (ch > room && !(last && nfs * 0.94 < minNfs)) continue; // too tall: try a smaller name, and at the smallest accept it
          const top = -ch / 2;
          res = {
            cw, ch, tw, nfs, mfs, kfs, nameLines: nm.lines, metaText: mt.lines.join('\n'), kmText: km.lines.join('\n'),
            nameY: top + pad + nameH / 2, metaY: top + pad + nameH + gap + mt.h / 2, kmY: top + pad + nameH + (mt.h ? gap + mt.h : 0) + gap + km.h / 2,
          };
          break;
        }
      }
      if (!res) { // not even the name fits: draw it small anyway
        let nfs = 11 * sp, nm = measure(name, `700 ${nfs}px ${DISPLAY}`, nfs, tw, 1.12);
        while (nm.w > tw + 1 && nfs > 4 * sp) { nfs *= 0.94; nm = measure(name, `700 ${nfs}px ${DISPLAY}`, nfs, tw, 1.12); } // a long word in a narrow box
        const ch = pad * 2 + nm.lines.length * nfs * 1.12;
        res = { cw, ch, tw, nfs, mfs, kfs, nameLines: nm.lines, metaText: '', kmText: '', nameY: 0, metaY: 0, kmY: 0 };
      }
      out[cid] = res;
    }
    return out;
  }
  // The arrows between the tema boxes run around the boxes in between (route.js, the same router the build uses for the map), and the
  // number of each arrow sits on a straight stretch of it where it covers no box and no other number. Sizes are in model units, so they
  // are multiplied by 1/Z.t like the boxes.
  function routeMeta() {
    const sp = 1 / Z.t;
    const boxes = Object.entries(TM).map(([cid, t]) => { const a = LAYOUT.areas[cid]; return { id: cid, x1: a.x - t.cw / 2, x2: a.x + t.cw / 2, y1: a.y - t.ch / 2, y2: a.y + t.ch / 2, x: a.x, y: a.y, w: t.cw, h: t.ch }; });
    const byBox = new Map(boxes.map((b) => [b.id, b]));
    const metas = cy.edges('[?meta]').toArray().filter((e) => byBox.has(e.data('src')) && byBox.has(e.data('dst')));
    const len = (e) => { const a = byBox.get(e.data('src')), b = byBox.get(e.data('dst')); return Math.abs(a.x - b.x) + Math.abs(a.y - b.y); };
    metas.sort((p, q) => len(p) - len(q) || p.id().localeCompare(q.id()));
    const res = routeEdges({ obstacles: boxes, edges: metas.map((e) => ({ id: e.id(), from: e.data('src'), to: e.data('dst') })), step: 7 * sp, pad: 9 * sp, turn: 5, margin: 50 * sp });
    const placed = []; // the numbers so far: [x1, y1, x2, y2]
    // the badge of a box ("nytt for 1P") sits on its top right corner: a number keeps off that too
    const badged = new Set(cy.nodes('.ghost[?area]').map((g) => g.data('of')));
    const badgeZones = boxes.filter((b) => badged.has('a:' + b.id)).map((b) => ({ x1: b.x2 - 150 * sp, x2: b.x2, y1: b.y1 - 24 * sp, y2: b.y1 }));
    const hit = (r, list, m) => list.some((q) => r[0] < q.x2 + m && r[2] > q.x1 - m && r[1] < q.y2 + m && r[3] > q.y1 - m);
    const asBox = (r) => ({ x1: r[0], y1: r[1], x2: r[2], y2: r[3] });
    cy.batch(() => {
      for (const e of metas) {
        const r = res.get(e.id());
        if (!r) continue;
        const S = byBox.get(e.data('src')), T = byBox.get(e.data('dst'));
        e.data({ rt: true, ...toSegments(r.pts, S, T) });
        const lab = cy.getElementById('ml:' + e.id());
        if (lab.empty()) continue;
        const fs = 12 * sp, text = String(e.data('count')), m = measure(text, `700 ${fs}px ${MONO}`, fs, 4000, 1), w = Math.max(m.w + 9 * sp, 16 * sp), h = fs * 1.35;
        const total = pathLength(r.pts);
        // along the arrow from the middle outwards: first a straight stretch away from the bends where nothing is covered, then anywhere
        // that covers nothing; then beside the arrow where it covers nothing (boxes too close, or two arrows side by side); then on the
        // arrow sideways out of the arrow (below), then on the arrow over another number, then beside it over another number; the middle if there is no such place
        const fr = Array.from({ length: 33 }, (_, i) => 0.04 + i * 0.03).sort((p, q) => Math.abs(p - 0.5) - Math.abs(q - 0.5));
        const rectAt = (p, dx, dy) => [p.x + dx - w / 2, p.y + dy - h / 2, p.x + dx + w / 2, p.y + dy + h / 2];
        const onBox = (rect, tight) => hit(rect, boxes, tight ? 0 : 2 * sp) || (!tight && hit(rect, badgeZones, 0));
        let at = null;
        const tryPasses = (passes) => { for (const pass of passes) {
          for (const f of fr) {
            const p = pointAlong(r.pts, total * f);
            if (!p) continue;
            if (pass === 0 && (p.at < w / 2 + 6 * sp || p.run - p.at < w / 2 + 6 * sp)) continue; // keep off the bends
            const beside = pass >= 3 ? [[(w / 2 + 3 * sp) * (p.vertical ? 1 : 0), (h / 2 + 2 * sp) * (p.vertical ? 0 : 1)], [-(w / 2 + 3 * sp) * (p.vertical ? 1 : 0), -(h / 2 + 2 * sp) * (p.vertical ? 0 : 1)]] : [[0, 0]];
            for (const [dx, dy] of beside) {
              const rect = rectAt(p, dx, dy);
              if (onBox(rect, pass >= 2) || ((pass < 2 || pass === 3) && hit(rect, placed.map(asBox), 4 * sp))) continue;
              at = { p: { x: p.x + dx, y: p.y + dy }, rect }; break;
            }
            if (at) break;
          }
          if (at) break;
        } };
        tryPasses([0, 1, 3]);
        // still nothing (two boxes right above each other with two arrows in the gap between them): slide the number sideways from the
        // arrow, further and further out, to the first spot that covers no box and no other number; only then over another number
        if (!at) {
          const far = 240 * sp;
          for (const f of fr) {
            const p = pointAlong(r.pts, total * f);
            if (!p) continue;
            const near = p.vertical ? w / 2 + 3 * sp : h / 2 + 2 * sp;
            for (let d = near; d <= far && !at; d += 4 * sp) {
              for (const sign of [1, -1]) {
                const rect = rectAt(p, p.vertical ? sign * d : 0, p.vertical ? 0 : sign * d);
                if (onBox(rect, true) || hit(rect, badgeZones, 0) || hit(rect, placed.map(asBox), 4 * sp)) continue;
                at = { p: { x: (rect[0] + rect[2]) / 2, y: (rect[1] + rect[3]) / 2 }, rect }; break;
              }
            }
            if (at) break;
          }
        }
        if (!at) tryPasses([2, 4]);
        if (!at) { const p = pointAlong(r.pts, total / 2); at = { p, rect: rectAt(p, 0, 0) }; }
        placed.push(at.rect);
        lab.data({ w, h, fs, cr: 5 * sp });
        lab.position({ x: at.p.x, y: at.p.y });
      }
    });
  }
  function layoutTema() {
    TM = buildTema();
    cy.batch(() => {
      for (const [cid, t] of Object.entries(TM)) {
        const set = (id, d) => { const el = cy.getElementById(id); if (el.nonempty()) el.data(d); };
        set('l:' + cid, { label: t.nameLines.join('\n'), nfs: t.nfs, tw: t.tw });
        set('m:' + cid, { label: t.metaText, fs: t.mfs, tmw: t.tw + 8 });
        set('q:' + cid, { label: t.kmText, fs: t.kfs, tmw: t.tw + 8 });
      }
    });
    // the arrows and their numbers are as big on the screen at every map size
    const sp = 1 / Z.t;
    cy.batch(() => cy.edges('[?meta]').forEach((e) => e.data({ w: Math.round((1.4 + Math.sqrt(e.data('count')) * 0.95) * sp * 10) / 10 })));
    cy.batch(() => cy.nodes('.ghost[?area]').forEach((g) => { // the badges of the boxes follow the zoom of the Tema level too
      const fs = g.data('fs0') * sp, m = measure(g.data('label'), `700 ${fs}px ${SANS}`, fs, 4000, 1);
      g.data({ fs, w: m.w + 14 * sp, h: Math.round(fs * 1.6) });
    }));
    routeMeta();
  }
  const areaNode = (cid) => cy.getElementById('a:' + cid);

  // Sizes, opacities and positions from the zoom: boxes far out, areas with nodes in the middle, satellites close up.
  // forced = { s1, s2 } draws a level whatever the zoom is (the poster).
  function renderLevels(zIn, force, forced) {
    if (!cy || state.tema) return; // the tema view has no levels: its boxes are drawn as the layout has them
    const z = zIn || cy.zoom();
    const z1 = smooth(z, Z.t * 1.05, Z.k * 0.95); // 0 = Tema, 1 = the tema boxes have opened
    const z2 = smooth(z, Z.k * 1.03, Z.d * 0.97); // 1 = the level 2 nodes are in
    // what is drawn: the levels of the zoom, a fixed level (the poster), or everything ("Vis alle omgrep og metodar")
    const all = !forced && state.alt && !state.kjerne;
    const s1 = forced ? forced.s1 : all ? 1 : z1, s2 = forced ? forced.s2 : all ? 1 : z2;
    const level = forced ? (s1 < 0.5 ? 'tema' : s2 > 0.5 ? 'detalj' : 'kart') : z1 < 0.5 ? 'tema' : z2 > 0.5 ? 'detalj' : 'kart';
    const key = [s1.toFixed(3), s2.toFixed(3), all ? level : '', Z.t.toFixed(3), KART.fade.toFixed(3), [...KART.dim].join(','), KART.hot || ''].join('|');
    if (key === KART.key && !force) return;
    KART.key = key; KART.s1 = s1; KART.s2 = s2;
    const tt = 1 - smooth(s1, 0, 0.5), open = smooth(s1, 0.1, 0.85), nodeIn = smooth(s1, 0.3, 0.9);
    const fkf = (el) => (el.data(el.isEdge() ? 'fkedge' : 'fk') ? KART.fade : 1); // the forkunnskap elements fade with the switch
    cy.batch(() => {
      cy.nodes('[kind="carea"]').forEach((ar) => {
        const cid = ar.data('cid'), t = TM[cid], f = fkf(ar), w = ar.data('w'), h = ar.data('h'), ax = ar.position('x'), ay = ar.position('y');
        const dimF = lerp(1, KART.dim.has(cid) ? 0.3 : 1, tt);
        ar.data({
          cw: t ? lerp(t.cw, w, open) : w, ch: t ? lerp(t.ch, h, open) : h, cr: lerp(16, 46, open), tt,
          bgop: f * dimF, bop: f * dimF,
          abw: lerp(2.6, 1.5, open) + (KART.hot === cid ? 1.6 * tt : 0), top: tt * f * dimF,
        });
        if (!t) return;
        const l = cy.getElementById('l:' + cid), band = l.data('band');
        l.data({ fs: lerp(t.nfs, 22, open), tmw: lerp(t.tw + 8, w - 56, open), lop: Math.min(1, lerp(1, 0.65, open) * lerp(1, 0.75, s2) * f * dimF * (KART.hot === cid && tt < 0.5 ? 1.5 : 1)) });
        l.position({ x: ax, y: lerp(ay + t.nameY, ay - h / 2 + band / 2 + 2, open) });
        for (const [role, id] of [['meta', 'm:'], ['km', 'q:']]) {
          const q = cy.getElementById(id + cid), lop = (1 - smooth(s1, 0, 0.3)) * f * dimF;
          q.data('lop', lop);
          q.position({ x: ax, y: ay + t[role + 'Y'] });
          q.toggleClass('zoff', lop < 0.02);
        }
      });
      cy.nodes('.ghost[?area]').forEach((g) => { // the badges of the tema boxes follow the top right corner of their box
        const p = cy.getElementById(g.data('of'));
        if (p.empty()) return;
        g.data({ dx: p.data('cw') / 2 - g.data('w') / 2 - 6, dy: -p.data('ch') / 2 - 1 });
        g.position({ x: p.position('x') + g.data('dx'), y: p.position('y') + g.data('dy') });
      });
      cy.nodes('[kind="node"][?kart]').forEach((n) => {
        const w0 = n.data('w0'), h0 = n.data('h0'), f = fkf(n);
        if (n.data('lvl') === 1) {
          const sc = lerp(0.35, 1, nodeIn);
          n.data({ cw: w0 * sc, ch: h0 * sc, cr: 9, bw: lerp(2.4, 1.6, nodeIn), lop: smooth(s1, 0.55, 0.95) * f, op: nodeIn * f, opd: 0.45 * nodeIn * f, opf: 0.12 * nodeIn * f });
          n.toggleClass('zoff', nodeIn * f < 0.02);
        } else {
          const sc = lerp(0.55, 1, s2);
          n.data({ cw: w0 * sc, ch: h0 * sc, cr: 8, bw: 1, lop: smooth(s2, 0.5, 1) * f, op: s2 * f, opd: s2 * 0.45 * f, opf: s2 * 0.12 * f });
          n.toggleClass('zoff', s2 * f < 0.02);
          if (n.data('ek')) { // "ekstra" under the name follows the size of the node
            n.data('tmy', -6 * sc);
            const g = cy.getElementById(`g:${n.id()}:ek`);
            if (g.nonempty()) { g.data({ cfs: 9 * sc, w: w0 * sc, h: 11 * sc, dx: 0, dy: (g.data('nh') / 2 + 0.5) * sc }); g.position({ x: n.position('x'), y: n.position('y') + g.data('dy') }); }
          }
        }
      });
      // while the map glides, the ends of an edge can lie on top of each other: Cytoscape cannot draw that, so the edge waits
      const clash = (e) => {
        if (!tween) return false;
        const a = e.source(), b = e.target();
        const m = 16; // an arrow needs a little room between its ends as well
        return Math.abs(a.position('x') - b.position('x')) < (a.data('cw') + b.data('cw')) / 2 + m && Math.abs(a.position('y') - b.position('y')) < (a.data('ch') + b.data('ch')) / 2 + m;
      };
      cy.edges().forEach((e) => {
        if (e.data('meta')) {
          const dimF = KART.dim.has(e.data('src')) || KART.dim.has(e.data('dst')) ? 0.25 : 1;
          const op = (1 - smooth(s1, 0, 0.2)) * 0.9 * fkf(e) * dimF; // gone before the boxes start to grow into each other
          e.data('op', op);
          const off = op < 0.02 || clash(e);
          e.toggleClass('zoff', off);
          const lab = cy.getElementById('ml:' + e.id());
          if (lab.nonempty()) { lab.data('op', op); lab.toggleClass('zoff', off); }
        } else if (e.data('kart')) {
          const eb = e.data('eb');
          // close up with no node chosen the arrows are calmer, so the names can be read
          const calm = state.sel ? 1 : lerp(1, 0.5, s2);
          const op = (e.data('ov') ? eb * nodeIn * (e.data('keep') ? 1 : 1 - s2) : eb * s2) * fkf(e) * calm;
          // close up with a node chosen, the arrows that are not the node's or its neighbours' fade out altogether
          e.data({ op, opd: op * 0.25 * (state.sel ? 1 - smooth(s2, 0.25, 0.75) : 1), opn: Math.min(1, op * 1.6 + (op > 0.02 ? 0.3 : 0)) });
          e.toggleClass('zoff', op < 0.02 || clash(e));
        }
      });
      syncKartGhosts();
    });
    state.level = level;
    if (level !== KART.level) { KART.level = level; renderHint(); renderLevelButtons(); }
    scheduleViewport();
  }
  // the badges follow their node: gone while the node is, faded with its opacity otherwise
  function syncKartGhosts() {
    if (state.tema) return; // the badges of the tema view stay as addBadge made them
    cy.nodes('.ghost[?kart]').forEach((g) => {
      const p = cy.getElementById(g.data('of'));
      if (p.empty()) return;
      const area = !!g.data('area');
      const op = area ? p.data('top') : g.data('role') === 'ek' ? p.data('lop') : p.data('op') * smooth(KART.s1, 0.7, 1);
      g.data({ op, opd: op * 0.45, opf: op * 0.12 });
      g.toggleClass('zoff', op < 0.02 || p.hasClass('zoff'));
    });
  }
  let levelFrame = 0;
  const scheduleLevels = () => { if (!levelFrame) levelFrame = requestAnimationFrame(() => { levelFrame = 0; renderLevels(); }); };
  // HTML that follows the nodes (ctx.stageLayer): the layers place it in the hook viewport, which runs once per frame after a pan, a zoom,
  // a change of the levels or an update
  let viewportFrame = 0;
  const syncViewport = () => {
    viewportFrame = 0;
    if (!started) return;
    LAYERS.call(mode(), 'viewport', api); // #stageLayer shares the grid cell of #cy (style.css .stage), so it is always over the map
  };
  const scheduleViewport = () => { if (!viewportFrame) viewportFrame = requestAnimationFrame(syncViewport); };
  // A real node as it is on the screen now (for the hook viewport): the box in pixels of the stage, its opacity, and whether it is dimmed.
  // null when the node is not drawn (hidden, out at this zoom, a grey neighbour in the tema view, not on the map).
  function nodeBox(id) {
    if (!cy) return null;
    const n = cy.getElementById(id);
    if (n.empty() || n.data('kind') !== 'node' || n.data('grey') || n.hasClass('hide') || n.hasClass('zoff') || !n.visible()) return null;
    const op = n.effectiveOpacity();
    if (op < 0.02) return null;
    const b = n.renderedBoundingBox({ includeLabels: false, includeOverlays: false, includeEdges: false });
    return { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2, w: b.w, h: b.h, op, dim: n.hasClass('dim'), sel: n.hasClass('sel') };
  }

  // The zoom and the pan that show a whole layout at Tema: the map fits the stage, but never below a readable zoom
  // (a narrow screen starts at the top left and the map reaches past the edge).
  function kartView(layout) {
    const b = layout.bounds, pad = narrow() ? 12 : 24, W = cy.width(), H = cy.height();
    const zFit = Math.min((W - pad * 2) / (b.x2 - b.x1), (H - pad * 2) / (b.y2 - b.y1));
    const zMin = narrow() ? 0.2 : 0.38;
    const z = clamp(Math.max(zFit, zMin), 0.1, 1.2);
    const cx = W / 2 - ((b.x1 + b.x2) / 2) * z, cyy = H / 2 - ((b.y1 + b.y2) / 2) * z;
    const pan = zFit >= zMin ? { x: cx, y: cyy } : { x: pad - b.x1 * z, y: (b.y2 - b.y1) * z <= H - pad * 2 ? cyy : pad - b.y1 * z };
    return { zt: z, zoom: z, pan };
  }
  // Take in a new stage size or layout: new anchors, new box sizes
  function refreshAnchors() {
    cy.resize();
    const v = kartView(LAYOUT);
    setAnchors(v.zt);
    layoutTema();
    KART.key = '';
    return v;
  }
  // The stage changed size (the card, a window): the anchors are taken in again for the new size and the view stays as it is. Only when the
  // new anchors would put the zoom on another level is it carried over (around the middle of the stage), so the level never changes by itself.
  function keepAnchors() {
    const a0 = { t: Z.t, k: Z.k, d: Z.d }, z = cy.zoom(), was = levelAt(z, a0), c = stageCentre();
    refreshAnchors();
    if (levelAt(z) !== was) {
      const z1 = carryZoom(z, a0, Z);
      cy.viewport({ zoom: z1, pan: { x: cy.width() / 2 - c.x * z1, y: cy.height() / 2 - c.y * z1 } });
    }
    renderLevels(0, true);
  }
  // "Vis heile kartet" over the map while the view has (almost) nothing of the map in it: swiped away on a phone, or zoomed out of reach
  function checkLost() {
    const btn = $('homeBtn');
    if (!cy || !btn) return;
    if (linjerOn() || sfaerOn()) { btn.hidden = true; return; } // the line map or the spheres are in front: nothing is lost
    const b = state.tema ? (temaLayout(state.tema) || {}).bounds : LAYOUT && LAYOUT.bounds;
    if (!b) { btn.hidden = true; return; }
    const e = cy.extent();
    const w = Math.max(0, Math.min(e.x2, b.x2) - Math.max(e.x1, b.x1)), h = Math.max(0, Math.min(e.y2, b.y2) - Math.max(e.y1, b.y1));
    const seen = (w * h) / Math.max(1, e.w * e.h); // the share of the stage that has the map in it
    const lost = seen < 0.08 && !tween;
    btn.textContent = state.tema ? 'Vis heile temaet' : 'Vis heile kartet';
    btn.hidden = !lost;
  }
  let lostFrame = 0;
  const scheduleLost = () => { if (!lostFrame) lostFrame = requestAnimationFrame(() => { lostFrame = 0; checkLost(); }); };
  function showWhole() {
    if (state.tema) { const v = temaView(); TV.z = v.zoom; cy.stop(); cy.animate({ zoom: v.zoom, pan: v.pan }, { duration: reduceMotion() ? 0 : 350, easing: 'ease-in-out-sine' }); }
    else goLevel('tema');
  }
  function fitKart() {
    if (state.tema) { fitTemaView(); return; }
    const v = refreshAnchors();
    cy.viewport({ zoom: v.zoom, pan: v.pan });
    renderLevels(0, true);
  }

  // ----- the tema view: one tema at a time -----
  // The nodes of a tema (level 1 and 2 together) big in a frame in the colour of the tema, the nodes of other temaa it is tied to by a
  // byggjer_paa arrow small and grey outside it with the name of their tema under them, and only the arrows between these. Positions and
  // routes are fixed, from the build (temalayout.mjs); the view replaces the elements of the zoom surface (rebuild) while state.tema is set.
  // The way in is a zoom on the tema and a short fade of the stage; the way out is the same backwards (not with prefers-reduced-motion).
  const TV = { z: 0, token: 0, fading: false };
  const TEMA_NARROW_MIN = 1; // the lowest zoom of the tema view on a narrow screen: names of 12 (grey neighbours, the captions there) are 12 px // z: the zoom that fits the view; token: a newer opening or leaving cancels an older one; fading: a tema is about to open from the surface
  const temaLayout = (cid) => (LAYOUT && (state.kjerne && LAYOUT.temaKjerne ? LAYOUT.temaKjerne : LAYOUT.tema) || {})[cid] || null;
  const canTema = (cid) => !!(cy && hasTema && temaLayout(cid));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function fadeStage(to, ms, token) {
    const el = $('cy');
    el.style.transition = `opacity ${ms}ms ease`;
    el.style.opacity = String(to);
    return sleep(ms).then(() => { if (to === 1 && token === TV.token) { el.style.opacity = ''; el.style.transition = ''; } });
  }
  const resetStage = () => { $('cy').style.opacity = ''; $('cy').style.transition = ''; };

  // The route of an arrow of the tema view, as the data the segments style reads (see routeData for the zoom surface)
  function temaRouteData(TL, key, k, source, target) {
    const pts = TL.routes[key], a = TL.nodes[source], b = TL.nodes[target];
    if (!pts || !a || !b) return { rt: false };
    return { rt: true, ...toSegments(source === k.fra ? pts : pts.slice().reverse(), a, b) };
  }
  function buildTemaElements(cid) {
    const TL = temaLayout(cid), els = [], f = TL.frame, isF = cid === 'forkunnskap', has = new Set();
    els.push({ group: 'nodes', data: { id: 'f:' + cid, kind: 'tframe', cid, fk: isF, label: '', w: f.w, h: f.h }, position: { x: f.x, y: f.y } });
    els.push({ group: 'nodes', data: { id: 'l:' + cid, kind: 'clabel', cid, fk: isF, label: klyngeLabel(cid), fs: 22, tmw: f.w - 56, lop: 0.65 }, position: { x: f.x, y: f.y - f.h / 2 + f.band / 2 } });
    for (const [id, p] of Object.entries(TL.nodes)) {
      const n = byId.get(id);
      if (!n || !visNode(n)) continue;
      const grey = p.role !== 'own';
      has.add(id);
      els.push({ group: 'nodes', classes: grey ? 'grey' : '', data: {
        id, kind: 'node', tv: true, grey, lvl: p.l, label: p.lines.join('\n'), type: n.type, fk: isFk(n), grp: groupOf(n), km: n.km || [],
        w0: p.w, h0: p.h, w: p.w, h: p.h, fs: grey ? 12 : p.l === 1 ? 16 : 14, tmy: grey ? -(p.capH + 3) / 2 : EKSTRA && p.l === 2 ? -7 : 0, ek: EKSTRA && !grey && p.l === 2 }, position: { x: p.x, y: p.y } });
      if (EKSTRA && !grey && p.l === 2) els.push(ghost(id, 'ek', 'ekstra', p.w, 12, 0, p.lines.length * 8.5 + 1, { tv: true, cfs: narrow() ? 12 : 10 }));
      if (grey) els.push(ghost(id, 'cap', p.cap.join('\n'), p.w, p.capH, 0, (p.nameH + 3) / 2, { tv: true, cfs: narrow() ? 12 : 10 })); // 12 on a phone: 12 px at its lowest zoom
    }
    // the arrows (src/kartkantar.js, the same list the build routed): between the nodes of the tema, and byggjer_paa to and from the grey ones
    for (const e of temaMembers(data, cid, { withoutForkunnskap: !state.showFk, berreKjerne: state.kjerne && !!LAYOUT.temaKjerne }).edges) {
      const k = e.k, { source, target } = arrowEnds(k, false);
      if (!has.has(source) || !has.has(target)) continue;
      els.push({ group: 'edges', data: { id: e.key, source, target, type: k.type, tv: true, impl: !!k.implisitt, flow: FLOW_TYPES.has(k.type), fkedge: false, greyedge: e.grey,
        ...temaRouteData(TL, e.key, k, source, target) } });
    }
    return els;
  }

  // The zoom and the pan that show the whole view; never below a readable zoom (then the view starts at its top left and reaches past the edge)
  function temaView() {
    // room at the bottom for the zoom buttons and the "?"
    const b = temaLayout(state.tema).bounds, pad = narrow() ? 12 : 28, top = pad, bottom = pad + (narrow() ? 38 : 30), W = cy.width(), H = cy.height();
    const zFit = Math.min((W - pad * 2) / (b.x2 - b.x1), (H - top - bottom) / (b.y2 - b.y1));
    // a narrow screen never goes below the zoom where the smallest name (a grey neighbour, 12) is 12 px: the view is panned instead
    const zMin = narrow() ? TEMA_NARROW_MIN * Math.max(1, textScale()) : 0.55 * textScale();
    const z = clamp(Math.max(zFit, zMin), 0.1, Math.max(zMin, 1.25 * textScale()));
    const mid = { x: W / 2 - ((b.x1 + b.x2) / 2) * z, y: (top + H - bottom) / 2 - ((b.y1 + b.y2) / 2) * z };
    // too wide: the frame of the tema in the middle (the grey neighbours at the sides are a pan away); too tall: from the top
    const f = temaLayout(state.tema).frame;
    return { zoom: z, pan: {
      x: (b.x2 - b.x1) * z <= W - pad * 2 ? mid.x : f.w * z <= W - pad * 2 ? W / 2 - f.x * z : pad - (f.x - f.w / 2) * z,
      y: (b.y2 - b.y1) * z <= H - top - bottom ? mid.y : top - b.y1 * z } };
  }
  function fitTemaView() {
    cy.resize();
    const v = temaView();
    TV.z = v.zoom;
    cy.minZoom(v.zoom * 0.5); cy.maxZoom(2.5);
    cy.viewport({ zoom: v.zoom, pan: v.pan });
  }
  // A chosen node that lies outside the stage (a long view on a small screen) is brought in
  function revealNode(id) {
    requestAnimationFrame(() => {
      cy.resize();
      const n = cy.getElementById(id);
      if (n.empty()) return;
      const p = n.renderedPosition(), m = 50;
      if (p.x < m || p.y < m || p.x > cy.width() - m || p.y > cy.height() - m) cy.animate({ center: { eles: n } }, { duration: reduceMotion() ? 0 : 220 });
    });
  }

  // The name of the tema, what is in it and its competence goals, and the way back
  function renderTemaBar() {
    const on = !!state.tema, bar = $('temaBar');
    bar.hidden = !on;
    $('temaBack').hidden = !on;
    $('crumbAll').hidden = on;
    $('stage').classList.toggle('intema', on);
    syncSurface();
    if (!on) { $('temaGoals').replaceChildren(); return; }
    const cid = state.tema;
    bar.style.setProperty('--tc', temaColor(cid));
    $('temaName').textContent = klyngeLabel(cid);
    $('temaCount').textContent = summaryText(clusterNodes.get(cid).filter(visNode));
    // the goals of the tema: one button ("7 mål", or the chosen goal) that opens a short list, so the bar keeps to one line
    const goals = [...clusterKm.get(cid)].map((id) => byId.get(id)).filter(Boolean).sort((a, b) => a.namn.localeCompare(b.namn));
    if (!goals.length) { $('temaGoals').replaceChildren(); return; }
    const chosen = goals.find((k) => k.id === state.km);
    const pop = h('div', { class: 'kmpop', id: 'kmPop', role: 'group', 'aria-label': 'Kompetansemål i temaet', hidden: '' },
      goals.map((k) => h('button', { class: 'kmchip', type: 'button', 'aria-pressed': String(state.km === k.id), title: `${k.namn}: ${lab(k.tekst)}`,
        onclick: () => { setKmPop(false); selectKm(k.id, true); } }, h('span', { class: 'kmkode' }, k.namn), h('span', { class: 'kmtxt' }, lab(k.tekst)))));
    const btn = h('button', { class: 'kmmore', type: 'button', 'aria-expanded': 'false', 'aria-controls': 'kmPop', 'aria-pressed': String(!!chosen),
      title: 'Kompetansemåla i temaet', onclick: () => setKmPop(pop.hidden) }, chosen ? chosen.namn : `${goals.length} mål`);
    $('temaGoals').replaceChildren(btn, pop);
  }
  // open or close the list of goals in the bar (Escape and a click outside close it too)
  function setKmPop(open) {
    const pop = $('kmPop'), btn = document.querySelector('#temaGoals .kmmore');
    if (!pop || !btn) return;
    pop.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (open) (pop.querySelector('[aria-pressed="true"]') || pop.querySelector('button')).focus();
  }
  document.addEventListener('pointerdown', (e) => { const g = $('temaGoals'); if (g && !g.contains(e.target)) setKmPop(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('kmPop') && !$('kmPop').hidden) { e.stopPropagation(); setKmPop(false); const b = document.querySelector('#temaGoals .kmmore'); if (b) b.focus(); } }, true);

  // Swap the surface for the view of a tema (no animation): the choice that does not belong to the tema is let go
  function enterTemaNow(cid, opts) {
    cy.stop();
    finishTween();
    if (state.km && !clusterKm.get(cid).has(state.km)) state.km = null;
    const want = opts.sel && byId.get(opts.sel), keep = state.sel && groupOf(byId.get(state.sel)) === cid ? state.sel : null;
    state.sel = want && visNode(want) && !isKm(want) && groupOf(want) === cid ? want.id : keep;
    if (want && state.sel === want.id) { LAYERS.call(mode(), 'onSelect', want, api); state.km = null; }
    state.tema = cid; state.level = 'detalj'; KART.hot = null;
    $('cy').style.cursor = '';
    renderTemaBar();
    cy.resize();
    rebuild();
    update();
    fitTemaView();
    if (state.sel) revealNode(state.sel);
  }
  // ... and back: the surface is built again and stands on the tema we came from, at the Kart zoom
  function exitTemaNow(cid) {
    cy.stop();
    state.tema = null;
    renderTemaBar();
    cy.resize();
    setAnchors(kartView(LAYOUT).zt);
    rebuild();
    const a = LAYOUT.areas[cid] || LAYOUT.areas[Object.keys(LAYOUT.areas)[0]];
    cy.viewport({ zoom: Z.k, pan: { x: cy.width() / 2 - a.x * Z.k, y: cy.height() / 2 - a.y * Z.k } });
    KART.key = '';
    renderLevels(0, true);
    update();
  }

  // Open a tema: from the surface by zooming in on it, from another tema sideways. opts.sel: a node of the tema to choose.
  async function openTema(cid, opts) {
    opts = opts || {};
    if (!cy) return;
    if (!canTema(cid)) { if (state.tema) leaveTema({ then: opts.sel ? () => select(opts.sel, { center: true }) : null }); else focusArea(cid); return; }
    if (state.tema === cid) { if (opts.sel) select(opts.sel, { center: true }); return; }
    const my = ++TV.token, anim = !reduceMotion();
    finishTween();
    if (anim) {
      TV.fading = !state.tema; // on the surface until the swap
      if (!state.tema && !linjerOn() && !sfaerOn()) { const a = LAYOUT.areas[cid]; cy.resize(); glide(Z.k, { x: a.x, y: a.y }, 230); await sleep(120); }
      if (my !== TV.token) return;
      await fadeStage(0, 110, my);
      if (my !== TV.token) return;
    } else resetStage();
    TV.fading = false;
    enterTemaNow(cid, opts);
    if (anim) await fadeStage(1, 150, my);
  }
  // Leave the tema view for the surface: opts.level (tema, the default, kart or detalj) is where the view lands, opts.then replaces that
  async function leaveTema(opts) {
    opts = opts || {};
    if (!state.tema) { if (opts.then) opts.then(); return; }
    const my = ++TV.token, cid = state.tema, anim = !reduceMotion();
    if (anim) { await fadeStage(0, 110, my); if (my !== TV.token) return; } else resetStage();
    exitTemaNow(cid);
    if (anim) { await fadeStage(1, 130, my); if (my !== TV.token) return; }
    if (opts.then) { opts.then(); return; }
    if (linjerOn()) { revealStation(cid); return; } // back on the line map, at the line of the tema
    if (sfaerOn()) { syncSurface(); renderSfaerar(); return; }
    const level = opts.level || 'tema';
    if (level !== 'tema') goLevel(level); else if (anim) goTema(); else fitKart();
  }

  // ----- the switch "Vis forkunnskapar": glide from one fixed layout to the other, then fit -----
  const TWEEN_MS = 400;
  let tween = null;
  const finishTween = () => { if (tween) tween.end(); };
  const reduceMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
  const fkParts = () => { // everything that belongs to the forkunnskap tema; its edges go with the nodes
    const gone = cy.nodes('[?fk]');
    const badges = cy.nodes('.ghost').filter((g) => { const p = cy.getElementById(g.data('of')); return p.nonempty() && gone.contains(p); });
    return gone.union(badges);
  };

  function transitionKart(on) {
    const to = on ? LAYOUT_FULL : LAYOUT_NOFK, was = LAYOUT.areas;
    LAYOUT = to; // everything that looks positions up (search, goals, the tema buttons) follows the target at once
    cy.resize();
    if (on) { // the forkunnskap elements come back at their places in the full layout, invisible until the glide has begun
      KART.fade = 0;
      cy.add(buildKartElements().filter((el) => cy.getElementById(el.data.id).empty()));
    }
    applyRoutes(); // the arrows take the routes of the target layout
    // the view keeps its level: the zoom scales with the anchors, and the middle of the stage stays on the same spot of the same tema
    const vt = kartView(to), z0 = cy.zoom(), v0 = { zoom: z0, pan: { ...cy.pan() }, zt: Z.t };
    const here = stageCentre(), from = nearestArea(here, was);
    const v1 = { zt: vt.zt, zoom: carryZoom(z0, { t: Z.t, k: Z.k, d: Z.d }, { t: vt.zt, ...anchorsFor(vt.zt) }) };
    const home = from && to.areas[from.cid] ? { a: to.areas[from.cid] } : nearestArea(here, to.areas);
    const centre1 = from && home ? { x: home.a.x + (here.x - from.a.x), y: home.a.y + (here.y - from.a.y) } : here;
    v1.pan = { x: cy.width() / 2 - centre1.x * v1.zoom, y: cy.height() / 2 - centre1.y * v1.zoom };
    const nodes0 = [], areas0 = [];
    for (const [id, p] of Object.entries(to.nodes)) {
      const n = cy.getElementById(id);
      if (n.nonempty()) nodes0.push({ n, from: { ...n.position() }, to: p });
    }
    for (const [cid, a] of Object.entries(to.areas)) {
      const area = areaNode(cid);
      if (area.empty()) continue;
      areas0.push({ area, a, from: { x: area.position('x'), y: area.position('y'), w: area.data('w'), h: area.data('h') } });
    }
    const f0 = on ? 0 : 1, f1 = on ? 1 : 0;
    const apply = (e) => {
      cy.batch(() => {
        for (const m of nodes0) m.n.position({ x: lerp(m.from.x, m.to.x, e), y: lerp(m.from.y, m.to.y, e) });
        for (const m of areas0) {
          m.area.position({ x: lerp(m.from.x, m.a.x, e), y: lerp(m.from.y, m.a.y, e) });
          m.area.data({ w: lerp(m.from.w, m.a.w, e), h: lerp(m.from.h, m.a.h, e) });
        }
        KART.fade = lerp(f0, f1, e);
        Z.t = lerp(v0.zt, v1.zt, e); Object.assign(Z, anchorsFor(Z.t));
        cy.viewport({ zoom: lerp(v0.zoom, v1.zoom, e), pan: { x: lerp(v0.pan.x, v1.pan.x, e), y: lerp(v0.pan.y, v1.pan.y, e) } });
        placeGhosts();
        renderLevels(0, true);
      });
    };
    const end = () => {
      if (tween && tween.raf) cancelAnimationFrame(tween.raf);
      tween = null;
      apply(1);
      if (!on) cy.remove(fkParts()); // the edges of the nodes go with them
      KART.fade = 1;
      setAnchors(kartView(LAYOUT).zt); // the stage as it is now (it may have changed size during the glide)
      layoutTema();
      cy.viewport({ zoom: v1.zoom, pan: v1.pan });
      KART.key = '';
      renderLevels(0, true);
      placeGhosts();
    };
    finishTween();
    tween = { end, raf: 0 };
    layoutTema(); // the box sizes of the target, so the tema elements that come back have something to draw
    apply(0);
    if (reduceMotion()) { end(); return; }
    const t0 = performance.now();
    const step = (now) => {
      if (!tween || tween.end !== end) return;
      const t = Math.min(1, (now - t0) / TWEEN_MS);
      if (t >= 1) { end(); return; }
      apply(t * t * (3 - 2 * t));
      tween.raf = requestAnimationFrame(step);
    };
    tween.raf = requestAnimationFrame(step);
  }

  // ----- flying around: the level buttons, a tema box, a node, a competence goal -----
  // Bounding box in model coordinates (the nodes may be hidden at this zoom, so the positions come from the build)
  function kartBox(ids) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const id of ids) {
      const p = LAYOUT.nodes[id];
      if (!p) continue;
      x1 = Math.min(x1, p.x - p.w / 2); x2 = Math.max(x2, p.x + p.w / 2); y1 = Math.min(y1, p.y - p.h / 2); y2 = Math.max(y2, p.y + p.h / 2);
    }
    return Number.isFinite(x1) ? { x1, y1, x2, y2 } : null;
  }
  const fitZoom = (b) => {
    const pad = narrow() ? 30 : 70;
    return Math.min((cy.width() - pad * 2) / (b.x2 - b.x1), (cy.height() - pad * 2) / (b.y2 - b.y1));
  };
  const glide = (zoom, centre, ms) => {
    cy.stop();
    cy.animate({ zoom, pan: { x: cy.width() / 2 - centre.x * zoom, y: cy.height() / 2 - centre.y * zoom } }, { duration: reduceMotion() ? 0 : ms || 350, easing: 'ease-in-out-sine' });
  };
  function flyTo(b, minZ, maxZ) {
    requestAnimationFrame(() => {
      cy.resize();
      glide(clamp(fitZoom(b), minZ, maxZ), { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2 }, 320);
    });
  }
  function goTema() {
    const v = refreshAnchors();
    cy.stop();
    cy.animate({ zoom: v.zoom, pan: v.pan }, { duration: reduceMotion() ? 0 : 350, easing: 'ease-in-out-sine' });
  }
  // The model point in the middle of the stage, and the tema nearest to it
  const stageCentre = () => ({ x: (cy.width() / 2 - cy.pan().x) / cy.zoom(), y: (cy.height() / 2 - cy.pan().y) / cy.zoom() });
  function nearestArea(p, areas) {
    let best = null;
    for (const [cid, a] of Object.entries(areas || LAYOUT.areas)) {
      const d = Math.hypot(Math.max(0, Math.abs(p.x - a.x) - a.w / 2), Math.max(0, Math.abs(p.y - a.y) - a.h / 2));
      if (!best || d < best.d) best = { cid, d, a };
    }
    return best;
  }
  // The buttons Tema · Kart · Detalj: Tema shows the whole map; the other two zoom in on the chosen node,
  // or on the tema nearest to the middle of the stage when you come from Tema, or else where you are.
  function goLevel(level) {
    if (!cy) return;
    if (level === 'linjer') { // the line map: from a tema back to all the temaa as lines
      if (state.tema) { state.oversikt = 'linjer'; saveOver('linjer'); leaveTema(); } else setOversikt('linjer');
      return;
    }
    if (level === 'sfaerar') { // the earth spheres (Geofag 1): from a tema back to the spheres
      if (state.tema) { state.oversikt = 'sfaerar'; saveOver('sfaerar'); leaveTema(); } else setOversikt('sfaerar');
      return;
    }
    if (state.oversikt !== 'kart' && (LINJER || SFAERAR) && !HOST) { state.oversikt = 'kart'; saveOver('kart'); syncSurface(); if (!state.tema) { cy.resize(); refreshAnchors(); fitKart(); update(); } }
    if (state.tema) { leaveTema({ level }); return; } // the buttons are the way back from a tema to the surface
    if (TV.fading) { TV.token++; TV.fading = false; resetStage(); } // a tema that is about to open is let go: you asked for a level of the surface
    finishTween();
    if (level === 'tema') { goTema(); return; }
    cy.resize();
    const z = level === 'kart' ? Z.k : Z.d, sel = state.sel && LAYOUT.nodes[state.sel];
    let c = sel ? { x: sel.x, y: sel.y } : stageCentre();
    if (!sel && KART.level === 'tema') { const a = nearestArea(c); if (a) c = { x: a.a.x, y: a.a.y }; }
    glide(z, c, 380);
  }
  function focusKartNode(id) {
    if (state.tema) { revealNode(id); return; }
    if (linjerOn()) { revealStation(id); return; }
    const p = LAYOUT.nodes[id];
    if (!p) return;
    // a satellite needs the Detalj zoom to show; a core node needs at least Kart
    const z = Math.max(cy.zoom(), p.l === 2 ? Z.d * 0.95 : Z.k * 0.95);
    requestAnimationFrame(() => { cy.resize(); glide(z, p, 320); });
  }
  // The tema opens: Kart zoom on its area
  function focusArea(cid) {
    const a = LAYOUT.areas[cid];
    if (!a) return;
    flyTo({ x1: a.x - a.w / 2, x2: a.x + a.w / 2, y1: a.y - a.h / 2, y2: a.y + a.h / 2 }, Z.k, Z.k);
  }
  // The tema box under a model point while the boxes are shown (Tema level only)
  function areaAt(pos) {
    if (state.tema || KART.level !== 'tema') return null;
    for (const cid of areaIds()) {
      const ar = areaNode(cid);
      if (ar.empty() || ar.hasClass('zoff')) continue;
      if (Math.abs(pos.x - ar.position('x')) <= ar.data('cw') / 2 && Math.abs(pos.y - ar.position('y')) <= ar.data('ch') / 2) return cid;
    }
    return null;
  }

  // The name of a tema on the surface once its box has opened (the band at the top of the area): a click there opens the tema view
  function bandAt(pos) {
    if (state.tema || KART.level === 'tema') return null;
    for (const cid of areaIds()) {
      const a = LAYOUT.areas[cid];
      if (canTema(cid) && Math.abs(pos.x - a.x) <= a.w / 2 && pos.y >= a.y - a.h / 2 && pos.y <= a.y - a.h / 2 + a.band) return cid;
    }
    return null;
  }

  function placeGhosts() {
    cy.nodes('.ghost').forEach((g) => {
      const p = cy.getElementById(g.data('of'));
      if (p.empty()) return;
      g.position({ x: p.position('x') + g.data('dx'), y: p.position('y') + g.data('dy') });
    });
  }
  // The classes a ghost (badge) takes over from its node: the core's states and the ghostClasses of the layers
  let ghostSharedList = null;
  const ghostShared = () => ghostSharedList || (ghostSharedList = [...new Set(['hide', 'dim', 'fl', ...LAYERS.all().flatMap((l) => l.ghostClasses || [])])]);
  function syncGhosts() {
    cy.nodes('.ghost').forEach((g) => {
      const p = cy.getElementById(g.data('of'));
      if (p.empty()) return;
      for (const cls of ghostShared()) g.toggleClass(cls, p.hasClass(cls));
    });
    syncKartGhosts();
  }

  // (Re)build the map
  function rebuild() {
    finishTween();
    badgeKey = '';
    cy.elements().remove();
    if (state.tema) { // the tema view: its own elements and fixed positions, nothing of the zoom surface
      cy.add(buildTemaElements(state.tema));
      cy.autoungrabify(true);
      TM = {};
      placeGhosts();
      return;
    }
    cy.add(buildKartElements());
    cy.autoungrabify(true);
    KART.key = '';
    layoutTema();
    placeGhosts();
    renderLevels(0, true);
  }

  // ---------- Layers: visibility and marks ----------
  // Every update asks the active layers once per real node (nodeStyle) and per edge (edgeStyle); layers.js merges the answers.
  function layerSpecs() {
    const m = mode();
    LAYERS.call(m, 'prepare', api);
    const specs = new Map();
    realNodes().forEach((n) => specs.set(n.id(), LAYERS.nodeStyle(m, ownerOf(n), api, { grey: !!n.data('grey'), kart: true, lvl: n.data('lvl') })));
    return specs;
  }
  // An edge as the layers see it: the kant of the map (ids e<i> and o<i> for the edges of level 1), with implisitt as drawn
  function edgeInfo(e) {
    const id = e.id(), k = (id[0] === 'o' ? OVK : kantar)[+id.slice(1)] || {};
    return { type: e.data('type'), fra: k.fra, til: k.til, implisitt: !!e.data('impl') };
  }
  // dekkjer is never drawn: a chosen kompetansemål marks its nodes instead
  function edgeOff(e) {
    return e.data('type') === 'dekkjer' || !!LAYERS.edgeStyle(mode(), edgeInfo(e), api).hide;
  }

  // hide removes a node from the map; fade only dims it (the positions are fixed)
  function applyVisibility(specs) {
    specs = specs || layerSpecs();
    realNodes().forEach((n) => {
      const s = specs.get(n.id());
      n.toggleClass('hide', !!s.hide);
      n.toggleClass('fl', !!s.fade);
      n.toggleClass('keep', !!s.keep); // a layer keeps the node open for the dimming of a selection (a step on a path)
    });
    cy.edges('[!meta]').forEach((e) => e.toggleClass('hide', edgeOff(e)));
    cy.edges('[?meta]').removeClass('hide'); // the arrows between the tema boxes (byggjer på) and their labels are always shown
    cy.nodes('[kind="mlab"]').removeClass('hide');
    // a grey node of the tema view shows only while an arrow that is on ties it to a node of the tema that shows
    cy.nodes('.grey').forEach((n) => n.toggleClass('hide', !n.connectedEdges().some((e) => !e.hasClass('hide') && !e.connectedNodes().some((m) => m.id() !== n.id() && m.hasClass('hide')))));
    syncGhosts();
  }

  // A badge ("nytt for 1P") sits on the top right corner of its node or tema box. tone: new | rep | part | hole | ok
  function addBadge(parent, role, text, fs) {
    const area = parent.data('kind') === 'carea', fs0 = Math.max(fs || 11, state.tema && narrow() ? 12 : 0); // the tema view on a phone: 12 px at its lowest zoom
    fs = fs0 * (area ? 1 / Z.t : 1); // a tema box is drawn as big on the screen at every map size, so its badge is too
    const m = measure(text, `700 ${fs}px ${SANS}`, fs, 4000, 1);
    const w = m.w + 14 * fs / fs0, hh = Math.round(fs * 1.6);
    const pw = area ? parent.data('cw') : parent.data('w0'), ph = area ? parent.data('ch') : parent.data('h0');
    const g = cy.add(ghost(parent.id(), role, text, w, hh, pw / 2 - w / 2 - 6, -ph / 2 - 1, { fs, fs0, kart: !state.tema, tv: !!state.tema, area, op: 1, opd: 0.45, opf: 0.12 }));
    g.position({ x: parent.position('x') + g.data('dx'), y: parent.position('y') + g.data('dy') });
  }
  const setData = (el, k, v) => {
    if (v != null) { if (el.data(k) !== v) el.data(k, v); } else if (el.data(k) !== undefined) el.removeData(k);
  };

  // Classes, colours and badges from the layers
  function applyMarks(specs) {
    cy.nodes('.ghost[role^="pill-"]').remove();
    realNodes().forEach((n) => {
      const s = specs.get(n.id());
      const prev = n.scratch('_lyClasses') || '', cls = s.classes.join(' ');
      if (prev !== cls) { if (prev) n.removeClass(prev); if (cls) n.addClass(cls); n.scratch('_lyClasses', cls); }
      setData(n, 'lyFill', s.fill);
      setData(n, 'lyRing', s.ring);
    });
    cy.nodes('[kind="carea"]').forEach((b) => {
      const s = LAYERS.clusterStyle(mode(), b.data('cid'), api);
      if (s.badge) addBadge(b, 'pill-' + s.badge.tone, s.badge.text, s.badge.size);
    });
    realNodes().forEach((n) => {
      const b = specs.get(n.id()).badge;
      if (b) addBadge(n, 'pill-' + b.tone, b.text, b.size);
    });
    syncGhosts();
    // the numbers on the arrows between the boxes keep off the badges of the boxes: place them again when the badges change
    const key = cy.nodes('.ghost[?area]').map((g) => g.data('of')).sort().join();
    if (key !== badgeKey) { badgeKey = key; if (Object.keys(TM).length) routeMeta(); }
  }
  let badgeKey = '';

  function applyFocus() {
    cy.elements().removeClass('dim sel nbr match');
    const R = realNodes();
    let focus = null;
    if (state.sel) {
      const node = cy.getElementById(state.sel);
      const edges = node.connectedEdges().not('.hide');
      const around = edges.connectedNodes().not('.hide').union(node);
      // the arrows of the node, and the ones between its neighbours: close up only these stay (see renderLevels)
      focus = around.union(edges).union(around.edgesWith(around).not('.hide'));
      node.addClass('sel');
      edges.addClass('nbr');
    } else if (state.km) {
      const ns = R.filter((n) => !n.hasClass('hide') && ((n.data('km') || []).includes(state.km) || n.id() === state.km));
      focus = ns.union(ns.edgesWith(ns).not('.hide'));
      const kn = cy.getElementById(state.km);
      if (kn.nonempty()) kn.addClass('sel');
    }
    if (state.q) {
      const q = norm(state.q);
      const m = R.filter((n) => !n.hasClass('hide') && nameHit(ownerOf(n), q));
      m.addClass('match');
      if (!focus) focus = m.union(m.edgesWith(m));
    }
    if (focus) cy.elements().not('.hide').not('.ghost').not('[kind="carea"],[kind="tframe"],[kind="clabel"],[kind="ctext"],[kind="mlab"],[?meta]').not(focus).not('node.keep').addClass('dim');
    // far out the same focus dims the tema boxes it does not touch: the temaa that hold the nodes, and a tema the filters fade completely
    const hits = new Set();
    if (focus) for (const n of R.filter((x) => !x.hasClass('hide') && focus.contains(x))) hits.add(n.data('grp'));
    const fadedAll = (cid) => { const own = R.filter((n) => n.data('grp') === cid); return own.nonempty() && own.toArray().every((n) => n.hasClass('fl') || n.hasClass('hide')); };
    KART.dim = new Set(areaIds().filter((cid) => (focus && !hits.has(cid)) || fadedAll(cid)));
    syncGhosts();
    renderLevels(0, true);
  }

  // ---------- Short messages for a screen reader ----------
  // #srStatus is a visually hidden status line: "Varians opna", "Valet fjerna". The card itself is not a live region (it is rebuilt at every change).
  let sayLast = '', sayTimer = 0;
  function say(text) {
    const el = $('srStatus');
    if (!el || !text) return;
    clearTimeout(sayTimer);
    if (text === sayLast) { el.textContent = ''; sayTimer = setTimeout(() => { el.textContent = text; }, 60); } // the same text again must still be read
    else el.textContent = text;
    sayLast = text;
  }
  // Focus follows an action that comes from a list, a link or the search (not a tap on the map): to the heading of the card.
  // cardFrom is where it came from; Escape gives the focus back there.
  let cardFrom = null;
  function focusCard(from) {
    const hd = panel.querySelector('h2');
    if (!hd || !from || from === document.body) return;
    if (from.isConnected && !panel.contains(from)) cardFrom = from;
    hd.tabIndex = -1;
    hd.focus({ preventScroll: true });
  }

  // ---------- Detail panel ----------
  const panel = $('panel');
  const hiddenForStudent = (n, field) => state.elev && (field === 'tekst_laerar' || (n.berre_laerar || []).includes(field));

  function dotFor(type) { return h('span', { class: 'dot t-' + type, 'aria-hidden': 'true' }); }

  function nodeLink(id) {
    const n = byId.get(id);
    // a prerequisite that "Vis forkunnskapar" hides is still named, but greyed and not a link
    if (!visNode(n)) return h('li', null, h('span', { class: 'linkoff' }, dotFor(n.type), rich(n.namn), h('span', { class: 'note' }, '(forkunnskap)')));
    return h('li', null, h('button', { class: 'linkbtn', onclick: () => select(id, { center: true }) }, dotFor(n.type), rich(n.namn)));
  }
  function kmButton(id) {
    const k = byId.get(id);
    if (!k) return null;
    return h('li', null, h('button', { class: 'kmitem', onclick: () => selectKm(id) }, h('span', { class: 'kmid' }, k.namn), rich(k.tekst)));
  }
  function section(title, items) {
    if (!items || !items.length) return null;
    const f = document.createDocumentFragment();
    f.append(h('h3', null, title), h('ul', { class: 'links' }, items));
    return f;
  }
  // A closed section of the card (<details>). What the viewer opens is remembered per viewer (localStorage, may be blocked) by key.
  const FOLD_KEY = 'fagkart.opneSeksjonar';
  const openFolds = (() => { try { return new Set(JSON.parse(localStorage.getItem(FOLD_KEY) || '[]')); } catch (e) { return new Set(); } })();
  function saveFolds() { try { localStorage.setItem(FOLD_KEY, JSON.stringify([...openFolds])); } catch (e) { /* storage blocked: the choice lasts for this visit */ } }
  // content: an element or a list of them (nothing: no section); count: a short number or text to the right of the title
  function fold(key, title, content, count) {
    const kids = [].concat(content || []).filter((k) => k != null && k !== false);
    if (!kids.length) return null;
    const d = h('details', { class: 'fold', 'data-fold': key }, h('summary', null, title, count != null && count !== '' ? h('span', { class: 'count' }, String(count)) : null), h('div', { class: 'foldbody' }, kids));
    d.open = openFolds.has(key);
    d.addEventListener('toggle', () => { if (d.open) openFolds.add(key); else openFolds.delete(key); saveFolds(); });
    return d;
  }
  const linkList = (items) => (items && items.length ? h('ul', { class: 'links' }, items) : null);
  // the name of a tema in the panel: a button that opens the tema on the map
  function klyngeBtn(cid, extra) {
    if (!hasTema || !clusterNodes.has(cid) || !LAYOUT.areas[cid]) return h('span', null, klyngeLabel(cid));
    return h('button', { class: 'linkbtn', onclick: () => openTema(cid) }, klyngeLabel(cid), extra ? h('span', { class: 'note' }, extra) : null);
  }

  function renderPanel() {
    // keep what is open in the card that is about to be replaced (the toggle event of a section may not have come yet)
    panel.querySelectorAll('.fold').forEach((d) => { if (d.open) openFolds.add(d.dataset.fold); else openFolds.delete(d.dataset.fold); });
    panel.replaceChildren();
    // Element.append() would write a missing part (null) as the text "null"
    const add = (...kids) => panel.append(...kids.filter((k) => k != null && k !== false));
    const open = !!(state.sel || (state.km && state.kmInfo)); // the goal itself is in the goal bar; its card opens from "Om målet"
    if (state.les && !state.sel) { state.les = false; delete $('app').dataset.les; overlayChanged(); } // "Les stort" is for the card of a node
    const les = !!state.les;
    panel.classList.toggle('open', open);
    panel.classList.toggle('les', les);
    panel.setAttribute('role', les ? 'dialog' : 'region');
    if (les) panel.setAttribute('aria-modal', 'true'); else panel.removeAttribute('aria-modal');
    $('app').dataset.panel = open ? 'open' : 'closed';
    panel.scrollTop = 0; // every card opens at the top
    const closeBtn = h('button', { class: 'btn close', onclick: clearFocus, 'aria-label': 'Lukk', title: 'Esc lukkar' }, '×');

    if (!open) {
      add(
        h('h2', null, 'Detaljar'),
        h('p', { class: 'empty' }, 'Vel eit omgrep eller ein metode i kartet for å sjå forklaring, døme og kva han heng saman med. Du kan òg søkje på namn.'),
        HOST ? h('p', { class: 'empty' }, 'Vel eit kompetansemål i lista for å sjå kva omgrep og metodar som tener det.') : kmNodes.length ? h('p', { class: 'empty' }, 'Trykk på «Mål» for å bla i kompetansemåla: kartet viser det som høyrer til eitt mål om gongen.') : null,
      );
      return;
    }

    if (state.elev && !HOST && !ELEV_LINK) add(h('span', { class: 'studentbar' }, 'Elevvising er på'));

    if (state.km && !state.sel) {
      const k = byId.get(state.km);
      const served = nodes.filter((n) => !isKm(n) && visNode(n) && (n.km || []).includes(k.id));
      const covering = activeClusters().filter((cid) => clusterKm.get(cid).has(k.id));
      add(
        h('div', { class: 'head' }, h('div', { class: 'grow' }, h('h2', null, h('span', { class: 'kmid' }, k.namn), 'Kompetansemål')), closeBtn),
        h('p', null, rich(k.tekst)),
        k.verb && k.verb.length ? h('div', { class: 'pills' }, k.verb.map((v) => h('span', { class: 'pill' }, v))) : null,
        k.klynge ? h('p', { class: 'note' }, 'Tema: ' + klyngeLabel(k.klynge)) : null,
        hasTema ? section(`Tema som dekkjer målet (${covering.length})`, covering.map((cid) =>
          h('li', null, klyngeBtn(cid, ` ${countText(clusterNodes.get(cid).filter((n) => (n.km || []).includes(k.id)))}`)))) : null,
        section(`Omgrep og metodar som tener målet (${served.length})`, served.map((n) => nodeLink(n.id))),
        ...LAYERS.kmCards(mode(), k, api),
      );
      return;
    }

    // The card of a node (B1 lærar, B2 elev): the name, kind and tema; then where it is in the map (what it builds on, what it opens for,
    // what it is easily mixed up with) as buttons; then the content. The teacher has tabs (Forklaring with the text for the teacher or the
    // student, Døme, Misoppfatning, Læreplan); the student reads the explanation, the example and "Pass på" at once. The layers add
    // sections at the top, at the bottom, and in the foot that stays at the bottom of the card ("Eg kan dette", the scale of Markering).
    const n = byId.get(state.sel);
    const home = groupOf(n), homeBtn = hasTema && clusterNodes.has(home) && LAYOUT.areas[home]
      ? h('button', { class: 'pill linkpill', type: 'button', title: 'Opne temaet', onclick: () => { setLes(false); openTema(home); } }, h('span', { class: 'tdot', style: `--tc:${temaColor(home)}`, 'aria-hidden': 'true' }), klyngeLabel(home)) : null;
    // "Les stort": the card over the whole window, in a calm column with bigger text (the map waits behind it). Back, Escape or the button close it.
    if (les) {
      const fs = canFullscreen() ? h('button', { type: 'button', class: 'btn small', 'data-fullskjerm': '', onclick: toggleFullscreen }, fullscreenOn() ? 'Avslutt fullskjerm' : 'Fullskjerm') : null;
      add(h('div', { class: 'lesbar' }, h('button', { type: 'button', class: 'btn lesback', 'data-les-ut': '', onclick: () => setLes(false), title: 'Esc' }, '‹ Tilbake til kartet'), h('span', { class: 'grow' }), fs));
    }
    const lesBtn = !les ? h('button', { type: 'button', class: 'btn small lesbtn', 'data-les': '', onclick: () => setLes(true), title: 'Kortet over heile vindauget, med større tekst' }, 'Les stort') : null;
    // the codes of the goals: each one goes to the goal view of that goal (the text of the goal is its tooltip)
    const kmCodes = (n.km || []).map((id) => byId.get(id)).filter(Boolean).map((k) => h('button', { type: 'button', class: 'kmcode', title: `${k.namn}: ${k.tekst || ''}`.trim(), 'aria-label': `Vis ${k.namn}`, onclick: () => enterGoal(k.id) }, k.namn));
    const verb = n.verbnivaa ? `nivå: ${(VERB_LABEL[n.verbnivaa] || n.verbnivaa).toLowerCase()}` : null;
    const meta = kmCodes.length || verb ? [...kmCodes, verb ? h('span', null, (kmCodes.length ? ', ' : '') + verb) : null] : null;
    add(
      h('div', { class: 'head' },
        h('div', { class: 'grow pills' }, h('span', { class: 'pill' }, dotFor(n.type), TYPE_LABEL[n.type] || n.type), homeBtn, isFk(n) ? h('span', { class: 'pill' }, 'Forkunnskap') : null, nivaMark(n)),
        lesBtn, les ? null : closeBtn),
      h('h2', null, rich(n.namn)),
      // the codes of the goals and the level are for the teacher; the spheres of the node (the home sphere filled, the interplay as rings) are for everyone
      h('div', { class: 'cardrow' }, meta && !state.elev ? h('p', { class: 'cardmeta mono' }, ...meta) : null, sfMarks(n)),
    );
    add(...LAYERS.cards(mode(), 'top', n, api));
    if (!state.elev) add(placeBox(n));

    const tag = (field) => (!state.elev && (n.berre_laerar || []).includes(field) ? h('span', { class: 'tag' }, 'berre lærar') : null);
    const bare = (text, field) => (text && !hiddenForStudent(n, field) ? h('div', { class: 'body' }, rich(text)) : null);
    const kmList = n.km && n.km.length ? h('ul', { class: 'links' }, n.km.map(kmButton)) : null;
    const kjerne = n.kjerneelement && n.kjerneelement.length ? h('div', { class: 'pills' }, n.kjerneelement.map((k) => h('span', { class: 'pill' }, lab(kjerneNamn.get(k) || k)))) : null;
    if (state.elev) {
      // the student reads first: the explanation and the example come straight after the name, then what it builds on (with the marks
      // of the student); "Pass på", what it opens for and the curriculum are folded (what the student opens is remembered)
      if (n.tekst_elev && !hiddenForStudent(n, 'tekst_elev')) add(h('div', { class: 'lead' }, rich(n.tekst_elev)));
      const ex = bare(n.doeme, 'doeme');
      if (ex) add(h('section', { class: 'cardsec' }, h('h3', null, 'Døme'), ex));
      add(placeBox(n, { student: !les }));
      const mis = bare(n.misoppfatning, 'misoppfatning');
      const dj = djupnBlock(n);
      if (les) { // the room for it: "Pass på" and the curriculum open, nothing folded but the other ties
        if (mis) add(h('section', { class: 'passpaa' }, h('span', { class: 'pp-ico', 'aria-hidden': 'true' }, '!'), h('div', null, h('h3', null, 'Pass på'), mis)));
        if (dj) add(h('section', { class: 'cardsec' }, h('h3', null, 'Samanhengar'), dj));
        if (kmList || kjerne) add(h('section', { class: 'cardsec' }, h('h3', null, 'Læreplanen'), kmList, kjerne));
        const kf = koplingarFold(n);
        if (kf) add(h('div', { class: 'folds' }, kf));
      }
      const pp = mis && !les ? fold('misoppfatning', [h('span', { class: 'pp-ico', 'aria-hidden': 'true' }, '!'), 'Pass på'], mis) : null;
      if (pp) pp.classList.add('fold-pp');
      const basis = relIn('byggjer_paa', n.id);
      const folds = les ? [] : [pp, fold('djupn', 'Samanhengar', dj), fold('opnar', 'Opnar for', basis.length ? h('div', { class: 'pchips' }, basis.map((id) => placeChip(id))) : null, basis.length),
        fold('km', 'Læreplanen', [kmList, kjerne].filter(Boolean)), koplingarFold(n)].filter(Boolean);
      if (folds.length) add(h('div', { class: 'folds' }, folds));
    } else {
      add(teacherTabs(n, { tag, bare, kmList, kjerne, les }));
      const kf = koplingarFold(n);
      if (kf) add(h('div', { class: 'folds' }, kf));
    }
    add(...LAYERS.cards(mode(), 'bottom', n, api));
    if (!state.elev && !HOST) add(copyLinkButton());
    const foot = LAYERS.cards(mode(), 'foot', n, api);
    if (foot.length) add(h('div', { class: 'cardfoot' }, foot));
  }

  // nivaa2: ekstra: the mark of the card, "Kjerne" (level 1) or "Ekstra" (level 2), for the student and the teacher; nothing in other maps
  const nivaMark = (n) => (EKSTRA && !isKm(n) ? h('span', { class: 'pill pill-niva ' + (n.nivaa === 1 ? 'kjerne' : 'ekstra') }, n.nivaa === 1 ? 'Kjerne' : 'Ekstra') : null);
  // "Samanhengar": the questions of `djupn` (vivapart 2: connections and unknown situations) as a numbered list; nothing when the field is missing or empty
  function djupnBlock(n) {
    const qs = hiddenForStudent(n, 'djupn') ? [] : (n.djupn || []).filter((q) => typeof q === 'string' && q.trim());
    return qs.length ? h('ol', { class: 'djupn' }, qs.map((q) => h('li', null, rich(q)))) : null;
  }

  // A button for another node in the card: chooses that node. In the student view with "Kva kan eg?" on, it carries the mark of the student (✓ ~ ○).
  function placeChip(id) {
    const ev = state.elev && state.ev && !HOST ? LAYERS.get('eigenvurdering') : null;
    const SYM = { heilt: '✓', delvis: '~', ikkje: '○' };
    const m = byId.get(id), mark = ev && ev.mark ? ev.mark(id) : null;
    const kids = [dotFor(m.type), h('span', { class: 'pc-name' }, rich(m.namn)), isFk(m) ? h('span', { class: 'pc-note' }, 'forkunnskap') : null,
      mark ? h('span', { class: 'pc-mark ev-' + mark, title: { heilt: 'Kan eg godt', delvis: 'Kan eg delvis', ikkje: 'Kan eg ikkje enno' }[mark] }, SYM[mark]) : null];
    if (!visNode(m)) return h('span', { class: 'pchip off' + (isFk(m) ? ' fk' : '') }, kids);
    return h('button', { type: 'button', class: 'pchip' + (isFk(m) ? ' fk' : ''), 'data-goto': id, onclick: () => select(id, { center: true }) }, kids);
  }
  // "Plass i kartet": what the node builds on, what it opens for and what it is mixed up with. A long row shows its first four and "N til".
  // The student's card has what it builds on and what it is mixed up with here; "Opnar for" is a folded section further down.
  function placeBox(n, opts) {
    const student = !!(opts && opts.student);
    const builds = relOut('byggjer_paa', n.id), basis = student ? [] : relIn('byggjer_paa', n.id);
    const conf = [...new Set([...relOut('forvekslast_med', n.id), ...relIn('forvekslast_med', n.id)])];
    const chip = placeChip;
    const row = (key, label, ids) => {
      if (!ids.length) return null;
      const SHOW = 4, wrap = h('div', { class: 'pchips' }, ids.slice(0, SHOW).map(chip));
      if (ids.length > SHOW + 1) {
        const more = h('button', { type: 'button', class: 'pmore' }, `${ids.length - SHOW} til`);
        more.addEventListener('click', () => { more.replaceWith(...ids.slice(SHOW).map(chip)); });
        wrap.append(more);
      } else wrap.append(...ids.slice(SHOW).map(chip));
      return h('div', { class: 'prow prow-' + key }, h('span', { class: 'plbl' }, label, h('span', { class: 'pn' }, String(ids.length))), wrap);
    };
    const rows = [row('pre', 'Byggjer på', builds), row('post', 'Opnar for', basis), row('conf', 'Lett å blande med', conf)].filter(Boolean);
    if (student && !rows.length) return null; // nothing before it: the student's card says nothing rather than "Ingen koplingar"
    return h('section', { class: 'place' + (student ? ' place-elev' : ''), 'aria-label': 'Plass i kartet' }, rows.length ? rows : h('p', { class: 'note' }, 'Ingen koplingar til andre omgrep og metodar.'));
  }
  // the arrows that are not byggjer på or forvekslast med, together in one folded section
  function koplingarFold(n) {
    const rel = (title, ids) => (ids.length ? [title, ids] : null);
    const more = [
      rel('Brukar', relOut('brukar', n.id)), rel('Blir brukt av', relIn('brukar', n.id)),
      rel('Er døme på', relOut('doeme_paa', n.id)), rel('Har døme', relIn('doeme_paa', n.id)),
      rel('Representerast som', relOut('representerast_som', n.id)), rel('Er representasjon av', relIn('representerast_som', n.id)),
    ].filter(Boolean);
    return fold('koplingar', 'Andre koplingar', more.map(([t, ids]) => [h('h3', null, t), linkList(ids.map(nodeLink))]).flat(), more.reduce((t, [, ids]) => t + ids.length, 0));
  }
  // The tabs of the teacher's card. The chosen tab, and the text for the teacher or the student, are remembered per viewer.
  const TAB_KEY = 'fagkart.kortfane', TEXT_FOR_KEY = 'fagkart.korttekst';
  const loadKey = (k, d) => { try { return localStorage.getItem(k) || d; } catch (e) { return d; } };
  const saveKey = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked: the choice lasts for this visit */ } };
  let cardTab = loadKey(TAB_KEY, 'forklaring'), textFor = loadKey(TEXT_FOR_KEY, 'laerar');
  function teacherTabs(n, { tag, bare, kmList, kjerne, les }) {
    const teacherText = n.tekst_laerar && !hiddenForStudent(n, 'tekst_laerar'), studentText = n.tekst_elev && !hiddenForStudent(n, 'tekst_elev');
    const forklaring = () => {
      const both = teacherText && studentText, who = both ? textFor : teacherText ? 'laerar' : 'elev';
      const seg = both ? h('div', { class: 'seg textfor', role: 'radiogroup', 'aria-label': 'Kven teksten er skriven for' },
        [['laerar', 'Til læraren'], ['elev', 'Til eleven']].map(([k, label]) => {
          const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(who === k), 'data-textfor': k }, label);
          b.addEventListener('click', () => { textFor = k; saveKey(TEXT_FOR_KEY, k); renderPanel(); panel.querySelector(`[data-textfor="${k}"]`)?.focus(); });
          return b;
        })) : null;
      const text = who === 'laerar' ? bare(n.tekst_laerar, 'tekst_laerar') : bare(n.tekst_elev, 'tekst_elev');
      return text ? [seg, h('div', { class: 'callout ' + (who === 'elev' ? 'mint' : '') }, h('span', { class: 't' }, who === 'laerar' ? 'Forklaring til lærar' : 'Forklaring til eleven', tag(who === 'laerar' ? 'tekst_laerar' : 'tekst_elev')), text)] : null;
    };
    const tabs = [
      ['forklaring', 'Forklaring', forklaring()],
      ['doeme', 'Døme', n.doeme && !hiddenForStudent(n, 'doeme') ? h('div', { class: 'callout' }, h('span', { class: 't' }, 'Døme', tag('doeme')), bare(n.doeme, 'doeme')) : null],
      ['misoppfatning', 'Misoppfatning', n.misoppfatning && !hiddenForStudent(n, 'misoppfatning') ? h('div', { class: 'callout warn' }, h('span', { class: 't' }, 'Vanleg misoppfatning', tag('misoppfatning')), bare(n.misoppfatning, 'misoppfatning')) : null],
      ['djupn', 'Samanhengar', (() => { const dj = djupnBlock(n); return dj ? [h('div', { class: 'callout' }, h('span', { class: 't' }, 'Samanhengar', tag('djupn')), dj)] : null; })()],
      ['laereplan', 'Læreplan', kmList || kjerne || n.verbnivaa ? [
        kmList ? [h('h3', null, 'Kompetansemål'), kmList] : null,
        kjerne ? [h('h3', null, 'Kjerneelement'), kjerne] : null,
        n.verbnivaa ? [h('h3', null, 'Nivå'), h('p', null, VERB_LABEL[n.verbnivaa] || n.verbnivaa)] : null,
      ].filter(Boolean).flat() : null],
    ].filter(([, , c]) => c && [].concat(c).filter(Boolean).length);
    if (!tabs.length) return null;
    // "Les stort": no tabs, the parts one after the other with their names (Forklaring keeps the choice of text)
    if (les) return h('div', { class: 'lesdel' }, tabs.map(([k, label, content]) => h('section', { class: 'cardsec', 'data-del': k }, h('h3', null, label), [].concat(content).flat().filter(Boolean))));
    const cur = tabs.some(([k]) => k === cardTab) ? cardTab : tabs[0][0];
    const list = h('div', { class: 'cardtabs', role: 'tablist', 'aria-label': 'Innhald i kortet' });
    const body = h('div', { class: 'tabbody', role: 'tabpanel', id: 'cardTabBody', 'aria-labelledby': 'cardtab-' + cur });
    for (const [k, label, content] of tabs) {
      const b = h('button', { type: 'button', role: 'tab', id: 'cardtab-' + k, 'data-tab': k, 'aria-selected': String(k === cur), 'aria-controls': 'cardTabBody', tabindex: k === cur ? '0' : '-1' }, label);
      b.addEventListener('click', () => { cardTab = k; saveKey(TAB_KEY, k); renderPanel(); panel.querySelector(`[data-tab="${k}"]`)?.focus(); });
      b.addEventListener('keydown', (e) => {
        const i = tabs.findIndex(([t]) => t === k), j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
        if (j == null) return;
        e.preventDefault();
        const next = tabs[(j + tabs.length) % tabs.length][0];
        cardTab = next; saveKey(TAB_KEY, next); renderPanel(); panel.querySelector(`[data-tab="${next}"]`)?.focus();
      });
      list.append(b);
      if (k === cur) body.append(...[].concat(content).flat().filter(Boolean));
    }
    return h('div', { class: 'cardtabwrap' }, list, body);
  }

  // ---------- Sidebar ----------
  function buildSidebar() {
    // kompetansemaal list
    const list = $('kmList');
    for (const k of kmNodes) {
      const b = h('button', { class: 'kmitem', type: 'button', 'aria-pressed': 'false', 'data-km': k.id },
        h('span', { class: 'kmid' }, k.namn), rich(k.tekst), h('span', { class: 'kmcount' }));
      b.addEventListener('click', () => { if (state.km === k.id) { leaveGoal(); return; } closeMore(); enterGoal(k.id); });
      list.append(h('li', null, b));
    }
    if (!kmNodes.length) list.append(h('li', { class: 'note' }, 'Ingen kompetansemål i dette kartet.'));

    // a searchable list of everything: every concept and method, by tema (the order of the map), a click chooses it
    const all = $('allList');
    const order = new Map(CLUSTERS.map((c, i) => [c, i]));
    const items = nodes.filter((n) => !isKm(n)).sort((a, b) => (order.get(groupOf(a)) ?? 99) - (order.get(groupOf(b)) ?? 99) || lab(a.namn).localeCompare(lab(b.namn), 'nn'));
    for (const n of items) {
      const b = h('button', { type: 'button', 'data-id': n.id }, dotFor(n.type), rich(n.namn), isEk(n) ? h('span', { class: 'ek-word' }, 'ekstra') : null, hasTema ? h('span', { class: 'rescl' }, klyngeLabel(groupOf(n))) : null);
      b.addEventListener('click', () => { if (!docked()) closeMore(); select(n.id, { center: true }); });
      all.append(h('li', { 'data-q': norm(lab(n.namn)) + ' ' + norm(n.namn) + ' ' + norm(klyngeLabel(groupOf(n))) }, b));
    }
    all.append(h('li', { class: 'none', hidden: true, 'data-none': '1' }, 'Ingen treff'));
    $('allQ').addEventListener('input', renderAll);

    // the controls of the layers: a layer either wires its controls in the page or returns an element for its own section
    for (const l of LAYERS.all()) startLayerToolbar(l);
  }
  // The legend in the "?" box: the arrows that are drawn now. Byggjer på always; the others while the layer "koplingar" shows them
  // (dekkjer is never drawn). Built again when that changes.
  let legendKey = null;
  function renderLegend() {
    const shown = EDGE_DEFS.filter(([t]) => t === 'byggjer_paa' || (t !== 'dekkjer' && state.showKoplingar));
    const ev = state.elev && state.ev; // "Kva kan eg?" is on: the four states of a marked node
    const key = shown.map(([t]) => t).join() + (ev ? '|ev' : '');
    if (key === legendKey) return;
    legendKey = key;
    const leg = $('legend');
    const col = { byggjer_paa: 'var(--lo-muted)', brukar: 'var(--lo-green)', doeme_paa: 'var(--lo-violet)', representerast_som: 'var(--lo-warn)', forvekslast_med: 'var(--lo-red)' };
    const dash = { doeme_paa: '2 4', forvekslast_med: '7 5' };
    const ns = 'http://www.w3.org/2000/svg';
    leg.replaceChildren();
    for (const [t, label] of shown) {
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 38 12');
      svg.setAttribute('aria-hidden', 'true');
      const line = document.createElementNS(ns, 'line');
      for (const [k, v] of Object.entries({ x1: 1, y1: 6, x2: t === 'forvekslast_med' ? 37 : 30, y2: 6, 'stroke-width': 2.2 })) line.setAttribute(k, v);
      line.style.stroke = col[t];
      if (dash[t]) line.setAttribute('stroke-dasharray', dash[t]);
      svg.append(line);
      if (t !== 'forvekslast_med') {
        const head = document.createElementNS(ns, 'path');
        head.setAttribute('d', t === 'brukar' ? 'M26 1 L36 6 L26 11' : 'M28 1 L37 6 L28 11 Z');
        head.style.stroke = col[t];
        head.style.fill = t === 'brukar' ? 'none' : col[t];
        head.setAttribute('stroke-width', '1.6');
        svg.append(head);
      }
      leg.append(h('div', { class: 'legrow', 'data-et': t }, svg, label));
    }
    if (ev) {
      for (const [k, sym, label] of [['heilt', '✓', 'Kan eg godt'], ['delvis', '~', 'Kan eg delvis'], ['ikkje', '○', 'Kan eg ikkje enno'], ['ingen', '', 'Ikkje markert']]) {
        leg.append(h('div', { class: 'legrow legev', 'data-ev-state': k }, h('span', { class: 'legsym ev-' + k, 'aria-hidden': 'true' }, sym), label));
      }
    }
  }
  // The controls of a layer go into the side panel in the group of the layer (layer.group: verktoy, finn or innstillingar): tools come
  // first, then the finders (filter, goals, the list), then the settings, so a new layer places itself. A layer with `button` also
  // gets a button in the top bar that opens the panel on its section alone.
  function startLayerToolbar(l) {
    const el = l.toolbar ? l.toolbar(api) : null;
    if (!el) return;
    const side = $('side'), group = l.group || 'verktoy';
    const anchor = group === 'verktoy' ? $('filterSec') : group === 'finn' ? $('visningSec') : side.querySelector('.morefoot');
    side.insertBefore(h('details', { class: 'sec', open: true, 'data-layer': l.id, 'data-group': group },
      h('summary', null, l.label || l.id, h('span', { class: 'state', 'data-layer-state': '' })), h('div', { class: 'body' }, el)), anchor);
    if (l.button && group === 'verktoy') {
      const b = h('button', { class: 'btn', type: 'button', 'data-layer-btn': l.id, 'aria-expanded': 'false', 'aria-controls': 'side' }, l.button);
      b.addEventListener('click', () => toggleMore({ layer: l.id }));
      $('layerBtns').append(b);
    }
  }
  // The list of everything: what does not match the box is hidden, and so is the forkunnskap while "Vis forkunnskapar" is off
  function renderAll() {
    const q = norm($('allQ').value.trim());
    let shown = 0;
    document.querySelectorAll('#allList li[data-id], #allList li[data-q]').forEach((li) => {
      const n = byId.get(li.firstChild.dataset.id), ok = visNode(n) && (!q || li.dataset.q.includes(q));
      li.hidden = !ok;
      if (ok) shown++;
    });
    document.querySelector('#allList [data-none]').hidden = shown > 0;
    $('stAll').textContent = String(nodes.filter((n) => !isKm(n) && visNode(n)).length);
  }

  // The student view has no "Vis implisitte piler"; the rest of the order comes from the groups (startLayerToolbar).
  let sideMode = null;
  function arrangeSide(m) {
    $('swImplRow').hidden = m === 'elev';
  }
  function renderSidebar() {
    const m = mode();
    if (m !== sideMode) { sideMode = m; arrangeSide(m); }
    document.querySelectorAll('#kmList .kmitem').forEach((b) => {
      b.setAttribute('aria-pressed', String(state.km === b.dataset.km));
      b.querySelector('.kmcount').textContent = countText(nodes.filter((n) => !isKm(n) && visNode(n) && (n.km || []).includes(b.dataset.km)));
    });
    $('swFk').checked = state.showFk;
    $('swImpl').checked = state.showImplicit;
    if (state.alt || state.showImplicit || state.showKoplingar) $('vFold').open = true; // a rare switch that is on is never folded away
    $('vFold').hidden = ![...$('vFold').querySelectorAll('label.switch')].some((l) => !l.hidden);
    renderLegend();
    // the status of a layer stands by the summary of its own section; a layer without a section (forkunnskap: its choice is in "Vising")
    // has its status by "Vising"
    const viewStatus = [];
    for (const { layer, value } of LAYERS.call(m, 'status', api)) {
      const own = $('side').querySelector(`[data-layer="${layer.id}"] > summary > [data-layer-state]`);
      if (own) own.textContent = value || '';
      else if (value && value !== 'alle') viewStatus.push(value);
    }
    $('stView').textContent = viewStatus.join(', ');
    $('stKm').textContent = `${kmNodes.length} mål`;
    document.querySelectorAll('#modeSeg button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === mode())));
    $('evBtn').hidden = m !== 'elev';
    $('evBtn').setAttribute('aria-pressed', String(state.ev));
    // a layer that is not available in this mode keeps its section, hidden
    const on = new Set(LAYERS.active(m).map((l) => l.id));
    document.querySelectorAll('#side [data-layer]').forEach((sec) => { sec.hidden = !on.has(sec.dataset.layer); });
    LAYERS.call(m, 'render', api);
    renderAll();
    // a dot on "Fleire val" while a filter is on, and on the cog while "Vising" is not the plain one (the marks of a layer do not count)
    $('moreDot').hidden = !$('stFilter').textContent.replace('ingen', '');
    $('setDot').hidden = !($('stView').textContent || state.showImplicit || state.showKoplingar || state.alt || (hasFk && !state.showFk));
    // the button of a layer shows while the layer is available in this mode
    document.querySelectorAll('#layerBtns [data-layer-btn]').forEach((b) => { b.hidden = !on.has(b.dataset.layerBtn); });
    renderRail();
  }

  // ---------- The line map (Linjer) ----------
  // Every tema a line, its level 1 nodes stations in learning order (src/linjekart.js lineMap). The order and the ties come from the map;
  // the colours, badges and fades of the layers are the ones they give the node on the surface (layerSpecs), so a mark looks the same here.
  // A station is a button: it chooses the node (the card opens), and the stations it is tied to are drawn with lines to it.
  const LN_PRE = (id) => (FLAT ? kantar.filter((k) => k.type === 'byggjer_paa' && !k.implisitt && k.fra === id) : OVK.filter((k) => k.fra === id)).map((k) => k.til);
  function computeLinjer() {
    if (HOST || !LAYOUT || !hasTema) { LINJER = null; return; }
    const l1 = (id) => LAYOUT.nodes[id] && LAYOUT.nodes[id].l === 1;
    // the goal view: every node that serves the goal is a station (level 2 too), and the forkunnskap line holds what they build on directly
    const goal = goalLines() ? state.km : null;
    const serves = (n) => (n.km || []).includes(goal);
    const fkNeed = goal ? new Set(kantar.filter((k) => k.type === 'byggjer_paa' && !k.implisitt && serves(byId.get(k.fra) || {})).map((k) => k.til)) : null;
    const onLine = (n) => (goal ? LAYOUT.nodes[n.id] && (serves(n) || (isFk(n) && fkNeed.has(n.id))) : l1(n.id));
    const lines = activeClusters().map((cid) => ({ cid, ids: clusterNodes.get(cid).filter((n) => visNode(n) && onLine(n)).map((n) => n.id) })).filter((l) => l.ids.length);
    if (lines.length < (goal ? 1 : 2)) { LINJER = goal ? { map: [], deep: new Map(), stations: new Set(), goal, key: '' } : null; return; }
    const before = new Map();
    const map = lineMap(lines, (id) => { if (!before.has(id)) before.set(id, new Set(reach(GRAPH, [id]))); return before.get(id); }, LN_PRE, (id) => groupOf(byId.get(id)));
    const deep = new Map(lines.map(({ cid }) => [cid, goal ? 0 : clusterNodes.get(cid).filter((n) => visNode(n) && LAYOUT.nodes[n.id] && !l1(n.id)).length]));
    LINJER = { map, deep, goal, stations: new Set(map.flatMap((l) => l.stations.map((st) => st.id))), key: '' };
  }
  // the goal view is on: a goal is chosen while the overview is Linjer and no tema is open (not linjerOn(): that reads LINJER, made from this)
  const goalLines = () => !HOST && !!state.km && state.oversikt === 'linjer' && !state.tema;
  const isStation = (id) => !!(LINJER && LINJER.stations.has(id));
  function buildLinjer() {
    const root = $('linjer');
    root.replaceChildren();
    root.classList.toggle('ln-goal', !!(LINJER && LINJER.goal));
    if (!LINJER) return;
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'ln-links');
    svg.setAttribute('aria-hidden', 'true');
    const list = h('ol', { class: 'ln-lines' });
    for (const line of LINJER.map) {
      const cid = line.cid, more = LINJER.deep.get(cid) || 0;
      const kms = [...clusterKm.get(cid)].map((id) => byId.get(id)).filter(Boolean).map((k) => k.namn).sort();
      const name = h('button', { type: 'button', class: 'ln-name', 'data-tema': cid, title: canTema(cid) ? 'Opne temaet' : null }, klyngeLabel(cid));
      name.addEventListener('click', () => openTema(cid));
      const stations = h('ol', { class: 'ln-stations' }, line.stations.map((st) => {
        const n = byId.get(st.id);
        const ek = LINJER.goal && LAYOUT.nodes[st.id] && LAYOUT.nodes[st.id].l !== 1;
        const b = h('button', { type: 'button', class: 'ln-st' + (ek ? ' ln-ek' : ''), 'data-id': st.id, 'aria-pressed': 'false' },
          h('span', { class: 'ln-deps', 'aria-hidden': 'true' }, st.deps.map((g) => h('span', { class: 'ln-dep', style: `--dc:${temaColor(g)}`, title: `Byggjer på ${klyngeLabel(g)}` }))),
          h('span', { class: 'ln-dot', 'aria-hidden': 'true' }, h('span', { class: 'ln-sym' })),
          h('span', { class: 'ln-label' }, rich(applyHyphens(n.namn, ORDDELING)), ek && EKSTRA ? h('span', { class: 'ln-ekw' }, ' ekstra') : null),
          h('span', { class: 'ln-badge', hidden: true }),
          st.deps.length ? h('span', { class: 'sr' }, `, byggjer på ${st.deps.map(klyngeLabel).join(' og ')}`) : null);
        b.addEventListener('click', () => { if (state.sel === st.id) clearFocus(); else select(st.id, { center: false }); });
        return h('li', null, b);
      }));
      const end = h('div', { class: 'ln-end' },
        more ? h('button', { type: 'button', class: 'ln-more', 'aria-label': EKSTRA ? `${more} ekstra i ${klyngeLabel(cid)}: opne temaet` : `${more} til i ${klyngeLabel(cid)}: opne temaet`, title: EKSTRA ? `${more} ekstra i djupna: opne temaet` : 'Meir i djupna: opne temaet' }, `+${more}`, EKSTRA ? h('span', { class: 'ln-more-ek', 'aria-hidden': 'true' }, ' ekstra') : null) : null,
        LINJER.goal ? (cid === 'forkunnskap' ? h('span', { class: 'ln-km' }, 'målet byggjer på') : null)
          : cid === 'forkunnskap' ? h('span', { class: 'ln-km' }, 'det faget føreset') : kms.length ? h('span', { class: 'ln-km mono' }, kms.join(' ')) : null);
      const mb = end.querySelector('.ln-more');
      if (mb) mb.addEventListener('click', () => openTema(cid));
      const col = temaColor(cid);
      list.append(h('li', { class: 'ln-line' + (cid === 'forkunnskap' ? ' ln-fk' : ''), 'data-cid': cid, style: `--lc:${col};--lb:${mix(col, tokens().surface, 0.3)}` }, name, stations, end));
    }
    root.style.setProperty('--nmax', String(Math.max(1, ...LINJER.map.map((l) => l.stations.length))));
    if (LINJER.goal) { // the goal view: no legend of the overview, and a word when the goal has nothing in the map yet
      root.append(svg, LINJER.map.length ? list : h('p', { class: 'empty ln-empty' }, 'Ingen omgrep eller metodar i kartet er knytte til dette målet enno.'));
      if (!root.dataset.lnWired) { root.dataset.lnWired = '1'; root.addEventListener('scroll', scheduleLinks, { passive: true, capture: true }); if (window.ResizeObserver) new ResizeObserver(scheduleLinks).observe(root); }
      return;
    }
    const deepAny = [...LINJER.deep.values()].some(Boolean), fkLine = LINJER.map.some((l) => l.cid === 'forkunnskap');
    root.append(svg, list,
      h('p', { class: 'ln-legend' }, h('span', { class: 'ln-legdot', 'aria-hidden': 'true' }), 'Prikk over ein stasjon: han byggjer på eit anna tema, i fargen til det temaet.',
        deepAny ? [' ', h('span', { class: 'mono' }, '+N'), EKSTRA ? ': ekstrastoff, i temaet.' : ': meir i djupna, i temaet.'] : null, fkLine ? ' Stipla line: forkunnskap.' : null));
    if (!root.dataset.lnWired) { root.dataset.lnWired = '1'; root.addEventListener('scroll', scheduleLinks, { passive: true, capture: true }); if (window.ResizeObserver) new ResizeObserver(scheduleLinks).observe(root); }
  }
  const TONE_OF = { new: 'new', rep: 'ok', ok: 'ok', part: 'part', hole: 'hole' };
  function renderLinjer(specs) {
    syncSurface();
    if (!LINJER) return;
    const key = [state.showFk, state.kjerne, mode(), state.tekst, goalLines() ? state.km : ''].join('|');
    if (key !== LINJER.key) { computeLinjer(); if (!LINJER) { $('linjer').replaceChildren(); return; } LINJER.key = key; buildLinjer(); }
    if (!linjerOn()) return;
    const sel = state.sel && isStation(state.sel) ? state.sel : null;
    const nb = sel ? lineNeighbours(LINJER.map, sel, LN_PRE) : null;
    const q = state.q ? norm(state.q.trim()) : '';
    document.querySelectorAll('#linjer .ln-st').forEach((b) => {
      const id = b.dataset.id, n = byId.get(id), s = (specs && specs.get(id)) || { classes: [] };
      const cls = ['ln-st', ...s.classes.map((c) => 'ly-' + c)];
      if (s.fade) cls.push('ln-fade');
      if (id === sel) cls.push('ln-sel');
      else if (nb && nb.pre.includes(id)) cls.push('ln-pre');
      else if (nb && nb.post.includes(id)) cls.push('ln-post');
      const hit = LINJER.goal ? null : state.km ? (n.km || []).includes(state.km) : q ? nameHit(n, q) : null;
      if (hit) cls.push('ln-hit');
      if ((sel && !s.keep && id !== sel && !nb.pre.includes(id) && !nb.post.includes(id)) || hit === false) cls.push('ln-dim');
      b.className = cls.join(' ');
      b.setAttribute('aria-pressed', String(id === sel));
      b.hidden = !!s.hide;
      // the symbol of a mark ("Kva kan eg?") is already in the dot of the station, so its badge is left out here
      const bd = b.querySelector('.ln-badge'), badge = s.badge && !s.classes.some((c) => c.startsWith('ev-')) ? s.badge : null;
      bd.hidden = !badge;
      if (badge) { bd.textContent = badge.text; bd.className = 'ln-badge ln-b-' + (TONE_OF[badge.tone] || 'new'); }
    });
    // a tema the filters fade completely is dimmed as a line; a line that scrolls says so at the edge
    document.querySelectorAll('#linjer .ln-line').forEach((li) => {
      const sts = [...li.querySelectorAll('.ln-st')];
      li.classList.toggle('ln-off', sts.length > 0 && sts.every((b) => b.classList.contains('ln-fade') || b.hidden));
    });
    markScroll();
    scheduleLinks();
  }
  // The lines from the chosen station to the stations it builds on (in their colour) and to the ones that build on it (in its own)
  let linksFrame = 0;
  function scheduleLinks() { if (!linksFrame) linksFrame = requestAnimationFrame(drawLinks); }
  // the fade at the right edge of a line that has more stations than it shows, and at the bottom of the line map when there are more lines below
  function markScroll() {
    document.querySelectorAll('#linjer .ln-stations').forEach((ol) => ol.classList.toggle('ln-more-r', ol.scrollWidth - ol.clientWidth - ol.scrollLeft > 4));
    const root = $('linjer');
    if (root) root.classList.toggle('ln-more-b', root.scrollHeight - root.clientHeight - root.scrollTop > 24);
  }
  function drawLinks() {
    linksFrame = 0;
    markScroll();
    const root = $('linjer'), svg = root && root.querySelector('.ln-links');
    if (!svg) return;
    svg.replaceChildren();
    const sel = linjerOn() && state.sel && isStation(state.sel) ? state.sel : null;
    if (!sel || narrow()) return;
    const ns = 'http://www.w3.org/2000/svg', r0 = root.getBoundingClientRect();
    svg.setAttribute('width', root.scrollWidth); svg.setAttribute('height', root.scrollHeight);
    // a station: the centre of its dot, the radius of the dot with its ring, and the foot of the station (under the name)
    const at = (id) => {
      const st = root.querySelector(`.ln-st[data-id="${CSS.escape(id)}"]`), d = st && st.querySelector('.ln-dot');
      if (!d) return null;
      const r = d.getBoundingClientRect(), row = d.closest('.ln-stations').getBoundingClientRect(), f = st.getBoundingClientRect();
      if (r.right < row.left || r.left > row.right) return null; // scrolled out of its line: no line to it
      const ring = parseFloat(getComputedStyle(d).boxShadow.match(/(\d+(?:\.\d+)?)px(?![^(]*\))\s*$/)?.[1] || 0);
      return { id, x: r.left + r.width / 2 - r0.left + root.scrollLeft, y: r.top + r.height / 2 - r0.top + root.scrollTop, r: r.width / 2 + Math.max(ring, 3) + 2, w: f.width, foot: f.bottom - r0.top + root.scrollTop + 2 };
    };
    const colOf = (id) => temaColor(groupOf(byId.get(id)));
    const nb = lineNeighbours(LINJER.map, sel, LN_PRE), b = at(sel);
    if (!b) return;
    // Every link ends at the edge of a station, never in the middle of the dot or through a name. At the chosen station: a link to a line
    // higher up arrives at the top of the ring, in the middle; a link along the same line leaves the ring on the side of the other station
    // (left or right, the nearest lowest); a link to a line further down leaves the ring sideways, towards the other station, and bends down
    // past the name. Several on one side are spread a little. At the other station: the top of the ring, or under its name when it lies higher up.
    const links = [...nb.pre.map((id) => ({ o: at(id), pre: true })), ...nb.post.map((id) => ({ o: at(id), pre: false }))].filter((l) => l.o);
    const sameLine = (o) => Math.abs(o.y - b.y) < 4;
    const groupOf2 = (o) => (o.y > b.y + 4 ? 'foot' : sameLine(o) ? (o.x < b.x ? 'left' : 'right') : 'top');
    const ringAt = (s, a) => ({ x: s.x + s.r * Math.sin(a), y: s.y - s.r * Math.cos(a), dx: Math.sin(a), dy: -Math.cos(a) }); // dx, dy: straight out from the centre
    // sideways out of the ring towards x (to the right when it is straight below), a little lower for each further link (i)
    const sideAt = (s, x, i = 0) => { const sg = x < s.x - 12 ? -1 : 1; return { ...ringAt(s, sg * (Math.PI / 2 + i * 0.3)), h: Math.max(40, s.w) }; };
    const footAt = (s) => ({ x: s.x, y: s.foot, dx: 0, dy: 1 }); // under the name of the other station, when the chosen one lies below it
    for (const g of ['top', 'left', 'right', 'foot']) {
      const here = links.filter((l) => groupOf2(l.o) === g);
      if (g === 'top' || g === 'foot') {
        here.sort((p, q) => p.o.x - q.o.x || p.o.y - q.o.y).forEach((l, i) => { const k = i - (here.length - 1) / 2; l.at = g === 'top' ? ringAt(b, k * 0.4) : sideAt(b, l.o.x, i); });
      } else {
        // the nearest station on the line gets the lowest point on that side, the ones further away come in higher up
        here.sort((p, q) => Math.abs(p.o.x - b.x) - Math.abs(q.o.x - b.x)).forEach((l, i) => { l.at = ringAt(b, (g === 'left' ? -1 : 1) * Math.max(0.45, 0.9 - i * 0.25)); });
      }
    }
    const ends = (l) => {
      const o = l.o, po = o.y < b.y - 4 ? footAt(o) : ringAt(o, 0);
      return l.pre ? [po, l.at] : [l.at, po]; // from the prerequisite to the one that builds on it
    };
    for (const l of links) {
      const [a, c] = ends(l), col = l.pre ? colOf(l.o.id) : colOf(sel);
      const p = document.createElementNS(ns, 'path');
      // leave and arrive straight out from the centre of the station (a ray of the ring, or down from under the name); the same line gives an arc
      const same = Math.abs(a.y - c.y) < 4 && a.dy < 0 && c.dy < 0;
      const h = same ? Math.max(36, Math.abs(c.x - a.x) * 0.3) : Math.max(24, Math.abs(c.y - a.y) / 2);
      const cp = (q) => `${q.x + q.dx * (q.h || h)} ${q.y + q.dy * (q.h || h)}`;
      p.setAttribute('d', `M${a.x} ${a.y} C${cp(a)}, ${cp(c)}, ${c.x} ${c.y}`);
      p.setAttribute('class', l.pre ? 'ln-l-pre' : 'ln-l-post');
      p.style.stroke = col;
      svg.append(p);
      const end = document.createElementNS(ns, 'circle');
      end.setAttribute('cx', c.x); end.setAttribute('cy', c.y); end.setAttribute('r', 4);
      end.style.fill = col;
      svg.append(end);
    }
  }
  // bring a station (or the line of a tema) into view
  function revealStation(id) {
    requestAnimationFrame(() => {
      const el = $('linjer').querySelector(`.ln-st[data-id="${CSS.escape(id)}"]`) || $('linjer').querySelector(`.ln-line[data-cid="${CSS.escape(id)}"]`);
      if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduceMotion() ? 'auto' : 'smooth' });
    });
  }

  // ---------- Sfærar: the map ordered by the earth spheres (only a map whose nodes have `sfaerar`, Geofag 1) ----------
  // Left (above on a phone) the earth system as a diagram: the five spheres as circles, sized by their nodes, and a band between two
  // spheres for the nodes that belong to both, as thick as they are many; in the middle the nodes of three spheres or more. Right (below)
  // the nodes of what you chose, by tema, each with the dots of all its spheres. A node without spheres goes across them (methods, tools).
  const SF = [['geosfaeren', 'Geosfæren'], ['kryosfaeren', 'Kryosfæren'], ['hydrosfaeren', 'Hydrosfæren'], ['atmosfaeren', 'Atmosfæren'], ['biosfaeren', 'Biosfæren']];
  const SF_NAMN = new Map(SF);
  const SFAERAR = !HOST && nodes.some((n) => (n.sfaerar || []).length);
  const sfaerOn = () => SFAERAR && state.oversikt === 'sfaerar' && !state.tema;
  const sfOf = (n) => (n.sfaerar || []).filter((k) => SF_NAMN.has(k)); // the home sphere first, then the spheres the node explains an interplay with
  const sfLink = (n, a, b) => { const s = sfOf(n); return (s[0] === a && s.includes(b)) || (s[0] === b && s.includes(a)); }; // on the arc between a and b: at home in one of them, in interplay with the other
  let sfVal = { kind: 'fleire' }; // what the list shows: { kind: 'sf', a } | { kind: 'par', a, b } | { kind: 'fleire' } | { kind: 'tvers' }
  // the spheres of a node in its card: one letter in a circle each, the home sphere filled, the spheres it interplays with as rings
  function sfMarks(n) {
    const s = SFAERAR ? sfOf(n) : [];
    if (!s.length) return null;
    const c = tokens();
    const text = `Høyrer heime i ${SF_NAMN.get(s[0]).toLowerCase()}` + (s.length > 1 ? `, i samspel med ${s.slice(1).map((k) => SF_NAMN.get(k).toLowerCase()).join(', ')}` : '');
    // each letter is placed by its ink (measured on a canvas in the font of the page), so it sits in the exact middle of its circle
    const fam = getComputedStyle(document.body).fontFamily, ctx = sfMarks.ctx || (sfMarks.ctx = document.createElement('canvas').getContext('2d'));
    ctx.font = `700 12px ${fam}`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const capH = ctx.measureText('H').actualBoundingBoxAscent;
    const ns = 'http://www.w3.org/2000/svg';
    const E = (tag, attrs, ...kids) => { const el = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); el.append(...kids); return el; };
    return h('span', { class: 'sf-marks', role: 'img', 'aria-label': text, title: text }, ...s.map((k, i) => {
      const col = sfColor(k, c), ch = SF_NAMN.get(k)[0], m = ctx.measureText(ch);
      const x = 11 - (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2, y = 11 + capH / 2; // sideways by the ink of the letter, in height by the capital height (round letters overshoot it evenly)
      return E('svg', { class: i ? 'sf-mark' : 'sf-mark home', viewBox: '0 0 22 22', width: 22, height: 22, 'aria-hidden': 'true' },
        E('circle', { cx: 11, cy: 11, r: 10.25, fill: i ? 'none' : col, stroke: col, 'stroke-width': 1.5 }),
        E('text', { x: x.toFixed(2), y: y.toFixed(2), fill: i ? col : c.cream, style: `font: 700 12px ${fam}` }, ch));
    }));
  }
  function sfColor(k, c) { c = c || tokens(); return { atmosfaeren: c.warn, kryosfaeren: c.violet, hydrosfaeren: c.blue, geosfaeren: c.red, biosfaeren: c.green }[k]; }
  const sfNodes = () => nodes.filter((n) => !isKm(n) && visNode(n) && (state.showFk || !isFk(n)));
  function sfMatch(n, v) {
    const s = sfOf(n);
    if (v.kind === 'sf') return s.includes(v.a);
    if (v.kind === 'par') return sfLink(n, v.a, v.b);
    if (v.kind === 'fleire') return s.length >= 3;
    return s.length === 0;
  }
  const sfTitle = (v) => (v.kind === 'sf' ? SF_NAMN.get(v.a) : v.kind === 'par' ? `${SF_NAMN.get(v.a)} og ${SF_NAMN.get(v.b).toLowerCase()}` : v.kind === 'fleire' ? 'Tre sfærar eller fleire' : 'På tvers av sfærane');
  const sfSame = (a, b) => a.kind === b.kind && a.a === b.a && a.b === b.b;
  function sfChoose(v) { sfVal = v; renderSfaerar(); const n = sfNodes().filter((x) => sfMatch(x, v)).length; say(`${sfTitle(v)}: ${n}`); }
  function renderSfaerar() {
    const root = $('sfaerar');
    if (!root || !sfaerOn()) return;
    const c = tokens(), list = sfNodes();
    const count = new Map(SF.map(([k]) => [k, list.filter((n) => sfOf(n)[0] === k).length])); // every node is counted once, in its home sphere
    const max = Math.max(1, ...count.values());
    const ns = 'http://www.w3.org/2000/svg';
    const S = (tag, attrs, ...kids) => { const el = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v); el.append(...kids); return el; };
    // the spheres in a row (in the order of the curriculum text), the bands between them as curved arcs over the row: an arc diagram.
    // On a narrow column the row stands upright and the arcs go out to the right. u runs along the row, v away from it (arcs at v < 0).
    // a phone: the same row, drawn small, so the names are short and the text is drawn larger to come out readable
    const figW = root.clientWidth <= 760 ? root.clientWidth : root.clientWidth * 0.535; // the diagram column (style.css: 1.15fr of 2.15fr, all of it on a phone)
    const upright = false, compact = figW > 0 && figW < 600;
    const SHORT = { geosfaeren: 'Geo', kryosfaeren: 'Kryo', hydrosfaeren: 'Hydro', atmosfaeren: 'Atmo', biosfaeren: 'Bio' };
    const rad = (k) => (compact ? 40 : 52) + 38 * Math.sqrt(count.get(k) / max); // never smaller than the name inside
    const GAP = upright ? 18 : 30;
    let u0 = 0;
    const along = new Map(SF.map(([k]) => { const u = u0 + rad(k); u0 += 2 * rad(k) + GAP; return [k, u]; }));
    const at = (u, v) => (upright ? { x: -v, y: u } : { x: u, y: v });
    const pos = new Map(SF.map(([k]) => [k, at(along.get(k), 0)]));
    const sel = state.sel && byId.get(state.sel) ? sfOf(byId.get(state.sel)) : null; // the spheres of the chosen node are ringed
    // the view box hugs the circles (4 px of air), so the diagram sits flush in its column at any size
    const svg = S('svg', { class: compact ? 'sf-diagram compact' : 'sf-diagram', role: 'group', 'aria-label': 'Jordsystemet: dei fem sfærane med omgrepa og metodane som høyrer heime i kvar, og samspelet mellom sfærane' });
    const pairs = [];
    for (let i = 0; i < SF.length; i++) for (let j = i + 1; j < SF.length; j++) {
      const a = SF[i][0], b = SF[j][0], both = list.filter((x) => sfLink(x, a, b));
      const two = both.filter((x) => sfOf(x).length === 2).length;
      if (both.length) pairs.push({ a, b, n: both.length, two }); // n: all the nodes of both; two: the ones of only these two
    }
    const pmax = Math.max(1, ...pairs.map((p) => p.n));
    const btn = (v, label, el) => {
      el.setAttribute('tabindex', '0'); el.setAttribute('role', 'button'); el.setAttribute('aria-label', label);
      el.setAttribute('aria-pressed', String(sfSame(v, sfVal)));
      el.classList.add('sf-btn');
      if (sfSame(v, sfVal)) el.classList.add('on');
      el.addEventListener('click', () => sfChoose(v));
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sfChoose(v); } });
      return el;
    };
    const bands = S('g', { class: 'sf-bands' }), pills = S('g', { class: 'sf-pills' });
    // where each arc leaves its circle: straight out from the centre, the longest arcs nearest the top, the short ones more to the side
    const idx = new Map(SF.map(([k], i) => [k, i]));
    const ends = new Map(); // "k|other" -> angle (radians from the +u axis, -π/2 = straight away from the row)
    for (const [k] of SF) {
      const mine = pairs.filter((p) => p.a === k || p.b === k).map((p) => ({ o: p.a === k ? p.b : p.a })).map((q) => ({ ...q, d: idx.get(q.o) - idx.get(k) }));
      const right = mine.filter((q) => q.d > 0).sort((x, y) => y.d - x.d), left = mine.filter((q) => q.d < 0).sort((x, y) => x.d - y.d);
      right.forEach((q, i) => ends.set(k + '|' + q.o, -Math.PI / 2 + 0.2 + i * 0.27));
      left.forEach((q, i) => ends.set(k + '|' + q.o, -Math.PI / 2 - 0.2 - i * 0.27));
    }
    const ext = [];
    for (const p of pairs) {
      const span = Math.abs(idx.get(p.b) - idx.get(p.a));
      const ta = ends.get(p.a + '|' + p.b), tb = ends.get(p.b + '|' + p.a), ra = rad(p.a), rb = rad(p.b);
      const ua = along.get(p.a), ub = along.get(p.b);
      const a0 = { u: ua + ra * Math.cos(ta), v: ra * Math.sin(ta) }, b0 = { u: ub + rb * Math.cos(tb), v: rb * Math.sin(tb) };
      const hgt = compact ? 24 + span * 74 : 20 + span * 58; // how far the arc reaches out: one step further for every sphere it passes over
      const a1 = { u: a0.u + hgt * Math.cos(ta), v: a0.v + hgt * Math.sin(ta) }, b1 = { u: b0.u + hgt * Math.cos(tb), v: b0.v + hgt * Math.sin(tb) };
      const P = (q) => { const r = at(q.u, q.v); return `${r.x.toFixed(1)} ${r.y.toFixed(1)}`; };
      const d = `M${P(a0)} C${P(a1)}, ${P(b1)}, ${P(b0)}`;
      const on = sfSame({ kind: 'par', a: p.a, b: p.b }, sfVal);
      const w = 2 + 12 * (p.n / pmax);
      const g = S('g', { class: 'sf-band' + (sel && sfLink(byId.get(state.sel), p.a, p.b) ? ' mine' : '') },
        S('path', { d, class: 'sf-hit', fill: 'none' }),
        S('path', { d, class: 'sf-line', fill: 'none', 'stroke-width': w.toFixed(1), stroke: on ? mix(c.accent, c.cream, 0.45) : mix(c.ink, c.cream, 0.2) }),
        // the core of the arc: the share of the nodes that belong to only these two spheres, darker, in the middle of the band
        p.two ? S('path', { d, class: 'sf-core', fill: 'none', 'stroke-width': Math.max(1.5, (w * p.two) / p.n).toFixed(1), stroke: on ? c.accent : mix(c.ink, c.cream, 0.55) }) : '');
      bands.append(btn({ kind: 'par', a: p.a, b: p.b }, `Samspel mellom ${SF_NAMN.get(p.a).toLowerCase()} og ${SF_NAMN.get(p.b).toLowerCase()}: ${p.n}`, g));
      // the count at the middle of the arc (the cubic at t = 1/2)
      // the count: every node of both spheres (the dark core of the arc shows how many of them belong to only these two)
      const m = at((a0.u + 3 * a1.u + 3 * b1.u + b0.u) / 8, (a0.v + 3 * a1.v + 3 * b1.v + b0.v) / 8), t = String(p.n), ph = compact ? 40 : 22, pw = (compact ? 22 : 14) + t.length * (compact ? 13.6 : 8.4);
      ext.push([m.x - pw / 2 - 4, m.y - ph / 2 - 4, m.x + pw / 2 + 4, m.y + ph / 2 + 4]);
      const pg = S('g', { class: 'sf-pill' + (on ? ' on' : ''), transform: `translate(${m.x.toFixed(1)} ${m.y.toFixed(1)})` },
        S('rect', { x: (-pw / 2).toFixed(1), y: -ph / 2, width: pw.toFixed(1), height: ph, rx: ph / 2 }),
        S('text', { x: 0, y: 0, 'dominant-baseline': 'central', 'text-anchor': 'middle' }, t));
      pills.append(btn({ kind: 'par', a: p.a, b: p.b }, `Samspel mellom ${SF_NAMN.get(p.a).toLowerCase()} og ${SF_NAMN.get(p.b).toLowerCase()}: ${p.n}`, pg));
    }
    svg.append(bands);
    for (const [k, namn] of SF) {
      const p = pos.get(k), r = rad(k), col = sfColor(k, c), on = sfSame({ kind: 'sf', a: k }, sfVal);
      const g = S('g', { class: 'sf-sphere' + (sel && sel.includes(k) ? ' mine' : ''), transform: `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})` },
        S('circle', { r: r.toFixed(1), fill: mix(col, c.cream, on ? 0.3 : 0.14), stroke: col, 'stroke-width': on ? 3 : 2 }),
        S('text', { class: 'sf-name', x: 0, y: compact ? -14 : -8, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, compact ? SHORT[k] : namn),
        S('text', { class: 'sf-count', x: 0, y: compact ? 20 : 13, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, String(count.get(k))));
      if (sel && sel.includes(k)) g.prepend(S('circle', { r: (r + 7).toFixed(1), class: 'sf-ring', stroke: c.accent }));
      svg.append(btn({ kind: 'sf', a: k }, `${namn}: ${count.get(k)}`, g));
    }
    svg.append(pills);
    for (const [k, q] of pos) ext.push([q.x - rad(k) - 8, q.y - rad(k) - 8, q.x + rad(k) + 8, q.y + rad(k) + 8]);
    const vx = Math.min(...ext.map((e) => e[0])), vy = Math.min(...ext.map((e) => e[1])), vw = Math.max(...ext.map((e) => e[2])) - vx, vh = Math.max(...ext.map((e) => e[3])) - vy;
    svg.setAttribute('viewBox', `${vx.toFixed(1)} ${vy.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}`); // the view box hugs the circles and the counts
    // the nodes of three spheres or more, and the ones across the spheres: two buttons under the diagram
    const nf = list.filter((n) => sfOf(n).length >= 3).length;
    const fleire = nf ? h('button', { type: 'button', class: 'sf-tvers' + (sfSame({ kind: 'fleire' }, sfVal) ? ' on' : '') + (sel && sel.length >= 3 ? ' mine' : ''), 'aria-pressed': String(sfSame({ kind: 'fleire' }, sfVal)), onclick: () => sfChoose({ kind: 'fleire' }) }, h('span', null, `Tre sfærar eller fleire: ${nf}`), h('span', { class: 'sf-tvers-s' }, 'der fleire sfærar verkar saman')) : null;
    const nt = list.filter((n) => !sfOf(n).length).length;
    const tvers = nt ? h('button', { type: 'button', class: 'sf-tvers' + (sfSame({ kind: 'tvers' }, sfVal) ? ' on' : ''), 'aria-pressed': String(sfSame({ kind: 'tvers' }, sfVal)), onclick: () => sfChoose({ kind: 'tvers' }) }, h('span', null, `På tvers av sfærane: ${nt}`), h('span', { class: 'sf-tvers-s' }, 'metodar, verktøy og omgrep om heile systemet')) : null;
    // the list: the nodes of the choice, by tema in the order of the map, each with the dots of its spheres
    const chosen = list.filter((n) => sfMatch(n, sfVal));
    const chip = (n) => h('button', { type: 'button', class: 'sf-chip' + (n.id === state.sel ? ' on' : '') + (isEk(n) ? ' ek' : ''), 'aria-pressed': String(n.id === state.sel), onclick: () => select(n.id) },
      h('span', { class: 'sf-chip-n' }, rich(n.namn)),
      h('span', { class: 'sf-dots', 'aria-label': sfOf(n).map((k) => SF_NAMN.get(k)).join(', ') || 'på tvers' }, ...sfOf(n).map((k, i) => h('span', { class: i ? 'sf-dot' : 'sf-dot home', style: `background:${sfColor(k, c)}`, title: SF_NAMN.get(k) }))));
    const head = h('div', { class: 'sf-head' },
      h('h3', { class: 'sf-title' }, ...(sfVal.kind === 'sf' || sfVal.kind === 'par' ? [sfVal.a, sfVal.b].filter(Boolean).map((k) => h('span', { class: 'sf-dot big', style: `background:${sfColor(k, c)}` })) : []), sfTitle(sfVal)),
      h('span', { class: 'sf-n' }, `${chosen.length} omgrep og metodar`));
    const byTema = (l) => CLUSTERS.map((cid) => [cid, l.filter((n) => groupOf(n) === cid)]).filter(([, x]) => x.length).map(([cid, x]) => h('section', { class: 'sf-group' },
      h('h4', { class: 'sf-tema', style: `--tc:${temaColor(cid, c)}` }, klyngeLabel(cid)),
      h('div', { class: 'sf-chips' }, ...x.map(chip))));
    // a sphere or a band: first what belongs to only that sphere (or only those two), then what belongs to other spheres as well
    const only = sfVal.kind === 'par' ? (n) => sfOf(n).length === 2 : null;
    const home = (n) => sfOf(n)[0] === sfVal.a;
    const part = (title, l) => (l.length ? h('div', { class: 'sf-part' }, h('h4', { class: 'sf-part-t' }, title, h('span', { class: 'sf-n' }, String(l.length))), ...byTema(l)) : null);
    // a sphere: what is at home there (alone, then in interplay), then what comes in from the other spheres. A band: only those two first.
    const body = h('div', { class: 'sf-list' }, ...(sfVal.kind === 'sf'
      ? [part('Høyrer heime her', chosen.filter((n) => home(n) && sfOf(n).length === 1)), part('Høyrer heime her, i samspel med andre sfærar', chosen.filter((n) => home(n) && sfOf(n).length > 1)), part('Høyrer heime i ein annan sfære, i samspel med denne', chosen.filter((n) => !home(n)))]
      : only ? [part('Berre desse to sfærane', chosen.filter(only)), part('Òg i samspel med andre sfærar', chosen.filter((n) => !only(n)))]
      : byTema(chosen)));
    const scroll = root.querySelector('.sf-side');
    const top = scroll ? scroll.scrollTop : 0;
    root.replaceChildren(h('div', { class: 'sf-fig' }, svg, h('div', { class: 'sf-more' }, fleire, tvers)), h('div', { class: 'sf-side' }, head, body));
    if (scroll && root.dataset.sfKey === JSON.stringify(sfVal)) root.querySelector('.sf-side').scrollTop = top;
    root.dataset.sfKey = JSON.stringify(sfVal);
  }

  // ---------- Level buttons and hint ----------
  function renderLevelButtons() {
    const on = linjerOn() ? 'linjer' : sfaerOn() ? 'sfaerar' : 'kart';
    document.querySelectorAll('#levelBtns button').forEach((b) => b.setAttribute('aria-pressed', String(!state.tema && b.dataset.level === on)));  // one "Kart" button: Tema, Kart and Detalj are the same surface zoomed
  }
  // The overview of all the temaa: the line map or the zoom surface (the surface is drawn underneath all the time, so it keeps its size)
  function syncSurface() {
    const v = linjerOn() ? 'linjer' : sfaerOn() ? 'sfaerar' : 'kart';
    if ($('app').dataset.over !== v) $('app').dataset.over = v;
  }
  function setOversikt(v) {
    if (HOST || (v === 'linjer' && !LINJER) || (v === 'sfaerar' && !SFAERAR)) v = 'kart';
    if (v === state.oversikt) { syncSurface(); return; }
    state.oversikt = v;
    saveOver(v);
    syncSurface();
    if (v === 'kart' && cy && !state.tema) { cy.resize(); refreshAnchors(); fitKart(); }
    update();
    if (v === 'linjer' && state.sel) revealStation(state.sel);
  }

  function renderHint() {
    let t = {
      tema: 'Trykk på eit tema for å sjå berre det, eller zoom inn. Tala på pilene er kor mange «byggjer på»-piler som går mellom temaa.',
      kart: (state.showFk ? 'Stipla ramme er forkunnskap. ' : '') + 'Pilene går frå det du må kunne til det som byggjer på det. ' + (state.kjerne ? 'Berre kjernen er vist: utdjupinga er skjult (vel «Alt» over kartet). Trykk på temanamnet for å sjå berre det temaet.' : 'Zoom inn for utdjuping, eller trykk på temanamnet for å sjå berre det temaet.'),
      detalj: 'Utdjuping er synleg. Trykk på eit omgrep eller ein metode for forklaring og kva han heng saman med.',
    }[KART.level];
    if (linjerOn()) t = 'Kvar line er eit tema, og stasjonane er omgrepa og metodane i den rekkjefølgja dei byggjer på kvarandre. Ein prikk over ein stasjon: han byggjer på eit anna tema (fargen viser kva for eit). Trykk på namnet til eit tema for å sjå heile temaet.';
    if (sfaerOn()) t = 'Kvar sirkel er ein av jordsfærane, og talet er kor mange omgrep og metodar som høyrer til han. Banda mellom sirklane er omgrepa og metodane som høyrer til begge: samspelet mellom sfærane. Trykk på ein sfære, eit band eller midten for å sjå kva det er, og på eit omgrep for å lese om det.';
    if (state.tema) t = 'Omgrepa og metodane i temaet står i ramma. Dei grå boksane høyrer til andre tema og heng saman med dette: trykk på ein for å opne temaet hans. Pilene går frå det du må kunne til det som byggjer på det.';
    if (state.km) {
      const k = byId.get(state.km);
      t = state.tema || KART.level !== 'tema' ? `${k.namn}: omgrepa og metodane som tener målet er utheva.` : `${k.namn}: temaa som dekkjer målet er utheva. Trykk på eit tema for å sjå omgrepa.`;
    }
    // nivaa2: ekstra: say what the thin nodes with "ekstra" are (not in the line map, which has its own legend)
    if (EKSTRA && sfaerOn() && !state.km) t += ' Grå namn er ekstrastoff. «Berre kjernen» skjuler dei.';
    else if (EKSTRA && !linjerOn() && !state.km) t += ' Tynne nodar med «ekstra» er ekstrastoff. «Berre kjernen» under Vising skjuler dei.';
    $('hint').textContent = t;
    $('helpLaerar').hidden = HOST || state.elev; // the lines for the teacher
    // a competence goal is chosen: say so on the map, with one click to clear it
    const chip = $('focusChip');
    chip.hidden = true; // the goal bar (#malBar) says it now
    if (state.km) $('focusChipText').textContent = `Kompetansemål ${byId.get(state.km).namn}`;
  }

  // ---------- The goal bar (#malBar) ----------
  // A chosen competence goal sits over the map: ‹ and › go to the goal before and after (the order of the curriculum), the code opens the
  // list of all the goals, the text is the goal word for word, "Om målet" opens its card, × lets it go. In the line map it is the goal view:
  // the lines hold only what serves the goal (computeLinjer).
  const kmIndex = (id) => kmNodes.findIndex((k) => k.id === id);
  const kmServed = (id) => nodes.filter((n) => !isKm(n) && visNode(n) && (n.km || []).includes(id));
  function stepGoal(d) {
    if (!kmNodes.length) return;
    const i = kmIndex(state.km), j = i < 0 ? 0 : i + d;
    if (j < 0 || j >= kmNodes.length) return;
    enterGoal(kmNodes[j].id);
  }
  // into the goal view: the line map (when the map has one), the goal chosen, the panel beside the map closed
  function enterGoal(id) {
    id = id || state.km || (kmNodes[0] && kmNodes[0].id);
    if (!id) return;
    setMalPop(false);
    if (state.tema) { state.km = id; state.sel = null; state.kmInfo = false; leaveTema({ then: () => enterGoal(id) }); return; }
    if (LINJER !== null || state.oversikt === 'linjer') { if (state.oversikt !== 'linjer') { state.oversikt = 'linjer'; saveOver('linjer'); syncSurface(); } }
    selectKm(id, false, HOST); // a host (Faglogg) has no goal view: the card of the goal, as before
    const root = $('linjer'); if (root && linjerOn()) root.scrollTop = 0;
  }
  function renderMalBar() {
    const bar = $('malBar');
    if (!bar) return;
    const k = state.km && byId.get(state.km);
    bar.hidden = !k;
    $('stage').classList.toggle('hasmal', !!k);
    if (!k) { bar.replaceChildren(); return; }
    const i = kmIndex(k.id), n = kmNodes.length;
    const served = kmServed(k.id), temaa = new Set(served.map(groupOf));
    const btn = (cls, label, title, on, dis) => { const b = h('button', { type: 'button', class: 'btn ' + cls, 'aria-label': title, title }, label); if (dis) b.disabled = true; b.addEventListener('click', on); return b; };
    const pick = h('button', { type: 'button', class: 'mal-pick', id: 'malPick', 'aria-expanded': 'false', 'aria-controls': 'malPop', title: 'Alle kompetansemåla' },
      h('span', { class: 'mal-kode' }, k.namn), h('span', { class: 'mal-av' }, `${i + 1} av ${n}`), h('span', { class: 'mal-caret', 'aria-hidden': 'true' }));
    pick.addEventListener('click', () => setMalPop($('malPop').hidden));
    const pop = h('div', { class: 'kmpop malpop', id: 'malPop', role: 'group', 'aria-label': 'Alle kompetansemåla', hidden: '' },
      kmNodes.map((g) => h('button', { class: 'kmchip', type: 'button', 'aria-pressed': String(g.id === k.id), onclick: () => enterGoal(g.id) },
        h('span', { class: 'kmkode' }, g.namn), h('span', { class: 'kmtxt' }, lab(g.tekst)), h('span', { class: 'mal-n mono' }, String(kmServed(g.id).length)))));
    const nav = h('div', { class: 'mal-nav' },
      btn('mal-step', '‹', 'Førre mål', () => stepGoal(-1), i <= 0), h('div', { class: 'mal-pickwrap' }, pick, pop), btn('mal-step', '›', 'Neste mål', () => stepGoal(1), i >= n - 1));
    const info = btn('small mal-info', 'Om målet', 'Kortet for målet: tema som dekkjer det, og meir', () => { state.kmInfo = !state.kmInfo; state.sel = null; update(); });
    info.setAttribute('aria-pressed', String(!!state.kmInfo));
    const close = btn('close mal-close', '×', 'Lukk målet (Esc)', leaveGoal);
    bar.replaceChildren(nav,
      h('div', { class: 'mal-body' }, h('p', { class: 'mal-tekst' }, rich(k.tekst)),
        h('p', { class: 'mal-meta' }, served.length ? `${countText(served)} i ${temaa.size} ${temaa.size === 1 ? 'tema' : 'tema'}` : 'Ikkje knytt til omgrep eller metodar enno')),
      h('div', { class: 'mal-act' }, info, close));
  }
  function setMalPop(open) {
    const pop = $('malPop'), btn = $('malPick');
    if (!pop || !btn) return;
    pop.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (open) { const on = pop.querySelector('[aria-pressed="true"]') || pop.querySelector('button'); on.focus(); on.scrollIntoView({ block: 'nearest' }); }
  }
  document.addEventListener('pointerdown', (e) => { const w = document.querySelector('.mal-pickwrap'); if (w && !w.contains(e.target)) setMalPop(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('malPop') && !$('malPop').hidden) { e.stopPropagation(); setMalPop(false); $('malPick').focus(); return; }
    // ← and → go between the goals while one is chosen and no card, field or list has the keys
    if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || !state.km || state.sel || state.les || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const t = e.target;
    if (t && (t.closest('input, textarea, select, [role="tablist"], .kmpop') || panel.contains(t) || $('side').contains(t))) return;
    e.preventDefault();
    stepGoal(e.key === 'ArrowLeft' ? -1 : 1);
  }, true);

  // ---------- Search ----------
  const qInput = $('q'), resultsEl = $('results');
  let resIdx = -1, resIds = [];

  function renderResults() {
    resultsEl.replaceChildren();
    const q = norm(state.q.trim());
    if (!q) { resultsEl.hidden = true; qInput.setAttribute('aria-expanded', 'false'); qInput.removeAttribute('aria-activedescendant'); $('resCount').textContent = ''; return; }
    resIds = nodes.filter((n) => visNode(n) && nameHit(n, q)).slice(0, 8).map((n) => n.id);
    if (resIdx >= resIds.length) resIdx = resIds.length - 1;
    if (!resIds.length) resultsEl.append(h('li', { class: 'none', role: 'presentation' }, 'Ingen treff'));
    resIds.forEach((id, i) => {
      const n = byId.get(id);
      const b = h('button', { type: 'button', role: 'option', id: 'res-' + i, tabindex: '-1', 'aria-selected': String(i === resIdx) }, dotFor(n.type), rich(n.namn), isEk(n) ? h('span', { class: 'ek-word' }, 'ekstra') : null, 
        hasTema && !isKm(n) ? h('span', { class: 'rescl' }, klyngeLabel(groupOf(n))) : null);
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => pickResult(id));
      resultsEl.append(h('li', { role: 'presentation' }, b));
    });
    resultsEl.hidden = false;
    qInput.setAttribute('aria-expanded', 'true');
    if (resIdx >= 0 && resIds.length) qInput.setAttribute('aria-activedescendant', 'res-' + resIdx); else qInput.removeAttribute('aria-activedescendant');
    $('resCount').textContent = resIds.length ? `${resIds.length} treff` : 'Ingen treff';
  }
  function pickResult(id) {
    state.q = ''; qInput.value = ''; resIdx = -1; renderResults();
    qInput.blur();
    select(id, { center: true, from: qInput }); // in the tema view a node of another tema opens that tema (select), as the link in the card does
  }
  qInput.addEventListener('input', () => { state.q = qInput.value; resIdx = -1; renderResults(); update(); });
  qInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { resIdx = Math.min(resIds.length - 1, resIdx + 1); renderResults(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { resIdx = Math.max(0, resIdx - 1); renderResults(); e.preventDefault(); }
    else if (e.key === 'Enter' && resIds.length) { pickResult(resIds[Math.max(0, resIdx)]); e.preventDefault(); }
    else if (e.key === 'Escape' && state.q) { state.q = ''; qInput.value = ''; renderResults(); update(); e.stopPropagation(); } // an empty field lets Escape through
  });
  qInput.addEventListener('focus', renderResults);
  qInput.addEventListener('blur', () => { resultsEl.hidden = true; });
  // A phone: the search box opens from the icon in the top bar and closes again when it is left empty
  function setSok(on) {
    if (on) { $('app').dataset.sok = ''; qInput.focus(); } else delete $('app').dataset.sok;
    $('sokBtn').setAttribute('aria-expanded', String(on));
  }
  $('sokBtn').addEventListener('click', () => setSok(!('sok' in $('app').dataset)));
  qInput.addEventListener('blur', () => setTimeout(() => { if (!qInput.value && document.activeElement !== qInput && 'sok' in $('app').dataset) setSok(false); }, 150));
  qInput.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !qInput.value && 'sok' in $('app').dataset) { setSok(false); $('sokBtn').focus(); } });

  // ---------- Actions ----------
  // "Fleire val": closed at the start; a click on the button, Escape or a click outside closes it
  const moreOpen = () => $('app').dataset.more === 'open';
  // `which`: 'val' ("Fleire val": tools and finders), 'innstillingar' (the cog, or "Vising" on the rail), { sec: key } (one section alone: a rail
  // button or a chip; key is the id of a core section or the id of a layer) or { layer: id } (the same for the section of a layer)
  // 'finn' (the finn group: "Finn" on the rail) and 'alle' (every group: "Meny" on a phone) too
  const showOf = (which) => (which && (which.layer || which.sec) ? 'sec' : which || (!HOST && narrow() ? 'alle' : 'val'));
  const secKey = (el) => el.dataset.layer || el.id;
  const secOf = (key) => $('side').querySelector(`.sec[data-layer="${key}"]`) || (/^[a-zA-Z][\w-]*$/.test(key) ? $('side').querySelector(`.sec#${key}`) : null);
  const pickOf = (which) => (which && (which.layer || which.sec)) || null;
  function setMore(open, which) {
    const side = $('side'), show = showOf(which), want = pickOf(which);
    if (open) {
      side.dataset.show = show;
      side.querySelectorAll('[data-pick]').forEach((e) => e.removeAttribute('data-pick'));
      const pick = want ? secOf(want) : null;
      if (pick) { pick.dataset.pick = ''; pick.open = true; }
      if (show === 'alle' && !menyOpened) { menyOpened = true; side.querySelectorAll(':scope > details').forEach((d) => { d.open = false; }); } // a menu: every section closed the first time
      $('moreTitle').textContent = show === 'innstillingar' ? (narrow() || HOST ? 'Innstillingar' : 'Vising') : show === 'finn' ? 'Finn' : show === 'alle' ? 'Meny' : pick ? (pick.dataset.title || pick.querySelector('summary').firstChild.textContent || 'Fleire val') : 'Fleire val';
      side.setAttribute('aria-label', $('moreTitle').textContent);
      side.scrollTop = 0;
    }
    $('app').dataset.more = open ? 'open' : 'closed';
    $('moreBtn').setAttribute('aria-expanded', String(open && (show === 'val' || show === 'alle')));
    $('setBtn').setAttribute('aria-expanded', String(open && show === 'innstillingar'));
    document.querySelectorAll('#layerBtns [data-layer-btn]').forEach((b) => b.setAttribute('aria-expanded', String(open && show === 'sec' && want === b.dataset.layerBtn)));
    document.querySelectorAll('#rail [data-rail-for]').forEach((b) => b.setAttribute('aria-expanded', String(open && (b.dataset.railFor === 'innstillingar' || b.dataset.railFor === 'finn' ? show === b.dataset.railFor : show === 'sec' && want === b.dataset.railFor))));
    $('backdrop').hidden = !(open && narrow());
    if (cy) requestAnimationFrame(() => cy.resize());
    // on a narrow screen "Fleire val" is a sheet over the map: a modal dialog, the focus goes in and stays in until it is closed
    const modal = open && narrow();
    if (modal) { side.setAttribute('role', 'dialog'); side.setAttribute('aria-modal', 'true'); if (!side.contains(document.activeElement)) $('moreClose').focus({ preventScroll: true }); }
    else {
      side.removeAttribute('role'); side.removeAttribute('aria-modal');
      if (!open && sheetOpen && side.contains(document.activeElement)) openerOf().focus({ preventScroll: true }); // the button that opened it
    }
    sheetOpen = modal;
    overlayChanged();
  }
  let sheetOpen = false, menyOpened = false;
  // inside a closed <details> (other than its own summary): Tab skips it, although Chromium still gives it boxes
  function inClosedDetails(el) {
    for (let d = el.parentElement && el.parentElement.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) {
      const sum = d.querySelector(':scope > summary');
      if (!d.open && !(sum && sum.contains(el))) return true;
    }
    return false;
  }
  // Tab stays inside the sheet while it is a dialog (the same pattern as the tour in gjennomgang.js)
  function trapSheet(e) {
    if (e.key !== 'Tab' || !sheetOpen) return;
    const els = [...$('side').querySelectorAll('button, input, select, textarea, summary, a[href]')].filter((el) => !el.disabled && !el.hidden && el.getClientRects().length && !inClosedDetails(el));
    if (!els.length) return;
    const k = els.indexOf(document.activeElement), last = els.length - 1;
    if (e.shiftKey && k <= 0) { e.preventDefault(); els[last].focus(); }
    else if (!e.shiftKey && (k === -1 || k === last)) { e.preventDefault(); els[0].focus(); }
  }
  const closeMore = () => { if (moreOpen()) setMore(false); };
  // a button opens the panel on its group, or closes it when it is open on that one
  function toggleMore(which) {
    const want = pickOf(which), picked = $('side').querySelector('[data-pick]');
    const same = moreOpen() && $('side').dataset.show === showOf(which) && (!want || (picked && secKey(picked) === want));
    setMore(!same, which);
  }
  // the button that opened the panel gets the focus back (a rail button on a wide screen)
  const openerOf = () => (docked() && document.querySelector('#rail [aria-expanded="true"]'))
    || ({ innstillingar: $('setBtn'), sec: document.querySelector('#layerBtns [aria-expanded="true"]') }[$('side').dataset.show] || $('moreBtn'));

  // ---------- The rail (wide screen) ----------
  // One button per section of #side, in its order: the tools of the layers, the finders, then "Vising" (the settings group) at the bottom.
  // A layer names its button with `rail` (else `button`, else `label`); a core section with data-rail. Built once all sections are in.
  // "Mål" in the top bar of a phone (the rail has its own): into the goal view, or out of it
  if (!HOST && kmNodes.length) { $('malBtn').hidden = false; $('malBtn').addEventListener('click', () => (state.km ? leaveGoal() : enterGoal())); }
  function buildRail() {
    const rail = $('rail');
    rail.replaceChildren();
    const btn = (key, label) => {
      const b = h('button', { type: 'button', 'data-rail-for': key, 'aria-expanded': 'false', 'aria-controls': 'side' }, label, h('span', { class: 'dot-on', hidden: true, 'aria-hidden': 'true' }));
      b.addEventListener('click', () => toggleMore(key === 'innstillingar' || key === 'finn' ? key : { sec: key }));
      return b;
    };
    let finn = false;
    for (const sec of $('side').querySelectorAll(':scope > .sec')) {
      if (sec.dataset.group === 'innstillingar') continue;
      if (sec.dataset.group === 'mal') { // the goals: "Mål" goes straight into the goal view, its bar holds the list
        if (kmNodes.length) { const b = h('button', { type: 'button', 'data-rail-mal': '', 'aria-pressed': 'false', title: 'Bla i kompetansemåla: kartet viser det som høyrer til eitt mål om gongen' }, 'Mål'); b.addEventListener('click', () => (state.km ? leaveGoal() : enterGoal())); rail.append(b); }
        continue;
      }
      if (sec.dataset.group === 'finn') { // filter, goals and the list: one button, the three together
        sec.dataset.title = sec.querySelector('summary').firstChild.textContent.trim();
        if (!finn) { finn = true; rail.append(btn('finn', 'Finn')); }
        continue;
      }
      const l = sec.dataset.layer ? LAYERS.get(sec.dataset.layer) : null;
      const label = l ? l.rail || l.button || l.label || l.id : sec.dataset.rail || sec.querySelector('summary').firstChild.textContent;
      sec.dataset.title = l ? l.label || l.id : sec.querySelector('summary').firstChild.textContent.trim();
      rail.append(btn(secKey(sec), label));
    }
    rail.append(h('span', { class: 'railgap', 'aria-hidden': 'true' }), btn('innstillingar', 'Vising'));
  }
  // the buttons follow their sections (a layer that is not in this mode has none), and a dot says a choice is on
  function renderRail() {
    document.querySelectorAll('#rail [data-rail-for]').forEach((b) => {
      const key = b.dataset.railFor;
      if (key !== 'innstillingar' && key !== 'finn') { const sec = secOf(key); b.hidden = !sec || sec.hidden; }
      const dot = b.querySelector('.dot-on');
      if (dot) dot.hidden = key === 'finn' ? $('moreDot').hidden : key === 'innstillingar' ? $('setDot').hidden : true;
    });  const mb = document.querySelector('#rail [data-rail-mal]');
    if (mb) mb.setAttribute('aria-pressed', String(!!state.km));
  }

  // ---------- Chips over the map ----------
  // One chip per layer that says it is on (hook chip: a short text, or nothing); a tap opens the section of the layer (its own, the one named by
  // `sec`, or "Vising" for a layer that lives there). The chips of the core (a chosen goal, a sti / løype) sit in the same row (#chipRow).
  let chipKey = null;
  function renderChips() {
    const items = LAYERS.call(mode(), 'chip', api).filter((r) => r.value).map(({ layer, value }) => ({ id: layer.id, text: String(value), sec: layer.sec || layer.id }));
    const key = items.map((i) => i.id + ':' + i.text).join('|');
    const any = !!key || !$('focusChip').hidden || !$('pathChip').hidden;
    if (any) $('app').dataset.chips = ''; else delete $('app').dataset.chips;
    if (key === chipKey) return;
    chipKey = key;
    $('layerChips').replaceChildren(...items.map((it) => {
      const own = secOf(it.sec), which = !own || own.dataset.group === 'innstillingar' ? 'innstillingar' : own.dataset.group === 'finn' && docked() ? 'finn' : { sec: secKey(own) };
      const [lead, ...rest] = it.text.split(': ');
      const b = h('button', { type: 'button', class: 'lchip', 'data-chip': it.id, title: 'Opne innstillinga' }, rest.length ? [lead + ': ', h('b', null, rest.join(': '))] : h('b', null, lead));
      b.addEventListener('click', () => { setMore(true, which); if (own && which === 'finn') own.open = true; });
      return b;
    }));
  }
  // the switch: this visit only (see loadElev); "Lærar" forgets a remembered student view
  function setMode(elev) { state.elev = elev; if (!elev) forgetElev(); setStrek(elev && state.ev); update(); }
  function setEv(on) { state.ev = on; saveEv(on); setStrek(state.elev && on); update(); say(on ? 'Kva kan eg? er på' : 'Kva kan eg? er av'); }
  // "Berre kjernen": the level 2 nodes leave every view; the tema view swaps to its own layout. persist false: for this visit only.
  function setKjerne(on, persist) {
    if (!hasL2 || on === state.kjerne) { renderKjSeg(); return; }
    finishTween();
    state.kjerne = on;
    if (persist !== false) saveKjerne(on);
    renderKjSeg();
    syncKjerne();
    if (on && state.sel && !visNode(byId.get(state.sel))) state.sel = null;
    if (!cy) { update(); return; }
    rebuild();
    if (state.sel && cy.getElementById(state.sel).empty()) state.sel = null;
    update();
    if (state.tema) fitTemaView();
    else if (KART.level === 'detalj') goLevel('kart');
  }
  // "Berre kjernen | Alt" over the map
  function renderKjSeg() {
    document.querySelectorAll('#kjSeg button').forEach((b) => b.setAttribute('aria-checked', String((b.dataset.kjerne === '1') === state.kjerne)));
  }
  // What follows the switch beside the map: no "Detalj" level and no "Vis alle omgrep og metodar" while only the core shows
  function syncKjerne() {
    const btn = document.querySelector('[data-level="detalj"]');
    if (btn) btn.hidden = state.kjerne;
    const alt = $('swAlt') && $('swAlt').closest('label');
    if (alt) alt.hidden = state.kjerne;
  }
  // A node that is asked for by name (a link, "Kva er nytt") but hidden by a switch: the switches let it in for this visit
  function reveal(n) {
    if (!n || visNode(n)) return;
    if (isFk(n) && !state.showFk) setShowFk(true, false);
    if (state.kjerne && n.nivaa !== 1) setKjerne(false, false);
  }
  function setShowAll(on) {
    state.alt = on;
    saveShowAll(on);
    $('swAlt').checked = on;
    if (cy && !state.tema) renderLevels(0, true);
  }
  // A new text size: the anchors move, and the view stays on its level (the tema view fits again)
  function setTextSize(v) {
    if (v === state.tekst || !TEXT_SIZES.some(([k]) => k === v)) return;
    state.tekst = v;
    saveTextSize(v);
    renderTextSize();
    if (!cy) return;
    if (state.tema) { fitTemaView(); return; }
    finishTween();
    const lv = KART.level;
    if (lv === 'tema') { fitKart(); return; }
    refreshAnchors();
    goLevel(lv);
  }
  // --stor: the line map and the card follow the text size too (style.css zooms them)
  function renderTextSize() {
    $('app').style.setProperty('--stor', String(textScale()));
    document.querySelectorAll('#tekstSeg button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.tekst === state.tekst)));
  }

  function ensureShown(id) {
    const n = cy.getElementById(id);
    if (n.nonempty() && n.hasClass('hide')) {
      // the layers that hide the node let it through
      LAYERS.call(mode(), 'reveal', byId.get(id), api);
      applyVisibility();
    }
  }

  // The switch "Vis forkunnskapar". At Kart and Detalj the map glides between its two layouts; at Tema it is built again.
  function setShowFk(on, persist) {
    if (!hasFk || on === state.showFk) { $('swFk').checked = state.showFk; return; }
    finishTween();
    state.showFk = on;
    if (persist !== false) saveShowFk(on);
    $('swFk').checked = on;
    if (!on && state.sel && isFk(byId.get(state.sel))) state.sel = null;
    if (state.tema) { // the tema view has a layout of its own for each state of the switch; the forkunnskap tema is gone with it
      if (LAYOUT_NOFK) LAYOUT = on ? LAYOUT_FULL : LAYOUT_NOFK;
      if (!on && state.tema === 'forkunnskap') { exitTemaNow('forkunnskap'); fitKart(); return; }
      rebuild();
      update();
      fitTemaView();
      return;
    }
    if (KART.level !== 'tema' && LAYOUT_FULL && LAYOUT_NOFK) {
      transitionKart(on);
      update();
      return;
    }
    if (LAYOUT_NOFK) LAYOUT = on ? LAYOUT_FULL : LAYOUT_NOFK;
    rebuild();
    if (state.sel && cy.getElementById(state.sel).empty()) state.sel = null;
    update();
    fitKart();
  }

  function select(id, opts) {
    opts = opts || {};
    const node = byId.get(id);
    if (!node || !visNode(node)) return;
    if (isKm(node)) { selectKm(id); return; }
    if (state.tema && groupOf(node) !== state.tema) { if (!docked()) closeMore(); openTema(groupOf(node), { sel: id }); return; } // a node of another tema: that tema opens with it chosen
    if (linjerOn() && !isStation(id) && canTema(groupOf(node))) { if (!docked()) closeMore(); openTema(groupOf(node), { sel: id }); return; } // not on the lines (level 2): its tema opens
    const from = opts.from || document.activeElement;
    if (state.q && document.activeElement !== qInput) { state.q = ''; qInput.value = ''; resIdx = -1; renderResults(); } // a search left behind does not dim the map
    LAYERS.call(mode(), 'onSelect', node, api);
    ensureShown(id);
    state.sel = id; // a chosen goal stays: closing the card goes back to it
    if (state.km && !(byId.get(id).km || []).includes(state.km) && !(LINJER && LINJER.goal && isStation(id))) state.km = null; // a node outside the goal lets it go
    state.kmInfo = false;
    update();
    if (opts.center) focusKartNode(id);
    else if (linjerOn()) revealStation(id);
    if (!docked()) closeMore(); // the panel beside the map stays open while you work
    say(`${lab(node.namn)} opna`);
    if (opts.center) focusCard(from); // center: a choice from the search, a list or a link; a tap on the map keeps the focus where it is
  }
  // card: the card of the goal opens beside the map (a goal chosen from a card, a table or a link); the goal view itself (enterGoal) leaves it closed
  function selectKm(id, toggle, card = true) {
    const from = document.activeElement;
    if (toggle && state.km === id && !state.sel) { leaveGoal(); return; }
    state.km = id; state.sel = null; state.kmInfo = !!card;
    if (!docked()) closeMore();
    say(`Kompetansemål ${byId.get(id).namn} opna`);
    // a goal the open tema does not cover is shown on the surface, where the temaa that cover it are lit
    if (state.tema && !clusterKm.get(state.tema).has(id)) { leaveTema({ then: () => selectKm(id, false, card) }); return; }
    update();
    if (from && from.closest && from.closest('button')) focusCard(from);
    if (state.tema || linjerOn()) return; // the nodes of the tema (or the stations) that serve the goal are lit in the view
    // the nodes that serve the goal: Kart level when they fit that close, else the whole map with the temaa that hold them lit
    const ids = Object.keys(LAYOUT.nodes).filter((nid) => inKart(nid) && (byId.get(nid).km || []).includes(id));
    const b = kartBox(ids);
    if (!b) return;
    requestAnimationFrame(() => { cy.resize(); if (fitZoom(b) >= Z.k * 0.85) { const [lo, hi] = readable(ids, Z.k); flyTo(b, lo, hi); } else goTema(); });
  }
  // "Les stort" on or off (the card of the chosen node over the whole window). An overlay: Back and Escape close it first.
  function setLes(on) {
    on = !!on && !!state.sel;
    if (on === !!state.les) return;
    state.les = on;
    if (on) $('app').dataset.les = 'on'; else delete $('app').dataset.les;
    if (!on && fullscreenOn()) toggleFullscreen();
    renderPanel();
    overlayChanged();
    if (on) { const hd = panel.querySelector('h2'); if (hd) { hd.tabIndex = -1; hd.focus({ preventScroll: true }); } }
    else { const b = panel.querySelector('[data-les]'); if (b) b.focus({ preventScroll: true }); }
    say(on ? 'Les stort er opna' : 'Tilbake til kartet');
  }
  // Real full screen, where the browser allows it (an iframe without allowfullscreen does not: then the button is not there)
  const fullscreenOn = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  const canFullscreen = () => !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  function toggleFullscreen() {
    try {
      if (fullscreenOn()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else { const el = document.documentElement; const p = (el.requestFullscreen || el.webkitRequestFullscreen).call(el); if (p && p.catch) p.catch(() => {}); }
    } catch (e) { /* refused: the reading view is there anyway */ }
  }
  // a card over a chosen goal: it closes, and the goal stays (the goal bar, or Escape once more, lets it go)
  function clearFocus() {
    cardFrom = null;
    if (state.km && (state.sel || state.kmInfo)) { state.sel = null; state.kmInfo = false; update(); say(`Kompetansemål ${byId.get(state.km).namn}`); return; }
    leaveGoal();
  }
  function leaveGoal() { const had = state.sel || state.km; state.sel = null; state.km = null; state.kmInfo = false; setMalPop(false); update(); if (had) say('Valet fjerna'); }

  // Frame a set of nodes at a readable zoom
  function frame(eles) {
    eles = eles.nodes().not('.hide');
    if (linjerOn()) { const first = eles.toArray().map((n) => n.id()).find(isStation); if (first) revealStation(first); return; }
    if (!eles.length) return;
    if (state.tema) { // the view is one picture: bring the nodes in at a readable zoom
      const bb = eles.boundingBox(), z = clamp(Math.min((cy.width() - 100) / (bb.x2 - bb.x1), (cy.height() - 100) / (bb.y2 - bb.y1)), cy.zoom() * 0.9, Math.max(cy.zoom(), 1.1));
      glide(z, { x: (bb.x1 + bb.x2) / 2, y: (bb.y1 + bb.y2) / 2 }, 320);
      return;
    }
    const ids = eles.map((n) => n.id()), b = kartBox(ids);
    if (b) { const [lo, hi] = readable(ids, Z.k * 0.85); flyTo(b, lo, hi); }
  }
  // The zoom range a flight may land in, so what it flies to can be read: with a level 2 node among the ids at least Detalj (their names are
  // in from there), else at most where the level 2 boxes start to come in (Z.k * 1.03), so no empty boxes and no lit "Detalj"
  function readable(ids, lo) {
    if (!state.alt && ids.some((id) => LAYOUT.nodes[id] && LAYOUT.nodes[id].l === 2)) return [Z.d, Z.d * 1.1];
    return [lo, Z.k * 1.03];
  }

  // A node that is chosen far out comes into view at Kart level; otherwise the map only pans when the node is near the edge
  function ensureVisible(n) {
    if (!n || n.empty()) return;
    requestAnimationFrame(() => {
      cy.resize();
      const p = n.renderedPosition(), w = cy.width(), hh = cy.height(), m = 70;
      const out = p.x < m || p.y < m || p.x > w - m || p.y > hh - m;
      if (!state.tema && cy.zoom() < Z.k * 0.8) focusKartNode(n.id());
      else if (out) cy.animate({ center: { eles: n } }, { duration: reduceMotion() ? 0 : 200 });
    });
  }

  function update(opts) {
    opts = opts || {};
    const specs = layerSpecs();
    applyVisibility(specs);
    applyMarks(specs);
    applyFocus();
    renderPanel();
    renderSidebar();
    renderNytt();
    renderLevelButtons();
    renderHint();
    renderTemaBar();
    renderMalBar();
    renderChips();
    renderLinjer(specs);
    renderSfaerar();
    if (HOST) hostNotify();
    syncPlace();
    if (opts.refit && KART.level === 'tema' && !state.tema) fitKart(); // a change of the filters keeps your place unless the whole map is in view
    requestAnimationFrame(() => cy.resize());
    scheduleViewport();
  }

  // ---------- Poster (print) ----------
  // The map at the Kart level as one sharp image, always in the light palette, so the sheet looks the same on any screen.
  let posterTema = null; // the tema view that was open when the poster was made: it comes back after printing
  function preparePoster() {
    if (!cy) return false;
    finishTween();
    if (state.tema) { posterTema = state.tema; resetStage(); exitTemaNow(state.tema); } // the poster is the zoom surface
    const root = document.documentElement, theme = root.dataset.theme;
    const dimmed = cy.elements('.dim, .fl, .sel, .nbr, .match');
    const kept = dimmed.map((e) => [e, e.classes()]);
    const before = { zoom: cy.zoom(), pan: { ...cy.pan() } };
    root.dataset.theme = 'light';
    let uri;
    try {
      cy.style(buildStyle());
      dimmed.removeClass('dim fl sel nbr match');
      cy.nodes('.ghost').addClass('zoff');
      renderLevels(0, true, { s1: 1, s2: 0 });
      uri = cy.png({ full: true, scale: 2, bg: tokens().cream, output: 'base64uri' });
    } finally {
      if (theme === undefined) delete root.dataset.theme; else root.dataset.theme = theme;
      cy.style(buildStyle());
      for (const [e, cls] of kept) e.classes(cls);
      cy.nodes('.ghost').removeClass('zoff');
      cy.viewport(before);
      renderLevels(0, true);
    }
    $('posterTitle').textContent = `Fagkart ${lab(data.namn || '')} (${KODE})`.replace('  ', ' ');
    $('posterNote').textContent = `Versjon ${data.versjon || '?'}. Pila går frå det du må kunne til det som byggjer på det. Raud stipla line: blir ofte forveksla.${hasFk && !state.showFk ? ' Utan forkunnskap.' : ''}${state.kjerne ? ' Berre kjernen.' : ''}${EKSTRA && !state.kjerne ? ' Nodar merkte «ekstra» er ekstrastoff.' : ''}`;
    $('posterImg').src = uri;
    $('poster').classList.add('ready');
    return true;
  }

  // ---------- Layer API ----------
  // What a layer gets as ctx in every hook: the map, helpers for the card and a few actions. Layers never see Cytoscape.
  const api = {
    data, kode: KODE, nodes, byId, kmNodes, fagList, fagLabel, isFk, isKm, groupOf, lab, rich, h, dotFor, klyngeLabel, nodeLink, section, fold, TYPE_LABEL, say,
    clusters: () => activeClusters(), clusterNodes, clusterKm,
    graph, // graph.js over the edges of the map, with the implied edges while they are shown
    alg: { reach, topoOrder, prerequisiteChain, shortestPath, readyToLearn }, // the algorithms of graph.js
    state, // the core's view state: read it, but only change the fields your layer owns
    get tema() { return state.tema; }, // the tema that is open in the tema view (its id), or null on the zoom surface
    get level() { return state.level; }, // tema | kart | detalj
    get view() { return 'kart'; }, // kept for older layers: there is one surface now, so this is always 'kart'; use level
    get mode() { return mode(); },
    layer: (id) => LAYERS.get(id), // another layer by id (null when it is not registered), for what it exposes beyond the hooks
    leaveRoom, // out of the room (state.rom): forgets it and opens the page again without ?rom=
    // HTML over the map that follows the nodes: the element to put it in, and where a node is on the screen now (hook viewport)
    get pathChip() { return $('pathChip'); }, // the chip over the map for an active sti / løype (the layer stiar fills it)
    get stageLayer() { return $('stageLayer'); }, // beside #cy, kept over it; its children take pointer events, it does not
    nodeBox,
    update: (opts) => update(opts),
    rebuild: () => rebuild(),
    select: (id, opts) => select(id, opts),
    copyLinkButton, // "Kopier lenkje hit" (teacher view): a button that copies the link to this place with ?vising=elev
    // ids of the real nodes that are not hidden, and an animated frame around some of them
    shownIds: () => realNodes().not('.hide').map((n) => n.id()),
    frame: (ids) => frame(cy.collection(ids.map((id) => cy.getElementById(id)))),
  };
  window.fagkart = {
    PRIORITY,
    registerLayer(def) {
      const l = LAYERS.register(def);
      if (started) { // late: the style, the controls and the map take the new layer in at once
        if (l.init) l.init(api);
        ghostSharedList = null;
        cy.style(buildStyle());
        startLayerToolbar(l);
        buildRail();
        update();
      }
      return l.id;
    },
  };

  // ---------- Init ----------
  function init() {
    if (HOST) $('app').dataset.host = '';
    $('title').append(rich(data.namn || KODE)); // Fjord: the title stands alone, no mark behind it in an app
    const plan = data.laereplan && data.laereplan !== KODE ? `, ${data.laereplan}` : ''; // S2, MAT04-02: the curriculum code too when it is not the map code (Fjord: no middle dot)
    $('meta').textContent = `${KODE}${plan}, versjon ${data.versjon || '?'}`;
    { // the help box: map version and viewer version (the build id as a tooltip); the brand meta is hidden on a phone
      const full = (document.querySelector('meta[name="fagkart-visning"]') || {}).content || '';
      const [vis, bygg] = full.split('+');
      const el = $('helpVersjon');
      el.textContent = `${KODE}, versjon ${data.versjon || '?'}` + (vis && vis !== '__VISNING__' ? `, visning ${vis}` : '');
      if (bygg) el.title = `bygg ${bygg}`;
    }
    document.title = `Fagkart ${lab(data.namn || '')} (${KODE})`.replace('  ', ' ');
    if (!hasKart) { // nothing to draw
      $('cy').append(h('p', { class: 'empty', style: 'padding:1.5rem' }, 'Dette kartet har ingen omgrep å teikne enno.'));
      for (const id of ['levelBtns', 'modeSeg', 'moreBtn', 'setBtn', 'skipLink']) $(id).hidden = true;
      document.documentElement.dataset.ready = '1';
      if (HOST) startHost();
      return;
    }

    cy = cytoscape({
      container: $('cy'), elements: [], style: buildStyle(), layout: { name: 'preset' },
      minZoom: 0.08, maxZoom: 2.5, boxSelectionEnabled: false, autounselectify: true, pixelRatio: 'auto',
    });
    for (const l of LAYERS.all()) if (l.init) l.init(api);
    window.__cy = cy; // handy for debugging and the screenshot script
    window.__fk = { layers: LAYERS, state, frame: (ids) => frame(cy.collection(ids.map((id) => cy.getElementById(id)))), CLUSTERS, metaCount, setShowFk, setKjerne, setTextSize, setShowAll, setStrek, setEv, select, setLes, goLevel, focusArea, areaAt, temaColor, preparePoster, Z, KART, openTema, leaveTema, TV, temaLayout,
      get TM() { return TM; }, get LAYOUT() { return LAYOUT; }, get LAYOUT_FULL() { return LAYOUT_FULL; }, get LAYOUT_NOFK() { return LAYOUT_NOFK; } };
    rebuild();

    buildSidebar();
    buildRail();
    computeLinjer();
    if (!LINJER) state.oversikt = 'kart';
    const linBtn = document.querySelector('#levelBtns [data-level="linjer"]');
    if (linBtn) linBtn.hidden = !LINJER; // host mode and a map without temaa have no line map
    const sfBtn = document.querySelector('#levelBtns [data-level="sfaerar"]');
    if (sfBtn) sfBtn.hidden = !SFAERAR; // only a map whose nodes have sfaerar (Geofag 1)
    if (!SFAERAR && state.oversikt === 'sfaerar') state.oversikt = 'kart';
    if (narrow() && HOST) qInput.placeholder = 'Søk'; // the search box is short on a phone in host mode (elsewhere it opens over the whole width)
    syncSurface();

    let swallowTap = false;
    cy.on('tap', 'node', (e) => {
      if (swallowTap) { swallowTap = false; return; }
      const t = e.target;
      if (t.hasClass('ghost')) return;
      const id = t.id();
      if (t.data('grey')) { openTema(groupOf(byId.get(id)), { sel: id }); return; } // a grey node: its own tema opens with it chosen
      if (isKm(byId.get(id))) selectKm(id); else select(id, { center: false });
      ensureVisible(cy.getElementById(id));
    });
    // a tap on a tema box (far out) or on the name of a tema (once it has opened) opens the tema view; anywhere else on the background clears the choice
    cy.on('tap', (e) => {
      if (e.target !== cy) return;
      if (swallowTap) { swallowTap = false; return; }
      const cid = areaAt(e.position) || bandAt(e.position);
      if (cid) openTema(cid); else clearFocus();
    });
    cy.on('mouseover', 'node', (e) => { if (!e.target.hasClass('ghost')) $('cy').style.cursor = 'pointer'; });
    cy.on('mouseout', 'node', () => { $('cy').style.cursor = ''; });
    cy.on('mousemove', (e) => {
      if (e.target !== cy) return;
      const box = areaAt(e.position), cid = box || bandAt(e.position);
      $('cy').style.cursor = cid ? 'pointer' : '';
      if (cid !== KART.hot) { KART.hot = cid; renderLevels(0, true); }
    });
    cy.on('mouseout', (e) => { if (e.target === cy && KART.hot) { KART.hot = null; renderLevels(0, true); } });

    $('swFkRow').hidden = !hasFk;
    $('swFk').checked = state.showFk;
    $('swFk').addEventListener('change', (e) => setShowFk(e.target.checked));
    $('swAlt').checked = state.alt;
    $('swAlt').addEventListener('change', (e) => setShowAll(e.target.checked));
    $('kjSeg').hidden = !hasL2;
    renderKjSeg();
    document.querySelectorAll('#kjSeg button').forEach((b) => b.addEventListener('click', () => setKjerne(b.dataset.kjerne === '1')));
    syncKjerne();
    $('modeRow').hidden = HOST || ELEV_LINK; // the host picks the text field (fagkart:vising); the student link stays the student view
    document.querySelectorAll('#modeSeg button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode === 'elev')));
    $('evBtn').addEventListener('click', () => setEv(!state.ev));
    // "Kart" opens the surface at its top, the temaa as boxes; zooming in opens them (one button for Tema, Kart and Detalj)
    document.querySelectorAll('#levelBtns button').forEach((b) => b.addEventListener('click', () => goLevel(b.dataset.level === 'kart' ? 'tema' : b.dataset.level)));
    for (const [k, label] of TEXT_SIZES) {
      const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(k === state.tekst), 'data-tekst': k }, label);
      b.addEventListener('click', () => setTextSize(k));
      $('tekstSeg').append(b);
    }
    renderTextSize();
    const zoomBy = (k) => {
      cy.stop();
      cy.animate({ zoom: { level: clamp(cy.zoom() * k, cy.minZoom(), cy.maxZoom()), renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } } }, { duration: reduceMotion() ? 0 : 200 });
    };
    $('zIn').addEventListener('click', () => zoomBy(1.3));
    $('zOut').addEventListener('click', () => zoomBy(1 / 1.3));
    $('printBtn').addEventListener('click', async () => {
      if (!preparePoster()) return;
      try { await $('posterImg').decode(); } catch (e) { /* print anyway */ }
      window.print();
    });
    window.addEventListener('beforeprint', () => preparePoster());
    window.addEventListener('afterprint', () => {
      $('poster').classList.remove('ready');
      if (posterTema) { const cid = posterTema; posterTema = null; openTema(cid); }
    });
    cy.on('zoom', scheduleLevels);
    cy.on('viewport', scheduleViewport); // a pan or a zoom, also while the map glides
    cy.on('viewport', scheduleLost);
    $('homeBtn').addEventListener('click', showWhole);
    $('moreBtn').addEventListener('click', () => toggleMore(HOST ? 'val' : 'alle')); // a phone: "Meny" has it all (host mode keeps "Fleire val" and the cog)
    if (!HOST) $('moreBtn').firstChild.textContent = 'Meny';
    $('setBtn').addEventListener('click', () => toggleMore('innstillingar'));
    $('side').addEventListener('keydown', trapSheet);
    // "Les stort" is a dialog over the page: Tab stays inside it
    panel.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || !state.les) return;
      const els = [...panel.querySelectorAll('button, input, select, textarea, summary, a[href], [tabindex="-1"]')].filter((el) => !el.disabled && el.getClientRects().length && !inClosedDetails(el));
      if (!els.length) return;
      const k = els.indexOf(document.activeElement), last = els.length - 1;
      if (e.shiftKey && k <= 0) { e.preventDefault(); els[last].focus(); }
      else if (!e.shiftKey && (k === -1 || k === last)) { e.preventDefault(); els[0].focus(); }
    });
    // the first link of the page: straight to the list of everything (a text way into the map for a keyboard or a screen reader)
    $('skipLink').addEventListener('click', (e) => {
      e.preventDefault();
      setMore(true, docked() ? 'finn' : HOST ? 'val' : 'alle');
      const sec = $('allQ').closest('details');
      if (sec) sec.open = true;
      $('allQ').focus({ preventScroll: true });
    });
    $('moreClose').addEventListener('click', () => { const o = openerOf(); closeMore(); o.focus(); });
    $('backdrop').addEventListener('click', closeMore);
    // a click outside the drop-down closes it (the search box and the map count as outside)
    // the drop-down of host mode closes on a press outside it; the panel beside the map stays
    // (a press on the map that closes it is not also a tap on the map: swallowTap)
    document.addEventListener('pointerdown', (e) => {
      if (!moreOpen() || narrow() || !HOST || e.target.closest('#side, #moreBtn, #setBtn, #layerBtns')) return;
      closeMore();
      if (e.target.closest('#cy')) { swallowTap = true; setTimeout(() => { swallowTap = false; }, 1500); }
    });
    // the "?" in the corner of the map: what the arrows mean, and a line about the level you are at
    $('helpBtn').addEventListener('click', () => setHelp($('helpBox').hidden));
    $('helpClose').addEventListener('click', () => setHelp(false, true));
    if (!HOST) { // "Kopier elevlenkje" in the help box of the teacher: the same code as "Kopier lenkje hit", with its own marks for the tests
      const kb = copyLinkButton('Kopier elevlenkje');
      kb.querySelector('[data-kopier-lenkje]').setAttribute('data-elevlenkje', '');
      kb.querySelector('[data-kopier-lenkje]').removeAttribute('data-kopier-lenkje');
      kb.querySelector('[data-kopi-status]').removeAttribute('data-kopi-status');
      $('helpElevLenkje').append(kb);
    }
    // a tap outside the help box closes it, as for "Fleire val" ("?" itself toggles it)
    document.addEventListener('pointerdown', (e) => { if (!$('helpBox').hidden && !e.target.closest('#helpBox, #helpBtn')) setHelp(false); });
    // "Kva er nytt" in the strip for a newer version (oppdatering.js) reloads the page and leaves this mark: the help box is open on the new page, at the log
    try {
      if (sessionStorage.getItem('fagkart.nytt') === '1') {
        sessionStorage.removeItem('fagkart.nytt'); renderNytt(); setHelp(true);
        $('nyttBox').open = true;
        $('helpBox').scrollTop = Math.max(0, $('nyttBox').offsetTop - 8);
      }
    } catch (e) { /* storage blocked: the box stays closed */ }
    $('focusChipClear').addEventListener('click', clearFocus);
    for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, () => { if (state.les) renderPanel(); });
    $('temaBack').addEventListener('click', () => leaveTema());
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (state.les) { setLes(false); return; } // "Les stort" first: it covers everything
      if (moreOpen() && (!docked() || $('side').contains(document.activeElement))) { const o = openerOf(); closeMore(); o.focus(); return; } // the panel beside the map is no overlay: Escape closes it from inside it only
      if (!$('helpBox').hidden) { setHelp(false, true); return; }
      const SL = LAYERS.get('stiar');
      if (!state.sel && !state.km && SL && SL.hasPath && SL.hasPath()) { SL.clearPath(api); return; } // no card: Escape takes the sti / løype away first
      if (state.tema && !state.sel && !state.km) { leaveTema(); return; } // nothing chosen: Escape goes back to all the temaa
      const back = cardFrom, inCard = panel.contains(document.activeElement) || document.activeElement === document.body;
      cardFrom = null;
      clearFocus();
      if (back && back.isConnected && inCard) back.focus({ preventScroll: true }); // the focus goes back to where the card was opened from
    });

    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const restyle = () => { cy.style(buildStyle()); renderLevels(0, true); renderTemaBar(); if (LINJER) { LINJER.key = ''; update(); } renderSfaerar(); }; // the line map takes the colours of the theme in again
    if (mq.addEventListener) mq.addEventListener('change', restyle);
    // the box sizes depend on the screen width (the narrow layout), so take them in again when the breakpoint is crossed
    const nq = window.matchMedia('(max-width: 1000px)');
    if (nq.addEventListener) nq.addEventListener('change', () => { if (state.tema) { fitTemaView(); return; } refreshAnchors(); renderLevels(0, true); });
    // a phone turned upright (or back) takes the other pair of layouts
    if (PORTRAIT.addEventListener) PORTRAIT.addEventListener('change', () => {
      finishTween();
      const before = LAYOUT;
      pickLayouts();
      if (LAYOUT === before) return;
      rebuild();
      update();
      fitKart();
    });

    let first = true, panelWas = $('app').dataset.panel;
    new ResizeObserver(() => {
      if (!$('cy').clientWidth) return;
      cy.resize();
      const byCard = $('app').dataset.panel !== panelWas; // the card opened or closed (it takes a column or a row of the stage)
      panelWas = $('app').dataset.panel;
      if (first) { first = false; fitKart(); }
      else if (state.tema) {
        if (byCard) { if (state.sel) revealNode(state.sel); } // the view stands still: only the chosen node is brought in beside the card
        else if (Math.abs(cy.zoom() - TV.z) < 0.002) { fitTemaView(); if (state.sel) revealNode(state.sel); } // a new window size, the view was whole: fit it again
      }
      else if (KART.level === 'tema' && Math.abs(cy.zoom() - Z.t) < 0.002) fitKart(); // the stage changed size while the whole map was in view: fit it again
      else if (!tween) keepAnchors(); // the anchors follow the stage, and the view stays where it is
      checkLost();
    }).observe($('cy'));

    if (ROOM.unknown != null) showRoomUnknown(ROOM.unknown);

    started = true;
    update();
    fitKart();
    document.documentElement.dataset.ready = '1';
    if (HOST) startHost();
    else selectFromLink();
  }

  // ---------- Place: history and URL ----------
  // The place is { tema, node, loeype } (node: the chosen node or goal). It is written to the URL as ?tema= ?node= ?loeype= (never marks or other
  // student data) and to history, so Back closes one step at a time: the card, the løype, the tema, and only then leaves the page.
  // An entry's state is { fk: 1, place, prev } where prev is the key of the place before it: a change back to prev is history.back().
  const placeKey = (p) => [p.tema, p.node, p.loeype].map((v) => v || '').join('|');
  const placeNow = () => { const s = LAYERS.get('stiar'); return { tema: state.tema || null, node: state.sel || state.km || null, loeype: s && s.loeype ? s.loeype() : null }; };
  function placeUrl(p) {
    const u = new URL(location.href);
    for (const [k, v] of [['tema', p.tema], ['node', p.node], ['loeype', p.loeype]]) { if (v) u.searchParams.set(k, v); else u.searchParams.delete(k); }
    return u.href;
  }
  function placeFromUrl() {
    const q = new URLSearchParams(location.search), get = (k) => (q.get(k) || '').trim() || null;
    return { tema: get('tema'), node: get('node'), loeype: get('loeype') };
  }
  let curPlace = null, applyingPlace = false, ignorePops = 0, overlayEntry = false, syncLater = false;
  const writeEntry = (push, st, p) => { try { history[push ? 'pushState' : 'replaceState']({ fk: 1, ...st }, '', placeUrl(p)); } catch (e) { /* no history access: the page works without */ } };
  function syncPlace() {
    if (HOST || !started || applyingPlace || !curPlace) return;
    // a step back is on its way (history.back() is asynchronous): a new entry now would land under it, so wait for it (popstate)
    if (ignorePops > 0) { syncLater = true; return; }
    const p = placeNow(), k = placeKey(p), ck = placeKey(curPlace), st = history.state || {};
    if (k === ck) return;
    const prev = st.prev == null ? null : st.prev;
    const wasOverlay = overlayEntry;
    overlayEntry = false;
    curPlace = p;
    if (wasOverlay) { writeEntry(false, { place: p, prev }, p); return; } // the entry of an open "Fleire val" / help box becomes the entry of the new place
    if (st.fk && prev === k) { ignorePops++; history.back(); return; } // back to the place before: that is one step back
    const was = placeKeyOf(ck), sameCard = (was.tema === (p.tema || '') && was.loeype === (p.loeype || ''));
    // another node in the same card, or the card closed: the same entry
    if (sameCard && was.node) { writeEntry(false, { place: p, prev }, p); return; }
    writeEntry(true, { place: p, prev: ck }, p);
  }
  const placeKeyOf = (k) => { const [tema, node, loeype] = k.split('|'); return { tema, node, loeype }; };
  // "Fleire val" and the help box get an entry of their own, so Back closes them before anything else
  function overlayChanged() {
    if (HOST || !started || applyingPlace || !curPlace) return;
    const any = (moreOpen() && !docked()) || !$('helpBox').hidden || !!state.les; // the panel beside the map is a tool, not an overlay: no entry of its own
    if (any && !overlayEntry) { overlayEntry = true; writeEntry(true, { place: curPlace, prev: placeKey(curPlace), overlay: 1 }, curPlace); }
    else if (!any && overlayEntry) { overlayEntry = false; if (history.state && history.state.overlay) { ignorePops++; history.back(); } }
  }
  // Take the map to a place: tema, then løype, then card. boot: the first load (a node with no tema may be a level 2 node: as for the host)
  async function applyPlace(p, boot) {
    applyingPlace = true;
    try {
      const L = LAYERS.get('stiar');
      if (L && L.setLoeype && (L.loeype() || null) !== (p.loeype || null)) L.setLoeype(api, p.loeype);
      if ((state.tema || null) !== (p.tema || null)) {
        if (p.tema) await openTema(p.tema, { sel: p.node });
        else { state.sel = null; state.km = null; await leaveTema(); }
      }
      if (p.node) {
        if (state.sel !== p.node && state.km !== p.node) { if (boot && !p.tema) hostSelect(p.node); else select(p.node, { center: true }); }
      } else if (state.sel || state.km) clearFocus();
      if (L && p.loeype && !p.node && L.firstStep) { const id = L.firstStep(api); if (id) select(id, { center: true }); }
    } finally {
      applyingPlace = false;
      curPlace = placeNow();
      const st = history.state || {};
      writeEntry(false, { place: curPlace, prev: boot ? null : (st.prev == null ? null : st.prev) }, curPlace);
    }
  }
  function initPlace() {
    if (HOST) return;
    curPlace = placeNow();
    writeEntry(false, { place: curPlace, prev: null }, placeFromUrl()); // an empty history.state at the first load; the URL stays until the place is taken in
    window.addEventListener('popstate', (e) => {
      if (ignorePops > 0) { ignorePops--; if (!ignorePops && syncLater) { syncLater = false; syncPlace(); } return; }
      if (overlayEntry || (moreOpen() && !docked()) || !$('helpBox').hidden || state.les) { // the overlays first: Back closes them
        overlayEntry = false;
        if (state.les) setLes(false);
        if (moreOpen() && !docked()) setMore(false);
        if (!$('helpBox').hidden) setHelp(false);
        return;
      }
      const target = e.state && e.state.fk ? e.state.place : placeFromUrl();
      applyPlace(target, false);
    });
  }

  // ?tema=, ?loeype= and ?node=<id> in the link (the page of innspel/ links a comment with ?node=): that place is taken once the page has settled
  // (after the first fit of the map, which would otherwise move it again). A level 2 node opens its tema, as for the host. An unknown or hidden id does nothing.
  // Never in host mode. Afterwards the URL says where the map really is.
  function selectFromLink() {
    initPlace();
    if (HOST) return;
    const p = placeFromUrl();
    const L = LAYERS.get('stiar');
    if (p.tema && !CLUSTERS.includes(p.tema)) p.tema = null;
    if (p.loeype && !(L && L.hasLoeype && L.hasLoeype(api, p.loeype))) p.loeype = null;
    // a level 2 node hidden by "Berre kjernen" from an earlier visit is let in (a comment links it); not when the link itself asks for the core
    const want = p.node && byId.get(p.node);
    if (want && state.kjerne && !visNode(want) && !/[?&]kjerne=/.test(location.search)) setKjerne(false, false);
    if (p.node && !(byId.get(p.node) && visNode(byId.get(p.node)))) p.node = null;
    const go = () => applyPlace(p, true);
    requestAnimationFrame(() => requestAnimationFrame(go));
  }

  // "Kopier lenkje hit": the link to this place with the student view, for the teacher to share. No marks are in it.
  function copyLinkButton(label) {
    const note = h('span', { class: 'note', role: 'status', 'data-kopi-status': '' });
    const btn = h('button', { type: 'button', class: 'btn small', 'data-kopier-lenkje': '' }, label || 'Kopier lenkje hit');
    btn.addEventListener('click', async () => {
      const u = new URL(placeUrl(placeNow()));
      u.searchParams.set('vising', 'elev');
      u.searchParams.delete('namn');
      const text = u.href;
      let ok = false;
      try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {
        const ta = h('input', { type: 'text', readonly: '', value: text, class: 'kopi-felt', 'aria-label': 'Lenkje å kopiere' }); // no clipboard access: a selected field to copy by hand
        btn.after(ta); ta.focus(); ta.select();
        try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      }
      note.textContent = ok ? 'Lenkja er kopiert. Elevane ser ikkje markeringane dine.' : 'Kopier lenkja i feltet.';
    });
    return h('div', { class: 'kopi' }, btn, note);
  }

  // ?rom= with an id the map has no room for: a line over the map until it is closed
  function showRoomUnknown(id) {
    const close = h('button', { type: 'button', class: 'btn small', 'aria-label': 'Lukk meldinga' }, 'Lukk');
    const text = ROOM.offline
      ? `Fekk ikkje kontakt med tenesta for rom, så rommet «${id}» kunne ikkje opnast. Kartet er opna utan rom. Prøv att seinare.`
      : `Fann ikkje rommet «${id}» for dette kartet. Kartet er opna utan rom.`;
    const el = h('div', { class: 'romhint', id: 'romHint', role: 'status' }, text, close);
    close.addEventListener('click', () => el.remove());
    $('stage').append(el);
  }

  // ---------- Host mode (Faglogg) ----------
  // In: fagkart:overlegg (to the layer "faglogg"), fagkart:vel, fagkart:vising. Out: fagkart:klar once, fagkart:valt at every change of the chosen node.
  // Only the parent window is believed. Nothing that comes in is stored, and nothing but map ids goes out (so the target origin is "*").
  let sentSel = null;
  const toParent = (msg) => { if (window.parent === window) return; try { window.parent.postMessage(msg, '*'); } catch (e) { /* no parent to tell */ } };
  function hostNotify() {
    if (state.sel === sentSel) return;
    sentSel = state.sel;
    toParent({ type: 'fagkart:valt', node: sentSel });
  }
  // The node is asked for by the host: a level 2 node needs its tema open to show, a level 1 node is just chosen
  function hostSelect(id) {
    const node = byId.get(id);
    if (!node || !visNode(node)) return;
    const p = LAYOUT.nodes[id], cid = groupOf(node);
    if (!isKm(node) && p && p.l === 2 && state.tema !== cid && canTema(cid)) openTema(cid, { sel: id }); else select(id, { center: true });
  }
  // Line work on or off (state.strek): the whole style is built again, the levels and the tema bar take the new colours in
  function setStrek(on) {
    on = !!on;
    if (state.strek === on) return;
    state.strek = on;
    if (!cy) return;
    cy.style(buildStyle());
    renderLevels(0, true);
    renderTemaBar();
  }
  function startHost() {
    window.addEventListener('message', (e) => {
      if (window.parent === window || e.source !== window.parent) return;
      const m = e.data;
      if (!m || typeof m !== 'object') return;
      if (m.type === 'fagkart:overlegg') {
        const l = LAYERS.get('faglogg');
        // with an overlay the map is line work, so its colours are the only ones; without one it is the plain map again
        if (l && l.setOverlay && l.setOverlay(m.overlegg)) setStrek(m.overlegg != null);
      } else if (m.type === 'fagkart:vel') {
        if (!cy) return;
        if (typeof m.node === 'string') hostSelect(m.node); else if (m.node === null) clearFocus();
      } else if (m.type === 'fagkart:vising') {
        if (m.vising === 'laerar' || m.vising === 'elev') { state.elev = m.vising === 'elev'; if (cy) update(); }
      }
    });
    toParent({ type: 'fagkart:klar', kart: KODE, kartversjon: String(data.versjon || '?') });
  }

  // Start once the layer scripts after this one have run (DOMContentLoaded) and the fonts are loaded
  function start() {
    const fontLoads = ['600 14px "Inter"', '400 14px "Inter"', '700 14px "Figtree"', '700 14px "IBM Plex Mono"', '500 12px "IBM Plex Mono"']
      .map((f) => (document.fonts ? document.fonts.load(f) : Promise.resolve()));
    const fonts = Promise.race([Promise.all(fontLoads), new Promise((r) => setTimeout(r, 1500))]).catch(() => {});
    // the list of rooms (only when a room is asked for) is fetched while the fonts load; it never holds the page back for more than its timeout
    Promise.all([fonts, loadRoom().catch(() => {})]).then(() => { state.rom = ROOM.room; init(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
