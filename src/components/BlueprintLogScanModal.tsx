import {
  CheckCircle2,
  FileSearch,
  FolderOpen,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { useRef, useState } from 'react';
import {
  collectLogFilesFromDirectoryHandle,
  scanBlueprintFiles,
  type BlueprintLogScanResult,
  type BlueprintScanProgress,
} from '../services/blueprintLogScanner';
import type { BlueprintDefinition, OwnedBlueprintEntry } from '../types';

interface BlueprintLogScanModalProps {
  blueprints: BlueprintDefinition[];
  ownedBlueprints: Record<string, OwnedBlueprintEntry>;
  onApplyMatches: (
    entries: Array<{ blueprintId: string; ownedAt?: string }>,
    scannedAt: string,
  ) => void;
  onClose: () => void;
}

export function BlueprintLogScanModal({
  blueprints,
  ownedBlueprints,
  onApplyMatches,
  onClose,
}: BlueprintLogScanModalProps) {
  const folderInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);

  const [isScanning, setIsScanning] = useState(false);
  const [progress, setProgress] = useState<BlueprintScanProgress | null>(null);
  const [result, setResult] = useState<BlueprintLogScanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const runScanOnFiles = async (files: File[]) => {
    setError(null);
    setResult(null);
    if (files.length === 0) {
      setError('No .log, .txt, or .json files found in that selection.');
      return;
    }
    setIsScanning(true);
    setProgress({ scanned: 0, total: files.length, matchesFound: 0 });
    try {
      const scanRes = await scanBlueprintFiles(files, blueprints, (p) => setProgress(p));
      setResult(scanRes);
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
        await runScanOnFiles(files);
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
      await runScanOnFiles(list);
    }
  };

  const handleFilesInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (list.length > 0) {
      await runScanOnFiles(list);
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const dropped = Array.from(e.dataTransfer.files || []);
    if (dropped.length > 0) {
      await runScanOnFiles(dropped);
    }
  };

  const newMatches = result
    ? result.matches.filter((m) => !ownedBlueprints[m.blueprint.id])
    : [];
  const existingMatches = result
    ? result.matches.filter((m) => Boolean(ownedBlueprints[m.blueprint.id]))
    : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-2xl dark:border-fd-steel dark:bg-fd-carbon">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-fd-steel">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-[4px] bg-fd-vermilion/15 text-fd-vermilion">
              <FileSearch className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold uppercase tracking-[0.06em] text-fd-charcoal dark:text-fd-cream">
                Scan Star Citizen Logs for Blueprints
              </h2>
              <p className="text-xs text-slate-500 dark:text-fd-khaki">
                Reads <code className="font-mono text-[11px]">Game.log</code> &amp;{' '}
                <code className="font-mono text-[11px]">logbackups/*.log</code> locally in your browser — nothing is uploaded.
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
          {/* Instructions */}
          <div className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 p-3.5 text-xs text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal/70 dark:text-fd-khaki">
            <div className="font-display font-semibold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
              Default Star Citizen Log Location
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-700 dark:text-fd-cream/90">
              C:\Program Files\Roberts Space Industries\StarCitizen\LIVE
            </div>
            <p className="mt-1.5 leading-relaxed">
              Select your <strong className="text-fd-charcoal dark:text-fd-cream">LIVE</strong> (or{' '}
              <strong className="text-fd-charcoal dark:text-fd-cream">logbackups</strong>) folder to scan all historical{' '}
              <code className="font-mono text-[11px]">Received Blueprint:</code> unlock entries at once, or drop individual{' '}
              <code className="font-mono text-[11px]">.log</code> /{' '}
              <code className="font-mono text-[11px]">.txt</code> files below.
            </p>
          </div>

          {/* Action / Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={handleDrop}
            className={`rounded-[4px] border-2 border-dashed p-5 text-center transition ${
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
                Pick .log / .txt Files
              </button>
            </div>
            <p className="mt-2.5 text-xs text-slate-500 dark:text-fd-khaki">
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
                    style={{ width: `${Math.min(100, Math.round((progress.scanned / progress.total) * 100))}%` }}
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

          {/* Scan Results */}
          {result && !isScanning && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 p-3 dark:border-fd-steel dark:bg-fd-charcoal/70">
                  <div className="font-display text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                    Logs Scanned
                  </div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-fd-charcoal dark:text-fd-cream">
                    {result.filesScanned.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-[4px] border border-emerald-500/30 bg-emerald-500/10 p-3">
                  <div className="font-display text-[10px] font-semibold uppercase tracking-[0.06em] text-emerald-700 dark:text-emerald-300">
                    New Unlocked
                  </div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-emerald-700 dark:text-emerald-300">
                    {newMatches.length}
                  </div>
                </div>
                <div className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 p-3 dark:border-fd-steel dark:bg-fd-charcoal/70">
                  <div className="font-display text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                    Already Tracked
                  </div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-fd-charcoal dark:text-fd-cream">
                    {existingMatches.length}
                  </div>
                </div>
              </div>

              {result.matches.length > 0 ? (
                <div className="max-h-56 overflow-y-auto rounded-[4px] border border-slate-200 dark:border-fd-steel">
                  <div className="divide-y divide-slate-200 dark:divide-fd-steel/70">
                    {result.matches.map((m) => {
                      const alreadyOwned = Boolean(ownedBlueprints[m.blueprint.id]);
                      return (
                        <div
                          key={m.blueprint.id}
                          className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium text-fd-charcoal dark:text-fd-cream">
                              {m.blueprint.name}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-fd-khaki">
                              {m.blueprint.category} · {m.blueprint.subType}
                              {m.firstSeenAt
                                ? ` · Unlocked ${new Date(m.firstSeenAt).toLocaleDateString()}`
                                : ''}
                            </div>
                          </div>
                          {alreadyOwned ? (
                            <span className="shrink-0 rounded-[2px] border border-slate-300 px-2 py-0.5 font-display text-[10px] uppercase tracking-[0.05em] text-slate-500 dark:border-fd-steel dark:text-fd-khaki">
                              Owned
                            </span>
                          ) : (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-[2px] bg-emerald-500/15 px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.05em] text-emerald-700 dark:text-emerald-300">
                              <Sparkles className="h-3 w-3" />
                              New
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/50 p-4 text-center text-xs text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal/60 dark:text-fd-khaki">
                  No <code className="font-mono">Received Blueprint:</code> entries were found in the selected files.
                </div>
              )}

              {result.unmatchedNames.length > 0 && (
                <details className="rounded-[4px] border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
                  <summary className="cursor-pointer font-medium">
                    {result.unmatchedNames.length} unrecognized log blueprint name(s)
                  </summary>
                  <ul className="mt-2 list-disc space-y-0.5 pl-4 font-mono text-[11px]">
                    {result.unmatchedNames.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 px-5 py-3.5 dark:border-fd-steel">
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
              onClick={() => {
                onApplyMatches(
                  result.matches.map((m) => ({
                    blueprintId: m.blueprint.id,
                    ownedAt: m.firstSeenAt,
                  })),
                  result.scannedAt,
                );
                onClose();
              }}
              className="inline-flex items-center gap-2 rounded-[4px] bg-emerald-600 px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-white shadow-xs transition hover:bg-emerald-700 cursor-pointer"
            >
              <CheckCircle2 className="h-4 w-4" />
              Save {result.matches.length} Owned Blueprint{result.matches.length === 1 ? '' : 's'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
