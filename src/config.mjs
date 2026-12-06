// ops config: an allowlist of named commands per host. Loaded from a JSON file
// (SITELESS_OPS_CONFIG, default ~/.siteless/ops.json). SSH uses the machine's
// own ~/.ssh/config host aliases; keys and passwords are never stored here and
// a config that tries to is rejected.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { dataDir } from '../vendor/siteless-core/index.mjs';

const HOST_KEYS = new Set(['transport', 'ssh_host', 'description', 'commands']);
const CMD_KEYS = new Set(['argv', 'mode', 'description', 'params', 'timeout_ms']);
const SECRETISH = /^(password|passphrase|identity_?file|private_?key|key|key_?file|token|secret)$/i;
const NAME = /^[a-z0-9][a-z0-9_.-]{0,39}$/;
const PRIVKEY = new RegExp(['-----BEGIN [A-Z ]*', 'PRIVATE KEY'].join(''));

export function opsConfigPath(env = process.env) {
  return env.SITELESS_OPS_CONFIG || join(dataDir(env), 'ops.json');
}

export function validateConfig(cfg) {
  if (!cfg || typeof cfg !== 'object' || typeof cfg.hosts !== 'object') throw new Error('ops config must be an object with a "hosts" object');
  if (PRIVKEY.test(JSON.stringify(cfg))) throw new Error('ops config contains a private key; keys belong in ~/.ssh, never in this file');
  for (const [host, h] of Object.entries(cfg.hosts)) {
    if (!NAME.test(host)) throw new Error(`host name "${host}" must be 1-40 of a-z, 0-9, _ . -`);
    for (const k of Object.keys(h)) {
      if (SECRETISH.test(k)) throw new Error(`host ${host}: "${k}" is not allowed; credentials stay in ~/.ssh/config and your ssh agent`);
      if (!HOST_KEYS.has(k)) throw new Error(`host ${host}: unknown key "${k}"`);
    }
    if (!['local', 'ssh'].includes(h.transport)) throw new Error(`host ${host}: transport must be "local" or "ssh"`);
    if (h.transport === 'ssh' && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(h.ssh_host || '')) throw new Error(`host ${host}: ssh_host must be a plain alias from ~/.ssh/config (letters, digits, . _ -; no user@, no options)`);
    if (!h.commands || typeof h.commands !== 'object' || !Object.keys(h.commands).length) throw new Error(`host ${host}: needs at least one command`);
    for (const [name, c] of Object.entries(h.commands)) {
      if (!NAME.test(name)) throw new Error(`host ${host}: command name "${name}" is invalid`);
      for (const k of Object.keys(c)) if (!CMD_KEYS.has(k)) throw new Error(`${host}/${name}: unknown key "${k}"`);
      if (!['read', 'change'].includes(c.mode)) throw new Error(`${host}/${name}: mode must be "read" or "change"`);
      if (!Array.isArray(c.argv) || !c.argv.length || !c.argv.every((x) => typeof x === 'string' && x.length)) throw new Error(`${host}/${name}: argv must be a non-empty array of strings (no shell string)`);
      const used = new Set(c.argv.flatMap((x) => [...x.matchAll(/\{([a-z_][a-z0-9_]*)\}/g)].map((m) => m[1])));
      const params = c.params || {};
      for (const p of used) if (!params[p]) throw new Error(`${host}/${name}: placeholder {${p}} has no params.${p} regex`);
      for (const [p, re] of Object.entries(params)) {
        if (!used.has(p)) throw new Error(`${host}/${name}: params.${p} is not used in argv`);
        try { new RegExp(re); } catch { throw new Error(`${host}/${name}: params.${p} is not a valid regex`); }
      }
      if (/\{/.test(c.argv[0])) throw new Error(`${host}/${name}: the program (argv[0]) cannot be a placeholder`);
    }
  }
  return cfg;
}

export function configHash(cfg) { return createHash('sha256').update(JSON.stringify(cfg)).digest('hex').slice(0, 16); }

export function loadConfig(ctx) {
  if (ctx.opsConfig) return validateConfig(ctx.opsConfig);
  const p = opsConfigPath(ctx.env);
  if (!existsSync(p)) return { hosts: {}, missing: p };
  return validateConfig(JSON.parse(readFileSync(p, 'utf8')));
}

/** Fill {placeholders}; every value must fully match its regex and may not start with "-". */
export function buildArgv(cmd, values = {}) {
  const params = cmd.params || {};
  for (const k of Object.keys(values)) if (!params[k]) throw new Error(`unknown parameter "${k}"`);
  for (const [k, re] of Object.entries(params)) {
    const v = values[k];
    if (v === undefined) throw new Error(`missing parameter "${k}"`);
    if (typeof v !== 'string' || v.startsWith('-') || /[\0\n\r]/.test(v)) throw new Error(`parameter "${k}" has an unsafe value`);
    if (!new RegExp(`^(?:${re})$`).test(v)) throw new Error(`parameter "${k}"="${v}" does not match ${re}`);
  }
  return cmd.argv.map((a) => a.replace(/\{([a-z_][a-z0-9_]*)\}/g, (_, k) => values[k]));
}

/** POSIX single-quote each argument for the remote shell ssh hands the command to. */
export const shQuote = (s) => (/^[A-Za-z0-9_\/.:=@%+,-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

/** What would actually be executed, as an execFile-style { file, args } (no local shell). */
export function plan(host, argv, timeoutMs = 30000) {
  if (host.transport === 'local') return { transport: 'local', file: argv[0], args: argv.slice(1), timeoutMs };
  return { transport: 'ssh', file: 'ssh', args: ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '--', host.ssh_host, argv.map(shQuote).join(' ')], timeoutMs };
}

export const STARTER_OPS = {
  hosts: {
    local: {
      transport: 'local',
      description: 'This machine. Read-only starter commands; add hosts and change commands yourself.',
      commands: {
        uptime: { argv: ['uptime'], mode: 'read', description: 'load and uptime' },
        'disk-free': { argv: ['df', '-h'], mode: 'read', description: 'disk usage' },
        memory: { argv: ['free', '-m'], mode: 'read', description: 'memory usage (Linux)' },
      },
    },
  },
};
