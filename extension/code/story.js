// The same flow as a story: what happens one after the other. Gives what the flowchart and the sequence diagram draw.
//   chart: [{ start }, { card }, { loop, rows }, { ask, yes, bad, rows }, { end }]   `rows` are the steps on the "yes" side
//   sequence: { who: [card ids], calls: [[from, to, text, kind, card id]] }

const { callName, SCRIPT } = require('./linker');

const LONGEST = 34, MOST_ROWS = 7, MOST_ACTORS = 8, MOST_CALLS = 34;
const LONG_TEXT = 90;
const { MAIN } = require('./flow');
const cut = (text) => (text.length > LONG_TEXT ? `${text.slice(0, LONG_TEXT)}…` : text);
const classOf = (key) => key.slice(0, key.lastIndexOf('::'));

class Story {
  /** @param flow what FlowBuilder.build() made. Cards that are missing are added to it. */
  constructor(builder, flow) { Object.assign(this, { builder, flow, linker: builder.linker, cards: flow.cards }); }

  /** The card id for a step, or null if the step says nothing new: a helper, or a small method of the same class. */
  cardOf(step, from) {
    const { linker, builder } = this;
    if (step.kind === 'saves') {
      const id = `saved ${step.model}`;
      this.cards[id] ??= builder.saved({ ...step, from });
      return id;
    }
    const made = step.kind === 'makes' ? step.made : step.kind === 'creates' ? linker.method(step.to).class.name : null;
    if (made && linker.isChoice(made)) { const id = `class ${made.toLowerCase()}`; this.cards[id] ??= builder.classCard(made); return id; } // one of several that the project can choose from
    if (!step.to || (step.kind === 'creates' && !builder.changed.has(step.to))) return null;
    const changed = builder.changed.has(step.to), type = builder.type(linker.method(step.to).class);
    if (!changed && type === 'helper' && !from.startsWith('functions in ')) return null;
    if (!changed && classOf(step.to) === classOf(from) && !builder.stepsOf(step.to).some((one) => one.kind === 'saves' || one.kind === 'queues' || (one.to && MAIN.has(builder.type(linker.method(one.to).class))))) return null;
    this.cards[step.to] ??= builder.card(step.to, step.kind === 'queues' ? { label: step.after ? 'Job, queued after commit' : 'Job' } : step.kind === 'triggers' ? { label: `Listener of ${step.event.split('\\').at(-1)}` } : {});
    return step.to;
  }

  // ---------- flowchart ----------
  /** What a method does, as items: { card, key } { ask, yes, bad, rows } { loop, rows } { leave, bad }. */
  items(key) {
    const steps = this.linker.steps(key).map((step) => ({ step, used: false }));
    const take = (first, last) => {
      const found = [];
      for (const one of steps) if (!one.used && one.step.place >= first && one.step.place <= last) {
        one.used = true;
        const card = this.cardOf(one.step, key);
        if (card && found.at(-1)?.card !== card) found.push({ card, to: one.step.to, kind: one.step.kind, place: one.step.place });
      }
      return this.choices(found, key);
    };
    const read = (outline) => outline.flatMap(([kind, ...rest]) => {
      if (kind === 'do') return take(...rest);
      const [text, first, last, inside, otherwise] = rest;
      if (kind === 'stop') return [...take(first, last), { leave: `stops with ${cut(text) || 'an error'}`, bad: true }];
      if (kind === 'return' || kind === 'throw') return [...take(first, last).filter((item) => kind === 'return' || item.kind !== 'creates'), { leave: `${kind}s ${kind === 'throw' ? cut(text.replace(/^new /, '')) : cut(text)}`.trim(), bad: kind === 'throw' || /error|fail|invalid|refus|denied/i.test(text) }];
      if (kind === 'loop') { const rows = read(inside); return [...take(first, last), ...(rows.length ? [{ loop: `for each of ${cut(text)}`, rows }] : [])]; }
      const before = take(first, last), yes = read(inside), no = read(otherwise);
      if (!yes.length && !no.length) return before; // it changes nothing that is shown
      return yes.length ? [...before, { ask: cut(text), rows: yes }, ...no] : [...before, { ask: `not (${cut(text)})`, rows: no }];
    });
    return [...read(this.linker.outline(key)), ...take(0, Infinity)];
  }

  /** Several classes at one place: only one of them runs, or each of a list. An interface leads to the classes that fill it. */
  choices(items, key) {
    const groups = [];
    for (const item of items) { const last = groups.at(-1); if (last && last[0].place === item.place && last[0].kind === item.kind && ['calls', 'runs', 'fills'].includes(item.kind)) last.push(item); else groups.push([item]); }
    return groups.flatMap((group) => {
      if (group.length > 1) return [{ loop: group[0].kind === 'runs' ? `each of ${group.length} classes` : `one of ${group.length} classes`, word: group[0].kind === 'runs' ? 'each' : 'one of', rows: group }];
      const [item] = group, open = item.kind === 'calls' && item.to !== key && this.linker.method(item.to)?.method.open, fills = open ? this.linker.steps(item.to) : [];
      if (!fills.length) return group;
      const first = [...fills].sort((a, b) => this.builder.changed.has(b.to) - this.builder.changed.has(a.to));
      return [item, { loop: fills.length === 1 ? 'the class behind it' : `one of ${fills.length} classes behind it`, word: 'one of', rows: first.map((step) => ({ card: this.cardOf(step, item.to) ?? step.to })) }];
    });
  }

  chart(start, route) {
    const { linker, builder } = this, main = this.items(start), items = [];
    const own = (key) => Object.entries(this.flow.cards).find(([id, card]) => id === classOf(key) && card.flow === `method ${key}`)?.[0] ?? (this.cards[key] ??= builder.card(key), key);
    const gates = this.gates ?? [];
    if (gates.length) { const rows = gates.map((key) => ({ card: (this.cards[key] ??= builder.card(key), key) })); items.push(...(rows.length > 1 ? [{ loop: `${rows.length} checks of the middleware`, word: 'first', rows }] : rows)); }
    if (route) for (const request of linker.requests(start)) if (request.methods.length) items.push({ card: classOf(request.methods[0]) in this.cards ? classOf(request.methods[0]) : own(request.methods[0]) });
    items.push({ card: own(start) });
    for (const item of main) {
      // The service of a controller tells the real story, so its steps stand here too.
      const service = route && item.kind === 'calls' && classOf(item.to) !== classOf(start) && builder.isMain(item.to, start);
      if (service) items.push({ card: own(item.to) }, ...this.items(item.to).filter((one, index, all) => !(one.leave && index === all.length - 1)));
      else items.push(item);
    }
    const last = items.at(-1)?.leave ? items.pop() : null;
    // A return on the way, without a condition, only hands a value to the lines below it.
    const way = items.filter((item) => !item.leave), shown = way.slice(0, builder.limit('steps', LONGEST));
    const chart = shown.map((item, index) => {
      if (!item.rows) return { card: item.card };
      const rows = this.flat(item.rows), leave = !item.loop && rows.at(-1)?.leave && !rows.at(-1).deep ? rows.pop() : null;
      return { ...(item.loop ? { loop: item.loop, word: item.word } : { ask: item.ask, yes: leave?.leave, bad: leave?.bad }), rows: rows.slice(0, builder.limit(`rows ${index}`, MOST_ROWS)), more: Math.max(0, rows.length - builder.limit(`rows ${index}`, MOST_ROWS)), name: `rows ${index}` };
    });
    return [{ start: route ? `${route.verb} ${route.uri}` : this.flow.title }, ...chart, ...(way.length > shown.length ? [{ more: way.length - shown.length, name: 'steps' }] : []), { end: last?.leave || 'done', bad: last?.bad }];
  }

  /** Steps inside a branch, one per row, with how deep they stand. */
  flat(rows, deep = 0) {
    return rows.flatMap((row) => (row.rows ? [{ text: row.loop ?? `if ${row.ask}`, deep }, ...this.flat(row.rows, deep + 1)] : [{ ...(row.leave ? { leave: row.leave, bad: row.bad } : { card: row.card }), deep }]));
  }

  // ---------- sequence ----------
  sequence(start, route) {
    const { linker, builder, cards } = this, who = [], calls = [], names = new Map();
    /** One column for each class. Its card is the one of the first method that is met. */
    const actor = (name, card) => {
      if (!names.has(name)) { names.set(name, card); who.push(card); }
      return names.get(name);
    };
    const call = (from, to, text, kind = '', open = to) => { const before = calls.at(-1); if (!before || before[0] !== from || before[1] !== to || before[2] !== text) calls.push([from, to, text, kind, open]); };
    const cardFor = (key) => (classOf(key) in cards && cards[classOf(key)].flow === `method ${key}` ? classOf(key) : (cards[key] ??= builder.card(key), key));
    const said = (key) => { const { returns } = linker.method(key).method; return returns?.[0] === 'class' ? returns[1].split('\\').at(-1) : returns?.[0] === 'list' ? `list of ${returns[1].split('\\').at(-1)}` : null; };

    const first = cardFor(start), seen = new Set([start]);
    let before = null;
    if (route) {
      before = actor('route', 'route');
      for (const request of linker.requests(start).filter((one) => one.methods.length)) { const card = cardFor(request.methods.find((key) => builder.changed.has(key)) ?? request.methods[0]), to = actor(classOf(request.methods[0]), card); call(before, to, `${linker.method(request.methods[0]).method.name}()`, '', card); before = to; }
    }
    const me = actor(classOf(start), first);
    if (before) call(before, me, callName(linker.method(start).method.name), '', first);

    // Only the main path: a controller and the services it calls. What those call is one arrow.
    const deepest = route ? 2 : 1;
    const walk = (key, from, depth) => {
      for (const step of builder.stepsOf(key)) {
        if (['creates', 'makes', 'fills'].includes(step.kind) || (step.to && classOf(step.to) === classOf(key))) continue;
        const card = this.cardOf(step, step.from);
        if (!card) continue;
        if (step.kind === 'saves') {
          const model = actor(`saved ${step.model}`, card);
          call(from, model, `${step.name}()`, '', card);
          for (const observer of step.observers) { const own = cardFor(observer); call(model, actor(classOf(observer), own), callName(linker.method(observer).method.name), '', own); }
          continue;
        }
        const to = actor(classOf(step.to), card), name = linker.method(step.to).method.name, later = step.kind === 'queues' || step.kind === 'triggers' || Boolean(step.queued);
        call(from, to, later ? (step.after ? 'after commit' : step.kind === 'triggers' ? step.event.split('\\').at(-1) : 'queued') : step.kind === 'sends' ? 'sends' : step.kind === 'asks' ? `may ${name}?` : name === SCRIPT ? 'includes' : callName(name), later ? 'queued' : '', card);
        if (linker.method(step.to).method.open) { // the interface hands it on to one of its classes: the changed ones, or all if they are few
          const fills = linker.steps(step.to), few = fills.length <= 2 || builder.limit('columns', 0) ? fills : fills.filter((one) => builder.changed.has(one.to));
          for (const one of few) { const own = cardFor(one.to); call(to, actor(classOf(one.to), own), callName(linker.method(one.to).method.name), 'behind', own); }
        }
        const inside = !later && to && depth < deepest && !seen.has(step.to) && builder.isMain(step.to, start);
        if (!inside) continue;
        seen.add(step.to);
        const count = calls.length;
        walk(step.to, to, depth + 1);
        if (calls.length > count && said(step.to)) call(to, from, said(step.to), 'back', card);
      }
    };
    walk(start, me, 1);
    if (route) call(me, who[0], 'response', 'back', first);

    // Too many columns cannot be read. The main path, what is saved, queued and answered, and changed code come first.
    const worth = (id) => (id === 'route' || id === first || who.indexOf(id) < 4 ? 0 : cards[id].saved || ['job', 'response'].includes(cards[id].type) ? 1 : cards[id].key ? 2 : 3);
    const kept = new Set([...who].sort((a, b) => worth(a) - worth(b)).slice(0, builder.limit('columns', MOST_ACTORS))), drawn = calls.filter(([from, to]) => kept.has(from) && kept.has(to)).slice(0, builder.limit('columns', MOST_CALLS));
    return { who: who.filter((id) => kept.has(id)), calls: drawn, left: calls.length - drawn.length };
  }
}

module.exports = { Story };
