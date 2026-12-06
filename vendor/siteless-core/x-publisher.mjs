// Low-level X client used by xPublisher (publishers.mjs). It is reached only from queue_approve in
// packages/core/src/queue.mjs, after an explicit approval of that item.
// Reused from fitzyracing1/universal-social (MIT, Joshua Almeida).
//
// Modes:
//   dry-run (default)  nothing is sent; the request is shown and logged.
//   live               needs SITELESS_X_PUBLISH=live AND all four OAuth 1.0a user
//                      credentials in env: X_API_KEY, X_API_SECRET,
//                      X_ACCESS_TOKEN, X_ACCESS_TOKEN_SECRET.
// Credentials are read from the environment at call time and never stored,
// logged, or returned.
import { createHmac, randomBytes } from 'node:crypto';

export const X_POST_URL = 'https://api.x.com/2/tweets';
const CRED_VARS = ['X_API_KEY', 'X_API_SECRET', 'X_ACCESS_TOKEN', 'X_ACCESS_TOKEN_SECRET'];

const pct = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/** RFC 5849 HMAC-SHA1 signature (exported for tests against X's documented example). */
export function oauthSignature(method, url, params, consumerSecret, tokenSecret) {
  const norm = Object.keys(params).sort().map((k) => `${pct(k)}=${pct(params[k])}`).join('&');
  const base = [method.toUpperCase(), pct(url), pct(norm)].join('&');
  return createHmac('sha1', `${pct(consumerSecret)}&${pct(tokenSecret)}`).update(base).digest('base64');
}

export function oauthHeader(method, url, creds, { nonce = randomBytes(16).toString('hex'), timestamp = Math.floor(Date.now() / 1000) } = {}) {
  const oauth = {
    oauth_consumer_key: creds.apiKey, oauth_nonce: nonce, oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(timestamp), oauth_token: creds.accessToken, oauth_version: '1.0',
  };
  oauth.oauth_signature = oauthSignature(method, url, oauth, creds.apiSecret, creds.accessTokenSecret);
  return 'OAuth ' + Object.keys(oauth).sort().map((k) => `${pct(k)}="${pct(oauth[k])}"`).join(', ');
}

export function publisherStatus(env = process.env) {
  const missing = CRED_VARS.filter((v) => !env[v]);
  const wantsLive = env.SITELESS_X_PUBLISH === 'live';
  return {
    mode: wantsLive && !missing.length ? 'live' : 'dry-run',
    liveRequested: wantsLive,
    credentialsPresent: !missing.length,
    missingCredentialVars: missing,
  };
}

/** Publish one already-approved text. Returns { dryRun, xPostId?, request }. */
export async function publishToX(text, { env = process.env, fetch: fetchImpl = globalThis.fetch, inReplyTo = null } = {}) {
  const status = publisherStatus(env);
  const body = inReplyTo ? { text, reply: { in_reply_to_tweet_id: String(inReplyTo) } } : { text };
  const request = { method: 'POST', url: X_POST_URL, body };
  if (status.mode !== 'live') return { dryRun: true, request, status };
  const creds = { apiKey: env.X_API_KEY, apiSecret: env.X_API_SECRET, accessToken: env.X_ACCESS_TOKEN, accessTokenSecret: env.X_ACCESS_TOKEN_SECRET };
  const r = await fetchImpl(X_POST_URL, {
    method: 'POST',
    headers: { Authorization: oauthHeader('POST', X_POST_URL, creds), 'Content-Type': 'application/json', 'User-Agent': 'siteless' },
    body: JSON.stringify(body),
  });
  const resBody = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`X API returned HTTP ${r.status}: ${JSON.stringify(resBody).slice(0, 300)}`);
  return { dryRun: false, xPostId: resBody?.data?.id, request };
}
