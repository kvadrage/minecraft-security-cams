// V-Cams — book_content.js: what the V-Book's pages say (owner decisions 13–15) — pure data and functions, no
// Minecraft imports (unit-tested in tests/unit/book.test.mjs). Texts that depend on the operators' settings are
// picked here from tables «section → lang key by the option's value», so the book always describes the rules in force.
// A line is { key, args }: args are text, { ticks } (a duration) or { key } (a lang key) — text.js argRaw renders them.

import { farLimitTicks, farSlots, farCamsOn, damageExitOn, monitorOwnerOnly, perPlayerLimit } from "./settings.js";

/** @typedef {{ key: string, args?: any[] }} Line */

/**
 * Button icons: our own item textures, or vanilla paths verified in Mojang/bedrock-samples (Prank Chest's P-Book uses
 * the same ones). tests/unit/book.test.mjs checks that our own paths exist in the resource pack.
 */
export const BOOK_ICON = {
    how: "textures/items/book_writable",
    mine: "textures/items/vcams/v_cam",
    recipes: "textures/items/diamond",
    trouble: "textures/items/paper",
    settings: "textures/ui/settings_glyph_color_2x",
    status: "textures/items/clock_item",
    all: "textures/items/vcams/v_monitor",
    back: "textures/ui/arrow_left",
    next: "textures/ui/arrow_right",
    check: "textures/ui/check",
    reset: "textures/ui/refresh_light",
    rename: "textures/items/book_written",
    viewer: "textures/items/vcams/v_tablet",
};

/** «How it works»: one title per page (the page's lines come from howPages). */
export const HOW_TITLES = ["vcams.how.title.cam", "vcams.how.title.tablet", "vcams.how.title.view", "vcams.how.title.far"];

/**
 * The pages of «How it works» for the settings in force.
 * @param {Record<string, string>} s the settings (choice ids)
 * @param {boolean} admin the reader is an operator
 * @returns {Line[][]}
 */
export function howPages(s, admin) {
    const limit = perPlayerLimit(s);
    const far = farLimitTicks(s);
    return [
        [
            { key: "vcams.how.cam.place" },
            { key: "vcams.how.cam.name" },
            ...(limit == null ? [] : [{ key: admin ? "vcams.how.cam.limit_op" : "vcams.how.cam.limit", args: [String(limit)] }]),
            { key: "vcams.how.cam.blocked" },
        ],
        [
            { key: "vcams.how.tablet" },
            ...(admin ? [{ key: "vcams.how.tablet.op" }] : []),
            { key: monitorOwnerOnly(s) ? "vcams.how.monitor.owner" : "vcams.how.monitor.all" },
            { key: "vcams.how.monitor.screen" },
        ],
        [
            { key: "vcams.how.view.controls" },
            { key: damageExitOn(s) ? "vcams.how.view.damage_on" : "vcams.how.view.damage_off" },
            { key: "vcams.how.view.exit_cmd" },
        ],
        farCamsOn(s)
            ? [
                { key: "vcams.how.far.on" },
                far == null ? { key: "vcams.how.far.nolimit" } : { key: "vcams.how.far.limit", args: [{ ticks: far }] },
                { key: "vcams.how.far.slots", args: [String(farSlots(s))] },
                { key: "vcams.how.far.dim" },
            ]
            : [{ key: "vcams.how.far.off" }, { key: "vcams.how.far.dim" }],
    ];
}

/**
 * «If something is wrong»: the messages a player can meet, and what to do.
 * @param {Record<string, string>} s
 * @returns {Line[]}
 */
export function troubleLines(s) {
    return [
        { key: "vcams.trouble.stuck" },
        { key: "vcams.trouble.signal" },
        farCamsOn(s) ? { key: "vcams.trouble.full", args: [String(farSlots(s))] } : { key: "vcams.trouble.far_off" },
        { key: "vcams.trouble.blocked" },
        { key: "vcams.trouble.unregistered" },
        { key: "vcams.trouble.cheats" },
    ];
}

// ── Recipes ───────────────────────────────────────────────────────────────────────
/** Each ingredient: its letter in the grid (a lang key: I/Ж…) and the game's own name (a vanilla lang key). */
export const INGREDIENT = {
    "minecraft:iron_ingot": { letter: "vcams.recipe.l.iron", name: "item.iron_ingot.name" },
    "minecraft:glass_pane": { letter: "vcams.recipe.l.pane", name: "tile.glass_pane.name" },
    "minecraft:redstone": { letter: "vcams.recipe.l.redstone", name: "item.redstone.name" },
    "minecraft:diamond": { letter: "vcams.recipe.l.diamond", name: "item.diamond.name" },
    "minecraft:copper_ingot": { letter: "vcams.recipe.l.copper", name: "item.copper_ingot.name" },
};

/**
 * The approved recipes (owner decisions 5 and 12), as in recipes/*.json — tests/unit/book.test.mjs pins them.
 * `item` is the item's lang key (= its English name); `unlock`: the recipe book shows it once you carry any of these.
 */
export const RECIPES = [
    {
        item: "V-Cam", pattern: [" I ", "IGI", " R "],
        key: { I: "minecraft:iron_ingot", G: "minecraft:glass_pane", R: "minecraft:redstone" },
        unlock: ["minecraft:glass_pane", "minecraft:redstone"],
    },
    {
        item: "V-Monitor", pattern: ["IDI", "IGI", " R "],
        key: { I: "minecraft:iron_ingot", D: "minecraft:diamond", G: "minecraft:glass_pane", R: "minecraft:redstone" },
        unlock: ["minecraft:glass_pane", "minecraft:redstone"],
    },
    {
        item: "V-Tablet", pattern: ["CGC", "CRC", "CDC"],
        key: { C: "minecraft:copper_ingot", G: "minecraft:glass_pane", R: "minecraft:redstone", D: "minecraft:diamond" },
        unlock: ["minecraft:copper_ingot", "minecraft:redstone"],
    },
];

/** The grid: rows of cells, each an ingredient id or null (empty). */
export function recipeGrid(r) {
    return r.pattern.map((row) => [...row].map((ch) => (ch === " " ? null : r.key[ch])));
}

/** The ingredients in the order they first appear in the grid, with how many the recipe takes. */
export function recipeCounts(r) {
    /** @type {Map<string, number>} */
    const m = new Map();
    for (const row of recipeGrid(r)) for (const id of row) if (id) m.set(id, (m.get(id) ?? 0) + 1);
    return [...m].map(([id, n]) => ({ id, n }));
}

// ── The camera card ───────────────────────────────────────────────────────────────
/** The game's own dimension names (vanilla lang keys). */
export const DIM_KEY = {
    "minecraft:overworld": "dimension.dimensionName0",
    "minecraft:nether": "dimension.dimensionName1",
    "minecraft:the_end": "dimension.dimensionName2",
};

/**
 * The card's lines (the title is the camera's name).
 * @param {{ own: boolean, owner: string, n: number, x: number, y: number, z: number, dim: string,
 *   mount?: string, dir?: string }} c
 * @returns {Line[]}
 */
export function cardLines(c) {
    /** @type {Line[]} */
    const out = [];
    if (!c.own) out.push({ key: "vcams.card.owner", args: [c.owner] });
    out.push({ key: "vcams.card.number", args: [String(c.n)] });
    const dim = DIM_KEY[c.dim];
    out.push({ key: "vcams.card.pos", args: [String(c.x), String(c.y), String(c.z), dim ? { key: dim } : c.dim] });
    const mount = ["wall", "floor", "ceiling"].includes(c.mount ?? "") ? c.mount : "wall";
    const dir = ["north", "south", "east", "west"].includes(c.dir ?? "") ? c.dir : "north";
    out.push({ key: `vcams.card.mount.${mount}`, args: [{ key: `vcams.dir.${dir}` }] });
    return out;
}
