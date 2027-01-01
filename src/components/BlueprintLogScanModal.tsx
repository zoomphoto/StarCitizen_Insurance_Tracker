import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileSearch,
  FolderOpen,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import {
  collectLogFilesFromDirectoryHandle,
  formatBlueprintScanAuditReport,
  scanBlueprintFiles,
  type BlueprintLogMatch,
  type BlueprintLogScanResult,
  type BlueprintMatchMethod,
  type BlueprintScanProgress,
  type ScannableLogFile,
} from '../services/blueprintLogScanner';
import type { BlueprintDefinition, OwnedBlueprintEntry, PilotProfile } from '../types';
import { getPilotDisplayName, PILOT_ACCENT_STYLES } from '../services/pilotStyles';

interface BlueprintLogScanModalProps {
  blueprints: BlueprintDefinition[];
  ownedBlueprints: Record<string, OwnedBlueprintEntry>;
  activePilot: PilotProfile;
  pilots: PilotProfile[];
  onApplyMatches: (
    entries: Array<{ blueprintId: string; ownedAt?: string }>,
    scannedAt: string,
    options?: { replaceExisting?: boolean },
  ) => void;
  onClearAllOwned?: () => void;
  onOpenManagePilots?: () => void;
  onQuickAddAlt?: (handle: string) => void;
  onClose: () => void;
}

type AuditFilter = 'all' | 'new' | 'owned' | 'flagged';
type HandleFilter = 'all' | 'unknown' | string;

function matchHasHandle(m: BlueprintLogMatch, handleLower: string): boolean {
  return m.handles.some((h) => h.toLowerCase() === handleLower);
}

function isOtherAccountOnlyMatch(m: BlueprintLogMatch, activeHandleLower: string): boolean {
  if (!activeHandleLower) return false;
  return m.handles.length > 0 && !matchHasHandle(m, activeHandleLower);
}

function isFlaggedMatch(
  m: BlueprintLogMatch,
  hasLiveLogs: boolean,
  activeHandleLower: string,
): boolean {
  if (m.matchMethod === 'prefix-fallback') return true;
  if (m.parseSource !== 'log') return true;
  if (hasLiveLogs && (m.channel === 'PTU' || m.channel === 'EPTU')) return true;
  if (isOtherAccountOnlyMatch(m, activeHandleLower)) return true;
  return false;
}

function matchMethodLabel(method: BlueprintMatchMethod): string {
  switch (method) {
    case 'exact':
      return 'Exact';
    case 'normalized':
      return 'Normalized';
    case 'suffix-stripped':
      return 'Suffix';
    case 'prefix-fallback':
      return 'Prefix Fallback';
  }
}

export function BlueprintLogScanModal({
  blueprints,
  ownedBlueprints,
  activePilot,
  pilots,
  onApplyMatches,
  onClearAllOwned,
  onOpenManagePilots,
  onQuickAddAlt,
  onClose,
}: BlueprintLogScanModalProps) {
  const folderInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);

  const [isScanning, setIsScanning] = useState(false);
  const [progress, setProgress] = useState<BlueprintScanProgress | null>(null);
  const [result, setResult] = useState<BlueprintLogScanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  // Audit & selection state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [auditSearch, setAuditSearch] = useState('');
  const [auditFilter, setAuditFilter] = useState<AuditFilter>('all');
  const [handleFilter, setHandleFilter] = useState<HandleFilter>('all');
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const activeHandle = activePilot.handle.trim();
  const activeHandleLower = activeHandle.toLowerCase();
  const activePilotStyle = PILOT_ACCENT_STYLES[activePilot.accent] || PILOT_ACCENT_STYLES.vermilion;
  const activePilotLabel = getPilotDisplayName(activePilot);

  const configuredHandleSet = useMemo(
    () => new Set(pilots.map((p) => p.handle.trim().toLowerCase()).filter(Boolean)),
    [pilots],
  );

  const blueprintsById = useMemo(
    () => new Map(blueprints.map((b) => [b.id, b])),
    [blueprints],
  );

  const ownedCount = Object.keys(ownedBlueprints).length;

  const initializeSelectionFromResult = (scanRes: BlueprintLogScanResult) => {
    const hasLive = scanRes.channelsDetected.includes('LIVE');
    const initialSelected = new Set<string>();
    const initialExpanded = new Set<string>();

    for (const m of scanRes.matches) {
      // If LIVE logs are present, default-uncheck PTU/EPTU-only entries so they don't pollute LIVE tracking
      const isPtuOnly = hasLive && (m.channel === 'PTU' || m.channel === 'EPTU');
      // If active pilot has a Star Citizen handle set, default-uncheck blueprints seen ONLY on another account
      const isOtherAccountOnly = isOtherAccountOnlyMatch(m, activeHandleLower);
      if (!isPtuOnly && !isOtherAccountOnly) {
        initialSelected.add(m.blueprint.id);
      }
      // Auto-expand fallback matches so the user immediately sees why they matched
      if (m.matchMethod === 'prefix-fallback') {
        initialExpanded.add(m.blueprint.id);
      }
    }

    setSelectedIds(initialSelected);
    setExpandedIds(initialExpanded);
    setAuditSearch('');
    setAuditFilter('all');
    setHandleFilter('all');
  };

  const runScanOnFiles = async (
    files: Array<File | ScannableLogFile>,
    mode: 'directory' | 'files',
  ) => {
    setError(null);
    setResult(null);
    if (files.length === 0) {
      setError(
        mode === 'directory'
          ? 'No Star Citizen .log files found in that folder.'
          : 'No .log, .txt, or .json files found in that selection.',
      );
      return;
    }
    setIsScanning(true);
    setProgress({ scanned: 0, total: files.length, matchesFound: 0 });
    try {
      const scanRes = await scanBlueprintFiles(
        files,
        blueprints,
        (p) => setProgress(p),
        { mode },
      );
      setResult(scanRes);
      initializeSelectionFromResult(scanRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to scan files.');
    } finally {
      setIsScanning(false);
    }
  };

  const handlePickDirectory = async () => {
    const win = window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: 'read' }) => Promise<FileSystemDirectoryHandle>;
    };
    if (typeof win.showDirectoryPicker === 'function') {
      try {
        setError(null);
        const dirHandle = await win.showDirectoryPicker({ mode: 'read' });
        setIsScanning(true);
        setProgress({ scanned: 0, total: 0, matchesFound: 0, currentFile: 'Indexing log files…' });
        const files = await collectLogFilesFromDirectoryHandle(dirHandle);
        await runScanOnFiles(files, 'directory');
        return;
      } catch (err) {
        setIsScanning(false);
        if (err instanceof DOMException && err.name === 'AbortError') return;
        // Fall through to webkitdirectory input on unsupported/blocked picker
      }
    }
    folderInputRef.current?.click();
  };

  const handleFolderInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (list.length > 0) {
      await runScanOnFiles(list, 'directory');
    }
  };

  const handleFilesInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (list.length > 0) {
      await runScanOnFiles(list, 'files');
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const dropped = Array.from(e.dataTransfer.files || []);
    if (dropped.length > 0) {
      await runScanOnFiles(dropped, 'files');
    }
  };

  const hasLiveLogs = Boolean(result?.channelsDetected.includes('LIVE'));
  const hasNonLiveChannels = Boolean(
    result?.channelsDetected.some((c) => c === 'PTU' || c === 'EPTU' || c === 'HOTFIX'),
  );
  const detectedHandles = useMemo(() => result?.detectedHandles ?? [], [result]);
  const otherDetectedHandles = useMemo(
    () =>
      activeHandleLower
        ? detectedHandles.filter((h) => h.handle.toLowerCase() !== activeHandleLower)
        : [],
    [detectedHandles, activeHandleLower],
  );

  const newMatches = useMemo(
    () => (result ? result.matches.filter((m) => !ownedBlueprints[m.blueprint.id]) : []),
    [result, ownedBlueprints],
  );
  const existingMatches = useMemo(
    () => (result ? result.matches.filter((m) => Boolean(ownedBlueprints[m.blueprint.id])) : []),
    [result, ownedBlueprints],
  );
  const flaggedMatches = useMemo(
    () =>
      result ? result.matches.filter((m) => isFlaggedMatch(m, hasLiveLogs, activeHandleLower)) : [],
    [result, hasLiveLogs, activeHandleLower],
  );

  const filteredMatches = useMemo(() => {
    if (!result) return [];
    const q = auditSearch.trim().toLowerCase();
    return result.matches.filter((m) => {
      if (handleFilter === 'unknown' && m.handles.length > 0) return false;
      if (
        handleFilter !== 'all' &&
        handleFilter !== 'unknown' &&
        !matchHasHandle(m, handleFilter.toLowerCase())
      ) {
        return false;
      }
      if (auditFilter === 'new' && ownedBlueprints[m.blueprint.id]) return false;
      if (auditFilter === 'owned' && !ownedBlueprints[m.blueprint.id]) return false;
      if (auditFilter === 'flagged' && !isFlaggedMatch(m, hasLiveLogs, activeHandleLower)) {
        return false;
      }
      if (!q) return true;
      return (
        m.blueprint.name.toLowerCase().includes(q) ||
        m.rawName.toLowerCase().includes(q) ||
        m.sourcePath.toLowerCase().includes(q) ||
        (m.rawLine?.toLowerCase().includes(q) ?? false) ||
        m.channel.toLowerCase().includes(q) ||
        m.matchMethod.toLowerCase().includes(q) ||
        m.handles.some((h) => h.toLowerCase().includes(q))
      );
    });
  }, [result, auditSearch, auditFilter, handleFilter, ownedBlueprints, hasLiveLogs, activeHandleLower]);

  const selectedMatches = useMemo(
    () => (result ? result.matches.filter((m) => selectedIds.has(m.blueprint.id)) : []),
    [result, selectedIds],
  );

  // Blueprints currently owned that would be removed if `replaceExisting` is enabled
  const removedIfReplaced = useMemo(() => {
    if (!result) return [];
    return Object.keys(ownedBlueprints)
      .filter((id) => !selectedIds.has(id))
      .map((id) => blueprintsById.get(id)?.name || id)
      .sort((a, b) => a.localeCompare(b));
  }, [result, ownedBlueprints, selectedIds, blueprintsById]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectFiltered = (checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const m of filteredMatches) {
        if (checked) next.add(m.blueprint.id);
        else next.delete(m.blueprint.id);
      }
      return next;
    });
  };

  const handleExcludeNonLive = () => {
    if (!result) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const m of result.matches) {
        if (m.channel !== 'LIVE') {
          next.delete(m.blueprint.id);
        }
      }
      return next;
    });
  };

  const handleKeepHandleOnly = (targetHandle: string) => {
    if (!result) return;
    const targetLower = targetHandle.toLowerCase();
    const next = new Set<string>();
    for (const m of result.matches) {
      const isPtuOnly = hasLiveLogs && (m.channel === 'PTU' || m.channel === 'EPTU');
      if (!isPtuOnly && matchHasHandle(m, targetLower)) {
        next.add(m.blueprint.id);
      }
    }
    setSelectedIds(next);
    setHandleFilter(targetHandle);
  };

  const allFilteredExpanded =
    filteredMatches.length > 0 && filteredMatches.every((m) => expandedIds.has(m.blueprint.id));

  const handleToggleExpandAll = () => {
    if (allFilteredExpanded) {
      setExpandedIds(new Set());
    } else {
      setExpandedIds(new Set(filteredMatches.map((m) => m.blueprint.id)));
    }
  };

  const handleExportAudit = (format: 'json' | 'csv') => {
    if (!result) return;
    const content = formatBlueprintScanAuditReport(result, ownedBlueprints, format);
    const mime = format === 'json' ? 'application/json;charset=utf-8' : 'text/csv;charset=utf-8';
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const a = document.createElement('a');
    a.href = url;
    a.download = `blueprint-log-audit-${dateStamp}.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div
        className={`flex max-h-[92vh] w-full flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-2xl transition-all dark:border-fd-steel dark:bg-fd-carbon ${
          result ? 'max-w-4xl' : 'max-w-2xl'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-fd-steel">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-[4px] bg-fd-vermilion/15 text-fd-vermilion">
              <FileSearch className="h-4 w-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-bold uppercase tracking-[0.06em] text-fd-charcoal dark:text-fd-cream">
                  Scan &amp; Audit Star Citizen Blueprint Logs
                </h2>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2 py-0.5 font-mono text-[10px] font-bold ${activePilotStyle.pill}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${activePilotStyle.dot}`} />
                  {activeHandle ? `Pilot: ${activeHandle}` : 'Handle not set'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-fd-khaki">
                Reads <code className="font-mono text-[11px]">Game.log</code> &amp;{' '}
                <code className="font-mono text-[11px]">logbackups/*.log</code> locally in your browser — detects player handles per log file.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-[4px] p-1.5 text-slate-500 transition hover:bg-slate-200/70 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:bg-fd-steel dark:hover:text-fd-cream cursor-pointer"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Instructions + Clear Owned Utility */}
          <div className="flex flex-wrap items-start justify-between gap-3 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 p-3.5 text-xs text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal/70 dark:text-fd-khaki">
            <div className="min-w-0 flex-1">
              <div className="font-display font-semibold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
                Default Star Citizen Log Location
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-700 dark:text-fd-cream/90">
                C:\Program Files\Roberts Space Industries\StarCitizen\LIVE
              </div>
              <p className="mt-1.5 leading-relaxed">
                Select your <strong className="text-fd-charcoal dark:text-fd-cream">LIVE</strong> (or{' '}
                <strong className="text-fd-charcoal dark:text-fd-cream">logbackups</strong>) folder to scan &amp; audit all historical{' '}
                <code className="font-mono text-[11px]">Received Blueprint:</code> unlock entries at once. Every match records its source file, line number, raw log text, and match rule.
              </p>
            </div>

            {onClearAllOwned && ownedCount > 0 && (
              <div className="shrink-0">
                {confirmClearAll ? (
                  <div className="flex items-center gap-1.5 rounded-[4px] border border-fd-vermilion/50 bg-fd-vermilion/10 px-2.5 py-1.5">
                    <span className="text-[11px] font-medium text-fd-vermilion dark:text-fd-cream">
                      Clear {ownedCount} owned?
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onClearAllOwned();
                        setConfirmClearAll(false);
                      }}
                      className="rounded-[3px] bg-fd-vermilion px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.05em] text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(false)}
                      className="rounded-[3px] border border-slate-300 px-2 py-0.5 font-display text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-600 dark:border-fd-steel dark:text-fd-khaki cursor-pointer"
                    >
                      No
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(true)}
                    className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-300 bg-fd-cream-card px-2.5 py-1.5 font-display text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-600 transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-steel dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
                    title="Remove all currently tracked owned blueprints to start fresh"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear All Owned ({ownedCount})
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Action / Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={handleDrop}
            className={`rounded-[4px] border-2 border-dashed p-4 text-center transition ${
              isDragOver
                ? 'border-fd-vermilion bg-fd-vermilion/10'
                : 'border-slate-300 bg-fd-cream-subtle/30 dark:border-fd-steel dark:bg-fd-charcoal/40'
            }`}
          >
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                disabled={isScanning}
                onClick={handlePickDirectory}
                className="inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-4 py-2.5 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover disabled:opacity-50 cursor-pointer"
              >
                <FolderOpen className="h-4 w-4" />
                Select StarCitizen\LIVE or logbackups Folder
              </button>

              <button
                type="button"
                disabled={isScanning}
                onClick={() => filesInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-[4px] border border-slate-300 bg-fd-cream-card px-4 py-2.5 font-display text-xs font-semibold uppercase tracking-[0.06em] text-slate-700 transition hover:border-fd-olive hover:bg-fd-cream-subtle disabled:opacity-50 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream dark:hover:border-fd-khaki/50 cursor-pointer"
              >
                <Upload className="h-4 w-4" />
                Pick .log / .txt / .json Files
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-fd-khaki">
              Or drag &amp; drop <code className="font-mono text-[11px]">Game.log</code> /{' '}
              <code className="font-mono text-[11px]">blueprints.txt</code> files right here
            </p>

            {/* Hidden fallback inputs */}
            <input
              ref={folderInputRef}
              type="file"
              className="hidden"
              multiple
              {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
              onChange={handleFolderInputChange}
            />
            <input
              ref={filesInputRef}
              type="file"
              className="hidden"
              multiple
              accept=".log,.txt,.json"
              onChange={handleFilesInputChange}
            />
          </div>

          {/* Scanning Progress */}
          {isScanning && progress && (
            <div className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/50 p-4 dark:border-fd-steel dark:bg-fd-charcoal/70">
              <div className="flex items-center justify-between text-xs font-medium text-fd-charcoal dark:text-fd-cream">
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-fd-vermilion" />
                  {progress.total > 0
                    ? `Scanning logs (${progress.scanned.toLocaleString()} / ${progress.total.toLocaleString()})…`
                    : progress.currentFile || 'Preparing scan…'}
                </span>
                <span className="font-mono text-fd-olive dark:text-fd-olive-pale">
                  {progress.matchesFound} found
                </span>
              </div>
              {progress.total > 0 && (
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-fd-steel">
                  <div
                    className="h-full bg-fd-vermilion transition-all duration-150"
                    style={{
                      width: `${Math.min(100, Math.round((progress.scanned / progress.total) * 100))}%`,
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {/* Error */}
          {error && (
            <div className="rounded-[4px] border border-fd-vermilion/40 bg-fd-vermilion/10 px-4 py-3 text-xs font-medium text-fd-vermilion dark:text-fd-cream">
              {error}
            </div>
          )}

          {/* Scan & Audit Results */}
          {result && !isScanning && (
            <div className="space-y-3">
              {/* Summary KPIs */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 p-3 dark:border-fd-steel dark:bg-fd-charcoal/70">
                  <div className="font-display text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                    Logs Scanned
                  </div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-fd-charcoal dark:text-fd-cream">
                    {result.filesScanned.toLocaleString()}
                  </div>
                  {result.skippedFiles > 0 && (
                    <div className="text-[10px] text-slate-500 dark:text-fd-khaki">
                      {result.skippedFiles.toLocaleString()} non-log ignored
                    </div>
                  )}
                </div>

                <div className="rounded-[4px] border border-emerald-500/30 bg-emerald-500/10 p-3">
                  <div className="font-display text-[10px] font-semibold uppercase tracking-[0.06em] text-emerald-700 dark:text-emerald-300">
                    Selected to Save
                  </div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-emerald-700 dark:text-emerald-300">
                    {selectedMatches.length}
                    <span className="text-xs font-normal opacity-75"> / {result.matches.length}</span>
                  </div>
                </div>

                <div className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 p-3 dark:border-fd-steel dark:bg-fd-charcoal/70">
                  <div className="font-display text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                    New / Already Owned
                  </div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-fd-charcoal dark:text-fd-cream">
                    {newMatches.length}{' '}
                    <span className="text-xs font-normal text-slate-500 dark:text-fd-khaki">
                      / {existingMatches.length}
                    </span>
                  </div>
                </div>

                <div
                  className={`rounded-[4px] border p-3 ${
                    flaggedMatches.length > 0
                      ? 'border-amber-500/40 bg-amber-500/10'
                      : 'border-slate-200 bg-fd-cream-subtle/60 dark:border-fd-steel dark:bg-fd-charcoal/70'
                  }`}
                >
                  <div
                    className={`font-display text-[10px] font-semibold uppercase tracking-[0.06em] ${
                      flaggedMatches.length > 0
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-slate-500 dark:text-fd-khaki'
                    }`}
                  >
                    Flagged / Review
                  </div>
                  <div
                    className={`mt-0.5 font-mono text-lg font-bold ${
                      flaggedMatches.length > 0
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-fd-charcoal dark:text-fd-cream'
                    }`}
                  >
                    {flaggedMatches.length}
                  </div>
                </div>
              </div>

              {/* Multi-channel notice */}
              {hasLiveLogs && hasNonLiveChannels && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>
                      Multiple channels detected ({result.channelsDetected.join(', ')}). PTU/EPTU-only blueprints are unchecked by default.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleExcludeNonLive}
                    className="rounded-[3px] border border-amber-600/40 bg-amber-500/15 px-2.5 py-1 font-display text-[10px] font-bold uppercase tracking-[0.05em] hover:bg-amber-500/25 cursor-pointer"
                  >
                    Keep LIVE Only
                  </button>
                </div>
              )}

              {/* Detected Star Citizen Accounts / Multi-Alt Filter & Guard */}
              {detectedHandles.length > 0 && (
                <div className="space-y-2 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 p-3 text-xs dark:border-fd-steel dark:bg-fd-charcoal/70">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <UserCheck className="h-4 w-4 shrink-0 text-fd-olive dark:text-fd-olive-pale" />
                      <span className="font-display text-[11px] font-bold uppercase tracking-[0.06em] text-fd-charcoal dark:text-fd-cream">
                        Accounts Detected in Logs ({detectedHandles.length})
                      </span>
                    </div>

                    {activeHandle ? (
                      <button
                        type="button"
                        onClick={() => handleKeepHandleOnly(activeHandle)}
                        className="rounded-[3px] border border-fd-olive/50 bg-fd-olive/15 px-2.5 py-1 font-display text-[10px] font-bold uppercase tracking-[0.05em] text-fd-olive hover:bg-fd-olive hover:text-fd-cream dark:border-fd-olive-light/50 dark:bg-fd-olive/30 dark:text-fd-cream cursor-pointer"
                      >
                        Keep {activeHandle} Only
                      </button>
                    ) : (
                      onOpenManagePilots && (
                        <button
                          type="button"
                          onClick={onOpenManagePilots}
                          className="rounded-[3px] border border-fd-vermilion/50 bg-fd-vermilion/10 px-2.5 py-1 font-display text-[10px] font-bold uppercase tracking-[0.05em] text-fd-vermilion hover:bg-fd-vermilion hover:text-fd-cream cursor-pointer"
                        >
                          Set Active Pilot Handle
                        </button>
                      )
                    )}
                  </div>

                  {otherDetectedHandles.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[3px] border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          Logs from other Star Citizen accounts detected (
                          {otherDetectedHandles.map((h) => `${h.handle}: ${h.matchCount}`).join(', ')}
                          ). Blueprints seen only on other alts are unchecked by default for{' '}
                          <strong className="font-mono">{activeHandle}</strong>.
                        </span>
                      </div>
                      {onQuickAddAlt && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {otherDetectedHandles
                            .filter((h) => !configuredHandleSet.has(h.handle.toLowerCase()))
                            .slice(0, 3)
                            .map((h) => (
                              <button
                                key={h.handle}
                                type="button"
                                onClick={() => onQuickAddAlt(h.handle)}
                                className="inline-flex items-center gap-1 rounded-[3px] border border-amber-600/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold hover:bg-amber-500/25 cursor-pointer"
                              >
                                <Plus className="h-3 w-3" />
                                Add {h.handle} as Alt
                              </button>
                            ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Per-handle filter pills */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setHandleFilter('all')}
                      className={`rounded-[3px] border px-2 py-0.5 font-mono text-[10px] font-semibold transition cursor-pointer ${
                        handleFilter === 'all'
                          ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                          : 'border-slate-200 bg-fd-cream-card text-slate-600 hover:border-fd-olive dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki'
                      }`}
                    >
                      All Accounts ({result.matches.length})
                    </button>
                    {detectedHandles.map((entry) => {
                      const isCurrent =
                        Boolean(activeHandleLower) &&
                        entry.handle.toLowerCase() === activeHandleLower;
                      const isSelectedFilter =
                        handleFilter.toLowerCase() === entry.handle.toLowerCase();
                      return (
                        <button
                          key={entry.handle}
                          type="button"
                          onClick={() => setHandleFilter(entry.handle)}
                          className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2 py-0.5 font-mono text-[10px] font-semibold transition cursor-pointer ${
                            isSelectedFilter
                              ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                              : isCurrent
                                ? activePilotStyle.pill
                                : 'border-slate-200 bg-fd-cream-card text-slate-600 hover:border-fd-olive dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki'
                          }`}
                        >
                          <span>{entry.handle}</span>
                          <span className="opacity-80">({entry.matchCount})</span>
                        </button>
                      );
                    })}
                    {result.unknownHandleMatchCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setHandleFilter('unknown')}
                        className={`rounded-[3px] border px-2 py-0.5 font-mono text-[10px] font-semibold transition cursor-pointer ${
                          handleFilter === 'unknown'
                            ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                            : 'border-slate-200 bg-fd-cream-card text-slate-500 hover:border-fd-olive dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki'
                        }`}
                      >
                        Unknown Handle ({result.unknownHandleMatchCount})
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Audit Toolbar */}
              {result.matches.length > 0 && (
                <div className="space-y-2 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/50 p-2.5 dark:border-fd-steel dark:bg-fd-charcoal/60">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="relative min-w-[200px] flex-1">
                      <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-fd-khaki" />
                      <input
                        type="text"
                        value={auditSearch}
                        onChange={(e) => setAuditSearch(e.target.value)}
                        placeholder="Audit filter: blueprint name, raw log text, or filename…"
                        className="w-full rounded-[3px] border border-slate-200 bg-fd-cream-card py-1 pr-7 pl-8 text-xs text-fd-charcoal placeholder:text-slate-400 focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream dark:placeholder:text-fd-khaki"
                      />
                      {auditSearch && (
                        <button
                          type="button"
                          onClick={() => setAuditSearch('')}
                          className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400 hover:text-fd-charcoal dark:text-fd-khaki cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleExportAudit('csv')}
                        className="inline-flex items-center gap-1 rounded-[3px] border border-slate-300 bg-fd-cream-card px-2 py-1 font-display text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-700 hover:border-fd-olive dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                        title="Download full scan audit report as CSV"
                      >
                        <Download className="h-3 w-3" />
                        Audit CSV
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportAudit('json')}
                        className="inline-flex items-center gap-1 rounded-[3px] border border-slate-300 bg-fd-cream-card px-2 py-1 font-display text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-700 hover:border-fd-olive dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                        title="Download full scan audit report as JSON"
                      >
                        <Download className="h-3 w-3" />
                        Audit JSON
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1">
                      {(
                        [
                          { id: 'all', label: `All (${result.matches.length})` },
                          { id: 'new', label: `New (${newMatches.length})` },
                          { id: 'owned', label: `Owned (${existingMatches.length})` },
                          ...(flaggedMatches.length > 0
                            ? [{ id: 'flagged' as const, label: `Flagged (${flaggedMatches.length})` }]
                            : []),
                        ] as Array<{ id: AuditFilter; label: string }>
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setAuditFilter(tab.id)}
                          className={`rounded-[3px] border px-2 py-0.5 font-display text-[10px] font-semibold uppercase tracking-[0.05em] transition cursor-pointer ${
                            auditFilter === tab.id
                              ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                              : 'border-slate-200 bg-fd-cream-card text-slate-600 hover:border-fd-olive dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-2 text-[10px] font-display uppercase tracking-[0.05em]">
                      <button
                        type="button"
                        onClick={() => handleSelectFiltered(true)}
                        className="text-fd-olive hover:underline dark:text-fd-olive-pale cursor-pointer"
                      >
                        Check Shown
                      </button>
                      <span className="text-slate-300 dark:text-fd-steel">|</span>
                      <button
                        type="button"
                        onClick={() => handleSelectFiltered(false)}
                        className="text-slate-500 hover:underline dark:text-fd-khaki cursor-pointer"
                      >
                        Uncheck Shown
                      </button>
                      <span className="text-slate-300 dark:text-fd-steel">|</span>
                      <button
                        type="button"
                        onClick={handleToggleExpandAll}
                        className="text-slate-600 hover:underline dark:text-fd-cream cursor-pointer"
                      >
                        {allFilteredExpanded ? 'Collapse Sources' : 'Inspect All Sources'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Match List with Expandable Audit Details */}
              {result.matches.length > 0 ? (
                <div className="max-h-72 overflow-y-auto rounded-[4px] border border-slate-200 dark:border-fd-steel">
                  {filteredMatches.length > 0 ? (
                    <div className="divide-y divide-slate-200 dark:divide-fd-steel/70">
                      {filteredMatches.map((m) => {
                        const alreadyOwned = Boolean(ownedBlueprints[m.blueprint.id]);
                        const isChecked = selectedIds.has(m.blueprint.id);
                        const isExpanded = expandedIds.has(m.blueprint.id);
                        const isFallback = m.matchMethod === 'prefix-fallback';
                        const isNonLive = hasLiveLogs && m.channel !== 'LIVE';
                        const isOtherAlt = isOtherAccountOnlyMatch(m, activeHandleLower);
                        const rawDiffers =
                          m.rawName.trim().toLowerCase() !== m.blueprint.name.trim().toLowerCase();

                        return (
                          <div
                            key={m.blueprint.id}
                            className={`px-3 py-2 text-xs transition ${
                              !isChecked ? 'opacity-55' : ''
                            }`}
                          >
                            <div className="flex items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleSelect(m.blueprint.id)}
                                className="h-3.5 w-3.5 shrink-0 accent-emerald-600 cursor-pointer"
                                aria-label={`Include ${m.blueprint.name}`}
                              />

                              <button
                                type="button"
                                onClick={() => toggleExpand(m.blueprint.id)}
                                className="shrink-0 rounded-[2px] p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:bg-fd-steel dark:hover:text-fd-cream cursor-pointer"
                                title={isExpanded ? 'Hide source log details' : 'Inspect source log line'}
                                aria-label={`Toggle audit details for ${m.blueprint.name}`}
                              >
                                {isExpanded ? (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5" />
                                )}
                              </button>

                              <div
                                className="min-w-0 flex-1 cursor-pointer"
                                onClick={() => toggleExpand(m.blueprint.id)}
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate font-medium text-fd-charcoal dark:text-fd-cream">
                                    {m.blueprint.name}
                                  </span>
                                  {rawDiffers && (
                                    <span
                                      className="truncate rounded-[2px] bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-fd-steel dark:text-fd-khaki"
                                      title={`Raw log text: ${m.rawName}`}
                                    >
                                      log: {m.rawName}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-fd-khaki">
                                  <span>
                                    {m.blueprint.category} · {m.blueprint.subType}
                                  </span>
                                  {m.firstSeenAt && (
                                    <span>· {new Date(m.firstSeenAt).toLocaleDateString()}</span>
                                  )}
                                  <span className="truncate font-mono text-[10px] opacity-80">
                                    · {m.sourceFile}
                                    {m.lineNumber ? `:${m.lineNumber}` : ''}
                                  </span>
                                  {m.occurrences.length > 1 && (
                                    <span className="font-mono text-[10px] opacity-80">
                                      ({m.occurrences.length} logs)
                                    </span>
                                  )}
                                </div>
                              </div>

                              {/* Audit badges */}
                              <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                                {m.handles.length > 0 && (
                                  <span
                                    className={`rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                      isOtherAlt
                                        ? 'border-amber-500/45 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                        : 'border-slate-300 bg-fd-cream-subtle text-slate-700 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream'
                                    }`}
                                    title={
                                      isOtherAlt
                                        ? `Only detected in logs for ${m.handles.join(', ')} (not ${activeHandle})`
                                        : `Detected in logs for: ${m.handles.join(', ')}`
                                    }
                                  >
                                    {isOtherAlt ? `Alt: ${m.handles.join(', ')}` : m.handles.join(', ')}
                                  </span>
                                )}
                                {isNonLive && (
                                  <span className="rounded-[2px] border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300">
                                    {m.channel}
                                  </span>
                                )}
                                {isFallback ? (
                                  <span
                                    className="inline-flex items-center gap-1 rounded-[2px] border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.04em] text-amber-700 dark:text-amber-300"
                                    title="Matched via prefix fallback — inspect source line to confirm"
                                  >
                                    <AlertTriangle className="h-2.5 w-2.5" />
                                    Fallback
                                  </span>
                                ) : m.matchMethod !== 'exact' ? (
                                  <span className="rounded-[2px] border border-slate-300 px-1.5 py-0.5 font-display text-[10px] uppercase tracking-[0.04em] text-slate-500 dark:border-fd-steel dark:text-fd-khaki">
                                    {matchMethodLabel(m.matchMethod)}
                                  </span>
                                ) : null}

                                {alreadyOwned ? (
                                  <span className="rounded-[2px] border border-slate-300 px-2 py-0.5 font-display text-[10px] uppercase tracking-[0.05em] text-slate-500 dark:border-fd-steel dark:text-fd-khaki">
                                    Owned
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded-[2px] bg-emerald-500/15 px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.05em] text-emerald-700 dark:text-emerald-300">
                                    <Sparkles className="h-3 w-3" />
                                    New
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Expanded Audit Provenance */}
                            {isExpanded && (
                              <div className="mt-2 ml-8 space-y-1.5 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/70 p-2.5 text-[11px] dark:border-fd-steel dark:bg-fd-charcoal/80">
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 dark:text-fd-khaki">
                                  <span>
                                    <strong className="text-fd-charcoal dark:text-fd-cream">Match:</strong>{' '}
                                    {matchMethodLabel(m.matchMethod)} ({m.parseSource})
                                  </span>
                                  <span>
                                    <strong className="text-fd-charcoal dark:text-fd-cream">Channel:</strong>{' '}
                                    {m.channel}
                                  </span>
                                  <span>
                                    <strong className="text-fd-charcoal dark:text-fd-cream">Raw:</strong>{' '}
                                    <code className="font-mono text-[10px] text-fd-charcoal dark:text-fd-cream">
                                      {m.rawName}
                                    </code>
                                  </span>
                                </div>

                                {m.ambiguousCandidates && m.ambiguousCandidates.length > 1 && (
                                  <div className="text-amber-700 dark:text-amber-300">
                                    <strong>Other prefix candidates:</strong>{' '}
                                    {m.ambiguousCandidates.join(', ')}
                                  </div>
                                )}

                                <div className="space-y-1">
                                  {m.occurrences.map((occ, idx) => (
                                    <div
                                      key={`${occ.sourcePath}-${occ.lineNumber ?? idx}-${idx}`}
                                      className="rounded-[3px] border border-slate-200/80 bg-fd-cream-card/80 p-1.5 dark:border-fd-steel/70 dark:bg-fd-carbon/80"
                                    >
                                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                                        <span className="truncate">
                                          [{occ.channel}]
                                          {occ.playerHandle ? ` [@${occ.playerHandle}]` : ''} {occ.sourcePath}
                                          {occ.lineNumber ? `:${occ.lineNumber}` : ''}
                                        </span>
                                        {occ.timestamp && <span>{occ.timestamp}</span>}
                                      </div>
                                      {occ.rawLine && (
                                        <div className="mt-1 break-all font-mono text-[10px] text-slate-700 dark:text-fd-cream/90">
                                          {occ.rawLine}
                                        </div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-4 text-center text-xs text-slate-500 dark:text-fd-khaki">
                      No matches fit the current audit filter.
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/50 p-4 text-center text-xs text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal/60 dark:text-fd-khaki">
                  No <code className="font-mono">Received Blueprint:</code> entries were found in the selected files.
                </div>
              )}

              {/* Unmatched Log Entries with Source Audit */}
              {result.unmatchedEntries.length > 0 && (
                <details className="rounded-[4px] border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
                  <summary className="cursor-pointer font-medium">
                    {result.unmatchedEntries.length} unrecognized log blueprint name(s) — click to audit
                  </summary>
                  <div className="mt-2 space-y-1.5">
                    {result.unmatchedEntries.map((u) => {
                      const first = u.occurrences[0];
                      return (
                        <div
                          key={u.rawName}
                          className="rounded-[3px] border border-amber-500/20 bg-amber-500/5 p-2 font-mono text-[11px]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                            <span>{u.rawName}</span>
                            {first && (
                              <span className="text-[10px] font-normal opacity-80">
                                [{first.channel}] {first.sourcePath}
                                {first.lineNumber ? `:${first.lineNumber}` : ''}
                                {u.occurrences.length > 1 ? ` (+${u.occurrences.length - 1} more)` : ''}
                              </span>
                            )}
                          </div>
                          {first?.rawLine && (
                            <div className="mt-1 break-all text-[10px] opacity-80">
                              {first.rawLine}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </details>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5 py-3.5 dark:border-fd-steel">
          {result && result.matches.length > 0 && ownedCount > 0 ? (
            <label className="flex max-w-lg cursor-pointer items-start gap-2 text-xs text-slate-600 dark:text-fd-khaki">
              <input
                type="checkbox"
                checked={replaceExisting}
                onChange={(e) => setReplaceExisting(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-fd-vermilion cursor-pointer"
              />
              <span>
                <strong className="text-fd-charcoal dark:text-fd-cream">
                  Replace all existing owned blueprints (fresh reload)
                </strong>
                {replaceExisting && removedIfReplaced.length > 0 && (
                  <span className="block text-[11px] text-fd-vermilion dark:text-amber-300">
                    Will remove {removedIfReplaced.length} tracked blueprint
                    {removedIfReplaced.length === 1 ? '' : 's'} not in this selection:{' '}
                    {removedIfReplaced.slice(0, 4).join(', ')}
                    {removedIfReplaced.length > 4
                      ? ` + ${removedIfReplaced.length - 4} more`
                      : ''}
                  </span>
                )}
              </span>
            </label>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-[4px] border border-slate-300 bg-fd-cream-card px-4 py-2 font-display text-xs font-semibold uppercase tracking-[0.06em] text-slate-700 hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
            >
              Cancel
            </button>
            {result && result.matches.length > 0 && (
              <button
                type="button"
                disabled={selectedMatches.length === 0 && !replaceExisting}
                onClick={() => {
                  onApplyMatches(
                    selectedMatches.map((m) => ({
                      blueprintId: m.blueprint.id,
                      ownedAt: m.firstSeenAt,
                    })),
                    result.scannedAt,
                    { replaceExisting },
                  );
                  onClose();
                }}
                className="inline-flex items-center gap-2 rounded-[4px] bg-emerald-600 px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="h-4 w-4" />
                {replaceExisting
                  ? `Replace ${activePilotLabel} With ${selectedMatches.length} Blueprint${selectedMatches.length === 1 ? '' : 's'}`
                  : `Save ${selectedMatches.length} Blueprint${selectedMatches.length === 1 ? '' : 's'}${activeHandle ? ` for ${activeHandle}` : ''}`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
