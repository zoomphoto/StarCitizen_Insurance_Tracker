import type {
  ComponentSpec,
  FactionDefinition,
  MissionDefinition,
  TrackedShip,
} from '../types';
import { stripManufacturerPrefix } from './wikiApi';

export function toUrlSlug(value: string, fallback = 'item'): string {
  const base = (value || '')
    .toLowerCase()
    .replace(/[“”"'’`]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || fallback;
}

export function toShipBaseSlug(shipName: string): string {
  const withoutMfr = stripManufacturerPrefix(shipName || '');
  return toUrlSlug(withoutMfr || shipName, 'ship');
}

export function generateUniqueSlug(
  shipName: string,
  existingShips: TrackedShip[],
  ignoreShipId?: string,
): string {
  const base = toShipBaseSlug(shipName);
  const used = new Set(
    existingShips
      .filter((s) => s.id !== ignoreShipId && s.slug)
      .map((s) => s.slug.toLowerCase()),
  );

  if (!used.has(base)) return base;

  let counter = 2;
  while (used.has(`${base}-${counter}`)) {
    counter++;
  }
  return `${base}-${counter}`;
}

export function ensureShipSlugs(ships: TrackedShip[]): TrackedShip[] {
  const used = new Set<string>();
  return ships.map((ship) => {
    const candidate = ship.slug?.trim().toLowerCase() || toShipBaseSlug(ship.name);
    let finalSlug = candidate;
    if (used.has(finalSlug)) {
      const base = toShipBaseSlug(ship.name);
      let n = 2;
      while (used.has(`${base}-${n}`)) n++;
      finalSlug = `${base}-${n}`;
    }
    used.add(finalSlug);
    if (finalSlug === ship.slug) return ship;
    return { ...ship, slug: finalSlug };
  });
}

export interface EntitySlugMaps<T> {
  slugById: Map<string, string>;
  bySlug: Map<string, T>;
}

/**
 * Deterministic, collision-safe URL slug mapping for factions.
 * Resolves by generated slug, faction key, or faction UUID.
 */
export function buildFactionSlugMaps(
  factions: FactionDefinition[],
): EntitySlugMaps<FactionDefinition> {
  const slugById = new Map<string, string>();
  const bySlug = new Map<string, FactionDefinition>();
  const used = new Set<string>();

  for (const faction of factions) {
    const base = toUrlSlug(faction.name || faction.key, 'faction');
    let slug = base;
    if (used.has(slug)) {
      const keySlug = toUrlSlug(faction.key, base);
      slug = !used.has(keySlug) ? keySlug : `${base}-${faction.id.slice(0, 6).toLowerCase()}`;
    }
    let counter = 2;
    while (used.has(slug)) {
      slug = `${base}-${counter++}`;
    }
    used.add(slug);
    slugById.set(faction.id, slug);
    bySlug.set(slug, faction);
    if (faction.key) {
      const keyLower = faction.key.toLowerCase();
      if (!bySlug.has(keyLower)) bySlug.set(keyLower, faction);
    }
    const idLower = faction.id.toLowerCase();
    if (!bySlug.has(idLower)) bySlug.set(idLower, faction);
  }

  return { slugById, bySlug };
}

/**
 * Deterministic, collision-safe URL slug mapping for missions.
 * Uses clean title slug when unique, falls back to debugName slug (or + short id)
 * when multiple missions share a title. Resolves by slug, debugName, or UUID.
 */
export function buildMissionSlugMaps(
  missions: MissionDefinition[],
): EntitySlugMaps<MissionDefinition> {
  const slugById = new Map<string, string>();
  const bySlug = new Map<string, MissionDefinition>();

  const titleCounts = new Map<string, number>();
  for (const m of missions) {
    if (m.title && !m.title.includes('~mission(')) {
      const tSlug = toUrlSlug(m.title, '');
      if (tSlug) {
        titleCounts.set(tSlug, (titleCounts.get(tSlug) || 0) + 1);
      }
    }
  }

  const used = new Set<string>();
  for (const mission of missions) {
    const titleSlug =
      mission.title && !mission.title.includes('~mission(')
        ? toUrlSlug(mission.title, '')
        : '';
    const debugSlug = toUrlSlug(mission.debugName, 'mission');

    let slug =
      titleSlug && titleCounts.get(titleSlug) === 1
        ? titleSlug
        : debugSlug || titleSlug || mission.id.toLowerCase();

    if (used.has(slug)) {
      slug = `${slug}-${mission.id.slice(0, 6).toLowerCase()}`;
    }
    let counter = 2;
    while (used.has(slug)) {
      slug = `${debugSlug}-${counter++}`;
    }

    used.add(slug);
    slugById.set(mission.id, slug);
    bySlug.set(slug, mission);
  }

  // Secondary lookups by debugName / debugSlug / UUID so any direct link resolves
  for (const mission of missions) {
    const idLower = mission.id.toLowerCase();
    if (!bySlug.has(idLower)) bySlug.set(idLower, mission);
    const dbgLower = mission.debugName.toLowerCase();
    if (!bySlug.has(dbgLower)) bySlug.set(dbgLower, mission);
    const dbgSlug = toUrlSlug(mission.debugName, '');
    if (dbgSlug && !bySlug.has(dbgSlug)) bySlug.set(dbgSlug, mission);
  }

  return { slugById, bySlug };
}

export function getComponentSpecKey(spec: ComponentSpec): string {
  return spec.uuid || `${spec.category}::${spec.name.toLowerCase()}::${spec.size ?? ''}`;
}

/**
 * Deterministic URL slug mapping for Part Finder components.
 */
export function buildPartSlugMaps(
  specs: ComponentSpec[],
): { slugByKey: Map<string, string>; bySlug: Map<string, ComponentSpec> } {
  const slugByKey = new Map<string, string>();
  const bySlug = new Map<string, ComponentSpec>();

  const nameCounts = new Map<string, number>();
  for (const spec of specs) {
    const base = toUrlSlug(spec.name, 'part');
    nameCounts.set(base, (nameCounts.get(base) || 0) + 1);
  }

  const used = new Set<string>();
  for (const spec of specs) {
    const key = getComponentSpecKey(spec);
    const base = toUrlSlug(spec.name, 'part');
    let slug = base;
    if ((nameCounts.get(base) || 0) > 1) {
      const catPart = toUrlSlug(spec.category, '');
      const sizePart = spec.size != null ? `s${spec.size}` : '';
      slug = [base, sizePart, catPart].filter(Boolean).join('-');
    }
    if (used.has(slug)) {
      slug = spec.uuid ? `${slug}-${spec.uuid.slice(0, 6).toLowerCase()}` : `${slug}-2`;
    }
    let counter = 2;
    while (used.has(slug)) {
      slug = `${base}-${counter++}`;
    }
    used.add(slug);
    slugByKey.set(key, slug);
    bySlug.set(slug, spec);
    if (spec.uuid) {
      const uuidLower = spec.uuid.toLowerCase();
      if (!bySlug.has(uuidLower)) bySlug.set(uuidLower, spec);
    }
  }

  return { slugByKey, bySlug };
}

const MINING_MATERIAL_ALIASES: Record<string, string> = {
  quantanium: 'quantainium',
  'pressurized-ice': 'ice',
  aluminium: 'aluminum',
};

/**
 * Resolves a crafting blueprint material name (e.g. "Quantanium", "Pressurized Ice",
 * "Saldynium (Ore)", "Torite") to its corresponding Mining Guide slug if mineable.
 */
export function resolveMiningMaterialSlug(
  materialName: string,
  validMiningSlugs?: Set<string>,
): string | null {
  if (!materialName) return null;
  const cleaned = materialName
    .replace(/\s*\((Ore|Raw|R)\)\s*$/i, '')
    .replace(/^Raw\s+/i, '')
    .trim();
  const rawSlug = toUrlSlug(cleaned, '');
  if (!rawSlug) return null;
  const candidate = MINING_MATERIAL_ALIASES[rawSlug] || rawSlug;
  if (validMiningSlugs && validMiningSlugs.size > 0) {
    return validMiningSlugs.has(candidate) ? candidate : null;
  }
  return candidate;
}
