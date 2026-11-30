// @vitest-environment jsdom
// Tests for src/services/backend.js (SCRUM-222). window.calsim is faked here: the real
// one only exists inside the Electron app (it comes from electron/preload.cjs).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackendError, callBackend, DESKTOP_ONLY_MESSAGE, getFilePath, isBackendAvailable } from './backend.js';

afterEach(() => { delete window.calsim; });

// Helper: catch the error a promise rejects with, so tests can check its fields.
async function rejectionOf(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('Expected the promise to reject');
}

describe('in a plain browser (no preload)', () => {
  it('reports the backend as unavailable', () => {
    expect(isBackendAvailable()).toBe(false);
  });

  it('throws backend_unavailable with the desktop-only message', async () => {
    const error = await rejectionOf(callBackend('ping'));
    expect(error instanceof BackendError).toBe(true);
    expect(error.code).toBe('backend_unavailable');
    expect(error.message).toBe(DESKTOP_ONLY_MESSAGE);
  });

  it('has no file paths', () => {
    expect(getFilePath(new File(['x'], 'run.dss'))).toBe(null);
  });
});

describe('in the desktop app', () => {
  it('sends the command and args, and unwraps the result', async () => {
    const call = vi.fn().mockResolvedValue({ id: 1, ok: true, result: [{ id: 'run-1' }] });
    window.calsim = { call };

    expect(isBackendAvailable()).toBe(true);
    expect(await callBackend('list_runs')).toEqual([{ id: 'run-1' }]);
    expect(call).toHaveBeenCalledWith('list_runs', {});

    await callBackend('read_catalog', { path: 'C:\\runs\\a.dss' });
    expect(call).toHaveBeenLastCalledWith('read_catalog', { path: 'C:\\runs\\a.dss' });
  });

  it('turns an error reply into a BackendError with the same code and message', async () => {
    window.calsim = {
      call: vi.fn().mockResolvedValue({
        id: 2, ok: false,
        error: { code: 'file_not_found', message: 'The selected file could not be found.' },
      }),
    };
    const error = await rejectionOf(callBackend('read_catalog', { path: 'gone.dss' }));
    expect(error instanceof BackendError).toBe(true);
    expect(error.code).toBe('file_not_found');
    expect(error.message).toBe('The selected file could not be found.');
  });

  it('uses safe defaults when an error reply is missing its fields', async () => {
    window.calsim = { call: vi.fn().mockResolvedValue({ ok: false }) };
    const error = await rejectionOf(callBackend('ping'));
    expect(error.code).toBe('internal_error');
    expect(error.message).toBeTruthy();
  });

  it('treats a failed IPC call as backend_unavailable and keeps the cause', async () => {
    const cause = new Error('ipc broke');
    window.calsim = { call: vi.fn().mockRejectedValue(cause) };
    const error = await rejectionOf(callBackend('ping'));
    expect(error.code).toBe('backend_unavailable');
    expect(error.cause).toBe(cause);
    expect(error.message.includes('ipc broke')).toBe(false); // technical detail stays out of the UI
  });

  it('returns the real path of a picked file', () => {
    const file = new File(['x'], 'baseline.dss');
    window.calsim = { call: vi.fn(), getPathForFile: vi.fn().mockReturnValue('C:\\runs\\baseline.dss') };
    expect(getFilePath(file)).toBe('C:\\runs\\baseline.dss');
    expect(window.calsim.getPathForFile).toHaveBeenCalledWith(file);
  });

  it('returns null when the file has no path or the lookup fails', () => {
    window.calsim = { call: vi.fn(), getPathForFile: vi.fn().mockReturnValue('') };
    expect(getFilePath(new File(['x'], 'memory.dss'))).toBe(null);

    window.calsim.getPathForFile = vi.fn(() => { throw new TypeError('not a File'); });
    expect(getFilePath({})).toBe(null);
    expect(getFilePath(null)).toBe(null);
  });
});