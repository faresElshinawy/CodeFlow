const { spawn } = require('child_process');

/** Runs a program without a shell. Rejects with the program's own message. */
function run(program, args, { cwd, input, env, signal, timeout = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, env: { ...process.env, ...env }, windowsHide: true, signal });
    const timer = setTimeout(() => child.kill(), timeout);
    const out = [], problems = [];
    child.stdout.on('data', (part) => out.push(part));
    child.stderr.on('data', (part) => problems.push(part));
    child.stdin.on('error', () => {}); // the program ended before it had read everything; `close` reports why
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve(Buffer.concat(out));
      reject(Object.assign(new Error(Buffer.concat(problems).toString().trim() || (code === null ? `${program} took too long and was stopped` : `${program} stopped with code ${code}`)), { code }));
    });
    child.stdin.end(input);
  });
}

module.exports = { run };
