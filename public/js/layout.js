// "Hourglass" layout centred on one person: ancestors fan out above,
// partners and siblings sit alongside, descendants spread out below.
// Everything is positioned relative to the focus card at (0, 0).

export const CARD_W = 184;
export const CARD_H = 76;
const GAP_X = 28;        // between unrelated cards in a row
const GAP_COUPLE = 24;   // between partners
export const ROW = CARD_H + 84;

export function layoutHourglass(g, focusId, { up = 3, down = 3 } = {}) {
  const nodes = [];
  const lines = [];
  const seenKeys = new Map();
  const keyFor = (id) => {
    const n = (seenKeys.get(id) || 0) + 1;
    seenKeys.set(id, n);
    return n === 1 ? String(id) : `${id}~${n}`;
  };
  const addNode = (id, x, y, role, more = {}) => {
    const node = { key: keyFor(id), id, x, y, role, more };
    nodes.push(node);
    return node;
  };
  const addLine = (kind, segs) => lines.push({ kind, segs });

  // ------------------------------------------------------------ descendants

  const expanded = new Set();

  function measureDesc(id, depth) {
    const coParents = g.coParentsOf(id);
    const kids = g.childrenOf(id);
    const canExpand = depth < down && !expanded.has(id);
    if (canExpand) expanded.add(id);

    // Partners alternate right, left, right… so each sits next to the person.
    const right = [];
    const left = [];
    coParents.forEach((pid, i) => (i % 2 === 0 ? right : left).push(pid));
    const row = [...left.reverse(), id, ...right];

    const groups = [];
    if (canExpand && kids.length) {
      const used = new Set();
      for (const pid of coParents) {
        const ks = kids.filter((k) => !used.has(k) && g.parentsOf(k).includes(pid));
        ks.forEach((k) => used.add(k));
        if (ks.length) groups.push({ partner: pid, kids: ks });
      }
      const rest = kids.filter((k) => !used.has(k));
      if (rest.length) groups.push({ partner: null, kids: rest });
      // Order groups by where their other parent sits so connectors don't cross.
      const slot = (grp) => row.indexOf(grp.partner ?? id) + (grp.partner == null ? 0 : 0.1);
      groups.sort((a, b) => slot(a) - slot(b));
      for (const grp of groups) grp.blocks = grp.kids.map((k) => measureDesc(k, depth + 1));
    }
    const rowWidth = row.length * CARD_W + (row.length - 1) * GAP_COUPLE;
    let kidsWidth = 0;
    groups.forEach((grp, gi) => {
      grp.blocks.forEach((b, bi) => {
        kidsWidth += b.width + (bi > 0 ? GAP_X : 0);
      });
      if (gi > 0) kidsWidth += GAP_X * 1.5;
    });
    return {
      id, row, groups, rowWidth, kidsWidth,
      width: Math.max(rowWidth, kidsWidth),
      moreDown: !canExpand && kids.length > 0,
    };
  }

  /** Place a descendant block whose left edge is `left`; returns the person's card centre. */
  function placeDesc(block, left, y, role) {
    const center = left + block.width / 2;
    const pos = new Map();
    let x = center - block.rowWidth / 2 + CARD_W / 2;
    for (const pid of block.row) {
      pos.set(pid, x);
      if (pid === block.id) addNode(pid, x, y, role, { down: block.moreDown });
      else addNode(pid, x, y, 'partner', { up: g.parentsOf(pid).length > 0 });
      x += CARD_W + GAP_COUPLE;
    }
    const me = pos.get(block.id);
    for (const pid of block.row) {
      if (pid === block.id) continue;
      const u = g.unionBetween(block.id, pid);
      const kind = !u ? 'coparent' : ['divorced', 'separated'].includes(u.kind) ? 'union-ended' : 'union';
      addLine(kind, [[me, y + CARD_H / 2, pos.get(pid), y + CARD_H / 2]]);
    }

    let cx = center - block.kidsWidth / 2;
    const childY = y + ROW;
    block.groups.forEach((grp, gi) => {
      if (gi > 0) cx += GAP_X * 1.5;
      const centers = grp.blocks.map((b, bi) => {
        if (bi > 0) cx += GAP_X;
        const c = placeDesc(b, cx, childY, 'desc');
        cx += b.width;
        return c;
      });
      const ox = grp.partner != null ? (me + pos.get(grp.partner)) / 2 : me;
      const oy = grp.partner != null ? y + CARD_H / 2 : y + CARD_H;
      const busY = y + CARD_H + (ROW - CARD_H) / 2 + (gi - (block.groups.length - 1) / 2) * 10;
      const lo = Math.min(ox, ...centers);
      const hi = Math.max(ox, ...centers);
      const segs = [[ox, oy, ox, busY]];
      if (hi - lo > 0.5) segs.push([lo, busY, hi, busY]);
      for (const c of centers) segs.push([c, busY, c, childY]);
      addLine('child', segs);
    });
    return me;
  }

  // ------------------------------------------------------------ ancestors

  const ancExpanded = new Set();

  function measureAnc(id, depth) {
    const parentIds = g.parentsOf(id).slice(0, 2);
    const canExpand = depth < up && !ancExpanded.has(id);
    if (canExpand) ancExpanded.add(id);
    const blocks = canExpand ? parentIds.map((p) => measureAnc(p, depth + 1)) : [];
    const sum = blocks.reduce((s, b) => s + b.width, 0) + Math.max(0, blocks.length - 1) * GAP_X;
    return { id, blocks, width: Math.max(CARD_W, sum), moreUp: !canExpand && parentIds.length > 0 };
  }

  function placeAnc(block, left, y) {
    let cx;
    if (!block.blocks.length) {
      cx = left + block.width / 2;
    } else {
      const sum = block.blocks.reduce((s, b) => s + b.width, 0) + (block.blocks.length - 1) * GAP_X;
      let lx = left + (block.width - sum) / 2;
      const centers = block.blocks.map((b) => {
        const c = placeAnc(b, lx, y - ROW);
        lx += b.width + GAP_X;
        return c;
      });
      cx = centers.length === 2 ? (centers[0] + centers[1]) / 2 : centers[0];
      connectParents(block.blocks.map((b) => b.id), centers, y - ROW, [cx], y);
    }
    addNode(block.id, cx, y, 'anc', { up: block.moreUp });
    return cx;
  }

  /** Draw the line between up to two parents and drop it to one or more children. */
  function connectParents(parentIds, centers, parentY, childCenters, childY) {
    let ox = centers[0];
    let oy = parentY + CARD_H;
    if (centers.length === 2) {
      const u = g.unionBetween(parentIds[0], parentIds[1]);
      const kind = !u ? 'coparent' : ['divorced', 'separated'].includes(u.kind) ? 'union-ended' : 'union';
      addLine(kind, [[centers[0], parentY + CARD_H / 2, centers[1], parentY + CARD_H / 2]]);
      ox = (centers[0] + centers[1]) / 2;
      oy = parentY + CARD_H / 2;
    }
    const busY = childY - (ROW - CARD_H) / 2;
    const lo = Math.min(ox, ...childCenters);
    const hi = Math.max(ox, ...childCenters);
    const segs = [[ox, oy, ox, busY]];
    if (hi - lo > 0.5) segs.push([lo, busY, hi, busY]);
    for (const c of childCenters) segs.push([c, busY, c, childY]);
    addLine('child', segs);
  }

  // ------------------------------------------------------------ assemble

  const shift = (fromNode, fromLine, dx) => {
    for (let i = fromNode; i < nodes.length; i++) nodes[i].x += dx;
    for (let i = fromLine; i < lines.length; i++) {
      for (const s of lines[i].segs) {
        s[0] += dx;
        s[2] += dx;
      }
    }
  };

  // Focus, partners and descendants. Shift so the focus card is centred on x = 0.
  let n0 = nodes.length;
  let l0 = lines.length;
  ancExpanded.add(focusId);
  const desc = measureDesc(focusId, 0);
  const focusX = placeDesc(desc, 0, 0, 'focus');
  shift(n0, l0, -focusX);
  const rowXs = nodes.filter((n) => n.y === 0).map((n) => n.x);
  const rowLeft = Math.min(...rowXs);
  const rowRight = Math.max(...rowXs);

  // Siblings: older on the left, younger on the right.
  const siblings = g.siblingsOf(focusId);
  const older = siblings.filter((s) => g.byBirth(s, focusId) < 0);
  const younger = siblings.filter((s) => g.byBirth(s, focusId) >= 0);
  const sibCenters = [];
  older.reverse().forEach((s, i) => {
    const x = rowLeft - (i + 1) * (CARD_W + GAP_X);
    addNode(s, x, 0, 'sibling', { down: g.childrenOf(s).length > 0 });
    sibCenters.push(x);
  });
  younger.forEach((s, i) => {
    const x = rowRight + (i + 1) * (CARD_W + GAP_X);
    addNode(s, x, 0, 'sibling', { down: g.childrenOf(s).length > 0 });
    sibCenters.push(x);
  });

  // Parents and their ancestors, centred over the focus.
  const parentIds = g.parentsOf(focusId).slice(0, 2);
  if (up > 0 && parentIds.length) {
    n0 = nodes.length;
    l0 = lines.length;
    const blocks = parentIds.map((p) => measureAnc(p, 1));
    let lx = 0;
    const centers = blocks.map((b) => {
      const c = placeAnc(b, lx, -ROW);
      lx += b.width + GAP_X;
      return c;
    });
    const mid = centers.length === 2 ? (centers[0] + centers[1]) / 2 : centers[0];
    shift(n0, l0, -mid);
    const shifted = centers.map((c) => c - mid);
    connectParents(parentIds, shifted, -ROW, [0, ...sibCenters], 0);
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x - CARD_W / 2);
    maxX = Math.max(maxX, n.x + CARD_W / 2);
    minY = Math.min(minY, n.y);
    maxY = Math.max(maxY, n.y + CARD_H);
  }
  return { nodes, lines, bounds: { minX, minY, maxX, maxY } };
}

export function linePath(segs) {
  return segs.map(([x1, y1, x2, y2]) => `M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`).join('');
}
