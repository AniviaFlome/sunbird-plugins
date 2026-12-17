/*
 * quickfind — pure panel formatting and navigation helpers.
 * Keeps the Sunbird floating-panel UI easy to unit-test without a client.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { SearchableItem } from "./search";

export type PanelStatus = "loading" | "ready" | "error";

export interface PanelState {
    query: string;
    results: SearchableItem[];
    status: PanelStatus;
    error?: string;
}

export interface PanelHandlers {
    onInput(text: string): void;
    onChoose(item: SearchableItem): void;
}

const MAX_LABEL = 96;

function cleanText(value: unknown): string {
    if (typeof value !== "string") return "";
    return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
}

function truncate(text: string): string {
    const chars = Array.from(text);
    return chars.length <= MAX_LABEL ? text : `${chars.slice(0, MAX_LABEL - 1).join("")}…`;
}

/** Human label for one result row, with its kind and parent server context. */
export function itemLabel(item: SearchableItem): string {
    const name = cleanText(item.name) || "Unknown";
    const subtitle = cleanText(item.subtitle);
    let label: string;
    switch (item.type) {
        case "guild":
            label = `Server · ${name}`;
            break;
        case "text":
            label = `# ${name}${subtitle ? ` — ${subtitle}` : ""}`;
            break;
        case "voice":
            label = `Voice · ${name}${subtitle ? ` — ${subtitle}` : ""}`;
            break;
        case "thread":
            label = `Thread · ${name}${subtitle ? ` — ${subtitle}` : ""}`;
            break;
        case "dm":
            label = `DM · ${name}`;
            break;
        case "group":
            label = `Group · ${name}`;
            break;
        case "user":
            label = `Friend · ${name}`;
            break;
        default:
            label = name;
    }
    return truncate(label);
}

function numericId(value: unknown): string | null {
    if (typeof value !== "string" || !value) return null;
    return /^[0-9]+$/.test(value) ? value : null;
}

/** discord:// link that opens an item in Phoenix, or null for friend rows. */
export function navigationUrl(item: SearchableItem): string | null {
    const id = numericId(item.id);
    if (!id) return null;
    if (item.type === "guild") return `discord://-/channels/${id}`;
    if (item.type === "dm" || item.type === "group") return `discord://-/channels/@me/${id}`;
    if (item.type === "user") return null;
    const guildId = numericId(item.guildId);
    if (!guildId) return null;
    return `discord://-/channels/${guildId}/${id}`;
}

/** Sections for phoenix.ui.showFloatingPanel / PanelHandle.update. */
export function buildPanelSections(state: PanelState, handlers: PanelHandlers): Phoenix.PageSection[] {
    const sections: Phoenix.PageSection[] = [
        {
            type: "field",
            title: "Search",
            description: "Ctrl+K toggles quickfind · prefixes: # channels, @ people, * servers",
            onInput(text: string) {
                handlers.onInput(text);
            },
        },
    ];

    if (state.status === "loading") {
        sections.push({ type: "text", text: "Loading cached servers, channels, and friends…" });
        return sections;
    }
    if (state.status === "error") {
        sections.push({
            type: "notice",
            title: "quickfind could not read the Discord cache",
            text: state.error || "Unknown error",
            variant: "danger",
        });
        return sections;
    }
    if (state.results.length === 0) {
        sections.push({
            type: "text",
            text: state.query.trim() ? "No matches." : "No servers, channels, or friends found.",
        });
        return sections;
    }

    sections.push({
        type: "buttons",
        title: `${state.results.length} result${state.results.length === 1 ? "" : "s"}`,
        buttons: state.results.map(item => ({
            label: itemLabel(item),
            size: "small",
            onPress() {
                handlers.onChoose(item);
            },
        })),
    });
    return sections;
}
