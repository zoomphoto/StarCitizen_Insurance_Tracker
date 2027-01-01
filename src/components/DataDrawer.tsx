import { Database, Download, Loader2, RefreshCw, Upload, X } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  exportHangarSnapshot,
  parseHangarSnapshot,
  type StoredRsiMeta,
} from '../services/storage';
import { fetchVehicleStockByUuid } from '../services/wikiApi';
import type {
  ShipStockProfile,
  ShoppingListItem,
  TrackedShip,
  UserProgressionState,
} from '../types';

interface DataDrawerProps {
  ships: TrackedShip[];
  stockCache: Record<string, ShipStockProfile>;
  shoppingList: ShoppingListItem[];
  rsiMeta?: StoredRsiMeta;
  progression?: UserProgressionState;
  activePilotLabel?: string;
  isCloudSignedIn?: boolean;
  onCacheStock: (profile: ShipStockProfile) => void;
  onImportSnapshot: (
    ships: TrackedShip[],
    cache: Record<string, ShipStockProfile>,
    shoppingList?: ShoppingListItem[],
    progression?: UserProgressionState,
  ) => void;
  onClose: () => void;
}

export function DataDrawer({
  ships,
  stockCache,
  shoppingList,
  rsiMeta,
  progression,
  activePilotLabel,
  isCloudSignedIn = false,
  onCacheStock,
  onImportSnapshot,
  onClose,
}: DataDrawerProps) {
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const cachedList = Object.values(stockCache).sort((a, b) => a.name.localeCompare(b.name));

  const handleExport = () => {
    const json = exportHangarSnapshot(ships, stockCache, shoppingList, {
      pilotHandle: activePilotLabel,
      rsiMeta,
      progression,
    });
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safePilot = activePilotLabel
      ? `-${activePilotLabel.toLowerCase().replace(/[^a-z0-9_-]+/g, '')}`
      : '';
    a.href = url;
    a.download = `fleetdock-backup${safePilot}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg(
      `Backup JSON downloaded${activePilotLabel ? ` for ${activePilotLabel}` : ''} (includes ships, stock cache, manifest, and progression).`,
    );
  };

  const handleImportFile = (file: File) => {
    const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
    if (file.size > MAX_BACKUP_BYTES) {
      setStatusMsg('Backup file is too large (maximum supported size is 10 MB).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const snap = parseHangarSnapshot(reader.result as string);
        onImportSnapshot(snap.ships, snap.stockCache, snap.shoppingList, snap.progression);
        setStatusMsg(
          `Imported ${snap.ships.length} ships${activePilotLabel ? ` into ${activePilotLabel}` : ''} successfully.`,
        );
      } catch (err) {
        setStatusMsg(err instanceof Error ? err.message : 'Invalid backup file.');
      }
    };
    reader.readAsText(file);
  };

  const handleRefreshStock = async (uuid: string) => {
    setRefreshingId(uuid);
    setStatusMsg(null);
    try {
      const updated = await fetchVehicleStockByUuid(uuid, true);
      onCacheStock(updated);
      setStatusMsg(`Refreshed ${updated.name} stock data from Star Citizen Wiki.`);
    } catch {
      setStatusMsg('Could not reach api.star-citizen.wiki right now.');
    } finally {
      setRefreshingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-fd-charcoal/75 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-2xl dark:border-fd-steel dark:bg-fd-carbon">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-fd-steel">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[4px] border border-fd-olive/40 bg-fd-olive/15 text-fd-olive dark:border-fd-olive-light/40 dark:bg-fd-olive/30 dark:text-fd-cream">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
                Settings, Backup &amp; Wiki Stock Cache
              </h2>
              <p className="text-xs text-fd-khaki-dark dark:text-fd-khaki">
                {isCloudSignedIn
                  ? 'Synced online with Firebase Firestore & Storage, plus portable JSON backups.'
                  : 'Stored locally in your browser — sign in with Firebase to sync online across devices.'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-[4px] p-2 text-fd-khaki hover:bg-fd-cream-subtle hover:text-fd-charcoal dark:hover:bg-fd-steel dark:hover:text-fd-cream cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {statusMsg && (
            <div className="rounded-[4px] border border-fd-olive/45 border-l-4 border-l-fd-olive bg-fd-olive/12 px-4 py-3 text-sm font-medium text-fd-charcoal dark:text-fd-cream">
              {statusMsg}
            </div>
          )}

          {/* Backup / Restore */}
          <div className="rounded-[4px] border border-slate-200 bg-fd-cream p-5 dark:border-fd-steel dark:bg-fd-charcoal/70">
            <h3 className="font-display text-sm font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
              Backup &amp; Portability
              {activePilotLabel ? ` (${activePilotLabel})` : ''}
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-fd-khaki">
              Export {activePilotLabel ? `${activePilotLabel}'s` : 'your'} tracked ships, progression,
              manifest, and cached Wiki stock profiles as JSON so you can move between local dev and
              production anytime.
            </p>
            <div className="mt-4 flex flex-wrap gap-2.5">
              <button
                onClick={handleExport}
                className="inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
              >
                <Download className="h-4 w-4" />
                Export JSON Backup
              </button>
              <button
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-[4px] border border-fd-olive/50 bg-fd-olive/12 px-4 py-2 font-display text-xs font-semibold uppercase tracking-[0.06em] text-fd-olive hover:bg-fd-olive hover:text-fd-cream dark:border-fd-olive-light/50 dark:bg-fd-olive/30 dark:text-fd-cream cursor-pointer"
              >
                <Upload className="h-4 w-4" />
                Import JSON Backup
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleImportFile(file);
                }}
              />
            </div>
          </div>

          {/* Cached Ship Stock Profiles */}
          <div>
            <h3 className="mb-3 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
              Cached Wiki Ship Baselines (<span className="font-mono tabular-nums">{cachedList.length}</span>)
            </h3>
            <div className="divide-y divide-slate-200/70 overflow-hidden rounded-[4px] border border-slate-200 dark:divide-fd-steel dark:border-fd-steel">
              {cachedList.map((profile) => (
                <div
                  key={profile.uuid}
                  className="flex items-center justify-between gap-4 px-5 py-3.5"
                >
                  <div>
                    <div className="font-display text-sm font-bold uppercase tracking-[0.03em] text-fd-charcoal dark:text-fd-cream">
                      {profile.name}
                    </div>
                    <div className="font-mono text-xs tabular-nums text-fd-khaki-dark dark:text-fd-khaki">
                      {profile.stockComponents.length} stock components
                      {profile.gameVersion ? ` · ${profile.gameVersion}` : ''} · Updated{' '}
                      {new Date(profile.fetchedAt).toLocaleDateString()}
                    </div>
                  </div>
                  <button
                    onClick={() => handleRefreshStock(profile.uuid)}
                    disabled={refreshingId !== null}
                    className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-200 bg-fd-cream px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal hover:border-fd-olive disabled:opacity-50 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                  >
                    {refreshingId === profile.uuid ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-fd-vermilion" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    Refresh
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
