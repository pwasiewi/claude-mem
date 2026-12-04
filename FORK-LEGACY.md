# Legacy branch: upstream v13.12.4 with a small local patch

This branch is kept for reference and rollback. It is superseded by branch `local`
(upstream v17.x, environment-only egress gates, see `FORK.md` there).

Base: upstream commit `132b46343e60ecf4057c427736c57b08f7615dfe` (v13.12.4 + 1).

What the single patch commit changes:

- Telemetry is off: the consent default is `false`, and `captureEvent`,
  `captureException`, the CLI telemetry POST and the backfill return early.
  The committed bundles under `plugin/scripts/` were rebuilt with these changes.
- The host's model selection does not reach the SDK subprocess: `ANTHROPIC_MODEL`,
  the `ANTHROPIC_DEFAULT_*_MODEL` variables and `ANTHROPIC_SMALL_FAST_MODEL` are
  dropped from its environment, so `CLAUDE_MEM_MODEL` decides.
- A plugin entry that is disabled in Claude Code's settings no longer stops the
  hooks or the worker (capture through manually registered hooks). Set
  `CLAUDE_MEM_RESPECT_PLUGIN_DISABLED=1` for upstream behaviour.

Unlike `local`, this branch has no egress guard: auto-update, downloads and the
other outbound paths of upstream 13.x are unchanged.
