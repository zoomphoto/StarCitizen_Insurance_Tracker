# FleetDock — Brand & Design System Specifications

Brand identity and visual design tokens for **FleetDock** (Star Citizen Ship Inventory & Insurance Tracker).

---

## 1. Core Brand Colors

### Primary Palette
| Token | Name | HEX | RGB | Use Case |
| :--- | :--- | :--- | :--- | :--- |
| `color-primary-olive` | Matte Olive | `#4C543A` | `rgb(76, 84, 58)` | Secondary CTAs, navigation accents, active tab indicators, in-hangar tags |
| `color-accent-vermilion` | Burnt Vermilion | `#C83E2D` | `rgb(200, 62, 45)` | Primary CTAs, active claims, urgency badges, LTI indicators, branding accent rule |
| `color-bg-dark` | Industrial Charcoal | `#14171A` | `rgb(20, 23, 26)` | Global application background, dark-mode canvas |
| `color-surface-dark` | Slate Carbon | `#232624` | `rgb(35, 38, 36)` | Cards, ship manifest tables, modal surfaces, dropdowns |
| `color-surface-elevated` | Dark Steel | `#2D312E` | `rgb(45, 49, 46)` | Hover states, border lines, input fields |
| `color-base-light` | Warm Off-White | `#F5F0E6` | `rgb(245, 240, 230)` | Typography, primary icons, light-mode background |
| `color-muted` | Muted Khaki | `#8C8E84` | `rgb(140, 142, 132)` | Subtext, table headers, inactive tabs, secondary UI details |

---

## 2. Typography

### Primary Font Families
* **Display & Branding:** `Chakra Petch`, sans-serif (or `Rajdhani`)
  * *Usage:* Headings, wordmarks, navigation items, ship name headers, metric callouts.
  * *Aesthetic:* Chamfered aerospace geometric, modular, technical.
* **Body & UI:** `Space Grotesk`, sans-serif (or `Inter`)
  * *Usage:* Base UI, table rows, button labels, descriptions, forms.
  * *Aesthetic:* Clean, legible, high-contrast grotesque.
* **Data & Monospace:** `JetBrains Mono`, monospace (or `IBM Plex Mono`)
  * *Usage:* Insurance claim countdown timers, tabular ship counts, pledge values, ID numbers.

### Typography Hierarchy
* **H1 / Page Title:** `Chakra Petch`, `font-weight: 700`, `letter-spacing: 0.04em`, uppercase
* **H2 / Section Title:** `Chakra Petch`, `font-weight: 600`, `letter-spacing: 0.02em`, uppercase
* **H3 / Card Title:** `Chakra Petch`, `font-weight: 500`, uppercase
* **Body (Regular):** `Space Grotesk`, `font-weight: 400`, `letter-spacing: 0.01em`
* **Data / Timers:** `JetBrains Mono`, `font-weight: 500`, tabular figures

---

## 3. CSS Custom Properties (`:root`)

Copy and paste into your global CSS file (`styles.css` / `globals.css`):

```css
@import url('[https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;700&family=Space+Grotesk:wght@400;500;600;700&display=swap](https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;700&family=Space+Grotesk:wght@400;500;600;700&display=swap)');

:root {
  /* Color Tokens */
  --fd-olive: #4C543A;
  --fd-vermilion: #C83E2D;
  --fd-bg-charcoal: #14171A;
  --fd-surface-carbon: #232624;
  --fd-surface-elevated: #2D312E;
  --fd-cream: #F5F0E6;
  --fd-muted: #8C8E84;
  
  /* Status / Utility Tokens */
  --fd-status-lti: #C83E2D;
  --fd-status-claimed: #4C543A;
  --fd-status-pending: #D97706;
  --fd-border: rgba(140, 142, 132, 0.15);
  --fd-border-active: var(--fd-vermilion);

  /* Typography */
  --font-display: 'Chakra Petch', 'Rajdhani', sans-serif;
  --font-body: 'Space Grotesk', 'Inter', sans-serif;
  --font-mono: 'JetBrains Mono', monospace;

  /* UI Spacing & Radius */
  --fd-radius-sm: 2px;
  --fd-radius-md: 4px;
  --fd-radius-lg: 6px;
  --fd-border-width: 1px;
}

body {
  background-color: var(--fd-bg-charcoal);
  color: var(--fd-cream);
  font-family: var(--font-body);
}
