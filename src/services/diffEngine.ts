import type {
  ComponentCategory,
  ComponentDiff,
  LoadoutItem,
  ReplacedStockInfo,
  ShipDiffSummary,
  ShipStockProfile,
  StockComponent,
} from '../types';

const SYSTEM_CATEGORIES: Set<ComponentCategory> = new Set(['Docking Collar', 'Vehicle', 'Misc']);

const NOISE_SUFFIXES = [
  'repeater',
  'gatling',
  'cannon',
  'mount',
  'driver',
  'laser',
  'mining laser',
  'ballistic',
  'energy',
  'module',
];

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[“”"'’`]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripWeaponSuffixes(name: string): string {
  let result = normalizeName(name);
  for (const suffix of NOISE_SUFFIXES) {
    const re = new RegExp(`\\b${suffix}\\b`, 'g');
    result = result.replace(re, ' ');
  }
  return result.replace(/\s+/g, ' ').trim();
}

/**
 * Checks whether an installed item name from Star Citizen's Loadout Estimate
 * matches a stock component name from the Star Citizen Wiki API.
 * Handles SC UI truncation like:
 *  - "VariPuck S1 Gimbal" <-> "VariPuck S1 Gimbal Mount"
 *  - "SW16BR3" <-> "SW16BR3 “Shredder” Repeater"
 *  - "CF-337 Panther" <-> "CF-337 Panther Repeater"
 *  - "Scorpion GT-215" <-> "Scorpion GT-215 Gatling"
 *  - "Drake Command" <-> "Command Module"
 */
export function namesMatch(installedName: string, stockName: string): boolean {
  const a = normalizeName(installedName);
  const b = normalizeName(stockName);
  if (!a || !b) return false;
  if (a === b) return true;

  // One is a clear prefix of the other (SC Loadout UI truncates long names!)
  if (a.length >= 5 && b.startsWith(a)) return true;
  if (b.length >= 5 && a.startsWith(b)) return true;

  // Special case: Drake Command <-> Command Module
  if (a.includes('command') && b.includes('command')) return true;

  // Compare after stripping generic weapon/mount suffixes
  const sa = stripWeaponSuffixes(installedName);
  const sb = stripWeaponSuffixes(stockName);
  if (sa.length >= 3 && sb.length >= 3) {
    if (sa === sb) return true;
    if (sa.length >= 4 && sb.startsWith(sa)) return true;
    if (sb.length >= 4 && sa.startsWith(sb)) return true;
  }

  // First code token match for model numbers like SW16BR3, CF-337, M3A, M5A, AD5B
  const aTokens = a.split(' ');
  const bTokens = b.split(' ');
  const hasModelCode = (tok: string) => /\d/.test(tok) && tok.length >= 3;
  if (hasModelCode(aTokens[0]) && aTokens[0] === bTokens[0]) {
    // Ensure remaining tokens don't conflict (e.g. M5A vs M5A Cannon -> ok; Focus I vs Focus III -> not ok)
    const aRest = aTokens.slice(1).join(' ');
    const bRest = bTokens.slice(1).join(' ');
    if (!aRest || !bRest || bRest.startsWith(aRest) || aRest.startsWith(bRest)) {
      return true;
    }
  }

  return false;
}

export function isSystemItem(item: LoadoutItem): boolean {
  if (item.name.includes('PLACEHOLDER')) return true;
  if (SYSTEM_CATEGORIES.has(item.category)) return true;
  return false;
}

function inferSizeHint(name: string): number | null {
  const n = name.toUpperCase();
  const sMatch = n.match(/\bS([1-9])\b/);
  if (sMatch) return parseInt(sMatch[1], 10);
  if (/\bV\b/.test(n)) return 5;
  if (/\bIV\b/.test(n)) return 4;
  if (/\bIII\b/.test(n)) return 3;
  if (/\bII\b/.test(n)) return 2;
  if (/\bI\b/.test(n)) return 1;
  return null;
}

/**
 * Compares a user's insured loadout items against the ship's stock profile from Star Citizen Wiki API.
 */
export function compareLoadoutToStock(
  items: LoadoutItem[],
  stockProfile: ShipStockProfile | null | undefined,
): ShipDiffSummary {
  const liveries = items.filter((item) => item.category === 'Livery');

  if (!stockProfile || stockProfile.stockComponents.length === 0) {
    const diffs: ComponentDiff[] = items.map((item) => ({
      item,
      status: isSystemItem(item) ? 'system' : 'added',
      stockQty: 0,
      upgradedQty: isSystemItem(item) ? 0 : item.quantity,
    }));
    const systemCount = diffs.filter((d) => d.status === 'system').length;
    const addedCount = diffs.filter((d) => d.status === 'added').length;
    return {
      diffs,
      missingStock: [],
      liveries,
      stockCount: 0,
      upgradedCount: 0,
      addedCount,
      systemCount,
      hasUpgrades: liveries.length > 0,
      hasStockProfile: false,
    };
  }

  // Create mutable remaining-stock pool grouped cleanly
  const stockPool = stockProfile.stockComponents.map((sc) => ({
    ...sc,
    remaining: sc.quantity,
  }));

  const diffs: ComponentDiff[] = [];

  // Pass 1: Match exact/truncated stock names within the same category
  for (const item of items) {
    if (isSystemItem(item)) {
      // Still consume matching stock so it doesn't show up in missingStock
      let toConsume = item.quantity;
      let matchedSource: string | undefined;
      for (const sp of stockPool) {
        if (sp.category === item.category && sp.remaining > 0 && namesMatch(item.name, sp.name)) {
          const take = Math.min(sp.remaining, toConsume);
          sp.remaining -= take;
          toConsume -= take;
          matchedSource = matchedSource || sp.sourceShip;
        }
      }
      diffs.push({
        item,
        status: 'system',
        stockQty: item.quantity,
        upgradedQty: 0,
        sourceShip: matchedSource,
      });
      continue;
    }

    let matchedQty = 0;
    let matchedName: string | undefined;
    let matchedSource: string | undefined;

    for (const sp of stockPool) {
      if (sp.category === item.category && sp.remaining > 0 && namesMatch(item.name, sp.name)) {
        const take = Math.min(sp.remaining, item.quantity - matchedQty);
        if (take > 0) {
          sp.remaining -= take;
          matchedQty += take;
          matchedName = matchedName || sp.name;
          matchedSource = matchedSource || sp.sourceShip;
        }
      }
    }

    if (matchedQty >= item.quantity) {
      diffs.push({
        item,
        status: 'stock',
        stockQty: item.quantity,
        upgradedQty: 0,
        matchedStockName: matchedName,
        sourceShip: matchedSource,
      });
    } else if (matchedQty > 0) {
      diffs.push({
        item,
        status: 'partial',
        stockQty: matchedQty,
        upgradedQty: item.quantity - matchedQty,
        matchedStockName: matchedName,
        sourceShip: matchedSource,
      });
    } else {
      // Unmatched so far: will check in Pass 2 whether it replaced a stock component in the same category or was newly added
      diffs.push({
        item,
        status: 'upgraded',
        stockQty: 0,
        upgradedQty: item.quantity,
      });
    }
  }

  // Pass 2: Attribute replaced stock items to upgraded/partial rows in the same category
  for (const diff of diffs) {
    if (diff.status !== 'upgraded' && diff.status !== 'partial') continue;

    const sameCategoryMissing = stockPool.filter(
      (sp) => sp.category === diff.item.category && sp.remaining > 0 && !sp.name.includes('PLACEHOLDER'),
    );

    if (sameCategoryMissing.length > 0) {
      const replacedNames: string[] = [];
      const replacedItems: ReplacedStockInfo[] = [];
      let qtyToAccount = diff.upgradedQty;
      const sizeHint = inferSizeHint(diff.item.name);

      // Prefer same component size first (e.g. Deadbolt V -> S5 AD5B, Sledge III -> S3 SW16BR3),
      // then exact quantity match.
      sameCategoryMissing.sort((a, b) => {
        const aSizeMatch = sizeHint && a.size === sizeHint ? 0 : 1;
        const bSizeMatch = sizeHint && b.size === sizeHint ? 0 : 1;
        if (aSizeMatch !== bSizeMatch) return aSizeMatch - bSizeMatch;
        const aExact = a.remaining === qtyToAccount ? 0 : 1;
        const bExact = b.remaining === qtyToAccount ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
        return b.remaining - a.remaining;
      });

      for (const sp of sameCategoryMissing) {
        if (qtyToAccount <= 0) break;
        const take = Math.min(sp.remaining, qtyToAccount);
        sp.remaining -= take;
        qtyToAccount -= take;
        replacedNames.push(sp.name);
        replacedItems.push({
          name: sp.name,
          size: sp.size,
          grade: sp.grade,
          itemClass: sp.itemClass,
        });
      }

      diff.replacedStockNames = replacedNames;
      diff.replacedStock = replacedItems;
    } else if (diff.status === 'upgraded') {
      // No stock item exists in this category (e.g. Mining Modules, Liveries)
      const hadAnyStockInCategory = stockProfile.stockComponents.some(
        (sc) => sc.category === diff.item.category,
      );
      if (!hadAnyStockInCategory) {
        diff.status = 'added';
      }
    }
  }

  const missingStock: StockComponent[] = stockPool
    .filter(
      (sp) =>
        sp.remaining > 0 &&
        !SYSTEM_CATEGORIES.has(sp.category) &&
        !sp.name.includes('PLACEHOLDER') &&
        // Don't nag about gimbal mounts or missile racks that SC Loadout Estimate sometimes omits
        sp.category !== 'Turret' &&
        sp.category !== 'Missile Rack' &&
        sp.category !== 'Missile',
    )
    .map((sp) => ({
      name: sp.name,
      quantity: sp.remaining,
      category: sp.category,
      rawType: sp.rawType,
      size: sp.size,
      grade: sp.grade,
      itemClass: sp.itemClass,
      sourceShip: sp.sourceShip,
    }));

  const stockCount = diffs.filter((d) => d.status === 'stock').length;
  const upgradedCount = diffs.filter((d) => d.status === 'upgraded' || d.status === 'partial').length;
  const addedCount = diffs.filter((d) => d.status === 'added').length;
  const systemCount = diffs.filter((d) => d.status === 'system').length;

  return {
    diffs,
    missingStock,
    liveries,
    stockCount,
    upgradedCount,
    addedCount,
    systemCount,
    hasUpgrades: upgradedCount > 0 || addedCount > 0,
    hasStockProfile: true,
  };
}
