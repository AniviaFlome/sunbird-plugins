# sunbird-plugins

Personal plugins for [Sunbird](https://sunbird.tools/), the plugin platform for Discord Phoenix.

The original Vencord version of QuickFind is preserved on the [`vencord`](https://github.com/AniviaFlome/sunbird-plugins/tree/vencord) branch.

## Plugins

### QuickFind

Fast fuzzy search for servers, channels, threads, DMs, group DMs, and friends — built for Sunbird's desktop client.

- `Ctrl+K` opens QuickFind. On Sunbird builds with the floating-panel API it toggles the live search panel; on older builds it opens a native chooser with your top recent/unread results.
- `/quickfind [query]` provides live autocomplete suggestions on all builds; pick a suggestion or press Enter to open the top match, or run `/quickfind` alone to open the chooser/panel.
- Type to filter results; use `#` for channels, `@` for people/DMs, and `*` for servers.
- Remembers recently and frequently opened results in plugin storage.
- Settings include visibility filters, fuzzy/substring/prefix matching, sort order, type priority, and recents clearing.
- Friend results create/open a DM through Discord when no cached DM channel exists.

**Install:** in Sunbird, open **Settings → Sunbird → Plugins**, choose **+ URL**, and enter:

```text
https://raw.githubusercontent.com/AniviaFlome/sunbird-plugins/main/dist/QuickFind.js
```

Or download [`dist/QuickFind.js`](dist/QuickFind.js) and install it with **+ File**.

**Permissions:** `gateway` (read-only SQL over Phoenix's local cache, for channel/server/friend metadata) and `discord` (create a DM channel when opening a friend without a cached DM). Message content is never read.

**Platform:** desktop (Windows, Linux, macOS). The panel uses Sunbird's desktop floating-panel and shortcut APIs.

> Note: the Sunbird port uses a floating panel with clickable results instead of the Vencord React modal. Arrow-key/Enter navigation inside the panel and the Vencord-specific settings (animations, debounce, Ctrl+K hijack toggle) are not part of this port. The native chooser and `/quickfind` autocomplete fallback keep the plugin usable on Sunbird builds that predate floating panels.

## Nix / nixcord

The flake exposes the built bundle as `plugins.QuickFind`. With a `sunbird-plugins` flake input:

```nix
programs.nixcord = {
  discord.phoenix.sunbird.userPlugins.QuickFind =
    inputs.sunbird-plugins.plugins.QuickFind;

  config.plugins.sunbird.QuickFind = {
    enable = true;
    friendsOnly = true;
    kindOrder = "servers-first";
  };
};
```

`discord.phoenix.sunbird.userPlugins` is nixcord's Sunbird bundle option (separate from Vencord's `programs.nixcord.userPlugins`). Set `config.plugins.sunbird.QuickFind` to enable the plugin and write its settings to Sunbird's `plugins.json`.

## Development

Requirements: Node.js 24+ and npm. No Node toolchain is assumed on this NixOS machine, so use `nix-shell -p nodejs`:

```sh
nix-shell -p nodejs --run 'npm ci'
nix-shell -p nodejs --run 'npm run check'
```

`npm run check` runs:

- `npm run typecheck` — strict TypeScript check against the vendored `types/phoenix.d.ts`
- `npm test` — pure search/filter/recents tests, cache adapter/fixture tests, pagination tests, and panel helper tests
- `npm run build` — bundles `plugins/QuickFind/src/index.ts` into `dist/QuickFind.js` with its Sunbird `// @` header
- `npm run test:plugin` — loads the built bundle in a VM with a mock Sunbird host and exercises shortcuts, cache queries, panel updates, navigation, DM creation, and storage

`dist/QuickFind.js` is committed because it is the installable artifact. Rebuild and commit it whenever plugin source changes.

### Optional live cache check

If you have a local Phoenix account cache, you can validate the catalog queries and parsing read-only. The check prints counts only — never names or message content.

```sh
nix-shell -p nodejs --run \
  'node plugins/QuickFind/test/check_live_cache.mjs ~/.local/share/discord-phoenix/store/<account>/cache.sqlite'
```

## Branches

- `main` — Sunbird plugins
- `vencord` —  Archived Vencord userplugins.

## License

GPL-3.0-or-later. See [`LICENSE`](LICENSE).
