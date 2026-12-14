import { api } from './lib.js';
import { buildGraph } from './graph.js';

export const state = {
  session: null,
  graph: null,
  treePrefs: loadPrefs(),
};

function loadPrefs() {
  try {
    return { up: 3, down: 3, ...JSON.parse(localStorage.getItem('mt:tree') || '{}') };
  } catch {
    return { up: 3, down: 3 };
  }
}

export function savePrefs() {
  try {
    localStorage.setItem('mt:tree', JSON.stringify(state.treePrefs));
  } catch {
    /* private mode */
  }
}

export function getTheme() {
  try {
    const v = localStorage.getItem('mt:theme');
    return v === 'light' || v === 'dark' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export function applyTheme(mode = getTheme()) {
  if (mode === 'light' || mode === 'dark') document.documentElement.dataset.theme = mode;
  else delete document.documentElement.dataset.theme;
}

export function setTheme(mode) {
  const clean = mode === 'light' || mode === 'dark' ? mode : 'auto';
  try {
    if (clean === 'auto') localStorage.removeItem('mt:theme');
    else localStorage.setItem('mt:theme', clean);
  } catch {
    /* private mode */
  }
  applyTheme(clean);
  window.dispatchEvent(new CustomEvent('mt:theme', { detail: clean }));
}

applyTheme();

export async function loadSession() {
  state.session = await api.get('/api/session');
  document.title = state.session.site.name;
  return state.session;
}

let graphPromise = null;
export function loadGraph(force = false) {
  if (state.graph && !force) return Promise.resolve(state.graph);
  if (!graphPromise || force) {
    graphPromise = api.get('/api/tree').then((data) => {
      state.graph = buildGraph(data);
      graphPromise = null;
      return state.graph;
    }, (err) => {
      graphPromise = null;
      throw err;
    });
  }
  return graphPromise;
}

/** Call after any change; views listening for mt:changed re-render. */
export async function changed() {
  await loadGraph(true);
  window.dispatchEvent(new CustomEvent('mt:changed'));
}

export const canEdit = () => !!state.session?.can_edit;
export const isFamily = () => !!state.session?.user;
export const isAdmin = () => state.session?.user?.role === 'admin';

export function navigate(path, { replace = false } = {}) {
  if (path === location.pathname + location.search) {
    window.dispatchEvent(new CustomEvent('mt:route'));
    return;
  }
  history[replace ? 'replaceState' : 'pushState']({}, '', path);
  window.dispatchEvent(new CustomEvent('mt:route'));
}

/** The person the tree opens on for this viewer. */
export function homePersonId() {
  const g = state.graph;
  if (!g || !g.size) return null;
  const preferred = state.session?.site?.home_person_id;
  if (preferred && g.get(preferred) && !g.get(preferred).private) return preferred;
  const firstPublic = [...g.people.values()].find((p) => !p.private);
  return (firstPublic || g.people.values().next().value).id;
}
