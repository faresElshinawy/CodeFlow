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

  exists(commit, signal) { return this.id(commit, signal).then(Boolean); }

  /** The full ID of a commit, tag or branch, or null. What a user typed can never act as an option of Git. */
  async id(name, signal) {
    if (typeof name !== 'string' || !name.trim() || /[\s\0]/.test(name.trim())) return null;
    const answer = await this.git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${name.trim()}^{commit}`], { signal }).catch((error) => { if (signal?.aborted) throw error; return ''; });
    return /^[0-9a-f]{40,64}$/.exec(answer.toString().trim())?.[0] ?? null;
  }

  async emptyTree(signal) { return (await this.git(['hash-object', '-t', 'tree', '--stdin'], { signal, input: '' })).toString().trim(); }

  commonCommit(a, b, signal) { return this.git(['merge-base', a, b], { signal }).then((answer) => answer.toString().trim(), (error) => { if (error.code === 1) return null; throw error; }); }

  /** The newest commits, or those before `at` (a full ID). */
  async commits({ at = 'HEAD', most = 200, signal } = {}) {
    const answer = await this.git(['log', `--max-count=${most}`, '-z', '--format=%H%x1f%h%x1f%s%x1f%an%x1f%ar%x1f%p', at, '--'], { signal });
    return list(answer).map((line) => { const [id, short, subject, author, when, parents] = line.split('\x1f'); return { id, short, subject, author, when, merge: parents.includes(' ') }; });
  }

  /** Branches, the ones that were used last first. */
  async branches(signal) {
    const answer = await this.git(['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)%1f%(HEAD)%1f%(committerdate:relative)%1f%(symref)', 'refs/heads', 'refs/remotes'], { signal });
    return answer.toString().split('\n').filter(Boolean).map((line) => line.split('\x1f')).filter(([, , , link]) => !link).map(([name, head, when]) => ({ name, current: head === '*', when }));
  }

  /**
   * @param from the commit to compare with: HEAD, or HEAD^ to include the last commit (of a merge: its first parent)
   * @param to   the full ID of the newer version, or null for the files on disk
   * @returns [{ path, oldPath, state: new|changed|deleted, test, binary, oldText, newText, staged, unstaged, untracked, missing }]
   */
  async changes(from = 'HEAD', to = null, signal) {
    if (to) return this.between(from, to, signal);
    const hasCommit = await this.exists(from, signal);
    const [prefix, differences, untracked, unstaged, staged] = await Promise.all([
      this.git(['rev-parse', '--show-prefix'], { signal }),
      hasCommit ? this.git(['diff', '--name-status', '-z', '-M', '--no-ext-diff', '--relative', from, '--', '.'], { signal }) : this.git(['ls-files', '-z', '--cached'], { signal }),
      this.git(['ls-files', '-z', '--others', '--exclude-standard'], { signal }),
      this.git(['diff', '--name-only', '-z', '--no-ext-diff', '--relative', '--', '.'], { signal }),
      this.git(['diff', '--cached', '--name-only', '-z', '--no-ext-diff', '--relative', '--', '.'], { signal }),
    ]).then((answers) => [answers[0], answers[1], ...answers.slice(2).map((answer) => new Set(list(answer)))]);
    const files = [...untracked].map((file) => ({ path: file, oldPath: file }));
    if (hasCommit) files.push(...this.renames(differences));
    else files.push(...list(differences).map((file) => ({ path: file, oldPath: file })));

    const top = prefix.toString().trim();
    const old = hasCommit ? await this.show(from, files.map((file) => top + file.oldPath), signal) : [];
    const found = await Promise.all(files.map(async (file, index) => {
      const now = await fs.readFile(path.join(this.root, file.path)).catch(() => undefined), both = this.compare(file, old[index], now);
      return both && {
        ...both,
        staged: staged.has(file.path), unstaged: unstaged.has(file.path) || untracked.has(file.path), untracked: untracked.has(file.path), missing: !now,
      };
    }));
    return found.filter(Boolean).sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  /** The differences between two commits. */
  async between(from, to, signal) {
    const [prefix, differences] = await Promise.all([this.git(['rev-parse', '--show-prefix'], { signal }), this.git(['diff', '--name-status', '-z', '-M', '--no-ext-diff', '--relative', from, to, '--', '.'], { signal })]);
    const top = prefix.toString().trim(), files = this.renames(differences);
    const [old, now] = await Promise.all([this.show(from, files.map((file) => top + file.oldPath), signal), this.show(to, files.map((file) => top + file.path), signal)]);
    return files.map((file, index) => this.compare(file, old[index], now[index])).filter(Boolean).sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  /** Reads the answer of `git diff --name-status -z`. */
  renames(answer) {
    const parts = list(answer), files = [];
    for (let index = 0; index < parts.length;) {
      const code = parts[index++], oldPath = parts[index++], file = /^[RC]/.test(code) ? parts[index++] : oldPath;
      files.push({ path: file, oldPath });
    }
    return files;
  }

  compare(file, before, now) {
    if (!now && !before) return null;
    const [oldText, newText] = [before && asText(before), now && asText(now)], binary = oldText === null || newText === null;
    return { ...file, state: !before ? 'new' : !now ? 'deleted' : 'changed', test: isTest(file.path), binary, oldText, newText, ...(binary && { oldId: idOf(before), newId: idOf(now) }) };
  }

  /**
   * The PHP files of a commit: { files, texts }. Most are the same on disk, so only the others are read from Git.
   * @param wanted (path) -> is it needed?
   */
  async phpFilesAt(commit, wanted, signal) {
    const [prefix, tree, differ] = await Promise.all([
      this.git(['rev-parse', '--show-prefix'], { signal }), this.git(['ls-tree', '-r', '-z', '--name-only', commit], { signal }),
      this.git(['diff', '--name-only', '-z', '--no-ext-diff', '--no-renames', '--relative', commit, '--', '.'], { signal }),
    ]);
    const files = list(tree).filter(wanted), other = new Set(list(differ)), changed = files.filter((file) => other.has(file));
    const found = await this.show(commit, changed.map((file) => prefix.toString().trim() + file), signal);
    return { files, texts: new Map(changed.map((file, index) => [file, found[index] ? asText(found[index]) : null])) };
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

  /** One file of a commit as text, or null. */
  async fileAt(commit, file) {
    const top = (await this.git(['rev-parse', '--show-prefix'])).toString().trim(), [found] = await this.show(commit, [top + file]);
    return found ? asText(found) : null;
  }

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
