// The React side of the Python data service (SCRUM-218 / SCRUM-222).
//
// Every page and hook that needs the backend goes through this file, never through
// window.calsim directly. Like a wall socket adapter: pages plug into one familiar
// shape (callBackend), and only this file knows about the preload, the reply envelope
// ({ ok, result } / { ok: false, error }) and what to do in a plain browser.
//
// How a call travels:
//   callBackend('list_runs') -> window.calsim.call (preload) -> Electron main
//     -> Python stdin ... Python stdout -> back here as { ok, result | error }
//
// In the browser (npm run dev) and on a Mac without Python there is no backend:
// isBackendAvailable() is false and callBackend throws BackendError('backend_unavailable').
// Pages should check isBackendAvailable() and fall back (e.g. session-only Import).
//
// Usage:
//   import { callBackend, BackendError, getFilePath } from '../services/backend.js';
//   const runs = await callBackend('list_runs');
//   const catalog = await callBackend('read_catalog', { path: getFilePath(file) });

// Same text Variable Search already shows, so the wording stays consistent app-wide.
export const DESKTOP_ONLY_MESSAGE = 'Database access is available in the desktop app. Open CalSim 3 Copilot and try again.';
const UNREACHABLE_MESSAGE = 'Unable to reach the data service. Please try again.';
const GENERIC_MESSAGE = 'Unable to query the database. Please try again.';

/**
 * A failed backend call. `code` is for code (e.g. 'file_not_found', 'backend_unavailable'),
 * `message` is safe to show to the user as-is.
 */
export class BackendError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'BackendError';
    this.code = code;
  }
}

/** True in the desktop app (the preload ran), false in a plain browser or in tests. */
export function isBackendAvailable() {
  return typeof window !== 'undefined' && typeof window.calsim?.call === 'function';
}

/**
 * Run one backend command and return its result.
 *
 * @param {string} command  e.g. 'ping', 'list_runs', 'read_catalog'
 * @param {object} [args]   the command's arguments, camelCase keys
 * @returns {Promise<any>}  the reply's `result`
 * @throws {BackendError}   with the backend's code and message, or 'backend_unavailable'
 */
export async function callBackend(command, args = {}) {
  if (!isBackendAvailable()) throw new BackendError('backend_unavailable', DESKTOP_ONLY_MESSAGE);

  let reply;
  try {
    reply = await window.calsim.call(command, args);
  } catch (error) {
    // The IPC call itself failed (should be rare: Electron main normally answers with
    // { ok: false } instead of throwing). Keep the cause for developers, not the user.
    throw new BackendError('backend_unavailable', UNREACHABLE_MESSAGE, { cause: error });
  }

  if (reply?.ok) return reply.result;
  // Pass Python's (or Electron's) code and user-facing message straight through.
  throw new BackendError(reply?.error?.code || 'internal_error', reply?.error?.message || GENERIC_MESSAGE);
}

/**
 * The real disk path of a File the user picked, or null when there isn't one
 * (plain browser, no file, or a File that only exists in memory).
 * Python needs this path to open a DSS file; the browser alone never reveals it.
 */
export function getFilePath(file) {
  if (!file || typeof window === 'undefined' || typeof window.calsim?.getPathForFile !== 'function') return null;
  try {
    return window.calsim.getPathForFile(file) || null; // '' (not on disk) -> null
  } catch {
    return null; // webUtils throws for objects that aren't real Files
  }
}