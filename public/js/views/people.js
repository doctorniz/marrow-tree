import { h, clear, icon, avatar, displayName, lifeSpan, yearOf } from '../lib.js';
import { state, loadGraph, canEdit, isFamily, navigate } from '../store.js';
import { matches } from '../graph.js';
import { openPersonForm } from '../editor.js';

export async function peopleView(root) {
  const g = await loadGraph();
  const search = h('input.input.search-input', { type: 'search', placeholder: 'Search names, places, years…', 'aria-label': 'Search people', autofocus: true });
  const sort = h('select.input', { 'aria-label': 'Sort by' },
    h('option', { value: 'name' }, 'Surname A–Z'),
    h('option', { value: 'birth' }, 'Oldest first'),
    h('option', { value: 'recent' }, 'Recently added'));
  const grid = h('div.people-grid');
  const summary = h('p.muted.people-summary');

  function draw() {
    const all = [...state.graph.people.values()];
    const hidden = all.filter((p) => p.private).length;
    let list = all.filter((p) => !p.private && matches(p, search.value));
    const by = sort.value;
    list.sort((a, b) => {
      if (by === 'birth') return (yearOf(a.birth_date) ?? 9999) - (yearOf(b.birth_date) ?? 9999);
      if (by === 'recent') return b.id - a.id;
      return (a.surname || '~').localeCompare(b.surname || '~') || (a.given_names || '').localeCompare(b.given_names || '');
    });
    clear(grid);
    if (!list.length) grid.append(h('p.muted.people-empty', all.length ? 'No one matches that search.' : 'No one has been added yet.'));
    let lastLetter = null;
    for (const p of list) {
      if (by === 'name' && !search.value) {
        const letter = (p.surname || '#')[0].toUpperCase();
        if (letter !== lastLetter) {
          grid.append(h('h2.people-letter', letter));
          lastLetter = letter;
        }
      }
      grid.append(h('a.person-card', { href: `/person/${p.id}` },
        avatar(p, 'lg'),
        h('span.person-card-text',
          h('span.person-card-name', displayName(p, { full: true })),
          h('span.muted', [lifeSpan(p), p.birth_place].filter(Boolean).join(' · ') || ' '),
          isFamily() && p.visibility === 'family' && h('span.person-card-lock', { title: 'Family only' }, icon('lock', 12)))));
    }
    summary.textContent = `${list.length} ${list.length === 1 ? 'person' : 'people'}` +
      (hidden && !isFamily() ? ` · ${hidden} more visible to family only` : '');
  }
  search.addEventListener('input', draw);
  sort.addEventListener('change', draw);

  clear(root).append(h('div.page',
    h('header.page-head',
      h('div', h('h1.serif', 'People'), summary),
      canEdit() && h('button.btn.btn-primary', {
        type: 'button', on: { click: async () => { const id = await openPersonForm({}); if (id) navigate(`/person/${id}`); } },
      }, icon('plus', 16), 'Add person')),
    h('div.toolbar', h('div.search-wrap', icon('search', 16), search), sort),
    grid));
  draw();
  const onChanged = () => draw();
  window.addEventListener('mt:changed', onChanged);
  return { destroy: () => window.removeEventListener('mt:changed', onChanged) };
}

