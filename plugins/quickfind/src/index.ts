// @description Fuzzy server, channel, and friend search with Ctrl+K
// @version 1.0.1
// @author AniviaFlome
// @permissions gateway discord
// @platform desktop
/*
 * quickfind — Sunbird desktop plugin.
 * Reads Phoenix's local read-only cache via phoenix.stores.sql, ranks results
 * with the pure search core, and opens a compact floating panel with Ctrl+K.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { buildCatalog, fetchCatalogRows } from "./catalog";
import { applyFilters, dedupeUserRows, type FilterSettings } from "./filters";
import { buildPanelSections, itemLabel, navigationUrl, type PanelHandlers, type PanelStatus } from "./panel";
import { attachRecents, clearRecents, recordOpen, setRecentPersistence } from "./recents";
import {
    buildIndex,
    KIND_ORDER_PRESETS,
    rankAndFilter,
    type SearchableItem,
    type SearchMode,
    type SearchOptions,
    type SortBy,
} from "./search";

function describeError(error: unknown): string {
    if (error instanceof Error && error.message) return error.message;
    try {
        return String(error);
    } catch {
        return "Unknown error";
    }
}

function finiteNumber(value: unknown, fallback: number): number {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

// ---------------------------------------------------------------------------
// Plugin settings
// ---------------------------------------------------------------------------

const settings = phoenix.settings.define({
    // Visibility
    showServers: { type: "switch", title: "Show servers", default: true },
    showTextChannels: { type: "switch", title: "Show text channels", default: true },
    showVoiceChannels: { type: "switch", title: "Show voice channels", default: true },
    showThreads: { type: "switch", title: "Show threads", default: true },
    showDMs: { type: "switch", title: "Show direct messages", default: true },
    showGroupDMs: { type: "switch", title: "Show group DMs", default: true },
    showUsers: { type: "switch", title: "Show friends (to start DMs)", default: true },
    friendsOnly: { type: "switch", title: "Only show friends in people results", default: false },
    hideBlocked: { type: "switch", title: "Hide blocked users", default: true },
    hideMuted: { type: "switch", title: "Hide muted servers and channels", default: false },
    hideArchivedThreads: { type: "switch", title: "Hide archived threads", default: true },
    serversOnly: { type: "switch", title: "Only show servers", default: false },

    // Search
    searchMode: {
        type: "select",
        title: "Match algorithm",
        description: "Fuzzy allows skipped characters; substring and prefix are stricter",
        options: [
            { value: "fuzzy", label: "Fuzzy" },
            { value: "substring", label: "Substring" },
            { value: "prefix", label: "Prefix" },
        ],
        default: "fuzzy",
    },
    sensitivity: {
        type: "number",
        title: "Fuzzy sensitivity",
        description: "0.1 to 1; higher is stricter",
        default: 0.4,
    },
    caseSensitive: { type: "switch", title: "Case-sensitive search", default: false },
    normalize: {
        type: "switch",
        title: "Normalize names",
        description: "Strip accents, stylized Unicode, and leading emoji/punctuation",
        default: true,
    },
    maxResults: {
        type: "number",
        title: "Maximum results",
        description: "5 to 50 results are shown in the panel",
        default: 30,
    },
    sortBy: {
        type: "select",
        title: "Result ordering",
        options: [
            { value: "relevance", label: "Relevance" },
            { value: "recent", label: "Recent" },
            { value: "alphabetical", label: "Alphabetical" },
        ],
        default: "relevance",
    },
    kindOrder: {
        type: "select",
        title: "Prioritize result types",
        options: [
            { value: "off", label: "Off (pure relevance)" },
            { value: "servers-first", label: "Servers → Channels → People" },
            { value: "channels-first", label: "Channels → Servers → People" },
            { value: "channels-people", label: "Channels → People → Servers" },
            { value: "people-first", label: "People → Channels → Servers" },
        ],
        default: "off",
    },
    kindBoost: {
        type: "number",
        title: "Type priority strength",
        description: "0 to 100",
        default: 20,
    },
    currentGuildBoost: { type: "switch", title: "Boost channels in the current server", default: true },
    recentBoost: { type: "switch", title: "Boost recently and frequently opened results", default: true },

    clearRecents: {
        type: "button",
        title: "Clear quickfind recents",
        description: "Forget recent-open boosts used by search ranking",
        onPress() {
            clearRecents();
            if (panel && catalogItems) {
                attachRecents(catalogItems);
                if (panelStatus === "ready") renderPanel();
            }
        },
    },
});

interface SettingsSnapshot {
    filters: FilterSettings;
    search: SearchOptions;
    caseSensitive: boolean;
    normalize: boolean;
}

function getSettingsSnapshot(currentGuildId: string | null): SettingsSnapshot {
    const modeValue = String(settings.searchMode);
    const mode: SearchMode = modeValue === "substring" || modeValue === "prefix" ? modeValue : "fuzzy";
    const sortValue = String(settings.sortBy);
    const sortBy: SortBy = sortValue === "recent" || sortValue === "alphabetical" ? sortValue : "relevance";
    const kindValue = String(settings.kindOrder);
    const kindOrder = KIND_ORDER_PRESETS[kindValue] ?? null;
    const sensitivity = Math.min(1, Math.max(0, finiteNumber(settings.sensitivity, 0.4)));
    const maxResults = Math.min(50, Math.max(5, Math.floor(finiteNumber(settings.maxResults, 30))));
    const kindBoost = Math.min(100, Math.max(0, finiteNumber(settings.kindBoost, 20)));
    const caseSensitive = settings.caseSensitive === true;
    const normalize = settings.normalize !== false;

    const filters: FilterSettings = {
        showServers: settings.showServers !== false,
        showTextChannels: settings.showTextChannels !== false,
        showVoiceChannels: settings.showVoiceChannels !== false,
        showThreads: settings.showThreads !== false,
        showDMs: settings.showDMs !== false,
        showGroupDMs: settings.showGroupDMs !== false,
        showUsers: settings.showUsers !== false,
        friendsOnly: settings.friendsOnly === true,
        hideBlocked: settings.hideBlocked !== false,
        hideMuted: settings.hideMuted === true,
        hideArchivedThreads: settings.hideArchivedThreads !== false,
        serversOnly: settings.serversOnly === true,
    };

    const search: SearchOptions = {
        mode,
        fuzzyEnabled: true,
        sensitivity,
        caseSensitive,
        normalize,
        maxResults,
        sortBy,
        currentGuildId,
        currentGuildBoost: settings.currentGuildBoost !== false ? 25 : 0,
        recentBoost: settings.recentBoost !== false ? 30 : 0,
        kindOrder,
        kindBoost,
    };
    return { filters, search, caseSensitive, normalize };
}

function getCurrentGuildId(): string | null {
    try {
        const here = phoenix.here?.();
        return typeof here?.guildId === "string" && here.guildId ? here.guildId : null;
    } catch {
        return null;
    }
}

// ---------------------------------------------------------------------------
// Catalog cache and panel state
// ---------------------------------------------------------------------------

const CATALOG_TTL_MS = 15_000;

let catalogItems: SearchableItem[] | null = null;
let catalogAt = 0;
let catalogLoad: Promise<void> | null = null;
let indexedItems: SearchableItem[] = [];
let indexedCase = false;
let indexedNormalize = true;

let panel: Phoenix.FloatingPanelHandle | null = null;
let panelStatus: PanelStatus = "loading";
let panelError: string | undefined;
let panelQuery = "";
let panelToken = 0;
let fallbackBusy = false;

setRecentPersistence({
    load: () => phoenix.storage.get("recents"),
    save: map => phoenix.storage.set("recents", map),
    clear: () => phoenix.storage.delete("recents"),
});

function prepareCatalog(): void {
    if (!catalogItems) {
        indexedItems = [];
        return;
    }
    const flags = getSettingsSnapshot(null);
    attachRecents(catalogItems);
    indexedItems = buildIndex(catalogItems, flags.caseSensitive, flags.normalize);
    indexedCase = flags.caseSensitive;
    indexedNormalize = flags.normalize;
}

function computeResults(rawQuery: string): SearchableItem[] {
    if (!catalogItems) return [];
    const snapshot = getSettingsSnapshot(getCurrentGuildId());
    if (snapshot.caseSensitive !== indexedCase || snapshot.normalize !== indexedNormalize) {
        indexedItems = buildIndex(catalogItems, snapshot.caseSensitive, snapshot.normalize);
        indexedCase = snapshot.caseSensitive;
        indexedNormalize = snapshot.normalize;
    }
    const visible = dedupeUserRows(applyFilters(indexedItems, snapshot.filters));
    return rankAndFilter(visible, rawQuery, snapshot.search);
}

const panelHandlers: PanelHandlers = {
    onInput(text: string) {
        panelQuery = typeof text === "string" ? text : "";
        renderPanel();
    },
    onChoose(item: SearchableItem) {
        void chooseItem(item);
    },
};

function renderPanel(): void {
    if (!panel) return;
    const results = panelStatus === "ready" ? computeResults(panelQuery) : [];
    const sections = buildPanelSections({
        query: panelQuery,
        results,
        status: panelStatus,
        error: panelError,
    }, panelHandlers);
    const updated = panel.update({
        title: "quickfind",
        sections,
        width: 560,
        maxHeight: 540,
    });
    if (!updated) panel = null;
}

function closePanel(): void {
    const handle = panel;
    panel = null;
    panelToken++;
    if (!handle) return;
    try {
        handle.close();
    } catch (error) {
        phoenix.log.debug(`quickfind panel close failed: ${describeError(error)}`);
    }
}

async function ensureCatalogLoaded(): Promise<void> {
    if (catalogItems != null && Date.now() - catalogAt < CATALOG_TTL_MS) return;
    if (catalogLoad) return catalogLoad;

    const run = (async () => {
        const rows = await fetchCatalogRows(phoenix.stores, 4000, (table, error) => {
            phoenix.log.warn(`quickfind cache table ${table} unavailable: ${describeError(error)}`);
        });
        const built = buildCatalog(rows);
        catalogItems = built;
        catalogAt = Date.now();
    })();
    catalogLoad = run;
    try {
        await run;
    } finally {
        if (catalogLoad === run) catalogLoad = null;
    }
}

async function refreshCatalog(token: number): Promise<void> {
    try {
        await ensureCatalogLoaded();
        if (!panel || token !== panelToken) return;
        prepareCatalog();
        panelStatus = "ready";
        panelError = undefined;
        renderPanel();
    } catch (error) {
        if (!panel || token !== panelToken) return;
        panelStatus = "error";
        panelError = describeError(error);
        renderPanel();
    }
}

function hasFloatingPanel(): boolean {
    return typeof phoenix.ui.showFloatingPanel === "function";
}

/**
 * Older Sunbird builds have no floating-panel API. Ctrl+K still opens a native
 * chooser with top recents/unread/default results; /quickfind has live search.
 */
async function openFallbackChooser(): Promise<void> {
    if (fallbackBusy) return;
    fallbackBusy = true;
    try {
        await ensureCatalogLoaded();
        prepareCatalog();
        const results = computeResults("").slice(0, 25);
        if (results.length === 0) {
            phoenix.ui.toast("quickfind: no servers, channels, or friends found");
            return;
        }
        const picked = await phoenix.ui.choose({
            title: "quickfind — type /quickfind to search",
            options: results.map(itemLabel),
        });
        if (typeof picked === "number" && picked >= 0 && results[picked]) {
            await chooseItem(results[picked]);
        }
    } catch (error) {
        phoenix.log.error(`quickfind fallback chooser failed: ${describeError(error)}`);
        try {
            phoenix.ui.toast("quickfind: could not read the Discord cache");
        } catch {
            /* toast is best-effort */
        }
    } finally {
        fallbackBusy = false;
    }
}

function toggleQuickfind(): void {
    if (!hasFloatingPanel()) {
        void openFallbackChooser();
        return;
    }
    if (panel) {
        closePanel();
        return;
    }
    panelQuery = "";
    panelError = undefined;
    const token = ++panelToken;
    const hasFreshCache = catalogItems != null && Date.now() - catalogAt < CATALOG_TTL_MS;
    if (hasFreshCache) {
        prepareCatalog();
        panelStatus = "ready";
    } else {
        panelStatus = "loading";
    }

    let handle: Phoenix.FloatingPanelHandle;
    handle = phoenix.ui.showFloatingPanel({
        title: "quickfind",
        width: 560,
        maxHeight: 540,
        sections: buildPanelSections({
            query: panelQuery,
            results: panelStatus === "ready" ? computeResults(panelQuery) : [],
            status: panelStatus,
            error: panelError,
        }, panelHandlers),
        onClose() {
            if (panel === handle) {
                panel = null;
                panelToken++;
            }
        },
    });
    panel = handle;

    if (!hasFreshCache) void refreshCatalog(token);
}

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

async function openPrivateChannel(userId: string): Promise<string | null> {
    // A cached DM for this friend is enough; only ask Discord when none exists.
    const cached = catalogItems?.find(item => item.type === "dm" && item.dmRecipientId === userId);
    if (cached) return cached.id;

    const response = await phoenix.discord.post("/users/@me/channels", { recipient_id: userId });
    const body = await response.json<{ id?: unknown }>();
    return typeof body?.id === "string" && body.id ? body.id : null;
}

async function chooseItem(item: SearchableItem): Promise<void> {
    try {
        let url: string | null;
        if (item.type === "user") {
            const dmId = await openPrivateChannel(item.id);
            if (!dmId) throw new Error("Discord did not return a DM channel id");
            url = `discord://-/channels/@me/${dmId}`;
            recordOpen(item.id);
            recordOpen(dmId);
        } else {
            url = navigationUrl(item);
            if (!url) throw new Error("This result has no valid navigation link");
            recordOpen(item.id);
        }

        if (typeof phoenix.ui.openUrl !== "function") {
            throw new Error("Opening links is unavailable on this build");
        }
        phoenix.ui.openUrl(url);
        closePanel();
    } catch (error) {
        phoenix.log.error(`quickfind navigation failed: ${describeError(error)}`);
        try {
            phoenix.ui.toast("quickfind: could not open that result");
        } catch {
            /* toast is best-effort */
        }
    }
}

// ---------------------------------------------------------------------------
// Slash command with live autocomplete (works with or without floating panels)
// ---------------------------------------------------------------------------

function choiceValue(item: SearchableItem): string {
    return `${item.type}:${item.id}`;
}

function decodeChoice(value: unknown): SearchableItem | null {
    if (typeof value !== "string") return null;
    const sep = value.indexOf(":");
    if (sep <= 0 || sep === value.length - 1) return null;
    const type = value.slice(0, sep);
    const id = value.slice(sep + 1);
    return catalogItems?.find(item => item.type === type && item.id === id) ?? null;
}

async function autocompleteQuickfind(typed: string): Promise<Phoenix.CommandSuggestion[]> {
    try {
        await ensureCatalogLoaded();
        prepareCatalog();
        return computeResults(typeof typed === "string" ? typed : "").slice(0, 25).map(item => ({
            name: itemLabel(item),
            value: choiceValue(item),
        }));
    } catch (error) {
        phoenix.log.warn(`quickfind autocomplete failed: ${describeError(error)}`);
        return [];
    }
}

async function executeQuickfind(args: string, ctx: Phoenix.CommandContext): Promise<void> {
    const optionValue = ctx?.options?.query;
    const raw = typeof optionValue === "string" ? optionValue : typeof args === "string" ? args : "";
    const text = raw.trim();
    if (!text) {
        if (hasFloatingPanel()) {
            if (!panel) toggleQuickfind();
        } else {
            await openFallbackChooser();
        }
        return;
    }

    try {
        await ensureCatalogLoaded();
        prepareCatalog();
        // Autocomplete suggestions use a `type:id` value; raw typed text is searched.
        const item = decodeChoice(optionValue) ?? computeResults(text)[0];
        if (!item) {
            try {
                ctx?.reply("quickfind: no matches.");
            } catch {
                /* reply is best-effort */
            }
            return;
        }
        await chooseItem(item);
    } catch (error) {
        phoenix.log.error(`quickfind command failed: ${describeError(error)}`);
        try {
            ctx?.reply("quickfind: could not search the Discord cache.");
        } catch {
            /* reply is best-effort */
        }
    }
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

phoenix.commands.register({
    name: "quickfind",
    description: "Search servers, channels, and friends",
    options: [{
        name: "query",
        description: "Server, channel, or person",
        type: "text",
        autocomplete(typed: string) {
            return autocompleteQuickfind(typed);
        },
    }],
    execute(args: string, ctx: Phoenix.CommandContext) {
        return executeQuickfind(args, ctx);
    },
});

try {
    phoenix.ui.addShortcut?.({
        key: "k",
        ctrl: true,
        run: toggleQuickfind,
    });
} catch (error) {
    phoenix.log.warn(`quickfind Ctrl+K shortcut unavailable: ${describeError(error)}`);
}
