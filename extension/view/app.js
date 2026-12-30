// The screen of the extension. It asks for everything by id. The extension looks an id up in what it has read, so an
// id can never lead to another file.
{
  const { $, el, icon, check, rows, stateDot, numbers, change, changesOf, painter, drawCards, drawChart, drawSequence, viewport } = window.clarimapDraw;
  const { picture, dots, mermaid } = window.clarimapShare;
  const vscode = acquireVsCodeApi();
  const view = { review: { methods: new Set(), open: [], features: new Set(), notes: [] }, writing: null, version: 0, list: null, pick: null, flow: null, open: new Set(), popup: null, ...vscode.getState() };
  view.open = new Set(); view.past = [];
  Object.assign(view, { trail: [], leads: new Map(), see: null, all: new Set() }); // where one came from in the window, where names lead, and what was asked for
  const isPlace = (id) => /^(folder|files|file|method|changed|route) /.test(id ?? '');
  const ask = (message) => vscode.postMessage(message);
  const remember = () => vscode.setState({ pick: view.pick });
  /** Tells a screen reader what happened, without moving the focus. */
  const say = (text) => { $('#say').textContent = text; };

  /** The menu at the top. A commit or branch that is shown stands in it with its name. */
  const compareOptions = ({ kind, label }) => [['now', 'Uncommitted changes'], ['last', 'Last commit and uncommitted'], ...(['commit', 'branch'].includes(kind) ? [['shown', label]] : []), ['commit', kind === 'commit' ? 'Another commit…' : 'A commit…'], ['branch', kind === 'branch' ? 'Another branch…' : 'A branch…']].map(([value, text]) => el('option', { value }, text));
  const showCompare = (compare) => { $('#from').replaceChildren(...compareOptions(compare)); $('#from').value = ['now', 'last'].includes(compare.kind) ? compare.kind : 'shown'; $('#from').title = [compare.label, compare.detail].filter(Boolean).join('\n'); };

  $('#app').replaceWith(
    el('header', {}, el('button', { id: 'back', disabled: true, title: 'Back to what you saw before', onclick: () => { const id = view.past.pop(); if (id) pick(id, { back: true, stay: true }); } }, '← Back'), el('h1', {}, 'Clarimap'), el('button', { id: 'sideBar', onclick: () => ask({ type: 'sideBar' }) }, 'Show side bar'),
      el('label', {}, el('span', { class: 'hidden' }, 'What to compare'), el('select', { id: 'from', onchange: (event) => ask({ type: 'from', id: event.target.value }) },
        ...compareOptions({ kind: 'now' }))),
      el('button', { id: 'explore', onclick: () => ask({ type: 'choose' }) }, 'Draw a folder or file…'), el('span', { class: 'grow' }), el('button', { id: 'copyNotes', hidden: true, onclick: () => ask({ type: 'copyNotes' }) }),
      el('button', { class: 'progress quiet', id: 'progress', title: 'Show what is still open', onclick: () => pick('left') }, el('span', { class: 'track' }, el('span', { class: 'done', id: 'done' })), el('span', { id: 'summary' })), el('button', { id: 'colors', onclick: () => showColors() }, 'Colors'), el('button', { id: 'refresh', onclick: () => ask({ type: 'refresh' }) }, 'Refresh')),
    el('p', { class: 'message', id: 'message', role: 'status', hidden: true }),
    el('main', {},
      el('section', {}, el('div', { class: 'title' },
        // What is shown, then what changed in it. The title of a feature is a list, to go to another one.
        el('div', { class: 'names' },
          el('span', { id: 'features', role: 'group', 'aria-label': 'Changed features', hidden: true }, el('button', { id: 'previousFeature', class: 'arrow', 'aria-label': 'Previous feature', onclick: () => toFeature(-1) }, '‹'), el('button', { id: 'nextFeature', class: 'arrow', 'aria-label': 'Next feature', onclick: () => toFeature(1) }, '›')),
          el('h2', { id: 'title', tabindex: -1 }), el('select', { id: 'featureList', hidden: true, 'aria-label': 'Go to a changed feature', onchange: (event) => pick(event.target.value, { stay: true }) }), el('span', { id: 'featureCount' }),
          el('button', { id: 'up', class: 'quiet', hidden: true, onclick: () => pick(view.flow.up) }, 'Folder above'),
          el('label', { id: 'names', hidden: true }, el('input', { type: 'checkbox', id: 'byName', onchange: (event) => { view.names = event.target.checked; request(view.pick); } }), 'Also show files that only name each other'),
          el('div', { class: 'styles', id: 'styles', role: 'group', 'aria-label': 'Drawing', hidden: true }), el('button', { id: 'share', popovertarget: 'shareMenu', hidden: true }, 'Share')),
        el('p', { id: 'route' }), el('p', { id: 'note', hidden: true }),
        el('div', { id: 'changes', hidden: true, role: 'group', 'aria-label': 'What changed here' },
          el('button', { id: 'start', class: 'main', onclick: () => { const all = stops(); goTo(all.includes(view.at) ? view.at : all[0], { open: true }); } }),
          el('button', { id: 'previousChange', class: 'arrow', 'aria-label': 'Previous change', onclick: () => step(-1) }, '‹'), el('button', { id: 'nextChange', class: 'arrow', 'aria-label': 'Next change', onclick: () => step(1) }, '›'), el('b', { id: 'count' }),
          el('button', { id: 'allChanges', onclick: () => { view.allChanges = !view.allChanges; changesBar(); } }), el('span', { id: 'where' }), el('span', { id: 'reviewedHere' })),
        el('div', { id: 'jumps', hidden: true })),
        el('div', { id: 'stage', tabindex: 0, role: 'group', 'aria-label': 'Diagram. Tab goes through its cards and arrows. The arrow keys move it, plus and minus zoom, 0 shows everything.' }, el('div', { id: 'world' })), el('div', { id: 'page', hidden: true }),
        el('footer', {}, el('span', { class: 'key new' }, 'New'), el('span', { class: 'key changed' }, 'Changed'), el('span', { class: 'key deleted' }, 'Deleted'), el('span', {}, 'No dot: not changed'), el('span', { id: 'freshKey', hidden: true }, 'New call'), el('span', { id: 'goneKey', hidden: true }, el('s', {}, 'Call'), ' that is gone'), el('span', { class: 'grow' }), el('button', { id: 'memory', class: 'quiet', popovertarget: 'memoryInfo', title: 'What Clarimap keeps in memory' }, 'Memory'), el('button', { id: 'keys', popovertarget: 'keyList' }, 'Keys'),
          el('span', { class: 'zoom' }, el('button', { id: 'out', 'aria-label': 'Zoom out' }, '−'), el('button', { id: 'fit' }, 'Fit'), el('button', { id: 'in', 'aria-label': 'Zoom in' }, '+')))),
      el('dialog', { id: 'popup', 'aria-labelledby': 'popupTitle' })),
    el('div', { id: 'keyList', popover: 'auto', role: 'group', 'aria-label': 'Keys' }, el('dl', {}, ...[['N, P', 'Next and previous change'], ['Enter', 'Show its code'], ['Tab', 'Next card, arrow or name'], ['Arrow keys', 'Move the drawing'], ['+, −', 'Zoom'], ['0', 'Show everything'], ['Alt and ←', 'Back'], ['Escape', 'Close the window']].flatMap(([key, does]) => [el('dt', {}, key), el('dd', {}, does)]))),
    el('div', { id: 'shareMenu', popover: 'auto', role: 'group', 'aria-label': 'Share this drawing' }, ...[['png', 'Save as picture (PNG)'], ['svg', 'Save as SVG'], ['mermaid', 'Copy as Mermaid text']].map(([kind, label]) => el('button', { class: 'quiet', 'data-share': kind, onclick: () => share(kind) }, label))),
    el('div', { id: 'memoryInfo', popover: 'auto', role: 'group', 'aria-label': 'Memory' }, el('dl', { id: 'memoryRows' }), el('p', {}, 'VS Code runs all extensions in one process, so the part of Clarimap is an estimate.'),
      el('button', { id: 'freeMemory', onclick: () => ask({ type: 'free' }) }, 'Free the memory'), el('p', {}, 'The drawing stays. Your next click reads the project again.')),
    el('div', { id: 'say', class: 'hidden', role: 'status' }));

  $('#memoryInfo').addEventListener('toggle', (event) => { clearInterval(view.watching); if (event.newState === 'open') { ask({ type: 'memory' }); view.watching = setInterval(() => ask({ type: 'memory' }), 3000); } });

  const world = $('#world'), { fit, look, zoom, show } = viewport($('#stage'), world, () => reveal()), popup = $('#popup');
  $('#in').onclick = () => zoom(1.2); $('#out').onclick = () => zoom(1 / 1.2); $('#fit').onclick = fit;
  popup.addEventListener('click', (event) => { if (event.target === popup && !isBeside()) popup.close(); });
  popup.addEventListener('close', () => { // it comes late: the popup may be open again
    if (popup.open) return;
    Object.assign(view, { popup: null, writing: null, trail: [], see: null });
    // The browser gives the focus back to where the window was opened. The current change may be another one by now.
    const now = document.activeElement, node = view.at && view.list && nodeOf(view.at);
    if (node && node !== now && (now === document.body || now?.matches('[data-stop], [data-row], .card'))) node.focus({ preventScroll: true });
  });

  /** What the right-click menu of VS Code needs to know. */
  const context = (card, id) => JSON.stringify({ webviewSection: 'code', preventDefaultContextMenuItems: true, target: { ...(card.whole && !card.folder && card.fileId >= 0 ? { file: card.fileId, version: view.version } : { card: id }), key: card.key, flow: card.flow }, isPlace: !card.folder, isChanged: Boolean(card.key || (card.whole && card.fileId >= 0)), hasFlow: Boolean(card.flow) });

  // ---------- popup ----------
  /** The code stands over the diagram. Beside it only if the user chose that, and if there is room for both. */
  const ROOM = 900;
  const isBeside = () => popup.open && popup.classList.contains('beside');
  const hasRoom = () => $('main').clientWidth >= ROOM;
  const wantsBeside = () => Boolean(view.beside) && hasRoom() && view.popup?.kind !== 'colors';
  const openPopup = () => { const beside = wantsBeside(); popup.classList.toggle('beside', beside); if (beside) popup.show(); else popup.showModal(); };
  const setBeside = (beside) => { view.beside = beside; if (popup.open) again(); };
  new ResizeObserver(() => { if (popup.open && view.popup && isBeside() !== wantsBeside()) again(); }).observe($('main'));
  const again = () => { const { kind, id, card, file, content } = view.popup ?? {}; if (kind === 'card') showCard(id, card); else if (kind === 'file') showFile(file, content); else if (kind === 'link') showLink(view.popup.link); };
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
    return [el('div', { class: `row ${row.sign === '+' ? 'add' : row.sign === '-' ? 'del' : ''}`, 'data-side': side, 'data-line': line }, el('i', {}, row.line ?? ''),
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
    'Types of cards': { plain: 'Route, response and command', validation: 'Validation', controller: 'Controller', service: 'Service', own: 'Other classes', contract: 'Interface', gate: 'Middleware and policy', model: 'Model', observer: 'Observer', job: 'Job' },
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
  const nameOf = (card) => (card.whole || card.isClass || card.type === 'script' ? card.name : `${card.name}.${card.method}`);
  const inList = () => view.pick in pages;
  /** Everything to step through on this screen, by id: the changes of the drawing, or the rows of the list. */
  const stops = () => (inList() ? [...$('#page').querySelectorAll('[data-stop]')].map((row) => row.dataset.stop) : view.flow?.id === view.pick ? changesOf(view.flow) : []);
  /** Where a stop stands on the screen. A drawing can leave some out. */
  const nodeOf = (id) => { const name = CSS.escape(id); return inList() ? $(`#page [data-stop="${name}"]`) : world.querySelector(`[data-row="${name}"]`) ?? world.querySelector(`[data-id="${name}"] .card`); };
  /** A row of a list is "file <path>" or "method <key>". */
  const fileIn = (id) => (id.startsWith('file ') ? view.list.files.find((file) => file.path === id.slice(5)) : null);
  const nameAt = (id) => (inList() ? fileIn(id)?.path.split('/').at(-1) ?? allMethods().find((method) => `method ${method.id}` === id)?.name ?? '' : nameOf(view.flow.cards[id]));
  const isDone = (id) => { const card = inList() ? null : view.flow.cards[id], file = card?.whole ? card.fileId : card ? null : fileIn(id)?.id; return file != null ? fileDone(file) : view.review.methods.has(card ? card.key : id.slice(7)); };

  const markPlace = () => { for (const node of document.querySelectorAll('.here')) node.classList.remove('here'); if (view.at) nodeOf(view.at)?.classList.add('here'); };
  /** Moves the drawing or the list to the change that is marked. */
  const reveal = () => { const id = view.at ?? (isBeside() && view.popup.kind === 'card' && !inList() ? view.popup.id : null), node = id && nodeOf(id); if (node) inList() ? node.scrollIntoView({ block: 'nearest' }) : show(node); };
  const mark = (id) => { view.at = id; markPlace(); changesBar(); };
  const openStop = (id) => {
    Object.assign(view, { trail: [], see: null });
    if (!inList()) return showCard(id, view.flow.cards[id]);
    const file = fileIn(id);
    view.popup = null;
    ask(file ? { type: 'file', id: file.id, version: view.version } : { type: 'method', id: id.slice(7) });
  };
  /** Goes to a change. @param open also shows its code, focus: the keyboard goes there too */
  const goTo = (id, { open, focus } = {}) => {
    view.at = id;
    if (!inList() && styleNow() === 'cards' && !nodeOf(id)) {
      const owner = view.flow.columns.flat().find((one) => [...(view.flow.cards[one]?.folds ?? []), ...(view.flow.cards[one]?.deep ?? [])].includes(id));
      view.open.add(`${owner} changes`); drawFlow(true);
    }
    mark(id); reveal();
    if (open) return openStop(id);
    const node = focus && nodeOf(id);
    if (node) node.focus({ preventScroll: true }); else say(`${$('#count').textContent}: ${nameAt(id)}`);
  };
  const visitKey = () => { const key = view.visitKey, id = key && view.flow && changesOf(view.flow).find((one) => view.flow.cards[one].key === key); if (id) { view.visitKey = null; goTo(id, { open: true }); } };

  const listed = () => view.list?.groups.flatMap((group) => group.features) ?? [];
  /** The feature before or after this one, if this is one of the changed features. */
  const neighbour = (by) => { const all = listed(), at = all.findIndex(({ id }) => id === view.pick); return at < 0 ? null : all[at + by] ?? null; };
  const toFeature = (by, arrive) => { const feature = neighbour(by); if (feature) pick(feature.id, { stay: true, arrive }); };
  /** The next or previous change. With the window open it shows the code, otherwise it only moves the drawing. */
  const step = (by, focus) => {
    if (popup.open && ['link', 'colors'].includes(view.popup?.kind)) return;
    if (!inList() && view.flow?.id !== view.pick) return; // the next feature is on its way
    const open = popup.open, all = stops(), at = all.indexOf(view.at), next = at < 0 ? (by > 0 ? 0 : all.length - 1) : at + by;
    if (all[next]) return goTo(all[next], { open, focus });
    if (!neighbour(by)) return;
    if (!isBeside()) popup.close(); // beside the diagram it waits for the next code
    toFeature(by, { by, open, focus });
  };
  /**
   * The bar at the bottom of the window. Its buttons always stand in the same place, whatever is shown.
   * @param id what the window shows, review: the button to tick it
   */
  const foot = (id, review) => {
    const all = view.trail.length ? [] : stops(), at = all.indexOf(id), before = at === 0 && neighbour(-1), after = at === all.length - 1 && neighbour(1);
    if (at < 0 && !review) return null;
    return el('div', { class: 'stepper' }, at >= 0 && el('button', { id: 'previous', title: before ? `Previous feature: ${before.title}` : 'Key: P', disabled: at === 0 && !before, onclick: () => step(-1) }, '‹ Previous'), at >= 0 && el('span', {}, `Change ${at + 1} of ${all.length}`),
      el('span', { class: 'grow' }), after && el('span', { class: 'then' }, `Then: ${after.title}`), review,
      at >= 0 && el('button', { id: 'next', class: 'main', title: 'Key: N', disabled: at === all.length - 1 && !after, onclick: () => step(1) }, after ? 'Next feature ›' : 'Next change ›'));
  };
  /** Two buttons side by side. When one is switched off, the other one takes over its focus. */
  const enable = (pairs) => {
    const had = document.activeElement;
    for (const [button, on] of pairs) button.disabled = !on;
    if (had?.disabled) pairs.find(([button, on]) => on && button !== had)?.[0].focus();
  };
  const changesBar = () => {
    const all = stops(), at = all.indexOf(view.at), some = all.length > 0, noun = view.pick === 'files' ? 'file' : 'change', before = at === 0 && neighbour(-1), after = at === all.length - 1 && neighbour(1);
    $('#changes').hidden = !some && (inList() || isPlace(view.pick));
    for (const id of ['previousChange', 'nextChange', 'start', 'where', 'reviewedHere']) $(`#${id}`).hidden = !some;
    $('#allChanges').hidden = all.length < 2 || inList();
    $('#jumps').hidden = !view.allChanges || $('#allChanges').hidden;
    $('#count').textContent = !some ? 'Nothing changed here' : at < 0 ? `${all.length} ${noun}${all.length === 1 ? '' : 's'}` : `${noun === 'file' ? 'File' : 'Change'} ${at + 1} of ${all.length}`;
    enable([[$('#previousChange'), at !== 0 || before], [$('#nextChange'), at !== all.length - 1 || after]]);
    $('#previousChange').title = before ? `Previous feature: ${before.title}` : 'Previous change. Key: P'; $('#nextChange').title = after ? `Next feature: ${after.title}` : 'Next change. Key: N';
    $('#start').textContent = at < 0 ? 'Start review ›' : 'Show its code';
    $('#allChanges').textContent = `All ${all.length} changes ${view.allChanges ? '▴' : '▾'}`; $('#allChanges').setAttribute('aria-expanded', String(Boolean(view.allChanges)));
    $('#where').textContent = at < 0 ? '' : nameAt(view.at) + (nodeOf(view.at) ? '' : ' (not in this drawing)');
    $('#reviewedHere').textContent = `${all.filter(isDone).length} of ${all.length} reviewed`;
    $('#jumps').replaceChildren(...($('#jumps').hidden ? [] : all).map((id) => { const card = view.flow.cards[id], found = change(card); return el('button', { class: `jump is-${found.state} ${view.at === id ? 'here' : ''}`, 'data-vscode-context': context(card, id), 'data-jump': id, onclick: () => goTo(id, { open: true }) }, stateDot(found.state), nameOf(card), ...numbers(found.added, found.removed), isDone(id) && tickMark()); }));
  };
  /** Back in the window, and without a window back in the diagram: with Alt and ←, or the back button of the mouse. */
  const back = () => { const button = popup.open ? $('#goBack', popup) : $('#back:enabled'); button?.click(); return Boolean(button); };
  document.addEventListener('mouseup', (event) => { if (event.button === 3 && back()) event.preventDefault(); });
  document.addEventListener('keydown', (event) => {
    if (event.altKey && event.key === 'ArrowLeft' && back()) return event.preventDefault();
    if (event.key === 'Escape' && isBeside() && !document.querySelector(':popover-open')) { event.preventDefault(); return popup.close(); } // over the diagram the browser does this
    if (event.ctrlKey || event.metaKey || event.altKey || event.target.matches('textarea, select, input')) return;
    const by = { n: 1, p: -1 }[event.key.toLowerCase()];
    if (by && view.list) { event.preventDefault(); step(by, true); }
  });

  /** A small picture of where the window will go. */
  const place = (beside) => el('span', { class: `place ${beside ? 'over' : 'side'}`, 'aria-hidden': 'true' });
  const head = (type, title, info, counts) => el('div', { class: 'top' }, view.trail.length > 0 && el('button', { id: 'goBack', title: `Back to ${view.trail.at(-1).title}. Keys: Alt and ←`, onclick: goBack }, '← Back'), type && icon(type), el('div', { class: 'grow' }, el('h3', { id: 'popupTitle' }, title), el('p', {}, info)), ...(counts ? numbers(counts.added, counts.removed) : []),
    view.popup.kind !== 'colors' && hasRoom() && el('button', { id: 'beside', class: 'quiet', title: view.beside ? 'Show the code over the diagram' : 'Show the code beside the diagram', 'aria-label': view.beside ? 'Show the code over the diagram' : 'Show the code beside the diagram', onclick: () => { ask({ type: 'codeWindow', beside: !view.beside }); setBeside(!view.beside); } }, place(view.beside)),
    el('button', { onclick: () => popup.close(), 'aria-label': 'Close' }, '✕'));
  /** One quiet row: how much is shown on the left, where else to go on the right. */
  const tools = (left, ...right) => el('div', { class: 'tools' }, left, el('span', { class: 'grow' }), ...right);
  const tool = (label, onclick, more) => el('button', { class: 'quiet', onclick, ...more }, label);
  const present = (...parts) => {
    const { kind, id, file } = view.popup, shown = `${kind} ${id} ${file}`, top = view.shown === shown ? $('.code', popup)?.scrollTop ?? 0 : 0, stays = popup.open, nameOf = (node) => node.id || node.getAttribute('aria-label') || node.textContent;
    const had = stays && popup.contains(document.activeElement) ? nameOf(document.activeElement) : null;
    view.shown = shown;
    popup.classList.toggle('steady', kind === 'card' || kind === 'file'); // the same size for every change
    popup.replaceChildren(...parts.filter(Boolean));
    const usual = () => $('#review', popup) ?? $('#goBack', popup) ?? $('#next:enabled', popup) ?? $('button:not(#beside)', popup);
    if (popup.open && isBeside() !== wantsBeside()) popup.close(); // it opens again at the other place
    if (!popup.open) { openPopup(); if (popup.classList.contains('steady')) usual()?.focus({ preventScroll: true }); }
    if (had) ([...popup.querySelectorAll('button:enabled, textarea')].find((node) => nameOf(node) === had) ?? usual())?.focus({ preventScroll: true });
    if (stays && $('.code', popup)) $('.code', popup).scrollTop = top;
    $('#noteText')?.focus({ preventScroll: stays });
    linkNames();
  };
  // ---------- from name to name ----------
  const codeId = () => (view.popup?.kind === 'file' ? `file ${view.popup.file}` : view.popup?.kind === 'card' && !view.popup.card.whole ? `card ${view.popup.id}` : null);
  /** Makes the names that lead to other code of the project clickable. Where they lead is asked for once. */
  const linkNames = () => {
    const of = codeId();
    if (!of) return;
    if (!view.leads.has(of)) { view.leads.set(of, null); ask({ type: 'names', of, ...(view.popup.kind === 'file' ? { file: view.popup.file, version: view.version } : { card: view.popup.id }) }); return; }
    const found = view.leads.get(of), own = (list, name) => (list && Object.hasOwn(list, name) ? list[name] : null);
    if (!found) return;
    for (const row of popup.querySelectorAll('.row[data-line]')) {
      const names = found[row.dataset.side === 'old' ? 'old' : 'now'], calls = own(names?.calls, row.dataset.line);
      if (!names) continue;
      let before = '';
      for (const node of $('pre', row).childNodes) {
        const text = node.textContent, name = text.toLowerCase(), isClass = node.matches?.('.t-type') && !/(::|->)\s*$/.test(before) && !node.nextSibling?.textContent.startsWith('\\');
        const id = isClass ? own(names.classes, name) : node.matches?.('.t-call') && !/\bfunction\s+&?$/i.test(before) ? own(calls, name) : null;
        before += text;
        if (!id) continue;
        node.classList.add('leads');
        for (const [key, value] of Object.entries({ 'data-see': id, role: 'link', tabindex: 0, title: 'Click: see its code here. Alt or Ctrl and click: open the file.' })) node.setAttribute(key, value);
      }
    }
  };
  const follow = (id, inEditor) => {
    if (inEditor) return ask({ type: 'open', card: id });
    view.see = { id, from: { title: $('#popupTitle').textContent, popup: view.popup, writing: view.writing, top: $('.code', popup).scrollTop, id } };
    ask({ type: 'see', id });
  };
  const goBack = () => {
    const { popup: last, writing, top, id } = view.trail.pop(), newest = last.kind === 'card' && view.flow?.id === view.pick && view.flow.cards[last.id];
    Object.assign(view, { popup: newest ? { ...last, card: newest } : last, writing, see: null });
    again();
    $('.code', popup).scrollTop = top;
    popup.querySelector(`[data-see="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  };
  const followed = (event) => { const name = event.target.closest?.('[data-see]'); if (!name || (event.type === 'click' && String(getSelection()))) return; event.preventDefault(); follow(name.dataset.see, event.altKey || event.ctrlKey || event.metaKey); };
  popup.addEventListener('click', followed);
  popup.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') followed(event); });

  const scope = (whole, card) => card.fileId >= 0 && !card.note && el('div', { class: 'scope', role: 'group', 'aria-label': 'How much to show' },
    el('button', { 'aria-pressed': String(!whole), onclick: () => whole && showCard(view.popup.id, view.popup.card) }, card.isClass ? 'This class' : 'This method'),
    el('button', { id: 'whole', 'aria-pressed': String(whole), onclick: () => ask({ type: 'file', id: card.fileId, version: view.version }) }, 'Whole file'));

  const flowButton = (card) => card.flow && card.flow !== view.pick && tool('Show its flow', () => { popup.close(); pick(card.flow); }, { id: 'showFlow' });
  const openButton = (target, old) => tool(old ? 'Open old file' : 'Open file', () => { popup.close(); ask({ type: 'open', ...target }); }), diffButton = (target) => tool('Open diff', () => { popup.close(); ask({ type: 'compare', ...target }); });
  /** A whole file: its routes and methods, each of which can be drawn. */
  const showWhole = (id, card) => present(head(card.type, card.name, card.file, card.state && card),
    tools(card.fileId >= 0 && el('button', { id: 'whole', onclick: () => ask({ type: 'file', id: card.fileId, version: view.version }) }, 'Show changes'), openButton({ card: id }), flowButton(card)),
    el('p', { class: 'info' }, card.routes.length || card.methods.length ? `Its ${[card.routes.length && 'routes', card.methods.length && 'methods'].filter(Boolean).join(' and ')}. Click one to see its flow.` : 'This file has no methods.'),
    el('ul', { class: 'at' }, ...[...card.routes, ...card.methods].map(({ id: place, name, title, state, missing }) => el('li', {}, el('button', { onclick: () => { popup.close(); pick(place); } },
      title && el('b', {}, state && stateDot(state), title), el('code', {}, !title && state && stateDot(state), ` ${name}`), missing && el('small', { class: 'missing' }, 'The project has no such method.'))))),
    foot(id, card.fileId >= 0 && reviewButton(fileDone(card.fileId), { file: card.fileId })));

  const showCard = (id, card) => {
    if (card.folder) return pick(card.flow);
    view.popup = { kind: 'card', id, card };
    if (card.whole) return showWhole(id, card);
    const found = change(card), target = { card: id }, what = card.isClass ? 'class' : 'method';
    present(head(card.type, card.type === 'route' && !view.trail.length ? view.flow.route : nameOf(card), card.file, found),
      tools(scope(false, card), openButton(target, card.gone), found && diffButton(target), flowButton(card)),
      card.note && el('p', { class: 'info' }, card.note),
      card.missing && el('p', { class: 'info missing' }, `The route leads to ${card.missing}, and the project has no such method.`),
      card.gone && !card.note && el('p', { class: 'info' }, `This ${what} was removed. This is the code as it was.`),
      card.more > 0 && el('p', { class: 'info' }, `${card.more} more unchanged steps are not shown under this card.`),
      card.unknown > 0 && el('p', { class: 'info' }, `${card.unknown} ${card.unknown === 1 ? 'call' : 'calls'} could not be followed, because the code does not say which class they go to.`),
      !found && !card.note && !card.missing && card.type !== 'route' && el('p', { class: 'info same' }, `This ${what} did not change. You see its code as it is.`),
      codeRows(rows(card), card.key || card.isClass ? card.fileId : -1, card.file),
      foot(inList() ? `method ${id}` : id, card.key && reviewButton(view.review.methods.has(card.key), { method: card.key })));
  };

  const showFile = (id, file) => {
    const card = view.popup?.card, from = view.popup?.id;
    view.popup = { kind: 'file', id: card ? from : id, file: id, card, content: file };
    const open = view.review.open[id] ?? { names: [], of: 0 }, gitButton = (type, label, more) => el('button', { id: `git-${type}`, class: 'quiet', disabled: Boolean(file.refusal), title: file.refusal, onclick: () => ask({ type, file: id, version: view.version }), ...more }, label);
    const target = { file: id, version: view.version };
    present(head(card?.type, file.path.split('/').at(-1), file.path === file.oldPath ? file.path : `${file.oldPath} → ${file.path}`, file),
      tools(card && !card.whole && scope(true, card), openButton(target, file.state === 'deleted'), file.state === 'changed' && diffButton(target), gitButton('stage', 'Stage'), gitButton('discard', 'Discard…', { class: 'quiet danger' })),
      file.refusal && el('p', { class: 'info' }, `Stage and Discard are off. ${file.refusal}`),
      open.of > 1 && open.names.length > 0 && el('p', { class: 'info' }, `${open.of - open.names.length} of ${open.of} parts are reviewed. Still open: ${open.names.slice(0, 8).join(', ')}${open.names.length > 8 ? ` and ${open.names.length - 8} more` : ''}.`),
      file.binary ? el('p', { class: 'info' }, 'This file is not text, or it is too large to show.') : codeRows(file.rows, id, file.path),
      foot(!inList() ? from : card ? `method ${from}` : `file ${file.path}`, reviewButton(fileDone(id), { file: id })));
  };

  const showLink = (link) => {
    const index = view.flow.links.indexOf(link), { cards } = view.flow;
    Object.assign(view, { popup: { kind: 'link', link }, trail: [], see: null });
    present(head(null, `${cards[link.from].name} ${link.kind} ${cards[link.to].name}`, link.total > link.at.length ? `The first ${link.at.length} of ${link.total} lines behind this arrow. The drawings of the smaller folders show the others.` : 'The lines behind this arrow'),
      el('ul', { class: 'at' }, ...link.at.map(([file, line, code], at) => el('li', {}, el('button', { onclick: () => { popup.close(); ask({ type: 'open', link: index, at }); } }, el('code', {}, code), el('small', {}, `${file}:${line}`))))));
  };

  // ---------- pages ----------
  const tickMark = () => el('span', { class: 'tick on', title: 'Reviewed' }, check());
  const fileButton = (file) => el('li', {}, el('button', { class: `is-${file.state}`, 'data-vscode-context': JSON.stringify({ webviewSection: 'code', preventDefaultContextMenuItems: true, target: { file: file.id, version: view.version, flow: file.path.endsWith('.php') && file.state !== 'deleted' ? `file ${file.path}` : undefined }, isPlace: true, isChanged: true, hasFlow: file.path.endsWith('.php') && file.state !== 'deleted' }), 'data-file': file.id, 'data-stop': `file ${file.path}`, onclick: () => { mark(`file ${file.path}`); openStop(view.at); } }, stateDot(file.state), el('span', {}, file.path.split('/').at(-1)), ...numbers(file.added, file.removed), file.broken && el('span', { class: 'missing' }, 'has a syntax error'), fileDone(file.id) && tickMark(), el('span', { class: 'where' }, file.beside && !['files'].includes(view.pick) && 'outside the methods, ', file.path.split('/').slice(0, -1).join('/'))));
  const methodButton = (method) => el('button', { class: `is-${method.state}`, 'data-vscode-context': context({ key: method.id, flow: method.state === 'deleted' ? null : `method ${method.id}` }, method.id), 'data-method': method.id, 'data-stop': `method ${method.id}`, onclick: () => { mark(`method ${method.id}`); openStop(view.at); } }, stateDot(method.state), el('span', {}, method.name), view.review.methods.has(method.id) && tickMark(), el('span', { class: 'where' }, method.features ? `${method.features.length} features` : method.path));
  /** Every changed method, wherever it is listed. */
  const allMethods = () => [...new Map([...view.list.groups.flatMap((group) => group.features.flatMap((feature) => feature.changes)), ...view.list.shared, ...view.list.other].map((method) => [method.id, method])).values()];
  const pages = {
    left: () => {
      // What was open when this page was opened stays, so that nothing jumps while it is ticked.
      view.left ??= { methods: allMethods().filter((method) => !view.review.methods.has(method.id)), files: view.list.otherFiles.filter((id) => !fileDone(id)) };
      const { methods, files } = view.left;
      return ['Still open', methods.length + files.length ? 'Everything you have not reviewed yet. It stays here while you tick it.' : 'You have reviewed everything.',
        methods.length > 0 && el('h3', {}, 'Methods'), el('ul', {}, ...methods.map((method) => el('li', {}, methodButton({ ...method, features: undefined })))),
        files.length > 0 && el('h3', {}, 'Files, and what changed beside the methods'), el('ul', {}, ...files.map((id) => fileButton(view.list.files[id])))];
    },
    files: () => {
      const folders = new Map();
      for (const file of view.list.files) { const name = file.path.split('/').slice(0, 2).filter((part) => !part.includes('.')).join('/') || 'Project folder'; folders.set(name, [...(folders.get(name) ?? []), file]); }
      return ['All changed files', `${view.list.files.length} files, by folder. ${view.list.tests} test files are not shown.`, ...[...folders].flatMap(([name, files]) => [el('h3', {}, name), el('ul', {}, ...files.map(fileButton))])];
    },
    shared: () => ['Shared code', 'Changed methods that more than three features use. Checking one of them covers all its features.', el('ul', {}, ...view.list.shared.map((method) => el('li', {}, methodButton(method),
      el('details', {}, el('summary', {}, 'Used by'), el('div', { class: 'uses' }, ...method.features.map((feature) => el('button', { title: feature.group, onclick: () => pick(feature.id) }, feature.title)))))))],
    other: () => ['Other changes', 'Deleted code that nothing used, settings, and files without changed methods.',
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
      : Object.entries(STYLES).map(([name, label]) => button(styleNow() === name, label, () => { view.style = name; ask({ type: 'style', style: name }); drawFlow(true); reveal(); $('#styles [aria-pressed=true]').focus(); }, { cards: 'How the parts are connected', flowchart: 'What happens, with the decisions', sequence: 'Who calls whom, in order' }[name]))));
  };

  const titleRow = (flow) => {
    styleMenu(flow);
    $('#share').hidden = !flow;
    enable([[$('#back'), view.past.length > 0], [$('#sideBar'), true]]);
    $('#up').hidden = !flow?.up;
    $('#names').hidden = !flow?.canName; $('#byName').checked = Boolean(view.names);
    $('#note').hidden = !flow?.note; $('#note').replaceChildren(flow?.note ?? '', ...(flow?.more ?? []).map(({ name, text }) => el('button', { onclick: () => { view.all.add(name); request(view.pick); } }, text)));
    const all = listed(), at = all.findIndex(({ id }) => id === view.pick), before = neighbour(-1), after = neighbour(1);
    const isOne = at >= 0 && all.length > 1; // then the list is the title, and the heading is only for screen readers
    $('#features').hidden = $('#featureCount').hidden = !isOne;
    $('#featureList').hidden = !all.length || (at === 0 && all.length === 1);
    $('#title').classList.toggle('hidden', isOne); $('.title').classList.toggle('stepped', isOne);
    $('#featureCount').textContent = `${at + 1} of ${all.length}`;
    $('#featureList').replaceChildren(...[at < 0 && el('option', { value: '', disabled: true }, 'Go to a feature…'), ...view.list.groups.map((group) => el('optgroup', { label: group.name }, ...group.features.map(({ id, title }) => el('option', { value: id }, `${view.review.features.has(id) ? '✓ ' : ''}${title}`))))].filter(Boolean));
    $('#featureList').value = at < 0 ? '' : view.pick;
    enable([[$('#previousFeature'), before], [$('#nextFeature'), after]]);
    $('#previousFeature').title = `Previous feature${before ? `: ${before.title}` : ''}`; $('#nextFeature').title = `Next feature${after ? `: ${after.title}` : ''}`;
  };
  pages.notes = () => ['Notes', 'Your notes on changed lines. They stay on this computer.', view.review.notes.length ? el('ul', {}, ...view.review.notes.map((note) => el('li', { class: 'noted' },
    el('button', { onclick: () => ask({ type: 'open', note: note.id }) }, el('span', {}, `${note.path}:${note.line}${note.at ? ` in ${note.at.startsWith('branch ') ? note.at : `commit ${note.at.slice(0, 9)}`}` : ''}`), note.lost && el('span', { class: 'missing' }, 'the line has changed'), el('span', { class: 'where' }, note.side === 'old' ? 'before the change' : '')),
    el('code', {}, note.text), el('p', {}, note.body), el('div', { class: 'buttons' }, el('button', { onclick: () => ask({ type: 'changeNote', id: note.id }) }, 'Delete'))))) : el('p', {}, 'No notes yet. Open a card and click the + or − beside a line.')];

  const mode = (page) => { $('#page').hidden = !page; $('#stage').hidden = page; $('.zoom').hidden = page; };
  const showPage = () => {
    const [title, info, ...content] = pages[view.pick]();
    $('#title').textContent = title; $('#route').textContent = info;
    mode(true); titleRow();
    $('#page').replaceChildren(...content.filter(Boolean));
    changesBar(); markPlace();
    arrived();
  };
  const empty = () => {
    $('#title').textContent = ''; $('#route').textContent = '';
    mode(true); titleRow(); $('#changes').hidden = $('#jumps').hidden = $('#features').hidden = $('#featureList').hidden = true;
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
      badge: (id) => { const card = view.flow.cards[id], on = card.whole ? fileDone(card.fileId) : view.review.methods.has(card.key); return (card.key || card.fileId >= 0) && el('span', { class: `tick ${on ? 'on' : ''}`, 'aria-label': on ? 'Reviewed' : 'Not reviewed yet', title: on ? 'Reviewed. Click to undo.' : 'Mark as reviewed', onclick: (event) => { event.stopPropagation(); ask({ type: 'tick', on: !on, version: view.version, ...(card.whole ? { file: card.fileId } : { method: card.key }) }); } }, check()); }, card: (id) => {
        const was = isBeside();
        Object.assign(view, { trail: [], see: null });
        if (change(view.flow.cards[id]) && nodeOf(id)) mark(id); else if (was) { view.at = null; markPlace(); changesBar(); }
        showCard(id, view.flow.cards[id]);
        if (was) (($('#review', popup) ?? $('button:not(#beside)', popup)))?.focus({ preventScroll: true });
      },
      more: (name, fold) => { view.all.add(name); view.refresh = true; if (fold) keepFocus(['fold', fold]); else $('#stage').focus({ preventScroll: true }); request(view.pick); },
      fold: (name) => { view.open.has(name) ? view.open.delete(name) : view.open.add(name); drawFlow(true); },
    };
    ({ cards: drawCards, flowchart: drawChart, sequence: drawSequence })[style](world, view.flow, on);
    $('#freshKey').hidden = !world.querySelector('.fresh'); $('#goneKey').hidden = !world.querySelector('.call-gone');
    changesBar(); markPlace();
    refit ? fit() : look();
    if (kept) keepFocus(kept); else arrived();
  };

  // ---------- share ----------
  /** The drawing as it stands there, also what is out of sight. */
  const share = async (kind) => {
    $('#shareMenu').hidePopover();
    const { flow } = view, name = [flow.title, styleNow() === 'cards' ? '' : styleNow()].filter(Boolean).join(' ');
    try {
      if (kind === 'mermaid') return ask({ type: 'share', kind, text: mermaid(flow, styleNow()) });
      const legend = [['new', 'New', '.dot.new'], ['changed', 'Changed', '.dot.changed'], ['deleted', 'Deleted', '.dot.deleted'], ['new', 'New call', '.fresh', true]].filter(([, , selector]) => world.querySelector(selector)).map(([one, text, , isLine]) => [rgbText(one), text, isLine]);
      const drawn = picture(world, { title: flow.title, info: flow.route, ground: rgbText('ground'), ink: rgbText('ink'), soft: rgbText('soft'), legend });
      ask({ type: 'share', kind, name, text: kind === 'svg' ? drawn.svg : await dots(drawn) });
    } catch (error) { note(`The picture could not be made: ${error.message}`); }
  };
  const rgbText = (name) => `rgb(${rgb(colorOf(name)).join(', ')})`;
  $('#shareMenu').addEventListener('toggle', (event) => { // under its button
    if (event.newState !== 'open') return;
    const { right, bottom } = $('#share').getBoundingClientRect();
    Object.assign($('#shareMenu').style, { top: `${bottom + 6}px`, right: `${Math.max(8, document.documentElement.clientWidth - right)}px` });
    $('#shareMenu button').focus({ preventScroll: true });
  });

  // ---------- what is shown ----------
  const request = (id) => (id in pages ? showPage() : ask({ ...(isPlace(id) ? { type: 'explore', id, names: Boolean(view.names) } : { type: 'feature', id }), all: [...view.all] }));
  const picked = () => { remember(); ask({ type: 'picked', id: view.pick }); };
  /** @param back this is the way back, stay: the keyboard stays where it is, arrive: the change to go to there */
  const pick = (id, { back, stay, keep, arrive = null } = {}) => {
    if (isBeside() && !arrive && !keep) popup.close();
    if (!back && view.pick && view.pick !== id) view.past = [...view.past.slice(-30), view.pick];
    // What had the focus is about to go. Then it moves to the title, and a screen reader reads that.
    view.toTitle = !stay && document.hasFocus() && document.activeElement !== document.body;
    Object.assign(view, { pick: id, at: null, allChanges: false, arrive, left: null });
    view.all.clear();
    view.open.clear(); picked(); request(id);
  };
  const arrived = () => { if (view.toTitle) $('#title').focus({ preventScroll: true }); view.toTitle = false; };

  const note = (text, settings) => {
    $('#message').hidden = !text;
    if (text) $('#message').replaceChildren(text, ...(settings ? [el('button', { onclick: () => ask({ type: 'settings' }) }, 'Set the path to PHP')] : []));
  };

  const answers = {
    memory: ({ own, files, helpers, all, free }) => {
      const size = (bytes) => (bytes > 0 && bytes < 1e6 ? 'under 1 MB' : bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);
      $('#memory').textContent = `Memory: ${size(own)}`;
      $('#memoryRows').replaceChildren(...[['Clarimap keeps', files ? `${own < 1e6 ? '' : 'about '}${size(own)}, for ${files.toLocaleString('en')} files` : 'almost nothing'], ['PHP helpers now', helpers ? `${helpers}, about 30 MB each` : 'none'], ['All extensions together', size(all)], ['Free on this computer', size(free)]].flatMap(([name, value]) => [el('dt', {}, name), el('dd', {}, value)]));
      $('#freeMemory').disabled = !files;
    },
    busy: ({ on, slow }) => { document.body.classList.toggle('busy', on); $('#stage').setAttribute('aria-busy', on); $('#refresh').textContent = on ? 'Reading…' : 'Refresh'; if (slow) note('Little memory is free, so fewer helpers read the project. It takes longer.'); else if (!on && view.slow) note(); view.slow = Boolean(slow) || (on && view.slow); },
    failed: ({ text }) => note(`The changes could not be read: ${text}`),
    list: ({ version, list, problem }) => {
      const before = view.popup, seen = popup.open && before?.kind === 'card' && view.trail.length > 0;
      Object.assign(view, { version, list, left: null }); view.leads.clear();
      showCompare(list.compare);
      if (view.wanted) { view.pick = view.wanted; view.wanted = null; }
      note(problem?.text, problem?.settings);
      const features = list.groups.flatMap((group) => group.features), shown = view.flow?.id === view.pick;
      if (!(view.pick in pages) && !isPlace(view.pick) && !features.some(({ id }) => id === view.pick) && !shown) view.pick = features[0]?.id ?? 'files';
      view.refresh = shown;
      picked();
      if (!list.files.length && !isPlace(view.pick) && view.pick !== 'notes') { empty(); popup.close(); return; }
      // An open popup shows the newest code. The number of a file may have changed, so it is found by its path.
      view.reopen = before?.kind === 'card' && !seen && !(view.pick in pages) ? before.id : null;
      request(view.pick);
      if (seen) { view.see = { id: before.id }; ask({ type: 'see', id: before.id }); return; }
      const now = before?.kind === 'file' ? list.files.find((file) => file.path === before.content.path) : null;
      if (now) ask({ type: 'file', id: now.id, version }); else if ((before?.kind !== 'card' || view.pick in pages) && before?.kind !== 'colors' && popup.open) popup.close();
    },
    /** @param change the key of a changed method to open there, file: the number of a file, method: a method without a place in the diagram */
    go: ({ id, change: key, file, method }) => {
      view.visitKey = key ?? null;
      if (!view.list) { view.wanted = id; return; }
      const more = Boolean(key || file !== undefined || method), keep = isBeside() && more;
      if (!keep) popup.close();
      if (id !== view.pick) pick(id, { keep }); else if (key) visitKey(); else if (!(id in pages)) request(id);
      const stop = file !== undefined ? `file ${view.list.files[file]?.path}` : `method ${method}`;
      if (inList() && stops().includes(stop)) goTo(stop, { open: true }); else if (file !== undefined) ask({ type: 'file', id: file, version: view.version }); else if (method) ask({ type: 'method', id: method });
    },
    gone: ({ id }) => { if (id === view.pick) { note('That folder, file or method is not in the project any more.'); view.pick = null; pick(view.list.files.length ? 'files' : 'other', { back: true }); } },
    review: ({ version, methods, open, features, notes }) => {
      if (version !== view.version) return;
      view.review = { methods: new Set(methods), open, features: new Set(features), notes };
      const all = open.reduce((sum, file) => sum + file.of, 0), done = all - open.reduce((sum, file) => sum + file.names.length, 0);
      if (view.done !== undefined && done !== view.done) say(`${done} of ${all} changes reviewed`);
      view.done = done;
      $('#summary').textContent = `${done} of ${all} ${all === 1 ? 'change' : 'changes'} reviewed`;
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
      Object.assign(view, { flow, refresh: false }); view.leads.clear();
      drawFlow(!same);
      if (!same) say(`${flow.title}, ${Object.keys(flow.cards).filter((id) => flow.columns.flat().includes(id)).length} cards`);
      visitKey();
      if (view.arrive) { const { by, open, focus } = view.arrive, id = changesOf(flow).at(by > 0 ? 0 : -1); view.arrive = null; if (id) goTo(id, { open, focus }); }
      const id = view.reopen; view.reopen = null;
      if (id && popup.open) flow.cards[id] ? showCard(id, flow.cards[id]) : popup.close();
    },
    compare: ({ compare }) => showCompare(compare),
    sideBar: ({ on }) => { $('#sideBar').textContent = on ? 'Hide side bar' : 'Show side bar'; },
    style: ({ style }) => { view.style = style; if (view.flow && !(view.pick in pages)) drawFlow(true); },
    colors: ({ colors }) => { view.colors = colors; applyColors(); },
    codeWindow: ({ beside }) => { if (Boolean(view.beside) !== beside) setBeside(beside); },
    card: ({ id, card }) => showCard(id, card),
    seen: ({ id, card }) => {
      const { see } = view;
      if (!popup.open || see?.id !== id) return; // closed, or on to something else
      view.see = null;
      if (!card) return see.from ? undefined : popup.close();
      if (see.from) { view.trail.push(see.from); view.writing = null; }
      showCard(id, card);
      if (see.from) $('#goBack').focus({ preventScroll: true });
    },
    names: ({ of, now, old }) => { view.leads.set(of, { now, old }); linkNames(); },
    file: ({ id, file }) => showFile(id, file),
  };
  window.addEventListener('message', ({ data }) => answers[data.type]?.(data));

  ask({ type: 'ready' });
}
