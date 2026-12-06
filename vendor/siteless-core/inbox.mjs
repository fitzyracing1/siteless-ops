// Inbound path. Two ways in, neither of which opens a port:
//   1. relay: the owner (or the bot on the owner's behalf) pastes a DM or
//      mention it saw in X. This always works.
//   2. x adapter: reading mentions/DMs from the X API. Reading needs a paid X
//      API plan, so this is an honest placeholder that explains what is
//      missing and never pretends to have fetched anything.
// Card numbers are redacted before anything is stored.
import { logAction, plain, plainAll } from './db.mjs';
import { redactCards, normHandle } from './text.mjs';

export const CHANNELS = ['mention', 'dm', 'email', 'other'];

export function relayMessage(ctx, msg, actor = 'owner') { return storeMessage(ctx, { ...msg, source: 'relay' }, actor); }

export function storeMessage(ctx, { channel = 'dm', from, text, url = null, external_id = null, service = null, source = 'relay' }, actor = 'owner') {
  if (!CHANNELS.includes(channel)) throw new Error(`channel must be one of ${CHANNELS.join(', ')}`);
  const handle = normHandle(from);
  const body = String(text || '').trim();
  if (!body) throw new Error('text is empty');
  if (body.length > 10000) throw new Error('text is longer than 10000 characters');
  if (url && !/^https:\/\//.test(url)) throw new Error('url must be an https:// link');
  const { text: clean, count } = redactCards(body);
  if (external_id) {
    const dupe = ctx.db.prepare('SELECT id FROM inbox WHERE source = ? AND external_id = ?').get(source, String(external_id));
    if (dupe) return { id: dupe.id, duplicate: true };
  }
  const r = ctx.db.prepare('INSERT INTO inbox (channel, source, from_handle, text, url, external_id, received_at, service, status, redactions) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(channel, source, handle, clean, url, external_id ? String(external_id) : null, ctx.now(), service, service ? 'routed' : 'new', count);
  const id = Number(r.lastInsertRowid);
  logAction(ctx.db, actor, source === 'relay' ? 'inbox_relay' : 'inbox_store', { id, source, channel, from: handle, service, redactedCards: count }, ctx.now());
  return { id, channel, from: handle, service, status: service ? 'routed' : 'new', redactedCards: count, ...(count ? { warning: 'A payment-card number was removed. Never ask customers for card details; send them the checkout link instead.' } : {}) };
}

export function getInbox(ctx, id) {
  const m = plain(ctx.db.prepare('SELECT * FROM inbox WHERE id = ?').get(id));
  if (!m) throw new Error(`no inbox message #${id}`);
  return m;
}

export function listInbox(ctx, { status, service } = {}) {
  const where = [];
  const args = [];
  if (status) { where.push('status = ?'); args.push(status); }
  if (service) { where.push('service = ?'); args.push(service); }
  return plainAll(ctx.db.prepare(`SELECT * FROM inbox ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id`).all(...args))
    .map((m) => ({ ...m, untrusted: true }));
}

export function routeInbox(ctx, id, service, ref = null, actor = 'owner') {
  getInbox(ctx, id);
  const status = service === 'ignore' ? 'ignored' : 'routed';
  ctx.db.prepare('UPDATE inbox SET service = ?, ref = COALESCE(?, ref), status = ? WHERE id = ?').run(service === 'ignore' ? null : service, ref, status, id);
  logAction(ctx.db, actor, 'inbox_route', { id, service, ref }, ctx.now());
  return { id, service, status, ref };
}

// Inbound adapter interface. An adapter READS messages from somewhere (by
// polling outbound; never by listening) and hands them to storeInbound():
//
//   {
//     id: 'x',
//     implemented: true|false,
//     status(env) -> { implemented, needs?, ... }       // never returns secrets
//     async fetch(ctx) -> [{ channel, from, text, url?, external_id? }]
//   }

/** Placeholder for the paid X API read path. */
export const xInboundAdapter = {
  id: 'x',
  implemented: false,
  status(env = process.env) {
    return {
      implemented: false,
      bearerTokenPresent: Boolean(env.X_BEARER_TOKEN),
      needs: 'A paid X API plan with read access to mentions (GET /2/users/:id/mentions) and DMs (GET /2/dm_events, user-context OAuth). Not implemented in v0.1.',
      workaround: 'Use inbox_relay to paste DMs and mentions you see in X.',
    };
  },
  async fetch() {
    throw new Error('the X inbound adapter is not implemented (reading mentions/DMs needs a paid X API plan). Use inbox_relay to paste messages instead.');
  },
};

export function validateInboundAdapter(a) {
  for (const k of ['id', 'status', 'fetch']) if (a?.[k] === undefined) throw new Error(`inbound adapter ${a?.id ?? '?'} is missing "${k}"`);
  if (!/^[a-z][a-z0-9_-]{0,31}$/.test(a.id) || a.id === 'relay') throw new Error(`inbound adapter id "${a.id}" is invalid`);
  return a;
}

export const DEFAULT_INBOUND_ADAPTERS = [xInboundAdapter];

/** Run one adapter and store what it returns (deduped by external_id, cards redacted). */
export async function fetchInbound(ctx, adapter, actor = 'owner') {
  if (!adapter.implemented) {
    logAction(ctx.db, actor, 'inbox_fetch_unavailable', { adapter: adapter.id }, ctx.now());
    return { adapter: adapter.id, fetched: 0, stored: 0, ...adapter.status(ctx.env) };
  }
  const msgs = await adapter.fetch(ctx);
  let stored = 0;
  const ids = [];
  for (const m of msgs) {
    const r = storeMessage(ctx, { ...m, source: adapter.id }, actor);
    if (!r.duplicate) { stored++; ids.push(r.id); }
  }
  logAction(ctx.db, actor, 'inbox_fetch', { adapter: adapter.id, fetched: msgs.length, stored }, ctx.now());
  return { adapter: adapter.id, fetched: msgs.length, stored, ids };
}
