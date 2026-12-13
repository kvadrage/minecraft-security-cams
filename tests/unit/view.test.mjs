// The view state machine (src/behavior_pack/scripts/view.js): area plans, the gate, confirmation, switching, exits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AreaPool, Viewing, joystick, chunkOf, EXIT_MESSAGES, AREA_NAMES_MAX } from "../../src/behavior_pack/scripts/view.js";

const OW = "minecraft:overworld";
const ops = (fx) => fx.map((e) => e.do);
const pose = (x) => ({ location: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0 } });
/** A camera probe: x = block x (chunk from it), near/loaded flags. */
const cam = (x, { near = false, loaded = false, exists = true } = {}) => ({ exists, pose: pose(x), near, loaded, dim: OW, cx: chunkOf(x), cz: 0 });
/** A probe over a table key → camera. */
const probeOf = (t) => (key) => t[key] ?? { exists: false };
/** What the engine does: plan → (command succeeds) → open/step. `refuse` = the command fails. */
function openWith(v, id, list, i, source, p, { refuse = false } = {}) {
    let pl = p.exists ? v.plan(id, p) : null;
    if (pl && refuse && (pl.kind === "new" || pl.kind === "move")) pl = null;
    return v.open(id, list, i, source, p, pl, 0);
}
function stepWith(v, id, dir, probe, now = 0, { refuse = false } = {}) {
    const c = v.candidate(id, dir, probe);
    let pl = c ? v.plan(id, c.p) : null;
    if (pl && refuse && (pl.kind === "new" || pl.kind === "move")) pl = null;
    return v.step(id, c, pl, now);
}

test("AreaPool: names, cleanup range, coverage (≤ 1 chunk from the centre), share / move / new / full", () => {
    const p = new AreaPool(2);
    assert.deepEqual(p.names(), ["vcams_v1", "vcams_v2"]);
    assert.equal(AreaPool.allNames().length, AREA_NAMES_MAX);
    assert.deepEqual(p.plan("a", OW, 10, 0, null), { kind: "new", name: "vcams_v1" });
    p.commit("a", { kind: "new", name: "vcams_v1" }, OW, 10, 0, null);
    assert.deepEqual(p.plan("b", OW, 11, 1, null), { kind: "share", name: "vcams_v1" }, "a neighbour chunk shares the area");
    assert.deepEqual(p.plan("a", OW, 10, 0, "vcams_v1"), { kind: "keep", name: "vcams_v1" });
    assert.deepEqual(p.plan("a", OW, 40, 0, "vcams_v1"), { kind: "new", name: "vcams_v2" }, "a free name first (added at once)");
    p.commit("b", { kind: "share", name: "vcams_v1" }, OW, 11, 1, null);
    p.commit("c", { kind: "new", name: "vcams_v2" }, OW, 80, 0, null);
    assert.equal(p.plan("d", OW, 200, 0, null), null, "full");
    assert.equal(p.plan("a", OW, 200, 0, "vcams_v1"), null, "full, and a's area is shared: can't move it");
    const q = new AreaPool(1);
    q.commit("a", { kind: "new", name: "vcams_v1" }, OW, 10, 0, null);
    assert.deepEqual(q.plan("a", OW, 40, 0, "vcams_v1"), { kind: "move", name: "vcams_v1" }, "full pool, sole holder: move it");
    assert.equal(p.plan("d", "minecraft:nether", 10, 0, null)?.kind, undefined, "another dimension isn't covered (and the pool is full)");
    assert.equal(p.release("a", "vcams_v1"), null, "b still uses it");
    assert.equal(p.release("b", "vcams_v1"), "vcams_v1");
    assert.deepEqual(p.holdersOf("vcams_v2"), ["c"]);
    const c = new AreaPool(2);
    c.cooling = (n) => n === "vcams_v1"; // removed a moment ago: BDS can't add it again at once
    assert.deepEqual(c.plan("a", OW, 10, 0, null), { kind: "new", name: "vcams_v2" }, "a just-removed name is skipped");
    c.commit("a", { kind: "new", name: "vcams_v2" }, OW, 10, 0, null);
    assert.deepEqual(c.plan("b", OW, 40, 0, null), { kind: "new", name: "vcams_v1" }, "…unless it is the only free one");
});

test("joystick: starts unknown (a held stick must centre first), hysteresis, flicks across count, left = previous", () => {
    const run = (xs, zone = "center") => {
        const acts = [];
        for (const x of xs) {
            const r = joystick(zone, x);
            zone = r.zone;
            if (r.action) acts.push(r.action);
        }
        return acts;
    };
    assert.deepEqual(run([0, 0.3, 0.65, 0.9, 0.7, 0.3, 0.1, -0.7, -0.9, -0.2, 0.62]), ["prev", "next", "prev"]);
    assert.deepEqual(run([0.9, 0.9, 0.1, 0.9], "unknown"), ["prev"], "held at open: nothing until it comes back");
    assert.deepEqual(run([0.9, -0.9, 0.9]), ["prev", "next", "prev"], "flick to the other side between readings");
});

test("open near and loaded: no area, confirmed at once; order fade → camera → lock → hud → marker → bar → screen", () => {
    const v = new Viewing({ budget: 2 });
    const fx = openWith(v, "p1", ["c1"], 0, { kind: "monitor", key: "m1" }, cam(5, { near: true, loaded: true }));
    assert.deepEqual(ops(fx), ["fade", "camera", "lock", "hud", "marker", "bar", "screen"]);
    assert.equal(fx.find((e) => e.do === "bar").key, "vcams.view.bar");
    assert.equal(v.session("p1").confirmed, true);
    assert.equal(v.pool.inUse(), 0);
});

test("open far: the area first (the gate), no camera until confirmed, «connecting» as a notice; confirm sets the camera", () => {
    const v = new Viewing({ budget: 2 });
    const fx = openWith(v, "p1", ["far"], 0, { kind: "tablet" }, cam(300));
    assert.deepEqual(ops(fx), ["fade", "lock", "hud", "marker", "bar"]);
    const bar = fx.find((e) => e.do === "bar");
    assert.equal(bar.key, "vcams.view.connecting");
    assert.equal(bar.notice, true);
    assert.equal(v.session("p1").area, "vcams_v1");
    assert.equal(v.session("p1").confirmed, false);
    assert.deepEqual(ops(v.confirm("p1")), ["camera", "fade", "bar"]);
    assert.equal(v.confirm("p1").length, 0, "only once");
});

test("the gate: a refused area command, or no free area → no session, a «no area» message", () => {
    const v = new Viewing({ budget: 1 });
    assert.deepEqual(openWith(v, "p1", ["far"], 0, { kind: "tablet" }, cam(300), { refuse: true }), [{ do: "say", key: "vcams.exit.no_area" }]);
    assert.equal(v.pool.inUse(), 0, "no phantom slot");
    openWith(v, "p2", ["a"], 0, { kind: "tablet" }, cam(300));
    assert.deepEqual(openWith(v, "p3", ["b"], 0, { kind: "tablet" }, cam(900)), [{ do: "say", key: "vcams.exit.no_area" }]);
    assert.deepEqual(openWith(v, "p4", ["x"], 0, { kind: "tablet" }, cam(0, { exists: false })), [{ do: "say", key: "vcams.exit.camera_gone" }]);
    assert.ok(!v.isViewing("p1") && !v.isViewing("p3") && !v.isViewing("p4"));
});

test("waiting: black fades while unconfirmed, the area re-added once at 100 ticks, «signal lost» at 200", () => {
    const v = new Viewing();
    openWith(v, "p", ["far"], 0, { kind: "tablet" }, cam(300));
    assert.deepEqual(ops(v.waiting("p", 10)), ["fade"]);
    assert.deepEqual(ops(v.waiting("p", 100)), ["areaReadd", "fade"]);
    assert.deepEqual(ops(v.waiting("p", 150)), ["fade"], "re-added only once");
    const fx = v.waiting("p", 200);
    assert.ok(ops(fx).includes("clear") && ops(fx).includes("areaRemove"));
    assert.equal(fx.at(-1).key, EXIT_MESSAGES.signalLost);
    assert.ok(!v.isViewing("p"));
});

test("two viewers share one area; it goes only after the last viewer's camera is cleared", () => {
    const v = new Viewing();
    openWith(v, "p1", ["far"], 0, { kind: "tablet" }, cam(300));
    const fx2 = openWith(v, "p2", ["far"], 0, { kind: "tablet" }, cam(300, { loaded: true }));
    assert.equal(v.session("p2").area, "vcams_v1");
    assert.ok(ops(fx2).includes("camera"), "a shared, loaded area shows the camera at once");
    assert.ok(!ops(v.exit("p1", "jump")).includes("areaRemove"));
    const fx = v.exit("p2", "jump");
    assert.deepEqual(ops(fx), ["clear", "unlock", "hudReset", "barClear", "areaRemove", "markerDelete"]);
    assert.equal(v.pool.inUse(), 0);
});

test("switching between far cameras: share a covering area, move the own one, never add twice; old area after the camera", () => {
    const v = new Viewing({ budget: 4 });
    const table = { a: cam(300), b: cam(310, { loaded: true }), c: cam(900), d: cam(0, { exists: false }) };
    const probe = probeOf(table);
    openWith(v, "p", ["a", "b", "c", "d"], 0, { kind: "tablet" }, table.a);
    v.confirm("p");
    let fx = stepWith(v, "p", +1, probe); // a → b: b's chunk is next to a's → keep the same area, camera at once
    assert.equal(v.session("p").cam, "b");
    assert.equal(v.session("p").area, "vcams_v1");
    assert.deepEqual(ops(fx), ["fade", "camera", "bar"]);
    fx = stepWith(v, "p", +1, probe); // b → c: far away; a new area (a free name), the old one after; c not loaded yet
    assert.equal(v.session("p").cam, "c");
    assert.equal(v.session("p").area, "vcams_v2");
    assert.equal(v.session("p").confirmed, false);
    assert.deepEqual(ops(fx), ["fade", "bar", "areaRemove"]);
    assert.equal(fx.at(-1).name, "vcams_v1");
    assert.equal(v.pool.inUse(), 1, "one area at a time");
    fx = stepWith(v, "p", +1, probe); // c → (d gone) → a: wraps around
    assert.equal(v.session("p").cam, "a");
});

test("switching with the pool full: stay, say «no signal» for that camera, and the next press goes past it", () => {
    const v = new Viewing({ budget: 2 });
    const table = { a: cam(300), b: cam(900), c: cam(5, { near: true, loaded: true }) };
    const probe = probeOf(table);
    openWith(v, "other", ["x"], 0, { kind: "tablet" }, cam(2000)); // someone else holds vcams_v1
    openWith(v, "p", ["a", "b", "c"], 0, { kind: "tablet" }, table.a); // p holds vcams_v2
    v.pool.areas.get("vcams_v2").refs.add("third"); // shared: p can't move it, and no name is free
    let fx = stepWith(v, "p", +1, probe);
    assert.deepEqual(fx, [{ do: "bar", key: "vcams.view.no_signal_cam", cam: "b", index: 2, total: 3, notice: true }]);
    assert.equal(v.session("p").cam, "a");
    fx = stepWith(v, "p", +1, probe); // past b → c (near, loaded)
    assert.equal(v.session("p").cam, "c");
    assert.ok(ops(fx).includes("camera"));
});

test("exit: messages per reason; the monitor screen goes off with its last viewer; a dead/departed player keeps the marker", () => {
    const v = new Viewing();
    const near = cam(5, { near: true, loaded: true });
    openWith(v, "p1", ["c"], 0, { kind: "monitor", key: "m" }, near);
    openWith(v, "p2", ["c"], 0, { kind: "monitor", key: "m" }, near);
    assert.ok(!ops(v.exit("p1", "damage")).includes("screen"));
    const fx = v.exit("p2", "damage");
    assert.deepEqual(fx.find((e) => e.do === "screen"), { do: "screen", key: "m", on: false });
    assert.equal(fx.at(-1).key, "vcams.exit.damage");
    openWith(v, "p3", ["far"], 0, { kind: "tablet" }, cam(300));
    assert.deepEqual(ops(v.exit("p3", "death", false)), ["areaRemove"], "dead: only the world; no markerDelete");
    for (const r of ["jump", "leave", "self", "death", "respawn", "dimension", "gamemode", "reload", "reopen"]) assert.equal(EXIT_MESSAGES[r], null, r);
});

test("forget: a camera unregistered elsewhere leaves the other sessions' lists without shifting the current one", () => {
    const v = new Viewing();
    const near = cam(5, { near: true, loaded: true });
    openWith(v, "p", ["a", "b", "c"], 2, { kind: "tablet" }, near);
    v.forget("a");
    assert.deepEqual(v.session("p").list, ["b", "c"]);
    assert.equal(v.session("p").index, 1);
    assert.equal(v.session("p").cam, "c");
});
