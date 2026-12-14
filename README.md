<div align="center">

# Marrow Tree

**A self-hosted, private-by-default family tree.**

Marrow Tree turns your family's stories, dates and photographs into a calm, interactive tree you host yourself.
Built-in SQLite on Node.js on the back end, plain ES modules on the front. Zero dependencies, no tracking, no third-party requests.

![Node.js 22.13+](https://img.shields.io/badge/node-22.13%2B-339933?logo=node.js&logoColor=white)
![Dependencies: none](https://img.shields.io/badge/dependencies-none-2ea44f)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

<img src="docs/desktop-light.png" alt="Marrow Tree interactive family tree in light mode with the details panel open" width="100%">

<sub>Interactive four-generation tree with the details panel open (sample family).</sub>

</div>

---

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Quick start](#quick-start)
- [Privacy model](#privacy-model)
- [Using the app](#using-the-app)
- [Inviting family](#inviting-family)
- [Putting it on the internet (HTTPS)](#putting-it-on-the-internet-https)
- [Backups and restore](#backups-and-restore)
- [Server options](#server-options)
- [How it works](#how-it-works)
- [Security notes](#security-notes)
- [Project layout](#project-layout)
- [Testing](#testing)
- [Upgrading](#upgrading)
- [FAQ](#faq)
- [License](#license)

## Features

- **Interactive hourglass tree.** Drag to pan, scroll or pinch to zoom, adjust ancestor and descendant depth on the fly, and click anyone to centre the tree on them.
- **Effortless editing.** Click the `+` buttons around the centred person to add a parent, partner, child or sibling, or link someone already in the tree to avoid duplicates. Supports biological, adopted, step and foster parent links as well as multiple partners.
- **Relationship finder and personal badges.** Trace the shortest path between any two relatives with clickable jumps. Link your login with **This is me** and profiles show how each person relates to you (such as *"Your grandfather"* or *"Your 1st cousin"*).
- **Private by default.** Every person and photo is **Family only** or **Public**. Redaction happens on the server: visitors never receive private names, dates, stories or image files.
- **Searchable directory and profiles.** Browse an A–Z People directory with **Everyone**, **Living**, **Deceased**, **Public** and **Family only** filters, surname sorting and one-click tree jumps.
- **Safe photo uploads.** Drag and drop photos onto any profile. Images are resized to at most 2048 px JPEG in your browser, which strips GPS location and camera metadata before upload.
- **Family accounts and roles.** Invite relatives with single-use links that expire after 14 days, choosing **Viewer**, **Editor** or **Admin** access.
- **Not locked in.** Import and export standard GEDCOM files (compatible with Ancestry, FamilySearch, Gramps and MyHeritage), export JSON, or download a consistent live SQLite backup.
- **Light and dark themes.** Follows your device setting automatically, with a quick toggle in the header and account settings.
- **Zero dependencies.** Runs on stock Node.js 22.13+ or as a single unprivileged Docker container, with no CDNs, external fonts, analytics or npm packages.

## Screenshots

<table>
  <tr>
    <td width="72%"><img src="docs/desktop-dark.png" alt="Marrow Tree in dark mode"></td>
    <td width="28%"><img src="docs/mobile-light.png" alt="Marrow Tree People directory on a phone"></td>
  </tr>
  <tr>
    <td align="center"><sub>Dark theme</sub></td>
    <td align="center"><sub>Phone layout</sub></td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%"><img src="docs/person-profile.png" alt="Person profile page with relationship badge, bio, photos and family links"></td>
    <td width="50%"><img src="docs/relationship-finder.png" alt="Relationship finder modal tracing a cousin path"></td>
  </tr>
  <tr>
    <td align="center"><sub>Profile page with personal relationship badge</sub></td>
    <td align="center"><sub>Relationship finder</sub></td>
  </tr>
</table>

## Quick start

### With Docker (recommended)

You need [Docker](https://docs.docker.com/get-docker/) with Compose.

```bash
git clone https://github.com/doctorniz/marrow-tree.git
cd marrow-tree
docker compose up -d --build
docker compose logs marrow-tree   # shows your one-time setup code
```

Open <http://localhost:3000> (or `http://<your-server-ip>:3000`). The compose file keeps `marrow.db` and uploaded photos in a named volume (`marrow-data`), so rebuilding the image never loses your tree.

<details>
<summary>Plain <code>docker run</code> instead of Compose</summary>

```bash
docker build -t marrow-tree .
docker run -d --name marrow-tree --restart unless-stopped \
  -p 3000:3000 -v marrow-data:/data marrow-tree
docker logs marrow-tree
```

</details>

### Without Docker

Requires **Node.js 22.13 or newer** (which includes the built-in `node:sqlite` module). There is nothing to `npm install`.

```bash
git clone https://github.com/doctorniz/marrow-tree.git
cd marrow-tree
npm start                 # http://localhost:3000, data in ./data
```

To choose a different port or data folder:

```bash
PORT=8080 DATA_DIR=/srv/family npm start
```

<details>
<summary>Running under systemd</summary>

```ini
[Service]
WorkingDirectory=/opt/marrow-tree
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning server/index.js
Environment=DATA_DIR=/var/lib/marrow-tree
Restart=always
User=marrow
```

</details>

### First-run setup

The first time the server starts with an empty database, it prints a one-time **setup code** in its log:

```
  First run! Open the site in your browser to create the admin account.
  Your one-time setup code is:  4F9A1C2B
```

Open the site, enter that code, name your tree and create the admin account. The code stops a stranger from claiming a freshly started server before you do. To set your own code ahead of time, pass the `SETUP_CODE` environment variable.

## Privacy model

There are two separate controls.

<img src="docs/privacy-redaction.png" alt="Public visitor view showing family-only relatives as Private placeholders" width="100%">

<sub>What a public visitor sees: family-only relatives keep the tree's shape as "Private" placeholders with no names, dates or photos sent to the browser.</sub>

### 1. Per person and per photo

Every person and every photo is either:

| Visibility | Signed-in family | Everyone else |
| --- | --- | --- |
| **Family only** | Sees everything | Sees a *"Private"* placeholder card that keeps the tree's shape but hides the name, photo, dates, places and story |
| **Public** | Sees everything | Sees everything |

- The **person who added an entry** (or an admin) controls its visibility. Other editors can fix typos and add details, but cannot make a family-only person public.
- A **photo** is public only if the photo itself is marked public **and** everyone tagged in it is public. Tagging a family-only relative in a photo automatically hides that photo from visitors.
- New people default to **Family only**. An admin can change the default under *Settings → Site & privacy*. Keeping living relatives family-only is a good rule.
- Redaction happens **on the server**. Private details are never sent to a visitor's browser, and photo files are permission-checked on every request.

### 2. Whole site access

Configured under *Settings → Site & privacy*:

| Mode | Who can open the tree |
| --- | --- |
| **Open** | Anyone with the link sees public entries. |
| **Shared password** | Visitors enter a site password you hand out (handy for a reunion), then see public entries. They are *not* treated as family. |
| **Members only** | Nothing is visible until you sign in. |

"Family" always means **signed-in accounts**.

## Using the app

- **Navigating the tree.** Click anyone to centre the tree on them, and click the centred person again to open their details panel. Use the Ancestors and Descendants steppers to expand or narrow the view, or click `?` for the tree guide.
- **Adding and linking relatives.** Around the centred person are `+` buttons: above for a parent, below for a child, right for a partner, left for a sibling. Choose a parent link type (biological, adopted, step or foster) and either create someone new or link an existing person.
- **Dates.** Dates are free text, so `1952`, `Mar 1952`, `1952-03-04` and `about 1890` all work; ISO dates format cleanly.
- **Photos.** Open a profile and drag photos onto it or click *Add photos*. Click any photo to view it full-size, set or remove it as the profile photo, tag people, or edit its caption, date and visibility.
- **Starting person and "This is me".** Link your account to yourself under *Settings → Your account* so the tree opens on you and displays personal relationship badges. Admins can also choose a **Default starting person** under *Settings → Site & privacy* for visitors and unlinked members.

<details>
<summary>Keyboard shortcuts</summary>

| Key | Action |
| --- | --- |
| Arrow keys | Move between connected relatives |
| `Enter` | Open the centred person's details panel |
| `+` / `-` | Zoom in / zoom out |
| `/` | Jump to search |
| `Esc` | Close the current dialog or panel |

</details>

## Inviting family

Open *Settings → Family members → Create invite link* and pick a role:

| Role | Permissions |
| --- | --- |
| **Viewer** | Sees everything, including family-only entries, without editing rights. |
| **Editor** | Adds and edits people, relationships and photos. |
| **Admin** | Everything above, plus member management, site settings, imports and backups. |

Send the link however you like. Each link works once, expires after 14 days, and lets your relative pick their own username and password. Admins can change roles, issue temporary password resets, or remove an account while keeping everything that person contributed.

## Putting it on the internet (HTTPS)

Run Marrow Tree behind a reverse proxy that terminates HTTPS, and set `TRUST_PROXY=true` so the app reads real client IPs (for login rate limiting) and marks session cookies `Secure`.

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

If the proxy runs on the same machine, bind the container port to localhost only (`"127.0.0.1:3000:3000"` in `docker-compose.yml`). Search engines are asked not to index the site via `robots.txt` and a `noindex` meta tag.

## Backups and restore

Everything lives in the data folder (`/data` in Docker, `./data` locally):

```
/data/marrow.db      SQLite database: people, relationships, accounts, settings
/data/photos/        Uploaded photos (full size + thumbnail JPEGs)
```

**Offline archive (complete backup):** stop the container, archive the volume, then start it again.

```bash
docker compose stop
docker run --rm -v marrow-tree_marrow-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/marrow-backup-$(date +%F).tar.gz -C /data .
docker compose start
```

Restore by extracting the archive into an empty volume. Run `docker volume ls` to confirm your volume name (`<folder>_marrow-data`).

**While running:** *Settings → Import & export → Download database backup* creates a consistent online snapshot using SQLite `VACUUM INTO`. Copy `/data/photos` alongside it for a full restore.

**Portable copies:** any signed-in member can export **GEDCOM** (`.ged`) or **JSON** from *Settings → Import & export*. Both include family-only entries, so store them safely.

## Server options

All server-level settings are environment variables; everything else is configured inside the app.

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Port the HTTP server listens on. |
| `HOST` | `0.0.0.0` | Network interface to bind. |
| `DATA_DIR` | `/data` in Docker, `./data` otherwise | Folder holding `marrow.db` and `photos/`. |
| `TRUST_PROXY` | `false` | Trust `X-Forwarded-For/Proto/Host` from a reverse proxy. Enable only behind a proxy. |
| `SECURE_COOKIES` | auto | Force the `Secure` cookie flag on (`true`) or off (`false`). Auto enables it over HTTPS. |
| `SETUP_CODE` | random | First-run setup code. Printed in server logs when unset. |

## How it works

```
 ┌──────────────┐     JSON API + media      ┌────────────────┐    SQLite + JPEG    ┌──────────────┐
 │   Browser    │ ◀───────────────────────▶ │  server/app.js │ ◀─────────────────▶ │   DATA_DIR   │
 │  public/js/  │   redacted per viewer     │   Node.js 22   │   marrow.db/photos  │  (/data)     │
 └──────────────┘                           └────────────────┘                     └──────────────┘
```

1. **Serve.** `server/index.js` opens the SQLite database (applying migrations automatically) and starts a zero-dependency Node.js HTTP server.
2. **Redact.** `server/app.js` evaluates each request's session and access mode before serialising JSON or streaming JPEGs, stripping family-only details on the server.
3. **Render.** `public/` is a single-page app built from plain ES modules with no build step: `layout.js` computes the hourglass tree, `graph.js` resolves relationship paths, and `image.js` resizes and strips EXIF metadata from photos in the browser.

## Security notes

- Passwords are hashed with `scrypt`. Sessions are random tokens stored hashed in `HttpOnly`, `SameSite=Lax` cookies.
- Changing your password signs out your other sessions; changing the shared site password signs out all guests.
- Logins (per IP and username), site-password attempts, setup-code attempts and invite redemptions are rate limited.
- Every state-changing request requires a custom header browsers do not send cross-site, plus a same-origin `Origin` check (CSRF protection).
- A strict Content-Security-Policy ensures the app never loads scripts, styles, fonts or media from third-party domains.
- Uploads are validated as real JPEGs, stored under random filenames, and served only after a permission check.
- The Docker container runs as an unprivileged user.

Found a security issue? Please open an issue, or contact the maintainers privately for anything sensitive.

## Project layout

```
.
├── server/
│   ├── index.js              # server start-up and environment config
│   ├── app.js                # HTTP routes, permissions and privacy redaction
│   ├── db.js                 # SQLite schema and automatic migrations
│   ├── auth.js               # scrypt hashing, session tokens and rate limiting
│   ├── gedcom.js             # GEDCOM import and export
│   └── http.js               # static file serving, headers and JSON helpers
├── public/
│   ├── index.html            # app shell
│   ├── css/app.css           # all styles (light and dark themes)
│   └── js/
│       ├── app.js            # router, header and theme switcher
│       ├── layout.js         # hourglass tree layout
│       ├── graph.js          # relationship path finder and labels
│       ├── editor.js         # add/edit modals and photo uploads
│       ├── image.js          # client-side JPEG resize and EXIF stripping
│       ├── store.js          # client state and API calls
│       ├── lib.js            # DOM, date and formatting helpers
│       └── views/            # tree, person, people, settings and auth views
├── test/
│   └── api.test.js           # end-to-end API, privacy, GEDCOM and graph tests
├── docs/                     # README screenshots
├── Dockerfile
├── docker-compose.yml
└── LICENSE
```

## Testing

The `test/` folder holds 19 automated tests using Node's built-in `node:test` runner. They exercise first-run setup, CSRF and security headers, privacy redaction, photo permission checks, role enforcement, rate limiting, parent link types, GEDCOM and JSON round trips, and relationship-path labelling against an isolated temporary database.

```bash
npm test
```

For local development with automatic server restarts on file changes:

```bash
npm run dev     # refresh the browser for client-side changes
```

## Upgrading

```bash
git pull
docker compose up -d --build
```

Database schema migrations run automatically on start-up. Take a backup before upgrading.

## FAQ

**Can someone be married more than once, or have several partners?**
Yes. People can have any number of partners, each with its own relationship record (married, partners, divorced, separated or widowed) and dates.

**Does it handle adoption and step-parents?**
Yes. Every parent link carries a type (biological, adopted, step or foster) that you can pick when adding a relative or edit later from their profile.

**Why does the tree show a "Private" card instead of hiding the person completely?**
The placeholder preserves the shape of the family without revealing who someone is. If you would rather hide the entire tree from visitors, switch the site to **Members only** mode.

**Where is my data, and can I leave?**
Everything lives in one SQLite file plus a folder of JPEGs on your own disk, and GEDCOM export works with almost every genealogy program.

## License

[MIT](LICENSE). Use it however you want.
