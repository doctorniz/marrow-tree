// Dialogs for adding and editing people, linking relatives and uploading photos.
import {
  h, api, modal, toast, showError, field, avatar, displayName, lifeSpan, icon, busy, confirmDialog, clear,
} from './lib.js';
import { state, changed, isAdmin, navigate } from './store.js';
import { sortedPeople, matches, findRelationship } from './graph.js';
import { prepareImage } from './image.js';

const RELATION_TITLES = {
  child: (p) => `Add a child of ${displayName(p)}`,
  parent: (p) => `Add a parent of ${displayName(p)}`,
  partner: (p) => `Add a partner of ${displayName(p)}`,
  sibling: (p) => `Add a sibling of ${displayName(p)}`,
};

// ---------------------------------------------------------------- shared inputs

export function visibilityPicker(value, { disabled = false, note } = {}) {
  let current = value;
  const make = (v, title, text, ic) => {
    const input = h('input', { type: 'radio', name: `vis-${Math.random()}`, value: v, checked: v === value, disabled });
    input.addEventListener('change', () => { current = v; });
    return h('label.choice', input, h('span.choice-body', h('span.choice-title', icon(ic, 16), title), h('span.choice-text', text)));
  };
  const group = h('div.choices',
    make('family', 'Family only', 'Name, photos and details are hidden from anyone who isn’t signed in. They see a “Private” placeholder.', 'lock'),
    make('public', 'Public', 'Anyone who can open this tree can see this person.', 'globe'));
  const radios = group.querySelectorAll('input');
  radios.forEach((r) => { r.name = radios[0].name; });
  const el = h('fieldset.field', h('legend', 'Who can see this?'), group, note && h('p.hint', note));
  return { el, get value() { return current; } };
}

function segmented(options, value) {
  let current = value;
  const name = `seg-${Math.random()}`;
  const el = h('div.segmented', { role: 'radiogroup' }, options.map(([v, label, disabled = false]) => {
    const input = h('input', { type: 'radio', name, value: v, checked: v === value, disabled });
    input.addEventListener('change', () => { current = v; });
    return h('label', input, h('span', label));
  }));
  return { el, get value() { return current; } };
}

function toggle(label, checked) {
  const input = h('input', { type: 'checkbox', checked });
  return { el: h('label.toggle', input, h('span.toggle-track'), h('span', label)), input };
}

/** A searchable list of people; calls onPick(person). */
export function personPicker({ exclude = [], onPick, placeholder = 'Search by name…' }) {
  const g = state.graph;
  const list = h('div.picker-list', { role: 'listbox' });
  const input = h('input.input', { type: 'search', placeholder, autocomplete: 'off', 'aria-label': placeholder });
  const render = () => {
    clear(list);
    const results = sortedPeople(g).filter((p) => !exclude.includes(p.id) && matches(p, input.value)).slice(0, 50);
    if (!results.length) list.append(h('p.muted.picker-empty', 'No one matches that.'));
    for (const p of results) {
      list.append(h('button.picker-item', { type: 'button', role: 'option', on: { click: () => onPick(p) } },
        avatar(p, 'sm'), h('span.picker-name', displayName(p, { full: true })), h('span.muted', lifeSpan(p))));
    }
  };
  input.addEventListener('input', render);
  render();
  return h('div.picker', input, list);
}

// ---------------------------------------------------------------- person form

/**
 * Add or edit a person.
 *   openPersonForm({ person })                      edit
 *   openPersonForm({ relation: { as, of } })        add a relative
 *   openPersonForm({})                              add someone unconnected
 * Resolves with the saved person id (or null if cancelled).
 */
export function openPersonForm({ person = null, relation = null } = {}) {
  return new Promise((resolve) => {
    const g = state.graph;
    const editing = !!person;
    const anchor = relation ? g.get(relation.of) : null;
    let done = false;
    const title = editing ? `Edit ${displayName(person)}` : relation ? RELATION_TITLES[relation.as](anchor) : 'Add a person';

    modal({
      title,
      wide: true,
      onClose: () => { if (!done) resolve(null); },
      content: (close) => {
        const finish = (id) => {
          done = true;
          resolve(id);
          close();
        };
        const form = buildForm({ person, relation, anchor, finish });
        if (!relation || editing) return form;

        // When adding a relative, offer to link someone already in the tree instead.
        const existing = linkExisting({ relation, anchor, finish });
        const tabs = h('div.tabs', { role: 'tablist' });
        const panes = h('div');
        const show = (which) => {
          clear(panes).append(which === 'new' ? form : existing);
          tabs.querySelectorAll('button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === which)));
        };
        tabs.append(
          h('button.tab', { type: 'button', role: 'tab', dataset: { tab: 'new' }, on: { click: () => show('new') } }, icon('plus', 15), 'New person'),
          h('button.tab', { type: 'button', role: 'tab', dataset: { tab: 'existing' }, on: { click: () => show('existing') } }, icon('link', 15), 'Someone already in the tree'),
        );
        show('new');
        return h('div', tabs, panes);
      },
    });
  });
}

const PARENT_KIND_OPTIONS = [
  ['biological', 'Biological'],
  ['adopted', 'Adopted'],
  ['step', 'Step'],
  ['foster', 'Foster'],
];

function relationExtras(relation, anchor) {
  const g = state.graph;
  const extras = { el: null, apply: (rel) => rel };
  if (!relation) return extras;
  if (relation.as === 'child') {
    const coParents = g.coParentsOf(anchor.id);
    const kind = segmented(PARENT_KIND_OPTIONS, 'biological');
    const items = [h('fieldset.field', h('legend', 'Parent relationship'), kind.el)];
    let select = null;
    if (coParents.length) {
      select = h('select.input',
        coParents.map((id) => h('option', { value: id }, displayName(g.get(id), { full: true }))),
        h('option', { value: '' }, 'Someone else / not recorded'));
      items.unshift(field('Other parent', select, 'You can add or change the other parent later.'));
    }
    extras.el = h('div', items);
    extras.apply = (rel) => ({ ...rel, kind: kind.value, ...(select ? { other_parent: select.value ? Number(select.value) : null } : {}) });
  } else if (relation.as === 'parent') {
    const existingLinks = g.parentLinks(anchor.id);
    const bioFull = existingLinks.filter((l) => l.kind === 'biological').length >= 2;
    const opts = PARENT_KIND_OPTIONS.map(([v, label]) => [v, label, v === 'biological' && bioFull]);
    const kind = segmented(opts, bioFull ? 'step' : 'biological');
    const items = [
      h('fieldset.field',
        h('legend', 'Parent relationship'),
        kind.el,
        bioFull && h('p.hint', `${displayName(anchor)} already has two biological parents. Choose adopted, step or foster.`)),
    ];
    let partnerToggle = null;
    if (existingLinks.length === 1) {
      partnerToggle = toggle(`Partner of ${displayName(g.get(existingLinks[0].id))}`, true);
      items.push(h('div.field', partnerToggle.el));
    }
    extras.el = h('div', items);
    extras.apply = (rel) => ({
      ...rel,
      kind: kind.value,
      ...(partnerToggle ? { partner_of: partnerToggle.input.checked ? existingLinks[0].id : null } : {}),
    });
  } else if (relation.as === 'partner') {
    const kind = segmented([['married', 'Married'], ['partner', 'Partners'], ['divorced', 'Divorced'], ['widowed', 'Widowed']], 'married');
    extras.el = h('fieldset.field', h('legend', 'Relationship'), kind.el);
    extras.apply = (rel) => ({ ...rel, kind: kind.value });
  }
  return extras;
}

function buildForm({ person, relation, anchor, finish }) {
  const p = person || {};
  const s = state.session;
  const surnameGuess = relation && ['child', 'sibling'].includes(relation.as) && anchor && !anchor.private ? anchor.surname : '';
  const given = h('input.input', { value: p.given_names || '', autocomplete: 'off', autofocus: true });
  const surname = h('input.input', { value: p.surname ?? surnameGuess ?? '', autocomplete: 'off' });
  const nickname = h('input.input', { value: p.nickname || '', autocomplete: 'off' });
  const sex = segmented([['female', 'Female'], ['male', 'Male'], ['other', 'Other'], ['unknown', 'Not sure']], p.sex || 'unknown');
  const birthDate = h('input.input', { value: p.birth_date || '', placeholder: 'e.g. 1952, Mar 1952, 1952-03-04', autocomplete: 'off' });
  const birthPlace = h('input.input', { value: p.birth_place || '', autocomplete: 'off' });
  const living = toggle('Living', p.is_living ?? true);
  const deathDate = h('input.input', { value: p.death_date || '', placeholder: 'e.g. about 2011', autocomplete: 'off' });
  const deathPlace = h('input.input', { value: p.death_place || '', autocomplete: 'off' });
  const deathFields = h('div.grid-2', field('Died', deathDate), field('Place of death', deathPlace));
  const syncDeath = () => { deathFields.hidden = living.input.checked; };
  living.input.addEventListener('change', syncDeath);
  syncDeath();
  const bio = h('textarea.input', { rows: 5, value: p.bio || '', placeholder: 'Stories, work, where they lived, what people remember…' });

  const canSetVisibility = !person || person.can_manage || isAdmin();
  const vis = visibilityPicker(p.visibility || s.site.default_visibility || 'family', {
    disabled: !canSetVisibility,
    note: canSetVisibility
      ? 'Tip: keep living relatives “Family only” unless they’re happy to be public.'
      : 'Only the person who added this entry, or an admin, can change this.',
  });

  // Optional profile photo when creating.
  let pendingPhoto = null;
  const photoSlot = h('div.photo-drop-small');
  const photoInput = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const renderPhotoSlot = () => {
    clear(photoSlot).append(pendingPhoto
      ? h('img', { src: pendingPhoto.thumb, alt: 'Selected photo' })
      : h('span', icon('camera', 22), h('small', 'Add photo')));
  };
  photoSlot.addEventListener('click', () => photoInput.click());
  photoSlot.tabIndex = 0;
  photoSlot.setAttribute('role', 'button');
  photoSlot.setAttribute('aria-label', 'Choose a profile photo');
  photoSlot.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); photoInput.click(); } });
  photoInput.addEventListener('change', async () => {
    const file = photoInput.files[0];
    if (!file) return;
    photoSlot.classList.add('is-busy');
    try {
      pendingPhoto = await prepareImage(file);
      renderPhotoSlot();
    } catch (err) {
      showError(err);
    } finally {
      photoSlot.classList.remove('is-busy');
    }
  });
  renderPhotoSlot();

  const extras = relationExtras(relation, anchor);
  const error = h('p.form-error', { role: 'alert' });
  const submit = h('button.btn.btn-primary', { type: 'submit' }, person ? 'Save changes' : 'Add to tree');

  const form = h('form.person-form', { novalidate: true },
    h('div.form-top',
      !person && photoSlot, photoInput,
      h('div.form-names',
        h('div.grid-2', field('First and middle names', given), field('Surname', surname, relation?.as === 'partner' ? 'Birth surname is most useful for family history.' : null)),
        field('Known as', nickname))),
    extras.el,
    h('fieldset.field', h('legend', 'Sex'), sex.el),
    h('div.grid-2', field('Born', birthDate), field('Place of birth', birthPlace)),
    h('div.field', living.el),
    deathFields,
    field('About', bio),
    vis.el,
    error,
    h('div.modal-actions', h('button.btn.btn-ghost', { type: 'button', on: { click: () => finish(null) } }, 'Cancel'), submit));

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    save();
  });
  const save = busy(submit, async () => {
    error.textContent = '';
    if (!given.value.trim() && !surname.value.trim() && !nickname.value.trim()) {
      error.textContent = 'Please give at least a first name or a surname.';
      given.focus();
      return;
    }
    const body = {
      given_names: given.value, surname: surname.value, nickname: nickname.value, sex: sex.value,
      birth_date: birthDate.value, birth_place: birthPlace.value,
      is_living: living.input.checked,
      death_date: living.input.checked ? '' : deathDate.value,
      death_place: living.input.checked ? '' : deathPlace.value,
      bio: bio.value,
    };
    if (canSetVisibility) body.visibility = vis.value;
    try {
      let id;
      if (person) {
        await api.patch(`/api/people/${person.id}`, body);
        id = person.id;
      } else {
        if (relation) body.relation = extras.apply({ as: relation.as, of: relation.of });
        id = (await api.post('/api/people', body)).person.id;
        if (pendingPhoto) {
          await api.post('/api/photos', { ...pendingPhoto, people: [id], visibility: vis.value, make_primary_for: id })
            .catch((err) => toast(`Saved, but the photo didn’t upload: ${err.message}`, { type: 'error' }));
        }
      }
      await changed();
      toast(person ? 'Changes saved' : `${displayName({ ...body, id })} added`);
      finish(id);
    } catch (err) {
      error.textContent = err.message;
    }
  });
  return form;
}

function linkExisting({ relation, anchor, finish }) {
  const g = state.graph;
  const extras = relationExtras(relation, anchor);
  const exclude = [anchor.id, ...(relation.as === 'parent' ? g.parentsOf(anchor.id) : []),
    ...(relation.as === 'child' ? g.childrenOf(anchor.id) : []), ...(relation.as === 'partner' ? g.partnersOf(anchor.id) : [])];
  const wrap = h('div.link-existing',
    h('p.muted', `Pick someone who is already in the tree to connect as ${relation.as === 'child' ? 'a child' : `a ${relation.as}`} of ${displayName(anchor)}.`),
    extras.el,
    personPicker({
      exclude,
      onPick: async (p) => {
        try {
          await api.post('/api/relationships', extras.apply({ person_id: p.id, as: relation.as, of: relation.of }));
          await changed();
          toast('Connected');
          finish(p.id);
        } catch (err) {
          showError(err);
        }
      },
    }));
  return wrap;
}

// ---------------------------------------------------------------- photos

/** Let the user choose photos for a person, preview, caption and upload them. */
export function openPhotoUpload(person, files = null) {
  return new Promise((resolve) => {
    let uploaded = 0;
    modal({
      title: `Add photos of ${displayName(person)}`,
      wide: true,
      onClose: () => resolve(uploaded),
      content: (close) => {
        const items = [];
        const grid = h('div.upload-grid');
        const input = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
        const drop = h('button.dropzone', { type: 'button', on: { click: () => input.click() } },
          icon('upload', 26), h('strong', 'Choose photos'), h('span.muted', 'or drag them here'));
        const vis = visibilityPicker(person.visibility === 'public' ? 'public' : 'family', {
          note: person.visibility === 'public' ? null : `${displayName(person)} is family-only, so these photos stay private whatever you pick.`,
        });
        const submit = h('button.btn.btn-primary', { type: 'button', disabled: true }, 'Upload');
        const refresh = () => {
          const ready = items.filter((i) => i.data).length;
          submit.disabled = !ready;
          submit.textContent = ready ? `Upload ${ready} photo${ready === 1 ? '' : 's'}` : 'Upload';
        };
        const add = async (fileList) => {
          for (const file of fileList) {
            if (!file.type.startsWith('image/')) continue;
            const caption = h('input.input', { placeholder: 'Caption (optional)' });
            const date = h('input.input', { placeholder: 'When? (optional)' });
            const img = h('div.upload-thumb.is-busy');
            const item = { file, data: null, caption, date };
            const card = h('div.upload-item', img, caption, date,
              h('button.icon-btn.upload-remove', {
                type: 'button', 'aria-label': 'Remove',
                on: { click: () => { items.splice(items.indexOf(item), 1); card.remove(); refresh(); } },
              }, icon('x', 16)));
            items.push(item);
            grid.append(card);
            try {
              item.data = await prepareImage(file);
              img.classList.remove('is-busy');
              img.append(h('img', { src: item.data.thumb, alt: '' }));
            } catch (err) {
              showError(err);
              items.splice(items.indexOf(item), 1);
              card.remove();
            }
            refresh();
          }
        };
        input.addEventListener('change', () => add([...input.files]));
        const root = h('div.upload', drop, grid, input, vis.el,
          h('div.modal-actions', h('button.btn.btn-ghost', { type: 'button', on: { click: () => close() } }, 'Cancel'), submit));
        enableDrop(root, add);
        submit.addEventListener('click', busy(submit, async () => {
          for (const item of [...items]) {
            if (!item.data) continue;
            try {
              await api.post('/api/photos', {
                ...item.data, caption: item.caption.value, taken_date: item.date.value,
                visibility: vis.value, people: [person.id],
              });
              uploaded++;
            } catch (err) {
              showError(err);
              return;
            }
          }
          await changed();
          toast(`${uploaded} photo${uploaded === 1 ? '' : 's'} added`);
          close();
        }));
        if (files?.length) add(files);
        return root;
      },
    });
  });
}

export function enableDrop(el, onFiles) {
  let depth = 0;
  el.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    depth++;
    el.classList.add('is-dragging');
  });
  el.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
  });
  el.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (!depth) el.classList.remove('is-dragging');
  });
  el.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    depth = 0;
    el.classList.remove('is-dragging');
    onFiles([...e.dataTransfer.files]);
  });
}

export function openPhotoEdit(photo, person) {
  return new Promise((resolve) => {
    const g = state.graph;
    let saved = false;
    modal({
      title: 'Photo details',
      onClose: () => resolve(saved),
      content: (close) => {
        const caption = h('input.input', { value: photo.caption || '' });
        const date = h('input.input', { value: photo.taken_date || '' });
        const canVis = photo.can_manage || isAdmin();
        const vis = visibilityPicker(photo.visibility, {
          disabled: !canVis,
          note: canVis ? 'A photo is only public if it is marked public and everyone tagged in it is public too.' : 'Only the uploader or an admin can change this.',
        });
        let tags = [...photo.people];
        const tagList = h('div.chips');
        const renderTags = () => {
          clear(tagList);
          for (const id of tags) {
            const p = g.get(id);
            tagList.append(h('span.chip', avatar(p, 'xs'), displayName(p),
              tags.length > 1 && h('button.chip-x', { type: 'button', 'aria-label': `Untag ${displayName(p)}`, on: { click: () => { tags = tags.filter((t) => t !== id); renderTags(); } } }, icon('x', 12))));
          }
          tagList.append(h('button.chip.chip-add', { type: 'button', on: { click: addTag } }, icon('plus', 12), 'Tag someone'));
        };
        const addTag = () => {
          const m = modal({
            title: 'Who else is in this photo?',
            content: personPicker({ exclude: tags, onPick: (p) => { tags.push(p.id); renderTags(); m.close(); } }),
          });
        };
        renderTags();
        const submit = h('button.btn.btn-primary', { type: 'submit' }, 'Save');
        const form = h('form',
          h('img.photo-edit-preview', { src: photo.thumb, alt: '' }),
          field('Caption', caption), field('Date taken', date),
          h('div.field', h('label', 'People in this photo'), tagList),
          vis.el,
          h('div.modal-actions', h('button.btn.btn-ghost', { type: 'button', on: { click: () => close() } }, 'Cancel'), submit));
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          busy(submit, async () => {
            try {
              const body = { caption: caption.value, taken_date: date.value, people: tags };
              if (canVis) body.visibility = vis.value;
              await api.patch(`/api/photos/${photo.id}`, body);
              saved = true;
              await changed();
              toast('Photo updated');
              close();
            } catch (err) {
              showError(err);
            }
          })();
        });
        return form;
      },
    });
  });
}

export async function deletePerson(person) {
  const ok = await confirmDialog({
    title: `Delete ${displayName(person)}?`,
    message: 'This removes them and their connections from the tree. Photos that only show them are deleted too. This can’t be undone.',
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!ok) return false;
  try {
    await api.del(`/api/people/${person.id}`);
    await changed();
    toast(`${displayName(person)} deleted`);
    return true;
  } catch (err) {
    showError(err);
    return false;
  }
}

export function openUnionEdit(union, a, b) {
  return new Promise((resolve) => {
    let saved = false;
    modal({
      title: `${displayName(a)} & ${displayName(b)}`,
      onClose: () => resolve(saved),
      content: (close) => {
        const kind = segmented([['married', 'Married'], ['partner', 'Partners'], ['divorced', 'Divorced'], ['separated', 'Separated'], ['widowed', 'Widowed']], union.kind);
        const start = h('input.input', { value: union.start_date || '', placeholder: 'e.g. 1975-06-21' });
        const end = h('input.input', { value: union.end_date || '' });
        const place = h('input.input', { value: union.place || '' });
        const submit = h('button.btn.btn-primary', { type: 'submit' }, 'Save');
        const remove = h('button.btn.btn-ghost.btn-danger-text', { type: 'button' }, icon('trash', 15), 'Remove relationship');
        remove.addEventListener('click', async () => {
          const ok = await confirmDialog({ title: 'Remove this relationship?', message: 'Both people stay in the tree; only the partnership is removed.', confirmLabel: 'Remove', danger: true });
          if (!ok) return;
          try {
            await api.del(`/api/unions/${union.id}`);
            saved = true;
            await changed();
            close();
          } catch (err) {
            showError(err);
          }
        });
        const form = h('form',
          h('fieldset.field', h('legend', 'Relationship'), kind.el),
          h('div.grid-2', field('From', start), field('Until', end)),
          field('Place', place),
          h('div.modal-actions.split', remove, h('span', h('button.btn.btn-ghost', { type: 'button', on: { click: () => close() } }, 'Cancel'), submit)));
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          busy(submit, async () => {
            try {
              await api.patch(`/api/unions/${union.id}`, { kind: kind.value, start_date: start.value, end_date: end.value, place: place.value });
              saved = true;
              await changed();
              close();
            } catch (err) {
              showError(err);
            }
          })();
        });
        return form;
      },
    });
  });
}

export function openParentEdit(parent, child, currentKind) {
  return new Promise((resolve) => {
    let saved = false;
    const g = state.graph;
    const bioCount = g.parentLinks(child.id).filter((l) => l.kind === 'biological' && l.id !== parent.id).length;
    const opts = PARENT_KIND_OPTIONS.map(([v, label]) => [v, label, v === 'biological' && bioCount >= 2]);
    modal({
      title: `${displayName(parent)} → ${displayName(child)}`,
      onClose: () => resolve(saved),
      content: (close) => {
        const kind = segmented(opts, currentKind || 'biological');
        const submit = h('button.btn.btn-primary', { type: 'submit' }, 'Save');
        const remove = h('button.btn.btn-ghost.btn-danger-text', { type: 'button' }, icon('trash', 15), 'Remove connection');
        remove.addEventListener('click', async () => {
          const ok = await confirmDialog({
            title: 'Remove this connection?',
            message: `${displayName(parent)} will no longer be recorded as a parent of ${displayName(child)}. Both stay in the tree.`,
            confirmLabel: 'Remove',
            danger: true,
          });
          if (!ok) return;
          try {
            await api.del('/api/relationships/parent', { parent_id: parent.id, child_id: child.id });
            saved = true;
            await changed();
            toast('Connection removed');
            close();
          } catch (err) {
            showError(err);
          }
        });
        const form = h('form',
          h('p.muted', `How is ${displayName(parent)} a parent to ${displayName(child)}?`),
          h('fieldset.field',
            h('legend', 'Parent type'),
            kind.el,
            bioCount >= 2 && h('p.hint', `${displayName(child)} already has two biological parents.`)),
          h('div.modal-actions.split', remove, h('span', h('button.btn.btn-ghost', { type: 'button', on: { click: () => close() } }, 'Cancel'), submit)));
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          busy(submit, async () => {
            try {
              await api.patch('/api/relationships/parent', { parent_id: parent.id, child_id: child.id, kind: kind.value });
              saved = true;
              await changed();
              toast('Connection updated');
              close();
            } catch (err) {
              showError(err);
            }
          })();
        });
        return form;
      },
    });
  });
}

const EDGE_WORD = { parent: 'parent', child: 'child', partner: 'partner' };

export function openRelationFinder(initialFromId = null) {
  const g = state.graph;
  const visible = sortedPeople(g).filter((p) => !p.private);
  let fromId = initialFromId && g.get(initialFromId) && !g.get(initialFromId).private ? initialFromId : (visible[0]?.id ?? null);
  let toId = visible.find((p) => p.id !== fromId)?.id ?? fromId;

  modal({
    title: 'How are two people related?',
    wide: true,
    content: (close) => {
      if (visible.length < 2) {
        return h('p.muted', 'Add at least two visible people to compare how they’re related.');
      }
      const makeSelect = (label, current, onChange) => {
        const sel = h('select.input', visible.map((p) => h('option', { value: p.id, selected: p.id === current }, displayName(p, { full: true }))));
        sel.addEventListener('change', () => onChange(Number(sel.value)));
        return field(label, sel);
      };
      const out = h('div.rel-finder-result');
      const draw = () => {
        clear(out);
        const a = g.get(fromId);
        const b = g.get(toId);
        const rel = findRelationship(g, fromId, toId);
        if (!rel) {
          out.append(h('div.rel-finder-empty',
            h('strong', 'Not connected yet'),
            h('p.muted', `${displayName(a)} and ${displayName(b)} aren’t linked through any recorded relationships.`)));
          return;
        }
        const headline = fromId === toId
          ? `${displayName(a)} is the same person.`
          : `${displayName(b)} is ${displayName(a)}’s ${rel.label.toLowerCase()}.`;
        const chain = h('div.rel-chain');
        rel.steps.forEach((step, idx) => {
          const person = g.get(step.id);
          if (idx > 0) {
            chain.append(h('span.rel-arrow', h('span.rel-arrow-label', EDGE_WORD[step.edge] || '→'), '→'));
          }
          chain.append(h('button.chip.rel-node', {
            type: 'button',
            on: { click: () => { close(); navigate(`/tree/${step.id}`); } },
          }, avatar(person, 'xs'), displayName(person)));
        });
        out.append(
          h('div.rel-finder-card',
            h('div.rel-finder-badge', rel.label),
            h('p.rel-finder-headline', headline),
            rel.steps.length > 1 && chain));
      };
      draw();
      return h('div.rel-finder',
        h('div.grid-2',
          makeSelect('From', fromId, (id) => { fromId = id; draw(); }),
          makeSelect('To', toId, (id) => { toId = id; draw(); })),
        out);
    },
  });
}
