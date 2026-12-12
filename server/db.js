import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

// Each entry upgrades the schema by one version. Never edit a shipped migration;
// append a new one instead so existing installs upgrade cleanly.
const MIGRATIONS = [
  `
  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE TABLE users (
    id            INTEGER PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name  TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('admin','editor','viewer')),
    person_id     INTEGER REFERENCES people(id) ON DELETE SET NULL,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    last_login_at TEXT
  );

  CREATE TABLE sessions (
    id         TEXT PRIMARY KEY,           -- sha256 of the cookie token
    user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('user','guest')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL
  );
  CREATE INDEX sessions_expires ON sessions(expires_at);

  CREATE TABLE invites (
    id         TEXT PRIMARY KEY,           -- sha256 of the invite token
    role       TEXT NOT NULL CHECK (role IN ('admin','editor','viewer')),
    note       TEXT,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    used_at    TEXT,
    used_by    INTEGER REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE people (
    id           INTEGER PRIMARY KEY,
    given_names  TEXT NOT NULL DEFAULT '',
    surname      TEXT NOT NULL DEFAULT '',
    nickname     TEXT NOT NULL DEFAULT '',
    sex          TEXT NOT NULL DEFAULT 'unknown' CHECK (sex IN ('female','male','other','unknown')),
    birth_date   TEXT NOT NULL DEFAULT '',
    birth_place  TEXT NOT NULL DEFAULT '',
    death_date   TEXT NOT NULL DEFAULT '',
    death_place  TEXT NOT NULL DEFAULT '',
    is_living    INTEGER NOT NULL DEFAULT 1,
    bio          TEXT NOT NULL DEFAULT '',
    visibility   TEXT NOT NULL DEFAULT 'family' CHECK (visibility IN ('public','family')),
    photo_id     INTEGER REFERENCES photos(id) ON DELETE SET NULL,
    created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE parent_child (
    parent_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    child_id  INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    kind      TEXT NOT NULL DEFAULT 'biological' CHECK (kind IN ('biological','adopted','step','foster')),
    PRIMARY KEY (parent_id, child_id),
    CHECK (parent_id <> child_id)
  );
  CREATE INDEX parent_child_child ON parent_child(child_id);

  CREATE TABLE unions (
    id          INTEGER PRIMARY KEY,
    partner1_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    partner2_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL DEFAULT 'married' CHECK (kind IN ('married','partner','divorced','separated','widowed')),
    start_date  TEXT NOT NULL DEFAULT '',
    end_date    TEXT NOT NULL DEFAULT '',
    place       TEXT NOT NULL DEFAULT '',
    CHECK (partner1_id <> partner2_id)
  );
  CREATE UNIQUE INDEX unions_pair ON unions(min(partner1_id, partner2_id), max(partner1_id, partner2_id));

  CREATE TABLE photos (
    id          INTEGER PRIMARY KEY,
    file_key    TEXT NOT NULL UNIQUE,      -- random, used for the file names on disk
    mime        TEXT NOT NULL,
    width       INTEGER,
    height      INTEGER,
    caption     TEXT NOT NULL DEFAULT '',
    taken_date  TEXT NOT NULL DEFAULT '',
    visibility  TEXT NOT NULL DEFAULT 'family' CHECK (visibility IN ('public','family')),
    uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE photo_people (
    photo_id  INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    PRIMARY KEY (photo_id, person_id)
  );
  CREATE INDEX photo_people_person ON photo_people(person_id);
  `,
];

export function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'marrow.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

export function openMemoryDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  migrate(db);
  return db;
}

function migrate(db) {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  for (let v = current; v < MIGRATIONS.length; v++) {
    tx(db, () => {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}

export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const DEFAULT_SETTINGS = {
  site_name: 'Our Family Tree',
  // public: anyone can see entries marked public
  // password: a shared site password is needed to see entries marked public
  // private: only signed-in family members can see anything
  access: 'public',
  site_password_hash: '',
  default_visibility: 'family',
  home_person_id: '',
};

export function getSettings(db) {
  const out = { ...DEFAULT_SETTINGS };
  for (const row of db.prepare('SELECT key, value FROM settings').all()) out[row.key] = row.value;
  return out;
}

export function setSetting(db, key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value == null ? '' : String(value));
}
