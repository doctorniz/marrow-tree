# Marrow Tree

A modern, private-by-default family tree you host yourself.

- **Easy to build:** click the `+` around anyone in the tree to add a parent, partner, child or sibling. Drop in photos and they're resized in your browser.
- **Nice to browse:** a zoomable, animated tree centred on one person, a searchable directory, and a profile page for everyone.
- **Private by default:** whoever adds a person chooses whether they're **Public** or **Family only**. Family-only people show up to everyone else as a "Private" placeholder: no name, no photos, no dates.
- **Yours:** one small Docker container, one data folder. There's no central server, no tracking, no analytics, no third-party scripts or fonts, and no npm dependencies.
- **Not locked in:** GEDCOM import and export, so you can move to or from Ancestry, FamilySearch, Gramps, MyHeritage and others.

---

## Contents

- [Quick start (Docker)](#quick-start-docker)
- [First-run setup](#first-run-setup)
- [Privacy model](#privacy-model)
- [Using the app](#using-the-app)
- [Inviting family](#inviting-family)
- [Putting it on the internet (HTTPS)](#putting-it-on-the-internet-https)
- [Backups and restore](#backups-and-restore)
- [Configuration](#configuration)
- [Running without Docker](#running-without-docker)
- [Upgrading](#upgrading)
- [Security notes](#security-notes)
- [Development](#development)
- [FAQ](#faq)

---

## Quick start (Docker)

You need [Docker](https://docs.docker.com/get-docker/) with Compose.

```bash
git clone <this-repo-url> marrow-tree
cd marrow-tree
docker compose up -d --build
docker compose logs marrow-tree   # shows your one-time setup code
```

Then open **http://localhost:3000** (or `http://<your-server-ip>:3000`).

<details>
<summary>Plain <code>docker run</code> instead of Compose</summary>

```bash
docker build -t marrow-tree .
docker run -d --name marrow-tree --restart unless-stopped \
  -p 3000:3000 -v marrow-data:/data marrow-tree
docker logs marrow-tree
```
</details>

## First-run setup

The first time the server starts with an empty database, it prints a **setup code** in its log:

```
  First run! Open the site in your browser to create the admin account.
  Your one-time setup code is:  4F9A1C2B
```

Open the site and the setup page asks for that code, your tree's name, and your admin username and password. The code stops a stranger from claiming a freshly started server before you do. To choose your own code, set the `SETUP_CODE` environment variable.

## Privacy model

There are two separate controls.

### 1. Per person: who sees this entry

Every person (and every photo) is either:

| | Signed-in family | Everyone else |
|---|---|---|
| **Family only** 🔒 | Sees everything | Sees a "Private" placeholder card that keeps the tree's shape but hides the name, photo, dates, places and story |
| **Public** 🌍 | Sees everything | Sees everything |

- The **person who added an entry** (or an admin) decides its visibility. Other editors can fix typos and add details, but can't make a family-only person public.
- A **photo** is shown publicly only if the photo is marked public **and** everyone tagged in it is public. Tagging a family-only relative in a photo hides that photo from the public.
- New people default to **Family only**. An admin can change the default in *Settings → Site & privacy*. Keeping living relatives family-only is a good rule.
- Redaction happens **on the server**. Private details are never sent to a visitor's browser, and photo files are checked on every request.

### 2. Whole site: who can open the tree at all

Set in *Settings → Site & privacy*:

| Mode | Who can look |
|---|---|
| **Open** | Anyone with the link sees public entries. |
| **Shared password** | Visitors type a site password you hand out (handy for a reunion), then see public entries. They are *not* treated as family. |
| **Members only** | Nothing is visible until you sign in. |

"Family" always means **signed-in accounts**.

## Using the app

- **Tree:** drag to pan, scroll or pinch to zoom. Click anyone to centre the tree on them, and click the centred person to open their details panel. The arrow keys move between relatives, `+`/`-` zoom, and `/` jumps to search.
- **Adding relatives:** around the centred person are `+` buttons: above to add a parent, below a child, right a partner, left a sibling. Each one lets you create a new person or link **someone already in the tree**, which avoids duplicates.
- **Dates** are free text, so `1952`, `Mar 1952`, `1952-03-04` and `about 1890` all work. ISO dates are shown nicely.
- **Photos:** open a profile and drag photos onto it, or click *Add photos*. Photos are resized in your browser to at most 2048px. Re-encoding them also **strips location (GPS) and camera metadata** before upload. Click a photo to view it, set it as the profile photo, tag more people, or change its caption, date and visibility.
- **People:** a searchable A–Z directory.
- **This is me:** in *Settings → Your account*, link your login to your entry in the tree, and the tree will open centred on you.

## Inviting family

*Settings → Family members → Create invite link.* Choose what they can do:

- **Viewer:** sees everything, including family-only entries, but can't change anything.
- **Editor:** can add and edit people and photos.
- **Admin:** everything, plus members, site settings, import and backups.

Send the link however you like. It works once and expires after 14 days, and the person picks their own username and password. Admins can change roles, reset a password (you get a temporary one to pass on) or remove an account. Removing an account keeps everything that person added.

## Putting it on the internet (HTTPS)

Run it behind a reverse proxy that handles HTTPS, and set `TRUST_PROXY=true` so the app sees real client IPs (for login rate limiting) and marks cookies `Secure`.

**Caddy** (automatic HTTPS), `Caddyfile`:

```
tree.example.com {
    reverse_proxy localhost:3000
}
```

**nginx:**

```nginx
server {
    server_name tree.example.com;
    client_max_body_size 30m;               # photo uploads
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $host;
    }
    # ... your TLS config (e.g. certbot)
}
```

If the proxy runs on the same machine, you can publish the port only on localhost: `"127.0.0.1:3000:3000"` in `docker-compose.yml`.

Search engines are asked not to index the site (`robots.txt` and a `noindex` meta tag).

## Backups and restore

Everything lives in the data volume (`/data` in the container):

```
/data/marrow.db      the database: people, relationships, accounts, settings
/data/photos/        every photo (full size + thumbnail)
```

**Easiest:** stop the container, copy the volume, then start it again.

```bash
docker compose stop
docker run --rm -v marrow-tree_marrow-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/marrow-backup-$(date +%F).tar.gz -C /data .
docker compose start
```

Restore by extracting the archive back into an empty volume. The volume name is `<folder>_marrow-data`; run `docker volume ls` to check.

**While running:** *Settings → Import & export → Download database backup* gives you a consistent copy of the database (made with SQLite `VACUUM INTO`). Photos still need copying from `/data/photos`.

**Portable copies:** *Export → GEDCOM* or *JSON* (available to any signed-in member). These contain every entry, including family-only ones, so keep them safe.

## Configuration

All settings are environment variables. Everything else is configured in the app.

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `3000` | Port to listen on. |
| `HOST` | `0.0.0.0` | Interface to bind. |
| `DATA_DIR` | `/data` in Docker, `./data` otherwise | Where the database and photos live. |
| `TRUST_PROXY` | `false` | Trust `X-Forwarded-For/Proto/Host` from a reverse proxy. Only turn this on behind a proxy. |
| `SECURE_COOKIES` | auto | Force the `Secure` cookie flag on (`true`) or off (`false`). Auto turns it on for HTTPS. |
| `SETUP_CODE` | random | The first-run setup code. Printed in the log if not set. |

## Running without Docker

You need **Node.js 22.13 or newer**, which includes the built-in SQLite used here. There's nothing to `npm install`.

```bash
npm start                 # http://localhost:3000, data in ./data
PORT=8080 DATA_DIR=/srv/family npm start
```

To keep it running, use a systemd unit, for example:

```ini
[Service]
WorkingDirectory=/opt/marrow-tree
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning server/index.js
Environment=DATA_DIR=/var/lib/marrow-tree
Restart=always
User=marrow
```

## Upgrading

```bash
git pull
docker compose up -d --build
```

Database changes are applied automatically on start-up. Take a backup before upgrading.

## Security notes

- Passwords are hashed with scrypt. Sessions are random tokens stored hashed, in `HttpOnly`, `SameSite=Lax` cookies.
- Changing your password signs out your other sessions. Changing the site password signs out all guests.
- Logins (per IP and username), site-password attempts, setup-code attempts and invite redemptions are rate limited.
- Every state-changing request needs a custom header that browsers won't send cross-site, and a same-origin `Origin` when the browser sends one (CSRF protection).
- A strict Content-Security-Policy is set: the app loads nothing from other domains, ever.
- Uploads must be real JPEGs (they're re-encoded in the browser). Files are stored under random names and served only after a permission check.
- The container runs as an unprivileged user.

Found a problem? Please open an issue, or for anything sensitive contact the maintainers privately first.

## Development

```
server/          Node.js HTTP server, no dependencies
  index.js       start-up, env config
  app.js         routes, permissions and privacy redaction
  db.js          SQLite schema and migrations
  auth.js        password hashing, tokens, rate limiting
  gedcom.js      GEDCOM import/export
public/          the web app: plain ES modules, no build step
  js/app.js      router and header
  js/layout.js   the "hourglass" tree layout
  js/views/      tree, person, people, settings, sign-in pages
  js/editor.js   add/edit dialogs, photo upload
  css/app.css    all styles (light + dark)
test/            API tests (node:test)
```

```bash
npm run dev     # restarts on server changes; refresh the browser for client changes
npm test
```

Some principles for contributors:

1. **Privacy is enforced on the server.** Never send data to the browser and rely on the UI to hide it.
2. **No third-party requests.** No CDNs, fonts, analytics or embeds.
3. **Keep dependencies at zero** unless there's a very good reason.
4. **Make it kind to non-technical relatives:** plain words, big targets, forgiving inputs.

## FAQ

**Can two people be married more than once, or have several partners?** People can have any number of partners. Each pair has one relationship record, with a type (married, partners, divorced, separated, widowed) and dates.

**Adoption, step-parents?** Yes. Each parent link has a type (biological, adopted, step, foster), and you can change it later.

**Is it a problem that the tree shows a "Private" card?** It keeps the shape of the family readable without revealing who someone is. If even that's too much, use *Members only* mode.

**Where's the data? Can I leave?** It's one SQLite file plus a folder of JPEGs on your own disk, and GEDCOM export works with almost every genealogy program.

## License

MIT. See [LICENSE](LICENSE).
