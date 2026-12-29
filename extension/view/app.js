// The screen of the extension. It asks for everything by id. The extension looks an id up in what it has read, so an
// id can never lead to another file.
{
  const { $, el, icon, check, rows, stateDot, numbers, change, changesOf, painter, drawCards, drawChart, drawSequence, viewport } = window.codeFlowDraw;
  const vscode = acquireVsCodeApi();
  const view = { review: { methods: new Set(), open: [], features: new Set(), notes: [] }, writing: null, version: 0, list: null, pick: null, flow: null, open: new Set(), popup: null, ...vscode.getState() };
  view.open = new Set(); view.past = [];
  const isPlace = (id) => /^(folder|files|file|method|changed) /.test(id ?? '');
  const ask = (message) => vscode.postMessage(message);
  const remember = () => vscode.setState({ pick: view.pick });
  /** Tells a screen reader what happened, without moving the focus. */
  const say = (text) => { $('#say').textContent = text; };

  /** The menu at the top. A commit or branch that is shown stands in it with its name. */
  const compareOptions = ({ kind, label }) => [['now', 'Uncommitted changes'], ['last', 'Last commit and uncommitted'], ...(['commit', 'branch'].includes(kind) ? [['shown', label]] : []), ['commit', kind === 'commit' ? 'Another commit…' : 'A commit…'], ['branch', kind === 'branch' ? 'Another branch…' : 'A branch…']].map(([value, text]) => el('option', { value }, text));
  const showCompare = (compare) => { $('#from').replaceChildren(...compareOptions(compare)); $('#from').value = ['now', 'last'].includes(compare.kind) ? compare.kind : 'shown'; $('#from').title = [compare.label, compare.detail].filter(Boolean).join('\n'); };

  $('#app').replaceWith(
    el('header', {}, el('h1', {}, 'Code Flow'), el('button', { id: 'showList', onclick: () => ask({ type: 'showList' }) }, 'Show list'),
      el('label', {}, el('span', { class: 'hidden' }, 'What to compare'), el('select', { id: 'from', onchange: (event) => ask({ type: 'from', id: event.target.value }) },
        ...compareOptions({ kind: 'now' }))),
      el('button', { id: 'explore', onclick: () => ask({ type: 'choose' }) }, 'Draw a folder or file…'), el('span', { class: 'grow' }), el('button', { id: 'copyNotes', hidden: true, onclick: () => ask({ type: 'copyNotes' }) }),
      el('div', { class: 'progress' }, el('span', { class: 'track' }, el('span', { class: 'done', id: 'done' })), el('span', { id: 'summary' })), el('button', { id: 'colors', onclick: () => showColors() }, 'Colors'), el('button', { id: 'refresh', onclick: () => ask({ type: 'refresh' }) }, 'Refresh')),
    el('p', { class: 'message', id: 'message', role: 'status', hidden: true }),
    el('main', {},
      el('section', {}, el('div', { class: 'title' }, el('div', { class: 'names' }, el('div', { class: 'styles', id: 'styles', role: 'group', 'aria-label': 'Drawing', hidden: true }), el('button', { id: 'back', hidden: true, onclick: () => { const id = view.past.pop(); if (id) pick(id, true); } }, '← Back'), el('h2', { id: 'title', tabindex: -1 }), el('button', { id: 'up', hidden: true, onclick: () => pick(view.flow.up) }, 'Folder above'), el('label', { id: 'names', hidden: true }, el('input', { type: 'checkbox', id: 'byName', onchange: (event) => { view.names = event.target.checked; request(view.pick); } }), 'Also show files that only name each other')), el('p', { id: 'route' }), el('p', { id: 'note', hidden: true }), el('div', { id: 'changes', hidden: true, role: 'group', 'aria-label': 'What changed here' })),
        el('div', { id: 'stage', tabindex: 0, role: 'group', 'aria-label': 'Diagram. Tab goes through its cards and arrows. The arrow keys move it, plus and minus zoom, 0 shows everything.' }, el('div', { id: 'world' })), el('div', { id: 'page', hidden: true }),
        el('footer', {}, el('span', { class: 'key new' }, 'New'), el('span', { class: 'key changed' }, 'Changed'), el('span', { class: 'key deleted' }, 'Deleted'), el('span', {}, 'No dot: not changed'), el('span', { class: 'grow' }), el('span', { class: 'hint' }, 'N and P: next and previous change. Tab: next card. Arrow keys: move. + and −: zoom. 0: fit.'),
          el('span', { class: 'zoom' }, el('button', { id: 'out', 'aria-label': 'Zoom out' }, '−'), el('button', { id: 'fit' }, 'Fit'), el('button', { id: 'in', 'aria-label': 'Zoom in' }, '+'))))),
    el('dialog', { id: 'popup', 'aria-labelledby': 'popupTitle' }), el('div', { id: 'say', class: 'hidden', role: 'status' }));

  const world = $('#world'), { fit, look, zoom } = viewport($('#stage'), world), popup = $('#popup');
  $('#in').onclick = () => zoom(1.2); $('#out').onclick = () => zoom(1 / 1.2); $('#fit').onclick = fit;
  popup.addEventListener('click', (event) => { if (event.target === popup) popup.close(); });
  popup.addEventListener('close', () => { if (!popup.open) { view.popup = null; view.writing = null; } }); // it comes late: the popup may be open again

  /** What the right-click menu of VS Code needs to know. */
  const context = (card, id) => JSON.stringify({ webviewSection: 'code', preventDefaultContextMenuItems: true, target: { ...(card.whole && !card.folder && card.fileId >= 0 ? { file: card.fileId, version: view.version } : { card: id }), key: card.key, flow: card.flow }, isPlace: !card.folder, isChanged: Boolean(card.key || (card.whole && card.fileId >= 0)), hasFlow: Boolean(card.flow) });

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
  const codeRows = (list, file = -1, path = '') => {
    const paint = painter(path);
    let placed = !view.writing || view.writing.note || file < 0;
    const newNote = () => { const { side, line, seen } = view.writing; return writeBox((body) => ask({ type: 'note', file, version: view.version, side, line, seen, body })); };
    const shown = list.flatMap((row) => {
    if (row.sign === '…') return [el('div', { class: 'row gap' }, el('i'), el('span'), el('pre', { 'aria-label': 'Lines without changes are left out' }, '…'))];
    const side = row.sign === '-' ? 'old' : 'new', line = side === 'old' ? row.old : row.line, sign = row.sign === '-' ? '−' : row.sign.trim();
    const here = view.review.notes.filter((note) => note.file === file && file >= 0 && note.side === side && note.line === line);
    const writing = !placed && view.writing.side === side && view.writing.line === line && view.writing.seen === row.text;
    placed ||= writing;
    return [el('div', { class: `row ${row.sign === '+' ? 'add' : row.sign === '-' ? 'del' : ''}` }, el('i', {}, row.line ?? ''),
      file < 0 || !line ? el('span', { class: 'sign' }, sign) : el('button', { class: 'sign', title: 'Write a note on this line', 'aria-label': `${row.sign === '+' ? 'Added line' : row.sign === '-' ? 'Removed line' : 'Line'} ${line}. Write a note`, onclick: () => { view.writing = { side, line, seen: row.text, text: '' }; again(); } }, sign),
      el('pre', {}, ...paint(row.text))), ...here.map(noteBox), writing && newNote()].filter(Boolean);
    });
    // The line moved while the note was typed: it stays in sight, and finds its line when it is saved.
    return el('div', { class: 'code', tabindex: 0, role: 'group', 'aria-label': 'Code' }, el('div', { class: 'rows' }, placed ? null : newNote(), ...shown));
  };
  const reviewButton = (on, message) => el('button', { class: 'review', id: 'review', 'aria-pressed': String(on), onclick: () => ask({ type: 'tick', on: !on, version: view.version, ...message }) }, el('span', { class: `tick ${on ? 'on' : ''}` }, check()), 'Reviewed');
  const fileDone = (id) => view.review.open[id]?.names.length === 0;
  // ---------- colors ----------
  const COLORS = {
    'Page': { ground: 'Background', bar: 'Top bar', card: 'Cards', control: 'Buttons', edge: 'Borders', ink: 'Text', soft: 'Quiet text', line: 'Arrows', accent: 'Main button and focus' },
    'Changes': { new: 'New', changed: 'Changed', deleted: 'Deleted' },
    'Types of cards': { plain: 'Route and response', validation: 'Validation', controller: 'Controller', service: 'Service', model: 'Model', observer: 'Observer', job: 'Job' },
  };
  const NAMES = Object.assign({}, ...Object.values(COLORS)), root = document.documentElement;
  const theme = () => (/light/.test(document.body.className) ? 'light' : 'dark');
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgb = (color) => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = color; paint.fillRect(0, 0, 1, 1); return [...paint.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  /** The color that is shown now, as #rrggbb. */
  const colorOf = (name) => { const probe = el('span', { style: `color: var(--${name})` }); document.body.append(probe); const found = rgb(getComputedStyle(probe).color); probe.remove(); return `#${found.map((part) => part.toString(16).padStart(2, '0')).join('')}`; };
  const contrast = (a, b) => { const light = (color) => { const [r, g, blue] = rgb(color).map((part) => { const v = part / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * blue; }; const [x, y] = [light(a), light(b)].sort((one, two) => two - one); return (x + 0.05) / (y + 0.05); };
  const applyColors = () => {
    const own = view.colors?.[theme()] ?? {};
    for (const name of Object.keys(NAMES)) if (own[name]) root.style.setProperty(`--${name}`, own[name]); else root.style.removeProperty(`--${name}`);
    root.style.setProperty('--on-accent', contrast('#ffffff', colorOf('accent')) >= 4.5 ? '#ffffff' : '#111111');
  };
  const setColor = (name, value) => { const own = { ...view.colors?.[theme()] }; if (value) own[name] = value; else delete own[name]; view.colors = { ...view.colors, [theme()]: own }; applyColors(); };
  const saveColors = () => ask({ type: 'colors', colors: view.colors });
  const showColors = () => {
    view.popup = { kind: 'colors' };
    const warning = el('p', { class: 'info', role: 'status' }), check = () => {
      const hard = [['ink', 'ground'], ['ink', 'card'], ['soft', 'ground'], ['ink', 'control'], ['new', 'card'], ['changed', 'card'], ['deleted', 'card']].filter(([text, under]) => contrast(colorOf(text), colorOf(under)) < 4.5).map(([text, under]) => `${NAMES[text]} on ${NAMES[under]}`);
      warning.textContent = hard.length ? `Hard to read: ${hard.join(', ')}.` : 'All text is easy to read with these colors.';
    };
    present(head(null, 'Colors', `For your ${theme()} theme. Changes show at once and are saved in your user settings.`),
      el('div', { class: 'colors' }, ...Object.entries(COLORS).flatMap(([group, names]) => [el('h4', {}, group), ...Object.entries(names).map(([name, label]) => el('label', {}, el('input', { type: 'color', id: `color-${name}`, value: colorOf(name), oninput: (event) => { setColor(name, event.target.value); check(); }, onchange: saveColors }), label))])),
      warning, el('div', { class: 'actions' }, el('button', { class: 'main', onclick: () => popup.close() }, 'Done'), el('button', { id: 'resetColors', onclick: () => { view.colors = { ...view.colors, [theme()]: {} }; applyColors(); saveColors(); showColors(); } }, 'Back to the original colors')));
    check();
  };
  new MutationObserver(() => applyColors()).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  // ---------- from change to change ----------
  const nameOf = (card) => (card.whole || card.type === 'script' ? card.name : `${card.name}.${card.method}`);
  const nextFeature = () => { const all = view.list.groups.flatMap((group) => group.features), at = all.findIndex(({ id }) => id === view.pick); return at >= 0 ? all[at + 1] : null; };
  /** Shows a change, and marks it in the diagram behind the popup. */
  const visit = (id) => {
    view.at = id;
    if (styleNow() === 'cards' && !world.querySelector(`[data-row="${CSS.escape(id)}"], [data-id="${CSS.escape(id)}"]`)) {
      const owner = view.flow.columns.flat().find((one) => [...(view.flow.cards[one]?.folds ?? []), ...(view.flow.cards[one]?.deep ?? [])].includes(id));
      view.open.add(`${owner} changes`); drawFlow(true);
    } else markPlace();
    showCard(id, view.flow.cards[id]);
  };
  const markPlace = () => { for (const node of world.querySelectorAll('.here')) node.classList.remove('here'); if (view.at) (world.querySelector(`[data-row="${CSS.escape(view.at)}"]`) ?? world.querySelector(`[data-id="${CSS.escape(view.at)}"] .card`))?.classList.add('here'); };
  const visitKey = () => { const key = view.visitKey, id = key && view.flow && changesOf(view.flow).find((one) => view.flow.cards[one].key === key); if (id) { view.visitKey = null; visit(id); } };
  const step = (by) => {
    if (view.pick in pages || !view.flow) return;
    const all = changesOf(view.flow), at = all.indexOf(view.popup?.kind === 'card' ? view.popup.id : view.at), next = at < 0 ? (by > 0 ? 0 : all.length - 1) : at + by;
    if (all[next]) return visit(all[next]);
    const feature = by > 0 && nextFeature();
    if (feature) { popup.close(); view.visitFirst = true; pick(feature.id); }
  };
  const stepButtons = (id) => {
    const all = view.flow && !(view.pick in pages) ? changesOf(view.flow) : [], at = all.indexOf(id), last = at === all.length - 1, feature = last && nextFeature();
    return at >= 0 && el('div', { class: 'stepper' }, el('button', { id: 'previous', disabled: at === 0, onclick: () => step(-1) }, '‹ Previous change'), el('span', {}, `Change ${at + 1} of ${all.length}`),
      el('button', { id: 'next', disabled: last && !feature, onclick: () => step(1) }, last && feature ? `Next feature: ${feature.title} ›` : 'Next change ›'));
  };
  const changesBar = () => {
    const bar = $('#changes'), all = view.flow && !(view.pick in pages) ? changesOf(view.flow) : [];
    bar.hidden = view.pick in pages || (!all.length && isPlace(view.pick));
    if (bar.hidden) return;
    const shown = view.allChanges ? all : []; // the diagram names them already
    bar.replaceChildren(...[el('b', {}, all.length ? `${all.length} ${all.length === 1 ? 'change' : 'changes'} here, ${all.filter((id) => view.review.methods.has(view.flow.cards[id].key)).length} reviewed` : 'Nothing changed here'),
      all.length > 0 && el('button', { id: 'start', class: 'main', title: 'Key: N', onclick: () => step(1) }, view.at && all.includes(view.at) ? 'Next change ›' : 'Start review ›'),
      ...shown.map((id) => { const card = view.flow.cards[id], found = change(card), done = view.review.methods.has(card.key); return el('button', { class: `jump is-${found.state} ${view.at === id ? 'here' : ''}`, 'data-vscode-context': context(card, id), 'data-jump': id, onclick: () => visit(id) }, stateDot(found.state), nameOf(card), ...numbers(found.added, found.removed), done && tickMark()); }),
      all.length > 0 && el('button', { id: 'allChanges', 'aria-expanded': String(Boolean(view.allChanges)), onclick: () => { view.allChanges = !view.allChanges; changesBar(); fit(); } }, view.allChanges ? 'Hide the list' : 'List them')].filter(Boolean));
  };
  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.target.matches('textarea, select, input')) return;
    const by = { n: 1, p: -1 }[event.key.toLowerCase()];
    if (by && view.flow) { event.preventDefault(); step(by); }
  });

  const head = (type, title, info, counts, review) => el('div', { class: 'top' }, type && icon(type), el('div', { class: 'grow' }, el('h3', { id: 'popupTitle' }, title), el('p', {}, info)), ...(counts ? numbers(counts.added, counts.removed) : []), review, el('button', { onclick: () => popup.close(), 'aria-label': 'Close' }, '✕'));
  const present = (...parts) => {
    const top = $('.code', popup)?.scrollTop ?? 0, stays = popup.open, nameOf = (node) => node.id || node.getAttribute('aria-label') || node.textContent;
    const had = stays && popup.contains(document.activeElement) ? nameOf(document.activeElement) : null;
    popup.replaceChildren(...parts.filter(Boolean));
    if (!popup.open) popup.showModal();
    if (had) ([...popup.querySelectorAll('button, textarea')].find((node) => nameOf(node) === had) ?? $('button', popup))?.focus({ preventScroll: true });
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
      stepButtons(id),
      card.note && el('p', { class: 'info' }, card.note),
      card.missing && el('p', { class: 'info missing' }, `The route leads to ${card.missing}, and the project has no such method.`),
      card.gone && el('p', { class: 'info' }, 'This method was removed. This is the code as it was.'),
      card.more > 0 && el('p', { class: 'info' }, `${card.more} more unchanged steps are not shown under this card.`),
      card.unknown > 0 && el('p', { class: 'info' }, `${card.unknown} ${card.unknown === 1 ? 'call' : 'calls'} could not be followed, because the code does not say which class they go to.`),
      !found && !card.note && !card.missing && card.type !== 'route' && el('p', { class: 'info same' }, 'This method did not change. You see its code as it is.'),
      codeRows(rows(card), card.key ? card.fileId : -1, card.file));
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
      file.binary ? el('p', { class: 'info' }, 'This file is not text, or it is too large to show.') : codeRows(file.rows, id, file.path));
  };

  const showLink = (link) => {
    const index = view.flow.links.indexOf(link), { cards } = view.flow;
    view.popup = { kind: 'link' };
    present(head(null, `${cards[link.from].name} ${link.kind} ${cards[link.to].name}`, 'The lines behind this arrow'),
      el('ul', { class: 'at' }, ...link.at.map(([file, line, code], at) => el('li', {}, el('button', { onclick: () => { popup.close(); ask({ type: 'open', link: index, at }); } }, el('code', {}, code), el('small', {}, `${file}:${line}`))))));
  };

  // ---------- pages ----------
  const tickMark = () => el('span', { class: 'tick on', title: 'Reviewed' }, check());
  const fileButton = (file) => el('li', {}, el('button', { class: `is-${file.state}`, 'data-vscode-context': JSON.stringify({ webviewSection: 'code', preventDefaultContextMenuItems: true, target: { file: file.id, version: view.version, flow: file.path.endsWith('.php') && file.state !== 'deleted' ? `file ${file.path}` : undefined }, isPlace: true, isChanged: true, hasFlow: file.path.endsWith('.php') && file.state !== 'deleted' }), 'data-file': file.id, onclick: () => { view.popup = null; ask({ type: 'file', id: file.id, version: view.version }); } }, stateDot(file.state), el('span', {}, file.path.split('/').at(-1)), ...numbers(file.added, file.removed), file.broken && el('span', { class: 'missing' }, 'has a syntax error'), fileDone(file.id) && tickMark(), el('span', { class: 'where' }, file.path.split('/').slice(0, -1).join('/'))));
  const methodButton = (method) => el('button', { class: `is-${method.state}`, 'data-vscode-context': context({ key: method.id, flow: method.state === 'deleted' ? null : `method ${method.id}` }, method.id), 'data-method': method.id, onclick: () => { view.popup = null; ask({ type: 'method', id: method.id }); } }, stateDot(method.state), el('span', {}, method.name), view.review.methods.has(method.id) && tickMark(), el('span', { class: 'where' }, method.features ? `${method.features.length} features` : method.path));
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

  // ---------- drawing styles ----------
  const STYLES = { cards: 'Cards', flowchart: 'Flowchart', sequence: 'Sequence' }, MAP = 'changed .';
  const isMap = () => /^changed /.test(view.pick ?? '');
  /** The style that is drawn now: only a feature or a method has more than one. */
  const styleNow = () => (view.flow?.chart && STYLES[view.style] ? view.style : 'cards');
  const styleMenu = (flow) => {
    const files = view.pick === 'files' || isMap(), button = (on, label, onclick, title) => el('button', { 'aria-pressed': String(on), onclick, title }, label);
    $('#styles').hidden = !files && !flow?.chart;
    if ($('#styles').hidden) return;
    $('#styles').replaceChildren(...(files ? [button(!isMap(), 'List', () => pick('files')), button(isMap(), 'Map', () => pick(MAP), 'The changed files by folder, and how they use each other')]
      : Object.entries(STYLES).map(([name, label]) => button(styleNow() === name, label, () => { view.style = name; ask({ type: 'style', style: name }); drawFlow(true); $('#styles [aria-pressed=true]').focus(); }, { cards: 'How the parts are connected', flowchart: 'What happens, with the decisions', sequence: 'Who calls whom, in order' }[name]))));
  };

  const titleRow = (flow) => {
    styleMenu(flow);
    $('#back').hidden = !view.past.length;
    $('#up').hidden = !flow?.up;
    $('#names').hidden = !flow?.canName; $('#byName').checked = Boolean(view.names);
    $('#note').hidden = !flow?.note; $('#note').textContent = flow?.note ?? '';
  };
  pages.notes = () => ['Notes', 'Your notes on changed lines. They stay on this computer.', view.review.notes.length ? el('ul', {}, ...view.review.notes.map((note) => el('li', { class: 'noted' },
    el('button', { onclick: () => ask({ type: 'open', note: note.id }) }, el('span', {}, `${note.path}:${note.line}${note.at ? ` in ${note.at.startsWith('branch ') ? note.at : `commit ${note.at.slice(0, 9)}`}` : ''}`), note.lost && el('span', { class: 'missing' }, 'the line has changed'), el('span', { class: 'where' }, note.side === 'old' ? 'before the change' : '')),
    el('code', {}, note.text), el('p', {}, note.body), el('div', { class: 'buttons' }, el('button', { onclick: () => ask({ type: 'changeNote', id: note.id }) }, 'Delete'))))) : el('p', {}, 'No notes yet. Open a card and click the + or − beside a line.')];

  const mode = (page) => { $('#page').hidden = !page; $('#stage').hidden = page; $('.zoom').hidden = page; };
  const showPage = () => {
    const [title, info, ...content] = pages[view.pick]();
    $('#title').textContent = title; $('#route').textContent = info;
    mode(true); titleRow(); changesBar();
    $('#page').replaceChildren(...content.filter(Boolean));
    arrived();
  };
  const empty = () => {
    $('#title').textContent = ''; $('#route').textContent = '';
    mode(true); titleRow(); $('#changes').hidden = true;
    $('#page').replaceChildren(el('div', { class: 'empty' }, el('b', {}, view.list.hasGit === false ? 'No Git here' : 'No changes'), view.list.hasGit === false ? 'This folder has no Git, so there are no changes to show. You can still draw any folder, file or method.' : view.list.compare.kind === 'now' ? 'There is nothing uncommitted. At the top you can choose your last commit, any other commit, or a whole branch.' : 'There are no changes between these two versions.', view.list.tests > 0 && ` ${view.list.tests} changed test files are not shown.`));
  };

  /** Which card, row or label has the focus, so that it has it again after drawing. */
  const focused = () => { const node = document.activeElement; if (!world.contains(node)) return null; const { fold, row } = node.dataset; return fold ? ['fold', fold] : row ? ['row', row] : node.matches('.card') ? ['card', node.closest('.node').dataset.id] : null; };
  const keepFocus = ([kind, id]) => {
    const found = [...world.querySelectorAll({ fold: '[data-fold]', row: '[data-row]', card: '.node' }[kind])].find((node) => node.dataset[kind === 'card' ? 'id' : kind] === id);
    (kind === 'card' ? $('.card', found ?? world) : found)?.focus({ preventScroll: true });
  };

  const drawFlow = (refit) => {
    const kept = view.toTitle ? null : focused();
    $('#title').textContent = view.flow.title; $('#route').textContent = view.flow.route;
    mode(false); titleRow(view.flow);
    world.replaceChildren(); world.className = '';
    const style = styleNow(), on = {
      open: view.open, link: showLink, context,
      badge: (id) => { const card = view.flow.cards[id], on = card.whole ? fileDone(card.fileId) : view.review.methods.has(card.key); return (card.key || card.fileId >= 0) && el('span', { class: `tick ${on ? 'on' : ''}`, title: on ? 'Reviewed' : 'Not reviewed yet' }, check()); }, card: (id) => showCard(id, view.flow.cards[id]),
      fold: (name) => { view.open.has(name) ? view.open.delete(name) : view.open.add(name); drawFlow(true); },
    };
    ({ cards: drawCards, flowchart: drawChart, sequence: drawSequence })[style](world, view.flow, on);
    changesBar(); markPlace();
    refit ? fit() : look();
    if (kept) keepFocus(kept); else arrived();
  };

  // ---------- what is shown ----------
  const request = (id) => (id in pages ? showPage() : ask(isPlace(id) ? { type: 'explore', id, names: Boolean(view.names) } : { type: 'feature', id }));
  const picked = () => { remember(); ask({ type: 'picked', id: view.pick }); };
  const pick = (id, back) => {
    if (!back && view.pick && view.pick !== id) view.past = [...view.past.slice(-30), view.pick];
    // What had the focus is about to go. Then it moves to the title, and a screen reader reads that.
    view.toTitle = document.hasFocus() && document.activeElement !== document.body;
    Object.assign(view, { pick: id, at: null, allChanges: false });
    view.open.clear(); picked(); request(id);
  };
  const arrived = () => { if (view.toTitle) $('#title').focus({ preventScroll: true }); view.toTitle = false; };

  const note = (text, settings) => {
    $('#message').hidden = !text;
    if (text) $('#message').replaceChildren(text, ...(settings ? [el('button', { onclick: () => ask({ type: 'settings' }) }, 'Set the path to PHP')] : []));
  };

  const answers = {
    busy: ({ on }) => { document.body.classList.toggle('busy', on); $('#stage').setAttribute('aria-busy', on); $('#refresh').textContent = on ? 'Reading…' : 'Refresh'; },
    failed: ({ text }) => note(`The changes could not be read: ${text}`),
    list: ({ version, list, problem }) => {
      const before = view.popup;
      Object.assign(view, { version, list });
      showCompare(list.compare);
      if (view.wanted) { view.pick = view.wanted; view.wanted = null; }
      note(problem?.text, problem?.settings);
      const features = list.groups.flatMap((group) => group.features), shown = view.flow?.id === view.pick;
      if (!(view.pick in pages) && !isPlace(view.pick) && !features.some(({ id }) => id === view.pick) && !shown) view.pick = features[0]?.id ?? 'files';
      view.refresh = shown;
      picked();
      if (!list.files.length && !isPlace(view.pick) && view.pick !== 'notes') { empty(); popup.close(); return; }
      // An open popup shows the newest code. The number of a file may have changed, so it is found by its path.
      view.reopen = before?.kind === 'card' && !(view.pick in pages) ? before.id : null;
      request(view.pick);
      const now = before?.kind === 'file' ? list.files.find((file) => file.path === before.content.path) : null;
      if (now) ask({ type: 'file', id: now.id, version }); else if ((before?.kind !== 'card' || view.pick in pages) && before?.kind !== 'colors' && popup.open) popup.close();
    },
    /** @param change the key of a changed method to open there, file: the number of a file, method: a method without a place in the diagram */
    go: ({ id, change: key, file, method }) => {
      view.visitKey = key ?? null;
      if (!view.list) { view.wanted = id; return; }
      popup.close();
      if (id !== view.pick) pick(id); else if (key) visitKey(); else if (!(id in pages)) request(id);
      if (file !== undefined) ask({ type: 'file', id: file, version: view.version }); else if (method) ask({ type: 'method', id: method });
    },
    gone: ({ id }) => { if (id === view.pick) { note('That folder, file or method is not in the project any more.'); view.pick = null; pick(view.list.files.length ? 'files' : 'other', true); } },
    review: ({ version, methods, open, features, notes }) => {
      if (version !== view.version) return;
      view.review = { methods: new Set(methods), open, features: new Set(features), notes };
      const done = open.filter((file) => !file.names.length).length, all = open.length;
      if (view.done !== undefined && done !== view.done) say(`${done} of ${all} files reviewed`);
      view.done = done;
      $('#summary').textContent = `${done} of ${all} ${all === 1 ? 'file' : 'files'} reviewed`;
      $('#done').style.width = `${all ? (done / all) * 100 : 0}%`;
      $('#copyNotes').hidden = !notes.length; $('#copyNotes').textContent = notes.length === 1 ? 'Copy 1 note' : `Copy ${notes.length} notes`;
      picked();
      if (view.pick in pages) { if (all || view.pick === 'notes') showPage(); } else if (view.flow?.id === view.pick) drawFlow(false);
      if (popup.open) again();
    },
    flow: ({ asked, flow }) => {
      if (asked !== view.pick) return; // an answer to an earlier click
      view.pick = flow.id;
      const same = view.refresh && view.flow?.id === flow.id;
      Object.assign(view, { flow, refresh: false });
      drawFlow(!same);
      if (!same) say(`${flow.title}, ${Object.keys(flow.cards).filter((id) => flow.columns.flat().includes(id)).length} cards`);
      visitKey();
      if (view.visitFirst) { view.visitFirst = false; const [first] = changesOf(flow); if (first) visit(first); }
      const id = view.reopen; view.reopen = null;
      if (id && popup.open) flow.cards[id] ? showCard(id, flow.cards[id]) : popup.close();
    },
    compare: ({ compare }) => showCompare(compare),
    style: ({ style }) => { view.style = style; if (view.flow && !(view.pick in pages)) drawFlow(true); },
    colors: ({ colors }) => { view.colors = colors; applyColors(); },
    card: ({ id, card }) => showCard(id, card),
    file: ({ id, file }) => showFile(id, file),
  };
  window.addEventListener('message', ({ data }) => answers[data.type]?.(data));

  ask({ type: 'ready' });
}
