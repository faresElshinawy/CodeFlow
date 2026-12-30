// Drawing code that the extension and the design page share. It knows nothing about VS Code.
// All text goes in as text, never as HTML.
window.clarimapDraw = (() => {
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
    own: ['Class', '--own', 'M19 19h12v12h-12zM19 23.500h12'],
    contract: ['Interface', '--contract', 'M20 25a5 5 0 1 0 10 0a5 5 0 1 0-10 0'],
    gate: ['Middleware', '--gate', 'M25 18l6 2.500v4.500c0 3.800-2.600 6.200-6 7.500-3.400-1.300-6-3.700-6-7.500v-4.500z'],
    command: ['Command', '--plain', 'M19 21l4 4-4 4M25 30h6'],
    model: ['Model', '--model', 'M19 20.5c0-1.4 2.7-2.5 6-2.5s6 1.1 6 2.5-2.7 2.5-6 2.5-6-1.1-6-2.5v8c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-8'],
    observer: ['Observer', '--observer', 'M17 25c4.5-7 11.500-7 16 0-4.500 7-11.500 7-16 0zM23 25a2 2 0 1 0 4 0a2 2 0 1 0-4 0'],
    job: ['Job', '--job', 'M18 25a7 7 0 1 0 14 0a7 7 0 1 0-14 0M25 21v4.500l3 1.500'],
    script: ['Script', '--plain', 'M20 18h10v14h-10zM23 22h4M23 25h4M23 28h2'],
    helper: ['Helper', '--soft', 'M18 19h14M18 25h9M18 31h12'],
    response: ['Response', '--plain', 'M23 20l-5 4.500 5 4.500M18 24.500h9a4 4 0 0 1 4 4v1.500'],
  };
  const tone = (type) => `--type: var(${TYPES[type][1]})`;
  const icon = (type) => el('span', { class: 'icon', style: tone(type), 'aria-hidden': 'true' },
    svg('svg', { viewBox: '12 12 26 26' }, svg('path', { d: TYPES[type][2], fill: TYPES[type][3] ? `var(${TYPES[type][1]})` : 'none', stroke: `var(${TYPES[type][1]})`, 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })));
  const check = () => svg('svg', { viewBox: '0 0 12 12' }, svg('path', { d: 'M2.500 6.300l2.500 2.500 4.500-5.500', fill: 'none', stroke: '#fff', 'stroke-width': 1.8 }));

  // ---------- cards ----------
  const rows = (card) => {
    let line = card.line, old = card.oldLine ?? null;
    const next = () => (old === null ? null : old++);
    return card.code.split('\n').map((text) => {
      if (text[0] === '…') { const gone = Number(text.slice(1)); line += gone; if (old !== null) old += gone; return { sign: '…', line: null, old: null, text: '' }; }
      const sign = text[0] === '+' || text[0] === '-' ? text[0] : ' ';
      return { sign, line: sign === '-' ? null : line++, old: sign === '+' ? null : next(), text: text.slice(1) };
    });
  };
  /** How a card changed, or null. */
  const change = (card) => {
    if (card.state) return card;
    if (!card.code) return null;
    const all = rows(card), added = all.filter((row) => row.sign === '+').length, removed = all.filter((row) => row.sign === '-').length;
    if (!added && !removed) return null;
    return { added, removed, state: added === all.length ? 'new' : removed === all.length ? 'deleted' : 'changed' };
  };
  const stateDot = (state) => el('span', { class: `dot ${state}`, title: state });
  const dot = (card) => { const found = change(card); return found && stateDot(found.state); };
  const numbers = (added, removed) => [added > 0 && el('span', { class: 'plus' }, `+${added}`), removed > 0 && el('span', { class: 'minus' }, `−${removed}`)];

  /** Puts nodes in columns. The card named in `middle` sits on the centre line, the others go above and below it. */
  const place = (world, nodes, columns, middle, gapX, gapY) => {
    const spots = new Map();
    let x = 0, top = 0, bottom = 0;
    columns.forEach((ids, column) => {
      const boxes = ids.map((id) => nodes.get(id)), centre = ids.indexOf(middle[column]);
      const width = Math.max(...boxes.map((box) => box.offsetWidth)) + 1; // offsetWidth is rounded
      const start = -($('.card', boxes[centre]) ?? boxes[centre]).offsetHeight / 2;
      const put = (index, y) => { spots.set(ids[index], { x, y, width }); top = Math.min(top, y); bottom = Math.max(bottom, y + boxes[index].offsetHeight); };
      put(centre, start);
      for (let index = centre - 1, y = start; index >= 0; index--) { y -= boxes[index].offsetHeight + gapY; put(index, y); }
      for (let index = centre + 1, y = start + boxes[centre].offsetHeight + gapY; index < ids.length; y += boxes[index].offsetHeight + gapY, index++) put(index, y);
      x += width + gapX;
    });
    for (const [id, spot] of spots) {
      Object.assign(nodes.get(id).style, { left: `${spot.x}px`, top: `${spot.y - top}px` });
      const card = $('.card', nodes.get(id));
      if (card) card.style.width = `${spot.width}px`; else nodes.get(id).style.width = `${spot.width}px`;
    }
    Object.assign(world.style, { width: `${x - gapX}px`, height: `${bottom - top}px` });
  };

  const wire = (from, to, { dashed, fresh, label, onclick, title, between = [], bends = [] }) => {
    const a = { x: from.offsetLeft, y: from.offsetTop, w: $('.card', from).offsetWidth, h: $('.card', from).offsetHeight, all: from.offsetHeight };
    const b = { x: to.offsetLeft, y: to.offsetTop, w: $('.card', to).offsetWidth, h: $('.card', to).offsetHeight };
    let d, head, text;
    if (bends.length || b.x < a.x - 5) { // through the bends that the layout left free, forwards or backwards
      const ahead = b.x > a.x, side = ahead ? 1 : -1, points = bends.map((bend) => ({ in: ahead ? bend.offsetLeft : bend.offsetLeft + bend.offsetWidth, out: ahead ? bend.offsetLeft + bend.offsetWidth : bend.offsetLeft, y: bend.offsetTop + bend.offsetHeight / 2 }));
      const curve = (x1, y1, x2, y2) => { const pull = side * Math.max(24, Math.abs(x2 - x1) * 0.5); return `C${x1 + pull} ${y1} ${x2 - pull} ${y2} ${x2} ${y2}`; };
      let x = ahead ? a.x + a.w : a.x, y = a.y + a.h / 2;
      const end = ahead ? b.x : b.x + b.w, endY = b.y + b.h / 2;
      d = `M${x} ${y}`; text = [(x + end) / 2, (y + endY) / 2 - 8, 'middle'];
      for (const point of points) { d += curve(x, y, point.in, point.y) + `H${point.out}`; [x, y] = [point.out, point.y]; }
      if (points.length) { const middle = points[points.length >> 1]; text = [(middle.in + middle.out) / 2, middle.y - 7, 'middle']; }
      d += curve(x, y, end - side * 9, endY); head = `M${end - side * 10} ${endY - 6}v12L${end} ${endY}z`;
    } else if (Math.abs(a.x - b.x) < 5 && between.some((node) => Math.abs(node.offsetLeft - a.x) < 5 && node.offsetTop > Math.min(a.y, b.y) && node.offsetTop < Math.max(a.y, b.y))) {
      const x = Math.max(a.x + a.w, b.x + b.w), y1 = a.y + a.h / 2, y2 = b.y + b.h / 2, out = x + 26; // around the cards between them
      d = `M${a.x + a.w} ${y1}C${out} ${y1} ${out} ${y1} ${out} ${y1 + Math.sign(y2 - y1) * 26}V${y2 - Math.sign(y2 - y1) * 26}C${out} ${y2} ${out} ${y2} ${b.x + b.w + 9} ${y2}`;
      head = `M${b.x + b.w + 10} ${y2 - 6}v12L${b.x + b.w} ${y2}z`; text = [out + 6, (y1 + y2) / 2, 'start'];
    } else if (Math.abs(a.x - b.x) < 5) {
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
    const open = onclick && { onclick, tabindex: 0, role: 'button', 'aria-label': title, onkeydown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onclick(); } } };
    return svg('g', { class: `wire ${fresh ? 'fresh' : ''}`, ...open }, svg('path', { class: `link ${dashed ? 'dashed' : ''}`, d }), svg('path', { class: 'head', d: head }),
      label && svg('text', { x: text[0], y: text[1], 'text-anchor': text[2] }, label), onclick && svg('path', { class: 'hit', d }));
  };

  /** Pointing at a node lights up its lines and neighbours. `ends` lists [line, from, to]. */
  const lightUp = (world, nodes, ends) => {
    for (const [id, node] of nodes) {
      const light = () => {
        world.classList.add('focus'); node.classList.add('near');
        for (const [line, from, to] of ends) if (from === id || to === id) { line.classList.add('near'); nodes.get(from === id ? to : from).classList.add('near'); }
      };
      const dark = () => { world.classList.remove('focus'); for (const near of world.querySelectorAll('.near')) near.classList.remove('near'); };
      node.addEventListener('mouseenter', light); node.addEventListener('mouseleave', dark);
      node.addEventListener('focusin', (event) => { if (event.target.matches(':focus-visible')) { dark(); light(); } }); node.addEventListener('focusout', dark);
    }
  };

  /** One step as a single line: under a card, or in a branch of the flowchart. */
  const rowOf = (flow, id, on, call) => {
    const card = flow.cards[id], found = change(card), badge = found && on.badge?.(id), name = card.whole || card.type === 'script' ? card.name : `${card.name}.${card.method}`;
    if (call) return el('button', { [call === 'gone' ? 'data-gone' : 'data-row']: id, 'data-vscode-context': on.context?.(card, id), class: `call-${call}`, style: tone(card.type), 'aria-label': `${name}, ${call === 'gone' ? 'not called any more' : 'new call'}`, onclick: () => on.card(id) }, el('span', { class: 'kindbar' }), el('span', { class: 'said' }, name), el('span', { class: 'end' }, call === 'gone' ? 'gone' : 'new call'));
    return el('button', { 'data-row': id, 'data-vscode-context': on.context?.(card, id), class: found ? `is-${found.state}` : null, style: tone(card.type), 'aria-label': [name, found && `${found.state}, ${found.added} lines added, ${found.removed} removed`, badge && (badge.getAttribute('aria-label') ?? badge.title)].filter(Boolean).join(', '), onclick: () => on.card(id) },
      el('span', { class: 'kindbar' }), found && stateDot(found.state), name, found && el('span', { class: 'end' }, ...numbers(found.added, found.removed), badge));
  };

  /**
   * Draws a flow as cards.
   * @param on { open: Set of opened folds, card(id), link(link), fold(name), badge(id) } - `badge` may add to the state line
   */
  const MOST_CHANGES = 4;
  const moreButton = (on, name, text, fold) => el('button', { class: 'fold more', 'data-more': name, onclick: () => on.more?.(name, fold) }, text);
  const drawCards = (world, flow, on) => {
    const row = (id) => rowOf(flow, id, on);
    const fold = (name, ids, closed, opened, more = 0, all = name) => {
      if (!ids.length) return [];
      const open = on.open.has(name), touched = ids.some((id) => change(flow.cards[id]));
      return [
        el('button', { class: 'fold', 'data-fold': name, 'aria-expanded': String(open), onclick: () => on.fold(name) }, touched && !open && stateDot('changed'), open ? opened : closed),
        open && el('div', { class: 'folded' }, ...ids.map(row), more > 0 && moreButton(on, all, `Show ${more} more`, name)),
      ];
    };
    /** Calls that the change added or removed, one per row. More than a few are folded. */
    const calls = (name, ids, call, one, many = `${one}s`) => {
      const rest = ids.slice(MOST_CHANGES), open = on.open.has(name), shown = open ? ids : ids.slice(0, MOST_CHANGES);
      return [ids.length > 0 && el('div', { class: 'folded touched' }, ...shown.map((id) => rowOf(flow, id, on, call))),
        rest.length > 0 && el('button', { class: 'fold', 'data-fold': name, 'aria-expanded': String(open), onclick: () => on.fold(name) }, open ? `Show fewer ${many}` : `+${rest.length} more ${rest.length === 1 ? one : many}`)];
    };
    /** Changed steps always stand open: they are what one is looking for. Only the others are folded. */
    const steps = (id, card) => {
      const lost = card.lost ?? [], called = card.called ?? [];
      const folds = card.folds ?? [], touched = [...folds.filter((one) => change(flow.cards[one])), ...(card.deep ?? [])], same = folds.filter((one) => !change(flow.cards[one]));
      const count = same.length + (card.more ?? 0), name = count === 1 ? card.foldName : card.foldPlural ?? `${card.foldName}s`, rest = touched.slice(MOST_CHANGES);
      return [
        touched.length > 0 && el('div', { class: 'folded touched' }, ...touched.slice(0, MOST_CHANGES).map(row)),
        ...calls(`${id} called`, called, 'new', 'new call'), ...calls(`${id} lost`, lost, 'gone', 'call that is gone', 'calls that are gone'),
        ...fold(`${id} changes`, rest, `+${rest.length} more ${rest.length === 1 ? 'change' : 'changes'}`, 'Hide more changes'),
        ...fold(id, same, `+${count} unchanged ${name}`, `Hide unchanged ${name}`, card.more),
      ];
    };
    const node = (id) => {
      const card = flow.cards[id], found = change(card);
      const badge = found && on.badge?.(id);
      const spoken = [card.label ?? TYPES[card.type][0], card.name, card.method, card.via && `through ${card.via}`, card.missing && `${card.missing} not found`, found && `${found.state}, ${found.added} lines added, ${found.removed} removed`, badge && (badge.getAttribute('aria-label') ?? badge.title)].filter(Boolean).join(', ');
      return el('div', { class: 'node', 'data-id': id },
        el('button', { class: `card ${found ? `is-${found.state}` : ''}`, 'aria-label': spoken, 'data-vscode-context': on.context?.(card, id), style: tone(card.type), onclick: () => on.card(id) },
          el('span', { class: 'kind' }, icon(card.type), card.label ?? TYPES[card.type][0]),
          el('span', { class: 'name' }, card.name), el('span', { class: 'method' }, card.method),
          card.via && el('span', { class: 'via' }, `through ${card.via}`),
          card.missing && el('span', { class: 'state missing' }, `${card.missing} not found`),
          found && el('span', { class: 'state' }, stateDot(found.state), found.state, ...numbers(found.added, found.removed), badge)),
        ...steps(id, card),
        ...(card.groups ?? []).flatMap((group) => fold(`${id} ${group.name}`, group.ids, group.closed, group.opened, group.more)));
    };
    const nodes = new Map(flow.columns.flat().map((id) => [id, flow.cards[id] ? node(id) : el('div', { class: 'node bend' })])), lines = svg('svg', { width: 1, height: 1 });
    world.append(...nodes.values(), lines); // the arrows come after the cards for the keyboard, and lie under them
    place(world, nodes, flow.columns, flow.middle, flow.labels || flow.links.some((link) => link.label) ? 96 : 58, flow.labels || flow.close ? 24 : 44);
    const cards = new Map([...nodes].filter(([id]) => flow.cards[id]));
    lightUp(world, cards, flow.links.map((link) => {
      const line = wire(nodes.get(link.from), nodes.get(link.to), { dashed: ['queues', 'triggers'].includes(link.kind), fresh: link.fresh, onclick: () => on.link(link), title: `${flow.cards[link.from].name} ${link.kind} ${flow.cards[link.to].name}${link.fresh ? ', new call' : ''}`, between: link.bends ? [] : [...cards.values()], bends: link.bends?.map((id) => nodes.get(id)), label: link.label });
      lines.append(line);
      return [line, link.from, link.to];
    }));
    // An arrow around the top or the bottom card needs room too.
    const { y, height } = lines.getBBox(), over = Math.max(0, Math.ceil(-y));
    for (const node of over ? [...nodes.values(), lines] : []) node.style.top = `${(parseFloat(node.style.top) || 0) + over}px`;
    world.style.height = `${Math.max(world.offsetHeight + over, Math.ceil(y + height) + over)}px`;
  };

  // ---------- flowchart ----------
  /** Steps from top to bottom. What happens only sometimes stands on the right, behind "yes" or "each". */
  const drawChart = (world, flow, on) => {
    const box = el('div', { class: 'chart' });
    flow.chart.forEach((step, index) => {
      const place = (column) => `grid-column: ${column}; grid-row: ${index * 2 + 1}`, before = flow.chart[index - 1], open = step.card && { onclick: () => on.card(step.card) };
      if (index) box.append(el('div', { class: 'down', style: `grid-row: ${index * 2}` }, before.ask && el('b', {}, before.yes ? 'no' : '')));
      if (step.ask || step.loop) {
        const shape = step.ask ? '6,1 94,1 99.500,50 94,99 6,99 0.500,50' : '1,1 99,1 99,99 1,99', head = el(open ? 'button' : 'div', { class: `ask ${step.loop ? 'loop' : ''}`, 'data-row': step.card, style: place(1), ...open }, svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, svg('polygon', { points: shape })), el('span', {}, step.ask ?? step.loop));
        const rows = (step.rows ?? []).map((one) => el('div', { class: 'branchrow', style: one.deep ? `padding-left: ${one.deep * 14}px` : null }, one.card ? rowOf(flow, one.card, on) : el('span', { class: `said ${one.bad ? 'bad' : ''}` }, one.text ?? one.leave)));
        box.append(head, el('div', { class: 'right', style: place(2) }, el('b', {}, step.loop ? step.word ?? 'each' : 'yes')),
          el('div', { class: 'branch', style: place(3) }, rows.length > 0 && el('div', { class: 'folded' }, ...rows, step.more > 0 && moreButton(on, step.name, `Show ${step.more} more`)), step.yes ? el('div', { class: `leave ${step.bad ? 'bad' : ''}` }, step.yes) : step.ask && el('span', { class: 'said' }, 'then it goes on below')));
      } else if (step.more) box.append(el('div', { style: `${place(1)}; text-align: center` }, moreButton(on, step.name, `Show ${step.more} more steps`)));
      else if (step.card && !step.end) {
        const card = flow.cards[step.card], found = change(card);
        box.append(el('button', { class: `step ${found ? `is-${found.state}` : ''}`, 'data-row': step.card, 'data-vscode-context': on.context?.(card, step.card), ...open, style: `${tone(card.type)}; ${place(1)}` },
          el('span', { class: 'kind' }, card.label ?? TYPES[card.type][0]), el('span', { class: 'name' }, card.name), el('span', { class: 'method' }, card.method), found && el('span', { class: 'state' }, stateDot(found.state), found.state, ...numbers(found.added, found.removed))));
      } else box.append(el(open ? 'button' : 'div', { class: `step edge ${step.bad ? 'bad' : ''} ${step.note ? 'note' : ''}`, 'data-row': step.card, ...open, style: place(1) }, step.start ?? step.end ?? step.note));
    });
    world.append(box);
    Object.assign(world.style, { width: `${box.offsetWidth}px`, height: `${box.offsetHeight}px` });
  };

  // ---------- sequence ----------
  /** One column for each class, and the calls between them from top to bottom. */
  const drawSequence = (world, flow, on) => {
    const { who, calls, left } = flow.sequence, head = 104, line = 46, height = head + calls.length * line + 30;
    const probe = el('div', { class: 'actor' }, ...who.map((id) => el('span', { class: 'name' }, flow.cards[id].name)), ...calls.map(([, , text]) => el('span', { class: 'said' }, text)));
    for (const span of probe.children) span.style.cssText = 'display: block; width: max-content';
    world.append(probe);
    const wide = Math.max(150, Math.min(300, probe.offsetWidth + 14)), step = wide + 18;
    probe.remove();
    const centre = (id) => who.indexOf(id) * step + wide / 2;
    const box = el('div', { class: 'sequence', style: `width: ${who.length * step - 18}px; height: ${height + (left ? 24 : 0)}px` });
    for (const id of who) {
      const card = flow.cards[id];
      box.append(el('div', { class: 'life', style: `left: ${centre(id)}px; top: 66px; height: ${height - 66}px` }),
        el('button', { class: 'actor', style: `${tone(card.type)}; left: ${centre(id) - wide / 2}px; width: ${wide}px`, 'data-vscode-context': on.context?.(card, id), onclick: () => on.card(id) }, el('span', { class: 'kind' }, /^(own|contract|gate)$/.test(card.type) || /^(Enum|Mail|Notification)/.test(card.label) ? card.label.split(/ · |, /)[0] : TYPES[card.type][0]), el('span', { class: 'name', title: card.name }, card.name)));
    }
    calls.forEach(([from, to, text, kind = '', open], index) => {
      const a = centre(from), b = centre(to), target = open ?? (kind === 'back' ? from : to), found = kind !== 'back' && change(flow.cards[target]);
      box.append(el('button', { class: `call ${kind} ${b > a ? 'ltr' : 'rtl'}`, 'data-row': target, 'aria-label': `${flow.cards[from].name} ${kind === 'back' ? 'answers' : 'calls'} ${flow.cards[to].name}: ${text}${found ? `, ${found.state}` : ''}`, style: `left: ${Math.min(a, b)}px; width: ${Math.abs(a - b)}px; top: ${head + index * line}px`, onclick: () => on.card(target) }, el('span', {}, found && stateDot(found.state), text)));
    });
    if (left) { const button = moreButton(on, 'columns', `Show ${left} more ${left === 1 ? 'call' : 'calls'} to other classes`); button.style.cssText = `position: absolute; left: 0; top: ${height}px`; box.append(button); }
    world.append(box);
    Object.assign(world.style, { width: `${box.offsetWidth}px`, height: `${box.offsetHeight}px` });
  };

  // ---------- moving and zooming ----------
  /** @param resized is called after everything was fitted into a new size */
  const viewport = (stage, world, resized) => {
    const eye = { x: 0, y: 0, scale: 1 };
    let tall = false; // too high to be read as a whole: then the wheel moves it up and down
    const look = () => { world.style.transform = `translate(${eye.x}px, ${eye.y}px) scale(${eye.scale})`; };
    const fit = () => {
      const width = world.offsetWidth, height = world.offsetHeight;
      eye.scale = Math.max(0.3, Math.min(1.25, (stage.clientWidth - 48) / width, (stage.clientHeight - 36) / height));
      eye.x = Math.max(16, (stage.clientWidth - width * eye.scale) / 2);
      eye.y = Math.max(14, (stage.clientHeight - height * eye.scale) / 2);
      tall = eye.scale < 0.75 && height / width > stage.clientHeight / stage.clientWidth;
      if (tall) { eye.scale = Math.min(1, Math.max(0.3, (stage.clientWidth - 48) / width)); // never cut off at the side
        eye.x = Math.max(16, (stage.clientWidth - width * eye.scale) / 2); eye.y = 14; }
      look();
    };
    const zoom = (factor, x = stage.clientWidth / 2, y = stage.clientHeight / 2) => {
      const next = Math.min(2.5, Math.max(0.25, eye.scale * factor)), ratio = next / eye.scale;
      Object.assign(eye, { x: x - (x - eye.x) * ratio, y: y - (y - eye.y) * ratio, scale: next });
      look();
    };
    /** Brings a node into sight, large enough to read. What can be seen well already does not move. */
    const show = (node) => {
      const at = () => { const box = node.getBoundingClientRect(), frame = stage.getBoundingClientRect(); return { x: box.left - frame.left, y: box.top - frame.top, w: box.width, h: box.height }; };
      let box = at();
      if (eye.scale < 0.6) { zoom(0.85 / eye.scale, box.x + box.w / 2, box.y + box.h / 2); box = at(); }
      const into = (from, size, room) => (from >= 24 && from + size <= room - 24 ? 0 : Math.max(24, (room - size) / 2) - from);
      eye.x += into(box.x, box.w, stage.clientWidth); eye.y += into(box.y, box.h, stage.clientHeight);
      look();
    };
    stage.addEventListener('wheel', (event) => { event.preventDefault(); if (tall && !event.ctrlKey) { eye.y -= event.deltaY; eye.x -= event.deltaX; look(); return; } const box = stage.getBoundingClientRect(); zoom(Math.exp(-event.deltaY * 0.0012), event.clientX - box.left, event.clientY - box.top); }, { passive: false });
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
    const KEYS = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] };
    stage.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (KEYS[event.key]) { eye.x += KEYS[event.key][0]; eye.y += KEYS[event.key][1]; look(); }
      else if (event.key === '+' || event.key === '=') zoom(1.2); else if (event.key === '-') zoom(1 / 1.2); else if (event.key === '0') fit();
      else return;
      event.preventDefault();
    });
    // What gets the focus by keyboard comes into sight.
    stage.addEventListener('focusin', (event) => {
      stage.scrollTop = stage.scrollLeft = 0; // the browser scrolls by itself, and that would move everything twice
      if (event.target === stage || !event.target.matches(':focus-visible')) return;
      const box = event.target.getBoundingClientRect(), frame = stage.getBoundingClientRect(), into = (from, to, low, high) => (from < low + 12 ? low + 12 - from : to > high - 12 ? Math.max(high - 12 - to, low + 12 - from) : 0);
      eye.x += into(box.left, box.right, frame.left, frame.right); eye.y += into(box.top, box.bottom, frame.top, frame.bottom); look();
    });
    new ResizeObserver(() => { fit(); resized?.(); }).observe(stage);
    return { fit, look, zoom, show };
  };

  /** Colours for PHP code, line by line. Other files stay plain. Gives a list of texts and coloured pieces. */
  const WORDS = 'abstract|and|array|as|bool|break|callable|case|catch|class|clone|const|continue|declare|default|do|echo|else|elseif|empty|enum|extends|false|final|finally|float|fn|for|foreach|function|global|if|implements|instanceof|int|interface|isset|iterable|match|mixed|namespace|never|new|null|object|or|parent|private|protected|public|readonly|require|require_once|return|self|static|string|switch|throw|trait|true|try|unset|use|void|while|yield';
  const PIECES = new RegExp([
    '(?<comment>/\\*.*?(?:\\*/|$)|//.*|#(?!\\[).*)', '(?<string>\'(?:\\\\.|[^\'\\\\])*\'?|"(?:\\\\.|[^"\\\\])*"?)', '(?<variable>\\$\\w+)',
    '(?<number>\\b\\d[\\d_.]*\\b)', `(?<word>(?<![\\w>$\\\\:-])(?:${WORDS})\\b(?!\\s*:(?!:)))`, '(?<call>\\b[a-z_]\\w*(?=\\())', '(?<type>\\b[A-Z]\\w*)',
  ].join('|'), 'g');
  const painter = (path) => {
    let inside = false; // a comment that goes on
    return (text) => {
      if (!/\.php$/.test(path)) return [text];
      const parts = [];
      let at = 0;
      const put = (kind, piece) => parts.push(el('span', { class: `t-${kind}` }, piece));
      if (inside || /^\s*\*/.test(text)) {
        const end = text.indexOf('*/');
        inside = inside && end < 0;
        if (end < 0) return [el('span', { class: 't-comment' }, text)];
        at = end + 2; put('comment', text.slice(0, at));
      }
      PIECES.lastIndex = at;
      for (let found; (found = PIECES.exec(text));) {
        if (found.index > at) parts.push(text.slice(at, found.index));
        const [kind] = Object.entries(found.groups).find(([, piece]) => piece !== undefined);
        put(kind, found[0]);
        at = PIECES.lastIndex;
        if (kind === 'comment' && found[0].startsWith('/*') && !found[0].endsWith('*/')) inside = true;
      }
      if (at < text.length) parts.push(text.slice(at));
      return parts;
    };
  };

  /** The ids of everything that changed in a flow, in reading order. */
  const changesOf = (flow) => [...new Set(flow.columns.flat().flatMap((id) => { const card = flow.cards[id]; return card ? [id, ...(card.folds ?? []), ...(card.deep ?? [])] : []; }))].filter((id) => change(flow.cards[id]));

  return { drawChart, drawSequence, painter, changesOf, $, el, svg, TYPES, tone, icon, check, rows, change, stateDot, dot, numbers, place, wire, lightUp, drawCards, viewport };
})();
