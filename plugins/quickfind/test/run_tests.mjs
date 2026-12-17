/*
 * quickfind — pure logic, cache adapter, and panel helper tests.
 * Run: npm test
 */
import {
    buildIndex,
    DEFAULT_SEARCH_OPTIONS,
    fuzzyScore,
    KIND_ORDER_PRESETS,
    kindBoostFor,
    kindOf,
    normalizeString,
    parseQueryPrefix,
    prefixScore,
    rankAndFilter,
    substringScore,
} from "../src/search.ts";
import { applyFilters, DEFAULT_FILTERS, dedupeUserRows } from "../src/filters.ts";
import {
    __resetForTests,
    attachRecents,
    clearRecents,
    loadRecents,
    recordOpen,
    sanitizeRecentMap,
    setRecentPersistence,
} from "../src/recents.ts";
import {
    buildCatalog,
    channelTypeToItem,
    decodeRow,
    fetchCatalogRows,
    idFromKey,
    isArchivedChannel,
} from "../src/catalog.ts";
import { buildPanelSections, itemLabel, navigationUrl } from "../src/panel.ts";

let passed = 0;
let failed = 0;

function ok(cond, name, extra = "") {
    if (cond) {
        passed++;
        console.log(`ok - ${name}`);
    } else {
        failed++;
        console.log(`FAIL - ${name} ${extra}`);
    }
}

function eq(a, b, name) {
    ok(a === b, name, `expected ${JSON.stringify(b)} got ${JSON.stringify(a)}`);
}

// --- normalize / query prefixes / scorers ---
eq(normalizeString("Héllo  WORLD"), "hello world", "normalize strips accents + lowercases");
eq(normalizeString("🎮general", false), "general", "normalize strips leading emoji");
eq(normalizeString("ｓｉｎｇｕ", false), "singu", "normalize folds fullwidth to ASCII");
eq(normalizeString(12345, false), "12345", "normalize coerces non-strings");
eq(parseQueryPrefix("#gen").scope, "channels", "parse # scope");
eq(parseQueryPrefix("@bob").scope, "users", "parse @ scope");
eq(parseQueryPrefix("*srv").scope, "servers", "parse * scope");
eq(parseQueryPrefix("c:gen").clean, "gen", "parse c: clean");
ok(fuzzyScore("gnr", "general", 0.4) > 0, "fuzzy gnr matches general");
eq(fuzzyScore("xyz", "general", 0.4), -1, "fuzzy mismatch rejects");
ok(fuzzyScore("general", "general", 0.9) > fuzzyScore("gnr", "general", 0.4), "exact beats fuzzy fragments");
ok(fuzzyScore("gen", "general", 2) > 0, "fuzzy clamps sensitivity > 1");
ok(fuzzyScore("gen", "general", NaN) > 0, "fuzzy falls back on NaN sensitivity");
ok(substringScore("gen", "general") > 0, "substring hit");
ok(prefixScore("gen", "general") > 0, "prefix hit");
ok(substringScore("needle", "a".repeat(120) + "needle") >= 0, "late substring score stays >= 0");
ok(prefixScore("needle", "needle" + "a".repeat(6000)) >= 0, "long prefix score stays >= 0");

// --- filtering, dedupe, ranking ---
const items = buildIndex([
    { id: "1", name: "general", type: "text", guildId: "g1" },
    { id: "2", name: "gaming", type: "text", guildId: "g1" },
    { id: "3", name: "My Server", type: "guild", guildId: "g2" },
    { id: "4", name: "Bob", type: "dm", isFriend: true },
    { id: "5", name: "Spammer", type: "dm", isFriend: false, isBlocked: true },
], false, true);

let r = rankAndFilter(items, "gen", { ...DEFAULT_SEARCH_OPTIONS, maxResults: 10 });
ok(r.length > 0 && r[0].name === "general", "rank gen -> general first");
ok(rankAndFilter(items, "#gen", DEFAULT_SEARCH_OPTIONS).every(i => i.type === "text"), "# scope limits to channels");
r = rankAndFilter(items, "*my", DEFAULT_SEARCH_OPTIONS);
ok(r.length === 1 && r[0].type === "guild", "* scope limits to servers");
eq(rankAndFilter(items, "", { ...DEFAULT_SEARCH_OPTIONS, maxResults: 2 }).length, 2, "maxResults slices");
eq(rankAndFilter(items, "", { ...DEFAULT_SEARCH_OPTIONS, maxResults: NaN }).length, 5, "maxResults NaN falls back to default");
eq(rankAndFilter(items, "", { ...DEFAULT_SEARCH_OPTIONS, maxResults: 0 }).length, 1, "maxResults 0 clamps to 1");

const guildTie = buildIndex([
    { id: "a", name: "general", type: "text", guildId: "g1" },
    { id: "b", name: "general", type: "text", guildId: "g2" },
], false, true);
eq(rankAndFilter(guildTie, "general", { ...DEFAULT_SEARCH_OPTIONS, currentGuildId: "g2", currentGuildBoost: 500 })[0].guildId, "g2", "current guild boost wins ties");

ok(applyFilters(items, { ...DEFAULT_FILTERS, serversOnly: true }).every(i => i.type === "guild"), "serversOnly keeps guilds");
ok(applyFilters(items, { ...DEFAULT_FILTERS, friendsOnly: true }).filter(i => i.type === "dm").every(i => i.isFriend), "friendsOnly keeps friends");
ok(!applyFilters(items, { ...DEFAULT_FILTERS, hideBlocked: true }).some(i => i.name === "Spammer"), "hideBlocked removes blocked");
ok(!applyFilters(items, { ...DEFAULT_FILTERS, showServers: false }).some(i => i.type === "guild"), "showServers false hides guilds");

const dupes = [
    { id: "dm9", name: "Bob", type: "dm", guildId: null, isFriend: true, dmRecipientId: "u1" },
    { id: "u1", name: "Bob", type: "user", guildId: null, isFriend: true },
    { id: "u2", name: "Alice", type: "user", guildId: null, isFriend: true },
    { id: "c1", name: "general", type: "text", guildId: "g1" },
    { id: "c1", name: "general", type: "text", guildId: "g1" },
];
const dd = dedupeUserRows(dupes);
ok(dd.some(i => i.id === "dm9"), "dedupe keeps DM row");
ok(!dd.some(i => i.id === "u1"), "dedupe drops redundant friend row");
ok(dd.some(i => i.id === "u2"), "dedupe keeps friends without DM");
eq(dd.filter(i => i.id === "c1").length, 1, "dedupe drops exact duplicate rows");

eq(kindOf("text"), "channel", "kindOf text");
eq(kindOf("group"), "dm", "kindOf group");
eq(kindBoostFor("guild", KIND_ORDER_PRESETS["servers-first"], 20), 60, "kind boost top tier");
const tiers = buildIndex([
    { id: "c1", name: "revo", type: "text", guildId: "g1" },
    { id: "g1", name: "revo", type: "guild", guildId: "g1" },
], false, true);
eq(rankAndFilter(tiers, "revo", { ...DEFAULT_SEARCH_OPTIONS, maxResults: 10, kindOrder: KIND_ORDER_PRESETS["servers-first"], kindBoost: 20 })[0].id, "g1", "servers-first tier ordering");

// empty query interleaves kinds and floats recents/unread
const mixed = buildIndex([
    ...[0, 1, 2, 3, 4].map(i => ({ id: `g${i}`, name: `Guild ${i}`, type: "guild", guildId: `g${i}` })),
    ...[0, 1, 2].map(i => ({ id: `c${i}`, name: `chan-${i}`, type: "text", guildId: "g0" })),
    { id: "d1", name: "DM Guy", type: "dm", guildId: null },
], false, true);
const emptyTop = rankAndFilter(mixed, "", { ...DEFAULT_SEARCH_OPTIONS, maxResults: 4 });
ok(emptyTop.some(i => i.type === "guild") && emptyTop.some(i => i.type !== "guild"), "empty query mixes kinds");
const withRecent = buildIndex([
    { id: "g0", name: "Guild 0", type: "guild", guildId: "g0" },
    { id: "c0", name: "chan-0", type: "text", guildId: "g0", useCount: 12, lastOpenedAt: Date.now() },
], false, true);
eq(rankAndFilter(withRecent, "", { ...DEFAULT_SEARCH_OPTIONS, maxResults: 10 })[0].id, "c0", "recent item floats on empty query");

// alphabetical sort tolerates non-string names
let threw = false;
try {
    const sorted = buildIndex([{ id: "1", name: 12345, type: "text" }], false, true);
    rankAndFilter(sorted, "", { ...DEFAULT_SEARCH_OPTIONS, sortBy: "alphabetical" });
} catch {
    threw = true;
}
ok(!threw, "alphabetical sort tolerates coerced names");

// performance gate
const big = [];
for (let i = 0; i < 5000; i++) {
    big.push({ id: String(i), name: `channel-${i}-general-chat-${i % 100}`, type: i % 10 === 0 ? "guild" : "text", guildId: "g1" });
}
buildIndex(big, false, true);
const t0 = Date.now();
const bigOut = rankAndFilter(big, "ch42", { ...DEFAULT_SEARCH_OPTIONS, maxResults: 30 });
ok(bigOut.length <= 30, "perf respects maxResults");
ok(Date.now() - t0 < 500, "perf 5000 items <500ms");

// --- recents: sanitization, storage persistence, overflow ---
eq(Object.keys(sanitizeRecentMap('"just a string"')).length, 0, "sanitize rejects string payload");
const protoPayload = JSON.parse('{"__proto__":{"count":5,"lastAt":100},"constructor":{"count":2,"lastAt":200},"good":{"count":1,"lastAt":50}}');
const clean = sanitizeRecentMap(protoPayload);
ok(Object.getPrototypeOf(clean) === null, "sanitize returns null-prototype map");
ok(!("constructor" in clean) && !("__proto__" in clean) && clean.good?.count === 1, "sanitize drops prototype keys, keeps valid entries");
const bigRecents = {};
for (let i = 0; i < 100; i++) bigRecents["k" + i] = { count: 1, lastAt: i };
const trimmed = sanitizeRecentMap(bigRecents);
eq(Object.keys(trimmed).length, 60, "sanitize caps at 60");
ok(trimmed.k99 && !trimmed.k0, "sanitize keeps most recent");

let persisted;
const fakeStorage = {
    load: () => persisted,
    save: map => { persisted = JSON.parse(JSON.stringify(map)); },
    clear: () => { persisted = undefined; },
};
setRecentPersistence(fakeStorage);
recordOpen("c1", 100);
recordOpen("c1", 200);
eq(persisted?.c1?.count, 2, "recents persist count to storage");
eq(persisted?.c1?.lastAt, 200, "recents persist lastAt to storage");
const recArr = attachRecents([{ id: "c1", name: "general", type: "text" }]);
eq(recArr[0].useCount, 2, "attachRecents reads persisted counts");
clearRecents();
eq(persisted, undefined, "clearRecents clears storage");
const arrAfterClear = attachRecents(recArr);
ok(arrAfterClear[0].useCount === undefined && arrAfterClear[0].lastOpenedAt === undefined, "attachRecents clears stale boosts after clearRecents");
recordOpen("bad", NaN);
ok(Number.isFinite(loadRecents().bad?.lastAt), "recordOpen NaN timestamp falls back to now");
recordOpen("__proto__");
ok(!Object.prototype.hasOwnProperty.call(loadRecents(), "__proto__"), "recordOpen ignores prototype keys");
setRecentPersistence(null);
__resetForTests();
clearRecents();

// --- catalog adapters ---
eq(decodeRow({ v: '{"id":"1"}' })?.id, "1", "decodeRow parses v string");
eq(decodeRow({ v: "not json" }), null, "decodeRow tolerates corrupt JSON");
eq(idFromKey("00000000000000000001"), "1", "idFromKey strips zero padding");
eq(idFromKey("00000000000000000002:00000000000000000003"), "3", "idFromKey takes channel part");
eq(channelTypeToItem({ type: 0 }), "text", "type 0 text");
eq(channelTypeToItem({ type: 16 }), "text", "type 16 media -> text");
eq(channelTypeToItem({ type: 13 }), "voice", "type 13 stage -> voice");
eq(channelTypeToItem({ type: 3 }), "group", "type 3 group");
eq(channelTypeToItem({ type: 11 }), "thread", "type 11 thread");
eq(channelTypeToItem({ type: 4 }), null, "type 4 category drops");
eq(channelTypeToItem({ type: 999, guild_id: "g1" }), "text", "unknown guild type stays text");
eq(channelTypeToItem({ type: 999 }), null, "unknown non-guild drops");
ok(isArchivedChannel({ thread_metadata: { archived: true } }), "archived via thread_metadata");
ok(isArchivedChannel({ threadMetadata: { archived: true } }), "archived via threadMetadata");
ok(!isArchivedChannel({ thread_metadata: { archived: false } }), "not archived when false");

const row = (k, v) => ({ k, v: JSON.stringify(v) });
const fixtureRows = {
    guilds: [
        row("00000000000000000001", { properties: { id: "1", name: "Guild One" } }),
        row("00000000000000000002", { properties: { id: "2", name: "Guild Two" } }),
        "bad row",
    ],
    users: [
        row("00000000000000000010", { id: "10", username: "bob", global_name: "Bobby" }),
        row("00000000000000000011", { id: "11", username: "Alice", global_name: null }),
        row("00000000000000000012", { id: "12", username: "Carol" }),
        row("00000000000000000013", { id: "13", username: "Dave" }),
        row("00000000000000000014", { id: "14", username: "Eve" }),
    ],
    relationships: [
        row("00000000000000000010", { id: "10", type: 1 }),
        row("00000000000000000010", { id: "10", type: 1 }),
        row("00000000000000000012", { id: "12", type: 1 }),
        row("00000000000000000013", { id: "13", type: 1 }),
        row("00000000000000000014", { id: "14", type: 1 }),
        row("00000000000000000014", { id: "14", type: 2 }),
    ],
    user_guild_settings: [
        row("00000000000000000001", {
            muted: true,
            channel_overrides: [{ channel_id: "21", muted: false }, { channel_id: "22", muted: true }],
        }),
    ],
    read_states: [
        row("00000000000000000021", { mention_count: 2, badge_count: 0 }),
        row("00000000000000000022", { mention_count: 64, badge_count: 0 }),
    ],
    channels: [
        row("00000000000000000001:00000000000000000021", {
            id: "21", type: 0, name: "general", guild_id: "1", recipient_ids: [],
        }),
        row("00000000000000000001:00000000000000000022", {
            id: "22", type: 11, name: "old-thread", guild_id: "1", recipient_ids: [],
            thread_metadata: { archived: true },
        }),
        row("00000000000000000001:00000000000000000023", {
            id: "23", type: 4, name: "category", guild_id: "1", recipient_ids: [],
        }),
        row("00000000000000000000:00000000000000000030", {
            id: "30", type: 1, name: null, guild_id: null, recipient_ids: ["10"],
        }),
        row("00000000000000000000:00000000000000000031", {
            id: "31", type: 3, name: null, guild_id: null, recipient_ids: ["10", "11", "12", "13"],
        }),
        { k: "bad", v: "{not json" },
    ],
};
const catalog = buildCatalog(fixtureRows);
const byKey = key => catalog.find(i => `${i.type}:${i.id}` === key);
eq(catalog.length, 10, "catalog builds expected item count", catalog.map(i => `${i.type}:${i.id}`).join(","));
eq(byKey("guild:1")?.name, "Guild One", "guild name read from properties.name");
eq(byKey("guild:1")?.muted, true, "guild muted from user_guild_settings");
eq(byKey("guild:1")?.unread, true, "guild unread propagated from channels");
eq(byKey("guild:2")?.unread, false, "other guild stays read");
eq(byKey("text:21")?.muted, false, "channel mute override wins over guild mute");
eq(byKey("text:21")?.unread, true, "channel unread from read_states");
eq(byKey("text:21")?.subtitle, "Guild One", "channel subtitle is guild name");
eq(byKey("thread:22")?.isArchived, true, "archived thread flagged");
eq(byKey("thread:22")?.muted, true, "thread inherits guild mute");
eq(byKey("dm:30")?.name, "Bobby", "DM name resolved from recipient user");
eq(byKey("dm:30")?.dmRecipientId, "10", "DM recipient id retained");
eq(byKey("dm:30")?.isFriend, true, "DM friend flag from relationship");
eq(byKey("group:31")?.name, "Bobby, Alice, Carol +1", "group DM names truncated after three");
eq(byKey("user:12")?.isFriend, true, "friend user row created");
eq(byKey("user:14")?.isBlocked, true, "blocked friend flagged");
eq(catalog.filter(i => i.type === "user" && i.id === "10").length, 1, "duplicate friend relationship not duplicated");
ok(!catalog.some(i => i.id === "23"), "categories excluded");

// catalog result integrates with filters/dedupe
const visibleCatalog = dedupeUserRows(applyFilters(buildIndex(catalog, false, true), {
    ...DEFAULT_FILTERS,
    hideBlocked: true,
}));
ok(!visibleCatalog.some(i => i.type === "user" && i.id === "10"), "DM row replaces friend row for same person");
ok(!visibleCatalog.some(i => i.type === "user" && i.id === "14"), "blocked friend filtered out");
ok(rankAndFilter(visibleCatalog, "Bobby", { ...DEFAULT_SEARCH_OPTIONS, maxResults: 10 })[0]?.type === "dm", "search finds DM by recipient display name");
ok(rankAndFilter(visibleCatalog, "*guild two", { ...DEFAULT_SEARCH_OPTIONS, maxResults: 10 })[0]?.id === "2", "server query finds guild");

// pagination below the 10k row cap + per-table failure isolation
{
    const tables = {
        guilds: Array.from({ length: 3 }, (_, i) => row(`g${i}`, { properties: { id: String(i), name: `G${i}` } })),
        channels: Array.from({ length: 4500 }, (_, i) => row(`c${i}`, { id: String(i), type: 0 })),
        users: [],
        relationships: [],
        user_guild_settings: [],
        read_states: [],
    };
    const queries = [];
    const fakeStore = {
        async sql(query) {
            queries.push(query);
            const table = query.match(/FROM (\w+)/)[1];
            if (table === "relationships") throw new Error("table missing");
            const limit = Number(query.match(/LIMIT (\d+)/)[1]);
            const offset = Number(query.match(/OFFSET (\d+)/)[1]);
            return tables[table].slice(offset, offset + limit);
        },
    };
    let errors = 0;
    const rows = await fetchCatalogRows(fakeStore, 4000, (table) => {
        if (table === "relationships") errors++;
    });
    eq(rows.channels.length, 4500, "pagination reads all rows across pages");
    eq(rows.guilds.length, 3, "small table reads one page");
    eq(rows.relationships.length, 0, "failed table degrades to empty");
    eq(errors, 1, "failed table reported through onError");
    ok(queries.every(q => q.includes("CAST(v AS TEXT) AS v") && q.includes("ORDER BY k")), "queries cast blobs and order keys");
    eq(queries.filter(q => q.includes("FROM channels")).length, 2, "channels table paged twice");
}

// --- panel helpers ---
eq(itemLabel({ id: "1", name: "general", type: "text", subtitle: "Guild One" }), "# general — Guild One", "text item label");
eq(itemLabel({ id: "1", name: "My Server", type: "guild" }), "Server · My Server", "guild item label");
eq(itemLabel({ id: "2", name: "Lobby", type: "voice" }), "Voice · Lobby", "voice item label");
eq(itemLabel({ id: "3", name: "Bob", type: "dm" }), "DM · Bob", "DM item label");
eq(itemLabel({ id: "4", name: "Cat", type: "group" }), "Group · Cat", "group item label");
eq(itemLabel({ id: "5", name: "Alice", type: "user" }), "Friend · Alice", "friend item label");
eq(itemLabel({ id: "6", name: "A".repeat(120), type: "text" }).length, 96, "labels truncate to 96 chars");
eq(navigationUrl({ id: "1", name: "Guild", type: "guild" }), "discord://-/channels/1", "guild navigation URL");
eq(navigationUrl({ id: "2", name: "chan", type: "text", guildId: "1" }), "discord://-/channels/1/2", "channel navigation URL");
eq(navigationUrl({ id: "3", name: "DM", type: "dm" }), "discord://-/channels/@me/3", "DM navigation URL");
eq(navigationUrl({ id: "4", name: "Group", type: "group" }), "discord://-/channels/@me/4", "group navigation URL");
eq(navigationUrl({ id: "5", name: "Friend", type: "user" }), null, "friend has no deep link");
eq(navigationUrl({ id: "not-a-snowflake", name: "Bad", type: "guild" }), null, "invalid id has no link");
eq(navigationUrl({ id: "2", name: "orphan", type: "text" }), null, "guild channel without guild has no link");

{
    let input = null;
    let chosen = null;
    const handlers = {
        onInput: text => { input = text; },
        onChoose: item => { chosen = item; },
    };
    const loading = buildPanelSections({ query: "", results: [], status: "loading" }, handlers);
    ok(loading.some(s => s.type === "field"), "loading panel includes search field");
    ok(loading.some(s => s.type === "text" && s.text.includes("Loading")), "loading panel shows loading text");

    const failed = buildPanelSections({ query: "", results: [], status: "error", error: "boom" }, handlers);
    ok(failed.some(s => s.type === "notice" && s.title.includes("could not read") && s.text === "boom"), "error panel shows notice");

    const empty = buildPanelSections({ query: "", results: [], status: "ready" }, handlers);
    ok(empty.some(s => s.type === "text" && s.text.includes("No servers")), "empty ready panel explains no matches");
    const emptyQ = buildPanelSections({ query: "zzz", results: [], status: "ready" }, handlers);
    ok(emptyQ.some(s => s.type === "text" && s.text === "No matches."), "empty query result says No matches");

    const item = { id: "21", name: "general", type: "text", subtitle: "Guild One" };
    const ready = buildPanelSections({ query: "gen", results: [item], status: "ready" }, handlers);
    const field = ready.find(s => s.type === "field");
    field.onInput("next");
    eq(input, "next", "field forwards input callback");
    const buttons = ready.find(s => s.type === "buttons");
    eq(buttons.title, "1 result", "result section singular title");
    eq(buttons.buttons.length, 1, "one result button rendered");
    eq(buttons.buttons[0].label, "# general — Guild One", "result button label");
    buttons.buttons[0].onPress();
    eq(chosen, item, "button press chooses result");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
