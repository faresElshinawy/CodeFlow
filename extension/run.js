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

/** A program that answers every line it gets with one line. */
class Talk {
  constructor(program, args, { cwd, env, signal, timeout = 60000 } = {}) {
    Object.assign(this, { program, timeout, waiting: [], rest: [], problems: [] });
    const child = this.child = spawn(program, args, { cwd, env: { ...process.env, ...env }, windowsHide: true, signal });
    child.stdout.on('data', (part) => this.hear(part));
    child.stderr.on('data', (part) => this.problems.push(part));
    child.stdin.on('error', () => {});
    child.on('error', (error) => this.fail(error));
    child.on('close', (code) => this.fail(Object.assign(new Error(Buffer.concat(this.problems).toString().trim() || `${program} stopped with code ${code}`), { code })));
  }

  hear(part) {
    for (let end; (end = part.indexOf(10)) >= 0; part = part.subarray(end + 1)) {
      const line = Buffer.concat([...this.rest, part.subarray(0, end)]).toString();
      this.rest = [];
      this.waiting.shift()?.resolve(line);
    }
    if (part.length) this.rest.push(part);
  }

  fail(error) { this.error ??= error; for (const one of this.waiting.splice(0)) one.reject(this.error); }

  ask(line) {
    if (this.error) return Promise.reject(this.error);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.fail(new Error(`${this.program} took too long and was stopped`)); this.child.kill(); }, this.timeout), stop = (then) => (value) => { clearTimeout(timer); then(value); };
      this.waiting.push({ resolve: stop(resolve), reject: stop(reject) });
      this.child.stdin.write(`${line}\n`);
    });
  }

  end() { this.child.stdin.end(); }
}

module.exports = { run, Talk };
