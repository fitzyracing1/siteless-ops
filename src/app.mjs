// Wires the vendored siteless core to this one service.
import { join } from 'node:path';
import { buildRegistry, dataDir } from '../vendor/siteless-core/index.mjs';
import service from './service.mjs';

export const SERVICE = service;
export const VERSION = '0.1.0';

export function defaultDbPath(env = process.env) {
  return env.SITELESS_DB_PATH || join(dataDir(env), `${service.name}.db`);
}

export function createApp() {
  const registry = buildRegistry([service]);
  return { registry, service };
}
