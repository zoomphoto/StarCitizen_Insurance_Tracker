import {
  Award,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  CopyPlus,
  KeyRound,
  Layers,
  Loader2,
  Palette,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ALL_CATEGORIES } from '../data/seedData';
import {
  ensureCategoriesLoaded,
  normalizeLoadoutItems,
} from '../services/componentCatalog';
import { compareLoadoutToStock } from '../services/diffEngine';
import {
  isGeminiApiKeyPersisted,
  loadGeminiApiKey,
  parseAsopScreenshot,
  parseAsopWithGeminiVision,
  parseLoadoutScreenshot,
  parseLoadoutWithGeminiVision,
  refineOcrItemsWithStock,
  saveGeminiApiKey,
  type OcrProgress,
} from '../services/ocrParser';
import { generateUniqueSlug } from '../services/slugs';
import {
  fetchAllVehiclesCatalog,
  fetchVehicleStockByUuid,
  findAndFetchVehicleStock,
  inferManufacturerFromName,
  searchVehicles,
  shipsMatchSameModel,
  type WikiVehicleSummary,
} from '../services/wikiApi';
import type {
  AsopDetectedShip,
  ComponentCategory,
  LoadoutItem,
  ShipStockProfile,
  TrackedShip,
  WikiSearchResult,
} from '../types';

interface ImportShipModalProps {
  existingShip?: TrackedShip | null;
  initialTab?: 'screenshot' | 'asop' | 'wiki';
  allShips: TrackedShip[];
  stockCache: Record<string, ShipStockProfile>;
  onCacheStock: (profile: ShipStockProfile) => void;
  onSaveShip: (ship: TrackedShip) => void;
  onSaveLoadoutsBulk?: (ships: TrackedShip[]) => void;
  onSaveShipsBulk?: (ships: TrackedShip[], skippedDuplicates: number) => void;
  onClose: () => void;
}

type ModalMode = 'choose' | 'scanning' | 'review' | 'batch-review' | 'asop-review';
type StartTab = 'screenshot' | 'asop' | 'wiki';
type DuplicateAction = 'overwrite' | 'new';

interface AsopDraftRow extends AsopDetectedShip {
  included: boolean;
}

interface LoadoutBatchEntry {
  id: string;
  fileName: string;
  included: boolean;
  shipName: string;
  nickname: string;
  manufacturer: string;
  role: string;
  shipUuid?: string;
  totalItems?: number;
  replacementFee?: number;
  cooldownTimer?: string;
  screenshotPreview?: string;
  items: LoadoutItem[];
  matchedStock?: ShipStockProfile;
  duplicateAction: DuplicateAction;
  overwriteTargetId: string | null;
  error?: string;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

export function ImportShipModal({
  existingShip,
  initialTab = 'screenshot',
  allShips,
  stockCache,
  onCacheStock,
  onSaveShip,
  onSaveLoadoutsBulk,
  onSaveShipsBulk,
  onClose,
}: ImportShipModalProps) {
  const [mode, setMode] = useState<ModalMode>('choose');
  const [startTab, setStartTab] = useState<StartTab>(existingShip ? 'screenshot' : initialTab);
  const [scanningKind, setScanningKind] = useState<'loadout' | 'asop'>('loadout');
  const [dragActive, setDragActive] = useState(false);
  const [progress, setProgress] = useState<OcrProgress>({ stage: '', percent: 0 });
  const [error, setError] = useState<string | null>(null);

  // Batch insurance loadout import state
  const [batchEntries, setBatchEntries] = useState<LoadoutBatchEntry[]>([]);
  const [expandedBatchId, setExpandedBatchId] = useState<string | null>(null);
  const [batchMatchingId, setBatchMatchingId] = useState<string | null>(null);
  const batchMoreInputRef = useRef<HTMLInputElement>(null);

  // ASOP bulk import state
  const [asopRows, setAsopRows] = useState<AsopDraftRow[]>([]);
  const [asopPreviews, setAsopPreviews] = useState<string[]>([]);
  const [asopOverlapSkipped, setAsopOverlapSkipped] = useState(0);
  const [asopUnmatchedSkipped, setAsopUnmatchedSkipped] = useState(0);
  const asopFileInputRef = useRef<HTMLInputElement>(null);
  const asopMoreInputRef = useRef<HTMLInputElement>(null);

  // OCR Engine choice: Local Tesseract (zero setup) vs Optional Gemini Vision (best for dusty/glared shots)
  const [geminiKey, setGeminiKey] = useState<string>(() => loadGeminiApiKey());
  const [rememberGeminiKey, setRememberGeminiKey] = useState<boolean>(() =>
    isGeminiApiKeyPersisted(),
  );
  const [ocrEngine, setOcrEngine] = useState<'local' | 'gemini'>(() =>
    loadGeminiApiKey() ? 'gemini' : 'local',
  );
  const [showKeyInput, setShowKeyInput] = useState(false);

  // Wiki Search state
  const [wikiQuery, setWikiQuery] = useState('');
  const [wikiResults, setWikiResults] = useState<WikiSearchResult[]>([]);
  const [wikiSearching, setWikiSearching] = useState(false);
  const [loadingWikiShip, setLoadingWikiShip] = useState<string | null>(null);

  // Draft Ship state (used in Review mode)
  const [shipName, setShipName] = useState(existingShip?.name || '');
  const [nickname, setNickname] = useState(existingShip?.nickname || '');
  const [manufacturer, setManufacturer] = useState(existingShip?.manufacturer || '');
  const [role, setRole] = useState(existingShip?.role || '');
  const [shipUuid, setShipUuid] = useState<string | undefined>(existingShip?.shipUuid);
  const [replacementFee, setReplacementFee] = useState<string>(
    existingShip?.replacementFee != null ? String(existingShip.replacementFee) : '',
  );
  const [totalItems, setTotalItems] = useState<number | undefined>(existingShip?.totalItems);
  const [cooldownTimer, setCooldownTimer] = useState<string | undefined>(existingShip?.cooldownTimer);
  const [screenshotPreview, setScreenshotPreview] = useState<string | undefined>(
    existingShip?.screenshotUrl || existingShip?.screenshotDataUrl,
  );
  const [items, setItems] = useState<LoadoutItem[]>(existingShip?.items || []);
  const [matchedStock, setMatchedStock] = useState<ShipStockProfile | undefined>(
    existingShip?.shipUuid ? stockCache[existingShip.shipUuid] : undefined,
  );
  const [matchingStock, setMatchingStock] = useState(false);
  const [isPledged, setIsPledged] = useState<boolean>(Boolean(existingShip?.rsiPledge?.inHangar));
  const [pledgeInsurance, setPledgeInsurance] = useState<string>(
    existingShip?.rsiPledge?.insurance || '',
  );
  const [pledgeTouched, setPledgeTouched] = useState(false);

  // Duplicate handling: overwrite an existing ship vs save as a brand-new ship
  const [duplicateAction, setDuplicateAction] = useState<DuplicateAction>('overwrite');
  const [overwriteTargetId, setOverwriteTargetId] = useState<string | null>(
    existingShip?.id || null,
  );

  const fileInputRef = useRef<HTMLInputElement>(null);

  const matchingExistingShips = useMemo(() => {
    if (existingShip) return [existingShip];
    return allShips.filter((s) => {
      if (shipUuid && s.shipUuid && s.shipUuid === shipUuid) return true;
      if (shipName.trim().length >= 3 && shipsMatchSameModel(s.name, shipName)) return true;
      return false;
    });
  }, [existingShip, allShips, shipUuid, shipName]);

  const effectiveOverwriteShip = useMemo(() => {
    if (matchingExistingShips.length === 0) return null;
    if (overwriteTargetId) {
      const found = matchingExistingShips.find((s) => s.id === overwriteTargetId);
      if (found) return found;
    }
    return matchingExistingShips[0];
  }, [matchingExistingShips, overwriteTargetId]);

  const liveDiff = useMemo(() => compareLoadoutToStock(items, matchedStock), [items, matchedStock]);

  const scanSingleLoadoutDataUrl = useCallback(
    async (
      dataUrl: string,
      fileName: string,
      workingStockCache: Record<string, ShipStockProfile>,
      onStepProgress: (p: OcrProgress) => void,
      forcedShip?: TrackedShip | null,
    ): Promise<LoadoutBatchEntry> => {
      const useGemini = ocrEngine === 'gemini' && geminiKey.trim().length > 10;
      const parsed = useGemini
        ? await parseLoadoutWithGeminiVision(dataUrl, geminiKey, onStepProgress)
        : await parseLoadoutScreenshot(dataUrl, onStepProgress);

      const detectedName = forcedShip?.name || parsed.shipName;
      let finalItems = parsed.items;

      onStepProgress({
        stage: 'Fetching factory stock data from Star Citizen Wiki...',
        percent: 94,
      });

      let stock: ShipStockProfile | null =
        forcedShip?.shipUuid && workingStockCache[forcedShip.shipUuid]
          ? workingStockCache[forcedShip.shipUuid]
          : null;

      if (!stock && detectedName && detectedName !== 'Unknown Ship') {
        const cachedMatch = Object.values(workingStockCache).find(
          (p) =>
            shipsMatchSameModel(p.name, detectedName) ||
            p.name.toLowerCase() === detectedName.toLowerCase(),
        );
        if (cachedMatch) {
          stock = cachedMatch;
        } else {
          try {
            stock = await findAndFetchVehicleStock(detectedName);
            if (stock) {
              workingStockCache[stock.uuid] = stock;
              onCacheStock(stock);
            }
          } catch {
            // Non-fatal
          }
        }
      }

      if (stock && !useGemini) {
        finalItems = refineOcrItemsWithStock(finalItems, stock.stockComponents);
      }

      try {
        const scannedCats = Array.from(new Set(finalItems.map((it) => it.category)));
        const catalog = await ensureCategoriesLoaded(scannedCats);
        finalItems = normalizeLoadoutItems(finalItems, catalog, stock?.stockComponents);
      } catch {
        // Non-fatal if offline
      }

      const finalRole =
        parsed.role && parsed.role !== 'Spaceship'
          ? parsed.role
          : forcedShip?.role || stock?.role || 'Spaceship';
      const finalMfr =
        stock?.manufacturer ||
        forcedShip?.manufacturer ||
        inferManufacturerFromName(detectedName);
      const finalUuid = stock?.uuid || forcedShip?.shipUuid;

      const matchedExisting = forcedShip
        ? forcedShip
        : allShips.find(
          (s) =>
            (finalUuid && s.shipUuid && s.shipUuid === finalUuid) ||
            (detectedName.length >= 3 && shipsMatchSameModel(s.name, detectedName)),
        ) || null;

      return {
        id: `batch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        fileName,
        included: true,
        shipName: detectedName,
        nickname: forcedShip?.nickname || matchedExisting?.nickname || '',
        manufacturer: finalMfr,
        role: finalRole,
        shipUuid: finalUuid,
        totalItems: parsed.totalItems,
        replacementFee: parsed.replacementFee,
        cooldownTimer: parsed.cooldownTimer,
        screenshotPreview: parsed.croppedPreviewUrl,
        items: finalItems,
        matchedStock: stock || undefined,
        duplicateAction: 'overwrite',
        overwriteTargetId: matchedExisting?.id || null,
      };
    },
    [allShips, onCacheStock, ocrEngine, geminiKey],
  );

  const processLoadoutFiles = useCallback(
    async (files: File[], appendToBatch = false) => {
      const imageFiles = files.filter((f) => f.type.startsWith('image/'));
      if (imageFiles.length === 0) return;

      setError(null);
      setScanningKind('loadout');
      setMode('scanning');
      setProgress({ stage: 'Preparing screenshots...', percent: 5 });

      const workingStockCache: Record<string, ShipStockProfile> = { ...stockCache };

      // Single-file scan (or rescanning one specific existingShip) opens the detailed single-ship review
      if (!appendToBatch && (existingShip || imageFiles.length === 1)) {
        try {
          const file = imageFiles[0];
          const dataUrl = await readFileAsDataUrl(file);
          const entry = await scanSingleLoadoutDataUrl(
            dataUrl,
            file.name,
            workingStockCache,
            setProgress,
            existingShip,
          );

          setShipName(entry.shipName);
          setRole(entry.role);
          setManufacturer(entry.manufacturer);
          setShipUuid(entry.shipUuid);
          setTotalItems(entry.totalItems);
          setReplacementFee(entry.replacementFee != null ? String(entry.replacementFee) : '');
          setCooldownTimer(entry.cooldownTimer);
          setScreenshotPreview(entry.screenshotPreview);
          setMatchedStock(entry.matchedStock);
          setOverwriteTargetId(entry.overwriteTargetId);
          setItems(entry.items);
          setMode('review');
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Failed to scan screenshot.');
          setMode('choose');
        }
        return;
      }

      // Multi-file batch scan (or appending to an existing batch / upgrading from single review)
      const startingEntries: LoadoutBatchEntry[] = appendToBatch ? [...batchEntries] : [];
      if (appendToBatch && mode === 'review' && startingEntries.length === 0 && shipName.trim()) {
        const feeNum = replacementFee.trim()
          ? parseInt(replacementFee.replace(/[^\d]/g, ''), 10)
          : undefined;
        startingEntries.push({
          id: `batch-promoted-${Date.now()}`,
          fileName: `${shipName.trim()}.png`,
          included: true,
          shipName: shipName.trim(),
          nickname,
          manufacturer: manufacturer || matchedStock?.manufacturer || inferManufacturerFromName(shipName),
          role: role || matchedStock?.role || 'Spaceship',
          shipUuid,
          totalItems,
          replacementFee: feeNum !== undefined && !Number.isNaN(feeNum) ? feeNum : undefined,
          cooldownTimer,
          screenshotPreview,
          items,
          matchedStock,
          duplicateAction,
          overwriteTargetId: effectiveOverwriteShip?.id || null,
        });
      }

      for (let idx = 0; idx < imageFiles.length; idx++) {
        const file = imageFiles[idx];
        const prefix =
          imageFiles.length > 1 ? `Screenshot ${idx + 1} of ${imageFiles.length}: ` : '';
        try {
          const dataUrl = await readFileAsDataUrl(file);
          const entry = await scanSingleLoadoutDataUrl(
            dataUrl,
            file.name,
            workingStockCache,
            (p) =>
              setProgress({
                stage: `${prefix}${p.stage}`,
                percent: Math.round(((idx + p.percent / 100) / imageFiles.length) * 100),
              }),
            null,
          );
          startingEntries.push(entry);
        } catch (err) {
          startingEntries.push({
            id: `batch-err-${Date.now()}-${idx}`,
            fileName: file.name,
            included: false,
            shipName: file.name.replace(/\.[^.]+$/, ''),
            nickname: '',
            manufacturer: 'Unknown Manufacturer',
            role: 'Spaceship',
            items: [],
            duplicateAction: 'new',
            overwriteTargetId: null,
            error: err instanceof Error ? err.message : 'Failed to scan screenshot.',
          });
        }
      }

      setBatchEntries(startingEntries);
      setMode('batch-review');
    },
    [
      existingShip,
      stockCache,
      scanSingleLoadoutDataUrl,
      batchEntries,
      mode,
      shipName,
      nickname,
      manufacturer,
      matchedStock,
      role,
      shipUuid,
      totalItems,
      replacementFee,
      cooldownTimer,
      screenshotPreview,
      items,
      duplicateAction,
      effectiveOverwriteShip,
    ],
  );

  const processAsopFiles = useCallback(
    async (files: File[], appendToExisting = false) => {
      const imageFiles = files.filter((f) => f.type.startsWith('image/'));
      if (imageFiles.length === 0) return;

      setError(null);
      setScanningKind('asop');
      setMode('scanning');
      setProgress({ stage: 'Loading Star Citizen Wiki ship catalog...', percent: 6 });

      let catalog: WikiVehicleSummary[] = [];
      try {
        catalog = await fetchAllVehiclesCatalog();
      } catch {
        // Offline fallback: OCR still runs with cleaned names
      }

      const useGemini = ocrEngine === 'gemini' && geminiKey.trim().length > 10;
      const startingRows: AsopDraftRow[] = appendToExisting ? [...asopRows] : [];
      const startingPreviews: string[] = appendToExisting ? [...asopPreviews] : [];
      let overlapCount = appendToExisting ? asopOverlapSkipped : 0;
      let unmatchedCount = appendToExisting ? asopUnmatchedSkipped : 0;

      try {
        for (let idx = 0; idx < imageFiles.length; idx++) {
          const file = imageFiles[idx];
          const dataUrl = await readFileAsDataUrl(file);
          const prefix =
            imageFiles.length > 1 ? `Screenshot ${idx + 1} of ${imageFiles.length}: ` : '';

          const result = useGemini
            ? await parseAsopWithGeminiVision(dataUrl, geminiKey, catalog, (p) =>
              setProgress({
                stage: `${prefix}${p.stage}`,
                percent: Math.round(((idx + p.percent / 100) / imageFiles.length) * 100),
              }),
            )
            : await parseAsopScreenshot(dataUrl, catalog, (p) =>
              setProgress({
                stage: `${prefix}${p.stage}`,
                percent: Math.round(((idx + p.percent / 100) / imageFiles.length) * 100),
              }),
            );

          unmatchedCount += result.skippedUnmatchedCount || 0;

          if (result.croppedPreviewUrl) {
            startingPreviews.push(result.croppedPreviewUrl);
          }

          for (const ship of result.ships) {
            const alreadyInBatch = startingRows.some(
              (r) =>
                (ship.shipUuid && r.shipUuid && ship.shipUuid === r.shipUuid) ||
                shipsMatchSameModel(r.name, ship.name),
            );
            if (alreadyInBatch) {
              overlapCount++;
              continue;
            }
            startingRows.push({
              ...ship,
              included: true,
            });
          }
        }

        setAsopRows(startingRows);
        setAsopPreviews(startingPreviews);
        setAsopOverlapSkipped(overlapCount);
        setAsopUnmatchedSkipped(unmatchedCount);
        setMode('asop-review');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to scan ASOP screenshot.');
        setMode(appendToExisting && asopRows.length > 0 ? 'asop-review' : 'choose');
      }
    },
    [ocrEngine, geminiKey, asopRows, asopPreviews, asopOverlapSkipped, asopUnmatchedSkipped],
  );

  // Listen for Ctrl+V clipboard screenshot paste anywhere while modal is open
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const canPasteLoadout =
        (mode === 'choose' && startTab === 'screenshot') ||
        mode === 'batch-review' ||
        (mode === 'review' && !existingShip);
      const canPasteAsop = (mode === 'choose' && startTab === 'asop') || mode === 'asop-review';
      if (!canPasteLoadout && !canPasteAsop) return;

      const clipItems = e.clipboardData?.items;
      if (!clipItems) return;
      const pastedImages: File[] = [];
      for (const item of clipItems) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) pastedImages.push(file);
        }
      }
      if (pastedImages.length === 0) return;
      e.preventDefault();

      if (canPasteAsop) {
        void processAsopFiles(pastedImages, mode === 'asop-review');
      } else {
        void processLoadoutFiles(pastedImages, mode === 'batch-review' || mode === 'review');
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [mode, startTab, existingShip, processLoadoutFiles, processAsopFiles]);

  // Debounced Wiki search
  useEffect(() => {
    if (startTab !== 'wiki') return;
    const trimmed = wikiQuery.trim();
    if (trimmed.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setWikiSearching(true);
      try {
        const results = await searchVehicles(trimmed);
        if (!cancelled) setWikiResults(results);
      } catch {
        if (!cancelled) setWikiResults([]);
      } finally {
        if (!cancelled) setWikiSearching(false);
      }
    }, 320);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [wikiQuery, startTab]);

  const handlePickWikiShip = async (result: WikiSearchResult) => {
    setLoadingWikiShip(result.uuid);
    setError(null);
    try {
      const stock = stockCache[result.uuid] || (await fetchVehicleStockByUuid(result.uuid));
      onCacheStock(stock);
      setMatchedStock(stock);
      setShipUuid(stock.uuid);
      setShipName(stock.name);
      setManufacturer(stock.manufacturer);
      setRole(stock.role);
      setItems(
        stock.stockComponents
          .filter((sc) => sc.category !== 'Docking Collar' && sc.category !== 'Misc')
          .map((sc, idx) => ({
            id: `wiki-${Date.now()}-${idx}`,
            name: sc.name,
            quantity: sc.quantity,
            category: sc.category,
            rawType: sc.rawType,
          })),
      );
      setMode('review');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not fetch ship stock data.');
    } finally {
      setLoadingWikiShip(null);
    }
  };

  const handleLookupStockForDraft = async () => {
    if (!shipName.trim()) return;
    setMatchingStock(true);
    setError(null);
    try {
      const stock = await findAndFetchVehicleStock(shipName.trim());
      if (!stock) {
        setError(`Could not find "${shipName}" on Star Citizen Wiki. Try simplifying the ship name.`);
      } else {
        onCacheStock(stock);
        setMatchedStock(stock);
        setShipUuid(stock.uuid);
        setManufacturer(stock.manufacturer);
        if (!role || role === 'Spaceship') setRole(stock.role);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Wiki lookup failed.');
    } finally {
      setMatchingStock(false);
    }
  };

  const updateRow = (id: string, patch: Partial<LoadoutItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  const deleteRow = (id: string) => {
    setItems((prev) => prev.filter((it) => it.id !== id));
  };

  const addEmptyRow = () => {
    setItems((prev) => [
      {
        id: `manual-${Date.now()}`,
        name: '',
        quantity: 1,
        category: 'Weapon',
      },
      ...prev,
    ]);
  };

  const handleSave = () => {
    const cleanItems = items.filter((it) => it.name.trim().length > 0);
    const feeNum = replacementFee.trim()
      ? parseInt(replacementFee.replace(/[^\d]/g, ''), 10)
      : undefined;

    const now = new Date().toISOString();
    const shouldOverwrite =
      matchingExistingShips.length > 0 && duplicateAction === 'overwrite' && effectiveOverwriteShip;
    const targetBase = shouldOverwrite ? effectiveOverwriteShip : null;

    const finalName = shipName.trim() || 'Unnamed Ship';
    const finalId = targetBase ? targetBase.id : `ship-${Date.now()}`;
    const finalSlug =
      targetBase?.slug || generateUniqueSlug(finalName, allShips, targetBase?.id);

    const preservedNotes = targetBase?.notes?.startsWith('Imported from ASOP')
      ? undefined
      : targetBase?.notes;

    const isNewDataUrl = Boolean(screenshotPreview && screenshotPreview.startsWith('data:'));

    const effectivePledged = pledgeTouched
      ? isPledged
      : Boolean(targetBase?.rsiPledge?.inHangar || isPledged);
    const effectiveInsurance = pledgeTouched
      ? pledgeInsurance.trim() || undefined
      : pledgeInsurance.trim() || targetBase?.rsiPledge?.insurance || undefined;

    const resolvedPledge = effectivePledged
      ? {
          pledgeId: targetBase?.rsiPledge?.pledgeId || `manual-${finalId}`,
          pledgeName: targetBase?.rsiPledge?.pledgeName || finalName,
          shipTitle: targetBase?.rsiPledge?.shipTitle || finalName,
          manufacturer:
            targetBase?.rsiPledge?.manufacturer ||
            manufacturer.trim() ||
            matchedStock?.manufacturer ||
            undefined,
          insurance: effectiveInsurance,
          pledgeDate: targetBase?.rsiPledge?.pledgeDate,
          meltValue: targetBase?.rsiPledge?.meltValue,
          syncedAt: now,
          inHangar: true,
        }
      : undefined;

    const saved: TrackedShip = {
      id: finalId,
      slug: finalSlug,
      shipUuid,
      name: finalName,
      nickname: nickname.trim() || targetBase?.nickname || undefined,
      manufacturer: manufacturer.trim() || matchedStock?.manufacturer || 'Unknown Manufacturer',
      role: role.trim() || matchedStock?.role || 'Spaceship',
      totalItems: totalItems ?? cleanItems.reduce((sum, it) => sum + it.quantity, 0),
      replacementFee: feeNum !== undefined && !Number.isNaN(feeNum) ? feeNum : undefined,
      cooldownTimer,
      savedAt: targetBase?.savedAt || now,
      updatedAt: now,
      loadoutUpdated: true,
      screenshotDataUrl: isNewDataUrl ? screenshotPreview : targetBase?.screenshotDataUrl,
      screenshotUrl: isNewDataUrl ? targetBase?.screenshotUrl : screenshotPreview || targetBase?.screenshotUrl,
      screenshotStoragePath: targetBase?.screenshotStoragePath,
      rsiPledge: resolvedPledge,
      notes: preservedNotes,
      items: cleanItems,
    };

    onSaveShip(saved);
  };

  // Evaluate each ASOP row against the user's current hangar (skipping duplicates automatically)
  const asopRowsWithStatus = useMemo(() => {
    const seenNewNames: string[] = [];
    return asopRows.map((row) => {
      const trimmedName = row.name.trim();
      const matchedAccountShip =
        trimmedName.length >= 2
          ? allShips.find(
            (s) =>
              (row.shipUuid && s.shipUuid && row.shipUuid === s.shipUuid) ||
              shipsMatchSameModel(s.name, trimmedName),
          )
          : undefined;

      const isDuplicateInBatch =
        !matchedAccountShip &&
        trimmedName.length >= 2 &&
        seenNewNames.some((prev) => shipsMatchSameModel(prev, trimmedName));

      if (!matchedAccountShip && !isDuplicateInBatch && trimmedName.length >= 2) {
        seenNewNames.push(trimmedName);
      }

      return {
        row,
        matchedAccountShip,
        isDuplicateInBatch,
        isDuplicate: Boolean(matchedAccountShip || isDuplicateInBatch),
      };
    });
  }, [asopRows, allShips]);

  const asopNewSelectedCount = useMemo(
    () =>
      asopRowsWithStatus.filter(
        (entry) => !entry.isDuplicate && entry.row.included && entry.row.name.trim().length >= 2,
      ).length,
    [asopRowsWithStatus],
  );

  const asopDuplicateCount = useMemo(
    () => asopRowsWithStatus.filter((entry) => entry.isDuplicate).length,
    [asopRowsWithStatus],
  );

  const updateAsopRow = (id: string, patch: Partial<AsopDraftRow>) => {
    setAsopRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const deleteAsopRow = (id: string) => {
    setAsopRows((prev) => prev.filter((r) => r.id !== id));
  };

  const addEmptyAsopRow = () => {
    setAsopRows((prev) => [
      ...prev,
      {
        id: `asop-manual-${Date.now()}`,
        name: '',
        rawOcrName: '',
        role: 'Spaceship',
        confidence: 100,
        included: true,
      },
    ]);
  };

  const handleSaveAsopBulk = () => {
    const now = new Date().toISOString();
    const toAdd: TrackedShip[] = [];
    const workingFleet = [...allShips];

    for (let i = 0; i < asopRowsWithStatus.length; i++) {
      const { row, isDuplicate } = asopRowsWithStatus[i];
      const finalName = row.name.trim();
      if (isDuplicate || !row.included || finalName.length < 2) continue;

      const slug = generateUniqueSlug(finalName, workingFleet);
      const newShip: TrackedShip = {
        id: `ship-asop-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        slug,
        shipUuid: row.shipUuid,
        name: finalName,
        manufacturer: row.manufacturer || inferManufacturerFromName(finalName),
        role: row.role.trim() || 'Spaceship',
        savedAt: now,
        updatedAt: now,
        loadoutUpdated: false,
        notes: 'Imported from ASOP Fleet Manager — upload an insurance screenshot to update loadout.',
        items: [],
      };
      toAdd.push(newShip);
      workingFleet.push(newShip);
    }

    if (onSaveShipsBulk) {
      onSaveShipsBulk(toAdd, asopDuplicateCount + asopOverlapSkipped);
    } else if (toAdd.length > 0) {
      for (const s of toAdd) onSaveShip(s);
    } else {
      onClose();
    }
  };

  // Batch insurance loadout review helpers
  const batchEntriesWithMeta = useMemo(() => {
    const seenBatchEntries: LoadoutBatchEntry[] = [];
    return batchEntries.map((entry) => {
      const matchingExisting = allShips.filter((s) => {
        if (entry.shipUuid && s.shipUuid && entry.shipUuid === s.shipUuid) return true;
        if (entry.shipName.trim().length >= 3 && shipsMatchSameModel(s.name, entry.shipName)) {
          return true;
        }
        return false;
      });
      const earlierBatchMatch =
        entry.included && !entry.error && entry.shipName.trim().length >= 3
          ? seenBatchEntries.find(
            (prev) =>
              (entry.shipUuid && prev.shipUuid && entry.shipUuid === prev.shipUuid) ||
              shipsMatchSameModel(prev.shipName, entry.shipName),
          ) || null
          : null;

      if (entry.included && !entry.error && entry.shipName.trim().length >= 3) {
        seenBatchEntries.push(entry);
      }

      const overwriteTarget =
        matchingExisting.find((s) => s.id === entry.overwriteTargetId) ||
        matchingExisting[0] ||
        null;
      const diff = compareLoadoutToStock(entry.items, entry.matchedStock);
      const upgradedCount = diff.diffs.filter(
        (d) =>
          d.item.category !== 'Livery' &&
          (d.status === 'upgraded' || d.status === 'partial' || d.status === 'added'),
      ).length;
      const willUpdate = Boolean(
        (matchingExisting.length > 0 && entry.duplicateAction === 'overwrite' && overwriteTarget) ||
        (earlierBatchMatch && entry.duplicateAction === 'overwrite'),
      );
      return {
        entry,
        matchingExisting,
        earlierBatchMatch,
        overwriteTarget,
        diff,
        upgradedCount,
        willUpdate,
      };
    });
  }, [batchEntries, allShips]);

  const batchSelectedSummary = useMemo(() => {
    let total = 0;
    let updates = 0;
    let added = 0;
    for (const m of batchEntriesWithMeta) {
      if (!m.entry.included || m.entry.error || !m.entry.shipName.trim()) continue;
      total++;
      if (m.willUpdate) updates++;
      else added++;
    }
    return { total, updates, added };
  }, [batchEntriesWithMeta]);

  const updateBatchEntry = (id: string, patch: Partial<LoadoutBatchEntry>) => {
    setBatchEntries((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  };

  const deleteBatchEntry = (id: string) => {
    setBatchEntries((prev) => prev.filter((e) => e.id !== id));
    if (expandedBatchId === id) setExpandedBatchId(null);
  };

  const updateBatchItem = (entryId: string, itemId: string, patch: Partial<LoadoutItem>) => {
    setBatchEntries((prev) =>
      prev.map((e) =>
        e.id === entryId
          ? { ...e, items: e.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)) }
          : e,
      ),
    );
  };

  const deleteBatchItem = (entryId: string, itemId: string) => {
    setBatchEntries((prev) =>
      prev.map((e) =>
        e.id === entryId ? { ...e, items: e.items.filter((it) => it.id !== itemId) } : e,
      ),
    );
  };

  const handleMatchStockForBatchEntry = async (entry: LoadoutBatchEntry) => {
    if (!entry.shipName.trim()) return;
    setBatchMatchingId(entry.id);
    setError(null);
    try {
      const stock = await findAndFetchVehicleStock(entry.shipName.trim());
      if (!stock) {
        setError(`Could not find "${entry.shipName}" on Star Citizen Wiki.`);
      } else {
        onCacheStock(stock);
        updateBatchEntry(entry.id, {
          matchedStock: stock,
          shipUuid: stock.uuid,
          manufacturer: stock.manufacturer,
          role: !entry.role || entry.role === 'Spaceship' ? stock.role : entry.role,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Wiki lookup failed.');
    } finally {
      setBatchMatchingId(null);
    }
  };

  const handleSaveBatchLoadouts = () => {
    const now = new Date().toISOString();
    const workingFleet = [...allShips];
    const savedShips: TrackedShip[] = [];

    for (let idx = 0; idx < batchEntriesWithMeta.length; idx++) {
      const { entry, overwriteTarget, willUpdate } = batchEntriesWithMeta[idx];
      if (!entry.included || entry.error || !entry.shipName.trim()) continue;

      const cleanItems = entry.items.filter((it) => it.name.trim().length > 0);
      const finalName = entry.shipName.trim();

      // If overwriting, prefer explicit existing target, or reuse an earlier ship of the same model saved in this batch
      const batchModelMatch =
        !overwriteTarget && entry.duplicateAction === 'overwrite'
          ? workingFleet.find(
            (s) =>
              (entry.shipUuid && s.shipUuid && entry.shipUuid === s.shipUuid) ||
              shipsMatchSameModel(s.name, finalName),
          ) || null
          : null;
      const targetBase = willUpdate ? overwriteTarget || batchModelMatch : null;
      const finalId = targetBase
        ? targetBase.id
        : `ship-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
      const finalSlug =
        targetBase?.slug || generateUniqueSlug(finalName, workingFleet, targetBase?.id);
      const preservedNotes = targetBase?.notes?.startsWith('Imported from ASOP')
        ? undefined
        : targetBase?.notes;

      const isNewBulkDataUrl = Boolean(
        entry.screenshotPreview && entry.screenshotPreview.startsWith('data:'),
      );

      const saved: TrackedShip = {
        id: finalId,
        slug: finalSlug,
        shipUuid: entry.shipUuid,
        name: finalName,
        nickname: entry.nickname.trim() || targetBase?.nickname || undefined,
        manufacturer:
          entry.manufacturer.trim() ||
          entry.matchedStock?.manufacturer ||
          inferManufacturerFromName(finalName),
        role: entry.role.trim() || entry.matchedStock?.role || 'Spaceship',
        totalItems: entry.totalItems ?? cleanItems.reduce((sum, it) => sum + it.quantity, 0),
        replacementFee: entry.replacementFee,
        cooldownTimer: entry.cooldownTimer,
        savedAt: targetBase?.savedAt || now,
        updatedAt: now,
        loadoutUpdated: true,
        screenshotDataUrl: isNewBulkDataUrl
          ? entry.screenshotPreview
          : targetBase?.screenshotDataUrl,
        screenshotUrl: isNewBulkDataUrl
          ? targetBase?.screenshotUrl
          : entry.screenshotPreview || targetBase?.screenshotUrl,
        screenshotStoragePath: targetBase?.screenshotStoragePath,
        rsiPledge: targetBase?.rsiPledge,
        notes: preservedNotes,
        items: cleanItems,
      };

      const savedIdx = savedShips.findIndex((s) => s.id === saved.id);
      if (savedIdx >= 0) savedShips[savedIdx] = saved;
      else savedShips.push(saved);

      const existingIdx = workingFleet.findIndex((s) => s.id === saved.id);
      if (existingIdx >= 0) workingFleet[existingIdx] = saved;
      else workingFleet.push(saved);
    }

    if (onSaveLoadoutsBulk) {
      onSaveLoadoutsBulk(savedShips);
    } else if (savedShips.length > 0) {
      for (const s of savedShips) onSaveShip(s);
    } else {
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-fd-charcoal/75 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-2xl dark:border-fd-steel dark:bg-fd-carbon">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 sm:px-8 dark:border-fd-steel">
          <div>
            <h2 className="font-display text-xl font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
              {existingShip
                ? `Update ${existingShip.name}`
                : mode === 'batch-review'
                  ? `Review ${batchEntries.length} Scanned Loadout ${batchEntries.length === 1 ? 'Screenshot' : 'Screenshots'}`
                  : mode === 'asop-review' || startTab === 'asop'
                    ? 'Import Ships from ASOP Fleet Manager'
                    : 'Add Ships to Hangar'}
            </h2>
            <p className="text-xs sm:text-sm text-fd-khaki-dark dark:text-fd-khaki">
              {mode === 'review'
                ? 'Review detected items — upgrades are highlighted automatically against Wiki stock.'
                : mode === 'batch-review'
                  ? 'Existing ships (including Not Updated ASOP ships) update automatically; click any ship to inspect or edit components.'
                  : mode === 'asop-review'
                    ? 'Only verified Star Citizen ships are imported (as Not Updated). Duplicates and unreadable OCR lines are skipped.'
                    : 'Drop one or many insurance Loadout Estimate screenshots, bulk-import from ASOP Fleet Manager, or pick from the Wiki.'}
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-[4px] p-2 text-fd-khaki transition hover:bg-fd-cream-subtle hover:text-fd-charcoal dark:hover:bg-fd-steel dark:hover:text-fd-cream cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-8">
          {error && (
            <div className="mb-5 rounded-[4px] border border-fd-vermilion/50 border-l-4 border-l-fd-vermilion bg-fd-vermilion/10 px-4 py-3 text-sm text-fd-vermilion dark:text-fd-cream">
              {error}
            </div>
          )}

          {mode === 'choose' && (
            <div className="space-y-6">
              {!existingShip && (
                <div className="inline-flex flex-wrap rounded-[4px] border border-slate-200 bg-fd-cream-subtle p-1 dark:border-fd-steel dark:bg-fd-charcoal">
                  <button
                    onClick={() => setStartTab('screenshot')}
                    className={`inline-flex items-center gap-2 rounded-[3px] px-4 py-2 font-display text-xs font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${startTab === 'screenshot'
                        ? 'bg-fd-vermilion text-fd-cream shadow-xs'
                        : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                      }`}
                  >
                    <Camera className="h-4 w-4" />
                    Insurance Loadout
                  </button>
                  <button
                    onClick={() => setStartTab('asop')}
                    className={`inline-flex items-center gap-2 rounded-[3px] px-4 py-2 font-display text-xs font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${startTab === 'asop'
                        ? 'bg-fd-vermilion text-fd-cream shadow-xs'
                        : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                      }`}
                  >
                    <Layers className="h-4 w-4" />
                    ASOP Fleet List
                  </button>
                  <button
                    onClick={() => setStartTab('wiki')}
                    className={`inline-flex items-center gap-2 rounded-[3px] px-4 py-2 font-display text-xs font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${startTab === 'wiki'
                        ? 'bg-fd-vermilion text-fd-cream shadow-xs'
                        : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                      }`}
                  >
                    <Search className="h-4 w-4" />
                    Pick Ship from Wiki
                  </button>
                </div>
              )}

              {startTab === 'screenshot' || startTab === 'asop' ? (
                <div className="space-y-4">
                  {/* OCR Engine Bar */}
                  <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-800/50">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        OCR Engine:
                      </span>
                      <button
                        type="button"
                        onClick={() => setOcrEngine('local')}
                        className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${ocrEngine === 'local'
                            ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                            : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-700'
                          }`}
                      >
                        Local OCR (Free, Offline)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOcrEngine('gemini');
                          if (!geminiKey.trim()) setShowKeyInput(true);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${ocrEngine === 'gemini'
                            ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                            : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-700'
                          }`}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        AI Vision — Gemini Flash (Best for glare/dust)
                      </button>
                    </div>

                    {ocrEngine === 'gemini' && (
                      <button
                        type="button"
                        onClick={() => setShowKeyInput((v) => !v)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 hover:underline dark:text-indigo-400 cursor-pointer"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        {geminiKey.trim() ? 'API Key Saved (Change)' : 'Add Free Gemini Key'}
                      </button>
                    )}
                  </div>

                  {ocrEngine === 'gemini' && (showKeyInput || !geminiKey.trim()) && (
                    <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 space-y-2.5 dark:border-indigo-500/30 dark:bg-indigo-500/10">
                      <div className="text-sm font-semibold text-indigo-950 dark:text-indigo-200">
                        Paste a free Google Gemini API key (kept for this browser session by default)
                      </div>
                      <p className="text-xs text-indigo-800/80 dark:text-indigo-300/80">
                        Get a free key at{' '}
                        <a
                          href="https://aistudio.google.com/apikey"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold underline"
                        >
                          aistudio.google.com/apikey
                        </a>{' '}
                        — sent via <code className="font-mono">x-goog-api-key</code> header directly
                        to Google. Restrict your key to the Generative Language API in Google AI
                        Studio.
                      </p>
                      <div className="flex gap-2">
                        <input
                          type="password"
                          value={geminiKey}
                          onChange={(e) => {
                            setGeminiKey(e.target.value);
                            saveGeminiApiKey(e.target.value, rememberGeminiKey);
                          }}
                          placeholder="AIza..."
                          className="flex-1 rounded-xl border border-indigo-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                        {geminiKey.trim() && (
                          <button
                            type="button"
                            onClick={() => setShowKeyInput(false)}
                            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                          >
                            Done
                          </button>
                        )}
                      </div>
                      <label className="flex items-center gap-2 text-xs text-indigo-900/80 dark:text-indigo-300/80 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rememberGeminiKey}
                          onChange={(e) => {
                            const next = e.target.checked;
                            setRememberGeminiKey(next);
                            saveGeminiApiKey(geminiKey, next);
                          }}
                          className="h-3.5 w-3.5 rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <span>Remember key in localStorage on this device (unchecked = session only)</span>
                      </label>
                    </div>
                  )}

                  {startTab === 'screenshot' ? (
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragActive(true);
                      }}
                      onDragLeave={() => setDragActive(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragActive(false);
                        const dropped = Array.from(e.dataTransfer.files || []).filter((f) =>
                          f.type.startsWith('image/'),
                        );
                        if (dropped.length > 0) {
                          void processLoadoutFiles(dropped, false);
                        }
                      }}
                      onClick={() => fileInputRef.current?.click()}
                      className={`flex flex-col items-center justify-center rounded-3xl border-2 border-dashed px-6 py-14 text-center transition cursor-pointer ${dragActive
                          ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-500/10'
                          : 'border-slate-300 bg-slate-50/60 hover:border-amber-400 hover:bg-amber-50/30 dark:border-slate-700 dark:bg-slate-800/40 dark:hover:border-amber-500/60 dark:hover:bg-amber-500/5'
                        }`}
                    >
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        multiple={!existingShip}
                        className="hidden"
                        onChange={(e) => {
                          const picked = Array.from(e.target.files || []);
                          if (picked.length > 0) void processLoadoutFiles(picked, false);
                          e.target.value = '';
                        }}
                      />
                      <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
                        <Upload className="h-8 w-8" />
                      </div>
                      <h3 className="text-xl font-bold text-slate-900 dark:text-white">
                        {existingShip
                          ? `Drop your ${existingShip.name} Loadout Estimate screenshot here`
                          : 'Drop one or more Loadout Estimate screenshots here'}
                      </h3>
                      <p className="mt-2 max-w-xl text-base text-slate-500 dark:text-slate-400">
                        {existingShip ? (
                          <>
                            Click to browse your screenshots folder, drag and drop an image, or press{' '}
                            <kbd className="rounded-lg border border-slate-300 bg-white px-2 py-0.5 text-sm font-semibold text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200">
                              Ctrl + V
                            </kbd>{' '}
                            to paste from your clipboard.
                          </>
                        ) : (
                          <>
                            Select or drop as many ship Loadout Estimate screenshots at once as you
                            like, or press{' '}
                            <kbd className="rounded-lg border border-slate-300 bg-white px-2 py-0.5 text-sm font-semibold text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200">
                              Ctrl + V
                            </kbd>
                            . Matching ships in your hangar (including <strong>Not Updated</strong>{' '}
                            ASOP ships) update automatically.
                          </>
                        )}
                      </p>
                      <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-sm text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 border border-slate-200 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300">
                          <ClipboardPaste className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                          {ocrEngine === 'gemini' && geminiKey.trim()
                            ? 'Using Gemini Flash AI Vision'
                            : 'Using local glare-adaptive OCR'}
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 border border-slate-200 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300">
                          <Sparkles className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                          {existingShip
                            ? 'Auto-compares vs Star Citizen Wiki stock'
                            : 'Multi-ship batch upload & Wiki stock matching'}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragActive(true);
                      }}
                      onDragLeave={() => setDragActive(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragActive(false);
                        const dropped = Array.from(e.dataTransfer.files || []).filter((f) =>
                          f.type.startsWith('image/'),
                        );
                        if (dropped.length > 0) {
                          void processAsopFiles(dropped, false);
                        }
                      }}
                      onClick={() => asopFileInputRef.current?.click()}
                      className={`flex flex-col items-center justify-center rounded-3xl border-2 border-dashed px-6 py-14 text-center transition cursor-pointer ${dragActive
                          ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-500/10'
                          : 'border-slate-300 bg-slate-50/60 hover:border-amber-400 hover:bg-amber-50/30 dark:border-slate-700 dark:bg-slate-800/40 dark:hover:border-amber-500/60 dark:hover:bg-amber-500/5'
                        }`}
                    >
                      <input
                        ref={asopFileInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          const picked = Array.from(e.target.files || []);
                          if (picked.length > 0) void processAsopFiles(picked, false);
                          e.target.value = '';
                        }}
                      />
                      <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
                        <Layers className="h-8 w-8" />
                      </div>
                      <h3 className="text-xl font-bold text-slate-900 dark:text-white">
                        Drop one or more ASOP Fleet Manager screenshots here
                      </h3>
                      <p className="mt-2 max-w-xl text-base text-slate-500 dark:text-slate-400">
                        Select multiple scrolled Fleet Manager captures at once, drag and drop, or press{' '}
                        <kbd className="rounded-lg border border-slate-300 bg-white px-2 py-0.5 text-sm font-semibold text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200">
                          Ctrl + V
                        </kbd>
                        . Each unique line adds one ship as <strong>Not Updated</strong>; ships already in
                        your account are skipped automatically.
                      </p>
                      <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-sm text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 border border-slate-200 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300">
                          <ClipboardPaste className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                          Multi-screenshot batch &amp; overlap deduplication
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 border border-slate-200 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300">
                          <Sparkles className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                          Auto-matches ship names against Star Citizen Wiki
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
                    <input
                      type="text"
                      value={wikiQuery}
                      onChange={(e) => {
                        const val = e.target.value;
                        setWikiQuery(val);
                        if (val.trim().length < 2) setWikiResults([]);
                      }}
                      placeholder="Type any Star Citizen ship (e.g. Cutlass Black, Corsair, Vulture, Prospector)..."
                      className="w-full rounded-2xl border border-slate-300 bg-white py-3.5 pl-12 pr-4 text-base text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-4 focus:ring-amber-500/10 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:placeholder:text-slate-500"
                      autoFocus
                    />
                  </div>

                  {wikiSearching && (
                    <div className="flex items-center gap-2 py-4 text-sm text-slate-500 dark:text-slate-400">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Searching api.star-citizen.wiki...
                    </div>
                  )}

                  {!wikiSearching && wikiResults.length > 0 && (
                    <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                      {wikiResults.map((v) => (
                        <button
                          key={v.uuid}
                          onClick={() => handlePickWikiShip(v)}
                          disabled={loadingWikiShip !== null}
                          className="flex w-full items-center justify-between px-5 py-4 text-left transition hover:bg-amber-50/50 dark:hover:bg-slate-800/80 cursor-pointer disabled:opacity-60"
                        >
                          <div>
                            <div className="text-base font-semibold text-slate-900 dark:text-white">
                              {v.name}
                            </div>
                            <div className="text-sm text-slate-500 dark:text-slate-400">
                              {v.role} · {v.manufacturer}
                            </div>
                          </div>
                          {loadingWikiShip === v.uuid ? (
                            <Loader2 className="h-5 w-5 animate-spin text-amber-600 dark:text-amber-400" />
                          ) : (
                            <span className="rounded-xl bg-slate-100 px-3.5 py-1.5 text-sm font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                              Load Stock
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}

                  {!wikiSearching && wikiQuery.trim().length >= 2 && wikiResults.length === 0 && (
                    <p className="py-6 text-center text-base text-slate-500 dark:text-slate-400">
                      No ships found for “{wikiQuery}”. Try another name.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {mode === 'scanning' && (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
                <Loader2 className="h-8 w-8 animate-spin" />
              </div>
              <h3 className="text-xl font-bold text-slate-900 dark:text-white">
                {scanningKind === 'asop'
                  ? 'Scanning ASOP Fleet Manager'
                  : 'Reading your Loadout Estimate'}
              </h3>
              <p className="mt-2 text-base text-slate-500 dark:text-slate-400">{progress.stage}</p>
              <div className="mt-6 h-2.5 w-full max-w-sm overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-amber-500 transition-all duration-300"
                  style={{ width: `${Math.max(8, progress.percent)}%` }}
                />
              </div>
            </div>
          )}

          {mode === 'asop-review' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Left side: ASOP Screenshot Thumbnails + Add More */}
              <div className="lg:col-span-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                    Scanned ASOP Captures ({asopPreviews.length})
                  </span>
                </div>

                {asopPreviews.length > 0 && (
                  <div className="max-h-[38vh] space-y-2.5 overflow-y-auto pr-1">
                    {asopPreviews.map((src, idx) => (
                      <div
                        key={idx}
                        className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 p-1.5 dark:border-slate-800"
                      >
                        <img
                          src={src}
                          alt={`ASOP capture ${idx + 1}`}
                          className="w-full rounded-xl object-contain"
                        />
                      </div>
                    ))}
                  </div>
                )}

                <input
                  ref={asopMoreInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const picked = Array.from(e.target.files || []);
                    if (picked.length > 0) void processAsopFiles(picked, true);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => asopMoreInputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    const dropped = Array.from(e.dataTransfer.files || []).filter((f) =>
                      f.type.startsWith('image/'),
                    );
                    if (dropped.length > 0) void processAsopFiles(dropped, true);
                  }}
                  className={`flex w-full flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed px-4 py-4 text-center text-sm font-medium transition cursor-pointer ${dragActive
                      ? 'border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200'
                      : 'border-slate-300 bg-slate-50/70 text-slate-600 hover:border-amber-400 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-300 dark:hover:border-amber-500/60 dark:hover:text-white'
                    }`}
                >
                  <Upload className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  <span>Add another ASOP screenshot</span>
                  <span className="text-xs font-normal text-slate-400 dark:text-slate-500">
                    Click, drop, or press Ctrl + V
                  </span>
                </button>
              </div>

              {/* Right side: Detected Unique Ships List */}
              <div className="lg:col-span-8 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50/80 px-4 py-3.5 dark:border-slate-800 dark:bg-slate-800/50">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-300">
                      {asopNewSelectedCount} new {asopNewSelectedCount === 1 ? 'ship' : 'ships'} to add
                    </span>
                    {asopDuplicateCount > 0 && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-200/80 px-3 py-1 font-medium text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                        {asopDuplicateCount} already in hangar (skipped)
                      </span>
                    )}
                    {asopOverlapSkipped > 0 && (
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        · {asopOverlapSkipped} duplicate scroll{' '}
                        {asopOverlapSkipped === 1 ? 'row' : 'rows'} merged
                      </span>
                    )}
                    {asopUnmatchedSkipped > 0 && (
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        · {asopUnmatchedSkipped} unmatched OCR{' '}
                        {asopUnmatchedSkipped === 1 ? 'line' : 'lines'} skipped
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={addEmptyAsopRow}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Ship Manually
                  </button>
                </div>

                {asopRowsWithStatus.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    No ships were detected in this capture. Make sure the ASOP Fleet Manager table is
                    visible, or try switching to Gemini Vision AI OCR.
                  </div>
                ) : (
                  <div className="max-h-[46vh] space-y-2 overflow-y-auto pr-1">
                    {asopRowsWithStatus.map(({ row, matchedAccountShip, isDuplicateInBatch, isDuplicate }) => (
                      <div
                        key={row.id}
                        className={`flex flex-wrap items-center gap-2.5 rounded-xl border p-3 sm:flex-nowrap ${isDuplicate
                            ? 'border-slate-200/80 bg-slate-50/80 opacity-75 dark:border-slate-800 dark:bg-slate-800/30'
                            : row.included
                              ? 'border-amber-200/90 bg-white dark:border-amber-500/30 dark:bg-slate-900'
                              : 'border-slate-200 bg-slate-50/50 opacity-60 dark:border-slate-800 dark:bg-slate-900/40'
                          }`}
                      >
                        <input
                          type="checkbox"
                          checked={!isDuplicate && row.included}
                          disabled={isDuplicate}
                          onChange={(e) => updateAsopRow(row.id, { included: e.target.checked })}
                          className="h-4 w-4 shrink-0 rounded border-slate-300 text-amber-600 focus:ring-amber-500 disabled:cursor-not-allowed dark:border-slate-700 dark:bg-slate-800"
                          title={
                            isDuplicate
                              ? 'Already in your hangar — will be skipped'
                              : 'Include this ship in import'
                          }
                        />

                        <input
                          type="text"
                          value={row.name}
                          onChange={(e) => updateAsopRow(row.id, { name: e.target.value, shipUuid: undefined })}
                          placeholder="Ship name (e.g. RSI Polaris)"
                          className="min-w-[180px] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-semibold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />

                        <input
                          type="text"
                          value={row.role}
                          onChange={(e) => updateAsopRow(row.id, { role: e.target.value })}
                          placeholder="Focus / Role"
                          className="w-40 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        />

                        {matchedAccountShip ? (
                          <span className="shrink-0 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                            In Hangar · Skipped
                          </span>
                        ) : isDuplicateInBatch ? (
                          <span className="shrink-0 rounded-full bg-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                            Duplicate · Skipped
                          </span>
                        ) : (
                          <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-300">
                            New · Not Updated
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() => deleteAsopRow(row.id)}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-rose-600 dark:hover:bg-slate-800 dark:hover:text-rose-400 cursor-pointer"
                          title="Remove row"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {mode === 'batch-review' && (
            <div className="space-y-5">
              {/* Top Summary + Add More Screenshots Bar */}
              <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-800/50">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-300">
                    {batchSelectedSummary.total}{' '}
                    {batchSelectedSummary.total === 1 ? 'ship' : 'ships'} ready to load
                  </span>
                  {batchSelectedSummary.updates > 0 && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 font-medium text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                      {batchSelectedSummary.updates} updating existing
                    </span>
                  )}
                  {batchSelectedSummary.added > 0 && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-200/80 px-3 py-1 font-medium text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                      {batchSelectedSummary.added} new
                    </span>
                  )}
                </div>

                <div>
                  <input
                    ref={batchMoreInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      const picked = Array.from(e.target.files || []);
                      if (picked.length > 0) void processLoadoutFiles(picked, true);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => batchMoreInputRef.current?.click()}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragActive(true);
                    }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActive(false);
                      const dropped = Array.from(e.dataTransfer.files || []).filter((f) =>
                        f.type.startsWith('image/'),
                      );
                      if (dropped.length > 0) void processLoadoutFiles(dropped, true);
                    }}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-2xs transition hover:border-amber-400 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-amber-500/60 cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    Add More Loadout Screenshots (or Ctrl + V)
                  </button>
                </div>
              </div>

              {/* Scanned Loadout Cards */}
              <div className="space-y-3">
                {batchEntriesWithMeta.map(
                  ({
                    entry,
                    matchingExisting,
                    earlierBatchMatch,
                    overwriteTarget,
                    diff,
                    upgradedCount,
                    willUpdate,
                  }) => {
                    const isExpanded = expandedBatchId === entry.id;
                    const hasLivery = diff.liveries.length > 0;

                    return (
                      <div
                        key={entry.id}
                        className={`overflow-hidden rounded-2xl border transition ${entry.error
                            ? 'border-rose-200 bg-rose-50/40 dark:border-rose-500/30 dark:bg-rose-500/5'
                            : entry.included
                              ? 'border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900'
                              : 'border-slate-200/70 bg-slate-50/60 opacity-60 dark:border-slate-800 dark:bg-slate-900/40'
                          }`}
                      >
                        <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start">
                          {/* Checkbox + Thumbnail */}
                          <div className="flex items-start gap-3 shrink-0">
                            <input
                              type="checkbox"
                              checked={entry.included && !entry.error}
                              disabled={Boolean(entry.error)}
                              onChange={(e) =>
                                updateBatchEntry(entry.id, { included: e.target.checked })
                              }
                              className="mt-1.5 h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500 dark:border-slate-700 dark:bg-slate-800"
                            />
                            {entry.screenshotPreview && (
                              <div className="h-20 w-28 overflow-hidden rounded-xl border border-slate-200 bg-slate-950 p-1 dark:border-slate-700">
                                <img
                                  src={entry.screenshotPreview}
                                  alt={entry.shipName}
                                  className="h-full w-full rounded-lg object-contain"
                                />
                              </div>
                            )}
                          </div>

                          {/* Main Info */}
                          <div className="min-w-0 flex-1 space-y-2.5">
                            {entry.error ? (
                              <div className="text-sm text-rose-700 dark:text-rose-300">
                                <span className="font-semibold">{entry.fileName}:</span>{' '}
                                {entry.error}
                              </div>
                            ) : (
                              <>
                                <div className="flex flex-wrap items-center gap-2">
                                  <input
                                    type="text"
                                    value={entry.shipName}
                                    onChange={(e) =>
                                      updateBatchEntry(entry.id, {
                                        shipName: e.target.value,
                                        shipUuid: undefined,
                                        matchedStock: undefined,
                                      })
                                    }
                                    placeholder="Ship name"
                                    className="min-w-[200px] flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-base font-bold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                  />

                                  {!entry.matchedStock && (
                                    <button
                                      type="button"
                                      onClick={() => void handleMatchStockForBatchEntry(entry)}
                                      disabled={batchMatchingId === entry.id}
                                      className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
                                    >
                                      {batchMatchingId === entry.id ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        'Match Wiki'
                                      )}
                                    </button>
                                  )}

                                  {matchingExisting.length > 0 || earlierBatchMatch ? (
                                    <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-xs font-semibold dark:bg-slate-800">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateBatchEntry(entry.id, {
                                            duplicateAction: 'overwrite',
                                          })
                                        }
                                        className={`rounded-lg px-2.5 py-1 transition cursor-pointer ${entry.duplicateAction === 'overwrite'
                                            ? 'bg-emerald-600 text-white'
                                            : 'text-slate-600 dark:text-slate-300'
                                          }`}
                                      >
                                        {overwriteTarget
                                          ? overwriteTarget.loadoutUpdated === false
                                            ? 'Update Not Updated'
                                            : 'Overwrite Existing'
                                          : 'Merge Duplicate'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateBatchEntry(entry.id, { duplicateAction: 'new' })
                                        }
                                        className={`rounded-lg px-2.5 py-1 transition cursor-pointer ${entry.duplicateAction === 'new'
                                            ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                                            : 'text-slate-600 dark:text-slate-300'
                                          }`}
                                      >
                                        Save as New
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-300">
                                      New Ship
                                    </span>
                                  )}
                                </div>

                                {/* Stats & Status Pills */}
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  {entry.matchedStock ? (
                                    <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                                      <CheckCircle2 className="h-3.5 w-3.5" />
                                      Wiki matched
                                    </span>
                                  ) : (
                                    <span className="text-amber-700 dark:text-amber-400">
                                      No Wiki baseline
                                    </span>
                                  )}
                                  <span className="text-slate-300 dark:text-slate-700">·</span>
                                  <span className="font-semibold text-amber-800 dark:text-amber-300">
                                    {upgradedCount} upgraded
                                  </span>
                                  <span className="text-slate-500 dark:text-slate-400">
                                    {diff.stockCount} stock
                                  </span>
                                  <span className="text-slate-300 dark:text-slate-700">·</span>
                                  {hasLivery ? (
                                    <span className="inline-flex items-center gap-1 font-semibold text-violet-700 dark:text-violet-300">
                                      <Palette className="h-3 w-3" />
                                      {diff.liveries.map((l) => l.name).join(', ')}
                                    </span>
                                  ) : (
                                    <span className="text-slate-500 dark:text-slate-400">
                                      No livery
                                    </span>
                                  )}
                                  {entry.replacementFee != null && (
                                    <>
                                      <span className="text-slate-300 dark:text-slate-700">·</span>
                                      <span className="text-slate-600 dark:text-slate-300">
                                        {entry.replacementFee.toLocaleString()} aUEC
                                      </span>
                                    </>
                                  )}
                                  {willUpdate && overwriteTarget && (
                                    <>
                                      <span className="text-slate-300 dark:text-slate-700">·</span>
                                      <span className="text-emerald-700 dark:text-emerald-400">
                                        Updating “{overwriteTarget.name}”
                                      </span>
                                    </>
                                  )}
                                </div>
                              </>
                            )}
                          </div>

                          {/* Right Actions */}
                          <div className="flex items-center gap-1.5 shrink-0">
                            {!entry.error && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedBatchId((prev) =>
                                    prev === entry.id ? null : entry.id,
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                              >
                                <span>Items ({entry.items.length})</span>
                                {isExpanded ? (
                                  <ChevronUp className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                )}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => deleteBatchEntry(entry.id)}
                              className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-rose-600 dark:hover:bg-slate-800 dark:hover:text-rose-400 cursor-pointer"
                              title="Remove from batch"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>

                        {/* Collapsible Component Editor */}
                        {isExpanded && !entry.error && (
                          <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-3 space-y-2 dark:border-slate-800 dark:bg-slate-950/40">
                            <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                              {entry.items.map((item) => (
                                <div
                                  key={item.id}
                                  className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-2 sm:flex-nowrap dark:border-slate-800 dark:bg-slate-900"
                                >
                                  <input
                                    type="text"
                                    value={item.name}
                                    onChange={(e) =>
                                      updateBatchItem(entry.id, item.id, { name: e.target.value })
                                    }
                                    className="min-w-[150px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                  />
                                  <input
                                    type="number"
                                    min={1}
                                    max={99}
                                    value={item.quantity}
                                    onChange={(e) =>
                                      updateBatchItem(entry.id, item.id, {
                                        quantity: Math.max(1, parseInt(e.target.value, 10) || 1),
                                      })
                                    }
                                    className="w-14 rounded-lg border border-slate-200 bg-white px-2 py-1 text-center text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                  />
                                  <select
                                    value={item.category}
                                    onChange={(e) =>
                                      updateBatchItem(entry.id, item.id, {
                                        category: e.target.value as ComponentCategory,
                                      })
                                    }
                                    className="w-36 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                  >
                                    {ALL_CATEGORIES.map((cat) => (
                                      <option key={cat} value={cat}>
                                        {cat}
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() => deleteBatchItem(entry.id, item.id)}
                                    className="rounded-lg p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  },
                )}
              </div>
            </div>
          )}

          {mode === 'review' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Left side: Screenshot Reference */}
              {screenshotPreview && (
                <div className="lg:col-span-4 space-y-3">
                  <div className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                    Detected Loadout Panel
                  </div>
                  <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 p-2 dark:border-slate-800">
                    <img
                      src={screenshotPreview}
                      alt="Cropped loadout"
                      className="w-full rounded-xl object-contain"
                    />
                  </div>
                  <button
                    onClick={() => setMode('choose')}
                    className="w-full rounded-xl border border-slate-200 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Scan a different image
                  </button>
                  {!existingShip && (
                    <>
                      <input
                        ref={batchMoreInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          const picked = Array.from(e.target.files || []);
                          if (picked.length > 0) void processLoadoutFiles(picked, true);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => batchMoreInputRef.current?.click()}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-amber-300 bg-amber-50/50 py-2.5 text-sm font-semibold text-amber-900 hover:bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300 cursor-pointer"
                      >
                        <Upload className="h-4 w-4" />
                        Add more screenshots to batch
                      </button>
                    </>
                  )}
                </div>
              )}

              {/* Right side: Spacious Review & Edit */}
              <div className={`${screenshotPreview ? 'lg:col-span-8' : 'lg:col-span-12'} space-y-5`}>
                {/* Duplicate Ship Choice Banner */}
                {matchingExistingShips.length > 0 && (
                  <div className="rounded-2xl border border-amber-300/80 bg-amber-50/70 p-4 space-y-3 dark:border-amber-500/40 dark:bg-amber-500/10">
                    <div className="text-sm font-semibold text-amber-950 dark:text-amber-200">
                      {existingShip
                        ? `Choose whether to overwrite "${existingShip.name}" or save this as a separate ship:`
                        : `You already have ${matchingExistingShips.length === 1 ? 'a' : matchingExistingShips.length} ${shipName || 'matching ship'} in your hangar:`}
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => setDuplicateAction('overwrite')}
                        className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition cursor-pointer ${duplicateAction === 'overwrite'
                            ? 'border-slate-900 bg-white shadow-xs ring-2 ring-slate-900/10 dark:border-amber-400 dark:bg-slate-900 dark:ring-amber-400/20'
                            : 'border-amber-200/80 bg-white/60 hover:bg-white dark:border-slate-700 dark:bg-slate-900/50 dark:hover:bg-slate-900'
                          }`}
                      >
                        <div
                          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${duplicateAction === 'overwrite'
                              ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                              : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                            }`}
                        >
                          <RefreshCw className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 dark:text-white">
                            Overwrite Existing
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            Update your saved loadout with this scan
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setDuplicateAction('new')}
                        className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition cursor-pointer ${duplicateAction === 'new'
                            ? 'border-slate-900 bg-white shadow-xs ring-2 ring-slate-900/10 dark:border-amber-400 dark:bg-slate-900 dark:ring-amber-400/20'
                            : 'border-amber-200/80 bg-white/60 hover:bg-white dark:border-slate-700 dark:bg-slate-900/50 dark:hover:bg-slate-900'
                          }`}
                      >
                        <div
                          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${duplicateAction === 'new'
                              ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                              : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                            }`}
                        >
                          <CopyPlus className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 dark:text-white">
                            Save as New Ship
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            Keep both as separate ships in your hangar
                          </div>
                        </div>
                      </button>
                    </div>

                    {duplicateAction === 'overwrite' && matchingExistingShips.length > 1 && (
                      <div className="pt-1">
                        <label className="mb-1 block text-xs font-semibold text-amber-950 dark:text-amber-200">
                          Which existing ship should be overwritten?
                        </label>
                        <select
                          value={effectiveOverwriteShip?.id || ''}
                          onChange={(e) => setOverwriteTargetId(e.target.value)}
                          className="w-full rounded-xl border border-amber-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        >
                          {matchingExistingShips.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                              {s.nickname ? ` (“${s.nickname}”)` : ''}
                              {s.replacementFee != null
                                ? ` — ${s.replacementFee.toLocaleString()} aUEC`
                                : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {duplicateAction === 'new' && (
                      <div className="pt-1">
                        <label className="mb-1 block text-xs font-semibold text-amber-950 dark:text-amber-200">
                          Optional Nickname / Label (to tell your copies apart)
                        </label>
                        <input
                          type="text"
                          value={nickname}
                          onChange={(e) => setNickname(e.target.value)}
                          placeholder="e.g. Quantanium Build, PvP Loadout, #2"
                          className="w-full rounded-xl border border-amber-300 bg-white px-3.5 py-2 text-base text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:placeholder:text-slate-500"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Ship Summary Inputs */}
                <div className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-2 dark:border-slate-800 dark:bg-slate-800/50">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Ship Name
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={shipName}
                        onChange={(e) => setShipName(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base font-medium text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                      <button
                        onClick={handleLookupStockForDraft}
                        disabled={matchingStock}
                        title="Match against Star Citizen Wiki API"
                        className="shrink-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {matchingStock ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Match'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Replacement Fee (aUEC)
                    </label>
                    <input
                      type="text"
                      value={replacementFee}
                      onChange={(e) => setReplacementFee(e.target.value)}
                      placeholder="e.g. 9133"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>

                  {/* Optional RSI Pledge Status */}
                  <div className="sm:col-span-2 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 dark:border-slate-700 dark:bg-slate-900">
                    <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={
                          pledgeTouched
                            ? isPledged
                            : Boolean(
                                (duplicateAction === 'overwrite' &&
                                  effectiveOverwriteShip?.rsiPledge?.inHangar) ||
                                  isPledged,
                              )
                        }
                        onChange={(e) => {
                          setPledgeTouched(true);
                          setIsPledged(e.target.checked);
                        }}
                        className="h-4 w-4 rounded border-slate-300 accent-amber-600 cursor-pointer"
                      />
                      <Award className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                      <span>RSI Pledged Ship</span>
                    </label>
                    {(pledgeTouched
                      ? isPledged
                      : Boolean(
                          (duplicateAction === 'overwrite' &&
                            effectiveOverwriteShip?.rsiPledge?.inHangar) ||
                            isPledged,
                        )) && (
                      <select
                        value={
                          pledgeTouched
                            ? pledgeInsurance
                            : pledgeInsurance ||
                              (duplicateAction === 'overwrite'
                                ? effectiveOverwriteShip?.rsiPledge?.insurance || ''
                                : '')
                        }
                        onChange={(e) => {
                          setPledgeTouched(true);
                          setIsPledged(true);
                          setPledgeInsurance(e.target.value);
                        }}
                        aria-label="Pledge insurance"
                        className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <option value="">Insurance (optional)</option>
                        <option value="Lifetime Insurance">Lifetime Insurance (LTI)</option>
                        <option value="10 Year Insurance">10 Year Insurance</option>
                        <option value="24 Month Insurance">24 Month Insurance</option>
                        <option value="12 Month Insurance">12 Month Insurance</option>
                        <option value="6 Month Insurance">6 Month Insurance</option>
                        <option value="3 Month Insurance">3 Month Insurance</option>
                      </select>
                    )}
                  </div>

                  <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                    {matchedStock ? (
                      <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="h-4 w-4" />
                        Matched Wiki Stock: {matchedStock.name} ({matchedStock.stockComponents.length}{' '}
                        stock parts)
                      </span>
                    ) : (
                      <span className="text-amber-700 dark:text-amber-400">
                        Not matched to Wiki stock yet — click Match to compare stock vs upgrades.
                      </span>
                    )}
                    {matchedStock && (
                      <span className="font-semibold text-amber-800 dark:text-amber-300">
                        {liveDiff.upgradedCount + liveDiff.addedCount} upgraded · {liveDiff.stockCount}{' '}
                        stock
                      </span>
                    )}
                  </div>
                </div>

                {/* Items List */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                      Components ({items.length})
                    </h3>
                    <button
                      onClick={addEmptyRow}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      <Plus className="h-4 w-4" />
                      Add Row
                    </button>
                  </div>

                  <div className="max-h-[40vh] space-y-2 overflow-y-auto pr-1">
                    {items.map((item) => {
                      const diff = liveDiff.diffs.find((d) => d.item.id === item.id);
                      const isUpgraded =
                        diff?.status === 'upgraded' ||
                        diff?.status === 'partial' ||
                        diff?.status === 'added';

                      return (
                        <div
                          key={item.id}
                          className={`flex flex-wrap items-center gap-2 rounded-xl border p-2.5 sm:flex-nowrap ${item.category === 'Livery'
                              ? 'border-violet-200 bg-violet-50/50 dark:border-violet-500/30 dark:bg-violet-500/10'
                              : isUpgraded
                                ? 'border-amber-200 bg-amber-50/50 dark:border-amber-500/30 dark:bg-amber-500/10'
                                : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                            }`}
                        >
                          <input
                            type="text"
                            value={item.name}
                            onChange={(e) => updateRow(item.id, { name: e.target.value })}
                            placeholder="Component name"
                            className="min-w-[160px] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-base font-medium text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                          />
                          <input
                            type="number"
                            min={1}
                            max={99}
                            value={item.quantity}
                            onChange={(e) =>
                              updateRow(item.id, {
                                quantity: Math.max(1, parseInt(e.target.value, 10) || 1),
                              })
                            }
                            className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-2 text-center text-base text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                          />
                          <select
                            value={item.category}
                            onChange={(e) =>
                              updateRow(item.id, { category: e.target.value as ComponentCategory })
                            }
                            className="w-40 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                          >
                            {ALL_CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>

                          {matchedStock && diff && (
                            <span
                              className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${item.category === 'Livery'
                                  ? 'bg-violet-100 text-violet-900 dark:bg-violet-500/20 dark:text-violet-300'
                                  : isUpgraded
                                    ? 'bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-300'
                                    : diff.status === 'system'
                                      ? 'bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500'
                                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                }`}
                            >
                              {item.category === 'Livery'
                                ? 'Custom Livery'
                                : diff.status === 'upgraded'
                                  ? 'Upgraded'
                                  : diff.status === 'partial'
                                    ? 'Partial'
                                    : diff.status === 'added'
                                      ? 'Added'
                                      : diff.status === 'system'
                                        ? 'System'
                                        : 'Stock'}
                            </span>
                          )}

                          <button
                            onClick={() => deleteRow(item.id)}
                            className="rounded-lg p-2 text-slate-400 hover:bg-white hover:text-rose-600 dark:hover:bg-slate-800 dark:hover:text-rose-400 cursor-pointer"
                            title="Remove row"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        {mode === 'batch-review' && (
          <div className="flex items-center justify-between border-t border-slate-200 bg-fd-cream-subtle/70 px-6 py-4 sm:px-8 dark:border-fd-steel dark:bg-fd-charcoal/70">
            <button
              onClick={onClose}
              className="rounded-[4px] border border-slate-300 bg-fd-cream-card px-4 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={handleSaveBatchLoadouts}
              disabled={batchSelectedSummary.total === 0}
              className="inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-5 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover disabled:opacity-50 cursor-pointer"
            >
              <Check className="h-4 w-4" />
              Save All {batchSelectedSummary.total}{' '}
              {batchSelectedSummary.total === 1 ? 'Ship' : 'Ships'} to Hangar
            </button>
          </div>
        )}

        {mode === 'asop-review' && (
          <div className="flex items-center justify-between border-t border-slate-200 bg-fd-cream-subtle/70 px-6 py-4 sm:px-8 dark:border-fd-steel dark:bg-fd-charcoal/70">
            <button
              onClick={onClose}
              className="rounded-[4px] border border-slate-300 bg-fd-cream-card px-4 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={handleSaveAsopBulk}
              className="inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-5 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover cursor-pointer"
            >
              <Check className="h-4 w-4" />
              {asopNewSelectedCount > 0
                ? `Add ${asopNewSelectedCount} New ${asopNewSelectedCount === 1 ? 'Ship' : 'Ships'} to Hangar`
                : 'Done (All Already in Hangar)'}
            </button>
          </div>
        )}

        {mode === 'review' && (
          <div className="flex items-center justify-between border-t border-slate-200 bg-fd-cream-subtle/70 px-6 py-4 sm:px-8 dark:border-fd-steel dark:bg-fd-charcoal/70">
            <button
              onClick={onClose}
              className="rounded-[4px] border border-slate-300 bg-fd-cream-card px-4 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={!shipName.trim()}
              className="inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-5 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover disabled:opacity-50 cursor-pointer"
            >
              <Check className="h-4 w-4" />
              {matchingExistingShips.length > 0
                ? duplicateAction === 'overwrite'
                  ? `Overwrite ${effectiveOverwriteShip?.nickname || effectiveOverwriteShip?.name || 'Ship'}`
                  : 'Save as New Ship'
                : 'Save to Hangar'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
