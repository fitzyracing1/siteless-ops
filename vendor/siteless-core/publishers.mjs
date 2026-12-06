// Pluggable publisher interface. A publisher is the ONLY kind of code that
// sends something public, and it is only ever called from approveItem() in
// queue.mjs, after an explicit approval of that exact outbox item.
//
//   {
//     id: 'x',                         // stored on each outbox item
//     description: '...',
//     kinds: ['post', 'reply', 'dm'],  // what it accepts as drafts
//     maxLength: { post: 280, ... },
//     length(text) -> number,          // platform-weighted length
//     status(env) -> { mode: 'dry-run'|'live', ... }   // never returns secrets
//     async publish(item, { env, fetch }) -> { dryRun, externalId?, url?, request, status? }
//   }
//
// DM drafts are never sent by any publisher: approving one makes it
// ready_to_send for the owner to send by hand. Publishers must default to
// dry-run and read credentials from the environment at call time only.
import { publishToX, publisherStatus } from './x-publisher.mjs';
import { xLength } from './text.mjs';

export const xPublisher = {
  id: 'x',
  description: 'X (api.x.com/2/tweets, OAuth 1.0a user context). Dry-run unless SITELESS_X_PUBLISH=live and the four X_* env vars are set.',
  kinds: ['post', 'reply', 'dm'],
  maxLength: { post: 280, reply: 280, dm: 10000 },
  length: xLength,
  status: (env) => publisherStatus(env),
  async publish(item, { env, fetch }) {
    const r = await publishToX(item.text, { env, fetch, inReplyTo: item.kind === 'reply' ? item.in_reply_to : null });
    return { ...r, externalId: r.xPostId, url: r.xPostId ? `https://x.com/i/status/${r.xPostId}` : null };
  },
};

const REQUIRED = ['id', 'kinds', 'maxLength', 'length', 'status', 'publish'];
export function validatePublisher(p) {
  for (const k of REQUIRED) if (p?.[k] === undefined) throw new Error(`publisher ${p?.id ?? '?'} is missing "${k}"`);
  if (!/^[a-z][a-z0-9_-]{0,31}$/.test(p.id)) throw new Error(`publisher id "${p.id}" is invalid`);
  for (const k of p.kinds) if (!['post', 'reply', 'dm'].includes(k)) throw new Error(`publisher ${p.id}: unknown kind ${k}`);
  return p;
}

export const DEFAULT_PUBLISHERS = [xPublisher];
