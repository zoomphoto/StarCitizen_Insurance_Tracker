import type {
  ComponentCatalogByCategory,
  ComponentCategory,
  ComponentSpec,
  LoadoutItem,
  StockComponent,
} from '../types';
import { applyWikiVersionToUrl } from './apiConfig';
import { fetchLocalComponents, fetchLocalManifest } from './localGameData';

const API_BASE = 'https://api.star-citizen.wiki/api';
const CATALOG_STORAGE_KEY = 'hangar_ledger_component_catalog_v2';
const CATALOG_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export const PART_FINDER_CORE_CATEGORIES: ComponentCategory[] = [
  'Cooler',
  'Power Plant',
  'Shield Generator',
  'Quantum Drive',
  'Jump Module',
  'Radar',
];

export const PART_FINDER_EXTENDED_CATEGORIES: ComponentCategory[] = [
  'Weapon',
  'Mining Laser',
  'Mining Module',
  'Salvage',
  'Missile',
  'Missile Rack',
  'Turret',
];

export const PART_FINDER_CATEGORIES: ComponentCategory[] = [
  ...PART_FINDER_CORE_CATEGORIES,
  ...PART_FINDER_EXTENDED_CATEGORIES,
];

export const ALL_COMPONENT_CATALOG_CATEGORIES: ComponentCategory[] = [
  ...PART_FINDER_CATEGORIES,
  'Container',
];

const CATEGORY_TO_WIKI_TYPES: Partial<Record<ComponentCategory, string[]>> = {
  'Shield Generator': ['Shield'],
  'Quantum Drive': ['QuantumDrive'],
  'Jump Module': ['JumpDrive'],
  'Power Plant': ['PowerPlant'],
  Cooler: ['Cooler'],
  Radar: ['Radar'],
  Weapon: ['WeaponGun'],
  'Mining Laser': ['WeaponMining'],
  'Mining Module': ['MiningModifier'],
  Salvage: ['SalvageModifier', 'SalvageHead', 'TractorBeam'],
  Turret: ['Turret'],
  'Missile Rack': ['MissileLauncher'],
  Missile: ['Missile'],
  Container: ['Container'],
};

interface PersistedCatalog {
  version: number;
  fetchedAt: Partial<Record<ComponentCategory, number>>;
  gameVersions?: Partial<Record<ComponentCategory, string>>;
  categories: ComponentCatalogByCategory;
}

const memoryCatalog: ComponentCatalogByCategory = {};
const memoryFetchedAt: Partial<Record<ComponentCategory, number>> = {};
const memoryGameVersions: Partial<Record<ComponentCategory, string>> = {};
const inflightFetches = new Map<ComponentCategory, Promise<ComponentSpec[]>>();
let hydratedFromStorage = false;

function hydrateFromStorage(): void {
  if (hydratedFromStorage) return;
  hydratedFromStorage = true;
  try {
    const raw = localStorage.getItem(CATALOG_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as PersistedCatalog;
    if (!parsed || typeof parsed !== 'object' || !parsed.categories) return;
    for (const [cat, list] of Object.entries(parsed.categories) as Array<
      [ComponentCategory, ComponentSpec[]]
    >) {
      if (Array.isArray(list)) {
        memoryCatalog[cat] = list;
      }
    }
    if (parsed.fetchedAt && typeof parsed.fetchedAt === 'object') {
      for (const [cat, ts] of Object.entries(parsed.fetchedAt) as Array<
        [ComponentCategory, number]
      >) {
        if (typeof ts === 'number') {
          memoryFetchedAt[cat] = ts;
        }
      }
    }
    if (parsed.gameVersions && typeof parsed.gameVersions === 'object') {
      for (const [cat, ver] of Object.entries(parsed.gameVersions) as Array<
        [ComponentCategory, string]
      >) {
        if (typeof ver === 'string' && ver.trim()) {
          memoryGameVersions[cat] = ver.trim();
        }
      }
    }
  } catch {
    // Ignore malformed localStorage cache
  }
}

function persistToStorage(): void {
  try {
    const payload: PersistedCatalog = {
      version: 2,
      fetchedAt: memoryFetchedAt,
      gameVersions: memoryGameVersions,
      categories: memoryCatalog,
    };
    localStorage.setItem(CATALOG_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota issues
  }
}

export function getCachedComponentCatalog(): ComponentCatalogByCategory {
  hydrateFromStorage();
  return { ...memoryCatalog };
}

export interface CategoryCacheStatus {
  category: ComponentCategory;
  count: number;
  fetchedAt: number | null;
  gameVersion?: string;
  isExpired: boolean;
}

export interface ComponentCatalogCacheMeta {
  totalItems: number;
  categoriesLoaded: number;
  totalCategories: number;
  oldestFetchedAt: number | null;
  newestFetchedAt: number | null;
  gameVersion?: string;
  categories: CategoryCacheStatus[];
}

export function getComponentCatalogCacheMeta(): ComponentCatalogCacheMeta {
  hydrateFromStorage();
  const now = Date.now();
  let totalItems = 0;
  let categoriesLoaded = 0;
  let oldestFetchedAt: number | null = null;
  let newestFetchedAt: number | null = null;
  const versionCounts = new Map<string, number>();

  const categories: CategoryCacheStatus[] = ALL_COMPONENT_CATALOG_CATEGORIES.map((category) => {
    const list = memoryCatalog[category] || [];
    const ts = memoryFetchedAt[category] ?? null;
    const ver = memoryGameVersions[category];
    if (list.length > 0) {
      totalItems += list.length;
      categoriesLoaded++;
    }
    if (ts != null) {
      oldestFetchedAt = oldestFetchedAt == null ? ts : Math.min(oldestFetchedAt, ts);
      newestFetchedAt = newestFetchedAt == null ? ts : Math.max(newestFetchedAt, ts);
    }
    if (ver) {
      versionCounts.set(ver, (versionCounts.get(ver) || 0) + 1);
    }
    return {
      category,
      count: list.length,
      fetchedAt: ts,
      gameVersion: ver,
      isExpired: !ts || list.length === 0 || now - ts > CATALOG_TTL_MS,
    };
  });

  let gameVersion: string | undefined;
  let topCount = 0;
  for (const [ver, cnt] of versionCounts.entries()) {
    if (cnt > topCount) {
      topCount = cnt;
      gameVersion = ver;
    }
  }

  return {
    totalItems,
    categoriesLoaded,
    totalCategories: ALL_COMPONENT_CATALOG_CATEGORIES.length,
    oldestFetchedAt,
    newestFetchedAt,
    gameVersion,
    categories,
  };
}

export function clearComponentCatalogCache(category?: ComponentCategory): void {
  hydrateFromStorage();
  if (category) {
    delete memoryCatalog[category];
    delete memoryFetchedAt[category];
    delete memoryGameVersions[category];
    persistToStorage();
    return;
  }
  for (const key of Object.keys(memoryCatalog) as ComponentCategory[]) {
    delete memoryCatalog[key];
  }
  for (const key of Object.keys(memoryFetchedAt) as ComponentCategory[]) {
    delete memoryFetchedAt[key];
  }
  for (const key of Object.keys(memoryGameVersions) as ComponentCategory[]) {
    delete memoryGameVersions[key];
  }
  try {
    localStorage.removeItem(CATALOG_STORAGE_KEY);
  } catch {
    // ignore
  }
}

interface RawWikiCatalogItem {
  uuid?: string;
  name?: string;
  version?: string;
  size?: number;
  grade?: string | number | null;
  class?: string | null;
  manufacturer?: { name?: string; code?: string } | null;
}

function isInternalDebugName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return true;
  if (trimmed.includes('PLACEHOLDER')) return true;
  // Filter internal snake_case debug strings like "mining_laser_gama_hyun_s1"
  if (/^[a-z0-9]+_[a-z0-9_]+$/i.test(trimmed)) return true;
  return false;
}

async function fetchSingleWikiType(
  wikiType: string,
  category: ComponentCategory,
  forceRefresh = false,
): Promise<{ specs: ComponentSpec[]; gameVersion?: string }> {
  const specs: ComponentSpec[] = [];
  let gameVersion: string | undefined;
  const maxPages = 6;
  const fetchInit: RequestInit | undefined = forceRefresh ? { cache: 'no-store' } : undefined;

  for (let page = 1; page <= maxPages; page++) {
    const url = applyWikiVersionToUrl(
      `${API_BASE}/items?filter[type]=${encodeURIComponent(wikiType)}&limit=200&page=${page}`,
    );
    const res = await fetch(url, fetchInit);
    if (!res.ok) break;
    const json = await res.json();
    const rows: RawWikiCatalogItem[] = Array.isArray(json.data) ? json.data : [];

    for (const row of rows) {
      if (!gameVersion && typeof row.version === 'string' && row.version.trim()) {
        gameVersion = row.version.trim();
      }
      if (!row.name || isInternalDebugName(row.name)) continue;
      const itemClass =
        typeof row.class === 'string' && row.class.trim().length > 0 ? row.class.trim() : undefined;
      const grade =
        typeof row.grade === 'string' && /^[A-D]$/i.test(row.grade.trim())
          ? row.grade.trim().toUpperCase()
          : undefined;
      const manufacturer =
        row.manufacturer?.name?.trim() || row.manufacturer?.code?.trim() || undefined;
      specs.push({
        uuid: typeof row.uuid === 'string' ? row.uuid : undefined,
        name: row.name.trim(),
        category,
        size: typeof row.size === 'number' && row.size >= 0 ? row.size : undefined,
        grade: itemClass ? grade : undefined,
        itemClass,
        manufacturer,
      });
    }

    const lastPage = Number(json.meta?.last_page || 1);
    if (page >= lastPage) break;
  }

  return { specs, gameVersion };
}

async function fetchCategorySpecs(
  category: ComponentCategory,
  forceRefresh = false,
): Promise<ComponentSpec[]> {
  const wikiTypes = CATEGORY_TO_WIKI_TYPES[category];
  if (!wikiTypes || wikiTypes.length === 0) return [];

  if (!forceRefresh) {
    const existingPromise = inflightFetches.get(category);
    if (existingPromise) return existingPromise;
  }

  const task = (async () => {
    // 1. Prefer server-hosted local Data.p4k components bundle
    const localItems = await fetchLocalComponents(forceRefresh);
    if (localItems && localItems.length > 0) {
      const manifest = await fetchLocalManifest(false);
      const detectedVersion = manifest?.gameVersion;
      const specs: ComponentSpec[] = localItems
        .filter((it) => it.category === category)
        .map((it) => ({
          uuid: it.uuid,
          name: it.name,
          category: it.category,
          size: it.size,
          grade: it.grade,
          itemClass: it.itemClass,
          manufacturer: it.manufacturer,
        }));
      if (specs.length > 0) {
        memoryCatalog[category] = specs;
        memoryFetchedAt[category] = Date.now();
        if (detectedVersion) {
          memoryGameVersions[category] = detectedVersion;
        }
        persistToStorage();
        return specs;
      }
    }

    // 2. Fallback to api.star-citizen.wiki
    const batches = await Promise.all(
      wikiTypes.map((wt) => fetchSingleWikiType(wt, category, forceRefresh)),
    );
    const combined = batches.flatMap((b) => b.specs);
    const detectedVersion = batches.find((b) => b.gameVersion)?.gameVersion;

    // Deduplicate by lowercase name + size while preferring entries with uuid/itemClass/grade/manufacturer
    const byKey = new Map<string, ComponentSpec>();
    for (const spec of combined) {
      const key = `${spec.name.toLowerCase()}::${spec.size ?? ''}`;
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, spec);
      } else {
        byKey.set(key, {
          uuid: prev.uuid ?? spec.uuid,
          name: prev.name,
          category,
          size: prev.size ?? spec.size,
          grade: prev.grade ?? spec.grade,
          itemClass: prev.itemClass ?? spec.itemClass,
          manufacturer: prev.manufacturer ?? spec.manufacturer,
        });
      }
    }

    const deduped = Array.from(byKey.values());
    if (deduped.length > 0) {
      memoryCatalog[category] = deduped;
      memoryFetchedAt[category] = Date.now();
      if (detectedVersion) {
        memoryGameVersions[category] = detectedVersion;
      }
      persistToStorage();
    }
    return deduped;
  })().finally(() => {
    inflightFetches.delete(category);
  });

  inflightFetches.set(category, task);
  return task;
}

/**
 * Ensures metadata for the requested component categories is loaded & cached.
 * Returns a fresh shallow copy of the catalog map when complete.
 */
export async function ensureCategoriesLoaded(
  categories: ComponentCategory[],
  forceRefresh = false,
): Promise<ComponentCatalogByCategory> {
  hydrateFromStorage();
  const now = Date.now();
  const unique = Array.from(new Set(categories)).filter((c) => Boolean(CATEGORY_TO_WIKI_TYPES[c]));

  const toFetch = forceRefresh
    ? unique
    : unique.filter((cat) => {
        const cached = memoryCatalog[cat];
        const ts = memoryFetchedAt[cat] || 0;
        return !cached || cached.length === 0 || now - ts > CATALOG_TTL_MS;
      });

  if (toFetch.length > 0) {
    await Promise.allSettled(toFetch.map((cat) => fetchCategorySpecs(cat, forceRefresh)));
  }

  return { ...memoryCatalog };
}

export async function refreshComponentCategory(
  category: ComponentCategory,
): Promise<ComponentCatalogByCategory> {
  hydrateFromStorage();
  await fetchCategorySpecs(category, true);
  return { ...memoryCatalog };
}

export async function refreshAllComponentCategories(
  onProgress?: (completed: number, total: number, currentCategory: ComponentCategory) => void,
): Promise<ComponentCatalogByCategory> {
  hydrateFromStorage();
  const total = ALL_COMPONENT_CATALOG_CATEGORIES.length;

  // Fast path: load all 14 categories at once from server-hosted local Data.p4k components.json
  const localItems = await fetchLocalComponents(true);
  if (localItems && localItems.length > 0) {
    const manifest = await fetchLocalManifest(false);
    const detectedVersion = manifest?.gameVersion;
    const now = Date.now();
    let completed = 0;

    for (const cat of ALL_COMPONENT_CATALOG_CATEGORIES) {
      const specs: ComponentSpec[] = localItems
        .filter((it) => it.category === cat)
        .map((it) => ({
          uuid: it.uuid,
          name: it.name,
          category: it.category,
          size: it.size,
          grade: it.grade,
          itemClass: it.itemClass,
          manufacturer: it.manufacturer,
        }));
      if (specs.length > 0) {
        memoryCatalog[cat] = specs;
        memoryFetchedAt[cat] = now;
        if (detectedVersion) {
          memoryGameVersions[cat] = detectedVersion;
        }
      }
      completed += 1;
      onProgress?.(completed, total, cat);
    }
    persistToStorage();
    return { ...memoryCatalog };
  }

  let completed = 0;

  // Fallback: fetch in small batches of 3 from api.star-citizen.wiki
  const BATCH_SIZE = 3;
  for (let i = 0; i < total; i += BATCH_SIZE) {
    const batch = ALL_COMPONENT_CATALOG_CATEGORIES.slice(i, i + BATCH_SIZE);
    await Promise.allSettled(
      batch.map(async (cat) => {
        await fetchCategorySpecs(cat, true);
        completed += 1;
        onProgress?.(completed, total, cat);
      }),
    );
  }

  return { ...memoryCatalog };
}

export function formatComponentType(itemClass?: string, grade?: string): string | undefined {
  const c = itemClass?.trim();
  const g = grade?.trim().toUpperCase();
  if (c && g) return `${c} ${g}`;
  if (c) return c;
  return undefined;
}

/**
 * Common OCR character and prefix cleanup shared between OCR parsing and display normalization.
 */
export function cleanRawComponentName(rawName: string): string {
  const trimmed = rawName.trim();
  if (!trimmed) return '';
  if (/placeholder/i.test(trimmed)) return '<= PLACEHOLDER';

  const cleaned = trimmed
    .replace(/^[0-9-]{1,4}\.\s+/, '')
    .replace(/^[^A-Za-z0-9<="']+/, '')
    .replace(/[^A-Za-z0-9.\-/\s<="')]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return trimmed;

  return cleaned
    .replace(/\bDF-337\b/i, 'CF-337')
    .replace(/\bDF-227\b/i, 'CF-227')
    .replace(/\bDF-117\b/i, 'CF-117')
    .replace(/\bDF-447\b/i, 'CF-447')
    .replace(/\bDF-557\b/i, 'CF-557')
    .replace(/\bMSA\b/g, 'M5A')
    .replace(/\bM34\b/g, 'M3A')
    .replace(/\bSW168R3\b/i, 'SW16BR3')
    .replace(/\bThermalCoro\b/i, 'ThermalCore')
    .replace(/\bExplorar\b/i, 'Explorer')
    .replace(/\bHelix\s+[l1|]\s+Mining/i, 'Helix I Mining')
    .replace(/\bSledge\s+[l1|]{3}\b/i, 'Sledge III')
    .replace(/\bFocus\s+[l1|]{3}\b/i, 'Focus III')
    .replace(/\bAllSt0p\b/i, 'AllStop')
    .replace(/\bRS-Barner\b/i, 'RS-Barrier')
    .replace(/\bReadyGnp\b/i, 'ReadyGrip')
    .replace(/\bS([CMS])A\s+["'“”]?([A-Za-z]{3,})["'“”]?$/i, (_, code: string, nick: string) => `5${code.toUpperCase()}A '${nick}'`)
    .replace(/\bG([CMS])A\s+["'“”]?([A-Za-z]{3,})["'“”]?$/i, (_, code: string, nick: string) => `6${code.toUpperCase()}A '${nick}'`);
}

const VALID_SHORT_SUFFIX_WORDS = new Set([
  'of',
  'in',
  'on',
  'to',
  'at',
  'by',
  'as',
  'or',
  'an',
  'up',
  'go',
  'ex',
  'sl',
  'xl',
  'mk',
  'ii',
  'iv',
  'vi',
  'ix',
  'hd',
  'st',
  'gt',
  'ls',
  'ms',
  'hs',
]);

/**
 * Strips obvious trailing 1-2 character lowercase OCR noise (like "CoverAll el" -> "CoverAll")
 * even before the Wiki catalog has finished loading.
 */
export function stripObviousTrailingOcrNoise(name: string): string {
  const cleaned = cleanRawComponentName(name);
  if (!cleaned || cleaned === '<= PLACEHOLDER') return cleaned;

  const m = cleaned.match(/^(.+?)\s+([a-z]{1,2})$/);
  if (!m) return cleaned;

  const [, base, tail] = m;
  if (
    base.length >= 4 &&
    /[A-Z]/.test(base) &&
    !VALID_SHORT_SUFFIX_WORDS.has(tail)
  ) {
    return base.trim();
  }
  return cleaned;
}

const GENERIC_WIKI_NAMES = new Set([
  'container',
  'large container',
  'small container',
  'turret',
  'remote turret',
  'mining modules',
  'radar',
]);

const STRIPPABLE_SUFFIX_PATTERNS = [
  /\s+mass\s+driver\s+cannon$/i,
  /\s+mass\s+driver$/i,
  /\s+mining\s+laser$/i,
  /\s+shield\s+generator$/i,
  /\s+scraper\s+module$/i,
  /\s+tractor\s+module$/i,
  /\s+tractor\s+beam$/i,
  /\s+salvage\s+head$/i,
  /\s+ballistic\s+gatling$/i,
  /\s+ore\s+pod$/i,
  /\s+repeater$/i,
  /\s+gatling$/i,
  /\s+cannon$/i,
  /\s+mount$/i,
  /\s+driver$/i,
  /\s+laser$/i,
  /\s+module$/i,
];

const VARIANT_TOKENS = new Set([
  'i',
  'ii',
  'iii',
  'iv',
  'v',
  'vi',
  'vii',
  'viii',
  'ix',
  'x',
  'xi',
  'xii',
  'xv',
  'pro',
  'max',
  'lite',
  'go',
  'ex',
  'sl',
  'xl',
  'c2',
  'c3',
  'mk',
  'mk1',
  'mk2',
  'mk3',
]);

const SKIN_VARIANT_RE =
  /["“”]|defense\s+division|raider\s+camo|hazard[\s-]zone|citcon|citizencon|executive|pyro\s+edition|luminalia|scorched|tweaker/i;

export function isSkinVariantName(name: string): boolean {
  return SKIN_VARIANT_RE.test(name);
}

function normKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/[“”"'’`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactKey(s: string): string {
  return normKey(s).replace(/\s+/g, '');
}

/**
 * Folds common OCR lookalike characters (5↔S, 0↔O, 1↔I/L, 8↔B, 6↔G)
 * so OCR misreads like "SCA \"Akura" match "5CA 'Akura'" or "VK-OO" matches "VK-00".
 */
function ocrFoldKey(s: string): string {
  return compactKey(s)
    .replace(/s/g, '5')
    .replace(/o/g, '0')
    .replace(/[il]/g, '1')
    .replace(/b/g, '8')
    .replace(/g/g, '6');
}

const GENERIC_COMPONENT_TOKENS = new Set([
  'cannon',
  'repeater',
  'gatling',
  'laser',
  'mining',
  'salvage',
  'scraper',
  'tractor',
  'beam',
  'module',
  'mount',
  'gimbal',
  'turret',
  'remote',
  'missile',
  'torpedo',
  'rack',
  'shield',
  'generator',
  'cooler',
  'power',
  'plant',
  'quantum',
  'drive',
  'jump',
  'radar',
  'container',
  'ballistic',
  'energy',
  'distortion',
  'neutron',
  'plasma',
  'tachyon',
  'scattergun',
  'mass',
  'driver',
  'enhanced',
  'heavy',
  'light',
  'medium',
  'large',
  'small',
  'series',
  'mk',
]);

function stripStandardSuffix(s: string): string {
  let out = s.trim();
  for (const re of STRIPPABLE_SUFFIX_PATTERNS) {
    out = out.replace(re, '').trim();
  }
  return normKey(out);
}

function extractModelSignature(s: string): string {
  const n = normKey(s);
  const digits = (n.match(/\d+/g) || []).join(',');
  const romans = (n.match(/\b(ii|iii|iv|v|vi|ix|xii|xv)\b/g) || []).join(',');
  return `${digits}|${romans}`;
}

function isOcrNoiseRemainder(remainder: string, candidateSize?: number): boolean {
  const r = remainder.trim();
  if (!r) return true;

  // Match explicit size annotations like "s2" if it matches the candidate's size
  if (candidateSize && r === `s${candidateSize}`) return true;

  const tokens = r.split(' ').filter(Boolean);
  if (tokens.length === 1) {
    const tok = tokens[0];
    if (VARIANT_TOKENS.has(tok)) return false;
    if (/^s[1-9]$/.test(tok)) return false;
    // Reject tokens that look like model codes (letters + digits, e.g. "c2", "m3", "v2")
    if (/[a-z]/.test(tok) && /\d/.test(tok)) return false;
    // Allow 1-3 character stray OCR noise (e.g. "el", "l", "i", "al", "1", "2")
    return tok.length <= 3;
  }

  // Allow two tiny 1-char OCR fragments like "e l"
  if (tokens.length === 2 && tokens.every((t) => t.length === 1 && !VARIANT_TOKENS.has(t))) {
    return true;
  }

  return false;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

export interface ResolvedComponentInfo {
  normalizedName: string;
  rawName: string;
  wasNormalized: boolean;
  size?: number;
  grade?: string;
  itemClass?: string;
  typeLabel?: string;
}

function buildCandidates(
  category: ComponentCategory,
  catalog: ComponentCatalogByCategory,
  stockComponents?: StockComponent[],
): { candidates: ComponentSpec[]; stockNamesLower: Set<string> } {
  const byKey = new Map<string, ComponentSpec>();
  const stockNamesLower = new Set<string>();

  for (const spec of catalog[category] || []) {
    if (!spec.name || isInternalDebugName(spec.name)) continue;
    const key = spec.name.toLowerCase();
    byKey.set(key, spec);
  }

  if (stockComponents) {
    for (const sc of stockComponents) {
      if (sc.category !== category || !sc.name || isInternalDebugName(sc.name)) continue;
      const key = sc.name.toLowerCase();
      stockNamesLower.add(key);
      const existing = byKey.get(key);
      if (existing) {
        byKey.set(key, {
          name: existing.name,
          category,
          size: sc.size ?? existing.size,
          grade: existing.grade ?? sc.grade,
          itemClass: existing.itemClass ?? sc.itemClass,
        });
      } else {
        byKey.set(key, {
          name: sc.name,
          category,
          size: sc.size,
          grade: sc.grade,
          itemClass: sc.itemClass,
        });
      }
    }
  }

  return { candidates: Array.from(byKey.values()), stockNamesLower };
}

function pickBestCandidate(
  matches: ComponentSpec[],
  stockNamesLower: Set<string>,
): ComponentSpec {
  return [...matches].sort((a, b) => {
    const aStock = stockNamesLower.has(a.name.toLowerCase()) ? 0 : 1;
    const bStock = stockNamesLower.has(b.name.toLowerCase()) ? 0 : 1;
    if (aStock !== bStock) return aStock - bStock;

    const aSkin = SKIN_VARIANT_RE.test(a.name) ? 1 : 0;
    const bSkin = SKIN_VARIANT_RE.test(b.name) ? 1 : 0;
    if (aSkin !== bSkin) return aSkin - bSkin;

    const aHasClass = a.itemClass ? 0 : 1;
    const bHasClass = b.itemClass ? 0 : 1;
    if (aHasClass !== bHasClass) return aHasClass - bHasClass;

    return a.name.length - b.name.length;
  })[0];
}

/**
 * Normalizes a component's display name (e.g. "CoverAll el" -> "CoverAll",
 * "CF-337 Panther" -> "CF-337 Panther Repeater") and resolves its Class & Grade
 * (e.g. "Military B", "Civilian A", "Industrial C") from the Wiki catalog and stock profile.
 */
export function resolveComponentInfo(
  rawName: string,
  category: ComponentCategory,
  catalog: ComponentCatalogByCategory,
  stockComponents?: StockComponent[],
): ResolvedComponentInfo {
  const cleaned = cleanRawComponentName(rawName);
  if (!cleaned || cleaned === '<= PLACEHOLDER') {
    return {
      normalizedName: cleaned || rawName,
      rawName,
      wasNormalized: (cleaned || rawName) !== rawName,
    };
  }

  // Skip catalog resolution for Liveries / System categories
  if (
    category === 'Livery' ||
    category === 'Docking Collar' ||
    category === 'Vehicle' ||
    category === 'Misc'
  ) {
    return {
      normalizedName: cleaned,
      rawName,
      wasNormalized: cleaned !== rawName,
    };
  }

  const { candidates, stockNamesLower } = buildCandidates(category, catalog, stockComponents);
  const inputNorm = normKey(cleaned);
  const inputCompact = compactKey(cleaned);

  const toResult = (spec: ComponentSpec): ResolvedComponentInfo => ({
    normalizedName: spec.name,
    rawName,
    wasNormalized: spec.name !== rawName,
    size: spec.size,
    grade: spec.grade,
    itemClass: spec.itemClass,
    typeLabel: formatComponentType(spec.itemClass, spec.grade),
  });

  if (candidates.length > 0 && inputNorm.length >= 2) {
    // 1. Exact normalized or compact match (e.g. "coverall" -> "CoverAll", "FR76" -> "FR-76", "Arctic Storm" -> "ArcticStorm")
    const exactMatches = candidates.filter(
      (c) => normKey(c.name) === inputNorm || compactKey(c.name) === inputCompact,
    );
    if (exactMatches.length > 0) {
      return toResult(pickBestCandidate(exactMatches, stockNamesLower));
    }

    // Filter out ultra-generic Wiki entries like "Container" / "Turret" for non-exact matching
    const specificCandidates = candidates.filter(
      (c) => !GENERIC_WIKI_NAMES.has(normKey(c.name)),
    );

    // 2. Exact match after stripping standard SC suffixes (e.g. "CF-337 Panther" -> "CF-337 Panther Repeater",
    //    "VariPuck S1 Gimbal" -> "VariPuck S1 Gimbal Mount", "Focus" -> "Focus Module")
    const inputStripped = stripStandardSuffix(cleaned);
    if (inputStripped.length >= 3) {
      const suffixMatches = specificCandidates.filter(
        (c) => stripStandardSuffix(c.name) === inputStripped,
      );
      if (suffixMatches.length > 0) {
        return toResult(pickBestCandidate(suffixMatches, stockNamesLower));
      }
    }

    // 3. Raw name starts with a known catalog name + trailing OCR noise (e.g. "CoverAll el" -> "CoverAll")
    const trailingMatches = specificCandidates
      .map((c) => ({ spec: c, cn: normKey(c.name) }))
      .filter(({ spec, cn }) => {
        if (cn.length < 3) return false;
        if (!inputNorm.startsWith(cn + ' ')) return false;
        const remainder = inputNorm.slice(cn.length).trim();
        return isOcrNoiseRemainder(remainder, spec.size);
      })
      // Prefer longest matched base name (e.g. "Cryo-Star EX" over "Cryo-Star")
      .sort((a, b) => b.cn.length - a.cn.length);

    if (trailingMatches.length > 0) {
      const topLen = trailingMatches[0].cn.length;
      const topGroup = trailingMatches
        .filter((m) => m.cn.length === topLen)
        .map((m) => m.spec);
      return toResult(pickBestCandidate(topGroup, stockNamesLower));
    }

    // 3b. Raw name has leading 1-3 char OCR noise before a known catalog name (e.g. "el CoverAll" -> "CoverAll")
    const leadingMatches = specificCandidates
      .map((c) => ({ spec: c, cn: normKey(c.name) }))
      .filter(({ cn }) => {
        if (cn.length < 5) return false;
        if (!inputNorm.endsWith(' ' + cn)) return false;
        const prefix = inputNorm.slice(0, inputNorm.length - cn.length).trim();
        return isOcrNoiseRemainder(prefix);
      })
      .sort((a, b) => b.cn.length - a.cn.length);

    if (leadingMatches.length > 0) {
      return toResult(leadingMatches[0].spec);
    }

    // 4. Truncated Star Citizen Loadout UI name -> catalog name starts with input
    //    (e.g. "SW16BR3" -> "SW16BR3 “Shredder” Repeater", "Sledge III Mass" -> "Sledge III Mass Driver Cannon",
    //     "MISC Enhanced" -> "MISC Enhanced Ore Pod")
    if (inputNorm.length >= 5) {
      const prefixCandidates = specificCandidates.filter((c) => {
        const cn = normKey(c.name);
        if (!cn.startsWith(inputNorm + ' ')) return false;
        const nextTok = cn.slice(inputNorm.length).trim().split(' ')[0] || '';
        // Do not expand a base name into a numbered/variant sibling (e.g. "Helix" -> "Helix I" or "Focus" -> "Focus II")
        if (VARIANT_TOKENS.has(nextTok)) return false;
        return true;
      });

      if (prefixCandidates.length > 0) {
        const nonSkin = prefixCandidates.filter((c) => !SKIN_VARIANT_RE.test(c.name));
        const pool = nonSkin.length > 0 ? nonSkin : prefixCandidates;
        // Accept if unambiguous (single non-skin candidate) OR exact stock match exists in pool
        const stockMatch = pool.find((c) => stockNamesLower.has(c.name.toLowerCase()));
        if (stockMatch) return toResult(stockMatch);
        if (pool.length === 1) return toResult(pool[0]);
      }
    }

    // 5. Fuzzy Levenshtein match (for OCR typos like "CovorAll el", "RS-Barner", "ThermalCoro")
    //    Guarded by digit/Roman-numeral signature so FR-66 never matches FR-76, M3A never matches M5A.
    const inputTokens = inputNorm.split(' ');
    const probeStrings = [inputNorm];
    if (
      inputTokens.length >= 2 &&
      isOcrNoiseRemainder(inputTokens[inputTokens.length - 1])
    ) {
      probeStrings.push(inputTokens.slice(0, -1).join(' '));
    }

    let bestFuzzy: ComponentSpec | null = null;
    let bestDist = Infinity;

    for (const probe of probeStrings) {
      if (probe.length < 4) continue;
      const probeSig = extractModelSignature(probe);

      for (const c of specificCandidates) {
        if (SKIN_VARIANT_RE.test(c.name)) continue;
        const cn = normKey(c.name);
        if (cn.length < 4) continue;
        if (extractModelSignature(cn) !== probeSig) continue;

        const maxAllowed = Math.max(1, Math.floor(Math.min(probe.length, cn.length) * 0.22));
        if (Math.abs(probe.length - cn.length) > maxAllowed) continue;

        const dist = levenshtein(probe, cn);
        if (dist <= maxAllowed && dist < bestDist) {
          bestDist = dist;
          bestFuzzy = c;
        }
      }
    }

    if (bestFuzzy) {
      return toResult(bestFuzzy);
    }

    // 5b. OCR lookalike-folded exact match (e.g. "SCA \"Akura" -> "5CA 'Akura'", "VK-OO" -> "VK-00", "XL-I" -> "XL-1")
    const inputFolded = ocrFoldKey(cleaned);
    if (inputFolded.length >= 3) {
      const foldMatches = specificCandidates.filter((c) => ocrFoldKey(c.name) === inputFolded);
      if (foldMatches.length > 0) {
        const nonSkin = foldMatches.filter((c) => !SKIN_VARIANT_RE.test(c.name));
        const pool = nonSkin.length > 0 ? nonSkin : foldMatches;
        if (pool.length === 1) {
          return toResult(pool[0]);
        }
        const stockMatch = pool.find((c) => stockNamesLower.has(c.name.toLowerCase()));
        if (stockMatch) return toResult(stockMatch);
      }
    }

    // 5c. Distinctive unique token match (e.g. "8CA Akura" -> "5CA 'Akura'", "7CA Nargun" -> "7CA 'Nargun'")
    //     Only fires when a distinctive non-generic word (>=4 letters) uniquely matches a single catalog item.
    const distinctiveTokens = inputNorm
      .split(' ')
      .filter((t) => t.length >= 4 && /^[a-z]+$/.test(t) && !GENERIC_COMPONENT_TOKENS.has(t));
    for (const tok of distinctiveTokens) {
      const tokenMatches = specificCandidates.filter((c) => {
        if (SKIN_VARIANT_RE.test(c.name)) return false;
        const cTokens = normKey(c.name).split(' ');
        return cTokens.includes(tok);
      });
      if (tokenMatches.length === 1) {
        return toResult(tokenMatches[0]);
      }
    }
  }

  // 6. Offline / fallback cleanup (strips obvious trailing lowercase OCR noise like "CoverAll el" -> "CoverAll")
  const fallback = stripObviousTrailingOcrNoise(cleaned);
  return {
    normalizedName: fallback,
    rawName,
    wasNormalized: fallback !== rawName,
  };
}

/**
 * Normalizes an array of LoadoutItems without losing their original IDs or quantities.
 */
export function normalizeLoadoutItems(
  items: LoadoutItem[],
  catalog: ComponentCatalogByCategory,
  stockComponents?: StockComponent[],
): LoadoutItem[] {
  return items.map((item) => {
    const resolved = resolveComponentInfo(item.name, item.category, catalog, stockComponents);
    if (resolved.normalizedName === item.name) return item;
    return {
      ...item,
      name: resolved.normalizedName,
    };
  });
}
