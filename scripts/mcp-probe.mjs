// Starts the stdio MCP server as a child process, runs initialize + tools/list
// (+ optional calls), and returns the results. Used by setup and tests.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const MCP_ENTRY = join(ROOT, 'bin', 'mcp.mjs');

export async function probeMcp(env, calls = [], timeoutMs = 15000) {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', MCP_ENTRY], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  let stderr = '';
  const waiting = new Map();
  child.stderr.on('data', (d) => { stderr += d; });
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const msg = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      waiting.get(msg.id)?.(msg); waiting.delete(msg.id);
    }
  });
  let n = 0;
  const call = (method, params) => new Promise((res, rej) => {
    const id = ++n;
    const t = setTimeout(() => rej(new Error(`MCP ${method} timed out. stderr: ${stderr}`)), timeoutMs);
    waiting.set(id, (m) => { clearTimeout(t); res(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  try {
    const init = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'probe', version: '0' } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const tools = await call('tools/list', {});
    const results = [];
    for (const [name, args] of calls) results.push(await call('tools/call', { name, arguments: args }));
    const unknown = await call('no/such/method', {});
    return { init, tools: tools.result.tools, results, unknown, stderr, call };
  } finally {
    child.kill();
  }
}
