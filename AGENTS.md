# FleetDock — Agent & Development Guidelines

## Routing & Bookmarkable URLs (Required)

**Anytime a new page, detail view, tab, or user-facing modal is added, it MUST have a bookmarkable slug URL (or route query parameter) so it can be linked, bookmarked, refreshed, and accessed directly later.**

Follow these conventions for every route and modal:

1. **Register routes in `src/services/router.ts`**:
   - Add the page/slug/query shape to `AppRoute`, `RESERVED_TOP_SEGMENTS`, `buildAppUrl`, and `parseCurrentRoute`.
   - Use human-readable kebab-case slugs (e.g., `/materials/agricium`, `/parts/fr-66`, `/blueprints/stalwart`, `/missions/<slug>`, `/reputation/<slug>`, `/ship/<slug>`).
   - For modals or sub-views attached to a page (e.g., Blueprint Log Scan `?scan=1`, Mission tabs `?tab=calculator`, Material Sourcing modal, etc.), reflect open state and target selection in the URL via slug or query params so refreshing or sharing the link reopens that exact view/modal.
2. **Keep the URL in sync automatically**:
   - Master-detail pages (like Blueprints, Reputation, Materials, Parts) must sync the active item's slug to the URL on initial load (`replace: true`) and push history entries (`replace: false`) when switching items so browser Back/Forward works naturally.
   - Closing a URL-backed modal should clear its query/segment cleanly from the URL.
3. **Deterministic collision-safe slugs**:
   - Generate deterministic slugs in `src/services/slugs.ts` (or in extraction scripts for static datasets) so bookmarks remain stable across sessions and reloads.
4. **Always use real `<a href={buildAppUrl(...)}>` links** (with `e.preventDefault()` on normal left-click) for navigable items so users can right-click, copy link, or middle-click into a new tab.

---

## Brand & Visual Identity

- Follow `design.md` and `src/index.css` FleetDock tokens (`fd-vermilion`, `fd-olive`, `fd-charcoal`, `fd-carbon`, `fd-steel`, `fd-cream`, `fd-khaki`) with `Chakra Petch` display headings, `Space Grotesk` body text, and `JetBrains Mono` tabular data.
- Keep layouts aligned with the `max-w-[1760px]` main container.

## Verification

- Always run `npm run lint` (`oxlint`) and `npm run build` (`tsc -b && vite build`) after code changes.
