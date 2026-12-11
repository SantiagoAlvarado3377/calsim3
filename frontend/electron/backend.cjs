const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const { createInterface } = require('node:readline');
const path = require('node:path');

const ALLOWED_COMMANDS = new Set([
  'ping', 'list_runs', 'list_variables', 'read_variable_values',
  // DSS reads and saved-run imports use the same read-only file reader.
  'dss_catalog', 'dss_read_series', 'dss_import_run',
]);
// DSS operations can walk hundreds of MB before the service can reply.
const COMMAND_TIMEOUTS = {
  dss_catalog: 180000,
  dss_read_series: process.platform === 'darwin' ? 180000 : 60000,
  dss_import_run: 600000,
};
// Windows: `py -3` (python3 may be the Microsoft Store alias). Elsewhere: python3.
// CALSIM_PYTHON overrides both and receives no launcher arguments.
function pythonCommand({ platform = process.platform, env = process.env, dataDir } = {}) {
  if (env.CALSIM_PYTHON) return { command: env.CALSIM_PYTHON, args: [] };
  if (platform === 'darwin' && dataDir) {
    const macPython = path.join(dataDir, 'dss-runtime', 'venv', 'bin', 'python3');
    if (existsSync(macPython)) return { command: macPython, args: [] };
  }
  return platform === 'win32' ? { command: 'py', args: ['-3'] } : { command: 'python3', args: [] };
}
const failure = (code, message) => ({ ok: false, error: { code, message } });

// One private service per desktop process. Requests are correlated by id;
// failures always settle callers, including startup, timeout and shutdown.
function createBackend({ resourceRoot, dataDir, log = () => {}, timeout = 30000, commandTimeouts = COMMAND_TIMEOUTS }) {
  let child;
  let sequence = 0;
  const pending = new Map();
  const processClosures = new Set();
  function failAll(message) {
    for (const { resolve, timer } of pending.values()) {
      clearTimeout(timer);
      resolve(failure('backend_unavailable', message));
    }
    pending.clear();
  }
  function start() {
    const python = pythonCommand({ dataDir });
    const processChild = spawn(python.command, [...python.args, '-u', path.join(resourceRoot, 'backend/service.py'), '--data-dir', dataDir], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    const closed = new Promise(resolve => processChild.once('close', resolve));
    processClosures.add(closed);
    closed.then(() => processClosures.delete(closed));
    child = processChild;
    const lines = createInterface({ input: processChild.stdout });
    lines.on('line', line => {
      try {
        const reply = JSON.parse(line);
        const request = pending.get(reply.id);
        if (!request) return;
        clearTimeout(request.timer);
        pending.delete(reply.id);
        request.resolve(reply);
      } catch { log('[backend] Invalid service reply'); }
    });
    processChild.stderr.on('data', data => log(`[backend] ${data.toString().trim()}`));
    function failed(message) {
      if (child !== processChild) return;
      child = undefined;
      failAll(message);
      processChild.kill();
    }
    processChild.stdin.on('error', () => failed('Unable to reach the database service. Please try again.'));
    processChild.once('error', error => {
      log(`[backend] ${error.message}`);
      failed('Unable to start the database service. Check Python setup and try again.');
    });
    processChild.once('exit', () => {
      failed('The database service stopped. Please try again.');
      lines.close();
    });
  }
  function call(command, args = {}) {
    if (!ALLOWED_COMMANDS.has(command)) return Promise.resolve(failure('unknown_command', 'That operation is unavailable.'));
    if (!args || typeof args !== 'object' || Array.isArray(args)) return Promise.resolve(failure('invalid_request', 'Invalid request.'));
    if (!child) start();
    const id = ++sequence;
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        // A blocked service cannot process subsequent retries. Restart it.
        const closing = child;
        child = undefined;
        failAll(command === 'dss_import_run'
          ? 'Importing the DSS file timed out. Please try again.'
          : command.startsWith('dss_')
          ? 'Reading the DSS file timed out. Please try again.'
          : 'The database query timed out. Please try again.');
        closing?.kill();
      }, commandTimeouts[command] ?? timeout);
      pending.set(id, { resolve, timer });
      try {
        child.stdin.write(`${JSON.stringify({ id, command, args })}\n`);
      } catch {
        const closing = child;
        child = undefined;
        failAll('Unable to reach the database service. Please try again.');
        closing?.kill();
      }
    });
  }
  function stop() {
    const closing = child;
    child = undefined;
    failAll('The database service is closing.');
    if (closing) {
      closing.stdin.end();
      const timer = setTimeout(() => closing.kill(), 1000);
      timer.unref();
      closing.once('close', () => clearTimeout(timer));
    }
    return Promise.all(processClosures);
  }
  return { call, stop };
}

module.exports = { createBackend, pythonCommand };
