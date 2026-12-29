// The screen of the extension. It asks for everything by id. The extension looks an id up in what it has read, so an
// id can never lead to another file.
{
  const { $, el, icon, check, rows, stateDot, numbers, change, drawCards, viewport } = window.codeFlowDraw;
  const vscode = acquireVsCodeApi();
  const view = { review: { methods: new Set(), open: [], features: new Set(), notes: [] }, writing: null, version: 0, list: null, pick: null, flow: null, open: new Set(), popup: null, ...vscode.getState() };
  view.open = new Set(); view.past = [];
  const isPlace = (id) => /^(folder|files|file|method) /.test(id ?? '');
  const ask = (message) => vscode.postMessage(message);
  const remember = () => vscode.setState({ pick: view.pick, from: view.from });

  $('#app').replaceWith(
    el('header', {}, el('h1', {}, 'Code Flow'),
      el('label', {}, el('span', { class: 'hidden' }, 'What to compare'), el('select', { id: 'from', onchange: (event) => { view.from = event.target.value; remember(); ask({ type: 'from', id: view.from }); } },
        el('option', { value: 'now' }, 'Uncommitted changes'), el('option', { value: 'last' }, 'Last commit and uncommitted'))),
      el('button', { id: 'explore', onclick: () => ask({ type: 'choose' }) }, 'Draw a folder or file…'), el('span', { class: 'grow' }), el('button', { id: 'copyNotes', hidden: true, onclick: () => ask({ type: 'copyNotes' }) }),
      el('div', { class: 'progress' }, el('span', { class: 'track' }, el('span', { class: 'done', id: 'done' })), el('span', { id: 'summary' })), el('button', { id: 'refresh', onclick: () => ask({ type: 'refresh' }) }, 'Refresh')),
    el('p', { class: 'message', id: 'message', role: 'status', hidden: true }),
    el('main', {}, el('nav', { id: 'list', 'aria-label': 'What to look at' }),
      el('section', {}, el('div', { class: 'title' }, el('div', { class: 'names' }, el('button', { id: 'back', hidden: true, onclick: () => { const id = view.past.pop(); if (id) pick(id, true); } }, '← Back'), el('h2', { id: 'title' }), el('button', { id: 'up', hidden: true, onclick: () => pick(view.flow.up) }, 'Folder above'), el('label', { id: 'names', hidden: true }, el('input', { type: 'checkbox', id: 'byName', onchange: (event) => { view.names = event.target.checked; request(view.pick); } }), 'Also show files that only name each other')), el('p', { id: 'route' }), el('p', { id: 'note', hidden: true })),
        el('div', { id: 'stage' }, el('div', { id: 'world' })), el('div', { id: 'page', hidden: true }),
        el('footer', {}, el('span', { class: 'key new' }, 'New'), el('span', { class: 'key changed' }, 'Changed'), el('span', { class: 'key deleted' }, 'Deleted'), el('span', {}, 'No dot: not changed'), el('span', { class: 'grow' }),
          el('span', { class: 'zoom' }, el('button', { id: 'out', 'aria-label': 'Zoom out' }, '−'), el('button', { id: 'fit' }, 'Fit'), el('button', { id: 'in', 'aria-label': 'Zoom in' }, '+'))))),
    el('dialog', { id: 'popup' }));

  const world = $('#world'), { fit, look, zoom } = viewport($('#stage'), world), popup = $('#popup');
  $('#in').onclick = () => zoom(1.2); $('#out').onclick = () => zoom(1 / 1.2); $('#fit').onclick = fit;
  popup.addEventListener('click', (event) => { if (event.target === popup) popup.close(); });
  popup.addEventListener('close', () => { if (!popup.open) { view.popup = null; view.writing = null; } }); // it comes late: the popup may be open again
  $('#from').value = view.from ?? 'now';

  // ---------- popup ----------
  const again = () => { const { kind, id, card, file, content } = view.popup ?? {}; if (kind === 'card') showCard(id, card); else if (kind === 'file') showFile(file, content); };
  /** A box to write a note in. What is typed is kept when the popup is drawn again. */
  const writeBox = (save) => {
    const area = el('textarea', { id: 'noteText', 'aria-label': 'Your note', oninput: () => { view.writing.text = area.value; } });
    area.value = view.writing.text;
    return el('div', { class: 'note' }, area, el('div', { class: 'buttons' },
      el('button', { id: 'saveNote', onclick: () => { const { text } = view.writing; view.writing = null; if (text.trim()) save(text); again(); } }, 'Save note'),
      el('button', { onclick: () => { view.writing = null; again(); } }, 'Cancel')));
  };
  const noteBox = (note) => (view.writing?.note === note.id ? writeBox((body) => ask({ type: 'changeNote', id: note.id, body }))
    : el('div', { class: 'note', 'data-note': note.id }, note.lost && el('p', { class: 'missing' }, 'This line has changed since.'), el('p', {}, note.body), el('div', { class: 'buttons' },
      el('button', { onclick: () => { view.writing = { note: note.id, text: note.body }; again(); } }, 'Edit'), el('button', { onclick: () => ask({ type: 'changeNote', id: note.id }) }, 'Delete'))));
  /** @param file the number of the changed file these rows belong to, or -1: then there is nothing to note */
  const codeRows = (list, file = -1) => {
    let placed = !view.writing || view.writing.note || file < 0;
    const newNote = () => { const { side, line, seen } = view.writing; return writeBox((body) => ask({ type: 'note', file, version: view.version, side, line, seen, body })); };
    const shown = list.flatMap((row) => {
    if (row.sign === '…') return [el('div', { class: 'row gap' }, el('i'), el('span'), el('pre', {}, '…'))];
    const side = row.sign === '-' ? 'old' : 'new', line = side === 'old' ? row.old : row.line, sign = row.sign === '-' ? '−' : row.sign.trim();
    const here = view.review.notes.filter((note) => note.file === file && file >= 0 && note.side === side && note.line === line);
    const writing = !placed && view.writing.side === side && view.writing.line === line && view.writing.seen === row.text;
    placed ||= writing;
    return [el('div', { class: `row ${row.sign === '+' ? 'add' : row.sign === '-' ? 'del' : ''}` }, el('i', {}, row.line ?? ''),
      file < 0 || !line ? el('span', { class: 'sign' }, sign) : el('button', { class: 'sign', title: 'Write a note on this line', 'aria-label': `Write a note on ${side === 'old' ? 'old ' : ''}line ${line}`, onclick: () => { view.writing = { side, line, seen: row.text, text: '' }; again(); } }, sign),
      el('pre', {}, row.text)), ...here.map(noteBox), writing && newNote()].filter(Boolean);
    });
    // The line moved while the note was typed: it stays in sight, and finds its line when it is saved.
    return el('div', { class: 'code' }, el('div', { class: 'rows' }, placed ? null : newNote(), ...shown));
  };
  const reviewButton = (on, message) => el('button', { class: 'review', id: 'review', 'aria-pressed': String(on), onclick: () => ask({ type: 'tick', on: !on, version: view.version, ...message }) }, el('span', { class: `tick ${on ? 'on' : ''}` }, check()), 'Reviewed');
  const fileDone = (id) => view.review.open[id]?.names.length === 0;
  const head = (type, title, info, counts, review) => el('div', { class: 'top' }, type && icon(type), el('div', { class: 'grow' }, el('h3', {}, title), el('p', {}, info)), ...(counts ? numbers(counts.added, counts.removed) : []), review, el('button', { onclick: () => popup.close(), 'aria-label': 'Close' }, '✕'));
  const present = (...parts) => {
    const top = $('.code', popup)?.scrollTop ?? 0, stays = popup.open;
    popup.replaceChildren(...parts.filter(Boolean));
    if (!popup.open) popup.showModal();
    if (stays && $('.code', popup)) $('.code', popup).scrollTop = top;
    $('#noteText')?.focus({ preventScroll: stays });
  };
  const scope = (whole, card) => card.fileId >= 0 && !card.note && el('div', { class: 'scope', role: 'group', 'aria-label': 'How much to show' },
    el('button', { 'aria-pressed': String(!whole), onclick: () => whole && showCard(view.popup.id, view.popup.card) }, 'This method'),
    el('button', { id: 'whole', 'aria-pressed': String(whole), onclick: () => ask({ type: 'file', id: card.fileId, version: view.version }) }, 'Whole file'));

  const flowButton = (card) => card.flow && card.flow !== view.pick && el('button', { id: 'showFlow', onclick: () => { popup.close(); pick(card.flow); } }, 'Show its flow');
  /** A whole file: its methods, each of which can be drawn. */
  const showWhole = (id, card) => present(head(card.type, card.name, card.file, card.state && card),
    el('div', { class: 'actions' }, el('button', { class: 'main', onclick: () => { popup.close(); ask({ type: 'open', card: id }); } }, 'Open file'), flowButton(card),
      card.fileId >= 0 && el('button', { id: 'whole', onclick: () => ask({ type: 'file', id: card.fileId, version: view.version }) }, 'Show changes')),
    el('p', { class: 'info' }, card.methods.length ? 'Its methods. Click one to see its flow.' : 'This file has no methods.'),
    el('ul', { class: 'at' }, ...card.methods.map((method) => el('li', {}, el('button', { onclick: () => { popup.close(); pick(method.id); } }, el('code', {}, method.state && stateDot(method.state), ` ${method.name}`))))));

  const showCard = (id, card) => {
    if (card.folder) return pick(card.flow);
    view.popup = { kind: 'card', id, card };
    if (card.whole) return showWhole(id, card);
    const found = change(card), target = { card: id };
    present(head(card.type, card.type === 'route' ? view.flow.route : `${card.name}.${card.method}`, card.file, found, card.key && reviewButton(view.review.methods.has(card.key), { method: card.key })),
      el('div', { class: 'actions' }, el('button', { class: 'main', onclick: () => { popup.close(); ask({ type: 'open', ...target }); } }, card.gone ? 'Open old file' : 'Open file'),
        found && el('button', { onclick: () => { popup.close(); ask({ type: 'compare', ...target }); } }, 'Open diff'), flowButton(card), scope(false, card)),
      card.note && el('p', { class: 'info' }, card.note),
      card.missing && el('p', { class: 'info missing' }, `The route leads to ${card.missing}, and the project has no such method.`),
      card.gone && el('p', { class: 'info' }, 'This method was removed. This is the code as it was.'),
      card.more > 0 && el('p', { class: 'info' }, `${card.more} more unchanged steps are not shown under this card.`),
      card.unknown > 0 && el('p', { class: 'info' }, `${card.unknown} ${card.unknown === 1 ? 'call' : 'calls'} could not be followed, because the code does not say which class they go to.`),
      codeRows(rows(card), card.key ? card.fileId : -1));
  };

  const showFile = (id, file) => {
    const card = view.popup?.card, from = view.popup?.id;
    view.popup = { kind: 'file', id: card ? from : id, file: id, card, content: file };
    const open = view.review.open[id] ?? { names: [], of: 0 }, gitButton = (type, label, more) => el('button', { id: `git-${type}`, disabled: Boolean(file.refusal), title: file.refusal, onclick: () => ask({ type, file: id, version: view.version }), ...more }, label);
    const target = { file: id, version: view.version };
    present(head(card?.type, file.path.split('/').at(-1), file.path === file.oldPath ? file.path : `${file.oldPath} → ${file.path}`, file, reviewButton(fileDone(id), { file: id })),
      el('div', { class: 'actions' }, el('button', { class: 'main', onclick: () => { popup.close(); ask({ type: 'open', ...target }); } }, file.state === 'deleted' ? 'Open old file' : 'Open file'),
        file.state === 'changed' && el('button', { onclick: () => { popup.close(); ask({ type: 'compare', ...target }); } }, 'Open diff'), card && !card.whole && scope(true, card),
        gitButton('stage', 'Stage'), gitButton('discard', 'Discard…', { class: 'danger' })),
      file.refusal && el('p', { class: 'info' }, `Stage and Discard are off. ${file.refusal}`),
      open.of > 1 && open.names.length > 0 && el('p', { class: 'info' }, `${open.of - open.names.length} of ${open.of} parts are reviewed. Still open: ${open.names.slice(0, 8).join(', ')}${open.names.length > 8 ? ` and ${open.names.length - 8} more` : ''}.`),
      file.binary ? el('p', { class: 'info' }, 'This file is not text, or it is too large to show.') : codeRows(file.rows, id));
  };

  const showLink = (link) => {
    const index = view.flow.links.indexOf(link), { cards } = view.flow;
    view.popup = { kind: 'link' };
    present(head(null, `${cards[link.from].name} ${link.kind} ${cards[link.to].name}`, 'The lines behind this arrow'),
      el('ul', { class: 'at' }, ...link.at.map(([file, line, code], at) => el('li', {}, el('button', { onclick: () => { popup.close(); ask({ type: 'open', link: index, at }); } }, el('code', {}, code), el('small', {}, `${file}:${line}`))))));
  };

  // ---------- pages ----------
  const tickMark = () => el('span', { class: 'tick on', title: 'Reviewed' }, check());
  const fileButton = (file) => el('li', {}, el('button', { 'data-file': file.id, onclick: () => { view.popup = null; ask({ type: 'file', id: file.id, version: view.version }); } }, stateDot(file.state), el('span', {}, file.path.split('/').at(-1)), ...numbers(file.added, file.removed), file.broken && el('span', { class: 'missing' }, 'has a syntax error'), fileDone(file.id) && tickMark(), el('span', { class: 'where' }, file.path.split('/').slice(0, -1).join('/'))));
  const methodButton = (method) => el('button', { 'data-method': method.id, onclick: () => { view.popup = null; ask({ type: 'method', id: method.id }); } }, stateDot(method.state), el('span', {}, method.name), view.review.methods.has(method.id) && tickMark(), el('span', { class: 'where' }, method.features ? `${method.features.length} features` : method.path));
  const pages = {
    files: () => {
      const folders = new Map();
      for (const file of view.list.files) { const name = file.path.split('/').slice(0, 2).filter((part) => !part.includes('.')).join('/') || 'Project folder'; folders.set(name, [...(folders.get(name) ?? []), file]); }
      return ['All changed files', `${view.list.files.length} files, by folder. ${view.list.tests} test files are not shown.`, ...[...folders].flatMap(([name, files]) => [el('h3', {}, name), el('ul', {}, ...files.map(fileButton))])];
    },
    shared: () => ['Shared code', 'Changed methods that more than three features use. Checking one of them covers all its features.', el('ul', {}, ...view.list.shared.map((method) => el('li', {}, methodButton(method),
      el('details', {}, el('summary', {}, 'Used by'), el('div', { class: 'uses' }, ...method.features.map((feature) => el('button', { title: feature.group, onclick: () => pick(feature.id) }, feature.title)))))))],
    other: () => ['Other changes', 'Changed code that no route reaches, and files without changed methods.',
      view.list.other.length > 0 && el('h3', {}, 'Methods'), el('ul', {}, ...view.list.other.map((method) => el('li', {}, methodButton(method)))),
      view.list.otherFiles.length > 0 && el('h3', {}, 'Files'), el('ul', {}, ...view.list.otherFiles.map((id) => fileButton(view.list.files[id])))],
  };

  const titleRow = (flow) => {
    $('#back').hidden = !view.past.length;
    $('#up').hidden = !flow?.up;
    $('#names').hidden = !flow?.canName; $('#byName').checked = Boolean(view.names);
    $('#note').hidden = !flow?.note; $('#note').textContent = flow?.note ?? '';
  };
  pages.notes = () => ['Notes', 'Your notes on changed lines. They stay on this computer.', view.review.notes.length ? el('ul', {}, ...view.review.notes.map((note) => el('li', { class: 'noted' },
    el('button', { onclick: () => ask({ type: 'open', note: note.id }) }, el('span', {}, `${note.path}:${note.line}`), note.lost && el('span', { class: 'missing' }, 'the line has changed'), el('span', { class: 'where' }, note.side === 'old' ? 'before the change' : '')),
    el('code', {}, note.text), el('p', {}, note.body), el('div', { class: 'buttons' }, el('button', { onclick: () => ask({ type: 'changeNote', id: note.id }) }, 'Delete'))))) : el('p', {}, 'No notes yet. Open a card and click the + or − beside a line.')];

  const mode = (page) => { $('#page').hidden = !page; $('#stage').hidden = page; $('.zoom').hidden = page; };
  const showPage = () => {
    const [title, info, ...content] = pages[view.pick]();
    $('#title').textContent = title; $('#route').textContent = info;
    mode(true); titleRow();
    $('#page').replaceChildren(...content.filter(Boolean));
  };
  const empty = () => {
    $('#title').textContent = ''; $('#route').textContent = '';
    mode(true); titleRow();
    $('#page').replaceChildren(el('div', { class: 'empty' }, el('b', {}, 'No changes'), view.list.from === 'HEAD' ? 'There is nothing uncommitted. Choose "Last commit and uncommitted" at the top to see your latest commit.' : 'There is nothing to compare here.', view.list.tests > 0 && ` ${view.list.tests} changed test files are not shown.`));
  };

  const drawFlow = (refit) => {
    $('#title').textContent = view.flow.title; $('#route').textContent = view.flow.route;
    mode(false); titleRow(view.flow);
    world.replaceChildren(); world.className = '';
    drawCards(world, view.flow, {
      open: view.open, link: showLink,
      badge: (id) => { const card = view.flow.cards[id], on = card.whole ? fileDone(card.fileId) : view.review.methods.has(card.key); return (card.key || card.fileId >= 0) && el('span', { class: `tick ${on ? 'on' : ''}`, title: on ? 'Reviewed' : 'Not reviewed yet' }, check()); }, card: (id) => showCard(id, view.flow.cards[id]),
      fold: (name) => { view.open.has(name) ? view.open.delete(name) : view.open.add(name); drawFlow(true); },
    });
    refit ? fit() : look();
  };

  // ---------- left list ----------
  const request = (id) => (id in pages ? showPage() : ask(isPlace(id) ? { type: 'explore', id, names: Boolean(view.names) } : { type: 'feature', id }));
  const pick = (id, back) => {
    if (!back && view.pick && view.pick !== id) view.past = [...view.past.slice(-30), view.pick];
    view.pick = id; view.open.clear(); remember(); drawList(); request(id);
  };
  const entry = (label, id, count, title) => el('button', { 'data-pick': id, title, 'aria-current': String(view.pick === id), onclick: () => pick(id) }, el('span', {}, label), view.review.features.has(id) && tickMark(), count != null && el('span', { class: 'count' }, count));
  const drawList = () => {
    const { files, groups, shared, other, otherFiles } = view.list, many = groups.reduce((sum, group) => sum + group.features.length, 0) > 60;
    const closed = new Set([...document.querySelectorAll('#list details:not([open])')].map((group) => group.dataset.group)), known = Boolean($('#list details'));
    $('#list').replaceChildren(entry('All changed files', 'files', files.length), entry('Shared code', 'shared', shared.length), entry('Other changes', 'other', other.length + otherFiles.length), entry('Notes', 'notes', view.review.notes.length), el('hr'),
      ...groups.map(({ name, features }) => el('details', { 'data-group': name, open: features.some(({ id }) => id === view.pick) || (known ? !closed.has(name) : !many) }, el('summary', {}, name), ...features.map((feature) => entry(feature.title, feature.id, null, feature.route)))));
  };

  const note = (text, settings) => {
    $('#message').hidden = !text;
    if (text) $('#message').replaceChildren(text, ...(settings ? [el('button', { onclick: () => ask({ type: 'settings' }) }, 'Set the path to PHP')] : []));
  };

  const answers = {
    busy: ({ on }) => { document.body.classList.toggle('busy', on); $('#refresh').textContent = on ? 'Reading…' : 'Refresh'; },
    failed: ({ text }) => note(`The changes could not be read: ${text}`),
    list: ({ version, list, problem }) => {
      const before = view.popup;
      Object.assign(view, { version, list });
      note(problem?.text, problem?.settings);
      const features = list.groups.flatMap((group) => group.features), shown = view.flow?.id === view.pick;
      if (!(view.pick in pages) && !isPlace(view.pick) && !features.some(({ id }) => id === view.pick) && !shown) view.pick = features[0]?.id ?? 'files';
      view.refresh = shown;
      drawList();
      if (!list.files.length && !isPlace(view.pick) && view.pick !== 'notes') { empty(); popup.close(); return; }
      // An open popup shows the newest code. The number of a file may have changed, so it is found by its path.
      view.reopen = before?.kind === 'card' && !(view.pick in pages) ? before.id : null;
      request(view.pick);
      const now = before?.kind === 'file' ? list.files.find((file) => file.path === before.content.path) : null;
      if (now) ask({ type: 'file', id: now.id, version }); else if ((before?.kind !== 'card' || view.pick in pages) && popup.open) popup.close();
    },
    go: ({ id }) => pick(id),
    gone: ({ id }) => { if (id === view.pick) { note('That folder, file or method is not in the project any more.'); view.pick = null; pick(view.list.files.length ? 'files' : 'other', true); } },
    review: ({ version, methods, open, features, notes }) => {
      if (version !== view.version) return;
      view.review = { methods: new Set(methods), open, features: new Set(features), notes };
      const done = open.filter((file) => !file.names.length).length, all = open.length;
      $('#summary').textContent = `${done} of ${all} ${all === 1 ? 'file' : 'files'} reviewed`;
      $('#done').style.width = `${all ? (done / all) * 100 : 0}%`;
      $('#copyNotes').hidden = !notes.length; $('#copyNotes').textContent = notes.length === 1 ? 'Copy 1 note' : `Copy ${notes.length} notes`;
      drawList();
      if (view.pick in pages) { if (all || view.pick === 'notes') showPage(); } else if (view.flow?.id === view.pick) drawFlow(false);
      if (popup.open) again();
    },
    flow: ({ asked, flow }) => {
      if (asked !== view.pick) return; // an answer to an earlier click
      view.pick = flow.id;
      const same = view.refresh && view.flow?.id === flow.id;
      Object.assign(view, { flow, refresh: false });
      drawFlow(!same);
      const id = view.reopen; view.reopen = null;
      if (id && popup.open) flow.cards[id] ? showCard(id, flow.cards[id]) : popup.close();
    },
    card: ({ id, card }) => showCard(id, card),
    file: ({ id, file }) => showFile(id, file),
  };
  window.addEventListener('message', ({ data }) => answers[data.type]?.(data));

  if (view.from && view.from !== 'now') ask({ type: 'from', id: view.from }); else ask({ type: 'ready' });
}
