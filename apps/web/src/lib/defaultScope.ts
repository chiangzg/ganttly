/**
 * Default-scope resolution for the bare `/` entry (user decision 2026-12-10):
 * when any registered remote instance has a live session, the app should land
 * on that remote workspace instead of the local one — local is only the
 * default when no remote session is alive. Deep links and explicit scope
 * paths are unaffected; only RootRedirect consults this.
 *
 * The auth store is memory-only (the cookie is the source of truth), so the
 * decision always requires one round of `checkAuth` probes. Each probe is
 * bounded by {@link PROBE_TIMEOUT_MS} so an unreachable instance cannot
 * stall the first paint for long.
 */
import type { ScopeRef } from '@/data/projectRef';
import { useAuthStore } from '@/store/useAuthStore';
import { useInstanceStore } from '@/store/useInstanceStore';
import { useScopeStore } from '@/store/useScopeStore';
import { readLastRemoteScope } from './lastRemoteScope';

/** Upper bound for one probe round (auth + workspace list per instance). */
const PROBE_TIMEOUT_MS = 3000;

/** Resolve with null when `promise` neither settles with a value within the budget. */
function withTimeout<T>(promise: Promise<T>): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), PROBE_TIMEOUT_MS);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

/**
 * Probe every registered instance for a live session and pick the default
 * remote scope. Returns null when no remote session is alive (the caller
 * then keeps its local landing). Prefer the most recently used remote scope
 * when it is still valid; otherwise the first authenticated instance's first
 * workspace (registry order: official first, then custom — menu order).
 */
export async function resolveDefaultRemoteScope(): Promise<ScopeRef | null> {
  const instances = useInstanceStore.getState().instances();
  const auth = useAuthStore.getState();
  const profiles = await Promise.all(
    instances.map((instance) => withTimeout(auth.checkAuth(instance))),
  );
  const authed = instances.filter((_, index) => Boolean(profiles[index]));
  if (authed.length === 0) return null;

  const workspaceLists = (
    await Promise.all(
      authed.map((instance) => withTimeout(useScopeStore.getState().loadWorkspaces(instance))),
    )
  ).map((list) => list ?? []);

  // The most recently used remote scope wins when its session is alive and
  // the workspace still exists.
  const last = readLastRemoteScope();
  const lastIndex = last ? authed.findIndex((instance) => instance.id === last.instanceId) : -1;
  if (
    last &&
    lastIndex >= 0 &&
    workspaceLists[lastIndex]?.some((ws) => ws.id === last.workspaceId)
  ) {
    return last;
  }
  for (const [index, instance] of authed.entries()) {
    const first = workspaceLists[index]?.[0];
    if (first) return { instanceId: instance.id, workspaceId: first.id };
  }
  return null;
}
