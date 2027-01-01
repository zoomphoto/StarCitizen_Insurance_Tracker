import { Check, ChevronDown, Settings2, UserCheck, Users } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getPilotDisplayName, PILOT_ACCENT_STYLES } from '../services/pilotStyles';
import type { PilotProfile } from '../types';

interface PilotSwitcherProps {
  pilots: PilotProfile[];
  activePilot: PilotProfile;
  isSwitching?: boolean;
  onSelectPilot: (pilotId: string) => void;
  onOpenManagePilots: () => void;
}

export function PilotSwitcher({
  pilots,
  activePilot,
  isSwitching = false,
  onSelectPilot,
  onOpenManagePilots,
}: PilotSwitcherProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const activeStyle = PILOT_ACCENT_STYLES[activePilot.accent] || PILOT_ACCENT_STYLES.vermilion;
  const hasHandle = Boolean(activePilot.handle.trim());
  const displayName = hasHandle ? activePilot.handle.trim() : 'Set SC Handle';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        disabled={isSwitching}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-[4px] border px-2.5 py-2 text-xs font-medium transition disabled:opacity-60 cursor-pointer ${
          pilots.length > 1 || hasHandle
            ? activeStyle.pill
            : 'border-slate-200 bg-fd-cream-card text-slate-700 hover:border-fd-olive hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream dark:hover:border-fd-khaki/50 dark:hover:bg-fd-steel'
        }`}
        title={
          hasHandle
            ? `Active Star Citizen Pilot: ${activePilot.handle} (click to switch or manage alts)`
            : 'Set your Star Citizen handle or add alt pilots'
        }
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${activeStyle.dot}`} />
        <span className="max-w-[110px] truncate font-mono text-[11px] font-bold tracking-[0.02em] sm:max-w-[140px]">
          {displayName}
        </span>
        {pilots.length > 1 && (
          <span className="hidden rounded-[2px] bg-black/10 px-1 py-0.5 font-mono text-[9px] font-bold uppercase leading-none dark:bg-white/10 xl:inline">
            {pilots.length}
          </span>
        )}
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 opacity-75 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-2 w-64 overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-xl dark:border-fd-steel dark:bg-fd-carbon"
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5 dark:border-fd-steel">
            <span className="inline-flex items-center gap-1.5 font-display text-[10px] font-bold uppercase tracking-[0.08em] text-fd-khaki-dark dark:text-fd-khaki">
              <Users className="h-3.5 w-3.5" />
              Star Citizen Pilots
            </span>
            <span className="font-mono text-[10px] text-slate-400 dark:text-fd-khaki">
              {pilots.length} {pilots.length === 1 ? 'pilot' : 'pilots'}
            </span>
          </div>

          <div className="max-h-64 divide-y divide-slate-200/60 overflow-y-auto py-1 dark:divide-fd-steel/60">
            {pilots.map((pilot) => {
              const isSelected = pilot.id === activePilot.id;
              const style = PILOT_ACCENT_STYLES[pilot.accent] || PILOT_ACCENT_STYLES.vermilion;
              const title = getPilotDisplayName(pilot);
              return (
                <button
                  key={pilot.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    if (!isSelected) {
                      onSelectPilot(pilot.id);
                    } else if (!pilot.handle.trim()) {
                      onOpenManagePilots();
                    }
                  }}
                  className={`flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition cursor-pointer ${
                    isSelected
                      ? 'bg-fd-vermilion/8 dark:bg-fd-steel/80'
                      : 'hover:bg-fd-cream-subtle dark:hover:bg-fd-steel/45'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${style.dot}`} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-mono text-xs font-bold text-fd-charcoal dark:text-fd-cream">
                          {title}
                        </span>
                        {pilot.label && (
                          <span className="rounded-[2px] border border-slate-200 bg-fd-cream-subtle px-1 py-0.5 font-display text-[9px] font-semibold uppercase tracking-[0.05em] text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki">
                            {pilot.label}
                          </span>
                        )}
                      </div>
                      {!pilot.handle.trim() && (
                        <div className="text-[10px] text-amber-600 dark:text-amber-300">
                          Click Manage Pilots to set SC handle
                        </div>
                      )}
                    </div>
                  </div>
                  {isSelected && (
                    <Check className="h-4 w-4 shrink-0 text-fd-vermilion dark:text-fd-cream" />
                  )}
                </button>
              );
            })}
          </div>

          <div className="border-t border-slate-200 bg-fd-cream-subtle/50 p-2 dark:border-fd-steel dark:bg-fd-charcoal/70">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenManagePilots();
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-[4px] border border-slate-200 bg-fd-cream-card px-3 py-2 font-display text-[11px] font-bold uppercase tracking-[0.06em] text-fd-charcoal transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream dark:hover:border-fd-vermilion cursor-pointer"
            >
              {hasHandle ? <Settings2 className="h-3.5 w-3.5" /> : <UserCheck className="h-3.5 w-3.5" />}
              {hasHandle ? 'Manage Pilots & Alts' : 'Set Handle / Add Alt'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
