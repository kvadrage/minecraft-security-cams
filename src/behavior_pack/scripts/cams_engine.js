// V-Cams — cams_engine.js: the engine layer of cameras, monitors, the tablet and the view (docs/v0.1-SPEC.md §4).
// Pure decisions live in cams.js / view.js; this file reads and writes the world and carries out the ordered
// effects view.js returns. Before-events are read-only: they only cancel; actions run in system.run.
import {
    world, system, InputPermissionCategory, InputButton, ButtonState, HudElement, HudVisibility,
} from "@minecraft/server";
import {
    camKey, monKey, parseKey, encodeCam, decodeCam, encodeMon, decodeMon, nextNumber, owns, visibleCameras,
    viewPose, frontCell, statesOf, distance2d, isInteractiveBlock, isSeeThrough, CAM_PREFIX, MON_PREFIX,
} from "./cams.js";
import { Viewing, AreaPool, joystick, chunkOf } from "./view.js";
import { actionForm, show } from "./forms.js";
import { tr, txt, lines, NS } from "./text.js";

export const CAM = "vcams:v_cam", MON = "vcams:v_monitor", TABLET = "vcams:v_tablet";
const MARKER = "vcams:view"; // player property: what we changed while viewing (restored on any spawn / reload)
const LOCKS = ["Movement", "Jump", "Sneak"];
const NEAR = 32; // blocks: a camera this close whose chunk is loaded needs no ticking area
const AREA_RADIUS = 2; // chunks (F9)
const JOY = 2, VIEW_CHECK = 10, BAR_REFRESH = 40, TAP_GAP = 10, JUMP_GRACE = 6, NOTICE_TICKS = 60, READD_GAP = 100;
const POLL_EVERY = 40; // every registered block is looked at about once per POLL_EVERY ticks (a cursor spreads the work)
const PAGE = 20; // cameras per list page
const ICON = "textures/items/vcams/v_cam";
const DIMS = ["minecraft:overworld", "minecraft:nether", "minecraft:the_end"];
const ALL_HUD = Object.values(HudElement).filter((v) => typeof v === "number");

/**
 * @param {{ isAdmin: (p: any) => boolean, log: (m: string) => void }} ctx
 */
export function createEngine(ctx) {
    const cams = new Map(); // camKey → record
    const mons = new Map(); // monKey → record
    const viewing = new Viewing({ budget: 4 });
    const live = new Map(); // playerId → {player, locked, hud, touch, zone, bar, connecting, notice, scope}
    /** E2E seam (never set in play): hold the confirmation of far views, to test what happens while one connects;
     * lastExit records the reason that reached endView (which event ended a view). */
    const test = { holdConfirm: false, lastExit: /** @type {any} */ (null) };
    /** The bottom line now: a live notice, else «Connecting…» while unconfirmed, else the steady line. */
    const barText = (st, sess, now) => (st.notice && st.notice.until > now ? st.notice.msg : sess && !sess.confirmed && st.connecting ? st.connecting : st.bar);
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
            safe(() => player.sendMessage(tr(`${NS}.cam.placed`, tr(`${NS}.cam.name`, String(rec.n)))));
            if (safe(() => facesBlock(block, st))) safe(() => player.sendMessage(tr(`${NS}.cam.blocked`)));
        } else if (block.typeId === MON) {
            const key = monKey(d, x, y, z);
            const rec = { o: String(player.id), on: player.name };
            mons.set(key, rec);
            world.setDynamicProperty(key, encodeMon(rec));
            safe(() => player.sendMessage(tr(`${NS}.monitor.placed`)));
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
        return owns(scope.owner, rec) && mons.get(scope.monitor)?.o === scope.owner.id;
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
    /** «Camera N», and «Camera N ∙ owner» for someone else's camera (a monitor's guest, an operator's «All cameras»). */
    const camName = (key, viewer) => {
        const rec = cams.get(key);
        const name = tr(`${NS}.cam.name`, String(rec?.n ?? "?"));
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
        if (!pl || pl.kind === "none" || pl.kind === "keep" || pl.kind === "share") return true;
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
                    case "lock":
                        for (const c of LOCKS) {
                            const cat_ = InputPermissionCategory[c];
                            if (player.inputPermissions.isPermissionCategoryEnabled(cat_)) {
                                player.inputPermissions.setPermissionCategory(cat_, false);
                                if (!st.locked.includes(c)) st.locked.push(c);
                            }
                        }
                        break;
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
                        const msg = tr(e.key, camName(e.cam, player), String(e.index), String(e.total));
                        if (e.key === `${NS}.view.connecting`) { st.connecting = msg; st.notice = undefined; }
                        else if (e.notice) st.notice = { msg, until: system.currentTick + NOTICE_TICKS };
                        else { st.bar = msg; st.notice = undefined; st.connecting = undefined; }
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
                            if (c === "Jump" && reason === "jump") system.runTimeout(on, JUMP_GRACE);
                            else on();
                        }
                        break;
                    case "hudReset":
                        if (st?.hud?.length) player.onScreenDisplay.setHudVisibility(HudVisibility.Reset, st.hud);
                        if (st?.touch) player.onScreenDisplay.setHudVisibility(HudVisibility.Hide, [HudElement.TouchControls]);
                        break;
                    case "barClear": player.onScreenDisplay.setActionBar(txt(" ")); break;
                    case "markerDelete": player.setDynamicProperty(MARKER, undefined); live.delete(id); break;
                    case "say": player.sendMessage(tr(e.key)); break;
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
    /** scope: "own" (tablet; operators get an «All cameras» button), "all" (operators), {owner, monitor} (a monitor). */
    async function openList(player, scope, source, title, page = 0) {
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
        if (list.length) first = tr(`${NS}.list.hint`);
        else if (monitorScope) first = tr(`${NS}.list.empty_monitor`, scope.owner.name);
        else if (scope === "all") first = tr(`${NS}.list.empty_all`);
        else if (otherDimension > 0) first = tr(`${NS}.list.only_other_dim`, String(otherDimension));
        else first = tr(`${NS}.list.empty_own`);
        const body = [first];
        if (list.length && otherDimension > 0 && scope === "own") body.push(tr(`${NS}.list.other_dim`, String(otherDimension)));
        if (pages > 1) body.push(tr(`${NS}.list.page`, String(page + 1), String(pages)));
        /** @type {{ text: any, icon?: string }[]} */
        const buttons = shown.map((c) => ({ text: c.own || scope !== "all" ? tr(`${NS}.cam.name`, String(c.rec.n)) : tr(`${NS}.cam.name_owner`, tr(`${NS}.cam.name`, String(c.rec.n)), c.rec.on), icon: ICON }));
        const more = pages > 1 ? buttons.push({ text: tr(`${NS}.list.more`) }) - 1 : -1;
        const allBtn = scope === "own" && ctx.isAdmin(player) ? buttons.push({ text: tr(`${NS}.list.all_title`) }) - 1 : -1;
        const close = buttons.length === 0 ? buttons.push({ text: tr(`${NS}.list.close`) }) - 1 : -1;
        busy.add(id);
        let r;
        try {
            r = await show(actionForm(title, lines(...body), buttons), player, ctx.log);
        } finally {
            busy.delete(id);
        }
        if (!r || r.canceled || r.selection === undefined || r.selection === close || !player.isValid) return;
        if (r.selection === more) return openList(player, scope, source, title, (page + 1) % pages);
        if (r.selection === allBtn) return openAll(player);
        if (viewing.isViewing(id)) return; // a late answer while already watching: drop it
        // re-check after the answer: the rights, the monitor (same owner as at the tap) and the camera may have changed
        const sc = scopeNow(player, scope);
        if (!sc) { safe(() => player.sendMessage(tr(`${NS}.cmd.no_access`))); return; }
        if (monitorScope && mons.get(scope.monitor)?.o !== scope.owner.id) {
            safe(() => player.sendMessage(tr(`${NS}.exit.monitor_gone`)));
            return;
        }
        const again = visibleCameras(viewer(), [...cams].map(([key, rec]) => ({ key, rec })), rights(sc)).list
            .filter((c) => allowed(player, c.rec, sc)).map((c) => c.key);
        const pick = shown[r.selection]?.key;
        if (!pick || !again.includes(pick)) {
            safe(() => player.sendMessage(tr(`${NS}.exit.camera_gone`)));
            return;
        }
        startView(player, again, again.indexOf(pick), source, sc);
    }
    function openTablet(player) {
        openList(player, "own", { kind: "tablet" }, tr("V-Tablet"));
    }
    function openAll(player) {
        if (!ctx.isAdmin(player)) return;
        openList(player, "all", { kind: "command" }, tr(`${NS}.list.all_title`));
    }
    function openMonitor(player, key) {
        const rec = mons.get(key);
        if (!rec) {
            safe(() => player.sendMessage(tr(`${NS}.monitor.unregistered`)));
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
            const tablet = ev.itemStack?.typeId === TABLET;
            if (!isMon && !tablet) return;
            // the tablet on a block that does something (doors, chests, levers…) lets it act; sneak + tap opens the list
            if (!isMon && isInteractiveBlock(ev.block.typeId, !!safe(() => ev.block.getComponent("minecraft:inventory"))) && !p.isSneaking) return;
            ev.cancel = true;
            if (!newPress(p.id, ev.isFirstEvent)) return;
            const { x, y, z } = ev.block.location;
            const key = isMon ? monKey(ev.block.dimension.id, x, y, z) : undefined;
            system.run(() => (key ? openMonitor(p, key) : openTablet(p)));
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
            if (ev.itemStack?.typeId !== TABLET || !loaded) return;
            if (!newPress(ev.source.id, false)) return;
            openTablet(ev.source);
        });
        world.afterEvents.playerButtonInput.subscribe((ev) => {
            const p = ev.player;
            if (!viewing.isViewing(p.id)) return;
            system.run(() => (ev.button === InputButton.Jump ? endView(p.id, "jump") : stepView(p, +1)));
        }, { buttons: [InputButton.Jump, InputButton.Sneak], state: ButtonState.Pressed });
        world.afterEvents.entityHurt.subscribe((ev) => {
            const id = ev.hurtEntity.id;
            if (viewing.isViewing(id)) endView(id, "damage"); // a lethal hit: endView sees the player dead, keeps the marker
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
                // a missed button event (an input mode that doesn't report it while locked): read the state
                if (now - (viewing.session(id)?.since ?? now) >= JUMP_GRACE && safe(() => p.inputInfo.getButtonState(InputButton.Jump)) === ButtonState.Pressed) {
                    endView(id, "jump");
                    continue;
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

    // ── init (worldLoad, fail-closed in main.js) ─────────────────────────────────────
    function init() {
        load();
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
    const counts = () => ({ cams: cams.size, mons: mons.size, viewers: viewing.sessions.size, areas: viewing.pool.inUse(), budget: viewing.pool.budget });
    /** Who holds which area (for /vcams:status). */
    const areaHolders = () => [...viewing.pool.areas.keys()].map((name) => ({
        name, holders: viewing.pool.holdersOf(name).map((h) => live.get(h)?.player?.name ?? h),
    }));

    return {
        subscribe, init, release, exitSelf, isViewing, counts, areaHolders, openList, openTablet, openAll, openMonitor,
        startView, stepView, endView,
        // for the E2E build
        _: { cams, mons, viewing, live, probe, register, unregister, restoreMarker, MARKER, suspect, test },
    };
}
