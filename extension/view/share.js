// What leaves Clarimap: the drawing as a picture, or as Mermaid text. Nothing here talks to the network.
window.clarimapShare = (() => {
  const { change, TYPES } = window.clarimapDraw;

  // ---------- picture ----------
  const safe = (text) => String(text).replace(/[&<>"]/g, (sign) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[sign])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  const round = (number) => Math.round(number * 100) / 100;
  /** What the browser says about a color, "rgb(1, 2, 3)" or "color(srgb .1 .2 .3 / .5)", as [#rrggbb, opacity]. */
  const paintOf = (said) => {
    const parts = said.match(/-?[\d.]+(e-?\d+)?/g)?.map(Number) ?? [0, 0, 0, 0], rgb = parts.slice(0, 3).map((part) => Math.max(0, Math.min(255, Math.round(/^color/.test(said) ? part * 255 : part))));
    return [`#${rgb.map((part) => part.toString(16).padStart(2, '0')).join('')}`, said === 'none' || said === 'transparent' ? 0 : parts[3] ?? 1];
  };
  const tag = (name, props, inside = '') => `<${name}${Object.entries(props).map(([key, value]) => (value === undefined || value === null || value === false ? '' : ` ${key}="${safe(typeof value === 'number' ? round(value) : value)}"`)).join('')}${inside ? `>${inside}</${name}>` : '/>'}`;
  const colored = (what, said) => { const [color, opacity] = paintOf(said); return { [what]: opacity ? color : 'none', ...(opacity > 0 && opacity < 1 && { [`${what}-opacity`]: opacity }) }; };
  const SIDES = ['Top', 'Right', 'Bottom', 'Left'];

  /** The box of an element or of its ::before and ::after: its ground and its borders. */
  const boxOf = (style, { x, y, w, h }) => {
    const sides = SIDES.map((side) => ({ width: parseFloat(style[`border${side}Width`]) || 0, color: style[`border${side}Color`], line: style[`border${side}Style`] })).map((side) => (side.line === 'none' ? { ...side, width: 0 } : side));
    const seen = sides.filter((side) => side.width && paintOf(side.color)[1]), ground = paintOf(style.backgroundColor)[1], [top, right, bottom, left] = sides.map((side) => side.width);
    if (!seen.length && !ground) return '';
    const round = style.borderTopLeftRadius, rx = Math.min(w / 2, h / 2, round.endsWith('%') ? (parseFloat(round) / 100) * w : parseFloat(round) || 0);
    const dashes = (side) => (side.line === 'dashed' ? `${side.width * 3} ${side.width * 2.2}` : undefined);
    if (seen.length === 4 && sides.every((side) => side.width === top && side.color === sides[0].color)) return tag('rect', { x: x + top / 2, y: y + top / 2, width: w - top, height: h - top, rx: Math.max(0, rx - top / 2), ...colored('fill', style.backgroundColor), ...colored('stroke', sides[0].color), 'stroke-width': top, 'stroke-dasharray': dashes(sides[0]) });
    let out = ground ? tag('rect', { x, y, width: w, height: h, rx, ...colored('fill', style.backgroundColor) }) : '';
    const tip = w - left - right < 0.5 && h - top - bottom < 0.5; // a box of borders only is the head of an arrow
    for (const [index, side] of sides.entries()) {
      if (!seen.includes(side)) continue;
      const corners = { 0: [[x, y], [x + left, y + top], [x + w, y]], 1: [[x + w, y], [x + left, y + top], [x + w, y + h]], 2: [[x, y + h], [x + left, y + top], [x + w, y + h]], 3: [[x, y], [x + left, y + top], [x, y + h]] }[index];
      const [x1, y1, x2, y2] = [[x, y + top / 2, x + w, y + top / 2], [x + w - right / 2, y, x + w - right / 2, y + h], [x, y + h - bottom / 2, x + w, y + h - bottom / 2], [x + left / 2, y, x + left / 2, y + h]][index];
      out += tip && seen.length === 1 && w > side.width && h > side.width ? tag('polygon', { points: corners.map((corner) => corner.map((one) => Math.round(one * 100) / 100).join(' ')).join(' '), ...colored('fill', side.color) }) : tag('line', { x1, y1, x2, y2, ...colored('stroke', side.color), 'stroke-width': side.width, 'stroke-dasharray': dashes(side) });
    }
    return out;
  };

  /**
   * The drawing as an SVG that stands for itself: real shapes and real text, so that any program can open it.
   * @param about { title, info, ground, ink, soft, legend: [[color, text, isLine]] }
   */
  const picture = (world, about) => {
    const frame = world.getBoundingClientRect(), scale = frame.width / world.offsetWidth || 1, GAP = 28, font = getComputedStyle(world).fontFamily.replace(/"/g, "'");
    const at = (box) => ({ x: (box.left - frame.left) / scale, y: (box.top - frame.top) / scale, w: box.width / scale, h: box.height / scale });
    const pen = document.createElement('canvas').getContext('2d');

    const textOf = (node, style, parent) => {
      const range = document.createRange(), text = node.data, lines = [];
      const end = style.textOverflow === 'ellipsis' && parent.scrollWidth > parent.clientWidth ? parent.getBoundingClientRect().right : Infinity;
      for (let index = 0; index < text.length; index++) {
        const size = text.codePointAt(index) > 0xffff ? 2 : 1;
        range.setStart(node, index); range.setEnd(node, index + size);
        const box = [...range.getClientRects()].at(-1), sign = text.slice(index, index + size);
        index += size - 1;
        if (!box?.width) continue;
        const last = lines.at(-1);
        if (last && Math.abs(last.top - box.top) < box.height / 2) {
          if (last.cut) continue;
          if (box.right > end - 8 * scale) { last.cut = true; last.text += '…'; continue; }
          last.text += sign; if (sign.trim()) last.right = box.right;
        } else lines.push({ text: sign, left: box.left, right: box.right, top: box.top, height: box.height });
      }
      pen.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = pen.measureText('x');
      const struck = parent.closest('s, .call-gone .said') && paintOf(style.color)[0];
      return lines.filter((line) => line.text.trim()).map((line) => {
        const more = line.text.replace(/^Show (\d+) more/, '+$1 more'); // nobody can click in a picture
        if (more !== line.text) Object.assign(line, { text: more, cut: true });
        const { x, y, w, h } = at({ left: line.left, top: line.top, width: line.right - line.left, height: line.height }), base = y + (h * up) / (up + down);
        return tag('text', { x, y: base, 'font-size': parseFloat(style.fontSize), 'font-weight': style.fontWeight === '400' ? undefined : style.fontWeight, 'font-family': style.fontFamily === getComputedStyle(world).fontFamily ? undefined : style.fontFamily.replace(/"/g, "'"), ...colored('fill', style.color), ...(!line.cut && { textLength: w, lengthAdjust: 'spacingAndGlyphs' }) }, safe(line.text.trim()))
          + (struck ? tag('line', { x1: x, y1: base - parseFloat(style.fontSize) * 0.28, x2: x + w, y2: base - parseFloat(style.fontSize) * 0.28, stroke: struck, 'stroke-width': 1.2 }) : '');
      }).join('');
    };

    /** An icon or the arrows: the same shapes, with the colors they have on the screen. */
    const shapeOf = (node) => {
      const style = getComputedStyle(node);
      if (style.display === 'none' || node.classList.contains('hit')) return '';
      if (node.tagName === 'g') return tag('g', {}, [...node.children].map(shapeOf).join(''));
      const own = Object.fromEntries([...node.attributes].filter(({ name }) => /^(d|points|x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|width|height|text-anchor|transform|fill-rule|clip-rule)$/.test(name)).map(({ name, value }) => [name, value]));
      const stroke = colored('stroke', style.stroke), props = { ...own, ...colored('fill', style.fill), ...(stroke.stroke !== 'none' && { ...stroke, 'stroke-width': parseFloat(style.strokeWidth), 'stroke-linecap': style.strokeLinecap === 'butt' ? undefined : style.strokeLinecap, 'stroke-linejoin': style.strokeLinejoin === 'miter' ? undefined : style.strokeLinejoin, 'stroke-dasharray': style.strokeDasharray === 'none' ? undefined : style.strokeDasharray.replace(/px/g, ''), 'vector-effect': style.vectorEffect === 'none' ? undefined : style.vectorEffect }) };
      if (node.tagName === 'text') return tag('text', { ...props, 'font-size': parseFloat(style.fontSize), 'paint-order': 'stroke' }, safe(node.textContent));
      return tag(node.tagName, props);
    };
    const svgOf = (node) => {
      const { x, y, w, h } = at(node.getBoundingClientRect()), inside = [...node.children].map(shapeOf).join('');
      return node.getAttribute('viewBox') ? tag('svg', { x, y, width: w, height: h, viewBox: node.getAttribute('viewBox'), preserveAspectRatio: node.getAttribute('preserveAspectRatio') }, inside) : tag('g', { transform: `translate(${round(x)} ${round(y)})` }, inside);
    };

    const extra = (node, which) => { // what style.css draws with ::before and ::after
      const style = getComputedStyle(node, which);
      if (style.content === 'none' || style.content === 'normal' || style.position !== 'absolute') return '';
      const outer = at(node.getBoundingClientRect()), own = getComputedStyle(node), number = (name) => parseFloat(style[name]) || 0, inner = style.boxSizing === 'border-box';
      const w = number('width') + (inner ? 0 : number('borderLeftWidth') + number('borderRightWidth')), h = number('height') + (inner ? 0 : number('borderTopWidth') + number('borderBottomWidth'));
      return boxOf(style, { x: outer.x + parseFloat(own.borderLeftWidth) + number('left') + number('marginLeft'), y: outer.y + parseFloat(own.borderTopWidth) + number('top') + number('marginTop'), w, h });
    };
    const draw = (node) => {
      if (node.nodeType === 3) return node.data.trim() ? textOf(node, getComputedStyle(node.parentElement), node.parentElement) : '';
      if (node.nodeType !== 1) return '';
      if (node.tagName === 'svg') return svgOf(node);
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || node.matches('.tick, .fold[aria-expanded=true]')) return ''; // what you have reviewed is your own business, and there is nothing to fold in a picture
      return boxOf(style, at(node.getBoundingClientRect())) + extra(node, '::before') + [...node.childNodes].map(draw).join('') + extra(node, '::after');
    };

    // Marks of the moment do not belong in the picture: the current change, and what the mouse points at.
    const marks = [world, ...world.querySelectorAll('.here, .near')].flatMap((node) => ['here', 'near', 'focus'].filter((name) => node.classList.contains(name)).map((name) => [node, name]));
    for (const [node, name] of marks) node.classList.remove(name);
    let shapes;
    try { shapes = [...world.childNodes].sort((a, b) => (b.tagName === 'svg') - (a.tagName === 'svg')).map(draw).join(''); } finally { for (const [node, name] of marks) node.classList.add(name); }

    const write = (x, y, size, color, text, more) => tag('text', { x, y, 'font-size': size, fill: paintOf(color)[0], ...more }, safe(text));
    pen.font = `700 20px ${getComputedStyle(world).fontFamily}`;
    const head = about.info ? 74 : 52, wide = Math.max(world.offsetWidth, pen.measureText(about.title).width, about.info ? ((pen.font = `13px ${getComputedStyle(world).fontFamily}`), pen.measureText(about.info).width) : 0);
    let left = GAP;
    const foot = about.legend.map(([color, text, isLine]) => {
      const y = GAP + head + world.offsetHeight + 34, mark = isLine ? tag('line', { x1: left, y1: y - 4.5, x2: left + 18, y2: y - 4.5, stroke: paintOf(color)[0], 'stroke-width': 2.6 }) : tag('circle', { cx: left + 4, cy: y - 4.5, r: 4, fill: paintOf(color)[0] }), from = left + (isLine ? 25 : 14);
      left = from + pen.measureText(text).width + 18;
      return mark + write(from, y, 13, about.soft, text);
    }).join('');
    const width = Math.ceil(Math.max(wide + GAP * 2, left + GAP - 18)), height = Math.ceil(world.offsetHeight + GAP * 2 + head + (foot ? 26 : 0));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${safe(font)}" role="img" aria-label="${safe(about.title)}">`
      + tag('rect', { width, height, fill: paintOf(about.ground)[0] }) + write(GAP, GAP + 18, 20, about.ink, about.title, { 'font-weight': 700 }) + (about.info ? write(GAP, GAP + 41, 13, about.soft, about.info) : '')
      + tag('g', { transform: `translate(${round(Math.max(GAP, (width - world.offsetWidth) / 2))} ${GAP + head})` }, shapes) + foot + '</svg>';
    return { svg, width, height };
  };

  /** The same picture in dots, twice as fine as the screen. A very large one gets as many as the browser can draw. */
  const dots = async ({ svg, width, height }) => {
    const scale = Math.min(2, 16000 / width, 16000 / height, Math.sqrt(1.2e8 / (width * height))), image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();
    const sheet = Object.assign(document.createElement('canvas'), { width: Math.round(width * scale), height: Math.round(height * scale) });
    sheet.getContext('2d').drawImage(image, 0, 0, sheet.width, sheet.height);
    return sheet.toDataURL('image/png').split(',')[1] ?? '';
  };

  // ---------- Mermaid ----------
  /** Mermaid reads some signs as its own. It takes them as numbers instead. */
  const said = (text) => String(text).replace(/\s+/g, ' ').trim().replace(/[#"<>&;`|{}[\]()\\%~*_]/g, (sign) => (/[()*_]/.test(sign) && !/^\d+\./.test(text) ? sign : `#${sign.codePointAt(0)};`));
  const nameOf = (card) => (card.whole || card.isClass || card.type === 'script' || !card.method ? card.name : `${card.name}.${card.method}`);
  const labelOf = (card) => card.label ?? TYPES[card.type]?.[0] ?? '';
  const boxFor = (card, more = []) => {
    const found = change(card), lines = [labelOf(card), card.type === 'route' && !card.whole ? card.method : nameOf(card), card.whole && card.method, card.via && `through ${card.via}`, found && `${found.state} ${[found.added && `+${found.added}`, found.removed && `−${found.removed}`].filter(Boolean).join(' ')}`, ...more];
    return lines.filter(Boolean).map(said).join('<br>');
  };
  const COLORS = ['classDef new stroke:#2da44e,stroke-width:3px', 'classDef changed stroke:#bf8700,stroke-width:3px', 'classDef deleted stroke:#cf222e,stroke-width:3px', 'classDef stop stroke:#cf222e'];
  const used = (lines) => COLORS.filter((color) => lines.some((line) => line.endsWith(`:::${color.split(' ')[1]}`)));
  const state = (card) => { const found = change(card); return found ? `:::${found.state}` : ''; };

  const cardsText = ({ cards, columns, links }) => {
    const ids = new Map(columns.flat().filter((id) => cards[id]).map((id, index) => [id, `n${index}`]));
    const nodes = [...ids].map(([id, name]) => {
      const card = cards[id], rows = [...(card.folds ?? []), ...(card.deep ?? [])].filter((one) => change(cards[one])).map((one) => `${change(cards[one]).state}: ${nameOf(cards[one])}`);
      return `${name}["${boxFor(card, [...rows, ...(card.called ?? []).map((one) => `new call: ${nameOf(cards[one])}`), ...(card.lost ?? []).map((one) => `gone: ${nameOf(cards[one])}`)])}"]${state(card)}`;
    });
    const drawn = links.filter(({ from, to }) => ids.has(from) && ids.has(to)), fresh = drawn.flatMap((link, index) => (link.fresh ? [index] : []));
    const arrows = drawn.map(({ from, to, kind, label }) => `${ids.get(from)} ${['queues', 'triggers'].includes(kind) ? '-.->' : '-->'}${label ? `|"${said(label)}"|` : ''} ${ids.get(to)}`);
    return ['flowchart LR', ...nodes, ...arrows, ...(fresh.length ? [`linkStyle ${fresh.join(',')} stroke:#2da44e,stroke-width:3px`] : []), ...used(nodes)];
  };

  const chartText = ({ cards, chart }) => {
    const lines = [];
    let before = null; // [name, what stands on the arrow to the next step, a branch that joins there]
    chart.forEach((step, index) => {
      const name = `s${index}`, side = (text, word, end = '') => { lines.push(`${name}b["${text}"]${end}`, `${name} -->|"${said(word)}"| ${name}b`); };
      if (step.start) lines.push(`${name}(["${said(step.start)}"])`);
      else if (step.end !== undefined) lines.push(`${name}(["${said(step.end)}"])${step.bad ? ':::stop' : ''}`);
      else if (step.card) lines.push(`${name}["${boxFor(cards[step.card])}"]${state(cards[step.card])}`);
      else if (step.ask || step.loop) {
        lines.push(step.ask ? `${name}{"${said(step.ask)}"}` : `${name}[["${said(step.loop)}"]]`);
        const rows = (step.rows ?? []).map((row) => said(row.card ? `${labelOf(cards[row.card])}: ${nameOf(cards[row.card])}` : row.text ?? row.leave)), all = [...rows, step.more > 0 && `${step.more} more`, step.yes && said(step.yes)].filter(Boolean).join('<br>');
        if (all) side(all, step.ask ? 'yes' : step.word ?? 'each', step.yes && step.bad ? ':::stop' : '');
      } else lines.push(`${name}["${said(step.more ? `${step.more} more steps` : step.note ?? '')}"]`);
      if (before) lines.push(`${before[0]} -->${before[1] ? `|"${before[1]}"|` : ''} ${name}`, ...(before[2] ? [`${before[2]} --> ${name}`] : []));
      const goesOn = step.ask && !step.yes && lines.some((line) => line.startsWith(`${name}b[`));
      before = [name, step.ask ? 'no' : '', goesOn && `${name}b`];
    });
    return ['flowchart TD', ...lines, ...used(lines)];
  };

  const sequenceText = ({ cards, sequence: { who, calls } }) => {
    const ids = new Map(who.map((id, index) => [id, `p${index}`])), plain = (text) => String(text).replace(/\s+/g, ' ').replace(/[#;]/g, (sign) => `#${sign.codePointAt(0)};`);
    return ['sequenceDiagram', ...who.map((id) => `participant ${ids.get(id)} as ${plain(cards[id].type === 'route' ? cards[id].method : cards[id].name)}`), ...calls.map(([from, to, text, kind]) => `${ids.get(from)}${{ back: '-->>', queued: '-)' }[kind] ?? '->>'}${ids.get(to)}: ${plain(text)}`)];
  };

  /** @param style cards, flowchart or sequence: what stands on the screen */
  const mermaid = (flow, style) => {
    const [first, ...lines] = { cards: cardsText, flowchart: chartText, sequence: sequenceText }[style](flow);
    return ['---', `title: ${JSON.stringify([flow.title, flow.route].filter(Boolean).join(': '))}`, '---', first, ...lines.map((line) => `    ${line}`), ''].join('\n');
  };

  return { picture, dots, mermaid };
})();
