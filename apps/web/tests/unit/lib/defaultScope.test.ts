import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveDefaultRemoteScope } from '@/lib/defaultScope';
import { readLastRemoteScope, rememberLastRemoteScope } from '@/lib/lastRemoteScope';
import { useAuthStore } from '@/store/useAuthStore';
import { officialInstance, useInstanceStore, type InstanceConfig } from '@/store/useInstanceStore';
import { useScopeStore } from '@/store/useScopeStore';
import { localScope, type ScopeRef } from '@/data/projectRef';

const SELFHOSTED: InstanceConfig = {
  id: 'inst_self',
  displayName: '自建实例',
  baseUrl: 'https://gantt.example.com',
  kind: 'custom',
};

const fetchSpy = vi.spyOn(globalThis, 'fetch');

/** Stub the shared fetch spy by URL: /me answers auth, /workspaces the list. */
function stubFetch(map: {
  meByBase: Record<string, 200 | 401 | 'hang'>;
  workspacesByBase?: Record<string, Array<{ id: string; name: string }>>;
}) {
  fetchSpy.mockImplementation((input) => {
    const url = String(input);
    const base = Object.keys(map.meByBase).find((b) => url.startsWith(`${b}/api/v1/`));
    if (!base) return Promise.reject(new Error(`unexpected url ${url}`));
    if (url.endsWith('/api/v1/me')) {
      const status = map.meByBase[base];
      if (status === 'hang') return new Promise(() => {});
      return Promise.resolve(
        new Response(status === 200 ? '{"id":"usr_1","displayName":null}' : 'no', { status }),
      );
    }
    const workspaces = map.workspacesByBase?.[base] ?? [];
    return Promise.resolve(new Response(JSON.stringify({ workspaces }), { status: 200 }));
  });
}

describe('resolveDefaultRemoteScope', () => {
  beforeEach(() => {
    localStorage.clear();
    useInstanceStore.setState({ official: officialInstance(), customInstances: [SELFHOSTED] });
    useAuthStore.setState({ authByInstance: {}, checked: new Set(), lastLoginError: null });
    useScopeStore.setState({
      activeScope: localScope(),
      workspacesByInstance: {},
      loadingInstances: new Set(),
    });
    fetchSpy.mockReset();
  });
  afterEach(() => fetchSpy.mockReset());

  it('returns null when no remote session is alive', async () => {
    stubFetch({
      meByBase: { [officialInstance().baseUrl]: 401, [SELFHOSTED.baseUrl]: 401 },
    });
    await expect(resolveDefaultRemoteScope()).resolves.toBeNull();
  });

  it('lands on the first authenticated instance workspace when nothing is remembered', async () => {
    stubFetch({
      meByBase: { [officialInstance().baseUrl]: 200, [SELFHOSTED.baseUrl]: 401 },
      workspacesByBase: { [officialInstance().baseUrl]: [{ id: 'ws_1', name: '东福' }] },
    });
    await expect(resolveDefaultRemoteScope()).resolves.toEqual({
      instanceId: 'official',
      workspaceId: 'ws_1',
    });
  });

  it('prefers the remembered remote scope while it is still valid', async () => {
    rememberLastRemoteScope({ instanceId: 'inst_self', workspaceId: 'ws_9' });
    stubFetch({
      meByBase: { [officialInstance().baseUrl]: 200, [SELFHOSTED.baseUrl]: 200 },
      workspacesByBase: {
        [officialInstance().baseUrl]: [{ id: 'ws_1', name: '云工作区' }],
        [SELFHOSTED.baseUrl]: [{ id: 'ws_9', name: '自建工作区' }],
      },
    });
    await expect(resolveDefaultRemoteScope()).resolves.toEqual({
      instanceId: 'inst_self',
      workspaceId: 'ws_9',
    });
  });

  it('ignores a remembered scope whose workspace no longer exists', async () => {
    rememberLastRemoteScope({ instanceId: 'inst_self', workspaceId: 'ws_gone' });
    stubFetch({
      meByBase: { [officialInstance().baseUrl]: 401, [SELFHOSTED.baseUrl]: 200 },
      workspacesByBase: { [SELFHOSTED.baseUrl]: [{ id: 'ws_9', name: '自建工作区' }] },
    });
    await expect(resolveDefaultRemoteScope()).resolves.toEqual({
      instanceId: 'inst_self',
      workspaceId: 'ws_9',
    });
  });

  it('treats an unreachable instance as logged out instead of stalling', async () => {
    vi.useFakeTimers();
    try {
      stubFetch({ meByBase: { [officialInstance().baseUrl]: 'hang', [SELFHOSTED.baseUrl]: 401 } });
      let result: ScopeRef | null | undefined;
      const pending = resolveDefaultRemoteScope().then((scope) => {
        result = scope;
      });
      await vi.advanceTimersByTimeAsync(3100);
      await pending;
      expect(result).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('lastRemoteScope persistence', () => {
  it('round-trips a remote scope and rejects local/invalid entries', () => {
    expect(readLastRemoteScope()).toBeNull();
    rememberLastRemoteScope({ instanceId: 'official', workspaceId: 'ws_1' });
    expect(readLastRemoteScope()).toEqual({ instanceId: 'official', workspaceId: 'ws_1' });
    localStorage.setItem(
      'ganttly:last-remote-scope',
      JSON.stringify({ instanceId: 'local', workspaceId: 'local' }),
    );
    expect(readLastRemoteScope()).toBeNull();
    localStorage.setItem('ganttly:last-remote-scope', 'not json');
    expect(readLastRemoteScope()).toBeNull();
  });
});
