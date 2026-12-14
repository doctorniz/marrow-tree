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
    if (!!a.surname !== !!b.surname) return a.surname ? -1 : 1;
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

function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  const mod10 = n % 10;
  return `${n}${mod10 === 1 ? 'st' : mod10 === 2 ? 'nd' : mod10 === 3 ? 'rd' : 'th'}`;
}

function bloodLabel(up, down, toSex, isHalf = false) {
  const f = toSex === 'female';
  const m = toSex === 'male';
  if (up === 0 && down === 0) return 'Same person';
  if (up === 1 && down === 0) return f ? 'Mother' : m ? 'Father' : 'Parent';
  if (up === 0 && down === 1) return f ? 'Daughter' : m ? 'Son' : 'Child';
  if (up === 2 && down === 0) return f ? 'Grandmother' : m ? 'Grandfather' : 'Grandparent';
  if (up === 0 && down === 2) return f ? 'Granddaughter' : m ? 'Grandson' : 'Grandchild';
  if (up > 2 && down === 0) {
    const greats = 'Great-'.repeat(up - 2);
    const base = f ? 'grandmother' : m ? 'grandfather' : 'grandparent';
    return `${greats}${base}`;
  }
  if (up === 0 && down > 2) {
    const greats = 'Great-'.repeat(down - 2);
    const base = f ? 'granddaughter' : m ? 'grandson' : 'grandchild';
    return `${greats}${base}`;
  }
  if (up === 1 && down === 1) {
    const base = f ? 'sister' : m ? 'brother' : 'sibling';
    return isHalf ? `Half-${base}` : base[0].toUpperCase() + base.slice(1);
  }
  if (up >= 2 && down === 1) {
    const base = f ? 'aunt' : m ? 'uncle' : 'aunt / uncle';
    if (up === 2) return base[0].toUpperCase() + base.slice(1);
    const greats = 'Great-'.repeat(up - 2);
    return `${greats}${base}`;
  }
  if (up === 1 && down >= 2) {
    const base = f ? 'niece' : m ? 'nephew' : 'niece / nephew';
    if (down === 2) return base[0].toUpperCase() + base.slice(1);
    const greats = 'Great-'.repeat(down - 2);
    return `${greats}${base}`;
  }
  const degree = Math.min(up, down) - 1;
  const removed = Math.abs(up - down);
  const remText = removed === 0 ? '' : removed === 1 ? ' once removed' : removed === 2 ? ' twice removed' : ` ${removed}× removed`;
  return `${ordinal(degree)} cousin${remText}`;
}

/**
 * Find the closest relationship between `fromId` and `toId`.
 * Returns `{ label, steps }` where `steps` is `[{ id, edge }]` from `fromId` to `toId`,
 * or `null` if they aren't connected.
 */
export function findRelationship(g, fromId, toId) {
  if (!g.get(fromId) || !g.get(toId)) return null;
  if (fromId === toId) return { label: 'Same person', steps: [{ id: fromId, edge: null }] };

  const toPerson = g.get(toId);
  const toSex = toPerson?.private ? 'unknown' : toPerson?.sex;

  // 1. Check direct blood / adoptive / step lineage via lowest common ancestor.
  const ancestorsOf = (startId) => {
    const dist = new Map([[startId, { d: 0, path: [{ id: startId, edge: null }] }]]);
    const queue = [startId];
    while (queue.length) {
      const id = queue.shift();
      const cur = dist.get(id);
      for (const l of g.parentLinks(id)) {
        if (!dist.has(l.id)) {
          dist.set(l.id, { d: cur.d + 1, path: [...cur.path, { id: l.id, edge: 'parent' }] });
          queue.push(l.id);
        }
      }
    }
    return dist;
  };

  const ancA = ancestorsOf(fromId);
  const ancB = ancestorsOf(toId);
  let bestLca = null;
  for (const [id, infoA] of ancA) {
    const infoB = ancB.get(id);
    if (!infoB) continue;
    const score = infoA.d + infoB.d;
    if (!bestLca || score < bestLca.score) bestLca = { id, infoA, infoB, score };
  }
  if (bestLca) {
    const up = bestLca.infoA.d;
    const down = bestLca.infoB.d;
    let isHalf = false;
    if (up === 1 && down === 1) {
      const pA = g.parentsOf(fromId);
      const pB = g.parentsOf(toId);
      const shared = pA.filter((p) => pB.includes(p));
      if (pA.length >= 2 && pB.length >= 2 && shared.length === 1) isHalf = true;
    }
    const downSteps = [...bestLca.infoB.path].reverse().slice(1).map((s) => ({ id: s.id, edge: 'child' }));
    return {
      label: bloodLabel(up, down, toSex, isHalf),
      steps: [...bestLca.infoA.path, ...downSteps],
    };
  }

  // 2. General shortest path including partnerships.
  const prev = new Map([[fromId, null]]);
  const queue = [fromId];
  while (queue.length) {
    const id = queue.shift();
    if (id === toId) break;
    const neighbors = [
      ...g.partnersOf(id).map((n) => ({ id: n, edge: 'partner' })),
      ...g.parentsOf(id).map((n) => ({ id: n, edge: 'parent' })),
      ...g.childrenOf(id).map((n) => ({ id: n, edge: 'child' })),
    ];
    for (const nb of neighbors) {
      if (!prev.has(nb.id)) {
        prev.set(nb.id, { from: id, edge: nb.edge });
        queue.push(nb.id);
      }
    }
  }
  if (!prev.has(toId)) return null;

  const steps = [];
  for (let cur = toId; cur != null;) {
    const p = prev.get(cur);
    steps.unshift({ id: cur, edge: p ? p.edge : null });
    cur = p ? p.from : null;
  }
  const edges = steps.slice(1).map((s) => s.edge);
  const f = toSex === 'female';
  const m = toSex === 'male';
  let label;
  const sig = edges.join(',');
  if (sig === 'partner') {
    const u = g.unionBetween(fromId, toId);
    if (u?.kind === 'married') label = f ? 'Wife' : m ? 'Husband' : 'Spouse';
    else if (u?.kind === 'divorced') label = 'Former spouse';
    else if (u?.kind === 'separated') label = 'Separated partner';
    else if (u?.kind === 'widowed') label = f ? 'Late wife' : m ? 'Late husband' : 'Late spouse';
    else label = 'Partner';
  } else if (sig === 'partner,parent') {
    label = f ? 'Mother-in-law' : m ? 'Father-in-law' : 'Parent-in-law';
  } else if (sig === 'child,partner') {
    label = f ? 'Daughter-in-law' : m ? 'Son-in-law' : 'Child-in-law';
  } else if (sig === 'partner,parent,child' || sig === 'parent,child,partner') {
    label = f ? 'Sister-in-law' : m ? 'Brother-in-law' : 'Sibling-in-law';
  } else if (sig === 'parent,partner') {
    label = f ? 'Stepmother' : m ? 'Stepfather' : 'Step-parent';
  } else if (sig === 'partner,child') {
    label = f ? 'Stepdaughter' : m ? 'Stepson' : 'Stepchild';
  } else if (sig === 'parent,parent,child,partner') {
    label = f ? 'Aunt (by marriage)' : m ? 'Uncle (by marriage)' : 'Aunt / uncle (by marriage)';
  } else {
    label = `Related (${edges.length} steps)`;
  }
  return { label, steps };
}
