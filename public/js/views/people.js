import { h, clear, icon, avatar, displayName, lifeSpan, yearOf } from '../lib.js';
import { state, loadGraph, canEdit, isFamily, navigate } from '../store.js';
import { matches } from '../graph.js';
import { openPersonForm, openRelationFinder } from '../editor.js';

export async function peopleView(root) {
  await loadGraph();
  const search = h('input.input.search-input', { type: 'search', placeholder: 'Search names, places, years…', 'aria-label': 'Search people', autofocus: true });
  const sort = h('select.input', { 'aria-label': 'Sort by' },
    h('option', { value: 'name' }, 'Surname A–Z'),
    h('option', { value: 'birth' }, 'Oldest first'),
    h('option', { value: 'recent' }, 'Recently added'));
  let filter = 'all';
  const filterOptions = [
    ['all', 'Everyone'],
    ['living', 'Living'],
    ['deceased', 'Deceased'],
    ...(isFamily() ? [['public', 'Public'], ['family', 'Family only']] : []),
  ];
  const filterBar = h('div.filter-bar', { role: 'group', 'aria-label': 'Filter people' });
  const renderFilters = () => {
    clear(filterBar);
    for (const [key, label] of filterOptions) {
      filterBar.append(h('button.filter-chip', {
        type: 'button',
        class: filter === key ? 'active' : '',
        'aria-pressed': String(filter === key),
        on: { click: () => { filter = key; renderFilters(); draw(); } },
      }, label));
    }
  };
  const grid = h('div.people-grid');
  const summary = h('p.muted.people-summary');

  function draw() {
    const all = [...state.graph.people.values()];
    const hidden = all.filter((p) => p.private).length;
    let list = all.filter((p) => !p.private && matches(p, search.value));
    if (filter === 'living') list = list.filter((p) => p.is_living);
    else if (filter === 'deceased') list = list.filter((p) => !p.is_living);
    else if (filter === 'public') list = list.filter((p) => p.visibility === 'public');
    else if (filter === 'family') list = list.filter((p) => p.visibility === 'family');

    const by = sort.value;
    list.sort((a, b) => {
      if (by === 'birth') return (yearOf(a.birth_date) ?? 9999) - (yearOf(b.birth_date) ?? 9999);
      if (by === 'recent') return b.id - a.id;
      if (!!a.surname !== !!b.surname) return a.surname ? -1 : 1;
      return (a.surname || '').localeCompare(b.surname || '') || (a.given_names || '').localeCompare(b.given_names || '');
    });
    clear(grid);
    if (!list.length) grid.append(h('p.muted.people-empty', all.length ? 'No one matches that filter.' : 'No one has been added yet.'));
    let lastLetter = null;
    for (const p of list) {
      if (by === 'name' && !search.value) {
        const letter = (p.surname || '#')[0].toUpperCase();
        if (letter !== lastLetter) {
          grid.append(h('h2.people-letter', letter));
          lastLetter = letter;
        }
      }
      grid.append(h('div.person-card-wrap',
        h('a.person-card', { href: `/person/${p.id}` },
          avatar(p, 'lg'),
          h('span.person-card-text',
            h('span.person-card-name', displayName(p, { full: true })),
            h('span.muted', [lifeSpan(p), p.birth_place].filter(Boolean).join(' · ') || ' '))),
        h('div.person-card-tools',
          isFamily() && p.visibility === 'family' && h('span.person-card-lock', { title: 'Family only' }, icon('lock', 13)),
          h('a.icon-btn.person-card-tree', { href: `/tree/${p.id}`, title: 'Show in tree', 'aria-label': `Show ${displayName(p)} in tree` }, icon('tree', 15)))));
    }
    summary.textContent = `${list.length} ${list.length === 1 ? 'person' : 'people'}` +
      (hidden && !isFamily() ? ` · ${hidden} more visible to family only` : '');
  }
  search.addEventListener('input', draw);
  sort.addEventListener('change', draw);
  renderFilters();

  clear(root).append(h('div.page',
    h('header.page-head',
      h('div', h('h1.serif', 'People'), summary),
      h('div.page-head-actions',
        state.graph.size >= 2 && h('button.btn', { type: 'button', on: { click: () => openRelationFinder() } }, icon('link', 15), 'Find relationship'),
        canEdit() && h('button.btn.btn-primary', {
          type: 'button', on: { click: async () => { const id = await openPersonForm({}); if (id) navigate(`/person/${id}`); } },
        }, icon('plus', 16), 'Add person'))),
    h('div.toolbar', h('div.search-wrap', icon('search', 16), search), sort),
    filterBar,
    grid));
  draw();
  const onChanged = () => draw();
  window.addEventListener('mt:changed', onChanged);
  return { destroy: () => window.removeEventListener('mt:changed', onChanged) };
}

