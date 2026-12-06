#!/usr/bin/env node
// stdio MCP server. No network listener: the MCP host starts this process.
import { serve } from '../vendor/siteless-core/index.mjs';
import { createApp, defaultDbPath, VERSION } from '../src/app.mjs';

const { registry, service } = createApp();
const ctx = registry.createContext({ dbPath: defaultDbPath() });
process.stderr.write(`siteless-${service.name} MCP on stdio (no network listener)\n`);
serve({ registry, ctx, serverInfo: { name: `siteless-${service.name}`, version: VERSION } });
