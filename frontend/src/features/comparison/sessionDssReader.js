import { readDssCatalog, readDssSeries } from '../variableSearch/dss/readDssCatalog.js';

// Reads Compare Runs session DSS files.
//
// In the desktop app the Python service reads them with pydsstools (DSS 6 and 7,
// backend/dss_reader.py). In a plain browser there is no service or file path, so
// the JavaScript reader handles DSS 7 as before. The choice is made per file and
// remembered on the comparison run, so a catalog and its series always come from
// the same reader.

/** A failure reported by the desktop DSS reader. `code` is for programs, `message` for people. */
export class DesktopDssError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'DesktopDssError';
    this.code = code;
  }
}

function desktopBridge() {
  const bridge = globalThis.window?.calsim;
  return typeof bridge?.call === 'function' && typeof bridge?.pathForFile === 'function'
    ? bridge
    : null;
}

/** Absolute path of `file` when the desktop reader can open it, otherwise null. */
export function desktopDssPath(file, bridge = desktopBridge()) {
  if (!bridge || !file) return null;
  try {
    const path = bridge.pathForFile(file);
    return typeof path === 'string' && path ? path : null;
  } catch {
    return null;
  }
}

async function callDesktopReader(command, args) {
  const bridge = desktopBridge();
  if (!bridge) {
    throw new DesktopDssError('backend_unavailable', 'The desktop DSS reader is unavailable. Restart CalSim 3 Copilot and try again.');
  }
  let reply;
  try {
    reply = await bridge.call(command, args);
  } catch (error) {
    throw new DesktopDssError('backend_unavailable', 'The desktop DSS reader could not be reached. Please try again.', { cause: error });
  }
  if (!reply?.ok) {
    throw new DesktopDssError(
      reply?.error?.code || 'dss_read_failed',
      reply?.error?.message || 'This DSS file could not be read.',
    );
  }
  return reply.result;
}

/**
 * Catalog of a session run's DSS file.
 *
 * @returns {Promise<{ reader: 'python' | 'browser', dssPath?: string, catalog: Array<object>, skippedBlocks?: number }>}
 *   catalog entries have the readDssCatalog shape ({a,b,c,e,f,units,dataType,startMonth,endMonth})
 * @throws {DesktopDssError} desktop reader failures; DssFormatError from the browser reader
 */
export async function readSessionDssCatalog(run) {
  const dssPath = desktopDssPath(run?.file);
  if (dssPath) {
    const result = await callDesktopReader('dss_catalog', { path: dssPath });
    if (!Array.isArray(result?.series)) {
      throw new DesktopDssError('dss_read_failed', 'This DSS file could not be read.');
    }
    return { reader: 'python', dssPath, catalog: result.series, skippedBlocks: result.skippedBlocks ?? 0 };
  }
  return { reader: 'browser', catalog: await readDssCatalog(run.file) };
}

/**
 * Returns date-ordered points and the number of unreadable DSS blocks.
 * The desktop reader keeps missing months as null; the browser reader leaves them out.
 * Either way the comparison service treats the month as missing.
 */
export async function readSessionDssSeries(run, { a, b, c, e, f }) {
  if (run?.dssReader === 'python') {
    const result = await callDesktopReader('dss_read_series', { path: run.dssPath, a, b, c, e, f });
    if (!Array.isArray(result?.points)) {
      throw new DesktopDssError('dss_read_failed', 'This DSS file could not be read.');
    }
    return { points: result.points, skippedBlocks: result.skippedBlocks ?? 0 };
  }
  if (!run?.file) throw new Error(`The DSS file for ${run?.name} is unavailable.`);
  return { points: await readDssSeries(run.file, { a, b, c, e, f }), skippedBlocks: 0 };
}
