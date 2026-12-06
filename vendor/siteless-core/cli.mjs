// CLI argument parsing and help, mirroring the MCP tools.
export function parseArgs(argv, commandMap) {
  const [name, ...rest] = argv;
  const args = {};
  const props = commandMap.get(name)?.inputSchema.properties || {};
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i];
    if (!t.startsWith('--')) throw new Error(`unexpected argument "${t}" (use --name value)`);
    const [k, inline] = t.slice(2).split(/=(.*)/s);
    const key = k.replace(/-/g, '_');
    let v = inline !== undefined ? inline : (rest[i + 1] !== undefined && !rest[i + 1].startsWith('--') ? rest[++i] : 'true');
    const schema = props[key];
    if (schema?.type === 'number') v = Number(v);
    if (schema?.type === 'boolean') v = v === 'true' || v === '1' || v === 'yes';
    if (schema?.type === 'array' || schema?.type === 'object') v = JSON.parse(v);
    args[key] = v;
  }
  return { name, args };
}

export function helpText(commands, bin = 'siteless') {
  const lines = [`${bin} <command> [--arg value]   (array/object args take JSON)`, ''];
  let group = null;
  for (const c of commands) {
    const g = c.service || 'core';
    if (g !== group) { lines.push('', `[${g}]`); group = g; }
    const props = Object.keys(c.inputSchema.properties).map((p) => (c.inputSchema.required?.includes(p) ? `--${p}` : `[--${p}]`)).join(' ');
    lines.push(`  ${c.name} ${props}`, `      ${c.description}`);
  }
  return lines.join('\n');
}
