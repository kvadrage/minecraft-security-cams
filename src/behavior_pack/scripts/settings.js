// V-Cams — settings.js: the operators' settings (owner decision 13) — pure data and functions, no Minecraft
// imports (unit-tested in tests/unit/settings.test.mjs). The pattern is Prank Chest's P-Book settings (one JSON
// world dynamic property, only the values that differ from the defaults, unknown keys kept), but every option is
// a "choice": an ordered list of ids, the stored value is an id. "No limit" is never a number: the accessors return
// null for it, so a comparison like `t >= limit` can't fire by accident (design critique: Infinity → null in JSON,
// 0/null in a comparison).
//
// Defaults = the v0.1 behaviour, so a world where nobody opens the settings works as before.

export const SETTINGS_PROP = "vcams:settings";
export const SETTINGS_VERSION = 1;
const MINUTE = 1200; // ticks

/**
 * @typedef {{ id: string, def: string, choices: string[], icon: string }} Option
 * Lang keys: `vcams.opt.<id>` (the option's name), `vcams.opt.<id>.<choice>` (a choice's caption).
 */

/** @type {Option[]} — the order of the book's settings page */
export const OPTIONS = [
    // 1. a far view (one holding a ticking area) closes after this long in a row (decision 10: 10 min)
    { id: "farLimit", def: "10m", choices: ["5m", "10m", "20m", "30m", "off"], icon: "textures/items/clock_item" },
    // 2. far places (ticking areas vcams_v1…v4) at once; cameras close to each other share one place
    { id: "farSlots", def: "4", choices: ["1", "2", "4"], icon: "textures/items/map_filled" },
    // 3. far cameras at all
    { id: "farCams", def: "on", choices: ["on", "off"], icon: "textures/items/ender_eye" },
    // 4. damage ends the view (decision 4)
    { id: "damageExit", def: "on", choices: ["on", "off"], icon: "textures/items/iron_sword" },
    // 5. who may watch through a monitor: everyone (decision 2) or its owner and operators
    { id: "monitor", def: "all", choices: ["all", "owner"], icon: "textures/items/redstone_dust" },
    // 6. cameras per player (all dimensions), not for operators
    { id: "perPlayer", def: "off", choices: ["off", "5", "10", "20"], icon: "textures/items/iron_ingot" },
];

const BY_ID = new Map(OPTIONS.map((o) => [o.id, o]));
export const optionById = (id) => BY_ID.get(id);

/** @returns {Record<string, string>} */
export function defaults() {
    /** @type {Record<string, string>} */
    const out = {};
    for (const o of OPTIONS) out[o.id] = o.def;
    return out;
}

/** True if `choice` is one of `opt`'s choices. */
export const isChoice = (opt, choice) => !!opt && typeof choice === "string" && opt.choices.includes(choice);

/**
 * Parse the stored JSON. Bad or unknown values fall back to the defaults and are listed in `bad` (for the log).
 * @param {unknown} raw the dynamic property value
 * @returns {{ values: Record<string, string>, extra: Record<string, any>, bad: string[], ok: boolean }}
 *   extra = keys this version doesn't know (kept when saving); ok = false if raw was unreadable
 */
export function parseStored(raw) {
    const values = defaults();
    /** @type {Record<string, any>} */
    const extra = {};
    /** @type {string[]} */
    const bad = [];
    if (raw === undefined || raw === null || raw === "") return { values, extra, bad, ok: true };
    let obj;
    try {
        obj = typeof raw === "string" ? JSON.parse(raw) : undefined;
    } catch {
        obj = undefined;
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { values, extra, bad, ok: false };
    for (const [k, v] of Object.entries(obj)) {
        if (k === "v") continue;
        const opt = BY_ID.get(k);
        if (!opt) {
            extra[k] = v;
            continue;
        }
        if (isChoice(opt, v)) values[k] = /** @type {string} */ (v);
        else bad.push(`${k}=${JSON.stringify(v)}`);
    }
    return { values, extra, bad, ok: true };
}

/**
 * The JSON to store: v1, only what differs from the defaults, unknown keys kept.
 * @param {Record<string, string>} values
 * @param {Record<string, any>} [extra]
 */
export function serializeSettings(values, extra = {}) {
    /** @type {Record<string, any>} */
    const out = { v: SETTINGS_VERSION };
    for (const [k, v] of Object.entries(extra)) if (!BY_ID.has(k) && k !== "v") out[k] = v;
    for (const o of OPTIONS) {
        const v = values[o.id];
        if (isChoice(o, v) && v !== o.def) out[o.id] = v;
    }
    return JSON.stringify(out);
}

/** Ids of the options whose value differs between two value sets. */
export function changedOptions(prev, next) {
    return OPTIONS.filter((o) => prev[o.id] !== next[o.id]).map((o) => o.id);
}

// ── What the engine reads (null = no limit) ─────────────────────────────────────
/** @param {Record<string, string>} s @returns {number | null} ticks */
export const farLimitTicks = (s) => (s.farLimit === "off" ? null : Number.parseInt(s.farLimit, 10) * MINUTE);
/** @param {Record<string, string>} s */
export const farSlots = (s) => Number(s.farSlots);
/** @param {Record<string, string>} s */
export const farCamsOn = (s) => s.farCams !== "off";
/** @param {Record<string, string>} s */
export const damageExitOn = (s) => s.damageExit !== "off";
/** @param {Record<string, string>} s */
export const monitorOwnerOnly = (s) => s.monitor === "owner";
/** @param {Record<string, string>} s @returns {number | null} */
export const perPlayerLimit = (s) => (s.perPlayer === "off" ? null : Number(s.perPlayer));

/** Plain text for the server log: "farLimit=5m farCams=off". */
export function settingsText(values) {
    return OPTIONS.map((o) => `${o.id}=${values[o.id]}`).join(" ");
}
