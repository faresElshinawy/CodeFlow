// The search boxes for a commit and for a branch.

const vscode = require('vscode');

/** A box that also takes what is typed, when nothing in the list fits. Gives an item, { typed } or undefined. */
function box({ title, placeholder, items, typed }) {
  return new Promise((done) => {
    const pick = vscode.window.createQuickPick();
    Object.assign(pick, { title, placeholder, items, matchOnDescription: true, matchOnDetail: true });
    const own = () => {
      const text = pick.value.trim(), low = text.toLowerCase();
      const fits = !text || items.some((item) => `${item.label} ${item.description ?? ''} ${item.detail ?? ''}`.toLowerCase().includes(low));
      pick.items = !typed || fits ? items : [{ label: `$(git-commit) Use "${text}"`, description: typed, alwaysShow: true, typed: text }, ...items];
    };
    pick.onDidChangeValue(own);
    pick.onDidAccept(() => { done(pick.selectedItems[0]); pick.hide(); });
    pick.onDidHide(() => { done(undefined); pick.dispose(); });
    pick.show();
  });
}

/** @returns { kind: 'commit', commit } or undefined */
async function pickCommit(repository) {
  const commits = await repository.commits().catch(() => []);
  if (!commits.length) return void vscode.window.showInformationMessage('This project has no commits yet.');
  const picked = await box({
    title: 'Show the changes of one commit', placeholder: 'Search by message, author or ID, or paste any commit ID or tag', typed: 'commit ID, tag or branch',
    items: commits.map((commit) => ({ label: `${commit.merge ? '$(git-merge)' : '$(git-commit)'} ${commit.subject}`, description: `${commit.short}  ${commit.author}, ${commit.when}`, detail: undefined, commit: commit.id })),
  });
  if (!picked) return undefined;
  const commit = picked.commit ?? await repository.id(picked.typed);
  if (!commit) return void vscode.window.showWarningMessage(`This project has no commit "${picked.typed}".`);
  return { kind: 'commit', commit };
}

/** @returns { kind: 'branch', branch, base } or undefined */
async function pickBranch(repository) {
  const branches = await repository.branches();
  if (branches.length < 2) return void vscode.window.showInformationMessage('This project has only one branch, so there is nothing to compare it with.');
  const item = ({ name, current, when }) => ({ label: `$(git-branch) ${name}`, description: `${current ? 'your branch, ' : ''}${when}`, name });
  const first = [...branches].sort((a, b) => b.current - a.current);
  const branch = await box({ title: 'Show the changes of a branch (1 of 2)', placeholder: 'Which branch?', items: first.map(item) });
  if (!branch) return undefined;
  const usual = ['develop', 'main', 'master', 'origin/develop', 'origin/main', 'origin/master'], rank = ({ name }) => { const at = usual.indexOf(name); return at < 0 ? usual.length : at; };
  const others = branches.filter(({ name }) => name !== branch.name).sort((a, b) => rank(a) - rank(b));
  const base = await box({ title: `Show the changes of ${branch.name} (2 of 2)`, placeholder: 'Since it left which branch?', items: others.map(item) });
  return base && { kind: 'branch', branch: branch.name, base: base.name };
}

module.exports = { pickCommit, pickBranch };
