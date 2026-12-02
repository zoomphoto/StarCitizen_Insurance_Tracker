import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  Database,
  Layers,
  Moon,
  Shield,
  ShoppingCart,
  Sun,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { DataDrawer } from './components/DataDrawer';
import { FleetOverview } from './components/FleetOverview';
import { ImportShipModal } from './components/ImportShipModal';
import { ShipDetailView } from './components/ShipDetailView';
import { ShoppingListView } from './components/ShoppingListView';
import {
  ensureCategoriesLoaded,
  getCachedComponentCatalog,
} from './services/componentCatalog';
import {
  buildAppUrl,
  parseCurrentRoute,
  pushAppRoute,
  type AppRoute,
} from './services/router';
import { reconcileShoppingListForShip } from './services/shoppingReconciler';
import { ensureShipSlugs } from './services/slugs';
import {
  loadShips,
  loadShoppingList,
  loadStockCache,
  saveShips,
  saveShoppingList,
  saveStockCache,
} from './services/storage';
import {
  fetchVehicleStockByUuid,
  findAndFetchVehicleStock,
  shipsMatchSameModel,
} from './services/wikiApi';
import type {
  ComponentCatalogByCategory,
  ComponentCategory,
  ShipStockProfile,
  ShoppingListItem,
  TrackedShip,
} from './types';

const THEME_STORAGE_KEY = 'hangar_ledger_theme';

function getInitialTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
  } catch {
    // ignore
  }
  return 'light';
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => getInitialTheme());
  const [route, setRoute] = useState<AppRoute>(() => parseCurrentRoute());
  const [ships, setShips] = useState<TrackedShip[]>(() => loadShips());
  const [stockCache, setStockCache] = useState<Record<string, ShipStockProfile>>(() =>
    loadStockCache(),
  );
  const [componentCatalog, setComponentCatalog] = useState<ComponentCatalogByCategory>(() =>
    getCachedComponentCatalog(),
  );
  const [shoppingList, setShoppingList] = useState<ShoppingListItem[]>(() => loadShoppingList());

  const ensureCatalogCategories = useCallback((categories: ComponentCategory[]) => {
    if (categories.length === 0) return;
    ensureCategoriesLoaded(categories)
      .then((updated) => {
        setComponentCatalog((prev) => {
          const prevKeys = Object.keys(prev);
          const nextKeys = Object.keys(updated);
          if (
            prevKeys.length === nextKeys.length &&
            nextKeys.every((k) => prev[k as ComponentCategory] === updated[k as ComponentCategory])
          ) {
            return prev;
          }
          return updated;
        });
      })
      .catch(() => {
        // Non-fatal if offline
      });
  }, []);

  // Pre-warm Wiki component metadata for all categories used across the user's fleet
  useEffect(() => {
    const categories = new Set<ComponentCategory>();
    for (const s of ships) {
      for (const it of s.items) categories.add(it.category);
    }
    for (const profile of Object.values(stockCache)) {
      for (const sc of profile.stockComponents) categories.add(sc.category);
    }
    if (categories.size > 0) {
      ensureCatalogCategories(Array.from(categories));
    }
  }, [ships, stockCache, ensureCatalogCategories]);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importInitialTab, setImportInitialTab] = useState<'screenshot' | 'asop' | 'wiki'>('screenshot');
  const [rescanTarget, setRescanTarget] = useState<TrackedShip | null>(null);
  const [dataDrawerOpen, setDataDrawerOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const navigate = useCallback((nextRoute: AppRoute, replace = false) => {
    pushAppRoute(nextRoute, replace);
    setRoute(nextRoute);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  // Sync browser Back / Forward buttons
  useEffect(() => {
    const onPopState = () => {
      setRoute(parseCurrentRoute());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    saveShips(ships);
  }, [ships]);

  useEffect(() => {
    saveStockCache(stockCache);
  }, [stockCache]);

  useEffect(() => {
    saveShoppingList(shoppingList);
  }, [shoppingList]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => setToastMessage(null), 6500);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  const activeShoppingCount = useMemo(
    () => shoppingList.filter((it) => it.status !== 'installed').length,
    [shoppingList],
  );

  const selectedShip = useMemo(() => {
    if (route.page !== 'ship') return null;
    const slugLower = route.slug.toLowerCase();
    return ships.find((s) => s.slug.toLowerCase() === slugLower || s.id === route.slug) || null;
  }, [route, ships]);

  // Keep page title crisp and descriptive per route
  useEffect(() => {
    if (route.page === 'shopping') {
      document.title = 'Shopping List — Hangar Ledger';
    } else if (route.page === 'ship' && selectedShip) {
      const label = selectedShip.nickname
        ? `${selectedShip.name} (${selectedShip.nickname})`
        : selectedShip.name;
      document.title = `${label} — Hangar Ledger`;
    } else {
      document.title = 'Hangar Ledger — Star Citizen Insurance Tracker';
    }
  }, [route, selectedShip]);

  const handleCacheStock = (profile: ShipStockProfile) => {
    setStockCache((prev) => ({ ...prev, [profile.uuid]: profile }));
  };

  const reconcileAndNotify = (updatedShip: TrackedShip) => {
    setShoppingList((prev) => {
      const { updatedList, newlyInstalled } = reconcileShoppingListForShip(updatedShip, prev);
      if (newlyInstalled.length > 0) {
        const names = newlyInstalled.map((p) => p.targetName).join(', ');
        setToastMessage(
          `Shopping list updated! Marked ${names} as installed on ${updatedShip.name}.`,
        );
      }
      return updatedList;
    });
  };

  const handleSaveShip = (saved: TrackedShip) => {
    setShips((prev) => {
      const exists = prev.some((s) => s.id === saved.id);
      const next = exists ? prev.map((s) => (s.id === saved.id ? saved : s)) : [saved, ...prev];
      return ensureShipSlugs(next);
    });
    reconcileAndNotify(saved);
    setImportModalOpen(false);
    setRescanTarget(null);
    navigate({ page: 'ship', slug: saved.slug });
  };

  const handleSaveLoadoutsBulk = (savedShips: TrackedShip[]) => {
    if (savedShips.length === 0) {
      setImportModalOpen(false);
      setRescanTarget(null);
      return;
    }

    const existingIds = new Set(ships.map((s) => s.id));
    let updatedCount = 0;
    let addedCount = 0;
    for (const s of savedShips) {
      if (existingIds.has(s.id)) updatedCount++;
      else addedCount++;
    }

    setShips((prev) => {
      const next = [...prev];
      for (const saved of savedShips) {
        const idx = next.findIndex((s) => s.id === saved.id);
        if (idx >= 0) {
          next[idx] = saved;
        } else {
          next.unshift(saved);
        }
      }
      return ensureShipSlugs(next);
    });

    // Reconcile shopping list across all saved ships
    let currentShopping = shoppingList;
    let installedCount = 0;
    for (const saved of savedShips) {
      const { updatedList, newlyInstalled } = reconcileShoppingListForShip(saved, currentShopping);
      currentShopping = updatedList;
      installedCount += newlyInstalled.length;
    }
    if (installedCount > 0) {
      setShoppingList(currentShopping);
    }

    setImportModalOpen(false);
    setRescanTarget(null);
    navigate({ page: 'fleet' });

    const parts: string[] = [];
    if (updatedCount > 0) parts.push(`${updatedCount} updated`);
    if (addedCount > 0) parts.push(`${addedCount} added`);
    const summary = parts.length > 0 ? ` (${parts.join(', ')})` : '';
    const shopNote =
      installedCount > 0
        ? ` · Marked ${installedCount} planned ${installedCount === 1 ? 'upgrade' : 'upgrades'} as installed.`
        : '';
    setToastMessage(
      `Loaded ${savedShips.length} ${savedShips.length === 1 ? 'ship' : 'ships'}${summary}${shopNote}`,
    );
  };

  const handleSaveShipsBulk = (incomingShips: TrackedShip[], skippedFromReview: number) => {
    const toInsert: TrackedShip[] = [];
    let extraSkipped = 0;

    for (const candidate of incomingShips) {
      const isDup =
        ships.some(
          (existing) =>
            (candidate.shipUuid && existing.shipUuid && candidate.shipUuid === existing.shipUuid) ||
            shipsMatchSameModel(existing.name, candidate.name),
        ) ||
        toInsert.some(
          (existing) =>
            (candidate.shipUuid && existing.shipUuid && candidate.shipUuid === existing.shipUuid) ||
            shipsMatchSameModel(existing.name, candidate.name),
        );
      if (isDup) {
        extraSkipped++;
        continue;
      }
      toInsert.push(candidate);
    }

    if (toInsert.length > 0) {
      setShips((prev) => ensureShipSlugs([...prev, ...toInsert]));
    }

    const addedCount = toInsert.length;
    const totalSkipped = skippedFromReview + extraSkipped;
    setImportModalOpen(false);
    setRescanTarget(null);
    navigate({ page: 'fleet' });

    if (addedCount > 0) {
      const skipPart =
        totalSkipped > 0
          ? ` (${totalSkipped} ${totalSkipped === 1 ? 'duplicate' : 'duplicates'} skipped)`
          : '';
      setToastMessage(
        `Added ${addedCount} ${addedCount === 1 ? 'ship' : 'ships'} from ASOP as Not Updated${skipPart}.`,
      );
    } else if (totalSkipped > 0) {
      setToastMessage(
        `All ${totalSkipped} detected ${totalSkipped === 1 ? 'ship is' : 'ships are'} already in your hangar.`,
      );
    }
  };

  const handleUpdateShip = (updated: TrackedShip) => {
    setShips((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    reconcileAndNotify(updated);
  };

  const handleDeleteShip = (shipId: string) => {
    setShips((prev) => prev.filter((s) => s.id !== shipId));
    setShoppingList((prev) => prev.filter((p) => p.shipId !== shipId));
    navigate({ page: 'fleet' });
  };

  const handleAddShoppingPlan = (plan: ShoppingListItem) => {
    setShoppingList((prev) => {
      const existingIdx = prev.findIndex(
        (p) =>
          p.status !== 'installed' &&
          p.shipId === plan.shipId &&
          plan.replacesItemId &&
          p.replacesItemId === plan.replacesItemId,
      );
      if (existingIdx >= 0) {
        const next = [...prev];
        next[existingIdx] = plan;
        return next;
      }
      return [plan, ...prev];
    });
    setToastMessage(`Added ${plan.targetName} to your shopping list.`);
  };

  const handleTogglePurchased = (id: string) => {
    setShoppingList((prev) =>
      prev.map((p) =>
        p.id === id ? { ...p, status: p.status === 'purchased' ? 'planned' : 'purchased' } : p,
      ),
    );
  };

  const handleChangeShop = (id: string, terminalName: string, priceBuy: number) => {
    setShoppingList((prev) =>
      prev.map((p) =>
        p.id === id ? { ...p, selectedShop: terminalName, unitPrice: priceBuy } : p,
      ),
    );
  };

  const handleApplyPlanToShip = (plan: ShoppingListItem) => {
    const targetShip = ships.find((s) => s.id === plan.shipId);
    if (targetShip) {
      let replaced = false;
      const nextItems = targetShip.items.map((it) => {
        if (
          !replaced &&
          ((plan.replacesItemId && it.id === plan.replacesItemId) ||
            (plan.replacesName &&
              it.category === plan.category &&
              it.name.toLowerCase() === plan.replacesName.toLowerCase()))
        ) {
          replaced = true;
          return {
            ...it,
            name: plan.targetName,
            quantity: plan.quantity,
          };
        }
        return it;
      });

      if (!replaced) {
        nextItems.unshift({
          id: `installed-${Date.now()}`,
          name: plan.targetName,
          quantity: plan.quantity,
          category: plan.category,
          rawType: plan.category,
        });
      }

      const updatedShip: TrackedShip = {
        ...targetShip,
        items: nextItems,
        updatedAt: new Date().toISOString(),
      };
      setShips((prev) => prev.map((s) => (s.id === updatedShip.id ? updatedShip : s)));
    }

    setShoppingList((prev) =>
      prev.map((p) =>
        p.id === plan.id
          ? { ...p, status: 'installed', installedAt: new Date().toISOString() }
          : p,
      ),
    );
    setToastMessage(`Installed ${plan.targetName} on ${plan.shipName} and updated shopping list.`);
  };

  const handleRemoveShoppingPlan = (id: string) => {
    setShoppingList((prev) => prev.filter((p) => p.id !== id));
  };

  const handleClearInstalled = () => {
    setShoppingList((prev) => prev.filter((p) => p.status !== 'installed'));
  };

  const handleSyncStock = async (ship: TrackedShip) => {
    const profile = ship.shipUuid
      ? await fetchVehicleStockByUuid(ship.shipUuid)
      : await findAndFetchVehicleStock(ship.name);
    if (!profile) {
      throw new Error(`Could not find "${ship.name}" on api.star-citizen.wiki.`);
    }
    handleCacheStock(profile);
    if (ship.shipUuid !== profile.uuid) {
      handleUpdateShip({
        ...ship,
        shipUuid: profile.uuid,
        manufacturer: profile.manufacturer,
        role: ship.role || profile.role,
        updatedAt: new Date().toISOString(),
      });
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors duration-200 dark:bg-slate-950 dark:text-slate-100">
      {/* Clean Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/85 backdrop-blur-md dark:border-slate-800/80 dark:bg-slate-900/85">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6 lg:px-8">
          <div className="flex items-center gap-5">
            <a
              href={buildAppUrl({ page: 'fleet' })}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                navigate({ page: 'fleet' });
              }}
              className="flex items-center gap-3 text-left cursor-pointer"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-900 text-amber-400 shadow-xs dark:bg-amber-500/15 dark:ring-1 dark:ring-amber-400/30">
                <Shield className="h-5 w-5" />
              </div>
              <div className="hidden sm:block">
                <div className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                  Hangar Ledger
                </div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Star Citizen Insurance & Upgrades
                </div>
              </div>
            </a>

            {/* Primary View Switcher */}
            <nav className="inline-flex items-center rounded-xl bg-slate-100 p-1 dark:bg-slate-800/90">
              <a
                href={buildAppUrl({ page: 'fleet' })}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigate({ page: 'fleet' });
                }}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition cursor-pointer ${
                  route.page !== 'shopping'
                    ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                <Layers className="h-4 w-4" />
                <span>Fleet</span>
              </a>

              <a
                href={buildAppUrl({ page: 'shopping' })}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigate({ page: 'shopping' });
                }}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition cursor-pointer ${
                  route.page === 'shopping'
                    ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                <ShoppingCart className="h-4 w-4" />
                <span>Shopping List</span>
                {activeShoppingCount > 0 && (
                  <span className="rounded-full bg-amber-500 px-2 py-0.5 text-xs font-bold text-white dark:text-slate-950">
                    {activeShoppingCount}
                  </span>
                )}
              </a>
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white p-2.5 text-slate-700 shadow-xs transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-slate-600" />
              )}
            </button>

            <button
              onClick={() => setDataDrawerOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 shadow-xs transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              title="Backup & Stock Cache"
            >
              <Database className="h-4 w-4 text-slate-500 dark:text-slate-400" />
              <span className="hidden md:inline">Backup</span>
            </button>

            <button
              onClick={() => {
                setRescanTarget(null);
                setImportInitialTab('asop');
                setImportModalOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              title="Import multiple ships from ASOP Fleet Manager screenshots"
            >
              <Layers className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <span className="hidden md:inline">Import ASOP</span>
            </button>

            <button
              onClick={() => {
                setRescanTarget(null);
                setImportInitialTab('screenshot');
                setImportModalOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 cursor-pointer"
            >
              <Camera className="h-4 w-4 text-amber-400 dark:text-slate-950" />
              <span className="hidden sm:inline">Add Ship</span>
            </button>
          </div>
        </div>
      </header>

      {/* Auto-Reconcile Toast Banner */}
      {toastMessage && (
        <div className="mx-auto max-w-6xl px-4 pt-5 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-3.5 text-sm font-medium text-emerald-900 shadow-xs dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-200">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>{toastMessage}</span>
            </div>
            <button
              onClick={() => setToastMessage(null)}
              className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-100 dark:text-emerald-300 dark:hover:bg-emerald-500/20 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        {route.page === 'shopping' ? (
          <ShoppingListView
            items={shoppingList}
            onTogglePurchased={handleTogglePurchased}
            onChangeShop={handleChangeShop}
            onApplyToShip={handleApplyPlanToShip}
            onRemoveItem={handleRemoveShoppingPlan}
            onClearInstalled={handleClearInstalled}
            onOpenShip={(shipId) => {
              const target = ships.find((s) => s.id === shipId);
              if (target) {
                navigate({ page: 'ship', slug: target.slug });
              } else {
                navigate({ page: 'fleet' });
              }
            }}
          />
        ) : route.page === 'ship' ? (
          selectedShip ? (
            <ShipDetailView
              ship={selectedShip}
              stockProfile={selectedShip.shipUuid ? stockCache[selectedShip.shipUuid] : undefined}
              componentCatalog={componentCatalog}
              onEnsureCatalogCategories={ensureCatalogCategories}
              shoppingItems={shoppingList}
              onBack={() => navigate({ page: 'fleet' })}
              onUpdateShip={handleUpdateShip}
              onDeleteShip={handleDeleteShip}
              onSyncStock={handleSyncStock}
              onRescanScreenshot={(ship) => {
                setRescanTarget(ship);
                setImportInitialTab('screenshot');
                setImportModalOpen(true);
              }}
              onAddShoppingPlan={handleAddShoppingPlan}
              onRemoveShoppingPlan={handleRemoveShoppingPlan}
              onOpenShoppingList={() => navigate({ page: 'shopping' })}
            />
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Ship not found</h2>
              <p className="mt-2 text-base text-slate-500 dark:text-slate-400">
                No ship with URL <code className="font-mono">/ship/{route.slug}</code> is saved in
                this browser’s hangar.
              </p>
              <button
                onClick={() => navigate({ page: 'fleet' })}
                className="mt-6 inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to Fleet
              </button>
            </div>
          )
        ) : (
          <FleetOverview
            ships={ships}
            stockCache={stockCache}
            componentCatalog={componentCatalog}
            shoppingItems={shoppingList}
            onSelectShip={(slug) => navigate({ page: 'ship', slug })}
            onOpenImport={() => {
              setRescanTarget(null);
              setImportInitialTab('screenshot');
              setImportModalOpen(true);
            }}
            onOpenAsopImport={() => {
              setRescanTarget(null);
              setImportInitialTab('asop');
              setImportModalOpen(true);
            }}
          />
        )}
      </main>

      {/* Import / Screenshot OCR Modal */}
      {importModalOpen && (
        <ImportShipModal
          existingShip={rescanTarget}
          initialTab={importInitialTab}
          allShips={ships}
          stockCache={stockCache}
          onCacheStock={handleCacheStock}
          onSaveShip={handleSaveShip}
          onSaveLoadoutsBulk={handleSaveLoadoutsBulk}
          onSaveShipsBulk={handleSaveShipsBulk}
          onClose={() => {
            setImportModalOpen(false);
            setRescanTarget(null);
          }}
        />
      )}

      {/* Local Storage & Stock Cache Drawer */}
      {dataDrawerOpen && (
        <DataDrawer
          ships={ships}
          stockCache={stockCache}
          shoppingList={shoppingList}
          onCacheStock={handleCacheStock}
          onImportSnapshot={(importedShips, importedCache, importedShopping) => {
            setShips(ensureShipSlugs(importedShips));
            setStockCache((prev) => ({ ...prev, ...importedCache }));
            if (importedShopping) setShoppingList(importedShopping);
          }}
          onClose={() => setDataDrawerOpen(false)}
        />
      )}
    </div>
  );
}
