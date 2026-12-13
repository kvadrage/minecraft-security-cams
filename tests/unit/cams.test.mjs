// Pure logic of cameras and monitors (src/behavior_pack/scripts/cams.js) — run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    camKey, monKey, parseKey, encodeCam, decodeCam, encodeMon, decodeMon, nextNumber, owns, visibleCameras,
    mountOf, viewPose, YAW, MOUNT, distance2d, statesOf, frontCell, isInteractiveBlock, isSeeThrough,
} from "../../src/behavior_pack/scripts/cams.js";

const OW = "minecraft:overworld", NE = "minecraft:nether";

test("keys: build, floor fractional coordinates, parse back; junk is rejected", () => {
    assert.equal(camKey(OW, 1, -60, 3), "vcams:cam|minecraft:overworld|1|-60|3");
    assert.equal(camKey(OW, 1.7, -59.2, -3.5), "vcams:cam|minecraft:overworld|1|-60|-4");
    assert.deepEqual(parseKey(camKey(NE, -5, 70, 12)), { kind: "cam", dim: NE, x: -5, y: 70, z: 12 });
    assert.deepEqual(parseKey(monKey(OW, 0, 0, 0)), { kind: "mon", dim: OW, x: 0, y: 0, z: 0 });
    for (const bad of [undefined, 42, "", "vcams:cam|", "vcams:cam|x|1|2", "vcams:cam|ow|1|2|z", "other:cam|ow|1|2|3", "vcams:cam|ow|1|2|3|4"]) {
        assert.equal(parseKey(bad), undefined, String(bad));
    }
});

test("records: round trip with a version; anything malformed decodes to undefined", () => {
    const c = { o: "-4294967295", on: "Steve", n: 3 };
    assert.deepEqual(decodeCam(encodeCam(c)), c);
    assert.equal(JSON.parse(encodeCam(c)).v, 1);
    assert.deepEqual(decodeMon(encodeMon({ o: "7", on: "Alex" })), { o: "7", on: "Alex" });
    for (const bad of ["", "{", "null", '{"v":2,"o":"1","on":"a","n":1}', '{"v":1,"o":1,"on":"a","n":1}', '{"v":1,"o":"1","on":"a","n":0}',
        '{"v":1,"o":"1","on":"a","n":1.5}', '{"v":1,"o":"1","n":1}']) {
        assert.equal(decodeCam(bad), undefined, bad);
    }
    assert.equal(decodeMon('{"v":1,"o":"1"}'), undefined);
    assert.ok(encodeCam(c).length < 120, "a record stays small");
    // the placement states ride along (a far camera's pose comes from the record); bad values are dropped
    const placed = { o: "1", on: "S", n: 2, f: "up", d: "west" };
    assert.deepEqual(decodeCam(encodeCam(placed)), placed);
    assert.deepEqual(statesOf(decodeCam(encodeCam(placed))), { "minecraft:block_face": "up", "minecraft:cardinal_direction": "west" });
    assert.deepEqual(decodeCam(encodeCam({ o: "1", on: "S", n: 2, f: "sideways", d: "up" })), { o: "1", on: "S", n: 2 });
    assert.deepEqual(mountOf(statesOf({ f: "down", d: "east" })), { mount: "ceiling", dir: "east" });
    assert.ok(encodeCam(placed).length < 120);
});

test("records: a camera's own name (decision 14) is cleaned on write and on read, empty names aren't stored", () => {
    const named = { o: "1", on: "S", n: 2, f: "up", d: "west", nm: "Front door" };
    assert.deepEqual(decodeCam(encodeCam(named)), named);
    assert.equal(JSON.parse(encodeCam({ ...named, nm: "§aGate∙x" })).nm, "Gatex");
    assert.equal("nm" in JSON.parse(encodeCam({ ...named, nm: "   " })), false);
    assert.equal("nm" in decodeCam(encodeCam({ o: "1", on: "S", n: 2 })), false);
    // a record written by something else: the name is cleaned and capped on read
    assert.equal(decodeCam(JSON.stringify({ v: 1, o: "1", on: "S", n: 3, nm: `§l${"Ж".repeat(40)}` })).nm, "Ж".repeat(20));
    assert.equal("nm" in decodeCam(JSON.stringify({ v: 1, o: "1", on: "S", n: 3, nm: 7 })), false);
    // a v0.1 reader (no nm in its codec) would still accept this record: v stays 1, the known fields are unchanged
    const r = JSON.parse(encodeCam({ ...named, nm: "Ж".repeat(20) }));
    assert.equal(r.v, 1);
    assert.ok(encodeCam({ ...named, nm: "Ж".repeat(20) }).length < 220, "a record stays small");
});

test("nextNumber: the smallest free positive integer", () => {
    assert.equal(nextNumber([]), 1);
    assert.equal(nextNumber([1, 2, 3]), 4);
    assert.equal(nextNumber([2, 3]), 1);
    assert.equal(nextNumber(new Set([1, 3])), 2);
});

test("owns: by id, or by name (a real player keeps the id; offline players get a new one per join)", () => {
    const rec = { o: "111", on: "Steve", n: 1 };
    assert.ok(owns({ id: "111", name: "Steve" }, rec));
    assert.ok(owns({ id: "999", name: "Steve" }, rec), "same name, new id (offline rejoin)");
    assert.ok(owns({ id: 111, name: "Renamed" }, rec), "same id, new gamertag");
    assert.ok(!owns({ id: "222", name: "Alex" }, rec));
});

test("visibleCameras: own / a monitor owner's / all, other dimensions counted, sorted own-first then owner and number", () => {
    const steve = { id: "1", name: "Steve", dim: OW }, alex = { id: "2", name: "Alex", dim: OW };
    const cams = [
        { key: camKey(OW, 0, 0, 0), rec: { o: "2", on: "Alex", n: 2 } },
        { key: camKey(OW, 1, 0, 0), rec: { o: "1", on: "Steve", n: 2 } },
        { key: camKey(OW, 2, 0, 0), rec: { o: "1", on: "Steve", n: 1 } },
        { key: camKey(NE, 3, 0, 0), rec: { o: "1", on: "Steve", n: 3 } },
        { key: camKey(OW, 4, 0, 0), rec: { o: "3", on: "Bob", n: 1 } },
        { key: "junk", rec: { o: "1", on: "Steve", n: 9 } },
    ];
    const own = visibleCameras(steve, cams, "own");
    assert.deepEqual(own.list.map((c) => c.rec.n), [1, 2]);
    assert.equal(own.otherDimension, 1);
    assert.ok(own.list.every((c) => c.own));
    const viaMonitor = visibleCameras(alex, cams, { owner: { id: "1", name: "Steve" } });
    assert.deepEqual(viaMonitor.list.map((c) => [c.rec.on, c.rec.n, c.own]), [["Steve", 1, false], ["Steve", 2, false]]);
    const all = visibleCameras(steve, cams, "all");
    assert.deepEqual(all.list.map((c) => `${c.rec.on}${c.rec.n}`), ["Steve1", "Steve2", "Alex2", "Bob1"]);
    assert.equal(visibleCameras({ id: "9", name: "Nobody", dim: OW }, cams, "own").list.length, 0);
});

test("mountOf: wall uses the clicked face, floor/ceiling the direction toward the player", () => {
    assert.deepEqual(mountOf({ "minecraft:block_face": "east", "minecraft:cardinal_direction": "north" }), { mount: "wall", dir: "east" });
    assert.deepEqual(mountOf({ "minecraft:block_face": "up", "minecraft:cardinal_direction": "west" }), { mount: "floor", dir: "west" });
    assert.deepEqual(mountOf({ "minecraft:block_face": "down", "minecraft:cardinal_direction": "south" }), { mount: "ceiling", dir: "south" });
    assert.deepEqual(mountOf({}), { mount: "wall", dir: "north" }, "missing states fall back to a north wall camera");
});

test("viewPose: all 12 placements — the eye is just in front of the lens, rotation matches the verified yaw", () => {
    const loc = { x: 10, y: -60, z: -4 };
    for (const face of ["north", "south", "east", "west", "up", "down"]) {
        for (const card of ["north", "south", "east", "west"]) {
            const st = { "minecraft:block_face": face, "minecraft:cardinal_direction": card };
            const { mount, dir } = mountOf(st);
            const p = viewPose(loc, st);
            // the verified numbers (spike S3, retail walks), not the module's own tables
            assert.equal(p.rotation.y, { north: 180, south: 0, east: -90, west: 90 }[dir]);
            assert.equal(p.rotation.x, { wall: 20, floor: 8, ceiling: 35 }[mount]);
            assert.ok(p.rotation.x > 0, "pitch > 0 looks down");
            assert.ok(Math.abs(p.location.y - (loc.y + { wall: 0.66, floor: 0.6, ceiling: 0.53 }[mount])) < 1e-9);
            assert.equal(p.rotation.y, YAW[dir]);
            assert.equal(p.rotation.x, MOUNT[mount].pitch);
            assert.ok(p.location.x > loc.x && p.location.x < loc.x + 1 && p.location.z > loc.z && p.location.z < loc.z + 1, "inside the block cell");
            assert.ok(Math.abs(p.location.y - (loc.y + MOUNT[mount].eye)) < 1e-9);
            const ahead = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] }[dir];
            assert.ok(Math.abs(p.location.x - (loc.x + 0.5) - ahead[0] * 0.4) < 1e-9 && Math.abs(p.location.z - (loc.z + 0.5) - ahead[1] * 0.4) < 1e-9);
        }
    }
});

test("visibleCameras: one person's cameras by number even after a gamertag change; owner names group only others in 'all'", () => {
    const steve = { id: "1", name: "SteveNew", dim: OW };
    const cams = [
        // renamed: the newer name sorts first alphabetically but holds the middle number (a name sort would say 2, 1, 3)
        { key: camKey(OW, 0, 0, 0), rec: { o: "1", on: "SteveOld", n: 1 } },
        { key: camKey(OW, 1, 0, 0), rec: { o: "1", on: "SteveNew", n: 2 } },
        { key: camKey(OW, 2, 0, 0), rec: { o: "1", on: "SteveOld", n: 3 } },
        { key: camKey(OW, 3, 0, 0), rec: { o: "9", on: "Bob", n: 1 } },
        { key: camKey(OW, 4, 0, 0), rec: { o: "8", on: "Alex", n: 1 } },
    ];
    assert.deepEqual(visibleCameras(steve, cams, "own").list.map((c) => c.rec.n), [1, 2, 3]);
    assert.deepEqual(visibleCameras({ id: "5", name: "X", dim: OW }, cams, { owner: { id: "1", name: "SteveNew" } }).list.map((c) => c.rec.n), [1, 2, 3]);
    assert.deepEqual(visibleCameras(steve, cams, "all").list.map((c) => `${c.own ? "me" : c.rec.on}${c.rec.n}`), ["me1", "me2", "me3", "Alex1", "Bob1"]);
});

test("frontCell: the cell a camera looks into, for walls (clicked face) and floors/ceilings (toward the player)", () => {
    const loc = { x: 5, y: 64, z: -3 };
    assert.deepEqual(frontCell(loc, { "minecraft:block_face": "north" }), { x: 5, y: 64, z: -4 });
    assert.deepEqual(frontCell(loc, { "minecraft:block_face": "east" }), { x: 6, y: 64, z: -3 });
    assert.deepEqual(frontCell(loc, { "minecraft:block_face": "up", "minecraft:cardinal_direction": "south" }), { x: 5, y: 64, z: -2 });
    assert.deepEqual(frontCell(loc, { "minecraft:block_face": "down", "minecraft:cardinal_direction": "west" }), { x: 4, y: 64, z: -3 });
});

test("isInteractiveBlock: the tablet leaves doors, containers and switches alone; plain blocks and ours open the list", () => {
    for (const t of ["minecraft:oak_door", "minecraft:iron_trapdoor", "minecraft:stone_button", "minecraft:lever", "minecraft:chest",
        "minecraft:barrel", "minecraft:crafting_table", "minecraft:furnace", "minecraft:red_bed", "minecraft:oak_fence_gate", "minecraft:anvil",
        "minecraft:lectern", "minecraft:repeater", "minecraft:oak_sign", "minecraft:white_shulker_box", "minecraft:hopper"]) {
        assert.ok(isInteractiveBlock(t, false), t);
    }
    for (const t of ["minecraft:stone", "minecraft:grass_block", "minecraft:oak_planks", "minecraft:glass", "vcams:v_cam", "minecraft:bedrock"]) {
        assert.ok(!isInteractiveBlock(t, false), t);
    }
    assert.ok(isInteractiveBlock("some:modded_box", true), "any block with an inventory");
});

test("distance2d ignores height", () => {
    assert.equal(distance2d({ x: 0, y: 0, z: 0 }, { x: 3, y: 100, z: 4 }), 5);
});

test("isSeeThrough: glass, panes, bars, grates, fences, carpets… don't make «faces a block»; full lookalikes do", () => {
    for (const id of ["minecraft:glass", "minecraft:white_stained_glass_pane", "minecraft:iron_bars", "minecraft:copper_bars",
        "minecraft:waxed_oxidized_copper_bars", "minecraft:copper_grate", "minecraft:oak_fence", "minecraft:oak_fence_gate",
        "minecraft:chain", "minecraft:lantern", "minecraft:white_carpet", "minecraft:stone_slab", "minecraft:oak_sign",
        "minecraft:torch", "minecraft:flower_pot", "minecraft:rail", "minecraft:lightning_rod",
        "minecraft:waxed_oxidized_lightning_rod"]) assert.equal(isSeeThrough(id), true, id);
    for (const id of ["minecraft:stone", "minecraft:smooth_stone_double_slab", "minecraft:oak_double_slab", "minecraft:sea_lantern",
        "minecraft:double_cut_copper_slab", "minecraft:waxed_oxidized_double_cut_copper_slab",
        "minecraft:decorated_pot", "minecraft:oak_leaves", "minecraft:cobblestone_wall", "minecraft:chain_command_block",
        "minecraft:dirt"]) assert.equal(isSeeThrough(id), false, id);
});

test("isInteractiveBlock: one id per rule (bells, cakes, comparators, note blocks, daylight detectors, anchors…)", () => {
    for (const id of ["bell", "cake", "candle_cake", "noteblock", "daylight_detector", "respawn_anchor", "unpowered_comparator", "jukebox",
        "campfire", "composter", "lodestone", "chiseled_bookshelf", "decorated_pot", "flower_pot", "cauldron", "end_portal_frame", "dragon_egg",
        "command_block", "structure_block", "jigsaw", "vault", "trial_spawner", "copper_bulb", "smoker", "brewing_stand", "loom", "stonecutter_block",
        "grindstone", "smithing_table", "cartography_table", "enchanting_table", "beacon", "crafter", "dispenser", "dropper", "acacia_button"]) {
        assert.ok(isInteractiveBlock(`minecraft:${id}`, false), id);
    }
});

test("isSeeThrough: one id per rule (candles, plates, snow layers, skulls, heads, banners, end rods, scaffolding…)", () => {
    for (const id of ["candle", "white_candle", "stone_pressure_plate", "snow_layer", "skeleton_skull", "player_head", "white_banner",
        "end_rod", "scaffolding", "soul_lantern", "redstone_torch", "detector_rail", "oak_button", "lever", "oak_hanging_sign"]) {
        assert.equal(isSeeThrough(`minecraft:${id}`), true, id);
    }
});
