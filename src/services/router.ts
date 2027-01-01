import type { MiningMethod } from '../types';

export type MissionDetailTab = 'overview' | 'requirements' | 'unlock' | 'calculator';
export type MaterialDetailTab = 'buy' | 'sell' | 'loot';
export type AdminRouteTab = 'users' | 'api-data';
export type LiveTelemetryTab = 'tracker' | 'optimizer' | 'setup';

export interface PilotRouteParams {
  /** Active alt pilot ID when not on 'primary' (omitted for primary pilot to keep URLs clean) */
  pilot?: string;
  /** True when the Manage Pilots modal is open (?pilots=1) */
  pilotsModal?: boolean;
  /** True when the Account / Cloud Sync modal is open (?auth=1) */
  authModal?: boolean;
}

export type AppRoute = (
  | { page: 'fleet' }
  | { page: 'login' }
  | { page: 'shopping' }
  | { page: 'parts'; partSlug?: string }
  | { page: 'materials'; materialSlug?: string; tab?: MaterialDetailTab }
  | {
      page: 'mining';
      materialSlug?: string;
      locationSlug?: string;
      system?: string;
      method?: MiningMethod;
      starred?: boolean;
    }
  | { page: 'reputation'; factionSlug?: string }
  | {
      page: 'missions';
      factionId?: string;
      loot?: string;
      missionSlug?: string;
      tab?: MissionDetailTab;
    }
  | { page: 'live'; tab?: LiveTelemetryTab }
  | {
      page: 'blueprints';
      factionId?: string;
      blueprintSlug?: string;
      blueprintId?: string;
      scan?: boolean;
    }
  | { page: 'ship'; slug: string }
  | { page: 'admin'; tab?: AdminRouteTab }
) &
  PilotRouteParams;

export interface RouteHistoryState {
  inApp?: boolean;
  fromLabel?: string;
  fromPage?: AppRoute['page'];
}

const RESERVED_TOP_SEGMENTS = new Set([
  'login',
  'ship',
  'shopping-list',
  'parts',
  'materials',
  'mining',
  'reputation',
  'missions',
  'live',
  'blueprints',
  'admin',
]);

const VALID_MISSION_TABS = new Set<MissionDetailTab>([
  'overview',
  'requirements',
  'unlock',
  'calculator',
]);
const VALID_MATERIAL_TABS = new Set<MaterialDetailTab>(['buy', 'sell', 'loot']);
const VALID_ADMIN_TABS = new Set<AdminRouteTab>(['users', 'api-data']);
const VALID_LIVE_TABS = new Set<LiveTelemetryTab>(['tracker', 'optimizer', 'setup']);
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

function appendPilotQueryParams(params: URLSearchParams, route: PilotRouteParams): void {
  if (route.pilot && route.pilot !== 'primary' && /^[a-z0-9][a-z0-9_-]{0,31}$/.test(route.pilot)) {
    params.set('pilot', route.pilot);
  }
  if (route.pilotsModal) {
    params.set('pilots', '1');
  }
  if (route.authModal) {
    params.set('auth', '1');
  }
}

function withQuery(basePath: string, params: URLSearchParams): string {
  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

export function buildAppUrl(route: AppRoute): string {
  const prefix = getBasePrefix();
  const params = new URLSearchParams();

  if (route.page === 'login') {
    return `${prefix}/login`;
  }
  if (route.page === 'shopping') {
    appendPilotQueryParams(params, route);
    return withQuery(`${prefix}/shopping-list`, params);
  }
  if (route.page === 'parts') {
    const seg = route.partSlug ? `/${encodeURIComponent(route.partSlug)}` : '';
    appendPilotQueryParams(params, route);
    return withQuery(`${prefix}/parts${seg}`, params);
  }
  if (route.page === 'materials') {
    const seg = route.materialSlug ? `/${encodeURIComponent(route.materialSlug)}` : '';
    if (route.tab && route.tab !== 'buy') params.set('tab', route.tab);
    appendPilotQueryParams(params, route);
    return withQuery(`${prefix}/materials${seg}`, params);
  }
  if (route.page === 'mining') {
    if (route.system) params.set('system', route.system);
    if (route.locationSlug) params.set('loc', route.locationSlug);
    if (route.method) params.set('method', route.method);
    if (route.starred) params.set('starred', '1');
    appendPilotQueryParams(params, route);
    const seg = route.materialSlug ? `/${encodeURIComponent(route.materialSlug)}` : '';
    return withQuery(`${prefix}/mining${seg}`, params);
  }
  if (route.page === 'reputation') {
    const seg = route.factionSlug ? `/${encodeURIComponent(route.factionSlug)}` : '';
    appendPilotQueryParams(params, route);
    return withQuery(`${prefix}/reputation${seg}`, params);
  }
  if (route.page === 'missions') {
    if (route.missionSlug) {
      if (route.tab && route.tab !== 'overview') params.set('tab', route.tab);
      appendPilotQueryParams(params, route);
      return withQuery(`${prefix}/missions/${encodeURIComponent(route.missionSlug)}`, params);
    }
    if (route.factionId) params.set('faction', route.factionId);
    if (route.loot) params.set('loot', route.loot);
    appendPilotQueryParams(params, route);
    return withQuery(`${prefix}/missions`, params);
  }
  if (route.page === 'live') {
    if (route.tab && route.tab !== 'tracker') params.set('tab', route.tab);
    appendPilotQueryParams(params, route);
    return withQuery(`${prefix}/live`, params);
  }
  if (route.page === 'blueprints') {
    if (route.factionId) params.set('faction', route.factionId);
    if (!route.blueprintSlug && route.blueprintId) params.set('bp', route.blueprintId);
    if (route.scan) params.set('scan', '1');
    appendPilotQueryParams(params, route);
    const slugSegment = route.blueprintSlug
      ? `/${encodeURIComponent(route.blueprintSlug)}`
      : '';
    return withQuery(`${prefix}/blueprints${slugSegment}`, params);
  }
  if (route.page === 'admin') {
    if (route.tab && route.tab !== 'users') params.set('tab', route.tab);
    appendPilotQueryParams(params, route);
    return withQuery(`${prefix}/admin`, params);
  }
  if (route.page === 'ship') {
    appendPilotQueryParams(params, route);
    return withQuery(`${prefix}/ship/${encodeURIComponent(route.slug)}`, params);
  }
  appendPilotQueryParams(params, route);
  return withQuery(prefix ? `${prefix}/` : '/', params);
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

  const rawPilot = params.get('pilot')?.trim().toLowerCase() || undefined;
  const pilot =
    rawPilot && rawPilot !== 'primary' && /^[a-z0-9][a-z0-9_-]{0,31}$/.test(rawPilot)
      ? rawPilot
      : undefined;
  const pilotsModal = params.get('pilots') === '1' || undefined;
  const authModal = params.get('auth') === '1' || undefined;
  const globalParams: PilotRouteParams = {
    ...(pilot ? { pilot } : {}),
    ...(pilotsModal ? { pilotsModal } : {}),
    ...(authModal ? { authModal } : {}),
  };

  if (path === '/login') {
    return { page: 'login' };
  }

  if (path === '/shopping-list') {
    return { page: 'shopping', ...globalParams };
  }

  if (path === '/parts') {
    return { page: 'parts', ...globalParams };
  }

  const partMatch = path.match(/^\/parts\/([^/]+)$/);
  if (partMatch) {
    return { page: 'parts', partSlug: safeDecodeURIComponent(partMatch[1]), ...globalParams };
  }

  if (path === '/materials') {
    const rawTab = params.get('tab') as MaterialDetailTab | null;
    const tab = rawTab && VALID_MATERIAL_TABS.has(rawTab) ? rawTab : undefined;
    return { page: 'materials', ...(tab ? { tab } : {}), ...globalParams };
  }

  const matMatch = path.match(/^\/materials\/([^/]+)$/);
  if (matMatch) {
    const rawTab = params.get('tab') as MaterialDetailTab | null;
    const tab = rawTab && VALID_MATERIAL_TABS.has(rawTab) ? rawTab : undefined;
    return {
      page: 'materials',
      materialSlug: safeDecodeURIComponent(matMatch[1]),
      ...(tab ? { tab } : {}),
      ...globalParams,
    };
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
      ...globalParams,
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
      ...globalParams,
    };
  }

  if (path === '/reputation') {
    return { page: 'reputation', ...globalParams };
  }

  const repMatch = path.match(/^\/reputation\/([^/]+)$/);
  if (repMatch) {
    return {
      page: 'reputation',
      factionSlug: safeDecodeURIComponent(repMatch[1]),
      ...globalParams,
    };
  }

  if (path === '/missions') {
    const factionId = params.get('faction') || undefined;
    const loot = params.get('loot') || undefined;
    return {
      page: 'missions',
      ...(factionId ? { factionId } : {}),
      ...(loot ? { loot } : {}),
      ...globalParams,
    };
  }

  const missionMatch = path.match(/^\/missions\/([^/]+)$/);
  if (missionMatch) {
    const rawTab = params.get('tab') as MissionDetailTab | null;
    const tab = rawTab && VALID_MISSION_TABS.has(rawTab) ? rawTab : undefined;
    return {
      page: 'missions',
      missionSlug: safeDecodeURIComponent(missionMatch[1]),
      ...(tab ? { tab } : {}),
      ...globalParams,
    };
  }

  if (path === '/live') {
    const rawTab = params.get('tab') as LiveTelemetryTab | null;
    const tab = rawTab && VALID_LIVE_TABS.has(rawTab) ? rawTab : undefined;
    return { page: 'live', ...(tab ? { tab } : {}), ...globalParams };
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
      ...globalParams,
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
      ...globalParams,
    };
  }

  if (path === '/admin') {
    const rawTab = params.get('tab') as AdminRouteTab | null;
    const tab = rawTab && VALID_ADMIN_TABS.has(rawTab) ? rawTab : undefined;
    return { page: 'admin', ...(tab ? { tab } : {}), ...globalParams };
  }

  const shipMatch = path.match(/^\/ship\/([^/]+)$/);
  if (shipMatch) {
    return { page: 'ship', slug: safeDecodeURIComponent(shipMatch[1]), ...globalParams };
  }

  return { page: 'fleet', ...globalParams };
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
