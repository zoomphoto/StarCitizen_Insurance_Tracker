export type AppRoute =
  | { page: 'fleet' }
  | { page: 'shopping' }
  | { page: 'parts' }
  | { page: 'ship'; slug: string }
  | { page: 'admin' };

/**
 * Computes the base pathname prefix cleanly for both local dev ('/')
 * and GitHub Pages subpath deployments (e.g. '/StarCitizen_Insurance_Tracker/').
 */
function getBasePrefix(): string {
  // Check if running on GitHub Pages (e.g. username.github.io/repo-name/...)
  if (typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io')) {
    const parts = window.location.pathname.split('/').filter(Boolean);
    if (
      parts.length > 0 &&
      parts[0] !== 'ship' &&
      parts[0] !== 'shopping-list' &&
      parts[0] !== 'parts' &&
      parts[0] !== 'admin'
    ) {
      return `/${parts[0]}`;
    }
  }
  return '';
}

export function buildAppUrl(route: AppRoute): string {
  const prefix = getBasePrefix();
  if (route.page === 'shopping') return `${prefix}/shopping-list`;
  if (route.page === 'parts') return `${prefix}/parts`;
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

  if (path === '/shopping-list') {
    return { page: 'shopping' };
  }

  if (path === '/parts') {
    return { page: 'parts' };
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
  if (window.location.pathname === targetUrl) return;
  if (replace) {
    window.history.replaceState({}, '', targetUrl);
  } else {
    window.history.pushState({}, '', targetUrl);
  }
}
