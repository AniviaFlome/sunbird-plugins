// @description Fuzzy server, channel, and friend search with Ctrl+K
// @version 1.0.0
// @author AniviaFlome
// @permissions gateway discord
// @platform desktop
(() => {
  // plugins/QuickFind/src/catalog.ts
  var CATALOG_TABLES = [
    "guilds",
    "channels",
    "users",
    "relationships",
    "user_guild_settings",
    "read_states"
  ];
  function asObject(value) {
    return value != null && typeof value === "object" && !Array.isArray(value) ? value : null;
  }
  function asString(value) {
    return typeof value === "string" && value.length > 0 ? value : null;
  }
  function rowKey(row) {
    const obj = asObject(row);
    return obj && typeof obj.k === "string" ? obj.k : null;
  }
  function idFromKey(key) {
    if (typeof key !== "string" || !key) return null;
    const tail = key.includes(":") ? key.slice(key.lastIndexOf(":") + 1) : key;
    const digits = tail.replace(/^0+/, "");
    return digits || (tail.length > 0 ? "0" : null);
  }
  function decodeRow(row) {
    let value = row;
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
  function channelTypeToItem(channel) {
    const ch = asObject(channel);
    if (!ch) return null;
    const kind = typeof ch.type === "number" ? ch.type : Number(ch.type);
    switch (kind) {
      case 0:
      // GUILD_TEXT
      case 5:
      // GUILD_ANNOUNCEMENT
      case 15:
      // GUILD_FORUM
      case 16:
        return "text";
      case 13:
      // GUILD_STAGE_VOICE
      case 2:
        return "voice";
      case 1:
        return "dm";
      case 3:
        return "group";
      case 10:
      // GUILD_NEWS_THREAD
      case 11:
      // GUILD_PUBLIC_THREAD
      case 12:
        return "thread";
      case 4:
        return null;
      default:
        if (asString(ch.guild_id) || asString(ch.guildId)) return "text";
        return null;
    }
  }
  function isArchivedChannel(channel) {
    const ch = asObject(channel);
    if (!ch) return false;
    if (ch.archived === true || ch.isArchived === true) return true;
    const meta = asObject(ch.thread_metadata) ?? asObject(ch.threadMetadata);
    return meta?.archived === true;
  }
  function recipientIdsOf(channel) {
    const out = [];
    const raw = Array.isArray(channel.recipient_ids) ? channel.recipient_ids : Array.isArray(channel.recipients) ? channel.recipients : [];
    const seen = /* @__PURE__ */ new Set();
    for (const value of raw) {
      if (typeof value !== "string" || !value || seen.has(value)) continue;
      seen.add(value);
      out.push(value);
    }
    return out;
  }
  function buildCatalog(rows) {
    const users = /* @__PURE__ */ new Map();
    for (const row of rows.users ?? []) {
      try {
        const user = decodeRow(row);
        if (!user) continue;
        const id = asString(user.id) ?? idFromKey(rowKey(row));
        if (!id) continue;
        const name = asString(user.global_name) ?? asString(user.globalName) ?? asString(user.username) ?? asString(user.name) ?? "Unknown";
        if (!users.has(id)) users.set(id, { id, name });
      } catch {
      }
    }
    const friendIds = [];
    const friendSet = /* @__PURE__ */ new Set();
    const blockedSet = /* @__PURE__ */ new Set();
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
      }
    }
    const guildMuted = /* @__PURE__ */ new Map();
    const channelMuteOverride = /* @__PURE__ */ new Map();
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
      }
    }
    const unreadByChannel = /* @__PURE__ */ new Map();
    for (const row of rows.read_states ?? []) {
      try {
        const rs = decodeRow(row);
        if (!rs) continue;
        const channelId = asString(rs.channel_id) ?? idFromKey(rowKey(row));
        if (!channelId) continue;
        const mentions = Number(rs.mention_count ?? 0);
        const badges = Number(rs.badge_count ?? 0);
        unreadByChannel.set(channelId, Number.isFinite(mentions) && mentions > 0 || Number.isFinite(badges) && badges > 0);
      } catch {
      }
    }
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    const push = (item) => {
      if (!item.id) return;
      const key = `${item.type}:${item.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(item);
    };
    const guildNames = /* @__PURE__ */ new Map();
    const guildItems = [];
    const guildUnread = /* @__PURE__ */ new Set();
    for (const row of rows.guilds ?? []) {
      try {
        const decoded = decodeRow(row);
        if (!decoded) continue;
        const properties = asObject(decoded.properties) ?? decoded;
        const id = asString(properties.id) ?? asString(decoded.id) ?? idFromKey(rowKey(row));
        const name = asString(properties.name) ?? asString(decoded.name);
        if (!id || !name) continue;
        guildNames.set(id, name);
        const item = {
          id,
          name,
          type: "guild",
          guildId: id,
          muted: guildMuted.get(id) === true,
          unread: false
        };
        guildItems.push(item);
        push(item);
      } catch {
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
          const names = [];
          for (const recipientId of recipientIds) {
            const user = users.get(recipientId);
            if (user) names.push(user.name);
          }
          let name2;
          if (names.length > 0) {
            const shown = names.slice(0, 3).join(", ");
            name2 = names.length > 3 ? `${shown} +${names.length - 3}` : shown;
          } else {
            name2 = asString(ch.name) ?? (itemType === "group" ? "Group DM" : "Direct Message");
          }
          const otherId = itemType === "dm" && recipientIds.length === 1 ? recipientIds[0] : null;
          push({
            id,
            name: name2,
            type: itemType,
            guildId: null,
            isFriend: otherId ? friendSet.has(otherId) : true,
            isBlocked: recipientIds.some((uid) => blockedSet.has(uid)),
            unread,
            dmRecipientId: otherId ?? void 0
          });
          continue;
        }
        const guildId = asString(ch.guild_id) ?? asString(ch.guildId);
        const name = asString(ch.name) ?? (itemType === "thread" ? "Thread" : "Channel");
        const override = channelMuteOverride.get(id);
        const muted = override !== void 0 ? override : guildId ? guildMuted.get(guildId) === true : false;
        if (unread && guildId) guildUnread.add(guildId);
        push({
          id,
          name,
          type: itemType,
          guildId,
          muted,
          unread,
          isArchived: itemType === "thread" ? isArchivedChannel(ch) : false,
          subtitle: guildId ? guildNames.get(guildId) : void 0
        });
      } catch {
      }
    }
    for (const item of guildItems) {
      item.unread = guildUnread.has(item.id);
    }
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
          isBlocked: blockedSet.has(uid)
        });
      } catch {
      }
    }
    return out;
  }
  async function readTable(store, table, pageSize) {
    const rows = [];
    for (let offset = 0; ; offset += pageSize) {
      const page = await store.sql(
        `SELECT k, CAST(v AS TEXT) AS v FROM ${table} ORDER BY k LIMIT ${pageSize} OFFSET ${offset}`
      );
      if (!Array.isArray(page) || page.length === 0) break;
      rows.push(...page);
      if (page.length < pageSize) break;
    }
    return rows;
  }
  async function fetchCatalogRows(store, pageSize = 4e3, onError) {
    const size = Number.isFinite(pageSize) ? Math.min(1e4, Math.max(1, Math.floor(pageSize))) : 4e3;
    const out = {
      guilds: [],
      channels: [],
      users: [],
      relationships: [],
      user_guild_settings: [],
      read_states: []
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

  // plugins/QuickFind/src/filters.ts
  function isUserType(t) {
    return t === "dm" || t === "group" || t === "user";
  }
  function shouldShow(item, f) {
    if (f.serversOnly && item.type !== "guild") return false;
    switch (item.type) {
      case "guild":
        if (!f.showServers) return false;
        break;
      case "text":
        if (!f.showTextChannels) return false;
        break;
      case "voice":
        if (!f.showVoiceChannels) return false;
        break;
      case "thread":
        if (!f.showThreads) return false;
        if (f.hideArchivedThreads && item.isArchived) return false;
        break;
      case "dm":
        if (!f.showDMs) return false;
        break;
      case "group":
        if (!f.showGroupDMs) return false;
        break;
      case "user":
        if (!f.showUsers) return false;
        break;
      default:
        break;
    }
    if (f.friendsOnly && isUserType(item.type) && !item.isFriend) return false;
    if (f.hideBlocked && item.isBlocked) return false;
    if (f.hideMuted && item.muted) return false;
    return true;
  }
  function applyFilters(items, f) {
    return items.filter((it) => shouldShow(it, f));
  }
  function dedupeUserRows(items) {
    const dmUserIds = /* @__PURE__ */ new Set();
    for (const it of items) {
      if (it.type === "dm" && typeof it.dmRecipientId === "string") {
        dmUserIds.add(it.dmRecipientId);
      }
    }
    const seenIds = /* @__PURE__ */ new Set();
    const out = [];
    for (const it of items) {
      if (it.type === "user" && dmUserIds.has(it.id)) continue;
      const key = `${it.type}:${it.id}`;
      if (seenIds.has(key)) continue;
      seenIds.add(key);
      out.push(it);
    }
    return out;
  }

  // plugins/QuickFind/src/panel.ts
  var MAX_LABEL = 96;
  function cleanText(value) {
    if (typeof value !== "string") return "";
    return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  }
  function truncate(text) {
    const chars = Array.from(text);
    return chars.length <= MAX_LABEL ? text : `${chars.slice(0, MAX_LABEL - 1).join("")}\u2026`;
  }
  function itemLabel(item) {
    const name = cleanText(item.name) || "Unknown";
    const subtitle = cleanText(item.subtitle);
    let label;
    switch (item.type) {
      case "guild":
        label = `Server \xB7 ${name}`;
        break;
      case "text":
        label = `# ${name}${subtitle ? ` \u2014 ${subtitle}` : ""}`;
        break;
      case "voice":
        label = `Voice \xB7 ${name}${subtitle ? ` \u2014 ${subtitle}` : ""}`;
        break;
      case "thread":
        label = `Thread \xB7 ${name}${subtitle ? ` \u2014 ${subtitle}` : ""}`;
        break;
      case "dm":
        label = `DM \xB7 ${name}`;
        break;
      case "group":
        label = `Group \xB7 ${name}`;
        break;
      case "user":
        label = `Friend \xB7 ${name}`;
        break;
      default:
        label = name;
    }
    return truncate(label);
  }
  function numericId(value) {
    if (typeof value !== "string" || !value) return null;
    return /^[0-9]+$/.test(value) ? value : null;
  }
  function navigationUrl(item) {
    const id = numericId(item.id);
    if (!id) return null;
    if (item.type === "guild") return `discord://-/channels/${id}`;
    if (item.type === "dm" || item.type === "group") return `discord://-/channels/@me/${id}`;
    if (item.type === "user") return null;
    const guildId = numericId(item.guildId);
    if (!guildId) return null;
    return `discord://-/channels/${guildId}/${id}`;
  }
  function buildPanelSections(state, handlers) {
    const sections = [
      {
        type: "field",
        title: "Search",
        description: "Ctrl+K toggles QuickFind \xB7 prefixes: # channels, @ people, * servers",
        onInput(text) {
          handlers.onInput(text);
        }
      }
    ];
    if (state.status === "loading") {
      sections.push({ type: "text", text: "Loading cached servers, channels, and friends\u2026" });
      return sections;
    }
    if (state.status === "error") {
      sections.push({
        type: "notice",
        title: "QuickFind could not read the Discord cache",
        text: state.error || "Unknown error",
        variant: "danger"
      });
      return sections;
    }
    if (state.results.length === 0) {
      sections.push({
        type: "text",
        text: state.query.trim() ? "No matches." : "No servers, channels, or friends found."
      });
      return sections;
    }
    sections.push({
      type: "buttons",
      title: `${state.results.length} result${state.results.length === 1 ? "" : "s"}`,
      buttons: state.results.map((item) => ({
        label: itemLabel(item),
        size: "small",
        onPress() {
          handlers.onChoose(item);
        }
      }))
    });
    return sections;
  }

  // plugins/QuickFind/src/recents.ts
  var MAX_ENTRIES = 60;
  function isSafeKey(k) {
    return typeof k === "string" && k.length > 0 && k !== "__proto__" && k !== "constructor" && k !== "prototype";
  }
  function emptyMap() {
    return /* @__PURE__ */ Object.create(null);
  }
  var persistence = null;
  var mem = emptyMap();
  var loaded = false;
  function trimToMostRecent(map) {
    const keys = Object.keys(map).filter(isSafeKey).sort((a, b) => (map[b]?.lastAt ?? 0) - (map[a]?.lastAt ?? 0));
    if (keys.length <= MAX_ENTRIES) return map;
    const next = emptyMap();
    for (const k of keys.slice(0, MAX_ENTRIES)) next[k] = map[k];
    return next;
  }
  function setRecentPersistence(next) {
    persistence = next;
    mem = emptyMap();
    loaded = false;
  }
  function loadRecents() {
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
  function save() {
    mem = trimToMostRecent(mem);
    if (!persistence) return;
    try {
      persistence.save(mem);
    } catch {
    }
  }
  function sanitizeRecentMap(raw) {
    const out = emptyMap();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    let kept = 0;
    for (const [k, v] of Object.entries(raw)) {
      if (!isSafeKey(k)) continue;
      if (!v || typeof v !== "object" || Array.isArray(v)) continue;
      const e = v;
      if (typeof e.count !== "number" || !Number.isFinite(e.count) || e.count < 0) continue;
      if (typeof e.lastAt !== "number" || !Number.isFinite(e.lastAt) || e.lastAt < 0) continue;
      out[k] = { count: Math.floor(e.count), lastAt: e.lastAt };
      if (++kept >= MAX_ENTRIES * 2) break;
    }
    return trimToMostRecent(out);
  }
  function recordOpen(id, at = Date.now()) {
    if (!isSafeKey(id)) return;
    const ts = Number.isFinite(at) && at >= 0 ? at : Date.now();
    loadRecents();
    const e = Object.prototype.hasOwnProperty.call(mem, id) ? mem[id] : { count: 0, lastAt: 0 };
    e.count += 1;
    if (!Number.isFinite(e.count) || e.count > 1e6) e.count = 1e6;
    e.lastAt = ts;
    mem[id] = e;
    save();
  }
  function attachRecents(items) {
    const map = loadRecents();
    for (const it of items) {
      const e = isSafeKey(it.id) && Object.prototype.hasOwnProperty.call(map, it.id) ? map[it.id] : void 0;
      if (e && typeof e.count === "number" && typeof e.lastAt === "number" && Number.isFinite(e.count) && Number.isFinite(e.lastAt) && e.count >= 0 && e.lastAt >= 0) {
        it.lastOpenedAt = e.lastAt;
        it.useCount = e.count;
      } else {
        delete it.lastOpenedAt;
        delete it.useCount;
      }
    }
    return items;
  }
  function clearRecents() {
    mem = emptyMap();
    loaded = true;
    try {
      persistence?.clear();
    } catch {
    }
  }

  // plugins/QuickFind/src/search.ts
  var DEFAULT_SEARCH_OPTIONS = {
    mode: "fuzzy",
    fuzzyEnabled: true,
    sensitivity: 0.4,
    caseSensitive: false,
    normalize: true,
    maxResults: 30,
    sortBy: "relevance",
    currentGuildId: null,
    currentGuildBoost: 25,
    recentBoost: 30,
    kindOrder: null,
    kindBoost: 0
  };
  function normalizeString(input, caseSensitive = false) {
    const rawInput = typeof input === "string" ? input : String(input ?? "");
    let s = rawInput.normalize("NFKC");
    s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (!caseSensitive) s = s.toLowerCase();
    s = s.replace(/^[^\p{L}\p{N}]+/u, "");
    s = s.replace(/\s+/g, " ").trim();
    return s;
  }
  var normalizedMemo = /* @__PURE__ */ new Map();
  var NORMALIZED_MEMO_MAX = 3e4;
  function buildIndex(items, caseSensitive = false, doNormalize = true) {
    for (const it of items) {
      const base = typeof it.name === "string" ? it.name : String(it.name ?? "");
      if (!doNormalize) {
        it.normalized = caseSensitive ? base : base.toLowerCase();
        continue;
      }
      const key = `${caseSensitive ? 1 : 0}\0${base}`;
      let n = normalizedMemo.get(key);
      if (n === void 0) {
        n = normalizeString(base, caseSensitive);
        if (normalizedMemo.size >= NORMALIZED_MEMO_MAX) normalizedMemo.clear();
        normalizedMemo.set(key, n);
      }
      it.normalized = n;
    }
    return items;
  }
  function parseQueryPrefix(raw) {
    const q = raw.trim();
    if (q.startsWith("#")) return { scope: "channels", clean: q.slice(1).trim() };
    if (q.startsWith("@")) return { scope: "users", clean: q.slice(1).trim() };
    if (q.startsWith("*")) return { scope: "servers", clean: q.slice(1).trim() };
    const m = q.match(/^([cugs])\s*:\s*(.*)$/i);
    if (m) {
      const kind = m[1].toLowerCase();
      const rest = m[2];
      if (kind === "c") return { scope: "channels", clean: rest };
      if (kind === "u") return { scope: "users", clean: rest };
      if (kind === "s" || kind === "g") return { scope: "servers", clean: rest };
    }
    return { scope: "all", clean: q };
  }
  function scopeMatches(scope, type) {
    if (scope === "all") return true;
    if (scope === "servers") return type === "guild";
    if (scope === "channels") return type === "text" || type === "voice" || type === "thread";
    if (scope === "users") return type === "dm" || type === "group" || type === "user";
    return true;
  }
  function isWordBoundary(ch) {
    return ch === " " || ch === "-" || ch === "_" || ch === "/" || ch === "#" || ch === ":" || ch === ".";
  }
  function fuzzyScore(query, target, sensitivity) {
    if (!query) return 0;
    if (!target) return -1;
    const sens = Number.isFinite(sensitivity) ? Math.min(1, Math.max(0, sensitivity)) : DEFAULT_SEARCH_OPTIONS.sensitivity;
    if (query.length > target.length) return -1;
    let qi = 0;
    let ti = 0;
    let score = 0;
    let consecutive = 0;
    let skipped = 0;
    let firstMatchIdx = -1;
    while (qi < query.length && ti < target.length) {
      if (query[qi] === target[ti]) {
        if (firstMatchIdx === -1) firstMatchIdx = ti;
        let bonus = 10;
        if (ti === 0) bonus += 6;
        else if (isWordBoundary(target[ti - 1])) bonus += 8;
        if (consecutive > 0) bonus += Math.min(12, consecutive * 4);
        score += bonus;
        consecutive++;
        qi++;
      } else {
        skipped++;
        consecutive = 0;
        const maxSkips = Math.floor((1 - sens) * target.length) + query.length * 2;
        if (skipped > maxSkips + 20) return -1;
      }
      ti++;
    }
    if (qi < query.length) return -1;
    score -= firstMatchIdx * 2;
    score -= skipped * 3;
    score -= target.length * 0.15;
    const minScore = query.length * 10 * sens;
    if (score < minScore) return -1;
    return score;
  }
  function substringScore(query, target) {
    if (!query) return 0;
    const idx = target.indexOf(query);
    if (idx === -1) return -1;
    return Math.max(0, 1e3 - idx * 10 - target.length * 0.2 + (idx === 0 ? 100 : 0));
  }
  function prefixScore(query, target) {
    if (!query) return 0;
    if (!target.startsWith(query)) return -1;
    return Math.max(0, 1e3 - target.length * 0.2);
  }
  function scoreItem(normalizedQuery, item, opts, now = Date.now()) {
    const target = item.normalized ?? item.name ?? "";
    let base;
    if (!normalizedQuery) {
      base = 0;
    } else if (opts.fuzzyEnabled && opts.mode === "fuzzy") {
      base = fuzzyScore(normalizedQuery, target, opts.sensitivity);
    } else if (opts.mode === "prefix") {
      base = prefixScore(normalizedQuery, target);
    } else {
      base = substringScore(normalizedQuery, target);
    }
    if (base < 0) return -1;
    let score = base;
    if (opts.currentGuildId && item.guildId && item.guildId === opts.currentGuildId) {
      score += opts.currentGuildBoost;
    }
    if (opts.recentBoost > 0 && (item.lastOpenedAt || item.useCount)) {
      const freq = Math.min(item.useCount ?? 0, 20);
      score += Math.min(opts.recentBoost, freq * 2);
      if (item.lastOpenedAt && now - item.lastOpenedAt < 24 * 3600 * 1e3) {
        score += opts.recentBoost * 0.5;
      }
    }
    if (item.unread) score += 5;
    return score;
  }
  function kindOf(t) {
    switch (t) {
      case "text":
      case "voice":
      case "thread":
        return "channel";
      case "dm":
      case "group":
        return "dm";
      case "user":
        return "user";
      case "guild":
        return "guild";
    }
  }
  var KIND_ORDER = ["channel", "dm", "user", "guild"];
  var KIND_ORDER_PRESETS = {
    "servers-first": ["guild", "channel", "dm", "user"],
    "channels-first": ["channel", "guild", "dm", "user"],
    "channels-people": ["channel", "dm", "user", "guild"],
    "people-first": ["dm", "user", "channel", "guild"]
  };
  function kindRankOf(order, type) {
    const r = order.indexOf(kindOf(type));
    return r === -1 ? order.length : r;
  }
  function kindBoostFor(type, order, step) {
    if (!order || !(step > 0)) return 0;
    const r = order.indexOf(kindOf(type));
    if (r === -1) return 0;
    return (order.length - 1 - r) * step;
  }
  function rankAndFilter(items, rawQuery, opts) {
    const { scope, clean } = parseQueryPrefix(rawQuery);
    const q = opts.normalize ? normalizeString(clean, opts.caseSensitive) : opts.caseSensitive ? clean : clean.toLowerCase();
    const kindOrder = opts.kindOrder ?? null;
    const rawMax = Number(opts.maxResults);
    const maxResults = Number.isFinite(rawMax) ? Math.min(200, Math.max(1, Math.floor(rawMax))) : DEFAULT_SEARCH_OPTIONS.maxResults;
    const kindStep = q ? opts.kindBoost ?? 0 : 0;
    const now = Date.now();
    const scored = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!scopeMatches(scope, it.type)) continue;
      const s = scoreItem(q, it, opts, now);
      if (s < 0) continue;
      scored.push({ item: it, score: s + kindBoostFor(it.type, kindOrder, kindStep) });
    }
    if (opts.sortBy === "alphabetical") {
      if (q && kindOrder && kindStep > 0) {
        scored.sort((a, b) => kindRankOf(kindOrder, a.item.type) - kindRankOf(kindOrder, b.item.type) || String(a.item.name ?? "").localeCompare(String(b.item.name ?? "")));
      } else {
        scored.sort((a, b) => String(a.item.name ?? "").localeCompare(String(b.item.name ?? "")));
      }
    } else if (opts.sortBy === "recent") {
      if (q && kindOrder && kindStep > 0) {
        scored.sort((a, b) => kindRankOf(kindOrder, a.item.type) - kindRankOf(kindOrder, b.item.type) || (b.item.lastOpenedAt ?? 0) - (a.item.lastOpenedAt ?? 0) || b.score - a.score);
      } else {
        scored.sort((a, b) => (b.item.lastOpenedAt ?? 0) - (a.item.lastOpenedAt ?? 0) || b.score - a.score);
      }
    } else if (!q) {
      const tiers = /* @__PURE__ */ new Map();
      for (const s of scored) {
        const bucket = tiers.get(s.score);
        if (bucket) bucket.push(s.item);
        else tiers.set(s.score, [s.item]);
      }
      const ranked = [];
      for (const score of [...tiers.keys()].sort((a, b) => b - a)) {
        const bucket = tiers.get(score);
        const byKind = /* @__PURE__ */ new Map();
        for (const it of bucket) {
          const k = kindOf(it.type);
          const arr = byKind.get(k);
          if (arr) arr.push(it);
          else byKind.set(k, [it]);
        }
        for (const arr of byKind.values()) {
          if (arr.length > maxResults) arr.length = maxResults;
        }
        const kinds = (kindOrder ?? KIND_ORDER).filter((k) => byKind.has(k));
        let i = 0;
        let emitted = true;
        while (emitted) {
          emitted = false;
          for (const k of kinds) {
            const arr = byKind.get(k);
            if (i < arr.length) {
              ranked.push(arr[i]);
              emitted = true;
            }
          }
          i++;
        }
      }
      if (ranked.length > maxResults) ranked.length = maxResults;
      return ranked;
    } else {
      if (kindOrder && kindStep > 0) {
        scored.sort((a, b) => kindRankOf(kindOrder, a.item.type) - kindRankOf(kindOrder, b.item.type) || b.score - a.score);
      } else {
        scored.sort((a, b) => b.score - a.score || (kindOrder ? kindRankOf(kindOrder, a.item.type) - kindRankOf(kindOrder, b.item.type) : 0));
      }
    }
    if (scored.length > maxResults) scored.length = maxResults;
    return scored.map((s) => s.item);
  }

  // plugins/QuickFind/src/index.ts
  function describeError(error) {
    if (error instanceof Error && error.message) return error.message;
    try {
      return String(error);
    } catch {
      return "Unknown error";
    }
  }
  function finiteNumber(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }
  var settings = phoenix.settings.define({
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
        { value: "prefix", label: "Prefix" }
      ],
      default: "fuzzy"
    },
    sensitivity: {
      type: "number",
      title: "Fuzzy sensitivity",
      description: "0.1 to 1; higher is stricter",
      default: 0.4
    },
    caseSensitive: { type: "switch", title: "Case-sensitive search", default: false },
    normalize: {
      type: "switch",
      title: "Normalize names",
      description: "Strip accents, stylized Unicode, and leading emoji/punctuation",
      default: true
    },
    maxResults: {
      type: "number",
      title: "Maximum results",
      description: "5 to 50 results are shown in the panel",
      default: 30
    },
    sortBy: {
      type: "select",
      title: "Result ordering",
      options: [
        { value: "relevance", label: "Relevance" },
        { value: "recent", label: "Recent" },
        { value: "alphabetical", label: "Alphabetical" }
      ],
      default: "relevance"
    },
    kindOrder: {
      type: "select",
      title: "Prioritize result types",
      options: [
        { value: "off", label: "Off (pure relevance)" },
        { value: "servers-first", label: "Servers \u2192 Channels \u2192 People" },
        { value: "channels-first", label: "Channels \u2192 Servers \u2192 People" },
        { value: "channels-people", label: "Channels \u2192 People \u2192 Servers" },
        { value: "people-first", label: "People \u2192 Channels \u2192 Servers" }
      ],
      default: "off"
    },
    kindBoost: {
      type: "number",
      title: "Type priority strength",
      description: "0 to 100",
      default: 20
    },
    currentGuildBoost: { type: "switch", title: "Boost channels in the current server", default: true },
    recentBoost: { type: "switch", title: "Boost recently and frequently opened results", default: true },
    clearRecents: {
      type: "button",
      title: "Clear QuickFind recents",
      description: "Forget recent-open boosts used by search ranking",
      onPress() {
        clearRecents();
        if (panel && catalogItems) {
          attachRecents(catalogItems);
          if (panelStatus === "ready") renderPanel();
        }
      }
    }
  });
  function getSettingsSnapshot(currentGuildId) {
    const modeValue = String(settings.searchMode);
    const mode = modeValue === "substring" || modeValue === "prefix" ? modeValue : "fuzzy";
    const sortValue = String(settings.sortBy);
    const sortBy = sortValue === "recent" || sortValue === "alphabetical" ? sortValue : "relevance";
    const kindValue = String(settings.kindOrder);
    const kindOrder = KIND_ORDER_PRESETS[kindValue] ?? null;
    const sensitivity = Math.min(1, Math.max(0, finiteNumber(settings.sensitivity, 0.4)));
    const maxResults = Math.min(50, Math.max(5, Math.floor(finiteNumber(settings.maxResults, 30))));
    const kindBoost = Math.min(100, Math.max(0, finiteNumber(settings.kindBoost, 20)));
    const caseSensitive = settings.caseSensitive === true;
    const normalize = settings.normalize !== false;
    const filters = {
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
      serversOnly: settings.serversOnly === true
    };
    const search = {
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
      kindBoost
    };
    return { filters, search, caseSensitive, normalize };
  }
  function getCurrentGuildId() {
    try {
      const here = phoenix.here?.();
      return typeof here?.guildId === "string" && here.guildId ? here.guildId : null;
    } catch {
      return null;
    }
  }
  var CATALOG_TTL_MS = 15e3;
  var catalogItems = null;
  var catalogAt = 0;
  var catalogLoad = null;
  var indexedItems = [];
  var indexedCase = false;
  var indexedNormalize = true;
  var panel = null;
  var panelStatus = "loading";
  var panelError;
  var panelQuery = "";
  var panelToken = 0;
  var fallbackBusy = false;
  setRecentPersistence({
    load: () => phoenix.storage.get("recents"),
    save: (map) => phoenix.storage.set("recents", map),
    clear: () => phoenix.storage.delete("recents")
  });
  function prepareCatalog() {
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
  function computeResults(rawQuery) {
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
  var panelHandlers = {
    onInput(text) {
      panelQuery = typeof text === "string" ? text : "";
      renderPanel();
    },
    onChoose(item) {
      void chooseItem(item);
    }
  };
  function renderPanel() {
    if (!panel) return;
    const results = panelStatus === "ready" ? computeResults(panelQuery) : [];
    const sections = buildPanelSections({
      query: panelQuery,
      results,
      status: panelStatus,
      error: panelError
    }, panelHandlers);
    const updated = panel.update({
      title: "QuickFind",
      sections,
      width: 560,
      maxHeight: 540
    });
    if (!updated) panel = null;
  }
  function closePanel() {
    const handle = panel;
    panel = null;
    panelToken++;
    if (!handle) return;
    try {
      handle.close();
    } catch (error) {
      phoenix.log.debug(`QuickFind panel close failed: ${describeError(error)}`);
    }
  }
  async function ensureCatalogLoaded() {
    if (catalogItems != null && Date.now() - catalogAt < CATALOG_TTL_MS) return;
    if (catalogLoad) return catalogLoad;
    const run = (async () => {
      const rows = await fetchCatalogRows(phoenix.stores, 4e3, (table, error) => {
        phoenix.log.warn(`QuickFind cache table ${table} unavailable: ${describeError(error)}`);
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
  async function refreshCatalog(token) {
    try {
      await ensureCatalogLoaded();
      if (!panel || token !== panelToken) return;
      prepareCatalog();
      panelStatus = "ready";
      panelError = void 0;
      renderPanel();
    } catch (error) {
      if (!panel || token !== panelToken) return;
      panelStatus = "error";
      panelError = describeError(error);
      renderPanel();
    }
  }
  function hasFloatingPanel() {
    return typeof phoenix.ui.showFloatingPanel === "function";
  }
  async function openFallbackChooser() {
    if (fallbackBusy) return;
    fallbackBusy = true;
    try {
      await ensureCatalogLoaded();
      prepareCatalog();
      const results = computeResults("").slice(0, 25);
      if (results.length === 0) {
        phoenix.ui.toast("QuickFind: no servers, channels, or friends found");
        return;
      }
      const picked = await phoenix.ui.choose({
        title: "QuickFind \u2014 type /quickfind to search",
        options: results.map(itemLabel)
      });
      if (typeof picked === "number" && picked >= 0 && results[picked]) {
        await chooseItem(results[picked]);
      }
    } catch (error) {
      phoenix.log.error(`QuickFind fallback chooser failed: ${describeError(error)}`);
      try {
        phoenix.ui.toast("QuickFind: could not read the Discord cache");
      } catch {
      }
    } finally {
      fallbackBusy = false;
    }
  }
  function toggleQuickFind() {
    if (!hasFloatingPanel()) {
      void openFallbackChooser();
      return;
    }
    if (panel) {
      closePanel();
      return;
    }
    panelQuery = "";
    panelError = void 0;
    const token = ++panelToken;
    const hasFreshCache = catalogItems != null && Date.now() - catalogAt < CATALOG_TTL_MS;
    if (hasFreshCache) {
      prepareCatalog();
      panelStatus = "ready";
    } else {
      panelStatus = "loading";
    }
    let handle;
    handle = phoenix.ui.showFloatingPanel({
      title: "QuickFind",
      width: 560,
      maxHeight: 540,
      sections: buildPanelSections({
        query: panelQuery,
        results: panelStatus === "ready" ? computeResults(panelQuery) : [],
        status: panelStatus,
        error: panelError
      }, panelHandlers),
      onClose() {
        if (panel === handle) {
          panel = null;
          panelToken++;
        }
      }
    });
    panel = handle;
    if (!hasFreshCache) void refreshCatalog(token);
  }
  async function openPrivateChannel(userId) {
    const cached = catalogItems?.find((item) => item.type === "dm" && item.dmRecipientId === userId);
    if (cached) return cached.id;
    const response = await phoenix.discord.post("/users/@me/channels", { recipient_id: userId });
    const body = await response.json();
    return typeof body?.id === "string" && body.id ? body.id : null;
  }
  async function chooseItem(item) {
    try {
      let url;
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
      phoenix.log.error(`QuickFind navigation failed: ${describeError(error)}`);
      try {
        phoenix.ui.toast("QuickFind: could not open that result");
      } catch {
      }
    }
  }
  function choiceValue(item) {
    return `${item.type}:${item.id}`;
  }
  function decodeChoice(value) {
    if (typeof value !== "string") return null;
    const sep = value.indexOf(":");
    if (sep <= 0 || sep === value.length - 1) return null;
    const type = value.slice(0, sep);
    const id = value.slice(sep + 1);
    return catalogItems?.find((item) => item.type === type && item.id === id) ?? null;
  }
  async function autocompleteQuickFind(typed) {
    try {
      await ensureCatalogLoaded();
      prepareCatalog();
      return computeResults(typeof typed === "string" ? typed : "").slice(0, 25).map((item) => ({
        name: itemLabel(item),
        value: choiceValue(item)
      }));
    } catch (error) {
      phoenix.log.warn(`QuickFind autocomplete failed: ${describeError(error)}`);
      return [];
    }
  }
  async function executeQuickFind(args, ctx) {
    const optionValue = ctx?.options?.query;
    const raw = typeof optionValue === "string" ? optionValue : typeof args === "string" ? args : "";
    const text = raw.trim();
    if (!text) {
      if (hasFloatingPanel()) {
        if (!panel) toggleQuickFind();
      } else {
        await openFallbackChooser();
      }
      return;
    }
    try {
      await ensureCatalogLoaded();
      prepareCatalog();
      const item = decodeChoice(optionValue) ?? computeResults(text)[0];
      if (!item) {
        try {
          ctx?.reply("QuickFind: no matches.");
        } catch {
        }
        return;
      }
      await chooseItem(item);
    } catch (error) {
      phoenix.log.error(`QuickFind command failed: ${describeError(error)}`);
      try {
        ctx?.reply("QuickFind: could not search the Discord cache.");
      } catch {
      }
    }
  }
  phoenix.commands.register({
    name: "quickfind",
    description: "Search servers, channels, and friends",
    options: [{
      name: "query",
      description: "Server, channel, or person",
      type: "text",
      autocomplete(typed) {
        return autocompleteQuickFind(typed);
      }
    }],
    execute(args, ctx) {
      return executeQuickFind(args, ctx);
    }
  });
  try {
    phoenix.ui.addShortcut?.({
      key: "k",
      ctrl: true,
      run: toggleQuickFind
    });
  } catch (error) {
    phoenix.log.warn(`QuickFind Ctrl+K shortcut unavailable: ${describeError(error)}`);
  }
})();
