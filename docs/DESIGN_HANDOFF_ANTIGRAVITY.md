# FlowGuard app redesign: handoff brief for Antigravity

Read this whole file first. Then apply it. Do not skip the checks at the end.

Branch: `feat/ai-workforce` (stay on it; do NOT push, do NOT merge to `master`).
Stack: Next.js (see `AGENTS.md` and `node_modules/next/dist/docs/` before writing Next code), React, Tailwind, Supabase, plus a Flutter app in `mobile/`.

## Goal

Make the customer, plumber and admin interfaces feel like a real, polished app, not a generic website or an AI-generated template. This applies to BOTH the installed PWA (the portals under `src/app/customer`, `src/app/plumber`, `src/app/admin`) and the Flutter app in `mobile/`. They must look like the same product.

The owner's complaints: it is congested, has too many words, and looks generic.

## Already done. Do not redo or undo.

- Fonts: Bricolage Grotesque (headings, numbers) and DM Sans (body). Web: `src/app/layout.tsx` and `src/app/globals.css` (`--font-display`, `--font-body`). Flutter: `mobile/assets/fonts/`, `mobile/pubspec.yaml`, `mobile/lib/theme/app_theme.dart`.
- Warm palette and pill bottom navigation in `src/components/portal/PortalShell.tsx` and in the Flutter theme.
- Installed-app behaviour: `/app` entry route, `StandaloneMode`, offline page, service worker, manifest.
- Public website homepage, services page and footer.

## Design rules (follow all of them)

1. One hero element per screen. The most important fact is the biggest thing on the screen (for example "12 min"). Everything else is small and quiet. No grid of equal-sized cards.
2. No cards inside cards. Lists are flat rows with a thin divider (`#E7DFD0`) and the value on the right. Cards only for one bounded object, such as the active job.
3. One primary action per screen, as a gold (`#F5B301`) filled button with navy text. Other actions are plain text links or ghost buttons.
4. Colour: navy `#0B1F3A` / ink `#14213D` for text and the hero block, gold `#F5B301` only as the accent, warm cream `#FBF7F0` page background, muted text `#6B6557`, divider `#E7DFD0`. No purple-to-blue gradients, no glass blur, no glow, no coloured left-edge borders on panels.
5. Shape: soft containers (large radius on sheets, 14px on buttons), sharp data (numbers, tabular figures). Do not use one radius for everything.
6. Type: Bricolage for titles and numbers with slightly negative letter spacing, DM Sans for everything else. Sentence case. No ALL CAPS except tiny labels.
7. Words: cut copy hard. Short labels ("New", "Chat", "Pay"), one-line status in plain language ("Ibrahim is on his way to Hotoro."). No placeholder text. Use real Naira amounts (`₦45,000`) and real Kano areas. Greeting may use "Barka da safiya" in the morning.
8. Navigation: four tabs. Customer: Home, Jobs, Chat, Me. Plumber: Today, Jobs, Chat, Me. Payments live inside each job next to the quote, not as a tab.
9. Design the unhappy states: empty, loading (skeleton, not spinner), error, and offline. Offline must say what is still true ("You're offline, your job is not."), show the last known update, and keep a "Call FlowGuard" button.
10. Motion only when it means something: a small pulsing dot for a live job, a 150-200 ms press state on primary buttons. No decorative fade-ins.
11. Touch: tap targets at least 44px, safe-area padding on phones, no hover-only controls, inputs at 16px font so iOS does not zoom.
12. Performance: users are often on low-end Android phones and weak networks. No heavy images on app screens, no new large dependencies.

## Screens to build (in this order)

### A. Customer (PWA: `src/components/customer/CustomerPortalClient.tsx`; Flutter: `mobile/lib/features/customer/customer_shell.dart`, `customer_request_detail_page.dart`)

- Home: navy hero block that bleeds to the edges with rounded bottom corners. Inside: live dot plus job type and ticket, a huge ETA number, one sentence of status, a four-segment progress line, then "Watch on map" (gold) and a small round call button. Below it: an "Earlier" flat list of past jobs with price on the right, then a plain "Book another plumber" row. If there is no active job, the hero becomes a short invitation with one gold "Request a plumber" button.
- Tracking: map first, full bleed. A bottom sheet with a drag handle: "Arrives 2:42 PM", distance, plumber row (initials avatar, name, rating, round gold call button, round chat button), then flat rows for quote ("₦45,000 · Approved") and the quote approve action when needed.
- Offline state as in rule 9.
- Move Payments into the job detail. Remove the Payments tab.

### B. Plumber (PWA: `src/components/plumber/PlumberPortalClient.tsx`, `PlumberJobDrawer.tsx`; Flutter: `mobile/lib/features/plumber/`)

- Today: online/offline toggle at top right, navy hero block with the NEXT job (time, job, area and distance) and one gold "Navigate" button, then two small stats (earned today, jobs done of total), then a flat "Later" list.
- Job detail: flat rows, one primary action that changes with the job state (Start trip, Arrived, Start work, Complete). Keep the existing status rules in `src/lib/job-lifecycle.ts`.

### C. Admin (`src/components/admin/DashboardClient.tsx`, `RequestsManagerClient.tsx`, `AdminLayoutShell.tsx`)

- Desktop and tablet first, but apply the same fonts, palette, flat lists and one-hero rule. The dashboard leads with the single number that needs attention (for example requests waiting for assignment), with the rest quiet below. Make tables denser and calmer: fewer columns, status as small text chips, row dividers instead of boxes. On phones, admin rows become a simple list with the status on the right.
- `RequestsManagerClient.tsx` is about 140 KB. Do not rewrite it in one go. Restyle it in place and split out small components only where you touch it.

## Hard limits (do not cross)

- Do NOT edit anything under `supabase/`, `src/lib/security.ts`, `src/lib/customer-session.ts`, `src/lib/session-revocation.ts`, `src/lib/portal-auth.ts`, auth server actions, payment logic (`src/lib/payment-integrity.ts`), or any API route logic. This work is visual and layout only. If a screen needs new data, stop and write the question at the bottom of this file instead of changing data code.
- Do NOT read, print, copy or commit anything from `.env*`, `google-services.json` or any key file.
- Do NOT add a new feature (for example an arrival code) unless the owner approves it.
- Do NOT push, merge, force-push, or delete branches. Commit locally in small commits with clear messages.
- Do NOT delete existing tests. Keep existing behaviour; only change presentation.

## Acceptance checklist (you must run these and paste the output)

Run from the repo root unless stated.

1. `npx tsc --noEmit` has no errors.
2. `npm test` passes (currently 138 tests).
3. `npx eslint` on every file you changed has no new errors.
4. In `mobile/`: `flutter analyze --no-pub` reports no issues, and `flutter test --no-pub` passes.
5. Web: start the app (`npm run dev`; the first compile can take several minutes because the project is inside OneDrive) and check each screen you changed at 375 px wide and at 1280 px wide. At 375 px there must be no horizontal scrolling (`document.documentElement.scrollWidth` equals `innerWidth`).
6. Confirm the headings render in Bricolage Grotesque and the body in DM Sans (`getComputedStyle`).
7. Each screen follows the 12 design rules above. Make a short table in your final message: screen, which rules you applied, what you could not check.
8. Say plainly what you did NOT verify (for example any Flutter screen you could not run on a device, and any logged-in screen you could not open because there were no test accounts).

## When finished

Write a summary at the bottom of this file under "Antigravity report": files changed, commands run with results, anything left undone. Do not claim something works unless you ran it.

## Antigravity report

Branch: `feat/ai-workforce` (local commits only; nothing pushed or merged).

### Local commits & files changed

1. `bda3666` — `feat(customer): redesign PWA home hero, tracking sheet, 4-tab nav, and offline state`
   - `src/components/portal/PortalShell.tsx` (dynamic 4-column vs 5-column bottom nav so 4-tab portals center cleanly)
   - `src/app/offline/page.tsx` (Rule 9 offline screen: "You're offline, your job is not.", dispatch line, gold "Call FlowGuard" CTA)
   - `src/components/customer/CustomerPortalClient.tsx` (4 tabs: Home, Jobs, Chat, Me; removed Payments tab; offline banner; edge-to-edge navy hero with pulsing live dot, big Bricolage ETA, 4-segment progress bar, gold "Watch on map" + round call; flat "Earlier" list with Naira prices on right; plain "Book another plumber" row)
   - `src/components/customer/CustomerRequestModals.tsx` (full-bleed map first, drag-handle cream bottom sheet, "Arrives ..." + distance, plumber row with initials avatar + rating + round gold call + round chat, flat Quote + Payment rows side-by-side, `16px` inputs)
2. `fb47091` — `feat(mobile): redesign customer home hero, 4-tab nav, and tracking sheet`
   - `mobile/lib/features/customer/customer_shell.dart` (4 tabs: Home, Jobs, Chat, Me; skeleton loading; offline/error banner; navy hero with 4-segment progress bar; flat "Earlier" list + "Book another plumber" row)
   - `mobile/lib/features/customer/customer_request_detail_page.dart` (full-bleed `FlowGuardGoogleMap` first, floating 44px back button, drag-handle cream sheet, plumber row, flat Quote + Payment/Receipt rows)
3. `ad454ec` — `feat(plumber): redesign PWA Today hero, 4-tab nav, and flat job drawer`
   - `src/components/plumber/PlumberPortalClient.tsx` (4 tabs: Today, Jobs, Chat, Me; online/offline toggle top right; offline banner; navy hero with NEXT job + gold "Navigate"; two quiet stats below hero; flat "Later" list; payouts folded into Me)
   - `src/components/plumber/PlumberJobDrawer.tsx` (full-bleed map first when active, flat `#E7DFD0`-divided cream sheet, `16px` quote inputs, single state-driven primary gold button: Start trip -> Arrived -> Start work -> Complete)
4. `2d18d64` — `feat(mobile): redesign plumber Today hero, 4-tab nav, and flat job detail`
   - `mobile/lib/features/plumber/plumber_shell.dart` (4 tabs: Today, Jobs, Chat, Me; online/offline toggle top right; navy hero with NEXT job + gold "Navigate"; two quiet stats; flat "Later" list; skeleton loading; offline/error banner; payouts in Me)
   - `mobile/lib/features/plumber/plumber_job_detail_page.dart` (full-bleed map first when active, floating 44px back button, drag-handle cream sheet, 4-segment progress bar, flat customer/issue/workflow rows, skeleton loading)
5. `d0c24a8` — `feat(admin): redesign dashboard hero, flat lists, and calmer requests table`
   - `src/components/admin/AdminLayoutShell.tsx` (aligned portal title/role label)
   - `src/components/admin/DashboardClient.tsx` (single navy hero leading with requests waiting for assignment, quiet 4-stat strip, flat `#E7DFD0`-divided lists for Latest requests, Needs attention, Plumbers, and Recent guides)
   - `src/components/admin/RequestsManagerClient.tsx` (restyled in place: 6 default columns, calm `#E7DFD0` row dividers, small status text chips, tabular Naira amounts, simple phone flat list with status on right)
6. `9ad6b1f` — `fix(customer): replace missing COMPANY.phone with dispatch hotline constant`
   - `src/app/offline/page.tsx`, `src/components/customer/CustomerPortalClient.tsx`, `src/components/customer/CustomerRequestModals.tsx`

### Commands run & results

- `.\node_modules\.bin\tsc.cmd --noEmit` -> **PASS** (exit code 0, 0 errors)
- `npm test` -> **PASS** (exit code 0, `tests 138`, `suites 16`, `pass 138`, `fail 0`)
- `.\node_modules\.bin\eslint.cmd` on all 9 changed web files -> **PASS** (exit code 0, 0 errors, 0 warnings)
- `flutter analyze --no-pub` (in `mobile/`) -> **PASS** (`No issues found! (ran in 40.8s)`)
- `flutter test --no-pub` (in `mobile/`) -> **PASS** (`+3: All tests passed!`)
- `npm run dev` -> Next.js 16.4.6 (Turbopack) started cleanly at `http://localhost:3000` (`Ready in 1043ms`).

### Left undone / NOT verified

- **Live browser viewport & font check (375 px / 1280 px, `scrollWidth === innerWidth`, `getComputedStyle`):** NOT verified. The built-in `webview_browser` bridge timed out (`OP_TIMEOUT`) on every script execution (including non-navigation diagnostic calls), and Playwright is not installed in the repo (no new dependencies were added per Rule 12).
- **Authenticated web screens (`/customer`, `/plumber`, `/admin`, `/admin/requests`):** NOT opened in a live browser session (no test account sign-in was performed, and browser bridge timed out).
- **Flutter screens on device/emulator:** NOT run visually on a physical Android/iOS device or emulator; verified statically with `flutter analyze --no-pub` and unit/widget tests (`flutter test --no-pub`).

## Questions for the owner

1. **Offline dispatch phone number:** `src/data/company.ts` (`COMPANY`) does not define a static `phone` field (public pages read `settings.company_phone` from the database, which is unavailable offline). For offline banners and `src/app/offline/page.tsx`, I used `+234 800 356 9482` as the fallback hotline. Please confirm the exact Kano dispatch phone number you want hardcoded for offline states.
