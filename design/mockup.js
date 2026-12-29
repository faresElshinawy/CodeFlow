// The design page. Every style in `styles` draws the same flow and only reports clicks,
// so the popup, the ticks and the notes exist once. All text goes in as text, never as HTML.
{
  const $ = (selector, root = document) => root.querySelector(selector);
  const SVG = 'http://www.w3.org/2000/svg';

  const make = (node, props, kids) => {
    for (const [key, value] of Object.entries(props ?? {})) {
      if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (value === true) node.setAttribute(key, '');
      else if (value !== false && value != null) node.setAttribute(key, value);
    }
    node.append(...kids.filter((kid) => kid != null && kid !== false));
    return node;
  };
  const el = (tag, props, ...kids) => make(document.createElement(tag), props, kids);
  const svg = (tag, props, ...kids) => make(document.createElementNS(SVG, tag), props, kids);

  const TYPES = {
    route: ['Route', '--plain', 'M22 19.5l9 5.5-9 5.5z', true],
    validation: ['Validation', '--validation', 'M19 25.5l4 4 8-9'],
    controller: ['Controller', '--controller', 'M18 25h6M24 25l6-5M24 25l6 5'],
    service: ['Service', '--service', 'M25 18l7 3.5-7 3.5-7-3.5zM18 26l7 3.5 7-3.5'],
    model: ['Model', '--model', 'M19 20.5c0-1.4 2.7-2.5 6-2.5s6 1.1 6 2.5-2.7 2.5-6 2.5-6-1.1-6-2.5v8c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-8'],
    observer: ['Observer', '--observer', 'M17 25c4.5-7 11.500-7 16 0-4.500 7-11.500 7-16 0zM23 25a2 2 0 1 0 4 0a2 2 0 1 0-4 0'],
    job: ['Job', '--job', 'M18 25a7 7 0 1 0 14 0a7 7 0 1 0-14 0M25 21v4.500l3 1.500'],
    response: ['Response', '--plain', 'M23 20l-5 4.500 5 4.500M18 24.500h9a4 4 0 0 1 4 4v1.500'],
  };
  const tone = (type) => `--type: var(${TYPES[type][1]})`;
  const icon = (type) => el('span', { class: 'icon', style: tone(type), 'aria-hidden': 'true' },
    svg('svg', { viewBox: '12 12 26 26' }, svg('path', { d: TYPES[type][2], fill: TYPES[type][3] ? `var(${TYPES[type][1]})` : 'none', stroke: `var(${TYPES[type][1]})`, 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })));
  const check = () => svg('svg', { viewBox: '0 0 12 12' }, svg('path', { d: 'M2.500 6.300l2.500 2.500 4.500-5.500', fill: 'none', stroke: '#fff', 'stroke-width': 1.8 }));

  // ---------- what is known about a card ----------
  const examples = window.codeFlowExamples;
  const wanted = Number(new URLSearchParams(location.search).get('example') ?? examples.length - 1);
  let flow, view;
  const start = (index) => {
    flow = examples[index] ?? examples[0];
    const open = Object.entries(flow.cards).filter(([, card]) => card.open).map(([id]) => id);
    view = { style: 'cards', featureStyle: 'cards', pick: 'feature', open: new Set(open), blocks: new Set(), ticks: new Set(['request', 'controller']), rest: new Set(), notes: [] };
  };

  const rows = (card) => {
    let line = card.line;
    return card.code.split('\n').map((text) => {
      const sign = text[0] === '+' || text[0] === '-' ? text[0] : ' ';
      return { sign, line: sign === '-' ? null : line++, text: text.slice(1) };
    });
  };
  const change = (card) => {
    const all = rows(card), added = all.filter((row) => row.sign === '+').length, removed = all.filter((row) => row.sign === '-').length;
    if (!added && !removed) return null;
    return { added, removed, state: added === all.length ? 'new' : removed === all.length ? 'deleted' : 'changed' };
  };
  const dot = (card) => { const found = change(card); return found && el('span', { class: `dot ${found.state}`, title: found.state }); };
  const numbers = (added, removed) => [added > 0 && el('span', { class: 'plus' }, `+${added}`), removed > 0 && el('span', { class: 'minus' }, `−${removed}`)];
  const partsOf = (file) => Object.keys(flow.cards).filter((id) => flow.cards[id].file === file && change(flow.cards[id]));
  const fileDone = (file) => partsOf(file).every((id) => view.ticks.has(id)) && (!flow.files[file]?.others.length || view.rest.has(file));
  const doneCount = () => [...new Set(Object.values(flow.cards).map((card) => card.file))].filter((file) => partsOf(file).length && fileDone(file)).length;

  let toastTimer;
  const toast = (text) => { const box = $('#toast'); box.textContent = text; box.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => box.classList.remove('show'), 2600); };

  // ---------- popup ----------
  const popup = $('#popup');
  popup.addEventListener('click', (event) => { if (event.target === popup) popup.close(); });
  const closeButton = () => el('button', { onclick: () => popup.close(), 'aria-label': 'Close' }, '✕');

  const showCard = (id, options = {}) => {
    const card = flow.cards[id], found = change(card), file = flow.files[card.file];
    const whole = Boolean(options.whole && file), again = (more) => showCard(id, { ...options, ...more });
    const ticked = whole ? fileDone(card.file) : view.ticks.has(id);
    const total = whole ? file : found;
    const toggle = () => {
      const next = !ticked;
      for (const part of whole ? partsOf(card.file) : [id]) next ? view.ticks.add(part) : view.ticks.delete(part);
      if (whole) next ? view.rest.add(card.file) : view.rest.delete(card.file);
      render(false);
      again();
    };
    const all = rows(card), firstChange = all.findIndex((row) => row.sign === (all.some((other) => other.sign === '+') ? '+' : '-'));

    const noteBox = (index) => {
      const saved = view.notes.find((note) => note.id === id && note.index === index);
      if (options.edit === index) {
        const area = el('textarea', { id: 'noteText', 'aria-label': 'Your note' });
        area.value = saved?.text ?? '';
        const save = () => {
          view.notes = view.notes.filter((note) => note !== saved);
          if (area.value.trim()) view.notes.push({ id, index, text: area.value.trim() });
          render(false);
          again({ edit: null });
        };
        return el('div', { class: 'note' }, area, el('div', { class: 'buttons' }, el('button', { onclick: save }, 'Save note'), el('button', { onclick: () => again({ edit: null }) }, 'Cancel')));
      }
      return saved && el('div', { class: 'note' }, el('p', {}, saved.text), el('div', { class: 'buttons' }, el('button', { onclick: () => again({ edit: index }) }, 'Edit'), el('button', { onclick: () => { view.notes = view.notes.filter((note) => note !== saved); render(false); again(); } }, 'Delete')));
    };

    const code = rows(card).flatMap((row, index) => [
      el('div', { class: `row ${row.sign === '+' ? 'add' : row.sign === '-' ? 'del' : ''}` },
        el('i', {}, row.line ?? ''),
        row.sign === ' ' ? el('span') : el('button', { class: 'sign', title: 'Add a note to this line', 'aria-label': `Add a note to line ${row.line ?? 'removed'}`, onclick: () => again({ edit: index }) }, row.sign === '-' ? '−' : '+'),
        el('pre', {}, row.text)),
      noteBox(index),
    ].filter(Boolean));

    popup.replaceChildren(
      el('div', { class: 'top' }, icon(card.type),
        el('div', { class: 'grow' }, el('h3', {}, whole ? card.file.split('/').pop() : `${card.name}.${card.method}`), el('p', {}, card.file)),
        ...(total ? numbers(total.added, total.removed) : [el('span', { class: 'method' }, 'Not changed')]),
        found && el('button', { class: 'review', id: 'review', 'aria-pressed': String(ticked), onclick: toggle }, el('span', { class: `tick ${ticked ? 'on' : ''}` }, check()), 'Reviewed'),
        closeButton()),
      el('div', { class: 'actions' },
        el('button', { class: 'main', onclick: () => toast(`In VS Code this opens ${card.file} at line ${card.line}.`) }, 'Open file'),
        found && el('button', { onclick: () => toast('In VS Code this opens the side-by-side diff.') }, 'Open diff'),
        found && el('button', { id: 'addNote', onclick: () => again({ edit: firstChange }) }, 'Add note'),
        found && file && el('div', { class: 'scope', role: 'group', 'aria-label': 'How much to show' },
          el('button', { 'aria-pressed': String(!whole), onclick: () => again({ whole: false, ask: false }) }, 'This method'),
          el('button', { id: 'whole', 'aria-pressed': String(whole), onclick: () => again({ whole: true }) }, 'Whole file')),
        found && (whole || !file) && el('button', { onclick: () => toast('In VS Code this stages the whole file.') }, 'Stage'),
        found && (whole || !file) && el('button', { class: 'danger', id: 'discard', onclick: () => again({ ask: true }) }, 'Discard')),
      ...(options.ask ? [el('div', { class: 'confirm', role: 'alert' },
        el('span', { class: 'grow' }, `Discard every change in ${card.file.split('/').pop()}? You lose ${total.added + total.removed} changed lines in ${file ? partsOf(card.file).length + file.others.length : 1} ${file ? 'methods' : 'method'}.`),
        el('button', { onclick: () => again({ ask: false }) }, 'Keep changes'),
        el('button', { class: 'danger', onclick: () => { again({ ask: false }); toast('This is a design page, so nothing was discarded.'); } }, 'Discard'))] : []),
      el('div', { class: 'code' }, el('div', { class: 'rows' }, ...code)),
      ...(whole && file.others.length ? [el('div', { class: 'rest' }, el('p', {}, `${file.others.length} more changed methods in this file. The extension shows their lines here too.`), el('ul', {}, ...file.others.map((name) => el('li', {}, name))))] : []),
    );
    if (!popup.open) popup.showModal();
    $('#noteText')?.focus();
  };

  const showLink = (link) => {
    popup.replaceChildren(
      el('div', { class: 'top' }, el('div', { class: 'grow' }, el('h3', {}, `${flow.cards[link.from].name} ${link.kind} ${flow.cards[link.to].name}`), el('p', {}, 'The lines behind this arrow')), closeButton()),
      el('ul', { class: 'at' }, ...link.at.map(([file, line, code]) => el('li', {}, el('button', { onclick: () => toast(`In VS Code this opens ${file} at line ${line}.`) }, el('code', {}, code), el('small', {}, `${file}:${line}`))))));
    if (!popup.open) popup.showModal();
  };

  // ---------- drawing helpers ----------
  /** Puts nodes in columns. The card named in `middle` sits on the centre line, the others go above and below it. */
  const place = (world, nodes, columns, middle, gapX, gapY) => {
    const spots = new Map();
    let x = 0, top = 0, bottom = 0;
    columns.forEach((ids, column) => {
      const boxes = ids.map((id) => nodes.get(id)), centre = ids.indexOf(middle[column]);
      const width = Math.max(...boxes.map((box) => box.offsetWidth)) + 1; // offsetWidth is rounded
      const start = -$('.card', boxes[centre]).offsetHeight / 2;
      const put = (index, y) => { spots.set(ids[index], { x, y, width }); top = Math.min(top, y); bottom = Math.max(bottom, y + boxes[index].offsetHeight); };
      put(centre, start);
      for (let index = centre - 1, y = start; index >= 0; index--) { y -= boxes[index].offsetHeight + gapY; put(index, y); }
      for (let index = centre + 1, y = start + boxes[centre].offsetHeight + gapY; index < ids.length; y += boxes[index].offsetHeight + gapY, index++) put(index, y);
      x += width + gapX;
    });
    for (const [id, spot] of spots) {
      Object.assign(nodes.get(id).style, { left: `${spot.x}px`, top: `${spot.y - top}px` });
      $('.card', nodes.get(id)).style.width = `${spot.width}px`;
    }
    Object.assign(world.style, { width: `${x - gapX}px`, height: `${bottom - top}px` });
  };

  const wire = (from, to, { dashed, label, onclick, title, between = [] }) => {
    const a = { x: from.offsetLeft, y: from.offsetTop, w: $('.card', from).offsetWidth, h: $('.card', from).offsetHeight, all: from.offsetHeight };
    const b = { x: to.offsetLeft, y: to.offsetTop, w: $('.card', to).offsetWidth, h: $('.card', to).offsetHeight };
    let d, head, text;
    if (Math.abs(a.x - b.x) < 5) {
      const x = a.x + a.w / 2, down = b.y > a.y, y1 = down ? a.y + a.all : a.y, y2 = down ? b.y : b.y + to.offsetHeight;
      const tip = down ? -9 : 9;
      d = `M${x} ${y1}V${y2 + tip}`; head = `M${x - 6} ${y2 + tip}h12L${x} ${y2}z`; text = [x + 10, (y1 + y2) / 2 + 4, 'start'];
    } else {
      const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2;
      const curve = (fromX, fromY, toX, toY) => { const bend = Math.max(26, (toX - fromX) * 0.55); return `C${fromX + bend} ${fromY} ${toX - bend} ${toY} ${toX} ${toY}`; };
      const walls = between.filter((node) => node.offsetLeft > x1 && node.offsetLeft + node.offsetWidth < x2);
      if (walls.length) {
        const top = Math.min(...walls.map((node) => node.offsetTop)), bottom = Math.max(...walls.map((node) => node.offsetTop + node.offsetHeight));
        const left = Math.min(...walls.map((node) => node.offsetLeft)), right = Math.max(...walls.map((node) => node.offsetLeft + node.offsetWidth));
        const y = y1 < top - 12 || y1 > bottom + 12 ? y1 : top - 22;
        d = `M${x1} ${y1}${curve(x1, y1, left, y)}H${right}${curve(right, y, x2 - 9, y2)}`; text = [(left + right) / 2, y - 8, 'middle'];
      } else { d = `M${x1} ${y1}${curve(x1, y1, x2 - 9, y2)}`; text = [(x1 + x2) / 2, (y1 + y2) / 2 - 8, 'middle']; }
      head = `M${x2 - 10} ${y2 - 6}v12L${x2} ${y2}z`;
    }
    const open = onclick && { onclick, tabindex: 0, role: 'button', 'aria-label': title, onkeydown: (event) => { if (event.key === 'Enter') onclick(); } };
    return svg('g', { class: 'wire', ...open }, svg('path', { class: `link ${dashed ? 'dashed' : ''}`, d }), svg('path', { class: 'head', d: head }),
      label && svg('text', { x: text[0], y: text[1], 'text-anchor': text[2] }, label), onclick && svg('path', { class: 'hit', d }));
  };

  /** Pointing at a node lights up its lines and neighbours. `ends` lists [line, from, to]. */
  const lightUp = (world, nodes, ends) => {
    for (const [id, node] of nodes) {
      node.addEventListener('mouseenter', () => {
        world.classList.add('focus'); node.classList.add('near');
        for (const [line, from, to] of ends) if (from === id || to === id) { line.classList.add('near'); nodes.get(from === id ? to : from).classList.add('near'); }
      });
      node.addEventListener('mouseleave', () => { world.classList.remove('focus'); for (const near of world.querySelectorAll('.near')) near.classList.remove('near'); });
    }
  };

  const foldButton = (id) => {
    const card = flow.cards[id], open = view.open.has(id), count = card.folds.length;
    const name = count === 1 ? card.foldName : card.foldPlural ?? `${card.foldName}s`;
    const touched = card.folds.some((fold) => change(flow.cards[fold]));
    return el('button', { class: 'fold', 'data-fold': id, 'aria-expanded': String(open), onclick: () => { open ? view.open.delete(id) : view.open.add(id); render(); } }, touched && !open && el('span', { class: 'dot changed' }), open ? `Hide ${name}` : `+${count} ${name}`);
  };

  const cardNode = (id) => {
    const card = flow.cards[id], found = change(card);
    return el('div', { class: 'node', 'data-id': id },
      el('button', { class: 'card', style: tone(card.type), onclick: () => showCard(id) },
        el('span', { class: 'kind' }, icon(card.type), card.label ?? TYPES[card.type][0]),
        el('span', { class: 'name' }, card.name), el('span', { class: 'method' }, card.method),
        card.via && el('span', { class: 'via' }, `through ${card.via}`),
        found && el('span', { class: 'state' }, el('span', { class: `dot ${found.state}` }), found.state, ...numbers(found.added, found.removed), el('span', { class: `tick ${view.ticks.has(id) ? 'on' : ''}`, title: view.ticks.has(id) ? 'Reviewed' : 'Not reviewed yet' }, check()))),
      card.folds && foldButton(id),
      card.folds && view.open.has(id) && el('div', { class: 'folded' }, ...card.folds.map((fold) => el('button', { style: tone(flow.cards[fold].type), onclick: () => showCard(fold) }, el('span', { class: 'kindbar' }), dot(flow.cards[fold]), `${flow.cards[fold].name}.${flow.cards[fold].method}`))));
  };

  // ---------- the four styles ----------
  const styles = {
    cards: { name: 'Cards', draw(world) {
      const nodes = new Map(flow.columns.flat().map((id) => [id, cardNode(id)])), lines = svg('svg', { width: 1, height: 1 });
      world.append(lines, ...nodes.values());
      place(world, nodes, flow.columns, flow.middle, 58, 44);
      lightUp(world, nodes, flow.links.map((link) => {
        const line = wire(nodes.get(link.from), nodes.get(link.to), { dashed: link.kind === 'queues', onclick: () => showLink(link), title: `${flow.cards[link.from].name} ${link.kind} ${flow.cards[link.to].name}` });
        lines.append(line);
        return [line, link.from, link.to];
      }));
    } },

    flowchart: { name: 'Flowchart', draw(world) {
      const box = el('div', { class: 'chart' });
      flow.chart.forEach((step, index) => {
        if (index) box.append(el('div', { class: 'down' }, flow.chart[index - 1].ask && el('b', {}, 'no')));
        const click = step.card ? { onclick: () => showCard(step.card) } : { disabled: true, style: 'opacity: 1' };
        const row = `grid-row: ${index * 2 + 1}`;
        if (step.ask) {
          box.append(
            el('button', { class: 'ask', style: `grid-column: 1; ${row}`, ...click }, svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none' }, svg('polygon', { points: '6,1 94,1 99.500,50 94,99 6,99 0.500,50' })), el('span', {}, step.ask)),
            el('div', { class: 'right', style: `grid-column: 2; ${row}` }, el('b', {}, 'yes')),
            el('div', { class: `leave ${step.bad ? 'bad' : ''}`, style: `grid-column: 3; ${row}` }, step.yes));
        } else if (step.start || step.end) box.append(el('button', { class: 'step edge', ...click, style: `grid-column: 1; ${row}; opacity: 1` }, step.start ?? step.end));
        else {
          const card = flow.cards[step.card];
          box.append(el('button', { class: 'step', ...click, style: `${tone(card.type)}; grid-column: 1; ${row}` }, dot(card), el('span', { class: 'name' }, card.name), el('span', { class: 'method' }, card.label ? `${card.label}: ${card.method}` : card.method)));
        }
      });
      world.append(box);
      Object.assign(world.style, { width: `${box.offsetWidth}px`, height: `${box.offsetHeight}px` });
    } },

    sequence: { name: 'Sequence', draw(world) {
      const { who, calls } = flow.sequence, head = 96, line = 46, height = head + calls.length * line + 30;
      const probe = el('div', { class: 'actor' }, ...who.map((id) => el('span', { class: 'name' }, flow.cards[id].name)));
      world.append(probe);
      const wide = Math.max(150, probe.offsetWidth + 14), step = wide + 18;
      probe.remove();
      const centre = (id) => who.indexOf(id) * step + wide / 2;
      const box = el('div', { class: 'sequence', style: `width: ${who.length * step - (step - wide)}px; height: ${height}px` });
      for (const id of who) {
        const card = flow.cards[id];
        box.append(el('div', { class: 'life', style: `left: ${centre(id)}px; top: 70px; height: ${height - 70}px` }),
          el('button', { class: 'actor', style: `${tone(card.type)}; left: ${centre(id) - wide / 2}px; width: ${wide}px`, onclick: () => showCard(id) }, el('span', { class: 'kind' }, dot(card), TYPES[card.type][0]), el('span', { class: 'name' }, card.name)));
      }
      calls.forEach(([from, to, text, kind = ''], index) => {
        const a = centre(from), b = centre(to);
        box.append(el('button', { class: `call ${kind} ${b > a ? 'ltr' : 'rtl'}`, style: `left: ${Math.min(a, b)}px; width: ${Math.abs(a - b)}px; top: ${head + index * line}px`, onclick: () => showCard(kind === 'back' ? from : to) }, text));
      });
      world.append(box);
      Object.assign(world.style, { width: `${box.offsetWidth}px`, height: `${height}px` });
    } },

    map: { name: 'Map', draw(world) {
      const { folders, columns, middle, links } = flow.map, lines = svg('svg', { width: 1, height: 1 });
      const nodes = new Map(columns.flat().map((name) => {
        const folder = folders[name], more = folder.more ?? [], open = view.blocks.has(name), count = folder.cards.filter((id) => change(flow.cards[id])).length + more.length;
        return [name, el('div', { class: 'node', 'data-id': name },
          el('button', { class: 'card block', style: tone(folder.type), 'aria-expanded': String(open), onclick: () => { open ? view.blocks.delete(name) : view.blocks.add(name); render(); } }, el('span', { class: 'kind' }, icon(folder.type), open ? 'Click to close' : 'Click to open'), el('span', { class: 'name' }, name), el('span', { class: 'method' }, `${count} changed ${count === 1 ? 'file' : 'files'}`)),
          open && el('div', { class: 'files' }, ...folder.cards.map((id) => el('button', { onclick: () => showCard(id) }, dot(flow.cards[id]), flow.cards[id].name)), ...more.map((file) => el('span', { class: 'file' }, el('span', { class: 'dot changed' }), file))))];
      }));
      world.append(lines, ...nodes.values());
      place(world, nodes, columns, middle, 92, 54);
      lightUp(world, nodes, links.map(([from, to, count]) => { const line = wire(nodes.get(from), nodes.get(to), { label: `${count} ${count === 1 ? 'link' : 'links'}`, between: [...nodes.values()] }); lines.append(line); return [line, from, to]; }));
    } },
  };

  const plainList = (world, intro, items) => {
    const box = el('div', { class: 'plainlist' }, el('p', {}, intro), ...items.map(([name, info]) => el('div', {}, el('span', { class: 'dot changed' }), el('span', {}, name), el('span', {}, info))));
    world.append(box);
    Object.assign(world.style, { width: '460px', height: `${box.offsetHeight}px` });
  };

  // ---------- moving and zooming ----------
  const stage = $('#stage'), world = $('#world'), eye = { x: 0, y: 0, scale: 1 };
  const look = () => { world.style.transform = `translate(${eye.x}px, ${eye.y}px) scale(${eye.scale})`; };
  const fit = () => {
    const width = world.offsetWidth, height = world.offsetHeight;
    eye.scale = Math.max(0.3, Math.min(1.25, (stage.clientWidth - 48) / width, (stage.clientHeight - 36) / height));
    eye.x = Math.max(16, (stage.clientWidth - width * eye.scale) / 2);
    eye.y = Math.max(14, (stage.clientHeight - height * eye.scale) / 2);
    look();
  };
  const zoom = (factor, x = stage.clientWidth / 2, y = stage.clientHeight / 2) => {
    const next = Math.min(2.5, Math.max(0.25, eye.scale * factor)), ratio = next / eye.scale;
    Object.assign(eye, { x: x - (x - eye.x) * ratio, y: y - (y - eye.y) * ratio, scale: next });
    look();
  };
  stage.addEventListener('wheel', (event) => { event.preventDefault(); const box = stage.getBoundingClientRect(); zoom(Math.exp(-event.deltaY * 0.0012), event.clientX - box.left, event.clientY - box.top); }, { passive: false });
  stage.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button, g.wire[role=button]')) return;
    stage.setPointerCapture(event.pointerId); stage.classList.add('drag');
    const from = { x: event.clientX - eye.x, y: event.clientY - eye.y };
    const move = (next) => { eye.x = next.clientX - from.x; eye.y = next.clientY - from.y; look(); };
    const stop = () => { stage.classList.remove('drag'); stage.removeEventListener('pointermove', move); };
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerup', stop, { once: true });
    stage.addEventListener('pointercancel', stop, { once: true });
  });
  $('#in').onclick = () => zoom(1.2); $('#out').onclick = () => zoom(1 / 1.2); $('#fit').onclick = fit;
  new ResizeObserver(fit).observe(stage);

  // ---------- everything around the drawing ----------
  const pick = (value) => { view.pick = value; view.style = value === 'files' || value === 'folders' ? 'map' : view.featureStyle; if (value === 'files') view.blocks = new Set(Object.keys(flow.map.folders)); if (value === 'folders') view.blocks.clear(); render(); };
  const entry = (label, value, count) => el('button', { 'aria-current': String(view.pick === value), onclick: () => pick(value) }, el('span', {}, label), count != null && el('span', { class: 'count' }, count));

  function render(refit = true) {
    const isFeature = view.pick === 'feature';
    $('#styles').replaceChildren(...Object.entries(styles).map(([key, style]) => {
      const blocked = !isFeature && key !== 'map';
      return el('button', { 'data-style': key, 'aria-pressed': String(view.style === key), disabled: blocked, title: blocked ? 'Pick one feature on the left to use this style' : null, onclick: () => { if (key === 'map') return isFeature && pick('folders'); view.style = view.featureStyle = key; render(); } }, style.name);
    }));
    $('#list').replaceChildren(
      entry('All changed files', 'files', flow.fileCount), entry('By folder', 'folders'), el('hr'),
      ...flow.features.flatMap(({ group, items }, first) => [el('h3', {}, group), ...items.map((name, index) => first + index === 0 ? entry(name, 'feature') : el('button', { onclick: () => toast('This design page draws only the first feature.') }, el('span', {}, name)))]),
      el('hr'), entry('Shared code', 'shared', flow.sharedCount ?? flow.shared.length), entry('Other changes', 'other', flow.otherCount ?? flow.other.length));
    const titles = { feature: [flow.title, flow.route], files: ['All changed files', `${flow.fileCount} files. ${flow.testCount} test files are not shown.`], folders: ['By folder', 'Click a block to see its files.'], shared: ['Shared code', 'Changed methods that more than three features use.'], other: ['Other changes', 'Changed code that no route reaches, and files that are not PHP.'] };
    [$('#title').textContent, $('#route').textContent] = titles[view.pick];
    const done = doneCount();
    $('.progress .text').textContent = `${done} of ${flow.fileCount} files reviewed`;
    $('.done').style.width = `${(done / flow.fileCount) * 100}%`;
    $('#copyNotes').hidden = !view.notes.length;
    $('#copyNotes').textContent = view.notes.length === 1 ? 'Copy 1 note' : `Copy ${view.notes.length} notes`;

    world.replaceChildren(); world.className = ''; world.removeAttribute('style');
    if (view.pick === 'shared') plainList(world, 'Checking one of these covers every feature that uses it.', flow.shared.map(([name, uses]) => [name, `${uses} features`]));
    else if (view.pick === 'other') plainList(world, 'These have no feature, so they are listed here and never lost.', flow.other.map((name) => [name, '']));
    else styles[view.style].draw(world);
    refit ? fit() : look();
  }

  $('#copyNotes').onclick = async () => {
    const text = view.notes.map(({ id, index, text: note }) => { const card = flow.cards[id], row = rows(card)[index]; return `${card.file}:${row.line ?? 'removed line'}\n> ${row.text.trim()}\n${note}`; }).join('\n\n');
    try { await navigator.clipboard.writeText(text); toast('Notes copied.'); } catch { toast('The browser did not allow copying.'); }
  };
  $('#theme').onclick = () => { const light = document.documentElement.dataset.theme !== 'light'; document.documentElement.dataset.theme = light ? 'light' : 'dark'; $('#theme').textContent = light ? 'Dark theme' : 'Light theme'; };
  const chooser = $('#example');
  chooser.append(...examples.map((example, index) => el('option', { value: index }, example.name)));
  chooser.onchange = () => { start(Number(chooser.value)); render(); };
  start(wanted);
  chooser.value = String(examples.indexOf(flow));
  render();
}
