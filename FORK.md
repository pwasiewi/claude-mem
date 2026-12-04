# Privacy fork of claude-mem

Unofficial fork of [thedotmack/claude-mem](https://github.com/thedotmack/claude-mem), based on
upstream tag `v17.2.1`. Not affiliated with or endorsed by the upstream project. Licensed under
Apache-2.0 like upstream (`LICENSE`, `NOTICE`); this file is the statement of changes that the
licence asks for. Branch `local` carries the changes; `main` follows upstream.

**Goal:** the local worker, hooks and search keep working, and nothing leaves the machine or
changes the installed code unless the *environment of the process* says so. A default, a settings
file, a config file or an HTTP request to the local worker cannot open any of the gates below.

## The two switches

| Environment variable | Meaning |
|---|---|
| `CLAUDE_MEM_LOCAL_EGRESS_HOSTS` | Hosts the process may connect to besides this machine. Comma or space separated; an entry is an exact host or `.suffix` for a domain and its subdomains; `*` removes the guard. Empty or unset: loopback only. |
| `CLAUDE_MEM_LOCAL_ALLOW` | Features that may run: `telemetry`, `auto-update`, `messages`, `downloads`, `installer`, `server-api`, `agent-rules`, `context`, `deliverables`. Empty or unset: none. |

Examples:

    # the default: observer through the local Claude Code CLI, nothing else
    (nothing set)

    # observer through OpenRouter
    CLAUDE_MEM_LOCAL_EGRESS_HOSTS=openrouter.ai

    # first start on a new machine: let uv fetch Chroma and bun fetch plugin dependencies once
    CLAUDE_MEM_LOCAL_ALLOW=downloads CLAUDE_MEM_LOCAL_EGRESS_HOSTS=github.com,.githubusercontent.com

## What changed

**Network guard** (`src/shared/local-egress-guard.ts`, imported by the logger so every service
bundle carries it): wraps `fetch`, `WebSocket` and `http(s).request/get`. A connection to a host
that is neither loopback, nor `CLAUDE_MEM_WORKER_HOST`, nor listed in
`CLAUDE_MEM_LOCAL_EGRESS_HOSTS` is refused with error code `ECLAUDE_MEM_EGRESS_BLOCKED` and logged
once per host to `<data dir>/logs/egress-blocked.log`. This is what stops, without a gate of their
own: cloud sync and its realtime socket, the hosted "intent" prompt upload, history import, focus
share, media upload, TeamBrain, the hosted observer gateway, OpenRouter/Gemini/compatible
providers, the model catalogue fetch, the tree-sitter download, Telegram, Notion and webhooks.

**Feature gates** (`src/shared/local-allow.ts`):

| Feature | Gated at |
|---|---|
| `telemetry` | consent can never resolve to true (`telemetry/consent.ts`); the PostHog client cannot be constructed (`telemetry/telemetry.ts` `getClient`); `captureEvent`, `captureException`, `captureSetupEvent`, exception autocapture, the CLI sender and the backfill each return early |
| `auto-update` | the setting parses as off (`auto-update-check.ts` `parseAutoUpdateSwitch`); nothing may start a supervisor, installer or apply (`auto-update-launch.ts` `assertRealAutoUpdateAllowed`); the setting's default is `false` |
| `messages` | `nextClaudeMemMessage` returns nothing: no promotional text enters the agent's context |
| `downloads` | the Chroma sidecar runs with `UV_OFFLINE=1`, `UV_PYTHON_DOWNLOADS=never`, `HF_HUB_OFFLINE=1`, `TRANSFORMERS_OFFLINE=1`; the setup hook does not run `bun install` (`plugin/scripts/version-check.js`); the hook runner passes `--no-install` to Bun (`plugin/scripts/bun-runner.js`) |
| `installer` | the worker does not start the installer in resume mode (`setup/resume-installer.ts`); the setup hook does not print the hint to run `npx claude-mem@latest install` (`plugin/scripts/version-check.js`) |
| `server-api` | the worker does not mount the server runtime's `/api/auth/*`, `/v1/*` and `/healthz` routes (`server/auth/BetterAuthRoutes.ts`, `server/routes/v1/ServerV1Routes.ts`); the server runtime (`CLAUDE_MEM_RUNTIME=server-beta`) needs this feature named |
| `agent-rules` | the MCP server sends no `instructions` to the host agent (`shared/memory-instructions.ts` `mcpServerInstructions`; upstream tells the agent to use `work_state_write` instead of its own to-do tool and `save_memory` for notes); work state is off: no `work_state_*` tools, no work-state section (`shared/work-state-setting.ts`) |
| `context` | a hook hands nothing back to the host agent: no session-start timeline, no prior observations attached to a `Read`, no denial of a full-file `Read`, no rewritten tool input, no block decision or message. Replaced by the no-op result at the one place results are emitted (`cli/hook-command.ts` `withoutAgentContext`); capture is unaffected |
| `deliverables` | the Stop hook does not copy files the agent wrote into `<data dir>/deliverables/<project>/` (`cli/deliverables-capture.ts`) |

**Removed outright:** the viewer's GitHub star-count request (`ui/viewer/hooks/useGitHubStars.ts`).

**Security fixes found in review:**

- `work-view/work-product.mjs` `servableFile`: a recorded file path could be a symbolic link to any
  file readable by the worker's user and was served; the last path component must now be a regular
  file and the resolved target a servable kind.
- `SettingsRoutes.ts`: `CLAUDE_MEM_CLAUDE_CONFIG_DIR` and `CLAUDE_MEM_OBSERVER_CLAUDE_CONFIG_DIR`
  are file-only (they redirect the credential profile and the transcript directory).
- `server/Server.ts`: `/api/admin/restart` and `/api/admin/shutdown` refuse a request whose
  `Origin` is not the worker's own page.
- `utils/logger.ts`: the logs directory is created 0700 and log files 0600.

**Behaviour changes for a deliberately disabled plugin entry:** the plugin being disabled in Claude
Code's `enabledPlugins` no longer stops capture, unless `CLAUDE_MEM_RESPECT_PLUGIN_DISABLED=1`
(`shared/plugin-state.ts`, `plugin/scripts/bun-runner.js`). This fork is run with the plugin entry
off (no context injection) and hooks configured by hand.

**Observer environment:** `ANTHROPIC_MODEL`, `ANTHROPIC_DEFAULT_{OPUS,SONNET,HAIKU}_MODEL` and
`ANTHROPIC_SMALL_FAST_MODEL` are not passed to the SDK subprocess (`shared/EnvManager.ts`).

## What is NOT covered

- **The observer itself.** With provider `claude` (the default) the worker starts the Claude Code
  CLI as a child process, and that process sends session content to Anthropic under your own
  login. That is the product working as intended; the guard does not see child processes. To keep
  everything local, point the observer at a local OpenAI-compatible endpoint.
- **Child processes in general**, raw sockets from `node:net`/`node:tls`, and the browser side of
  the viewer (it only talks to the worker; promotional links remain as plain links).
- **The interactive installer** (`npx claude-mem install`): do not run it from this fork. It
  defaults the provider to the vendor's hosted observer and pipes remote install scripts to a shell.
- **The local API has no authentication by default** (upstream design): any local process or user
  can read and change the store through the loopback port. Set `CLAUDE_MEM_LOCAL_API_TOKEN` in
  `settings.json` (file-only) to close that.
- **Redaction is off by default** (`CLAUDE_MEM_REDACT_ENABLED`): secrets in tool output are stored
  and logged as captured.
- Not reviewed: the server runtime under `src/server` beyond the auth and `/v1` files the worker
  includes, the iMessage/Photon observers, and the integration packages outside `src/`.

## Installing without the upstream installer

The committed `plugin/` directory is the whole runtime: the worker, the hooks and the MCP server
start from it with `node` and `bun` on the PATH and no `node_modules` (the tree-sitter tools
`smart_search`, `smart_outline` and `smart_unfold` then report missing grammars). It may be
installed read-only; everything written goes to the data directory. Releases of this fork attach
that directory as `claude-mem-fork-<commit>.tar.gz`.

## Building

    bun install --ignore-scripts
    npm run build

The built scripts under `plugin/scripts` are committed, as upstream does.
