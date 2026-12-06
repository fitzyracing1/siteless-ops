import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { probeMcp } from '../scripts/mcp-probe.mjs';
import { SERVICE } from '../src/app.mjs';

test('stdio MCP server: initialize, namespaced tools/list, tools/call, errors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'siteless-mcp-'));
  const r = await probeMcp({ SITELESS_DATA_DIR: dir, SITELESS_DB_PATH: join(dir, 'db.sqlite') }, [
    ['siteless_status', {}],
    ['queue_approve', { id: 999, approved_by: 'x' }],
  ]);
  assert.equal(r.init.result.serverInfo.name, `siteless-${SERVICE.name}`);
  assert.match(r.init.result.instructions, /never call queue_approve/);
  const names = r.tools.map((t) => t.name);
  assert.ok(names.some((n) => n.startsWith(`${SERVICE.name}_`)));
  for (const n of names) assert.match(n, new RegExp(`^(${SERVICE.name}|siteless|inbox|queue)_`));
  assert.ok(r.tools.every((t) => t.inputSchema.type === 'object' && t.description.length > 10));
  assert.equal(r.results[0].result.isError, false);
  assert.match(r.results[0].result.structuredContent.network, /no listening sockets/);
  assert.equal(r.results[1].result.isError, true);
  assert.equal(r.unknown.error.code, -32601);
  assert.match(r.stderr, /no network listener/);
});
