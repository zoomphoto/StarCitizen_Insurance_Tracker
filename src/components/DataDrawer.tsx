import { Database, Download, Loader2, RefreshCw, Upload, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { exportHangarSnapshot, parseHangarSnapshot } from '../services/storage';
import { fetchVehicleStockByUuid } from '../services/wikiApi';
import type { ShipStockProfile, ShoppingListItem, TrackedShip } from '../types';

interface DataDrawerProps {
  ships: TrackedShip[];
  stockCache: Record<string, ShipStockProfile>;
  shoppingList: ShoppingListItem[];
  isCloudSignedIn?: boolean;
  onCacheStock: (profile: ShipStockProfile) => void;
  onImportSnapshot: (
    ships: TrackedShip[],
    cache: Record<string, ShipStockProfile>,
    shoppingList?: ShoppingListItem[],
  ) => void;
  onClose: () => void;
}

export function DataDrawer({
  ships,
  stockCache,
  shoppingList,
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
    const json = exportHangarSnapshot(ships, stockCache, shoppingList);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hangar-ledger-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg('Backup JSON downloaded (includes ships, stock cache, and shopping list).');
  };

  const handleImportFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const snap = parseHangarSnapshot(reader.result as string);
        onImportSnapshot(snap.ships, snap.stockCache, snap.shoppingList);
        setStatusMsg(`Imported ${snap.ships.length} ships successfully.`);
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
      const updated = await fetchVehicleStockByUuid(uuid);
      onCacheStock(updated);
      setStatusMsg(`Refreshed ${updated.name} stock data from Star Citizen Wiki.`);
    } catch {
      setStatusMsg('Could not reach api.star-citizen.wiki right now.');
    } finally {
      setRefreshingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs dark:bg-black/75">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl dark:border dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-5 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Backup &amp; Wiki Stock Cache
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {isCloudSignedIn
                  ? 'Synced online with Firebase Firestore & Storage, plus portable JSON backups.'
                  : 'Stored locally in your browser — sign in with Firebase to sync online across devices.'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-6">
          {statusMsg && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200">
              {statusMsg}
            </div>
          )}

          {/* Backup / Restore */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 dark:border-slate-800 dark:bg-slate-800/50">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Backup & Portability
            </h3>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Export your tracked ships and cached Wiki stock profiles as JSON so you can move
              between local dev and GitHub Pages anytime.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                onClick={handleExport}
                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950 dark:font-semibold dark:hover:bg-amber-400 cursor-pointer"
              >
                <Download className="h-4 w-4" />
                Export JSON Backup
              </button>
              <button
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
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
            <h3 className="mb-3 text-base font-semibold text-slate-900 dark:text-white">
              Cached Wiki Ship Baselines ({cachedList.length})
            </h3>
            <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {cachedList.map((profile) => (
                <div
                  key={profile.uuid}
                  className="flex items-center justify-between gap-4 px-5 py-3.5"
                >
                  <div>
                    <div className="text-base font-semibold text-slate-900 dark:text-white">
                      {profile.name}
                    </div>
                    <div className="text-sm text-slate-500 dark:text-slate-400">
                      {profile.stockComponents.length} stock components · Updated{' '}
                      {new Date(profile.fetchedAt).toLocaleDateString()}
                    </div>
                  </div>
                  <button
                    onClick={() => handleRefreshStock(profile.uuid)}
                    disabled={refreshingId !== null}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    {refreshingId === profile.uuid ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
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
