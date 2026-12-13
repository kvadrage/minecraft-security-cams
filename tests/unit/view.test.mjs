// The view state machine (src/behavior_pack/scripts/view.js): area plans, the gate, confirmation, switching, exits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AreaPool, Viewing, joystick, chunkOf, EXIT_MESSAGES, AREA_NAMES_MAX, FAR_LIMIT, FAR_WARN, JUMP_ARM } from "../../src/behavior_pack/scripts/view.js";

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

test("AreaPool: coverage is ≤ 1 chunk on both axes and in the same dimension; 2 chunks away is not covered", () => {
    const p = new AreaPool(4);
    p.commit("a", { kind: "new", name: "vcams_v1" }, OW, 10, 10, null);
    for (const [cx, cz] of [[9, 9], [11, 11], [10, 11], [11, 9], [9, 10]]) assert.equal(p.covering(OW, cx, cz), "vcams_v1", `${cx},${cz}`);
    for (const [cx, cz] of [[12, 10], [10, 12], [8, 10], [10, 8], [12, 12]]) assert.equal(p.covering(OW, cx, cz), null, `${cx},${cz}`);
    assert.equal(p.covering("minecraft:nether", 10, 10), null);
});

test("AreaPool.planMove: only the sole holder may move its own area", () => {
    const p = new AreaPool(1);
    p.commit("a", { kind: "new", name: "vcams_v1" }, OW, 10, 0, null);
    assert.deepEqual(p.planMove("a", "vcams_v1"), { kind: "move", name: "vcams_v1" });
    assert.equal(p.planMove("a", null), null, "holds nothing");
    assert.equal(p.planMove("b", "vcams_v1"), null, "not b's");
    p.commit("b", { kind: "share", name: "vcams_v1" }, OW, 10, 0, null);
    assert.equal(p.planMove("a", "vcams_v1"), null, "shared: can't move it");
});

test("switch with a full pool: the viewer's own area moves to the new far camera (one name, new centre, nothing removed)", () => {
    const v = new Viewing({ budget: 1 });
    const t = { a: cam(100), b: cam(400) };
    openWith(v, "p", ["a", "b"], 0, { kind: "tablet" }, t.a);
    assert.equal(v.session("p").area, "vcams_v1");
    const fx = stepWith(v, "p", +1, probeOf(t), 50);
    const s = v.session("p");
    assert.equal(s.cam, "b");
    assert.equal(s.area, "vcams_v1");
    assert.equal(s.confirmed, false, "a moved area must load first");
    assert.deepEqual(ops(fx), ["fade", "bar"], "no areaRemove: the same name moved");
    assert.equal(fx[1].key, "vcams.view.connecting");
    assert.deepEqual([...v.pool.areas.get("vcams_v1").refs], ["p"]);
    assert.equal(v.pool.areas.get("vcams_v1").cx, chunkOf(400), "the pool records the new centre");
    assert.equal(v.pool.inUse(), 1);
});

test("switch from a far camera to a near loaded one releases the area", () => {
    const v = new Viewing({ budget: 4 });
    const t = { far: cam(400), near: cam(10, { near: true, loaded: true }) };
    openWith(v, "p", ["far", "near"], 0, { kind: "tablet" }, t.far);
    const fx = stepWith(v, "p", +1, probeOf(t), 10);
    assert.equal(v.session("p").area, null);
    assert.equal(v.session("p").confirmed, true);
    assert.deepEqual(ops(fx), ["fade", "camera", "bar", "areaRemove"]);
    assert.equal(fx.at(-1).name, "vcams_v1");
    assert.equal(v.pool.inUse(), 0);
});

test("a switch resets the session to the new camera; confirm() shows that camera once, with a reveal fade", () => {
    const v = new Viewing({ budget: 4 });
    const t = { a: cam(400), b: cam(480) };
    openWith(v, "p", ["a", "b"], 0, { kind: "tablet" }, t.a);
    v.session("p").retried = true; // as if the first camera's area had been re-added
    stepWith(v, "p", +1, probeOf(t), 77);
    const s = v.session("p");
    assert.equal(s.index, 1);
    assert.equal(s.cam, "b");
    assert.deepEqual(s.pose, t.b.pose);
    assert.equal(s.retried, false);
    assert.equal(s.waitFrom, 77);
    assert.equal(s.confirmed, false);
    assert.equal(s.since, 0, "since = when the view opened (the jump grace), not reset by a switch");
    assert.deepEqual(ops(v.waiting("p", 77 + 99)), ["fade"], "the wait counts from the switch: no early re-add");
    assert.deepEqual(ops(v.waiting("p", 77 + 100)), ["areaReadd", "fade"]);
    const fx = v.confirm("p");
    assert.deepEqual(ops(fx), ["camera", "fade", "bar"]);
    assert.deepEqual(fx[0].pose, t.b.pose);
    assert.equal(fx[0].cam, "b");
    assert.equal(fx[1].reveal, true);
    assert.equal(fx[2].key, "vcams.view.bar");
    assert.equal(fx[2].index, 2);
    assert.deepEqual(v.confirm("p"), [], "only once");
    assert.deepEqual(v.waiting("p", 500), [], "a confirmed session doesn't wait");
});

test("after «no signal» in a two-camera list, the next press tries that camera again", () => {
    const v = new Viewing({ budget: 0 }); // no area names at all: a far camera is always «no signal»
    const t = { a: cam(10, { near: true, loaded: true }), b: cam(400) };
    openWith(v, "p", ["a", "b"], 0, { kind: "tablet" }, t.a);
    let fx = stepWith(v, "p", +1, probeOf(t));
    assert.equal(fx[0].key, "vcams.view.no_signal_cam");
    assert.equal(v.session("p").cam, "a");
    assert.equal(v.candidate("p", +1, probeOf(t))?.cam, "b", "the only other camera is tried again, not skipped for ever");
    assert.equal(v.candidate("p", -1, probeOf(t))?.cam, "b");
    t.b = cam(400, { near: true, loaded: true }); // reachable now
    fx = stepWith(v, "p", +1, probeOf(t));
    assert.equal(v.session("p").cam, "b");
    assert.equal(v.session("p").cursor, undefined, "a successful switch clears the cursor");
});

test("viewersOfCamera / viewersFromMonitor find whom a broken block affects", () => {
    const v = new Viewing({ budget: 4 });
    const near = (x) => cam(x, { near: true, loaded: true });
    openWith(v, "p1", ["a", "b"], 0, { kind: "monitor", key: "m1" }, near(1));
    openWith(v, "p2", ["a"], 0, { kind: "tablet" }, near(1));
    openWith(v, "p3", ["b"], 0, { kind: "monitor", key: "m2" }, near(2));
    assert.deepEqual(v.viewersOfCamera("a").sort(), ["p1", "p2"]);
    assert.deepEqual(v.viewersOfCamera("b"), ["p3"]);
    assert.deepEqual(v.viewersFromMonitor("m1"), ["p1"]);
    assert.deepEqual(v.viewersFromMonitor("m2"), ["p3"]);
    assert.deepEqual(v.viewersFromMonitor("m3"), []);
});

test("open(): the «no area» message is the engine's (our names all in use vs the world refused); de-op says why", () => {
    const v = new Viewing({ budget: 4 });
    assert.deepEqual(v.open("p", ["x"], 0, { kind: "tablet" }, cam(400), null, 0, "vcams.exit.pool_full"), [{ do: "say", key: "vcams.exit.pool_full" }]);
    assert.deepEqual(v.open("p", ["x"], 0, { kind: "tablet" }, cam(400), null, 0), [{ do: "say", key: "vcams.exit.no_area" }]);
    assert.equal(v.isViewing("p"), false);
    assert.equal(EXIT_MESSAGES.deop, "vcams.exit.deop");
    assert.equal(EXIT_MESSAGES.noArea, "vcams.exit.no_area");
});

test("far-view limit (owner decision 10): one warning 30 s before that stays the bottom line, then the exit; far → far keeps the clock", () => {
    assert.equal(FAR_LIMIT, 12000, "10 minutes");
    assert.equal(FAR_WARN, 600, "30 s");
    assert.equal(new Viewing().farLimit, FAR_LIMIT);
    const v = new Viewing({ budget: 4, farLimit: 1000, farWarn: 100 });
    const t = { far: cam(400), far2: cam(480), near: cam(10, { near: true, loaded: true }) };
    openWith(v, "p", ["far", "far2", "near"], 0, { kind: "tablet" }, t.far);
    assert.equal(v.session("p").farSince, 0);
    v.confirm("p");
    assert.deepEqual(v.timeCheck("p", 899), []);
    const w = v.timeCheck("p", 900);
    assert.deepEqual(ops(w), ["bar", "say"]);
    assert.equal(w[0].key, "vcams.view.time_warning");
    assert.equal(w[0].notice, undefined, "the steady line, not a notice a switch would wipe");
    assert.equal(w[1].key, "vcams.view.time_warning_chat");
    assert.deepEqual(v.timeCheck("p", 950), [], "warned once");
    stepWith(v, "p", +1, probeOf(t), 960); // far → far: the clock keeps running, the line comes back once confirmed
    assert.equal(v.session("p").farSince, 0);
    assert.equal(v.confirm("p").at(-1).key, "vcams.view.time_warning");
    const x = v.timeCheck("p", 1000);
    assert.equal(v.isViewing("p"), false);
    assert.ok(ops(x).includes("areaRemove"), "the area goes with the view");
    assert.equal(x.at(-1).key, "vcams.exit.time_limit");
    assert.equal(EXIT_MESSAGES.timeLimit, "vcams.exit.time_limit");
});

test("far-view limit: a press with nothing to switch to keeps the warning; a connecting view gets it on confirmation", () => {
    const v = new Viewing({ budget: 4, farLimit: 1000, farWarn: 100 });
    openWith(v, "p", ["far"], 0, { kind: "tablet" }, cam(400));
    assert.deepEqual(stepWith(v, "p", +1, probeOf({ far: cam(400) })).map((e) => e.key), ["vcams.view.connecting"],
        "nothing to switch to while connecting: «Connecting…» again, not the steady line");
    assert.deepEqual(ops(v.timeCheck("p", 900)), ["say"], "still connecting: the chat line now, the bottom line later");
    assert.equal(v.confirm("p").at(-1).key, "vcams.view.time_warning");
    assert.deepEqual(stepWith(v, "p", +1, probeOf({ far: cam(400) })).map((e) => e.key), ["vcams.view.time_warning"]);
});

test("far-view limit: a near camera stops and resets the clock and the warning; a reopen starts a new one", () => {
    const v = new Viewing({ budget: 4, farLimit: 1000, farWarn: 100 });
    const t = { far: cam(400), near: cam(10, { near: true, loaded: true }) };
    v.open("p", ["far", "near"], 0, { kind: "tablet" }, t.far, v.plan("p", t.far), 2000);
    assert.equal(v.session("p").farSince, 2000);
    v.confirm("p");
    assert.deepEqual(ops(v.timeCheck("p", 2900)), ["bar", "say"], "warned");
    stepWith(v, "p", +1, probeOf(t), 2950);
    assert.equal(v.session("p").farSince, null);
    assert.equal(v.session("p").warned, false, "the near camera resets the warning");
    assert.deepEqual(v.timeCheck("p", 99999), [], "near views have no limit");
    stepWith(v, "p", +1, probeOf(t), 3000);
    assert.equal(v.session("p").farSince, 3000);
    v.confirm("p");
    assert.deepEqual(v.timeCheck("p", 3899), []);
    assert.deepEqual(ops(v.timeCheck("p", 3900)), ["bar", "say"], "a new far stretch is warned again");
    openWith(v, "q", ["near"], 0, { kind: "tablet" }, t.near);
    assert.equal(v.session("q").farSince, null, "a near view never gets a clock");
});

test("far-view limit: a viewer sharing someone's area has its own clock from its own start", () => {
    const v = new Viewing({ budget: 4, farLimit: 1000, farWarn: 100 });
    const far = cam(400);
    v.open("p", ["far"], 0, { kind: "tablet" }, far, v.plan("p", far), 0);
    const pl = v.plan("q", far);
    assert.equal(pl.kind, "share");
    v.open("q", ["far"], 0, { kind: "tablet" }, far, pl, 500);
    assert.equal(v.session("q").farSince, 500);
    v.timeCheck("p", 900); // the warning (a view never closes without one)
    assert.ok(!ops(v.timeCheck("p", 1000)).includes("areaRemove"), "p goes; q still holds the area");
    assert.equal(v.isViewing("q"), true);
    assert.deepEqual(v.timeCheck("q", 1400).filter((e) => e.do !== "bar" && e.do !== "say"), [], "q is only warned");
    assert.deepEqual(v.timeCheck("q", 1499), []);
    const x = v.timeCheck("q", 1500);
    assert.equal(v.isViewing("q"), false);
    assert.ok(ops(x).includes("areaRemove"), "the last holder takes the area away");
    assert.equal(v.pool.inUse(), 0);
});

// ── operators' settings (decision 13) ─────────────────────────────────────────
test("setting 1, lowered on the fly: an unwarned view is warned first and closes no sooner than farWarn later", () => {
    const v = new Viewing({ budget: 4, farLimit: 6000, farWarn: 100 });
    openWith(v, "p", ["far"], 0, { kind: "tablet" }, cam(400));
    v.confirm("p");
    assert.equal(v.session("p").closeAt, 6000);
    assert.deepEqual([...v.setFarLimit(1000, 3000)], [], "not warned yet: nothing to say at once");
    assert.equal(v.session("p").closeAt, 1000, "already past the new limit…");
    const w = v.timeCheck("p", 3010);
    assert.deepEqual(ops(w), ["bar", "say"], "…but the next check warns instead of cutting the view");
    assert.deepEqual(w[1].args, [{ ticks: 1000 }, { ticks: 100 }], "the chat line names the limit and the time left");
    assert.equal(v.session("p").closeAt, 3110);
    assert.deepEqual(v.timeCheck("p", 3109), []);
    const x = v.timeCheck("p", 3110);
    assert.equal(v.isViewing("p"), false);
    assert.deepEqual(x.at(-1), { do: "say", key: "vcams.exit.time_limit", args: [{ ticks: 1000 }] });
});

test("setting 1 after the warning: a later or no limit takes the warning back; an earlier one keeps the promised time", () => {
    const later = new Viewing({ budget: 4, farLimit: 1000, farWarn: 100 });
    openWith(later, "p", ["far"], 0, { kind: "tablet" }, cam(400));
    later.confirm("p");
    later.timeCheck("p", 950); // warned, closeAt 1050
    const fx = later.setFarLimit(6000, 960).get("p");
    assert.deepEqual(ops(fx), ["bar", "say"]);
    assert.equal(fx[0].key, "vcams.view.bar", "the steady line is normal again");
    assert.deepEqual(fx[1], { do: "say", key: "vcams.view.limit_changed", args: [{ ticks: 6000 }] });
    assert.equal(later.session("p").warned, false);
    assert.deepEqual(later.timeCheck("p", 1050), [], "the old close time is gone");
    assert.deepEqual(ops(later.timeCheck("p", 5900)), ["bar", "say"], "a new warning before the new limit");

    const off = new Viewing({ budget: 4, farLimit: 1000, farWarn: 100 });
    openWith(off, "p", ["far"], 0, { kind: "tablet" }, cam(400));
    off.confirm("p");
    off.timeCheck("p", 900);
    assert.deepEqual(off.setFarLimit(null, 950).get("p")[1].args, [{ key: "vcams.opt.farLimit.off" }]);
    assert.equal(off.session("p").closeAt, null);
    assert.deepEqual(off.timeCheck("p", 999999), [], "no limit: never closes");

    const earlier = new Viewing({ budget: 4, farLimit: 1000, farWarn: 100 });
    openWith(earlier, "p", ["far"], 0, { kind: "tablet" }, cam(400));
    earlier.confirm("p");
    earlier.timeCheck("p", 900); // warned, closeAt 1000
    assert.deepEqual([...earlier.setFarLimit(200, 910)], [], "nothing new to say");
    assert.equal(earlier.session("p").closeAt, 1000, "never before the time the warning promised");
    assert.deepEqual(earlier.timeCheck("p", 999), []);
    assert.equal(earlier.timeCheck("p", 1000).at(-1).key, "vcams.exit.time_limit");

    const nearer = new Viewing({ budget: 4, farLimit: 1000, farWarn: 100 });
    openWith(nearer, "p", ["far"], 0, { kind: "tablet" }, cam(400));
    nearer.confirm("p");
    nearer.timeCheck("p", 900);
    assert.deepEqual([...nearer.setFarLimit(1005, 910)], [], "later, but within farWarn of now: stays warned");
    assert.equal(nearer.session("p").closeAt, 1005);
    assert.equal(nearer.session("p").warned, true);
});

test("setting 1 = none: a far view opened then has no clock at all; turning a limit on starts from the view's start", () => {
    const v = new Viewing({ budget: 4, farLimit: null, farWarn: 100 });
    openWith(v, "p", ["far"], 0, { kind: "tablet" }, cam(400));
    v.confirm("p");
    assert.equal(v.session("p").farSince, 0);
    assert.equal(v.session("p").closeAt, null);
    assert.deepEqual(v.timeCheck("p", 999999), []);
    v.setFarLimit(1000, 5000);
    assert.equal(v.session("p").closeAt, 1000, "counted from the view's start");
    assert.deepEqual(ops(v.timeCheck("p", 5000)), ["bar", "say"], "warned first");
    assert.equal(v.timeCheck("p", 5100).at(-1).key, "vcams.exit.time_limit");
});

test("setting 2: the limit counts areas in use, not free names (lowered below what is in use: nobody gets a new one)", () => {
    const p = new AreaPool(4);
    for (const [h, x] of [["a", 0], ["b", 40], ["c", 80], ["d", 120]]) p.commit(h, p.plan(h, OW, x, 0, null), OW, x, 0, null);
    p.release("a", "vcams_v1");
    p.release("b", "vcams_v2"); // v3 and v4 in use, v1 and v2 free
    p.limit = 2;
    assert.equal(p.plan("e", OW, 200, 0, null), null, "two in use = the limit: no new area although names are free");
    assert.deepEqual(p.plan("c", OW, 200, 0, "vcams_v3"), { kind: "move", name: "vcams_v3" }, "a sole holder may still move its own");
    assert.deepEqual(p.plan("e", OW, 121, 0, null), { kind: "share", name: "vcams_v4" }, "sharing a covering area adds none");
    p.limit = 1;
    assert.equal(p.plan("e", OW, 200, 0, null), null, "over the limit: no new one");
    p.limit = 4;
    assert.deepEqual(p.plan("e", OW, 200, 0, null), { kind: "new", name: "vcams_v1" });
    const v = new Viewing({ budget: 4 });
    assert.equal(v.pool.limit, 4, "by default the limit is the number of names");
});

test("setting 3 off: no plan for a far camera, open says why, a switch goes past far ones, running far views are named", () => {
    const v = new Viewing({ budget: 4 });
    const t = { near: cam(10, { near: true, loaded: true }), far: cam(400), near2: cam(12, { near: true, loaded: true }) };
    openWith(v, "p", ["near", "far", "near2"], 0, { kind: "tablet" }, t.near);
    openWith(v, "q", ["far"], 0, { kind: "tablet" }, t.far);
    assert.deepEqual(v.setFarOn(false), ["q"], "the far view is the one to end");
    assert.deepEqual(v.plan("x", t.far), { kind: "off", name: null });
    assert.deepEqual(v.plan("x", t.near), { kind: "none", name: null }, "near cameras still work");
    assert.deepEqual(v.open("x", ["far"], 0, { kind: "tablet" }, t.far, v.plan("x", t.far), 0), [{ do: "say", key: "vcams.exit.far_off" }]);
    assert.equal(v.isViewing("x"), false);
    assert.equal(v.candidate("p", +1, probeOf(t)).cam, "near2", "the switch skips the far camera");
    assert.equal(stepWith(v, "p", +1, probeOf(t)).at(-1).do, "bar");
    assert.equal(v.session("p").cam, "near2");
    assert.equal(EXIT_MESSAGES.farOff, "vcams.exit.far_off");
    assert.deepEqual(v.setFarOn(true), []);
    assert.equal(v.candidate("p", +1, probeOf(t)).cam, "near", "back on: far ones are candidates again");
    assert.equal(v.candidate("p", -1, probeOf(t)).cam, "far");
});

test("setting 5: the monitor owner-only exit has its own message", () => {
    assert.equal(EXIT_MESSAGES.monitorOwner, "vcams.exit.monitor_owner");
});

test("jump arm: since = the tick the view opened (kept by a switch); a jump counts from since + 10 ticks", () => {
    assert.equal(JUMP_ARM, 10);
    const v = new Viewing({ budget: 4 });
    const t = { a: cam(10, { near: true, loaded: true }), b: cam(12, { near: true, loaded: true }) };
    v.open("p", ["a", "b"], 0, { kind: "tablet" }, t.a, v.plan("p", t.a), 500);
    assert.equal(v.session("p").since, 500);
    stepWith(v, "p", +1, probeOf(t), 577);
    assert.equal(v.session("p").since, 500, "a switch keeps the view's start");
    assert.equal(v.jumpArmed("p", 509), false, "9 ticks after the start: the press that picked the camera");
    assert.equal(v.jumpArmed("p", 510), true);
    assert.equal(v.jumpArmed("nobody", 9999), false);
});

test("joystick thresholds are pinned: ±0.6 to act, ≤ 0.25 to centre, an unknown start needs ≤ 0.25", () => {
    const run = (xs, zone = "center") => {
        const acts = [];
        for (const x of xs) { const r = joystick(zone, x); zone = r.zone; if (r.action) acts.push(r.action); }
        return acts;
    };
    assert.deepEqual(run([0.65, 0.45, 0.65]), ["prev"], "0.45 is not the centre: no second action");
    assert.deepEqual(run([0.65, 0.3, 0.65]), ["prev"], "0.3 is not the centre either");
    assert.deepEqual(run([0.65, 0.25, 0.65]), ["prev", "prev"], "0.25 is");
    assert.deepEqual(run([-0.55]), []);
    assert.deepEqual(run([0.55]), []);
    assert.deepEqual(run([-0.6]), ["next"]);
    assert.deepEqual(run([0.6]), ["prev"]);
    assert.equal(joystick("unknown", 0.3).zone, "unknown");
    assert.equal(joystick("unknown", 0.25).zone, "center");
});

test("a viewer switching inside an area it shares keeps it for both; the area goes only with the last viewer", () => {
    const v = new Viewing({ budget: 4 });
    const t = { a: cam(400), a2: cam(401) }; // the same chunk: the same area
    openWith(v, "p", ["a", "a2"], 0, { kind: "tablet" }, t.a);
    openWith(v, "q", ["a"], 0, { kind: "tablet" }, t.a);
    assert.equal(v.session("q").area, "vcams_v1");
    const fx = stepWith(v, "p", +1, probeOf(t), 10);
    assert.ok(!ops(fx).includes("areaRemove"), "no remove while switching inside a shared area");
    assert.deepEqual(v.pool.holdersOf("vcams_v1").sort(), ["p", "q"]);
    assert.ok(!ops(v.exit("p", "jump")).includes("areaRemove"), "p leaves: q still holds it");
    assert.ok(ops(v.exit("q", "jump")).includes("areaRemove"), "q leaves last: the area goes");
});

test("a shared or kept area doesn't confirm a camera whose chunk isn't loaded yet", () => {
    const v = new Viewing({ budget: 4 });
    const t = { a: cam(400, { loaded: true }), b: cam(401, { loaded: false }) };
    openWith(v, "p", ["a"], 0, { kind: "tablet" }, t.a);
    const fx = v.open("q", ["b"], 0, { kind: "tablet" }, t.b, v.plan("q", t.b), 0);
    assert.equal(v.plan("x", t.b).kind, "share");
    assert.ok(!ops(fx).includes("camera"), "shared area, unloaded chunk: no camera yet");
    assert.equal(v.session("q").confirmed, false);
    v.open("r", ["a", "b"], 0, { kind: "tablet" }, t.a, v.plan("r", t.a), 0);
    const sfx = stepWith(v, "r", +1, probeOf(t), 5);
    assert.deepEqual(ops(sfx), ["fade", "bar"], "a switch to an unloaded camera: no camera effect");
    assert.equal(sfx[1].key, "vcams.view.connecting");
    assert.ok(ops(v.confirm("r")).includes("camera"), "confirmed later");
});

test("the bottom line's numbers: whole bar effects for open, confirm and a switch", () => {
    const v = new Viewing({ budget: 4 });
    const t = { c1: cam(10, { near: true, loaded: true }), c2: cam(12, { near: true, loaded: true }), far: cam(400) };
    const open = v.open("p", ["c1", "c2"], 0, { kind: "tablet" }, t.c1, v.plan("p", t.c1), 0);
    assert.deepEqual(open.find((e) => e.do === "bar"), { do: "bar", key: "vcams.view.bar", cam: "c1", index: 1, total: 2 });
    const sw = stepWith(v, "p", +1, probeOf(t), 5);
    assert.deepEqual(sw.find((e) => e.do === "bar"), { do: "bar", key: "vcams.view.bar", cam: "c2", index: 2, total: 2 });
    const w = new Viewing({ budget: 4 });
    const fo = w.open("q", ["far"], 0, { kind: "tablet" }, t.far, w.plan("q", t.far), 0);
    assert.deepEqual(fo.find((e) => e.do === "bar"), { do: "bar", key: "vcams.view.connecting", cam: "far", index: 1, total: 1, notice: true });
    assert.deepEqual(w.confirm("q").find((e) => e.do === "bar"), { do: "bar", key: "vcams.view.bar", cam: "far", index: 1, total: 1 });
});

test("setting 1 raised for an unwarned view: no effects, a later close time; a warned, connecting view says only", () => {
    const v = new Viewing({ budget: 4, farLimit: 12000 });
    const t = { far: cam(400), far2: cam(480) };
    openWith(v, "p", ["far"], 0, { kind: "tablet" }, t.far);
    const out = v.setFarLimit(24000, 3000);
    assert.equal(out.size, 0);
    assert.equal(v.session("p").closeAt, 24000);
    const w = new Viewing({ budget: 4, farLimit: 1000 });
    openWith(w, "q", ["far2"], 0, { kind: "tablet" }, t.far2);
    w.timeCheck("q", 500); // warned (closeAt - farWarn reached), still connecting (not confirmed)
    assert.equal(w.session("q").warned, true);
    const o2 = w.setFarLimit(50000, 600);
    assert.deepEqual(ops(o2.get("q")), ["say"], "no bar while connecting, only the chat line");
});
