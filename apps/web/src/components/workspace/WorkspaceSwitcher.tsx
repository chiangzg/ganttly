/**
 * Workspace scope switcher (spec §2.2/§12.3).
 *
 * A dropdown in the project-center header that lists the local workspace and
 * all known remote instances (official + custom). Selecting a scope flushes
 * the pending save, switches the active scope, and refreshes the project list.
 *
 * Remote instances show a login indicator; clicking an unauthenticated one
 * prompts the login flow rather than switching.
 */
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, ChevronDown, Cloud, HardDrive, KeyRound, LogIn, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { cn } from '@/lib/cn';
import { buildScopePath } from '@/lib/routing';
import { scopeDisplayName } from '@/lib/scopeDisplay';
import { useInstanceStore, fetchInstanceDiscovery } from '@/store/useInstanceStore';
import { useAuthStore } from '@/store/useAuthStore';
import { useScopeStore, type WorkspaceSummary } from '@/store/useScopeStore';
import { useProjectCatalogStore } from '@/store/useProjectCatalogStore';
import { useProjectStore } from '@/store/useProjectStore';
import { localScope, scopeEqual, type ScopeRef } from '@/data/projectRef';
import { AddInstanceDialog } from './AddInstanceDialog';

export function WorkspaceSwitcher() {
  const [addOpen, setAddOpen] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const navigate = useNavigate();
  const official = useInstanceStore((s) => s.official);
  const customInstances = useInstanceStore((s) => s.customInstances);
  const activeScope = useScopeStore((s) => s.activeScope);
  const workspacesByInstance = useScopeStore((s) => s.workspacesByInstance);
  const switchScope = useScopeStore((s) => s.switchScope);
  const loadWorkspaces = useScopeStore((s) => s.loadWorkspaces);
  const authByInstance = useAuthStore((s) => s.authByInstance);
  const refresh = useProjectCatalogStore((s) => s.refresh);

  const instances = useMemo(() => [official, ...customInstances], [official, customInstances]);
  const activeIsLocal = scopeEqual(activeScope, localScope());

  const handleSelectScope = async (scope: ScopeRef) => {
    if (scopeEqual(activeScope, scope)) return;
    const ok = await switchScope(scope, () => useProjectStore.getState().flushPendingSave());
    if (!ok) return;
    // Keep the URL aligned with the store scope — ProjectCenter reconciles
    // the store from the route, so the two must never disagree.
    navigate(buildScopePath(scope));
    await refresh();
  };

  const handleSelectInstance = async (instanceId: string) => {
    setLoginError(null);
    const instance = instances.find((i) => i.id === instanceId);
    if (!instance) return;
    if (!authByInstance[instanceId]) {
      // Not logged in — dev instances offer a test session; others go to
      // the OIDC (SSO) login flow.
      const discovery = await fetchInstanceDiscovery(instance);
      if (discovery?.auth.devLogin) {
        const profile = await useAuthStore.getState().devLogin(instance);
        if (!profile) {
          setLoginError(`无法登录 ${instance.displayName}，请确认服务已启动`);
          return;
        }
      } else {
        const started = await useAuthStore
          .getState()
          .login(instance, buildScopePath({ instanceId, workspaceId: '' }));
        if (!started) {
          setLoginError(`无法连接 ${instance.displayName}，请确认服务已启动`);
        }
        return; // Redirected to the OAuth entrypoint (or stayed with an error).
      }
    }
    // Authenticated — load workspaces and switch to the first one.
    const workspaces = await loadWorkspaces(instance);
    const first = workspaces[0];
    if (first) {
      await handleSelectScope({ instanceId, workspaceId: first.id });
    }
  };

  // Show the active workspace's own name — the same label the checked menu
  // row displays — falling back to the instance display name while the
  // workspace list is still loading (user request 2026-12-10).
  const activeLabel = scopeDisplayName(activeScope, { workspacesByInstance, instances });

  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            className="flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium text-fg outline-none transition hover:bg-bg focus-visible:ring-2 focus-visible:ring-primary/35"
          >
            {activeIsLocal ? <HardDrive size={16} /> : <Cloud size={16} />}
            <span className="max-w-[140px] truncate">{activeLabel}</span>
            <ChevronDown size={14} className="text-fg-muted" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="start"
            sideOffset={6}
            className="z-40 min-w-64 rounded-2xl border border-border bg-bg-elevated p-1.5 shadow-xl outline-none"
          >
            {/* Local workspace */}
            <DropdownMenu.Item
              onSelect={() => void handleSelectScope(localScope())}
              className={cn(
                'flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm outline-none hover:bg-bg focus:bg-bg',
              )}
            >
              <HardDrive size={16} className="text-fg-muted" />
              <span className="flex-1 font-medium text-fg">本地工作区</span>
              <span className="text-xs text-fg-muted">此设备</span>
              {activeIsLocal ? <Check size={14} className="text-primary" /> : null}
            </DropdownMenu.Item>

            <DropdownMenu.Separator className="my-1 h-px bg-border" />

            {/* Section header */}
            <div className="px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
              远端服务
            </div>

            {/* Remote instances */}
            {instances.map((instance) => {
              const workspaces: WorkspaceSummary[] = workspacesByInstance[instance.id] ?? [];
              const auth = authByInstance[instance.id];
              const isActive = activeScope.instanceId === instance.id;
              return (
                <div key={instance.id}>
                  {workspaces.length > 0 && auth ? (
                    workspaces.map((ws) => (
                      <DropdownMenu.Item
                        key={ws.id}
                        onSelect={() =>
                          void handleSelectScope({ instanceId: instance.id, workspaceId: ws.id })
                        }
                        className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm outline-none hover:bg-bg focus:bg-bg"
                      >
                        <Cloud size={16} className="text-fg-muted" />
                        <span className="flex-1 truncate font-medium text-fg">{ws.name}</span>
                        {scopeEqual(activeScope, {
                          instanceId: instance.id,
                          workspaceId: ws.id,
                        }) ? (
                          <Check size={14} className="text-primary" />
                        ) : null}
                      </DropdownMenu.Item>
                    ))
                  ) : (
                    <DropdownMenu.Item
                      onSelect={(event) => {
                        // Keep the menu open so a failed login can show its
                        // error message inline.
                        event.preventDefault();
                        void handleSelectInstance(instance.id);
                      }}
                      className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm outline-none hover:bg-bg focus:bg-bg"
                    >
                      <Cloud size={16} className="text-fg-muted" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-fg">{instance.displayName}</div>
                        <div className="truncate text-xs text-fg-muted">{instance.baseUrl}</div>
                      </div>
                      {auth ? (
                        isActive ? (
                          <Check size={14} className="text-primary" />
                        ) : null
                      ) : (
                        <span className="flex items-center gap-1 text-xs text-primary">
                          <LogIn size={12} /> 登录
                        </span>
                      )}
                    </DropdownMenu.Item>
                  )}
                </div>
              );
            })}

            {loginError ? (
              <div className="mx-1 rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">
                {loginError}
              </div>
            ) : null}

            <DropdownMenu.Separator className="my-1 h-px bg-border" />

            {authByInstance[official.id] ? (
              <DropdownMenu.Item
                onSelect={() => navigate('/settings/tokens')}
                className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm text-fg-muted outline-none hover:bg-bg focus:bg-bg"
              >
                <KeyRound size={16} />
                MCP 访问令牌
              </DropdownMenu.Item>
            ) : null}

            <DropdownMenu.Item
              onSelect={() => setAddOpen(true)}
              className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm text-fg-muted outline-none hover:bg-bg focus:bg-bg"
            >
              <Plus size={16} />
              添加远端服务
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      <AddInstanceDialog open={addOpen} onOpenChange={setAddOpen} />
    </>
  );
}
