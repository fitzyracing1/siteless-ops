#!/usr/bin/env node
// One-command setup:  npm run setup [-- --data-dir DIR] [--skip-tests]
//  1. checks Node.js (node:sqlite needs >= 22.13)
//  2. installs @fitzyracing/siteless-core if node_modules does not already have it
//  3. creates the data dir (mode 0700) and runs the service's own setup step, if any
//  4. self-test: the unit tests, then a real stdio MCP handshake on a throwaway DB
//  5. prints the MCP host config for Grok Bot (or any MCP client)
// Idempotent. Opens no network port, needs no secrets. Writes the data dir and,
// when the core is not already present, node_modules (and package-lock.json if npm install is used).
import { mkdirSync, chmodSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { probeMcp, MCP_ENTRY } from './mcp-probe.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function nodeOk(version = process.versions.node) {
  const [maj, min] = version.split('.').map(Number);
  return maj > 22 || (maj === 22 && min >= 13);
}

export function mcpConfig(dataDir, serviceName) {
  return { mcpServers: { [`siteless-${serviceName}`]: { command: 'node', args: ['--disable-warning=ExperimentalWarning', MCP_ENTRY], env: { SITELESS_DATA_DIR: dataDir } } } };
}

/** Install @fitzyracing/siteless-core if node_modules does not already have it (symlink or npm install). */
export function ensureCore(root = ROOT) {
  const pkg = join(root, 'node_modules', '@fitzyracing', 'siteless-core', 'package.json');
  if (existsSync(pkg)) return '@fitzyracing/siteless-core already available';
  const lock = existsSync(join(root, 'package-lock.json'));
  const args = lock ? ['ci', '--no-audit', '--no-fund'] : ['install', '--no-audit', '--no-fund'];
  const r = spawnSync('npm', args, { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`npm ${args[0]} failed (need @fitzyracing/siteless-core@0.1.0):\n${((r.stderr || '') + (r.stdout || '')).slice(-2000)}`);
  return `npm ${args[0]}: @fitzyracing/siteless-core`;
}

export async function setup({ dataDir, skipTests = false, log = console.log, env = process.env } = {}) {
  const steps = [];
  if (!nodeOk()) throw new Error(`Node.js ${process.versions.node} is too old; install Node 22.13 or newer (node:sqlite is required)`);
  steps.push(`node ${process.versions.node} ok`);
  steps.push(ensureCore(ROOT));
  const { SERVICE } = await import(pathToFileURL(join(ROOT, 'src', 'app.mjs')).href);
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
  const config = mcpConfig(dir, SERVICE.name);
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
