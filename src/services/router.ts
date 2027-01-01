import type { MiningMethod } from '../types';

export type MissionDetailTab = 'overview' | 'requirements' | 'calculator';
export type AdminRouteTab = 'users' | 'api-data';

export type AppRoute =
  | { page: 'fleet' }
  | { page: 'shopping' }
  | { page: 'parts'; partSlug?: string }
  | { page: 'materials'; materialSlug?: string }
  | {
      page: 'mining';
      materialSlug?: string;
      locationSlug?: string;
      system?: string;
      method?: MiningMethod;
      starred?: boolean;
    }
  | { page: 'reputation'; factionSlug?: string }
  | { page: 'missions'; factionId?: string; missionSlug?: string; tab?: MissionDetailTab }
  | {
      page: 'blueprints';
      factionId?: string;
      blueprintSlug?: string;
      blueprintId?: string;
      scan?: boolean;
    }
  | { page: 'ship'; slug: string }
  | { page: 'admin'; tab?: AdminRouteTab };

export interface RouteHistoryState {
  inApp?: boolean;
  fromLabel?: string;
  fromPage?: AppRoute['page'];
}

const RESERVED_TOP_SEGMENTS = new Set([
  'ship',
  'shopping-list',
  'parts',
  'materials',
  'mining',
  'reputation',
  'missions',
  'blueprints',
  'admin',
]);

const VALID_MISSION_TABS = new Set<MissionDetailTab>(['overview', 'requirements', 'calculator']);
const VALID_ADMIN_TABS = new Set<AdminRouteTab>(['users', 'api-data']);
const VALID_MINING_METHODS = new Set<MiningMethod>(['ship', 'roc', 'fps', 'harvest', 'salvage']);

function safeDecodeURIComponent(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Computes the base pathname prefix cleanly for both local dev ('/')
 * and GitHub Pages subpath deployments (e.g. '/StarCitizen_Insurance_Tracker/').
 */
function getBasePrefix(): string {
  // Check if running on GitHub Pages (e.g. username.github.io/repo-name/...)
  if (typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io')) {
    const parts = window.location.pathname.split('/').filter(Boolean);
    if (parts.length > 0 && !RESERVED_TOP_SEGMENTS.has(parts[0])) {
      return `/${parts[0]}`;
    }
  }
  return '';
}

export function buildAppUrl(route: AppRoute): string {
  const prefix = getBasePrefix();
  if (route.page === 'shopping') return `${prefix}/shopping-list`;
  if (route.page === 'parts') {
    const seg = route.partSlug ? `/${encodeURIComponent(route.partSlug)}` : '';
    return `${prefix}/parts${seg}`;
  }
  if (route.page === 'materials') {
    const seg = route.materialSlug ? `/${encodeURIComponent(route.materialSlug)}` : '';
    return `${prefix}/materials${seg}`;
  }
  if (route.page === 'mining') {
    const params = new URLSearchParams();
    if (route.system) params.set('system', route.system);
    if (route.locationSlug) params.set('loc', route.locationSlug);
    if (route.method) params.set('method', route.method);
    if (route.starred) params.set('starred', '1');
    const qs = params.toString() ? `?${params.toString()}` : '';
    const seg = route.materialSlug ? `/${encodeURIComponent(route.materialSlug)}` : '';
    return `${prefix}/mining${seg}${qs}`;
  }
  if (route.page === 'reputation') {
    const seg = route.factionSlug ? `/${encodeURIComponent(route.factionSlug)}` : '';
    return `${prefix}/reputation${seg}`;
  }
  if (route.page === 'missions') {
    if (route.missionSlug) {
      const params = new URLSearchParams();
      if (route.tab && route.tab !== 'overview') params.set('tab', route.tab);
      const qs = params.toString() ? `?${params.toString()}` : '';
      return `${prefix}/missions/${encodeURIComponent(route.missionSlug)}${qs}`;
    }
    const qs = route.factionId ? `?faction=${encodeURIComponent(route.factionId)}` : '';
    return `${prefix}/missions${qs}`;
  }
  if (route.page === 'blueprints') {
    const params = new URLSearchParams();
    if (route.factionId) params.set('faction', route.factionId);
    if (!route.blueprintSlug && route.blueprintId) params.set('bp', route.blueprintId);
    if (route.scan) params.set('scan', '1');
    const qs = params.toString() ? `?${params.toString()}` : '';
    const slugSegment = route.blueprintSlug
      ? `/${encodeURIComponent(route.blueprintSlug)}`
      : '';
    return `${prefix}/blueprints${slugSegment}${qs}`;
  }
  if (route.page === 'admin') {
    const qs = route.tab && route.tab !== 'users' ? `?tab=${encodeURIComponent(route.tab)}` : '';
    return `${prefix}/admin${qs}`;
  }
  if (route.page === 'ship') return `${prefix}/ship/${encodeURIComponent(route.slug)}`;
  return prefix ? `${prefix}/` : '/';
}

export function parseCurrentRoute(): AppRoute {
  if (typeof window === 'undefined') return { page: 'fleet' };
  const prefix = getBasePrefix();
  let path = window.location.pathname;
  if (prefix && path.startsWith(prefix)) {
    path = path.slice(prefix.length) || '/';
  }
  path = path.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);

  if (path === '/shopping-list') {
    return { page: 'shopping' };
  }

  if (path === '/parts') {
    return { page: 'parts' };
  }

  const partMatch = path.match(/^\/parts\/([^/]+)$/);
  if (partMatch) {
    return { page: 'parts', partSlug: safeDecodeURIComponent(partMatch[1]) };
  }

  if (path === '/materials') {
    return { page: 'materials' };
  }

  const matMatch = path.match(/^\/materials\/([^/]+)$/);
  if (matMatch) {
    return { page: 'materials', materialSlug: safeDecodeURIComponent(matMatch[1]) };
  }

  if (path === '/mining') {
    const system = params.get('system') || undefined;
    const locationSlug = params.get('loc') || undefined;
    const rawMethod = params.get('method') as MiningMethod | null;
    const method = rawMethod && VALID_MINING_METHODS.has(rawMethod) ? rawMethod : undefined;
    const starred = params.get('starred') === '1' || undefined;
    return {
      page: 'mining',
      ...(system ? { system } : {}),
      ...(locationSlug ? { locationSlug } : {}),
      ...(method ? { method } : {}),
      ...(starred ? { starred } : {}),
    };
  }

  const miningMatch = path.match(/^\/mining\/([^/]+)$/);
  if (miningMatch) {
    const system = params.get('system') || undefined;
    const locationSlug = params.get('loc') || undefined;
    const rawMethod = params.get('method') as MiningMethod | null;
    const method = rawMethod && VALID_MINING_METHODS.has(rawMethod) ? rawMethod : undefined;
    const starred = params.get('starred') === '1' || undefined;
    return {
      page: 'mining',
      materialSlug: safeDecodeURIComponent(miningMatch[1]),
      ...(system ? { system } : {}),
      ...(locationSlug ? { locationSlug } : {}),
      ...(method ? { method } : {}),
      ...(starred ? { starred } : {}),
    };
  }

  if (path === '/reputation') {
    return { page: 'reputation' };
  }

  const repMatch = path.match(/^\/reputation\/([^/]+)$/);
  if (repMatch) {
    return { page: 'reputation', factionSlug: safeDecodeURIComponent(repMatch[1]) };
  }

  if (path === '/missions') {
    const factionId = params.get('faction') || undefined;
    return { page: 'missions', ...(factionId ? { factionId } : {}) };
  }

  const missionMatch = path.match(/^\/missions\/([^/]+)$/);
  if (missionMatch) {
    const rawTab = params.get('tab') as MissionDetailTab | null;
    const tab = rawTab && VALID_MISSION_TABS.has(rawTab) ? rawTab : undefined;
    return {
      page: 'missions',
      missionSlug: safeDecodeURIComponent(missionMatch[1]),
      ...(tab ? { tab } : {}),
    };
  }

  if (path === '/blueprints') {
    const factionId = params.get('faction') || undefined;
    const blueprintId = params.get('bp') || undefined;
    const scan = params.get('scan') === '1' || undefined;
    return {
      page: 'blueprints',
      ...(factionId ? { factionId } : {}),
      ...(blueprintId ? { blueprintId } : {}),
      ...(scan ? { scan } : {}),
    };
  }

  const bpMatch = path.match(/^\/blueprints\/([^/]+)$/);
  if (bpMatch) {
    const factionId = params.get('faction') || undefined;
    const scan = params.get('scan') === '1' || undefined;
    return {
      page: 'blueprints',
      blueprintSlug: safeDecodeURIComponent(bpMatch[1]),
      ...(factionId ? { factionId } : {}),
      ...(scan ? { scan } : {}),
    };
  }

  if (path === '/admin') {
    const rawTab = params.get('tab') as AdminRouteTab | null;
    const tab = rawTab && VALID_ADMIN_TABS.has(rawTab) ? rawTab : undefined;
    return { page: 'admin', ...(tab ? { tab } : {}) };
  }

  const shipMatch = path.match(/^\/ship\/([^/]+)$/);
  if (shipMatch) {
    return { page: 'ship', slug: safeDecodeURIComponent(shipMatch[1]) };
  }

  return { page: 'fleet' };
}

export function getCurrentHistoryState(): RouteHistoryState | null {
  if (typeof window === 'undefined') return null;
  const st = window.history.state;
  if (st && typeof st === 'object') {
    return st as RouteHistoryState;
  }
  return null;
}

export function pushAppRoute(
  route: AppRoute,
  replace = false,
  historyState?: RouteHistoryState,
): void {
  if (typeof window === 'undefined') return;
  const targetUrl = buildAppUrl(route);
  const currentUrl = `${window.location.pathname}${window.location.search}`;
  const stateToWrite = replace
    ? historyState ?? (window.history.state || {})
    : { inApp: true, ...(historyState || {}) };
  if (currentUrl === targetUrl) {
    if (historyState) {
      window.history.replaceState(stateToWrite, '', targetUrl);
    }
    return;
  }
  if (replace) {
    window.history.replaceState(stateToWrite, '', targetUrl);
  } else {
    window.history.pushState(stateToWrite, '', targetUrl);
  }
}
