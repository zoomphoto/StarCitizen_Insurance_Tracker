import { Clock, Database } from 'lucide-react';
import { useEffect, useState } from 'react';
import madeByCommunityBlack from '../assets/MadeByTheCommunity_Black.png';
import madeByCommunityWhite from '../assets/MadeByTheCommunity_White.png';
import {
  getLocalApiSyncConfig,
  subscribeToApiSyncConfig,
} from '../services/apiConfig';
import {
  fetchLocalManifest,
  getCachedLocalManifest,
  shouldUseLocalGameData,
  subscribeToLocalManifest,
  type LocalGameDataManifest,
} from '../services/localGameData';
import type { GlobalApiSyncConfig } from '../types';

const RSI_FANKIT_FAQ_URL =
  'https://support.robertsspaceindustries.com/hc/en-us/articles/360006895793-Star-Citizen-Fankit-and-Fandom-FAQ';

function formatRelativeTime(iso?: string | null, nowMs = Date.now()): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts) || ts <= 0) return '—';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(days / 365)}yr ago`;
}

function formatExactTimestamp(iso?: string | null): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || d.getTime() <= 0) return undefined;
  return d.toLocaleString();
}

export function Footer() {
  const [manifest, setManifest] = useState<LocalGameDataManifest | null>(() =>
    getCachedLocalManifest(),
  );
  const [apiConfig, setApiConfig] = useState<GlobalApiSyncConfig>(() =>
    getLocalApiSyncConfig(),
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    fetchLocalManifest(false)
      .then((m) => {
        if (!cancelled && m) setManifest(m);
      })
      .catch(() => {
        // Non-fatal
      });

    const unsubManifest = subscribeToLocalManifest((m) => {
      setManifest(m);
    });
    const unsubConfig = subscribeToApiSyncConfig((cfg) => {
      setApiConfig(cfg);
    });

    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);

    return () => {
      cancelled = true;
      unsubManifest();
      unsubConfig();
      window.clearInterval(timer);
    };
  }, []);

  const usingLocalFiles = Boolean(manifest && shouldUseLocalGameData(manifest));
  const gameVersion = usingLocalFiles
    ? manifest!.gameVersion
    : apiConfig.pinnedVersion || manifest?.gameVersion || apiConfig.detectedApiVersion;

  const versionSourceLabel =
    apiConfig.pinnedVersion && apiConfig.pinnedVersion !== manifest?.gameVersion
      ? 'Wiki API'
      : 'Game Files';

  const versionTooltipParts: string[] = [];
  if (gameVersion) versionTooltipParts.push(`${versionSourceLabel}: ${gameVersion}`);
  if (usingLocalFiles && manifest?.buildVersion) {
    versionTooltipParts.push(`Build ${manifest.buildVersion}`);
  }
  if (manifest?.extractedAt) {
    const ext = formatExactTimestamp(manifest.extractedAt);
    if (ext) versionTooltipParts.push(`Extracted ${ext}`);
  }
  const versionTooltip = versionTooltipParts.join(' · ') || undefined;

  const syncedTs = apiConfig.lastSyncedAt ? Date.parse(apiConfig.lastSyncedAt) : NaN;
  const extractedTs = manifest?.extractedAt ? Date.parse(manifest.extractedAt) : NaN;
  const updatedIso =
    !Number.isNaN(syncedTs) && !Number.isNaN(extractedTs)
      ? extractedTs >= syncedTs
        ? manifest!.extractedAt
        : apiConfig.lastSyncedAt!
      : apiConfig.lastSyncedAt || manifest?.extractedAt || null;
  const updatedRelative = formatRelativeTime(updatedIso, nowMs);

  const updatedTooltipParts: string[] = [];
  if (apiConfig.lastSyncedAt) {
    const exact = formatExactTimestamp(apiConfig.lastSyncedAt);
    if (exact) updatedTooltipParts.push(`Admin data updated: ${exact}`);
  }
  if (manifest?.extractedAt) {
    const exact = formatExactTimestamp(manifest.extractedAt);
    if (exact) updatedTooltipParts.push(`Game files extracted: ${exact}`);
  }
  const updatedTooltip = updatedTooltipParts.join(' · ') || undefined;

  return (
    <footer className="mt-auto border-t border-slate-200 bg-fd-cream-card/90 backdrop-blur-xs dark:border-fd-steel dark:bg-fd-charcoal/95">
      {/* Industrial accent rail mirroring header */}
      <div className="flex h-[2px] w-full">
        <div className="w-20 bg-fd-vermilion" />
        <div className="w-12 bg-fd-olive" />
        <div className="flex-1 bg-transparent" />
      </div>

      <div className="mx-auto flex max-w-[1760px] flex-col gap-5 px-4 py-5 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-8">
        {/* Official Made by the Community Logo + RSI Fankit Mandatory Disclaimer */}
        <div className="flex items-start gap-4 sm:items-center">
          <a
            href={RSI_FANKIT_FAQ_URL}
            target="_blank"
            rel="noreferrer"
            className="shrink-0 opacity-90 transition-opacity hover:opacity-100"
            title="Star Citizen Fankit and Fandom Guidelines"
            aria-label="Made by the Community — Star Citizen Fankit and Fandom Guidelines"
          >
            <img
              src={madeByCommunityBlack}
              alt="Made by the Community"
              width={56}
              height={56}
              className="h-14 w-14 object-contain dark:hidden"
            />
            <img
              src={madeByCommunityWhite}
              alt="Made by the Community"
              width={56}
              height={56}
              className="hidden h-14 w-14 object-contain dark:block"
            />
          </a>

          <div className="max-w-2xl space-y-1 text-[11px] leading-relaxed text-slate-600 dark:text-fd-khaki">
            <p>
              This is an unofficial Star Citizen fan site, not affiliated with the Cloud Imperium
              group of companies. All content on this site not authored by its host or users are
              property of their respective owners.
            </p>
            <p className="text-[10px] text-slate-500 dark:text-fd-khaki/80">
              Star Citizen®, Squadron 42®, Roberts Space Industries®, and Cloud Imperium® are
              registered trademarks of Cloud Imperium Rights LLC.
            </p>
          </div>
        </div>

        {/* Game Files Version & Admin Data Update Telemetry */}
        <div className="flex flex-wrap items-center gap-2.5 lg:shrink-0 lg:justify-end">
          <div
            title={versionTooltip}
            className="inline-flex items-center gap-2 rounded-[4px] border border-slate-200 bg-fd-cream px-3 py-1.5 dark:border-fd-steel dark:bg-fd-carbon"
          >
            <Database className="h-3.5 w-3.5 shrink-0 text-fd-olive dark:text-fd-olive-pale" />
            <span className="font-display text-[10px] font-bold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
              {versionSourceLabel}
            </span>
            <span className="font-mono text-xs font-semibold tabular-nums text-fd-charcoal dark:text-fd-cream">
              {gameVersion || '—'}
            </span>
          </div>

          <div
            title={updatedTooltip}
            className="inline-flex items-center gap-2 rounded-[4px] border border-slate-200 bg-fd-cream px-3 py-1.5 dark:border-fd-steel dark:bg-fd-carbon"
          >
            <Clock className="h-3.5 w-3.5 shrink-0 text-fd-vermilion" />
            <span className="font-display text-[10px] font-bold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
              Data Updated
            </span>
            <span className="font-mono text-xs font-semibold tabular-nums text-fd-charcoal dark:text-fd-cream">
              {updatedRelative}
            </span>
          </div>
        </div>
      </div>
    </footer>
  );
}
