import { createApp } from '../src/app.mjs';

export const T0 = Date.parse('2026-12-06T10:00:00Z');

/** In-memory context: network disabled, controllable clock, optional fakes passed through to ctx. */
export function testCtx({ env = {}, fetch, start = T0, ...extra } = {}) {
  const { registry } = createApp();
  let t = start;
  const ctx = registry.createContext({ dbPath: ':memory:', env, fetch: fetch || (async () => { throw new Error('network disabled in tests'); }), now: () => (t += 1000), ...extra });
  ctx.advance = (ms) => { t += ms; };
  const run = (name, args) => registry.runCommand(ctx, name, args);
  return { ctx, run, registry };
}

export function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    for (const [match, resp] of routes) {
      if (String(url).includes(match)) {
        const r = typeof resp === 'function' ? resp() : resp;
        if (r instanceof Error) throw r;
        return { ok: r.status < 400, status: r.status, json: async () => r.json ?? {}, text: async () => r.text ?? '' };
      }
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  };
  fn.calls = calls;
  return fn;
}

export function fakeRunner(reply = { code: 0, stdout: 'ok\n', stderr: '' }) {
  const calls = [];
  const fn = async (p) => { calls.push(p); return typeof reply === 'function' ? reply(p) : reply; };
  fn.calls = calls;
  return fn;
}
