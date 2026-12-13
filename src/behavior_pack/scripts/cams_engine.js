// V-Cams — cams_engine.js: the engine layer of cameras, monitors, the tablet and the view (docs/v0.1-SPEC.md §4).
// Pure decisions live in cams.js / view.js; this file reads and writes the world and carries out the ordered
// effects view.js returns. Before-events are read-only: they only cancel; actions run in system.run.
import {
    world, system, InputPermissionCategory, InputButton, ButtonState, HudElement, GameMode,
} from "@minecraft/server";
import {
    camKey, monKey, parseKey, encodeCam, decodeCam, encodeMon, decodeMon, nextNumber, owns, visibleCameras,
    viewPose, statesOf, distance2d, CAM_PREFIX, MON_PREFIX,
} from "./cams.js";
import { Viewing, joystick } from "./view.js";
import { actionForm, show } from "./forms.js";
import { tr, txt, cat, lines, NS } from "./text.js";

export const CAM = "vcams:v_cam", MON = "vcams:v_monitor", TABLET = "vcams:v_tablet";
const MARKER = "vcams:view"; // player property: what we changed while viewing (restored on any spawn/reload)
const LOCKS = ["Movement", "Jump", "Sneak"];
const NEAR = 32; // blocks: a camera this close whose chunk is loaded needs no ticking area
const AREA_RADIUS = 2; // chunks (F9)
const POLL = 40, VIEW_CHECK = 10, JOY = 2, BAR_REFRESH = 40, TAP_GAP = 10;
const ICON = "textures/items/vcams/v_cam";

/**
 * @param {{ isAdmin: (p: any) => boolean, log: (m: string) => void }} ctx
 */
export function createEngine(ctx) {
    const cams = new Map(); // camKey → record
    const mons = new Map(); // monKey → record
    const viewing = new Viewing({ budget: 4 });
    const live = new Map(); // playerId → {player, locked: string[], zone, bar}
    const areaDim = new Map(); // area name → dimension id
    const suspect = new Map(); // key → tick first seen wrong (poll)
    const lastTap = new Map(); // playerId → tick
    const clearOnSpawn = new Set(); // died while viewing: clear again on respawn (F6: the view survives death)
    let loaded = false;

    const dimOf = (id) => world.getDimension(id);
    const blockAt = (key) => {
        const k = parseKey(key);
        if (!k) return undefined;
        try { return dimOf(k.dim).getBlock({ x: k.x, y: k.y, z: k.z }); } catch { return undefined; }
    };
    const playerById = (id) => world.getPlayers().find((p) => p.id === id);
    const safe = (f) => { try { return f(); } catch (e) { ctx.log(`${e}`); return undefined; } };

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
            const rec = { o: String(player.id), on: player.name, n: nextNumber(numbers), f: st["minecraft:block_face"], d: st["minecraft:cardinal_direction"] };
            const key = camKey(d, x, y, z);
            cams.set(key, decodeCam(encodeCam(rec)));
            world.setDynamicProperty(key, encodeCam(rec));
            safe(() => player.sendMessage(tr(`${NS}.cam.placed`, tr(`${NS}.cam.name`, String(rec.n)))));
        } else if (block.typeId === MON) {
            const key = monKey(d, x, y, z);
            const rec = { o: String(player.id), on: player.name };
            mons.set(key, rec);
            world.setDynamicProperty(key, encodeMon(rec));
        }
    }
    function unregister(key) {
        if (key.startsWith(CAM_PREFIX)) {
            if (!cams.delete(key)) return;
            for (const id of viewing.viewersOfCamera(key)) endView(id, "cameraGone");
        } else {
            if (!mons.delete(key)) return;
            for (const id of viewing.viewersFromMonitor(key)) endView(id, "monitorGone");
        }
        world.setDynamicProperty(key, undefined);
        suspect.delete(key);
    }
    const keyOfBlock = (typeId, dim, loc) => (typeId === CAM ? camKey(dim, loc.x, loc.y, loc.z) : typeId === MON ? monKey(dim, loc.x, loc.y, loc.z) : undefined);

    // ── the view: probe + effects ────────────────────────────────────────────────────
    function probe(player) {
        return (key) => {
            const rec = cams.get(key);
            const k = parseKey(key);
            if (!rec || !k) return { exists: false };
            const b = blockAt(key);
            if (b && b.typeId !== CAM) return { exists: false };
            const same = player.dimension.id === k.dim;
            return {
                exists: same,
                pose: viewPose({ x: k.x, y: k.y, z: k.z }, b ? b.permutation.getAllStates() : statesOf(rec)),
                near: same && distance2d(player.location, k) <= NEAR,
                loaded: !!b,
            };
        };
    }
    function camName(key) {
        const rec = cams.get(key);
        return tr(`${NS}.cam.name`, String(rec?.n ?? "?"));
    }
    function marker(player, data) {
        if (data === undefined) player.setDynamicProperty(MARKER, undefined);
        else player.setDynamicProperty(MARKER, JSON.stringify(data));
    }
    /** Carry out view.js effects, in order, each on its own (a failing one never skips the rest). */
    function run(player, id, effects) {
        const st = live.get(id);
        for (const e of effects) {
            safe(() => {
                switch (e.do) {
                    case "marker": marker(player, { locked: st?.locked ?? [], area: e.area ?? null }); break;
                    case "areaAdd": {
                        const k = parseKey(e.cam);
                        dimOf(k.dim).runCommand(`tickingarea add circle ${k.x} ${k.y} ${k.z} ${AREA_RADIUS} ${e.name} false`);
                        areaDim.set(e.name, k.dim);
                        break;
                    }
                    case "areaRemove": removeArea(e.name); break;
                    case "fade":
                        player.camera.fade({
                            fadeColor: { red: 0, green: 0, blue: 0 },
                            fadeTime: e.long ? { fadeInTime: 0.25, holdTime: 2.5, fadeOutTime: 0.4 } : { fadeInTime: 0.1, holdTime: 0.15, fadeOutTime: 0.25 },
                        });
                        break;
                    case "camera": player.camera.setCamera("minecraft:free", { location: e.pose.location, rotation: e.pose.rotation }); break;
                    case "lock": {
                        const s = live.get(id) ?? { player, locked: [], zone: "center", bar: undefined };
                        for (const c of LOCKS) {
                            const cat_ = InputPermissionCategory[c];
                            if (player.inputPermissions.isPermissionCategoryEnabled(cat_)) {
                                player.inputPermissions.setPermissionCategory(cat_, false);
                                if (!s.locked.includes(c)) s.locked.push(c);
                            }
                        }
                        live.set(id, s);
                        marker(player, { locked: s.locked, area: viewing.session(id)?.area ?? null });
                        break;
                    }
                    case "hud": player.onScreenDisplay.hideAllExcept([HudElement.TouchControls]); break;
                    case "bar": {
                        const msg = tr(e.key, camName(e.cam), String(e.index), String(e.total));
                        const s = live.get(id);
                        if (s) s.bar = msg;
                        player.onScreenDisplay.setActionBar(msg);
                        break;
                    }
                    case "screen": setScreen(e.key, e.on); break;
                    case "clear": player.camera.clear(); break;
                    case "unlock":
                        for (const c of live.get(id)?.locked ?? []) player.inputPermissions.setPermissionCategory(InputPermissionCategory[c], true);
                        break;
                    case "hudReset": player.onScreenDisplay.resetHudElementsVisibility(); break;
                    case "barClear": player.onScreenDisplay.setActionBar(txt(" ")); break;
                    case "markerDelete": marker(player, undefined); live.delete(id); break;
                    case "say": player.sendMessage(tr(e.key)); break;
                    default: ctx.log(`unknown effect ${e.do}`);
                }
            });
        }
    }
    /** Effects that don't touch the player (it left): screens and areas only. */
    function runDetached(effects) {
        for (const e of effects) {
            if (e.do === "screen") safe(() => setScreen(e.key, e.on));
            else if (e.do === "areaRemove") safe(() => removeArea(e.name));
        }
    }
    function removeArea(name) {
        const d = areaDim.get(name) ?? "minecraft:overworld";
        areaDim.delete(name);
        safe(() => dimOf(d).runCommand(`tickingarea remove ${name}`));
    }
    function setScreen(key, on) {
        const b = blockAt(key);
        if (!b || b.typeId !== MON) return;
        const perm = /** @type {any} */ (b.permutation); // a custom state: not in the typings' vanilla state list
        if (perm.getState("vcams:screen") === on) return;
        b.setPermutation(perm.withState("vcams:screen", on));
    }

    function startView(player, list, index, source) {
        if (player.getComponent("minecraft:riding")) {
            safe(() => player.sendMessage(tr(`${NS}.view.riding`)));
            return;
        }
        const id = player.id;
        if (!live.has(id)) live.set(id, { player, locked: [], zone: "center", bar: undefined });
        const fx = viewing.open(id, list, index, source, probe(player), system.currentTick);
        run(player, id, fx);
        if (!viewing.isViewing(id)) live.delete(id);
    }
    function stepView(player, dir) {
        if (!viewing.isViewing(player.id)) return;
        run(player, player.id, viewing.step(player.id, dir, probe(player)));
    }
    function endView(id, reason) {
        const p = playerById(id);
        if (p) run(p, id, viewing.exit(id, reason));
        else {
            runDetached(viewing.exit(id, reason, false));
            live.delete(id);
        }
    }
    /** A player that still carries our marker (crash, /reload, left while viewing): restore exactly what we changed. */
    function restoreMarker(player) {
        const raw = player.getDynamicProperty(MARKER);
        if (raw === undefined || viewing.isViewing(player.id)) return;
        let m = {};
        try { m = JSON.parse(String(raw)); } catch { /* broken: still clear below */ }
        safe(() => player.camera.clear());
        for (const c of Array.isArray(m.locked) ? m.locked : []) {
            if (LOCKS.includes(c)) safe(() => player.inputPermissions.setPermissionCategory(InputPermissionCategory[c], true));
        }
        safe(() => player.onScreenDisplay.resetHudElementsVisibility());
        marker(player, undefined);
    }

    // ── lists (tablet, monitor, /vcams:list) ─────────────────────────────────────────
    async function openList(player, scope, source, title) {
        const viewer = { id: String(player.id), name: player.name, dim: player.dimension.id };
        const all = [...cams].map(([key, rec]) => ({ key, rec }));
        const { list, otherDimension } = visibleCameras(viewer, all, scope);
        const monitorScope = typeof scope === "object";
        const bodyParts = [list.length ? tr(`${NS}.list.hint`)
            : monitorScope ? tr(`${NS}.list.empty_monitor`, scope.owner.name) : tr(`${NS}.list.empty_own`)];
        if (otherDimension > 0) bodyParts.push(tr(`${NS}.list.other_dim`, String(otherDimension)));
        const buttons = list.length
            ? list.map((c) => ({ text: c.own ? tr(`${NS}.cam.name`, String(c.rec.n)) : tr(`${NS}.cam.name_owner`, tr(`${NS}.cam.name`, String(c.rec.n)), c.rec.on), icon: ICON }))
            : [{ text: tr(`${NS}.list.close`) }];
        const r = await show(actionForm(title, lines(...bodyParts), buttons), player, ctx.log);
        if (!r || r.canceled || r.selection === undefined || !list.length) return;
        if (!player.isValid) return;
        // re-check after the answer: rights and existence may have changed while the form was open
        const again = visibleCameras({ ...viewer, dim: player.dimension.id }, [...cams].map(([key, rec]) => ({ key, rec })), scope).list.map((c) => c.key);
        const pick = list[r.selection]?.key;
        if (!pick || !again.includes(pick)) {
            safe(() => player.sendMessage(tr(`${NS}.exit.camera_gone`)));
            return;
        }
        startView(player, again, again.indexOf(pick), source);
    }
    const tabletScope = (player) => (ctx.isAdmin(player) ? "all" : "own");
    const tabletTitle = () => tr("V-Tablet");
    function openTablet(player) {
        if (viewing.isViewing(player.id)) return;
        openList(player, tabletScope(player), { kind: "tablet" }, tabletTitle());
    }
    function openMonitor(player, key) {
        if (viewing.isViewing(player.id)) return;
        const rec = mons.get(key);
        if (!rec) {
            safe(() => player.sendMessage(tr(`${NS}.monitor.unregistered`)));
            return;
        }
        openList(player, { owner: { id: rec.o, name: rec.on } }, { kind: "monitor", key }, tr(`${NS}.list.monitor_title`, rec.on));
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
            ev.cancel = true;
            const now = system.currentTick;
            if (!ev.isFirstEvent && now - (lastTap.get(p.id) ?? -999) < TAP_GAP) return;
            lastTap.set(p.id, now);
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
            if (viewing.isViewing(ev.source.id)) ev.cancel = true;
        });
        world.afterEvents.itemUse.subscribe((ev) => {
            if (ev.itemStack?.typeId === TABLET && loaded) openTablet(ev.source);
        });
        world.afterEvents.playerButtonInput.subscribe((ev) => {
            const p = ev.player;
            if (!viewing.isViewing(p.id)) return;
            system.run(() => (ev.button === InputButton.Jump ? endView(p.id, "jump") : stepView(p, +1)));
        }, { buttons: [InputButton.Jump, InputButton.Sneak], state: ButtonState.Pressed });
        world.afterEvents.entityHurt.subscribe((ev) => {
            const e = ev.hurtEntity;
            if (e.typeId === "minecraft:player" && viewing.isViewing(e.id)) endView(e.id, "damage");
        });
        world.afterEvents.entityDie.subscribe((ev) => {
            const e = ev.deadEntity;
            if (e.typeId === "minecraft:player" && viewing.isViewing(e.id)) {
                clearOnSpawn.add(e.id);
                endView(e.id, "death");
            }
        });
        world.afterEvents.playerSpawn.subscribe((ev) => {
            const p = ev.player;
            if (viewing.isViewing(p.id)) endView(p.id, "respawn");
            if (clearOnSpawn.delete(p.id)) {
                safe(() => p.camera.clear());
                safe(() => p.onScreenDisplay.resetHudElementsVisibility());
            }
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
            clearOnSpawn.delete(ev.playerId);
        });

        // the view: joystick, camera still there, actionbar refresh. Count runs (every JOY ticks): a modulo on
        // currentTick never fires when the interval started on an odd tick (found by the E2E, 2026-12-12).
        let runs = 0;
        system.runInterval(() => {
            if (!loaded) return;
            runs++;
            const checkNow = runs % (VIEW_CHECK / JOY) === 0, barNow = runs % (BAR_REFRESH / JOY) === 0;
            for (const [id, s] of live) {
                const p = s.player;
                if (!p?.isValid || !viewing.isViewing(id)) continue;
                const v = safe(() => p.inputInfo.getMovementVector());
                if (v) {
                    const j = joystick(s.zone, v.x);
                    s.zone = j.zone;
                    if (j.action) stepView(p, j.action === "next" ? +1 : -1);
                }
                const sess = viewing.session(id);
                if (sess && checkNow) {
                    // another dimension without the event (seen with simulated players): the camera can't be seen from there
                    if (parseKey(sess.cam)?.dim !== safe(() => p.dimension.id)) { endView(id, "dimension"); continue; }
                    const b = blockAt(sess.cam);
                    if (b && b.typeId !== CAM) unregister(sess.cam); // the camera was replaced (/setblock …)
                }
                if (s.bar && barNow) safe(() => p.onScreenDisplay.setActionBar(s.bar));
            }
        }, JOY);

        // the registry: blocks that vanished without an event (/setblock, /fill…), seen wrong on two polls
        system.runInterval(() => {
            if (!loaded) return;
            const now = system.currentTick;
            for (const [key, type] of [...[...cams.keys()].map((k) => [k, CAM]), ...[...mons.keys()].map((k) => [k, MON])]) {
                const b = blockAt(key);
                if (!b) continue; // unloaded: unknown, never "gone"
                if (b.typeId === type) {
                    suspect.delete(key);
                    if (type === MON && viewing.monitorViewers(key) === 0) safe(() => setScreen(key, false));
                    continue;
                }
                const since = suspect.get(key);
                if (since === undefined) suspect.set(key, now);
                else if (now - since >= 3) unregister(key);
            }
        }, POLL);
    }

    // ── init (worldLoad, fail-closed in main.js) ─────────────────────────────────────
    function init() {
        load();
        for (const name of viewing.pool.names()) {
            for (const d of ["minecraft:overworld", "minecraft:nether", "minecraft:the_end"]) {
                try { dimOf(d).runCommand(`tickingarea remove ${name}`); } catch { /* none there */ }
            }
        }
        for (const p of world.getPlayers()) restoreMarker(p);
        loaded = true;
    }

    /** Operators: end a player's view (support). */
    function release(player) {
        if (viewing.isViewing(player.id)) { endView(player.id, "command"); return true; }
        restoreMarker(player);
        return false;
    }
    const counts = () => ({ cams: cams.size, mons: mons.size, viewers: viewing.sessions.size, areas: viewing.pool.inUse(), budget: viewing.pool.budget });

    return {
        subscribe, init, release, counts, openList, openTablet, openMonitor, startView, stepView, endView,
        // for the E2E build
        _: { cams, mons, viewing, live, probe, register, unregister, restoreMarker, MARKER },
    };
}
