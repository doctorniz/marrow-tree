import {
  h, add, clear, api, icon, avatar, displayName, lifeSpan, formatDate, visibilityBadge, showError, toast, confirmDialog, modal,
} from '../lib.js';
import { state, loadGraph, canEdit, isFamily, navigate, changed } from '../store.js';
import {
  openPersonForm, openPhotoUpload, openPhotoEdit, deletePerson, openUnionEdit, enableDrop,
} from '../editor.js';

const UNION_LABEL = { married: 'Married', partner: 'Partners', divorced: 'Divorced', separated: 'Separated', widowed: 'Widowed' };
const PARENT_KIND = { adopted: 'adopted', step: 'step', foster: 'foster' };

export async function personView(root, params) {
  const id = Number(params.id);
  let data;

  async function load() {
    await loadGraph();
    data = await api.get(`/api/people/${id}`);
    draw();
  }

  function draw() {
    const g = state.graph;
    const p = data.person;
    const editor = canEdit();
    clear(root);

    if (p.private) {
      root.append(h('div.page.narrow', h('div.empty-card',
        h('div.empty-art', icon('lock', 40)),
        h('h1.serif', 'This person is private'),
        h('p.muted', 'Their details are only visible to signed-in family members.'),
        h('div.row-center', h('a.btn', { href: `/tree/${id}` }, 'Show in tree'), h('a.btn.btn-primary', { href: `/login?next=/person/${id}` }, 'Family sign in')))));
      return;
    }

    const born = [formatDate(p.birth_date), p.birth_place].filter(Boolean).join(' · ');
    const died = [formatDate(p.death_date), p.death_place].filter(Boolean).join(' · ');

    const hero = h('section.profile-hero',
      h('button.profile-photo', {
        type: 'button', 'aria-label': 'View photo', disabled: !p.photo,
        on: { click: () => { const ph = data.photos.find((x) => x.id === p.photo_id) || data.photos[0]; if (ph) openLightbox(data.photos, data.photos.indexOf(ph)); } },
      }, avatar(p, 'xxl')),
      h('div.profile-head',
        h('div.profile-badges', visibilityBadge(p.visibility), !p.is_living && h('span.badge', 'Deceased')),
        h('h1.serif.profile-name', displayName(p, { full: true })),
        p.nickname && h('p.profile-nick', `Known as “${p.nickname}”`),
        h('dl.facts.facts-inline',
          born && [h('dt', 'Born'), h('dd', born)],
          died && [h('dt', 'Died'), h('dd', died)],
          !born && !died && [h('dt', 'Life'), h('dd.muted', lifeSpan(p) || 'No dates yet')]),
        h('div.profile-actions',
          h('a.btn', { href: `/tree/${p.id}` }, icon('tree', 16), 'Show in tree'),
          editor && h('button.btn.btn-primary', { type: 'button', on: { click: async () => { if (await openPersonForm({ person: p })) load(); } } }, icon('edit', 16), 'Edit'),
          editor && p.can_manage && h('button.btn.btn-ghost.btn-danger-text', {
            type: 'button', on: { click: async () => { if (await deletePerson(p)) navigate('/tree'); } },
          }, icon('trash', 16), 'Delete'))));

    const about = h('section.card-section',
      h('h2.section-title', 'About'),
      p.bio
        ? h('div.bio', p.bio.split(/\n{2,}/).map((para) => h('p', para)))
        : h('p.muted', editor ? 'No story yet. Add memories, work, places they lived — anything worth remembering.' : 'No story yet.'),
      editor && !p.bio && h('button.btn.btn-sm', { type: 'button', on: { click: async () => { if (await openPersonForm({ person: p })) load(); } } }, icon('edit', 14), 'Write something'));

    const family = h('section.card-section', h('h2.section-title', 'Family'), familyGroups(p));

    const photoGrid = h('div.photo-grid', data.photos.map((ph, i) => h('button.photo-tile', {
      type: 'button', 'aria-label': ph.caption || 'Photo', on: { click: () => openLightbox(data.photos, i) },
    }, h('img', { src: ph.thumb, alt: ph.caption || '', loading: 'lazy' }),
    ph.visibility === 'family' || !ph.public_ok ? h('span.photo-lock', { title: 'Family only' }, icon('lock', 12)) : null)));
    if (editor) {
      photoGrid.prepend(h('button.photo-tile.photo-add', { type: 'button', on: { click: () => upload() } }, icon('plus', 24), h('span', 'Add photos')));
    }
    const photos = h('section.card-section',
      h('h2.section-title', 'Photos', h('span.count', String(data.photos.length))),
      data.photos.length || editor ? photoGrid : h('p.muted', 'No photos yet.'));
    if (editor) enableDrop(photos, (files) => upload(files));

    const meta = isFamily() && h('p.meta-line.muted',
      p.created_by_name && `Added by ${p.created_by_name}`,
      p.updated_by_name && p.updated_by_name !== p.created_by_name && ` · last edited by ${p.updated_by_name}`);

    root.append(h('div.page.profile',
      h('a.back-link', { href: `/tree/${p.id}` }, icon('back', 16), 'Tree'),
      hero,
      h('div.profile-columns', h('div', about, photos), h('div', family)),
      meta));
  }

  async function upload(files) {
    if (await openPhotoUpload(data.person, files)) load();
  }

  function familyGroups(p) {
    const g = state.graph;
    const editor = canEdit();
    const chip = (rid, sub, actions) => {
      const r = g.get(rid);
      return h('div.rel',
        h('a.rel-main', { href: r.private ? `/tree/${rid}` : `/person/${rid}` }, avatar(r, 'sm'),
          h('span.rel-text', h('span.rel-name', displayName(r, { full: true })), h('span.rel-sub', [lifeSpan(r), sub].filter(Boolean).join(' · ')))),
        editor && actions);
    };
    const unlinkParent = (parentId, childId) => h('button.icon-btn.rel-x', {
      type: 'button', title: 'Remove this connection', 'aria-label': 'Remove this connection',
      on: {
        click: async () => {
          const ok = await confirmDialog({
            title: 'Remove this connection?',
            message: `${displayName(g.get(parentId))} will no longer be recorded as a parent of ${displayName(g.get(childId))}. Both stay in the tree.`,
            confirmLabel: 'Remove', danger: true,
          });
          if (!ok) return;
          try {
            await api.del('/api/relationships/parent', { parent_id: parentId, child_id: childId });
            await changed();
            load();
          } catch (err) {
            showError(err);
          }
        },
      },
    }, icon('x', 14));
    const add = (label, as) => editor && h('button.rel-add', {
      type: 'button',
      on: { click: async () => { if (await openPersonForm({ relation: { as, of: p.id } })) load(); } },
    }, icon('plus', 14), label);

    const parentLinks = g.parentLinks(p.id);
    const partnerLinks = g.partnerLinks(p.id);
    const childLinks = g.childLinks(p.id);
    const siblings = g.siblingsOf(p.id);
    const group = (title, items, addBtn) => h('div.rel-group', h('h3', title), items.length ? items : null, addBtn);

    return h('div',
      group('Parents', parentLinks.map((l) => chip(l.id, PARENT_KIND[l.kind], unlinkParent(l.id, p.id))), parentLinks.length < 2 && add('Add parent', 'parent')),
      group('Partners', partnerLinks.map((l) => {
        const u = l.union;
        const sub = [UNION_LABEL[u.kind], u.start_date && formatDate(u.start_date)].filter(Boolean).join(' ');
        return chip(l.id, sub, h('button.icon-btn.rel-x', {
          type: 'button', title: 'Edit relationship', 'aria-label': 'Edit relationship',
          on: { click: async () => { if (await openUnionEdit(u, p, g.get(l.id))) load(); } },
        }, icon('edit', 14)));
      }), add('Add partner', 'partner')),
      group('Children', childLinks.map((l) => chip(l.id, PARENT_KIND[l.kind], unlinkParent(p.id, l.id))), add('Add child', 'child')),
      (siblings.length > 0 || parentLinks.length > 0) && group('Siblings', siblings.map((sid) => chip(sid)), parentLinks.length > 0 && add('Add sibling', 'sibling')));
  }

  function openLightbox(photos, index) {
    let i = index;
    const g = state.graph;
    const m = modal({
      className: 'lightbox',
      wide: true,
      content: (close) => {
        const img = h('img.lightbox-img', { alt: '' });
        const info = h('div.lightbox-info');
        const show = () => {
          const ph = photos[i];
          img.src = ph.full;
          img.alt = ph.caption || '';
          add(clear(info),
            h('div.lightbox-text',
              ph.caption && h('p.lightbox-caption', ph.caption),
              h('p.muted', [formatDate(ph.taken_date), ph.uploaded_by_name && `Added by ${ph.uploaded_by_name}`].filter(Boolean).join(' · ')),
              h('div.chips', ph.people.map((pid) => {
                const r = g.get(pid);
                return r && h('a.chip', { href: `/person/${pid}`, on: { click: () => close() } }, avatar(r, 'xs'), displayName(r));
              })),
              visibilityBadge(ph.public_ok ? 'public' : 'family')),
            canEdit() && h('div.lightbox-actions',
              data.person.photo_id !== ph.id && h('button.btn.btn-sm', {
                type: 'button',
                on: {
                  click: async () => {
                    try {
                      await api.post(`/api/people/${data.person.id}/photo`, { photo_id: ph.id });
                      await changed();
                      toast('Profile photo updated');
                      close();
                      load();
                    } catch (err) {
                      showError(err);
                    }
                  },
                },
              }, icon('user', 14), 'Use as profile photo'),
              h('button.btn.btn-sm', { type: 'button', on: { click: async () => { close(); if (await openPhotoEdit(ph, data.person)) load(); } } }, icon('edit', 14), 'Details'),
              ph.can_manage && h('button.btn.btn-sm.btn-danger-text', {
                type: 'button',
                on: {
                  click: async () => {
                    const ok = await confirmDialog({ title: 'Delete this photo?', message: 'It will be removed for everyone tagged in it.', confirmLabel: 'Delete', danger: true });
                    if (!ok) return;
                    try {
                      await api.del(`/api/photos/${ph.id}`);
                      await changed();
                      close();
                      load();
                    } catch (err) {
                      showError(err);
                    }
                  },
                },
              }, icon('trash', 14), 'Delete')));
          prev.hidden = photos.length < 2;
          next.hidden = photos.length < 2;
        };
        const step = (d) => { i = (i + d + photos.length) % photos.length; show(); };
        const prev = h('button.lightbox-nav.prev', { type: 'button', 'aria-label': 'Previous photo', on: { click: () => step(-1) } }, icon('chevronLeft', 28));
        const next = h('button.lightbox-nav.next', { type: 'button', 'aria-label': 'Next photo', on: { click: () => step(1) } }, icon('chevronRight', 28));
        const onKey = (e) => {
          if (e.key === 'ArrowLeft') step(-1);
          if (e.key === 'ArrowRight') step(1);
        };
        document.addEventListener('keydown', onKey);
        const wrap = h('div.lightbox-wrap',
          h('button.icon-btn.lightbox-close', { type: 'button', 'aria-label': 'Close', on: { click: () => { document.removeEventListener('keydown', onKey); close(); } } }, icon('x', 22)),
          h('div.lightbox-stage', prev, img, next), info);
        // Make sure the key handler goes away however the dialog closes.
        const observer = new MutationObserver(() => {
          if (!wrap.isConnected) {
            document.removeEventListener('keydown', onKey);
            observer.disconnect();
          }
        });
        setTimeout(() => observer.observe(document.body, { childList: true }), 0);
        show();
        return wrap;
      },
    });
    return m;
  }

  try {
    await load();
  } catch (err) {
    if (err.status === 404) {
      clear(root).append(h('div.page.narrow', h('div.empty-card', h('h1.serif', 'Not found'), h('p.muted', 'This person may have been removed.'), h('a.btn', { href: '/tree' }, 'Back to the tree'))));
      return {};
    }
    throw err;
  }
  return {};
}
