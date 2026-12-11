export async function callDatabase(command, args = {}) {
  if (!window.calsim?.call) {
    throw new Error('Database access is available in the desktop app. Open CalSim 3 Copilot and try again.');
  }
  const reply = await window.calsim.call(command, args);
  if (!reply?.ok) {
    const error = new Error(reply?.error?.message || 'Unable to query the database. Please try again.');
    error.code = reply?.error?.code;
    throw error;
  }
  return reply.result;
}
