/*
 * QuickFind — Sunbird/Phoenix cache adapters.
 * Reads the local read-only cache tables through phoenix.stores.sql and turns
 * their JSON rows into SearchableItems. Pure parsing functions are exported
 * for tests; querying is isolated behind StoreLike.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { SearchableItem } from "./search";

type JsonObject = Record<string, unknown>;

export interface RawRow {
    k?: unknown;
    v?: unknown;
    [key: string]: unknown;
}

export interface CatalogRowSets {
    guilds: unknown[];
    channels: unknown[];
    users: unknown[];
    relationships: unknown[];
    user_guild_settings: unknown[];
    read_states: unknown[];
}

export interface StoreLike {
    sql<Row = Record<string, unknown>>(query: string, ...args: unknown[]): Promise<Row[]>;
}

export const CATALOG_TABLES = [
    "guilds",
    "channels",
    "users",
    "relationships",
    "user_guild_settings",
    "read_states",
] as const;

export type CatalogTable = (typeof CATALOG_TABLES)[number];

function asObject(value: unknown): JsonObject | null {
    return value != null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : null;
}

function asString(value: unknown): string | null {
    return typeof value === "string" && value.length > 0 ? value : null;
}

function rowKey(row: unknown): string | null {
    const obj = asObject(row);
    return obj && typeof obj.k === "string" ? obj.k : null;
}

/** Normalize a 20-digit cache key, or the channel part of `<guild>:<channel>`. */
export function idFromKey(key: string | null | undefined): string | null {
    if (typeof key !== "string" || !key) return null;
    const tail = key.includes(":") ? key.slice(key.lastIndexOf(":") + 1) : key;
    const digits = tail.replace(/^0+/, "");
    return digits || (tail.length > 0 ? "0" : null);
}

/** Decode a {k,v} SQL row (CAST(v AS TEXT)) or an already-parsed fixture. */
export function decodeRow(row: unknown): JsonObject | null {
    let value: unknown = row;
    const wrapper = asObject(row);
    if (wrapper && "v" in wrapper) value = wrapper.v;
    if (typeof value === "string") {
        try {
            value = JSON.parse(value);
        } catch {
            return null;
        }
    }
    return asObject(value);
}

/**
 * Map Discord's numeric channel.type to our ItemType. Unknown guild channel
 * types stay searchable as text; categories and unknown non-guild rows drop.
 */
export function channelTypeToItem(channel: unknown): "text" | "voice" | "dm" | "group" | "thread" | null {
    const ch = asObject(channel);
    if (!ch) return null;
    const kind = typeof ch.type === "number" ? ch.type : Number(ch.type);
    switch (kind) {
        case 0: // GUILD_TEXT
        case 5: // GUILD_ANNOUNCEMENT
        case 15: // GUILD_FORUM
        case 16: // GUILD_MEDIA
            return "text";
        case 13: // GUILD_STAGE_VOICE
        case 2: // GUILD_VOICE
            return "voice";
        case 1: // DM
            return "dm";
        case 3: // GROUP_DM
            return "group";
        case 10: // GUILD_NEWS_THREAD
        case 11: // GUILD_PUBLIC_THREAD
        case 12: // GUILD_PRIVATE_THREAD
            return "thread";
        case 4: // GUILD_CATEGORY
            return null;
        default:
            if (asString(ch.guild_id) || asString(ch.guildId)) return "text";
            return null;
    }
}

export function isArchivedChannel(channel: unknown): boolean {
    const ch = asObject(channel);
    if (!ch) return false;
    if (ch.archived === true || ch.isArchived === true) return true;
    const meta = asObject(ch.thread_metadata) ?? asObject(ch.threadMetadata);
    return meta?.archived === true;
}

function recipientIdsOf(channel: JsonObject): string[] {
    const out: string[] = [];
    const raw = Array.isArray(channel.recipient_ids) ? channel.recipient_ids
        : Array.isArray(channel.recipients) ? channel.recipients
            : [];
    const seen = new Set<string>();
    for (const value of raw) {
        if (typeof value !== "string" || !value || seen.has(value)) continue;
        seen.add(value);
        out.push(value);
    }
    return out;
}

interface UserInfo {
    id: string;
    name: string;
}

/**
 * Build the searchable catalog from raw cache table rows.
 * Tolerates missing tables, malformed rows, and partial schemas: each bad row
 * is skipped instead of emptying the index.
 */
export function buildCatalog(rows: Partial<CatalogRowSets>): SearchableItem[] {
    const users = new Map<string, UserInfo>();
    for (const row of rows.users ?? []) {
        try {
            const user = decodeRow(row);
            if (!user) continue;
            const id = asString(user.id) ?? idFromKey(rowKey(row));
            if (!id) continue;
            const name = asString(user.global_name)
                ?? asString(user.globalName)
                ?? asString(user.username)
                ?? asString(user.name)
                ?? "Unknown";
            if (!users.has(id)) users.set(id, { id, name });
        } catch {
            /* skip malformed user */
        }
    }

    const friendIds: string[] = [];
    const friendSet = new Set<string>();
    const blockedSet = new Set<string>();
    for (const row of rows.relationships ?? []) {
        try {
            const rel = decodeRow(row);
            if (!rel) continue;
            const id = asString(rel.id) ?? asString(rel.user_id) ?? idFromKey(rowKey(row));
            if (!id) continue;
            const kind = typeof rel.type === "number" ? rel.type : Number(rel.type);
            if (kind === 1 && !friendSet.has(id)) {
                friendSet.add(id);
                friendIds.push(id);
            } else if (kind === 2) {
                blockedSet.add(id);
            }
        } catch {
            /* skip malformed relationship */
        }
    }

    const guildMuted = new Map<string, boolean>();
    const channelMuteOverride = new Map<string, boolean>();
    for (const row of rows.user_guild_settings ?? []) {
        try {
            const gs = decodeRow(row);
            if (!gs) continue;
            const guildId = asString(gs.guild_id) ?? idFromKey(rowKey(row));
            if (guildId && typeof gs.muted === "boolean") guildMuted.set(guildId, gs.muted);
            const overrides = Array.isArray(gs.channel_overrides) ? gs.channel_overrides : [];
            for (const rawOverride of overrides) {
                const override = asObject(rawOverride);
                if (!override) continue;
                const channelId = asString(override.channel_id);
                if (channelId && typeof override.muted === "boolean") {
                    channelMuteOverride.set(channelId, override.muted);
                }
            }
        } catch {
            /* skip malformed guild settings */
        }
    }

    const unreadByChannel = new Map<string, boolean>();
    for (const row of rows.read_states ?? []) {
        try {
            const rs = decodeRow(row);
            if (!rs) continue;
            const channelId = asString(rs.channel_id) ?? idFromKey(rowKey(row));
            if (!channelId) continue;
            const mentions = Number(rs.mention_count ?? 0);
            const badges = Number(rs.badge_count ?? 0);
            unreadByChannel.set(channelId, (Number.isFinite(mentions) && mentions > 0)
                || (Number.isFinite(badges) && badges > 0));
        } catch {
            /* skip malformed read state */
        }
    }

    const out: SearchableItem[] = [];
    const seen = new Set<string>();
    const push = (item: SearchableItem): void => {
        if (!item.id) return;
        const key = `${item.type}:${item.id}`;
        if (seen.has(key)) return;
        seen.add(key);
        out.push(item);
    };

    const guildNames = new Map<string, string>();
    const guildItems: SearchableItem[] = [];
    const guildUnread = new Set<string>();
    for (const row of rows.guilds ?? []) {
        try {
            const decoded = decodeRow(row);
            if (!decoded) continue;
            const properties = asObject(decoded.properties) ?? decoded;
            const id = asString(properties.id) ?? asString(decoded.id) ?? idFromKey(rowKey(row));
            const name = asString(properties.name) ?? asString(decoded.name);
            if (!id || !name) continue;
            guildNames.set(id, name);
            const item: SearchableItem = {
                id,
                name,
                type: "guild",
                guildId: id,
                muted: guildMuted.get(id) === true,
                unread: false,
            };
            guildItems.push(item);
            push(item);
        } catch {
            /* skip malformed guild */
        }
    }

    for (const row of rows.channels ?? []) {
        try {
            const ch = decodeRow(row);
            if (!ch) continue;
            const itemType = channelTypeToItem(ch);
            if (!itemType) continue;
            const id = asString(ch.id) ?? idFromKey(rowKey(row));
            if (!id) continue;
            const unread = unreadByChannel.get(id) === true;

            if (itemType === "dm" || itemType === "group") {
                const recipientIds = recipientIdsOf(ch);
                const names: string[] = [];
                for (const recipientId of recipientIds) {
                    const user = users.get(recipientId);
                    if (user) names.push(user.name);
                }
                let name: string;
                if (names.length > 0) {
                    const shown = names.slice(0, 3).join(", ");
                    name = names.length > 3 ? `${shown} +${names.length - 3}` : shown;
                } else {
                    name = asString(ch.name) ?? (itemType === "group" ? "Group DM" : "Direct Message");
                }
                const otherId = itemType === "dm" && recipientIds.length === 1 ? recipientIds[0] : null;
                push({
                    id,
                    name,
                    type: itemType,
                    guildId: null,
                    isFriend: otherId ? friendSet.has(otherId) : true,
                    isBlocked: recipientIds.some(uid => blockedSet.has(uid)),
                    unread,
                    dmRecipientId: otherId ?? undefined,
                });
                continue;
            }

            const guildId = asString(ch.guild_id) ?? asString(ch.guildId);
            const name = asString(ch.name) ?? (itemType === "thread" ? "Thread" : "Channel");
            const override = channelMuteOverride.get(id);
            const muted = override !== undefined ? override : guildId ? guildMuted.get(guildId) === true : false;
            if (unread && guildId) guildUnread.add(guildId);
            push({
                id,
                name,
                type: itemType,
                guildId,
                muted,
                unread,
                isArchived: itemType === "thread" ? isArchivedChannel(ch) : false,
                subtitle: guildId ? guildNames.get(guildId) : undefined,
            });
        } catch {
            /* skip malformed channel */
        }
    }

    for (const item of guildItems) {
        item.unread = guildUnread.has(item.id);
    }

    // Friend rows let you start a DM even when no cached DM channel exists.
    for (const uid of friendIds.slice(0, 500)) {
        const user = users.get(uid);
        if (!user) continue;
        try {
            push({
                id: uid,
                name: user.name,
                type: "user",
                guildId: null,
                isFriend: true,
                isBlocked: blockedSet.has(uid),
            });
        } catch {
            /* skip malformed friend */
        }
    }

    return out;
}

async function readTable(
    store: StoreLike,
    table: CatalogTable,
    pageSize: number,
): Promise<unknown[]> {
    const rows: unknown[] = [];
    for (let offset = 0; ; offset += pageSize) {
        const page = await store.sql<RawRow>(
            `SELECT k, CAST(v AS TEXT) AS v FROM ${table} ORDER BY k LIMIT ${pageSize} OFFSET ${offset}`,
        );
        if (!Array.isArray(page) || page.length === 0) break;
        rows.push(...page);
        if (page.length < pageSize) break;
    }
    return rows;
}

/**
 * Read every cache table in pages below Sunbird's 10,000-row query limit.
 * A missing or unreadable table degrades to an empty list and is reported
 * through onError instead of failing the whole catalog.
 */
export async function fetchCatalogRows(
    store: StoreLike,
    pageSize = 4000,
    onError?: (table: CatalogTable, error: unknown) => void,
): Promise<CatalogRowSets> {
    const size = Number.isFinite(pageSize) ? Math.min(10_000, Math.max(1, Math.floor(pageSize))) : 4000;
    const out: CatalogRowSets = {
        guilds: [],
        channels: [],
        users: [],
        relationships: [],
        user_guild_settings: [],
        read_states: [],
    };
    for (const table of CATALOG_TABLES) {
        try {
            out[table] = await readTable(store, table, size);
        } catch (error) {
            onError?.(table, error);
        }
    }
    return out;
}
