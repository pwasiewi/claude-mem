/**
 * Privacy fork: process-wide network guard. Importing this module (the logger
 * does, so every bundle gets it) wraps fetch, WebSocket and http(s).request so
 * that a connection to anything but this machine is refused unless the host is
 * named in the ENVIRONMENT variable CLAUDE_MEM_LOCAL_EGRESS_HOSTS:
 *
 *   CLAUDE_MEM_LOCAL_EGRESS_HOSTS=api.anthropic.com,.openrouter.ai
 *   CLAUDE_MEM_LOCAL_EGRESS_HOSTS=*          (upstream behaviour: no guard)
 *
 * An entry is an exact host, or ".suffix" for a domain and its subdomains.
 * Always allowed: loopback names and addresses, and CLAUDE_MEM_WORKER_HOST.
 * Only the environment is read; no settings file or HTTP route can widen it.
 *
 * What it does NOT cover: child processes (the Claude Code CLI that the
 * "claude" provider spawns does its own networking, as do npx/git when a user
 * runs the installer), raw sockets from node:net/tls, and the browser side of
 * the viewer. Refusals are appended to <data dir>/logs/egress-blocked.log,
 * once per host per process.
 */
import { appendFileSync, mkdirSync } from 'fs';
import { createRequire, syncBuiltinESMExports } from 'module';
import { homedir } from 'os';
import { join } from 'path';

const GUARD_MARK = Symbol.for('claude-mem.local-egress-guard');

function allowList(): string[] {
  return (process.env.CLAUDE_MEM_LOCAL_EGRESS_HOSTS ?? '').toLowerCase().split(/[\s,]+/).filter(Boolean);
}

function isLoopback(host: string): boolean {
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') return true;
  if (/^127(\.\d{1,3}){3}$/.test(host)) return true;
  if (/^::ffff:127(\.\d{1,3}){3}$/.test(host)) return true;
  return false;
}

/** True when a connection to `hostname` may be opened. Exported for tests. */
export function egressHostAllowed(hostname: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (host === '') return true; // unix socket or relative URL: not a remote host
  if (isLoopback(host)) return true;
  const workerHost = env.CLAUDE_MEM_WORKER_HOST?.toLowerCase().replace(/^\[|\]$/g, '');
  if (workerHost && workerHost === host) return true;
  const list = (env.CLAUDE_MEM_LOCAL_EGRESS_HOSTS ?? '').toLowerCase().split(/[\s,]+/).filter(Boolean);
  for (const entry of list) {
    if (entry === '*') return true;
    if (entry.startsWith('.')) {
      if (host === entry.slice(1) || host.endsWith(entry)) return true;
    } else if (host === entry) {
      return true;
    }
  }
  return false;
}

const reported = new Set<string>();

function report(host: string, via: string): void {
  if (reported.has(host)) return;
  reported.add(host);
  try {
    const dir = join(process.env.CLAUDE_MEM_DATA_DIR || join(homedir(), '.claude-mem'), 'logs');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    appendFileSync(join(dir, 'egress-blocked.log'),
      `${new Date().toISOString()} pid=${process.pid} blocked ${via} to ${host} (not in CLAUDE_MEM_LOCAL_EGRESS_HOSTS)\n`, { mode: 0o600 });
  } catch { /* the refusal itself must not depend on the log */ }
}

function refuse(host: string, via: string): Error {
  report(host, via);
  const error = new TypeError(`fetch failed: ${via} to ${host} refused by the local egress guard (CLAUDE_MEM_LOCAL_EGRESS_HOSTS)`);
  (error as Error & { code?: string }).code = 'ECLAUDE_MEM_EGRESS_BLOCKED';
  return error;
}

function hostOf(target: unknown): string | null {
  try {
    if (typeof target === 'string') return new URL(target).hostname;
    if (target instanceof URL) return target.hostname;
    if (target && typeof target === 'object') {
      const record = target as { url?: unknown; hostname?: unknown; host?: unknown; socketPath?: unknown };
      if (typeof record.url === 'string') return new URL(record.url).hostname;
      if (typeof record.socketPath === 'string') return '';
      if (typeof record.hostname === 'string') return record.hostname;
      if (typeof record.host === 'string') return record.host.replace(/:\d+$/, '');
    }
  } catch { return null; }
  return null;
}

function install(): void {
  const holder = globalThis as Record<PropertyKey, unknown>;
  if (holder[GUARD_MARK]) return;
  holder[GUARD_MARK] = true;
  if (allowList().includes('*')) return;

  const originalFetch = globalThis.fetch;
  if (typeof originalFetch === 'function') {
    const guarded = function fetch(input: Parameters<typeof originalFetch>[0], init?: Parameters<typeof originalFetch>[1]) {
      const host = hostOf(input);
      // An unparseable target is refused: fetch would reject it or resolve it against nothing.
      if (host === null) return Promise.reject(refuse('(unparseable target)', 'fetch'));
      if (!egressHostAllowed(host)) return Promise.reject(refuse(host, 'fetch'));
      return originalFetch.call(globalThis, input, init);
    };
    globalThis.fetch = Object.assign(guarded, originalFetch) as typeof fetch;
  }

  const OriginalWebSocket = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
  if (typeof OriginalWebSocket === 'function') {
    const Guarded = new Proxy(OriginalWebSocket, {
      construct(target, args, newTarget) {
        const host = hostOf(args[0]);
        if (host === null || !egressHostAllowed(host)) throw refuse(host ?? '(unparseable target)', 'WebSocket');
        return Reflect.construct(target, args, newTarget);
      },
    });
    (globalThis as { WebSocket?: typeof WebSocket }).WebSocket = Guarded;
  }

  try {
    const load = createRequire(join(homedir(), 'local-egress-guard.cjs'));
    for (const name of ['http', 'https'] as const) {
      const mod = load(`node:${name}`) as Record<string, unknown>;
      for (const method of ['request', 'get'] as const) {
        const original = mod[method] as (...args: unknown[]) => unknown;
        if (typeof original !== 'function') continue;
        mod[method] = function guardedRequest(this: unknown, ...args: unknown[]) {
          // (url[, options][, cb]) or (options[, cb]); options override the URL's host.
          const fromOptions = args.find(arg => arg && typeof arg === 'object' && !(arg instanceof URL));
          const host = (fromOptions ? hostOf(fromOptions) : null) ?? hostOf(args[0]) ?? 'localhost';
          if (!egressHostAllowed(host)) throw refuse(host, `${name}.${method}`);
          return original.apply(this, args);
        };
      }
    }
    syncBuiltinESMExports();
  } catch { /* no node:module here (a browser bundle): fetch and WebSocket above are what exist */ }
}

// Node and Bun only; a browser bundle that pulls this in through the logger is left alone.
if (typeof process !== 'undefined' && typeof process.versions === 'object' && typeof (globalThis as { window?: unknown }).window === 'undefined') {
  install();
}
