import { h, clear, api, field } from '../lib.js';
import { state, loadSession, navigate } from '../store.js';

function shell(root, title, subtitle, ...content) {
  clear(root).append(h('div.auth-page',
    h('div.auth-card',
      h('div.auth-logo', logo()),
      h('p.auth-site', state.session?.site?.name || 'Family tree'),
      h('h1.serif', title),
      subtitle && h('p.muted', subtitle),
      ...content)));
}

export function logo() {
  return h('svg.logo', { viewBox: '0 0 48 48', width: 44, height: 44, 'aria-hidden': 'true' },
    h('circle', { cx: 24, cy: 24, r: 23, class: 'logo-bg' }),
    h('path', { d: 'M24 38V24M24 24l-7-6M24 24l7-6M24 30l-5-3M24 29l5-3', class: 'logo-trunk' }),
    h('circle', { cx: 17, cy: 16, r: 4.5, class: 'logo-leaf' }),
    h('circle', { cx: 31, cy: 16, r: 4.5, class: 'logo-leaf' }),
    h('circle', { cx: 24, cy: 11, r: 4.5, class: 'logo-leaf alt' }));
}

function form(fields, submitLabel, onSubmit) {
  const error = h('p.form-error', { role: 'alert' });
  const submit = h('button.btn.btn-primary.btn-block', { type: 'submit' }, submitLabel);
  const el = h('form.auth-form', fields, error, submit);
  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.textContent = '';
    submit.disabled = true;
    submit.classList.add('is-busy');
    try {
      await onSubmit();
    } catch (err) {
      error.textContent = err.message;
    } finally {
      submit.disabled = false;
      submit.classList.remove('is-busy');
    }
  });
  return el;
}

function nextPath() {
  const next = new URLSearchParams(location.search).get('next');
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/tree';
}

async function enter(path) {
  await loadSession();
  state.graph = null;
  window.dispatchEvent(new CustomEvent('mt:session', { detail: { reset: true } }));
  navigate(path, { replace: true });
}

export function loginView(root) {
  const username = h('input.input', { autocomplete: 'username', autofocus: true, autocapitalize: 'none', spellcheck: false });
  const password = h('input.input', { type: 'password', autocomplete: 'current-password' });
  const access = state.session.site.access;
  shell(root, 'Family sign in', 'Sign in to see and add everyone in the tree.',
    form([field('Username', username), field('Password', password)], 'Sign in', async () => {
      await api.post('/api/login', { username: username.value, password: password.value });
      await enter(nextPath());
    }),
    h('p.auth-foot.muted', 'No account? Ask whoever runs this tree to send you an invite link.'),
    access === 'password' && !state.session.can_view && h('p.auth-foot', h('a', { href: '/unlock' }, 'I have the site password instead')),
    access === 'public' && h('p.auth-foot', h('a', { href: '/tree' }, 'Just browsing? View the public tree')));
}

export function unlockView(root) {
  const password = h('input.input', { type: 'password', autocomplete: 'current-password', autofocus: true });
  shell(root, 'This tree is password protected', 'Enter the password you were given to look around.',
    form([field('Site password', password)], 'Open the tree', async () => {
      await api.post('/api/unlock', { password: password.value });
      await enter(nextPath());
    }),
    h('p.auth-foot', h('a', { href: '/login' }, 'Family member? Sign in instead')));
}

export function setupView(root) {
  const code = h('input.input', { autocomplete: 'off', autofocus: true, autocapitalize: 'characters', spellcheck: false });
  const siteName = h('input.input', { value: 'Our Family Tree' });
  const displayName = h('input.input', { autocomplete: 'name' });
  const username = h('input.input', { autocomplete: 'username', autocapitalize: 'none', spellcheck: false });
  const password = h('input.input', { type: 'password', autocomplete: 'new-password', minLength: 8 });
  const access = h('select.input',
    h('option', { value: 'public' }, 'Open — anyone with the link sees entries marked public'),
    h('option', { value: 'private' }, 'Private — only signed-in family can see anything'));
  shell(root, 'Welcome! Let’s set up your tree', 'You’ll be the admin. You can invite family and change everything later.',
    form([
      field('Setup code', code, 'Printed in the server log when it first started (e.g. docker compose logs).'),
      field('Name of your tree', siteName),
      field('Your name', displayName),
      h('div.grid-2', field('Username', username), field('Password', password, 'At least 8 characters.')),
      field('Who can look at the tree?', access, 'You can also set a shared site password later in Settings.'),
    ], 'Create my tree', async () => {
      await api.post('/api/setup', {
        setup_code: code.value, site_name: siteName.value, display_name: displayName.value,
        username: username.value, password: password.value, access: access.value,
      });
      await enter('/tree');
    }));
}

export async function inviteView(root, params) {
  let invite;
  try {
    invite = await api.get(`/api/invite/${encodeURIComponent(params.token)}`);
  } catch (err) {
    shell(root, 'Invite not valid', err.message, h('a.btn.btn-block', { href: '/' }, 'Go to the tree'));
    return;
  }
  const roleText = { viewer: 'see everyone in the tree', editor: 'see and add to the tree', admin: 'see, add to and manage the tree' }[invite.role];
  const displayName = h('input.input', { autocomplete: 'name', autofocus: true });
  const username = h('input.input', { autocomplete: 'username', autocapitalize: 'none', spellcheck: false });
  const password = h('input.input', { type: 'password', autocomplete: 'new-password' });
  shell(root, `You’re invited to ${invite.site_name}`, `Create an account so you can ${roleText}.`,
    form([
      field('Your name', displayName, 'How you’ll appear to the rest of the family.'),
      h('div.grid-2', field('Username', username), field('Password', password, 'At least 8 characters.')),
    ], 'Join the family tree', async () => {
      await api.post(`/api/invite/${encodeURIComponent(params.token)}`, {
        display_name: displayName.value, username: username.value, password: password.value,
      });
      await enter('/tree');
    }));
}

