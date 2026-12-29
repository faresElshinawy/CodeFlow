const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const { Repository } = require('../extension/changes'), { Index } = require('../extension/code/index'), { Session } = require('../extension/session');
const { Explorer, layout } = require('../extension/code/explore');
const { analyse } = require('../extension/code/features'), { FlowBuilder, TYPES } = require('../extension/code/flow'), { diffRows, count, shorten } = require('../extension/code/diff');
const { before, after } = require('./shop');

const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
const write = (root, files) => { for (const [name, text] of Object.entries(files)) { const file = path.join(root, name); if (text === null) fs.rmSync(file); else { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); } } };
const shop = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'code-flow-test-'));
  test.after(() => fs.rmSync(root, { recursive: true, force: true }));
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
  assert.deepEqual([...model.features.values()].map((feature) => `${feature.route.verb} ${feature.route.uri} ${feature.title}`), [
    'PUT /api/orders/{order}/cancel Cancel', 'GET /api/orders Index', 'DELETE /api/orders/{order} Gone', 'GET /api/refunds Index', 'POST /api/refunds Store']);
});

test('a route to a method that does not exist is marked', async () => {
  const { flow } = await result;
  assert.equal(flow('Gone').cards.route.missing, 'OrderController.gone()');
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
  const flow = (await result).flow('Cancel');
  const names = flow.columns.map((ids) => ids.map((id) => `${flow.cards[id].name}.${flow.cards[id].method}`));
  assert.deepEqual(names, [['api.php:6.PUT /api/orders/{order}/cancel', 'CancelOrder.rules()'], ['OrderController.cancel()'], ['OrderService.cancel()'], ['OrderResource.toArray()', 'Order.update()', 'RefundPayment.handle()', 'TellCustomer.handle()']]);
  assert.deepEqual(flow.links.map((link) => link.kind), ['handles', 'handles', 'calls', 'answers', 'saves', 'queues', 'triggers']);
  const service = flow.cards['app\\services\\orderservice'];
  assert.deepEqual([service.state, service.added, service.removed, service.via], ['changed', 5, 1, 'Orders']);
  assert.ok(service.folds.includes('app\\services\\pricemap::price'));
});

test('removed code is shown under the card that used it', async () => {
  const flow = (await result).flow('Cancel'), card = flow.cards['app\\services\\oldmath::half'];
  assert.ok(flow.cards['app\\services\\orderservice'].deep.includes('app\\services\\oldmath::half'));
  assert.equal(card.state, 'deleted');
  assert.equal(card.gone, true);
});

test('every change is in the list: a feature, shared code or other changes', async () => {
  const { model } = await result;
  assert.deepEqual(model.listed.map((feature) => feature.title), ['Cancel']);
  assert.deepEqual(model.other, ['functions in app/names with spaces.php::spaced', 'app\\services\\newthing::danger']);
  assert.deepEqual(model.otherFiles.map((file) => file.path), ['docs/orders.yaml']);
  assert.equal(model.tests, 1);
  for (const key of model.changed.keys()) assert.ok(model.other.includes(key) || model.shared.some((one) => one.key === key) || model.listed.some((feature) => feature.reach.has(key)) || model.changed.get(key).uses > 0, key);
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
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'code-flow-test-'));
  test.after(() => fs.rmSync(other, { recursive: true, force: true }));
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
  assert.equal(flow.title, 'Cancel');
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
  for (const nothing of ['', 'docs', '../secret', 'app/Serv']) assert.equal(one.find(nothing), null, nothing);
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

const session = (folder, php = 'php', wait = 20) => { const sent = []; return { sent, session: new Session(new Repository(folder), php, (message) => sent.push(message), wait) }; };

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
  const { sent, session: one } = session(shop(), 'php', 200), start = Date.now();
  while (Date.now() - start < 1500) { one.refresh(undefined, 400); await new Promise((resolve) => setTimeout(resolve, 40)); }
  one.stop();
  assert.ok(sent.some((message) => message.type === 'busy'), 'nothing was read');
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
