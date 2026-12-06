// Repo-wide guards: no network listener in shipped code, no secrets, no real
// IPs, no committed databases, .env files or keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';

const SKIP = new Set(['.git', 'node_modules']);
function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const FILES = walk('.');
const isTest = (f) => f.split(sep).includes('test');
const CODE = FILES.filter((f) => /\.(mjs|js|cjs|sh)$/.test(f) && !isTest(f));

test('no network listener in any shipped code (no site by design)', () => {
  assert.ok(CODE.length >= 5);
  for (const f of CODE) {
    assert.doesNotMatch(readFileSync(f, 'utf8'), /createServer|\.listen\(|node:http['"]|node:https['"]|node:net['"]|node:dgram['"]|node:tls['"]|WebSocketServer|Deno\.serve|Bun\.serve/, f);
  }
});

const SECRET = [/AKIA[0-9A-Z]{16}/, /gh[pousr]_[A-Za-z0-9]{30,}/, /github_pat_[A-Za-z0-9_]{40,}/, /sk_live_[A-Za-z0-9]{10,}/, /rk_live_[A-Za-z0-9]{10,}/, /xox[abpr]-[A-Za-z0-9-]{10,}/, /npm_[A-Za-z0-9]{36}/];
const PRIVKEY = new RegExp(['-----BEGIN [A-Z ]*', 'PRIVATE KEY-----'].join(''));

test('no secrets, tokens or private keys in the repo', () => {
  for (const f of FILES) {
    if (statSync(f).size > 2_000_000) continue;
    const s = readFileSync(f, 'utf8');
    for (const p of SECRET) assert.doesNotMatch(s, p, `${f} matches ${p}`);
    if (!isTest(f)) assert.doesNotMatch(s, PRIVKEY, `${f} contains a private key`);
  }
});

test('no committed databases, .env files or ssh keys', () => {
  for (const f of FILES) {
    assert.doesNotMatch(f, /\.(db|sqlite|db-wal|db-shm|pem|key)$/, f);
    assert.doesNotMatch(f, /(^|[\/\\])\.env(\.|$)/, f);
    assert.doesNotMatch(f, /(^|[\/\\])id_(rsa|ed25519|ecdsa)/, f);
  }
});

test('no real IP addresses outside tests: only loopback, 0.0.0.0 and RFC 5737 documentation ranges', () => {
  const IP = /\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g;
  const ok = (a, b, c) => a === 127 || (a === 0 && b === 0 && c === 0) || (a === 192 && b === 0 && c === 2) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);
  for (const f of FILES.filter((x) => /\.(mjs|js|json|md|yml|yaml|sh|txt)$/.test(x) && !isTest(x))) {
    for (const m of readFileSync(f, 'utf8').matchAll(IP)) {
      const n = m.slice(1).map(Number);
      if (n.some((x) => x > 255)) continue;
      assert.ok(ok(...n), `${f} contains IP-like ${m[0]}`);
    }
  }
});
