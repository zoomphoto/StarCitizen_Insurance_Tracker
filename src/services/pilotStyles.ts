import type { PilotAccent, PilotProfile } from '../types';

export interface PilotAccentStyle {
  dot: string;
  pill: string;
  border: string;
  badge: string;
  label: string;
}

export const PILOT_ACCENT_STYLES: Record<PilotAccent, PilotAccentStyle> = {
  vermilion: {
    dot: 'bg-fd-vermilion',
    pill: 'border-fd-vermilion/45 bg-fd-vermilion/12 text-fd-vermilion dark:border-fd-vermilion/55 dark:bg-fd-vermilion/20 dark:text-fd-cream',
    border: 'border-fd-vermilion/50',
    badge: 'bg-fd-vermilion/15 text-fd-vermilion dark:bg-fd-vermilion/25 dark:text-fd-cream',
    label: 'Vermilion',
  },
  olive: {
    dot: 'bg-fd-olive dark:bg-fd-olive-pale',
    pill: 'border-fd-olive/45 bg-fd-olive/12 text-fd-olive dark:border-fd-olive-light/50 dark:bg-fd-olive/30 dark:text-fd-cream',
    border: 'border-fd-olive/50',
    badge: 'bg-fd-olive/15 text-fd-olive dark:bg-fd-olive/30 dark:text-fd-cream',
    label: 'Olive',
  },
  sky: {
    dot: 'bg-sky-500',
    pill: 'border-sky-500/45 bg-sky-500/12 text-sky-700 dark:border-sky-400/50 dark:bg-sky-500/20 dark:text-sky-200',
    border: 'border-sky-500/50',
    badge: 'bg-sky-500/15 text-sky-700 dark:bg-sky-500/25 dark:text-sky-200',
    label: 'Sky',
  },
  amber: {
    dot: 'bg-amber-500',
    pill: 'border-amber-500/45 bg-amber-500/12 text-amber-800 dark:border-amber-400/50 dark:bg-amber-500/20 dark:text-amber-200',
    border: 'border-amber-500/50',
    badge: 'bg-amber-500/15 text-amber-800 dark:bg-amber-500/25 dark:text-amber-200',
    label: 'Amber',
  },
  violet: {
    dot: 'bg-violet-500',
    pill: 'border-violet-500/45 bg-violet-500/12 text-violet-700 dark:border-violet-400/50 dark:bg-violet-500/20 dark:text-violet-200',
    border: 'border-violet-500/50',
    badge: 'bg-violet-500/15 text-violet-700 dark:bg-violet-500/25 dark:text-violet-200',
    label: 'Violet',
  },
};

export const PILOT_ACCENT_OPTIONS: PilotAccent[] = [
  'vermilion',
  'sky',
  'amber',
  'olive',
  'violet',
];

export function getPilotDisplayName(pilot: PilotProfile): string {
  return pilot.handle.trim() || pilot.label?.trim() || (pilot.isPrimary ? 'Main Pilot' : pilot.id);
}
