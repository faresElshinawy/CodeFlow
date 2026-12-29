// Which files differ between a commit and the files on disk, with both texts.

const fs = require('fs/promises'), path = require('path'), { createHash } = require('crypto');
const { run } = require('./run');
const { isTest } = require('./code/files');

const MAX_SIZE = 2 * 1024 * 1024;
const asText = (buffer) => (buffer.length > MAX_SIZE || buffer.includes(0) ? null : buffer.toString('utf8'));
const idOf = (buffer) => buffer && createHash('sha1').update(buffer).digest('hex');
const list = (buffer) => buffer.toString().split('\0').filter(Boolean);

class Repository {
  constructor(root, git = 'git') { this.root = root; this.program = git; }

  /** Reads only, and without the lock that could get in the way of the user's own Git commands. */
  git(args, options) { return run(this.program, args, { cwd: this.root, env: { GIT_OPTIONAL_LOCKS: '0' }, ...options }); }

  exists(commit, signal) { return this.git(['rev-parse', '--verify', '--quiet', `${commit}^{commit}`], { signal }).then(() => true, () => false); }

  /**
   * @param from the commit to compare with: HEAD, or HEAD^ to include the last commit (of a merge: its first parent)
   * @returns [{ path, oldPath, state: new|changed|deleted, test, binary, oldText, newText, staged, unstaged, untracked, missing }]
   */
  async changes(from = 'HEAD', signal) {
    const hasCommit = await this.exists(from, signal);
    const [prefix, differences, untracked, unstaged, staged] = await Promise.all([
      this.git(['rev-parse', '--show-prefix'], { signal }),
      hasCommit ? this.git(['diff', '--name-status', '-z', '-M', '--no-ext-diff', '--relative', from, '--', '.'], { signal }) : this.git(['ls-files', '-z', '--cached'], { signal }),
      this.git(['ls-files', '-z', '--others', '--exclude-standard'], { signal }),
      this.git(['diff', '--name-only', '-z', '--no-ext-diff', '--relative', '--', '.'], { signal }),
      this.git(['diff', '--cached', '--name-only', '-z', '--no-ext-diff', '--relative', '--', '.'], { signal }),
    ]).then((answers) => [answers[0], answers[1], ...answers.slice(2).map((answer) => new Set(list(answer)))]);
    const files = [...untracked].map((file) => ({ path: file, oldPath: file }));
    if (hasCommit) {
      const parts = list(differences);
      for (let index = 0; index < parts.length;) {
        const code = parts[index++], oldPath = parts[index++], file = /^[RC]/.test(code) ? parts[index++] : oldPath;
        files.push({ path: file, oldPath });
      }
    } else files.push(...list(differences).map((file) => ({ path: file, oldPath: file })));

    const top = prefix.toString().trim();
    const old = hasCommit ? await this.show(from, files.map((file) => top + file.oldPath), signal) : [];
    const found = await Promise.all(files.map(async (file, index) => {
      const now = await fs.readFile(path.join(this.root, file.path)).catch(() => undefined), before = old[index];
      if (!now && !before) return null;
      const [oldText, newText] = [before && asText(before), now && asText(now)];
      return {
        ...file, state: !before ? 'new' : !now ? 'deleted' : 'changed', test: isTest(file.path), binary: oldText === null || newText === null, oldText, newText,
        ...((oldText === null || newText === null) && { oldId: idOf(before), newId: idOf(now) }),
        staged: staged.has(file.path), unstaged: unstaged.has(file.path) || untracked.has(file.path), untracked: untracked.has(file.path), missing: !now,
      };
    }));
    return found.filter(Boolean).sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  /** The files as they were in a commit. A file that was not there gives undefined. */
  async show(commit, files, signal) {
    if (!files.length) return [];
    const answer = await this.git(['cat-file', '--batch'], { signal, input: files.map((file) => `${commit}:${file}\n`).join('') });
    let at = 0;
    return files.map(() => {
      const end = answer.indexOf(10, at), head = answer.toString('utf8', at, end).split(' ');
      at = end + 1;
      if (head.at(-2) !== 'blob') return undefined; // "missing"
      const size = Number(head.at(-1)), content = answer.subarray(at, at + size);
      at += size + 1;
      return content;
    });
  }

  /** Is the folder in a Git repository? Without one, code can be drawn but there are no changes. */
  hasGit(signal) { return this.git(['rev-parse', '--is-inside-work-tree'], { signal }).then((answer) => answer.toString().trim() === 'true', () => false); }

  async phpFiles(signal, hasGit = true) {
    if (hasGit) return [...new Set(list(await this.git(['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.php', '*.inc'], { signal })))];
    const found = [], walk = async (folder) => {
      signal?.throwIfAborted();
      const inside = await fs.readdir(path.join(this.root, folder), { withFileTypes: true }).catch(() => []);
      await Promise.all(inside.map((one) => {
        const name = folder ? `${folder}/${one.name}` : one.name;
        if (one.isDirectory()) return /^(vendor|node_modules|\..*)$/.test(one.name) ? null : walk(name);
        if (one.isFile() && /\.(php|inc)$/.test(one.name)) found.push(name);
      }));
    };
    await walk('');
    return found;
  }
}

module.exports = { Repository };
