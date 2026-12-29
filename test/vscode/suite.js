// Runs inside VS Code.
const vscode = require('vscode'), assert = require('assert'), fs = require('fs'), path = require('path');

const until = async (what, check) => { for (let tries = 0; tries < 200; tries++) { const found = await check(); if (found) return found; await new Promise((resolve) => setTimeout(resolve, 100)); } throw new Error(`waited too long for: ${what}`); };

exports.run = async () => {
  const lines = [], save = (line) => fs.writeFileSync(process.env.CODE_FLOW_RESULT, [...lines, line].join('\n'));
  const step = async (name, work) => {
    save(`FAIL ${name}: did not finish`);
    try { await work(); lines.push(`ok   ${name}`); } catch (error) { lines.push(`FAIL ${name}: ${error.message}`); }
    save('');
  };
  const extension = vscode.extensions.getExtension('faresElshinawy.code-flow'), root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const { current } = await extension.activate();
  let session, receive;

  await step('the command opens the panel', async () => {
    await vscode.commands.executeCommand('codeFlow.show');
    ({ session, receive } = await until('the panel', current));
  });
  await step('the screen starts under its security policy and asks for the first feature', () => until('a flow', () => session.flow?.title === 'Cancel'));
  await step("a php path in the project's own settings is ignored", () => { assert.equal(session.index.php, 'php'); assert.ok(session.model.listed.length); });
  await step('open file goes to the line of the method', async () => {
    await receive({ type: 'open', card: 'app\\services\\orderservice' });
    const editor = vscode.window.activeTextEditor;
    assert.equal(path.basename(editor.document.fileName), 'OrderService.php');
    assert.match(editor.document.lineAt(editor.selection.start.line).text, /function cancel/);
  });
  await step('open diff shows the old and the new file', async () => {
    await receive({ type: 'compare', card: 'app\\services\\orderservice' });
    const input = await until('the diff', () => { const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input; return tab instanceof vscode.TabInputTextDiff && tab; });
    assert.match((await vscode.workspace.openTextDocument(input.original)).getText(), /OldMath::half/);
    assert.doesNotMatch((await vscode.workspace.openTextDocument(input.modified)).getText(), /OldMath::half/);
  });
  await step('a deleted file opens as it was', async () => {
    await receive({ type: 'open', card: 'app\\services\\oldmath::half' });
    assert.match(vscode.window.activeTextEditor.document.getText(), /class OldMath/);
  });
  await step('a link opens the line behind it', async () => {
    const link = session.flow.links.findIndex((one) => one.kind === 'saves');
    await receive({ type: 'open', link, at: 0 });
    assert.match(vscode.window.activeTextEditor.document.lineAt(vscode.window.activeTextEditor.selection.start.line).text, /->update\(/);
  });
  await step('a file with spaces in its name opens', async () => {
    await receive({ type: 'open', file: session.model.files.findIndex((file) => file.path.includes(' ')), version: session.turn });
    assert.match(vscode.window.activeTextEditor.document.fileName, /Names with spaces\.php$/);
  });
  await step('a folder of the Explorer is drawn', async () => {
    await vscode.commands.executeCommand('codeFlow.showPlace', vscode.Uri.file(path.join(root, 'app', 'Services')));
    await until('the folder', () => session.flow?.id === 'folder app/Services');
  });
  await step('the method at the cursor is drawn', async () => {
    const editor = await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, 'app/Services/PriceMap.php'))), line = editor.document.getText().split('\n').findIndex((text) => text.includes('function price'));
    editor.selection = new vscode.Selection(line, 0, line, 0);
    await vscode.commands.executeCommand('codeFlow.showMethod');
    await until('the method', () => session.flow?.id === 'method app\\services\\pricemap::price');
  });
  await step('the new commands are in the menus', async () => {
    const all = await vscode.commands.getCommands(true);
    for (const name of ['show', 'choose', 'showPlace', 'showMethod']) assert.ok(all.includes(`codeFlow.${name}`), name);
  });
  await step('saving a file refreshes the diagram', async () => {
    const file = vscode.Uri.file(path.join(root, 'app/Models/Customer.php')), document = await vscode.workspace.openTextDocument(file), edit = new vscode.WorkspaceEdit();
    edit.replace(file, new vscode.Range(0, 0, document.lineCount, 0), document.getText().replace('return "x"', 'return "y"'));
    await vscode.workspace.applyEdit(edit); await document.save();
    await until('the new change', () => session.model.changed.has('app\\models\\customer::label'));
    await until('the flow', () => session.flow);
  });
  await step('a change made outside VS Code refreshes it too', async () => {
    fs.appendFileSync(path.join(root, 'docs/orders.yaml'), 'more: 1\n');
    await until('the new text', () => session.model.files.find((file) => file.path === 'docs/orders.yaml')?.newText.includes('more'));
  });
  await step('closing the panel stops everything', async () => { current().panel.dispose(); assert.equal(current(), null); });
  await step('a folder can be drawn with the panel closed', async () => {
    await vscode.commands.executeCommand('codeFlow.showPlace', vscode.Uri.file(path.join(root, 'app', 'Models')));
    await until('the folder', () => current()?.session.flow?.id === 'folder app/Models');
    current().panel.dispose();
  });

  if (lines.some((line) => line.startsWith('FAIL'))) throw new Error('see the result');
};
