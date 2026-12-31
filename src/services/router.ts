export type AppRoute =
  | { page: 'fleet' }
  | { page: 'shopping' }
  | { page: 'parts' }
  | { page: 'reputation' }
  | { page: 'missions'; factionId?: string }
  | { page: 'blueprints'; factionId?: string; blueprintSlug?: string; blueprintId?: string }
  | { page: 'ship'; slug: string }
  | { page: 'admin' };

const RESERVED_TOP_SEGMENTS = new Set([
  'ship',
  'shopping-list',
  'parts',
  'reputation',
  'missions',
  'blueprints',
  'admin',
]);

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
  if (route.page === 'parts') return `${prefix}/parts`;
  if (route.page === 'reputation') return `${prefix}/reputation`;
  if (route.page === 'missions') {
    const qs = route.factionId ? `?faction=${encodeURIComponent(route.factionId)}` : '';
    return `${prefix}/missions${qs}`;
  }
  if (route.page === 'blueprints') {
    const params = new URLSearchParams();
    if (route.factionId) params.set('faction', route.factionId);
    if (!route.blueprintSlug && route.blueprintId) params.set('bp', route.blueprintId);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const slugSegment = route.blueprintSlug
      ? `/${encodeURIComponent(route.blueprintSlug)}`
      : '';
    return `${prefix}/blueprints${slugSegment}${qs}`;
  }
  if (route.page === 'admin') return `${prefix}/admin`;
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

  if (path === '/reputation') {
    return { page: 'reputation' };
  }

  if (path === '/missions') {
    const factionId = params.get('faction') || undefined;
    return { page: 'missions', ...(factionId ? { factionId } : {}) };
  }

  if (path === '/blueprints') {
    const factionId = params.get('faction') || undefined;
    const blueprintId = params.get('bp') || undefined;
    return {
      page: 'blueprints',
      ...(factionId ? { factionId } : {}),
      ...(blueprintId ? { blueprintId } : {}),
    };
  }

  const bpMatch = path.match(/^\/blueprints\/([^/]+)$/);
  if (bpMatch) {
    const factionId = params.get('faction') || undefined;
    return {
      page: 'blueprints',
      blueprintSlug: decodeURIComponent(bpMatch[1]),
      ...(factionId ? { factionId } : {}),
    };
  }

  if (path === '/admin') {
    return { page: 'admin' };
  }

  const shipMatch = path.match(/^\/ship\/([^/]+)$/);
  if (shipMatch) {
    return { page: 'ship', slug: decodeURIComponent(shipMatch[1]) };
  }

  return { page: 'fleet' };
}

export function pushAppRoute(route: AppRoute, replace = false): void {
  if (typeof window === 'undefined') return;
  const targetUrl = buildAppUrl(route);
  const currentUrl = `${window.location.pathname}${window.location.search}`;
  if (currentUrl === targetUrl) return;
  if (replace) {
    window.history.replaceState({}, '', targetUrl);
  } else {
    window.history.pushState({}, '', targetUrl);
  }
}
