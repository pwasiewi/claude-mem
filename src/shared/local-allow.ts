/**
 * Privacy fork: the one switch for every feature that sends data off this
 * machine or changes the installed code.
 *
 * A feature is allowed only when the ENVIRONMENT of the process names it in
 * CLAUDE_MEM_LOCAL_ALLOW (comma or space separated), e.g.
 *   CLAUDE_MEM_LOCAL_ALLOW=telemetry,auto-update
 * Nothing else can turn a feature on: not settings.json, not the worker's HTTP
 * settings routes, not a config file, not a default. Upstream's own switches
 * still apply on top (a named feature can still be off in settings).
 *
 * Features:
 *   telemetry    PostHog events, exceptions, setup funnel, backfill
 *   auto-update  the daily release check and everything it would install
 *   messages     first-party promotional messages placed into agent context
 *   downloads    package and tool downloads by child processes (uvx for
 *                Chroma, `bun install` for plugin dependencies)
 *   installer    the worker starting the interactive installer in resume mode
 *   server-api   the server runtime's /api/auth and /v1 routes inside the worker
 *   agent-rules  instructions the MCP server sends to the host agent (use
 *                work_state_write as the to-do list, save_memory for notes),
 *                the work_state_* tools and the work-state section
 *   context      anything a hook hands back to the host agent: the session-start
 *                timeline, prior observations attached to a Read, the block of
 *                a full-file Read, rewritten tool input, hook messages
 *   deliverables the Stop hook copying files the agent wrote into
 *                <data dir>/deliverables/<project>/
 * Network destinations are a separate list, see local-egress-guard.ts.
 */
export type LocalFeature = 'telemetry' | 'auto-update' | 'messages' | 'downloads' | 'installer' | 'server-api' | 'agent-rules' | 'context' | 'deliverables';

export function localAllow(feature: LocalFeature, env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.CLAUDE_MEM_LOCAL_ALLOW;
  if (!raw) return false;
  return raw.toLowerCase().split(/[\s,]+/).includes(feature);
}
