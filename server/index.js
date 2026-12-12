import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createApp } from './app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;

const PORT = Number(env.PORT) || 3000;
const HOST = env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(env.DATA_DIR || path.join(here, '..', 'data'));
const PUBLIC_DIR = path.resolve(here, '..', 'public');
const flag = (v) => (v == null || v === '' ? undefined : /^(1|true|yes|on)$/i.test(v));

const log = (...args) => console.log(new Date().toISOString(), ...args);

const db = openDb(DATA_DIR);
const userCount = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;

// First run: the setup page asks for a one-time code printed here, so that a
// freshly started server on the open internet can't be claimed by a stranger.
let setupCode = env.SETUP_CODE || null;
if (userCount === 0 && !setupCode) {
  setupCode = crypto.randomBytes(4).toString('hex').toUpperCase();
}

const handler = createApp({
  db,
  dataDir: DATA_DIR,
  publicDir: PUBLIC_DIR,
  setupCode,
  trustProxy: flag(env.TRUST_PROXY) ?? false,
  secureCookies: flag(env.SECURE_COOKIES),
  log,
});

const server = http.createServer(handler);
server.requestTimeout = 5 * 60 * 1000;
server.listen(PORT, HOST, () => {
  log(`Marrow Tree is running on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  log(`Data folder: ${DATA_DIR}`);
  if (userCount === 0) {
    log('');
    log('  First run! Open the site in your browser to create the admin account.');
    log(`  Your one-time setup code is:  ${setupCode}`);
    log('');
  }
});

function shutdown(signal) {
  log(`${signal} received, shutting down`);
  server.close(() => {
    try {
      db.close();
    } catch {}
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
