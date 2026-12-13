// V-Cams — cams.js: pure logic of cameras and monitors (no Minecraft imports; unit-tested in tests/unit/cams.test.mjs).
// Records: one world dynamic property per block (playbook §4): `vcams:cam|<dimension id>|x|y|z` and
// `vcams:mon|…`, value = versioned JSON. Owners are matched by player id first, then by name (spike S2: a real
// player keeps the same id across a rejoin, offline players get a new id on every join; gamertags are unique).

import { storedName } from "./names.js";

export const CAM_PREFIX = "vcams:cam|";
export const MON_PREFIX = "vcams:mon|";
export const RECORD_VERSION = 1;

const int = (v) => Math.floor(Number(v));

export const camKey = (dim, x, y, z) => `${CAM_PREFIX}${dim}|${int(x)}|${int(y)}|${int(z)}`;
export const monKey = (dim, x, y, z) => `${MON_PREFIX}${dim}|${int(x)}|${int(y)}|${int(z)}`;

/** `vcams:cam|minecraft:overworld|1|-60|3` → {kind: "cam", dim, x, y, z}; undefined for anything else. */
export function parseKey(key) {
    if (typeof key !== "string") return undefined;
    const kind = key.startsWith(CAM_PREFIX) ? "cam" : key.startsWith(MON_PREFIX) ? "mon" : undefined;
    if (!kind) return undefined;
    const parts = key.slice(CAM_PREFIX.length).split("|");
    if (parts.length !== 4) return undefined;
    const [dim, ...xyz] = parts;
    const n = xyz.map(Number);
    if (!dim || n.some((v) => !Number.isInteger(v))) return undefined;
    return { kind, dim, x: n[0], y: n[1], z: n[2] };
}

const FACES = new Set(["north", "south", "east", "west", "up", "down"]);
const CARDINALS = new Set(["north", "south", "east", "west"]);
/**
 * A camera record: {v, o (owner id), on (owner name), n (number ≥ 1), f (block_face), d (cardinal_direction),
 * nm (its own name, optional — decision 14)}. f and d are the placement states: a far camera's chunk isn't loaded,
 * so its pose must come from the record. nm is cleaned (names.js) on write and on read; v0.1 readers skip it.
 */
export function encodeCam(rec) {
    const out = { v: RECORD_VERSION, o: String(rec.o), on: String(rec.on), n: int(rec.n) };
    if (FACES.has(rec.f)) out.f = rec.f;
    if (CARDINALS.has(rec.d)) out.d = rec.d;
    const nm = storedName(rec.nm);
    if (nm) out.nm = nm;
    return JSON.stringify(out);
}
export function decodeCam(json) {
    let r;
    try { r = JSON.parse(json); } catch { return undefined; }
    if (!r || r.v !== 1 || typeof r.o !== "string" || typeof r.on !== "string" || !Number.isInteger(r.n) || r.n < 1) return undefined;
    const rec = { o: r.o, on: r.on, n: r.n };
    if (FACES.has(r.f)) rec.f = r.f;
    if (CARDINALS.has(r.d)) rec.d = r.d;
    const nm = storedName(r.nm);
    if (nm) rec.nm = nm;
    return rec;
}
/** The block states a record remembers (for viewPose / mountOf). */
export const statesOf = (rec) => ({ "minecraft:block_face": rec.f, "minecraft:cardinal_direction": rec.d });
/** A monitor record: {v, o, on}. */
export function encodeMon(rec) {
    return JSON.stringify({ v: RECORD_VERSION, o: String(rec.o), on: String(rec.on) });
}
export function decodeMon(json) {
    let r;
    try { r = JSON.parse(json); } catch { return undefined; }
    if (!r || r.v !== 1 || typeof r.o !== "string" || typeof r.on !== "string") return undefined;
    return { o: r.o, on: r.on };
}

/** The smallest positive integer that is not in `numbers`. */
export function nextNumber(numbers) {
    const used = new Set([...numbers].map(int));
    let n = 1;
    while (used.has(n)) n++;
    return n;
}

/** Does this record belong to the player {id, name}? By id, or by name when the stored id is another one. */
export const owns = (player, rec) => rec.o === String(player.id) || rec.on === player.name;

/**
 * Cameras a viewer may pick, sorted: the viewer's own first (by number), then other owners by name and number.
 * scope: "own" (tablet), {owner: {id, name}} (monitor: its owner's cameras), "all" (operators).
 * cams: [{key, rec}]. Returns {list: [{key, rec, own}], otherDimension: count of hidden cameras elsewhere}.
 */
export function visibleCameras(viewer, cams, scope) {
    const mine = (rec) => owns(viewer, rec);
    const allowed = (rec) => scope === "all" ? true : scope === "own" ? mine(rec) : owns(scope.owner, rec);
    let otherDimension = 0;
    const list = [];
    for (const c of cams) {
        if (!allowed(c.rec)) continue;
        const k = parseKey(c.key);
        if (!k) continue;
        if (k.dim !== viewer.dim) { otherDimension++; continue; }
        list.push({ key: c.key, rec: c.rec, own: mine(c.rec) });
    }
    // one person's cameras (own, a monitor owner's) by number; owner names only group OTHER people's cameras in "all"
    // (a renamed owner's own cameras would otherwise sort by the stale stored name first)
    list.sort((a, b) => (a.own === b.own ? 0 : a.own ? -1 : 1) || (a.own || scope !== "all" ? 0 : a.rec.on.localeCompare(b.rec.on)) ||
        a.rec.n - b.rec.n || a.key.localeCompare(b.key));
    return { list, otherDimension };
}

// ── the view from a camera block ──────────────────────────────────────────────
const DIRS = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
/** setCamera yaw (verified on retail, spike S3): 180 north, 0 south, -90 east, 90 west. */
export const YAW = { north: 180, south: 0, east: -90, west: 90 };
/** Pitch (> 0 looks down), eye height in the block, by mount. */
export const MOUNT = { wall: { pitch: 20, eye: 0.66 }, floor: { pitch: 8, eye: 0.6 }, ceiling: { pitch: 35, eye: 0.53 } };
const AHEAD = 0.4; // the eye: just in front of the lens (0.375), 0.1 from the next cell — never at a wall's face

/** Mount and looking direction from the block states (blocks/v_cam.json): wall → block_face, floor/ceiling → cardinal. */
export function mountOf(states) {
    const face = states?.["minecraft:block_face"];
    if (face === "up" || face === "down") {
        const dir = states?.["minecraft:cardinal_direction"];
        return { mount: face === "up" ? "floor" : "ceiling", dir: DIRS[dir] ? dir : "north" };
    }
    return { mount: "wall", dir: DIRS[face] ? face : "north" };
}

/** Where the viewer's camera goes for a camera block at `loc` (block corner) with `states`. */
export function viewPose(loc, states) {
    const { mount, dir } = mountOf(states);
    const [dx, dz] = DIRS[dir];
    const m = MOUNT[mount];
    return {
        location: { x: loc.x + 0.5 + dx * AHEAD, y: loc.y + m.eye, z: loc.z + 0.5 + dz * AHEAD },
        rotation: { x: m.pitch, y: YAW[dir] },
    };
}

/** The cell the camera looks into (a solid block there would fill the view). */
export function frontCell(loc, states) {
    const [dx, dz] = DIRS[mountOf(states).dir];
    return { x: loc.x + dx, y: loc.y, z: loc.z + dz };
}

/** Blocks a tap with the tablet must leave alone (they do something): containers and the usual interactive blocks. */
const INTERACTIVE = /door|trapdoor|fence_gate|button|lever|bed$|crafting_table|crafter|anvil|furnace|smoker|brewing_stand|barrel|lectern|loom|stonecutter|grindstone|smithing_table|cartography_table|enchanting_table|beacon|repeater|comparator|noteblock|note_block|jukebox|bell|cake|campfire|composter|respawn_anchor|lodestone|daylight_detector|chiseled_bookshelf|decorated_pot|flower_pot|cauldron|end_portal_frame|dragon_egg|command_block|structure_block|jigsaw|sign|vault|trial_spawner|copper_bulb|chest|shulker_box|hopper|dispenser|dropper/;
export const isInteractiveBlock = (typeId, hasInventory) => hasInventory || INTERACTIVE.test(String(typeId).replace(/^minecraft:/, ""));

/**
 * «Faces a block»: blocks a camera sees through or past (glass, panes, bars, grates, fences, carpets, small things a ray
 * may still hit) don't warn; full cubes whose names look like those (double slabs, the sea lantern) do.
 */
const SEE_THROUGH = /glass|_pane$|_bars$|grate$|fence|(^|_)chain$|lantern$|candle|^scaffolding$|carpet$|^snow_layer$|_slab$|rail$|pressure_plate$|button$|^lever$|sign$|banner$|torch$|skull$|head$|flower_pot$|^end_rod$|lightning_rod$/;
const FULL_LOOKALIKE = /double|^sea_lantern$/; // every «double» id is a full double slab (incl. double_cut_copper_slab)
export const isSeeThrough = (typeId) => {
    const n = String(typeId).replace(/^.*:/, "");
    return !FULL_LOOKALIKE.test(n) && SEE_THROUGH.test(n);
};

/** Horizontal distance in blocks (chunk-load decisions). */
export const distance2d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
