// Stage and discard, for whole files, through VS Code's own Git support. Discard is the only thing here that can lose work.

const path = require('path');

const lines = (count) => `${count} changed ${count === 1 ? 'line' : 'lines'}`;

/** Why a file cannot be staged or discarded, or null. */
function refusal(file, from) {
  if (from !== 'HEAD') return 'Choose "Uncommitted changes" at the top first.';
  if (!file.unstaged) return 'Everything in this file is staged. Unstage it first.';
  return null;
}

/** What discarding would lose, read at this moment and not from the screen. */
async function losing(repository, file) {
  if (file.untracked) return { text: `The new file is deleted: ${lines(file.rows.length)}. By default VS Code puts it in the Recycle Bin.`, button: 'Delete file' };
  const [added, removed] = (await repository.git(['diff', '--numstat', '--no-ext-diff', '--', file.path])).toString().split('\t');
  if (file.missing) return { text: 'The deleted file comes back as it was.', button: 'Bring file back' };
  const count = Number(added) + Number(removed), many = file.methods.length;
  const what = Number.isNaN(count) ? 'all its changes' : lines(count);
  return { text: `You lose ${what}${file.staged ? '. The staged part stays' : many ? `, in ${many} changed ${many === 1 ? 'method' : 'methods'}` : ''}. This cannot be undone.`, button: 'Discard changes' };
}

/**
 * @param git        VS Code's repository
 * @param confirm    (title, text, button) -> true if the user agrees
 * @param isUnsaved  (full path) -> does an editor hold text that is not saved?
 */
async function discard({ git, repository, file, from, confirm, isUnsaved }) {
  const no = refusal(file, from);
  if (no) return no;
  const full = path.join(repository.root, file.path);
  if (isUnsaved(full)) return `${path.basename(full)} has text that is not saved. Save or close it first.`;
  const { text, button } = await losing(repository, file);
  if (!(await confirm(`Discard ${file.path}?`, text, button))) return null;
  if (isUnsaved(full)) return `${path.basename(full)} was changed in the meantime. Nothing was discarded.`;
  await git.status(); // VS Code only acts on files that it knows as changed
  await git.clean([full]);
  return null;
}

async function stage({ git, repository, file, from }) {
  const no = refusal(file, from);
  if (no) return no;
  await git.add([path.join(repository.root, file.path)]);
  return null;
}

module.exports = { stage, discard, refusal };
