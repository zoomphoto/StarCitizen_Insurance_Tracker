import {
  AlertCircle,
  Check,
  Edit3,
  Plus,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { MAX_PILOTS, normalizePilotHandle } from '../services/storage';
import type { PilotAccent, PilotProfile } from '../types';
import {
  getPilotDisplayName,
  PILOT_ACCENT_OPTIONS,
  PILOT_ACCENT_STYLES,
} from '../services/pilotStyles';

interface PilotManagerModalProps {
  pilots: PilotProfile[];
  activePilotId: string;
  onSelectPilot: (pilotId: string) => void;
  onUpdatePilot: (
    pilotId: string,
    updates: { handle: string; label?: string; accent: PilotAccent },
  ) => void;
  onAddPilot: (payload: {
    handle: string;
    label?: string;
    accent: PilotAccent;
    switchImmediately: boolean;
  }) => void;
  onDeletePilot: (pilotId: string) => Promise<void>;
  onClose: () => void;
}

export function PilotManagerModal({
  pilots,
  activePilotId,
  onSelectPilot,
  onUpdatePilot,
  onAddPilot,
  onDeletePilot,
  onClose,
}: PilotManagerModalProps) {
  const [editingId, setEditingId] = useState<string | null>(() => {
    const primary = pilots.find((p) => p.isPrimary);
    return primary && !primary.handle.trim() ? primary.id : null;
  });
  const [editHandle, setEditHandle] = useState<string>(() => {
    const primary = pilots.find((p) => p.isPrimary);
    return primary && !primary.handle.trim() ? primary.handle : '';
  });
  const [editLabel, setEditLabel] = useState<string>(() => {
    const primary = pilots.find((p) => p.isPrimary);
    return primary && !primary.handle.trim() ? primary.label || 'Main' : '';
  });
  const [editAccent, setEditAccent] = useState<PilotAccent>(() => {
    const primary = pilots.find((p) => p.isPrimary);
    return primary?.accent || 'vermilion';
  });

  // New alt form
  const [newHandle, setNewHandle] = useState('');
  const [newLabel, setNewLabel] = useState('Alt');
  const [newAccent, setNewAccent] = useState<PilotAccent>(() => {
    const used = new Set(pilots.map((p) => p.accent));
    return PILOT_ACCENT_OPTIONS.find((a) => !used.has(a)) || 'sky';
  });
  const [switchToNew, setSwitchToNew] = useState(true);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const startEdit = (pilot: PilotProfile) => {
    setErrorMsg(null);
    setConfirmDeleteId(null);
    setEditingId(pilot.id);
    setEditHandle(pilot.handle);
    setEditLabel(pilot.label || '');
    setEditAccent(pilot.accent);
  };

  const handleSaveEdit = (e: React.FormEvent, pilotId: string) => {
    e.preventDefault();
    const cleaned = normalizePilotHandle(editHandle);
    if (!cleaned) {
      setErrorMsg('Please enter your Star Citizen handle (e.g. jdellio).');
      return;
    }
    const duplicate = pilots.some(
      (p) => p.id !== pilotId && p.handle.trim().toLowerCase() === cleaned.toLowerCase(),
    );
    if (duplicate) {
      setErrorMsg(`Another pilot profile already uses the handle "${cleaned}".`);
      return;
    }
    setErrorMsg(null);
    onUpdatePilot(pilotId, {
      handle: cleaned,
      label: editLabel.trim().slice(0, 32) || undefined,
      accent: editAccent,
    });
    setEditingId(null);
  };

  const handleCreateAlt = (e: React.FormEvent) => {
    e.preventDefault();
    if (pilots.length >= MAX_PILOTS) {
      setErrorMsg(`You can configure up to ${MAX_PILOTS} pilot profiles per account.`);
      return;
    }
    const cleaned = normalizePilotHandle(newHandle);
    if (!cleaned) {
      setErrorMsg('Enter the alt’s Star Citizen handle (e.g. photonglitch).');
      return;
    }
    const duplicate = pilots.some(
      (p) => p.handle.trim().toLowerCase() === cleaned.toLowerCase(),
    );
    if (duplicate) {
      setErrorMsg(`A pilot profile for "${cleaned}" already exists.`);
      return;
    }
    setErrorMsg(null);
    onAddPilot({
      handle: cleaned,
      label: newLabel.trim().slice(0, 32) || undefined,
      accent: newAccent,
      switchImmediately: switchToNew,
    });
    setNewHandle('');
    setNewLabel('Alt');
    const nextUsed = new Set([...pilots.map((p) => p.accent), newAccent]);
    setNewAccent(PILOT_ACCENT_OPTIONS.find((a) => !nextUsed.has(a)) || 'amber');
    if (switchToNew) {
      onClose();
    }
  };

  const handleConfirmDelete = async (pilotId: string) => {
    setDeletingId(pilotId);
    setErrorMsg(null);
    try {
      await onDeletePilot(pilotId);
      setConfirmDeleteId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete pilot profile.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-fd-charcoal/75 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-2xl dark:border-fd-steel dark:bg-fd-carbon">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-fd-steel">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[4px] border border-fd-vermilion/40 bg-fd-vermilion/12 text-fd-vermilion">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
                Star Citizen Pilots &amp; Alts
              </h2>
              <p className="text-xs text-fd-khaki-dark dark:text-fd-khaki">
                Separate Fleet, ASOP, Reputation, Blueprints &amp; Manifest per pilot under one login.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[4px] p-2 text-fd-khaki hover:bg-fd-cream-subtle hover:text-fd-charcoal dark:hover:bg-fd-steel dark:hover:text-fd-cream cursor-pointer"
            aria-label="Close Manage Pilots"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {errorMsg && (
            <div className="flex items-start gap-2.5 rounded-[4px] border border-fd-vermilion/50 border-l-4 border-l-fd-vermilion bg-fd-vermilion/10 px-4 py-3 text-xs text-fd-vermilion dark:text-fd-cream">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-fd-vermilion" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Info callout */}
          <div className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 p-3.5 text-xs leading-relaxed text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal/70 dark:text-fd-khaki">
            Set each pilot’s exact <strong className="text-fd-charcoal dark:text-fd-cream">Star Citizen Handle</strong>{' '}
            (e.g. <code className="font-mono text-[11px] font-semibold">jdellio</code>,{' '}
            <code className="font-mono text-[11px] font-semibold">photonglitch</code>). FleetDock uses the
            handle to filter <code className="font-mono text-[11px]">Game.log</code> blueprint scans to the active
            character and show cross-alt ownership hints on Blueprints.
          </div>

          {/* Configured Pilots List */}
          <div className="space-y-2.5">
            <div className="font-display text-[11px] font-bold uppercase tracking-[0.07em] text-fd-khaki-dark dark:text-fd-khaki">
              Your Pilots ({pilots.length})
            </div>

            <div className="divide-y divide-slate-200 overflow-hidden rounded-[4px] border border-slate-200 dark:divide-fd-steel dark:border-fd-steel">
              {pilots.map((pilot) => {
                const isActive = pilot.id === activePilotId;
                const isEditing = editingId === pilot.id;
                const style = PILOT_ACCENT_STYLES[pilot.accent] || PILOT_ACCENT_STYLES.vermilion;

                return (
                  <div
                    key={pilot.id}
                    className={`p-3.5 ${
                      isActive ? 'bg-fd-vermilion/5 dark:bg-fd-steel/40' : 'bg-fd-cream-card dark:bg-fd-carbon'
                    }`}
                  >
                    {isEditing ? (
                      <form onSubmit={(e) => handleSaveEdit(e, pilot.id)} className="space-y-3">
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block font-display text-[10px] font-bold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                              Star Citizen Handle *
                            </label>
                            <input
                              type="text"
                              value={editHandle}
                              onChange={(e) => setEditHandle(e.target.value)}
                              placeholder="e.g. jdellio"
                              maxLength={48}
                              autoFocus
                              className="w-full rounded-[4px] border border-slate-300 bg-fd-cream px-3 py-1.5 font-mono text-xs text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block font-display text-[10px] font-bold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                              Role Label (optional)
                            </label>
                            <input
                              type="text"
                              value={editLabel}
                              onChange={(e) => setEditLabel(e.target.value)}
                              placeholder="Main, Hauler, Combat…"
                              maxLength={32}
                              className="w-full rounded-[4px] border border-slate-300 bg-fd-cream px-3 py-1.5 text-xs text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className="font-display text-[10px] font-bold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                              Color:
                            </span>
                            {PILOT_ACCENT_OPTIONS.map((acc) => {
                              const accStyle = PILOT_ACCENT_STYLES[acc];
                              return (
                                <button
                                  key={acc}
                                  type="button"
                                  onClick={() => setEditAccent(acc)}
                                  className={`flex h-5 w-5 items-center justify-center rounded-full ${accStyle.dot} transition cursor-pointer ${
                                    editAccent === acc
                                      ? 'ring-2 ring-fd-charcoal ring-offset-2 dark:ring-fd-cream dark:ring-offset-fd-carbon'
                                      : 'opacity-65 hover:opacity-100'
                                  }`}
                                  title={accStyle.label}
                                  aria-label={`Accent ${accStyle.label}`}
                                />
                              );
                            })}
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(null);
                                setErrorMsg(null);
                              }}
                              className="rounded-[4px] border border-slate-300 px-2.5 py-1 font-display text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-600 dark:border-fd-steel dark:text-fd-khaki cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              className="inline-flex items-center gap-1 rounded-[4px] bg-fd-vermilion px-3 py-1 font-display text-[10px] font-bold uppercase tracking-[0.06em] text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
                            >
                              <Check className="h-3 w-3" />
                              Save
                            </button>
                          </div>
                        </div>
                      </form>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className={`h-3 w-3 shrink-0 rounded-full ${style.dot}`} />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate font-mono text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                                {getPilotDisplayName(pilot)}
                              </span>
                              {pilot.label && (
                                <span className="rounded-[2px] border border-slate-200 bg-fd-cream-subtle px-1.5 py-0.5 font-display text-[9px] font-semibold uppercase tracking-[0.06em] text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki">
                                  {pilot.label}
                                </span>
                              )}
                              {pilot.isPrimary && (
                                <span className="rounded-[2px] bg-fd-olive/15 px-1.5 py-0.5 font-display text-[9px] font-bold uppercase tracking-[0.05em] text-fd-olive dark:bg-fd-olive/30 dark:text-fd-cream">
                                  Primary
                                </span>
                              )}
                              {isActive && (
                                <span className="inline-flex items-center gap-1 rounded-[2px] bg-fd-vermilion/15 px-1.5 py-0.5 font-display text-[9px] font-bold uppercase tracking-[0.05em] text-fd-vermilion dark:text-fd-cream">
                                  <UserCheck className="h-2.5 w-2.5" />
                                  Active
                                </span>
                              )}
                            </div>
                            {!pilot.handle.trim() && (
                              <div className="mt-0.5 text-[11px] text-amber-600 dark:text-amber-300">
                                No Star Citizen handle set yet — click Edit to set it.
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {!isActive && (
                            <button
                              type="button"
                              onClick={() => {
                                onSelectPilot(pilot.id);
                                onClose();
                              }}
                              className="rounded-[4px] border border-fd-olive/50 bg-fd-olive/12 px-2.5 py-1 font-display text-[10px] font-bold uppercase tracking-[0.05em] text-fd-olive hover:bg-fd-olive hover:text-fd-cream dark:border-fd-olive-light/50 dark:bg-fd-olive/30 dark:text-fd-cream cursor-pointer"
                            >
                              Switch
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => startEdit(pilot)}
                            className="inline-flex items-center gap-1 rounded-[4px] border border-slate-200 bg-fd-cream px-2 py-1 font-display text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-600 hover:border-fd-olive hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                          >
                            <Edit3 className="h-3 w-3" />
                            Edit
                          </button>

                          {!pilot.isPrimary &&
                            (confirmDeleteId === pilot.id ? (
                              <div className="flex items-center gap-1 rounded-[4px] border border-fd-vermilion/50 bg-fd-vermilion/10 px-2 py-0.5">
                                <span className="text-[10px] font-semibold text-fd-vermilion dark:text-fd-cream">
                                  Delete alt?
                                </span>
                                <button
                                  type="button"
                                  disabled={deletingId === pilot.id}
                                  onClick={() => void handleConfirmDelete(pilot.id)}
                                  className="rounded-[2px] bg-fd-vermilion px-1.5 py-0.5 font-display text-[9px] font-bold uppercase text-fd-cream cursor-pointer disabled:opacity-50"
                                >
                                  {deletingId === pilot.id ? '…' : 'Yes'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="rounded-[2px] border border-slate-300 px-1.5 py-0.5 font-display text-[9px] uppercase text-slate-600 dark:border-fd-steel dark:text-fd-khaki cursor-pointer"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(pilot.id)}
                                className="rounded-[4px] border border-slate-200 p-1.5 text-slate-400 hover:border-fd-vermilion/50 hover:text-fd-vermilion dark:border-fd-steel dark:text-fd-khaki cursor-pointer"
                                title={`Remove alt pilot ${getPilotDisplayName(pilot)}`}
                                aria-label={`Delete ${getPilotDisplayName(pilot)}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Add New Alt Pilot Form */}
          <form
            onSubmit={handleCreateAlt}
            className="space-y-3 rounded-[4px] border border-slate-200 bg-fd-cream p-4 dark:border-fd-steel dark:bg-fd-charcoal/70"
          >
            <div className="font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-charcoal dark:text-fd-cream">
              Add Alt Pilot
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-display text-[10px] font-bold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                  Alt Star Citizen Handle *
                </label>
                <input
                  type="text"
                  value={newHandle}
                  onChange={(e) => setNewHandle(e.target.value)}
                  placeholder="e.g. photonglitch"
                  maxLength={48}
                  className="w-full rounded-[4px] border border-slate-200 bg-fd-cream-card px-3 py-2 font-mono text-xs text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream"
                />
              </div>
              <div>
                <label className="mb-1 block font-display text-[10px] font-bold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                  Role Label (optional)
                </label>
                <input
                  type="text"
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="Alt, Hauler, Salvage…"
                  maxLength={32}
                  className="w-full rounded-[4px] border border-slate-200 bg-fd-cream-card px-3 py-2 text-xs text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="font-display text-[10px] font-bold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                  Badge Color:
                </span>
                {PILOT_ACCENT_OPTIONS.map((acc) => {
                  const accStyle = PILOT_ACCENT_STYLES[acc];
                  return (
                    <button
                      key={acc}
                      type="button"
                      onClick={() => setNewAccent(acc)}
                      className={`h-5 w-5 rounded-full ${accStyle.dot} transition cursor-pointer ${
                        newAccent === acc
                          ? 'ring-2 ring-fd-charcoal ring-offset-2 dark:ring-fd-cream dark:ring-offset-fd-charcoal'
                          : 'opacity-65 hover:opacity-100'
                      }`}
                      title={accStyle.label}
                      aria-label={`New pilot color ${accStyle.label}`}
                    />
                  );
                })}
              </div>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-fd-khaki cursor-pointer">
                <input
                  type="checkbox"
                  checked={switchToNew}
                  onChange={(e) => setSwitchToNew(e.target.checked)}
                  className="h-3.5 w-3.5 accent-fd-vermilion"
                />
                Switch to new alt after adding
              </label>
            </div>

            <button
              type="submit"
              disabled={!newHandle.trim() || pilots.length >= MAX_PILOTS}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-[4px] bg-fd-vermilion px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream transition hover:bg-fd-vermilion-hover disabled:opacity-50 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Add Alt Pilot
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
