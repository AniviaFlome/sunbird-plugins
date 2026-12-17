/*
 * QuickFind — optional live Phoenix cache smoke test.
 * Usage: node plugins/QuickFind/test/check_live_cache.mjs <path/to/cache.sqlite>
 * Opens the cache read-only and prints counts only (no names or message content).
 */
import { DatabaseSync } from "node:sqlite";
import { buildCatalog, fetchCatalogRows } from "../src/catalog.ts";
import { applyFilters, DEFAULT_FILTERS, dedupeUserRows } from "../src/filters.ts";
import { buildIndex, DEFAULT_SEARCH_OPTIONS, rankAndFilter } from "../src/search.ts";

const dbPath = process.argv[2];
if (!dbPath) {
    console.error("usage: node plugins/QuickFind/test/check_live_cache.mjs <cache.sqlite>");
    process.exit(2);
}

const db = new DatabaseSync(dbPath, { readOnly: true });
const store = {
    async sql(query) {
        return db.prepare(query).all();
    },
};

const errors = [];
const rows = await fetchCatalogRows(store, 4000, (table, err) => errors.push(`${table}: ${err.message}`));
console.log("rows", Object.fromEntries(Object.entries(rows).map(([table, list]) => [table, list.length])));
console.log("query errors", errors);

const items = buildCatalog(rows);
const counts = {};
for (const item of items) counts[item.type] = (counts[item.type] ?? 0) + 1;
console.log("items", counts, "total", items.length);
console.log("with subtitle", items.filter(i => i.subtitle).length);
console.log("archived threads", items.filter(i => i.isArchived).length);
console.log("muted", items.filter(i => i.muted).length);
console.log("unread", items.filter(i => i.unread).length);
console.log("dm names resolved", items.filter(i => i.type === "dm" && i.name !== "Direct Message").length, "/", counts.dm ?? 0);
console.log("group names resolved", items.filter(i => i.type === "group" && i.name !== "Group DM").length, "/", counts.group ?? 0);

buildIndex(items, false, true);
const visible = dedupeUserRows(applyFilters(items, { ...DEFAULT_FILTERS }));
const started = Date.now();
const results = rankAndFilter(visible, "general", { ...DEFAULT_SEARCH_OPTIONS, maxResults: 30 });
console.log("search 'general'", results.length, "results in", Date.now() - started, "ms; first type", results[0]?.type);
db.close();
