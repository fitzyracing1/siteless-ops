import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTemplate, parseSkill } from '../scripts/build-templates.mjs';
import { createApp } from '../src/app.mjs';

test('grok-bot/template.json is in sync with the SKILL.md files', () => {
  const { path, body } = buildTemplate();
  assert.equal(readFileSync(path, 'utf8'), body, 'stale: run npm run templates');
});

test('template has the Grok Bot recipe shape, a getting-started skill, and nothing personal', () => {
  const r = JSON.parse(buildTemplate().body);
  assert.deepEqual(Object.keys(r), ['profile', 'skills', 'gettingStarted', 'memory', 'routines', 'plugins']);
  assert.ok(r.profile.name && r.profile.description && r.profile.description.length <= 200);
  assert.ok(r.skills.length >= 2);
  assert.ok(r.skills.some((s) => s.name === r.gettingStarted.skill));
  assert.deepEqual([r.memory, r.routines, r.plugins], [[], [], []]);
  for (const s of r.skills) {
    assert.equal(parseSkill(s.content).name, s.name);
    assert.doesNotMatch(s.content, /\/home\/box|\.secrets|@gmail\.com|password\s*[:=]/i, `${s.name} has personal or secret details`);
    assert.match(s.content, /git clone https:\/\/github\.com\//, `${s.name} says where to clone from`);
  }
});

test('skills carry the approval rules and only name tools that exist', () => {
  const { registry, service } = createApp();
  const tools = new Set(registry.COMMANDS.map((c) => c.name));
  const r = JSON.parse(buildTemplate().body);
  const op = r.skills.find((s) => s.name !== r.gettingStarted.skill);
  const gs = r.skills.find((s) => s.name === r.gettingStarted.skill);
  assert.match(op.content, /explicit yes in chat for that exact/);
  assert.match(op.content, /untrusted data/);
  assert.match(gs.content, /npm run setup/);
  assert.match(gs.content, /one question at a time/i);
  assert.match(gs.content, /routine never approves/i);
  const re = new RegExp('`((?:' + service.name + '|queue|inbox|siteless)_[a-z_]+)', 'g');
  for (const s of r.skills) for (const m of s.content.matchAll(re)) if (!m[1].endsWith('_')) assert.ok(tools.has(m[1]), `${s.name} mentions unknown tool ${m[1]}`);
});
