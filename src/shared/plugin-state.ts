
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import { logger } from '../utils/logger.js';
import { parseJsonWithBom } from './atomic-json.js';

const PLUGIN_SETTINGS_KEY = 'claude-mem@thedotmack';

export function isPluginDisabledInClaudeSettings(): boolean {
  // Local patch: the plugin entry stays disabled in Claude Code purely to
  // drop context injection; capture keeps running via manual hooks, so never
  // report "disabled" to the worker/hook paths.
  //
  // Gated on an env var rather than a bare `return false` on purpose: a bare
  // return makes the rest of the function unreachable, and TypeScript does not
  // apply control-flow narrowing inside unreachable code — that is what produced
  // the long-standing `plugin-state.ts TS18046 'error' is of type 'unknown'`
  // error (it was our patch, not an upstream defect). Keeping the body reachable
  // typechecks clean and leaves an escape hatch to restore upstream behaviour.
  if (process.env.CLAUDE_MEM_RESPECT_PLUGIN_DISABLED !== '1') return false;
  try {
    const claudeConfigDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
    const settingsPath = join(claudeConfigDir, 'settings.json');
    if (!existsSync(settingsPath)) return false;
    const raw = readFileSync(settingsPath, 'utf-8');
    const settings = parseJsonWithBom<Record<string, any>>(raw);
    return settings?.enabledPlugins?.[PLUGIN_SETTINGS_KEY] === false;
  } catch (error: unknown) {
    logger.error('CONFIG', 'Failed to read Claude settings', { error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}
