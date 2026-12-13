// End-to-end tests, run inside a headless BDS (tests/e2e/run.sh). One JSON line per result:
//   VCAMS_E2E {"test":…,"check":…,"pass":…,"detail":…}   forms: {"test":…,"form":{…}}   and {"done":true,…} at the end.
// Triggered from the console: scriptevent vcams_test:run [filter] | vcams_test:run #nocheats [filter] |
// vcams_test:persist_a | vcams_test:persist_b | vcams_test:smoke.
// `#nocheats` alone runs the tests registered with { nocheats: true } (run.sh --nocheats, a cheats-off server).
// The bot runner (tests/e2e/bot/run_bots.mjs) uses vcams_test:bot {"id":N,"op":…} → VCAMS_BOT {…}.
// Patterns and their reasons: skill bedrock-addon-pipeline, references/pipeline.md §10–§12.
import { world, system, GameMode, CommandPermissionLevel, Player, ScreenDisplay, Dimension, BlockTypes, ItemTypes, BlockPermutation, ItemStack, Direction, HudElement, HudVisibility, InputPermissionCategory, Camera, InputInfo } from "@minecraft/server";
import { camKey, monKey } from "./cams.js";
import { ActionFormData as RealActionFormData, ModalFormData as RealModalFormData, MessageFormData as RealMessageFormData } from "@minecraft/server-ui";
import * as gt from "@minecraft/server-gametest";
import { __internals as M } from "./main.js";
import { useFormClasses } from "./forms.js";
import { REGISTERED as COMMAND_DEFS } from "./commands.js";
import { defaults as settingsDefaults } from "./settings.js";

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
/** For cleanups of things that may not exist (no log line). → successCount, 0 on failure. */
function cmdQuiet(c, d = dim) {
    try { return d.runCommand(c)?.successCount ?? 0; } catch { return 0; }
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
// the bottom line (ScreenDisplay.setActionBar: not per player — the checks slice from their own start and filter by
// content; proven by proveBars like the chat) and the add-on's ticking-area commands (Dimension.runCommand: no probe —
// the checks that read them need captured commands, so a broken capture fails them)
const bars = [], areaCmds = [], camCalls = [];
const WRAP = { bar: undefined, cmd: undefined, cam: undefined, ok: false };
function captureBarsAndAreas(on) {
    try {
        if (on && !WRAP.bar) {
            const ob = ScreenDisplay.prototype.setActionBar, oc = Dimension.prototype.runCommand;
            ScreenDisplay.prototype.setActionBar = function (m, ...rest) {
                try { if (["vcams.view.bar", "vcams.view.connecting", "vcams.view.time_warning", "vcams.view.no_signal_cam", "vcams.view.hurt", "vcams_test.probe"].some((k) => hasKey(m, k))) bars.push({ message: m, tick: system.currentTick }); } catch { /* */ }
                return ob.call(this, m, ...rest);
            };
            Dimension.prototype.runCommand = function (c, ...rest) {
                try { if (String(c).startsWith("tickingarea")) areaCmds.push({ c: String(c), tick: system.currentTick }); } catch { /* */ }
                return oc.call(this, c, ...rest);
            };
            const os = Camera.prototype.setCamera;
            Camera.prototype.setCamera = function (preset, opts, ...rest) {
                try {
                    const l = opts?.location;
                    // where the free camera goes, and whether the block it looks from is loaded at that moment
                    if (l) camCalls.push({ loc: l, rot: opts.rotation, tick: system.currentTick, loaded: !!dim.getBlock({ x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) }) });
                } catch { /* */ }
                return os.call(this, preset, opts, ...rest);
            };
            WRAP.bar = ob;
            WRAP.cmd = oc;
            WRAP.cam = os;
            WRAP.ok = false;
        } else if (!on && WRAP.bar) {
            ScreenDisplay.prototype.setActionBar = WRAP.bar;
            Dimension.prototype.runCommand = WRAP.cmd;
            if (WRAP.cam) Camera.prototype.setCamera = WRAP.cam;
            WRAP.bar = WRAP.cmd = WRAP.cam = undefined;
        }
    } catch (e) {
        info("bar/command capture not possible", String(e));
    }
}
/** Prove the bottom-line capture on a real player object (like proveChat). */
function proveBars(p) {
    const n = bars.length;
    try { p.onScreenDisplay.setActionBar({ translate: "vcams_test.probe" }); } catch { /* */ }
    WRAP.ok = bars.length === n + 1;
    return WRAP.ok;
}
/** The JSON of a bar or chat message (lang keys and their arguments, e.g. an owner's name). */
const json = (m) => JSON.stringify(m ?? "");
function scriptedStart() {
    useFormClasses(FAKE_UI);
    captureChat(true);
    captureBarsAndAreas(true);
}
function scriptedEnd() {
    useFormClasses(undefined);
    captureChat(false);
    captureBarsAndAreas(false);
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
    const ANY = ["vcams:exit", "vcams:book"];
    check("every /vcams: command works without cheats; /vcams:exit and /vcams:book are for anyone, the rest need GameDirectors", COMMAND_DEFS.length > 0 &&
        COMMAND_DEFS.every((d) => d.cheatsRequired === false && d.name.startsWith("vcams:") &&
            d.permissionLevel === (ANY.includes(d.name) ? CommandPermissionLevel.Any : CommandPermissionLevel.GameDirectors)),
        COMMAND_DEFS.map((d) => [d.name, d.permissionLevel, d.cheatsRequired]));
    check("/vcams:cameras replaced /vcams:list (the alias «list» is the vanilla /list)", COMMAND_DEFS.some((d) => d.name === "vcams:cameras") &&
        !COMMAND_DEFS.some((d) => d.name === "vcams:list"), COMMAND_DEFS.map((d) => d.name));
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
        check("V1 …and the Member is told «only operators»", CHAT.ok && chatWith(c0, guest.name, "vcams.cmd.no_access").length === 1, chats.slice(c0));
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
        // the same block broken by /setblock … destroy (drops what a player's break would drop) — the first drop removed,
        // so only this one can be found
        cmd("kill @e[type=item]");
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

// ── V-Cams engine: registry, lists, the view (docs/v0.1-SPEC.md §8) ──────────────────────
const E = () => M.engine._;
const OW = "minecraft:overworld";
const enabled = (p, c) => { try { return p.inputPermissions.isPermissionCategoryEnabled(InputPermissionCategory[c]); } catch (e) { return String(e); } };
const hidden = (p, el) => { try { return p.onScreenDisplay.isForcedHidden(HudElement[el]); } catch (e) { return String(e); } };
/** A simulated player 2 blocks north of floor spot (x, z), facing south, puts `item` on its top face. */
async function placeOnFloor(sim, item, x, z) {
    sim.teleport({ x: x + 0.5, y: Y, z: z - 1.5 }, { dimension: dim, rotation: { x: 0, y: 0 } });
    await sleep(4); // let the teleport land before looking and using (a second placement in a row failed without it)
    for (let attempt = 0; attempt < 3; attempt++) {
        sim.setItem(new ItemStack(item, 4), 0, true);
        sim.lookAtBlock({ x, y: FLOOR_Y, z });
        await sleep(3);
        sim.useItemInSlotOnBlock(0, { x, y: FLOOR_Y, z }, Direction.Up, { x: 0.5, y: 1, z: 0.5 });
        await sleep(3);
        try { sim.stopInteracting(); } catch { /* */ }
        await sleep(4);
        if (dim.getBlock({ x, y: Y, z })?.typeId === item) return true;
        info("placement retry", { item, x, z, attempt, found: dim.getBlock({ x, y: Y, z })?.typeId });
    }
    return false;
}
function cleanEngineArea() {
    cmd("fill 8 -60 0 38 -56 14 air");
    cmd("kill @e[type=item]");
}

test("cams: placing registers a camera (owner, number, placement states); breaking and /setblock unregister it", async () => {
    try {
        const a = spawnSim("vcams_owner", 12, 2);
        await sleep(5);
        await placeOnFloor(a, CAM, 12, 4);
        await placeOnFloor(a, CAM, 16, 4);
        const k1 = camKey(OW, 12, Y, 4), k2 = camKey(OW, 16, Y, 4);
        const r1 = E().cams.get(k1), r2 = E().cams.get(k2);
        check("both cameras registered to the placer with numbers 1 and 2", r1?.o === String(a.id) && r1?.on === a.name && r1?.n === 1 && r2?.n === 2, { r1, r2 });
        check("the record keeps the placement states (a far camera's pose)", r1?.f === "up" && r1?.d === "north", r1);
        check("one world dynamic property per camera", typeof world.getDynamicProperty(k1) === "string", world.getDynamicProperty(k1));
        a.setItem(new ItemStack("minecraft:iron_pickaxe", 1), 0, true);
        a.teleport({ x: 12.5, y: Y, z: 2.5 }, { dimension: dim, rotation: { x: 0, y: 0 } });
        a.lookAtBlock({ x: 12, y: Y, z: 4 });
        await sleep(2);
        a.breakBlock({ x: 12, y: Y, z: 4 }, Direction.Up);
        await waitFor(() => dim.getBlock({ x: 12, y: Y, z: 4 })?.typeId === "minecraft:air", 60, 2);
        await sleep(2);
        check("breaking unregisters it and deletes its property", !E().cams.has(k1) && world.getDynamicProperty(k1) === undefined, { has: E().cams.has(k1) });
        await placeOnFloor(a, CAM, 20, 4);
        check("the next camera takes the smallest free number (1)", E().cams.get(camKey(OW, 20, Y, 4))?.n === 1, E().cams.get(camKey(OW, 20, Y, 4)));
        cmd("setblock 16 -60 4 air");
        await waitFor(() => !E().cams.has(k2), 140, 10);
        check("a camera removed by /setblock is unregistered by the poll (seen gone twice)", !E().cams.has(k2));
        // an explosion: blockExplode unregisters it in the same tick the block goes (the poll needs two readings ≥ 3 apart)
        const tx = 88, tz = 6, kt = camKey(OW, tx, Y, tz);
        dim.getBlock({ x: tx, y: Y, z: tz }).setPermutation(BlockPermutation.resolve(CAM, { "minecraft:block_face": "up", "minecraft:cardinal_direction": "north" }));
        E().register(dim.getBlock({ x: tx, y: Y, z: tz }), a);
        cmd(`summon tnt ${tx} ${Y} ${tz + 1}`);
        const gone = await waitFor(() => dim.getBlock({ x: tx, y: Y, z: tz })?.typeId !== CAM, 160, 1);
        const sameTick = E().cams.has(kt);
        await sleep(2); // after-events come at the end of the tick; the poll needs two readings ≥ 3 ticks apart
        check("an explosion unregisters the camera within 2 ticks (blockExplode: the poll can't be that fast)", !!gone && !E().cams.has(kt),
            { gone: !!gone, registeredInTheSameTick: sameTick, registered: E().cams.has(kt) });
        cmd(`fill ${tx - 5} -63 ${tz - 5} ${tx + 5} -62 ${tz + 5} dirt`);
        cmd(`fill ${tx - 5} -61 ${tz - 5} ${tx + 5} -61 ${tz + 5} grass_block`);
        cmd(`fill ${tx - 5} -60 ${tz - 5} ${tx + 5} -56 ${tz + 5} air`);
        cmd("kill @e[type=item]");
    } finally {
        removeSims();
        cleanEngineArea();
        for (const k of [...E().cams.keys()]) if (k.includes("|-60|4") || k.includes("|88|-60|6")) E().unregister(k);
    }
});

test("cams: «this camera faces a block» only for blocks that hide the view (not grass, glass, a carpet or air)", async () => {
    scriptedStart();
    const placed = [];
    try {
        const s = spawnSim("vcams_facer", 60, 22);
        await sleep(5);
        check("chat capture works (the checks below are real)", proveChat(s));
        // [the block in front, face, cardinal direction, warn?]: floor cameras look toward `dir`, wall cameras away from the wall
        const cases = [
            ["stone", "up", "north", true], ["short_grass", "up", "north", false], ["glass", "up", "north", false],
            ["white_carpet", "up", "north", false], ["air", "up", "north", false], ["stone", "north", "north", true],
            ["smooth_stone_double_slab", "up", "north", true], ["sea_lantern", "up", "north", true],
            ["copper_bars", "up", "north", false], ["copper_grate", "up", "north", false],
        ];
        for (let i = 0; i < cases.length; i++) {
            const [front, face, dir, warn] = cases[i];
            const x = 46 + i * 3, z = 26;
            cmd(`setblock ${x} ${Y} ${z - 1} ${front}`); // north of the camera: where both mounts look here
            const there = dim.getBlock({ x, y: Y, z: z - 1 })?.typeId;
            check(`setup: ${front} in front`, there === `minecraft:${front}`, there);
            const loc = { x, y: Y, z };
            dim.getBlock(loc).setPermutation(BlockPermutation.resolve(CAM, { "minecraft:block_face": face, "minecraft:cardinal_direction": dir }));
            placed.push(loc);
            const c0 = chats.length;
            E().register(dim.getBlock(loc), s);
            const got = chatWith(c0, s.name, "vcams.cam.blocked").length === 1;
            check(`a ${face === "up" ? "floor" : "wall"} camera facing ${front}: ${warn ? "warns" : "no warning"}`, CHAT.ok && got === warn, { front, got });
        }
    } finally {
        scriptedEnd();
        removeSims();
        for (const loc of placed) {
            E().unregister(camKey(OW, loc.x, loc.y, loc.z));
            cmd(`setblock ${loc.x} ${loc.y} ${loc.z} air`);
            cmd(`setblock ${loc.x} ${loc.y} ${loc.z - 1} air`);
        }
    }
});

test("lists: the tablet shows your own cameras (operators: all); a monitor shows its owner's cameras to anyone", async () => {
    scriptedStart();
    try {
        const a = spawnSim("vcams_alice", 10, 8), b = spawnSim("vcams_bob", 24, 8), c = spawnSim("vcams_carl", 32, 8);
        await sleep(5);
        makeOperator(b);
        await placeOnFloor(a, CAM, 10, 10);
        await placeOnFloor(b, CAM, 24, 10);
        await placeOnFloor(a, MONITOR, 14, 10);
        const monK = monKey(OW, 14, Y, 10);
        check("the monitor is registered to its placer", E().mons.get(monK)?.on === a.name, E().mons.get(monK));
        let r = await drive(async () => M.engine.openTablet(a), []);
        const ta = r.shown[0];
        check("Alice's tablet: her one camera, titled V-Tablet", ta && hasKey(ta.title, "V-Tablet") && ta.buttons.length === 1 && hasKey(ta.buttons[0].text, "vcams.cam.name"), ta);
        r = await drive(async () => M.engine.openTablet(b), []);
        const tb = r.shown[0];
        const textHas = (m, str) => JSON.stringify(m ?? "").includes(str);
        check("Bob (operator): his tablet lists his own camera and ends with an «All cameras» button",
            tb?.buttons.length === 2 && hasKey(tb.buttons[0].text, "vcams.cam.name") && hasKey(tb.buttons[1].text, "vcams.list.all_title"), tb?.buttons);
        r = await drive(async () => M.engine.openTablet(b), [press("vcams.list.all_title")]);
        const all = r.shown[1];
        check("Bob's «All cameras»: his own plainly, Alice's marked with her name (leftovers of other runs may add more)",
            hasKey(all?.title, "vcams.list.all_title") && all.buttons.some((x) => !hasKey(x.text, "vcams.cam.name_owner") && hasKey(x.text, "vcams.cam.name")) &&
            all.buttons.some((x) => hasKey(x.text, "vcams.cam.name_owner") && textHas(x.text, a.name)), all?.buttons?.length);
        // a second tablet use while the first list is still pending opens nothing more
        const f2 = forms.length;
        answers = [];
        M.engine.openTablet(a);
        M.engine.openTablet(a);
        await sleep(5);
        check("a double use opens one list, not two (busy guard)", forms.length - f2 === 1, forms.length - f2);
        r = await drive(async () => M.engine.openTablet(c), []);
        const tc = r.shown[0];
        check("Carl (no cameras): the empty hint and one Close button", tc && hasKey(tc.body, "vcams.list.empty_own") && tc.buttons.length === 1 && hasKey(tc.buttons[0].text, "vcams.list.close"), tc);
        r = await drive(async () => M.engine.openMonitor(c, monK), []);
        const tm = r.shown[0];
        check("Carl at Alice's monitor: Alice's camera only, the title names her", tm && hasKey(tm.title, "vcams.list.monitor_title") && tm.buttons.length === 1 &&
            json(tm.title).includes(a.name) && hasKey(tm.buttons[0].text, "vcams.cam.name"), tm);
        check("the real server-ui builders accept every list", r.errors.length === 0, r.errors);
        // the engine paths a real client takes: a tap on the monitor, the tablet used in the air
        const f0 = forms.length;
        c.lookAtBlock({ x: 14, y: Y, z: 10 });
        await sleep(2);
        try { c.interactWithBlock({ x: 14, y: Y, z: 10 }, Direction.Up); } catch (e) { info("interactWithBlock", String(e)); }
        await sleep(10);
        info("a simulated tap on the monitor opened a form", forms.length > f0);
        const f1 = forms.length;
        c.setItem(new ItemStack(TABLET, 1), 0, true);
        try { c.useItemInSlot(0); } catch (e) { info("useItemInSlot", String(e)); }
        await sleep(10);
        info("a simulated tablet use in the air opened a form", forms.length > f1);
    } finally {
        scriptedEnd();
        removeSims();
        cleanEngineArea();
        for (const k of [...E().cams.keys(), ...E().mons.keys()]) if (k.includes("|-60|10")) E().unregister(k);
    }
});

test("view: picking a camera locks the player and hides the HUD; jump, damage and a broken camera end it and restore everything", async () => {
    scriptedStart();
    try {
        const v = spawnSim("vcams_viewer", 26, 2);
        await sleep(5);
        check("chat and bottom-line capture work (the checks below are real)", proveChat(v) && proveBars(v));
        await placeOnFloor(v, CAM, 26, 4);
        await placeOnFloor(v, CAM, 30, 4);
        const k1 = camKey(OW, 26, Y, 4), k2 = camKey(OW, 30, Y, 4);
        v.teleport({ x: 28.5, y: Y, z: 1.5 }, { dimension: dim });
        await sleep(2);
        const before = { Movement: enabled(v, "Movement"), Jump: enabled(v, "Jump"), Sneak: enabled(v, "Sneak"), Camera: enabled(v, "Camera") };
        await drive(async () => M.engine.openTablet(v), [pressAt(0)]);
        await sleep(3);
        const s = E().viewing.session(v.id);
        check("V2 picking camera 1 starts the view on it", s?.cam === k1, s);
        check("V2 Movement, Jump and Sneak are locked; the camera rotation is not", enabled(v, "Movement") === false && enabled(v, "Jump") === false &&
            enabled(v, "Sneak") === false && enabled(v, "Camera") === true, { before, now: { M: enabled(v, "Movement"), J: enabled(v, "Jump"), S: enabled(v, "Sneak"), C: enabled(v, "Camera") } });
        check("V2 the HUD is hidden except the touch controls", hidden(v, "Hotbar") === true && hidden(v, "TouchControls") === false,
            { hotbar: hidden(v, "Hotbar"), touch: hidden(v, "TouchControls") });
        check("V2 the view marker records what was locked", JSON.parse(String(v.getDynamicProperty(E().MARKER) ?? "{}")).locked?.length === 3, v.getDynamicProperty(E().MARKER));
        const lastBar = () => [...bars].reverse().find((x) => hasKey(x.message, "vcams.view.bar"))?.message;
        const nums = (m) => (m?.with?.rawtext ?? []).slice(1).map((x) => x.text);
        check("V2 the bottom line says «1 of 2»", JSON.stringify(nums(lastBar())) === JSON.stringify(["1", "2"]), lastBar());
        M.engine.stepView(v, +1);
        check("V2 next camera (sneak / stick)", E().viewing.session(v.id)?.cam === k2, E().viewing.session(v.id));
        check("V2 …and the line says «2 of 2»", JSON.stringify(nums(lastBar())) === JSON.stringify(["2", "2"]), lastBar());
        M.engine.endView(v.id, "jump");
        check("V2 jump ends the view: controls, HUD and marker restored", !E().viewing.isViewing(v.id) && enabled(v, "Movement") === true &&
            enabled(v, "Sneak") === true && hidden(v, "Hotbar") === false && v.getDynamicProperty(E().MARKER) === undefined,
            { m: enabled(v, "Movement"), hud: hidden(v, "Hotbar"), marker: v.getDynamicProperty(E().MARKER) });
        await drive(async () => M.engine.openTablet(v), [pressAt(0)]);
        await sleep(3);
        const c0 = chats.length;
        v.applyDamage(1);
        await waitFor(() => !E().viewing.isViewing(v.id), 20, 1);
        check("V3 damage ends the view and restores the controls", !E().viewing.isViewing(v.id) && enabled(v, "Movement") === true, E().viewing.session(v.id));
        check("V3 …and says why", CHAT.ok && chatWith(c0, v.name, "vcams.exit.damage").length === 1, chats.slice(c0));
        await drive(async () => M.engine.openTablet(v), [pressAt(1)]);
        await sleep(3);
        check("V4 viewing camera 2 again", E().viewing.session(v.id)?.cam === k2);
        const c1 = chats.length;
        cmd("setblock 30 -60 4 air");
        await waitFor(() => !E().viewing.isViewing(v.id), 40, 2);
        check("V4 the camera removed under the viewer ends the view («signal lost»)", !E().viewing.isViewing(v.id) && enabled(v, "Movement") === true);
        check("V4 …and says the camera is gone", CHAT.ok && chatWith(c1, v.name, "vcams.exit.camera_gone").length === 1, chats.slice(c1));
        await waitFor(() => !E().cams.has(k2), 120, 5); // the poll unregisters it: two readings ≥ 3 ticks apart
        check("V4 …and the poll unregisters it", !E().cams.has(k2));
        // V4b: another player breaks the camera under the viewer: playerBreakBlock unregisters it and ends the view at once
        const breaker = spawnSim("vcams_breaker", 24, 2);
        await sleep(5);
        await drive(async () => M.engine.openTablet(v), [pressAt(0)]);
        await sleep(3);
        const w4 = E().viewing.session(v.id)?.cam === k1;
        const c4 = chats.length;
        breaker.setItem(new ItemStack("minecraft:iron_pickaxe", 1), 0, true);
        breaker.teleport({ x: 26.5, y: Y, z: 2.5 }, { dimension: dim, rotation: { x: 0, y: 0 } });
        breaker.lookAtBlock({ x: 26, y: Y, z: 4 });
        await sleep(2);
        breaker.breakBlock({ x: 26, y: Y, z: 4 }, Direction.Up);
        const broke = await waitFor(() => dim.getBlock({ x: 26, y: Y, z: 4 })?.typeId !== CAM, 60, 1);
        await sleep(2); // the after-event comes at the end of the tick; the poll needs two readings ≥ 3 ticks apart
        check("V4b a camera broken by another player under its viewer: unregistered within 2 ticks (playerBreakBlock) and the view ends", w4 && !!broke &&
            !E().cams.has(k1) && !E().viewing.isViewing(v.id), { w4, broke: !!broke, reg: E().cams.has(k1), viewing: E().viewing.isViewing(v.id) });
        check("V4b …with «the camera is gone»", CHAT.ok && chatWith(c4, v.name, "vcams.exit.camera_gone").length === 1, chats.slice(c4));
        // V4c: unregistering a camera ends its views by itself — checked in one synchronous step, so the 10-tick check
        // (which would also end the view) can't be what passes it
        const loc3 = { x: 22, y: Y, z: 4 }, k3 = camKey(OW, loc3.x, loc3.y, loc3.z);
        dim.getBlock(loc3).setPermutation(BlockPermutation.resolve(CAM, { "minecraft:block_face": "up", "minecraft:cardinal_direction": "north" }));
        E().register(dim.getBlock(loc3), v);
        await drive(async () => M.engine.openTablet(v), [pressAt(0)]);
        await sleep(3);
        const w4c = E().viewing.session(v.id)?.cam === k3;
        const c4c = chats.length;
        E().unregister(k3);
        check("V4c unregistering a watched camera ends the view at once, with «the camera is gone»", w4c && !E().viewing.isViewing(v.id) &&
            CHAT.ok && chatWith(c4c, v.name, "vcams.exit.camera_gone").length === 1, { w4c, viewing: E().viewing.isViewing(v.id) });
    } finally {
        scriptedEnd();
        removeSims();
        cleanEngineArea();
        for (const k of [...E().cams.keys()]) if (k.includes("|-60|4")) E().unregister(k);
    }
});

test("far camera: an area gates the view, two viewers share it, it goes with the last; a full pool or a full world = no area", async () => {
    const pool = E().viewing.pool, budget0 = pool.budget;
    const lim0 = E().viewing.farLimit, warn0 = E().viewing.farWarn;
    const farLoc = { x: 400, y: Y, z: 4 }, far2 = { x: 480, y: Y, z: 4 };
    // a block 2 chunks from each camera: only our radius-2 area loads it (the test's own radius-1 areas never did), so
    // seeing it loaded proves that our area — not a leftover of e2e_far1/e2e_far2 — loaded the camera
    const ring1 = { x: 440, y: Y, z: 4 }, ring2 = { x: 520, y: Y, z: 4 };
    const foreign = [];
    // a run that died inside this test leaves its areas in the reused world: they would fill its ticking-area slots
    for (let i = 0; i < 9; i++) cmdQuiet(`tickingarea remove e2e_foreign_${i}`);
    cmdQuiet("tickingarea remove e2e_far1");
    cmdQuiet("tickingarea remove e2e_far2");
    scriptedStart();
    try {
        cmd("tickingarea add circle 400 -60 4 1 e2e_far1 true");
        cmd("tickingarea add circle 480 -60 4 1 e2e_far2 true");
        await waitFor(() => dim.getBlock(farLoc) && dim.getBlock(far2), 200, 10);
        const a = spawnSim("vcams_far_a", 30, 12), b = spawnSim("vcams_far_b", 32, 12);
        await sleep(5);
        check("chat and bottom-line capture work (the checks below are real)", proveChat(a) && proveChat(b) && proveBars(a));
        makeOperator(b); // b watches a's cameras through the operators' "all" scope
        const near1 = { x: 416, y: Y, z: 4 }; // the chunk next to farLoc's: an area around farLoc covers it (F9)
        for (const loc of [farLoc, far2, near1]) {
            dim.getBlock(loc).setPermutation(BlockPermutation.resolve(CAM, { "minecraft:block_face": "up", "minecraft:cardinal_direction": "north" }));
            E().register(dim.getBlock(loc), a);
        }
        cmd("tickingarea remove e2e_far1");
        cmd("tickingarea remove e2e_far2");
        const fk1 = camKey(OW, farLoc.x, farLoc.y, farLoc.z), fk2 = camKey(OW, far2.x, far2.y, far2.z), fk3 = camKey(OW, near1.x, near1.y, near1.z);
        M.engine.startView(a, [fk1, fk2], 0, { kind: "tablet" }, "own");
        check("F1 a far camera gets a ticking area (vcams_v1) before anything else", E().viewing.session(a.id)?.area === "vcams_v1" && pool.inUse() === 1, E().viewing.session(a.id));
        const cam0 = camCalls.length;
        const conf = await waitFor(() => E().viewing.session(a.id)?.confirmed, 200, 5);
        check("F1 …and is confirmed once the server has the camera's chunk", !!conf, E().viewing.session(a.id));
        await sleep(2);
        const reveal = camCalls.slice(cam0).filter((c) => Math.abs(c.loc.x - 400.5) < 1e-6 && Math.abs(c.loc.z - 4.1) < 1e-6);
        check("F1 …then the free camera goes to the lens (400.5, -59.4, 4.1), pitch 8, yaw 180, once, with the camera's block loaded",
            reveal.length === 1 && Math.abs(reveal[0].loc.y - -59.4) < 1e-6 && reveal[0].rot?.x === 8 && reveal[0].rot?.y === 180 && reveal[0].loaded,
            camCalls.slice(cam0));
        check("F1 …loaded by our area (radius 2: a chunk the test's own areas never reached)", !!await waitFor(() => dim.getBlock(ring1), 200, 5));
        M.engine.startView(b, [fk1], 0, { kind: "tablet" }, "all");
        check("F1 a second viewer of the same camera shares the area", E().viewing.session(b.id)?.area === "vcams_v1" && pool.inUse() === 1, E().viewing.session(b.id));
        M.engine.endView(a.id, "jump");
        check("F1 the area stays while someone still watches", pool.inUse() === 1);
        M.engine.endView(b.id, "jump");
        check("F1 …and goes with the last viewer", pool.inUse() === 0);
        pool.budget = 1;
        M.engine.startView(a, [fk1], 0, { kind: "tablet" }, "own");
        const c2 = chats.length;
        M.engine.startView(b, [fk2], 0, { kind: "tablet" }, "all");
        check("F2 the pool is full: no view for another far camera", !E().viewing.isViewing(b.id) && pool.inUse() === 1, E().viewing.session(b.id));
        check("F2 …and the player is told that too many far cameras are watched (not that the world is full)", CHAT.ok && chatWith(c2, b.name, "vcams.exit.pool_full").length === 1, chats.slice(c2));
        M.engine.endView(a.id, "jump");
        // BDS refuses re-adding a name in the tick it was removed (retail walk): with one name, removed just now, the add
        // waits 2 ticks — and never runs if its viewer left meanwhile (the unit tests: another free name is preferred)
        M.engine.startView(a, [fk2], 0, { kind: "tablet" }, "own");
        check("F4 a just-removed name: the view waits for its deferred add", E().viewing.session(a.id)?.area === "vcams_v1" && E().viewing.session(a.id)?.confirmed === false, E().viewing.session(a.id));
        const conf2 = await waitFor(() => E().viewing.session(a.id)?.confirmed, 200, 5);
        check("F4 …which then loads the camera's chunk", !!conf2, E().viewing.session(a.id));
        check("F4 …by our area (radius 2)", !!await waitFor(() => dim.getBlock(ring2), 200, 5));
        M.engine.endView(a.id, "jump");
        M.engine.startView(a, [fk1], 0, { kind: "tablet" }, "own"); // deferred again…
        M.engine.endView(a.id, "jump"); // …and the viewer leaves before it runs
        await sleep(4);
        check("F4 a deferred add whose viewer left never runs (no leaked area)", cmdQuiet("tickingarea remove vcams_v1") === 0);
        // the world's own limit (10 ticking areas, e2e_area is one): eight foreign areas leave V-Cams one slot…
        for (let i = 0; i < 8; i++) {
            if (cmdQuiet(`tickingarea add circle ${2000 + i * 64} -60 0 1 e2e_foreign_${i} false`) > 0) foreign.push(`e2e_foreign_${i}`);
        }
        pool.budget = budget0;
        M.engine.startView(a, [fk1, fk2], 0, { kind: "tablet" }, "own");
        check("F3 setup: V-Cams takes the world's last slot", E().viewing.session(a.id)?.area === "vcams_v1", { foreign: foreign.length, s: E().viewing.session(a.id) });
        // F5: a switch to another far camera when the world has no slot for a new area moves the viewer's own one
        const k5 = areaCmds.length;
        M.engine.stepView(a, +1);
        const s5 = E().viewing.session(a.id);
        check("F5 a full world: the switch moves the viewer's own area (no new slot needed)", s5?.cam === fk2 && s5?.area === "vcams_v1" && pool.inUse() === 1, s5);
        await sleep(4);
        const moved = areaCmds.slice(k5).map((x) => x.c);
        check("F5 …the area is re-added around the new camera (480), 2 ticks after its removal", moved.includes("tickingarea remove vcams_v1") &&
            moved.some((c) => c.startsWith("tickingarea add circle 480 ") && c.endsWith(" vcams_v1 false")), moved);
        const conf5 = await waitFor(() => E().viewing.session(a.id)?.confirmed, 200, 5);
        check("F5 …the moved area loads the new camera", !!conf5, E().viewing.session(a.id));
        check("F5 …and exists in the world (the deferred re-add ran)", cmdQuiet("tickingarea remove vcams_v1") > 0);
        M.engine.endView(a.id, "jump");
        pool.budget = 1;
        await sleep(1);
        // …which a ninth area takes while a deferred add waits
        if (cmdQuiet(`tickingarea add circle ${2000 + 8 * 64} -60 0 1 e2e_foreign_8 false`) > 0) foreign.push("e2e_foreign_8");
        info("foreign ticking areas added", foreign.length);
        const c3 = chats.length;
        M.engine.startView(a, [fk1], 0, { kind: "tablet" }, "own");
        const waited = E().viewing.isViewing(a.id);
        await sleep(4);
        check("F3 a deferred add the world refuses ends the view", waited && !E().viewing.isViewing(a.id) && pool.inUse() === 0, { waited, s: E().viewing.session(a.id), inUse: pool.inUse() });
        check("F3 …with «no signal: the world's ticking areas are all taken»", CHAT.ok && chatWith(c3, a.name, "vcams.exit.no_area").length === 1, chats.slice(c3));
        pool.budget = budget0;
        const c4 = chats.length;
        M.engine.startView(a, [fk1], 0, { kind: "tablet" }, "own");
        check("F3 the world refuses the area: no view, no phantom slot in the pool", !E().viewing.isViewing(a.id) && pool.inUse() === 0, { viewing: E().viewing.session(a.id), inUse: pool.inUse() });
        check("F3 …and says so", CHAT.ok && chatWith(c4, a.name, "vcams.exit.no_area").length === 1, chats.slice(c4));
        // F7 (owner decision 10): a far view closes after 10 minutes in a row, warned 30 s before — shortened here
        for (const n of foreign.splice(0)) cmdQuiet(`tickingarea remove ${n}`);
        await sleep(2);
        E().viewing.farLimit = 400;
        E().viewing.farWarn = 300;
        const c7 = chats.length;
        M.engine.startView(b, [fk1, fk2], 0, { kind: "command" }, "all");
        check("F7 setup: a far view has a clock", E().viewing.session(b.id)?.farSince != null, E().viewing.session(b.id));
        await waitFor(() => chatWith(c7, b.name, "vcams.view.time_warning_chat").length > 0, 150, 5);
        check("F7 the warning comes before the limit, once, and the view goes on", CHAT.ok &&
            chatWith(c7, b.name, "vcams.view.time_warning_chat").length === 1 && E().viewing.isViewing(b.id), chats.slice(c7));
        // a switch to the other far camera keeps the clock — and the warning stays the bottom line once it is shown
        const b7 = bars.length;
        M.engine.stepView(b, +1);
        await waitFor(() => E().viewing.session(b.id)?.confirmed, 200, 2);
        const after7 = bars.slice(b7).map((x) => x.message).filter((m) => !hasKey(m, "vcams.view.connecting"));
        check("F7 after a switch the bottom line is still the warning, never the plain line", WRAP.ok && E().viewing.isViewing(b.id) &&
            after7.length > 0 && after7.every((m) => hasKey(m, "vcams.view.time_warning")), after7.map(json));
        await waitFor(() => !E().viewing.isViewing(b.id), 350, 5);
        check("F7 the limit ends the view and frees the area", !E().viewing.isViewing(b.id) && pool.inUse() === 0 &&
            enabled(b, "Movement") === true, pool.inUse());
        check("F7 …and says so", CHAT.ok && chatWith(c7, b.name, "vcams.exit.time_limit").length === 1, chats.slice(c7));
        check("F7 one warning in all (the switch didn't warn again)", CHAT.ok && chatWith(c7, b.name, "vcams.view.time_warning_chat").length === 1,
            chatWith(c7, b.name, "vcams.view.time_warning_chat").length);
        E().viewing.farLimit = lim0;
        E().viewing.farWarn = warn0;
        // F8: a view still connecting gets the loop's checks too (here: a de-op) and keeps «Connecting…» on the bottom line
        E().test.holdConfirm = true;
        const b8 = bars.length, c8 = chats.length;
        M.engine.startView(b, [fk2], 0, { kind: "command" }, "all");
        await sleep(45); // past a bottom-line refresh (every 40 ticks)
        const s8 = E().viewing.session(b.id);
        const conn = bars.slice(b8).filter((x) => hasKey(x.message, "vcams.view.connecting")).length;
        check("F8 a connecting view keeps «Connecting…» on the bottom line (refreshed)", WRAP.ok && s8?.confirmed === false && conn >= 2,
            { confirmed: s8?.confirmed, connecting: conn });
        // F8b: a «no signal» notice during the connection ends after 60 ticks — then «Connecting…» again, not another line
        M.engine.startView(a, [fk2], 0, { kind: "tablet" }, "own"); // a shares b's area: b can't move it
        pool.budget = 0; // and no free name either: the switch gets «no signal»
        E().viewing.session(b.id).list.push(fk1); // a second camera that needs another area
        M.engine.stepView(b, +1);
        E().viewing.session(b.id).retried = true; // no re-add during the wait below: it would leave a per-name trace for F9
        const noSig = bars.slice(b8).some((x) => hasKey(x.message, "vcams.view.no_signal_cam"));
        M.engine.endView(a.id, "jump"); // a only had to share the area at the switch; its own bottom lines would mix in
        const nb = bars.length;
        await sleep(110); // the notice lasts 60 ticks; refreshes every 40
        // b watches a's camera as a guest: its lines carry the owner's name (the capture isn't per player)
        const later = bars.slice(nb).map((x) => x.message).filter((m) => hasKey(m, "vcams.cam.name_owner"));
        check("F8b after a «no signal» notice, a connecting view shows «Connecting…» again", WRAP.ok && noSig && E().viewing.session(b.id)?.cam === fk2 &&
            later.length > 0 && hasKey(later.at(-1), "vcams.view.connecting"), { noSig, last: later.at(-1) ?? null });
        pool.budget = budget0;
        E().viewing.session(b.id).waitFrom = system.currentTick; // keep it from giving up while the de-op is checked
        b.commandPermissionLevel = CommandPermissionLevel.Any;
        await waitFor(() => !E().viewing.isViewing(b.id), 20, 1);
        check("F8 …and a de-op still ends it (the 10-tick check runs for connecting views)", !E().viewing.isViewing(b.id) &&
            CHAT.ok && chatWith(c8, b.name, "vcams.exit.deop").length === 1, chats.slice(c8));
        makeOperator(b);
        // F9: two viewers waiting on one shared area: one re-add, at the place the area was added for
        M.engine.startView(a, [fk1], 0, { kind: "tablet" }, "own");
        M.engine.startView(b, [fk3], 0, { kind: "command" }, "all");
        const area9 = E().viewing.session(a.id)?.area;
        check("F9 setup: the second viewer shares the first one's area", !!area9 && E().viewing.session(b.id)?.area === area9 && pool.inUse() === 1,
            { a: E().viewing.session(a.id)?.area, b: E().viewing.session(b.id)?.area });
        for (const sim of [a, b]) E().viewing.session(sim.id).confirmed = false; // both still waiting (the hold keeps it)
        const k9 = areaCmds.length;
        for (const sim of [a, b]) E().viewing.session(sim.id).waitFrom -= 100; // both have waited 100 ticks for the chunk
        await sleep(15);
        const re = areaCmds.slice(k9).map((x) => x.c);
        check("F9 one re-add for both viewers waiting on one area", re.filter((c) => c === `tickingarea remove ${area9}`).length === 1 &&
            re.filter((c) => c.startsWith("tickingarea add ")).length === 1, re);
        // the place: now only the second viewer (camera 416) is due — its re-add must still go around 400
        for (const sim of [a, b]) E().viewing.session(sim.id).waitFrom = system.currentTick;
        await sleep(105); // past the one-re-add-per-area gap (100 ticks)
        const sb = E().viewing.session(b.id);
        sb.retried = false;
        sb.waitFrom = system.currentTick - 100;
        const k9b = areaCmds.length;
        await sleep(15);
        const re2 = areaCmds.slice(k9b).map((x) => x.c);
        check("F9 a re-add goes around the place the area was added for (400), not the waiting viewer's camera (416)",
            re2.some((c) => c.startsWith("tickingarea add circle 400 ")) && !re2.some((c) => c.startsWith("tickingarea add circle 416 ")), re2);
        E().test.holdConfirm = false;
        M.engine.endView(a.id, "jump");
        M.engine.endView(b.id, "jump");
        await sleep(3);
        // F6: a viewer who leaves (disconnects) while watching a far camera takes the area with them
        M.engine.startView(a, [fk1], 0, { kind: "tablet" }, "own");
        const n6 = E().viewing.session(a.id)?.area;
        check("F6 watching a far camera again", !!n6 && pool.inUse() === 1, E().viewing.session(a.id));
        a.remove();
        await waitFor(() => pool.inUse() === 0, 40, 1);
        await sleep(3);
        check("F6 the viewer left: the session and the pool slot are gone", !E().viewing.isViewing(a.id) && pool.inUse() === 0, pool.inUse());
        check("F6 …and the world's ticking area is removed", !!n6 && cmdQuiet(`tickingarea remove ${n6}`) === 0, n6);
    } finally {
        scriptedEnd();
        pool.budget = budget0;
        E().viewing.farLimit = lim0;
        E().viewing.farWarn = warn0;
        E().test.holdConfirm = false;
        for (const n of foreign) cmdQuiet(`tickingarea remove ${n}`);
        removeSims();
        for (const k of [...E().cams.keys()]) if (k.includes("|400|") || k.includes("|480|") || k.includes("|416|")) E().unregister(k);
        cmdQuiet("tickingarea remove e2e_far1");
        cmdQuiet("tickingarea remove e2e_far2");
    }
});

test("view exits: the monitor screen, /vcams:release, game-mode change, another dimension, death", async () => {
    scriptedStart();
    try {
        const v = spawnSim("vcams_exits", 10, 12);
        await sleep(5);
        await placeOnFloor(v, CAM, 10, 14);
        await placeOnFloor(v, MONITOR, 13, 14);
        const monK = monKey(OW, 13, Y, 14);
        const screen = () => states(dim.getBlock({ x: 13, y: Y, z: 14 }))?.["vcams:screen"];
        const watch = async () => {
            await drive(async () => M.engine.openMonitor(v, monK), [pressAt(0)]);
            await sleep(3);
            return E().viewing.isViewing(v.id);
        };
        check("V5 watching through a monitor turns its screen on", await watch() && screen() === true, screen());
        cmd(`vcams:release ${v.name}`);
        await waitFor(() => !E().viewing.isViewing(v.id), 20, 1);
        check("V5 /vcams:release (console) ends the view; the screen goes off", !E().viewing.isViewing(v.id) && screen() === false && enabled(v, "Movement") === true, screen());
        check("V6 watching again", await watch());
        v.setGameMode(GameMode.Creative);
        await waitFor(() => !E().viewing.isViewing(v.id), 20, 1);
        check("V6 a game-mode change ends the view", !E().viewing.isViewing(v.id) && enabled(v, "Movement") === true);
        v.setGameMode(GameMode.Survival);
        await sleep(5); // the game-mode change event arrives a tick later: it must not end the next view
        check("V7 watching again", await watch());
        try {
            v.teleport({ x: 0.5, y: 100, z: 0.5 }, { dimension: world.getDimension("minecraft:nether") });
            await waitFor(() => !E().viewing.isViewing(v.id), 60, 2);
            check("V7 going to another dimension ends the view", !E().viewing.isViewing(v.id));
        } finally {
            v.teleport({ x: 10.5, y: Y, z: 12.5 }, { dimension: dim });
            await sleep(10);
        }
        check("V8 watching again", await watch());
        v.kill();
        await waitFor(() => !E().viewing.isViewing(v.id), 20, 1);
        check("V8 death ends the view; the marker stays until the respawn", !E().viewing.isViewing(v.id) && v.getDynamicProperty(E().MARKER) !== undefined);
        try { v.respawn(); } catch (e) { info("respawn", String(e)); }
        await sleep(10);
        check("V8 the respawn restores the controls and the HUD, and deletes the marker", enabled(v, "Movement") === true &&
            hidden(v, "Hotbar") === false && v.getDynamicProperty(E().MARKER) === undefined, { m: enabled(v, "Movement"), hud: hidden(v, "Hotbar") });
        // V9: a player who had hidden the touch controls gets them for the view (the only way out on touch) and back after
        await sleep(5);
        v.onScreenDisplay.setHudVisibility(HudVisibility.Hide, [HudElement.TouchControls, HudElement.Health]);
        check("V9 watching again", await watch());
        check("V9 hidden touch controls are shown for the view", hidden(v, "TouchControls") === false && hidden(v, "Hotbar") === true,
            { touch: hidden(v, "TouchControls"), hotbar: hidden(v, "Hotbar") });
        M.engine.endView(v.id, "jump");
        check("V9 …and hidden again after it; what the player had hidden stays hidden, the rest comes back",
            hidden(v, "TouchControls") === true && hidden(v, "Health") === true && hidden(v, "Hotbar") === false,
            { touch: hidden(v, "TouchControls"), health: hidden(v, "Health"), hotbar: hidden(v, "Hotbar") });
        v.onScreenDisplay.setHudVisibility(HudVisibility.Reset, [HudElement.TouchControls, HudElement.Health]);
        // V10: a lethal hit while watching: handled like a death (world effects only, the marker kept until the respawn)
        await sleep(5);
        check("V10 watching again", await watch());
        E().test.lastExit = null;
        v.applyDamage(1000);
        await waitFor(() => !E().viewing.isViewing(v.id), 20, 1);
        check("V10 a lethal hit ends the view as at death: the marker stays until the respawn", !E().viewing.isViewing(v.id) &&
            v.getDynamicProperty(E().MARKER) !== undefined, v.getDynamicProperty(E().MARKER));
        info("V10 the event that ended the view (critique spike C4)", E().test.lastExit);
        check("V10 …ended by the hit itself (entityHurt sees the player dead), not by a later death event", E().test.lastExit?.reason === "damage", E().test.lastExit);
        try { v.respawn(); } catch (e) { info("respawn", String(e)); }
        await sleep(10);
        check("V10 the respawn restores the controls and the HUD, and deletes the marker", enabled(v, "Movement") === true &&
            hidden(v, "Hotbar") === false && v.getDynamicProperty(E().MARKER) === undefined);
    } finally {
        scriptedEnd();
        removeSims();
        cleanEngineArea();
        for (const k of [...E().cams.keys(), ...E().mons.keys()]) if (k.includes("|-60|14")) E().unregister(k);
    }
});

test("exit by command and stale answers: /vcams:exit by the viewer; a monitor broken while its list is open starts nothing", async () => {
    scriptedStart();
    try {
        const v = spawnSim("vcams_cmdexit", 20, 12), g = spawnSim("vcams_guest2", 24, 12);
        await sleep(5);
        check("chat and bottom-line capture work (the checks below are real)", proveChat(g) && proveBars(g));
        await placeOnFloor(v, CAM, 20, 14);
        const monPlaced = await placeOnFloor(v, MONITOR, 23, 14);
        const monK = monKey(OW, 23, Y, 14);
        check("setup: the monitor is placed and registered", monPlaced && E().mons.has(monK));
        const b1 = bars.length;
        await drive(async () => M.engine.openTablet(v), [pressAt(0)]);
        await sleep(3);
        check("X1 watching", E().viewing.isViewing(v.id));
        const ownBar = bars.slice(b1).filter((b) => hasKey(b.message, "vcams.view.bar")).at(-1);
        check("Q3 an owner's own camera: the bottom line names no owner", WRAP.ok && !!ownBar && !hasKey(ownBar.message, "vcams.cam.name_owner"),
            ownBar?.message ?? null);
        const n = runAs(v, "vcams:exit");
        await waitFor(() => !E().viewing.isViewing(v.id), 20, 1);
        check("X1 /vcams:exit ends the caller's own view and gives the controls back", n > 0 && !E().viewing.isViewing(v.id) && enabled(v, "Movement") === true, n);
        const c0 = chats.length;
        // the guest answers the monitor's list only after the monitor was broken
        const x2 = await drive(async () => M.engine.openMonitor(g, monK), [(rec) => { E().unregister(monK); return pressAt(0)(rec); }]);
        await sleep(3);
        check("X2 the monitor broken while its list was open: no view", x2.shown.length === 1 && x2.left === 0 && !E().viewing.isViewing(g.id), { shown: x2.shown.length, left: x2.left });
        check("X2 …and the guest is told the monitor is gone", CHAT.ok && chatWith(c0, g.name, "vcams.exit.monitor_gone").length === 1, chats.slice(c0));
        // X3: an operator watching through «All cameras» who is de-opped leaves within the 10-tick check
        makeOperator(g);
        await drive(async () => M.engine.openAll(g), [pressAt(0)]);
        await sleep(3);
        const x3 = E().viewing.isViewing(g.id);
        const c3 = chats.length;
        g.commandPermissionLevel = CommandPermissionLevel.Any;
        await waitFor(() => !E().viewing.isViewing(g.id), 30, 1);
        check("X3 a de-opped operator's «All cameras» view ends", x3 && !E().viewing.isViewing(g.id) && enabled(g, "Movement") === true, { x3 });
        check("X3 …and says why", CHAT.ok && chatWith(c3, g.name, "vcams.exit.deop").length === 1, chats.slice(c3));
        // X4: a monitor broken under its viewer (by a command: the poll notices it) ends the view
        const mon2 = await placeOnFloor(v, MONITOR, 26, 14);
        const monK2 = monKey(OW, 26, Y, 14);
        const b4 = bars.length;
        await drive(async () => M.engine.openMonitor(g, monK2), [pressAt(0)]);
        await sleep(3);
        const x4 = mon2 && E().viewing.session(g.id)?.source?.key === monK2;
        await sleep(45); // a refresh of the bottom line (every 40 ticks)
        const guestBar = bars.slice(b4).filter((b) => hasKey(b.message, "vcams.view.bar")).at(-1);
        check("Q3 a guest's bottom line names the camera's owner («Camera 1 ∙ owner ∙ 1 of 1»)", WRAP.ok && !!guestBar &&
            hasKey(guestBar.message, "vcams.cam.name_owner") && json(guestBar.message).includes(v.name),
            guestBar?.message ?? bars.slice(-3).map((b) => b.message));
        const c4 = chats.length;
        cmd("setblock 26 -60 14 air");
        await waitFor(() => !E().viewing.isViewing(g.id), 160, 5);
        check("X4 a monitor removed under its viewer ends the view (the poll: two readings)", x4 && !E().viewing.isViewing(g.id) && !E().mons.has(monK2), { x4, mon2 });
        check("X4 …and says the monitor is gone", CHAT.ok && chatWith(c4, g.name, "vcams.exit.monitor_gone").length === 1, chats.slice(c4));
    } finally {
        scriptedEnd();
        removeSims();
        cleanEngineArea();
        for (const k of [...E().cams.keys(), ...E().mons.keys()]) if (k.includes("|-60|14")) E().unregister(k);
    }
});

test("marker: a player still carrying the view marker gets exactly that restored; other locks are left alone", async () => {
    try {
        const r = spawnSim("vcams_marker", 36, 2);
        await sleep(5);
        r.inputPermissions.setPermissionCategory(InputPermissionCategory.Movement, false);
        r.inputPermissions.setPermissionCategory(InputPermissionCategory.Jump, false);
        r.setDynamicProperty(E().MARKER, JSON.stringify({ locked: ["Movement"], area: null })); // the first format
        E().restoreMarker(r);
        check("our lock (Movement) is restored, the marker is gone", enabled(r, "Movement") === true && r.getDynamicProperty(E().MARKER) === undefined);
        check("a lock we never set (Jump) is left alone", enabled(r, "Jump") === false);
        r.inputPermissions.setPermissionCategory(InputPermissionCategory.Jump, true);
        // the current format: {locked, hud, touch} — exactly what we hid comes back, nothing else
        r.inputPermissions.setPermissionCategory(InputPermissionCategory.Sneak, false);
        // the state a view leaves behind: Hotbar hidden by us, touch controls shown for the view, Health hidden by the player
        r.onScreenDisplay.setHudVisibility(HudVisibility.Hide, [HudElement.Hotbar, HudElement.Health]);
        r.onScreenDisplay.setHudVisibility(HudVisibility.Reset, [HudElement.TouchControls]);
        r.setDynamicProperty(E().MARKER, JSON.stringify({ locked: ["Sneak"], hud: [HudElement.Hotbar], touch: true }));
        E().restoreMarker(r);
        check("the current marker: our lock and our HUD element come back, the touch controls are hidden again as they were",
            enabled(r, "Sneak") === true && hidden(r, "Hotbar") === false && hidden(r, "TouchControls") === true && r.getDynamicProperty(E().MARKER) === undefined,
            { sneak: enabled(r, "Sneak"), hotbar: hidden(r, "Hotbar"), touch: hidden(r, "TouchControls") });
        check("a HUD element we never hid (Health) stays hidden", hidden(r, "Health") === true, hidden(r, "Health"));
        r.onScreenDisplay.setHudVisibility(HudVisibility.Reset, [HudElement.Health, HudElement.TouchControls]);
    } finally {
        removeSims();
    }
});

// ── the V-Book, settings and camera names (owner decisions 13–15, docs/DESIGN.md «Книга, настройки, названия камер») ──
const BOOK = "vcams:book";
const DEFAULTS = settingsDefaults();
const OPS = { name: "e2e" }; // applySettings(…, by): a change by «someone» (logged, stored)
const setSettings = (o) => M.engine.applySettings({ ...DEFAULTS, ...o }, OPS);
const books = (p) => {
    let n = 0;
    try {
        const inv = p.getComponent("minecraft:inventory").container;
        for (let i = 0; i < inv.size; i++) { const it = inv.getItem(i); if (it?.typeId === BOOK) n += it.amount; }
    } catch { /* */ }
    return n;
};
const bookStack = (p) => {
    try {
        const inv = p.getComponent("minecraft:inventory").container;
        for (let i = 0; i < inv.size; i++) { const it = inv.getItem(i); if (it?.typeId === BOOK) return it; }
    } catch { /* */ }
    return undefined;
};
/** A registered floor camera of player p at (x, Y, z), set straight into the world (no placement). */
function camFor(p, x, z, dir = "north") {
    const loc = { x, y: Y, z };
    dim.getBlock(loc).setPermutation(BlockPermutation.resolve(CAM, { "minecraft:block_face": "up", "minecraft:cardinal_direction": dir }));
    E().unregister(camKey(OW, x, Y, z));
    E().register(dim.getBlock(loc), p);
    return camKey(OW, x, Y, z);
}
function monFor(p, x, z) {
    const loc = { x, y: Y, z };
    dim.getBlock(loc).setPermutation(BlockPermutation.resolve(MONITOR, { "minecraft:cardinal_direction": "north" }));
    E().unregister(monKey(OW, x, Y, z));
    E().register(dim.getBlock(loc), p);
    return monKey(OW, x, Y, z);
}
/** Unregister and clear our blocks in x0..x1, z0..z1 (the row y = Y). */
function clearCams(x0, x1, z0, z1) {
    for (const k of [...E().cams.keys(), ...E().mons.keys()]) {
        const [, , x, y, z] = k.split("|").map((v, i) => (i >= 2 ? Number(v) : v));
        if (y === Y && x >= x0 && x <= x1 && z >= z0 && z <= z1) E().unregister(k);
    }
    cmdQuiet(`fill ${x0} ${Y} ${z0} ${x1} ${Y} ${z1} air`);
    cmdQuiet("kill @e[type=item]");
}
const pressText = (str) => (rec) => {
    const i = (rec.buttons ?? []).findIndex((b) => json(b.text).includes(str));
    return i < 0 ? undefined : { canceled: false, selection: i };
};

test("book: the V-Book item; /vcams:book for yourself once, for others only by operators; keepOnDeath; a full inventory", async () => {
    scriptedStart();
    try {
        check("the V-Book item type exists (stable item JSON, no experiment)", !!ItemTypes.get(BOOK));
        const m = spawnSim("vcams_bk_m", 66, 2), op = spawnSim("vcams_bk_op", 70, 2), x = spawnSim("vcams_bk_x", 74, 2);
        await sleep(5);
        makeOperator(op);
        check("chat capture works (the chat checks below are real)", proveChat(m) && proveChat(op));
        let c0 = chats.length;
        runAs(m, "vcams:book");
        await sleep(3);
        check("a Member's /vcams:book gives one V-Book, with «here it is»", books(m) === 1 && chatWith(c0, m.name, "vcams.book.got").length === 1, { n: books(m), chat: chats.slice(c0) });
        check("the given V-Book is kept on death", bookStack(m)?.keepOnDeath === true, bookStack(m)?.keepOnDeath);
        c0 = chats.length;
        runAs(m, "vcams:book");
        runAs(m, "vcams:book @s");
        await sleep(3);
        check("…typed again (also as @s): still one, «you already have a V-Book» twice", books(m) === 1 && chatWith(c0, m.name, "vcams.book.have").length === 2, chats.slice(c0));
        c0 = chats.length;
        m.getComponent("minecraft:inventory").container.clearAll();
        runAs(m, "vcams:book");
        await sleep(3);
        check("dropped and asked again within 30 s: no new book yet, «you can get another in …»", books(m) === 0 && chatWith(c0, m.name, "vcams.book.wait").length === 1, chats.slice(c0));
        M.book._.selfGivenAt.delete(m.id);
        runAs(m, "vcams:book");
        await sleep(3);
        check("…after the wait it comes", books(m) === 1);
        c0 = chats.length;
        const n = runAs(m, "vcams:book @a");
        await sleep(3);
        check("a Member's /vcams:book @a (others) is refused with «only operators»; nobody gets a book", n <= 0 && books(x) === 0 && books(op) === 0 &&
            chatWith(c0, m.name, "vcams.book.no_rights_other").length === 1, { n, x: books(x), op: books(op), chat: chats.slice(c0) });
        c0 = chats.length;
        runAs(op, `vcams:book "${x.name}"`);
        await sleep(3);
        check("an operator gives a V-Book to another player: «given to …» for the operator, «here it is» for the player",
            books(x) === 1 && chatWith(c0, op.name, "vcams.book.given_to").length === 1 && chatWith(c0, x.name, "vcams.book.got").length === 1, chats.slice(c0));
        c0 = chats.length;
        runAs(op, `vcams:book "${m.name}"`);
        await sleep(3);
        check("…to a player who has one: «already has a V-Book», nothing given", books(m) === 1 && chatWith(c0, op.name, "vcams.book.have_other").length === 1, chats.slice(c0));
        check("the server console needs a target: /vcams:book alone fails", (cmd("vcams:book")?.successCount ?? 0) === 0);
        const full = spawnSim("vcams_bk_full", 78, 2);
        await sleep(5);
        const inv = full.getComponent("minecraft:inventory").container;
        for (let i = 0; i < inv.size; i++) inv.setItem(i, new ItemStack("minecraft:dirt", 64));
        c0 = chats.length;
        runAs(full, "vcams:book");
        await sleep(3);
        check("a full inventory: no book, «free a slot and type /vcams:book again»", books(full) === 0 && chatWith(c0, full.name, "vcams.book.full_cmd").length === 1, chats.slice(c0));
    } finally {
        scriptedEnd();
        removeSims();
    }
});

test("book: the automatic V-Book at the first spawn — once, and with a full inventory as soon as a slot is free (K1)", async () => {
    scriptedStart();
    const B = M.book;
    try {
        B._.test.autoBook = true;
        const n = spawnSim("vcams_bk_new", 82, 2);
        await sleep(2);
        check("chat capture works (the chat checks below are real)", proveChat(n));
        const auto = await waitFor(() => books(n) === 1, 120, 5);
        info("C4: a simulated player's spawn gives the book by itself (playerSpawn with initialSpawn)", !!auto);
        if (!auto) B.autoGive(n); // sims may get no initialSpawn: the rest is checked through the same function
        await sleep(2);
        check("the new player has one V-Book, marked as given (player property)", books(n) === 1 && n.getDynamicProperty("vcams:book_given") === true,
            { n: books(n), marker: n.getDynamicProperty("vcams:book_given") });
        check("…with the welcome line", CHAT.ok && chats.some((c) => c.player === n.name && hasKey(c.message, "vcams.book.welcome")));
        const s = bookStack(n);
        if (s) n.getComponent("minecraft:inventory").container.clearAll();
        B.autoGive(n);
        await sleep(2);
        check("once only: after the book is gone, the automatic one doesn't come again (the marker)", books(n) === 0, books(n));
        B._.test.autoBook = false;
        const f = spawnSim("vcams_bk_auto_full", 86, 2);
        await sleep(5);
        const inv = f.getComponent("minecraft:inventory").container;
        for (let i = 0; i < inv.size; i++) inv.setItem(i, new ItemStack("minecraft:dirt", 64));
        await sleep(45); // the spawn's own timer (40 ticks) passes with no automatic book: only the retry can deliver it
        B._.test.autoBook = true;
        const c0 = chats.length;
        B.autoGive(f);
        B.autoGive(f);
        await sleep(2);
        check("a full inventory: no book yet, one «will come when a slot is free» line, the player waits", books(f) === 0 &&
            chatWith(c0, f.name, "vcams.book.full_auto").length === 1 && B._.pending.has(f.id) && f.getDynamicProperty("vcams:book_given") === undefined,
            { n: books(f), pending: B._.pending.has(f.id), chat: chats.slice(c0) });
        inv.setItem(5, undefined);
        const got = await waitFor(() => books(f) === 1, 50, 5); // one RETRY_EVERY (40 ticks) and a little
        check("a slot freed: the V-Book arrives by itself (retried every 40 ticks), with the welcome line, marked", !!got &&
            chatWith(c0, f.name, "vcams.book.welcome").length === 1 && f.getDynamicProperty("vcams:book_given") === true && !B._.pending.has(f.id));
        const h = spawnSim("vcams_bk_has", 90, 2);
        await sleep(5);
        h.getComponent("minecraft:inventory").container.addItem(new ItemStack(BOOK, 1));
        B.autoGive(h);
        await sleep(2);
        check("a player who already carries a V-Book gets no second one (and counts as given)", books(h) === 1 && h.getDynamicProperty("vcams:book_given") === true);
    } finally {
        B._.test.autoBook = false;
        scriptedEnd();
        removeSims();
    }
});

test("book: the pages — a Member 4 buttons, an operator 7; every page renders; «How it works» follows the settings", async () => {
    scriptedStart();
    try {
        const m = spawnSim("vcams_reader", 66, 6), op = spawnSim("vcams_reader_op", 70, 6);
        await sleep(5);
        makeOperator(op);
        const NEXT = "vcams.book.btn.next", BACK = "vcams.book.btn.back";
        let r = await drive(async () => M.book.openMain(m), [press("vcams.book.btn.how"), press(NEXT), press(NEXT), press(NEXT), press(BACK), press(BACK), press(BACK), press(BACK),
            press("vcams.book.btn.recipes"), press(BACK), press("vcams.book.btn.trouble"), press(BACK)]);
        const [main, h1, h2, h3, h4] = r.shown;
        check("a Member's main page: title V-Book, 4 buttons (how, my cameras, recipes, troubleshooting)", hasKey(main?.title, "V-Book") && main.buttons.length === 4 &&
            ["vcams.book.btn.how", "vcams.book.btn.mine", "vcams.book.btn.recipes", "vcams.book.btn.trouble"].every((k, i) => hasKey(main.buttons[i].text, k)), main?.buttons);
        check("«How it works»: 4 pages with their titles, Next/Back walk them", [h1, h2, h3, h4].every((f, i) => hasKey(f?.title, ["vcams.how.title.cam", "vcams.how.title.tablet", "vcams.how.title.view", "vcams.how.title.far"][i])),
            [h1, h2, h3, h4].map((f) => f?.title));
        check("…the defaults: monitor for everyone, damage ends the view, far views for 10 min, 4 places", hasKey(h2?.body, "vcams.how.monitor.all") && hasKey(h3?.body, "vcams.how.view.damage_on") &&
            hasKey(h4?.body, "vcams.how.far.limit") && json(h4?.body).includes('"10') && hasKey(h4?.body, "vcams.how.far.slots"));
        const rec = r.shown.find((f) => hasKey(f.title, "vcams.book.btn.recipes")), tr_ = r.shown.find((f) => hasKey(f.title, "vcams.book.btn.trouble"));
        check("the recipes page: all three items, the diamond, the letters, the game's own ingredient names, when each unlocks", rec && ["V-Cam", "V-Monitor", "V-Tablet", "item.diamond.name", "item.copper_ingot.name",
            "vcams.recipe.l.iron", "vcams.recipe.note", "vcams.recipe.unlock"].every((k) => hasKey(rec.body, k)), rec?.body && json(rec.body).slice(0, 300));
        check("the troubleshooting page: /vcams:exit, signal, places, a blocked view, unregistered cameras, the cheats message",
            tr_ && ["vcams.trouble.stuck", "vcams.trouble.signal", "vcams.trouble.full", "vcams.trouble.blocked", "vcams.trouble.unregistered", "vcams.trouble.cheats"].every((k) => hasKey(tr_.body, k)));
        check("every scripted answer reached its form; the real builders accept every page", r.left === 0 && r.errors.length === 0, { left: r.left, errors: r.errors });
        r = await drive(async () => M.book.openMain(op), []);
        check("an operator's main page: 7 buttons (+ settings, status and views, all cameras)", r.shown[0]?.buttons.length === 7 &&
            ["vcams.book.btn.settings", "vcams.book.btn.status", "vcams.book.btn.all"].every((k, i) => hasKey(r.shown[0].buttons[4 + i].text, k)), r.shown[0]?.buttons);
        setSettings({ farCams: "off", damageExit: "off", monitor: "owner", perPlayer: "10" });
        r = await drive(async () => M.book.openMain(m), [press("vcams.book.btn.how"), press(NEXT), press(NEXT), press(NEXT)]);
        const [, g1, g2, g3, g4] = r.shown;
        check("after the settings change the pages say so: a 10-camera limit, owner-only monitors, damage doesn't end it, far cameras off",
            hasKey(g1?.body, "vcams.how.cam.limit") && hasKey(g2?.body, "vcams.how.monitor.owner") && hasKey(g3?.body, "vcams.how.view.damage_off") &&
            hasKey(g4?.body, "vcams.how.far.off") && !hasKey(g4?.body, "vcams.how.far.limit"), [g1, g2, g3, g4].map((f) => f?.body && json(f.body).slice(0, 120)));
    } finally {
        M.engine.applySettings(DEFAULTS, OPS);
        scriptedEnd();
        removeSims();
    }
});

test("names: «My cameras» → the card → rename; the name in lists, the card, chat and the bottom line; rules, rights and races", async () => {
    scriptedStart();
    try {
        const a = spawnSim("vcams_namer", 66, 10), b = spawnSim("vcams_namer_b", 70, 10), op = spawnSim("vcams_namer_op", 74, 10);
        await sleep(5);
        makeOperator(op);
        check("chat and bottom-line capture work", proveChat(a) && proveChat(b) && proveBars(a));
        const k = camFor(a, 68, 12);
        let r = await drive(async () => M.book.openMain(a), [press("vcams.book.btn.mine"), pressAt(0), press("vcams.card.btn.rename"), typeIn("Front door")]);
        const [, list, card, modal, card2] = r.shown;
        check("«My cameras» lists the camera; the card shows number, place and mount, with Rename and Back", list?.buttons.length === 2 && hasKey(list.buttons[1].text, "vcams.book.btn.back") &&
            hasKey(card?.body, "vcams.card.number") && hasKey(card?.body, "vcams.card.pos") && hasKey(card?.body, "vcams.card.mount.floor") && !hasKey(card?.body, "vcams.card.owner") &&
            hasKey(card?.buttons[0]?.text, "vcams.card.btn.rename"), { list: list?.buttons, card: card?.body });
        check("the rename form: one text field, the limit in its label, «Camera N» as the placeholder", modal?.kind === "modal" && modal.fields.length === 1 &&
            hasKey(modal.fields[0].label, "vcams.rename.label") && hasKey(modal.fields[0].placeholder, "vcams.cam.name"), modal?.fields);
        const rec = E().cams.get(k);
        check("«Front door» is stored with the camera (record nm, the world property)", rec?.nm === "Front door" && String(world.getDynamicProperty(k)).includes('"nm":"Front door"'),
            { rec, prop: world.getDynamicProperty(k) });
        check("…the chat says the new name, the card comes back titled with it", chatWith(0, a.name, "vcams.rename.done").some((c) => json(c.message).includes("Front door")) &&
            json(card2?.title).includes("Front door"), card2?.title);
        r = await drive(async () => M.engine.openTablet(a), []);
        check("the tablet's list shows the name (as plain text, not a lang key)", json(r.shown[0]?.buttons[0]?.text) === JSON.stringify({ text: "Front door" }), r.shown[0]?.buttons);
        const b0 = bars.length;
        await drive(async () => M.engine.openTablet(a), [pressAt(0)]);
        await sleep(45); // the steady line is rebuilt from its parameters every 40 ticks
        check("the bottom line names it", bars.slice(b0).some((x) => json(x.message).includes("Front door")), bars.slice(b0).map((x) => json(x.message).slice(0, 100)));
        M.engine.endView(a.id, "jump");
        const shown = { o: rec.o, n: rec.n };
        const R = (p, t) => M.engine.renameCamera(p, k, shown, t);
        check("too long (21 characters) is refused, the name stays", R(a, "x".repeat(21)).error === "too_long" && E().cams.get(k)?.nm === "Front door");
        const ch = R(a, "Cam∙1");
        check("a character the font lacks or «∙» is refused with the cleaned text to edit", ch.error === "chars" && ch.name === "Cam1", ch);
        check("colour codes and extra spaces are cleaned silently", R(a, "§cRed   door ").ok && E().cams.get(k)?.nm === "Red door", E().cams.get(k));
        check("a name that looks like a lang key stays literal text", R(a, "vcams.exit.deop").ok && JSON.stringify(M.engine.displayName(E().cams.get(k))) === JSON.stringify({ text: "vcams.exit.deop" }));
        r = await drive(async () => M.book.openCard(a, k), [press("vcams.card.btn.rename"), typeIn("y".repeat(25)), typeIn("Gate")]);
        const errForm = r.shown[2];
        check("through the book: the error comes back in the field's label with the text to shorten, then «Gate» is saved", errForm?.kind === "modal" &&
            hasKey(errForm.fields[0].label, "vcams.rename.error.too_long") && errForm.fields[0].def === "y".repeat(25) && E().cams.get(k)?.nm === "Gate",
            { label: errForm?.fields?.[0]?.label, def: errForm?.fields?.[0]?.def, nm: E().cams.get(k)?.nm });
        const c0 = chats.length;
        r = await drive(async () => M.book.openCard(a, k), [press("vcams.card.btn.rename"), typeIn("")]);
        check("an empty name brings «Camera N» back (nm removed), with a chat line", E().cams.get(k)?.nm === undefined && chatWith(c0, a.name, "vcams.rename.reset").length === 1, E().cams.get(k));
        check("another Member can't rename it", R(b, "Hacked").error === "rights" && E().cams.get(k)?.nm === undefined);
        const f0 = forms.length, c1 = chats.length;
        await M.book.openCard(b, k);
        await sleep(2);
        check("…and gets no card for it («only operators»)", forms.length === f0 && chatWith(c1, b.name, "vcams.cmd.no_access").length === 1);
        const c2 = chats.length;
        check("an operator can rename anyone's camera", R(op, "Op name").ok && E().cams.get(k)?.nm === "Op name");
        await sleep(2);
        check("…and its owner is told who renamed it", chatWith(c2, a.name, "vcams.card.renamed_by_op").some((c) => json(c.message).includes(op.name)), chats.slice(c2));
        E().unregister(k);
        check("a camera broken while its card is open: «gone», not revived", R(a, "Late").error === "gone" && !E().cams.has(k) && world.getDynamicProperty(k) === undefined);
        camFor(b, 68, 12);
        check("a camera replaced by someone else's in the same cell: «gone», the new owner's camera untouched", R(a, "Late").error === "gone" && E().cams.get(k)?.o === String(b.id) && E().cams.get(k)?.nm === undefined);
        check("the real server-ui builders accept the card and the rename form", formErrors.length === 0, formErrors);
    } finally {
        scriptedEnd();
        removeSims();
        clearCams(64, 95, 10, 14);
    }
});

test("settings: an operator sets each option from the book (stored as changes only); Reset with a confirmation; a Member gets no settings page", async () => {
    scriptedStart();
    try {
        const op = spawnSim("vcams_set_op", 66, 16), m = spawnSim("vcams_set_m", 70, 16);
        await sleep(5);
        makeOperator(op);
        proveChat(op);
        const stored = () => JSON.parse(String(world.getDynamicProperty("vcams:settings") ?? "{}"));
        let r = await drive(async () => M.book.openSettings(op), []);
        const page = r.shown[0];
        check("the settings page: 6 options with their values, Reset, Back", page?.buttons.length === 8 &&
            ["farLimit", "farSlots", "farCams", "damageExit", "monitor", "perPlayer"].every((id, i) => hasKey(page.buttons[i].text, `vcams.opt.${id}`) && hasKey(page.buttons[i].text, `vcams.opt.${id}.${DEFAULTS[id]}`)),
            page?.buttons?.map((b) => json(b.text).slice(0, 80)));
        const c0 = chats.length;
        for (const [id, ch] of [["farLimit", "20m"], ["farSlots", "2"], ["farCams", "off"], ["damageExit", "off"], ["monitor", "owner"], ["perPlayer", "5"]]) {
            r = await drive(async () => M.book.openSettings(op), [press(`vcams.opt.${id}`), press(`vcams.opt.${id}.${ch}`), press(`vcams.opt.${id}`)]);
            const again = r.shown[3];
            check(`${id}: after the pick its page ticks the new value, and only it`, again && again.buttons.filter((b) => b.icon === "textures/ui/check").length === 1 &&
                hasKey(again.buttons.find((b) => b.icon === "textures/ui/check")?.text, `vcams.opt.${id}.${ch}`), again?.buttons);
            const sub = r.shown[1];
            check(`${id} → ${ch}: the choice page ticks the current value, the pick applies`, sub && sub.buttons.find((b) => hasKey(b.text, `vcams.opt.${id}.${DEFAULTS[id]}`))?.icon === "textures/ui/check" &&
                M.engine.settings()[id] === ch && hasKey(r.shown[2]?.buttons.find((b) => hasKey(b.text, `vcams.opt.${id}`))?.text, `vcams.opt.${id}.${ch}`), { sub: sub?.buttons, now: M.engine.settings()[id] });
        }
        check("each change: a chat line to the operator", chatWith(c0, op.name, "vcams.settings.set").length === 6, chats.slice(c0).length);
        check("stored: one JSON world property, v1, only the six changes", JSON.stringify(stored()) === JSON.stringify({ v: 1, farLimit: "20m", farSlots: "2", farCams: "off", damageExit: "off", monitor: "owner", perPlayer: "5" }), stored());
        r = await drive(async () => M.book.openSettings(op), [press("vcams.settings.btn.reset"), (rec) => (rec.kind === "message" ? { canceled: false, selection: 0 } : undefined)]);
        check("the Reset confirmation: button 1 cancels, button 2 resets", hasKey(r.shown[1]?.b1, "vcams.settings.reset.no") && hasKey(r.shown[1]?.b2, "vcams.settings.reset.yes"), r.shown[1]);
        check("Reset → Cancel keeps everything", M.engine.settings().perPlayer === "5");
        r = await drive(async () => M.book.openSettings(op), [press("vcams.settings.btn.reset"), confirmYes]);
        check("Reset → Reset: the defaults, stored as {v:1}", JSON.stringify(M.engine.settings()) === JSON.stringify(DEFAULTS) && JSON.stringify(stored()) === JSON.stringify({ v: 1 }), { now: M.engine.settings(), stored: stored() });
        const f0 = forms.length;
        await M.book.openSettings(m);
        await M.book.openStatus(m);
        await M.book.openAllCameras(m);
        await sleep(2);
        check("a Member opening the operators' pages directly gets nothing", forms.length === f0, forms.length - f0);
        // a de-opped operator's open page: the pick is refused and changes nothing
        r = await drive(async () => M.book.openSettings(op), [press("vcams.opt.perPlayer"), (rec) => { op.commandPermissionLevel = CommandPermissionLevel.Any; return press("vcams.opt.perPlayer.20")(rec); }]);
        check("a pick after the operator lost the rights changes nothing", M.engine.settings().perPlayer === "off", M.engine.settings());
    } finally {
        M.engine.applySettings(DEFAULTS, OPS);
        scriptedEnd();
        removeSims();
    }
});

test("setting 6: over the limit a Member's V-Cam isn't placed and the item stays; cameras above the limit keep working; operators have no limit", async () => {
    scriptedStart();
    try {
        const m = spawnSim("vcams_lim_m", 66, 20), op = spawnSim("vcams_lim_op", 80, 20);
        await sleep(5);
        makeOperator(op);
        proveChat(m);
        setSettings({ perPlayer: "5" });
        for (let i = 0; i < 5; i++) { camFor(m, 66 + i * 2, 22); camFor(op, 80 + i * 2, 22); }
        check("five cameras each", M.engine.ownCount(m) === 5 && M.engine.ownCount(op) === 5);
        const c0 = chats.length;
        const placed = await placeOnFloor(m, CAM, 72, 26);
        const slot = m.getComponent("minecraft:inventory").container.getItem(0);
        check("the sixth V-Cam of a Member is not placed (the block's beforeOnPlayerPlace cancels), the 4 V-Cams stay in hand",
            !placed && dim.getBlock({ x: 72, y: Y, z: 26 })?.typeId !== CAM && M.engine.ownCount(m) === 5 && slot?.typeId === CAM && slot?.amount === 4,
            { placed, type: dim.getBlock({ x: 72, y: Y, z: 26 })?.typeId, n: M.engine.ownCount(m), slot: [slot?.typeId, slot?.amount] });
        check("…with one «limit: 5 cameras, you have 5» line (held taps don't repeat it)", chatWith(c0, m.name, "vcams.cam.limit").length === 1, chats.slice(c0));
        check("an operator places a sixth", await placeOnFloor(op, CAM, 84, 26) && M.engine.ownCount(op) === 6);
        setSettings({ perPlayer: "5" });
        const r = await drive(async () => M.engine.openTablet(m), [pressAt(4)]);
        await sleep(3);
        check("cameras placed before a lower limit keep working (the Member watches the fifth)", r.shown[0]?.buttons.length === 5 && E().viewing.isViewing(m.id));
        M.engine.endView(m.id, "jump");
        setSettings({});
        check("the limit off again: the Member places the sixth", await placeOnFloor(m, CAM, 72, 26) && M.engine.ownCount(m) === 6);
    } finally {
        M.engine.applySettings(DEFAULTS, OPS);
        scriptedEnd();
        removeSims();
        clearCams(64, 95, 20, 27);
    }
});

test("setting 5: a monitor for its owner and operators only — guests refused, a guest's view ends, a stale list answer starts nothing", async () => {
    scriptedStart();
    try {
        const own = spawnSim("vcams_mon_own", 66, 28), guest = spawnSim("vcams_mon_guest", 70, 28), op = spawnSim("vcams_mon_op", 74, 28);
        await sleep(5);
        makeOperator(op);
        proveChat(guest);
        proveChat(own);
        camFor(own, 66, 30);
        const mk = monFor(own, 70, 30);
        await drive(async () => M.engine.openMonitor(guest, mk), [pressAt(0)]);
        await sleep(3);
        check("with «everyone» a guest watches through the monitor", E().viewing.isViewing(guest.id));
        const c0 = chats.length;
        setSettings({ monitor: "owner" });
        check("switched to «owner and operators»: the guest's view ends at once, saying why", !E().viewing.isViewing(guest.id) && E().test.lastExit?.reason === "monitorOwner" &&
            chatWith(c0, guest.name, "vcams.exit.monitor_owner").length === 1, { last: E().test.lastExit, chat: chats.slice(c0) });
        const f0 = forms.length, c1 = chats.length;
        await M.engine.openMonitor(guest, mk);
        await sleep(2);
        check("the guest's next tap: no list, «only … and operators»", forms.length === f0 && chatWith(c1, guest.name, "vcams.monitor.owner_only").length === 1);
        let r = await drive(async () => M.engine.openMonitor(own, mk), []);
        check("the owner still gets the list", r.shown.length === 1 && hasKey(r.shown[0].title, "vcams.list.monitor_title"));
        r = await drive(async () => M.engine.openMonitor(op, mk), [pressAt(0)]);
        await sleep(3);
        check("an operator still watches through it", E().viewing.isViewing(op.id));
        op.commandPermissionLevel = CommandPermissionLevel.Any;
        await waitFor(() => !E().viewing.isViewing(op.id), 30, 1);
        check("…until de-opped: the 10-tick check ends that view («only the owner…»)", !E().viewing.isViewing(op.id) && E().test.lastExit?.reason === "monitorOwner", E().test.lastExit);
        makeOperator(op);
        // a list of 21+ cameras has «More cameras »»: the next page is checked like a pick
        for (let i = 0; i < 21; i++) camFor(own, 66 + i, 31);
        setSettings({});
        const c4 = chats.length, f4 = forms.length;
        r = await drive(async () => M.engine.openMonitor(guest, mk), [(rec) => { setSettings({ monitor: "owner" }); return press("vcams.list.more")(rec); }]);
        await sleep(3);
        check("«More cameras »» after the switch to «owner and operators»: no next page, «only … and operators»", forms.length - f4 === 1 &&
            chatWith(c4, guest.name, "vcams.monitor.owner_only").length === 1, { shown: forms.length - f4, chat: chats.slice(c4) });
        setSettings({});
        const c2 = chats.length;
        r = await drive(async () => M.engine.openMonitor(guest, mk), [(rec) => { setSettings({ monitor: "owner" }); return { canceled: false, selection: 0 }; }]);
        await sleep(3);
        check("a list opened under «everyone», answered after the switch: nothing starts, «only … and operators»", !E().viewing.isViewing(guest.id) &&
            chatWith(c2, guest.name, "vcams.monitor.owner_only").length === 1, chats.slice(c2));
        const c3 = chats.length;
        monFor(own, 74, 30);
        check("a monitor placed under «owner and operators» says so", chatWith(c3, own.name, "vcams.monitor.placed_owner").length === 1, chats.slice(c3));
    } finally {
        M.engine.applySettings(DEFAULTS, OPS);
        scriptedEnd();
        removeSims();
        clearCams(64, 95, 28, 31);
    }
});

test("setting 4: «exit on damage» off — a hit doesn't end the view and the viewer is warned at the bottom; a lethal hit still ends it", async () => {
    scriptedStart();
    try {
        const v = spawnSim("vcams_dmg", 86, 6);
        await sleep(5);
        check("chat and bottom-line capture work", proveChat(v) && proveBars(v));
        camFor(v, 88, 8);
        setSettings({ damageExit: "off" });
        await drive(async () => M.engine.openTablet(v), [pressAt(0)]);
        await sleep(3);
        const b0 = bars.length;
        v.applyDamage(2);
        await sleep(5);
        check("a hit: still watching, «You are being hit! Health …» at the bottom", E().viewing.isViewing(v.id) && bars.slice(b0).some((x) => hasKey(x.message, "vcams.view.hurt")),
            { viewing: E().viewing.isViewing(v.id), bars: bars.slice(b0).map((x) => json(x.message).slice(0, 80)) });
        v.applyDamage(100);
        await waitFor(() => !E().viewing.isViewing(v.id), 40, 1);
        check("a lethal hit ends the view all the same", !E().viewing.isViewing(v.id), E().test.lastExit);
    } finally {
        M.engine.applySettings(DEFAULTS, OPS);
        scriptedEnd();
        removeSims();
        clearCams(84, 95, 6, 9);
    }
});

test("settings 1-3 on far views: the limit follows a change, places are capped, far cameras switched off end the views", async () => {
    const pool = E().viewing.pool;
    const farLoc = { x: 400, y: Y, z: 26 }, far2 = { x: 480, y: Y, z: 26 };
    cmdQuiet("tickingarea remove e2e_far1");
    cmdQuiet("tickingarea remove e2e_far2");
    scriptedStart();
    try {
        cmd("tickingarea add circle 400 -60 26 1 e2e_far1 true");
        cmd("tickingarea add circle 480 -60 26 1 e2e_far2 true");
        await waitFor(() => dim.getBlock(farLoc) && dim.getBlock(far2), 200, 10);
        const a = spawnSim("vcams_setfar_a", 40, 26), b = spawnSim("vcams_setfar_b", 44, 26);
        await sleep(5);
        check("chat capture works", proveChat(a) && proveChat(b));
        for (const [loc, p] of [[farLoc, a], [far2, b]]) {
            dim.getBlock(loc).setPermutation(BlockPermutation.resolve(CAM, { "minecraft:block_face": "up", "minecraft:cardinal_direction": "north" }));
            E().register(dim.getBlock(loc), p);
        }
        cmd("tickingarea remove e2e_far1");
        cmd("tickingarea remove e2e_far2");
        const fk1 = camKey(OW, farLoc.x, farLoc.y, farLoc.z), fk2 = camKey(OW, far2.x, far2.y, far2.z);
        M.engine.startView(a, [fk1], 0, { kind: "tablet" }, "own");
        const s = E().viewing.session(a.id);
        check("a far view holds a place and runs a clock (10 min by default)", !!s?.area && s.closeAt === s.farSince + 12000, s);
        setSettings({ farLimit: "5m" });
        check("setting 1 → 5 min: the running view's close time moves to its start + 5 min", E().viewing.session(a.id)?.closeAt === s.farSince + 6000, E().viewing.session(a.id));
        setSettings({ farLimit: "off" });
        check("setting 1 → no limit: no close time", E().viewing.session(a.id)?.closeAt === null, E().viewing.session(a.id));
        setSettings({ farLimit: "off", farSlots: "1" });
        const c0 = chats.length;
        M.engine.startView(b, [fk2], 0, { kind: "tablet" }, "own");
        check("setting 2 → 1 place: a second far camera gets «too many far cameras», no view", !E().viewing.isViewing(b.id) && pool.inUse() === 1 &&
            chatWith(c0, b.name, "vcams.exit.pool_full").length === 1, chats.slice(c0));
        const c1 = chats.length;
        setSettings({ farCams: "off" });
        check("setting 3 → off: the running far view ends, saying why; its place is freed", !E().viewing.isViewing(a.id) && E().test.lastExit?.reason === "farOff" &&
            chatWith(c1, a.name, "vcams.exit.far_off").length === 1 && pool.inUse() === 0, { last: E().test.lastExit, inUse: pool.inUse() });
        const c2 = chats.length;
        M.engine.startView(a, [fk1], 0, { kind: "tablet" }, "own");
        check("…and a far camera picked now: no view, the same reason", !E().viewing.isViewing(a.id) && chatWith(c2, a.name, "vcams.exit.far_off").length === 1);
        const k3 = camFor(a, 42, 28);
        const r = await drive(async () => M.engine.openTablet(a), []);
        check("the list says far cameras are off; a near camera still works", hasKey(r.shown[0]?.body, "vcams.list.far_off"));
        M.engine.startView(a, [fk1, k3], 1, { kind: "tablet" }, "own");
        check("…near camera watched", E().viewing.session(a.id)?.cam === k3);
        M.engine.stepView(a, +1);
        check("…a switch goes past the far camera (stays on the near one)", E().viewing.session(a.id)?.cam === k3, E().viewing.session(a.id));
        M.engine.endView(a.id, "jump");
    } finally {
        M.engine.applySettings(DEFAULTS, OPS);
        for (const p of sims) if (E().viewing.isViewing(p.id)) M.engine.endView(p.id, "jump");
        scriptedEnd();
        removeSims();
        for (const k of [...E().cams.keys()]) if (k.endsWith("|26") && (k.includes("|400|") || k.includes("|480|"))) E().unregister(k);
        clearCams(40, 46, 26, 29);
    }
});

test("book, operators: «Status and views» lists who watches and closes a view after a confirmation; «All cameras» opens any card", async () => {
    scriptedStart();
    try {
        const v = spawnSim("vcams_st_v", 86, 12), op = spawnSim("vcams_st_op", 90, 12);
        await sleep(5);
        makeOperator(op);
        proveChat(v);
        proveChat(op);
        const k = camFor(v, 88, 14);
        await drive(async () => M.engine.openTablet(v), [pressAt(0)]);
        await sleep(3);
        const c0 = chats.length;
        let r = await drive(async () => M.book.openStatus(op), [pressText(v.name), confirmYes]);
        check("the close-view confirmation: button 1 cancels, button 2 closes", hasKey(r.shown[1]?.b1, "vcams.closeview.no") && hasKey(r.shown[1]?.b2, "vcams.closeview.yes"), r.shown[1]);
        check("the status page lists the viewer; the confirmation names them; Close ends the view", hasKey(r.shown[0]?.body, "vcams.statuspage.viewers") && r.shown[1]?.kind === "message" &&
            json(r.shown[1].body).includes(v.name) && !E().viewing.isViewing(v.id) && E().test.lastExit?.reason === "command", { shown: r.shown.map((f) => f.kind), last: E().test.lastExit });
        check("…the operator is told, the viewer hears «an operator closed your view»", chatWith(c0, op.name, "vcams.closeview.done").length === 1 && chatWith(c0, v.name, "vcams.exit.released").length === 1);
        check("…and the page comes back with nobody watching", hasKey(r.shown[2]?.body, "vcams.statuspage.none"), r.shown[2]?.body);
        r = await drive(async () => M.book.openAllCameras(op), [pressText("vcams_st_v")]);
        check("«All cameras» → someone's camera → its card names the owner", r.shown[1] && hasKey(r.shown[1].body, "vcams.card.owner") && json(r.shown[1].body).includes(v.name),
            r.shown.map((f) => json(f.title).slice(0, 60)));
        check("the real builders accept every operator page", r.errors.length === 0 && formErrors.length === 0, formErrors);
        void k;
    } finally {
        scriptedEnd();
        removeSims();
        clearCams(84, 95, 12, 15);
    }
});

test("book: one page at a time — a second tap while a page or a camera list is pending opens nothing", async () => {
    scriptedStart();
    try {
        const p = spawnSim("vcams_bk_tap", 92, 8), op = spawnSim("vcams_bk_tap_op", 92, 12);
        await sleep(5);
        makeOperator(op);
        answers = [];
        const f0 = forms.length;
        M.book.openFromEvent(p);
        M.book.openFromEvent(p);
        await sleep(3);
        check("two taps in a row: one page shown", forms.length - f0 === 1, forms.length - f0);
        await sleep(10);
        // the fakes answer at once: keep the tablet's list open for 20 ticks, like a player reading it
        answers = [() => new Promise((res) => system.runTimeout(() => res({ canceled: true, cancelationReason: "UserClosed" }), 20))];
        const f1 = forms.length;
        M.engine.openTablet(p);
        await sleep(2);
        M.book.openFromEvent(p);
        await sleep(3);
        check("a tap with the book while the tablet's list is still open opens nothing more", forms.length - f1 === 1, forms.length - f1);
        await sleep(25);
        await sleep(10);
        const r = await drive(async () => M.book.openMine(op), []);
        check("an operator's «My cameras» has no «All cameras» button (the book's main page has it)", r.shown[0] && !r.shown[0].buttons.some((b) => hasKey(b.text, "vcams.list.all_title")), r.shown[0]?.buttons);
    } finally {
        scriptedEnd();
        removeSims();
    }
});

test("forms: a page shown while the player's screen is busy is retried, with one «close the chat» line, and then shown", async () => {
    scriptedStart();
    try {
        const host = spawnSim("vcams_busy", 92, 16);
        await sleep(5);
        makeOperator(host);
        proveChat(host);
        const c0 = chats.length;
        const r = await drive(async () => { runAs(host, "vcams:status"); }, [busy, busy, busy, busy, busy, busy, busy, press("vcams.status.ok")]);
        check("seven busy answers, then the page: every answer used, the status page shown last", r.left === 0 && r.shown.length === 8 &&
            hasKey(r.shown[7].title, "vcams.status.title"), { left: r.left, n: r.shown.length });
        check("…and exactly one «close the chat» line", chatWith(c0, host.name, "vcams.form.close_chat").length === 1, chats.slice(c0));
    } finally {
        scriptedEnd();
        removeSims();
    }
});

test("view: the stick switches cameras (getMovementVector → hysteresis → next/previous); a stick held at the start waits for the centre", async () => {
    const orig = InputInfo.prototype.getMovementVector;
    let stick = { x: 0, y: 0 };
    try {
        const v = spawnSim("vcams_stick", 92, 20);
        await sleep(5);
        if (!v.inputInfo) {
            check("a simulated player has inputInfo (needed to drive the stick)", false);
            return;
        }
        InputInfo.prototype.getMovementVector = function () { return stick; };
        const ks = [camFor(v, 90, 22), camFor(v, 92, 22), camFor(v, 94, 22)];
        M.engine.startView(v, ks, 0, { kind: "tablet" }, "own");
        await sleep(4);
        stick = { x: -0.8, y: 0 };
        await sleep(4);
        check("stick right (x −0.8): the next camera", E().viewing.session(v.id)?.cam === ks[1], E().viewing.session(v.id)?.cam);
        stick = { x: 0, y: 0 };
        await sleep(4);
        stick = { x: 0.8, y: 0 };
        await sleep(4);
        check("centre, then stick left (x +0.8): back to the previous camera", E().viewing.session(v.id)?.cam === ks[0], E().viewing.session(v.id)?.cam);
        M.engine.endView(v.id, "jump");
        await sleep(8);
        stick = { x: 0.9, y: 0 };
        M.engine.startView(v, ks, 0, { kind: "tablet" }, "own");
        await sleep(8);
        check("a stick already held when the view opens switches nothing", E().viewing.session(v.id)?.cam === ks[0], E().viewing.session(v.id)?.cam);
        stick = { x: 0, y: 0 };
        await sleep(4);
        stick = { x: 0.9, y: 0 };
        await sleep(4);
        check("…until it came back to the centre: then it acts (previous = the last camera)", E().viewing.session(v.id)?.cam === ks[2], E().viewing.session(v.id)?.cam);
        M.engine.endView(v.id, "jump");
    } finally {
        InputInfo.prototype.getMovementVector = orig;
        removeSims();
        clearCams(88, 95, 21, 23);
    }
});

test("view: a view opened within the jump grace keeps Jump locked as ours, and its end gives it back", async () => {
    try {
        const v = spawnSim("vcams_grace", 92, 2);
        await sleep(5);
        const k = camFor(v, 92, 4);
        M.engine.startView(v, [k], 0, { kind: "tablet" }, "own");
        M.engine.endView(v.id, "jump");
        check("right after a jump exit Jump is still locked (the grace: no hop from the held button)", enabled(v, "Jump") === false);
        M.engine.startView(v, [k], 0, { kind: "tablet" }, "own");
        await sleep(12);
        check("a view started within the grace: Jump stays locked after the grace would have run out", E().viewing.isViewing(v.id) && enabled(v, "Jump") === false,
            { viewing: E().viewing.isViewing(v.id), jump: enabled(v, "Jump") });
        check("…and the marker lists Jump as ours", JSON.parse(String(v.getDynamicProperty(E().MARKER) ?? "{}")).locked?.includes("Jump"), v.getDynamicProperty(E().MARKER));
        M.engine.endView(v.id, "command");
        check("its end gives Jump back", enabled(v, "Jump") === true);
        M.engine.startView(v, [k], 0, { kind: "tablet" }, "own");
        M.engine.endView(v.id, "jump");
        await sleep(8);
        check("a plain jump exit gives Jump back after the grace (6 ticks)", enabled(v, "Jump") === true, enabled(v, "Jump"));
    } finally {
        removeSims();
        clearCams(90, 95, 3, 5);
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
    // every run starts from the default settings (a reused world may keep a failed run's) and gives the suite's
    // simulated players no automatic V-Book (the book test turns it on for its own players)
    M.engine.applySettings(settingsDefaults(), { name: "e2e" });
    M.book._.test.autoBook = false;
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
    M.engine._.unregister(camKey("minecraft:overworld", 6, Y, 14)); // from an earlier run of this world
    // a «crash» leaves V-Cams' ticking areas behind in two dimensions: the next load must remove them
    const planted = {
        v2: cmdQuiet("tickingarea add circle 3000 -60 0 1 vcams_v2 false"),
        v7: cmdQuiet("tickingarea add circle 3064 -60 0 1 vcams_v7 false"), // beyond today's budget of 4
        v3: cmdQuiet("tickingarea add circle 3000 64 0 1 vcams_v3 false", world.getDimension("minecraft:nether")),
    };
    check("leftover vcams_v2, vcams_v7 (overworld) and vcams_v3 (nether) planted for the load cleanup", planted.v2 > 0 && planted.v7 > 0 && planted.v3 > 0, planted);
    const owner = spawnSim("vcams_persist", 6, 12);
    await sleep(5);
    dim.getBlock({ x: 6, y: Y, z: 14 }).setPermutation(BlockPermutation.resolve(CAM, { "minecraft:block_face": "up", "minecraft:cardinal_direction": "north" }));
    M.engine._.register(dim.getBlock({ x: 6, y: Y, z: 14 }), owner);
    const k = camKey("minecraft:overworld", 6, Y, 14), rec = M.engine._.cams.get(k);
    const renamed = M.engine.renameCamera(owner, k, { o: rec?.o, n: rec?.n }, "Persist me");
    M.engine.applySettings({ ...settingsDefaults(), farCams: "off", farSlots: "1", perPlayer: "5" }, { name: "e2e" });
    removeSims();
    check("state saved (a named camera; settings: far cameras off, 1 place, 5 cameras per player)", M.engine._.cams.has(k) && renamed.ok === true &&
        String(world.getDynamicProperty("vcams:settings")).includes('"perPlayer":"5"'), { renamed, settings: world.getDynamicProperty("vcams:settings") });
    out({ done: true, phase: "A", passed: results.filter((r) => r.pass).length, failed: results.filter((r) => !r.pass).length });
}
async function persistB() {
    results.length = 0;
    currentTest = "persist (after restart)";
    dim = world.getDimension("overworld");
    const saved = JSON.parse(String(world.getDynamicProperty(PERSIST) ?? "null"));
    check("phase A data present", saved);
    const removedOw = cmdQuiet("tickingarea remove vcams_v2") === 0 && cmdQuiet("tickingarea remove vcams_v7") === 0;
    const removedNe = cmdQuiet("tickingarea remove vcams_v3", world.getDimension("minecraft:nether")) === 0;
    check("leftover vcams_v* ticking areas (v2, v7 beyond the budget, v3 in the nether) were removed at the load", removedOw && removedNe, { removedOw, removedNe });
    const rec = M.engine._.cams.get(camKey("minecraft:overworld", 6, -60, 14));
    check("the camera registry survived the restart (owner, number)", rec?.on === "vcams_persist" && rec?.n >= 1, rec);
    check("…and the camera's own name", rec?.nm === "Persist me", rec);
    const s = M.engine.settings();
    check("the settings were read back and applied at the load (far cameras off, 1 place, 5 cameras per player)", s.farCams === "off" && s.farSlots === "1" &&
        s.perPlayer === "5" && M.engine._.viewing.farOn === false && M.engine._.viewing.pool.limit === 1, { s, farOn: M.engine._.viewing.farOn, limit: M.engine._.viewing.pool.limit });
    M.engine.applySettings(settingsDefaults(), { name: "e2e" });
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
        case "cam": { // a registered floor camera for player p at req.loc (the bot can't easily place one itself)
            const b = dim.getBlock(req.loc);
            b.setPermutation(BlockPermutation.resolve(CAM, { "minecraft:block_face": "up", "minecraft:cardinal_direction": req.dir ?? "north" }));
            M.engine._.unregister(camKey(dim.id, req.loc.x, req.loc.y, req.loc.z));
            M.engine._.register(dim.getBlock(req.loc), p);
            return { key: camKey(dim.id, req.loc.x, req.loc.y, req.loc.z), rec: M.engine._.cams.get(camKey(dim.id, req.loc.x, req.loc.y, req.loc.z)) };
        }
        case "give": p.getComponent("minecraft:inventory").container.addItem(new ItemStack(req.item, req.count ?? 1)); return { ok: true };
        case "hurt": p.applyDamage(req.amount ?? 1); return { ok: true }; // script damage: works with cheats off
        case "tp": p.teleport(req.loc, req.rot ? { rotation: req.rot } : undefined); return { ok: true };
        case "mon": { // a registered monitor for player p at req.loc
            dim.getBlock(req.loc).setPermutation(BlockPermutation.resolve(MONITOR, { "minecraft:cardinal_direction": "north" }));
            M.engine._.unregister(monKey(dim.id, req.loc.x, req.loc.y, req.loc.z));
            M.engine._.register(dim.getBlock(req.loc), p);
            return { key: monKey(dim.id, req.loc.x, req.loc.y, req.loc.z) };
        }
        case "viewing": return { viewing: M.engine._.viewing.isViewing(p.id), session: M.engine._.viewing.session(p.id) ?? null };
        case "chest": dim.getBlock(req.loc).setPermutation(BlockPermutation.resolve("minecraft:chest", { "minecraft:cardinal_direction": "north" })); return { ok: true };
        case "stone": dim.getBlock(req.loc).setPermutation(BlockPermutation.resolve("minecraft:stone")); return { ok: true };
        case "block": { // what stands at req.loc, and whether it is a registered camera (and its record)
            const b = dim.getBlock(req.loc), k = camKey(dim.id, req.loc.x, req.loc.y, req.loc.z);
            return { type: b?.typeId, reg: M.engine._.cams.has(k), rec: M.engine._.cams.get(k) ?? null };
        }
        case "settings": M.engine.applySettings({ ...settingsDefaults(), ...(req.values ?? {}) }, { name: "bots" }); return { settings: M.engine.settings() };
        case "books": { // V-Books in p's inventory
            const inv = p.getComponent("minecraft:inventory").container;
            let n = 0;
            for (let i = 0; i < inv.size; i++) { const it = inv.getItem(i); if (it?.typeId === "vcams:book") n += it.amount; }
            return { n, marker: p.getDynamicProperty("vcams:book_given") ?? null };
        }
        case "cleanup":
            for (const k of [...M.engine._.cams.keys(), ...M.engine._.mons.keys()]) if (/\|-60\|(19|20|21|22)$/.test(k)) M.engine._.unregister(k);
            cmd("fill 0 -60 19 20 -60 22 air");
            M.engine.applySettings(settingsDefaults(), { name: "bots" });
            return { ok: true };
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
