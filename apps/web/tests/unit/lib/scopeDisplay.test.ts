import { describe, expect, it } from 'vitest';
import { scopeDisplayName } from '@/lib/scopeDisplay';
import { localScope } from '@/data/projectRef';

const CTX = {
  workspacesByInstance: {
    official: [
      {
        id: 'ws_1',
        name: '东福内部系统项目管理',
        instanceId: 'official',
        kind: 'personal',
        role: 'owner',
      },
      { id: 'ws_2', name: '另一个工作区', instanceId: 'official', kind: 'team', role: 'admin' },
    ],
    selfhosted: [
      { id: 'ws_9', name: '自建工作区', instanceId: 'selfhosted', kind: 'personal', role: 'owner' },
    ],
  },
  instances: [
    { id: 'official', displayName: 'ganttly Cloud' },
    { id: 'selfhosted', displayName: '我的自建实例' },
  ],
};

describe('scopeDisplayName', () => {
  it('labels the local scope', () => {
    expect(scopeDisplayName(localScope(), CTX)).toBe('本地工作区');
  });

  it('prefers the active workspace name for a remote scope', () => {
    expect(scopeDisplayName({ instanceId: 'official', workspaceId: 'ws_1' }, CTX)).toBe(
      '东福内部系统项目管理',
    );
    expect(scopeDisplayName({ instanceId: 'official', workspaceId: 'ws_2' }, CTX)).toBe(
      '另一个工作区',
    );
  });

  it('falls back to the instance display name while workspaces are unloaded', () => {
    expect(scopeDisplayName({ instanceId: 'selfhosted', workspaceId: 'ws_missing' }, CTX)).toBe(
      '我的自建实例',
    );
  });

  it('falls back to a generic label for an unknown instance', () => {
    expect(scopeDisplayName({ instanceId: 'ghost', workspaceId: 'ws_x' }, CTX)).toBe('远端工作区');
  });
});
