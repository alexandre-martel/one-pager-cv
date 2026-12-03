/* ── Cursor swarm ──────────────────────────────────────────────────────────
 * The page is assembled by a flock of drones shaped like mouse cursors.
 * Every element tagged [data-b] starts hidden. A free drone flies to one of
 * its corners, drags a selection rectangle across it like a rubber-band
 * select, and on release the element appears. Nested elements wait for their
 * parent frame. Drones pick their next job at random among the nearest open
 * ones, so the page is never built twice in the same order. With nothing left
 * to build, the swarm flocks (boids) around the mouse.
 *
 * data-b kinds:  (empty) frame  - selection covers the element's box
 *                "text"         - same, used for bare text blocks
 *                "rule"         - selection is dragged along the top edge
 *
 * Also here: theme and language toggles (French lives in data-fr attributes),
 * the "AM" monogram the swarm spells on arrival, and skill tags (data-k) that
 * send drones to select every related entry.
 */
(() => {
  'use strict';

  const root = document.documentElement;
  let ink = '#f2f2f2';
  let paper = '#0b0b0b';
  let hooks = null; // set by the swarm once it runs

  function readColors() {
    const cs = getComputedStyle(root);
    ink = cs.getPropertyValue('--ink').trim() || ink;
    paper = cs.getPropertyValue('--paper').trim() || paper;
  }

  /* ── Theme (dark unless the visitor picked light) ─────────────────────── */
  const themeBtn = document.getElementById('theme');
  themeBtn.addEventListener('click', () => {
    root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
    try { localStorage.setItem('theme', root.dataset.theme); } catch (e) { /* storage blocked */ }
    readColors();
    labelButtons();
  });

  /* ── Language (English in the HTML, French in data-fr) ────────────────── */
  const STR = {
    en: {
      theme: ['Switch to light mode', 'Switch to dark mode'],
      lang: 'Passer en français',
      credit: n => `Assembled by ${n} cursors, in a different order on every visit.`,
      count: n => (n === 1 ? '1 entry' : `${n} entries`),
    },
    fr: {
      theme: ['Passer en mode clair', 'Passer en mode sombre'],
      lang: 'Switch to English',
      credit: n => `Assemblée par ${n} curseurs, dans un ordre différent à chaque visite.`,
      count: n => (n === 1 ? '1 entrée' : `${n} entrées`),
      desc: 'Alexandre Martel étudie la data science à l’École Polytechnique et travaille sur l’inférence des LLM et l’apprentissage par renforcement.',
    },
  };
  const TOPICS = {
    inference: ['LLM inference', 'Inférence LLM'],
    gpu: ['GPU and performance', 'GPU et performance'],
    rl: ['Reinforcement learning', 'Apprentissage par renforcement'],
    agents: ['AI agents', 'Agents IA'],
    cloud: ['Cloud platforms', 'Plateformes cloud'],
    finetuning: ['Fine-tuning', 'Fine-tuning'],
    cv: ['Computer vision', 'Vision par ordinateur'],
    nlp: ['NLP', 'NLP'],
    dl: ['Deep learning', 'Deep learning'],
    math: ['Mathematics', 'Mathématiques'],
    web3: ['Web3', 'Web3'],
    robotics: ['Robotics and simulation', 'Robotique et simulation'],
  };

  const langBtn = document.getElementById('lang');
  const metaDesc = document.querySelector('meta[name="description"]');
  STR.en.desc = metaDesc.content;
  // Keep the English original in data-en too: "Ask my CV" indexes both languages.
  const texts = [...document.querySelectorAll('[data-fr]')].map(el => {
    el.dataset.en = el.textContent;
    return { el, en: el.textContent, fr: el.dataset.fr };
  });
  const placeholders = [...document.querySelectorAll('[data-fr-placeholder]')].map(el => ({ el, en: el.placeholder, fr: el.dataset.frPlaceholder }));
  let lang = root.lang === 'fr' ? 'fr' : 'en';
  let droneCount = 0;

  function labelButtons() {
    themeBtn.setAttribute('aria-label', STR[lang].theme[root.dataset.theme === 'light' ? 1 : 0]);
    langBtn.setAttribute('aria-label', STR[lang].lang);
  }

  function applyLang() {
    root.lang = lang;
    for (const t of texts) t.el.textContent = t[lang];
    for (const p of placeholders) p.el.placeholder = p[lang];
    metaDesc.content = STR[lang].desc;
    labelButtons();
    if (droneCount) document.getElementById('credit').textContent = STR[lang].credit(droneCount);
  }

  langBtn.addEventListener('click', () => {
    lang = lang === 'fr' ? 'en' : 'fr';
    try { localStorage.setItem('lang', lang); } catch (e) { /* storage blocked */ }
    closePanel();
    applyLang();
    if (hooks) hooks.relayout(texts.filter(t => t.en !== t.fr).map(t => t.el));
    document.dispatchEvent(new CustomEvent('langchange'));
  });
  applyLang();

  /* ── Mobile menu ──────────────────────────────────────────────────────── */
  const menuBtn = document.getElementById('menu');
  const nav = document.getElementById('nav');
  function setMenu(open) {
    nav.classList.toggle('open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
  }
  menuBtn.addEventListener('click', () => setMenu(!nav.classList.contains('open')));
  nav.addEventListener('click', e => { if (e.target.closest('a')) setMenu(false); });

  /* ── Skill tags: hover (or tap) to see where a topic shows up ─────────── */
  const panel = document.getElementById('used');
  const entries = [...document.querySelectorAll('[id][data-k]')];
  const tagOf = t => (t instanceof Element ? t.closest('.tags li[data-k]') : null);
  let openTag = null, pinned = false, openTimer = 0, closeTimer = 0;

  for (const tag of document.querySelectorAll('.tags li[data-k]')) {
    tag.tabIndex = 0;
    tag.setAttribute('role', 'button');
  }

  function entryInfo(el) {
    const title = el.querySelector('h3, strong');
    const dateEl = el.querySelector('.when span, .td-when, .pub-status, .card-top');
    let date = dateEl ? dateEl.textContent.trim() : '';
    const years = date.match(/\d{4}(\s*–\s*\d{4})?$/);
    if (date.length > 14 && years) date = years[0]; // "Kaggle competition, 2025" -> "2025"
    return [title ? title.textContent : '', date];
  }

  function openPanel(tag, pin) {
    clearTimeout(closeTimer);
    clearTimeout(openTimer);
    if (openTag === tag) { pinned = pinned || pin; return; }
    closePanel();
    openTag = tag;
    pinned = pin;
    tag.classList.add('is-on');

    const k = tag.dataset.k;
    const home = tag.closest('[id][data-k]');
    const list = entries.filter(e => e !== home && e.dataset.k.split(' ').includes(k));
    const twins = [...document.querySelectorAll(`.tags li[data-k="${k}"]`)].filter(t => t !== tag);
    const related = [...list, ...twins];
    if (!list.length) { if (hooks) hooks.highlight(related); return; }

    panel.textContent = '';
    const head = document.createElement('p');
    head.className = 'used-head';
    head.append(span(TOPICS[k] ? TOPICS[k][lang === 'fr' ? 1 : 0] : k), span(STR[lang].count(list.length)));
    panel.append(head);
    for (const e of list) {
      const [title, date] = entryInfo(e);
      const a = document.createElement('a');
      a.href = '#' + e.id;
      a.append(span(title), span(date));
      panel.append(a);
    }
    panel.hidden = false;
    placePanel(tag);
    if (!hooks) { panel.classList.add('built'); return; }
    hooks.showPanel(panel);
    // Don't draw selections over the panel for whatever it covers.
    const p = panel.getBoundingClientRect();
    hooks.highlight(related.filter(el => {
      const r = el.getBoundingClientRect();
      return r.bottom < p.top || r.top > p.bottom || r.right < p.left || r.left > p.right;
    }));
  }

  function closePanel() {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    if (!openTag) return;
    openTag.classList.remove('is-on');
    openTag = null;
    pinned = false;
    if (hooks) { hooks.release(); hooks.hidePanel(); }
    panel.hidden = true;
    panel.classList.remove('built');
  }

  function placePanel(tag) {
    const r = tag.getBoundingClientRect();
    const w = panel.offsetWidth, h = panel.offsetHeight, gut = 16;
    const x = Math.max(gut, Math.min(r.left, root.clientWidth - w - gut));
    // 4px gap: less than the space between two rows of tags, so the way down never crosses another tag
    const below = r.bottom + 4 + h < innerHeight - gut || r.top - 4 - h < gut;
    panel.style.left = `${x + scrollX}px`;
    panel.style.top = `${(below ? r.bottom + 4 : r.top - 4 - h) + scrollY}px`;
  }

  function span(text) {
    const s = document.createElement('span');
    s.textContent = text;
    return s;
  }

  const canHover = matchMedia('(hover: hover)').matches;
  document.addEventListener('mouseover', e => {
    if (!canHover) return;
    const tag = tagOf(e.target);
    if (tag) {
      clearTimeout(closeTimer);
      clearTimeout(openTimer);
      // switching away from an open panel waits a little longer: the mouse may just be passing by
      if (tag !== openTag) openTimer = setTimeout(() => openPanel(tag, false), openTag ? 240 : 90);
    } else if (panel.contains(e.target)) {
      clearTimeout(closeTimer);
    }
  });
  document.addEventListener('mouseout', e => {
    if (!canHover || !(tagOf(e.target) || panel.contains(e.target))) return;
    const to = e.relatedTarget;
    if (to && (tagOf(to) === tagOf(e.target) || panel.contains(to))) return;
    clearTimeout(openTimer);
    if (!pinned) closeTimer = setTimeout(closePanel, 260);
  });
  document.addEventListener('click', e => {
    const tag = tagOf(e.target);
    if (tag) {
      if (openTag === tag && pinned) closePanel();
      else openPanel(tag, true);
      return;
    }
    const link = e.target instanceof Element ? e.target.closest('.used a, a.jump') : null;
    if (link) {
      const el = document.getElementById(link.hash.slice(1));
      closePanel();
      if (el && hooks) hooks.highlight([el], 3200, true);
      return;
    }
    if (openTag && !panel.contains(e.target)) closePanel();
    if (nav.classList.contains('open') && !e.target.closest('.top')) setMenu(false);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { closePanel(); setMenu(false); }
    const tag = tagOf(e.target);
    if (tag && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      if (openTag === tag) closePanel();
      else openPanel(tag, true);
    }
  });
  addEventListener('resize', closePanel);

  /* ── Swarm ────────────────────────────────────────────────────────────── */
  const targets = [...document.querySelectorAll('[data-b]')];
  const canvas = document.getElementById('swarm');
  const ctx = canvas.getContext && canvas.getContext('2d');
  if (!ctx || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    targets.forEach(el => el.classList.add('built'));
    canvas.remove();
    window.__swarm = true;
    return;
  }
  // The <head> failsafe already revealed the page (slow load): keep the flock, skip the build.
  const prebuilt = !root.classList.contains('js');
  root.classList.add('js');
  readColors();

  /* Jobs: one per [data-b] element, in page coordinates */
  const jobs = targets.map(el => ({
    el,
    kind: el.dataset.b || 'frame',
    parent: null,
    x: 0, y: 0, w: 0, h: 0,
    built: false,
    claimed: false,
    seen: 0,
  }));
  const jobOf = new Map(jobs.map(j => [j.el, j]));
  for (const j of jobs) {
    const p = j.el.parentElement.closest('[data-b]');
    j.parent = p ? jobOf.get(p) : null;
  }

  const flashes = [];
  const clicks = [];

  function build(j, flash = true) {
    j.built = j.claimed = true;
    j.el.classList.add('built');
    if (flash) flashes.push({ r: j, t0: performance.now() });
  }
  if (prebuilt) jobs.forEach(j => build(j, false));

  let W = 0, H = 0, dpr = 1;

  function measure() {
    const sx = scrollX, sy = scrollY;
    for (const j of jobs) {
      const r = j.el.getBoundingClientRect();
      j.x = r.left + sx;
      j.y = r.top + sy;
      j.w = r.width;
      j.h = j.kind === 'rule' ? 0 : r.height;
      if (!r.width && !r.height && !j.built) build(j, false); // display: none
    }
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    measure();
  }

  /* Drones */
  // Classic arrow cursor, hotspot (tip) at the origin.
  const ARROW = new Path2D('M0 0L0 15.6L3.9 11.9L6.5 18L8.8 17L6.2 11.1L11.2 11.1Z');
  const TIP = 1.94; // rotation that makes the tip point along +x
  const rand = (a, b) => a + Math.random() * (b - a);
  const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  resize();
  const drones = [];
  const count = Math.round(Math.min(84, Math.max(36, (W * H) / 15000)));
  for (let i = 0; i < count; i++) {
    // fly in from a random screen edge
    const side = Math.floor(Math.random() * 4);
    const x = side === 0 ? -20 : side === 1 ? W + 20 : rand(0, W);
    const y = side === 2 ? -20 : side === 3 ? H + 20 : rand(0, H);
    drones.push({
      x: x + scrollX,
      y: y + scrollY,
      vx: rand(-1, 1),
      vy: rand(-1, 1),
      rot: rand(-Math.PI, Math.PI),
      size: rand(0.72, 1.02),
      orbit: rand(30, 150),            // preferred distance to the mouse
      spin: Math.random() < 0.75 ? 1 : -1,
      cruise: rand(9, 14),             // flight speed when heading to a job
      phase: rand(0, Math.PI * 2),
      state: 'flock',                  // form | flock | park | go | drag | hold
      job: null,
      tx: 0, ty: 0,                    // formation slot during the intro
      slot: 0, docked: false,          // parking spot below the screen
      fx: false, fy: false,            // which corner the drag starts from
      t: 0, dur: 0, wob: 0, press: 0,
    });
  }
  droneCount = count;
  document.getElementById('credit').textContent = STR[lang].credit(count);

  const startX = d => (d.fx ? d.job.x + d.job.w : d.job.x);
  const startY = d => (d.fy ? d.job.y + d.job.h : d.job.y);
  const endX = d => (d.fx ? d.job.x : d.job.x + d.job.w);
  const endY = d => (d.fy ? d.job.y : d.job.y + d.job.h);

  function turn(d, target, dt) {
    const diff = Math.atan2(Math.sin(target - d.rot), Math.cos(target - d.rot));
    d.rot += diff * Math.min(1, 0.18 * dt);
  }

  /* Intro: the swarm flies in and spells "AM", then breaks up to build */
  const MONOGRAM = [ // strokes in a 1.9 × 1 box
    [0, 1, 0.4, 0], [0.4, 0, 0.8, 1], [0.16, 0.62, 0.64, 0.62],
    [1.05, 1, 1.05, 0], [1.05, 0, 1.475, 0.6], [1.475, 0.6, 1.9, 0], [1.9, 0, 1.9, 1],
  ];
  let introEnd = 0;

  function startIntro(now) {
    const h = Math.min((W * (W < 700 ? 0.8 : 0.5)) / 1.9, H * 0.42);
    const ox = W / 2 - 0.95 * h - 5 + scrollX, oy = H / 2 - 0.5 * h - 9 + scrollY;
    const lens = MONOGRAM.map(([x0, y0, x1, y1]) => Math.hypot(x1 - x0, y1 - y0));
    const total = lens.reduce((a, b) => a + b, 0);
    const slots = [];
    for (let i = 0; i < count; i++) {
      let s = ((i + 0.5) / count) * total, k = 0;
      while (k < lens.length - 1 && s > lens[k]) { s -= lens[k]; k++; }
      const [x0, y0, x1, y1] = MONOGRAM[k], f = s / lens[k];
      slots.push([ox + (x0 + (x1 - x0) * f) * h, oy + (y0 + (y1 - y0) * f) * h]);
    }
    for (let i = slots.length - 1; i > 0; i--) { // shuffle: every drone gets a random slot
      const k = Math.floor(Math.random() * (i + 1));
      [slots[i], slots[k]] = [slots[k], slots[i]];
    }
    drones.forEach((d, i) => { d.state = 'form'; [d.tx, d.ty] = slots[i]; });
    introEnd = now + 1300;
  }

  function endIntro() {
    if (!introEnd) return;
    introEnd = 0;
    const cx = scrollX + W / 2, cy = scrollY + H / 2;
    for (const d of drones) {
      if (d.state !== 'form') continue;
      d.state = 'flock';
      const dx = d.x - cx, dy = d.y - cy, l = Math.hypot(dx, dy) || 1, k = rand(2, 6);
      d.vx = (dx / l) * k;
      d.vy = (dy / l) * k;
    }
  }
  for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown']) {
    addEventListener(type, endIntro, { passive: true });
  }

  /* Pointer */
  let px = 0, py = 0, hasPointer = false;
  addEventListener('pointermove', e => { px = e.clientX; py = e.clientY; hasPointer = true; }, { passive: true });
  addEventListener('pointerdown', e => {
    px = e.clientX; py = e.clientY; hasPointer = true;
    if (e.pointerType === 'mouse') scatter(px + scrollX, py + scrollY);
  }, { passive: true });
  // the mouse really left the window (relatedTarget is null only then)
  document.addEventListener('mouseout', e => { if (!e.relatedTarget) hasPointer = false; });

  function scatter(x, y) {
    for (const d of drones) {
      if (d.state !== 'flock') continue;
      const dx = d.x - x, dy = d.y - y, dist = Math.hypot(dx, dy) || 1;
      if (dist > 220) continue;
      const k = (1 - dist / 220) * 9;
      d.vx += (dx / dist) * k;
      d.vy += (dy / dist) * k;
    }
  }

  // Keyboard users must never land on something invisible.
  document.addEventListener('focusin', e => {
    for (let el = e.target.closest('[data-b]'); el; el = el.parentElement.closest('[data-b]')) {
      const j = jobOf.get(el);
      if (j && !j.built) build(j);
    }
  });

  /* Dispatch: idle drones volunteer for open jobs in view */
  function dispatch(now, dt, sx, sy) {
    const top = sy - H * 0.05, bottom = sy + H * 0.92;
    const open = [];
    for (const j of jobs) {
      if (j.built || j.claimed || (j.parent && !j.parent.built)) continue;
      if (j.y + j.h < top || j.y > bottom) { j.seen = 0; continue; }
      if (!j.seen) j.seen = now;
      else if (now - j.seen > 6000) { build(j); continue; } // nobody came: build it anyway
      open.push(j);
    }
    if (!open.length) return;

    const p = 1 - Math.pow(0.78, dt);
    for (const d of drones) {
      if ((d.state !== 'flock' && d.state !== 'park') || Math.random() > p) continue;
      let best = 0, bestScore = Infinity;
      for (let i = 0; i < open.length; i++) {
        const j = open[i];
        const score = Math.hypot(j.x + j.w / 2 - d.x, j.y + j.h / 2 - d.y)
          + (j.y - sy) * 0.5        // loosely top-to-bottom...
          + Math.random() * 420;    // ...but never the same order twice
        if (score < bestScore) { bestScore = score; best = i; }
      }
      claim(d, open[best], sx, sy);
      open.splice(best, 1);
      if (!open.length) return;
    }
  }

  function claim(d, j, sx, sy) {
    j.claimed = true;
    d.job = j;
    d.state = 'go';
    // Drag from a random corner to the opposite one; text is mostly selected top-left first.
    d.fx = j.kind === 'text' ? Math.random() < 0.2 : Math.random() < 0.5;
    d.fy = j.kind === 'text' ? d.fx : Math.random() < 0.5;
    d.dur = (8 + Math.hypot(j.w, j.h) / 34) * rand(0.8, 1.2);
    d.wob = j.kind === 'rule' ? 0 : rand(-1, 1);
    // An off-screen drone swoops in from the screen edge closest to its job.
    if (d.y < sy - 60 || d.y > sy + H + 60 || d.x < sx - 60 || d.x > sx + W + 60) {
      const cx = j.x + j.w / 2 - sx, cy = j.y + j.h / 2 - sy;
      const gaps = [cy, H - cy, cx, W - cx]; // top, bottom, left, right
      const e = gaps.indexOf(Math.min(...gaps));
      d.x = sx + (e === 2 ? -24 : e === 3 ? W + 24 : cx + rand(-200, 200));
      d.y = sy + (e === 0 ? -24 : e === 1 ? H + 24 : cy + rand(-150, 150));
    }
  }

  // Send the nearest idle drone to a job right away.
  function summon(j) {
    let best = null, bestQ = Infinity;
    for (const d of drones) {
      if (d.state !== 'flock' && d.state !== 'park') continue;
      const q = (d.x - j.x) ** 2 + (d.y - j.y) ** 2;
      if (q < bestQ) { bestQ = q; best = d; }
    }
    if (best) claim(best, j, scrollX, scrollY);
  }

  /* Highlights: drones select related entries and hold the selection */
  const PAD = 5;

  function track(j) {
    const r = j.el.getBoundingClientRect();
    j.x = r.left + scrollX - PAD;
    j.y = r.top + scrollY - PAD;
    j.w = r.width + 2 * PAD;
    j.h = r.height + 2 * PAD;
  }

  function highlight(els, ms, force) {
    const now = performance.now(), sy = scrollY;
    for (const el of els) {
      const j = { el, kind: 'frame', hl: true, until: ms ? now + ms : Infinity, x: 0, y: 0, w: 0, h: 0 };
      track(j);
      if (j.w <= 2 * PAD) continue;
      if (!force && (j.y + j.h < sy || j.y > sy + H)) continue;
      summon(j);
    }
  }

  function release(d, now) {
    if (d.state === 'drag' || d.state === 'hold') {
      const x0 = startX(d), y0 = startY(d);
      flashes.push({
        r: { x: Math.min(x0, d.x), y: Math.min(y0, d.y), w: Math.abs(d.x - x0), h: Math.abs(d.y - y0) },
        t0: now,
        dash: true,
      });
    }
    d.job = null;
    d.state = 'flock';
  }

  let panelJob = null;

  hooks = {
    highlight,
    release() {
      const now = performance.now();
      for (const d of drones) if (d.job && d.job.hl && d.job.until === Infinity) release(d, now);
    },
    showPanel(el) {
      const r = el.getBoundingClientRect();
      panelJob = {
        el, kind: 'frame', parent: null,
        x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height,
        built: false, claimed: false, seen: 0,
      };
      jobs.push(panelJob);
      summon(panelJob);
    },
    hidePanel() {
      if (!panelJob) return;
      for (const d of drones) if (d.job === panelJob) { d.job = null; d.state = 'flock'; }
      jobs.splice(jobs.indexOf(panelJob), 1);
      panelJob = null;
    },
    // After a language switch: re-measure, then let the drones rebuild what changed on screen.
    relayout(changed) {
      measure();
      const sy = scrollY, hit = new Set();
      for (const el of changed) {
        const host = el.closest('[data-b]');
        if (host && jobOf.has(host)) hit.add(jobOf.get(host));
      }
      for (const j of hit) {
        if (!j.built || j.y + j.h < sy || j.y > sy + H) continue;
        j.built = j.claimed = false;
        j.seen = 0;
        j.el.classList.remove('built');
      }
    },
  };

  /* Physics */
  function arrive(d, tx, ty, dt) {
    const dx = tx - d.x, dy = ty - d.y, dist = Math.hypot(dx, dy);
    const v = Math.hypot(d.vx, d.vy);
    if (dist < 2 || (v * dt >= dist && d.vx * dx + d.vy * dy > 0)) {
      d.x = tx; d.y = ty; d.vx = d.vy = 0;
      return true;
    }
    const speed = Math.min(d.cruise + Math.min(18, dist * 0.025), dist * 0.2 + 0.5);
    // curve in: a sideways sway that fades as the drone closes in
    const sway = Math.sin(performance.now() / 260 + d.phase) * Math.min(1, dist / 260) * 0.35;
    const wantX = (dx / dist) * speed - (dy / dist) * sway * speed;
    const wantY = (dy / dist) * speed + (dx / dist) * sway * speed;
    const grip = Math.min(1, (dist < 100 ? 0.4 : 0.16) * dt);
    d.vx += (wantX - d.vx) * grip;
    d.vy += (wantY - d.vy) * grip;
    return false;
  }

  function step(d, dt, now, ax, ay, sx, sy) {
    d.press = Math.max(0, d.press - 0.08 * dt);
    if (d.job && d.job.hl) {
      if (now > d.job.until) { release(d, now); return; }
      track(d.job);
    }

    if (d.state === 'form') {
      if (arrive(d, d.tx, d.ty, dt)) {
        d.x += Math.sin(now / 210 + d.phase) * 0.35; // idle shimmer
        turn(d, 0, dt);
        return;
      }
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      turn(d, Math.hypot(d.tx - d.x, d.ty - d.y) < 60 ? 0 : Math.atan2(d.vy, d.vx) + TIP, dt);
      return;
    }

    if (d.state === 'park') {
      // waiting just below the screen, out of the way of the text
      const tx = sx + d.slot, ty = sy + H + 60;
      if (d.docked || arrive(d, tx, ty, dt)) { d.docked = true; d.x = tx; d.y = ty; return; }
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      turn(d, Math.atan2(d.vy, d.vx) + TIP, dt);
      return;
    }

    if (d.state === 'hold') {
      d.x = endX(d) + Math.sin(now / 190 + d.phase) * 0.5; // a hand is never quite still
      d.y = endY(d) + Math.cos(now / 230 + d.phase) * 0.5;
      turn(d, 0, dt);
      return;
    }

    if (d.state === 'drag') {
      d.t = Math.min(1, d.t + dt / d.dur);
      const k = ease(d.t);
      const x0 = startX(d), y0 = startY(d), x1 = endX(d), y1 = endY(d);
      // a hand never drags perfectly straight
      const len = Math.hypot(x1 - x0, y1 - y0) || 1;
      const bend = Math.sin(Math.PI * k) * Math.min(7, len * 0.04) * d.wob;
      d.x = x0 + (x1 - x0) * k - ((y1 - y0) / len) * bend;
      d.y = y0 + (y1 - y0) * k + ((x1 - x0) / len) * bend;
      turn(d, 0, dt);
      if (d.t >= 1) {
        if (d.job.hl) { d.state = 'hold'; return; }
        build(d.job);
        d.job = null;
        d.state = 'flock';
        d.press = 1;
        d.vx = rand(-2.5, 2.5);
        d.vy = rand(-2.5, 2.5);
      }
      return;
    }

    // Neighbours: everyone keeps their distance, only flocking drones align and cohere.
    let sepX = 0, sepY = 0, aliX = 0, aliY = 0, cohX = 0, cohY = 0, n = 0;
    for (const o of drones) {
      if (o === d) continue;
      const dx = d.x - o.x, dy = d.y - o.y, q = dx * dx + dy * dy;
      if (q > 3600 || q === 0) continue;
      if (q < 484) { sepX += dx / q; sepY += dy / q; }
      if (o.state === 'flock') { aliX += o.vx; aliY += o.vy; cohX += o.x; cohY += o.y; n++; }
    }

    if (d.state === 'go') {
      const tx = startX(d), ty = startY(d);
      if (arrive(d, tx, ty, dt)) {
        d.state = 'drag';
        d.t = 0;
        d.press = 1;
        clicks.push({ x: tx, y: ty, t0: now });
        return;
      }
      const sep = 5 * Math.min(1, Math.hypot(tx - d.x, ty - d.y) / 60);
      d.vx += sepX * sep * dt;
      d.vy += sepY * sep * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (Math.hypot(d.vx, d.vy) > 0.4) turn(d, Math.atan2(d.vy, d.vx) + TIP, dt);
      return;
    }

    // Flock: boids orbiting the attractor.
    let fx = sepX * 6, fy = sepY * 6;
    if (n) {
      fx += (aliX / n - d.vx) * 0.045 + (cohX / n - d.x) * 0.0016;
      fy += (aliY / n - d.vy) * 0.045 + (cohY / n - d.y) * 0.0016;
    }
    const mx = ax - d.x, my = ay - d.y, md = Math.hypot(mx, my) || 1;
    const pull = Math.max(-0.5, Math.min(0.9, (md - d.orbit) * 0.0035));
    const swirl = 0.07 * d.spin * Math.min(1, (d.orbit * 1.5) / md);
    fx += (mx / md) * pull - (my / md) * swirl + rand(-0.09, 0.09);
    fy += (my / md) * pull + (mx / md) * swirl + rand(-0.09, 0.09);

    // Keep the "used in" panel readable: flocking drones are pushed out through its nearest side.
    // The arrow hangs down-right of its tip, hence the wider margins on the left and top.
    if (panelJob && panelJob.built) {
      const o = panelJob;
      const l = d.x - (o.x - 20), r = o.x + o.w + 6 - d.x, t = d.y - (o.y - 24), b = o.y + o.h + 6 - d.y;
      if (l > 0 && r > 0 && t > 0 && b > 0) {
        const k = Math.min(l, r, t, b);
        if (k === l) fx -= 1.3; else if (k === r) fx += 1.3; else if (k === t) fy -= 1.3; else fy += 1.3;
      }
    }

    d.vx += fx * dt;
    d.vy += fy * dt;
    const maxV = 3.6 + 6.5 * Math.min(1, Math.max(0, (md - 180) / 220)); // hurry back when far
    const v = Math.hypot(d.vx, d.vy);
    if (v > maxV) { d.vx *= maxV / v; d.vy *= maxV / v; }
    const damp = Math.pow(0.992, dt);
    d.vx *= damp;
    d.vy *= damp;
    d.x += d.vx * dt;
    d.y += d.vy * dt;

    // Left behind by a fast scroll: re-enter from the nearest edge.
    if (d.y < sy - H * 0.5) d.y = sy - rand(20, 140);
    else if (d.y > sy + H * 1.5) d.y = sy + H + rand(20, 140);
    if (d.x < sx - W * 0.5) d.x = sx - 30;
    else if (d.x > sx + W * 1.5) d.x = sx + W + 30;

    if (v > 0.4) turn(d, Math.atan2(d.vy, d.vx) + TIP, dt);
  }

  /* Render */
  function draw(now, sx, sy) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = ink;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1;

    // Live and held selections: marching ants
    ctx.setLineDash([4, 3]);
    ctx.lineDashOffset = -now / 40;
    for (const d of drones) {
      if (d.state !== 'drag' && d.state !== 'hold') continue;
      const x0 = startX(d), y0 = startY(d);
      const x = Math.round(Math.min(x0, d.x) - sx), y = Math.round(Math.min(y0, d.y) - sy);
      const w = Math.round(Math.abs(d.x - x0)), h = Math.round(Math.abs(d.y - y0));
      ctx.globalAlpha = 0.06;
      ctx.fillRect(x, y, w, h);
      ctx.globalAlpha = 0.9;
      ctx.strokeRect(x + 0.5, y + 0.5, w, h);
    }

    // Released selections: built ones turn solid and hand over to the DOM, dropped ones just fade
    for (let i = flashes.length - 1; i >= 0; i--) {
      const f = flashes[i], k = (now - f.t0) / (f.dash ? 260 : 500);
      if (k >= 1) { flashes.splice(i, 1); continue; }
      const r = f.r, x = Math.round(r.x - sx), y = Math.round(r.y - sy);
      ctx.setLineDash(f.dash ? [4, 3] : []);
      ctx.globalAlpha = (1 - k) * (f.dash ? 0.05 : 0.1);
      ctx.fillRect(x, y, r.w, r.h);
      ctx.globalAlpha = 1 - k;
      ctx.strokeRect(x + 0.5, y + 0.5, Math.round(r.w), Math.round(r.h));
    }
    ctx.setLineDash([]);

    // Mouse-down ripples where a drag starts
    for (let i = clicks.length - 1; i >= 0; i--) {
      const c = clicks[i], k = (now - c.t0) / 320;
      if (k >= 1) { clicks.splice(i, 1); continue; }
      ctx.globalAlpha = (1 - k) * 0.6;
      ctx.beginPath();
      ctx.arc(c.x - sx, c.y - sy, 2 + k * 10, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Drones
    ctx.globalAlpha = 1;
    ctx.fillStyle = paper;
    for (const d of drones) {
      const x = d.x - sx, y = d.y - sy;
      if (x < -30 || y < -30 || x > W + 30 || y > H + 30) continue;
      const s = d.size * (1 - d.press * 0.14) * dpr;
      const c = Math.cos(d.rot) * s, sn = Math.sin(d.rot) * s;
      ctx.setTransform(c, sn, -sn, c, x * dpr, y * dpr);
      ctx.lineWidth = dpr / s;
      ctx.fill(ARROW);
      ctx.stroke(ARROW);
    }
  }

  /* With a mouse, the whole swarm flocks around it: builders leave from there and come back.
     Without one (touch screens, or the mouse outside the window), idle drones wait below
     the screen instead of drifting over the text. */
  const FOLLOW = canHover ? Infinity : 0;
  let lastBalance = 0;

  function balance(now, ax, ay) {
    if (now - lastBalance < 350) return;
    lastBalance = now;
    const want = hasPointer ? FOLLOW : 0;
    const free = drones.filter(d => d.state === 'flock');
    if (free.length > want) {
      free.sort((a, b) => Math.hypot(b.x - ax, b.y - ay) - Math.hypot(a.x - ax, a.y - ay));
      for (const d of free.slice(0, free.length - want)) {
        d.state = 'park';
        d.docked = false;
        d.slot = Math.min(Math.max(d.x - scrollX + rand(-80, 80), 0), W);
      }
    } else if (free.length < want) {
      const parked = drones.filter(d => d.state === 'park');
      for (const d of parked.slice(0, Math.max(0, want - free.length))) { d.state = 'flock'; d.docked = false; }
    }
  }

  /* Loop */
  let last = performance.now(), lastMeasure = last;
  let lastSx = scrollX, lastSy = scrollY;

  function frame(now) {
    try {
      tick(now);
    } catch (err) {
      // Never leave the page half-built: show everything and stop the swarm.
      jobs.forEach(j => j.el.classList.add('built'));
      canvas.remove();
      hooks = null;
      throw err;
    }
    requestAnimationFrame(frame);
  }

  function tick(now) {
    const dt = Math.min((now - last) / 16.667, 3);
    last = now;
    if (now - lastMeasure > 1000) { measure(); lastMeasure = now; } // late fonts, reflows
    if (introEnd && now > introEnd) endIntro();
    const sx = scrollX, sy = scrollY;
    // The flock lives on the screen, with the mouse: when the page scrolls it stays around the
    // cursor instead of being carried away. Drones at work stay pinned to their element.
    if (sx !== lastSx || sy !== lastSy) {
      for (const d of drones) if (d.state === 'flock') { d.x += sx - lastSx; d.y += sy - lastSy; }
      lastSx = sx;
      lastSy = sy;
    }
    // Attractor: the mouse, or a slow drift until there is one.
    const ax = sx + (hasPointer ? px : W * (0.62 + 0.25 * Math.sin(now / 5300)));
    const ay = sy + (hasPointer ? py : H * (0.5 + 0.3 * Math.sin(now / 3900 + 1.3)));
    if (!introEnd) { dispatch(now, dt, sx, sy); balance(now, ax, ay); }
    for (const d of drones) step(d, dt, now, ax, ay, sx, sy);
    draw(now, sx, sy);
  }

  addEventListener('resize', resize);
  if (document.fonts) document.fonts.ready.then(measure);
  if (window.ResizeObserver) new ResizeObserver(() => measure()).observe(document.body);
  if (!prebuilt) startIntro(performance.now());
  window.__swarm = true; // setup succeeded: the <head> failsafe can stand down
  requestAnimationFrame(frame);
})();
