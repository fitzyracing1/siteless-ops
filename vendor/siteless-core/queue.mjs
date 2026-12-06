// The outbox (approval queue) shared by every service. Services call
// queueDraft(); nothing leaves the machine until queue_approve is called for
// that exact item, and then only through the item's publisher (X by default).
//
// kinds:
//   post   a public post                     (sent by the publisher on approval)
//   reply  a public reply to a post id       (sent by the publisher on approval)
//   dm     a direct-message draft to one handle. NEVER sent by software:
//          approving marks it ready_to_send and returns the text for the owner
//          to send by hand.
import { logAction, plain, plainAll } from './db.mjs';
import { containsCard } from './text.mjs';

export const KINDS = ['post', 'reply', 'dm'];

function publisherFor(ctx, id) {
  const p = ctx.publishers?.[id];
  if (!p) throw new Error(`no publisher "${id}" (available: ${Object.keys(ctx.publishers || {}).join(', ') || 'none'})`);
  return p;
}

function checkText(p, kind, text) {
  if (containsCard(text)) throw new Error('refusing text that contains a payment-card number');
  const max = p.maxLength[kind];
  const len = p.length(text);
  if (len > max) throw new Error(`text is ${len} characters; the ${p.id} limit for a ${kind} is ${max}`);
  return len;
}

export function queueDraft(ctx, { service, publisher = 'x', kind = 'post', text, to = null, inReplyTo = null, ref = null }, actor = 'bot') {
  const p = publisherFor(ctx, publisher);
  if (!KINDS.includes(kind) || !p.kinds.includes(kind)) throw new Error(`kind must be one of ${p.kinds.join(', ')} for publisher ${p.id}`);
  text = String(text || '').trim();
  if (!text) throw new Error('text is empty');
  const len = checkText(p, kind, text);
  if (kind === 'dm' && !to) throw new Error('a dm draft needs "to" (the recipient handle)');
  if (kind === 'reply' && !inReplyTo) throw new Error('a reply needs in_reply_to (the post id being answered)');
  const dupe = ctx.db.prepare("SELECT id FROM outbox WHERE text = ? AND kind = ? AND publisher = ? AND IFNULL(to_handle,'') = IFNULL(?,'') AND status IN ('pending','approved','ready_to_send','posted','sent')").get(text, kind, p.id, to);
  if (dupe) throw new Error(`the same text is already in the queue as #${dupe.id}`);
  const r = ctx.db.prepare('INSERT INTO outbox (service, publisher, kind, text, to_handle, in_reply_to, ref, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(service, p.id, kind, text, to, inReplyTo ? String(inReplyTo) : null, ref, ctx.now(), actor);
  const id = Number(r.lastInsertRowid);
  logAction(ctx.db, actor, 'queue_draft', { id, service, publisher: p.id, kind, to, inReplyTo, ref }, ctx.now());
  return { queued: id, service, publisher: p.id, kind, status: 'pending', text, length: len, next: `Nothing is sent until queue_approve is called for #${id} with the owner's explicit OK.` };
}

export function getQueueItem(ctx, id) {
  const item = plain(ctx.db.prepare('SELECT * FROM outbox WHERE id = ?').get(id));
  if (!item) throw new Error(`no queue item #${id}`);
  return item;
}

export function listQueue(ctx, { status, service } = {}) {
  const where = [];
  const args = [];
  if (status) { where.push('status = ?'); args.push(status); }
  if (service) { where.push('service = ?'); args.push(service); }
  return plainAll(ctx.db.prepare(`SELECT * FROM outbox ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id`).all(...args));
}

/** Approve one item. Calls the owning service's onQueueApproved hook once it has left (or is ready to leave). */
export async function approveItem(ctx, id, approvedBy, hooks = {}) {
  const item = getQueueItem(ctx, id);
  if (!['pending', 'approved', 'failed'].includes(item.status)) throw new Error(`item #${id} is ${item.status}; only pending, approved or failed items can be approved`);
  if (!String(approvedBy || '').trim()) throw new Error('approved_by is required');
  const p = publisherFor(ctx, item.publisher);
  const now = ctx.now();
  ctx.db.prepare("UPDATE outbox SET status = 'approved', decided_at = ?, decided_by = ? WHERE id = ?").run(now, approvedBy, id);
  logAction(ctx.db, approvedBy, 'queue_approve', { id, service: item.service, publisher: p.id, kind: item.kind }, now);
  const hook = hooks[item.service];
  if (item.kind === 'dm') {
    ctx.db.prepare("UPDATE outbox SET status = 'ready_to_send' WHERE id = ?").run(id);
    logAction(ctx.db, 'queue', 'dm_ready', { id, to: item.to_handle }, ctx.now());
    await hook?.(ctx, { ...item, status: 'ready_to_send' });
    return { id, status: 'ready_to_send', kind: 'dm', to: item.to_handle, text: item.text, note: `DMs are never sent by this software. Send this text yourself to @${item.to_handle}, then call queue_mark_sent.` };
  }
  try {
    const res = await p.publish(item, { env: ctx.env, fetch: ctx.fetch });
    if (res.dryRun) {
      logAction(ctx.db, 'publisher', 'dry_run', { id, publisher: p.id, request: res.request }, ctx.now());
      return { id, status: 'approved', dryRun: true, wouldSend: res.request, publisher: res.status ?? p.status(ctx.env), note: `Dry run: nothing was sent. Switch the ${p.id} publisher to live mode, then approve again to send.` };
    }
    ctx.db.prepare("UPDATE outbox SET status = 'posted', posted_at = ?, external_id = ?, url = ?, error = NULL WHERE id = ?").run(ctx.now(), res.externalId ?? null, res.url ?? null, id);
    logAction(ctx.db, 'publisher', 'posted', { id, publisher: p.id, externalId: res.externalId }, ctx.now());
    await hook?.(ctx, { ...item, status: 'posted', external_id: res.externalId });
    return { id, status: 'posted', externalId: res.externalId, url: res.url ?? null };
  } catch (err) {
    ctx.db.prepare("UPDATE outbox SET status = 'failed', error = ? WHERE id = ?").run(String(err.message).slice(0, 500), id);
    logAction(ctx.db, 'publisher', 'post_failed', { id, publisher: p.id, error: String(err.message).slice(0, 200) }, ctx.now());
    throw err;
  }
}

export function rejectItem(ctx, id, reason, actor) {
  const item = getQueueItem(ctx, id);
  if (['posted', 'sent'].includes(item.status)) throw new Error(`item #${id} is already ${item.status}`);
  ctx.db.prepare("UPDATE outbox SET status = 'rejected', decided_at = ?, decided_by = ?, decision_note = ? WHERE id = ?").run(ctx.now(), actor, reason || null, id);
  logAction(ctx.db, actor, 'queue_reject', { id, reason: reason || null }, ctx.now());
  return { id, status: 'rejected' };
}

export function editItem(ctx, id, text, actor) {
  const item = getQueueItem(ctx, id);
  if (item.status !== 'pending') throw new Error(`only pending items can be edited; #${id} is ${item.status}`);
  const t = String(text).trim();
  const len = checkText(publisherFor(ctx, item.publisher), item.kind, t);
  ctx.db.prepare('UPDATE outbox SET text = ? WHERE id = ?').run(t, id);
  logAction(ctx.db, actor, 'queue_edit', { id }, ctx.now());
  return { id, status: 'pending', text: t, length: len };
}

export function markSent(ctx, id, actor) {
  const item = getQueueItem(ctx, id);
  if (item.status !== 'ready_to_send') throw new Error(`only approved DM drafts (ready_to_send) can be marked sent; #${id} is ${item.status}`);
  ctx.db.prepare("UPDATE outbox SET status = 'sent', posted_at = ? WHERE id = ?").run(ctx.now(), id);
  logAction(ctx.db, actor, 'dm_marked_sent', { id, to: item.to_handle }, ctx.now());
  return { id, status: 'sent' };
}
