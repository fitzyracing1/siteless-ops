import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testCtx, fakeRunner } from './helpers.mjs';
import { validateConfig, buildArgv, plan, shQuote } from '../src/config.mjs';

const CONFIG = {
  hosts: {
    'web-1': {
      transport: 'ssh', ssh_host: 'web-1', description: 'example web host',
      commands: {
        uptime: { argv: ['uptime'], mode: 'read' },
        'service-status': { argv: ['systemctl', 'status', '{unit}', '--no-pager'], mode: 'read', params: { unit: '(nginx|app)\\.service' } },
        'restart-service': { argv: ['sudo', 'systemctl', 'restart', '{unit}'], mode: 'change', params: { unit: '(nginx|app)\\.service' } },
      },
    },
    local: { transport: 'local', commands: { 'disk-free': { argv: ['df', '-h'], mode: 'read' } } },
  },
};
const LIVE = { SITELESS_OPS_EXECUTE: 'live' };

test('config validation rejects credentials, shell strings, bad aliases and unbound placeholders', () => {
  validateConfig(CONFIG);
  const bad = (h) => () => validateConfig({ hosts: { h: h } });
  assert.throws(bad({ transport: 'ssh', ssh_host: 'h', password: 'x', commands: { a: { argv: ['x'], mode: 'read' } } }), /credentials stay in ~\/.ssh/);
  assert.throws(bad({ transport: 'ssh', ssh_host: 'h', identity_file: '~/.ssh/id', commands: { a: { argv: ['x'], mode: 'read' } } }), /not allowed/);
  assert.throws(bad({ transport: 'ssh', ssh_host: 'root@h', commands: { a: { argv: ['x'], mode: 'read' } } }), /plain alias/);
  assert.throws(bad({ transport: 'ssh', ssh_host: '-oProxyCommand=x', commands: { a: { argv: ['x'], mode: 'read' } } }), /plain alias/);
  assert.throws(bad({ transport: 'local', commands: { a: { argv: 'rm -rf /', mode: 'read' } } }), /array of strings/);
  assert.throws(bad({ transport: 'local', commands: { a: { argv: ['echo', '{x}'], mode: 'read' } } }), /no params.x/);
  assert.throws(bad({ transport: 'local', commands: { a: { argv: ['{x}'], mode: 'read', params: { x: '.*' } } } }), /cannot be a placeholder/);
  assert.throws(bad({ transport: 'local', commands: { a: { argv: ['x'], mode: 'maybe' } } }), /mode/);
  assert.throws(() => validateConfig({ hosts: { h: { transport: 'local', description: '-----BEGIN OPENSSH PRIVATE KEY-----', commands: { a: { argv: ['x'], mode: 'read' } } } } }), /private key/);
});

test('parameters must fully match their regex and cannot be options or inject', () => {
  const cmd = CONFIG.hosts['web-1'].commands['restart-service'];
  assert.deepEqual(buildArgv(cmd, { unit: 'nginx.service' }), ['sudo', 'systemctl', 'restart', 'nginx.service']);
  assert.throws(() => buildArgv(cmd, { unit: 'nginx.service; rm -rf /' }), /does not match/);
  assert.throws(() => buildArgv(cmd, { unit: '--help' }), /unsafe/);
  assert.throws(() => buildArgv(cmd, {}), /missing/);
  assert.throws(() => buildArgv(cmd, { unit: 'app.service', extra: 'x' }), /unknown parameter/);
});

test('ssh plan uses the ssh config alias, BatchMode, "--" and quoted remote args; local uses execFile with no shell', () => {
  const p = plan(CONFIG.hosts['web-1'], ['echo', "it's ok"]);
  assert.deepEqual(p.args.slice(0, 6), ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '--', 'web-1']);
  assert.equal(p.args[6], `echo 'it'\\''s ok'`);
  assert.equal(shQuote('nginx.service'), 'nginx.service');
  assert.deepEqual(plan(CONFIG.hosts.local, ['df', '-h']), { transport: 'local', file: 'df', args: ['-h'], timeoutMs: 30000 });
});

test('read commands run directly (fake runner); default is dry-run and never calls the runner', async () => {
  const runner = fakeRunner({ code: 0, stdout: ' 10:00 up 3 days\n', stderr: '' });
  const dry = testCtx({ runner, opsConfig: CONFIG });
  const d = await dry.run('ops_run', { host: 'web-1', command: 'uptime' });
  assert.equal(d.dryRun, true);
  assert.equal(runner.calls.length, 0);
  const live = testCtx({ runner, opsConfig: CONFIG, env: LIVE });
  const r = await live.run('ops_run', { host: 'web-1', command: 'service-status', params: { unit: 'app.service' } });
  assert.equal(r.exitCode, 0);
  assert.equal(r.output.untrusted, true);
  assert.equal(runner.calls.length, 1);
  assert.equal(runner.calls[0].file, 'ssh');
  assert.equal(runner.calls[0].args.at(-1), 'systemctl status app.service --no-pager');
  await assert.rejects(live.run('ops_run', { host: 'web-1', command: 'rm-everything' }), /not allowlisted/);
  await assert.rejects(live.run('ops_run', { host: 'db-9', command: 'uptime' }), /not in the ops allowlist/);
});

test('change commands need a request and an explicit approve; reject, expiry and config drift are enforced; all audited', async () => {
  const runner = fakeRunner();
  const { run, ctx } = testCtx({ runner, opsConfig: structuredClone(CONFIG), env: LIVE });
  await assert.rejects(run('ops_run', { host: 'web-1', command: 'restart-service', params: { unit: 'nginx.service' } }), /ops_request/);
  assert.equal(runner.calls.length, 0);
  const req = await run('ops_request', { host: 'web-1', command: 'restart-service', params: { unit: 'nginx.service' }, reason: '502s' });
  assert.equal(req.status, 'pending');
  assert.equal(runner.calls.length, 0, 'requesting runs nothing');
  const ok = await run('ops_approve', { id: req.request, approved_by: 'owner in chat' });
  assert.equal(ok.exitCode, 0);
  assert.equal(runner.calls.length, 1);
  await assert.rejects(run('ops_approve', { id: req.request, approved_by: 'owner' }), /approved/);

  const r2 = await run('ops_request', { host: 'web-1', command: 'restart-service', params: { unit: 'app.service' } });
  await run('ops_reject', { id: r2.request, reason: 'not now' });
  await assert.rejects(run('ops_approve', { id: r2.request, approved_by: 'owner' }), /rejected/);

  const r3 = await run('ops_request', { host: 'web-1', command: 'restart-service', params: { unit: 'app.service' } });
  ctx.advance(61 * 60 * 1000);
  await assert.rejects(run('ops_approve', { id: r3.request, approved_by: 'owner' }), /expired/);

  const r4 = await run('ops_request', { host: 'web-1', command: 'restart-service', params: { unit: 'app.service' } });
  ctx.opsConfig.hosts['web-1'].commands['restart-service'].params.unit = '.*';
  await assert.rejects(run('ops_approve', { id: r4.request, approved_by: 'owner' }), /config changed/);
  assert.equal(runner.calls.length, 1);

  const log = await run('siteless_audit_log', { prefix: 'ops_', limit: 100 });
  assert.equal(log.verify.ok, true);
  const actions = log.entries.map((e) => e.action);
  for (const a of ['ops_run_refused', 'ops_request', 'ops_approve', 'ops_exec_start', 'ops_exec_done', 'ops_reject', 'ops_request_expired']) assert.ok(actions.includes(a), a);
  const hist = await run('ops_history', {});
  assert.equal(hist.length, 1);
  assert.equal(hist[0].mode, 'change');
});

test('missing config file is reported, not invented', async () => {
  const { run } = testCtx({ env: { SITELESS_OPS_CONFIG: '/nonexistent/ops.json' } });
  const h = await run('ops_list_hosts', {});
  assert.equal(h.hosts.length, 0);
  assert.equal(h.missing, true);
  assert.equal(h.executeMode, 'dry-run');
});

test('ops.example.json is a valid allowlist', async () => {
  const { readFileSync } = await import('node:fs');
  validateConfig(JSON.parse(readFileSync('ops.example.json', 'utf8')));
});

test('setup creates a read-only starter allowlist once and never overwrites it', async () => {
  const { mkdtempSync, readFileSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { setup } = await import('../scripts/setup.mjs');
  const dir = join(mkdtempSync(join(tmpdir(), 'ops-setup-')), 'data');
  const a = await setup({ dataDir: dir, skipTests: true, log: () => {}, env: {} });
  assert.match(a.steps.join('\n'), /ops allowlist created/);
  const cfg = JSON.parse(readFileSync(join(dir, 'ops.json'), 'utf8'));
  validateConfig(cfg);
  assert.ok(Object.values(cfg.hosts.local.commands).every((c) => c.mode === 'read'));
  writeFileSync(join(dir, 'ops.json'), JSON.stringify({ hosts: { mine: { transport: 'local', commands: { up: { argv: ['uptime'], mode: 'read' } } } } }));
  const b = await setup({ dataDir: dir, skipTests: true, log: () => {}, env: {} });
  assert.match(b.steps.join('\n'), /ops allowlist kept/);
  assert.match(readFileSync(join(dir, 'ops.json'), 'utf8'), /"mine"/);
});
