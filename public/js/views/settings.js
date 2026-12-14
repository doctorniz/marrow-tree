import { h, add, clear, api, icon, field, toast, showError, confirmDialog, modal, displayName, busy } from '../lib.js';
import { state, loadSession, loadGraph, isAdmin, navigate, changed, getTheme, setTheme } from '../store.js';
import { personPicker, visibilityPicker } from '../editor.js';

const ROLE_TEXT = {
  viewer: 'Family viewer — can see everything, change nothing',
  editor: 'Editor — can add and edit people and photos',
  admin: 'Admin — everything, plus members and site settings',
};

export async function settingsView(root, params) {
  if (!state.session.user) {
    navigate('/login?next=/settings', { replace: true });
    return {};
  }
  await loadGraph();
  const tabs = [
    ['account', 'Your account', 'user'],
    ...(isAdmin() ? [['site', 'Site & privacy', 'lock'], ['members', 'Family members', 'users']] : []),
    ['data', 'Import & export', 'download'],
  ];
  const tab = tabs.some((t) => t[0] === params.tab) ? params.tab : 'account';
  const body = h('div.settings-body');
  clear(root).append(h('div.page.settings',
    h('h1.serif', 'Settings'),
    h('div.settings-layout',
      h('nav.settings-nav', tabs.map(([id, label, ic]) => h('a', { href: `/settings/${id}`, class: id === tab ? 'active' : '', 'aria-current': id === tab ? 'page' : null }, icon(ic, 16), label))),
      body)));
  await ({ account, site, members, data })[tab](body);
  return {};
}

function section(title, description, ...content) {
  return h('section.card-section', h('h2.section-title', title), description && h('p.muted.section-desc', description), ...content);
}

// ---------------------------------------------------------------- account

async function account(body) {
  const user = state.session.user;
  const g = state.graph;
  const name = h('input.input', { value: user.display_name });
  const saveName = h('button.btn', { type: 'submit' }, 'Save');
  const nameForm = h('form.inline-form', field('Display name', name), saveName);
  nameForm.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(saveName, async () => {
      try {
        await api.patch('/api/me', { display_name: name.value });
        await loadSession();
        window.dispatchEvent(new CustomEvent('mt:session'));
        toast('Name updated');
      } catch (err) {
        showError(err);
      }
    })();
  });

  const me = user.person_id ? g.get(user.person_id) : null;
  const meLine = h('div.me-line',
    me ? h('span', 'You are ', h('strong', displayName(me, { full: true })), ' in the tree. The tree opens on you.') : h('span.muted', 'Link yourself to your entry and the tree will open centred on you.'),
    h('button.btn.btn-sm', {
      type: 'button',
      on: {
        click: () => {
          const m = modal({
            title: 'Which person is you?',
            content: personPicker({
              onPick: async (p) => {
                try {
                  await api.patch('/api/me', { person_id: p.id });
                  await loadSession();
                  m.close();
                  account(clear(body));
                  toast('Linked');
                } catch (err) {
                  showError(err);
                }
              },
            }),
          });
        },
      },
    }, me ? 'Change' : 'Choose'),
    me && h('button.btn.btn-sm.btn-ghost', {
      type: 'button',
      on: { click: async () => { await api.patch('/api/me', { person_id: null }); await loadSession(); account(clear(body)); } },
    }, 'Unlink'));

  const current = h('input.input', { type: 'password', autocomplete: 'current-password' });
  const next = h('input.input', { type: 'password', autocomplete: 'new-password' });
  const savePw = h('button.btn', { type: 'submit' }, 'Change password');
  const pwForm = h('form', h('div.grid-2', field('Current password', current), field('New password', next, 'At least 8 characters. You’ll stay signed in here and be signed out everywhere else.')), savePw);
  pwForm.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(savePw, async () => {
      try {
        await api.patch('/api/me', { current_password: current.value, new_password: next.value });
        current.value = '';
        next.value = '';
        toast('Password changed');
      } catch (err) {
        showError(err);
      }
    })();
  });

  const themeName = `theme-${Math.random()}`;
  const currentTheme = getTheme();
  const themePicker = h('div.segmented', { role: 'radiogroup', 'aria-label': 'Theme' },
    [['auto', 'System'], ['light', 'Light'], ['dark', 'Dark']].map(([v, label]) => {
      const input = h('input', { type: 'radio', name: themeName, value: v, checked: v === currentTheme });
      input.addEventListener('change', () => {
        setTheme(v);
        toast(`Theme set to ${label.toLowerCase()}`);
      });
      return h('label', input, h('span', label));
    }));

  body.append(
    section('Profile', `Signed in as ${user.username} · ${ROLE_TEXT[user.role]}`, nameForm),
    section('This is me', null, meLine),
    section('Appearance', 'Choose light, dark, or match your device automatically.', themePicker),
    section('Password', null, pwForm));
}

// ---------------------------------------------------------------- site

async function site(body) {
  const s = await api.get('/api/settings');
  const g = state.graph;
  const name = h('input.input', { value: s.site_name });
  let homePersonId = s.home_person_id || null;
  const homeLine = h('div.me-line');
  const renderHomeLine = () => {
    const p = homePersonId ? g.get(homePersonId) : null;
    clear(homeLine);
    add(homeLine,
      p
        ? h('span', 'The tree opens centred on ', h('strong', displayName(p, { full: true })), '.')
        : h('span.muted', 'No starting person chosen yet — opens on the first visible person.'),
      h('button.btn.btn-sm', {
        type: 'button',
        disabled: !g.size,
        on: {
          click: () => {
            const m = modal({
              title: 'Choose starting person',
              content: personPicker({
                onPick: (picked) => {
                  homePersonId = picked.id;
                  renderHomeLine();
                  m.close();
                },
              }),
            });
          },
        },
      }, p ? 'Change' : 'Choose'),
      p && h('button.btn.btn-sm.btn-ghost', {
        type: 'button',
        on: { click: () => { homePersonId = null; renderHomeLine(); } },
      }, 'Clear'));
  };
  renderHomeLine();

  const modes = [
    ['public', 'Open', 'Anyone with the link can see people and photos marked Public. Family-only entries show as “Private”.', 'globe'],
    ['password', 'Shared password', 'Visitors need a site password to see Public entries. Handy for a family reunion link.', 'lock'],
    ['private', 'Members only', 'Nothing is visible until you sign in with a family account.', 'users'],
  ];
  let access = s.access;
  const accessGroup = h('div.choices', modes.map(([v, title, text, ic]) => {
    const input = h('input', { type: 'radio', name: 'access', value: v, checked: v === s.access });
    input.addEventListener('change', () => {
      access = v;
      pwField.hidden = v !== 'password';
    });
    return h('label.choice', input, h('span.choice-body', h('span.choice-title', icon(ic, 16), title), h('span.choice-text', text)));
  }));
  const sitePw = h('input.input', { type: 'password', autocomplete: 'new-password', placeholder: s.has_site_password ? 'Leave blank to keep the current password' : 'Choose a password to share' });
  const pwField = field('Site password', sitePw, 'Changing it signs out everyone who used the old one.');
  pwField.hidden = s.access !== 'password';
  const vis = visibilityPicker(s.default_visibility, { note: 'Used as the starting choice when someone adds a person. They can still change it.' });
  vis.el.querySelector('legend').textContent = 'Default for new people';
  const save = h('button.btn.btn-primary', { type: 'submit' }, 'Save settings');
  const form = h('form',
    section('Your tree', null, field('Name', name), h('div.field', h('label', 'Default starting person'), homeLine, h('p.hint', 'Visitors and members who haven’t linked “This is me” start here.'))),
    section('Who can look at the tree?', 'Signed-in family members can always see everything. These options control everyone else.',
      h('fieldset.field', accessGroup), pwField),
    section('New people', null, vis.el),
    h('div.form-actions', save));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(save, async () => {
      try {
        const payload = { site_name: name.value, default_visibility: vis.value, home_person_id: homePersonId || '' };
        if (sitePw.value) payload.site_password = sitePw.value;
        payload.access = access;
        await api.patch('/api/settings', payload);
        await loadSession();
        window.dispatchEvent(new CustomEvent('mt:session'));
        sitePw.value = '';
        toast('Settings saved');
      } catch (err) {
        showError(err);
      }
    })();
  });
  body.append(form);
}

// ---------------------------------------------------------------- members

async function members(body) {
  const { users, invites } = await api.get('/api/users');
  const me = state.session.user;
  const reload = () => members(clear(body));

  const roleSelect = (u) => {
    const sel = h('select.input.input-sm', { 'aria-label': `Role for ${u.display_name}`, disabled: u.id === me.id },
      ['viewer', 'editor', 'admin'].map((r) => h('option', { value: r, selected: r === u.role }, r[0].toUpperCase() + r.slice(1))));
    sel.addEventListener('change', async () => {
      try {
        await api.patch(`/api/users/${u.id}`, { role: sel.value });
        toast(`${u.display_name} is now ${sel.value === 'admin' ? 'an admin' : `a ${sel.value}`}`);
      } catch (err) {
        showError(err);
        sel.value = u.role;
      }
    });
    return sel;
  };

  const rows = users.map((u) => h('div.member',
    h('div.member-main', h('strong', u.display_name, u.id === me.id && h('span.muted', ' (you)')), h('span.muted', `@${u.username}${u.last_login_at ? ` · last seen ${u.last_login_at.slice(0, 10)}` : ''}`)),
    roleSelect(u),
    u.id !== me.id && h('div.member-actions',
      h('button.btn.btn-sm.btn-ghost', {
        type: 'button',
        on: {
          click: async () => {
            const ok = await confirmDialog({ title: `Reset ${u.display_name}’s password?`, message: 'They’ll be signed out and you’ll get a temporary password to pass on to them.', confirmLabel: 'Reset' });
            if (!ok) return;
            try {
              const r = await api.patch(`/api/users/${u.id}`, { reset_password: true });
              modal({ title: 'Temporary password', content: h('div', h('p.muted', `Give this to ${u.display_name}. They can change it in Settings after signing in.`), copyBox(r.temporary_password)) });
            } catch (err) {
              showError(err);
            }
          },
        },
      }, 'Reset password'),
      h('button.btn.btn-sm.btn-ghost.btn-danger-text', {
        type: 'button',
        on: {
          click: async () => {
            const ok = await confirmDialog({ title: `Remove ${u.display_name}?`, message: 'Their account is deleted. Everything they added stays in the tree.', confirmLabel: 'Remove', danger: true });
            if (!ok) return;
            try {
              await api.del(`/api/users/${u.id}`);
              reload();
            } catch (err) {
              showError(err);
            }
          },
        },
      }, 'Remove'))));

  const inviteRole = h('select.input', ['viewer', 'editor', 'admin'].map((r) => h('option', { value: r, selected: r === 'editor' }, ROLE_TEXT[r])));
  const inviteNote = h('input.input', { placeholder: 'e.g. Aunt Mary' });
  const createBtn = h('button.btn.btn-primary', { type: 'submit' }, icon('link', 16), 'Create invite link');
  const inviteForm = h('form', h('div.grid-2', field('They can…', inviteRole), field('Note (only you see this)', inviteNote)), createBtn);
  inviteForm.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(createBtn, async () => {
      try {
        const r = await api.post('/api/invites', { role: inviteRole.value, note: inviteNote.value, days: 14 });
        const url = `${location.origin}${r.path}`;
        modal({
          title: 'Invite link ready',
          content: h('div', h('p.muted', 'Send this link to them however you like (message, email…). It works once and expires in 14 days.'), copyBox(url)),
          onClose: reload,
        });
      } catch (err) {
        showError(err);
      }
    })();
  });

  const pending = invites.map((inv) => h('div.member',
    h('div.member-main', h('strong', inv.note || 'Invite'), h('span.muted', `${inv.role} · expires ${inv.expires_at.slice(0, 10)}`)),
    h('button.btn.btn-sm.btn-ghost.btn-danger-text', { type: 'button', on: { click: async () => { await api.del(`/api/invites/${inv.id}`); reload(); } } }, 'Cancel invite')));

  add(body,
    section('Invite family', 'Invites are links. Whoever opens one chooses their own username and password.', inviteForm),
    pending.length > 0 && section('Pending invites', null, h('div.member-list', pending)),
    section('Members', null, h('div.member-list', rows)));
}

function copyBox(text) {
  const input = h('input.input.copy-input', { value: text, readOnly: true, on: { focus: (e) => e.target.select() } });
  const btn = h('button.btn', {
    type: 'button',
    on: {
      click: async () => {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          input.select();
          document.execCommand?.('copy');
        }
        btn.textContent = 'Copied';
        setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
      },
    },
  }, 'Copy');
  return h('div.copy-box', input, btn);
}

// ---------------------------------------------------------------- data

async function data(body) {
  body.append(section('Export', 'Download everything — including family-only entries. Keep these files somewhere safe.',
    h('div.button-row',
      h('a.btn', { href: '/api/export/gedcom', download: true }, icon('download', 16), 'GEDCOM (.ged)'),
      h('a.btn', { href: '/api/export/json', download: true }, icon('download', 16), 'JSON')),
    h('p.hint', 'GEDCOM works with almost every other genealogy program. Photos aren’t included; they live in the server’s data folder.')));

  if (!isAdmin()) return;

  const file = h('input', { type: 'file', accept: '.ged,.gedcom,text/plain' });
  const vis = visibilityPicker('family', { note: 'Applied to everyone in the file. You can change people one at a time afterwards.' });
  const importBtn = h('button.btn.btn-primary', { type: 'button' }, icon('upload', 16), 'Import');
  importBtn.addEventListener('click', busy(importBtn, async () => {
    const f = file.files[0];
    if (!f) {
      toast('Choose a .ged file first', { type: 'error' });
      return;
    }
    const ok = await confirmDialog({ title: `Import ${f.name}?`, message: 'Everyone in the file is added as new people. Nothing already in your tree is changed.', confirmLabel: 'Import' });
    if (!ok) return;
    try {
      const r = await api.post('/api/import/gedcom', { text: await f.text(), visibility: vis.value });
      await changed();
      toast(`Imported ${r.people} people and ${r.families} families`);
    } catch (err) {
      showError(err);
    }
  }));
  body.append(
    section('Import a GEDCOM file', 'Bring in a tree from Ancestry, FamilySearch, Gramps, MyHeritage or similar.', h('div.field', file), vis.el, importBtn),
    section('Backup', 'Download a complete copy of the database (accounts, people, relationships, settings). Back up the photos folder separately — see the README.',
      h('a.btn', { href: '/api/admin/backup', download: true }, icon('download', 16), 'Download database backup')));
}
