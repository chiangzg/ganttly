/**
 * Persisted "most recently used remote scope" (user decision 2026-12-10):
 * the bare `/` entry restores it as the default landing when its session is
 * still alive. Only remote scopes are remembered — the local scope is the
 * fallback, not a destination to remember.
 *
 * Deliberately store-free (only imports types) so both the scope store and
 * the default-scope resolver can use it without import cycles.
 */
import type { ScopeRef } from '@/data/projectRef';

const LAST_REMOTE_SCOPE_KEY = 'ganttly:last-remote-scope';

export function rememberLastRemoteScope(scope: ScopeRef): void {
  try {
    localStorage.setItem(LAST_REMOTE_SCOPE_KEY, JSON.stringify(scope));
  } catch {
    // Storage unavailable — the default-scope probe still works, just
    // without "most recently used" preference.
  }
}

export function readLastRemoteScope(): ScopeRef | null {
  try {
    const raw = localStorage.getItem(LAST_REMOTE_SCOPE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ScopeRef> | null;
    if (
      !parsed ||
      typeof parsed.instanceId !== 'string' ||
      typeof parsed.workspaceId !== 'string' ||
      parsed.instanceId === 'local'
    ) {
      return null;
    }
    return { instanceId: parsed.instanceId, workspaceId: parsed.workspaceId };
  } catch {
    return null;
  }
}
