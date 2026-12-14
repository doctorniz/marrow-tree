import { h, add, clear, icon, avatar, displayName, lifeSpan, formatDate, visibilityBadge } from '../lib.js';
import { state, loadGraph, canEdit, navigate, homePersonId, savePrefs } from '../store.js';
import { findRelationship } from '../graph.js';
import { layoutHourglass, linePath, CARD_W, CARD_H } from '../layout.js';
import { openPersonForm, openRelationFinder } from '../editor.js';

const MIN_K = 0.2;
const MAX_K = 2.2;

export async function treeView(root, params) {
  const g = await loadGraph();
  const view = h('div.tree-view');
  clear(root).append(view);

  if (!g.size) {
    view.append(emptyState());
    return {};
  }

  let focusId = Number(params.id) || homePersonId();
  if (!g.get(focusId)) focusId = homePersonId();

  const cam = { x: 0, y: 0, k: 1 };
  const origin = { x: 0, y: 0 };
  let layout = null;
  let cards = new Map();
  let panelOpen = false;
  let legendEl = null;

  const svg = h('svg.tree-lines', { 'aria-hidden': 'true' });
  const cardsLayer = h('div.tree-cards');
  const stage = h('div.tree-stage', svg, cardsLayer);
  const viewport = h('div.tree-viewport', { tabindex: 0, 'aria-label': 'Family tree. Use arrow keys to move between relatives.' }, stage);
  const panel = h('aside.panel', { 'aria-label': 'Person details' });
  const controls = buildControls();
  view.append(viewport, controls, panel);

  function applyCam(animate = false) {
    stage.classList.toggle('animating', animate);
    stage.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.k})`;
    if (animate) setTimeout(() => stage.classList.remove('animating'), 450);
  }

  function centerOn(x, y, animate) {
    const r = viewport.getBoundingClientRect();
    const panelW = panelOpen && window.innerWidth > 760 ? panel.offsetWidth : 0;
    cam.x = (r.width - panelW) / 2 - x * cam.k;
    cam.y = r.height / 2 - (y + CARD_H / 2) * cam.k;
    applyCam(animate);
  }

  function fit(animate = true) {
    if (!layout) return;
    const b = layout.bounds;
    const r = viewport.getBoundingClientRect();
    const panelW = panelOpen && window.innerWidth > 760 ? panel.offsetWidth : 0;
    const pad = 80;
    cam.k = Math.min(MAX_K, 1.1, Math.max(MIN_K, Math.min((r.width - panelW - pad) / (b.maxX - b.minX), (r.height - pad) / (b.maxY - b.minY))));
    centerOn(origin.x + (b.minX + b.maxX) / 2, origin.y + (b.minY + b.maxY) / 2 - CARD_H / 2, animate);
  }

  function render({ animate = true } = {}) {
    layout = layoutHourglass(state.graph, focusId, state.treePrefs);
    const next = new Map();
    for (const n of layout.nodes) {
      let el = cards.get(n.key);
      const fresh = !el;
      if (fresh) el = h('div.tcard');
      fillCard(el, n);
      const x = origin.x + n.x - CARD_W / 2;
      const y = origin.y + n.y;
      if (fresh) {
        el.style.transform = `translate(${x}px, ${y}px)`;
        el.classList.add('entering');
        cardsLayer.append(el);
        requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('entering')));
      } else {
        el.style.transform = `translate(${x}px, ${y}px)`;
      }
      next.set(n.key, el);
    }
    for (const [key, el] of cards) {
      if (next.has(key)) continue;
      el.classList.add('leaving');
      setTimeout(() => el.remove(), 300);
    }
    cards = next;
    drawLines(animate);
    if (panelOpen) renderPanel();
  }

  function drawLines(animate) {
    const b = layout.bounds;
    const pad = 40;
    const x0 = origin.x + b.minX - pad;
    const y0 = origin.y + b.minY - pad;
    const w = b.maxX - b.minX + pad * 2;
    const hgt = b.maxY - b.minY + pad * 2;
    svg.setAttribute('viewBox', `${x0} ${y0} ${w} ${hgt}`);
    svg.style.left = `${x0}px`;
    svg.style.top = `${y0}px`;
    svg.style.width = `${w}px`;
    svg.style.height = `${hgt}px`;
    clear(svg);
    const gEl = h('g', { transform: `translate(${origin.x} ${origin.y})` });
    for (const line of layout.lines) gEl.append(h('path', { d: linePath(line.segs), class: `line line-${line.kind}` }));
    svg.append(gEl);
    if (animate) {
      svg.classList.remove('fade-in');
      void svg.getBoundingClientRect();
      svg.classList.add('fade-in');
    }
  }

  function fillCard(el, n) {
    const p = state.graph.get(n.id);
    clear(el);
    el.className = `tcard role-${n.role}${p.private ? ' is-private' : ''}${p.is_living === false ? ' is-deceased' : ''}`;
    el.dataset.id = n.id;
    el.tabIndex = n.role === 'focus' ? 0 : -1;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', `${displayName(p, { full: true })}${lifeSpan(p) ? `, ${lifeSpan(p)}` : ''}${n.role === 'focus' ? ', selected. Press Enter for details.' : ''}`);
    add(el,
      avatar(p, 'md'),
      h('div.tcard-text',
        h('div.tcard-name', displayName(p)),
        h('div.tcard-dates', p.private ? 'Visible to family' : lifeSpan(p) || ' ')),
      n.more.up && h('span.more.more-up', { title: 'More ancestors' }, icon('chevronUp', 12)),
      n.more.down && h('span.more.more-down', { title: 'More descendants' }, icon('chevronDown', 12)));
    if (n.role === 'focus' && canEdit()) el.append(...handles(n.id));
  }

  function handles(id) {
    const g2 = state.graph;
    const make = (cls, label, as) => h(`button.handle.${cls}`, {
      type: 'button', dataset: { tip: label }, 'aria-label': label,
      on: {
        click: (e) => {
          e.stopPropagation();
          addRelative(as, id);
        },
      },
    }, icon('plus', 14));
    const out = [];
    if (g2.parentLinks(id).filter((l) => l.kind === 'biological').length < 2) out.push(make('handle-up', 'Add parent', 'parent'));
    out.push(make('handle-down', 'Add child', 'child'));
    out.push(make('handle-right', 'Add partner', 'partner'));
    if (g2.parentsOf(id).length) out.push(make('handle-left', 'Add sibling', 'sibling'));
    return out;
  }

  async function addRelative(as, of) {
    const newId = await openPersonForm({ relation: { as, of } });
    if (newId) {
      render();
    }
  }

  function setFocus(id, { push = true } = {}) {
    if (!state.graph.get(id)) return;
    if (id === focusId) return;
    const node = layout?.nodes.find((n) => n.id === id);
    if (node) {
      origin.x += node.x;
      origin.y += node.y;
    }
    focusId = id;
    if (push) history.pushState({}, '', `/tree/${id}`);
    render();
    centerOn(origin.x, origin.y, true);
    viewport.querySelector('.role-focus')?.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- panel

  function renderPanel() {
    const p = state.graph.get(focusId);
    const g2 = state.graph;
    const myId = state.session?.user?.person_id;
    const relToMe = !p.private && myId && myId !== p.id ? findRelationship(g2, myId, p.id) : null;
    clear(panel);
    const group = (label, ids) => ids.length > 0 && h('div.panel-group', h('h4', label),
      h('div.mini-list', ids.map((id) => {
        const r = g2.get(id);
        return h('button.mini', { type: 'button', on: { click: () => setFocus(id) } }, avatar(r, 'xs'), h('span', displayName(r)));
      })));
    add(panel,
      h('button.icon-btn.panel-close', { type: 'button', 'aria-label': 'Close details', on: { click: () => togglePanel(false) } }, icon('x')),
      h('div.panel-hero', avatar(p, 'xl'),
        h('h2.serif', displayName(p, { full: true })),
        p.nickname && h('p.muted', `Known as ${p.nickname}`),
        h('p.panel-life', lifeSpan(p)),
        !p.private && h('div.panel-badges',
          visibilityBadge(p.visibility),
          myId === p.id && h('span.badge.badge-me', 'You'),
          relToMe && h('span.badge.badge-rel', `Your ${relToMe.label.toLowerCase()}`))),
      p.private
        ? h('p.muted.panel-private', 'This person’s details are only visible to signed-in family members.')
        : h('dl.facts',
          (p.birth_date || p.birth_place) && [h('dt', 'Born'), h('dd', [formatDate(p.birth_date), p.birth_place].filter(Boolean).join(' · '))],
          (p.death_date || p.death_place) && [h('dt', 'Died'), h('dd', [formatDate(p.death_date), p.death_place].filter(Boolean).join(' · '))]),
      !p.private && p.bio && h('p.panel-bio', p.bio.length > 280 ? `${p.bio.slice(0, 280).trim()}…` : p.bio),
      h('div.panel-actions',
        !p.private && h('a.btn.btn-primary', { href: `/person/${p.id}` }, 'Open profile'),
        canEdit() && !p.private && h('button.btn', { type: 'button', on: { click: async () => { if (await openPersonForm({ person: p })) render(); } } }, icon('edit', 15), 'Edit')),
      !p.private && g2.size >= 2 && h('button.btn.btn-sm.btn-ghost.panel-rel-btn', {
        type: 'button', on: { click: () => openRelationFinder(p.id) },
      }, icon('link', 14), 'How are they related to someone?'),
      group('Parents', g2.parentsOf(p.id)),
      group('Partners', g2.partnersOf(p.id)),
      group('Children', g2.childrenOf(p.id)),
      group('Siblings', g2.siblingsOf(p.id)));
  }

  function togglePanel(open = !panelOpen) {
    panelOpen = open;
    view.classList.toggle('panel-open', open);
    if (open) renderPanel();
    // Keep the selected person in view beside the panel.
    if (window.innerWidth > 760) centerOn(origin.x, origin.y, true);
  }

  // ---------------------------------------------------------------- controls

  function buildControls() {
    const stepper = (label, key, ic) => {
      const value = h('span.stepper-value', String(state.treePrefs[key]));
      const minus = h('button.icon-btn', { type: 'button', 'aria-label': `Fewer ${label.toLowerCase()}` }, '−');
      const plus = h('button.icon-btn', { type: 'button', 'aria-label': `More ${label.toLowerCase()}` }, '+');
      const sync = () => {
        const v = state.treePrefs[key];
        value.textContent = String(v);
        minus.disabled = v <= 0;
        plus.disabled = v >= 8;
      };
      const set = (d) => {
        state.treePrefs[key] = Math.max(0, Math.min(8, state.treePrefs[key] + d));
        sync();
        savePrefs();
        render();
      };
      minus.addEventListener('click', () => set(-1));
      plus.addEventListener('click', () => set(1));
      sync();
      return h('div.stepper', { title: label },
        h('span.stepper-label', icon(ic, 14), label), minus, value, plus);
    };
    const zoomBtn = (ic, label, fn) => h('button.icon-btn', { type: 'button', title: label, 'aria-label': label, on: { click: fn } }, icon(ic));
    legendEl = h('div.tree-legend', { hidden: true, role: 'region', 'aria-label': 'Tree guide' },
      h('div.legend-head',
        h('strong', 'Tree guide'),
        h('button.icon-btn', { type: 'button', 'aria-label': 'Close guide', on: { click: () => { legendEl.hidden = true; } } }, icon('x', 15))),
      h('div.legend-rows',
        h('div.legend-row', h('span.legend-line.legend-union'), h('span', 'Married or partners')),
        h('div.legend-row', h('span.legend-line.legend-ended'), h('span', 'Divorced or separated')),
        h('div.legend-row', h('span.legend-line.legend-child'), h('span', 'Parent and child'))),
      h('p.legend-tips.muted', 'Click anyone to centre on them. Click the highlighted person for details. Arrow keys move, +/− zoom, / searches.'));
    return h('div.tree-controls',
      legendEl,
      h('div.control-group',
        zoomBtn('zoomOut', 'Zoom out', () => zoomBy(1 / 1.25)),
        zoomBtn('zoomIn', 'Zoom in', () => zoomBy(1.25)),
        zoomBtn('fit', 'Fit to screen', () => fit()),
        zoomBtn('home', 'Back to start', () => {
          const home = homePersonId();
          if (home === focusId) centerOn(origin.x, origin.y, true);
          else setFocus(home);
        }),
        zoomBtn('help', 'Tree guide & shortcuts', () => { legendEl.hidden = !legendEl.hidden; })),
      h('div.control-group.gens', stepper('Ancestors', 'up', 'chevronUp'), stepper('Descendants', 'down', 'chevronDown')));
  }

  function zoomBy(factor, px, py) {
    const r = viewport.getBoundingClientRect();
    const x = px ?? r.width / 2;
    const y = py ?? r.height / 2;
    const k = Math.max(MIN_K, Math.min(MAX_K, cam.k * factor));
    cam.x = x - (x - cam.x) * (k / cam.k);
    cam.y = y - (y - cam.y) * (k / cam.k);
    cam.k = k;
    applyCam(px == null);
  }

  // ---------------------------------------------------------------- pointer input

  const pointers = new Map();
  let gesture = null;
  let suppressClick = false;

  viewport.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (e.target.closest('.handle')) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    suppressClick = false;
    startGesture();
  });

  function startGesture() {
    const pts = [...pointers.values()];
    if (pts.length === 1) {
      gesture = { type: 'pan', sx: pts[0].x, sy: pts[0].y, cx: cam.x, cy: cam.y, captured: false };
    } else if (pts.length === 2) {
      const [a, b] = pts;
      gesture = { type: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, cx: cam.x, cy: cam.y, k: cam.k };
    }
  }

  viewport.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointers.values()];
    if (gesture?.type === 'pan' && pts.length === 1) {
      const dx = e.clientX - gesture.sx;
      const dy = e.clientY - gesture.sy;
      if (!gesture.captured && Math.hypot(dx, dy) > 5) {
        gesture.captured = true;
        suppressClick = true;
        viewport.setPointerCapture(e.pointerId);
        viewport.classList.add('panning');
      }
      if (gesture.captured) {
        cam.x = gesture.cx + dx;
        cam.y = gesture.cy + dy;
        applyCam();
      }
    } else if (gesture?.type === 'pinch' && pts.length === 2) {
      suppressClick = true;
      const [a, b] = pts;
      const r = viewport.getBoundingClientRect();
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const k = Math.max(MIN_K, Math.min(MAX_K, gesture.k * (dist / gesture.dist)));
      const mx = (a.x + b.x) / 2 - r.left;
      const my = (a.y + b.y) / 2 - r.top;
      const sx = gesture.mx - r.left;
      const sy = gesture.my - r.top;
      cam.x = mx - (sx - gesture.cx) * (k / gesture.k);
      cam.y = my - (sy - gesture.cy) * (k / gesture.k);
      cam.k = k;
      applyCam();
    }
  });

  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    viewport.classList.remove('panning');
    if (pointers.size) startGesture();
    else gesture = null;
  };
  viewport.addEventListener('pointerup', endPointer);
  viewport.addEventListener('pointercancel', endPointer);

  viewport.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = viewport.getBoundingClientRect();
    // Pinch on a trackpad arrives as ctrl+wheel; a mouse wheel moves in big steps.
    const isZoom = e.ctrlKey || (e.deltaX === 0 && Math.abs(e.deltaY) >= 40 && e.deltaMode === 0) || e.deltaMode === 1;
    if (isZoom) {
      zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
    } else {
      cam.x -= e.deltaX;
      cam.y -= e.deltaY;
      applyCam();
    }
  }, { passive: false });

  viewport.addEventListener('click', (e) => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const card = e.target.closest('.tcard');
    if (!card) {
      if (legendEl && !legendEl.hidden) legendEl.hidden = true;
      if (panelOpen) togglePanel(false);
      return;
    }
    const id = Number(card.dataset.id);
    if (id === focusId) togglePanel();
    else setFocus(id);
  });

  // ---------------------------------------------------------------- keyboard

  function onKey(e) {
    if (document.body.classList.contains('modal-open')) return;
    if (e.target.closest('input, textarea, select, [contenteditable]')) return;
    const g2 = state.graph;
    const row = () => layout.nodes.filter((n) => n.y === 0).sort((a, b) => a.x - b.x);
    let next = null;
    switch (e.key) {
      case 'ArrowUp': next = g2.parentsOf(focusId)[0]; break;
      case 'ArrowDown': next = g2.childrenOf(focusId)[0]; break;
      case 'ArrowLeft':
      case 'ArrowRight': {
        const r = row();
        const i = r.findIndex((n) => n.id === focusId);
        next = r[i + (e.key === 'ArrowLeft' ? -1 : 1)]?.id;
        break;
      }
      case 'Enter':
        if (e.target.closest('.tcard.role-focus') || e.target === viewport) togglePanel();
        return;
      case '+': case '=': zoomBy(1.25); return;
      case '-': zoomBy(1 / 1.25); return;
      case '?': if (legendEl) legendEl.hidden = !legendEl.hidden; return;
      case 'Escape':
        if (legendEl && !legendEl.hidden) legendEl.hidden = true;
        else if (panelOpen) togglePanel(false);
        return;
      default: return;
    }
    e.preventDefault();
    if (next != null) setFocus(next);
  }
  document.addEventListener('keydown', onKey);

  const onChanged = () => {
    if (!state.graph.get(focusId)) {
      origin.x = 0;
      origin.y = 0;
      focusId = homePersonId();
      if (!focusId) {
        navigate('/tree', { replace: true });
        return;
      }
    }
    render();
  };
  window.addEventListener('mt:changed', onChanged);
  const onResize = () => centerOn(origin.x, origin.y, false);
  window.addEventListener('resize', onResize);

  // ---------------------------------------------------------------- start

  render({ animate: false });
  requestAnimationFrame(() => {
    // Show the whole hourglass if it fits at a readable size; otherwise centre on the focus.
    fit(false);
    if (cam.k < 0.7) {
      cam.k = 0.85;
      centerOn(0, 0, false);
    }
  });
  if (params.id && Number(params.id) !== focusId) history.replaceState({}, '', `/tree/${focusId}`);

  return {
    update(newParams) {
      const id = Number(newParams.id) || homePersonId();
      if (id !== focusId) setFocus(id, { push: false });
    },
    destroy() {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('mt:changed', onChanged);
      window.removeEventListener('resize', onResize);
    },
  };
}

function emptyState() {
  const editor = canEdit();
  return h('div.empty-tree',
    h('div.empty-card',
      h('div.empty-art', icon('tree', 48)),
      h('h1.serif', 'Every tree starts with one person'),
      editor
        ? [
          h('p.muted', 'Add yourself, or the oldest ancestor you know about. You can add parents, partners, children and siblings from there.'),
          h('button.btn.btn-primary.btn-lg', {
            type: 'button',
            on: { click: async () => { const id = await openPersonForm({}); if (id) navigate(`/tree/${id}`); } },
          }, icon('plus', 18), 'Add the first person'),
        ]
        : h('p.muted', state.session.user
          ? 'Nobody has been added yet. Ask an editor to get things started.'
          : 'There’s nothing to see here yet, or everything is visible only to family. Sign in if you’re part of the family.')));
}
