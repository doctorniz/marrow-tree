import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openMemoryDb } from '../server/db.js';
import { createApp } from '../server/app.js';
import { buildGraph, findRelationship } from '../public/js/graph.js';

// A 1x1 JPEG, enough to pass upload validation.
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

let server;
let base;
let dataDir;

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marrow-test-'));
  const handler = createApp({
    db: openMemoryDb(), dataDir, publicDir: path.resolve('public'), setupCode: 'SETUP123',
  });
  server = http.createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

/** A tiny client that keeps its own cookie. */
function client() {
  let cookie = '';
  const call = async (method, url, body) => {
    const headers = { 'x-requested-with': 'marrow-tree' };
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.getSetCookie?.() || [];
    for (const c of set) {
      const [pair] = c.split(';');
      cookie = pair.endsWith('=') ? '' : pair;
    }
    const type = res.headers.get('content-type') || '';
    return { status: res.status, body: type.includes('json') ? await res.json() : await res.text() };
  };
  return {
    get: (u) => call('GET', u),
    post: (u, b = {}) => call('POST', u, b),
    patch: (u, b = {}) => call('PATCH', u, b),
    del: (u, b) => call('DELETE', u, b),
  };
}

const admin = client();
const anon = client();
let ids = {};

test('setup requires the code and only works once', async () => {
  let r = await admin.post('/api/setup', { setup_code: 'WRONG', username: 'admin', password: 'password123' });
  assert.equal(r.status, 403);
  r = await admin.post('/api/setup', { setup_code: 'SETUP123', username: 'admin', password: 'password123', display_name: 'Admin' });
  assert.equal(r.status, 200);
  r = await anon.post('/api/setup', { setup_code: 'SETUP123', username: 'evil', password: 'password123' });
  assert.equal(r.status, 409);
});

test('state-changing requests without the custom header are blocked', async () => {
  const res = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 403);
});

test('editors can build a family', async () => {
  let r = await admin.post('/api/people', { given_names: 'Grace', surname: 'Hill', visibility: 'public', birth_date: '1930' });
  assert.equal(r.status, 200);
  ids.grace = r.body.person.id;
  r = await admin.post('/api/people', { given_names: 'Secret', surname: 'Hill', visibility: 'family', bio: 'private bio', relation: { as: 'child', of: ids.grace } });
  ids.secret = r.body.person.id;
  r = await admin.post('/api/people', { given_names: 'Henry', surname: 'Hill', visibility: 'public', relation: { as: 'partner', of: ids.grace } });
  ids.henry = r.body.person.id;
  r = await admin.post('/api/people', { given_names: 'Sam', surname: 'Hill', visibility: 'public', relation: { as: 'sibling', of: ids.secret } });
  ids.sam = r.body.person.id;
  const tree = (await admin.get('/api/tree')).body;
  assert.equal(tree.people.length, 4);
  assert.deepEqual(tree.parents.filter((p) => p[1] === ids.sam).map((p) => p[0]), [ids.grace]);
  assert.equal(tree.unions.length, 1);
});

test('cycles and self-links are rejected', async () => {
  let r = await admin.post('/api/relationships', { person_id: ids.secret, as: 'parent', of: ids.grace });
  assert.equal(r.status, 400);
  r = await admin.post('/api/relationships', { person_id: ids.grace, as: 'partner', of: ids.grace });
  assert.equal(r.status, 400);
});

test('anonymous visitors see family-only people as private placeholders', async () => {
  const tree = (await anon.get('/api/tree')).body;
  const secret = tree.people.find((p) => p.id === ids.secret);
  assert.deepEqual(secret, { id: ids.secret, private: true });
  assert.ok(!JSON.stringify(tree).includes('Secret'));
  assert.ok(!JSON.stringify(tree).includes('private bio'));
  const detail = (await anon.get(`/api/people/${ids.secret}`)).body;
  assert.equal(detail.person.private, true);
  assert.deepEqual(detail.photos, []);
  const grace = tree.people.find((p) => p.id === ids.grace);
  assert.equal(grace.given_names, 'Grace');
  assert.equal(grace.created_by, undefined, 'account ids are not exposed publicly');
});

test('photos of family-only people stay hidden even if marked public', async () => {
  let r = await admin.post('/api/photos', { full: JPEG, thumb: JPEG, people: [ids.grace, ids.secret], visibility: 'public' });
  assert.equal(r.status, 200);
  const shared = r.body;
  r = await admin.post('/api/photos', { full: JPEG, thumb: JPEG, people: [ids.grace], visibility: 'public' });
  const open = r.body;
  r = await admin.post('/api/photos', { full: JPEG, thumb: JPEG, people: [ids.grace], visibility: 'family' });
  const famOnly = r.body;

  assert.equal((await anon.get(shared.thumb)).status, 404);
  assert.equal((await anon.get(famOnly.full)).status, 404);
  assert.equal((await anon.get(open.thumb)).status, 200);
  assert.equal((await admin.get(shared.thumb)).status, 200);

  const visible = (await anon.get(`/api/people/${ids.grace}`)).body.photos.map((p) => p.id);
  assert.deepEqual(visible, [open.id]);
  // Grace's profile photo is the first one uploaded (shared with a private person), so anon gets none.
  const grace = (await anon.get('/api/tree')).body.people.find((p) => p.id === ids.grace);
  assert.equal(grace.photo, null);
});

test('uploads must be real JPEGs', async () => {
  const r = await admin.post('/api/photos', { full: 'data:image/jpeg;base64,PHN2Zz4=', thumb: JPEG, people: [ids.grace] });
  assert.equal(r.status, 400);
});

test('invites create accounts with the right role; viewers cannot edit', async () => {
  const inv = (await admin.post('/api/invites', { role: 'viewer' })).body;
  const viewer = client();
  assert.equal((await viewer.get(`/api/invite/${inv.token}`)).body.role, 'viewer');
  let r = await viewer.post(`/api/invite/${inv.token}`, { username: 'cousin', password: 'password123', display_name: 'Cousin' });
  assert.equal(r.status, 200);
  r = await client().post(`/api/invite/${inv.token}`, { username: 'cousin2', password: 'password123' });
  assert.equal(r.status, 404, 'invites are single use');

  const tree = (await viewer.get('/api/tree')).body;
  assert.equal(tree.people.find((p) => p.id === ids.secret).given_names, 'Secret', 'family see everything');
  r = await viewer.post('/api/people', { given_names: 'Nope' });
  assert.equal(r.status, 403);
});

test('only the creator or an admin can change visibility', async () => {
  const inv = (await admin.post('/api/invites', { role: 'editor' })).body;
  const ed = client();
  await ed.post(`/api/invite/${inv.token}`, { username: 'editor1', password: 'password123' });
  let r = await ed.patch(`/api/people/${ids.grace}`, { visibility: 'family' });
  assert.equal(r.status, 403);
  r = await ed.patch(`/api/people/${ids.grace}`, { bio: 'edited by editor' });
  assert.equal(r.status, 200);
  r = await ed.post('/api/people', { given_names: 'Mine', visibility: 'family' });
  r = await ed.patch(`/api/people/${r.body.person.id}`, { visibility: 'public' });
  assert.equal(r.status, 200);
});

test('private mode hides everything from anonymous visitors', async () => {
  await admin.patch('/api/settings', { access: 'private' });
  assert.equal((await anon.get('/api/tree')).status, 401);
  assert.equal((await client().get('/api/tree')).status, 401);
  assert.equal((await admin.get('/api/tree')).status, 200);
});

test('password mode lets guests in with the site password', async () => {
  let r = await admin.patch('/api/settings', { access: 'password' });
  assert.equal(r.status, 400, 'needs a password first');
  r = await admin.patch('/api/settings', { access: 'password', site_password: 'reunion2026' });
  assert.equal(r.status, 200);
  const guest = client();
  assert.equal((await guest.get('/api/tree')).status, 401);
  assert.equal((await guest.post('/api/unlock', { password: 'wrong-pass' })).status, 401);
  assert.equal((await guest.post('/api/unlock', { password: 'reunion2026' })).status, 200);
  const tree = (await guest.get('/api/tree')).body;
  assert.equal(tree.people.find((p) => p.id === ids.secret).private, true, 'guests are not family');
  await admin.patch('/api/settings', { access: 'public' });
});

test('login is rate limited', async () => {
  const c = client();
  for (let i = 0; i < 10; i++) await c.post('/api/login', { username: 'admin', password: 'bad' });
  const r = await c.post('/api/login', { username: 'admin', password: 'password123' });
  assert.equal(r.status, 429);
});

test('GEDCOM round trip', async () => {
  const ged = (await admin.get('/api/export/gedcom')).body;
  assert.match(ged, /0 @I\d+@ INDI/);
  assert.match(ged, /1 NAME Grace \/Hill\//);
  const before = (await admin.get('/api/tree')).body.people.length;
  const r = await admin.post('/api/import/gedcom', { text: ged });
  assert.equal(r.status, 200);
  const after = (await admin.get('/api/tree')).body;
  assert.equal(after.people.length, before * 2);
  assert.equal(anon && (await anon.get('/api/export/gedcom')).status, 401, 'exports need an account');
});

test('deleting a person removes their links', async () => {
  const r = await admin.del(`/api/people/${ids.sam}`);
  assert.equal(r.status, 200);
  const tree = (await admin.get('/api/tree')).body;
  assert.ok(!tree.parents.some((p) => p[1] === ids.sam));
});

test('the app shell is served for client routes with security headers', async () => {
  const res = await fetch(`${base}/person/1`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.match(await res.text(), /<script type="module" src="\/js\/app.js">/);
  assert.equal((await fetch(`${base}/../server/app.js`)).status, 404);
});

test('parent types can be set, updated, and allow step/adopted parents beyond two biological', async () => {
  const p2 = (await admin.post('/api/people', { given_names: 'Arthur', surname: 'Hill', visibility: 'public' })).body.person.id;
  const step = (await admin.post('/api/people', { given_names: 'Clara', surname: 'Hill', visibility: 'public' })).body.person.id;
  assert.equal((await admin.post('/api/relationships', { person_id: p2, as: 'parent', of: ids.secret, kind: 'biological' })).status, 200);
  // 3rd biological parent is rejected, but step parent succeeds.
  assert.equal((await admin.post('/api/relationships', { person_id: step, as: 'parent', of: ids.secret, kind: 'biological' })).status, 400);
  assert.equal((await admin.post('/api/relationships', { person_id: step, as: 'parent', of: ids.secret, kind: 'step' })).status, 200);
  assert.equal((await admin.patch('/api/relationships/parent', { parent_id: step, child_id: ids.secret, kind: 'adopted' })).status, 200);
  const tree = (await admin.get('/api/tree')).body;
  const link = tree.parents.find(([pid, cid]) => pid === step && cid === ids.secret);
  assert.equal(link?.[2], 'adopted');
});

test('starting person setting and profile photo unset work', async () => {
  assert.equal((await admin.patch('/api/settings', { home_person_id: ids.henry })).status, 200);
  const session = (await anon.get('/api/session')).body;
  assert.equal(session.site.home_person_id, ids.henry);
  // Unset Grace's profile photo without deleting the photo.
  assert.equal((await admin.post(`/api/people/${ids.grace}/photo`, { photo_id: null })).status, 200);
  const grace = (await admin.get(`/api/people/${ids.grace}`)).body.person;
  assert.equal(grace.photo_id, null);
  assert.equal(grace.photo, null);
});

test('JSON export and same-sex GEDCOM import work', async () => {
  const exp = await admin.get('/api/export/json');
  assert.equal(exp.status, 200);
  assert.equal(exp.body.format, 'marrow-tree');
  assert.ok(exp.body.people.length > 0);
  const sameSexGed = [
    '0 HEAD',
    '1 GEDC',
    '2 VERS 5.5.1',
    '0 @I1@ INDI',
    '1 NAME Alex /Vance/',
    '1 SEX F',
    '0 @I2@ INDI',
    '1 NAME Maya /Vance/',
    '1 SEX F',
    '0 @F1@ FAM',
    '1 WIFE @I1@',
    '1 WIFE @I2@',
    '1 MARR',
    '0 TRLR',
  ].join('\r\n');
  const beforeUnions = (await admin.get('/api/tree')).body.unions.length;
  const r = await admin.post('/api/import/gedcom', { text: sameSexGed });
  assert.equal(r.status, 200);
  const afterUnions = (await admin.get('/api/tree')).body.unions.length;
  assert.equal(afterUnions, beforeUnions + 1);
});

test('relationship finder labels blood, cousin, and in-law links accurately', () => {
  const g = buildGraph({
    people: [
      { id: 1, given_names: 'Grandma', surname: 'A', sex: 'female' },
      { id: 2, given_names: 'Mom', surname: 'A', sex: 'female' },
      { id: 3, given_names: 'Uncle', surname: 'A', sex: 'male' },
      { id: 4, given_names: 'Me', surname: 'A', sex: 'male' },
      { id: 5, given_names: 'Cousin', surname: 'A', sex: 'female' },
      { id: 6, given_names: 'Spouse', surname: 'B', sex: 'female' },
      { id: 7, given_names: 'MotherInLaw', surname: 'B', sex: 'female' },
    ],
    parents: [
      [1, 2, 'biological'],
      [1, 3, 'biological'],
      [2, 4, 'biological'],
      [3, 5, 'biological'],
      [7, 6, 'biological'],
    ],
    unions: [{ id: 1, a: 4, b: 6, kind: 'married' }],
  });
  assert.equal(findRelationship(g, 4, 1)?.label, 'Grandmother');
  assert.equal(findRelationship(g, 4, 3)?.label, 'Uncle');
  assert.equal(findRelationship(g, 4, 5)?.label, '1st cousin');
  assert.equal(findRelationship(g, 4, 6)?.label, 'Wife');
  assert.equal(findRelationship(g, 4, 7)?.label, 'Mother-in-law');
});
