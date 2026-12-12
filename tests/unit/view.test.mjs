// The view state machine (src/behavior_pack/scripts/view.js): effect order, ticking-area pool, switching, exits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AreaPool, Viewing, joystick, EXIT_MESSAGES } from "../../src/behavior_pack/scripts/view.js";

const ops = (fx) => fx.map((e) => e.do);
const pose = (n) => ({ location: { x: n, y: 0, z: 0 }, rotation: { x: 0, y: 0 } });
/** A probe over a table: key → {exists, near, loaded}. */
const probeOf = (table) => (key) => (table[key] ? { pose: pose(key.length), ...table[key] } : undefined);

test("AreaPool: fixed names, refcount per camera, exhaustion, release returns the name at zero", () => {
    const p = new AreaPool(2);
    assert.deepEqual(p.names(), ["vcams_v1", "vcams_v2"]);
    assert.deepEqual(p.acquire("A"), { name: "vcams_v1", created: true });
    assert.deepEqual(p.acquire("A"), { name: "vcams_v1", created: false });
    assert.deepEqual(p.acquire("B"), { name: "vcams_v2", created: true });
    assert.equal(p.acquire("C"), null, "budget exhausted");
    assert.equal(p.release("A"), null, "one viewer of A left");
    assert.equal(p.release("A"), "vcams_v1", "the last viewer of A left");
    assert.deepEqual(p.acquire("C"), { name: "vcams_v1", created: true }, "a freed name is reused");
    assert.equal(p.release("nope"), null);
});

test("joystick: hysteresis, one action per push, left = previous (+x)", () => {
    let z = "center", acts = [];
    for (const x of [0, 0.3, 0.65, 0.9, 0.7, 0.3, 0.1, -0.7, -0.9, -0.2, 0.62]) {
        const r = joystick(z, x);
        z = r.zone;
        if (r.action) acts.push(r.action);
    }
    assert.deepEqual(acts, ["prev", "next", "prev"]);
});

test("open: a near, loaded camera — no area; effect order marker → fade → camera → lock → hud → bar → screen", () => {
    const v = new Viewing({ budget: 2 });
    const fx = v.open("p1", ["c1", "c2"], 0, { kind: "monitor", key: "m1" }, probeOf({ c1: { exists: true, near: true, loaded: true } }));
    assert.deepEqual(ops(fx), ["marker", "fade", "camera", "lock", "hud", "bar", "screen"]);
    assert.equal(fx.find((e) => e.do === "fade").long, false);
    assert.deepEqual(fx.find((e) => e.do === "screen"), { do: "screen", key: "m1", on: true });
    assert.equal(v.pool.inUse(), 0);
    assert.ok(v.isViewing("p1"));
});

test("open: a far camera gets an area BEFORE the camera is set, a long fade and «connecting»", () => {
    const v = new Viewing({ budget: 2 });
    const fx = v.open("p1", ["far"], 0, { kind: "tablet" }, probeOf({ far: { exists: true, near: false, loaded: false } }));
    assert.deepEqual(ops(fx), ["marker", "areaAdd", "fade", "camera", "lock", "hud", "bar"]);
    assert.equal(fx[0].area, "vcams_v1");
    assert.equal(fx.find((e) => e.do === "fade").long, true);
    assert.equal(fx.find((e) => e.do === "bar").key, "vcams.view.connecting");
});

test("open: a gone camera or no free area for an unloaded camera → a message and no session", () => {
    const v = new Viewing({ budget: 1 });
    assert.deepEqual(v.open("p1", ["x"], 0, { kind: "tablet" }, probeOf({})), [{ do: "say", key: "vcams.exit.camera_gone" }]);
    v.open("p2", ["a"], 0, { kind: "tablet" }, probeOf({ a: { exists: true, near: false, loaded: false } }));
    assert.deepEqual(v.open("p3", ["b"], 0, { kind: "tablet" }, probeOf({ b: { exists: true, near: false, loaded: false } })),
        [{ do: "say", key: "vcams.exit.no_signal" }]);
    assert.ok(!v.isViewing("p1") && !v.isViewing("p3"));
    // …but a far camera whose chunk is loaded is still shown without an area
    const fx = v.open("p4", ["c"], 0, { kind: "tablet" }, probeOf({ c: { exists: true, near: false, loaded: true } }));
    assert.ok(ops(fx).includes("camera") && !ops(fx).includes("areaAdd"));
});

test("two viewers of one far camera share one area; it is removed only after the last viewer's camera is cleared", () => {
    const v = new Viewing({ budget: 4 });
    const probe = probeOf({ far: { exists: true, near: false, loaded: false } });
    assert.ok(ops(v.open("p1", ["far"], 0, { kind: "tablet" }, probe)).includes("areaAdd"));
    assert.ok(!ops(v.open("p2", ["far"], 0, { kind: "tablet" }, probe)).includes("areaAdd"), "shared");
    assert.ok(!ops(v.exit("p1", "jump")).includes("areaRemove"), "p2 still watches");
    const fx = v.exit("p2", "jump");
    assert.deepEqual(ops(fx), ["clear", "unlock", "hudReset", "barClear", "areaRemove", "markerDelete"]);
    assert.ok(ops(fx).indexOf("clear") < ops(fx).indexOf("areaRemove"));
});

test("exit: messages per reason; the monitor screen goes off only with its last viewer; leaving writes nothing to the player", () => {
    const v = new Viewing();
    const probe = probeOf({ c: { exists: true, near: true, loaded: true } });
    v.open("p1", ["c"], 0, { kind: "monitor", key: "m" }, probe);
    v.open("p2", ["c"], 0, { kind: "monitor", key: "m" }, probe);
    assert.ok(!ops(v.exit("p1", "damage")).includes("screen"), "p2 still watches via m");
    const fx = v.exit("p2", "damage");
    assert.deepEqual(fx.find((e) => e.do === "screen"), { do: "screen", key: "m", on: false });
    assert.equal(fx.at(-1).key, "vcams.exit.damage");
    v.open("p3", ["c"], 0, { kind: "tablet" }, probe);
    assert.deepEqual(v.exit("p3", "leave", false), [], "the player object is gone: no effects on it (no area held)");
    assert.deepEqual(v.exit("nobody", "jump"), []);
    for (const r of ["jump", "leave", "death", "respawn", "dimension", "gamemode", "reload"]) assert.equal(EXIT_MESSAGES[r], null, r);
});

test("step: next/previous wrap around, skip gone cameras, hand the area over (new acquired before the old is released)", () => {
    const v = new Viewing({ budget: 4 });
    const table = {
        a: { exists: true, near: false, loaded: false },
        b: { exists: false },
        c: { exists: true, near: true, loaded: true },
        d: { exists: true, near: false, loaded: false },
    };
    const probe = probeOf(table);
    v.open("p", ["a", "b", "c", "d"], 0, { kind: "tablet" }, probe);
    let fx = v.step("p", +1, probe); // a → (b gone) → c: near, no area; a's area released after the camera moved
    assert.deepEqual(ops(fx), ["fade", "camera", "bar", "marker", "areaRemove"]);
    assert.equal(v.session("p").cam, "c");
    assert.equal(fx.find((e) => e.do === "bar").index, 3);
    fx = v.step("p", +1, probe); // c → d: far, a new area before the camera
    assert.deepEqual(ops(fx), ["areaAdd", "fade", "camera", "bar", "marker"]);
    fx = v.step("p", +1, probe); // d → (a) wraps around
    assert.equal(v.session("p").cam, "a");
    assert.ok(ops(fx).indexOf("areaAdd") < ops(fx).indexOf("camera") && ops(fx).indexOf("camera") < ops(fx).indexOf("areaRemove"));
    fx = v.step("p", -1, probe); // a → d (previous, wraps)
    assert.equal(v.session("p").cam, "d");
});

test("step: no free area and the next camera unloaded → stay on the current camera, say «no signal» for it", () => {
    const v = new Viewing({ budget: 1 });
    const probe = probeOf({ a: { exists: true, near: false, loaded: false }, b: { exists: true, near: false, loaded: false } });
    v.open("p", ["a", "b"], 0, { kind: "tablet" }, probe);
    const fx = v.step("p", +1, probe);
    assert.deepEqual(fx, [{ do: "bar", key: "vcams.view.no_signal_cam", cam: "b", index: 2, total: 2 }]);
    assert.equal(v.session("p").cam, "a", "still on a");
    assert.equal(v.pool.inUse(), 1);
});

test("viewersOfCamera / viewersFromMonitor find whom a broken block affects", () => {
    const v = new Viewing();
    const probe = probeOf({ c: { exists: true, near: true, loaded: true }, d: { exists: true, near: true, loaded: true } });
    v.open("p1", ["c"], 0, { kind: "monitor", key: "m1" }, probe);
    v.open("p2", ["d"], 0, { kind: "monitor", key: "m2" }, probe);
    v.open("p3", ["c"], 0, { kind: "tablet" }, probe);
    assert.deepEqual(v.viewersOfCamera("c").sort(), ["p1", "p3"]);
    assert.deepEqual(v.viewersFromMonitor("m2"), ["p2"]);
});
