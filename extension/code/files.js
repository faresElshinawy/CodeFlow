// Which PHP files belong to a project, and which file a written path means.

const isTest = (file) => /(^|\/)tests?\//i.test(file) || /Test\.php$/.test(file);
const NOT_OURS = /(^|\/)(vendor|node_modules|storage|bootstrap\/cache)\/|(^|\/)\.|(^|\/)_ide_helper[^/]*\.php$|\.blade\.php$/;

/** @param exclude folders the user does not want to see, such as "legacy" or "app/Old" */
const isRead = (file, exclude = []) => /\.(php|inc)$/.test(file) && !NOT_OURS.test(file) && !isTest(file) && !exclude.some((folder) => `/${file}`.includes(`/${folder.replace(/^\/|\/$/g, '')}/`));

/** Folders that only hold settings and texts: code in them is no page of its own. */
const isSettings = (file) => /(^|\/)(config|lang|database|migrations)\//i.test(file);

const folderOf = (file) => file.slice(0, file.lastIndexOf('/') + 1);
const tidy = (path) => { const parts = []; for (const part of path.split('/')) if (part === '..') { if (!parts.length) return null; parts.pop(); } else if (part && part !== '.') parts.push(part); return parts.join('/'); };
const shared = (a, b) => { const [x, y] = [a.split('/'), b.split('/')]; let same = 0; while (same < x.length - 1 && x[same] === y[same]) same++; return same; };

/** Finds the file that a path in the code means: from the file's own folder, from the project folder, or the nearest one. */
class Paths {
  constructor(files) {
    this.known = new Map(); this.byName = new Map();
    for (const file of files) { const lower = file.toLowerCase(), name = lower.slice(lower.lastIndexOf('/') + 1); this.known.set(lower, file); this.byName.set(name, [...(this.byName.get(name) ?? []), file]); }
  }

  find(from, written) {
    const inModule = written[0] === '~', path = written.toLowerCase().replace(/\\/g, '/').replace(/^~/, '');
    if (!inModule) for (const start of [folderOf(from.toLowerCase()), '']) { const whole = tidy(start + path), found = whole && this.known.get(whole); if (found && found !== from) return found; }
    const end = `/${path.replace(/^(\.*\/)+/, '')}`, name = end.slice(end.lastIndexOf('/') + 1);
    const near = (this.byName.get(name) ?? []).filter((file) => file !== from && `/${file.toLowerCase()}`.endsWith(end)).map((file) => ({ file, near: shared(from, file) })).sort((a, b) => b.near - a.near);
    return near.length && (near.length === 1 || near[0].near > near[1].near) ? near[0].file : null; // two are as near: that is no answer
  }
}

module.exports = { isTest, isRead, isSettings, Paths, shared };
