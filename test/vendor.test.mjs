import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

test('vendored siteless core is unmodified (matches CORE_VERSION.json)', () => {
  const dir = join('vendor', 'siteless-core');
  const stamp = JSON.parse(readFileSync(join(dir, 'CORE_VERSION.json'), 'utf8'));
  const h = createHash('sha256');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.mjs')).sort()) h.update(f).update('\0').update(readFileSync(join(dir, f))).update('\0');
  assert.equal(h.digest('hex'), stamp.sha256, 'vendor/siteless-core was edited by hand; change the core in the siteless kit and run npm run sync-core instead');
});
