#!/usr/bin/env node
// CLI mirror of the MCP tools:  npm run --silent cli -- <command> [--arg value ...]
import { parseArgs, helpText } from '../vendor/siteless-core/index.mjs';
import { createApp, defaultDbPath } from '../src/app.mjs';

async function main() {
  const { registry, service } = createApp();
  const argv = process.argv.slice(2);
  if (!argv.length || ['help', '--help', '-h'].includes(argv[0])) { console.log(helpText(registry.COMMANDS, `siteless-${service.name}`)); return; }
  const { name, args } = parseArgs(argv, registry.COMMAND_MAP);
  const ctx = registry.createContext({ dbPath: defaultDbPath() });
  console.log(JSON.stringify(await registry.runCommand(ctx, name, args), null, 2));
}
main().catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
