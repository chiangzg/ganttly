/**
 * Display name for a workspace scope — shared by the workspace switcher
 * button and the document title so the two never disagree (user request
 * 2026-12-10: the button must show the actual remote workspace name, not the
 * instance-level brand).
 *
 * Resolution order for a remote scope: the active workspace's own name
 * (exactly what the checked menu row shows), falling back to the instance's
 * display name, then a generic label. Local scope is always 「本地工作区」.
 */
import type { ScopeRef } from '@/data/projectRef';
import { LOCAL_INSTANCE } from '@/data/projectRef';

export interface ScopeNameContext {
  workspacesByInstance: Record<string, Array<{ id: string; name: string }>>;
  instances: Array<{ id: string; displayName: string }>;
}

const LOCAL_LABEL = '本地工作区';
const REMOTE_FALLBACK_LABEL = '远端工作区';

export function scopeDisplayName(scope: ScopeRef, ctx: ScopeNameContext): string {
  if (scope.instanceId === LOCAL_INSTANCE) return LOCAL_LABEL;
  const workspace = ctx.workspacesByInstance[scope.instanceId]?.find(
    (ws) => ws.id === scope.workspaceId,
  );
  if (workspace) return workspace.name;
  return (
    ctx.instances.find((instance) => instance.id === scope.instanceId)?.displayName ??
    REMOTE_FALLBACK_LABEL
  );
}
