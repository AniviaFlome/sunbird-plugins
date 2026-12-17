# AGENTS.md — sunbird-plugins

Sunbird JavaScript plugins, currently one plugin: `QuickFind/` (`plugins/QuickFind`). The original Vencord/Vesktop setup lives on the `vencord` branch — never mix its code into `main`.

## Layout

- `plugins/QuickFind/src/index.ts` — Sunbird entry point; first lines are the `// @description`, `// @version`, `// @author`, `// @permissions`, and `// @platform` header Sunbird reads before running code.
- `plugins/QuickFind/src/search.ts`, `filters.ts` — pure search/filter core.
- `plugins/QuickFind/src/catalog.ts` — read-only Phoenix cache SQL and row-to-`SearchableItem` adapters.
- `plugins/QuickFind/src/recents.ts` — recency/frequency state backed by `phoenix.storage` at runtime.
- `plugins/QuickFind/src/panel.ts` — pure panel section/label/navigation helpers.
- `plugins/QuickFind/test/run_tests.mjs` — pure + adapter tests (Node strips TypeScript types; no test framework).
- `plugins/QuickFind/test/run_plugin_test.mjs` — loads `dist/QuickFind.js` in a VM with a mock Sunbird host.
- `plugins/QuickFind/test/check_live_cache.mjs` — optional read-only smoke test against a real `cache.sqlite`; prints counts only.
- `scripts/build.mjs` — esbuild IIFE bundler; preserves the leading `// @` header.
- `types/phoenix.d.ts` — vendored Sunbird API types from `sunbird-tools/sunbird` (`crates/runtime/phoenix.d.ts`).
- `dist/QuickFind.js` — committed installable bundle. Regenerate with the build script; never hand-edit.

## Build and tests

No `node`/`npm` on PATH on NixOS. Use `nix-shell -p nodejs --run`:

```sh
nix-shell -p nodejs --run 'npm ci'
nix-shell -p nodejs --run 'npm run check'
```

This runs typecheck, pure/adapter tests, build, and the bundle smoke test. After changing plugin source, run the build and commit the updated `dist/QuickFind.js`.

TypeScript is checked with explicit CLI flags (no tsconfig file) against `types/phoenix.d.ts`; keep strict types and no DOM/Node globals in `plugins/QuickFind/src`.

## Sunbird runtime rules

- Plugins run in QuickJS, not a browser: no DOM, React, `localStorage`, or `URLSearchParams`. Use `phoenix.*` APIs and `phoenix.storage`; `phoenix.sleep` instead of timers.
- Keep the header at the top of `src/index.ts`; bump `// @version` when shipping a user-visible change. Current target is `desktop` (floating panel + shortcut are desktop APIs).
- Feature-detect `phoenix.ui.showFloatingPanel`: newer builds get the live floating panel, older builds fall back to `phoenix.ui.choose` for Ctrl+K and `/quickfind` autocomplete for live search. Keep both paths working and covered by `run_plugin_test.mjs`.
- Permissions are intentionally minimal:
  - `gateway` — `phoenix.stores.sql` read-only cache access.
  - `discord` — create a DM channel for a friend with no cached DM.
  - Do not add permissions without updating the README and explaining why.
- Cache tables (`guilds`, `channels`, `users`, `relationships`, `user_guild_settings`, `read_states`) are `(k TEXT, v BLOB JSON)` and may change across Phoenix builds. Always `CAST(v AS TEXT) AS v`, parse defensively, skip malformed rows, and handle missing tables without failing the catalog.
- `phoenix.stores.sql` truncates each query at 10,000 rows. Keep table reads paginated with `LIMIT`/`OFFSET` below that limit (`fetchCatalogRows` does this in 4,000-row pages).
- Do not query or log message content; QuickFind only reads metadata needed to search servers/channels/people.
- Navigation uses `phoenix.ui.openUrl` with `discord://-/channels/...` links. A friend with no cached DM calls `POST /users/@me/channels` first.
- Panel inputs must not pass a `value` on `update` unless resetting the field, so the host keeps the user's typed text.

## Branch / local checkouts

- `main`: Sunbird workspace.
- `vencord`: original Vencord userplugin (QuickFind for Vesktop/Vencord); has its own build/test/AGENTS instructions.
- `Vencord/` is an ignored local upstream checkout; never commit it or use it from `main`.

## Style

- 4-space indentation; double quotes; semicolons; explicit types where they clarify host boundaries.
- Pure logic stays free of `phoenix` references so it can run under plain Node in tests.
- Files derived from the Vencord QuickFind port retain SPDX `GPL-3.0-or-later` headers.
