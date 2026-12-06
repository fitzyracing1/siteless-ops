// Builds one command registry from the core tools plus each service's tools.
// The MCP server and the CLI both expose exactly this list.
import { openDb } from './db.mjs';
import { coreCommands } from './core-commands.mjs';
import { DEFAULT_PUBLISHERS, validatePublisher } from './publishers.mjs';
import { DEFAULT_INBOUND_ADAPTERS, validateInboundAdapter } from './inbox.mjs';

const PREFIXES = ['siteless_', 'inbox_', 'queue_'];

/**
 * services:  [{ name, schema?, commands, onQueueApproved?, publishers?, inboundAdapters? }]
 * options:   { publishers?, inboundAdapters? }  (default: the X publisher and the X inbound placeholder)
 */
export function buildRegistry(services, { publishers = DEFAULT_PUBLISHERS, inboundAdapters = DEFAULT_INBOUND_ADAPTERS } = {}) {
  for (const s of services) {
    if (!/^[a-z][a-z0-9]{0,23}$/.test(s.name || '')) throw new Error(`service name "${s.name}" must be 1-24 of a-z, 0-9, starting with a letter`);
    if (['siteless', 'inbox', 'queue'].includes(s.name)) throw new Error(`service name "${s.name}" is reserved`);
  }
  const allPublishers = [...publishers, ...services.flatMap((s) => s.publishers || [])].map(validatePublisher);
  const allInbound = [...inboundAdapters, ...services.flatMap((s) => s.inboundAdapters || [])].map(validateInboundAdapter);
  const pubMap = Object.fromEntries(allPublishers.map((p) => [p.id, p]));
  if (Object.keys(pubMap).length !== allPublishers.length) throw new Error('duplicate publisher id');
  const hooks = Object.fromEntries(services.filter((s) => s.onQueueApproved).map((s) => [s.name, s.onQueueApproved]));
  const commands = [...coreCommands({ services, hooks, publishers: allPublishers, inboundAdapters: allInbound })];
  for (const s of services) {
    for (const c of s.commands) {
      if (!c.name.startsWith(`${s.name}_`)) throw new Error(`service ${s.name}: tool ${c.name} must be prefixed ${s.name}_`);
      commands.push({ ...c, service: s.name });
    }
  }
  for (const c of commands) {
    if (!c.service && !PREFIXES.some((p) => c.name.startsWith(p))) throw new Error(`core tool ${c.name} has no namespace prefix`);
  }
  const map = new Map();
  for (const c of commands) { if (map.has(c.name)) throw new Error(`duplicate tool ${c.name}`); map.set(c.name, c); }

  function createContext({ dbPath, env = process.env, fetch = globalThis.fetch, now = () => Date.now(), ...extra } = {}) {
    const ctx = { ...extra, env, fetch, now, publishers: pubMap };
    ctx.db = openDb(dbPath ?? (env.SITELESS_DB_PATH || undefined), services.map((s) => s.schema).filter(Boolean));
    return ctx;
  }

  async function runCommand(ctx, name, args = {}) {
    const c = map.get(name);
    if (!c) throw new Error(`unknown command "${name}"`);
    args = Object.fromEntries(Object.entries(args || {}).filter(([, v]) => v !== undefined && v !== null));
    const props = c.inputSchema.properties;
    for (const k of Object.keys(args)) if (!(k in props)) throw new Error(`${name}: unknown argument "${k}"`);
    for (const k of c.inputSchema.required || []) if (args[k] === undefined || args[k] === '') throw new Error(`${name}: "${k}" is required`);
    for (const [k, v] of Object.entries(args)) {
      const p = props[k];
      if (p.type === 'number' && typeof v !== 'number') throw new Error(`${name}: "${k}" must be a number`);
      if (p.type === 'string' && typeof v !== 'string') throw new Error(`${name}: "${k}" must be a string`);
      if (p.type === 'boolean' && typeof v !== 'boolean') throw new Error(`${name}: "${k}" must be true or false`);
      if (p.type === 'array' && !Array.isArray(v)) throw new Error(`${name}: "${k}" must be an array`);
      if (p.enum && !p.enum.includes(v)) throw new Error(`${name}: "${k}" must be one of ${p.enum.join(', ')}`);
    }
    return c.run(ctx, args);
  }

  return { COMMANDS: commands, COMMAND_MAP: map, createContext, runCommand, publishers: allPublishers, inboundAdapters: allInbound, services: services.map((s) => s.name), instructions: services.map((s) => s.instructions).filter(Boolean) };
}
