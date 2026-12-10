import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useScopeStore, type WorkspaceSummary } from '@/store/useScopeStore';
import type { InstanceConfig } from '@/store/useInstanceStore';
import { localScope } from '@/data/projectRef';
import { readLastRemoteScope } from '@/lib/lastRemoteScope';

const official: InstanceConfig = {
  id: 'official',
  displayName: 'ganttly Cloud',
  baseUrl: 'https://app.test',
  kind: 'official',
};

describe('useScopeStore', () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');

  beforeEach(() => {
    localStorage.clear();
    useScopeStore.setState({
      activeScope: localScope(),
      workspacesByInstance: {},
      loadingInstances: new Set(),
    });
    fetchSpy.mockReset();
  });
  afterEach(() => fetchSpy.mockReset());

  describe('default scope', () => {
    it('starts on the local scope', () => {
      expect(useScopeStore.getState().activeScope).toEqual({
        instanceId: 'local',
        workspaceId: 'local',
      });
    });
  });

  describe('switchScope', () => {
    it('switches when flush succeeds', async () => {
      const flush = vi.fn().mockResolvedValue(undefined);
      const ok = await useScopeStore
        .getState()
        .switchScope({ instanceId: 'official', workspaceId: 'ws_1' }, flush);
      expect(ok).toBe(true);
      expect(flush).toHaveBeenCalled();
      expect(useScopeStore.getState().activeScope).toEqual({
        instanceId: 'official',
        workspaceId: 'ws_1',
      });
    });

    it('aborts when flush throws', async () => {
      const flush = vi.fn().mockRejectedValue(new Error('save failed'));
      const ok = await useScopeStore
        .getState()
        .switchScope({ instanceId: 'official', workspaceId: 'ws_1' }, flush);
      expect(ok).toBe(false);
      expect(useScopeStore.getState().activeScope).toEqual(localScope());
    });

    it('is a no-op when switching to the same scope', async () => {
      const flush = vi.fn();
      const ok = await useScopeStore.getState().switchScope(localScope(), flush);
      expect(ok).toBe(true);
      expect(flush).not.toHaveBeenCalled();
    });

    it('remembers a remote scope for the default landing, keeps it across local switches', async () => {
      await useScopeStore
        .getState()
        .switchScope({ instanceId: 'official', workspaceId: 'ws_1' }, async () => {});
      expect(readLastRemoteScope()).toEqual({ instanceId: 'official', workspaceId: 'ws_1' });
      // Switching back to local must not clear the memory — the bare `/` entry
      // still prefers the most recently used remote workspace.
      await useScopeStore.getState().switchScope(localScope(), async () => {});
      expect(readLastRemoteScope()).toEqual({ instanceId: 'official', workspaceId: 'ws_1' });
    });

    it('does not persist the local scope as a landing candidate', async () => {
      await useScopeStore.getState().switchScope(localScope(), async () => {});
      expect(readLastRemoteScope()).toBeNull();
    });
  });

  describe('loadWorkspaces', () => {
    it('fetches and stores the workspace list', async () => {
      fetchSpy.mockResolvedValue(
        new Response(
          JSON.stringify({
            workspaces: [{ id: 'ws_1', name: 'Personal', kind: 'personal', role: 'owner' }],
          }),
          { status: 200 },
        ),
      );
      const workspaces = await useScopeStore.getState().loadWorkspaces(official);
      expect(workspaces).toHaveLength(1);
      expect(workspaces[0]!.instanceId).toBe('official');
      const cached = useScopeStore.getState().getWorkspaces('official');
      expect(cached).toEqual(workspaces);
    });

    it('returns empty on non-ok', async () => {
      fetchSpy.mockResolvedValue(new Response('unauth', { status: 401 }));
      const workspaces: WorkspaceSummary[] = await useScopeStore
        .getState()
        .loadWorkspaces(official);
      expect(workspaces).toEqual([]);
    });
  });

  describe('resetToLocal', () => {
    it('resets the active scope to local', async () => {
      await useScopeStore
        .getState()
        .switchScope({ instanceId: 'official', workspaceId: 'ws_1' }, async () => {});
      useScopeStore.getState().resetToLocal();
      expect(useScopeStore.getState().activeScope).toEqual(localScope());
    });
  });
});
