// Stage-0 spike for V-Cams — throwaway, never part of the shipped pack (docs/DESIGN.md, "Stage 0").
// Probes what the design relies on: the view through a camera (camera.setCamera), input locks
// (inputPermissions), HUD hiding, leaving the view with Jump/Sneak (playerButtonInput), chunk probes.
// Loaded into the E2E test build (spikes/stage0/run.sh) or a rendering scene (spikes/stage0/scene.sh).
// Ops: console `scriptevent vcams_spike:op {"id":N,"op":"…",…}` → log line `VCAMS_SPIKE {"id":N,…}`.
// Events: `VCAMS_SPIKE_BUTTON {…}`, `VCAMS_SPIKE_PERM {…}`, `VCAMS_SPIKE_EXIT {…}`, `VCAMS_SPIKE_SPAWN {…}`.
import {
    world, system, InputPermissionCategory, InputButton, ButtonState, HudVisibility, HudElement, GameMode, EasingType,
} from "@minecraft/server";

const say = (tag, obj) => console.warn(`${tag} ${JSON.stringify(obj)}`);
const buttons = [];
/** name → { exitOn: string[], since: number, home?: {x,y,z}, mode?: string } */
const viewing = new Map();

/** Enum members as {name: value} (the native enums are plain objects; skip reverse-mapped keys if any). */
const members = (e) => Object.fromEntries(Object.entries(e).filter(([, v]) => typeof v === "number"));
const CATS = members(InputPermissionCategory);
const HUD = members(HudElement);
const player = (name) => world.getPlayers({ name })[0];
const round = (v) => (v ? { x: Math.round(v.x * 100) / 100, y: Math.round(v.y * 100) / 100, z: Math.round(v.z * 100) / 100 } : v);

function permState(p) {
    const s = {};
    for (const [k, v] of Object.entries(CATS)) {
        try { s[k] = p.inputPermissions.isPermissionCategoryEnabled(v); } catch (e) { s[k] = String(e); }
    }
    return s;
}
function hudState(p) {
    const s = {};
    for (const [k, v] of Object.entries(HUD)) {
        try { s[k] = p.onScreenDisplay.isForcedHidden(v); } catch (e) { s[k] = String(e); }
    }
    return s;
}
function setLocks(p, names, enabled) {
    for (const n of names) p.inputPermissions.setPermissionCategory(CATS[n], enabled);
}

/** The product's planned "look through a camera": free camera + movement locked + HUD hidden (touch controls kept). */
function enterView(p, o) {
    const opts = { location: o.loc };
    if (o.facing) opts.facingLocation = o.facing;
    else opts.rotation = o.rot ?? { x: 20, y: 0 };
    if (o.ease) opts.easeOptions = { easeTime: o.ease, easeType: EasingType.InOutSine };
    p.camera.setCamera(o.preset ?? "minecraft:free", opts);
    const locks = o.locks ?? ["Movement", "Jump", "Sneak"];
    setLocks(p, locks, false);
    if (o.hud !== false) {
        const keep = o.keepTouch === false ? [] : [HudElement.TouchControls];
        p.onScreenDisplay.hideAllExcept(keep);
    }
    viewing.set(p.name, { exitOn: o.exitOn ?? [InputButton.Jump, InputButton.Sneak], since: system.currentTick, locks });
}
function leaveView(p, why) {
    const v = viewing.get(p.name);
    p.camera.clear();
    setLocks(p, v?.locks ?? Object.keys(CATS), true);
    p.onScreenDisplay.resetHudElementsVisibility();
    viewing.delete(p.name);
    say("VCAMS_SPIKE_EXIT", { name: p.name, why, tick: system.currentTick, after: v ? system.currentTick - v.since : undefined });
}

world.afterEvents.playerButtonInput.subscribe((ev) => {
    const rec = { tick: system.currentTick, name: ev.player.name, button: ev.button, state: ev.newButtonState, viewing: viewing.has(ev.player.name) };
    buttons.push(rec);
    say("VCAMS_SPIKE_BUTTON", rec);
    const v = viewing.get(ev.player.name);
    if (v && ev.newButtonState === ButtonState.Pressed && v.exitOn.includes(ev.button)) {
        const p = ev.player;
        system.run(() => leaveView(p, `button ${ev.button}`));
    }
});
world.afterEvents.playerInputPermissionCategoryChange.subscribe((ev) => {
    say("VCAMS_SPIKE_PERM", { tick: system.currentTick, name: ev.player.name, category: ev.category, enabled: ev.enabled });
});
world.afterEvents.playerSpawn.subscribe((ev) => {
    const p = ev.player;
    say("VCAMS_SPIKE_SPAWN", { tick: system.currentTick, name: p.name, initial: ev.initialSpawn, perms: permState(p), hud: hudState(p) });
});

function handle(req) {
    const p = req.name ? player(req.name) : undefined;
    if (req.name && !p) return { error: `no player ${req.name}` };
    const dim = p?.dimension ?? world.getDimension("overworld");
    switch (req.op) {
        case "ping": return { tick: system.currentTick };
        case "players":
            return { players: world.getPlayers().map((q) => ({ name: q.name, id: q.id, loc: round(q.location), mode: q.getGameMode(), perm: q.playerPermissionLevel })) };
        case "cam": {
            const opts = { location: req.loc };
            if (req.facing) opts.facingLocation = req.facing;
            else opts.rotation = req.rot ?? { x: 20, y: 0 };
            if (req.ease) opts.easeOptions = { easeTime: req.ease, easeType: EasingType.InOutSine };
            p.camera.setCamera(req.preset ?? "minecraft:free", opts);
            return { ok: true, loc: round(p.location) };
        }
        case "clear": p.camera.clear(); return { ok: true };
        case "fade": p.camera.fade({ fadeTime: { fadeInTime: 0.2, holdTime: 0.3, fadeOutTime: 0.2 }, fadeColor: { red: 0, green: 0, blue: 0 } }); return { ok: true };
        case "lock": setLocks(p, req.cats, req.enabled ?? false); return { perms: permState(p) };
        case "perm": return { perms: permState(p) };
        case "hud":
            if (req.mode === "hide") p.onScreenDisplay.setHudVisibility(HudVisibility.Hide, req.elements?.map((n) => HUD[n]));
            else if (req.mode === "hideAllExcept") p.onScreenDisplay.hideAllExcept(req.elements?.map((n) => HUD[n]));
            else p.onScreenDisplay.resetHudElementsVisibility();
            return { hud: hudState(p) };
        case "hudstate": return { hud: hudState(p) };
        case "view": enterView(p, req); return { ok: true, perms: permState(p), hud: hudState(p) };
        case "leave": leaveView(p, "op"); return { ok: true, perms: permState(p), hud: hudState(p) };
        case "viewing": return { viewing: [...viewing.keys()] };
        case "buttons": return { buttons: buttons.slice(req.from ?? 0), total: buttons.length };
        case "input": {
            const i = p.inputInfo;
            return { mode: i.lastInputModeUsed, touchHotbar: i.touchOnlyAffectsHotbar, jump: i.getButtonState(InputButton.Jump), sneak: i.getButtonState(InputButton.Sneak), move: i.getMovementVector() };
        }
        case "tp": p.teleport(req.loc, req.rot ? { rotation: req.rot } : undefined); return { ok: true };
        case "gm": p.setGameMode(GameMode[req.mode]); return { mode: p.getGameMode() };
        case "loaded": {
            const out = {};
            for (const l of req.locs) {
                let b;
                try { b = dim.getBlock(l); } catch (e) { b = String(e); }
                out[`${l.x},${l.z}`] = typeof b === "string" ? b : b ? b.typeId : null;
            }
            return { loaded: out };
        }
        case "cmd": {
            const r = dim.runCommand(req.cmd);
            return { successCount: r.successCount };
        }
        default: return { error: `unknown op ${req.op}` };
    }
}

system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "vcams_spike:op") return;
    let req;
    try { req = JSON.parse(ev.message ?? "{}"); } catch (e) { say("VCAMS_SPIKE", { id: -1, error: String(e) }); return; }
    system.run(() => {
        try { say("VCAMS_SPIKE", { id: req.id, ...(handle(req) ?? {}) }); } catch (e) { say("VCAMS_SPIKE", { id: req.id, error: String(e) }); }
    });
});

console.warn("VCAMS_SPIKE_LOADED");
