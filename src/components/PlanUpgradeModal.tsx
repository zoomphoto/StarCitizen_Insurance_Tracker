import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Check,
  Coins,
  Filter,
  Loader2,
  Lock,
  MapPin,
  RotateCcw,
  Search,
  ShoppingCart,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatComponentType, resolveComponentInfo } from '../services/componentCatalog';
import { namesMatch } from '../services/diffEngine';
import { fetchCatalogItemByName, fetchUpgradeCatalog } from '../services/wikiApi';
import type {
  CatalogItem,
  CatalogItemStats,
  ComponentCatalogByCategory,
  ComponentCategory,
  LoadoutItem,
  ShipStockProfile,
  ShopLocation,
  ShoppingListItem,
  TrackedShip,
} from '../types';

interface PlanUpgradeModalProps {
  ship: TrackedShip;
  currentItem: LoadoutItem;
  stockProfile?: ShipStockProfile;
  componentCatalog?: ComponentCatalogByCategory;
  onAddPlan: (plan: ShoppingListItem) => void;
  onClose: () => void;
}

type StatDirection = 'higher' | 'lower' | 'neutral';

interface StatColumnDef {
  key: keyof CatalogItemStats;
  label: string;
  unit?: string;
  kind: 'number' | 'text';
  direction: StatDirection;
  deltaMode?: 'percent' | 'diff';
  decimals?: number;
  format: (item: CatalogItem) => string;
  formatDiff?: (diff: number) => string;
}

function fmtNum(val: number | undefined, decimals = 0): string {
  if (val == null || !Number.isFinite(val)) return '—';
  return val.toLocaleString(undefined, { maximumFractionDigits: decimals });
}

function fmtSec(val: number | undefined, decimals = 1): string {
  if (val == null || !Number.isFinite(val)) return '—';
  return `${fmtNum(val, decimals)}s`;
}

function fmtSignedDiff(diff: number, decimals = 1, suffix = ''): string {
  const sign = diff > 0 ? '+' : '';
  return `${sign}${fmtNum(diff, decimals)}${suffix}`;
}

function getCategoryStatColumns(category: ComponentCategory): StatColumnDef[] {
  switch (category) {
    case 'Quantum Drive':
      return [
        {
          key: 'qtSpeedMm',
          label: 'QT Speed',
          unit: 'Mm/s',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          decimals: 1,
          format: (it) => fmtNum(it.stats.qtSpeedMm, 1),
        },
        {
          key: 'qtTravelTime10Gm',
          label: '10 Gm',
          unit: 'sec',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'diff',
          decimals: 0,
          format: (it) =>
            it.stats.qtTravelTime10GmFormatted ||
            (it.stats.qtTravelTime10Gm != null ? `${fmtNum(it.stats.qtTravelTime10Gm)}s` : '—'),
          formatDiff: (d) => fmtSignedDiff(d, 0, 's'),
        },
        {
          key: 'qtSpoolTime',
          label: 'Spool',
          unit: 'sec',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'diff',
          decimals: 1,
          format: (it) => fmtSec(it.stats.qtSpoolTime, 1),
          formatDiff: (d) => fmtSignedDiff(d, 1, 's'),
        },
        {
          key: 'qtCooldownTime',
          label: 'Cooldown',
          unit: 'sec',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'diff',
          decimals: 1,
          format: (it) => fmtSec(it.stats.qtCooldownTime, 1),
          formatDiff: (d) => fmtSignedDiff(d, 1, 's'),
        },
        {
          key: 'qtFuelEfficiency',
          label: 'Efficiency',
          unit: 'Gm/SCU',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.qtFuelEfficiency, 0),
        },
        {
          key: 'powerDraw',
          label: 'Power',
          unit: 'seg',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'diff',
          decimals: 0,
          format: (it) => (it.stats.powerDraw != null ? `${fmtNum(it.stats.powerDraw, 1)}` : '—'),
          formatDiff: (d) => fmtSignedDiff(d, 1),
        },
        {
          key: 'emMax',
          label: 'EM Sig',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.emMax, 0),
        },
        {
          key: 'health',
          label: 'HP',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.health, 0),
        },
      ];

    case 'Shield Generator':
      return [
        {
          key: 'shieldHealth',
          label: 'Shield HP',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.shieldHealth, 0),
        },
        {
          key: 'shieldRegen',
          label: 'Regen',
          unit: 'HP/s',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.shieldRegen, 0),
        },
        {
          key: 'shieldDamageDelay',
          label: 'Dmg Delay',
          unit: 'sec',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'diff',
          decimals: 1,
          format: (it) => fmtSec(it.stats.shieldDamageDelay, 1),
          formatDiff: (d) => fmtSignedDiff(d, 1, 's'),
        },
        {
          key: 'shieldDownedDelay',
          label: 'Down Delay',
          unit: 'sec',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'diff',
          decimals: 1,
          format: (it) => fmtSec(it.stats.shieldDownedDelay, 1),
          formatDiff: (d) => fmtSignedDiff(d, 1, 's'),
        },
        {
          key: 'powerDraw',
          label: 'Power',
          unit: 'seg',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'diff',
          format: (it) => fmtNum(it.stats.powerDraw, 1),
          formatDiff: (d) => fmtSignedDiff(d, 1),
        },
        {
          key: 'emMax',
          label: 'EM Sig',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.emMax, 0),
        },
        {
          key: 'health',
          label: 'HP',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.health, 0),
        },
      ];

    case 'Cooler':
      return [
        {
          key: 'coolantGen',
          label: 'Coolant',
          unit: 'seg/s',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.coolantGen, 0),
        },
        {
          key: 'powerDraw',
          label: 'Power',
          unit: 'seg',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'diff',
          format: (it) => fmtNum(it.stats.powerDraw, 1),
          formatDiff: (d) => fmtSignedDiff(d, 1),
        },
        {
          key: 'irSignature',
          label: 'IR Sig',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.irSignature, 0),
        },
        {
          key: 'emMax',
          label: 'EM Sig',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.emMax, 0),
        },
        {
          key: 'health',
          label: 'HP',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.health, 0),
        },
      ];

    case 'Power Plant':
      return [
        {
          key: 'powerGen',
          label: 'Power Out',
          unit: 'seg/s',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'diff',
          format: (it) => fmtNum(it.stats.powerGen, 0),
          formatDiff: (d) => fmtSignedDiff(d, 0),
        },
        {
          key: 'emMax',
          label: 'EM Sig',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.emMax, 0),
        },
        {
          key: 'irSignature',
          label: 'IR Sig',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.irSignature, 0),
        },
        {
          key: 'health',
          label: 'HP',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.health, 0),
        },
      ];

    case 'Weapon':
      return [
        {
          key: 'weaponType',
          label: 'Type',
          kind: 'text',
          direction: 'neutral',
          format: (it) => it.stats.weaponType || '—',
        },
        {
          key: 'burstDps',
          label: 'Burst DPS',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          decimals: 1,
          format: (it) => fmtNum(it.stats.burstDps, 1),
        },
        {
          key: 'sustainedDps',
          label: 'Sustained',
          unit: 'DPS',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          decimals: 1,
          format: (it) => fmtNum(it.stats.sustainedDps, 1),
        },
        {
          key: 'alphaDamage',
          label: 'Alpha',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          decimals: 1,
          format: (it) => fmtNum(it.stats.alphaDamage, 1),
        },
        {
          key: 'rpm',
          label: 'RPM',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.rpm, 0),
        },
        {
          key: 'ammoSpeed',
          label: 'Velocity',
          unit: 'm/s',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.ammoSpeed, 0),
        },
        {
          key: 'weaponRange',
          label: 'Range',
          unit: 'm',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.weaponRange, 0),
        },
      ];

    case 'Radar':
      return [
        {
          key: 'radarCooldown',
          label: 'Cooldown',
          unit: 'sec',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'diff',
          decimals: 1,
          format: (it) => fmtSec(it.stats.radarCooldown, 1),
          formatDiff: (d) => fmtSignedDiff(d, 1, 's'),
        },
        {
          key: 'radarSensIr',
          label: 'IR Sens',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'diff',
          decimals: 2,
          format: (it) => fmtNum(it.stats.radarSensIr, 2),
          formatDiff: (d) => fmtSignedDiff(d, 2),
        },
        {
          key: 'radarSensEm',
          label: 'EM Sens',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'diff',
          decimals: 2,
          format: (it) => fmtNum(it.stats.radarSensEm, 2),
          formatDiff: (d) => fmtSignedDiff(d, 2),
        },
        {
          key: 'radarSensCs',
          label: 'CS Sens',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'diff',
          decimals: 2,
          format: (it) => fmtNum(it.stats.radarSensCs, 2),
          formatDiff: (d) => fmtSignedDiff(d, 2),
        },
        {
          key: 'powerDraw',
          label: 'Power',
          unit: 'seg',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'diff',
          format: (it) => fmtNum(it.stats.powerDraw, 1),
          formatDiff: (d) => fmtSignedDiff(d, 1),
        },
        {
          key: 'emMax',
          label: 'EM Sig',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.emMax, 0),
        },
      ];

    case 'Jump Module':
      return [
        {
          key: 'jumpAlignRate',
          label: 'Align Rate',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          decimals: 2,
          format: (it) => fmtNum(it.stats.jumpAlignRate, 2),
        },
        {
          key: 'jumpTuneRate',
          label: 'Tune Rate',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          decimals: 2,
          format: (it) => fmtNum(it.stats.jumpTuneRate, 2),
        },
        {
          key: 'jumpFuelEff',
          label: 'Fuel Eff.',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          decimals: 1,
          format: (it) => fmtNum(it.stats.jumpFuelEff, 1),
        },
        {
          key: 'health',
          label: 'HP',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.health, 0),
        },
      ];

    case 'Mining Laser':
      return [
        {
          key: 'miningPowerMax',
          label: 'Max Power',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.miningPowerMax, 0),
        },
        {
          key: 'miningExtractPower',
          label: 'Extract',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.miningExtractPower, 0),
        },
        {
          key: 'miningMaxRange',
          label: 'Max Range',
          unit: 'm',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'diff',
          format: (it) => fmtNum(it.stats.miningMaxRange, 0),
          formatDiff: (d) => fmtSignedDiff(d, 0, 'm'),
        },
        {
          key: 'miningModuleSlots',
          label: 'Slots',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'diff',
          format: (it) => fmtNum(it.stats.miningModuleSlots, 0),
          formatDiff: (d) => fmtSignedDiff(d, 0),
        },
        {
          key: 'miningResistance',
          label: 'Resist %',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'diff',
          format: (it) =>
            it.stats.miningResistance != null
              ? `${it.stats.miningResistance > 0 ? '+' : ''}${fmtNum(it.stats.miningResistance, 0)}%`
              : '—',
          formatDiff: (d) => fmtSignedDiff(d, 0, '%'),
        },
        {
          key: 'miningInstability',
          label: 'Instab %',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'diff',
          format: (it) =>
            it.stats.miningInstability != null
              ? `${it.stats.miningInstability > 0 ? '+' : ''}${fmtNum(it.stats.miningInstability, 0)}%`
              : '—',
          formatDiff: (d) => fmtSignedDiff(d, 0, '%'),
        },
      ];

    case 'Mining Module':
      return [
        {
          key: 'miningModType',
          label: 'Mode',
          kind: 'text',
          direction: 'neutral',
          format: (it) => it.stats.miningModType || '—',
        },
        {
          key: 'miningModCharges',
          label: 'Charges',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'diff',
          format: (it) => fmtNum(it.stats.miningModCharges, 0),
          formatDiff: (d) => fmtSignedDiff(d, 0),
        },
        {
          key: 'miningModDuration',
          label: 'Duration',
          unit: 'sec',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'diff',
          format: (it) => fmtSec(it.stats.miningModDuration, 0),
          formatDiff: (d) => fmtSignedDiff(d, 0, 's'),
        },
        {
          key: 'miningModPower',
          label: 'Power Mod',
          unit: '%',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'diff',
          format: (it) =>
            it.stats.miningModPower != null
              ? `${it.stats.miningModPower > 0 ? '+' : ''}${fmtNum(it.stats.miningModPower, 0)}%`
              : '—',
          formatDiff: (d) => fmtSignedDiff(d, 0, '%'),
        },
      ];

    case 'Missile':
      return [
        {
          key: 'missileSignalType',
          label: 'Tracking',
          kind: 'text',
          direction: 'neutral',
          format: (it) => it.stats.missileSignalType || '—',
        },
        {
          key: 'missileDamage',
          label: 'Damage',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.missileDamage, 0),
        },
        {
          key: 'missileSpeed',
          label: 'Speed',
          unit: 'm/s',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.missileSpeed, 0),
        },
        {
          key: 'missileLockTime',
          label: 'Lock Time',
          unit: 'sec',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'diff',
          decimals: 1,
          format: (it) => fmtSec(it.stats.missileLockTime, 1),
          formatDiff: (d) => fmtSignedDiff(d, 1, 's'),
        },
        {
          key: 'missileRange',
          label: 'Range',
          unit: 'm',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.missileRange, 0),
        },
      ];

    case 'Missile Rack':
      return [
        {
          key: 'rackMissileCount',
          label: 'Missiles',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'diff',
          format: (it) => fmtNum(it.stats.rackMissileCount, 0),
          formatDiff: (d) => fmtSignedDiff(d, 0),
        },
        {
          key: 'rackMissileSize',
          label: 'Missile Size',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'diff',
          format: (it) =>
            it.stats.rackMissileSize != null ? `S${it.stats.rackMissileSize}` : '—',
          formatDiff: (d) => fmtSignedDiff(d, 0),
        },
        {
          key: 'health',
          label: 'HP',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.health, 0),
        },
      ];

    case 'Turret':
      return [
        {
          key: 'turretMounts',
          label: 'Mounts',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'diff',
          format: (it) => fmtNum(it.stats.turretMounts, 0),
          formatDiff: (d) => fmtSignedDiff(d, 0),
        },
        {
          key: 'turretMaxSize',
          label: 'Max Size',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'diff',
          format: (it) => (it.stats.turretMaxSize != null ? `S${it.stats.turretMaxSize}` : '—'),
          formatDiff: (d) => fmtSignedDiff(d, 0),
        },
        {
          key: 'health',
          label: 'HP',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.health, 0),
        },
      ];

    default:
      return [
        {
          key: 'health',
          label: 'HP',
          kind: 'number',
          direction: 'higher',
          deltaMode: 'percent',
          format: (it) => fmtNum(it.stats.health, 0),
        },
        {
          key: 'mass',
          label: 'Mass',
          unit: 'kg',
          kind: 'number',
          direction: 'lower',
          deltaMode: 'percent',
          format: (it) => (it.stats.mass != null ? `${fmtNum(it.stats.mass, 0)} kg` : '—'),
        },
      ];
  }
}

function getClassBadgeClasses(itemClass?: string): string {
  switch ((itemClass || '').toLowerCase()) {
    case 'military':
      return 'border-rose-200/80 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300';
    case 'stealth':
      return 'border-purple-200/80 bg-purple-50 text-purple-700 dark:border-purple-500/30 dark:bg-purple-500/15 dark:text-purple-300';
    case 'industrial':
      return 'border-orange-200/80 bg-orange-50 text-orange-800 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300';
    case 'competition':
      return 'border-cyan-200/80 bg-cyan-50 text-cyan-800 dark:border-cyan-500/30 dark:bg-cyan-500/15 dark:text-cyan-300';
    default:
      return 'border-indigo-200/80 bg-indigo-50 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300';
  }
}

function formatShopDisplay(shop: ShopLocation): string {
  const name = shop.terminalName.trim();
  const sys = shop.starSystem?.trim();
  if (!sys) return name;
  if (name.toLowerCase().includes(sys.toLowerCase())) return name;
  return `${name} (${sys})`;
}

function inferSlotSize(
  item: LoadoutItem,
  stockProfile?: ShipStockProfile,
): number | undefined {
  const nameSize = item.name.match(/\bS([1-9])\b/i);
  if (nameSize) return parseInt(nameSize[1], 10);

  if (!stockProfile) return undefined;

  const exactStock = stockProfile.stockComponents.find(
    (sc) => sc.category === item.category && sc.size != null && namesMatch(item.name, sc.name),
  );
  if (exactStock?.size != null) return exactStock.size;

  const catSizes = Array.from(
    new Set(
      stockProfile.stockComponents
        .filter((sc) => sc.category === item.category && sc.size != null)
        .map((sc) => sc.size!),
    ),
  );
  if (catSizes.length === 1) return catSizes[0];

  return undefined;
}

interface StatDelta {
  label: string;
  tone: 'better' | 'worse' | 'same';
}

function computeStatDelta(
  col: StatColumnDef,
  candidateVal: number | undefined,
  baselineVal: number | undefined,
): StatDelta | null {
  if (col.kind !== 'number' || col.direction === 'neutral') return null;
  if (candidateVal == null || baselineVal == null) return null;

  const diff = candidateVal - baselineVal;
  if (Math.abs(diff) < 1e-6) {
    return { label: '=', tone: 'same' };
  }

  const isBetter = col.direction === 'higher' ? diff > 0 : diff < 0;
  const tone = isBetter ? 'better' : 'worse';

  if (col.deltaMode === 'diff' || baselineVal === 0) {
    const label = col.formatDiff
      ? col.formatDiff(diff)
      : fmtSignedDiff(diff, col.decimals ?? 1);
    return { label, tone };
  }

  const pct = (diff / Math.abs(baselineVal)) * 100;
  const rounded = Math.round(pct);
  if (rounded === 0) {
    const label = col.formatDiff
      ? col.formatDiff(diff)
      : fmtSignedDiff(diff, col.decimals ?? 1);
    return { label, tone };
  }
  return {
    label: `${rounded > 0 ? '+' : ''}${rounded}%`,
    tone,
  };
}

type SortKey = 'name' | 'classGrade' | 'price' | 'shop' | `stat:${keyof CatalogItemStats}`;
type SortDir = 'asc' | 'desc';
type AvailabilityFilter = 'all' | 'buyable' | 'loot';

const GRADE_RANK: Record<string, number> = { A: 4, B: 3, C: 2, D: 1 };

export function PlanUpgradeModal({
  ship,
  currentItem,
  stockProfile,
  componentCatalog,
  onAddPlan,
  onClose,
}: PlanUpgradeModalProps) {
  const currentResolved = useMemo(
    () =>
      resolveComponentInfo(
        currentItem.name,
        currentItem.category,
        componentCatalog || {},
        stockProfile?.stockComponents,
      ),
    [currentItem, componentCatalog, stockProfile],
  );

  const inferredSize = useMemo(
    () => currentResolved.size ?? inferSlotSize(currentItem, stockProfile),
    [currentResolved.size, currentItem, stockProfile],
  );

  const [filterBySize, setFilterBySize] = useState<boolean>(inferredSize != null);
  const [search, setSearch] = useState('');
  const [showColumnFilters, setShowColumnFilters] = useState(true);

  // Column filters
  const [classFilter, setClassFilter] = useState<string>('all');
  const [gradeFilter, setGradeFilter] = useState<string>('all');
  const [availabilityFilter, setAvailabilityFilter] = useState<AvailabilityFilter>('all');
  const [systemFilter, setSystemFilter] = useState<string>('all');
  const [maxPriceFilter, setMaxPriceFilter] = useState<string>('');
  const [statFilters, setStatFilters] = useState<Record<string, string>>({});

  // Sorting
  const [sortKey, setSortKey] = useState<SortKey>('classGrade');
  const [sortDir, setSortDir] = useState<SortDir>('desc');

  // Loaded catalog + fallback equipped item lookup
  const [catalogState, setCatalogState] = useState<{
    key: string;
    items: CatalogItem[];
    error: string | null;
  }>({ key: '', items: [], error: null });
  const [fetchedEquippedItem, setFetchedEquippedItem] = useState<CatalogItem | null>(null);

  const [selectedItem, setSelectedItem] = useState<CatalogItem | null>(null);
  const [selectedShopIdx, setSelectedShopIdx] = useState(0);
  const [quantity, setQuantity] = useState(currentItem.quantity || 1);

  // Manual entry fallback
  const [manualMode, setManualMode] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualPrice, setManualPrice] = useState('');
  const [manualShop, setManualShop] = useState('');

  const requestKey = `${currentItem.category}::${filterBySize ? inferredSize ?? 'all' : 'all'}`;
  const loading = catalogState.key !== requestKey;
  const catalog = catalogState.items;
  const error = catalogState.error;

  useEffect(() => {
    let cancelled = false;
    fetchUpgradeCatalog(currentItem.category, {
      size: filterBySize ? inferredSize : undefined,
    })
      .then((items) => {
        if (!cancelled) setCatalogState({ key: requestKey, items, error: null });
      })
      .catch((err) => {
        if (!cancelled) {
          setCatalogState({
            key: requestKey,
            items: [],
            error: err instanceof Error ? err.message : 'Could not load Wiki catalog.',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [currentItem.category, filterBySize, inferredSize, requestKey]);

  // Find the currently equipped item inside the loaded catalog (using full OCR-aware resolution)
  const equippedInCatalog = useMemo(() => {
    if (catalog.length === 0) return undefined;

    // 1. Direct normalized name match
    const exactNormalized = catalog.find(
      (it) => it.name.toLowerCase() === currentResolved.normalizedName.toLowerCase(),
    );
    if (exactNormalized) return exactNormalized;

    // 2. Resolve against the freshly loaded upgrade catalog (catches OCR typos like "SCA \"Akura" -> "5CA 'Akura'")
    const liveCategoryCatalog: ComponentCatalogByCategory = {
      [currentItem.category]: catalog.map((it) => ({
        uuid: it.uuid,
        name: it.name,
        category: it.category,
        size: it.size,
        grade: it.grade,
        itemClass: it.itemClass,
        manufacturer: it.manufacturer,
      })),
    };
    const liveResolved = resolveComponentInfo(
      currentItem.name,
      currentItem.category,
      liveCategoryCatalog,
      stockProfile?.stockComponents,
    );
    const byLiveResolved = catalog.find(
      (it) => it.name.toLowerCase() === liveResolved.normalizedName.toLowerCase(),
    );
    if (byLiveResolved) return byLiveResolved;

    // 3. Fallback prefix/model-code match
    return catalog.find(
      (it) =>
        namesMatch(currentItem.name, it.name) ||
        namesMatch(currentResolved.normalizedName, it.name),
    );
  }, [catalog, currentItem.name, currentItem.category, currentResolved.normalizedName, stockProfile]);

  // If the equipped item wasn't in the loaded list (e.g. different size), fetch its full stats once
  useEffect(() => {
    if (loading || equippedInCatalog) return;
    let cancelled = false;
    fetchCatalogItemByName(currentItem.category, currentResolved.normalizedName)
      .then((found) => {
        if (!cancelled && found) setFetchedEquippedItem(found);
      })
      .catch(() => {
        // Non-fatal fallback
      });
    return () => {
      cancelled = true;
    };
  }, [loading, equippedInCatalog, currentItem.category, currentResolved.normalizedName]);

  // Baseline locked row item (always available, even before/without Wiki match)
  const equippedBaseline: CatalogItem = useMemo(() => {
    if (equippedInCatalog) return equippedInCatalog;
    if (fetchedEquippedItem) return fetchedEquippedItem;
    return {
      uuid: `current-${currentItem.id}`,
      name: currentResolved.normalizedName,
      category: currentItem.category,
      rawType: currentItem.rawType || currentItem.category,
      size: inferredSize,
      grade: currentResolved.grade,
      itemClass: currentResolved.itemClass,
      shops: [],
      stats: {},
    };
  }, [equippedInCatalog, fetchedEquippedItem, currentItem, currentResolved, inferredSize]);

  // Active stat columns for this category (hide columns where NO item has data)
  const statColumns = useMemo(() => {
    const defs = getCategoryStatColumns(currentItem.category);
    const pool = [...catalog, equippedBaseline];
    return defs.filter((col) =>
      pool.some((it) => {
        const v = it.stats[col.key];
        return v != null && v !== '';
      }),
    );
  }, [currentItem.category, catalog, equippedBaseline]);

  // Whether Class / Grade column has values to display
  const showClassGradeCol = useMemo(() => {
    const pool = [...catalog, equippedBaseline];
    return pool.some((it) => Boolean(it.itemClass || it.grade));
  }, [catalog, equippedBaseline]);

  // Distinct dropdown filter options derived from loaded items
  const availableClasses = useMemo(() => {
    const set = new Set<string>();
    for (const it of catalog) {
      if (it.itemClass) set.add(it.itemClass);
    }
    return Array.from(set).sort();
  }, [catalog]);

  const availableGrades = useMemo(() => {
    const set = new Set<string>();
    for (const it of catalog) {
      if (it.grade) set.add(it.grade);
    }
    return Array.from(set).sort();
  }, [catalog]);

  const availableSystems = useMemo(() => {
    const set = new Set<string>();
    for (const it of catalog) {
      for (const s of it.shops) {
        if (s.starSystem) set.add(s.starSystem);
      }
    }
    return Array.from(set).sort();
  }, [catalog]);

  const textStatOptions = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const col of statColumns) {
      if (col.kind !== 'text') continue;
      const set = new Set<string>();
      for (const it of catalog) {
        const val = it.stats[col.key];
        if (typeof val === 'string' && val.trim()) set.add(val.trim());
      }
      map[col.key] = Array.from(set).sort();
    }
    return map;
  }, [statColumns, catalog]);

  // Candidate rows (exclude equipped item so it stays uniquely locked at top)
  const candidateItems = useMemo(() => {
    return catalog.filter((it) => {
      if (equippedInCatalog && it.uuid === equippedInCatalog.uuid) return false;
      if (
        !equippedInCatalog &&
        (namesMatch(currentItem.name, it.name) ||
          namesMatch(currentResolved.normalizedName, it.name))
      ) {
        return false;
      }
      return true;
    });
  }, [catalog, equippedInCatalog, currentItem.name, currentResolved.normalizedName]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (search.trim()) count++;
    if (classFilter !== 'all') count++;
    if (gradeFilter !== 'all') count++;
    if (availabilityFilter !== 'all') count++;
    if (systemFilter !== 'all') count++;
    if (maxPriceFilter.trim()) count++;
    for (const v of Object.values(statFilters)) {
      if (v && v !== 'all') count++;
    }
    return count;
  }, [
    search,
    classFilter,
    gradeFilter,
    availabilityFilter,
    systemFilter,
    maxPriceFilter,
    statFilters,
  ]);

  const clearAllFilters = () => {
    setSearch('');
    setClassFilter('all');
    setGradeFilter('all');
    setAvailabilityFilter('all');
    setSystemFilter('all');
    setMaxPriceFilter('');
    setStatFilters({});
  };

  // Apply column & search filters, then sort
  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const maxPriceNum = maxPriceFilter.trim()
      ? parseFloat(maxPriceFilter.replace(/[^\d.]/g, ''))
      : NaN;

    const filtered = candidateItems.filter((it) => {
      if (q) {
        const matchesQuery =
          it.name.toLowerCase().includes(q) ||
          (it.manufacturer || '').toLowerCase().includes(q) ||
          (it.itemClass || '').toLowerCase().includes(q) ||
          (it.grade || '').toLowerCase().includes(q) ||
          (it.stats.weaponType || '').toLowerCase().includes(q) ||
          it.shops.some(
            (s) =>
              s.terminalName.toLowerCase().includes(q) ||
              (s.starSystem || '').toLowerCase().includes(q),
          );
        if (!matchesQuery) return false;
      }

      if (classFilter !== 'all' && (it.itemClass || '') !== classFilter) return false;
      if (gradeFilter !== 'all' && (it.grade || '') !== gradeFilter) return false;

      if (availabilityFilter === 'buyable' && it.shops.length === 0) return false;
      if (availabilityFilter === 'loot' && it.shops.length > 0) return false;

      if (systemFilter !== 'all') {
        if (systemFilter === '__loot__') {
          if (it.shops.length > 0) return false;
        } else if (!it.shops.some((s) => s.starSystem === systemFilter)) {
          return false;
        }
      }

      if (Number.isFinite(maxPriceNum) && maxPriceNum >= 0) {
        if (it.lowestPrice == null || it.lowestPrice > maxPriceNum) return false;
      }

      for (const col of statColumns) {
        const rawFilter = (statFilters[col.key] || '').trim();
        if (!rawFilter || rawFilter === 'all') continue;

        if (col.kind === 'text') {
          const val = String(it.stats[col.key] || '');
          if (val !== rawFilter) return false;
        } else {
          const threshold = parseFloat(rawFilter);
          if (!Number.isFinite(threshold)) continue;
          const val = it.stats[col.key];
          if (typeof val !== 'number') return false;
          if (col.direction === 'lower') {
            if (val > threshold) return false;
          } else {
            if (val < threshold) return false;
          }
        }
      }

      return true;
    });

    const dir = sortDir === 'asc' ? 1 : -1;

    return [...filtered].sort((a, b) => {
      if (sortKey === 'name') {
        return a.name.localeCompare(b.name) * dir;
      }

      if (sortKey === 'classGrade') {
        const ga = a.grade ? (GRADE_RANK[a.grade] ?? 0) : 0;
        const gb = b.grade ? (GRADE_RANK[b.grade] ?? 0) : 0;
        if (ga !== gb) return (ga - gb) * dir;
        const ca = a.itemClass || 'zzz';
        const cb = b.itemClass || 'zzz';
        const cCmp = ca.localeCompare(cb);
        if (cCmp !== 0) return cCmp;
        return a.name.localeCompare(b.name);
      }

      if (sortKey === 'price') {
        const pa = a.lowestPrice;
        const pb = b.lowestPrice;
        if (pa == null && pb == null) return a.name.localeCompare(b.name);
        if (pa == null) return 1; // Always push Loot Only below priced items
        if (pb == null) return -1;
        if (pa !== pb) return (pa - pb) * dir;
        return a.name.localeCompare(b.name);
      }

      if (sortKey === 'shop') {
        const sa = a.shops[0] ? formatShopDisplay(a.shops[0]) : 'zzz';
        const sb = b.shops[0] ? formatShopDisplay(b.shops[0]) : 'zzz';
        const cmp = sa.localeCompare(sb);
        if (cmp !== 0) return cmp * dir;
        return a.name.localeCompare(b.name);
      }

      if (sortKey.startsWith('stat:')) {
        const key = sortKey.slice(5) as keyof CatalogItemStats;
        const va = a.stats[key];
        const vb = b.stats[key];
        if (va == null && vb == null) return a.name.localeCompare(b.name);
        if (va == null) return 1;
        if (vb == null) return -1;
        if (typeof va === 'number' && typeof vb === 'number') {
          if (va !== vb) return (va - vb) * dir;
          return a.name.localeCompare(b.name);
        }
        const cmp = String(va).localeCompare(String(vb));
        if (cmp !== 0) return cmp * dir;
        return a.name.localeCompare(b.name);
      }

      return 0;
    });
  }, [
    candidateItems,
    search,
    classFilter,
    gradeFilter,
    availabilityFilter,
    systemFilter,
    maxPriceFilter,
    statColumns,
    statFilters,
    sortKey,
    sortDir,
  ]);

  const handleSort = (key: SortKey, defaultDir: SortDir) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(defaultDir);
    }
  };

  // Highlighted stat trade-offs for the selected upgrade bar
  const selectedStatSummary = useMemo(() => {
    if (!selectedItem) return [];
    const chips: Array<{ label: string; delta: StatDelta }> = [];
    for (const col of statColumns) {
      if (col.kind !== 'number' || col.direction === 'neutral') continue;
      const cand = selectedItem.stats[col.key];
      const base = equippedBaseline.stats[col.key];
      if (typeof cand !== 'number' || typeof base !== 'number') continue;
      const delta = computeStatDelta(col, cand, base);
      if (delta && delta.tone !== 'same') {
        chips.push({ label: col.label, delta });
      }
    }
    return chips.slice(0, 5);
  }, [selectedItem, statColumns, equippedBaseline]);

  const handleConfirm = () => {
    const now = new Date().toISOString();

    if (manualMode) {
      if (!manualName.trim()) return;
      const parsedPrice = manualPrice.trim()
        ? parseInt(manualPrice.replace(/[^\d]/g, ''), 10)
        : undefined;
      const validPrice = parsedPrice && !Number.isNaN(parsedPrice) ? parsedPrice : undefined;
      const shops =
        manualShop.trim() && validPrice
          ? [{ terminalName: manualShop.trim(), priceBuy: validPrice }]
          : manualShop.trim()
            ? [{ terminalName: manualShop.trim(), priceBuy: 0 }]
            : [];

      onAddPlan({
        id: `shop-${Date.now()}`,
        shipId: ship.id,
        shipName: ship.name,
        shipNickname: ship.nickname,
        replacesItemId: currentItem.id,
        replacesName: currentItem.name,
        targetName: manualName.trim(),
        category: currentItem.category,
        size: inferredSize,
        quantity: Math.max(1, quantity),
        unitPrice: validPrice,
        shops,
        selectedShop: manualShop.trim() || undefined,
        status: 'planned',
        createdAt: now,
      });
      return;
    }

    if (!selectedItem) return;
    const chosenShop = selectedItem.shops[selectedShopIdx] || selectedItem.shops[0];

    onAddPlan({
      id: `shop-${Date.now()}`,
      shipId: ship.id,
      shipName: ship.name,
      shipNickname: ship.nickname,
      replacesItemId: currentItem.id,
      replacesName: currentItem.name,
      targetName: selectedItem.name,
      targetUuid: selectedItem.uuid,
      category: currentItem.category,
      size: selectedItem.size ?? inferredSize,
      grade: selectedItem.grade,
      itemClass: selectedItem.itemClass,
      quantity: Math.max(1, quantity),
      unitPrice: chosenShop?.priceBuy ?? selectedItem.lowestPrice,
      shops: selectedItem.shops,
      selectedShop: chosenShop ? formatShopDisplay(chosenShop) : undefined,
      isLootOnly: selectedItem.shops.length === 0,
      status: 'planned',
      createdAt: now,
    });
  };

  const activeShop = selectedItem
    ? selectedItem.shops[selectedShopIdx] || selectedItem.shops[0]
    : null;
  const estTotal =
    !manualMode && activeShop?.priceBuy
      ? activeShop.priceBuy * Math.max(1, quantity)
      : manualMode && manualPrice.trim()
        ? (parseInt(manualPrice.replace(/[^\d]/g, ''), 10) || 0) * Math.max(1, quantity)
        : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-fd-charcoal/80 p-2 sm:p-4 backdrop-blur-xs">
      <div className="flex max-h-[94vh] w-full max-w-[97vw] 2xl:max-w-[1520px] flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-2xl dark:border-fd-steel dark:bg-fd-carbon">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-3.5 dark:border-fd-steel">
          <div>
            <div className="flex flex-wrap items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.07em] text-fd-vermilion">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Plan In-Game Upgrade · {ship.name}</span>
            </div>
            <h2 className="mt-1 flex flex-wrap items-center gap-2 font-display text-xl font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
              <span>Replace {equippedBaseline.name}</span>
              {(equippedBaseline.size ?? inferredSize) != null && (
                <span className="rounded-[2px] border border-slate-200 bg-fd-cream-subtle px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-fd-charcoal dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream">
                  S{equippedBaseline.size ?? inferredSize}
                </span>
              )}
              {formatComponentType(equippedBaseline.itemClass, equippedBaseline.grade) && (
                <span
                  className={`rounded-[2px] border px-2 py-0.5 font-mono text-xs font-semibold ${getClassBadgeClasses(
                    equippedBaseline.itemClass,
                  )}`}
                >
                  {formatComponentType(equippedBaseline.itemClass, equippedBaseline.grade)}
                </span>
              )}
            </h2>
            <p className="mt-0.5 text-xs sm:text-sm text-fd-khaki-dark dark:text-fd-khaki">
              Your equipped {currentItem.category.toLowerCase()} stays locked at the top — sort or
              filter any column to compare stats &amp; value before adding to your manifest.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-[4px] p-2 text-fd-khaki hover:bg-fd-cream-subtle hover:text-fd-charcoal dark:hover:bg-fd-steel dark:hover:text-fd-cream cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-5 py-3.5">
          {/* Top Search & Quick Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {!manualMode ? (
              <div className="relative min-w-[220px] flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={`Search ${currentItem.category}s by name, manufacturer, or shop...`}
                  className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-10 pr-8 text-sm text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  autoFocus
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ) : (
              <div className="text-sm font-medium text-slate-600 dark:text-slate-300">
                Enter custom upgrade details manually
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!manualMode && (
                <>
                  {/* Buyable / Loot Quick Pills */}
                  <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800/80">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'buyable', label: 'Buyable' },
                        { id: 'loot', label: 'Loot Only' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setAvailabilityFilter(opt.id)}
                        className={`rounded-lg px-2.5 py-1.5 transition cursor-pointer ${
                          availabilityFilter === opt.id
                            ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white'
                            : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {inferredSize != null && (
                    <button
                      type="button"
                      onClick={() => setFilterBySize((v) => !v)}
                      className={`rounded-xl px-3 py-2 text-xs font-semibold transition cursor-pointer ${
                        filterBySize
                          ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                          : 'border border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {filterBySize ? `Size ${inferredSize} Only` : 'All Sizes'}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowColumnFilters((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition cursor-pointer ${
                      showColumnFilters
                        ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    <Filter className="h-3.5 w-3.5" />
                    Filters
                    {activeFilterCount > 0 && (
                      <span className="rounded-full bg-amber-500 px-1.5 py-0.2 text-[10px] font-bold text-white dark:text-slate-950">
                        {activeFilterCount}
                      </span>
                    )}
                  </button>

                  {activeFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-500 hover:bg-slate-50 hover:text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                      title="Reset all column filters"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reset
                    </button>
                  )}
                </>
              )}

              <button
                type="button"
                onClick={() => setManualMode((v) => !v)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 cursor-pointer"
              >
                {manualMode ? 'Comparison Table' : 'Enter Manually'}
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-200">
              {error}
            </div>
          )}

          {manualMode ? (
            <div className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-5 sm:grid-cols-2 dark:border-slate-800 dark:bg-slate-800/50">
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  New Component Name
                </label>
                <input
                  type="text"
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="e.g. Atlas, XL-1, FR-76"
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-base text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  autoFocus
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Price Each (aUEC)
                </label>
                <input
                  type="text"
                  value={manualPrice}
                  onChange={(e) => setManualPrice(e.target.value)}
                  placeholder="e.g. 84000"
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-base text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Quantity
                </label>
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={quantity}
                  onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-base text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Where to Buy / Find
                </label>
                <input
                  type="text"
                  value={manualShop}
                  onChange={(e) => setManualShop(e.target.value)}
                  placeholder="e.g. Platinum Bay - HUR-L5, Contested Zone"
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-base text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
            </div>
          ) : loading ? (
            <div className="flex flex-1 flex-col items-center justify-center py-14 text-slate-500 dark:text-slate-400">
              <Loader2 className="mb-3 h-7 w-7 animate-spin text-amber-500" />
              <span className="text-base">
                Loading {currentItem.category} stats &amp; live shop prices from Star Citizen Wiki...
              </span>
            </div>
          ) : (
            /* Sortable, Filterable Comparison Table with Locked Equipped Top Row */
            <div className="min-h-0 flex-1 overflow-auto rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/40">
              <table className="w-full border-separate border-spacing-0 text-left text-[13px]">
                <thead className="sticky top-0 z-20">
                  {/* Row 1: Sortable Column Headers */}
                  <tr className="bg-slate-100 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    <th className="whitespace-nowrap border-b border-slate-200 px-3 py-2 dark:border-slate-700 w-[165px]">
                      <SortHeaderButton
                        label="Component"
                        active={sortKey === 'name'}
                        dir={sortDir}
                        onClick={() => handleSort('name', 'asc')}
                      />
                    </th>

                    {showClassGradeCol && (
                      <th className="whitespace-nowrap border-b border-slate-200 px-2 py-2 dark:border-slate-700 w-[108px]">
                        <SortHeaderButton
                          label="Class / Grade"
                          active={sortKey === 'classGrade'}
                          dir={sortDir}
                          onClick={() => handleSort('classGrade', 'desc')}
                        />
                      </th>
                    )}

                    {statColumns.map((col) => {
                      const key: SortKey = `stat:${col.key}`;
                      const defaultDir: SortDir =
                        col.kind === 'text'
                          ? 'asc'
                          : col.direction === 'lower'
                            ? 'asc'
                            : 'desc';
                      return (
                        <th
                          key={col.key}
                          className={`whitespace-nowrap border-b border-slate-200 px-2 py-2 dark:border-slate-700 ${
                            col.kind === 'number' ? 'text-right' : 'text-left'
                          }`}
                        >
                          <SortHeaderButton
                            label={col.label}
                            sublabel={col.unit}
                            align={col.kind === 'number' ? 'right' : 'left'}
                            active={sortKey === key}
                            dir={sortDir}
                            onClick={() => handleSort(key, defaultDir)}
                          />
                        </th>
                      );
                    })}

                    <th className="whitespace-nowrap border-b border-slate-200 px-2 py-2 text-right dark:border-slate-700 w-[92px]">
                      <SortHeaderButton
                        label="Price"
                        sublabel="aUEC"
                        align="right"
                        active={sortKey === 'price'}
                        dir={sortDir}
                        onClick={() => handleSort('price', 'asc')}
                      />
                    </th>

                    <th className="whitespace-nowrap border-b border-slate-200 px-3 py-2 dark:border-slate-700 min-w-[145px]">
                      <SortHeaderButton
                        label="Best Shop"
                        active={sortKey === 'shop'}
                        dir={sortDir}
                        onClick={() => handleSort('shop', 'asc')}
                      />
                    </th>
                  </tr>

                  {/* Row 2: Per-Column Inline Filters */}
                  {showColumnFilters && (
                    <tr className="bg-slate-50 text-[11px] dark:bg-slate-900">
                      <th className="border-b border-slate-200 px-2.5 py-1.5 font-normal dark:border-slate-800">
                        <input
                          type="text"
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                          placeholder="Name / mfr..."
                          className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-800 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                        />
                      </th>

                      {showClassGradeCol && (
                        <th className="border-b border-slate-200 px-1.5 py-1.5 font-normal dark:border-slate-800">
                          <div className="flex items-center gap-1">
                            <select
                              value={classFilter}
                              onChange={(e) => setClassFilter(e.target.value)}
                              aria-label="Filter by class"
                              className="w-[58px] rounded-md border border-slate-200 bg-white px-1 py-1 text-[11px] text-slate-700 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                            >
                              <option value="all">Class</option>
                              {availableClasses.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>
                            <select
                              value={gradeFilter}
                              onChange={(e) => setGradeFilter(e.target.value)}
                              aria-label="Filter by grade"
                              className="w-[46px] shrink-0 rounded-md border border-slate-200 bg-white px-0.5 py-1 text-[11px] text-slate-700 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                            >
                              <option value="all">Grd</option>
                              {availableGrades.map((g) => (
                                <option key={g} value={g}>
                                  {g}
                                </option>
                              ))}
                            </select>
                          </div>
                        </th>
                      )}

                      {statColumns.map((col) => (
                        <th
                          key={col.key}
                          className="border-b border-slate-200 px-1.5 py-1.5 font-normal dark:border-slate-800"
                        >
                          {col.kind === 'text' ? (
                            <select
                              value={statFilters[col.key] || 'all'}
                              onChange={(e) =>
                                setStatFilters((prev) => ({
                                  ...prev,
                                  [col.key]: e.target.value,
                                }))
                              }
                              aria-label={`Filter ${col.label}`}
                              className="w-full min-w-[78px] rounded-md border border-slate-200 bg-white px-1 py-1 text-[11px] text-slate-700 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                            >
                              <option value="all">All</option>
                              {(textStatOptions[col.key] || []).map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              inputMode="decimal"
                              value={statFilters[col.key] || ''}
                              onChange={(e) =>
                                setStatFilters((prev) => ({
                                  ...prev,
                                  [col.key]: e.target.value,
                                }))
                              }
                              placeholder={col.direction === 'lower' ? '≤ max' : '≥ min'}
                              title={
                                col.direction === 'lower'
                                  ? `Maximum ${col.label}${col.unit ? ` (${col.unit})` : ''}`
                                  : `Minimum ${col.label}${col.unit ? ` (${col.unit})` : ''}`
                              }
                              className="w-full min-w-[46px] rounded-md border border-slate-200 bg-white px-1.5 py-1 text-right text-[11px] text-slate-800 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                            />
                          )}
                        </th>
                      ))}

                      <th className="border-b border-slate-200 px-1.5 py-1.5 font-normal dark:border-slate-800">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={maxPriceFilter}
                          onChange={(e) => setMaxPriceFilter(e.target.value)}
                          placeholder="≤ max"
                          title="Maximum price in aUEC"
                          className="w-full min-w-[56px] rounded-md border border-slate-200 bg-white px-1.5 py-1 text-right text-[11px] text-slate-800 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                        />
                      </th>

                      <th className="border-b border-slate-200 px-2.5 py-1.5 font-normal dark:border-slate-800">
                        <select
                          value={systemFilter}
                          onChange={(e) => setSystemFilter(e.target.value)}
                          aria-label="Filter by star system"
                          className="w-full rounded-md border border-slate-200 bg-white px-1.5 py-1 text-[11px] text-slate-700 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <option value="all">All Systems</option>
                          {availableSystems.map((sys) => (
                            <option key={sys} value={sys}>
                              {sys}
                            </option>
                          ))}
                          <option value="__loot__">Loot Only</option>
                        </select>
                      </th>
                    </tr>
                  )}

                  {/* Row 3: LOCKED Currently Equipped Baseline Row */}
                  <tr className="bg-emerald-50 text-slate-900 shadow-xs dark:bg-[#0d2420] dark:text-white">
                    <td className="border-b-2 border-emerald-400/70 px-3 py-2.5 align-middle dark:border-emerald-500/50">
                      <div className="flex items-start gap-1.5">
                        <span
                          className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded bg-emerald-600 text-white dark:bg-emerald-500 dark:text-slate-950"
                          title="Locked currently equipped item"
                        >
                          <Lock className="h-2.5 w-2.5" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="font-bold text-emerald-950 dark:text-emerald-100">
                              {equippedBaseline.name}
                            </span>
                            {equippedBaseline.size != null && (
                              <span className="rounded bg-emerald-200/70 px-1 py-0.2 text-[10px] font-bold text-emerald-900 dark:bg-emerald-500/25 dark:text-emerald-200">
                                S{equippedBaseline.size}
                              </span>
                            )}
                            <span className="rounded-full bg-emerald-600/15 px-1.5 py-0.2 text-[9px] font-bold uppercase tracking-wide text-emerald-800 dark:bg-emerald-400/20 dark:text-emerald-300">
                              Equipped
                            </span>
                          </div>
                          {equippedBaseline.manufacturer && (
                            <div className="truncate max-w-[150px] text-[10px] text-emerald-800/75 dark:text-emerald-300/70">
                              {equippedBaseline.manufacturer}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>

                    {showClassGradeCol && (
                      <td className="whitespace-nowrap border-b-2 border-emerald-400/70 px-2 py-2.5 align-middle dark:border-emerald-500/50">
                        {formatComponentType(equippedBaseline.itemClass, equippedBaseline.grade) ? (
                          <span
                            className={`inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${getClassBadgeClasses(
                              equippedBaseline.itemClass,
                            )}`}
                          >
                            {formatComponentType(
                              equippedBaseline.itemClass,
                              equippedBaseline.grade,
                            )}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                    )}

                    {statColumns.map((col) => (
                      <td
                        key={col.key}
                        className={`whitespace-nowrap border-b-2 border-emerald-400/70 px-2 py-2.5 align-middle font-bold text-emerald-950 dark:border-emerald-500/50 dark:text-emerald-100 ${
                          col.kind === 'number' ? 'text-right tabular-nums' : 'text-left'
                        }`}
                      >
                        {col.format(equippedBaseline)}
                      </td>
                    ))}

                    <td className="whitespace-nowrap border-b-2 border-emerald-400/70 px-2 py-2.5 text-right align-middle font-bold tabular-nums dark:border-emerald-500/50">
                      {equippedBaseline.lowestPrice != null ? (
                        <span className="text-emerald-800 dark:text-emerald-300">
                          {equippedBaseline.lowestPrice.toLocaleString()}
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold text-emerald-800/70 dark:text-emerald-300/70">
                          {equippedInCatalog || fetchedEquippedItem ? 'Loot Only' : '—'}
                        </span>
                      )}
                    </td>

                    <td className="border-b-2 border-emerald-400/70 px-3 py-2.5 align-middle text-[11px] text-emerald-900/80 dark:border-emerald-500/50 dark:text-emerald-200/80">
                      {equippedBaseline.shops[0] ? (
                        <span
                          className="block truncate max-w-[180px]"
                          title={formatShopDisplay(equippedBaseline.shops[0])}
                        >
                          {formatShopDisplay(equippedBaseline.shops[0])}
                          {equippedBaseline.shops.length > 1
                            ? ` · +${equippedBaseline.shops.length - 1}`
                            : ''}
                        </span>
                      ) : (
                        <span className="italic opacity-75">Current baseline</span>
                      )}
                    </td>
                  </tr>
                </thead>

                {/* Scrollable Candidate Items Body */}
                <tbody>
                  {filteredAndSorted.length === 0 ? (
                    <tr>
                      <td
                        colSpan={
                          3 + statColumns.length + (showClassGradeCol ? 1 : 0)
                        }
                        className="px-6 py-12 text-center"
                      >
                        <p className="text-base font-medium text-slate-500 dark:text-slate-400">
                          No matching {currentItem.category}s fit your current filters.
                        </p>
                        <div className="mt-3 flex items-center justify-center gap-4">
                          {activeFilterCount > 0 && (
                            <button
                              type="button"
                              onClick={clearAllFilters}
                              className="text-sm font-semibold text-amber-700 hover:underline dark:text-amber-400 cursor-pointer"
                            >
                              Reset column filters
                            </button>
                          )}
                          {filterBySize && (
                            <button
                              type="button"
                              onClick={() => setFilterBySize(false)}
                              className="text-sm font-semibold text-amber-700 hover:underline dark:text-amber-400 cursor-pointer"
                            >
                              Show all sizes
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredAndSorted.map((item) => {
                      const isSelected = selectedItem?.uuid === item.uuid;
                      const topShop = item.shops[0];
                      const typeLabel = formatComponentType(item.itemClass, item.grade);

                      return (
                        <tr
                          key={item.uuid}
                          onClick={() => {
                            setSelectedItem(item);
                            setSelectedShopIdx(0);
                          }}
                          className={`cursor-pointer transition ${
                            isSelected
                              ? 'bg-amber-50 dark:bg-amber-500/15'
                              : 'bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          {/* Component Name */}
                          <td
                            className={`border-b border-slate-100 px-3 py-2 align-middle dark:border-slate-800/90 ${
                              isSelected
                                ? 'border-l-4 border-l-amber-500 dark:border-l-amber-400'
                                : 'border-l-4 border-l-transparent'
                            }`}
                          >
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                  isSelected
                                    ? 'border-amber-500 bg-amber-500 text-white dark:text-slate-950'
                                    : 'border-slate-300 dark:border-slate-600'
                                }`}
                              >
                                {isSelected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                              </span>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1">
                                  <span className="font-semibold text-slate-900 dark:text-white">
                                    {item.name}
                                  </span>
                                  {item.size != null && (
                                    <span className="rounded bg-slate-100 px-1 py-0.2 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                      S{item.size}
                                    </span>
                                  )}
                                </div>
                                {item.manufacturer && (
                                  <div className="truncate max-w-[145px] text-[10px] text-slate-400 dark:text-slate-500">
                                    {item.manufacturer}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* Class / Grade */}
                          {showClassGradeCol && (
                            <td className="whitespace-nowrap border-b border-slate-100 px-2 py-2 align-middle dark:border-slate-800/90">
                              {typeLabel ? (
                                <span
                                  className={`inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${getClassBadgeClasses(
                                    item.itemClass,
                                  )}`}
                                >
                                  {typeLabel}
                                </span>
                              ) : (
                                <span className="text-xs text-slate-400">—</span>
                              )}
                            </td>
                          )}

                          {/* Stat Columns + Delta vs Equipped */}
                          {statColumns.map((col) => {
                            const candVal = item.stats[col.key];
                            const baseVal = equippedBaseline.stats[col.key];
                            const delta =
                              col.kind === 'number'
                                ? computeStatDelta(
                                    col,
                                    typeof candVal === 'number' ? candVal : undefined,
                                    typeof baseVal === 'number' ? baseVal : undefined,
                                  )
                                : null;

                            return (
                              <td
                                key={col.key}
                                className={`whitespace-nowrap border-b border-slate-100 px-2 py-2 align-middle dark:border-slate-800/90 ${
                                  col.kind === 'number' ? 'text-right tabular-nums' : 'text-left'
                                }`}
                              >
                                <div className="font-medium text-slate-800 dark:text-slate-100">
                                  {col.format(item)}
                                </div>
                                {delta && delta.tone !== 'same' && (
                                  <div
                                    className={`text-[10px] font-semibold leading-tight ${
                                      delta.tone === 'better'
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-rose-600 dark:text-rose-400'
                                    }`}
                                  >
                                    {delta.label}
                                  </div>
                                )}
                              </td>
                            );
                          })}

                          {/* Price */}
                          <td className="whitespace-nowrap border-b border-slate-100 px-2 py-2 text-right align-middle tabular-nums dark:border-slate-800/90">
                            {topShop ? (
                              <div className="inline-flex items-center justify-end gap-1 font-bold text-emerald-700 dark:text-emerald-400">
                                <Coins className="h-3 w-3 shrink-0" />
                                {topShop.priceBuy.toLocaleString()}
                              </div>
                            ) : (
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                                Loot Only
                              </span>
                            )}
                          </td>

                          {/* Best Shop */}
                          <td className="border-b border-slate-100 px-3 py-2 align-middle text-[11px] text-slate-600 dark:border-slate-800/90 dark:text-slate-300">
                            {topShop ? (
                              <div className="flex items-center gap-1">
                                <MapPin className="h-3 w-3 shrink-0 text-slate-400" />
                                <span
                                  className="truncate max-w-[175px]"
                                  title={formatShopDisplay(topShop)}
                                >
                                  {formatShopDisplay(topShop)}
                                  {item.shops.length > 1 ? ` · +${item.shops.length - 1}` : ''}
                                </span>
                              </div>
                            ) : (
                              <span className="text-amber-700/90 dark:text-amber-400/90">
                                Loot / Contested Zone
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Selected Upgrade Configuration & Value Summary Bar */}
          {!manualMode && selectedItem && (
            <div className="shrink-0 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3 space-y-2.5 dark:border-amber-500/30 dark:bg-amber-500/10">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                  <span>{equippedBaseline.name}</span>
                  {formatComponentType(equippedBaseline.itemClass, equippedBaseline.grade) && (
                    <span className="rounded-md bg-white/80 px-1.5 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {formatComponentType(equippedBaseline.itemClass, equippedBaseline.grade)}
                    </span>
                  )}
                  <ArrowRight className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  <span className="text-amber-800 dark:text-amber-300">{selectedItem.name}</span>
                  {formatComponentType(selectedItem.itemClass, selectedItem.grade) && (
                    <span className="rounded-md bg-amber-100/90 px-1.5 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
                      {formatComponentType(selectedItem.itemClass, selectedItem.grade)}
                    </span>
                  )}
                </div>

                {selectedStatSummary.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {selectedStatSummary.map(({ label, delta }) => (
                      <span
                        key={label}
                        className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                          delta.tone === 'better'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
                            : 'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300'
                        }`}
                      >
                        {label} {delta.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                    Qty
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={quantity}
                    onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>

                <div className="sm:col-span-10">
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                    Preferred Shop / Location
                  </label>
                  {selectedItem.shops.length > 0 ? (
                    <select
                      value={selectedShopIdx}
                      onChange={(e) => setSelectedShopIdx(parseInt(e.target.value, 10) || 0)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-sm font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    >
                      {selectedItem.shops.map((shop, idx) => (
                        <option key={`${shop.terminalName}-${idx}`} value={idx}>
                          {formatShopDisplay(shop)} — {shop.priceBuy.toLocaleString()} aUEC
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-sm text-amber-700 dark:border-slate-700 dark:bg-slate-900 dark:text-amber-400">
                      Not sold in stores — must be looted or acquired from players
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-5 py-3 dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600 dark:text-slate-400">
            {!manualMode && !loading && (
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Showing <strong className="text-slate-800 dark:text-slate-200">{filteredAndSorted.length}</strong>{' '}
                of {candidateItems.length} alternatives
              </span>
            )}
            {estTotal != null && estTotal > 0 ? (
              <span>
                Est. total:{' '}
                <strong className="text-base text-slate-900 dark:text-white">
                  {estTotal.toLocaleString()} aUEC
                </strong>
              </span>
            ) : (
              <span className="text-xs sm:text-sm">
                Added items auto-clear once installed &amp; re-insured.
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={onClose}
              className="rounded-[4px] border border-slate-300 bg-fd-cream-card px-4 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={handleConfirm}
              disabled={manualMode ? !manualName.trim() : !selectedItem}
              className="inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-5 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover disabled:opacity-45 cursor-pointer"
            >
              {manualMode || selectedItem ? (
                <ShoppingCart className="h-4 w-4" />
              ) : (
                <Check className="h-4 w-4" />
              )}
              Add to Manifest
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function SortHeaderButton({
  label,
  sublabel,
  align = 'left',
  active,
  dir,
  onClick,
}: {
  label: string;
  sublabel?: string;
  align?: 'left' | 'right';
  active: boolean;
  dir: SortDir;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group inline-flex items-center gap-1 text-[11px] font-semibold transition cursor-pointer ${
        align === 'right' ? 'flex-row-reverse ml-auto' : ''
      } ${
        active
          ? 'text-amber-700 dark:text-amber-400'
          : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
      }`}
    >
      <span className="inline-flex flex-col leading-tight">
        <span>{label}</span>
        {sublabel && (
          <span className="text-[9.5px] font-normal text-slate-400 dark:text-slate-500">
            {sublabel}
          </span>
        )}
      </span>
      {active ? (
        dir === 'asc' ? (
          <ArrowUp className="h-3 w-3 shrink-0" />
        ) : (
          <ArrowDown className="h-3 w-3 shrink-0" />
        )
      ) : (
        <ArrowUpDown className="h-3 w-3 shrink-0 opacity-40 group-hover:opacity-90" />
      )}
    </button>
  );
}
