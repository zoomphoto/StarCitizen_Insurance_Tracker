interface FleetDockEmblemProps {
  size?: number;
  className?: string;
}

/**
 * Standalone FleetDock Docking-Clamp Emblem.
 * Designed to stay crisp down to 24px × 24px for compact nav and favicons.
 */
export function FleetDockEmblem({ size = 36, className = '' }: FleetDockEmblemProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Octagonal industrial docking housing */}
      <polygon points="34,7 66,7 93,34 93,66 66,93 34,93 7,66 7,34" fill="#181A19" />

      {/* Left Clamp Arm — Matte Olive (#454D32) */}
      <path d="M48 6H36L11 31V69L36 94H48V82H38L23 67V33L38 18H48V6Z" fill="#454D32" />
      <path d="M23 36L40 46V54L23 64V36Z" fill="#454D32" />
      <path d="M25 27L39 36L35 41L21 32L25 27Z" fill="#454D32" />
      <path d="M25 73L39 64L35 59L21 68L25 73Z" fill="#454D32" />

      {/* Right Clamp Arm — Burnt Vermilion (#C83224) */}
      <path d="M52 6H64L89 31V69L64 94H52V82H62L77 67V33L62 18H52V6Z" fill="#C83224" />
      <path d="M77 36L60 46V54L77 64V36Z" fill="#C83224" />
      <path d="M75 27L61 36L65 41L79 32L75 27Z" fill="#C83224" />
      <path d="M75 73L61 64L65 59L79 68L75 73Z" fill="#C83224" />

      {/* Mechanical interlock latches & channels */}
      <rect x="46" y="7" width="8" height="9" fill="#181A19" />
      <rect x="46" y="84" width="8" height="9" fill="#181A19" />
      <path d="M46 10H54V14H46V10Z" fill="#454D32" />
      <path d="M46 86H54V90H46V86Z" fill="#C83224" />
      <path d="M10 49H23V51H10V49Z" fill="#181A19" />
      <path d="M77 49H90V51H77V49Z" fill="#181A19" />

      {/* Technical stencil markings */}
      <path d="M18 33L25 37L23.5 39.5L16.5 35.5L18 33Z" fill="#F4EFE6" />
      <path d="M23.5 31L19.5 38L17 36.5L21 29.5L23.5 31Z" fill="#F4EFE6" />
      <path d="M64 13L74 19L72.5 21.5L62.5 15.5L64 13Z" fill="#F4EFE6" />
      <rect x="78" y="33" width="4" height="2.2" transform="rotate(-30 78 33)" fill="#F4EFE6" />
      <rect x="20" y="77" width="6" height="2" transform="rotate(32 20 77)" fill="#F4EFE6" />

      {/* Spacecraft Silhouette Dark Backing */}
      <path
        d="M50 18C55 24 58 34 59 47L76 67V75L64 76L63 82H55L53 78H47L45 82H37L36 76L24 75V67L41 47C42 34 45 24 50 18Z"
        fill="#181A19"
      />

      {/* Spacecraft Silhouette — Warm Off-White (#F4EFE6) */}
      <path
        d="M50 22C53.6 27.5 55.6 36.5 56.2 48.5L72 67V72.5L61.5 73.2L60.5 78.5H54.5L53 75.5H47L45.5 78.5H39.5L38.5 73.2L28 72.5V67L43.8 48.5C44.4 36.5 46.4 27.5 50 22Z"
        fill="#F4EFE6"
      />

      {/* Cockpit canopy & fuselage panel lines */}
      <path
        d="M50 32C47.5 32 45.8 34 45.4 36.8C47 35.6 48.4 35 50 35C51.6 35 53 35.6 54.6 36.8C54.2 34 52.5 32 50 32Z"
        fill="#181A19"
      />
      <rect x="44.2" y="53" width="1.6" height="17" fill="#181A19" />
      <rect x="54.2" y="53" width="1.6" height="17" fill="#181A19" />
      <rect x="49.2" y="61" width="1.6" height="11" fill="#181A19" />
      <path d="M35.5 63L33.5 71.5H35.3L37.3 63H35.5Z" fill="#181A19" />
      <path d="M64.5 63L66.5 71.5H64.7L62.7 63H64.5Z" fill="#181A19" />
    </svg>
  );
}

interface FleetDockLockupProps {
  compact?: boolean;
  className?: string;
}

/**
 * Horizontal FleetDock Lockup for Navigation Headers.
 * - Light theme: transparent lockup with Industrial Charcoal wordmark
 * - Dark theme: charcoal header lockup with Warm Off-White wordmark & notched Burnt Vermilion rule
 * - Maintains clear space around the lockup proportional to the emblem height
 */
export function FleetDockLockup({ compact = false, className = '' }: FleetDockLockupProps) {
  return (
    <div
      className={`inline-flex items-center gap-3 select-none ${compact ? 'py-1 pr-2' : 'py-1 pr-3'} ${className}`}
    >
      <FleetDockEmblem size={compact ? 28 : 38} className="shrink-0" />
      {!compact && (
        <div className="hidden sm:flex flex-col justify-center">
          <span className="font-display text-[21px] font-bold leading-none uppercase tracking-[0.06em] text-fd-charcoal dark:text-fd-cream">
            FLEETDOCK
          </span>
          {/* Iconic notched vermilion rule beneath wordmark */}
          <svg
            viewBox="0 0 180 6"
            className="mt-1.5 h-[5px] w-full"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path
              d="M0 1H180V4.5H163L160 3H20L17 4.5H0V1Z"
              fill="#C83224"
            />
          </svg>
        </div>
      )}
    </div>
  );
}
