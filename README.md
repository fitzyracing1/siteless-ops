# siteless-ops

Server control with no admin panel: an allowlist of commands per host over your own SSH setup, read-only checks on request, changes only after you approve each one.

Built on the [siteless](https://github.com/fitzyracing1/siteless) backend
template: **no website, no network listener**. Your Grok Bot is the only
control surface (stdio MCP server + CLI), and anything public goes out only
through an approval queue.

## Quickstart

```bash
git clone https://github.com/fitzyracing1/siteless-ops
cd siteless-ops
npm run setup          # installs @fitzyracing/siteless-core if needed, checks Node 22.13+, creates ~/.siteless, self-tests, prints the MCP config
```

Or import the **Siteless Ops** Grok Bot template (`grok-bot/template.json`), or
ask your Grok Bot: "clone https://github.com/fitzyracing1/siteless-ops, run `npm run setup`, then
follow `grok-bot/siteless-ops-getting-started/SKILL.md` with me."

```bash
npm run --silent cli -- help     # every tool
npm start                        # stdio MCP server
npm test                         # unit, MCP, setup, template, no-listener, no-secrets tests
```

A server control plane with no admin panel. An allowlist of named commands per
host; read-only commands run when asked; changing commands need a request and
an explicit approval; everything is audited. Runs locally or over SSH using the
machine's existing `~/.ssh/config`. Keys are never stored here.

```
ops_run uptime ─────────────────────────────────────► execFile (no shell) ─► output (untrusted)
ops_request restart-service {unit: nginx.service} ─► pending #3 (shows exact argv, expires 1h)
   └─ owner says yes ─► ops_approve #3 ─► config hash unchanged? ─► execFile / ssh -- web-1 '...'
```

## Config (`~/.siteless/ops.json` or `SITELESS_OPS_CONFIG`)

See [`examples/ops/ops.example.json`](../../examples/ops/ops.example.json). Each host is
`transport: local` or `transport: ssh` with `ssh_host` set to an alias from
`~/.ssh/config`. Each command has a fixed `argv` array, `mode: read|change`,
and a regex per `{placeholder}` in `params`. Values must fully match and may
not start with `-`. Unknown keys, credentials (`password`, `identity_file`,
`key`, ...), private keys, `user@host` aliases and shell strings are rejected.

## Tools

| Tool | What it does |
|---|---|
| `ops_list_hosts` | Hosts, transport, read/change counts, execution mode |
| `ops_list_commands` | Allowlisted commands for a host |
| `ops_check_config` | Validate the config and show its hash |
| `ops_run` | Run a read-only command (change commands refused) |
| `ops_request` | Create a pending change request showing the exact argv |
| `ops_list_requests` | Pending / approved / rejected / expired |
| `ops_approve` | Approve and run one request (owner's explicit OK only) |
| `ops_reject` | Reject a request |
| `ops_history` | Recent runs with exit codes and truncated output |

## Safety defaults

- Execution is **dry-run** unless `SITELESS_OPS_EXECUTE=live`: the exact
  command is shown and logged, nothing runs.
- Local commands use `execFile` (no shell). SSH runs
  `ssh -o BatchMode=yes -o ConnectTimeout=10 -- <alias> '<quoted argv>'`.
- 30 s default timeout (max 10 min), output capped at 8 KB per stream.
- Tests use a fake runner only; CI never executes a real command or opens SSH.

## Limits

- The remote side still runs the command through the remote user's shell
  (that is how ssh works); arguments are single-quoted and regex-checked.
- Approval is only as strong as the assistant's rules and who can talk to it.
- No interactive commands, no file transfer.

## Layout

| Path | What |
|---|---|
| `src/service.mjs` | This service: schema, tools, hooks |
| `src/app.mjs`, `bin/` | Wiring, stdio MCP server, CLI |
| `@fitzyracing/siteless-core` | The siteless core (npm dependency, pinned at 0.1.0 in package.json) |
| `grok-bot/` | Operating skill, getting-started skill, `bot.json`, generated `template.json` |
| `scripts/` | `setup`, `build-templates`, MCP probe |

## Safe defaults

- Posts and replies: dry-run until `SITELESS_X_PUBLISH=live` and the four `X_*` env vars are set.
- DMs: drafted, never sent by software.
- Reading X mentions/DMs: not implemented (paid X API). Relay them with `inbox_relay`.

See [SECURITY.md](SECURITY.md). MIT licensed, see [LICENSE](LICENSE) and [NOTICE](NOTICE).
