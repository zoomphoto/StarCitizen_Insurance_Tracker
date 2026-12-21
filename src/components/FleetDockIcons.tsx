import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

/**
 * Custom FleetDock Industrial Aerospace Navigation Icons
 * Mapped left-to-right to the brand icon system:
 * 1. Hangar, 2. Insurance, 3. Manifest, 4. Docking/Fleet,
 * 5. Cargo/Loadout, 6. Scanner/Search, 7. Claim Timer, 8. Settings
 */

/** 1. Hangar — Aerospace bay structure & bay doors */
export function HangarIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" strokeLinejoin="miter" className={className} {...props}>
      <path d="M2 10L12 4L22 10V20H18V12H6V20H2V10Z" />
      <path d="M9 20V15H15V20" />
      <path d="M12 8V10" />
    </svg>
  );
}

/** 2. Insurance — Chamfered aerospace coverage shield */
export function InsuranceIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" strokeLinejoin="miter" className={className} {...props}>
      <path d="M12 3L20 6V12.5C20 16.8 16.5 19.8 12 21.5C7.5 19.8 4 16.8 4 12.5V6L12 3Z" />
      <path d="M9 12.2L11 14.2L15.5 9.7" />
    </svg>
  );
}

/** 3. Manifest — Clipped technical manifest / procurement checklist */
export function ManifestIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" strokeLinejoin="miter" className={className} {...props}>
      <path d="M5 3H15L19 7V21H5V3Z" />
      <path d="M15 3V7H19" />
      <path d="M8.5 11.5H15.5" />
      <path d="M8.5 15.5H13.5" />
      <path d="M8.5 7.5H11.5" />
    </svg>
  );
}

/** 4. Docking / Fleet — Segmented octagonal docking clamp */
export function DockingFleetIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" strokeLinejoin="miter" className={className} {...props}>
      <path d="M9 3H6L3 6V18L6 21H9" />
      <path d="M15 3H18L21 6V18L18 21H15" />
      <path d="M12 7L15 14L12 13L9 14L12 7Z" />
      <path d="M3 12H6" />
      <path d="M18 12H21" />
    </svg>
  );
}

/** 5. Cargo / Loadout — Modular hardpoint crate */
export function CargoLoadoutIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" strokeLinejoin="miter" className={className} {...props}>
      <path d="M4 7L12 3L20 7V17L12 21L4 17V7Z" />
      <path d="M4 7L12 11L20 7" />
      <path d="M12 11V21" />
    </svg>
  );
}

/** 6. Scanner / Search — Aerospace targeting reticle & component scanner */
export function ScannerSearchIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" strokeLinejoin="miter" className={className} {...props}>
      <path d="M4 8V4H8" />
      <path d="M16 4H20V8" />
      <path d="M20 16V20H16" />
      <path d="M8 20H4V16" />
      <circle cx="12" cy="12" r="3.5" />
      <path d="M12 6.5V8.5" />
      <path d="M12 15.5V17.5" />
    </svg>
  );
}

/** 7. Claim Timer — Chamfered chronometer */
export function ClaimTimerIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" strokeLinejoin="miter" className={className} {...props}>
      <path d="M9 3H15" />
      <path d="M8 6H16L20 10V16L16 20H8L4 16V10L8 6Z" />
      <path d="M12 9.5V13L14.5 14.5" />
    </svg>
  );
}

/** 8. Settings — Hexagonal technical calibration node */
export function SettingsIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" strokeLinejoin="miter" className={className} {...props}>
      <path d="M9 3H15L20 9V15L15 21H9L4 15V9L9 3Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}
