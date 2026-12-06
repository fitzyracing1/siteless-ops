# Security model

siteless-ops has **no website, no admin panel and no network listener**.
It is driven through an MCP host (Grok Bot) or the CLI on the machine where it
runs, and anything public goes out only through the outbox after the owner
approves that exact item.

## What the no-site design removes

| Removed | Why |
|---|---|
| Web attacks (XSS, CSRF, session theft, admin brute force) | No HTML is served; there are no logins. |
| Exposed ports, web-framework RCE, DDoS on the app | The MCP server only talks over stdin/stdout. `test/safety.test.mjs` fails the build if `node:http`, `node:net`, `node:tls`, `createServer` or `.listen(` appear in shipped code. |
| A hosted database to breach | One SQLite file in `~/.siteless` (folder mode 0700). Nothing is uploaded. |
| Card data exposure | Luhn-valid card numbers are removed from inbound text and refused in drafts. |
| Silent auto-posting | Only `queue_approve` on one item, with `approved_by` recorded, sends anything. Dry-run by default. DM drafts are never sent by software. |
| Undetected history edits | Append-only, SHA-256 hash-chained action log; SQLite triggers reject UPDATE/DELETE; `siteless_audit_log` verifies the chain. |

## What still matters

1. **The bot is the control panel.** Whoever can talk to your assistant can
   ask it to approve things. The skills tell it to require your explicit OK
   for each item, but the real control is the assistant's rules and the
   account it runs under.
2. **Prompt injection.** DMs, mentions and other outside text are
   attacker-controlled. They are stored as data and marked untrusted; approval
   steps mean a fooled model can only draft, not act.
3. **The machine.** Anyone with your user account can read the database and
   environment and run the CLI. The hash chain makes edits detectable, not
   impossible. Keep the machine patched and back up `~/.siteless`.
4. **X API keys.** Keep `X_API_KEY`, `X_API_SECRET`, `X_ACCESS_TOKEN`,
   `X_ACCESS_TOKEN_SECRET` in the environment or a secret manager, never in
   the repo. CI fails on common token patterns and committed `.env` files.
5. **X itself.** Posts are public and permanent once seen. Reading mentions
   and DMs needs a paid X API plan and is not implemented: relay them.
6. **Dependencies.** None. Node.js built-ins only (`node:sqlite` is still
   experimental in Node 22 and 24).

## Ops-specific

- **SSH access.** Ops uses this machine's existing `~/.ssh/config` aliases and
  ssh agent. Keys are never stored here, and an ops config containing a key,
  password or `identity_file` is rejected. If this machine can SSH somewhere,
  so can anyone who controls it: scope the remote accounts and use narrow
  sudoers rules that allow only the allowlisted commands.
- **Allowlist only.** Commands have a fixed argv and regex-checked parameters
  (no shell string, no leading `-`). Change commands need `ops_request` then
  `ops_approve`; requests expire after 1 hour and are refused if the
  allowlist changed. Execution is dry-run unless `SITELESS_OPS_EXECUTE=live`.
- **Remote shell.** ssh hands the command to the remote user's shell;
  arguments are single-quoted and regex-checked, but keep parameter patterns
  tight.
- **Command output is untrusted** and returned marked as such.

Report problems through a private security advisory on this repository.
