/**
 * Shared security & privacy validation utilities for FleetDock.
 */

const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

const TRUSTED_SCREENSHOT_HOSTS = new Set([
  'firebasestorage.googleapis.com',
  'storage.googleapis.com',
]);

const TRUSTED_AVATAR_HOST_SUFFIXES = [
  '.googleusercontent.com',
  'lh3.googleusercontent.com',
  'avatars.githubusercontent.com',
  'gravatar.com',
  'www.gravatar.com',
];

const TRUSTED_WIKI_HOST_SUFFIXES = [
  'star-citizen.wiki',
  '.star-citizen.wiki',
  'robertsspaceindustries.com',
  '.robertsspaceindustries.com',
];

function hostMatchesAllowlist(hostname: string, allowlist: readonly string[]): boolean {
  const lower = hostname.toLowerCase();
  return allowlist.some((entry) => {
    const clean = entry.toLowerCase();
    if (clean.startsWith('.')) {
      return lower.endsWith(clean) && lower.length > clean.length;
    }
    return lower === clean;
  });
}

/**
 * Validates that an image MIME type is in the strict raster-only allowlist
 * (blocks `image/svg+xml` and non-image types).
 */
export function isAllowedImageMimeType(mimeType: string | null | undefined): boolean {
  if (!mimeType) return false;
  return ALLOWED_IMAGE_MIME_TYPES.has(mimeType.trim().toLowerCase());
}

/**
 * Validates that a Firebase Storage path strictly belongs to `users/{uid}/screenshots/{file}`
 * with no path traversal (`..`, backslashes, nested paths) and an allowed image extension.
 * Prevents confused-deputy deletion across accounts.
 */
export function isValidUserScreenshotPath(
  uid: string,
  storagePath: string | null | undefined,
): boolean {
  if (!uid || !storagePath || typeof storagePath !== 'string') return false;
  if (storagePath.includes('..') || storagePath.includes('\\')) return false;
  const prefix = `users/${uid}/screenshots/`;
  if (!storagePath.startsWith(prefix)) return false;
  const fileName = storagePath.slice(prefix.length);
  return /^[a-zA-Z0-9_-]+\.(png|jpe?g|webp)$/i.test(fileName);
}

/**
 * Validates an external URL, requiring `https:` and optional hostname allowlist.
 * Returns the normalized URL string or `undefined` if unsafe/invalid.
 */
export function sanitizeExternalUrl(
  raw: string | null | undefined,
  allowedHosts?: readonly string[],
): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return undefined;
    if (allowedHosts && allowedHosts.length > 0) {
      if (!hostMatchesAllowlist(parsed.hostname, allowedHosts)) {
        return undefined;
      }
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

/**
 * Validates a ship screenshot URL (either Firebase Storage HTTPS URL or a safe raster data URL).
 */
export function sanitizeScreenshotUrl(
  raw: string | null | undefined,
  allowDataUrl = false,
): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (allowDataUrl && trimmed.startsWith('data:')) {
    const match = trimmed.match(/^data:(image\/(?:png|jpeg|webp));base64,[A-Za-z0-9+/=]+$/i);
    return match ? trimmed : undefined;
  }

  return sanitizeExternalUrl(trimmed, Array.from(TRUSTED_SCREENSHOT_HOSTS));
}

/**
 * Validates an OAuth/profile avatar URL against trusted avatar hosts.
 */
export function sanitizeAvatarUrl(raw: string | null | undefined): string | undefined {
  return sanitizeExternalUrl(raw, TRUSTED_AVATAR_HOST_SUFFIXES);
}

/**
 * Validates a Star Citizen Wiki / RSI web or media URL.
 */
export function sanitizeWikiUrl(raw: string | null | undefined): string | undefined {
  return sanitizeExternalUrl(raw, TRUSTED_WIKI_HOST_SUFFIXES);
}

/**
 * Neutralizes CSV / spreadsheet formula injection (Excel, LibreOffice Calc, Google Sheets)
 * by prefixing cells beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` with a single quote `'`,
 * then applies RFC 4180 quoting.
 */
export function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  let str = value === undefined || value === null ? '' : String(value);
  if (/^[\s]*[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
