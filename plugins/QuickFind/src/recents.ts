/*
 * QuickFind — recent/frequency tracking.
 * Storage-agnostic: the plugin wires phoenix.storage in at startup; tests and
 * environments without storage fall back to an in-memory map.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export interface RecentEntry {
    count: number;
    lastAt: number;
}

export type RecentMap = Record<string, RecentEntry>;

export interface RecentPersistence {
    load(): unknown;
    save(map: RecentMap): void;
    clear(): void;
}

const MAX_ENTRIES = 60;

function isSafeKey(k: unknown): k is string {
    return typeof k === "string" && k.length > 0 && k !== "__proto__" && k !== "constructor" && k !== "prototype";
}

function emptyMap(): RecentMap {
    return Object.create(null) as RecentMap;
}

let persistence: RecentPersistence | null = null;
let mem: RecentMap = emptyMap();
let loaded = false;

function trimToMostRecent(map: RecentMap): RecentMap {
    const keys = Object.keys(map)
        .filter(isSafeKey)
        .sort((a, b) => (map[b]?.lastAt ?? 0) - (map[a]?.lastAt ?? 0));
    if (keys.length <= MAX_ENTRIES) return map;
    const next = emptyMap();
    for (const k of keys.slice(0, MAX_ENTRIES)) next[k] = map[k];
    return next;
}

/** Wire the host storage (phoenix.storage) or clear it for tests. */
export function setRecentPersistence(next: RecentPersistence | null): void {
    persistence = next;
    mem = emptyMap();
    loaded = false;
}

export function loadRecents(): RecentMap {
    if (loaded) return mem;
    loaded = true;
    if (!persistence) return mem;
    try {
        const raw = persistence.load();
        if (raw != null) mem = sanitizeRecentMap(raw);
    } catch {
        mem = emptyMap();
    }
    return mem;
}

function save(): void {
    mem = trimToMostRecent(mem);
    if (!persistence) return;
    try {
        persistence.save(mem);
    } catch {
        /* storage errors must never break navigation */
    }
}

/**
 * Validate an unknown persisted payload into a RecentMap. Corrupted storage
 * (truncated JSON, wrong types, entries with non-numeric fields, or prototype
 * keys) sanitizes to only well-formed entries in a null-prototype map.
 */
export function sanitizeRecentMap(raw: unknown): RecentMap {
    const out: RecentMap = emptyMap();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    let kept = 0;
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (!isSafeKey(k)) continue;
        if (!v || typeof v !== "object" || Array.isArray(v)) continue;
        const e = v as Record<string, unknown>;
        if (typeof e.count !== "number" || !Number.isFinite(e.count) || e.count < 0) continue;
        if (typeof e.lastAt !== "number" || !Number.isFinite(e.lastAt) || e.lastAt < 0) continue;
        out[k] = { count: Math.floor(e.count), lastAt: e.lastAt };
        if (++kept >= MAX_ENTRIES * 2) break;
    }
    return trimToMostRecent(out);
}

export function recordOpen(id: string, at = Date.now()): void {
    if (!isSafeKey(id)) return;
    // Validate timestamp: NaN/Infinity/negative would poison recency sort
    // (NaN comparator) and serialize to null in JSON.
    const ts = Number.isFinite(at) && at >= 0 ? at : Date.now();
    loadRecents();
    const e = Object.prototype.hasOwnProperty.call(mem, id) ? mem[id] : { count: 0, lastAt: 0 };
    e.count += 1;
    // Cap count to avoid unbounded growth over years of use.
    if (!Number.isFinite(e.count) || e.count > 1000000) e.count = 1000000;
    e.lastAt = ts;
    mem[id] = e;
    save();
}

/** Attach recency data onto items (mutates). Returns same array. */
export function attachRecents<T extends { id: string; lastOpenedAt?: number; useCount?: number }>(items: T[]): T[] {
    const map = loadRecents();
    for (const it of items) {
        const e = isSafeKey(it.id) && Object.prototype.hasOwnProperty.call(map, it.id) ? map[it.id] : undefined;
        // Defensive: only well-formed finite entries boost; anything else
        // clears like a miss so cached arrays never keep stale boosts.
        if (e && typeof e.count === "number" && typeof e.lastAt === "number"
            && Number.isFinite(e.count) && Number.isFinite(e.lastAt) && e.count >= 0 && e.lastAt >= 0) {
            it.lastOpenedAt = e.lastAt;
            it.useCount = e.count;
        } else {
            delete it.lastOpenedAt;
            delete it.useCount;
        }
    }
    return items;
}

export function clearRecents(): void {
    mem = emptyMap();
    loaded = true;
    try {
        persistence?.clear();
    } catch {
        /* ignore */
    }
}

/** For tests: reset in-memory state without touching persistence. */
export function __resetForTests(): void {
    mem = emptyMap();
    loaded = true;
}
