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

(empty. Fill this in.)

## Questions for the owner

(empty. Add questions here instead of guessing.)
