import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getSettings, setSetting, tx } from './db.js';
import {
  hashPassword, verifyPassword, burnPasswordCheck, newToken, sha256,
  validatePassword, validateUsername, RateLimiter,
} from './auth.js';
import {
  HttpError, fail, sendJson, readJson, parseCookies, cookie, serveStatic,
} from './http.js';
import { exportGedcom, importGedcom } from './gedcom.js';

const SESSION_COOKIE = 'mt_session';
const USER_SESSION_DAYS = 30;
const GUEST_SESSION_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

const PERSON_TEXT_FIELDS = {
  given_names: 200, surname: 200, nickname: 100, birth_date: 60, birth_place: 300,
  death_date: 60, death_place: 300, bio: 20000,
};
const SEXES = ['female', 'male', 'other', 'unknown'];
const VISIBILITIES = ['public', 'family'];
const ROLES = ['admin', 'editor', 'viewer'];
const PARENT_KINDS = ['biological', 'adopted', 'step', 'foster'];
const UNION_KINDS = ['married', 'partner', 'divorced', 'separated', 'widowed'];

/**
 * Build the request handler.
 * options: { db, dataDir, publicDir, setupCode, secureCookies, trustProxy, log }
 */
export function createApp(options) {
  const { db, dataDir, publicDir } = options;
  const log = options.log || (() => {});
  const photoDir = path.join(dataDir, 'photos');
  fs.mkdirSync(photoDir, { recursive: true });
  const loginLimiter = new RateLimiter({ max: 10, windowMs: 15 * 60 * 1000 });
  const unlockLimiter = new RateLimiter({ max: 20, windowMs: 15 * 60 * 1000 });

  const q = (sql) => db.prepare(sql);

  // ---------------------------------------------------------------- sessions

  function clientIp(req) {
    if (options.trustProxy) {
      const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      if (fwd) return fwd;
    }
    return req.socket.remoteAddress || 'unknown';
  }

  function isSecure(req) {
    if (options.secureCookies === true) return true;
    if (options.secureCookies === false) return false;
    if (req.socket.encrypted) return true;
    return options.trustProxy && String(req.headers['x-forwarded-proto'] || '').startsWith('https');
  }

  function startSession(ctx, kind, userId) {
    const token = newToken();
    const days = kind === 'user' ? USER_SESSION_DAYS : GUEST_SESSION_DAYS;
    const expires = new Date(Date.now() + days * DAY).toISOString();
    q('INSERT INTO sessions (id, user_id, kind, expires_at) VALUES (?, ?, ?, ?)').run(sha256(token), userId ?? null, kind, expires);
    ctx.setCookie(cookie(SESSION_COOKIE, token, { maxAge: days * 86400, secure: isSecure(ctx.req) }));
  }

  function endSession(ctx) {
    if (ctx.sessionId) q('DELETE FROM sessions WHERE id = ?').run(ctx.sessionId);
    ctx.setCookie(cookie(SESSION_COOKIE, '', { maxAge: 0, secure: isSecure(ctx.req) }));
  }

  function loadSession(ctx) {
    const token = parseCookies(ctx.req.headers.cookie)[SESSION_COOKIE];
    if (!token) return;
    const id = sha256(token);
    const row = q(`
      SELECT s.id, s.kind, s.expires_at, u.id AS user_id, u.username, u.display_name, u.role, u.person_id
      FROM sessions s LEFT JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND s.expires_at > ?`).get(id, new Date().toISOString());
    if (!row) return;
    if (row.kind === 'user' && !row.user_id) return;
    ctx.sessionId = row.id;
    if (row.kind === 'user') {
      ctx.user = { id: row.user_id, username: row.username, display_name: row.display_name, role: row.role, person_id: row.person_id };
    } else {
      ctx.guest = true;
    }
    // Sliding expiry: refresh sessions that are past half their life.
    const days = row.kind === 'user' ? USER_SESSION_DAYS : GUEST_SESSION_DAYS;
    if (Date.parse(row.expires_at) - Date.now() < (days / 2) * DAY) {
      q('UPDATE sessions SET expires_at = ? WHERE id = ?').run(new Date(Date.now() + days * DAY).toISOString(), id);
      ctx.setCookie(cookie(SESSION_COOKIE, token, { maxAge: days * 86400, secure: isSecure(ctx.req) }));
    }
  }

  // Clean up expired sessions now and then.
  const sweep = setInterval(() => {
    try {
      q('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
      q('DELETE FROM invites WHERE used_at IS NULL AND expires_at <= ?').run(new Date(Date.now() - 30 * DAY).toISOString());
    } catch (err) {
      log('session sweep failed', err);
    }
  }, 60 * 60 * 1000);
  sweep.unref();

  // ---------------------------------------------------------------- access

  const isFamily = (ctx) => !!ctx.user;
  const canEdit = (ctx) => !!ctx.user && (ctx.user.role === 'admin' || ctx.user.role === 'editor');
  const isAdmin = (ctx) => !!ctx.user && ctx.user.role === 'admin';

  function canView(ctx) {
    if (ctx.user) return true;
    const access = ctx.settings.access;
    if (access === 'public') return true;
    if (access === 'password') return !!ctx.guest;
    return false;
  }

  function requireView(ctx) {
    if (canView(ctx)) return;
    fail(401, ctx.settings.access === 'password' ? 'This tree is password protected.' : 'Please sign in to view this tree.', {
      locked: ctx.settings.access,
    });
  }
  function requireUser(ctx) {
    if (!ctx.user) fail(401, 'Please sign in.');
  }
  function requireEditor(ctx) {
    requireUser(ctx);
    if (!canEdit(ctx)) fail(403, 'Your account can view the tree but not change it. Ask an admin for editor access.');
  }
  function requireAdmin(ctx) {
    requireUser(ctx);
    if (!isAdmin(ctx)) fail(403, 'Only admins can do that.');
  }
  // The person who created an entry (or an admin) decides who may see it.
  const owns = (ctx, createdBy) => isAdmin(ctx) || (!!ctx.user && createdBy != null && createdBy === ctx.user.id);

  // ---------------------------------------------------------------- serialisers

  function photoRows(where = '', ...params) {
    return q(`
      SELECT p.*,
        (p.visibility = 'public' AND NOT EXISTS (
          SELECT 1 FROM photo_people pp JOIN people x ON x.id = pp.person_id
          WHERE pp.photo_id = p.id AND x.visibility <> 'public')) AS public_ok
      FROM photos p ${where}`).all(...params);
  }

  const photoVisible = (ctx, photo) => isFamily(ctx) || !!photo.public_ok;
  const photoUrls = (photo) => ({ thumb: `/media/${photo.file_key}/thumb`, full: `/media/${photo.file_key}/full` });

  function personOut(ctx, p, photosById) {
    if (!isFamily(ctx) && p.visibility !== 'public') return { id: p.id, private: true };
    const photo = p.photo_id != null ? photosById.get(p.photo_id) : null;
    const out = {
      id: p.id,
      given_names: p.given_names,
      surname: p.surname,
      nickname: p.nickname,
      sex: p.sex,
      birth_date: p.birth_date,
      birth_place: p.birth_place,
      death_date: p.death_date,
      death_place: p.death_place,
      is_living: !!p.is_living,
      bio: p.bio,
      visibility: p.visibility,
      photo: photo && photoVisible(ctx, photo) ? photoUrls(photo).thumb : null,
    };
    if (isFamily(ctx)) {
      out.created_by = p.created_by;
      out.can_manage = owns(ctx, p.created_by);
      out.updated_at = p.updated_at;
    }
    return out;
  }

  function photoOut(ctx, photo, tags, userNames) {
    const out = {
      id: photo.id,
      ...photoUrls(photo),
      width: photo.width,
      height: photo.height,
      caption: photo.caption,
      taken_date: photo.taken_date,
      visibility: photo.visibility,
      people: tags,
    };
    if (isFamily(ctx)) {
      out.public_ok = !!photo.public_ok;
      out.uploaded_by = photo.uploaded_by;
      out.uploaded_by_name = userNames.get(photo.uploaded_by) || null;
      out.can_manage = owns(ctx, photo.uploaded_by);
      out.created_at = photo.created_at;
    }
    return out;
  }

  function getPerson(id) {
    const p = q('SELECT * FROM people WHERE id = ?').get(Number(id));
    if (!p) fail(404, 'That person could not be found.');
    return p;
  }

  function cleanPersonInput(body, { partial }) {
    const out = {};
    for (const [field, max] of Object.entries(PERSON_TEXT_FIELDS)) {
      if (body[field] === undefined) continue;
      if (body[field] !== null && typeof body[field] !== 'string') fail(400, `${field} must be text.`);
      const value = String(body[field] ?? '').trim();
      if (value.length > max) fail(400, `${field.replace('_', ' ')} is too long.`);
      out[field] = field === 'bio' ? value.replace(/\r\n/g, '\n') : value.replace(/\s+/g, ' ');
    }
    if (body.sex !== undefined) {
      if (!SEXES.includes(body.sex)) fail(400, 'Unknown value for sex.');
      out.sex = body.sex;
    }
    if (body.is_living !== undefined) out.is_living = body.is_living ? 1 : 0;
    if (body.visibility !== undefined) {
      if (!VISIBILITIES.includes(body.visibility)) fail(400, 'Visibility must be "public" or "family".');
      out.visibility = body.visibility;
    }
    if (!partial && !out.given_names && !out.surname && !out.nickname) fail(400, 'Please give at least a first name or surname.');
    // A recorded death means not living.
    if ((out.death_date || out.death_place) && out.is_living === undefined) out.is_living = 0;
    return out;
  }

  // ---------------------------------------------------------------- relationships

  function isAncestor(ancestorId, personId) {
    // Walk up from personId; true if we meet ancestorId.
    const seen = new Set();
    const stack = [personId];
    const parentsOf = q('SELECT parent_id FROM parent_child WHERE child_id = ?');
    while (stack.length) {
      const id = stack.pop();
      if (id === ancestorId) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const r of parentsOf.all(id)) stack.push(r.parent_id);
    }
    return false;
  }

  function addParent(parentId, childId, kind = 'biological') {
    if (parentId === childId) fail(400, 'Someone cannot be their own parent.');
    if (!PARENT_KINDS.includes(kind)) fail(400, 'Unknown parent type.');
    getPerson(parentId);
    getPerson(childId);
    if (q('SELECT 1 FROM parent_child WHERE parent_id = ? AND child_id = ?').get(parentId, childId)) return;
    if (isAncestor(childId, parentId)) fail(400, 'That would make someone their own ancestor.');
    if (kind === 'biological') {
      const n = q("SELECT COUNT(*) AS n FROM parent_child WHERE child_id = ? AND kind = 'biological'").get(childId).n;
      if (n >= 2) fail(400, 'This person already has two biological parents. Use “adopted”, “step” or “foster” for others.');
    }
    q('INSERT INTO parent_child (parent_id, child_id, kind) VALUES (?, ?, ?)').run(parentId, childId, kind);
  }

  function addUnion(aId, bId, fields = {}) {
    if (aId === bId) fail(400, 'Someone cannot be their own partner.');
    getPerson(aId);
    getPerson(bId);
    const existing = q(`SELECT id FROM unions WHERE min(partner1_id, partner2_id) = min(?, ?) AND max(partner1_id, partner2_id) = max(?, ?)`)
      .get(aId, bId, aId, bId);
    if (existing) return existing.id;
    const kind = fields.kind || 'married';
    if (!UNION_KINDS.includes(kind)) fail(400, 'Unknown relationship type.');
    const r = q('INSERT INTO unions (partner1_id, partner2_id, kind, start_date, end_date, place) VALUES (?, ?, ?, ?, ?, ?)')
      .run(aId, bId, kind, str(fields.start_date, 60), str(fields.end_date, 60), str(fields.place, 300));
    return Number(r.lastInsertRowid);
  }

  /**
   * Connect `personId` to `rel.of` in the way described by rel.as:
   *   child   – personId is a child of rel.of (and of rel.other_parent, if given)
   *   parent  – personId is a parent of rel.of (and partner of rel.partner_of, if given)
   *   partner – personId is a partner of rel.of
   *   sibling – personId shares rel.of's parents
   */
  function applyRelation(personId, rel) {
    const of = Number(rel.of);
    if (!Number.isInteger(of)) fail(400, 'Missing the person to connect to.');
    const kind = rel.kind;
    switch (rel.as) {
      case 'child': {
        addParent(of, personId, kind || 'biological');
        if (rel.other_parent) addParent(Number(rel.other_parent), personId, kind || 'biological');
        break;
      }
      case 'parent': {
        addParent(personId, of, kind || 'biological');
        if (rel.partner_of) addUnion(personId, Number(rel.partner_of), { kind: 'married' });
        break;
      }
      case 'partner': {
        addUnion(personId, of, { kind: kind || 'married' });
        break;
      }
      case 'sibling': {
        const parents = q('SELECT parent_id, kind FROM parent_child WHERE child_id = ?').all(of);
        if (!parents.length) fail(400, 'Siblings are connected through parents. Add a parent first.');
        for (const p of parents) addParent(p.parent_id, personId, p.kind);
        break;
      }
      default:
        fail(400, 'Unknown relationship.');
    }
  }

  // ---------------------------------------------------------------- photos

  const JPEG = (buf) => buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;

  function decodeImage(dataUrl, label) {
    if (typeof dataUrl !== 'string') fail(400, `Missing ${label} image.`);
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!m) fail(400, `The ${label} image must be a JPEG.`);
    const buf = Buffer.from(m[1], 'base64');
    if (!JPEG(buf)) fail(400, `The ${label} image is not a valid JPEG.`);
    return buf;
  }

  const photoFile = (key, size) => path.join(photoDir, `${key}.${size}.jpg`);

  function deletePhotoFiles(key) {
    for (const size of ['full', 'thumb']) fs.rm(photoFile(key, size), { force: true }, () => {});
  }

  function setPhotoTags(photoId, ids) {
    q('DELETE FROM photo_people WHERE photo_id = ?').run(photoId);
    const ins = q('INSERT OR IGNORE INTO photo_people (photo_id, person_id) VALUES (?, ?)');
    for (const id of ids) {
      getPerson(id);
      ins.run(photoId, id);
    }
  }

  function cleanIds(list) {
    if (list === undefined) return undefined;
    if (!Array.isArray(list) || list.length > 200) fail(400, 'Expected a list of people.');
    return [...new Set(list.map(Number).filter(Number.isInteger))];
  }

  // ---------------------------------------------------------------- routes

  const routes = [];
  const route = (method, pattern, handler) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
    routes.push({ method, re, keys, handler });
  };

  route('GET', '/healthz', () => ({ ok: true }));

  route('GET', '/api/session', (ctx) => {
    const s = ctx.settings;
    const needsSetup = q('SELECT COUNT(*) AS n FROM users').get().n === 0;
    let home = s.home_person_id ? Number(s.home_person_id) : null;
    if (ctx.user?.person_id) home = ctx.user.person_id;
    return {
      site: { name: s.site_name, access: s.access, default_visibility: s.default_visibility, home_person_id: home },
      needs_setup: needsSetup,
      user: ctx.user || null,
      guest: !!ctx.guest,
      can_view: canView(ctx),
      can_edit: canEdit(ctx),
    };
  });

  route('POST', '/api/setup', async (ctx) => {
    const body = await readJson(ctx.req);
    if (q('SELECT COUNT(*) AS n FROM users').get().n > 0) fail(409, 'This tree has already been set up.');
    const code = String(body.setup_code || '').trim().toUpperCase();
    const expected = String(options.setupCode || '').toUpperCase();
    const key = `setup|${clientIp(ctx.req)}`;
    if (unlockLimiter.isBlocked(key)) fail(429, 'Too many attempts. Please wait a few minutes and try again.');
    if (!expected || code.length !== expected.length ||
        !crypto.timingSafeEqual(Buffer.from(code), Buffer.from(expected))) {
      unlockLimiter.fail(key);
      fail(403, 'That setup code is not right. Look for it in the server logs.');
    }
    const err = validateUsername(body.username) || validatePassword(body.password);
    if (err) fail(400, err);
    const name = str(body.display_name, 100) || body.username;
    let userId;
    tx(db, () => {
      const r = q("INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, 'admin')")
        .run(body.username, name, hashPassword(body.password));
      userId = Number(r.lastInsertRowid);
      if (body.site_name) setSetting(db, 'site_name', str(body.site_name, 100));
      if (['public', 'password', 'private'].includes(body.access)) setSetting(db, 'access', body.access);
    });
    startSession(ctx, 'user', userId);
    log(`setup complete: admin "${body.username}" created`);
    return { ok: true };
  });

  route('POST', '/api/login', async (ctx) => {
    const body = await readJson(ctx.req);
    const username = String(body.username || '').trim();
    const key = `${clientIp(ctx.req)}|${username.toLowerCase()}`;
    if (loginLimiter.isBlocked(key)) fail(429, 'Too many attempts. Please wait a few minutes and try again.');
    const user = q('SELECT * FROM users WHERE username = ?').get(username);
    if (!user) burnPasswordCheck(body.password || '');
    if (!user || !verifyPassword(body.password || '', user.password_hash)) {
      loginLimiter.fail(key);
      fail(401, 'That username and password don’t match.');
    }
    loginLimiter.reset(key);
    if (ctx.sessionId) q('DELETE FROM sessions WHERE id = ?').run(ctx.sessionId);
    q("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(user.id);
    startSession(ctx, 'user', user.id);
    return { ok: true };
  });

  route('POST', '/api/logout', (ctx) => {
    endSession(ctx);
    return { ok: true };
  });

  route('POST', '/api/unlock', async (ctx) => {
    const body = await readJson(ctx.req);
    if (ctx.settings.access !== 'password') fail(400, 'This tree does not use a site password.');
    const key = clientIp(ctx.req);
    if (unlockLimiter.isBlocked(key)) fail(429, 'Too many attempts. Please wait a few minutes and try again.');
    if (!verifyPassword(String(body.password || ''), ctx.settings.site_password_hash)) {
      unlockLimiter.fail(key);
      fail(401, 'That password is not right.');
    }
    unlockLimiter.reset(key);
    startSession(ctx, 'guest', null);
    return { ok: true };
  });

  // ---- the whole graph, redacted for the viewer

  route('GET', '/api/tree', (ctx) => {
    requireView(ctx);
    const photos = new Map(photoRows().map((p) => [p.id, p]));
    const rawPeople = q('SELECT * FROM people ORDER BY id').all();
    const visible = new Map(rawPeople.map((p) => [p.id, isFamily(ctx) || p.visibility === 'public']));
    const people = rawPeople.map((p) => personOut(ctx, p, photos));
    const parents = q('SELECT parent_id, child_id, kind FROM parent_child').all().map((r) => [r.parent_id, r.child_id, r.kind]);
    const unions = q('SELECT * FROM unions ORDER BY id').all().map((u) => {
      const open = visible.get(u.partner1_id) && visible.get(u.partner2_id);
      return open
        ? { id: u.id, a: u.partner1_id, b: u.partner2_id, kind: u.kind, start_date: u.start_date, end_date: u.end_date, place: u.place }
        : { id: u.id, a: u.partner1_id, b: u.partner2_id, kind: 'partner', start_date: '', end_date: '', place: '' };
    });
    return { people, parents, unions };
  });

  // ---- people

  route('GET', '/api/people/:id', (ctx) => {
    requireView(ctx);
    const p = getPerson(ctx.params.id);
    const photos = photoRows('WHERE p.id IN (SELECT photo_id FROM photo_people WHERE person_id = ?) ORDER BY p.taken_date, p.id', p.id);
    const byId = new Map(photoRows('WHERE p.id = ?', p.photo_id ?? -1).map((x) => [x.id, x]));
    const person = personOut(ctx, p, byId);
    if (person.private) return { person, photos: [] };
    const tags = new Map();
    for (const r of q('SELECT photo_id, person_id FROM photo_people WHERE photo_id IN (SELECT photo_id FROM photo_people WHERE person_id = ?)').all(p.id)) {
      if (!tags.has(r.photo_id)) tags.set(r.photo_id, []);
      tags.get(r.photo_id).push(r.person_id);
    }
    const userNames = new Map(isFamily(ctx) ? q('SELECT id, display_name FROM users').all().map((u) => [u.id, u.display_name]) : []);
    if (isFamily(ctx)) {
      person.created_by_name = userNames.get(p.created_by) || null;
      person.updated_by_name = userNames.get(p.updated_by) || null;
      person.created_at = p.created_at;
      person.photo_id = p.photo_id;
    }
    return {
      person,
      photos: photos.filter((ph) => photoVisible(ctx, ph)).map((ph) => photoOut(ctx, ph, tags.get(ph.id) || [], userNames)),
    };
  });

  route('POST', '/api/people', async (ctx) => {
    requireEditor(ctx);
    const body = await readJson(ctx.req);
    const fields = cleanPersonInput(body, { partial: false });
    if (!fields.visibility) fields.visibility = ctx.settings.default_visibility || 'family';
    const id = tx(db, () => {
      const cols = Object.keys(fields);
      const r = q(`INSERT INTO people (${cols.join(', ')}, created_by, updated_by) VALUES (${cols.map(() => '?').join(', ')}, ?, ?)`)
        .run(...cols.map((c) => fields[c]), ctx.user.id, ctx.user.id);
      const newId = Number(r.lastInsertRowid);
      if (body.relation) applyRelation(newId, body.relation);
      if (!ctx.settings.home_person_id) setSetting(db, 'home_person_id', newId);
      return newId;
    });
    return { person: personOut(ctx, getPerson(id), new Map()) };
  });

  route('PATCH', '/api/people/:id', async (ctx) => {
    requireEditor(ctx);
    const p = getPerson(ctx.params.id);
    const body = await readJson(ctx.req);
    const fields = cleanPersonInput(body, { partial: true });
    if (fields.visibility && fields.visibility !== p.visibility && !owns(ctx, p.created_by)) {
      fail(403, 'Only the person who added this entry (or an admin) can change who sees it.');
    }
    const cols = Object.keys(fields);
    if (cols.length) {
      const merged = { ...p, ...fields };
      if (!merged.given_names && !merged.surname && !merged.nickname) fail(400, 'Please give at least a first name or surname.');
      q(`UPDATE people SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_by = ?, updated_at = datetime('now') WHERE id = ?`)
        .run(...cols.map((c) => fields[c]), ctx.user.id, p.id);
    }
    return { person: personOut(ctx, getPerson(p.id), new Map(photoRows('WHERE p.id = ?', p.photo_id ?? -1).map((x) => [x.id, x]))) };
  });

  route('DELETE', '/api/people/:id', (ctx) => {
    requireEditor(ctx);
    const p = getPerson(ctx.params.id);
    if (!owns(ctx, p.created_by)) fail(403, 'Only the person who added this entry (or an admin) can delete it.');
    const orphanKeys = [];
    tx(db, () => {
      // Photos that only showed this person go with them.
      for (const ph of q(`SELECT id, file_key FROM photos WHERE id IN (SELECT photo_id FROM photo_people WHERE person_id = ?)
                          AND (SELECT COUNT(*) FROM photo_people WHERE photo_id = photos.id) = 1`).all(p.id)) {
        orphanKeys.push(ph.file_key);
        q('DELETE FROM photos WHERE id = ?').run(ph.id);
      }
      q('DELETE FROM people WHERE id = ?').run(p.id);
      if (String(ctx.settings.home_person_id) === String(p.id)) {
        const next = q('SELECT id FROM people ORDER BY id LIMIT 1').get();
        setSetting(db, 'home_person_id', next ? next.id : '');
      }
    });
    orphanKeys.forEach(deletePhotoFiles);
    return { ok: true };
  });

  route('POST', '/api/people/:id/photo', async (ctx) => {
    requireEditor(ctx);
    const p = getPerson(ctx.params.id);
    const body = await readJson(ctx.req);
    const photoId = body.photo_id == null ? null : Number(body.photo_id);
    if (photoId != null) {
      if (!q('SELECT 1 FROM photos WHERE id = ?').get(photoId)) fail(404, 'Photo not found.');
      q('INSERT OR IGNORE INTO photo_people (photo_id, person_id) VALUES (?, ?)').run(photoId, p.id);
    }
    q("UPDATE people SET photo_id = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?").run(photoId, ctx.user.id, p.id);
    return { ok: true };
  });

  // ---- relationships

  route('POST', '/api/relationships', async (ctx) => {
    requireEditor(ctx);
    const body = await readJson(ctx.req);
    const personId = Number(body.person_id);
    if (!Number.isInteger(personId)) fail(400, 'Choose who to connect.');
    tx(db, () => applyRelation(personId, body));
    return { ok: true };
  });

  route('PATCH', '/api/relationships/parent', async (ctx) => {
    requireEditor(ctx);
    const body = await readJson(ctx.req);
    if (!PARENT_KINDS.includes(body.kind)) fail(400, 'Unknown parent type.');
    const r = q('UPDATE parent_child SET kind = ? WHERE parent_id = ? AND child_id = ?').run(body.kind, Number(body.parent_id), Number(body.child_id));
    if (!r.changes) fail(404, 'That relationship was not found.');
    return { ok: true };
  });

  route('DELETE', '/api/relationships/parent', async (ctx) => {
    requireEditor(ctx);
    const body = await readJson(ctx.req);
    q('DELETE FROM parent_child WHERE parent_id = ? AND child_id = ?').run(Number(body.parent_id), Number(body.child_id));
    return { ok: true };
  });

  route('PATCH', '/api/unions/:id', async (ctx) => {
    requireEditor(ctx);
    const body = await readJson(ctx.req);
    const u = q('SELECT * FROM unions WHERE id = ?').get(Number(ctx.params.id));
    if (!u) fail(404, 'That relationship was not found.');
    const kind = body.kind ?? u.kind;
    if (!UNION_KINDS.includes(kind)) fail(400, 'Unknown relationship type.');
    q('UPDATE unions SET kind = ?, start_date = ?, end_date = ?, place = ? WHERE id = ?').run(
      kind,
      body.start_date !== undefined ? str(body.start_date, 60) : u.start_date,
      body.end_date !== undefined ? str(body.end_date, 60) : u.end_date,
      body.place !== undefined ? str(body.place, 300) : u.place,
      u.id,
    );
    return { ok: true };
  });

  route('DELETE', '/api/unions/:id', (ctx) => {
    requireEditor(ctx);
    q('DELETE FROM unions WHERE id = ?').run(Number(ctx.params.id));
    return { ok: true };
  });

  // ---- photos

  route('POST', '/api/photos', async (ctx) => {
    requireEditor(ctx);
    const body = await readJson(ctx.req, 30 * 1024 * 1024);
    const full = decodeImage(body.full, 'full-size');
    const thumb = decodeImage(body.thumb, 'thumbnail');
    const people = cleanIds(body.people) || [];
    if (!people.length) fail(400, 'Tag at least one person in the photo.');
    const visibility = body.visibility ?? 'family';
    if (!VISIBILITIES.includes(visibility)) fail(400, 'Visibility must be "public" or "family".');
    const key = crypto.randomBytes(16).toString('hex');
    fs.writeFileSync(photoFile(key, 'full'), full);
    fs.writeFileSync(photoFile(key, 'thumb'), thumb);
    try {
      const id = tx(db, () => {
        const r = q(`INSERT INTO photos (file_key, mime, width, height, caption, taken_date, visibility, uploaded_by)
                     VALUES (?, 'image/jpeg', ?, ?, ?, ?, ?, ?)`).run(
          key, int(body.width), int(body.height), str(body.caption, 1000), str(body.taken_date, 60), visibility, ctx.user.id);
        const photoId = Number(r.lastInsertRowid);
        setPhotoTags(photoId, people);
        if (body.make_primary_for) {
          const pid = Number(body.make_primary_for);
          if (people.includes(pid)) q('UPDATE people SET photo_id = ? WHERE id = ?').run(photoId, pid);
        }
        // People without a profile photo get this one.
        for (const pid of people) q('UPDATE people SET photo_id = ? WHERE id = ? AND photo_id IS NULL').run(photoId, pid);
        return photoId;
      });
      return { id, ...photoUrls({ file_key: key }) };
    } catch (err) {
      deletePhotoFiles(key);
      throw err;
    }
  });

  route('PATCH', '/api/photos/:id', async (ctx) => {
    requireEditor(ctx);
    const photo = q('SELECT * FROM photos WHERE id = ?').get(Number(ctx.params.id));
    if (!photo) fail(404, 'Photo not found.');
    const body = await readJson(ctx.req);
    if (body.visibility !== undefined && body.visibility !== photo.visibility) {
      if (!VISIBILITIES.includes(body.visibility)) fail(400, 'Visibility must be "public" or "family".');
      if (!owns(ctx, photo.uploaded_by)) fail(403, 'Only the person who uploaded this photo (or an admin) can change who sees it.');
    }
    const people = cleanIds(body.people);
    if (people && !people.length) fail(400, 'Tag at least one person in the photo.');
    tx(db, () => {
      q('UPDATE photos SET caption = ?, taken_date = ?, visibility = ? WHERE id = ?').run(
        body.caption !== undefined ? str(body.caption, 1000) : photo.caption,
        body.taken_date !== undefined ? str(body.taken_date, 60) : photo.taken_date,
        body.visibility ?? photo.visibility,
        photo.id,
      );
      if (people) {
        setPhotoTags(photo.id, people);
        q(`UPDATE people SET photo_id = NULL WHERE photo_id = ? AND id NOT IN (SELECT person_id FROM photo_people WHERE photo_id = ?)`).run(photo.id, photo.id);
      }
    });
    return { ok: true };
  });

  route('DELETE', '/api/photos/:id', (ctx) => {
    requireEditor(ctx);
    const photo = q('SELECT * FROM photos WHERE id = ?').get(Number(ctx.params.id));
    if (!photo) fail(404, 'Photo not found.');
    if (!owns(ctx, photo.uploaded_by)) fail(403, 'Only the person who uploaded this photo (or an admin) can delete it.');
    q('DELETE FROM photos WHERE id = ?').run(photo.id);
    deletePhotoFiles(photo.file_key);
    return { ok: true };
  });

  route('GET', '/media/:key/:size', (ctx) => {
    requireView(ctx);
    const { key, size } = ctx.params;
    if (!/^[a-f0-9]{32}$/.test(key) || !['thumb', 'full'].includes(size)) fail(404, 'Not found.');
    const photo = photoRows('WHERE p.file_key = ?', key)[0];
    if (!photo || !photoVisible(ctx, photo)) fail(404, 'Not found.');
    const file = photoFile(key, size);
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      fail(404, 'Not found.');
    }
    ctx.res.writeHead(200, {
      'Content-Type': 'image/jpeg',
      'Content-Length': stat.size,
      // Private: the browser may keep it, shared caches/proxies may not.
      'Cache-Control': 'private, max-age=86400',
    });
    fs.createReadStream(file).pipe(ctx.res);
    return undefined;
  });

  // ---- me

  route('PATCH', '/api/me', async (ctx) => {
    requireUser(ctx);
    const body = await readJson(ctx.req);
    const user = q('SELECT * FROM users WHERE id = ?').get(ctx.user.id);
    if (body.display_name !== undefined) {
      const name = str(body.display_name, 100);
      if (!name) fail(400, 'Display name cannot be empty.');
      q('UPDATE users SET display_name = ? WHERE id = ?').run(name, user.id);
    }
    if (body.person_id !== undefined) {
      const pid = body.person_id == null || body.person_id === '' ? null : Number(body.person_id);
      if (pid != null) getPerson(pid);
      q('UPDATE users SET person_id = ? WHERE id = ?').run(pid, user.id);
    }
    if (body.new_password !== undefined) {
      if (!verifyPassword(String(body.current_password || ''), user.password_hash)) fail(400, 'Your current password is not right.');
      const err = validatePassword(body.new_password);
      if (err) fail(400, err);
      q('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(body.new_password), user.id);
      // Sign out everywhere else.
      q('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(user.id, ctx.sessionId);
    }
    return { ok: true };
  });

  // ---- admin: users & invites

  route('GET', '/api/users', (ctx) => {
    requireAdmin(ctx);
    return {
      users: q('SELECT id, username, display_name, role, person_id, created_at, last_login_at FROM users ORDER BY display_name COLLATE NOCASE').all(),
      invites: q('SELECT id, role, note, created_at, expires_at FROM invites WHERE used_at IS NULL AND expires_at > ? ORDER BY created_at DESC')
        .all(new Date().toISOString()),
    };
  });

  route('PATCH', '/api/users/:id', async (ctx) => {
    requireAdmin(ctx);
    const body = await readJson(ctx.req);
    const user = q('SELECT * FROM users WHERE id = ?').get(Number(ctx.params.id));
    if (!user) fail(404, 'User not found.');
    if (body.role !== undefined) {
      if (!ROLES.includes(body.role)) fail(400, 'Unknown role.');
      if (user.role === 'admin' && body.role !== 'admin' && adminCount() <= 1) fail(400, 'There must always be at least one admin.');
      q('UPDATE users SET role = ? WHERE id = ?').run(body.role, user.id);
    }
    if (body.display_name !== undefined) {
      const name = str(body.display_name, 100);
      if (!name) fail(400, 'Display name cannot be empty.');
      q('UPDATE users SET display_name = ? WHERE id = ?').run(name, user.id);
    }
    if (body.reset_password) {
      // Returns a one-off temporary password the admin can pass on.
      const temp = crypto.randomBytes(9).toString('base64url');
      q('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(temp), user.id);
      q('DELETE FROM sessions WHERE user_id = ?').run(user.id);
      return { ok: true, temporary_password: temp };
    }
    return { ok: true };
  });

  route('DELETE', '/api/users/:id', (ctx) => {
    requireAdmin(ctx);
    const user = q('SELECT * FROM users WHERE id = ?').get(Number(ctx.params.id));
    if (!user) fail(404, 'User not found.');
    if (user.id === ctx.user.id) fail(400, 'You cannot remove your own account.');
    if (user.role === 'admin' && adminCount() <= 1) fail(400, 'There must always be at least one admin.');
    q('DELETE FROM users WHERE id = ?').run(user.id);
    return { ok: true };
  });

  const adminCount = () => q("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n;

  route('POST', '/api/invites', async (ctx) => {
    requireAdmin(ctx);
    const body = await readJson(ctx.req);
    const role = body.role || 'viewer';
    if (!ROLES.includes(role)) fail(400, 'Unknown role.');
    const days = Math.min(Math.max(Number(body.days) || 7, 1), 90);
    const token = newToken();
    q('INSERT INTO invites (id, role, note, created_by, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(token), role, str(body.note, 200), ctx.user.id, new Date(Date.now() + days * DAY).toISOString());
    return { token, path: `/invite/${token}` };
  });

  route('DELETE', '/api/invites/:id', (ctx) => {
    requireAdmin(ctx);
    q('DELETE FROM invites WHERE id = ?').run(ctx.params.id);
    return { ok: true };
  });

  function findInvite(token) {
    const inv = q('SELECT * FROM invites WHERE id = ?').get(sha256(token));
    if (!inv || inv.used_at || inv.expires_at <= new Date().toISOString()) fail(404, 'This invite link has expired or was already used. Ask for a new one.');
    return inv;
  }

  route('GET', '/api/invite/:token', (ctx) => {
    const inv = findInvite(ctx.params.token);
    return { role: inv.role, note: inv.note, site_name: ctx.settings.site_name };
  });

  route('POST', '/api/invite/:token', async (ctx) => {
    const body = await readJson(ctx.req);
    const key = clientIp(ctx.req);
    if (unlockLimiter.isBlocked(key)) fail(429, 'Too many attempts. Please wait a few minutes and try again.');
    let inv;
    try {
      inv = findInvite(ctx.params.token);
    } catch (err) {
      unlockLimiter.fail(key);
      throw err;
    }
    const err = validateUsername(body.username) || validatePassword(body.password);
    if (err) fail(400, err);
    if (q('SELECT 1 FROM users WHERE username = ?').get(body.username)) fail(409, 'That username is taken. Try another.');
    const userId = tx(db, () => {
      const r = q('INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)')
        .run(body.username, str(body.display_name, 100) || body.username, hashPassword(body.password), inv.role);
      const id = Number(r.lastInsertRowid);
      q("UPDATE invites SET used_at = datetime('now'), used_by = ? WHERE id = ?").run(id, inv.id);
      return id;
    });
    if (ctx.sessionId) q('DELETE FROM sessions WHERE id = ?').run(ctx.sessionId);
    startSession(ctx, 'user', userId);
    return { ok: true };
  });

  // ---- settings

  route('GET', '/api/settings', (ctx) => {
    requireAdmin(ctx);
    const s = ctx.settings;
    return {
      site_name: s.site_name,
      access: s.access,
      has_site_password: !!s.site_password_hash,
      default_visibility: s.default_visibility,
      home_person_id: s.home_person_id ? Number(s.home_person_id) : null,
    };
  });

  route('PATCH', '/api/settings', async (ctx) => {
    requireAdmin(ctx);
    const body = await readJson(ctx.req);
    tx(db, () => {
      if (body.site_name !== undefined) {
        const name = str(body.site_name, 100);
        if (!name) fail(400, 'Give your tree a name.');
        setSetting(db, 'site_name', name);
      }
      if (body.site_password) {
        const err = validatePassword(body.site_password);
        if (err) fail(400, err.replace('Password', 'The site password'));
        setSetting(db, 'site_password_hash', hashPassword(body.site_password));
        q("DELETE FROM sessions WHERE kind = 'guest'").run();
      }
      if (body.access !== undefined) {
        if (!['public', 'password', 'private'].includes(body.access)) fail(400, 'Unknown access mode.');
        if (body.access === 'password' && !getSettings(db).site_password_hash) fail(400, 'Set a site password first.');
        if (body.access !== ctx.settings.access) q("DELETE FROM sessions WHERE kind = 'guest'").run();
        setSetting(db, 'access', body.access);
      }
      if (body.default_visibility !== undefined) {
        if (!VISIBILITIES.includes(body.default_visibility)) fail(400, 'Unknown visibility.');
        setSetting(db, 'default_visibility', body.default_visibility);
      }
      if (body.home_person_id !== undefined) {
        if (body.home_person_id) getPerson(body.home_person_id);
        setSetting(db, 'home_person_id', body.home_person_id || '');
      }
    });
    return { ok: true };
  });

  // ---- import / export / backup

  route('GET', '/api/export/gedcom', (ctx) => {
    requireUser(ctx);
    const text = exportGedcom(db, ctx.settings.site_name);
    sendFile(ctx.res, text, 'text/plain; charset=utf-8', `${slug(ctx.settings.site_name)}.ged`);
  });

  route('GET', '/api/export/json', (ctx) => {
    requireUser(ctx);
    const data = {
      format: 'marrow-tree',
      version: 1,
      exported_at: new Date().toISOString(),
      site_name: ctx.settings.site_name,
      people: q('SELECT * FROM people ORDER BY id').all(),
      parent_child: q('SELECT * FROM parent_child').all(),
      unions: q('SELECT * FROM unions ORDER BY id').all(),
      photos: q('SELECT * FROM photos ORDER BY id').all(),
      photo_people: q('SELECT * FROM photo_people').all(),
    };
    sendFile(ctx.res, JSON.stringify(data, null, 2), 'application/json; charset=utf-8', `${slug(ctx.settings.site_name)}.json`);
  });

  route('POST', '/api/import/gedcom', async (ctx) => {
    requireAdmin(ctx);
    const body = await readJson(ctx.req, 20 * 1024 * 1024);
    if (typeof body.text !== 'string' || !body.text.includes('0 HEAD')) fail(400, 'That does not look like a GEDCOM file.');
    const visibility = VISIBILITIES.includes(body.visibility) ? body.visibility : 'family';
    const result = tx(db, () => importGedcom(db, body.text, { userId: ctx.user.id, visibility }));
    if (!ctx.settings.home_person_id && result.firstId) setSetting(db, 'home_person_id', result.firstId);
    return result;
  });

  route('GET', '/api/admin/backup', (ctx) => {
    requireAdmin(ctx);
    const tmp = path.join(dataDir, `.backup-${crypto.randomBytes(6).toString('hex')}.db`);
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const buf = fs.readFileSync(tmp);
    fs.rmSync(tmp, { force: true });
    const stamp = new Date().toISOString().slice(0, 10);
    sendFile(ctx.res, buf, 'application/vnd.sqlite3', `marrow-tree-${stamp}.db`);
  });

  // ---------------------------------------------------------------- dispatcher

  const SECURITY_HEADERS = {
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self'; connect-src 'self'; " +
      "font-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
  };

  return async function handle(req, res) {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    const cookies = [];
    const ctx = {
      req, res, user: null, guest: false, sessionId: null, params: {},
      setCookie: (c) => cookies.push(c),
    };
    const writeHead = res.writeHead.bind(res);
    res.writeHead = (...args) => {
      if (cookies.length) res.setHeader('Set-Cookie', cookies);
      return writeHead(...args);
    };

    let url;
    try {
      url = new URL(req.url, 'http://local');
    } catch {
      res.writeHead(400).end();
      return;
    }
    const pathname = url.pathname;

    try {
      const isApi = pathname.startsWith('/api/') || pathname.startsWith('/media/') || pathname === '/healthz';
      if (!isApi) {
        if (req.method !== 'GET' && req.method !== 'HEAD') fail(405, 'Method not allowed.');
        if (serveStatic(req, res, publicDir, pathname === '/' ? '/index.html' : pathname)) return;
        if (path.extname(pathname)) fail(404, 'Not found.');
        // Client-side routes all load the app shell.
        serveStatic(req, res, publicDir, '/index.html');
        return;
      }

      // Cross-site request protection for anything that changes state:
      // a custom header cannot be sent cross-origin without a CORS preflight, which we never grant.
      if (!['GET', 'HEAD'].includes(req.method)) {
        if (req.headers['x-requested-with'] !== 'marrow-tree') fail(403, 'Request blocked.');
        const origin = req.headers.origin;
        if (origin) {
          let originHost;
          try {
            originHost = new URL(origin).host;
          } catch {
            fail(403, 'Request blocked.');
          }
          const host = (options.trustProxy && req.headers['x-forwarded-host']) || req.headers.host;
          if (originHost !== host) fail(403, 'Request blocked.');
        }
      }

      ctx.settings = getSettings(db);
      loadSession(ctx);

      const method = req.method === 'HEAD' ? 'GET' : req.method;
      let matched = null;
      let allowed = false;
      for (const r of routes) {
        const m = r.re.exec(pathname);
        if (!m) continue;
        allowed = true;
        if (r.method !== method) continue;
        matched = r;
        r.keys.forEach((k, i) => {
          ctx.params[k] = decodeURIComponent(m[i + 1]);
        });
        break;
      }
      if (!matched) fail(allowed ? 405 : 404, allowed ? 'Method not allowed.' : 'Not found.');
      const result = await matched.handler(ctx);
      if (!res.headersSent && result !== undefined) sendJson(res, 200, result);
    } catch (err) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message, ...(err.extra || {}) });
      } else if (err && /UNIQUE constraint failed/.test(err.message)) {
        sendJson(res, 409, { error: 'That already exists.' });
      } else {
        log('request failed', req.method, pathname, err);
        sendJson(res, 500, { error: 'Something went wrong on the server.' });
      }
    }
  };
}

function str(value, max) {
  if (value == null) return '';
  return String(value).trim().slice(0, max);
}

function int(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function slug(s) {
  return String(s || 'family-tree').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'family-tree';
}

function sendFile(res, content, type, filename) {
  const body = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': body.length,
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}
