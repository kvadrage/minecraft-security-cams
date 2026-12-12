// End-to-end tests, run inside a headless BDS (tests/e2e/run.sh). One JSON line per result:
//   VCAMS_E2E {"test":…,"check":…,"pass":…,"detail":…}   forms: {"test":…,"form":{…}}   and {"done":true,…} at the end.
// Triggered from the console: scriptevent vcams_test:run [filter] | vcams_test:run #nocheats [filter] |
// vcams_test:persist_a | vcams_test:persist_b | vcams_test:smoke.
// `#nocheats` alone runs the tests registered with { nocheats: true } (run.sh --nocheats, a cheats-off server).
// The bot runner (tests/e2e/bot/run_bots.mjs) uses vcams_test:bot {"id":N,"op":…} → VCAMS_BOT {…}.
// Patterns and their reasons: skill bedrock-addon-pipeline, references/pipeline.md §10–§12.
import { world, system, GameMode, CommandPermissionLevel, Player, BlockTypes, ItemTypes, BlockPermutation, ItemStack, Direction } from "@minecraft/server";
import { ActionFormData as RealActionFormData, ModalFormData as RealModalFormData, MessageFormData as RealMessageFormData } from "@minecraft/server-ui";
import * as gt from "@minecraft/server-gametest";
import { __internals as M } from "./main.js";
import { useFormClasses } from "./forms.js";
import { REGISTERED as COMMAND_DEFS } from "./commands.js";

const out = (obj) => console.warn("VCAMS_E2E " + JSON.stringify(obj));
const sleep = (t) => new Promise((r) => system.runTimeout(r, Math.max(1, t)));
const results = [];
let currentTest = "?";
let NOCHEATS = false;
function check(name, cond, detail) {
    const r = { test: currentTest, check: name, pass: !!cond, detail };
    results.push(r);
    out(r);
    return !!cond;
}
const info = (name, detail) => out({ test: currentTest, info: name, detail });
async function waitFor(fn, timeout, step = 2) {
    for (let t = 0; t <= timeout; t += step) {
        try { const v = fn(); if (v) return v; } catch { /* keep waiting */ }
        await sleep(step);
    }
    return undefined;
}
let dim;
function cmd(c) {
    try { return dim.runCommand(c); } catch (e) { info("command failed", `${c}: ${e}`); return undefined; }
}

const TESTS = [];
/** @param {string} name @param {() => Promise<void>} fn @param {{ nocheats?: boolean }} [opts] */
const test = (name, fn, opts = {}) => TESTS.push({ name, fn, ...opts });

// ── world ──────────────────────────────────────────────────────────────────────
const FLOOR_Y = -61; // the flat world's grass; players stand at y -60
const Y = FLOOR_Y + 1;
async function setupWorld() {
    dim = world.getDimension("overworld");
    // a loaded test area: x 0..95, z 0..31 (flat world)
    cmd("tickingarea add 0 -64 0 95 -40 31 e2e_area true");
    await waitFor(() => dim.getBlock({ x: 0, y: FLOOR_Y, z: 0 }) && dim.getBlock({ x: 95, y: FLOOR_Y, z: 31 }), 600, 10);
    cmd("gamerule domobspawning false");
    cmd("gamerule doDaylightCycle false");
    if (!await waitFor(() => M.isReady(), 100)) throw new Error("the add-on did not initialise (worldLoad)");
}

// ── simulated players (need BDS >= 1.21.120 for world-level spawning; --smoke skips them) ──────
const sims = [];
function spawnSim(name, x, z, yaw = 0, mode = GameMode.Survival) {
    const sim = gt.spawnSimulatedPlayer({ x: x + 0.5, y: Y, z: z + 0.5, dimension: dim }, name, mode);
    sim.teleport({ x: x + 0.5, y: Y, z: z + 0.5 }, { dimension: dim, rotation: { x: 0, y: yaw } });
    sims.push(sim);
    return sim;
}
function removeSims() {
    for (const s of sims.splice(0)) {
        try { s.remove(); } catch { /* already gone */ }
    }
}
/** A script's /op does NOT make a simulated player an Operator (verified): give it GameDirectors rights. */
function makeOperator(p) {
    p.commandPermissionLevel = CommandPermissionLevel.GameDirectors;
}
/** A command run BY THE SCRIPT as player p — it bypasses p's rights and the cheats setting (verified). */
const runAs = (p, c) => {
    try {
        return p.runCommand(c)?.successCount ?? 0;
    } catch (e) {
        info("command refused", `${p.name}: ${c}: ${e}`);
        return -1;
    }
};

// ── the scripted player: recording form fakes + chat capture ─────────────────────────
const forms = [], formErrors = [], chats = [];
let answers = [], missedAnswers = 0;
/** Does RawMessage m contain {translate: key} anywhere? */
function hasKey(m, key) {
    if (!m || typeof m !== "object") return false;
    if (m.translate === key) return true;
    if (m.with && hasKey(m.with, key)) return true;
    return Array.isArray(m.rawtext) && m.rawtext.some((x) => hasKey(x, key));
}
function recordForm(kind, f, player) {
    const rec = { kind, player: player?.name, title: f._title, body: f._body, buttons: f._buttons, fields: f._fields, b1: f._b1, b2: f._b2 };
    forms.push(rec);
    out({ test: currentTest, form: rec }); // tests/e2e/render_forms.mjs turns these into forms-*.md
    // the real show() can't run in read-only mode (before-events, command callbacks): a write tells
    try {
        world.setDynamicProperty("vcams_test:rw", system.currentTick);
    } catch (e) {
        formErrors.push(`show() of ${kind} called in read-only mode: ${e}`);
    }
    // texts the engine would reject when showing (RawMessageError): the action bar parses them too
    for (const m of [rec.title, rec.body, ...(rec.buttons ?? []).map((b) => b.text), rec.b1, rec.b2, ...(rec.fields ?? []).map((x) => x.label)]) {
        if (m === undefined) continue;
        try {
            player.onScreenDisplay.setActionBar(m);
        } catch (e) {
            formErrors.push(`RawMessage rejected: ${JSON.stringify(m).slice(0, 160)}: ${e}`);
        }
    }
    const a = answers.shift();
    let r;
    try {
        r = a ? a(rec) : undefined;
    } catch (e) {
        info("form answer failed", String(e));
    }
    if (a && r === undefined) missedAnswers++;
    return Promise.resolve(r ?? { canceled: true, cancelationReason: "UserClosed" });
}
/** The same builder call on the real class (never shown): catches content the real builders reject. */
function shadow(f, method, args) {
    try {
        f._real[method](...args);
    } catch (e) {
        formErrors.push(`${method}(${JSON.stringify(args).slice(0, 200)}): ${e}`);
    }
}
class FakeAction {
    constructor() { this._buttons = []; this._real = new RealActionFormData(); }
    title(t) { shadow(this, "title", [t]); this._title = t; return this; }
    body(b) { shadow(this, "body", [b]); this._body = b; return this; }
    button(text, icon) { shadow(this, "button", icon === undefined ? [text] : [text, icon]); this._buttons.push({ text, icon }); return this; }
    show(p) { return recordForm("action", this, p); }
}
class FakeModal {
    constructor() { this._fields = []; this._real = new RealModalFormData(); }
    title(t) { shadow(this, "title", [t]); this._title = t; return this; }
    textField(label, placeholder, o) {
        shadow(this, "textField", o === undefined ? [label, placeholder] : [label, placeholder, o]);
        this._fields.push({ type: "text", label, placeholder, def: o?.defaultValue });
        return this;
    }
    toggle(label, o) { shadow(this, "toggle", o === undefined ? [label] : [label, o]); this._fields.push({ type: "toggle", label }); return this; }
    submitButton(t) { shadow(this, "submitButton", [t]); return this; }
    show(p) { return recordForm("modal", this, p); }
}
class FakeMessage {
    constructor() { this._real = new RealMessageFormData(); }
    title(t) { shadow(this, "title", [t]); this._title = t; return this; }
    body(b) { shadow(this, "body", [b]); this._body = b; return this; }
    button1(t) { shadow(this, "button1", [t]); this._b1 = t; return this; }
    button2(t) { shadow(this, "button2", [t]); this._b2 = t; return this; }
    show(p) { return recordForm("message", this, p); }
}
const FAKE_UI = { ActionFormData: FakeAction, ModalFormData: FakeModal, MessageFormData: FakeMessage };

// chat: wrap Player.prototype.sendMessage (SimulatedPlayer extends Player); proven by a probe
const CHAT = { ok: false, orig: undefined };
function captureChat(on) {
    try {
        if (on && !CHAT.orig) {
            const orig = Player.prototype.sendMessage;
            Player.prototype.sendMessage = function (m) {
                try { chats.push({ player: this.name, message: m, test: currentTest }); } catch { /* */ }
                return orig.call(this, m);
            };
            CHAT.orig = orig;
            CHAT.ok = false;
        } else if (!on && CHAT.orig) {
            Player.prototype.sendMessage = CHAT.orig;
            CHAT.orig = undefined;
        }
    } catch (e) {
        info("chat capture not possible", String(e));
        CHAT.ok = false;
    }
}
function proveChat(p) {
    const n = chats.length;
    try { p.sendMessage({ translate: "vcams_test.probe" }); } catch { /* */ }
    CHAT.ok = chats.length === n + 1;
    return CHAT.ok;
}
const chatWith = (from, name, key) => chats.slice(from).filter((c) => c.player === name && hasKey(c.message, key));
function scriptedStart() {
    useFormClasses(FAKE_UI);
    captureChat(true);
}
function scriptedEnd() {
    useFormClasses(undefined);
    captureChat(false);
}

// answers to the forms, in order
const press = (key) => (rec) => {
    const i = (rec.buttons ?? []).findIndex((b) => hasKey(b.text, key));
    return i < 0 ? undefined : { canceled: false, selection: i };
};
const pressAt = (i) => (rec) => (rec.kind === "action" && i < rec.buttons.length ? { canceled: false, selection: i } : undefined);
const typeIn = (text) => (rec) => (rec.kind === "modal" ? { canceled: false, formValues: [text] } : undefined);
const confirmYes = (rec) => (rec.kind === "message" ? { canceled: false, selection: 1 } : undefined); // button2
const busy = () => ({ canceled: true, cancelationReason: "UserBusy" });
/** Start something that opens forms, answer them in order, return what was shown; left = answers not used. */
async function drive(start, script) {
    answers = [...script];
    const from = forms.length, errs = formErrors.length, missed0 = missedAnswers;
    await start();
    await waitFor(() => answers.length === 0, 80, 1);
    await sleep(10);
    const left = answers.length + (missedAnswers - missed0);
    answers = [];
    return { shown: forms.slice(from), left, errors: formErrors.slice(errs) };
}
void pressAt; void typeIn; void confirmYes; void busy; // used by the add-on's own tests later

// ── tests ──────────────────────────────────────────────────────────────────────
test("startup", async () => {
    check("add-on initialised", M.isReady());
    info("dimension id", dim.id);
}, { nocheats: true });

test("commands: registered for operators, no cheats needed", async () => {
    check("every /vcams: command needs GameDirectors and works without cheats", COMMAND_DEFS.length > 0 &&
        COMMAND_DEFS.every((d) => d.permissionLevel === CommandPermissionLevel.GameDirectors && d.cheatsRequired === false && d.name.startsWith("vcams:")),
        COMMAND_DEFS.map((d) => [d.name, d.permissionLevel, d.cheatsRequired]));
    const r = cmd("vcams:status");
    check("the server console can run /vcams:status", (r?.successCount ?? 0) > 0, r?.successCount);
}, { nocheats: true });

test("player V1: an operator's /vcams:status shows the status page; a Member is refused", async () => {
    scriptedStart();
    try {
        const host = spawnSim("vcams_host", 4, 16), guest = spawnSim("vcams_guest", 8, 16);
        await sleep(10);
        makeOperator(host);
        check("chat capture works (the chat checks below are real)", proveChat(host));
        check("isAdmin: the host yes, the guest (a Member) no", M.isAdmin(host) && !M.isAdmin(guest),
            { host: [host.playerPermissionLevel, host.commandPermissionLevel], guest: [guest.playerPermissionLevel, guest.commandPermissionLevel] });
        const r = await drive(async () => { runAs(host, "vcams:status"); }, [press("vcams.status.ok")]);
        check("V1 the host sees the status page", r.shown.length === 1 && hasKey(r.shown[0].title, "vcams.status.title") &&
            hasKey(r.shown[0].body, "vcams.status.version") && hasKey(r.shown[0].body, "vcams.status.uptime"), r.shown);
        check("V1 every scripted answer reached its form", r.left === 0, r.left);
        check("V1 the real server-ui builders accept the content, shown outside read-only mode", r.errors.length === 0, r.errors);
        const c0 = chats.length, f0 = forms.length;
        const n = runAs(guest, "vcams:status");
        await sleep(5);
        check("V1 a Member's /vcams:status is refused by the add-on's own check (script-run commands bypass the engine's)", n <= 0 && forms.length === f0, n);
        if (CHAT.ok) check("V1 …and the Member is told «only operators»", chatWith(c0, guest.name, "vcams.cmd.no_access").length === 1, chats.slice(c0));
        if (NOCHEATS) info("V1 note", "cheats are OFF on this server; whether a REAL player can type the command needs a real client: run.sh --bots");
    } finally {
        scriptedEnd();
        removeSims();
    }
}, { nocheats: true });

// ── V-Cams blocks and items (stage 0b, docs/DESIGN.md) ───────────────────────────
const CAM = "vcams:v_cam", MONITOR = "vcams:v_monitor", TABLET = "vcams:v_tablet";
const FACES = ["north", "south", "east", "west", "up", "down"], DIRS = ["north", "south", "east", "west"];
const states = (b) => { try { return b?.permutation?.getAllStates(); } catch { return undefined; } };

test("blocks: V-Cam and V-Monitor load; every placement state is kept", async () => {
    for (const id of [CAM, MONITOR]) check(`block type ${id} exists`, !!BlockTypes.get(id));
    for (const id of [CAM, MONITOR, TABLET]) check(`item type ${id} exists`, !!ItemTypes.get(id), id);
    const bad = [];
    let x = 40;
    for (const f of FACES) for (const d of DIRS) {
        const b = dim.getBlock({ x: x++, y: Y + 2, z: 30 });
        b.setPermutation(BlockPermutation.resolve(CAM, { "minecraft:block_face": f, "minecraft:cardinal_direction": d }));
        const s = states(dim.getBlock(b.location));
        if (s?.["minecraft:block_face"] !== f || s?.["minecraft:cardinal_direction"] !== d) bad.push({ f, d, s });
    }
    check("V-Cam keeps all 24 block_face × cardinal_direction states", bad.length === 0, bad.slice(0, 3));
    const m = dim.getBlock({ x: 70, y: Y + 2, z: 30 });
    m.setPermutation(BlockPermutation.resolve(MONITOR, { "minecraft:cardinal_direction": "east", "vcams:screen": true }));
    check("V-Monitor keeps cardinal_direction and the screen state", states(dim.getBlock(m.location))?.["vcams:screen"] === true &&
        states(dim.getBlock(m.location))?.["minecraft:cardinal_direction"] === "east", states(dim.getBlock(m.location)));
    cmd("fill 40 -58 30 70 -58 30 air");
});

test("blocks: a player places the camera on a wall, a floor and a ceiling, and the monitor on a floor", async () => {
    // fixtures: a wall block (z 24) and a ceiling block for the sim at z 21, facing south (yaw 0)
    cmd("fill 48 -60 24 60 -57 24 stone");
    cmd("setblock 58 -58 23 stone");
    const place = async (sim, item, target, face, faceLoc) => {
        sim.setItem(new ItemStack(item, 4), 0, true);
        sim.lookAtBlock(target);
        await sleep(2);
        const ok = sim.useItemInSlotOnBlock(0, target, face, faceLoc);
        await sleep(3);
        try { sim.stopInteracting(); } catch { /* */ }
        await sleep(4);
        return ok;
    };
    try {
        let s = spawnSim("vcams_builder1", 50, 20);
        await place(s, CAM, { x: 50, y: FLOOR_Y, z: 22 }, Direction.Up, { x: 0.5, y: 1, z: 0.5 });
        let b = dim.getBlock({ x: 50, y: Y, z: 22 });
        check("floor: the camera stands on the floor and looks at the player (block_face up, cardinal north)",
            b?.typeId === CAM && states(b)?.["minecraft:block_face"] === "up" && states(b)?.["minecraft:cardinal_direction"] === "north",
            { type: b?.typeId, s: states(b) });
        s = spawnSim("vcams_builder2", 54, 21);
        await place(s, CAM, { x: 54, y: Y + 1, z: 24 }, Direction.North, { x: 0.5, y: 0.5, z: 0 });
        b = dim.getBlock({ x: 54, y: Y + 1, z: 23 });
        check("wall: the camera hangs on the wall's north face and looks north (block_face north)",
            b?.typeId === CAM && states(b)?.["minecraft:block_face"] === "north", { type: b?.typeId, s: states(b) });
        s = spawnSim("vcams_builder3", 58, 20);
        await place(s, CAM, { x: 58, y: -58, z: 23 }, Direction.Down, { x: 0.5, y: 0, z: 0.5 });
        b = dim.getBlock({ x: 58, y: -59, z: 23 });
        check("ceiling: the camera hangs under a block (block_face down, cardinal north)",
            b?.typeId === CAM && states(b)?.["minecraft:block_face"] === "down" && states(b)?.["minecraft:cardinal_direction"] === "north",
            { type: b?.typeId, s: states(b) });
        s = spawnSim("vcams_builder4", 62, 20);
        await place(s, MONITOR, { x: 62, y: FLOOR_Y, z: 22 }, Direction.Up, { x: 0.5, y: 1, z: 0.5 });
        b = dim.getBlock({ x: 62, y: Y, z: 22 });
        check("floor: the monitor's screen faces the player (cardinal north)",
            b?.typeId === MONITOR && states(b)?.["minecraft:cardinal_direction"] === "north" && states(b)?.["vcams:screen"] === false,
            { type: b?.typeId, s: states(b) });
        await place(s, MONITOR, { x: 60, y: Y + 1, z: 24 }, Direction.North, { x: 0.5, y: 0.5, z: 0 });
        b = dim.getBlock({ x: 60, y: Y + 1, z: 23 });
        check("wall: the monitor can't be hung on a wall (placement_filter: tops only)", b?.typeId !== MONITOR, { type: b?.typeId });
        // breaking drops the add-on's item (replace_block_item), not something else
        s = spawnSim("vcams_breaker", 50, 20);
        s.setItem(new ItemStack("minecraft:iron_pickaxe", 1), 0, true);
        s.lookAtBlock({ x: 50, y: Y, z: 22 });
        await sleep(2);
        const broke = s.breakBlock({ x: 50, y: Y, z: 22 }, Direction.Up);
        const gone = await waitFor(() => dim.getBlock({ x: 50, y: Y, z: 22 })?.typeId === "minecraft:air", 60, 2);
        const itemsNear = (x, z) => dim.getEntities({ type: "minecraft:item", location: { x: x + 0.5, y: Y, z: z + 0.5 }, maxDistance: 4 })
            .map((e) => e.getComponent("minecraft:item")?.itemStack?.typeId).filter(Boolean);
        const drop = await waitFor(() => { const d = itemsNear(50, 22); return d.length ? d : undefined; }, 60, 5);
        info("break by a survival sim", { broke, gone: !!gone, block: dim.getBlock({ x: 50, y: Y, z: 22 })?.typeId, drop, mode: s.getGameMode() });
        // the same block broken by /setblock … destroy (drops what a player's break would drop)
        dim.getBlock({ x: 52, y: Y, z: 22 }).setPermutation(BlockPermutation.resolve(CAM, { "minecraft:block_face": "up" }));
        cmd("setblock 52 -60 22 air destroy");
        const drop2 = await waitFor(() => { const d = itemsNear(52, 22); return d.length ? d : undefined; }, 40, 5);
        info("break by /setblock destroy", { drop2 });
        check("a camera broken by a survival player is gone and drops a V-Cam", !!gone && drop?.includes(CAM) === true, { drop, broke, gone: !!gone });
        check("…and /setblock … destroy drops a V-Cam too", drop2?.includes(CAM) === true, drop2);
    } finally {
        removeSims();
        cmd("fill 46 -61 18 64 -56 26 air");
        cmd("fill 46 -61 18 64 -61 26 grass_block");
        cmd("kill @e[type=item]");
    }
});

test("blocks: pistons don't move a camera or a monitor (minecraft:movable immovable)", async () => {
    // piston facing_direction 4 pushes toward +x (playbook §3); a redstone block behind powers it
    const cases = [[CAM, { "minecraft:block_face": "up", "minecraft:cardinal_direction": "north" }, 6], [MONITOR, { "minecraft:cardinal_direction": "north" }, 10]];
    try {
        for (const [id, st, z] of cases) {
            dim.getBlock({ x: 71, y: Y, z }).setPermutation(BlockPermutation.resolve(id, st));
            cmd(`setblock 70 ${Y} ${z} piston ["facing_direction"=4]`);
            cmd(`setblock 69 ${Y} ${z} redstone_block`);
        }
        await sleep(20);
        for (const [id, , z] of cases) {
            const here = dim.getBlock({ x: 71, y: Y, z })?.typeId, next = dim.getBlock({ x: 72, y: Y, z })?.typeId;
            check(`${id}: a powered piston leaves it in place`, here === id && next === "minecraft:air", { here, next });
        }
    } finally {
        cmd("fill 69 -60 6 73 -60 10 air");
    }
});

async function runAll(filter) {
    results.length = 0;
    NOCHEATS = !!filter?.startsWith("#nocheats");
    if (NOCHEATS) filter = filter.slice("#nocheats".length).trim() || undefined; // run.sh --nocheats
    try {
        await setupWorld();
    } catch (e) {
        out({ test: "setup", check: "setup", pass: false, detail: String(e) });
        out({ done: true, passed: 0, failed: 1 });
        return;
    }
    let ran = 0;
    for (const t of TESTS) {
        if (filter ? !filter.split(",").some((f) => t.name.includes(f.trim())) : NOCHEATS && !t.nocheats) continue;
        ran++;
        currentTest = t.name;
        out({ test: t.name, start: true, tick: system.currentTick });
        try { await t.fn(); } catch (e) { check("no exception", false, `${e}\n${e?.stack ?? ""}`); }
    }
    removeSims();
    if (!ran) {
        currentTest = "selection";
        check("at least one test matched the selection", false, { filter, nocheats: NOCHEATS });
    }
    const failed = results.filter((r) => !r.pass);
    out({ done: true, passed: results.length - failed.length, failed: failed.length, failures: failed.map((f) => `${f.test} :: ${f.check}`) });
}

// Persistence across a server restart (run.sh restarts the container between A and B).
const PERSIST = "vcams_test:persist";
async function persistA() {
    results.length = 0;
    currentTest = "persist (before restart)";
    await setupWorld();
    world.setDynamicProperty(PERSIST, JSON.stringify({ tick: system.currentTick }));
    check("state saved", true);
    out({ done: true, phase: "A", passed: results.filter((r) => r.pass).length, failed: results.filter((r) => !r.pass).length });
}
async function persistB() {
    results.length = 0;
    currentTest = "persist (after restart)";
    dim = world.getDimension("overworld");
    const saved = JSON.parse(String(world.getDynamicProperty(PERSIST) ?? "null"));
    check("phase A data present", saved);
    check("system.currentTick continued after the restart", saved && system.currentTick > saved.tick, { saved, now: system.currentTick });
    out({ done: true, phase: "B", passed: results.filter((r) => r.pass).length, failed: results.filter((r) => !r.pass).length });
}
async function smoke() {
    results.length = 0;
    currentTest = "smoke";
    await setupWorld();
    check("add-on initialised", M.isReady());
    check("commands registered", COMMAND_DEFS.length > 0, COMMAND_DEFS.map((d) => d.name));
    out({ done: true, phase: "smoke", passed: results.filter((r) => r.pass).length, failed: results.filter((r) => !r.pass).length });
}

// ── hooks for the real-client bots ────────────────────────────────────────────
const botReply = (id, obj) => console.warn("VCAMS_BOT " + JSON.stringify({ id, ...obj }));
async function botHook(req) {
    dim = world.getDimension("overworld");
    const p = req.name ? world.getPlayers({ name: req.name })[0] : undefined;
    if (req.name && !p) return { error: `no player ${req.name}` };
    switch (req.op) {
        case "setup": await setupWorld(); return { ok: true };
        case "player": return { perm: p.playerPermissionLevel, cmd: p.commandPermissionLevel, loc: p.location, admin: M.isAdmin(p) };
        case "wait": await sleep(req.ticks ?? 20); return { tick: system.currentTick };
        default: return { error: `unknown op ${req.op}` };
    }
}

system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id === "vcams_test:bot") {
        let req;
        try { req = JSON.parse(ev.message ?? "{}"); } catch (e) { botReply(-1, { error: String(e) }); return; }
        botHook(req).then((r) => botReply(req.id, r)).catch((e) => botReply(req.id, { error: String(e) }));
    } else if (ev.id === "vcams_test:run") runAll(ev.message?.trim() || undefined);
    else if (ev.id === "vcams_test:persist_a") persistA().catch((e) => out({ error: String(e) }));
    else if (ev.id === "vcams_test:persist_b") persistB().catch((e) => out({ error: String(e) }));
    else if (ev.id === "vcams_test:smoke") smoke().catch((e) => out({ error: String(e) }));
});

console.warn("VCAMS_E2E_LOADED");
