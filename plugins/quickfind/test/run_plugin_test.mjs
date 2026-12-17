/*
 * quickfind — built-bundle smoke test against a mock Sunbird phoenix host.
 * Loads dist/quickfind.js in a VM, exercises Ctrl+K, cache loading, search
 * input, result navigation, friend DM creation, recents storage, and cleanup.
 * Run after `npm run build`: npm run test:plugin
 */
import { readFileSync } from "node:fs";
import vm from "node:vm";

const bundlePath = new URL("../../../dist/quickfind.js", import.meta.url);
const source = readFileSync(bundlePath, "utf8");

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
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

// --- header checks ---
ok(source.startsWith("// @description "), "bundle starts with description header");
ok(source.includes("// @version "), "bundle has version header");
ok(source.includes("// @author AniviaFlome"), "bundle has author header");
ok(source.includes("// @permissions gateway discord"), "bundle declares gateway + discord permissions");
ok(source.includes("// @platform desktop"), "bundle targets desktop");

// --- mock Sunbird host ---
const row = (k, v) => ({ k, v: JSON.stringify(v) });
const tables = {
    guilds: [row("00000000000000000001", { properties: { id: "1", name: "Guild One" } })],
    channels: [
        row("00000000000000000001:00000000000000000021", { id: "21", type: 0, name: "general", guild_id: "1" }),
        row("00000000000000000001:00000000000000000022", { id: "22", type: 11, name: "old-thread", guild_id: "1", thread_metadata: { archived: true } }),
        row("00000000000000000000:00000000000000000030", { id: "30", type: 1, name: null, guild_id: null, recipient_ids: ["10"] }),
    ],
    users: [
        row("00000000000000000010", { id: "10", username: "bob", global_name: "Bobby" }),
        row("00000000000000000012", { id: "12", username: "Carol" }),
    ],
    relationships: [
        row("00000000000000000010", { id: "10", type: 1 }),
        row("00000000000000000012", { id: "12", type: 1 }),
    ],
    user_guild_settings: [
        row("00000000000000000001", { muted: false, channel_overrides: [] }),
    ],
    read_states: [
        row("00000000000000000021", { mention_count: 1, badge_count: 0 }),
    ],
};

const settingsValues = {};
const settingsButtons = {};
const settingsObject = {};
const storageData = {};
const logs = [];
const shortcuts = [];
const commands = [];
const panels = [];
const openedUrls = [];
const toasts = [];
const discordPosts = [];
let sqlCalls = 0;

function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

const phoenix = {
    platform: "linux",
    here() {
        return { channelId: "21", guildId: "1", userId: "me" };
    },
    settings: {
        define(schema) {
            for (const [key, spec] of Object.entries(schema)) {
                if (spec.type === "button") {
                    settingsButtons[key] = spec;
                    continue;
                }
                if (spec.default !== undefined) settingsValues[key] = clone(spec.default);
                else if (spec.type === "select") settingsValues[key] = spec.options[0].value;
                else settingsValues[key] = spec.type === "switch" ? false : "";
                Object.defineProperty(settingsObject, key, {
                    enumerable: true,
                    get() { return settingsValues[key]; },
                });
            }
            return settingsObject;
        },
    },
    storage: {
        get(key) { return clone(storageData[key]); },
        set(key, value) { storageData[key] = clone(value); },
        delete(key) { delete storageData[key]; },
        keys() { return Object.keys(storageData); },
    },
    log: {
        debug: (...args) => logs.push(["debug", ...args]),
        info: (...args) => logs.push(["info", ...args]),
        warn: (...args) => logs.push(["warn", ...args]),
        error: (...args) => logs.push(["error", ...args]),
    },
    stores: {
        async sql(query) {
            sqlCalls++;
            const table = query.match(/FROM (\w+)/)?.[1];
            const limit = Number(query.match(/LIMIT (\d+)/)?.[1] ?? 10000);
            const offset = Number(query.match(/OFFSET (\d+)/)?.[1] ?? 0);
            const rows = tables[table] ?? [];
            return rows.slice(offset, offset + limit);
        },
    },
    ui: {
        addShortcut(options) {
            shortcuts.push(options);
            return () => {};
        },
        showFloatingPanel(options) {
            const panel = {
                id: panels.length + 1,
                options,
                updates: [],
                closed: false,
                update(next) {
                    if (this.closed) return false;
                    this.options = { ...this.options, ...next };
                    this.updates.push(next);
                    return true;
                },
                setHeader() { return !this.closed; },
                move() { return !this.closed; },
                minimize() { return !this.closed; },
                close() {
                    if (this.closed) return false;
                    this.closed = true;
                    try { options.onClose?.(); } catch { /* ignore */ }
                    return true;
                },
            };
            panels.push(panel);
            return panel;
        },
        openUrl(url) {
            openedUrls.push(url);
        },
        toast(text) {
            toasts.push(text);
        },
    },
    commands: {
        register(command) {
            commands.push(command);
            return () => {};
        },
    },
    discord: {
        async post(path, body) {
            discordPosts.push({ path, body });
            return { json: async () => ({ id: "999" }) };
        },
    },
};

vm.runInNewContext(source, { phoenix, console }, { filename: "dist/quickfind.js" });

ok(commands.length === 1 && commands[0].name === "quickfind", "registers /quickfind command");
ok(shortcuts.length === 1 && shortcuts[0].key === "k" && shortcuts[0].ctrl === true, "registers Ctrl+K shortcut");
eq(settingsValues.showServers, true, "settings defaults applied (showServers)");
eq(settingsValues.searchMode, "fuzzy", "settings defaults applied (searchMode)");
eq(settingsValues.kindOrder, "off", "settings defaults applied (kindOrder)");
ok(typeof settingsButtons.clearRecents?.onPress === "function", "registers clear-recents settings button");
eq(logs.filter(entry => entry[0] === "error").length, 0, "no startup errors logged");

// Open with Ctrl+K: panel opens immediately in loading state, then loads cache.
shortcuts[0].run();
eq(panels.length, 1, "Ctrl+K opens floating panel");
ok(!panels[0].closed, "panel stays open");
ok(panels[0].options.sections.some(s => s.type === "field"), "opening sections include search field");
ok(panels[0].options.sections.some(s => s.type === "text" && s.text.includes("Loading")), "panel starts in loading state");
await flush();
ok(panels[0].updates.length >= 1, "cache load updates panel");
const loadedSections = panels[0].options.sections;
const loadedButtons = loadedSections.find(s => s.type === "buttons");
ok(loadedButtons && loadedButtons.buttons.length > 0, "loaded panel renders result buttons");
eq(sqlCalls, 6, "all six cache tables queried once on first open");

// Typing updates results without replacing the field section.
const field = loadedSections.find(s => s.type === "field");
field.onInput("general");
const filteredButtons = panels[0].options.sections.find(s => s.type === "buttons");
ok(filteredButtons?.buttons.some(b => b.label === "# general — Guild One"), "typing filters to the #general channel", JSON.stringify(filteredButtons?.buttons.map(b => b.label)));
const channelButton = filteredButtons.buttons.find(b => b.label === "# general — Guild One");
channelButton.onPress();
await flush();
eq(openedUrls[0], "discord://-/channels/1/21", "channel result opens its discord:// deep link");
ok(panels[0].closed, "choosing a result closes the panel");
eq(storageData.recents?.["21"]?.count, 1, "choosing a result records recency in phoenix.storage");

// Reopen uses the cached catalog and ready state immediately.
const callsBeforeReopen = sqlCalls;
shortcuts[0].run();
eq(panels.length, 2, "Ctrl+K reopens a new panel");
eq(sqlCalls, callsBeforeReopen, "fresh catalog cache avoids new SQL queries");
ok(panels[1].options.sections.some(s => s.type === "buttons"), "reopened panel renders cached results immediately");

// Friend result with no cached DM creates one via Discord API, then opens it.
const field2 = panels[1].options.sections.find(s => s.type === "field");
field2.onInput("Carol");
const carolButton = panels[1].options.sections.find(s => s.type === "buttons").buttons.find(b => b.label === "Friend · Carol");
ok(carolButton, "friend result appears for a friend without a cached DM");
carolButton.onPress();
await flush();
eq(discordPosts.length, 1, "friend result calls create-DM endpoint");
eq(discordPosts[0].path, "/users/@me/channels", "uses the correct DM endpoint");
eq(discordPosts[0].body?.recipient_id, "12", "sends recipient_id for the chosen friend");
eq(openedUrls[1], "discord://-/channels/@me/999", "opens the created DM channel");
ok(panels[1].closed, "friend navigation closes the panel");
ok(storageData.recents?.["12"]?.count === 1 && storageData.recents?.["999"]?.count === 1, "friend navigation records both user and DM recency");

// Toggle shortcut closes an open panel.
shortcuts[0].run();
eq(panels.length, 3, "Ctrl+K opens again");
shortcuts[0].run();
ok(panels[2].closed, "Ctrl+K toggles an open panel closed");

// Clear-recents button wipes storage and is idempotent.
settingsButtons.clearRecents.onPress();
eq(storageData.recents, undefined, "clear-recents setting removes stored recents");
eq(logs.filter(entry => entry[0] === "error").length, 0, "no runtime errors logged");
eq(toasts.length, 0, "no error toasts shown");

// --- legacy build (no showFloatingPanel): slash-command autocomplete + chooser fallback ---
{
    const oldStorage = {};
    const oldLogs = [];
    const oldShortcuts = [];
    const oldCommands = [];
    const oldChooseCalls = [];
    const oldUrls = [];
    let oldSqlCalls = 0;
    let chooseIndex = 0;

    const oldPhoenix = {
        platform: "linux",
        here: () => ({ channelId: "21", guildId: "1", userId: "me" }),
        settings: {
            define(schema) {
                const obj = {};
                for (const [key, spec] of Object.entries(schema)) {
                    if (spec.type === "button") continue;
                    const value = spec.default ?? (spec.type === "select" ? spec.options[0].value : spec.type === "switch" ? false : "");
                    Object.defineProperty(obj, key, { enumerable: true, get: () => value });
                }
                return obj;
            },
        },
        storage: {
            get: key => clone(oldStorage[key]),
            set: (key, value) => { oldStorage[key] = clone(value); },
            delete: key => { delete oldStorage[key]; },
            keys: () => Object.keys(oldStorage),
        },
        log: {
            debug: (...args) => oldLogs.push(["debug", ...args]),
            info: (...args) => oldLogs.push(["info", ...args]),
            warn: (...args) => oldLogs.push(["warn", ...args]),
            error: (...args) => oldLogs.push(["error", ...args]),
        },
        stores: {
            async sql(query) {
                oldSqlCalls++;
                const table = query.match(/FROM (\w+)/)?.[1];
                const limit = Number(query.match(/LIMIT (\d+)/)?.[1] ?? 10000);
                const offset = Number(query.match(/OFFSET (\d+)/)?.[1] ?? 0);
                return (tables[table] ?? []).slice(offset, offset + limit);
            },
        },
        ui: {
            addShortcut(options) { oldShortcuts.push(options); return () => {}; },
            openUrl(url) { oldUrls.push(url); },
            toast(text) { oldLogs.push(["toast", text]); },
            async choose(options) {
                oldChooseCalls.push(options);
                return chooseIndex;
            },
        },
        commands: {
            register(command) { oldCommands.push(command); return () => {}; },
        },
        discord: {
            async post() { return { json: async () => ({ id: "999" }) }; },
        },
    };

    vm.runInNewContext(source, { phoenix: oldPhoenix, console }, { filename: "dist/quickfind.js (legacy host)" });
    eq(oldLogs.filter(entry => entry[0] === "error").length, 0, "legacy host: starts without errors");
    ok(typeof oldPhoenix.ui.showFloatingPanel !== "function", "legacy host has no floating-panel API");
    ok(typeof oldCommands[0]?.options?.[0]?.autocomplete === "function", "legacy host: /quickfind declares autocomplete option");

    const suggestions = await oldCommands[0].options[0].autocomplete("general");
    ok(suggestions.length > 0 && suggestions[0].name === "# general — Guild One", "legacy host: autocomplete returns labelled suggestions", JSON.stringify(suggestions[0]));
    eq(suggestions[0]?.value, "text:21", "legacy host: suggestion value encodes item type + id");

    const replies = [];
    const ctx = { options: { query: "text:21" }, reply: text => replies.push(text) };
    await oldCommands[0].execute("", ctx);
    await flush();
    eq(oldUrls[0], "discord://-/channels/1/21", "legacy host: choosing a suggestion opens its target");
    eq(oldStorage.recents?.["21"]?.count, 1, "legacy host: command navigation records recency");

    await oldCommands[0].execute("", { options: { query: "general" }, reply: text => replies.push(text) });
    await flush();
    eq(oldUrls[1], "discord://-/channels/1/21", "legacy host: raw typed command query opens top match");

    oldShortcuts[0].run();
    await flush();
    eq(oldChooseCalls.length, 1, "legacy host: Ctrl+K opens fallback chooser");
    ok(oldChooseCalls[0].title.includes("quickfind") && oldChooseCalls[0].options.length > 0, "legacy host: chooser has top results");
    ok(oldUrls.length === 3 && oldUrls[2].startsWith("discord://-/channels/"), "legacy host: choosing from Ctrl+K chooser navigates");
    eq(replies.length, 0, "legacy host: valid search paths do not reply with errors");
    eq(oldLogs.filter(entry => entry[0] === "error" || entry[0] === "toast").length, 0, "legacy host: no errors or toasts logged");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
