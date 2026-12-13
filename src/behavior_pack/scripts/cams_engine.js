// V-Cams — cams_engine.js: the engine layer of cameras, monitors, the tablet and the view (docs/v0.1-SPEC.md §4).
// Pure decisions live in cams.js / view.js; this file reads and writes the world and carries out the ordered
// effects view.js returns. Before-events are read-only: they only cancel; actions run in system.run.
import {
    world, system, InputPermissionCategory, InputButton, ButtonState, HudElement, HudVisibility,
} from "@minecraft/server";
import {
    camKey, monKey, parseKey, encodeCam, decodeCam, encodeMon, decodeMon, nextNumber, owns, visibleCameras,
    viewPose, frontCell, statesOf, distance2d, isInteractiveBlock, isSeeThrough, mountOf, CAM_PREFIX, MON_PREFIX,
} from "./cams.js";
import { Viewing, AreaPool, joystick, chunkOf } from "./view.js";
import { actionForm, show } from "./forms.js";
import { tr, txt, lines, argRaw, NS } from "./text.js";
import {
    SETTINGS_PROP, defaults, parseStored, serializeSettings, changedOptions, settingsText,
    farLimitTicks, farSlots, farCamsOn, damageExitOn, monitorOwnerOnly, perPlayerLimit,
} from "./settings.js";
import { cleanName, shortName } from "./names.js";

export const CAM = "vcams:v_cam", MON = "vcams:v_monitor", TABLET = "vcams:v_tablet", BOOK = "vcams:book";
const MARKER = "vcams:view"; // player property: what we changed while viewing (restored on any spawn / reload)
const LOCKS = ["Movement", "Jump", "Sneak"];
const NEAR = 32; // blocks: a camera this close whose chunk is loaded needs no ticking area
const AREA_RADIUS = 2; // chunks (F9)
const JOY = 2, VIEW_CHECK = 10, BAR_REFRESH = 40, TAP_GAP = 10, JUMP_GRACE = 6, NOTICE_TICKS = 60, READD_GAP = 100;
/**
 * The first ticks of a view ignore the jump button: a gamepad's ✕/A presses the list's button AND is jump, and a press
 * that reaches the game as the list closes must not leave the view at once (QUESTIONS.md: the gamepad check).
 */
const JUMP_ARM = 10;
const POLL_EVERY = 40; // every registered block is looked at about once per POLL_EVERY ticks (a cursor spreads the work)
const PAGE = 20; // cameras per list page
const BAR_NAME = 20; // a camera's own name in the bottom line, at most (spike C3: measured on a phone)
const HURT_NOTICE_GAP = 50; // ticks between two «you are being hit» notices (setting 4 off)
const ICON = "textures/items/vcams/v_cam";
const DIMS = ["minecraft:overworld", "minecraft:nether", "minecraft:the_end"];
const ALL_HUD = Object.values(HudElement).filter((v) => typeof v === "number");

/**
 * @param {{ isAdmin: (p: any) => boolean, log: (m: string) => void,
 *   openBook?: (p: any) => any, openCard?: (p: any, key: string) => any }} ctx  the book (book.js), resolved late
 */
export function createEngine(ctx) {
    const cams = new Map(); // camKey → record
    const mons = new Map(); // monKey → record
    const viewing = new Viewing({ budget: 4 });
    const live = new Map(); // playerId → {player, locked, hud, touch, zone, bar, connecting, notice, scope, hurtAt}
    /** E2E seam (never set in play): hold the confirmation of far views, to test what happens while one connects;
     * lastExit records the reason that reached endView (which event ended a view). */
    const test = { holdConfirm: false, lastExit: /** @type {any} */ (null) };
    /** The operators' settings (settings.js choice ids); changed only through applySettings. */
    let settings = defaults();
    let settingsExtra = {};
    /**
     * The bottom line now: a live notice, else «Connecting…» while unconfirmed, else the steady line. They are kept as
     * the effect's parameters and built here on every refresh, so a camera renamed meanwhile shows its new name.
     */
    const barText = (st, sess, now) => {
        const e = st.notice && st.notice.until > now ? st.notice.e : sess && !sess.confirmed && st.connecting ? st.connecting : st.bar;
        if (!e) return undefined;
        return e.msg ?? tr(e.key, camName(e.cam, st.player, true), String(e.index), String(e.total));
    };
    const areaDim = new Map(); // area name → dimension id
    const removedAt = new Map(); // area name → tick it was removed: BDS refuses to re-add a name in the same tick
    const pendingAdd = new Map(); // area name → token of its deferred add (a removal or a newer add cancels it)
    const areaAt = new Map(); // area name → {dim, x, y, z}: the camera it was last added around (re-adds go there)
    const readdAt = new Map(); // area name → tick of its last re-add: one per area, however many viewers wait
    let addTokens = 0;
    /** A name removed in this or the previous tick: its add must wait (and the pool prefers another free name). */
    const cooling = (name) => system.currentTick - (removedAt.get(name) ?? -99) <= 1;
    viewing.pool.cooling = cooling;
    const suspect = new Map(); // key → tick first seen wrong (poll)
    const lastTap = new Map(); // playerId → tick of the last tap/use event SEEN (held taps repeat)
    const busy = new Set(); // playerId with a list form pending
    const jumpGrace = new Map(); // playerId → runTimeout id: Jump given back JUMP_GRACE ticks after a jump exit
    let loaded = false;

    const dimOf = (id) => world.getDimension(id);
    const blockAt = (key) => {
        const k = parseKey(key);
        if (!k) return undefined;
        try { return dimOf(k.dim).getBlock({ x: k.x, y: k.y, z: k.z }); } catch { return undefined; }
    };
    const playerById = (id) => world.getPlayers().find((p) => p.id === id);
    const safe = (f) => { try { return f(); } catch (e) { ctx.log(`${e}`); return undefined; } };
    /** Run a command in a dimension; true only if it reported success (a refused tickingarea add returns 0, S7). */
    const cmdOk = (dim, c) => { try { return (dimOf(dim).runCommand(c)?.successCount ?? 0) > 0; } catch { return false; } };

    // ── registry ───────────────────────────────────────────────────────────────────
    function load() {
        cams.clear();
        mons.clear();
        for (const id of world.getDynamicPropertyIds()) {
            if (id.startsWith(CAM_PREFIX)) {
                const r = decodeCam(String(world.getDynamicProperty(id) ?? ""));
                if (r && parseKey(id)) cams.set(id, r);
            } else if (id.startsWith(MON_PREFIX)) {
                const r = decodeMon(String(world.getDynamicProperty(id) ?? ""));
                if (r && parseKey(id)) mons.set(id, r);
            }
        }
    }
    function register(block, player) {
        const { x, y, z } = block.location;
        const d = block.dimension.id;
        if (block.typeId === CAM) {
            const numbers = [...cams.values()].filter((r) => owns(player, r)).map((r) => r.n);
            const st = block.permutation.getAllStates();
            const rec = decodeCam(encodeCam({ o: String(player.id), on: player.name, n: nextNumber(numbers), f: st["minecraft:block_face"], d: st["minecraft:cardinal_direction"] }));
            const key = camKey(d, x, y, z);
            cams.set(key, rec);
            world.setDynamicProperty(key, encodeCam(rec));
            safe(() => player.sendMessage(tr(`${NS}.cam.placed`, displayName(rec))));
            if (safe(() => facesBlock(block, st))) safe(() => player.sendMessage(tr(`${NS}.cam.blocked`)));
        } else if (block.typeId === MON) {
            const key = monKey(d, x, y, z);
            const rec = { o: String(player.id), on: player.name };
            mons.set(key, rec);
            world.setDynamicProperty(key, encodeMon(rec));
            safe(() => player.sendMessage(tr(monitorOwnerOnly(settings) ? `${NS}.monitor.placed_owner` : `${NS}.monitor.placed`)));
        }
    }
    /**
     * Does a new camera face something that hides the view? A ray from its eye toward the front cell (1 block, passable
     * blocks such as grass, flowers and torches skipped) hits a block that isn't see-through (glass, panes, carpets…).
     */
    function facesBlock(block, st) {
        const fc = frontCell(block.location, st);
        const front = block.dimension.getBlock(fc);
        if (!front || front.isAir || front.isLiquid) return false;
        const eye = viewPose(block.location, st).location;
        const dir = { x: fc.x - block.location.x, y: 0, z: fc.z - block.location.z };
        // the eye is still inside our own block's cell: cameras are skipped by type
        const hit = block.dimension.getBlockFromRay(eye, dir, { includePassableBlocks: false, includeLiquidBlocks: false, maxDistance: 1, excludeTypes: [CAM] });
        return !!hit && !isSeeThrough(hit.block.typeId);
    }
    function unregister(key) {
        if (key.startsWith(CAM_PREFIX)) {
            if (!cams.delete(key)) return;
            for (const id of viewing.viewersOfCamera(key)) endView(id, "cameraGone");
            viewing.forget(key);
        } else {
            if (!mons.delete(key)) return;
            for (const id of viewing.viewersFromMonitor(key)) endView(id, "monitorGone");
        }
        world.setDynamicProperty(key, undefined);
        suspect.delete(key);
    }
    const keyOfBlock = (typeId, dim, loc) => (typeId === CAM ? camKey(dim, loc.x, loc.y, loc.z) : typeId === MON ? monKey(dim, loc.x, loc.y, loc.z) : undefined);

    // ── rights: the scope of a list, re-checked on every use ─────────────────────────────
    /** scope: "own" | "all" (operators) | {owner: {id, name}, monitor: key}. */
    function allowed(player, rec, scope) {
        if (scope === "all") return ctx.isAdmin(player);
        if (scope === "own") return owns(player, rec);
        return owns(scope.owner, rec) && mons.get(scope.monitor)?.o === scope.owner.id && monitorUsable(player, scope.monitor);
    }
    /** Setting 5: everyone may use a monitor, or only its owner (matched like any owner: id, then name) and operators. */
    function monitorUsable(player, monitor) {
        if (!monitorOwnerOnly(settings) || ctx.isAdmin(player)) return true;
        const m = mons.get(monitor);
        return !!m && owns(player, m);
    }
    /** The scope as it stands now (a de-opped operator's "all" is no longer valid). */
    const scopeNow = (player, scope) => (scope === "all" && !ctx.isAdmin(player) ? null : scope);

    // ── the view: probe + effects ────────────────────────────────────────────────────
    function probe(player, scope) {
        return (key) => {
            const rec = cams.get(key);
            const k = parseKey(key);
            if (!rec || !k || !allowed(player, rec, scope)) return { exists: false };
            const b = blockAt(key);
            if (b && b.typeId !== CAM) return { exists: false };
            const same = player.dimension.id === k.dim;
            return {
                exists: same,
                pose: viewPose({ x: k.x, y: k.y, z: k.z }, b ? b.permutation.getAllStates() : statesOf(rec)),
                near: same && distance2d(player.location, k) <= NEAR,
                loaded: !!b,
                dim: k.dim, cx: chunkOf(k.x), cz: chunkOf(k.z),
            };
        };
    }
    /** A camera's own name (decision 14) as plain text, else «Camera N». `short`: for the bottom line. */
    function displayName(rec, short = false) {
        if (rec?.nm) return txt(short ? shortName(rec.nm, BAR_NAME) : rec.nm);
        return tr(`${NS}.cam.name`, String(rec?.n ?? "?"));
    }
    /** The name, and «name ∙ owner» for someone else's camera (a monitor's guest, an operator's «All cameras»). */
    const camName = (key, viewer, short = false) => {
        const rec = cams.get(key);
        const name = displayName(rec, short);
        return rec && viewer && !owns(viewer, rec) ? tr(`${NS}.cam.name_owner`, name, rec.on) : name;
    };
    /**
     * Add our area `name` around camera `cam`. A name removed in this or the previous tick can't be added again at once
     * (BDS refuses it — seen on retail 1.26.70.3 when an area moved between far cameras): then the add runs 2 ticks
     * later, unless the area was removed (its viewers left) or planned anew meanwhile, and the view waits unconfirmed;
     * a late refusal ends the views that wait for it («no area»). → false only when an immediate add was refused
     * (the world's ticking areas are full…).
     */
    function addArea(name, at) {
        const add = () => {
            const ok = cmdOk(at.dim, `tickingarea add circle ${at.x} ${at.y} ${at.z} ${AREA_RADIUS} ${name} false`);
            if (ok) areaDim.set(name, at.dim);
            else ctx.log(`tickingarea add ${name} refused (the world's ticking areas are full?)`);
            return ok;
        };
        areaAt.set(name, at);
        if (!cooling(name)) return add();
        const token = ++addTokens;
        pendingAdd.set(name, token);
        areaDim.set(name, at.dim);
        system.runTimeout(() => safe(() => {
            if (pendingAdd.get(name) !== token) return;
            pendingAdd.delete(name);
            if (!viewing.pool.areas.has(name) || add()) return;
            for (const id of viewing.pool.holdersOf(name)) endView(id, "noArea"); // the gate, 2 ticks late
        }), 2);
        return true;
    }
    /** Run the area command a plan needs; false = refused: the plan isn't used (the area is a gate). */
    function areaCommand(pl, cam) {
        if (!pl || pl.kind === "none" || pl.kind === "keep" || pl.kind === "share" || pl.kind === "off") return true;
        const at = parseKey(cam);
        if (!at) return false;
        if (pl.kind === "move") removeArea(pl.name); // the add of the same name then waits 2 ticks (always succeeds here)
        return addArea(pl.name, at);
    }
    /** Carry out view.js effects, in order, each on its own (a failing one never skips the rest). */
    function run(player, id, effects, reason) {
        for (const e of effects) {
            safe(() => {
                const st = live.get(id);
                switch (e.do) {
                    case "fade":
                        player.camera.fade({
                            fadeColor: { red: 0, green: 0, blue: 0 },
                            fadeTime: e.reveal ? { fadeInTime: 0.05, holdTime: 0.45, fadeOutTime: 0.4 } : { fadeInTime: 0.25, holdTime: 0.5, fadeOutTime: 0.4 },
                        });
                        break;
                    case "camera": player.camera.setCamera("minecraft:free", { location: e.pose.location, rotation: e.pose.rotation }); break;
                    case "lock": {
                        // a jump exit gives Jump back a moment later: a view started meanwhile keeps it locked as ours
                        const g = jumpGrace.get(id);
                        if (g !== undefined) {
                            system.clearRun(g);
                            jumpGrace.delete(id);
                            if (!st.locked.includes("Jump")) st.locked.push("Jump");
                        }
                        for (const c of LOCKS) {
                            const cat_ = InputPermissionCategory[c];
                            if (player.inputPermissions.isPermissionCategoryEnabled(cat_)) {
                                player.inputPermissions.setPermissionCategory(cat_, false);
                                if (!st.locked.includes(c)) st.locked.push(c);
                            }
                        }
                        break;
                    }
                    case "hud": {
                        const hidden = new Set(player.onScreenDisplay.getHiddenHudElements());
                        st.hud = ALL_HUD.filter((h) => h !== HudElement.TouchControls && !hidden.has(h));
                        if (st.hud.length) player.onScreenDisplay.setHudVisibility(HudVisibility.Hide, st.hud);
                        st.touch = hidden.has(HudElement.TouchControls); // hidden touch controls = no way out on touch (F5)
                        if (st.touch) player.onScreenDisplay.setHudVisibility(HudVisibility.Reset, [HudElement.TouchControls]);
                        break;
                    }
                    case "marker": player.setDynamicProperty(MARKER, JSON.stringify({ locked: st.locked, hud: st.hud, touch: st.touch })); break;
                    case "bar": {
                        const msg = tr(e.key, camName(e.cam, player, true), String(e.index), String(e.total));
                        if (e.key === `${NS}.view.connecting`) { st.connecting = e; st.notice = undefined; }
                        else if (e.notice) st.notice = { e, until: system.currentTick + NOTICE_TICKS };
                        else { st.bar = e; st.notice = undefined; st.connecting = undefined; }
                        player.onScreenDisplay.setActionBar(msg);
                        break;
                    }
                    case "screen": setScreen(e.key, e.on); break;
                    case "areaRemove": removeArea(e.name); break;
                    case "areaReadd": {
                        // one re-add per area, at the place it was added for (viewers sharing it wait together)
                        if (system.currentTick - (readdAt.get(e.name) ?? -1e9) < READD_GAP) break;
                        readdAt.set(e.name, system.currentTick);
                        const at = areaAt.get(e.name) ?? parseKey(e.cam);
                        removeArea(e.name);
                        if (at) addArea(e.name, at); // a name removed in this tick: the add waits 2 ticks
                        break;
                    }
                    case "clear": player.camera.clear(); break;
                    case "unlock":
                        for (const c of st?.locked ?? []) {
                            const on = () => safe(() => player.inputPermissions.setPermissionCategory(InputPermissionCategory[c], true));
                            // leaving with a jump: give Jump back a moment later, or the held button makes the body hop
                            if (c === "Jump" && reason === "jump") {
                                const t = system.runTimeout(() => { jumpGrace.delete(id); on(); }, JUMP_GRACE);
                                jumpGrace.set(id, t);
                            } else on();
                        }
                        break;
                    case "hudReset":
                        if (st?.hud?.length) player.onScreenDisplay.setHudVisibility(HudVisibility.Reset, st.hud);
                        if (st?.touch) player.onScreenDisplay.setHudVisibility(HudVisibility.Hide, [HudElement.TouchControls]);
                        break;
                    case "barClear": player.onScreenDisplay.setActionBar(txt(" ")); break;
                    case "markerDelete": player.setDynamicProperty(MARKER, undefined); live.delete(id); break;
                    case "say": player.sendMessage(tr(e.key, ...(e.args ?? []).map(argRaw))); break;
                    default: ctx.log(`unknown effect ${e.do}`);
                }
            });
        }
    }
    /** Effects that don't touch the player (dead or gone): screens and areas only; the marker stays. */
    function runDetached(effects) {
        for (const e of effects) {
            if (e.do === "screen") safe(() => setScreen(e.key, e.on));
            else if (e.do === "areaRemove") safe(() => removeArea(e.name));
        }
    }
    function removeArea(name) {
        pendingAdd.delete(name); // a deferred add of this name must not run any more
        const d = areaDim.get(name) ?? "minecraft:overworld";
        areaDim.delete(name);
        cmdOk(d, `tickingarea remove ${name}`);
        removedAt.set(name, system.currentTick);
    }
    function setScreen(key, on, block) {
        const b = block ?? blockAt(key);
        if (!b || b.typeId !== MON) return;
        const perm = /** @type {any} */ (b.permutation); // a custom state: not in the typings' vanilla state list
        if (perm.getState("vcams:screen") === on) return;
        b.setPermutation(perm.withState("vcams:screen", on));
    }

    function startView(player, list, index, source, scope) {
        const id = player.id;
        if (viewing.isViewing(id)) return; // never exit + reopen: a late form answer is dropped
        if (player.getComponent("minecraft:riding")) {
            safe(() => player.sendMessage(tr(`${NS}.view.riding`)));
            return;
        }
        const p = probe(player, scope)(list[index]);
        let pl = p?.exists ? viewing.plan(id, p) : null;
        let noArea = `${NS}.exit.pool_full`; // all our area names are in use
        if (pl && !areaCommand(pl, list[index])) { pl = null; noArea = `${NS}.exit.no_area`; } // the world refused it
        live.set(id, { player, locked: [], hud: [], touch: false, zone: "unknown", bar: undefined, connecting: undefined, notice: undefined, scope });
        run(player, id, viewing.open(id, list, index, source, p, pl, system.currentTick, noArea));
        if (!viewing.isViewing(id)) live.delete(id);
    }
    function stepView(player, dir) {
        const id = player.id;
        const st = live.get(id);
        if (!viewing.isViewing(id) || !st) return;
        const c = viewing.candidate(id, dir, probe(player, st.scope));
        let pl = c ? viewing.plan(id, c.p) : null;
        if (c && pl && !areaCommand(pl, c.cam)) {
            // the world has no slot for a new area: a viewer holding one alone moves it instead (no new slot needed)
            const mv = pl.kind === "new" ? viewing.pool.planMove(id, viewing.session(id)?.area ?? null) : null;
            pl = mv && areaCommand(mv, c.cam) ? mv : null;
        }
        run(player, id, viewing.step(id, c, pl, system.currentTick));
    }
    function endView(id, reason) {
        if (viewing.isViewing(id)) test.lastExit = { id, reason, tick: system.currentTick };
        const p = playerById(id);
        const dead = p && safe(() => (p.getComponent("minecraft:health")?.currentValue ?? 1) <= 0);
        if (p && !dead && reason !== "death") run(p, id, viewing.exit(id, reason), reason);
        else {
            runDetached(viewing.exit(id, reason, false));
            live.delete(id); // the marker stays on the player: restored at the next spawn
        }
    }
    /** A player that still carries our marker (crash, /reload, death, left while viewing): restore exactly that. */
    function restoreMarker(player) {
        const raw = player.getDynamicProperty(MARKER);
        if (raw === undefined || viewing.isViewing(player.id)) return false;
        let m = {};
        try { m = JSON.parse(String(raw)); } catch { /* broken: still clear below */ }
        safe(() => player.camera.clear());
        for (const c of Array.isArray(m.locked) ? m.locked : []) {
            if (LOCKS.includes(c)) safe(() => player.inputPermissions.setPermissionCategory(InputPermissionCategory[c], true));
        }
        const hud = Array.isArray(m.hud) ? m.hud.filter((h) => ALL_HUD.includes(h)) : [];
        if (hud.length) safe(() => player.onScreenDisplay.setHudVisibility(HudVisibility.Reset, hud));
        if (m.touch) safe(() => player.onScreenDisplay.setHudVisibility(HudVisibility.Hide, [HudElement.TouchControls]));
        player.setDynamicProperty(MARKER, undefined);
        return true;
    }

    // ── lists (tablet, monitor, /vcams:list) ─────────────────────────────────────────
    /**
     * scope: "own" (tablet; operators get an «All cameras» button), "all" (operators), {owner, monitor} (a monitor).
     * opts (the book): onPick(player, key) instead of watching, hint = the body's first line, back() = a «Back» button.
     * @param {{ onPick?: (p: any, key: string) => any, hint?: any, back?: () => any }} [opts]
     */
    async function openList(player, scope, source, title, page = 0, opts = {}) {
        const id = player.id;
        if (busy.has(id) || viewing.isViewing(id)) return;
        const rights = (s) => (s === "all" ? "all" : s === "own" ? "own" : { owner: s.owner });
        const viewer = () => ({ id: String(player.id), name: player.name, dim: player.dimension.id });
        const { list, otherDimension } = visibleCameras(viewer(), [...cams].map(([key, rec]) => ({ key, rec })), rights(scope));
        const pages = Math.max(1, Math.ceil(list.length / PAGE));
        page = Math.min(page, pages - 1);
        const shown = list.slice(page * PAGE, page * PAGE + PAGE);
        const monitorScope = typeof scope === "object";
        let first;
        if (list.length) first = opts.hint ?? tr(`${NS}.list.hint`);
        else if (monitorScope) first = tr(`${NS}.list.empty_monitor`, scope.owner.name);
        else if (scope === "all") first = tr(`${NS}.list.empty_all`);
        else if (otherDimension > 0) first = tr(`${NS}.list.only_other_dim`, String(otherDimension));
        else first = tr(`${NS}.list.empty_own`);
        const body = [first];
        if (list.length && otherDimension > 0 && scope === "own") body.push(tr(`${NS}.list.other_dim`, String(otherDimension)));
        if (list.length && !opts.onPick && !farCamsOn(settings)) body.push(tr(`${NS}.list.far_off`)); // setting 3
        if (pages > 1) body.push(tr(`${NS}.list.page`, String(page + 1), String(pages)));
        /** @type {{ text: any, icon?: string }[]} */
        const buttons = shown.map((c) => ({ text: c.own || scope !== "all" ? displayName(c.rec) : tr(`${NS}.cam.name_owner`, displayName(c.rec), c.rec.on), icon: ICON }));
        const more = pages > 1 ? buttons.push({ text: tr(`${NS}.list.more`) }) - 1 : -1;
        // the book's lists (opts.onPick) have no «All cameras» button: the book's main page has its own
        const allBtn = scope === "own" && !opts.onPick && ctx.isAdmin(player) ? buttons.push({ text: tr(`${NS}.list.all_title`) }) - 1 : -1;
        const back = opts.back ? buttons.push({ text: tr(`${NS}.book.btn.back`), icon: "textures/ui/arrow_left" }) - 1 : -1;
        const close = buttons.length === 0 ? buttons.push({ text: tr(`${NS}.list.close`) }) - 1 : -1;
        busy.add(id);
        let r;
        try {
            r = await show(actionForm(title, lines(...body), buttons), player, ctx.log);
        } finally {
            busy.delete(id);
        }
        if (!r || r.canceled || r.selection === undefined || r.selection === close || !player.isValid) return;
        if (r.selection === back) return opts.back?.();
        if (viewing.isViewing(id)) return; // a late answer while already watching: drop it
        // re-check after the answer — also before the next page: the rights, the monitor (same owner as at the tap) and
        // the camera may have changed
        const sc = scopeNow(player, scope);
        if (!sc) { safe(() => player.sendMessage(tr(`${NS}.cmd.no_access`))); return; }
        if (monitorScope && mons.get(scope.monitor)?.o !== scope.owner.id) {
            safe(() => player.sendMessage(tr(`${NS}.exit.monitor_gone`)));
            return;
        }
        if (monitorScope && !monitorUsable(player, scope.monitor)) { // setting 5 changed while the list was open
            safe(() => player.sendMessage(tr(`${NS}.monitor.owner_only`, scope.owner.name)));
            return;
        }
        if (r.selection === more) return openList(player, scope, source, title, (page + 1) % pages, opts);
        if (r.selection === allBtn) return openAll(player);
        const again = visibleCameras(viewer(), [...cams].map(([key, rec]) => ({ key, rec })), rights(sc)).list
            .filter((c) => allowed(player, c.rec, sc)).map((c) => c.key);
        const pick = shown[r.selection]?.key;
        if (!pick || !again.includes(pick)) {
            safe(() => player.sendMessage(tr(opts.onPick ? `${NS}.card.gone` : `${NS}.exit.camera_gone`)));
            return;
        }
        if (opts.onPick) return opts.onPick(player, pick);
        startView(player, again, again.indexOf(pick), source, sc);
    }
    function openTablet(player) {
        openList(player, "own", { kind: "tablet" }, tr("V-Tablet"));
    }
    /** @param {any} player @param {{ onPick?: (p: any, key: string) => any, hint?: any, back?: () => any }} [opts] */
    function openAll(player, opts) {
        if (!ctx.isAdmin(player)) return;
        return openList(player, "all", { kind: "command" }, tr(`${NS}.list.all_title`), 0, opts);
    }
    function openMonitor(player, key) {
        const rec = mons.get(key);
        if (!rec) {
            safe(() => player.sendMessage(tr(`${NS}.monitor.unregistered`)));
            return;
        }
        if (!monitorUsable(player, key)) {
            safe(() => player.sendMessage(tr(`${NS}.monitor.owner_only`, rec.on)));
            return;
        }
        openList(player, { owner: { id: rec.o, name: rec.on }, monitor: key }, { kind: "monitor", key }, tr(`${NS}.list.monitor_title`, rec.on));
    }
    /** A tap or use is a new press only if isFirstEvent or ≥ TAP_GAP ticks since the last one SEEN (held taps repeat). */
    function newPress(id, first) {
        const now = system.currentTick;
        const fresh = first || now - (lastTap.get(id) ?? -999) >= TAP_GAP;
        lastTap.set(id, now);
        return fresh;
    }

    // ── events ────────────────────────────────────────────────────────────────────
    function subscribe() {
        world.afterEvents.playerPlaceBlock.subscribe((ev) => {
            if (!loaded) return;
            const t = ev.block.typeId;
            if (t === CAM || t === MON) register(ev.block, ev.player);
        });
        world.afterEvents.playerBreakBlock.subscribe((ev) => {
            const key = keyOfBlock(ev.brokenBlockPermutation.type.id, ev.dimension.id, ev.block.location);
            if (key) unregister(key);
        });
        world.afterEvents.blockExplode.subscribe((ev) => {
            const key = keyOfBlock(ev.explodedBlockPermutation.type.id, ev.dimension.id, ev.block.location);
            if (key) unregister(key);
        });
        world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
            const p = ev.player;
            if (viewing.isViewing(p.id)) { ev.cancel = true; return; } // no accidental actions while viewing
            const isMon = ev.block.typeId === MON;
            const item = ev.itemStack?.typeId;
            const tablet = item === TABLET, book = item === BOOK;
            if (!isMon && !tablet && !book) return;
            // the tablet and the book on a block that does something (doors, chests, levers…) let it act; sneak + tap
            // opens the list / the book (decision 9; the book follows the same rule: on PC and gamepad indoors the
            // crosshair is nearly always on a block, and such a tap gives no itemUse)
            if (!isMon && isInteractiveBlock(ev.block.typeId, !!safe(() => ev.block.getComponent("minecraft:inventory"))) && !p.isSneaking) return;
            ev.cancel = true;
            if (!newPress(p.id, ev.isFirstEvent)) return;
            const { x, y, z } = ev.block.location;
            const d = ev.block.dimension.id;
            if (isMon) {
                const key = monKey(d, x, y, z);
                system.run(() => openMonitor(p, key));
            } else if (book) {
                // the book on a V-Cam: its card (own camera, or any camera for an operator); else the book
                const key = ev.block.typeId === CAM ? camKey(d, x, y, z) : undefined;
                system.run(() => safe(() => (key && canSeeCard(p, key) ? ctx.openCard?.(p, key) : ctx.openBook?.(p))));
            } else system.run(() => openTablet(p));
        });
        world.beforeEvents.playerBreakBlock.subscribe((ev) => {
            if (viewing.isViewing(ev.player.id)) ev.cancel = true;
        });
        world.beforeEvents.playerInteractWithEntity.subscribe((ev) => {
            if (viewing.isViewing(ev.player.id)) ev.cancel = true;
        });
        world.beforeEvents.itemUse.subscribe((ev) => {
            const p = ev.source;
            if (!viewing.isViewing(p.id)) return;
            ev.cancel = true;
            const st = live.get(p.id);
            const msg = st && barText(st, viewing.session(p.id), system.currentTick);
            if (msg) system.run(() => safe(() => p.onScreenDisplay.setActionBar(msg))); // the Watch button: show the line
        });
        world.afterEvents.itemUse.subscribe((ev) => {
            const t = ev.itemStack?.typeId;
            if ((t !== TABLET && t !== BOOK) || !loaded) return;
            if (!newPress(ev.source.id, false)) return;
            if (t === TABLET) openTablet(ev.source);
            else safe(() => ctx.openBook?.(ev.source));
        });
        world.afterEvents.playerButtonInput.subscribe((ev) => {
            const p = ev.player;
            const sess = viewing.session(p.id);
            if (!sess) return;
            if (ev.button === InputButton.Jump) {
                if (system.currentTick - (sess.since ?? 0) < JUMP_ARM) return; // the press that picked the camera (gamepad)
                system.run(() => endView(p.id, "jump"));
            } else system.run(() => stepView(p, +1));
        }, { buttons: [InputButton.Jump, InputButton.Sneak], state: ButtonState.Pressed });
        world.afterEvents.entityHurt.subscribe((ev) => {
            const id = ev.hurtEntity.id;
            if (!viewing.isViewing(id)) return;
            const st = live.get(id);
            const hp = safe(() => ev.hurtEntity.getComponent("minecraft:health"));
            // a lethal hit: endView sees the player dead, keeps the marker (death ends a view whatever setting 4 says)
            if (damageExitOn(settings) || !st || !hp || hp.currentValue <= 0) { endView(id, "damage"); return; }
            // setting 4 off: the view goes on, but the viewer is told (the HUD with the hearts is hidden)
            const now = system.currentTick;
            if (now - (st.hurtAt ?? -1e9) < HURT_NOTICE_GAP) return;
            st.hurtAt = now;
            const msg = tr(`${NS}.view.hurt`, String(Math.ceil(hp.currentValue)), String(Math.ceil(hp.effectiveMax)));
            st.notice = { e: { msg }, until: now + NOTICE_TICKS };
            safe(() => st.player.onScreenDisplay.setActionBar(msg));
        }, { entityTypes: ["minecraft:player"] });
        world.afterEvents.entityDie.subscribe((ev) => {
            const id = ev.deadEntity.id;
            if (viewing.isViewing(id)) endView(id, "death");
        }, { entityTypes: ["minecraft:player"] });
        world.afterEvents.playerSpawn.subscribe((ev) => {
            const p = ev.player;
            if (viewing.isViewing(p.id)) endView(p.id, "respawn");
            restoreMarker(p);
        });
        world.afterEvents.playerDimensionChange.subscribe((ev) => {
            if (viewing.isViewing(ev.player.id)) endView(ev.player.id, "dimension");
        });
        world.afterEvents.playerGameModeChange.subscribe((ev) => {
            if (viewing.isViewing(ev.player.id)) endView(ev.player.id, "gamemode");
        });
        world.afterEvents.playerLeave.subscribe((ev) => {
            if (viewing.isViewing(ev.playerId)) endView(ev.playerId, "leave");
            live.delete(ev.playerId);
            lastTap.delete(ev.playerId);
            busy.delete(ev.playerId);
            placedThisTick.delete(ev.playerId);
            limitToldAt.delete(ev.playerId);
            const g = jumpGrace.get(ev.playerId);
            if (g !== undefined) { system.clearRun(g); jumpGrace.delete(ev.playerId); }
        });

        // the view: confirmation of far cameras, the jump fallback, the joystick, the camera still there, the actionbar.
        // Counts runs (every JOY ticks): a modulo on currentTick never fires when the interval starts on an odd tick.
        let runs = 0;
        system.runInterval(() => {
            if (!loaded) return;
            runs++;
            const now = system.currentTick;
            const checkNow = runs % (VIEW_CHECK / JOY) === 0, barNow = runs % (BAR_REFRESH / JOY) === 0;
            for (const [id, s] of [...live]) {
                const p = s.player;
                if (!viewing.session(id)) continue;
                if (!p?.isValid) { endView(id, "leave"); continue; }
                // a missed button event (an input mode that doesn't report it while locked): read the state — a press counts
                // only after the button was seen up during this view (a button held from picking the camera doesn't)
                if (now - (viewing.session(id)?.since ?? now) >= JUMP_ARM) {
                    const js = safe(() => p.inputInfo.getButtonState(InputButton.Jump));
                    if (js === ButtonState.Released) s.jumpUp = true;
                    else if (js === ButtonState.Pressed && s.jumpUp) {
                        endView(id, "jump");
                        continue;
                    }
                }
                const v = safe(() => p.inputInfo.getMovementVector());
                if (v) {
                    const j = joystick(s.zone, v.x);
                    s.zone = j.zone;
                    if (j.action) stepView(p, j.action === "next" ? +1 : -1); // also while connecting: skip a slow camera
                }
                const sess = viewing.session(id); // after a possible switch
                if (!sess) continue;
                if (checkNow) {
                    if (parseKey(sess.cam)?.dim !== safe(() => p.dimension.id)) { endView(id, "dimension"); continue; }
                    if (s.scope === "all" && !ctx.isAdmin(p)) { endView(id, "deop"); continue; } // de-opped
                    // setting 5 switched to «owner and operators» while a guest watches through the monitor
                    if (typeof s.scope === "object" && !monitorUsable(p, s.scope.monitor)) { endView(id, "monitorOwner"); continue; }
                    const tc = viewing.timeCheck(id, now); // the far-view limit (owner decision 10)
                    if (tc.length) {
                        run(p, id, tc, "timeLimit");
                        if (!viewing.isViewing(id)) continue;
                    }
                }
                const b = checkNow || !sess.confirmed ? blockAt(sess.cam) : undefined;
                if (b && b.typeId !== CAM) {
                    endView(id, "cameraGone"); // unregistered only by the poll (two readings)
                    if (!suspect.has(sess.cam)) suspect.set(sess.cam, now);
                    continue;
                }
                if (!sess.confirmed) {
                    if (b && !test.holdConfirm) run(p, id, viewing.confirm(id)); // the server has the camera's chunk: show it
                    else if (checkNow) run(p, id, viewing.waiting(id, now), "signalLost");
                }
                if (barNow && viewing.isViewing(id)) {
                    const msg = barText(s, viewing.session(id), now);
                    if (msg) safe(() => p.onScreenDisplay.setActionBar(msg));
                }
            }
        }, JOY);

        // the registry: blocks that vanished without an event (/setblock, /fill…) — seen wrong on two readings ≥ 3 ticks
        // apart; a cursor spreads the keys (each one about every POLL_EVERY ticks, whatever their number)
        let cursor = 0;
        system.runInterval(() => {
            if (!loaded) return;
            const keys = [...cams.keys(), ...mons.keys()];
            if (!keys.length) return;
            const per = Math.max(1, Math.ceil(keys.length / (POLL_EVERY / 2)));
            const now = system.currentTick;
            for (let n = 0; n < per; n++) {
                const key = keys[cursor++ % keys.length];
                const type = key.startsWith(CAM_PREFIX) ? CAM : MON;
                const b = blockAt(key);
                if (!b) continue; // unloaded: unknown, never "gone"
                if (b.typeId === type) {
                    suspect.delete(key);
                    if (type === MON && viewing.monitorViewers(key) === 0) safe(() => setScreen(key, false, b));
                    continue;
                }
                const since = suspect.get(key);
                if (since === undefined) suspect.set(key, now);
                else if (now - since >= 3) unregister(key);
            }
        }, 2);
    }

    // ── settings (decision 13) ───────────────────────────────────────────────────────
    /**
     * The one way settings change (the book, «Reset», the load, the E2E): applies what changed to the views that run
     * (1: close times, 2: the pool's limit, 3: far views end, 5: guests are checked at once) and stores the values.
     * @param {Record<string, string>} next choice ids (settings.js keeps them valid)
     * @param {any} [by] the operator who changed them (logged; undefined = the load, nothing stored)
     * @returns {string[]} the ids of the options that changed
     */
    function applySettings(next, by) {
        const prev = settings;
        settings = { ...next };
        const changed = changedOptions(prev, settings);
        const now = system.currentTick;
        if (!by || changed.includes("farLimit")) {
            for (const [id, fx] of viewing.setFarLimit(farLimitTicks(settings), now)) {
                const st = live.get(id);
                if (st?.player?.isValid) run(st.player, id, fx);
            }
        }
        viewing.pool.limit = farSlots(settings);
        if (!by || changed.includes("farCams")) for (const id of viewing.setFarOn(farCamsOn(settings))) endView(id, "farOff");
        if (changed.includes("monitor")) {
            for (const [id, st] of [...live]) {
                if (typeof st.scope === "object" && st.player?.isValid && !monitorUsable(st.player, st.scope.monitor)) endView(id, "monitorOwner");
            }
        }
        if (by) {
            safe(() => world.setDynamicProperty(SETTINGS_PROP, serializeSettings(settings, settingsExtra)));
            ctx.log(`settings changed by ${by.name}: ${changed.map((k) => `${k}=${settings[k]}`).join(" ") || "(nothing)"}`);
        }
        return changed;
    }
    function loadSettings() {
        const raw = safe(() => world.getDynamicProperty(SETTINGS_PROP));
        const p = parseStored(raw);
        if (!p.ok) ctx.log(`settings unreadable, the defaults are used: ${String(raw).slice(0, 80)}`);
        if (p.bad.length) ctx.log(`settings: unknown values ignored: ${p.bad.join(" ")}`);
        settingsExtra = p.extra;
        applySettings(p.values);
        ctx.log(`settings: ${settingsText(settings)}`);
    }

    // ── camera names (decision 14) ───────────────────────────────────────────────────
    /**
     * Rename a camera from its card. Written over the record as it is NOW, and only if it is still the camera the card
     * showed (same owner id and number): a camera broken meanwhile, or replaced by someone else's in the same cell, is
     * never revived or taken over. Rights are checked now (owner, or an operator).
     * @returns {{ ok?: true, error?: "gone" | "rights" | "too_long" | "chars", name?: string }}
     */
    function renameCamera(player, key, shown, raw) {
        if (!player?.isValid) return { error: "gone" };
        const cur = cams.get(key);
        if (!cur || cur.o !== shown.o || cur.n !== shown.n) return { error: "gone" };
        if (!owns(player, cur) && !ctx.isAdmin(player)) return { error: "rights" };
        const c = cleanName(raw);
        if (c.error) return { error: c.error, name: c.name };
        const old = cur.nm ?? "";
        /** @type {any} */
        const rec = { ...cur };
        if (c.name) rec.nm = c.name;
        else delete rec.nm;
        cams.set(key, rec);
        world.setDynamicProperty(key, encodeCam(rec));
        ctx.log(`rename ${key} "${old}" -> "${c.name}" by ${player.name}`);
        if (!owns(player, cur)) {
            // an operator renamed someone's camera: its owner hears about it (if in the game)
            const owner = world.getPlayers().find((q) => owns(q, cur));
            if (owner) safe(() => owner.sendMessage(tr(`${NS}.card.renamed_by_op`, displayName(cur), displayName(rec), player.name)));
        }
        return { ok: true, name: c.name };
    }
    /** May this player open this camera's card (and rename it)? Its owner, or an operator. */
    function canSeeCard(player, key) {
        const rec = cams.get(key);
        return !!rec && (owns(player, rec) || ctx.isAdmin(player));
    }
    /** What a camera's card shows (own = the viewer owns it). undefined = no such camera any more. */
    function cameraCard(key, viewer) {
        const rec = cams.get(key);
        const k = parseKey(key);
        if (!rec || !k) return undefined;
        const m = mountOf(statesOf(rec));
        return {
            key, rec, name: displayName(rec), own: !!viewer && owns(viewer, rec), owner: rec.on, n: rec.n,
            x: k.x, y: k.y, z: k.z, dim: k.dim, mount: m.mount, dir: m.dir,
        };
    }
    /** Who watches what now (the operators' «status and views» page). */
    const viewers = () => [...viewing.sessions].map(([id, s]) => ({
        id, name: live.get(id)?.player?.name ?? id, cam: s.cam, camName: camName(s.cam, live.get(id)?.player), far: !!s.area,
    }));
    /** An operator closes someone's view from the book: only if they still watch (no full unstick, unlike release()). */
    function closeView(op, id) {
        if (!ctx.isAdmin(op) || !viewing.isViewing(id)) return false;
        const name = live.get(id)?.player?.name ?? playerById(id)?.name ?? id; // read before endView drops the live entry
        endView(id, "command");
        ctx.log(`view of ${name} closed by ${op.name}`);
        return true;
    }

    // ── setting 6: cameras per player — the V-Cam block's custom component (blocks/v_cam.json "vcams:cam_rules") ──
    const placedThisTick = new Map(); // playerId → {tick, n}: placements let through in this tick (registered later)
    const limitToldAt = new Map(); // playerId → tick of the last «limit» line (held taps repeat)
    const camRules = {
        /** @param {any} e BlockComponentPlayerPlaceBeforeEvent (read-only: only cancel; the message via system.run) */
        beforeOnPlayerPlace(e) {
            const p = e.player;
            if (!p || !loaded) return;
            const limit = perPlayerLimit(settings);
            if (limit == null || ctx.isAdmin(p)) return;
            const now = system.currentTick;
            const t = placedThisTick.get(p.id);
            const extra = t && t.tick === now ? t.n : 0;
            let mine = 0;
            for (const r of cams.values()) if (owns(p, r)) mine++;
            if (mine + extra < limit) {
                placedThisTick.set(p.id, { tick: now, n: extra + 1 });
                return;
            }
            e.cancel = true;
            if (now - (limitToldAt.get(p.id) ?? -1e9) < 40) return;
            limitToldAt.set(p.id, now);
            const pid = p.id;
            system.run(() => {
                const q = playerById(pid);
                if (q) safe(() => q.sendMessage(tr(`${NS}.cam.limit`, String(limit), String(mine))));
            });
        },
    };

    // ── init (worldLoad, fail-closed in main.js) ─────────────────────────────────────
    function init() {
        load();
        loadSettings();
        for (const name of AreaPool.allNames()) for (const d of DIMS) cmdOk(d, `tickingarea remove ${name}`);
        for (const p of world.getPlayers()) restoreMarker(p);
        loaded = true;
    }

    /** Operators: end a player's view and give everything back (support). → true if anything was restored. */
    function release(player) {
        if (viewing.isViewing(player.id)) { endView(player.id, "command"); return true; }
        if (restoreMarker(player)) return true;
        // nothing of ours is recorded: an explicit operator action may still unstick the camera and the controls
        safe(() => player.camera.clear());
        for (const c of LOCKS) safe(() => player.inputPermissions.setPermissionCategory(InputPermissionCategory[c], true));
        safe(() => player.onScreenDisplay.resetHudElementsVisibility());
        return false;
    }
    /** Anyone: leave the view (/vcams:exit — the way out that needs no button). */
    function exitSelf(player) {
        if (viewing.isViewing(player.id)) { endView(player.id, "self"); return true; }
        return restoreMarker(player);
    }
    const isViewing = (player) => viewing.isViewing(player.id);
    const counts = () => ({ cams: cams.size, mons: mons.size, viewers: viewing.sessions.size, areas: viewing.pool.inUse(), budget: Math.min(viewing.pool.budget, viewing.pool.limit) });

    return {
        subscribe, init, release, exitSelf, isViewing, counts, openList, openTablet, openAll, openMonitor,
        startView, stepView, endView,
        isBusy: (player) => busy.has(player.id), applySettings, settings: () => ({ ...settings }), renameCamera, cameraCard, canSeeCard, viewers, closeView, camRules,
        displayName, camName, monitorUsable, ownCount: (player) => [...cams.values()].filter((r) => owns(player, r)).length,
        // for the E2E build
        _: { cams, mons, viewing, live, probe, register, unregister, restoreMarker, MARKER, suspect, test, placedThisTick },
    };
}
