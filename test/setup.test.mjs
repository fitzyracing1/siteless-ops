import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setup, nodeOk } from '../scripts/setup.mjs';

test('node version gate', () => {
  assert.equal(nodeOk('22.12.0'), false);
  assert.equal(nodeOk('22.13.0'), true);
  assert.equal(nodeOk('24.1.0'), true);
});

test('setup is idempotent, makes a private data dir, does a real MCP handshake and prints a key-free MCP config', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'siteless-setup-')), 'data');
  const quiet = () => {};
  await setup({ dataDir: dir, skipTests: true, log: quiet });
  const b = await setup({ dataDir: dir, skipTests: true, log: quiet });
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.match(b.steps.join('\n'), /MCP stdio handshake ok/);
  const [cfg] = Object.values(b.config.mcpServers);
  assert.equal(cfg.command, 'node');
  assert.equal(cfg.env.SITELESS_DATA_DIR, dir);
  assert.doesNotMatch(JSON.stringify(b.config), /X_API|TOKEN|SECRET/);
});
