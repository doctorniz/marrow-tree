import { h, add, clear, api, icon, avatar, displayName, lifeSpan, showError, toast } from './lib.js';
import { state, loadSession, loadGraph, navigate, canEdit, getTheme, setTheme } from './store.js';
import { matches, sortedPeople } from './graph.js';
import { openPersonForm } from './editor.js';
import { treeView } from './views/tree.js';
import { personView } from './views/person.js';
import { peopleView } from './views/people.js';
import { settingsView } from './views/settings.js';
import { loginView, unlockView, setupView, inviteView, logo } from './views/auth.js';

const ROUTES = [
  [/^\/$/, treeView, 'tree'],
  [/^\/tree(?:\/(?<id>\d+))?$/, treeView, 'tree'],
  [/^\/person\/(?<id>\d+)$/, personView, 'person'],
  [/^\/people$/, peopleView, 'people'],
  [/^\/settings(?:\/(?<tab>\w+))?$/, settingsView, 'settings'],
  [/^\/login$/, loginView, 'auth', { public: true }],
  [/^\/unlock$/, unlockView, 'auth', { public: true }],
  [/^\/setup$/, setupView, 'auth', { public: true }],
  [/^\/invite\/(?<token>[\w-]+)$/, inviteView, 'auth', { public: true }],
];

const header = h('header.topbar');
const main = h('main#main', { tabindex: -1 });
let current = null;
let currentSection = null;

document.body.append(h('a.skip-link', { href: '#main' }, 'Skip to content'), header, main);

function themeButton() {
  const mode = getTheme();
  const isDark = mode === 'dark' || (mode === 'auto' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  const label = isDark ? 'Switch to light theme' : 'Switch to dark theme';
  return h('button.icon-btn.theme-btn', {
    type: 'button', title: label, 'aria-label': label,
    on: {
      click: () => {
        setTheme(isDark ? 'light' : 'dark');
      },
    },
  }, icon(isDark ? 'sun' : 'moon', 17));
}

function renderHeader(section) {
  currentSection = section;
  clear(header);
  header.hidden = section === 'auth';
  if (section === 'auth') return;
  const s = state.session;
  const link = (href, label, ic, active) => h('a.nav-link', { href, class: active ? 'active' : '', 'aria-current': active ? 'page' : null }, icon(ic, 17), h('span', label));
  add(header,
    h('a.brand', { href: '/' }, logo(), h('span.brand-name', s.site.name)),
    h('nav.nav', link('/tree', 'Tree', 'tree', section === 'tree'), link('/people', 'People', 'users', section === 'people')),
    searchBox(),
    h('div.topbar-right',
      canEdit() && h('button.btn.btn-primary.btn-add', {
        type: 'button',
        on: { click: async () => { const id = await openPersonForm({}); if (id) navigate(`/person/${id}`); } },
      }, icon('plus', 16), h('span', 'Add person')),
      themeButton(),
      s.user ? userMenu() : h('a.btn.btn-ghost', { href: `/login?next=${encodeURIComponent(location.pathname)}` }, icon('user', 16), h('span', 'Family sign in'))));
}

function userMenu() {
  const u = state.session.user;
  const menu = h('div.menu', { role: 'menu', hidden: true },
    h('div.menu-head', h('strong', u.display_name), h('span.muted', u.role)),
    h('a.menu-item', { href: '/settings', role: 'menuitem' }, icon('settings', 16), 'Settings'),
    u.person_id && h('a.menu-item', { href: `/person/${u.person_id}`, role: 'menuitem' }, icon('user', 16), 'My profile'),
    h('button.menu-item', {
      type: 'button', role: 'menuitem',
      on: {
        click: async () => {
          await api.post('/api/logout');
          await loadSession();
          state.graph = null;
          toast('Signed out');
          navigate('/');
        },
      },
    }, icon('logout', 16), 'Sign out'));
  const btn = h('button.user-btn', { type: 'button', 'aria-haspopup': 'menu', 'aria-label': 'Account menu' },
    h('span.user-initial', (u.display_name || u.username)[0].toUpperCase()));
  const close = (e) => {
    if (e && wrap.contains(e.target) && !e.target.closest('.menu-item')) return;
    menu.hidden = true;
    document.removeEventListener('click', close);
  };
  btn.addEventListener('click', () => {
    menu.hidden = !menu.hidden;
    if (!menu.hidden) setTimeout(() => document.addEventListener('click', close));
  });
  const wrap = h('div.user-wrap', btn, menu);
  return wrap;
}

function searchBox() {
  const input = h('input.input.header-search', { type: 'search', placeholder: 'Find someone…', 'aria-label': 'Find someone', autocomplete: 'off' });
  const results = h('div.search-results', { role: 'listbox', hidden: true });
  let items = [];
  let active = 0;
  const go = (p) => {
    input.value = '';
    results.hidden = true;
    input.blur();
    navigate(`/tree/${p.id}`);
  };
  const draw = async () => {
    const q = input.value.trim();
    if (!q) {
      results.hidden = true;
      return;
    }
    const g = await loadGraph().catch(() => null);
    if (!g) return;
    items = sortedPeople(g).filter((p) => matches(p, q)).slice(0, 8);
    active = 0;
    clear(results);
    if (!items.length) results.append(h('div.search-empty.muted', 'No matches'));
    items.forEach((p, i) => results.append(h('button.search-item', {
      type: 'button', role: 'option', class: i === active ? 'active' : '',
      on: { mousedown: (e) => { e.preventDefault(); go(p); } },
    }, avatar(p, 'xs'), h('span', displayName(p, { full: true })), h('span.muted', lifeSpan(p)))));
    results.hidden = false;
  };
  input.addEventListener('input', draw);
  input.addEventListener('blur', () => setTimeout(() => { results.hidden = true; }, 150));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(items.length, 1);
      [...results.children].forEach((c, i) => c.classList.toggle('active', i === active));
    } else if (e.key === 'Enter' && items[active]) {
      go(items[active]);
    } else if (e.key === 'Escape') {
      input.value = '';
      results.hidden = true;
      input.blur();
    }
  });
  // "/" focuses search from anywhere.
  return h('div.search-box', icon('search', 16), input, results);
}

document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !e.target.closest('input, textarea, select') && !document.body.classList.contains('modal-open')) {
    const input = header.querySelector('.header-search');
    if (input) {
      e.preventDefault();
      input.focus();
    }
  }
});

async function route() {
  const path = location.pathname;
  let match = null;
  for (const [re, view, section, opts] of ROUTES) {
    const m = re.exec(path);
    if (m) {
      match = { view, section, params: m.groups || {}, opts: opts || {} };
      break;
    }
  }
  const s = state.session;

  // Gatekeeping: first-run setup, then site access.
  if (s.needs_setup && path !== '/setup') return navigate('/setup', { replace: true });
  if (!s.needs_setup && path === '/setup') return navigate('/', { replace: true });
  if (!match) {
    renderHeader('none');
    clear(main).append(h('div.page.narrow', h('div.empty-card', h('h1.serif', 'Page not found'), h('a.btn', { href: '/' }, 'Go to the tree'))));
    return;
  }
  if (!match.opts.public && !s.can_view) {
    const next = encodeURIComponent(path);
    return navigate(s.site.access === 'password' ? `/unlock?next=${next}` : `/login?next=${next}`, { replace: true });
  }

  // Same view (e.g. moving around the tree): let it update in place for smooth animation.
  if (current && current.view === match.view && current.instance?.update) {
    current.instance.update(match.params);
    return;
  }
  current?.instance?.destroy?.();
  renderHeader(match.section);
  document.body.dataset.section = match.section;
  const token = {};
  current = { view: match.view, token, instance: null };
  clear(main).append(h('div.loading', h('span.spinner'), 'Loading…'));
  try {
    const instance = await match.view(main, match.params);
    if (current?.token === token) current.instance = instance;
    else instance?.destroy?.();
  } catch (err) {
    if (err.status === 401) {
      await loadSession();
      return route();
    }
    clear(main).append(h('div.page.narrow', h('div.empty-card', h('h1.serif', 'Something went wrong'), h('p.muted', err.message), h('button.btn', { type: 'button', on: { click: () => route() } }, 'Try again'))));
  }
  window.scrollTo(0, 0);
}

// Internal links use the router instead of a full reload.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (!a || a.target || a.hasAttribute('download') || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/')) return;
  e.preventDefault();
  navigate(url.pathname + url.search);
});

window.addEventListener('popstate', route);
window.addEventListener('mt:route', route);
window.addEventListener('mt:session', (e) => {
  if (e.detail?.reset) {
    current?.instance?.destroy?.();
    current = null;
  } else if (currentSection && currentSection !== 'auth') {
    renderHeader(currentSection);
  }
});
window.addEventListener('mt:theme', () => {
  if (currentSection && currentSection !== 'auth') renderHeader(currentSection);
});
window.addEventListener('mt:locked', async () => {
  await loadSession();
  current = null;
  route();
});

(async function start() {
  try {
    await loadSession();
  } catch (err) {
    clear(main).append(h('div.page.narrow', h('div.empty-card', h('h1.serif', 'Can’t reach the server'), h('p.muted', err.message))));
    return;
  }
  route();
})().catch(showError);
