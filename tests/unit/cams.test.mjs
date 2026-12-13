// Pure logic of cameras and monitors (src/behavior_pack/scripts/cams.js) — run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    camKey, monKey, parseKey, encodeCam, decodeCam, encodeMon, decodeMon, nextNumber, owns, visibleCameras,
    mountOf, viewPose, YAW, MOUNT, distance2d, statesOf,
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
            assert.equal(p.rotation.y, YAW[dir]);
            assert.equal(p.rotation.x, MOUNT[mount].pitch);
            assert.ok(p.location.x > loc.x && p.location.x < loc.x + 1 && p.location.z > loc.z && p.location.z < loc.z + 1, "inside the block cell");
            assert.ok(Math.abs(p.location.y - (loc.y + MOUNT[mount].eye)) < 1e-9);
            const ahead = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] }[dir];
            assert.ok(Math.abs(p.location.x - (loc.x + 0.5) - ahead[0] * 0.45) < 1e-9 && Math.abs(p.location.z - (loc.z + 0.5) - ahead[1] * 0.45) < 1e-9);
        }
    }
});

test("distance2d ignores height", () => {
    assert.equal(distance2d({ x: 0, y: 0, z: 0 }, { x: 3, y: 100, z: 4 }), 5);
});
