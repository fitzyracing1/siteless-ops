#!/usr/bin/env node
// One-command setup:  npm run setup [-- --data-dir DIR] [--skip-tests]
//  1. checks Node.js (node:sqlite needs >= 22.13)
//  2. creates the data dir (mode 0700) and runs the service's own setup step, if any
//  3. self-test: the unit tests, then a real stdio MCP handshake on a throwaway DB
//  4. prints the MCP host config for Grok Bot (or any MCP client)
// Idempotent. Opens no network port, needs no secrets, writes only inside the data dir.
import { mkdirSync, chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { probeMcp, MCP_ENTRY } from './mcp-probe.mjs';
import { SERVICE } from '../src/app.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function nodeOk(version = process.versions.node) {
  const [maj, min] = version.split('.').map(Number);
  return maj > 22 || (maj === 22 && min >= 13);
}

export function mcpConfig(dataDir) {
  return { mcpServers: { [`siteless-${SERVICE.name}`]: { command: 'node', args: ['--disable-warning=ExperimentalWarning', MCP_ENTRY], env: { SITELESS_DATA_DIR: dataDir } } } };
}

export async function setup({ dataDir, skipTests = false, log = console.log, env = process.env } = {}) {
  const steps = [];
  if (!nodeOk()) throw new Error(`Node.js ${process.versions.node} is too old; install Node 22.13 or newer (node:sqlite is required)`);
  steps.push(`node ${process.versions.node} ok`);
  const dir = resolve(dataDir || env.SITELESS_DATA_DIR || join(homedir(), '.siteless'));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { chmodSync(dir, 0o700); } catch { /* not the owner: leave it */ }
  steps.push(`data dir ${dir}`);
  if (SERVICE.setup) for (const s of (await SERVICE.setup({ dataDir: dir, env, log })) || []) steps.push(s);
  if (!skipTests) {
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--test', 'test/*.test.mjs'], { cwd: ROOT, encoding: 'utf8', env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT')) });
    if (r.status !== 0) throw new Error(`self-test failed:\n${r.stdout.slice(-3000)}\n${r.stderr.slice(-1000)}`);
    steps.push(`unit tests: ${(r.stdout.match(/^ℹ (tests|pass|fail) \d+$/gm) || []).join(', ')}`);
  }
  const scratch = mkdtempSync(join(tmpdir(), 'siteless-setup-'));
  try {
    const probe = await probeMcp({ SITELESS_DATA_DIR: scratch, SITELESS_DB_PATH: join(scratch, 'probe.db') }, [['siteless_status', {}]]);
    const names = probe.tools.map((t) => t.name);
    if (!names.some((n) => n.startsWith(`${SERVICE.name}_`))) throw new Error(`MCP self-test: no ${SERVICE.name}_ tools exposed`);
    const st = probe.results[0].result.structuredContent;
    steps.push(`MCP stdio handshake ok: ${names.length} tools, publisher ${st.publisher?.mode ?? 'none'}, ${st.network}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  const config = mcpConfig(dir);
  log(steps.map((s) => `✔ ${s}`).join('\n'));
  log('\nAdd this MCP server to your Grok Bot (or any MCP host). It runs over stdio: no port, no website.\n');
  log(JSON.stringify(config, null, 2));
  log(`\nCLI: SITELESS_DATA_DIR=${dir} npm run --silent cli -- help`);
  log('Safe defaults: X posting is dry-run until SITELESS_X_PUBLISH=live and the four X_* env vars are set.');
  return { steps, config };
}

function parse(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--data-dir') o.dataDir = argv[++i];
    else if (argv[i] === '--skip-tests') o.skipTests = true;
    else throw new Error(`unknown option ${argv[i]} (use --data-dir DIR, --skip-tests)`);
  }
  return o;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  setup(parse(process.argv.slice(2))).catch((e) => { console.error(`setup failed: ${e.message}`); process.exit(1); });
}
