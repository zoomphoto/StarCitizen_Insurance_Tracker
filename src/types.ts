export type ComponentCategory =
  | 'Weapon'
  | 'Turret'
  | 'Mining Laser'
  | 'Mining Module'
  | 'Salvage'
  | 'Shield Generator'
  | 'Quantum Drive'
  | 'Jump Module'
  | 'Power Plant'
  | 'Cooler'
  | 'Radar'
  | 'Missile Rack'
  | 'Missile'
  | 'Container'
  | 'Livery'
  | 'Docking Collar'
  | 'Vehicle'
  | 'Misc';

export interface StockComponent {
  name: string;
  quantity: number;
  category: ComponentCategory;
  rawType: string;
  size?: number;
  grade?: string;
  itemClass?: string;
  sourceShip?: string;
}

export interface ComponentSpec {
  uuid?: string;
  name: string;
  category: ComponentCategory;
  size?: number;
  grade?: string;
  itemClass?: string;
  manufacturer?: string;
}

export interface PartStatItem {
  label: string;
  value: string;
  hint?: string;
}

export interface PartDetail {
  uuid?: string;
  name: string;
  category: ComponentCategory;
  rawType?: string;
  size?: number;
  grade?: string;
  itemClass?: string;
  manufacturer?: string;
  description?: string;
  imageUrl?: string;
  webUrl?: string;
  isLootable?: boolean;
  isCraftable?: boolean;
  shops: ShopLocation[];
  lowestPrice?: number;
  stats: PartStatItem[];
}

export interface VehicleStockSlotItem {
  uuid?: string;
  name: string;
  size?: number;
  grade?: string;
  itemClass?: string;
}

export interface VehicleStockEntry {
  uuid?: string;
  name: string;
  category: ComponentCategory;
  size?: number;
  quantity: number;
  /** True when every stock mount for this part on the ship is non-editable/bespoke. */
  locked?: boolean;
}

export interface VehiclePortSlot {
  category: ComponentCategory;
  minSize: number;
  maxSize: number;
  count: number;
  stockItems: VehicleStockSlotItem[];
  sourceShip?: string;
}

export interface VehicleCompatibilityEntry {
  uuid: string;
  name: string;
  displayName: string;
  className: string;
  manufacturer: string;
  manufacturerCode: string;
  role: string;
  slots: VehiclePortSlot[];
  /** All stock components equipped on this ship (including locked/bespoke ports). */
  stockComponents?: VehicleStockEntry[];
}

export type ComponentCatalogByCategory = Partial<Record<ComponentCategory, ComponentSpec[]>>;

export interface ReplacedStockInfo {
  name: string;
  size?: number;
  grade?: string;
  itemClass?: string;
}

export interface ShipStockProfile {
  uuid: string;
  name: string;
  manufacturer: string;
  role: string;
  career?: string;
  size?: string;
  imageUrl?: string;
  imageOriginalUrl?: string;
  fetchedAt: string;
  gameVersion?: string;
  attachedVehicles?: string[];
  stockComponents: StockComponent[];
}

export interface WikiGameVersion {
  code: string;
  channel: string;
  releasedAt?: string;
  isDefault: boolean;
}

export interface GlobalApiSyncConfig {
  /** Null/empty means Auto (always use api.star-citizen.wiki default live version). */
  pinnedVersion: string | null;
  /** Monotonic integer incremented by admin to force all clients to invalidate stale local caches. */
  cacheEpoch: number;
  /** Last detected live version from api.star-citizen.wiki when synced. */
  detectedApiVersion?: string;
  /** ISO extractedAt timestamp of the server manifest.json last synced/pushed by admin. */
  syncedManifestExtractedAt?: string;
  lastSyncedAt?: string;
  lastSyncedBy?: string;
  notes?: string;
}

export interface LoadoutItem {
  id: string;
  name: string;
  quantity: number;
  category: ComponentCategory;
  rawType?: string;
}

export interface RsiPledgeInfo {
  pledgeId: string;
  pledgeName: string;
  shipTitle: string;
  manufacturer?: string;
  insurance?: string;
  pledgeDate?: string;
  meltValue?: string;
  syncedAt: string;
  inHangar: boolean;
}

export interface RsiHangarPledgeShip {
  /** Stable key combining pledgeId + index within the pledge */
  key: string;
  pledgeId: string;
  pledgeName: string;
  shipTitle: string;
  kind: string;
  manufacturer?: string;
  insurance?: string;
  pledgeDate?: string;
  meltValue?: string;
  imageUrl?: string;
}

export interface RsiSyncProgress {
  page: number;
  totalPages?: number;
  pledgesFound: number;
  shipsFound: number;
  status: string;
}

export interface RsiHangarSyncResult {
  loggedIn: boolean;
  handle?: string;
  displayName?: string;
  pagesScanned: number;
  totalPledges: number;
  ships: RsiHangarPledgeShip[];
  syncedAt: string;
  error?: string;
}

export interface TrackedShip {
  id: string;
  slug: string;
  shipUuid?: string;
  name: string;
  nickname?: string;
  manufacturer: string;
  role: string;
  totalItems?: number;
  replacementFee?: number;
  cooldownTimer?: string;
  savedAt: string;
  updatedAt: string;
  /** False when added from an ASOP Fleet Manager screen or RSI Hangar sync before an insurance Loadout Estimate screen is uploaded. */
  loadoutUpdated?: boolean;
  /** Inline base64 preview (local storage / before Firebase Storage upload). */
  screenshotDataUrl?: string;
  /** Firebase Storage download URL for cloud-synced screenshot. */
  screenshotUrl?: string;
  /** Firebase Storage object path (e.g. users/{uid}/screenshots/{shipId}.jpg). */
  screenshotStoragePath?: string;
  /** Linked RSI Hangar pledge metadata when synced via Hangar Ledger Connect. */
  rsiPledge?: RsiPledgeInfo;
  notes?: string;
  items: LoadoutItem[];
}

export type DiffStatus = 'stock' | 'upgraded' | 'partial' | 'added' | 'system';

export interface ComponentDiff {
  item: LoadoutItem;
  status: DiffStatus;
  stockQty: number;
  upgradedQty: number;
  matchedStockName?: string;
  replacedStockNames?: string[];
  replacedStock?: ReplacedStockInfo[];
  sourceShip?: string;
}

export interface ShipDiffSummary {
  diffs: ComponentDiff[];
  missingStock: StockComponent[];
  liveries: LoadoutItem[];
  stockCount: number;
  upgradedCount: number;
  addedCount: number;
  systemCount: number;
  hasUpgrades: boolean;
  hasStockProfile: boolean;
}

export interface WikiSearchResult {
  uuid: string;
  name: string;
  manufacturer: string;
  role: string;
  career?: string;
}

export interface OcrParseResult {
  shipName: string;
  role: string;
  totalItems?: number;
  replacementFee?: number;
  cooldownTimer?: string;
  items: LoadoutItem[];
  croppedPreviewUrl: string;
  rawHeaderText: string;
  rawTableText: string;
  confidence: number;
}

export interface AsopDetectedShip {
  id: string;
  name: string;
  rawOcrName: string;
  role: string;
  manufacturer?: string;
  shipUuid?: string;
  confidence: number;
}

export interface AsopParseResult {
  ships: AsopDetectedShip[];
  croppedPreviewUrl: string;
  rawText: string;
  confidence: number;
  skippedUnmatchedCount?: number;
}

export interface ShopLocation {
  terminalName: string;
  locationName?: string;
  starSystem?: string;
  priceBuy: number;
  gameVersion?: string;
}

export interface CatalogItemStats {
  // Shared
  health?: number;
  mass?: number;
  powerDraw?: number;
  coolantDraw?: number;
  irSignature?: number;
  emMax?: number;
  // Quantum Drive
  qtSpeedMm?: number; // Mm/s (for human-friendly display & min-filter input)
  qtSpeedFormatted?: string;
  qtTravelTime10Gm?: number; // seconds
  qtTravelTime10GmFormatted?: string;
  qtSpoolTime?: number; // seconds
  qtCooldownTime?: number; // seconds
  qtFuelEfficiency?: number; // Gm/SCU
  // Shield Generator
  shieldHealth?: number;
  shieldRegen?: number;
  shieldDamageDelay?: number;
  shieldDownedDelay?: number;
  // Cooler
  coolantGen?: number;
  // Power Plant
  powerGen?: number;
  // Weapon
  weaponType?: string;
  burstDps?: number;
  sustainedDps?: number;
  alphaDamage?: number;
  rpm?: number;
  ammoSpeed?: number;
  weaponRange?: number;
  // Radar
  radarCooldown?: number;
  radarSensIr?: number;
  radarSensEm?: number;
  radarSensCs?: number;
  // Jump Module
  jumpAlignRate?: number;
  jumpTuneRate?: number;
  jumpFuelEff?: number;
  // Mining Laser
  miningPowerMax?: number;
  miningExtractPower?: number;
  miningMaxRange?: number;
  miningModuleSlots?: number;
  miningResistance?: number;
  miningInstability?: number;
  // Mining Module
  miningModType?: string;
  miningModCharges?: number;
  miningModDuration?: number;
  miningModPower?: number;
  // Missile
  missileSignalType?: string;
  missileDamage?: number;
  missileSpeed?: number;
  missileLockTime?: number;
  missileRange?: number;
  // Missile Rack
  rackMissileCount?: number;
  rackMissileSize?: number;
  // Turret
  turretMounts?: number;
  turretMaxSize?: number;
}

export interface CatalogItem {
  uuid: string;
  name: string;
  category: ComponentCategory;
  rawType: string;
  size?: number;
  grade?: string;
  itemClass?: string;
  manufacturer?: string;
  isLootable?: boolean;
  isCraftable?: boolean;
  shops: ShopLocation[];
  lowestPrice?: number;
  stats: CatalogItemStats;
}

export type ShoppingItemStatus = 'planned' | 'purchased' | 'installed';

export interface ShoppingListItem {
  id: string;
  /** Defaults to 'upgrade' (ship part upgrade); 'material' for mission purchase orders */
  kind?: 'upgrade' | 'material';
  shipId: string;
  shipName: string;
  shipNickname?: string;
  /** Mission metadata when kind === 'material' */
  missionId?: string;
  missionSlug?: string;
  missionTitle?: string;
  unit?: 'SCU' | 'qty';
  replacesItemId?: string;
  replacesName?: string;
  targetName: string;
  targetUuid?: string;
  category: ComponentCategory;
  size?: number;
  grade?: string;
  itemClass?: string;
  quantity: number;
  unitPrice?: number;
  shops: ShopLocation[];
  selectedShop?: string;
  isLootOnly?: boolean;
  status: ShoppingItemStatus;
  createdAt: string;
  installedAt?: string;
}

export type PilotAccent = 'vermilion' | 'olive' | 'sky' | 'amber' | 'violet';

export interface PilotProfile {
  /** 'primary' for the original/default hangar; deterministic slug ID (e.g. 'photonglitch') for alts */
  id: string;
  /** Star Citizen in-game handle (e.g. 'jdellio', 'photonglitch'), used for UI display and Game.log matching */
  handle: string;
  /** Optional short role label (e.g. 'Main', 'Hauler Alt') */
  label?: string;
  accent: PilotAccent;
  isPrimary: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface PilotRosterState {
  pilots: PilotProfile[];
  activePilotId: string;
}

export interface AltPilotBlueprintSummary {
  pilotId: string;
  handle: string;
  accent: PilotAccent;
  ownedBlueprintIds: Set<string>;
}

export interface CloudUserProfile {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
  providerIds: string[];
  role?: 'user' | 'admin';
  shipCount: number;
  updatedShipCount: number;
  pledgedShipCount: number;
  screenshotCount: number;
  shoppingItemCount: number;
  rsiHandle?: string | null;
  createdAt: string;
  lastSeenAt: string;
  lastSyncedAt?: string;
  /** Admin-only protected fields (enforced in Firestore rules) */
  blocked?: boolean;
  blockedAt?: string | null;
  blockedReason?: string | null;
  blockedBy?: string | null;
  adminNotes?: string | null;
  deletedAt?: string | null;
}

// ============================================================================
// Factions, Reputation, Missions & Crafting Blueprints
// ============================================================================

export interface ReputationRankDefinition {
  id: string;
  rankIndex: number;
  name: string;
  minReputation: number;
  gated?: boolean;
}

export interface ReputationScopeDefinition {
  id: string;
  scopeKey: string;
  name: string;
  ceiling: number;
  initialReputation: number;
  defaultRankIndex: number;
  ranks: ReputationRankDefinition[];
}

export interface FactionDefinition {
  id: string;
  key: string;
  name: string;
  description?: string;
  lawful?: boolean;
  headquarters?: string;
  leadership?: string;
  area?: string;
  focus?: string;
  founded?: string;
  isGuild: boolean;
  scopes: ReputationScopeDefinition[];
}

export interface MissionRankRequirement {
  factionId: string;
  factionName: string;
  scopeId: string;
  scopeName: string;
  minRankId: string;
  minRankName: string;
  minRankIndex: number;
  maxRankId?: string;
  maxRankName?: string;
  maxRankIndex?: number;
  comparison: 'gte' | 'eq' | 'range' | 'lte';
}

export interface MissionRepReward {
  factionId: string;
  factionName: string;
  scopeId: string;
  scopeName: string;
  amount: number;
}

export interface MissionHaulingItem {
  name: string;
  unit: 'SCU' | 'qty';
  minAmount: number;
  maxAmount?: number;
  maxBoxScu?: number;
}

export interface MissionHaulingInfo {
  minScu?: number;
  maxScu?: number;
  maxBoxScu?: number;
  commodities?: string[];
  /** Individual material / item totals required by this contract */
  items?: MissionHaulingItem[];
  /** Alternative deliverable sets ("deliver any one of these") */
  alternatives?: MissionHaulingItem[][];
  cargoGrade?: string;
  cargoRoute?: string;
}

export interface MissionAcceptAtInfo {
  kind: 'career_board' | 'notice_board' | 'mobiglas' | 'both';
  primary: string;
  also?: string[];
  reach?: string;
  hideInMobiGlas: boolean;
  boardType?: 'Career' | 'Notice';
}

export interface MissionRulesInfo {
  onceOnly: boolean;
  canReacceptAfterAbandoning: boolean;
  canReacceptAfterFailing: boolean;
  availableInPrison?: boolean;
  maxPlayersPerInstance?: number;
  cooldownMinutes?: number;
  abandonCooldownMinutes?: number;
  respawnMinutes?: number;
}

export interface MissionDifficultyInfo {
  profile: string;
  score: number;
  mechanicalSkill: number;
  mentalLoad: number;
  riskOfLoss: number;
  gameKnowledge: number;
}

export interface MissionBlueprintDrop {
  blueprintId: string;
  chance: number;
  poolSize: number;
  weight: number;
  totalWeight: number;
  poolName?: string;
  poolLabel?: string;
}

export type MissionCargoLootSourceKind =
  | 'salvage'
  | 'recover_cargo'
  | 'heist'
  | 'bounty'
  | 'combat';

export interface MissionCargoLootItem {
  name: string;
  chancePct: number;
  boxes?: number;
}

export interface MissionCargoLootGroup {
  sourceKind: MissionCargoLootSourceKind;
  shipPoolLabel?: string;
  exampleShips?: string[];
  legality: 'Legal' | 'Mixed' | 'Illegal' | 'Custom';
  minFillPct?: number;
  maxFillPct?: number;
  items: MissionCargoLootItem[];
}

export interface MissionDefinition {
  id: string;
  debugName: string;
  sourceKind: 'career' | 'legacy';
  title: string;
  description?: string;
  missionType: string;
  lawful: boolean;
  canBeShared: boolean;
  buyIn?: number;
  estimatedMinutes?: number;
  deadlineMinutes?: number;
  factionId?: string;
  factionName?: string;
  guildFactionId?: string;
  guildFactionName?: string;
  missionGiver?: string;
  generatorGroup: string;
  systems: string[];
  regions?: string[];
  acceptAt?: MissionAcceptAtInfo;
  rules?: MissionRulesInfo;
  difficulty?: MissionDifficultyInfo;
  missionItems?: string[];
  rankRequirements: MissionRankRequirement[];
  rewardUec?: number;
  estimatedRewardUec?: number;
  isCalculatedReward: boolean;
  repRewards: MissionRepReward[];
  hauling?: MissionHaulingInfo;
  cargoLoot?: MissionCargoLootGroup[];
  blueprintDrops: MissionBlueprintDrop[];
}

export type BlueprintCategory =
  | 'Weapons'
  | 'Armour'
  | 'Ship Parts'
  | 'Ship Guns'
  | 'Ship Tools'
  | 'Ammo'
  | 'Utility'
  | 'Other';

export interface BlueprintQualityBand {
  band: string;
  start: number;
  end: number;
  value: number;
}

export interface BlueprintModifierValueRange {
  startQuality: number;
  endQuality: number;
  startValue: number;
  endValue: number;
}

export interface BlueprintQualityModifier {
  propertyKey: string;
  propertyName: string;
  mode: 'linear' | 'additive';
  unit?: string;
  ranges: BlueprintModifierValueRange[];
}

export interface BlueprintIngredientSlot {
  slotName: string;
  materialName: string;
  kind: 'resource' | 'item';
  scu?: number;
  quantity?: number;
  minQuality: number;
  qualityBands?: BlueprintQualityBand[];
  modifiers: BlueprintQualityModifier[];
}

export interface BlueprintMissionSource {
  missionId: string;
  poolSize: number;
  weight: number;
  totalWeight: number;
  chance: number;
}

export interface BlueprintStatItem {
  label: string;
  value: string;
}

export interface BlueprintDefinition {
  id: string;
  slug: string;
  recordName: string;
  name: string;
  manufacturer?: string;
  category: BlueprintCategory;
  subType: string;
  size?: number;
  grade?: string;
  itemClass?: string;
  description?: string;
  entityUuid?: string;
  stats?: BlueprintStatItem[];
  craftTimeSeconds: number;
  recipe: BlueprintIngredientSlot[];
  missionSources: BlueprintMissionSource[];
}

export interface OwnedBlueprintEntry {
  ownedAt?: string;
  source: 'log' | 'manual';
}

export interface UserProgressionState {
  /** Keyed by `${factionId}::${scopeId}` -> rankId */
  reputationRanks: Record<string, string>;
  /** Keyed by blueprintId -> ownership metadata */
  ownedBlueprints: Record<string, OwnedBlueprintEntry>;
  /** Blueprint IDs pinned to the user's Hunting watchlist */
  huntingBlueprints: string[];
  /** Mining material slugs pinned to the user's Mining watchlist */
  starredMiningMaterials: string[];
  lastLogScanAt?: string;
}

// ============================================================================
// Mining & Harvestable Resource Guide (from Data.p4k HarvestableProviderPreset)
// ============================================================================

export type MiningMethod = 'ship' | 'roc' | 'fps' | 'harvest' | 'salvage';

export type MiningMaterialCategory = 'ore' | 'roc' | 'fps' | 'harvest' | 'salvage' | 'other';

export type MiningDifficulty = 'Easy' | 'Medium' | 'Hard' | 'Extreme';

export type MiningLocationType =
  | 'Planet'
  | 'Moon'
  | 'Belt'
  | 'Lagrange'
  | 'Cluster'
  | 'Station'
  | 'Cave'
  | 'Facility'
  | 'Salvage'
  | 'Event';

export interface MiningClusterInfo {
  chancePct: number;
  minSize?: number;
  maxSize?: number;
}

export interface MiningCompositionPart {
  materialSlug: string;
  materialName: string;
  displayName: string;
  probabilityPct: number;
  minPct: number;
  maxPct: number;
  qualityScale: number;
  minQuality?: number;
  maxQuality?: number;
  difficulty: MiningDifficulty;
  instability?: number;
  resistance?: number;
}

export interface MiningDeposit {
  id: string;
  name: string;
  primaryMaterialSlug: string;
  method: MiningMethod;
  /** Spawn probability % within this method/group at this location */
  groupProbabilityPct: number;
  /** Combined spawn probability % across all harvestable groups at this location */
  overallProbabilityPct: number;
  rsSignature?: number;
  cluster?: MiningClusterInfo;
  composition: MiningCompositionPart[];
}

export interface MiningLocationGroup {
  groupName: string;
  groupLabel: string;
  method: MiningMethod;
  groupProbabilityRaw?: number;
  groupSharePct: number;
  deposits: MiningDeposit[];
}

export interface MiningLocation {
  id: string;
  slug: string;
  presetKey: string;
  name: string;
  system: string;
  locationType: MiningLocationType;
  parentName?: string;
  /** Navigable Quantum Travel landmarks / stations located within this belt or region */
  qtLandmarks?: string[];
  methods: MiningMethod[];
  groups: MiningLocationGroup[];
}

export interface MiningMaterialSummary {
  id: string;
  slug: string;
  name: string;
  displayName: string;
  category: MiningMaterialCategory;
  methods: MiningMethod[];
  resourceTypeId?: string;
  density?: number;
  instability?: number;
  resistance?: number;
  optimalWindowThinness?: number;
  difficulty?: MiningDifficulty;
  minQuality?: number;
  maxQuality?: number;
  locationCount: number;
  systems: string[];
  maxGroupProbabilityPct: number;
}

export interface MiningDataset {
  locations: MiningLocation[];
  materials: MiningMaterialSummary[];
}



