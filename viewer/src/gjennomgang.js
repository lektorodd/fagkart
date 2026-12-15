// The walk-through: the first time a student opens a map in the student view (or a teacher in the teacher view, with steps of its own), a few areas of the screen are lit up one at a time,
// each with a short text. Skippable, and started again from the help box ("Vis gjennomgangen").
// A plain script (no modules, no libraries): it only uses what app.js exposes (window.__fk.state) and the ids in template.html.
(function () {
  'use strict';
  const KEYS = { elev: 'fagkart.gjennomgang', laerar: 'fagkart.gjennomgang.laerar' }; // per page, not per map; the value "ferdig" means done or skipped
  // Students who did (or skipped) the walk-through before the line map came, get only the steps marked `nytt`, once
  const KEY_NYTT = 'fagkart.gjennomgang.linjer';
  const $ = (id) => document.getElementById(id);
  const STEPS_ELEV = [
    { id: '#levelBtns', nytt: true, text: 'Kartet kan visast som linjer, eitt tema per line, eller som eit kart du zoomar i. Trykk på eit tema for å sjå berre det.' },
    { id: '#kjSeg', text: '«Berre kjernen» skjuler ekstrastoffet, så det som må kunnast står att. «Alt» tek det fram att.' },
    { id: '#linjer', nytt: true, text: 'Kvar stasjon er eit omgrep eller ein metode, i den rekkjefølgja dei byggjer på kvarandre. Trykk på ein for å få forklaring og sjå kva han byggjer på.' },
    { id: '#cy', text: 'Trykk på eit omgrep eller ein metode for å få forklaring og sjå kva det byggjer på.' },
    { id: '#evBtn', text: 'Slå på for å markere kva du kan. Kartet blir farga etter markeringane dine. Dei ligg berre i denne nettlesaren, så lagre ei kopi no og då.' },
    { id: '#rail', text: 'Her finn du markeringane dine, neste steg, løyper og «Finn» (kompetansemåla, filter og lista). «Lagre kopi (fil)» ligg under Vising.' },
    { id: '#moreBtn', text: 'I «Meny» finn du neste steg, løyper og kompetansemåla. «Lagre kopi (fil)» ligg under Vising.' },
    { id: '#q', text: 'Skriv eit ord her for å finne eit omgrep eller ein metode.' },
  ];
  const STEPS_LAERAR = [
    { id: '#linjer', text: 'Kvar line er eit tema, og stasjonane er omgrepa og metodane i den rekkjefølgja dei byggjer på kvarandre. Trykk på ein stasjon for å lese om han. «Kart» øvst til høgre gir zoomkartet.' },
    { id: '#cy', text: 'Trykk på eit tema eller eit omgrep for å lese om det. Du kan òg søke etter eit ord i søkefeltet øvst.' },
    { id: '#kjSeg', text: '«Berre kjernen» skjuler ekstrastoffet overalt, så det som må kunnast står att. Fint når de skal snakke om kva som er essensen i faget.' },
    { id: '#moreBtn', text: '«Meny» har «Marker undervisning», løyper, kompetansemåla og Vising. Markeringane ligg i denne nettlesaren.' },
    { id: '#rail [data-rail-for="markering"]', text: '«Markering» markerer kva du har planlagt, undervist og vurdert. Løyper og «Finn» (mål, filter og liste) ligg i same stolpe. Markeringane ligg i denne nettlesaren.' },
    { id: '#rail [data-rail-for="innstillingar"]', text: 'Under «Vising» viser «Vis kartet for: Elev» det elevane ser. Lenkja til elevane får du med «Kopier elevlenkje» under «?».' },
    { id: '#helpBtn', text: 'Hjelp finn du alltid her: kort om markering, «Kopier elevlenkje» og denne gjennomgangen.' },
  ];

  const isHost = () => { try { const q = new URLSearchParams(location.search).get('vising'); return q != null && q.trim().toLowerCase() === 'faglogg'; } catch (e) { return false; } };
  // which walk-through this visit gets: 'elev', 'laerar' or null (host mode)
  const viewOf = () => (isHost() || !(window.__fk && window.__fk.state) ? null : window.__fk.state.elev ? 'elev' : 'laerar');
  const doneThisSession = {}; // by key; storage blocked: still do not nag again in this visit
  function keyDone(k) {
    if (doneThisSession[k]) return true;
    try { if (localStorage.getItem(k) === 'ferdig') return true; } catch (e) { /* storage blocked */ }
    try { if (sessionStorage.getItem(k) === 'ferdig') return true; } catch (e) { /* storage blocked */ }
    return false;
  }
  function markKey(k) {
    doneThisSession[k] = true;
    try { localStorage.setItem(k, 'ferdig'); } catch (e) { try { sessionStorage.setItem(k, 'ferdig'); } catch (e2) { /* nothing to do: the flag above holds for this visit */ } }
  }
  // 'heil' (the whole walk-through), 'nytt' (only what is new since the last one) or null (nothing to show)
  function due(v) {
    if (!keyDone(KEYS[v])) return 'heil';
    if (v === 'elev' && !keyDone(KEY_NYTT) && visibleTarget('#linjer')) return 'nytt';
    return null;
  }
  const isDone = (v) => !due(v);
  function markDone(v) { markKey(KEYS[v]); if (v === 'elev') markKey(KEY_NYTT); }
  // An element that is hidden (the attribute, or display:none somewhere above) has no box
  function visibleTarget(sel) {
    const el = document.querySelector(sel);
    if (!el || el.hidden || getComputedStyle(el).visibility === 'hidden') return null; // the map behind the line map is hidden this way
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? el : null;
  }

  let ui = null; // { root, steps, i, back, spot, bubble } while the walk-through is open

  // onlyNew: the steps marked `nytt` alone (a student who saw the walk-through before the line map came)
  function start(onlyNew) {
    const view = viewOf();
    if (ui || !view) return;
    const steps = (view === 'elev' ? STEPS_ELEV : STEPS_LAERAR).filter((s) => (onlyNew !== true || s.nytt) && visibleTarget(s.id));
    if (!steps.length) return;
    const back = document.activeElement;
    const root = document.createElement('div');
    root.className = 'fktour';
    root.innerHTML = '<div class="fktour-block"></div><div class="fktour-spot"></div>'
      + '<div class="fktour-bubble" role="dialog" aria-modal="true" aria-label="Gjennomgang" aria-describedby="fktourText">'
      + '<p class="fktour-text" id="fktourText"></p>'
      + '<div class="fktour-foot"><span class="fktour-count" id="fktourCount"></span>'
      + '<span class="fktour-btns"><button type="button" class="btn" data-t="skip">Hopp over</button><button type="button" class="btn" data-t="prev">Førre</button><button type="button" class="btn primary" data-t="next">Neste</button></span></div>'
      + '</div>';
    document.body.append(root);
    ui = { root, view, steps, i: 0, back, spot: root.querySelector('.fktour-spot'), bubble: root.querySelector('.fktour-bubble') };
    root.addEventListener('click', (e) => {
      const t = e.target.closest('[data-t]');
      if (!t) return;
      if (t.dataset.t === 'skip') finish();
      else if (t.dataset.t === 'prev') go(ui.i - 1);
      else go(ui.i + 1);
    });
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', place);
    go(0);
  }

  function go(i) {
    if (!ui || i < 0) return;
    if (i >= ui.steps.length) { finish(); return; }
    ui.i = i;
    const last = i === ui.steps.length - 1;
    ui.root.querySelector('#fktourText').textContent = ui.steps[i].text;
    ui.root.querySelector('#fktourCount').textContent = `${i + 1} av ${ui.steps.length}`;
    ui.root.querySelector('[data-t="prev"]').hidden = i === 0;
    const next = ui.root.querySelector('[data-t="next"]');
    next.textContent = last ? 'Ferdig' : 'Neste';
    ui.root.querySelector('[data-t="skip"]').hidden = last;
    place();
    next.focus({ preventScroll: true });
  }

  // The spot goes around the element; the bubble goes below, above, right or left of it, whichever fits first without covering it.
  // A big element (the map) cannot be left uncovered: then the bubble sits at the bottom of it.
  function place() {
    if (!ui) return;
    const el = visibleTarget(ui.steps[ui.i].id);
    if (!el) { go(ui.i + 1); return; }
    const pad = 4, gap = 12, m = 8;
    const vw = document.documentElement.clientWidth, vh = window.innerHeight;
    const r = el.getBoundingClientRect();
    const box = { l: Math.max(0, r.left - pad), t: Math.max(0, r.top - pad), r: Math.min(vw, r.right + pad), b: Math.min(vh, r.bottom + pad) };
    Object.assign(ui.spot.style, { left: box.l + 'px', top: box.t + 'px', width: box.r - box.l + 'px', height: box.b - box.t + 'px' });
    const b = ui.bubble;
    b.style.maxWidth = Math.min(340, vw - 2 * m) + 'px';
    b.style.left = '0px'; b.style.top = '0px';
    const bw = b.offsetWidth, bh = b.offsetHeight;
    const clampX = (x) => Math.max(m, Math.min(x, vw - bw - m));
    const clampY = (y) => Math.max(m, Math.min(y, vh - bh - m));
    const cy = clampY((box.t + box.b) / 2 - bh / 2);
    const tries = [
      [clampX(box.l), box.b + gap, box.b + gap + bh <= vh - m], // below
      [clampX(box.l), box.t - gap - bh, box.t - gap - bh >= m], // above
      [box.r + gap, cy, box.r + gap + bw <= vw - m], // right
      [box.l - gap - bw, cy, box.l - gap - bw >= m], // left
    ];
    const hit = tries.find((t) => t[2]);
    const pos = hit ? [hit[0], hit[1]] : [clampX((box.l + box.r) / 2 - bw / 2), vh - bh - m];
    b.style.left = pos[0] + 'px';
    b.style.top = pos[1] + 'px';
  }

  function onKey(e) {
    if (!ui) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); finish(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopImmediatePropagation(); go(ui.i + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopImmediatePropagation(); go(ui.i - 1); }
    else if (e.key === 'Tab') { // keep the focus on the buttons of the bubble
      const bs = [...ui.bubble.querySelectorAll('button:not([hidden])')];
      const k = bs.indexOf(document.activeElement);
      e.preventDefault();
      bs[(k + (e.shiftKey ? bs.length - 1 : 1)) % bs.length].focus();
    }
  }

  function finish() {
    if (!ui) return;
    const { root, back, view } = ui;
    ui = null;
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', place);
    root.remove();
    markDone(view);
    const to = back && back !== document.body && document.contains(back) ? back : $('helpBtn');
    if (to) to.focus({ preventScroll: true });
  }

  function init() {
    // The button in the help box: only for students (the help box is the same page in the teacher view)
    const btn = $('tourBtn');
    if (btn) {
      btn.hidden = !viewOf();
      btn.addEventListener('click', () => { $('helpBox').hidden = true; $('helpBtn').setAttribute('aria-expanded', 'false'); start(false); });
      $('helpBtn').addEventListener('click', () => { btn.hidden = !viewOf(); });
    }
    window.__tour = { start, finish, get open() { return !!ui; } };
    // A page that opens at a shared place (?node= or ?loeype=) has its card open: the walk-through waits until the card is closed
    const shared = /[?&](node|loeype)=/.test(location.search);
    const begin = () => { const v = viewOf(), d = v && due(v); if (!d) return; if (shared && $('app').dataset.panel === 'open') { setTimeout(begin, 600); return; } start(d === 'nytt'); };
    if (viewOf() && !isDone(viewOf())) setTimeout(begin, 350);
  }

  if (document.documentElement.dataset.ready === '1') init();
  else {
    const mo = new MutationObserver(() => { if (document.documentElement.dataset.ready === '1') { mo.disconnect(); init(); } });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ready'] });
  }
})();
