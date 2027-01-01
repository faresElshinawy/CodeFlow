// How to start PHP so that it can read code. Without its settings (-n) there is no debugger and nothing is loaded before the
// script. But on Ubuntu and Debian the part that splits code into words, "tokenizer", is a file that only the settings load.

const { run } = require('../run');

const ASK = "echo extension_loaded('tokenizer') ? 'yes' : 'no';";
const WAYS = [
  ['-n'],
  ['-n', '-d', 'extension=tokenizer'],
  ['-d', 'auto_prepend_file=', '-d', 'auto_append_file='], // with the settings, wherever they find it
];

/**
 * The first way in which this PHP can read code, as its arguments. Rejects if there is none.
 * @param ask runs PHP with these arguments and gives what it says
 */
async function wayOf(php, ask = (args) => run(php, args, { env: { XDEBUG_MODE: 'off' } })) {
  let problem = null, answered = false;
  for (const way of WAYS) {
    try {
      const said = String(await ask([...way, '-r', ASK]));
      if (/yes\s*$/.test(said)) return way; // a warning about something else may stand before it
      answered ||= /no\s*$/.test(said);
    } catch (error) {
      if (error.code === 'ENOENT') throw error; // there is no such program
      problem ??= error;
    }
  }
  if (!answered && problem) throw problem;
  throw new Error('This PHP has no "tokenizer" extension, and Clarimap needs it. Install it or switch it on, or choose another PHP.');
}

module.exports = { wayOf, WAYS };
