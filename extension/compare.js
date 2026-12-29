// What is compared with what. A comparison is what the user chose, for example { kind: 'commit', commit: '4f2a...' }.
//   now     the last commit      -> the files on disk
//   last    the commit before it -> the files on disk
//   commit  its first parent     -> the commit
//   branch  where it left `base` -> its newest commit
// `resolve` turns it into two versions: { from, to } are full IDs, and `to` is null for the files on disk.

const NOW = { kind: 'now' };

/** Notes that were written on an old version belong to it. Null: they belong to the files on disk. */
const versionKey = (compare) => (compare.kind === 'commit' ? compare.commit : compare.kind === 'branch' ? `branch ${compare.branch}` : null);

async function resolve(repository, compare, signal) {
  if (compare.kind === 'now') return { from: 'HEAD', to: null, label: 'Uncommitted changes' };
  if (compare.kind === 'last') return { from: 'HEAD^', to: null, label: 'Last commit and uncommitted' };
  if (compare.kind === 'commit') {
    const [found] = await repository.commits({ at: compare.commit, most: 1, signal });
    return { from: await repository.id(`${compare.commit}^1`, signal) ?? await repository.emptyTree(signal), to: compare.commit, label: `Commit ${found.short}: ${found.subject}`, detail: `${found.author}, ${found.when}` };
  }
  const [branch, base] = [await repository.id(compare.branch, signal), await repository.id(compare.base, signal)];
  if (!branch || !base) throw new Error(`The branch ${branch ? compare.base : compare.branch} is not there any more.`);
  const start = await repository.commonCommit(branch, base, signal);
  if (!start) throw new Error(`${compare.branch} and ${compare.base} have no commit in common.`);
  return { from: start, to: branch, label: `${compare.branch}, since ${compare.base}`, detail: 'Committed changes only' };
}

module.exports = { NOW, resolve, versionKey };
