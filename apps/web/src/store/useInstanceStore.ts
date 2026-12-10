/**
 * Instance registry — the set of known ganttly servers (spec §2.2/§12.1).
 *
 * The official instance is built-in (same-origin, not removable). Self-hosted
 * instances are added by the user via the workspace switcher: the URL is
 * confirmed against the public `/.well-known/ganttly-instance` discovery
 * descriptor plus a credentialed CORS probe before it enters the registry.
 *
 * Persisted to `localStorage` under `ganttly:instances`.
 */
import { create } from 'zustand';
import { instanceDiscoverySchema, type InstanceDiscovery } from '@ganttly/api-contract';

export interface InstanceConfig {
  id: string;
  displayName: string;
  baseUrl: string;
  kind: 'official' | 'custom';
}

const STORAGE_KEY = 'ganttly:instances';

/** Same-origin origin, lazily computed (SSR-safe). */
function currentOrigin(): string {
  if (typeof window !== 'undefined') return window.location.origin;
  return 'http://localhost:5173';
}

/** The built-in official instance — always present, same-origin. */
export function officialInstance(): InstanceConfig {
  const origin = currentOrigin();
  return {
    id: 'official',
    displayName: 'ganttly Cloud',
    baseUrl: origin,
    kind: 'official',
  };
}

/**
 * Fetch + validate a live instance's discovery descriptor. Returns null on
 * any failure (unreachable, non-200, contract mismatch) — callers fall back
 * to their existing flow instead of crashing. Unlike {@link
 * InstanceState.addCustomInstance} this never mutates the registry.
 */
export async function fetchInstanceDiscovery(
  instance: Pick<InstanceConfig, 'baseUrl'>,
): Promise<InstanceDiscovery | null> {
  const baseUrl = instance.baseUrl.replace(/\/+$/, '');
  try {
    const response = await fetch(`${baseUrl}/.well-known/ganttly-instance`, {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return null;
    const parsed = instanceDiscoverySchema.safeParse(await response.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

interface InstanceState {
  /**
   * The built-in same-origin instance as live state: {@link refreshOfficialDisplayName}
   * replaces the built-in "ganttly Cloud" label with the server's real
   * `GANTTLY_INSTANCE_NAME` from its discovery descriptor (user request
   * 2026-12-10). Components that *display* the name read this; id/baseUrl
   * callers can keep {@link officialInstance}.
   */
  official: InstanceConfig;
  customInstances: InstanceConfig[];
  /** All known instances: official first, then custom. */
  instances(): InstanceConfig[];
  findInstance(id: string): InstanceConfig | undefined;
  addCustomInstance(url: string): Promise<InstanceConfig>;
  removeCustomInstance(id: string): void;
  refreshOfficialDisplayName(): Promise<void>;
}

function loadCustom(): InstanceConfig[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as InstanceConfig[];
    return Array.isArray(parsed) ? parsed.filter((i) => i && i.id && i.baseUrl) : [];
  } catch {
    return [];
  }
}

function persistCustom(instances: InstanceConfig[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(instances));
  } catch {
    // ignore
  }
}

/** Normalise a user-entered URL: trim, strip trailing slash, upgrade to https. */
function normalizeUrl(raw: string): string {
  let url = raw.trim();
  if (!url) throw new InstanceDiscoveryError('地址不能为空');
  // Upgrade bare `example.com` to `https://example.com`.
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  return url.replace(/\/+$/, '');
}

export class InstanceDiscoveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InstanceDiscoveryError';
  }
}

export const useInstanceStore = create<InstanceState>((set, get) => ({
  official: officialInstance(),
  customInstances: loadCustom(),

  instances() {
    return [get().official, ...get().customInstances];
  },

  findInstance(id) {
    return get()
      .instances()
      .find((i) => i.id === id);
  },

  async addCustomInstance(url) {
    const normalized = normalizeUrl(url);
    // Spec §2.2: localhost / loopback is a dev exception; otherwise HTTPS required.
    const isLoopback = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(normalized);
    if (!isLoopback && !normalized.startsWith('https://')) {
      throw new InstanceDiscoveryError('远端服务地址必须是 HTTPS');
    }

    let discovery: InstanceDiscovery;
    try {
      const response = await fetch(`${normalized}/.well-known/ganttly-instance`, {
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        throw new InstanceDiscoveryError(`发现服务失败 (HTTP ${response.status})`);
      }
      const json = (await response.json()) as unknown;
      const parsed = instanceDiscoverySchema.safeParse(json);
      if (!parsed.success) {
        throw new InstanceDiscoveryError('服务协议不兼容或响应格式无效');
      }
      discovery = parsed.data;
    } catch (err) {
      if (err instanceof InstanceDiscoveryError) throw err;
      // A TypeError here is either a genuine network failure or the browser
      // blocking the cross-origin response — fetch cannot tell them apart.
      // A no-cors probe resolves whenever the host is reachable at all, so it
      // separates "wrong URL / server down" from "reachable but the response
      // was CORS-blocked" (old ganttly version or missing ALLOWED_WEB_ORIGINS).
      try {
        await fetch(`${normalized}/.well-known/ganttly-instance`, { mode: 'no-cors' });
      } catch {
        throw new InstanceDiscoveryError('无法连接到该地址，请检查 URL');
      }
      throw new InstanceDiscoveryError(
        `该地址可达，但浏览器拦截了它的跨域响应。请确认其运行最新版 ganttly，并将当前页面来源 ${window.location.origin} 加入其 ALLOWED_WEB_ORIGINS`,
      );
    }

    // De-duplicate: if the same instanceId is already registered, reject.
    const existing = get().instances();
    if (existing.some((i) => i.id === discovery.instanceId)) {
      throw new InstanceDiscoveryError('该实例已添加');
    }

    // The discovery doc is publicly readable (server-side open CORS), but every
    // subsequent call carries session cookies — that traffic only works when
    // this page's origin is in the instance's ALLOWED_WEB_ORIGINS. Probe a
    // credentialed request now: any response (even 401) proves the CORS
    // allowlist lets us through, while a rejection is the browser blocking the
    // response. Adding anyway would leave the instance unusable.
    try {
      await fetch(`${discovery.apiBaseUrl}/me`, { credentials: 'include' });
    } catch {
      throw new InstanceDiscoveryError(
        `已发现服务，但该实例未允许来自 ${window.location.origin} 的跨域访问。请在该实例服务端将此来源加入 ALLOWED_WEB_ORIGINS 后重试`,
      );
    }

    const config: InstanceConfig = {
      id: discovery.instanceId,
      displayName: discovery.displayName,
      baseUrl: normalized,
      kind: 'custom',
    };
    const next = [...get().customInstances, config];
    set({ customInstances: next });
    persistCustom(next);
    return config;
  },

  removeCustomInstance(id) {
    const next = get().customInstances.filter((i) => i.id !== id);
    set({ customInstances: next });
    persistCustom(next);
  },

  async refreshOfficialDisplayName() {
    const discovery = await fetchInstanceDiscovery(get().official);
    const current = get().official;
    if (!discovery || discovery.displayName === current.displayName) return;
    set({ official: { ...current, displayName: discovery.displayName } });
  },
}));
