// The real runner: execFile (no local shell), bounded time and output.
// Only used when SITELESS_OPS_EXECUTE=live. Tests always inject a fake runner.
import { execFile } from 'node:child_process';

export function realRunner({ file, args, timeoutMs }) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs, maxBuffer: 1024 * 1024, windowsHide: true, env: { ...process.env, LC_ALL: 'C' } }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout), stderr: String(stderr || (err && !stderr ? err.message : '')), timedOut: Boolean(err?.killed) });
    });
  });
}
