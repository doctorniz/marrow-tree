import { yearOf } from './lib.js';

/** Index the raw /api/tree payload for fast relationship lookups. */
export function buildGraph(data) {
  const people = new Map(data.people.map((p) => [p.id, p]));
  const parents = new Map();
  const children = new Map();
  const partners = new Map();
  const push = (map, key, value) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  };
  for (const [parentId, childId, kind] of data.parents) {
    if (!people.has(parentId) || !people.has(childId)) continue;
    push(parents, childId, { id: parentId, kind });
    push(children, parentId, { id: childId, kind });
  }
  for (const u of data.unions) {
    if (!people.has(u.a) || !people.has(u.b)) continue;
    push(partners, u.a, { id: u.b, union: u });
    push(partners, u.b, { id: u.a, union: u });
  }

  const byBirth = (a, b) => (yearOf(people.get(a)?.birth_date) ?? 9999) - (yearOf(people.get(b)?.birth_date) ?? 9999) || a - b;
  const kindRank = { biological: 0, adopted: 1, step: 2, foster: 3 };

  const g = {
    people,
    get: (id) => people.get(id),
    size: people.size,
    parentLinks: (id) => [...(parents.get(id) || [])].sort((a, b) => kindRank[a.kind] - kindRank[b.kind]),
    parentsOf: (id) => g.parentLinks(id).map((l) => l.id),
    childLinks: (id) => [...(children.get(id) || [])].sort((a, b) => byBirth(a.id, b.id)),
    childrenOf: (id) => g.childLinks(id).map((l) => l.id),
    partnerLinks: (id) => partners.get(id) || [],
    partnersOf: (id) => (partners.get(id) || []).map((l) => l.id),
    unionBetween: (a, b) => (partners.get(a) || []).find((l) => l.id === b)?.union || null,
    siblingsOf(id) {
      const set = new Set();
      for (const p of g.parentsOf(id)) for (const c of g.childrenOf(p)) if (c !== id) set.add(c);
      return [...set].sort(byBirth);
    },
    /** Partners plus anyone else who has a child with `id`. */
    coParentsOf(id) {
      const list = g.partnersOf(id);
      for (const c of g.childrenOf(id)) {
        for (const p of g.parentsOf(c)) if (p !== id && !list.includes(p)) list.push(p);
      }
      return list;
    },
    byBirth,
  };
  return g;
}

/** People sorted for lists and pickers. */
export function sortedPeople(g) {
  return [...g.people.values()].sort((a, b) => {
    if (a.private !== b.private) return a.private ? 1 : -1;
    return (a.surname || '').localeCompare(b.surname || '') || (a.given_names || '').localeCompare(b.given_names || '');
  });
}

export function matches(p, query) {
  if (p.private) return false;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = `${p.given_names} ${p.surname} ${p.nickname} ${p.birth_place} ${p.birth_date}`.toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}
