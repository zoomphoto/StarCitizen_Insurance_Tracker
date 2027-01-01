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

## Security & Privacy Check (Required for Every New Feature)

**Before shipping any new feature, Firestore/Storage path, modal, API integration, export, or extension capability, run through this security & privacy checklist:**

1. **Public vs. Private Data Separation (No PII in Public Docs or Client Bundles)**:
   - Remember that Firestore security rules authorize **whole documents**, never individual fields. Never place PII (emails, names, IPs), tokens, or internal admin notes (`lastSyncedBy`, `blockedBy`, `adminNotes`) inside any publicly readable document (`appConfig/*`) or user-readable document (`users/{uid}`) if meant for admins only—split public, user-owned, and admin-only fields into separate documents/collections.
   - Never put secrets, private tokens, or admin email lists in `VITE_*` environment variables (Vite compiles all `VITE_*` values directly into the public JS bundle).
   - Never commit `.env.local`, `.firebaserc`, `firebase/*.local.rules`, or real credentials/emails; verify `git diff` before committing.

2. **Firestore & Storage Least-Privilege Rules + Cross-Account Isolation**:
   - Never add broad wildcards like `match /users/{userId}/{document=**}` for new subcollections—declare explicit paths, validate ownership (`request.auth.uid == userId`), check `!isUserBlocked(userId)`, and enforce field/type/size invariants in `firebase/firestore.rules` (and mirror in `firebase/firestore.local.rules`).
   - Never trust user-controlled paths or references (e.g., `screenshotStoragePath`) inside admin actions—always validate the target prefix (`users/${targetUid}/...`) both in client code and in Firestore/Storage rules to prevent confused-deputy attacks.
   - For file uploads in `firebase/storage.rules`, enforce strict size limits and explicit MIME allowlists (`['image/png', 'image/jpeg', 'image/webp']` — never `image/.*`, which permits SVG/XSS), and use `private` `Cache-Control` for user-owned assets.
   - Authoritative authorization checks MUST live in Firestore/Storage rules (or server-side), never solely in client UI state.

3. **XSS, URL, Import & Export Safety**:
   - Never introduce `dangerouslySetInnerHTML`, `innerHTML`, `eval`, or `new Function`.
   - Validate every user-controlled or external API URL before passing it to `<a href>` or `<img src>` (require `https:` and allowlisted hostnames where applicable; include `rel="noopener noreferrer"` on `target="_blank"` links).
   - Neutralize CSV/formula injection in all CSV exports by prefixing leading `=`, `+`, `-`, `@`, `\t`, `\r` cells with `'`.
   - Validate schema, field types, and size limits on all imported files (JSON backups, logs, OCR/API responses) and wrap `decodeURIComponent` / `JSON.parse` safely.

4. **Secrets, Third-Party APIs & Browser Extension Boundaries**:
   - Never pass user API keys or tokens in URL query strings (use HTTP headers like `x-goog-api-key`) and avoid persisting user secrets in `localStorage` when `sessionStorage` or in-memory storage suffices.
   - Any new external origin (API, font, image CDN, worker, iframe) must be reviewed for trust/privacy and explicitly accounted for in the `Content-Security-Policy` headers in `firebase.json` (do not add inline `<script>` tags to `index.html` or loosen `frame-ancestors 'none'`).
   - Keep `extension/manifest.json` `content_scripts.matches` restricted to exact production origins (never wildcards like `*.github.io` or `*.web.app`), and always validate `sender.url`/`sender.origin` in `extension/background.js`.

---

## Brand & Visual Identity

- Follow `design.md` and `src/index.css` FleetDock tokens (`fd-vermilion`, `fd-olive`, `fd-charcoal`, `fd-carbon`, `fd-steel`, `fd-cream`, `fd-khaki`) with `Chakra Petch` display headings, `Space Grotesk` body text, and `JetBrains Mono` tabular data.
- Keep layouts aligned with the `max-w-[1760px]` main container.

## Verification

- Always run `npm run lint` (`oxlint`) and `npm run build` (`tsc -b && vite build`) after code changes.
- When adding or modifying dependencies, hosting headers, or Firebase rules, also run `npm audit` and verify anonymous + cross-account Firestore/Storage access restrictions.
