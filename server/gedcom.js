// Minimal GEDCOM 5.5.1 import/export: people, names, sex, birth, death,
// notes, partnerships and parent/child links. Enough to move a tree in and
// out of other genealogy software; anything we don't understand is skipped.

const SEX_OUT = { female: 'F', male: 'M', other: 'U', unknown: 'U' };
const SEX_IN = { F: 'female', M: 'male' };

function clean(value) {
  return String(value || '').replace(/[\r\n]+/g, ' ').replace(/@/g, '@@').trim();
}

function noteLines(level, text) {
  const out = [];
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  lines.forEach((line, i) => {
    const safe = line.replace(/@/g, '@@');
    // GEDCOM lines should stay under 255 chars; split long ones with CONC.
    const chunks = safe.match(/.{1,200}/g) || [''];
    chunks.forEach((chunk, j) => {
      if (i === 0 && j === 0) out.push(`${level} NOTE ${chunk}`);
      else out.push(`${level + 1} ${j === 0 ? 'CONT' : 'CONC'} ${chunk}`);
    });
  });
  return out;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** Turn a free-text date like "1952-03-04" into GEDCOM form when we can; otherwise pass it through. */
function toGedDate(text) {
  const t = String(text || '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
  m = /^(\d{4})-(\d{2})$/.exec(t);
  if (m) return `${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
  return clean(t).toUpperCase();
}

export function exportGedcom(db, siteName) {
  const people = db.prepare('SELECT * FROM people ORDER BY id').all();
  const links = db.prepare('SELECT parent_id, child_id, kind FROM parent_child').all();
  const unions = db.prepare('SELECT * FROM unions ORDER BY id').all();

  // Families: one per partnership, plus one per distinct set of parents that has no partnership.
  const fams = new Map();
  const famKey = (a, b) => (b == null ? `${a}` : `${Math.min(a, b)}-${Math.max(a, b)}`);
  const getFam = (a, b) => {
    const key = famKey(a, b);
    if (!fams.has(key)) fams.set(key, { id: fams.size + 1, partners: b == null ? [a] : [a, b], children: [], union: null });
    return fams.get(key);
  };
  for (const u of unions) getFam(u.partner1_id, u.partner2_id).union = u;
  const parentsOf = new Map();
  for (const l of links) {
    if (!parentsOf.has(l.child_id)) parentsOf.set(l.child_id, []);
    parentsOf.get(l.child_id).push(l);
  }
  for (const [childId, ps] of parentsOf) {
    const ids = ps.map((p) => p.parent_id).sort((a, b) => a - b);
    // Pair the first two parents; any extra (step/adoptive) parents get their own family.
    const fam = getFam(ids[0], ids[1] ?? null);
    fam.children.push({ id: childId, kind: ps.find((p) => p.parent_id === ids[0])?.kind || 'biological' });
    for (const extra of ids.slice(2)) {
      getFam(extra, null).children.push({ id: childId, kind: ps.find((p) => p.parent_id === extra).kind });
    }
  }

  const byPerson = new Map(people.map((p) => [p.id, p]));
  const famsAsSpouse = new Map();
  const famsAsChild = new Map();
  for (const fam of fams.values()) {
    for (const pid of fam.partners) {
      if (!famsAsSpouse.has(pid)) famsAsSpouse.set(pid, []);
      famsAsSpouse.get(pid).push(fam);
    }
    for (const c of fam.children) {
      if (!famsAsChild.has(c.id)) famsAsChild.set(c.id, []);
      famsAsChild.get(c.id).push({ fam, kind: c.kind });
    }
  }

  const out = [
    '0 HEAD',
    '1 SOUR MARROW_TREE',
    '2 NAME Marrow Tree',
    `1 DATE ${toGedDate(new Date().toISOString().slice(0, 10))}`,
    '1 GEDC',
    '2 VERS 5.5.1',
    '2 FORM LINEAGE-LINKED',
    '1 CHAR UTF-8',
    `1 NOTE ${clean(siteName)}`,
  ];

  for (const p of people) {
    out.push(`0 @I${p.id}@ INDI`);
    out.push(`1 NAME ${clean(p.given_names)} /${clean(p.surname)}/`.replace(/\s+\//, ' /').trim());
    if (p.given_names) out.push(`2 GIVN ${clean(p.given_names)}`);
    if (p.surname) out.push(`2 SURN ${clean(p.surname)}`);
    if (p.nickname) out.push(`2 NICK ${clean(p.nickname)}`);
    out.push(`1 SEX ${SEX_OUT[p.sex] || 'U'}`);
    if (p.birth_date || p.birth_place) {
      out.push('1 BIRT');
      if (p.birth_date) out.push(`2 DATE ${toGedDate(p.birth_date)}`);
      if (p.birth_place) out.push(`2 PLAC ${clean(p.birth_place)}`);
    }
    if (!p.is_living || p.death_date || p.death_place) {
      if (p.death_date || p.death_place) {
        out.push('1 DEAT');
        if (p.death_date) out.push(`2 DATE ${toGedDate(p.death_date)}`);
        if (p.death_place) out.push(`2 PLAC ${clean(p.death_place)}`);
      } else {
        out.push('1 DEAT Y');
      }
    }
    if (p.bio) out.push(...noteLines(1, p.bio));
    for (const { fam, kind } of famsAsChild.get(p.id) || []) {
      out.push(`1 FAMC @F${fam.id}@`);
      if (kind && kind !== 'biological') out.push(`2 PEDI ${kind === 'adopted' ? 'adopted' : kind === 'foster' ? 'foster' : 'birth'}`);
    }
    for (const fam of famsAsSpouse.get(p.id) || []) out.push(`1 FAMS @F${fam.id}@`);
  }

  for (const fam of fams.values()) {
    out.push(`0 @F${fam.id}@ FAM`);
    const [a, b] = fam.partners.map((id) => byPerson.get(id)).filter(Boolean);
    // GEDCOM 5.5.1 wants HUSB/WIFE; use sex where known, otherwise order.
    let husb = a;
    let wife = b;
    if (a && b && (a.sex === 'female' || b.sex === 'male')) [husb, wife] = [b, a];
    if (!b && a && a.sex === 'female') [husb, wife] = [null, a];
    if (husb) out.push(`1 HUSB @I${husb.id}@`);
    if (wife) out.push(`1 WIFE @I${wife.id}@`);
    for (const c of fam.children) out.push(`1 CHIL @I${c.id}@`);
    const u = fam.union;
    if (u && (u.kind !== 'partner' || u.start_date || u.place)) {
      out.push('1 MARR');
      if (u.start_date) out.push(`2 DATE ${toGedDate(u.start_date)}`);
      if (u.place) out.push(`2 PLAC ${clean(u.place)}`);
    }
    if (u && u.kind === 'divorced') {
      out.push('1 DIV');
      if (u.end_date) out.push(`2 DATE ${toGedDate(u.end_date)}`);
    }
  }
  out.push('0 TRLR');
  return out.join('\r\n') + '\r\n';
}

/** Parse GEDCOM text into a tree of { tag, xref, value, children }. */
export function parseGedcom(text) {
  const root = { children: [] };
  const stack = [{ level: -1, node: root }];
  const lines = String(text).replace(/^﻿/, '').split(/\r\n|\r|\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^(\d+)\s+(?:(@[^@]+@)\s+)?(\S+)(?:\s(.*))?$/.exec(line);
    if (!m) continue;
    const level = Number(m[1]);
    const node = { tag: m[3].toUpperCase(), xref: m[2] || null, value: (m[4] ?? '').replace(/@@/g, '@'), children: [] };
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    const parent = stack[stack.length - 1]?.node || root;
    if (node.tag === 'CONT') {
      parent.value += '\n' + node.value;
      continue;
    }
    if (node.tag === 'CONC') {
      parent.value += node.value;
      continue;
    }
    parent.children.push(node);
    stack.push({ level, node });
  }
  return root.children;
}

const child = (node, tag) => node.children.find((c) => c.tag === tag);
const childValue = (node, tag) => child(node, tag)?.value?.trim() || '';

function fromGedDate(text) {
  const t = String(text || '').trim();
  const m = /^(\d{1,2}) ([A-Z]{3}) (\d{4})$/i.exec(t);
  if (m && MONTHS.includes(m[2].toUpperCase())) {
    return `${m[3]}-${String(MONTHS.indexOf(m[2].toUpperCase()) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  const y = /^([A-Z]{3}) (\d{4})$/i.exec(t);
  if (y && MONTHS.includes(y[1].toUpperCase())) return `${y[2]}-${String(MONTHS.indexOf(y[1].toUpperCase()) + 1).padStart(2, '0')}`;
  // Keep qualifiers like "ABT 1890" readable.
  return t.replace(/\b(ABT|ABOUT|BEF|AFT|EST|CAL)\b/gi, (w) => ({ ABT: 'about', ABOUT: 'about', BEF: 'before', AFT: 'after', EST: 'about', CAL: 'about' })[w.toUpperCase()]);
}

export function importGedcom(db, text, { userId, visibility }) {
  const records = parseGedcom(text);
  const notes = new Map(records.filter((r) => r.tag === 'NOTE' && r.xref).map((r) => [r.xref, r.value]));
  const ids = new Map();
  const insertPerson = db.prepare(`
    INSERT INTO people (given_names, surname, nickname, sex, birth_date, birth_place, death_date, death_place,
                        is_living, bio, visibility, created_by, updated_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const thisYear = new Date().getFullYear();
  let firstId = null;
  let peopleCount = 0;

  for (const r of records.filter((x) => x.tag === 'INDI' && x.xref)) {
    const name = child(r, 'NAME');
    let given = name ? childValue(name, 'GIVN') : '';
    let surname = name ? childValue(name, 'SURN') : '';
    if (name && (!given || !surname)) {
      const m = /^([^/]*)\/([^/]*)\/?(.*)$/.exec(name.value);
      if (m) {
        given ||= `${m[1]} ${m[3]}`.trim();
        surname ||= m[2].trim();
      } else {
        given ||= name.value.trim();
      }
    }
    const nick = name ? childValue(name, 'NICK') : '';
    const birt = child(r, 'BIRT');
    const deat = child(r, 'DEAT');
    const birthDate = birt ? fromGedDate(childValue(birt, 'DATE')) : '';
    const yearMatch = /\b(\d{4})\b/.exec(birthDate);
    const presumedDead = yearMatch && thisYear - Number(yearMatch[1]) > 110;
    const bio = r.children
      .filter((c) => c.tag === 'NOTE')
      .map((c) => (/^@[^@]+@$/.test(c.value) ? notes.get(c.value) || '' : c.value))
      .filter(Boolean)
      .join('\n\n');
    const res = insertPerson.run(
      given.slice(0, 200), surname.slice(0, 200), nick.slice(0, 100),
      SEX_IN[childValue(r, 'SEX').toUpperCase()] || 'unknown',
      birthDate.slice(0, 60), birt ? childValue(birt, 'PLAC').slice(0, 300) : '',
      deat ? fromGedDate(childValue(deat, 'DATE')).slice(0, 60) : '', deat ? childValue(deat, 'PLAC').slice(0, 300) : '',
      deat || presumedDead ? 0 : 1,
      bio.slice(0, 20000), visibility, userId, userId,
    );
    const id = Number(res.lastInsertRowid);
    ids.set(r.xref, id);
    firstId ??= id;
    peopleCount++;
  }

  const insertLink = db.prepare('INSERT OR IGNORE INTO parent_child (parent_id, child_id, kind) VALUES (?, ?, ?)');
  const insertUnion = db.prepare(`INSERT OR IGNORE INTO unions (partner1_id, partner2_id, kind, start_date, end_date, place) VALUES (?, ?, ?, ?, ?, ?)`);
  const indis = new Map(records.filter((x) => x.tag === 'INDI' && x.xref).map((r) => [r.xref, r]));
  let familyCount = 0;

  for (const f of records.filter((x) => x.tag === 'FAM' && x.xref)) {
    const partners = f.children
      .filter((c) => c.tag === 'HUSB' || c.tag === 'WIFE')
      .map((c) => ids.get(c.value.trim()))
      .filter((x) => x != null);
    const uniquePartners = [...new Set(partners)];
    const children = f.children.filter((c) => c.tag === 'CHIL').map((c) => c.value.trim());
    familyCount++;
    if (uniquePartners.length >= 2) {
      const marr = child(f, 'MARR');
      const div = child(f, 'DIV');
      insertUnion.run(
        uniquePartners[0], uniquePartners[1], div ? 'divorced' : marr ? 'married' : 'partner',
        marr ? fromGedDate(childValue(marr, 'DATE')).slice(0, 60) : '',
        div ? fromGedDate(childValue(div, 'DATE')).slice(0, 60) : '',
        marr ? childValue(marr, 'PLAC').slice(0, 300) : '',
      );
    }
    for (const cx of children) {
      const cid = ids.get(cx);
      if (cid == null) continue;
      // Look for a pedigree type on the child's FAMC pointing back here.
      const famc = indis.get(cx)?.children.find((c) => c.tag === 'FAMC' && c.value.trim() === f.xref);
      const pedi = famc ? childValue(famc, 'PEDI').toLowerCase() : '';
      const kind = pedi === 'adopted' ? 'adopted' : pedi === 'foster' ? 'foster' : 'biological';
      for (const pid of uniquePartners) if (pid !== cid) insertLink.run(pid, cid, kind);
    }
  }
  return { people: peopleCount, families: familyCount, firstId };
}
