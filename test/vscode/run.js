// Starts a separate VS Code with an empty profile on the invented shop, and runs suite.js inside it.
// node test/vscode/run.js "<path to Code.exe>"
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync, spawnSync } = require('child_process');
const { before, after } = require('../shop');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'clarimap ')), root = path.join(base, 'my shop'); // with spaces on purpose
const write = (files) => { for (const [name, text] of Object.entries(files)) { const file = path.join(root, name); if (text === null) fs.rmSync(file); else { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); } } };
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: root, stdio: 'pipe' });
fs.mkdirSync(root);
git('init', '-q'); git('config', 'core.autocrlf', 'false');
write({ ...before, '.vscode/settings.json': '{ "clarimap.phpPath": "C:/not/the/users/choice.exe", "git.discardUntrackedChangesToTrash": false }' });
git('add', '-A'); git('commit', '-qm', 'before');
write(after);

const logFile = process.env.CLARIMAP_LOG ?? path.join(base, 'log.txt'), log = fs.openSync(logFile, 'w'); // VS Code can write a lot
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
const began = Date.now(), done = spawnSync(process.argv[2], [root, `--extensionDevelopmentPath=${path.resolve(__dirname, '../../extension')}`, `--extensionTestsPath=${path.join(__dirname, 'suite.js')}`,
  `--user-data-dir=${path.join(base, 'profile')}`, `--extensions-dir=${path.join(base, 'extensions')}`, '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-gpu', '--disable-updates', ...process.argv.slice(3)], { env: { ...env, CLARIMAP_RESULT: path.join(base, 'result.txt') }, timeout: 180000, stdio: ['ignore', log, log] });
if (done.error) console.log(`VS Code: ${done.error.message}`);
const result = fs.existsSync(path.join(base, 'result.txt')) ? fs.readFileSync(path.join(base, 'result.txt'), 'utf8') : '', whole = result && !/: did not finish$/m.test(result);
if (!whole) console.log(`FAIL the window ended after ${Math.round((Date.now() - began) / 1000)} seconds with code ${done.status}, before all checks were done. Was it closed?`);
console.log(result || `no result. The log starts with:\n${fs.readFileSync(logFile, 'utf8').slice(0, 2000)}`);
fs.closeSync(log);
const endless = fs.readFileSync(logFile).includes('Maximum call stack');
console.log(endless ? 'FAIL VS Code called itself without end, see the log' : 'ok   no endless calls in the log of VS Code');
try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { console.log(`left behind: ${base}`); }
process.exitCode = done.status || endless || !whole ? 1 : 0;
