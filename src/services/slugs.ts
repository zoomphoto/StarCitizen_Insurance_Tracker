import type { TrackedShip } from '../types';
import { stripManufacturerPrefix } from './wikiApi';

export function toShipBaseSlug(shipName: string): string {
  const withoutMfr = stripManufacturerPrefix(shipName || '');
  const base = (withoutMfr || shipName || 'ship')
    .toLowerCase()
    .replace(/[“”"'’`]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'ship';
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
