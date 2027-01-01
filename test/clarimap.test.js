const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const { Repository } = require('../extension/changes'), { Index } = require('../extension/code/index'), { Session } = require('../extension/session');
const { Explorer, layout } = require('../extension/code/explore');
const { analyse } = require('../extension/code/features'), { FlowBuilder, TYPES } = require('../extension/code/flow'), { diffRows, count, shorten } = require('../extension/code/diff');
const { before, after } = require('./shop'), { modules, plain } = require('./other-projects');

const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
const write = (root, files) => { for (const [name, text] of Object.entries(files)) { const file = path.join(root, name); if (text === null) fs.rmSync(file); else { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); } } };
const shop = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clarimap-test-'));
  test.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(root, 'init', '-q'); git(root, 'config', 'core.autocrlf', 'false'); write(root, before); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'before');
  return root;
};
const read = async (root, from) => {
  const repository = new Repository(root), changes = await repository.changes(from);
  const world = await new Index().load(root, await repository.phpFiles(), changes.map(({ oldPath, oldText }) => ({ path: oldPath, text: oldText })));
  const model = analyse(world, changes);
  return { changes, model, flow: (title) => new FlowBuilder(model).build([...model.features.values()].find((feature) => feature.title === title)) };
};
const root = shop();
write(root, after);
const result = read(root);
const CANCEL = 'app\\services\\orderservice::cancel';
const steps = async (key) => (await result).model.linker.steps(key);
const targets = async (key, kind) => (await steps(key)).filter((step) => step.kind === kind).map((step) => step.to);

test('finds changed, new and deleted files, also with spaces in the name', async () => {
  const { changes } = await result;
  assert.deepEqual(changes.map(({ path: file, state }) => [file, state]), [
    ['app/Names with spaces.php', 'changed'], ['app/Services/NewThing.php', 'new'], ['app/Services/OldMath.php', 'deleted'],
    ['app/Services/OrderService.php', 'changed'], ['docs/orders.yaml', 'changed'], ['tests/Feature/OrderTest.php', 'changed']]);
});

test('routes keep the prefix and controller of their group, and the api prefix', async () => {
  const { model } = await result;
  assert.deepEqual([...model.features.values()].filter((feature) => feature.route).map((feature) => `${feature.route.verb} ${feature.route.uri} ${feature.title}`), [
    'PUT /api/orders/{order}/cancel Cancel order', 'GET /api/orders List orders', 'DELETE /api/orders/{order} Gone order', 'GET /api/refunds List refunds', 'POST /api/refunds Create refund']);
});

test('a route to a method that does not exist is marked', async () => {
  const { flow } = await result;
  assert.equal(flow('Gone order').cards.route.missing, 'OrderController.gone()');
});

test('an interface leads to its bound class and keeps its name', async () => {
  const [call] = (await steps('app\\http\\controllers\\ordercontroller::cancel')).filter((step) => step.kind === 'calls');
  assert.equal(call.to, CANCEL);
  assert.equal(call.via, 'Orders');
});

test('a form request leads to its rules', async () => {
  const { model } = await result;
  const [request] = model.linker.requests('app\\http\\controllers\\ordercontroller::cancel');
  assert.deepEqual(request.methods, ['app\\http\\requests\\cancelorder::rules']);
  assert.deepEqual(await targets('app\\http\\requests\\cancelorder::rules', 'validates'), ['app\\rules\\goodreason::validate']);
});

test('return types, app(), relations and traits are followed', async () => {
  const calls = await targets(CANCEL, 'calls');
  for (const key of ['app\\services\\pricemap::price', 'app\\models\\customer::label', 'app\\services\\countsthings::countit']) assert.ok(calls.includes(key), key);
});

test('jobs, events and answers', async () => {
  const [job] = (await steps(CANCEL)).filter((step) => step.kind === 'queues');
  assert.equal(job.to, 'app\\jobs\\refundpayment::handle');
  assert.equal(job.after, true);
  assert.deepEqual(await targets(CANCEL, 'triggers'), ['app\\listeners\\tellcustomer::handle']);
  assert.deepEqual(await targets('app\\http\\controllers\\ordercontroller::cancel', 'answers'), ['app\\http\\resources\\orderresource::toarray']);
});

test('saving one model runs its observer', async () => {
  const [save] = (await steps(CANCEL)).filter((step) => step.kind === 'saves');
  assert.deepEqual(save.observers, ['app\\observers\\stockobserver::updated']);
});

test('a bulk update and withoutEvents run no observer', async () => {
  const saves = (await steps('app\\services\\orderservice::prune')).filter((step) => step.kind === 'saves');
  assert.deepEqual(saves.map((step) => step.observers), [[]]); // the bulk update is no save at all
});

test('a list of models gives one model, by first() and in a foreach', async () => {
  const found = await steps('app\\services\\orderservice::closeall');
  assert.deepEqual(found.filter((step) => step.kind === 'saves').map((step) => [step.model, step.name]), [['App\\Models\\Order', 'delete']]);
  assert.ok(found.some((step) => step.to === 'app\\models\\customer::label'));
});

test('a call without a known class is counted, not guessed', async () => {
  const found = await steps('app\\http\\controllers\\refundcontroller::store');
  assert.equal(found.length, 0);
  assert.equal(found.unknown, 1);
});

test('the feature has the expected cards, lines and folded steps', async () => {
  const flow = (await result).flow('Cancel order');
  const names = flow.columns.map((ids) => ids.map((id) => `${flow.cards[id].name}.${flow.cards[id].method}`));
  assert.deepEqual(names, [['api.php:6.PUT /api/orders/{order}/cancel', 'CancelOrder.rules()'], ['OrderController.cancel()'], ['OrderService.cancel()'], ['OrderResource.toArray()', 'Order.update()', 'RefundPayment.handle()', 'TellCustomer.handle()']]);
  assert.deepEqual(flow.links.map((link) => link.kind), ['handles', 'handles', 'calls', 'answers', 'saves', 'queues', 'triggers']);
  const service = flow.cards['app\\services\\orderservice'];
  assert.deepEqual([service.state, service.added, service.removed, service.via], ['changed', 5, 1, 'Orders']);
  assert.ok(service.called.includes('app\\services\\pricemap::price') && !service.folds.includes('app\\services\\pricemap::price'), 'a new call is no unchanged step');
});

test('removed code is shown under the card that used it', async () => {
  const flow = (await result).flow('Cancel order'), card = flow.cards['app\\services\\oldmath::half'];
  assert.ok(flow.cards['app\\services\\orderservice'].deep.includes('app\\services\\oldmath::half'));
  assert.equal(card.state, 'deleted');
  assert.equal(card.gone, true);
});

test('every change is in the list: a feature, shared code or other changes', async () => {
  const { model } = await result;
  assert.deepEqual(model.listed.map((feature) => feature.title).sort(), ['Cancel order', 'Names with spaces.php', 'New thing']);
  assert.deepEqual(model.other, []);
  assert.deepEqual(model.otherFiles.map((file) => file.path), ['docs/orders.yaml']);
  assert.equal(model.tests, 1);
  for (const key of model.changed.keys()) assert.ok(model.other.includes(key) || model.shared.some((one) => one.key === key) || model.users.get(key).some(({ feature }) => model.listed.includes(feature)) || model.changed.get(key).uses > 0, key);
});

test('the last commit can be compared too, and Windows line endings are no change', async () => {
  const other = shop();
  write(other, after); git(other, 'add', '-A'); git(other, 'commit', '-qm', 'after');
  assert.equal((await read(other, 'HEAD')).changes.length, 0);
  const file = 'app/Models/Order.php';
  fs.writeFileSync(path.join(other, file), before[file].replace(/\n/g, '\r\n'));
  const { changes, model } = await read(other, 'HEAD^');
  assert.equal(changes.length, 7);
  assert.ok(![...model.changed.keys()].some((key) => key.includes('models\\order')));
});

test('a project without any commit shows every file as new', async () => {
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'clarimap-test-'));
  test.after(() => fs.rmSync(other, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(other, 'init', '-q'); write(other, before);
  assert.ok((await read(other)).changes.every((change) => change.state === 'new'));
});

const explorer = async () => { const { model } = await result; return new Explorer(model, new FlowBuilder(model)); };

test('a method shows who uses it and what it does', async () => {
  const flow = (await explorer()).build('method app\\services\\pricemap::price');
  assert.deepEqual(flow.columns.map((ids) => ids.map((id) => `${flow.cards[id].name}.${flow.cards[id].method}`)), [['OrderService.cancel()'], ['PriceMap.price()']]);
  assert.equal(flow.links[0].kind, 'calls');
});

test('a controller method opens as its route', async () => {
  const flow = (await explorer()).build('method app\\http\\controllers\\ordercontroller::cancel');
  assert.equal(flow.title, 'Cancel order');
  assert.equal(flow.columns[0][0], 'route');
});

test('a file stands between its users and what it uses', async () => {
  const flow = (await explorer()).build('file app/Services/OrderService.php'), [users, [own], uses] = flow.columns.map((ids) => ids.map((id) => flow.cards[id].name));
  assert.equal(own, 'OrderService');
  assert.ok(users.includes('OrderController') && users.includes('AppServiceProvider'));
  assert.ok(uses.includes('Order') && uses.includes('RefundPayment') && uses.includes('PriceMap'));
  assert.ok(flow.links.every((link) => link.at.length && link.at.every(([, line, code]) => line > 0 && code)));
});

test('a large folder shows its subfolders as blocks, a small one its files', async () => {
  const one = await explorer(), app = one.build('folder app');
  const names = Object.values(app.cards).filter((card) => card.folder).map((card) => card.name);
  assert.ok(names.includes('Services') && names.includes('Models'));
  const services = one.build('folder app/Services');
  assert.ok(services.cards['app/Services/OrderService.php']);
  assert.ok(services.links.some((link) => link.from.endsWith('OrderService.php') && link.to.endsWith('PriceMap.php')));
  assert.ok(services.cards['app/Services/OrderService.php'].groups.some((group) => group.name === 'users'));
});

test('a place in the project leads to the method on that line, the file or the folder', async () => {
  const one = await explorer(), { model } = await result, line = model.linker.method(CANCEL).method.line;
  assert.equal(one.find('app/Services/OrderService.php', line + 1), `method ${CANCEL}`);
  assert.equal(one.find('app/Services/OrderService.php', 1), 'file app/Services/OrderService.php');
  assert.equal(one.find('app/Services'), 'folder app/Services');
  assert.equal(one.find('app/Contracts/Orders.php', 5), `method ${CANCEL}`); // an interface leads to the class behind it
  assert.equal(one.find(''), 'folder .');
  for (const nothing of ['docs', '../secret', 'app/Serv']) assert.equal(one.find(nothing), null, nothing);
});

test('an unknown id draws nothing', async () => {
  const one = await explorer();
  for (const id of ['file ../../secret.php', 'folder nowhere', 'method x::y', 'something', '']) assert.equal(one.build(id), null, id);
});

test('every folder, file and method can be drawn', async () => {
  const one = await explorer(), { folders, files } = one.places();
  for (const id of [...folders.map((name) => `folder ${name}`), ...files.map((name) => `file ${name}`), ...[...(await result).model.linker.keys()].map((key) => `method ${key}`)]) {
    const flow = one.build(id, true);
    assert.ok(flow, id);
    for (const link of flow.links) assert.ok(flow.cards[link.from] && flow.cards[link.to], id);
    for (const card of Object.values(flow.cards)) for (const row of [...(card.folds ?? []), ...(card.deep ?? []), ...(card.groups ?? []).flatMap((group) => group.ids)]) assert.ok(flow.cards[row], id);
  }
});

test('columns follow the links, also when files use each other in a circle', () => {
  const links = [['a', 'b'], ['b', 'c'], ['c', 'a'], ['a', 'c'], ['c', 'd']].map(([from, to]) => ({ from, to }));
  const { columns, links: drawn } = layout(['a', 'b', 'c', 'd', 'alone'], links), at = (id) => columns.findIndex((ids) => ids.includes(id));
  assert.deepEqual(['a', 'b', 'c', 'd', 'alone'].map(at), [0, 1, 2, 3, 4]);
  assert.equal(drawn.find((link) => link.from === 'a' && link.to === 'c').bends.length, 1);
  assert.equal(new Set(columns.flat()).size, columns.flat().length);
});

test('the screen knows every type of card', () => {
  const drawing = fs.readFileSync(path.join(__dirname, '../extension/view/draw.js'), 'utf8');
  for (const type of TYPES) assert.match(drawing, new RegExp(`^    ${type}: \\['`, 'm'), type);
});

test('line differences', () => {
  const rows = diffRows('a\nb\nc\nd', 'a\nx\nc\nd\ne', 10);
  assert.deepEqual(rows.map((row) => `${row.sign}${row.text}${row.line ?? ''}`), [' a10', '-b', '+x11', ' c12', ' d13', '+e14']);
  assert.deepEqual(count(rows), { added: 2, removed: 1 });
  assert.deepEqual(diffRows('', 'a').map((row) => row.sign), ['+']);
  assert.deepEqual(diffRows('a\r\nb', 'a\nb').map((row) => row.sign), [' ', ' ']);
  const long = Array.from({ length: 50 }, (_, index) => String(index));
  assert.equal(shorten(diffRows(long.join('\n'), long.with?.(25, 'x').join('\n') ?? [...long.slice(0, 25), 'x', ...long.slice(26)].join('\n'))).length, 10);
});

const memory = () => { const all = new Map(); return { get: (key, otherwise) => structuredClone(all.get(key) ?? otherwise), update: (key, value) => { all.set(key, structuredClone(value)); } }; };
const session = (folder, php = 'php', wait = 20, store = memory()) => { const sent = []; return { sent, session: new Session(new Repository(folder), php, (message) => sent.push(message), store, wait) }; };

test('ten quick saves end with one list, the newest', async () => {
  const other = shop(), { sent, session: one } = session(other);
  for (let index = 1; index <= 10; index++) {
    fs.writeFileSync(path.join(other, 'docs/orders.yaml'), `orders: ${index}${index}\n`);
    if (index % 3) one.refresh(0); else one.read();
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  await one.refresh(0);
  assert.equal(one.model.files[0].newText, 'orders: 1010\n');
  const versions = sent.filter((message) => message.type === 'list').map((message) => message.version);
  assert.equal(versions.at(-1), one.turn);
  assert.deepEqual(versions, [...versions].sort((a, b) => a - b));
});

test('changes without a pause do not put off the refresh for ever', async () => {
  const folder = shop(), { sent, session: one } = session(folder, 'php', 200), start = Date.now();
  while (Date.now() - start < 1500) { one.refresh(undefined, 400); await new Promise((resolve) => setTimeout(resolve, 40)); }
  one.stop();
  assert.ok(sent.some((message) => message.type === 'busy'), 'nothing was read');
  // Programs that were stopped let go of the folder: it can be renamed.
  let free = false;
  for (let tries = 0; !free && tries < 50; tries++) { await new Promise((resolve) => setTimeout(resolve, 100)); try { fs.renameSync(folder, `${folder}-x`); fs.renameSync(`${folder}-x`, folder); free = true; } catch { /* not yet */ } }
  assert.ok(free, 'a program still holds the folder');
});

const last = (sent, type) => sent.filter((message) => message.type === type).at(-1);
const SERVICE = 'app/Services/OrderService.php', fileOf = (one, name) => one.model.files.findIndex((file) => file.path === name);
const change = (folder, file, from, to) => { const full = path.join(folder, file), text = fs.readFileSync(full, 'utf8'); assert.ok(text.includes(from), from); fs.writeFileSync(full, text.replace(from, to)); };
/** A shop with two changed methods in one file, and changed code outside them. */
const twoChanges = async (store) => {
  const folder = shop(), made = session(folder, 'php', 20, store);
  change(folder, SERVICE, 'OldMath::half(3);', 'OldMath::half(4);'); change(folder, SERVICE, "'pruned'", "'gone'"); change(folder, SERVICE, 'use CountsThings;', 'use CountsThings; // x');
  await made.session.refresh(0);
  return { folder, ...made };
};

test('a tick belongs to one method, and the file is done when all its parts are', async () => {
  const { sent, session: one } = await twoChanges(), file = fileOf(one, SERVICE);
  assert.deepEqual(last(sent, 'review').open[file], { names: ['cancel()', 'prune()', 'outside the methods'], of: 3 });
  one.answer({ type: 'tick', method: CANCEL, on: true });
  assert.deepEqual(last(sent, 'review').open[file].names, ['prune()', 'outside the methods']);
  assert.deepEqual(last(sent, 'review').features, [[...one.model.features.values()].find((feature) => feature.title === 'Cancel order').id]);
  one.answer({ type: 'tick', file, version: one.turn, on: true });
  assert.deepEqual(last(sent, 'review').open[file].names, []);
  one.answer({ type: 'tick', method: CANCEL, on: false });
  assert.deepEqual(last(sent, 'review').open[file].names, ['cancel()']);
});

test('a tick clears when its own code changes, and only then', async () => {
  const store = memory(), { folder, sent, session: one } = await twoChanges(store);
  one.answer({ type: 'tick', file: fileOf(one, SERVICE), version: one.turn, on: true });
  const open = async () => { await one.refresh(0); return last(sent, 'review').open[fileOf(one, SERVICE)].names; };
  change(folder, SERVICE, "'gone'", "'away'");
  assert.deepEqual(await open(), ['prune()']);
  change(folder, SERVICE, "'away'", "'gone'"); // back to what was reviewed
  assert.deepEqual(await open(), []);
  git(folder, 'add', '-A');
  assert.deepEqual(await open(), [], 'staging');
  fs.writeFileSync(path.join(folder, SERVICE), fs.readFileSync(path.join(folder, SERVICE), 'utf8').replace(/\n/g, '\r\n'));
  assert.deepEqual(await open(), [], 'Windows line endings');
  const later = session(folder, 'php', 20, store);
  await later.session.refresh(0);
  assert.deepEqual(last(later.sent, 'review').open[0].names, [], 'after a restart');
});

test('a note follows its line, and says so when the line is gone', async () => {
  const { folder, sent, session: one } = await twoChanges(), line = fs.readFileSync(path.join(folder, SERVICE), 'utf8').split('\n').findIndex((text) => text.includes("'gone'")) + 1;
  one.answer({ type: 'note', file: fileOf(one, SERVICE), version: one.turn, side: 'new', line, body: ' Why gone? ' });
  assert.equal(one.notes.all[0].body, 'Why gone?');
  change(folder, SERVICE, 'class OrderService', '// one\n// two\nclass OrderService');
  await one.refresh(0);
  assert.deepEqual([one.notes.all[0].line, one.notes.all[0].lost], [line + 2, false]);
  assert.match(one.notes.asText(), new RegExp(`^app/Services/OrderService\\.php:${line + 2}\\n> .*'gone'.*\\nWhy gone\\?$`));
  change(folder, SERVICE, "'gone'", "'other'");
  await one.refresh(0);
  assert.equal(last(sent, 'review').notes[0].lost, true);
  one.answer({ type: 'changeNote', id: one.notes.all[0].id });
  assert.equal(one.notes.all.length, 0);
});

test('a note that was typed while the file changed finds its line', async () => {
  const { folder, session: one } = await twoChanges(), text = fs.readFileSync(path.join(folder, SERVICE), 'utf8').split('\n'), line = text.findIndex((row) => row.includes("'gone'")) + 1;
  change(folder, SERVICE, 'class OrderService', '// one\nclass OrderService');
  await one.refresh(0);
  one.answer({ type: 'note', file: fileOf(one, SERVICE), version: one.turn, side: 'new', line, seen: text[line - 1], body: 'x' });
  assert.deepEqual([one.notes.all[0].line, one.notes.all[0].text], [line + 1, text[line - 1].trim()]);
});

test('a note on a removed line, and notes that make no sense', async () => {
  const { sent, session: one } = await twoChanges(), file = fileOf(one, SERVICE), old = before[SERVICE].split('\n').findIndex((text) => text.includes('half(3)')) + 1, version = one.turn;
  one.answer({ type: 'note', file, version, side: 'old', line: old, body: 'was 3' });
  assert.equal(last(sent, 'review').notes[0].file, file);
  one.answer({ type: 'file', id: file, version });
  assert.ok(last(sent, 'file').file.rows.some((row) => row.sign === '-' && row.old === old && row.text.includes('half(3)')));
  for (const wrong of [{ line: 99999 }, { line: 0 }, { line: 1.5 }, { side: 'up' }, { body: 7 }, { body: '  ' }, { file: 77 }, { version: version - 1 }, { path: '../../x' , file: 77 }]) one.answer({ type: 'note', file, version, side: 'new', line: 3, body: 'x', ...wrong });
  assert.equal(one.notes.all.length, 1);
});

const { discard, stage } = require('../extension/review/gitActions');
/** Plays VS Code's Git support, with the same commands that it uses. */
const act = async (work, folder, name, { from = 'HEAD', kind = 'now', agree = true, isUnsaved = () => false } = {}) => {
  const repository = new Repository(folder), { changes, model } = await read(folder, from), asked = [], done = [];
  const code = { status: async () => {}, add: async (files) => { done.push('add'); git(folder, 'add', '--', ...files); }, clean: async (files) => { done.push('clean'); for (const one of files) git(folder, 'ls-files', '--error-unmatch', '--', one) && git(folder, 'checkout', '-q', '--', one); } };
  const file = model.files.find((one) => one.path === name);
  file.rows ??= diffRows(file.oldText ?? '', file.newText ?? '');
  const no = await work({ git: code, repository, file, kind, isUnsaved, confirm: async (title, text, button) => { asked.push(`${title} ${text} ${button}`); return agree; } });
  return { no, asked, done, changes };
};

test('discard asks first, and says what is lost', async () => {
  const { folder } = await twoChanges(), text = () => fs.readFileSync(path.join(folder, SERVICE), 'utf8'), mine = text();
  const cancelled = await act(discard, folder, SERVICE, { agree: false });
  assert.deepEqual(cancelled.done, []);
  assert.equal(text(), mine);
  assert.match(cancelled.asked[0], /^Discard app\/Services\/OrderService\.php\? You lose 6 changed lines, in 2 changed methods\. This cannot be undone\. Discard changes$/);
  await act(discard, folder, SERVICE);
  assert.equal(text(), before[SERVICE]);
});

test('discard keeps the staged part, and counts only what is lost', async () => {
  const { folder } = await twoChanges(), staged = fs.readFileSync(path.join(folder, SERVICE), 'utf8');
  git(folder, 'add', '-A');
  change(folder, SERVICE, "'gone'", "'later'");
  const { asked } = await act(discard, folder, SERVICE);
  assert.match(asked[0], /You lose 2 changed lines\. The staged part stays\./);
  assert.equal(fs.readFileSync(path.join(folder, SERVICE), 'utf8'), staged);
});

test('discard is refused when it would do nothing or lose unsaved text', async () => {
  const { folder } = await twoChanges();
  assert.match((await act(discard, folder, SERVICE, { isUnsaved: () => true })).no, /not saved/);
  let calls = 0;
  const typed = await act(discard, folder, SERVICE, { isUnsaved: () => calls++ > 0 }); // typed while the question was open
  assert.match(typed.no, /in the meantime/);
  assert.deepEqual(typed.done, []);
  git(folder, 'add', '-A');
  const { no, asked, done } = await act(discard, folder, SERVICE);
  assert.match(no, /Unstage it first/);
  assert.deepEqual([asked, done], [[], []]);
  git(folder, 'commit', '-qm', 'x');
  const committed = await act(discard, folder, SERVICE, { from: 'HEAD^', kind: 'last' });
  assert.match(committed.no, /Uncommitted changes/);
  assert.deepEqual(committed.done, []);
});

test('stage takes the whole file', async () => {
  const { folder } = await twoChanges();
  assert.equal((await act(stage, folder, SERVICE)).no, null);
  assert.equal(git(folder, 'diff', '--cached', '--name-only').trim(), SERVICE);
});

test('a deleted file and a new file have their own question', async () => {
  const folder = shop();
  fs.rmSync(path.join(folder, 'app/Services/OldMath.php')); write(folder, { 'app/Services/NewThing.php': after['app/Services/NewThing.php'] });
  const gone = await act(discard, folder, 'app/Services/OldMath.php');
  assert.match(gone.asked[0], /comes back as it was\. Bring file back$/);
  assert.ok(fs.existsSync(path.join(folder, 'app/Services/OldMath.php')));
  assert.match((await act(discard, folder, 'app/Services/NewThing.php', { agree: false })).asked[0], /The new file is deleted: 5 changed lines\. By default VS Code puts it in the Recycle Bin\. Delete file$/);
});

test('the screen can only ask by id', async () => {
  const { sent, session: one } = session(root);
  await one.refresh(0);
  const start = sent.length;
  for (const message of [{ type: 'file', id: '../../secret', version: one.turn }, { type: 'file', id: 0, version: one.turn - 1 }, { type: 'method', id: '__proto__' }, { type: 'feature', id: 'x' }]) one.answer(message);
  assert.equal(sent.length, start);
  assert.equal(one.place({ card: '../../secret' }), null);
  one.answer({ type: 'method', id: 'app\\services\\newthing::danger' });
  assert.match(sent.at(-1).card.code, /<script>/); // stays text; the screen test checks how it is shown
});

test('without PHP the files are still listed, with a way to fix it', async () => {
  const { sent, session: one } = session(root, 'no-such-php');
  await one.refresh(0);
  const { list, problem } = sent.find((message) => message.type === 'list');
  assert.equal(list.files.length, 5);
  assert.match(problem.text, /PHP was not found/);
});

test('code that is half typed keeps its last good links', async () => {
  const other = shop(), { session: one } = session(other), file = 'app/Services/OrderService.php';
  write(other, { [file]: after[file] });
  await one.refresh(0);
  const methods = one.model.changed.size;
  fs.appendFileSync(path.join(other, file), '\nclass {');
  await one.refresh(0);
  assert.equal(one.model.changed.size, methods);
  assert.ok(one.list().files[0].broken);
});

// ---------- any commit or branch ----------
/** A shop with history: first commit, a feature branch with two commits, a change on the main branch, and a merge. */
const history = () => {
  const folder = shop(), commit = (text) => { git(folder, 'add', '-A'); git(folder, 'commit', '-qm', text); return git(folder, 'rev-parse', 'HEAD').trim(); };
  git(folder, 'branch', '-M', 'main');
  const first = git(folder, 'rev-parse', 'HEAD').trim();
  git(folder, 'switch', '-qc', 'feature/cancel');
  write(folder, after); const second = commit('Change the service');
  change(folder, SERVICE, "'pruned'", "'gone'"); const third = commit('Prune more');
  git(folder, 'switch', '-q', 'main'); write(folder, { 'docs/orders.yaml': 'orders: 9\n', 'docs/more.yaml': 'x\n' }); commit('Docs');
  git(folder, 'merge', '-q', '-X', 'ours', '-m', 'Merge it', 'feature/cancel'); const merge = git(folder, 'rev-parse', 'HEAD').trim();
  return { folder, first, second, third, merge };
};
const names = (folder, ...range) => git(folder, 'diff', '--name-only', ...range).trim().split('\n').sort();
const shownFiles = (one) => [...one.model.files.map((file) => file.path)].sort();
const withoutTests = (files) => files.filter((file) => !file.startsWith('tests/'));

test('one commit shows exactly what that commit changed, whatever is on disk', async () => {
  const { folder, second, third, merge, first } = history(), { session: one } = session(folder);
  fs.writeFileSync(path.join(folder, SERVICE), '<?php // something else entirely');
  one.compare = { kind: 'commit', commit: second };
  await one.refresh(0);
  assert.deepEqual(shownFiles(one), withoutTests(names(folder, `${second}^1`, second)));
  assert.ok(one.model.changed.has(CANCEL));
  assert.ok(one.model.linker.method(CANCEL), 'the code of the commit is linked, not that on disk');
  assert.match(one.list().compare.label, /^Commit [0-9a-f]{7,}: Change the service$/);
  one.compare = { kind: 'commit', commit: third };
  await one.refresh(0);
  assert.deepEqual([...one.model.changed.keys()], ['app\\services\\orderservice::prune']);
  one.compare = { kind: 'commit', commit: merge }; // against its first parent
  await one.refresh(0);
  assert.deepEqual(shownFiles(one), withoutTests(names(folder, `${merge}^1`, merge)));
  one.compare = { kind: 'commit', commit: first }; // against an empty project
  await one.refresh(0);
  assert.ok(one.model.files.length > 10 && one.model.files.every((file) => file.state === 'new'));
});

test('a branch shows what it changed since it left the other one', async () => {
  const { folder } = history(), { session: one } = session(folder);
  git(folder, 'branch', 'before-merge', 'main^1');
  one.compare = { kind: 'branch', branch: 'feature/cancel', base: 'before-merge' };
  await one.refresh(0);
  assert.deepEqual(shownFiles(one), withoutTests(names(folder, 'before-merge...feature/cancel')));
  assert.ok(!shownFiles(one).includes('docs/more.yaml'), 'that was changed on the other branch');
  assert.equal(one.list().compare.label, 'feature/cancel, since before-merge');
});

test('a branch that is gone gives a message, and the next choice works', async () => {
  const { folder } = history(), { sent, session: one } = session(folder);
  one.compare = { kind: 'branch', branch: 'no-such', base: 'main' };
  await one.refresh(0);
  assert.match(last(sent, 'failed').text, /The branch no-such is not there any more/);
  one.compare = { kind: 'now' };
  await one.refresh(0);
  assert.equal(one.list().compare.kind, 'now');
});

test('a typed name is only ever a commit, tag or branch', async () => {
  const { folder, first } = history(), repository = new Repository(folder);
  git(folder, 'tag', 'v1', first);
  for (const good of [first, first.slice(0, 8), 'v1', ' v1 ']) assert.equal(await repository.id(good), first, good);
  assert.match(await repository.id('feature/cancel'), /^[0-9a-f]{40}$/);
  for (const bad of ['', '   ', '--help', '--all', '-1', 'nothing', 'v1 v1', 'main:composer.json', "x'; rm -rf /", '\0', undefined, 7]) assert.equal(await repository.id(bad), null, String(bad));
});

test('the lists to choose from', async () => {
  const { folder, merge } = history(), repository = new Repository(folder), commits = await repository.commits();
  assert.deepEqual([commits[0].id, commits[0].subject, commits[0].merge], [merge, 'Merge it', true]);
  assert.equal(commits.length, 5);
  assert.deepEqual((await repository.branches()).map(({ name, current }) => [name, current]).sort(), [['feature/cancel', false], ['main', true]]);
});

test('stage and discard are off for a commit, ticks count for the same change everywhere', async () => {
  const { folder, third } = history(), { sent, session: one } = session(folder);
  one.compare = { kind: 'commit', commit: third };
  await one.refresh(0);
  one.answer({ type: 'file', id: 0, version: one.turn });
  assert.match(last(sent, 'file').file.refusal, /Uncommitted changes/);
  one.answer({ type: 'tick', method: 'app\\services\\orderservice::prune', on: true });
  git(folder, 'branch', 'start', `${third}^1`);
  one.compare = { kind: 'branch', branch: 'feature/cancel', base: 'start' };
  await one.refresh(0);
  assert.ok(last(sent, 'review').methods.includes('app\\services\\orderservice::prune'));
});

test('a note on a commit stays with that commit', async () => {
  const { folder, third } = history(), { sent, session: one } = session(folder);
  change(folder, SERVICE, 'class OrderService', '// one\nclass OrderService');
  one.compare = { kind: 'commit', commit: third };
  await one.refresh(0);
  const line = one.model.files[0].newText.split('\n').findIndex((text) => text.includes("'gone'")) + 1;
  one.answer({ type: 'note', file: 0, version: one.turn, side: 'new', line, body: 'in the commit' });
  assert.equal(last(sent, 'review').notes[0].file, 0);
  one.compare = { kind: 'now' };
  await one.refresh(0);
  const [note] = last(sent, 'review').notes;
  assert.deepEqual([note.line, note.lost, note.file, note.at], [line, false, -1, third]);
  assert.match(one.notes.asText(), new RegExp(`\\(in commit ${third.slice(0, 9)}\\)`));
});

// ---------- projects that are not laid out like Laravel ----------
const project = async (files, exclude = []) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'clarimap-test-'));
  test.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  write(folder, files);
  const repository = new Repository(folder), index = new Index();
  index.exclude = exclude;
  const world = await index.load(folder, await repository.phpFiles(undefined, false), []), model = analyse(world, []);
  return { folder, world, model, explorer: new Explorer(model, new FlowBuilder(model)), feature: (title) => [...model.features.values()].find((one) => one.title === title) };
};

test('routes of modules are found, with the prefix that their provider gives', async () => {
  const { model } = await project(modules);
  assert.deepEqual([...model.features.values()].filter((one) => one.route).map((one) => `${one.route.verb} ${one.route.uri} ${one.key?.split('\\').slice(1, 2)} ${one.title}`).sort(), [
    'DELETE /api/blog/posts/{post} blog Delete posts', 'GET /api/health undefined GET /api/health', 'GET /api/shop/items shop List posts', 'GET /blog blog Show posts',
    'GET /gone undefined Gone posts', 'GET /old/posts blog List posts', 'GET /package undefined From parent']);
});

test('a route is only "not found" when its method cannot come from a package', async () => {
  const { model } = await project(modules);
  assert.deepEqual([...model.features.values()].filter((one) => one.missing).map((one) => one.route.uri), ['/gone']);
});

test('what a route leads to is a controller, in any folder', async () => {
  const { explorer, feature } = await project(modules), flow = explorer.build(`method ${feature('Delete posts').key}`);
  assert.equal(flow.cards['modules\\blog\\web\\posts'].type, 'controller');
});

test('packages, storage and folders of the setting are left out', async () => {
  const { world } = await project(modules, ['Modules/Shop']), files = [...world.now.keys()];
  assert.ok(files.includes('Modules/Blog/routes/api.php'));
  assert.ok(!files.some((file) => /^(vendor|storage|Modules\/Shop)\//.test(file)), files.join());
});

test('a page of plain PHP shows what it calls and includes', async () => {
  const { model, explorer, feature } = await project(plain), page = feature('index.php');
  assert.deepEqual([...model.features.values()].map((one) => one.subtitle).sort(), ['admin/index.php', 'index.php']); // header.php is included, config only holds settings
  const flow = explorer.build(`method ${page.key}`);
  assert.equal(flow.cards[flow.columns[0][0]].type, 'script');
  const names = Object.values(flow.cards).map((card) => `${card.name}.${card.method}`);
  for (const name of ['db.php.load_orders()', 'db.php.clean()', 'header.php.whole script']) assert.ok(names.includes(name), `${name} in ${names}`);
  const file = explorer.build('file lib/db.php');
  assert.deepEqual(file.columns[0].map((id) => file.cards[id].name).sort(), ['header', 'index', 'index']);
  assert.ok(file.links.some((link) => link.kind.includes('includes')));
});

test('the whole project can be drawn as a folder', async () => {
  const { explorer } = await project(plain);
  assert.equal(explorer.build(explorer.find('')).title, 'The whole project');
  assert.equal(explorer.build('folder lib').up, 'folder .');
  assert.equal(explorer.find('index.php', 5), 'method functions in index.php::(script)');
  assert.equal(explorer.find('index.php', 8), 'method functions in index.php::show_row');
});

test('a changed page is a feature, and its functions are apart from it', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'clarimap-test-'));
  test.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(folder, 'init', '-q'); git(folder, 'config', 'core.autocrlf', 'false'); write(folder, plain); git(folder, 'add', '-A'); git(folder, 'commit', '-qm', 'x');
  write(folder, { 'index.php': plain['index.php'].replace('load_orders(10)', 'load_orders(20)') });
  const { model } = await read(folder);
  assert.deepEqual([...model.changed.keys()], ['functions in index.php::(script)']);
  assert.deepEqual(model.listed.map((one) => one.subtitle), ['index.php']);
  const card = new FlowBuilder(model).build(model.listed[0]).cards['functions in index.php'];
  assert.deepEqual([card.added, card.removed], [1, 1]);
  assert.ok(!card.code.includes('return clean'), 'the function has its own card');
});

test('a folder without Git can be drawn, and says why there are no changes', async () => {
  const { folder } = await project(plain), { sent, session: one } = session(folder);
  await one.refresh(0);
  const { list, problem } = sent.find((message) => message.type === 'list');
  assert.equal(problem, null);
  assert.equal(list.hasGit, false);
  one.answer({ type: 'explore', id: 'folder .' });
  assert.equal(sent.at(-1).flow.title, 'The whole project');
});

// ---------- drawing styles ----------
const DECISIONS = {
  'app/Web/Pay.php': `<?php
namespace App\\Web;
use App\\Pay\\{Bank, Mail, Log};
class Pay {
    public function __construct(private Bank $bank, private Mail $mail, private Log $log) {}
    public function run($order, array $lines) {
        $done = \\DB::transaction(function () use ($order) {
            if ($order->paid) {
                return $order;
            }
            if ($order->total > 100) { $this->bank->check($order); } else { $this->bank->skip(); }
            $this->bank->charge($order);
            return $order;
        });
        foreach ($lines as $line) { if ($line->gift) { $this->mail->wrap($line); } }
        if ($order->quiet) { $x = 1; }
        try { $this->mail->send($order); } catch (\\RuntimeException $problem) { throw new \\LogicException('No mail'); }
        return $done;
    }
}`,
  'app/Pay/Bank.php': '<?php\nnamespace App\\Pay;\nclass Bank { public function check($o) {} public function skip() {} public function charge($o) {} }',
  'app/Pay/Mail.php': '<?php\nnamespace App\\Pay;\nclass Mail { public function wrap($l) {} public function send($o) {} }',
  'app/Pay/Log.php': '<?php\nnamespace App\\Pay;\nclass Log {}',
};

test('the flowchart shows the decisions in the order of the code', async () => {
  const { explorer } = await project(DECISIONS), flow = explorer.build('method app\\web\\pay::run'), name = (id) => flow.cards[id].method;
  const plain = flow.chart.map((step) => step.card && !step.ask ? name(step.card) : step.ask ? [step.ask, ...step.rows.map((row) => row.card ? name(row.card) : row.text ?? row.leave), step.yes ?? '...'] : step.loop ? ['each', step.loop, ...step.rows.map((row) => row.card ? name(row.card) : row.text)] : step.start ?? step.end);
  assert.deepEqual(plain, [
    'Pay.run()', 'run()',
    ['$order->paid', 'returns $order'],
    ['$order->total > 100', 'check()', '...'], 'skip()', 'charge()',
    ['each', 'for each of $lines', 'if $line->gift', 'wrap()'],
    'send()', ['fails with RuntimeException', "throws \\LogicException('No mail')"],
    'returns $done',
  ]);
});

test('the sequence shows who calls whom, once in a row and in order', async () => {
  const { explorer } = await project(DECISIONS), { sequence, cards } = explorer.build('method app\\web\\pay::run');
  assert.deepEqual(sequence.who.map((id) => cards[id].name), ['Pay', 'Bank', 'Mail']);
  assert.deepEqual(sequence.calls.map(([from, to, text]) => `${cards[from].name} ${cards[to].name} ${text}`), ['Pay Bank check()', 'Pay Bank skip()', 'Pay Bank charge()', 'Pay Mail wrap()', 'Pay Mail send()']);
});

test('the sequence of a route ends with its response, and shows the save and the job', async () => {
  const { sequence, cards } = (await result).flow('Cancel order'), calls = sequence.calls.map(([from, to, text, kind]) => `${cards[from].name} ${cards[to].name} ${text} ${kind}`.trim());
  assert.equal(calls[0], 'api.php:6 CancelOrder rules()');
  assert.equal(calls.at(-1), 'OrderController api.php:6 response back');
  for (const one of ['OrderService Order update()', 'OrderService RefundPayment after commit queued']) assert.ok(calls.includes(one), `${one} in ${calls}`);
});

test('every step of the styles has a card, in every project', async () => {
  for (const files of [before, modules, plain, DECISIONS]) {
    const { model } = await project(files), builder = new FlowBuilder(model);
    for (const feature of model.features.values()) {
      const { chart, sequence, cards } = builder.build(feature);
      if (!feature.key) continue;
      for (const step of chart) for (const one of [step, ...(step.rows ?? [])]) if (one.card) assert.ok(cards[one.card], one.card);
      for (const [from, to, , , open] of sequence.calls) assert.ok(sequence.who.includes(from) && sequence.who.includes(to) && cards[open]);
      assert.ok(chart[0].start && chart.at(-1).end);
    }
  }
});

test('a very long chain of elseif can be read', async () => {
  const chain = Array.from({ length: 700 }, (_, index) => `if ($x === ${index}) { a(); }`).join(' else');
  const { world, explorer } = await project({ 'long.php': `<?php\nfunction a() {}\nfunction long($x) { ${chain} }\n` });
  assert.equal(world.now.get('long.php').broken, undefined);
  assert.ok(explorer.build('method functions in long.php::long').chart.length);
});

test('the map holds the changed files, and opens large folders by itself', async () => {
  const { model } = await result, one = new Explorer(model, new FlowBuilder(model)), map = one.build('changed .');
  assert.equal(map.title, 'Map of all changes');
  const names = map.columns.flat().filter((id) => map.cards[id]).map((id) => map.cards[id].name).sort();
  assert.deepEqual(names, ['Names with spaces', 'Services']); // the deleted file is only in the list
});

test('names in the code lead to classes and methods of the project', async () => {
  const { sent, session: one } = session(root);
  await one.refresh(0);
  const ask = (message) => { one.answer(message); return sent.at(-1); };
  const RULES = 'method app\\http\\requests\\cancelorder::rules';
  const rules = ask({ type: 'names', of: 'x', card: RULES });
  assert.equal(rules.of, 'x');
  assert.deepEqual(rules.now, { classes: { goodreason: 'class app\\rules\\goodreason' }, calls: {} }); // FormRequest is not in the project
  const rule = ask({ type: 'see', id: rules.now.classes.goodreason }).card;
  assert.deepEqual([rule.name, rule.file, rule.isClass, rule.gone, rule.type], ['GoodReason', 'app/Rules/GoodReason.php', true, false, 'validation']);
  assert.match(rule.code, /^ class GoodReason.*\n.*function validate/);
  assert.deepEqual(one.place({ card: rules.now.classes.goodreason }), { path: 'app/Rules/GoodReason.php', line: rule.line, change: undefined });

  const { now, old } = ask({ type: 'names', card: CANCEL }), lines = one.textOf('app/Services/OrderService.php', 'new').split('\n'), was = one.textOf('app/Services/OrderService.php', 'old').split('\n');
  const at = (text, all = lines) => all.findIndex((line) => line.includes(text)) + 1;
  assert.deepEqual(now.calls[at('->price(')], { map: 'method app\\services\\orderservice::map', price: 'method app\\services\\pricemap::price' });
  assert.deepEqual(now.calls[at('$this->countIt()')], { countit: 'method app\\services\\countsthings::countit' });
  assert.equal(now.classes.refundpayment, 'class app\\jobs\\refundpayment');
  assert.ok(!('oldmath' in now.classes));
  assert.deepEqual(old.calls[at('OldMath::half', was)], { half: 'method app\\services\\oldmath::half' });
  assert.equal(old.classes.oldmath, 'class app\\services\\oldmath');
  const gone = ask({ type: 'see', id: old.classes.oldmath }).card;
  assert.ok(gone.gone && gone.code.split('\n').every((line) => line[0] === '-') && gone.flow === null);
  assert.match(ask({ type: 'see', id: old.calls[at('OldMath::half', was)].half }).card.code, /^-class OldMath/m);
  assert.match(ask({ type: 'see', id: 'class app\\services\\orderservice' }).card.code, /^-\s+OldMath::half[\s\S]*^\+\s+\$this->map/m); // a changed class shows its changes
  assert.deepEqual(ask({ type: 'names', file: one.model.files.findIndex((file) => file.path === 'app/Services/OrderService.php'), version: one.turn }).now, now);
});

test('names that are unclear or unknown lead nowhere', async () => {
  const own = shop();
  write(own, { 'app/A/Thing.php': '<?php\nnamespace App\\A;\nclass Thing { public static function open() {} }\n', 'app/B/Thing.php': '<?php\nnamespace App\\B;\nclass Thing { public static function open() {} }\n',
    'app/Two.php': '<?php\nnamespace App;\nuse App\\A\\Thing;\nclass Two { public function go() {\n    Thing::open(); \\App\\B\\Thing::open();\n    return new \\App\\B\\Thing();\n} }\n',
    'app/Named.php': '<?php\nnamespace App;\nuse App\\A\\Thing as First;\nuse App\\B\\Thing;\nclass Named { public function go() {\n    First::open();\n    Thing::open();\n} }\n' });
  const { sent, session: one } = session(own);
  await one.refresh(0);
  const names = (card) => { one.answer({ type: 'names', card }); return sent.at(-1).now; };
  assert.deepEqual(names('method app\\two::go'), { classes: {}, calls: { 5: {} } }); // two classes with one name, on one line
  assert.deepEqual(names('method app\\named::go'), { classes: { first: 'class app\\a\\thing', thing: 'class app\\b\\thing' }, calls: { 6: { open: 'method app\\a\\thing::open' }, 7: { open: 'method app\\b\\thing::open' } } });
  for (const id of ['class nothing', 'method nothing::here', 'class __proto__', '__proto__', 'constructor', '../../secret', 'class functions in app/names with spaces.php', undefined]) {
    one.answer({ type: 'see', id });
    assert.equal(sent.at(-1).card, null, String(id));
    assert.equal(one.place({ card: String(id) }), null);
  }
  one.answer({ type: 'names', card: 'nothing' });
  assert.equal(sent.at(-1).now, undefined);
});

/** Classes of one's own, without anything of Laravel. */
const own = (() => {
  const files = {}, put = (name, body) => { const parts = name.split('\\'); files[`app/${name.replace(/\\/g, '/')}.php`] = `<?php\nnamespace App\\${parts.slice(0, -1).join('\\')};\n${body}\n`; };
  put('Contracts\\Gateway', 'interface Gateway { public function pay(int $n): bool; }');
  for (const name of ['Stripe', 'Paypal']) put(`Gateways\\${name}`, `class ${name} extends BaseGateway implements \\App\\Contracts\\Gateway {\n    public function pay(int $n): bool { return $this->send($n); }\n    protected function sign() {}\n}`);
  put('Gateways\\BaseGateway', 'abstract class BaseGateway {\n    protected function send($n) { $this->sign(); return true; }\n    abstract protected function sign();\n}');
  put('Gateways\\GatewayFactory', "class GatewayFactory { public function make(string $n): \\App\\Contracts\\Gateway { return match ($n) { 'stripe' => new Stripe(), 'paypal' => app(Paypal::class) }; } }");
  for (const name of ['HasStock', 'HasCredit']) put(`Checks\\${name}`, `class ${name} { public function handle($order, $next) { return $next($order); } }`);
  put('Checks\\Registry', 'class Registry {\n    private array $checks = [HasStock::class, HasCredit::class];\n    public function run($order) { foreach ($this->checks as $check) { app($check)->handle($order, fn ($x) => $x); } }\n}');
  put('Orders\\Status', "enum Status: string { case Open = 'open'; public function next(): self { return self::Open; } }");
  put('Orders\\Bill', "class Bill extends \\Illuminate\\Database\\Eloquent\\Model { protected $casts = ['status' => Status::class]; }");
  put('Orders\\Checkout', `class Checkout {
    const CHECKS = [\\App\\Checks\\HasStock::class];
    public function __construct(private \\App\\Gateways\\GatewayFactory $factory, private \\App\\Checks\\Registry $checks) {}
    public function run($order, Bill $bill, \\Illuminate\\Database\\Eloquent\\Model $any) {
        $this->checks->run($order);
        $this->factory->make('stripe')->pay(1);
        Status::Open->next();
        Status::tryFrom('open')->next();
        $bill->status->next();
        app(\\Illuminate\\Pipeline\\Pipeline::class)->send($order)->through(self::CHECKS)->thenReturn();
        $class = \\App\\Gateways\\Stripe::class;
        (new $class)->pay(2);
        array_map([$this, 'one'], []);
        $any->created_at->format('x');
        $method = 'secret'; $this->$method();
    }
    public function one($x) {}
}`);
  files['composer.json'] = '{}';
  return files;
})();
const ownProject = () => { const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'clarimap-own-')); test.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })); git(folder, 'init', '-q'); write(folder, own); git(folder, 'add', '-A'); git(folder, 'commit', '-qm', 'x'); return folder; };
const ownSession = async (folder = ownProject()) => { const { sent, session: one } = session(folder); await one.refresh(0); const steps = (key) => one.model.linker.steps(key).map(({ kind, to, made }) => `${kind} ${to ?? made}`); return { one, sent, steps, draw: (id) => { one.answer({ type: 'explore', id }); return sent.at(-1).flow; } }; };
const RUN = 'app\\orders\\checkout::run';

test('own classes: every relation that is written in the code is followed', async () => {
  const { steps } = await ownSession();
  assert.deepEqual(steps('app\\contracts\\gateway::pay').sort(), ['fills app\\gateways\\paypal::pay', 'fills app\\gateways\\stripe::pay']);
  assert.deepEqual(steps('app\\gateways\\basegateway::sign').sort(), ['fills app\\gateways\\paypal::sign', 'fills app\\gateways\\stripe::sign']);
  assert.deepEqual(steps('app\\gateways\\gatewayfactory::make'), ['makes App\\Gateways\\Stripe', 'makes App\\Gateways\\Paypal']);
  assert.deepEqual(steps('app\\checks\\registry::run'), ['calls app\\checks\\hasstock::handle', 'calls app\\checks\\hascredit::handle']);
  const run = steps(RUN), NEXT = 'calls app\\orders\\status::next';
  for (const one of ['calls app\\checks\\registry::run', 'calls app\\contracts\\gateway::pay', 'runs app\\checks\\hasstock::handle', 'calls app\\gateways\\stripe::pay', 'calls app\\orders\\checkout::one']) assert.ok(run.includes(one), one);
  assert.equal(run.filter((one) => one === NEXT).length, 3); // a case, tryFrom() and a cast of a model
  assert.ok(!run.some((one) => one.includes('secret'))); // a name that only exists at run time is never guessed
});

test('own classes: a card says what it is, and Service only where the project says so', async () => {
  const { one, draw } = await ownSession(), { linker } = one.model, label = (name) => one.builder.label(linker.class(name));
  assert.deepEqual(['App\\Contracts\\Gateway', 'App\\Gateways\\BaseGateway', 'App\\Orders\\Status', 'App\\Gateways\\Stripe'].map(label), ['Interface', 'Abstract class', 'Enum', 'Class · Gateways']);
  const flow = draw(`method ${RUN}`), links = flow.links.map(({ from, to, kind }) => `${from.replace('app\\', '')} ${kind} ${to.replace('app\\', '')}`);
  for (const wanted of ['orders\\checkout calls contracts\\gateway', 'contracts\\gateway is filled by gateways\\stripe', 'contracts\\gateway is filled by gateways\\paypal', 'gateways\\gatewayfactory makes gateways\\stripe', 'gateways\\gatewayfactory makes gateways\\paypal', 'gateways\\stripe extends gateways\\basegateway']) assert.ok(links.includes(wanted), `${wanted}\n${links.join('\n')}`);
  for (const card of Object.values(flow.cards)) assert.notEqual(card.label ?? card.type, 'service');
  assert.ok(flow.links.every(({ from, to }) => flow.cards[from] && flow.cards[to]));
  const service = await (async () => { const { model } = await result; return new FlowBuilder(model); })();
  assert.equal(service.type(service.linker.class('App\\Services\\OrderService')), 'service');
});

test('own classes: the flowchart says that one of several classes runs', async () => {
  const { draw } = await ownSession(), { chart, cards, sequence } = draw(`method ${RUN}`), behind = chart.find((step) => step.loop === 'one of 2 classes behind it');
  assert.equal(behind.word, 'one of');
  assert.deepEqual(behind.rows.map((row) => cards[row.card].name).sort(), ['Paypal', 'Stripe']);
  for (const step of chart) for (const id of [step.card, ...(step.rows ?? []).map((row) => row.card)]) assert.ok(!id || cards[id], id);
  for (const id of [...sequence.who, ...sequence.calls.map((call) => call[4])]) assert.ok(cards[id], id);
});

test('own classes: a change behind an interface belongs to the code that uses the interface', async () => {
  const folder = ownProject(), file = 'app/Gateways/Paypal.php';
  write(folder, { [file]: own[file].replace('return $this->send($n);', 'return $this->send($n + 1);') });
  const { draw } = await ownSession(folder), flow = draw(`method ${RUN}`), card = flow.cards['app\\gateways\\paypal'];
  assert.equal(card.state, 'changed');
  assert.equal(flow.columns.flat().includes('app\\gateways\\paypal'), true);
  const interfaceFile = draw('file app/Contracts/Gateway.php');
  assert.deepEqual(interfaceFile.links.filter(({ kind }) => /is a kind of/.test(kind)).length, 2);
});

const { Helpers } = require('../extension/code/index');

test('fewer helpers with little free memory, but never none', () => {
  const MB = 1024 * 1024, count = (files, free, processors = 20) => Helpers.count(files, free, processors);
  assert.deepEqual(count(14000, 8000 * MB), { count: 10, slow: false });
  assert.deepEqual(count(14000, 500 * MB), { count: 5, slow: true });
  assert.deepEqual(count(14000, 10 * MB), { count: 1, slow: true });
  assert.deepEqual(count(100, 8000 * MB), { count: 1, slow: false });
  assert.equal(count(14000, 8000 * MB, 2).count, 1);
});

test('a text comes out of memory exactly as it was read', async () => {
  const folder = shop(), text = `<?php\r\n// ${'größe الطلب 注文 '.repeat(50)}\r\nfunction odd() { return "\u{1F600}"; }\r\n`, twin = '<?php function twin() {}';
  write(folder, { 'app/Odd.php': text, 'app/TwinA.php': twin, 'app/TwinB.php': twin });
  const { session: one } = session(folder);
  await one.refresh(0);
  assert.equal(one.textOf('app/Odd.php', 'new'), text);
  for (const name of ['TwinA', 'TwinB']) assert.ok(one.model.linker.method(`functions in app/${name.toLowerCase()}.php::twin`), name); // the same content in two files is read once
  const index = one.index;
  assert.equal(index.facts.size, new Set([...index.seen.values()].map(({ version }) => version.key)).size);
});

test('memory can be given back, and the next question reads the project again', async () => {
  const { sent, session: one } = session(root);
  await one.refresh(0);
  const before = one.memory(), file = one.model.files.findIndex(({ path: name }) => name === 'app/Services/OrderService.php'), turn = one.turn;
  assert.ok(before.own > 10000 && before.files > 10 && before.all > before.own && before.free > 0 && before.helpers === 0);
  one.free(); one.free();
  assert.equal(one.model, null);
  assert.deepEqual([sent.at(-1).type, sent.at(-1).own, sent.at(-1).files], ['memory', 0, 0]);
  one.answer({ type: 'feature', id: CANCEL }); // without waking up nothing happens, and nothing breaks
  const message = await one.wake({ type: 'file', id: file, version: turn });
  assert.equal(one.model.files[message.id].path, 'app/Services/OrderService.php');
  assert.equal(message.version, one.turn);
  one.answer(message);
  assert.equal(sent.at(-1).file.path, 'app/Services/OrderService.php');
  assert.ok(Math.abs(one.memory().own - before.own) < before.own / 10);
});

test('what a drawing leaves out can be shown completely', async () => {
  const folder = ownProject(), names = Array.from({ length: 45 }, (_, index) => `Step${index}`), php = (body, name) => `<?php\nnamespace App\\Many;\nclass ${name} {\n${body}\n}\n`;
  write(folder, { ...Object.fromEntries(names.map((name) => [`app/Many/${name}.php`, php('    public function go() {}', name)])),
    'app/Many/Boss.php': php(`    public function run(${names.map((name) => `${name} $${name}`).join(', ')}) {\n        if ($a) {\n${names.slice(0, 20).map((name) => `            $${name}->go();`).join('\n')}\n        }\n${names.map((name) => `        $${name}->go();`).join('\n')}\n    }`, 'Boss'),
    ...Object.fromEntries(names.map((name) => [`app/Many/User${name}.php`, php('    public function use(Boss $boss) { $boss->run(); }', `User${name}`)])) });
  git(folder, 'add', '-A'); git(folder, 'commit', '-qm', 'many');
  const { one, sent } = await ownSession(folder), draw = (id, ...all) => { one.answer({ type: 'explore', id, all }); return sent.at(-1).flow; }, id = 'method app\\many\\boss::run';
  const first = draw(id), more = first.chart.find((step) => step.more && step.name === 'steps'), branch = first.chart.find((step) => step.rows);
  assert.ok(more && branch.more > 0 && first.sequence.left > 0);
  assert.equal(draw(id, 'steps').chart.filter((step) => step.card).length, first.chart.filter((step) => step.card).length + more.more);
  const full = draw(id, branch.name, 'columns');
  assert.equal(full.chart.find((step) => step.rows).rows.length, 20);
  assert.deepEqual([full.sequence.left, full.sequence.who.length], [0, 46]);
  const boss = 'app\\many\\boss', under = first.cards[boss];
  assert.ok(under.more > 0);
  assert.equal(draw(id, boss).cards[boss].more, 0);
  const callers = under.groups.find((group) => group.name === 'users');
  assert.equal(callers.more, 9); // 45 use it: 6 are drawn, 30 stand under the card
  assert.equal(draw(id, `${boss} users`).cards[boss].groups.find((group) => group.name === 'users').ids.length, 39);
  const map = draw('folder app/Many');
  assert.deepEqual(map.more.map(({ name }) => name), ['cards']);
  assert.equal(Object.values(draw('folder app/Many', 'cards').cards).filter((card) => card.whole).length, 91);
  assert.equal(draw('folder app/Many', 'cards', 'arrows').more.length, 0);
  assert.equal(draw(id).chart.length, first.chart.length); // the next drawing starts short again
  // Many changes at once: the first stand as cards, every other one is still there under the card.
  write(folder, Object.fromEntries(names.map((name) => [`app/Many/${name}.php`, php('    public function go() { return 1; }', name)])));
  await one.refresh(0);
  const busy = draw(id), rows = busy.cards[boss].folds;
  assert.ok(busy.columns.every((list) => list.length <= 12));
  assert.equal(names.filter((name) => busy.columns.flat().includes(`app\\many\\${name.toLowerCase()}`) || rows.includes(`app\\many\\${name.toLowerCase()}::go`)).length, 45);
});

const { laravel } = require('./laravel');
const laravelShop = () => { const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'clarimap-laravel-')); test.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })); git(folder, 'init', '-q'); write(folder, laravel); git(folder, 'add', '-A'); git(folder, 'commit', '-qm', 'x'); return folder; };
const ORDERS = 'app\\http\\controllers\\ordercontroller';
const middlewareOf = (one, method) => { const { keys, others } = one.model.features.get(`${ORDERS}::${method}`).middleware; return [keys.map((key) => key.split('\\').at(-1)), others]; };

test('middleware: groups, short names, classes, settings, and what a route or controller adds or takes away', async () => {
  const { one } = await ownSession(laravelShop());
  assert.deepEqual(middlewareOf(one, 'store'), [['setlanguage::handle', 'countrequests::handle', 'checkshop::handle', 'checkstock::handle', 'ledger::handle'], ['auth:sanctum', 'throttle:5']]);
  assert.deepEqual(middlewareOf(one, 'index'), [['setlanguage::handle', 'countrequests::handle'], ['auth:sanctum']]);
  assert.deepEqual(middlewareOf(one, 'destroy')[0].at(-1), 'orderpolicy::delete');
});

test('policies, mails, notifications and started commands are followed', async () => {
  const { one, steps, draw } = await ownSession(laravelShop()), done = steps(`${ORDERS}::store`);
  for (const wanted of ['asks app\\policies\\orderpolicy::markpaid', 'asks app\\support\\reports::see', 'sends app\\notifications\\orderplaced::tomail', 'sends app\\mail\\receipt::content', 'calls app\\console\\commands\\cleanorders::handle']) assert.ok(done.includes(wanted), `${wanted}\n${done.join('\n')}`);
  const { cards, links, chart, sequence } = draw(`method ${ORDERS}::store`), label = (name) => Object.values(cards).find((card) => card.name === name)?.label;
  assert.deepEqual(['OrderPolicy', 'OrderPlaced', 'Receipt', '5 checks'].map(label), ['Policy', 'Notification, queued', 'Mail', 'Middleware']);
  assert.equal(one.builder.type(one.model.linker.class('App\\Services\\PricePolicy')), 'service');
  const kinds = links.map(({ from, to, kind }) => `${from.split('\\').at(-1)} ${kind} ${to.split('\\').at(-1)}`);
  for (const wanted of ['route passes middleware', 'middleware handles ordercontroller', 'ordercontroller asks orderpolicy', 'ordercontroller queues orderplaced', 'ordercontroller sends receipt']) assert.ok(kinds.includes(wanted), `${wanted}\n${kinds.join('\n')}`);
  assert.match(cards.middleware.note, /in this order.*auth:sanctum, throttle:5/);
  assert.deepEqual([chart[1].word, chart[1].rows.length], ['first', 5]);
  for (const step of chart) for (const id of [step.card, ...(step.rows ?? []).map((row) => row.card)]) assert.ok(!id || cards[id], id);
  for (const id of [...sequence.who, ...sequence.calls.map((call) => call[4])]) assert.ok(cards[id], id);
});

test('commands and scheduled jobs are features, with the time they start', async () => {
  const { one } = await ownSession(laravelShop()), found = [...one.model.features.values()].filter((feature) => feature.byItself).map(({ title, group, subtitle }) => `${group} | ${title} | ${subtitle}`).sort();
  assert.deepEqual(found, ['Commands | orders:clean | php artisan orders:clean, daily at 10:00', 'Commands | reports:send | php artisan reports:send, every five minutes', 'Scheduled | Close day | app/Jobs/CloseDay.php, weekly on 1, 8:00']);
});

test('a change in middleware or a command is found where it belongs', async () => {
  const folder = laravelShop(), change = (name) => ({ [name]: laravel[name].replace(/handle\((.*?)\) \{/, 'handle($1) { $changed = 1;') });
  write(folder, { ...change('app/Http/Middleware/CheckStock.php'), ...change('app/Console/Commands/SendReport.php') });
  const { one, draw } = await ownSession(folder);
  assert.deepEqual(one.model.listed.map((feature) => feature.title).sort(), ['Create order', 'reports:send']);
  assert.deepEqual(one.model.other, []);
  const { cards } = draw(`method ${ORDERS}::store`);
  assert.equal(cards.middleware.folds[0], 'app\\http\\middleware\\checkstock::handle');
});

test('reviewing every method finishes a file, unless something else in it has to be looked at', async () => {
  const folder = ownProject(), name = 'app/Gateways/Stripe.php', factory = 'app/Gateways/GatewayFactory.php';
  write(folder, { [name]: own[name].replace('class Stripe', 'use App\\Orders\\Status;\n\n// a comment\nclass Stripe').replace('$this->send($n)', '$this->send($n + 1)'),
    [factory]: own[factory].replace('class GatewayFactory { ', 'class GatewayFactory { public int $tries = 3;\n').replace("'stripe' => new Stripe()", "'stripe' => new Stripe(1)"),
    'app/Gateways/Fresh.php': '<?php\n\ndeclare(strict_types=1);\n\nnamespace App\\Gateways;\n\nfinal class Fresh\n{\n    public function go() {}\n}\n', 'app/Imports.php': '<?php\nuse App\\X;\n' });
  const { one, sent } = await ownSession(folder), names = (file) => last(sent, 'review').open[fileOf(one, file)].names, { list } = last(sent, 'list');
  assert.deepEqual([names(name), names('app/Gateways/Fresh.php'), names('app/Imports.php')], [['pay()'], ['go()'], ['outside the methods']]);
  assert.deepEqual(names(factory), ['make()', 'outside the methods']); // a property counts
  assert.deepEqual(list.otherFiles.map((id) => [list.files[id].path, list.files[id].beside]).sort(), [[factory, true], ['app/Imports.php', false]].sort());
  for (const key of one.model.changed.keys()) one.answer({ type: 'tick', method: key, on: true, version: one.turn });
  assert.deepEqual([names(name), names('app/Gateways/Fresh.php'), names(factory)], [[], [], ['outside the methods']]);
  for (const id of list.otherFiles) one.answer({ type: 'tick', file: id, on: true, version: one.turn });
  assert.ok(last(sent, 'review').open.every((file) => !file.names.length)); // everything the screen offers was ticked, so nothing may be left
});

test('a trait that is added to a class is no import', async () => {
  const folder = ownProject(), name = 'app/Checks/HasStock.php';
  write(folder, { [name]: own[name].replace('class HasStock { ', 'class HasStock {\n    use Logs;\n    ').replace('return $next($order);', 'return $next($order) ;') });
  const { one, sent } = await ownSession(folder);
  assert.deepEqual(last(sent, 'review').open[fileOf(one, name)].names, ['handle()', 'outside the methods']);
});

// ---------- route files ----------
const ROUTES = {
  'composer.json': '{ "autoload": { "psr-4": { "App\\\\": "app/" } } }',
  'routes/api.php': `<?php
use App\\Web\\Orders;
use Illuminate\\Support\\Facades\\Route;

Route::middleware('auth')
    ->prefix('v1')
    ->group(function (): void {
        Route::get('orders', [Orders::class, 'index'])
            ->middleware('can:see')
            ->name('orders.index');

        Route::put('orders/{order}', [Orders::class, 'update']);
        Route::get('old-orders', [Orders::class, 'index']);
        Route::post('orders', [Orders::class, 'missing']);
        Route::get('ping', fn () => 'pong');
        Route::apiResource('refunds', \\App\\Web\\Refunds::class)->only(['index', 'store']);
    });
`,
  'routes/other.php': "<?php\nRoute::get('one', [\\App\\Web\\Refunds::class, 'index']);\n",
  'app/Web/Orders.php': '<?php\nnamespace App\\Web;\nclass Orders { public function index() {} public function update() {} }',
  'app/Web/Refunds.php': '<?php\nnamespace App\\Web;\nclass Refunds { public function index() {} public function store() {} }',
  'routes/several.php': "<?php\nRoute::match(['put', 'PATCH'], 'both/{id}', [\\App\\Web\\Orders::class, 'update']);\nRoute::match(VERBS, 'some', [\\App\\Web\\Orders::class, 'index']);\n",
  'routes/mixed.php': "<?php\nfunction only_here() {\n    return 1;\n}\nRoute::get('mixed', [\\App\\Web\\Orders::class, 'index']);\n",
};

test('the card of a route file counts and lists its routes', async () => {
  const { explorer } = await project(ROUTES), card = explorer.build('file routes/api.php').cards['routes/api.php'];
  assert.equal(card.method, '7 routes');
  assert.deepEqual(card.routes.map(({ name, title, missing }) => `${name} | ${title ?? '-'}${missing ? ' | missing' : ''}`), [
    'GET /api/v1/orders | List orders', 'PUT /api/v1/orders/{order} | Update orders', 'GET /api/v1/old-orders | List orders', 'POST /api/v1/orders | Missing orders | missing',
    'GET /api/v1/ping | -', 'GET /api/v1/refunds | List refunds', 'POST /api/v1/refunds | Create refunds']);
  assert.equal(explorer.card('routes/other.php').method, '1 route');
  assert.equal(explorer.card('routes/mixed.php').method, '1 route, 1 method');
  assert.equal(explorer.card('app/Web/Orders.php').method, '2 methods');
});

test('a route for several verbs names them', async () => {
  const { explorer } = await project(ROUTES);
  assert.deepEqual(explorer.card('routes/several.php').routes.map(({ name }) => name), ['PUT|PATCH /both/{id}', 'MATCH /some']);
});

test('each route of a file opens its own flow, also when two lead to the same method', async () => {
  const { explorer } = await project(ROUTES), { routes } = explorer.card('routes/api.php');
  for (const { id, name } of routes) { const flow = explorer.build(id); assert.equal(flow.id, id); assert.equal(flow.route, name); }
  assert.ok(explorer.build(routes[2].id).cards['app\\web\\orders'], 'the second address of the same method has its controller too');
  assert.equal(explorer.build('route GET /nowhere in routes/api.php'), null);
});

test('a line inside a route leads to that route', async () => {
  const { explorer } = await project(ROUTES), at = (line, file = 'routes/api.php') => explorer.find(file, line);
  for (const line of [8, 9, 10]) assert.equal(at(line), 'route GET /api/v1/orders in routes/api.php');
  assert.equal(at(12), 'route PUT /api/v1/orders/{order} in routes/api.php');
  assert.equal(at(13), 'route GET /api/v1/old-orders in routes/api.php');
  assert.equal(at(16), 'file routes/api.php', 'a resource is several routes');
  for (const line of [1, 5, 11, 17]) assert.equal(at(line), 'file routes/api.php');
  assert.equal(at(5, 'routes/mixed.php'), 'route GET /mixed in routes/mixed.php');
  assert.equal(at(3, 'routes/mixed.php'), 'method functions in routes/mixed.php::only_here');
});

test('a route file is connected to its controllers, also in the drawing of a folder', async () => {
  const { explorer } = await project(ROUTES), links = explorer.links.filter((link) => link.from === 'routes/api.php');
  assert.deepEqual(links.map(({ to, kinds, at, weak }) => [to, [...kinds].join(), at.length, weak]), [['app/Web/Orders.php', 'routes to', 4, false], ['app/Web/Refunds.php', 'routes to', 1, false]]);
  assert.ok(explorer.build('folder routes').cards['routes/api.php'].groups.some((group) => group.closed === 'Uses 2 outside'));
});

test('after the memory was given back, "ready" waits for the next read', async () => {
  const { one } = await twoChanges(memory()).then(({ session: found }) => ({ one: found }));
  await one.ready;
  one.free();
  one.refresh(0);
  await one.ready;
  assert.ok(one.explorer.find('app/Services/OrderService.php', 1));
});

// ---------- new and gone calls ----------
const CALLS_BEFORE = {
  'composer.json': '{ "autoload": { "psr-4": { "App\\\\": "app/" } } }',
  'routes/web.php': "<?php\nuse Illuminate\\Support\\Facades\\Route;\nRoute::post('pay', [\\App\\Http\\Controllers\\PayController::class, 'pay']);\n",
  'app/Http/Controllers/PayController.php': '<?php\nnamespace App\\Http\\Controllers;\nclass PayController { public function __construct(private \\App\\Services\\PayService $service) {}\n    public function pay() { return $this->service->pay(new \\App\\Models\\Bill()); }\n}',
  'app/Services/BaseService.php': '<?php\nnamespace App\\Services;\nabstract class BaseService { public function __construct(protected AuditService $audit, protected MailService $mail, protected StockService $stock, protected BankService $bank) {} }',
  'app/Services/PayService.php': `<?php
namespace App\\Services;
use App\\Models\\Bill;
class PayService extends BaseService {
    public function pay(Bill $bill) {
        $this->audit->note();
        $this->mail->tell();
        $this->old->guess();
        $bill->delete();
        return $this->bank->book();
    }
    private function helper() {}
}`,
  ...Object.fromEntries([['Audit', 'note'], ['Mail', 'tell'], ['Stock', 'count'], ['Bank', 'book']].map(([name, method]) => [`app/Services/${name}Service.php`, `<?php\nnamespace App\\Services;\nclass ${name}Service { public function ${method}() {} public function guess() {} }`])),
  'app/Models/Bill.php': '<?php\nnamespace App\\Models;\nclass Bill extends \\Illuminate\\Database\\Eloquent\\Model {}',
};
const callsAfter = async (files) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'clarimap-calls-'));
  test.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(folder, 'init', '-q'); write(folder, CALLS_BEFORE); git(folder, 'add', '-A'); git(folder, 'commit', '-qm', 'before'); write(folder, files);
  const { flow } = await read(folder), { cards, links } = flow('Pay pay'), card = cards['app\\services\\payservice'], name = (id) => `${cards[id].name}.${cards[id].method}`;
  return { cards, fresh: links.filter((link) => link.fresh).map((link) => `${cards[link.from].name} > ${name(link.to)}`).sort(), called: (card.called ?? []).map(name), lost: (card.lost ?? []).map(name).sort(), card };
};
const service = (body, more = '') => ({ 'app/Services/PayService.php': CALLS_BEFORE['app/Services/PayService.php'].replace(/\n        \$this->audit[\s\S]*?book\(\);\n/, `\n${body}\n`).replace('    private function helper() {}', more || '    private function helper() {}') });

test('a call that the change added is new, one that it removed is gone', async () => {
  const { fresh, lost } = await callsAfter(service('        $this->audit->note();\n        $this->stock->count();\n        return $this->bank->book();'));
  assert.deepEqual(fresh, ['PayService > StockService.count()']);
  assert.deepEqual(lost, ['Bill.delete()', 'MailService.tell()']);
});

test('lines that only moved are neither new nor gone', async () => {
  const same = '        $this->audit->note();\n        $this->mail->tell();\n        $bill->delete();\n        return $this->bank->book();';
  for (const files of [
    service(`        // a comment\n${same.replace('        $this->audit->note();\n', '').replace('        return', '        $this->audit->note();\n        return')}`), // another order
    service('        return $this->inner($bill);', `    private function inner(Bill $bill) {\n${same}\n    }`), // into a helper of the class
    { ...service('        return $this->inner($bill);'), 'app/Services/BaseService.php': CALLS_BEFORE['app/Services/BaseService.php'].replace(/ \}$/, ` protected function inner(\\App\\Models\\Bill $bill) {\n${same}\n } }`) }, // into the parent
    { ...service('        return app(PayStep::class)->run($bill);'), 'app/Services/PayStep.php': `<?php\nnamespace App\\Services;\nclass PayStep extends BaseService { public function run(\\App\\Models\\Bill $bill) {\n${same}\n} }` }, // into a class of its own
  ]) {
    const { fresh, lost, called } = await callsAfter(files);
    assert.deepEqual(lost, []); assert.deepEqual(called, []);
    assert.ok(fresh.every((one) => / PayStep\.run/.test(one)), fresh.join());
  }
});

test('a call is not called new when only its type became known', async () => {
  const { fresh, called } = await callsAfter(service('        $this->audit->note();\n        $this->mail->tell();\n        $this->stock->guess();\n        $bill->delete();\n        return $this->bank->book();'));
  assert.deepEqual([fresh, called], [[], []]);
});

test('the line of a model that is not saved any more is shown as it was', async () => {
  const { cards, card } = await callsAfter(service('        return $this->bank->book();')), bill = cards[card.lost.find((id) => /Bill/.test(id))];
  assert.deepEqual([bill.code, bill.file, bill.line, bill.gone], ['-$bill->delete();', 'app/Services/PayService.php', 9, true]);
  assert.deepEqual([bill.note, bill.fileId >= 0], ['This line was removed.', true]);
});

// ---------- listeners that Laravel finds by itself ----------
const LISTENING = {
  'composer.json': '{ "autoload": { "psr-4": { "App\\\\": "app/" } } }',
  'bootstrap/app.php': '<?php\nuse Illuminate\\Foundation\\Application;\nreturn Application::configure(basePath: dirname(__DIR__))->withRouting(web: "x")->create();\n',
  'app/Events/Paid.php': '<?php\nnamespace App\\Events;\nclass Paid {}',
  'app/Events/Sent.php': '<?php\nnamespace App\\Events;\nclass Sent {}',
  'app/Shop.php': '<?php\nnamespace App;\nclass Shop {\n    public function pay() { event(new Events\\Paid()); }\n    public function send() { event(new Events\\Sent()); }\n}',
  'app/Listeners/Thank.php': '<?php\nnamespace App\\Listeners;\nuse App\\Events\\{Paid, Sent};\nclass Thank { public function handle(Paid|Sent $event) {} private function handleSecret(Paid $event) {} }',
  'app/Listeners/Deep/Report.php': '<?php\nnamespace App\\Listeners\\Deep;\nclass Report { public function handlePaid(\\App\\Events\\Paid $event) {} public function handleSent(\\App\\Events\\Sent $event) {} public function other(\\App\\Events\\Paid $event) {} }',
  'app/Listeners/Base.php': '<?php\nnamespace App\\Listeners;\nabstract class Base { public function handle(\\App\\Events\\Paid $event) {} }',
  'app/Services/NoListener.php': '<?php\nnamespace App\\Services;\nclass NoListener { public function handle(\\App\\Events\\Paid $event) {} }',
  'app/Domain/Bills/Listeners/Book.php': '<?php\nnamespace App\\Domain\\Bills\\Listeners;\nclass Book { public function __invoke(\\App\\Events\\Paid $event) {} }',
};
const heard = async (files) => { const { model } = await project({ ...LISTENING, ...files }); return ['pay', 'send'].map((name) => model.linker.steps(`app\\shop::${name}`).filter((step) => step.kind === 'triggers').map((step) => step.to.split('\\').at(-1)).sort().join()); };
const app = (more) => ({ 'bootstrap/app.php': LISTENING['bootstrap/app.php'].replace('->create()', `${more}->create()`) });

test('listeners in app/Listeners are found by the type of the event, as Laravel does it', async () => {
  assert.deepEqual(await heard({}), ['report::handlepaid,thank::handle', 'report::handlesent,thank::handle']);
});

test('other folders replace app/Listeners, and discovery can be off', async () => {
  assert.deepEqual(await heard(app("->withEvents(discover: [__DIR__.'/../app/Domain/*/Listeners'])")), ['book::__invoke', '']);
  assert.deepEqual(await heard(app("->withEvents([app_path('Domain/Bills/Listeners'), base_path('app/Listeners/Deep')])")), ['book::__invoke,report::handlepaid', 'report::handlesent']);
  assert.deepEqual(await heard(app('->withEvents(discover: false)')), ['', '']);
  assert.deepEqual(await heard(app('->withEvents()')), ['report::handlepaid,thank::handle', 'report::handlesent,thank::handle']);
});

test('an older project finds no listeners by itself, unless its provider says so', async () => {
  const old = { 'bootstrap/app.php': '<?php\n$app = new Illuminate\\Foundation\\Application(dirname(__DIR__));\nreturn $app;\n' };
  const provider = (body) => ({ ...old, 'app/Providers/EventServiceProvider.php': `<?php\nnamespace App\\Providers;\nclass EventServiceProvider extends \\Illuminate\\Foundation\\Support\\Providers\\EventServiceProvider { ${body} }` });
  assert.deepEqual(await heard(old), ['', '']);
  assert.deepEqual(await heard(provider('protected static $shouldDiscoverEvents = true;')), ['', ''], 'Laravel ignores this in a provider of the project');
  assert.deepEqual(await heard(provider('public function shouldDiscoverEvents(): bool { return false; }')), ['', '']);
  assert.deepEqual(await heard(provider('public function shouldDiscoverEvents(): bool { return true; }')), ['report::handlepaid,thank::handle', 'report::handlesent,thank::handle']);
  assert.deepEqual(await heard(provider("public function shouldDiscoverEvents() { return true; } protected function discoverEventsWithin() { return [$this->app->path('Domain/Bills/Listeners')]; }")), ['book::__invoke', '']);
});

test('a listener can be registered with its method, and is drawn once when it is found twice', async () => {
  const provider = { 'app/Providers/EventServiceProvider.php': '<?php\nnamespace App\\Providers;\nuse App\\Events\\{Paid, Sent};\nclass EventServiceProvider {\n    protected $listen = [Paid::class => [\\App\\Listeners\\Thank::class, "App\\\\Services\\\\NoListener@handle", [\\App\\Listeners\\Deep\\Report::class, "other"]]];\n    public function boot() { \\Illuminate\\Support\\Facades\\Event::listen(Sent::class, \\App\\Listeners\\Deep\\Report::class . "@handleSent"); }\n}' };
  assert.deepEqual(await heard({ ...provider, ...app('->withEvents(discover: false)') }), ['nolistener::handle,report::other,thank::handle', 'report::handlesent']);
  assert.deepEqual(await heard(provider), ['nolistener::handle,report::handlepaid,report::other,thank::handle', 'report::handlesent,thank::handle']);
});

// ---------- abort ----------
test('abort() ends the request, also with a condition and inside a transaction', async () => {
  const { explorer } = await project({ 'app/Pay.php': `<?php
namespace App\\Services;
class PayService {
    public function __construct(private StockService $stock) {}
    public function run($bill, $user) {
        abort_if($bill->paid, 409, 'Paid already.');
        abort_unless($user->can('pay'), \\Illuminate\\Http\\Response::HTTP_FORBIDDEN);
        return DB::transaction(function () use ($bill) {
            if (! $this->stock->has($bill)) {
                abort(422, __('stock.empty'));
            }
            $this->stock->take($bill);
        });
    }
    public function closed() { $this->stock->has(1); return abort(404); }
}`, 'app/Stock.php': '<?php\nnamespace App\\Services;\nclass StockService { public function has($x) { return true; } public function take($x) {} }' });
  const { chart } = explorer.build('method app\\services\\payservice::run'), asks = chart.filter((item) => item.ask).map(({ ask, yes, bad }) => [ask, yes, bad]);
  assert.deepEqual(asks, [['$bill->paid', 'stops with 409: Paid already.', true], ["not ($user->can('pay'))", 'stops with HTTP_FORBIDDEN', true], ['! $this->stock->has($bill)', "stops with 422: __('stock.empty')", true]]);
  const end = explorer.build('method app\\services\\payservice::closed').chart.at(-1);
  assert.deepEqual([end.end, end.bad], ['stops with 404', true]);
});

// ---------- all routes ----------
test('all starting points are listed by controller, and each one opens', async () => {
  const { session: one, sent } = session(root); await one.refresh(0);
  const all = one.starts();
  assert.deepEqual(all.map(({ name, starts }) => [name, starts.map(({ title, address }) => `${title} | ${address}`)]), [
    ['OrderController', ['Cancel order | PUT /api/orders/{order}/cancel', 'Gone order | DELETE /api/orders/{order}', 'List orders | GET /api/orders']],
    ['RefundController', ['Create refund | POST /api/refunds', 'List refunds | GET /api/refunds']]]);
  assert.ok(!JSON.stringify(sent).includes('List refunds'), 'the diagram does not get the whole list');
  const [cancel, gone] = all[0].starts;
  assert.equal(cancel.id, 'app\\http\\controllers\\ordercontroller::cancel', 'a changed route opens in the review');
  assert.equal(gone.id, 'route DELETE /api/orders/{order} in routes/api.php');
  one.answer({ type: 'explore', id: gone.id }); assert.equal(sent.at(-1).flow.route, 'DELETE /api/orders/{order}');
});

test('commands and scheduled jobs are starting points too, pages of plain PHP only without routes', async () => {
  const groups = async (files) => { const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'clarimap-starts-')); test.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })); write(folder, files); const { session: one } = session(folder); await one.refresh(0); return one.starts().map(({ name }) => name); };
  assert.ok((await groups(plain)).some((name) => /^Scripts in/.test(name)));
  assert.deepEqual(await groups({ ...ROUTES, 'public/index.php': '<?php\nfoo(1);\nfunction foo($x) {}\n' }), ['Orders', 'Refunds', 'Routes without a controller']);
  const folder = ownProject(), { session: one, sent } = session(folder); await one.refresh(0);
  const list = one.starts().flatMap(({ name, starts }) => starts.map((start) => ({ ...start, name })));
  for (const start of list) { one.answer({ type: /^(method|route) /.test(start.id) ? 'explore' : 'feature', id: start.id }); assert.ok(sent.at(-1).flow, start.id); }
});

// ---------- share ----------
const shareTools = () => { globalThis.window ??= {}; require('../extension/view/draw.js'); require('../extension/view/share.js'); return window.clarimapShare; };

test('the Mermaid text of a feature has its parts, its changes and its new calls', async () => {
  const { flow } = await result, text = shareTools().mermaid(flow('Cancel order'), 'cards');
  assert.match(text, /^---\ntitle: "Cancel order: PUT \/api\/orders\/\{order\}\/cancel"\n---\nflowchart LR\n/);
  assert.match(text, /n3\["Service<br>OrderService\.cancel\(\)<br>through Orders<br>changed \+5 −1<br>deleted: OldMath\.half\(\)<br>new call: PriceMap\.price\(\)/);
  assert.match(text, /-\.-> /); assert.match(text, /linkStyle [\d,]+ stroke/); assert.match(text, /classDef changed/); assert.doesNotMatch(text, /classDef stop/);
});

test('signs that Mermaid reads as its own are written as numbers, and branches join again', () => {
  const card = { type: 'service', name: 'Pay', method: 'run()', code: ' x' }, flow = { title: 'A "b"', route: '', cards: { a: card }, chart: [{ start: 'GET /{id}' }, { ask: '$a["x"] > 1 && $b < 2; # | `y`', rows: [{ card: 'a' }] }, { ask: 'empty($c)', yes: 'throws Bad("no")', bad: true, rows: [] }, { loop: 'for each of $d', word: 'each', rows: [{ card: 'a' }], more: 2 }, { end: 'done' }] };
  const lines = shareTools().mermaid(flow, 'flowchart').split('\n').map((line) => line.trim());
  assert.ok(lines.includes('s0(["GET /#123;id#125;"])') && lines.includes('title: "A \\"b\\""'));
  assert.ok(lines.includes('s1{"$a#91;#34;x#34;#93; #62; 1 #38;#38; $b #60; 2#59; #35; #124; #96;y#96;"}'), lines.join('\n'));
  for (const line of ['s1 -->|"yes"| s1b', 's1 -->|"no"| s2', 's1b --> s2', 's2b["throws Bad(#34;no#34;)"]:::stop', 's3b["Service: Pay.run()<br>2 more"]']) assert.ok(lines.includes(line), line);
  assert.ok(!lines.includes('s2b --> s3'), 'after a stop nothing goes on');
  assert.match(shareTools().mermaid({ title: 't', cards: { a: card, b: { ...card, name: 'Job' } }, sequence: { who: ['a', 'b'], calls: [['a', 'b', 'go; #1', ''], ['a', 'b', 'queued', 'queued'], ['b', 'a', 'Order', 'back']] } }, 'sequence'), /p0->>p1: go#59; #35;1\n\s+p0-\)p1: queued\n\s+p1-->>p0: Order/);
});

// ---------- changed code that no route reaches ----------
const LONELY = {
  'composer.json': '{ "autoload": { "psr-4": { "App\\\\": "app/" } } }',
  'routes/web.php': "<?php\nRoute::get('a', [\\App\\Http\\Controllers\\AController::class, 'show']);\n",
  'app/Http/Controllers/AController.php': '<?php\nnamespace App\\Http\\Controllers;\nclass AController { public function show() { return 1; } }',
  'app/Listeners/StoreBill.php': '<?php\nnamespace App\\Listeners;\nclass StoreBill { public function __construct(private \\App\\Services\\BillService $bills) {}\n public function handle($event) { if ($this->has()) $this->bills->store(); }\n private function has() { return 1; } }',
  'app/Services/BillService.php': '<?php\nnamespace App\\Services;\nclass BillService { public function store() { return 1; } }',
  'app/Filament/BillResource.php': '<?php\nnamespace App\\Filament;\nclass BillResource extends \\Filament\\Resources\\Resource {\n public static function form($x) { return 1; }\n public static function table($x) { return 1; }\n public static function same() { return 1; } }',
  'app/Circle.php': '<?php\nnamespace App;\nclass Circle {\n public function a() { return $this->b(1); }\n public function b($x) { return $this->a(); } }',
  'app/Old.php': '<?php\nnamespace App;\nclass Old { public function gone() { return 1; } }',
  'config/shop.php': "<?php\nreturn ['open' => env_value('OPEN')];\n",
  'tests/ATest.php': '<?php\nclass ATest {}\n', 'README.md': 'one\n',
};
const lonely = async (files) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'clarimap-lonely-')); test.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(folder, 'init', '-q'); write(folder, LONELY); git(folder, 'add', '-A'); git(folder, 'commit', '-qm', 'before');
  write(folder, Object.fromEntries(Object.entries(files).map(([name, change]) => [name, typeof change === 'function' ? change(LONELY[name]) : change])));
  const { session: one, sent } = session(folder); await one.refresh(0); return { one, sent, list: one.list() };
};
const twos = (text) => text.replaceAll('return 1', 'return 2');

test('changed code without a route starts where nothing calls it any more', async () => {
  const { one, sent, list } = await lonely({ 'app/Services/BillService.php': twos, 'app/Filament/BillResource.php': (text) => text.replace('form($x) { return 1', 'form($x) { return 2').replace('table($x) { return 1', 'table($x) { return 2'), 'app/Http/Controllers/AController.php': twos });
  assert.deepEqual(list.groups.map(({ name, features }) => [name, features.map(({ title, changes }) => `${title}: ${changes.map((change) => change.name).join()}`)]), [
    ['AController', ['Show a: AController.show()']], ['Filament', ['Bill resource: BillResource.form(),BillResource.table()']], ['Listeners', ['Store bill: BillService.store()']]]);
  one.answer({ type: 'feature', id: 'starts app\\listeners\\storebill' });
  const { flow } = sent.at(-1); assert.equal(flow.cards['app\\listeners\\storebill'].method, 'handle()'); assert.equal(flow.cards['app\\services\\billservice'].state, 'changed');
  assert.match(flow.route, /^app\/Listeners\/StoreBill\.php\. No route leads here/); assert.ok(flow.chart && flow.sequence);
  one.answer({ type: 'feature', id: 'starts app\\filament\\billresource' }); // two methods of one class are one feature, and both are in the drawing
  const card = sent.at(-1).flow.cards['app\\filament\\billresource']; assert.deepEqual([card.method, card.folds], ['form()', ['app\\filament\\billresource::table']]);
  assert.ok(!one.starts().some(({ name }) => name === 'Listeners'), 'they are no routes');
});

test('methods that only call each other are a start, deleted code and settings are not', async () => {
  const { one, list } = await lonely({ 'app/Circle.php': (text) => text.replace('b(1)', 'b(2)'), 'app/Old.php': null, 'config/shop.php': (text) => text.replace('OPEN', 'SHUT') });
  assert.deepEqual(list.groups.map(({ name, features }) => [name, features.map(({ title }) => title)]), [['Other code', ['Circle']]]);
  assert.deepEqual(one.model.other.sort(), ['app\\old::gone', 'functions in config/shop.php::(script)']);
});

test('what is left out is said: only files, only tests', async () => {
  const files = await lonely({ 'README.md': 'two\n' }); assert.deepEqual([files.list.groups, files.list.other, files.list.files.length], [[], [], 1]);
  const tests = await lonely({ 'tests/ATest.php': '<?php\nclass ATest { public $x; }\n' }); assert.deepEqual([tests.list.files.length, tests.list.tests], [0, 1]);
});

// ---------- starting PHP ----------
const { wayOf, WAYS } = require('../extension/code/php');
const phpThat = (...answers) => { const asked = []; return { asked, ask: async (args) => { asked.push(args.slice(0, -2)); const answer = answers[asked.length - 1]; if (answer instanceof Error) throw answer; return answer; } }; };

test('PHP is started without its settings if it can read code that way, and else with what it needs', async () => {
  for (const [answers, way] of [[['yes'], 0], [['no', 'yes'], 1], [['no', 'Warning: Unable to load dynamic library\nno', 'yes'], 2], [['no', new Error('it stopped'), '\nWarning: old file\nyes\n'], 2]]) {
    const { asked, ask } = phpThat(...answers);
    assert.deepEqual(await wayOf('php', ask), WAYS[way]); assert.deepEqual(asked, WAYS.slice(0, way + 1));
  }
});

test('a PHP that can not read code is named, and a program that is not PHP is not blamed for it', async () => {
  await assert.rejects(wayOf('php', phpThat('no', 'no', 'no').ask), /^Error: This PHP has no "tokenizer" extension/);
  await assert.rejects(wayOf('php', phpThat(new Error('bad option -n'), new Error('two'), new Error('three')).ask), /^Error: bad option -n$/);
  const missing = Object.assign(new Error('spawn nophp ENOENT'), { code: 'ENOENT' }), { asked, ask } = phpThat(missing);
  await assert.rejects(wayOf('nophp', ask), missing); assert.equal(asked.length, 1);
});

test('the real PHP is asked once, and again after another one was chosen or it failed', async () => {
  const index = new Index(), way = index.way(); assert.equal(index.way(), way); assert.ok(WAYS.includes(await way));
  index.php = 'no-such-php'; await assert.rejects(index.way(), { code: 'ENOENT' });
  const again = index.way(); assert.notEqual(again, way); await assert.rejects(again, { code: 'ENOENT' });
  index.php = 'php'; assert.ok(WAYS.includes(await index.way()));
});
