// Drawing code that the extension and the design page share. It knows nothing about VS Code.
// All text goes in as text, never as HTML.
window.codeFlowDraw = (() => {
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

  const wire = (from, to, { dashed, label, onclick, title, between = [], bends = [] }) => {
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

  /**
   * Draws a flow as cards.
   * @param on { open: Set of opened folds, card(id), link(link), fold(name), badge(id) } - `badge` may add to the state line
   */
  const drawCards = (world, flow, on) => {
    const fold = (name, ids, closed, opened) => {
      const open = on.open.has(name), touched = ids.map((id) => change(flow.cards[id])).filter(Boolean);
      return [
        el('button', { class: 'fold', 'data-fold': name, 'aria-expanded': String(open), onclick: () => on.fold(name) }, touched.length > 0 && !open && stateDot('changed'), open ? opened : closed),
        open && el('div', { class: 'folded' }, ...ids.map((id) => el('button', { 'data-row': id, style: tone(flow.cards[id].type), onclick: () => on.card(id) }, el('span', { class: 'kindbar' }), dot(flow.cards[id]), flow.cards[id].whole ? flow.cards[id].name : `${flow.cards[id].name}.${flow.cards[id].method}`))),
      ];
    };
    const node = (id) => {
      const card = flow.cards[id], found = change(card), count = card.foldCount ?? card.folds?.length;
      const name = count === 1 ? card.foldName : card.foldPlural ?? `${card.foldName}s`;
      return el('div', { class: 'node', 'data-id': id },
        el('button', { class: 'card', style: tone(card.type), onclick: () => on.card(id) },
          el('span', { class: 'kind' }, icon(card.type), card.label ?? TYPES[card.type][0]),
          el('span', { class: 'name' }, card.name), el('span', { class: 'method' }, card.method),
          card.via && el('span', { class: 'via' }, `through ${card.via}`),
          card.missing && el('span', { class: 'state missing' }, `${card.missing} not found`),
          found && el('span', { class: 'state' }, stateDot(found.state), found.state, ...numbers(found.added, found.removed), on.badge?.(id))),
        ...(card.folds ? fold(id, card.folds, `+${count} ${name}`, `Hide ${name}`) : []),
        ...(card.deep ? fold(`${id} deep`, card.deep, `+${card.deep.length} deeper ${card.deep.length === 1 ? 'change' : 'changes'}`, 'Hide deeper changes') : []),
        ...(card.groups ?? []).flatMap((group) => fold(`${id} ${group.name}`, group.ids, group.closed, group.opened)));
    };
    const nodes = new Map(flow.columns.flat().map((id) => [id, flow.cards[id] ? node(id) : el('div', { class: 'node bend' })])), lines = svg('svg', { width: 1, height: 1 });
    world.append(lines, ...nodes.values());
    place(world, nodes, flow.columns, flow.middle, flow.labels ? 96 : 58, flow.labels || flow.close ? 24 : 44);
    const cards = new Map([...nodes].filter(([id]) => flow.cards[id]));
    lightUp(world, cards, flow.links.map((link) => {
      const line = wire(nodes.get(link.from), nodes.get(link.to), { dashed: ['queues', 'triggers'].includes(link.kind), onclick: () => on.link(link), title: `${flow.cards[link.from].name} ${link.kind} ${flow.cards[link.to].name}`, between: link.bends ? [] : [...cards.values()], bends: link.bends?.map((id) => nodes.get(id)), label: link.label });
      lines.append(line);
      return [line, link.from, link.to];
    }));
  };

  // ---------- moving and zooming ----------
  const viewport = (stage, world) => {
    const eye = { x: 0, y: 0, scale: 1 };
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
    new ResizeObserver(fit).observe(stage);
    return { fit, look, zoom };
  };

  return { $, el, svg, TYPES, tone, icon, check, rows, change, stateDot, dot, numbers, place, wire, lightUp, drawCards, viewport };
})();
