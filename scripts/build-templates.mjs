#!/usr/bin/env node
// Builds grok-bot/template.json from grok-bot/bot.json and the SKILL.md files,
// in the Grok Bot template recipe shape:
//   { profile: {name, description}, skills: [{name, description, content}],
//     gettingStarted: {skill}, memory: [], routines: [], plugins: [] }
//   node scripts/build-templates.mjs [--check] [--dir grok-bot]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Minimal frontmatter reader: name and description (plain or folded ">-" block). */
export function parseSkill(text, where = 'SKILL.md') {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) throw new Error(`${where}: missing frontmatter`);
  const lines = m[1].split('\n');
  const out = {};
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([a-zA-Z_]+):\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    let [, k, v] = kv;
    if (['>-', '>', '|'].includes(v)) {
      const block = [];
      while (i + 1 < lines.length && /^\s+/.test(lines[i + 1])) block.push(lines[++i].trim());
      v = block.join(' ');
    }
    out[k] = v.replace(/^["']|["']$/g, '');
  }
  if (!out.name || !out.description) throw new Error(`${where}: frontmatter needs name and description`);
  return out;
}

export function buildTemplate(dir = join(ROOT, 'grok-bot')) {
  const bot = JSON.parse(readFileSync(join(dir, 'bot.json'), 'utf8'));
  if (!bot.skills.includes(bot.gettingStarted)) throw new Error('bot.json: gettingStarted must be one of skills');
  const skills = bot.skills.map((name) => {
    const p = join(dir, name, 'SKILL.md');
    if (!existsSync(p)) throw new Error(`missing ${p}`);
    const content = readFileSync(p, 'utf8');
    const fm = parseSkill(content, p);
    if (fm.name !== name) throw new Error(`${p}: frontmatter name "${fm.name}" must match folder "${name}"`);
    return { name, description: fm.description, content };
  });
  const recipe = { profile: bot.profile, skills, gettingStarted: { skill: bot.gettingStarted }, memory: [], routines: [], plugins: [] };
  return { path: join(dir, 'template.json'), body: JSON.stringify(recipe, null, 2) + '\n' };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const i = process.argv.indexOf('--dir');
  const { path, body } = buildTemplate(i > 0 ? resolve(process.argv[i + 1]) : undefined);
  const cur = existsSync(path) ? readFileSync(path, 'utf8') : null;
  if (process.argv.includes('--check')) {
    if (cur !== body) { console.error(`${path} is out of sync with the SKILL.md files. Run: npm run templates`); process.exit(1); }
    console.log('template.json in sync');
  } else if (cur !== body) { writeFileSync(path, body); console.log(`wrote ${path}`); } else console.log('template.json already up to date');
}
