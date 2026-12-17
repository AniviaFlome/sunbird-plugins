# AGENTS.md — sunbird-plugins

Sunbird JavaScript plugins, currently one plugin: `plugins/quickfind`. The original Vencord/Vesktop setup lives on the `vencord` branch — never mix its code into `main`.

## Layout

- `plugins/quickfind/src/index.ts` — Sunbird entry point and only module that uses `phoenix.*` at runtime. First lines are the contiguous `// @description`, `// @version`, `// @author`, `// @permissions`, and `// @platform` header Sunbird reads before running code; the build fails if description/version/author are missing.
- `plugins/quickfind/src/search.ts`, `filters.ts` — pure search/filter core.
- `plugins/quickfind/src/catalog.ts` — read-only Phoenix cache SQL and row-to-`SearchableItem` adapters (pure parsing behind a `StoreLike` seam).
- `plugins/quickfind/src/recents.ts` — recency/frequency state; storage-agnostic, with `phoenix.storage` injected in `index.ts` via `setRecentPersistence`.
- `plugins/quickfind/src/panel.ts` — pure panel section/label/navigation helpers.
- `plugins/quickfind/test/run_tests.mjs` — pure + adapter + panel tests (custom harness, no test framework).
- `plugins/quickfind/test/run_plugin_test.mjs` — loads `dist/quickfind.js` in a VM with a mock Sunbird host; covers both floating-panel and legacy-host paths.
- `plugins/quickfind/test/check_live_cache.mjs` — optional read-only smoke test against a real `cache.sqlite`: `node plugins/quickfind/test/check_live_cache.mjs <cache.sqlite>` (requires Node with `node:sqlite`; prints counts only; not part of `check`/CI).
- `scripts/build.mjs` — esbuild IIFE (`es2023`) bundler; auto-discovers `plugins/*/src/index.ts` and prepends the leading `// @` header.
- `types/phoenix.d.ts` — vendored Sunbird API types from `sunbird-tools/sunbird` (`crates/runtime/phoenix.d.ts`).
- `dist/quickfind.js` — committed installable bundle (also the flake output `plugins.quickfind`). Regenerate with the build script; never hand-edit.

## Build and tests

Use Node 24+ (CI uses Node 24; tests import `.ts` sources directly via Node type stripping). `flake.nix` defines no devShell; if `node`/`npm` are not on PATH, wrap commands with `nix-shell -p nodejs --run '...'`.

```sh
npm ci
npm run check   # typecheck -> test -> build -> test:plugin
```

- `npm run test:plugin` loads `dist/quickfind.js`, so build first (or run `npm run check`). Individual scripts: `npm run typecheck`, `npm test`, `npm run build`, `npm run test:plugin`.
- No test filter/framework; the scripts run all assertions and exit nonzero on failure. Tests import `../src/*.ts` with explicit `.ts` extensions; keep tested modules free of runtime `phoenix` refs and avoid non-erasable TS syntax (enums, namespaces, parameter properties).
- TypeScript is checked with explicit `tsc` flags (no tsconfig) against `types/phoenix.d.ts`, starting from `plugins/quickfind/src/index.ts`; keep strict types and no DOM/Node globals in `plugins/quickfind/src`.
- CI (`.github/workflows/quickfind.yml`, Node 24) runs the same steps and then `git diff --exit-code -- dist/quickfind.js`. After changing plugin source, run the build and commit the updated `dist/quickfind.js`.
- `scripts/build.mjs` auto-discovers plugins, but only quickfind is wired into `package.json` typecheck, `flake.nix`, and the CI workflow; adding a plugin requires updating those manually.

## Sunbird runtime rules

- Plugins run in QuickJS, not a browser: no DOM, React, `localStorage`, or `URLSearchParams`. Use `phoenix.*` APIs and `phoenix.storage`; use `phoenix.sleep` instead of timers.
- Keep the header at the top of `src/index.ts`; bump `// @version` when shipping a user-visible change. Current target is `desktop` (floating panel + shortcut are desktop APIs).
- Feature-detect `phoenix.ui.showFloatingPanel`: newer builds get the live floating panel, older builds fall back to `phoenix.ui.choose` for Ctrl+K and `/quickfind` autocomplete for live search. Keep both paths working and covered by `run_plugin_test.mjs`.
- Permissions are intentionally minimal:
  - `gateway` — `phoenix.stores.sql` read-only cache access.
  - `discord` — create a DM channel for a friend with no cached DM.
  - Do not add permissions without documenting them in the README and explaining why.
- Cache tables (`guilds`, `channels`, `users`, `relationships`, `user_guild_settings`, `read_states`) are `(k TEXT, v BLOB JSON)` and may change across Phoenix builds. Always `CAST(v AS TEXT) AS v`, parse defensively, skip malformed rows, and let missing tables degrade to empty via `onError` rather than failing the catalog.
- `phoenix.stores.sql` truncates each query at 10,000 rows. Keep table reads paginated with `LIMIT`/`OFFSET` below that limit (`fetchCatalogRows` does this in 4,000-row pages).
- Do not query or log message content; quickfind only reads metadata needed to search servers/channels/people.
- Navigation uses `phoenix.ui.openUrl` with `discord://-/channels/...` links. A friend with no cached DM calls `POST /users/@me/channels` first.
- Do not echo/pass a `value` on panel field updates unless resetting the field, so the host keeps the user's typed text.

## Branch / local checkouts

- `main`: Sunbird workspace.
- `vencord`: original Vencord userplugin (quickfind for Vesktop/Vencord); has its own build/test/AGENTS instructions.
- `Vencord/`, root `QuickFind/`, `vencordDesktop*`, and `.sync-build.lock` are ignored leftovers from the `vencord` branch (see `.git/info/exclude`); never commit them or use them from `main`. `.opencode/` and `.swarm/` are ignored agent state.

## Style

- 4-space indentation; double quotes; semicolons; explicit types where they clarify host boundaries.
- Pure logic stays free of `phoenix` references so it can run under plain Node in tests.
- Files derived from the Vencord quickfind port retain SPDX `GPL-3.0-or-later` headers.
