// V-Cams — view.js: who is looking through which camera, as pure logic (no Minecraft imports; unit-tested in
// tests/unit/view.test.mjs). The engine (cams_engine.js) carries out the ordered EFFECTS each operation returns.
//
// Far cameras (docs/v0.1-SPEC.md §3, design critique 2026-12-12):
// - a camera that isn't near-and-loaded needs one of OUR ticking areas; `plan()` says which (keep / share an area
//   that already covers the camera's chunk / move the viewer's own area / a new one) WITHOUT changing anything;
//   the engine runs the command and only if it succeeded calls open()/step() with that plan (the area is a gate);
// - such a view starts UNCONFIRMED: the screen is kept black by short fades, the camera is set only once the
//   server has the camera's chunk (confirm()); a view that never loads ends with «signal lost».
// Effect order (the contract):
//   enter  : fade → [camera] → lock → hud → marker → bar → screen(on)       ([camera] only when confirmed)
//   confirm: camera → fade(reveal) → bar
//   switch : fade → [camera] → bar → areaRemove(old)?
//   exit   : clear → unlock → hudReset → barClear → screen(off)? → areaRemove? → markerDelete → say?
//   exit of a dead or departed player: screen(off)? → areaRemove?   (the marker stays: restored at the next spawn)

/** @typedef {{ do: string, [k: string]: any }} Effect */

export const AREA_PREFIX = "vcams_v";
export const AREA_NAMES_MAX = 10; // the cleanup at load removes vcams_v1…vcams_v10 whatever today's budget is
export const chunkOf = (v) => Math.floor(v / 16);

/**
 * The add-on's ticking areas (radius 2 chunks around a camera's chunk), by name, with the sessions that use them.
 * An area covers a camera whose chunk is within 1 chunk of the area's centre chunk (well inside radius 2).
 */
export class AreaPool {
    constructor(budget = 4) {
        this.budget = budget; // how many names exist (vcams_v1…v<budget>; the E2E narrows it to force a single name)
        this.limit = budget; // how many areas may be in use at once (the operators' setting 2: 1 / 2 / 4)
        this.areas = new Map(); // name → {dim, cx, cz, refs: Set<holder>}
        /** Injected by the engine: a name removed a moment ago (BDS refuses to add it again in that tick). */
        /** @type {(name: string) => boolean} */
        this.cooling = () => false;
    }
    names() {
        return Array.from({ length: this.budget }, (_, i) => `${AREA_PREFIX}${i + 1}`);
    }
    static allNames() {
        return Array.from({ length: AREA_NAMES_MAX }, (_, i) => `${AREA_PREFIX}${i + 1}`);
    }
    inUse() {
        return this.areas.size;
    }
    covering(dim, cx, cz) {
        for (const [name, a] of this.areas) if (a.dim === dim && Math.abs(a.cx - cx) <= 1 && Math.abs(a.cz - cz) <= 1) return name;
        return null;
    }
    /**
     * What it takes for `holder` (who holds `held` or null) to see chunk (dim, cx, cz):
     * {kind: "keep"|"share", name} (no command), {kind: "move", name} (remove + add the same name at the new centre),
     * {kind: "new", name} (add), or null (no free name: the pool is full).
     */
    plan(holder, dim, cx, cz, held) {
        const cov = this.covering(dim, cx, cz);
        if (cov) return { kind: cov === held ? "keep" : "share", name: cov };
        // the operators' limit counts areas in use, not free names: lowered below what is in use, running views keep
        // their areas and nobody gets a new one (moving the viewer's own area doesn't add one)
        if (this.areas.size >= this.limit) return this.planMove(holder, held);
        // a free name first, preferably one not removed a moment ago: it can be added at once (BDS refuses re-adding a
        // name in the tick it was removed, so such an add, and a move, have to wait); moving the viewer's own area only
        // when the pool is full
        const used = new Set(this.areas.keys());
        const free = this.names().filter((n) => !used.has(n));
        const name = free.find((n) => !this.cooling(n)) ?? free[0];
        if (name) return { kind: "new", name };
        return this.planMove(holder, held);
    }
    /** Re-point the holder's own area (it holds it alone) at a new centre: needs no free name and no new world slot. */
    planMove(holder, held) {
        const own = held ? this.areas.get(held) : undefined;
        return own && own.refs.size === 1 && own.refs.has(holder) ? { kind: "move", name: held } : null;
    }
    /** Apply a plan whose command succeeded. → the name of an area to remove (the holder's old one, now unused), or null. */
    commit(holder, p, dim, cx, cz, held) {
        if (p.kind === "keep") return null;
        if (p.kind === "move") {
            const a = this.areas.get(p.name);
            Object.assign(a, { dim, cx, cz });
            return null;
        }
        if (p.kind === "share") this.areas.get(p.name).refs.add(holder);
        else this.areas.set(p.name, { dim, cx, cz, refs: new Set([holder]) });
        return held && held !== p.name ? this.release(holder, held) : null;
    }
    /** → the name when the last holder left (the caller removes the area), else null. */
    release(holder, name) {
        const a = name ? this.areas.get(name) : undefined;
        if (!a) return null;
        a.refs.delete(holder);
        if (a.refs.size > 0) return null;
        this.areas.delete(name);
        return name;
    }
    holdersOf(name) {
        return [...(this.areas.get(name)?.refs ?? [])];
    }
}

/** Joystick → prev/next: |x| ≥ 0.6 enters a side, |x| ≤ 0.25 returns to the centre; one action per push. Starts
 * "unknown": a stick already held when the view opens must come back to the centre first. Left is +x (F20). */
export function joystick(zone, x) {
    if (zone === "unknown") return { zone: Math.abs(x) <= 0.25 ? "center" : "unknown", action: null };
    if (zone === "center") {
        if (x >= 0.6) return { zone: "left", action: "prev" };
        if (x <= -0.6) return { zone: "right", action: "next" };
        return { zone, action: null };
    }
    // a flick straight to the other side between two readings counts too
    if (zone === "left" && x <= -0.6) return { zone: "right", action: "next" };
    if (zone === "right" && x >= 0.6) return { zone: "left", action: "prev" };
    if (Math.abs(x) <= 0.25) return { zone: "center", action: null };
    return { zone, action: null };
}

/**
 * A view's first JUMP_ARM ticks ignore the jump button: a gamepad's ✕/A presses the list's button AND is jump, and a
 * press that reaches the game as the list closes must not end the view at once (the engine asks jumpArmed()).
 */
export const JUMP_ARM = 10;

/** Exit reasons and the chat line each one says (null = silent). */
export const EXIT_MESSAGES = {
    jump: null, leave: null, command: "vcams.exit.released", self: null, damage: "vcams.exit.damage", death: null,
    respawn: null, dimension: null, gamemode: null, cameraGone: "vcams.exit.camera_gone", monitorGone: "vcams.exit.monitor_gone",
    signalLost: "vcams.exit.signal_lost", noArea: "vcams.exit.no_area", deop: "vcams.exit.deop", timeLimit: "vcams.exit.time_limit",
    farOff: "vcams.exit.far_off", monitorOwner: "vcams.exit.monitor_owner",
    reload: null, reopen: null,
};

const UNCONFIRMED_RETRY = 100; // ticks without the chunk → re-add the area once
/** Owner decision 10 (2026-12-12): a far view (one that holds an area) closes after 10 minutes in a row (the default of
 * the operators' setting 1: 5 / 10 / 20 / 30 min / none; null = none)… */
export const FAR_LIMIT = 12000;
/** …with a warning 30 s before. */
export const FAR_WARN = 600;
/** A plan that ran no command (no area, or one we already hold / share): the camera can be shown at once if loaded. */
const quick = (pl) => pl.kind === "none" || pl.kind === "keep" || pl.kind === "share";
const UNCONFIRMED_GIVE_UP = 200; // → «signal lost»

/**
 * The sessions. probe(camKey) → {exists, pose, near, loaded, dim, cx, cz} comes from the engine: exists = still a
 * registered camera the viewer may watch; near = close to the viewer; loaded = the server has its chunk.
 */
export class Viewing {
    constructor({ budget = 4, farLimit = FAR_LIMIT, farWarn = FAR_WARN } = {}) {
        this.pool = new AreaPool(budget);
        this.sessions = new Map(); // playerId → session
        /** @type {number | null} ticks, null = no limit (setting 1; the E2E shortens it through setFarLimit) */
        this.farLimit = farLimit;
        this.farWarn = farWarn;
        this.farOn = true; // setting 3: far cameras at all
    }
    isViewing(id) {
        return this.sessions.has(id);
    }
    session(id) {
        return this.sessions.get(id);
    }
    monitorViewers(monKey) {
        let n = 0;
        for (const s of this.sessions.values()) if (s.source?.kind === "monitor" && s.source.key === monKey) n++;
        return n;
    }
    /** The steady bottom line; after the far-view warning it IS the warning (until the end, or a switch to a near camera). */
    _bar(s) {
        return { do: "bar", key: s.warned ? "vcams.view.time_warning" : "vcams.view.bar", cam: s.cam, index: s.index + 1, total: s.list.length };
    }
    /** «Connecting…» for the session's camera: shown while it is unconfirmed (the engine keeps it apart from notices). */
    _connecting(s) {
        return { do: "bar", key: "vcams.view.connecting", cam: s.cam, index: s.index + 1, total: s.list.length, notice: true };
    }

    /**
     * Which area (if any) viewer `id` needs to watch camera p: {kind: "none"} | {kind: "off"} (far cameras are switched
     * off, setting 3: no command, no view) | an AreaPool plan | null (no area free).
     */
    plan(id, p) {
        if (p.near && p.loaded) return { kind: "none", name: null };
        if (!this.farOn) return { kind: "off", name: null };
        return this.pool.plan(id, p.dim, p.cx, p.cz, this.sessions.get(id)?.area ?? null);
    }
    /** The far-view clock of a session that just started holding an area (open or a near → far switch). */
    _startClock(s, now) {
        s.farSince = now;
        s.closeAt = this.farLimit == null ? null : now + this.farLimit;
        s.warned = false;
    }

    /**
     * Start watching list[index]. `pl` = plan(id, p) whose command (if any) already succeeded; null = no area, and
     * `noArea` says why (the world refused it, or all our names are in use). Callers make sure the player isn't
     * viewing yet.
     */
    open(id, list, index, source, p, pl, now = 0, noArea = "vcams.exit.no_area") {
        if (!p?.exists) return [{ do: "say", key: "vcams.exit.camera_gone" }];
        if (pl?.kind === "off") return [{ do: "say", key: "vcams.exit.far_off" }];
        if (!pl) return [{ do: "say", key: noArea }];
        const cam = list[index];
        if (pl.kind !== "none") this.pool.commit(id, pl, p.dim, p.cx, p.cz, null);
        const confirmed = quick(pl) && !!p.loaded;
        const s = {
            list: [...list], index, cam, area: pl.name, source, since: now, confirmed, pose: p.pose, retried: false, waitFrom: now,
            farSince: null, closeAt: null, warned: false, // the far-view clock (owner decision 10, setting 1)
        };
        if (pl.kind !== "none") this._startClock(s, now);
        this.sessions.set(id, s);
        /** @type {Effect[]} */
        const fx = [{ do: "fade" }];
        if (confirmed) fx.push({ do: "camera", pose: p.pose, cam });
        fx.push({ do: "lock" }, { do: "hud" }, { do: "marker" });
        fx.push(confirmed ? this._bar(s) : this._connecting(s));
        if (source?.kind === "monitor") fx.push({ do: "screen", key: source.key, on: true });
        return fx;
    }

    /** The engine saw the camera's chunk loaded: show it. */
    confirm(id) {
        const s = this.sessions.get(id);
        if (!s || s.confirmed) return [];
        s.confirmed = true;
        return [{ do: "camera", pose: s.pose, cam: s.cam }, { do: "fade", reveal: true }, this._bar(s)];
    }

    /** Called every engine pass for an unconfirmed session: keep it black, retry the area once, then give up. */
    waiting(id, now) {
        const s = this.sessions.get(id);
        if (!s || s.confirmed) return [];
        const waited = now - s.waitFrom;
        if (waited >= UNCONFIRMED_GIVE_UP || (!s.area && waited >= UNCONFIRMED_RETRY)) return this.exit(id, "signalLost");
        if (waited >= UNCONFIRMED_RETRY && !s.retried && s.area) {
            s.retried = true;
            return [{ do: "areaReadd", name: s.area, cam: s.cam }, { do: "fade" }];
        }
        return [{ do: "fade" }];
    }

    /** The next candidate of a switch (dir ±1), skipping cameras that are gone. → {i, cam, p} or null. */
    candidate(id, dir, probe) {
        const s = this.sessions.get(id);
        if (!s) return null;
        const n = s.list.length;
        // after a «no signal» the next press goes past that camera, and comes back to it when no other one is left
        const base = s.cursor ?? s.index;
        for (let k = 1; k <= n; k++) {
            const i = (((base + dir * k) % n) + n) % n;
            if (i === s.index) continue;
            const p = probe(s.list[i]);
            // far cameras switched off (setting 3): a switch goes past them
            if (p?.exists && (this.farOn || (p.near && p.loaded))) return { i, cam: s.list[i], p };
        }
        return null;
    }

    /** Switch to candidate c with plan pl (its command already succeeded). pl null → stay, say «no signal» for it. */
    step(id, c, pl, now = 0) {
        const s = this.sessions.get(id);
        if (!s) return [];
        if (!c) return [s.confirmed ? this._bar(s) : this._connecting(s)]; // nothing to switch to: re-show the line
        if (!pl || pl.kind === "off") {
            s.cursor = c.i;
            return [{ do: "bar", key: "vcams.view.no_signal_cam", cam: c.cam, index: c.i + 1, total: s.list.length, notice: true }];
        }
        s.cursor = undefined;
        const old = s.area;
        let gone = null;
        if (pl.kind === "none") gone = old ? this.pool.release(id, old) : null;
        else gone = this.pool.commit(id, pl, c.p.dim, c.p.cx, c.p.cz, old);
        Object.assign(s, { index: c.i, cam: c.cam, area: pl.name, pose: c.p.pose, retried: false, waitFrom: now });
        // the far-view clock runs while the session holds an area: far → far keeps it, a near camera stops it
        if (pl.kind === "none") Object.assign(s, { farSince: null, closeAt: null, warned: false });
        else if (s.farSince == null) this._startClock(s, now);
        s.confirmed = quick(pl) && !!c.p.loaded;
        /** @type {Effect[]} */
        const fx = [{ do: "fade" }];
        if (s.confirmed) fx.push({ do: "camera", pose: c.p.pose, cam: c.cam }, this._bar(s));
        else fx.push(this._connecting(s));
        if (gone) fx.push({ do: "areaRemove", name: gone });
        return fx;
    }

    /**
     * Owner decision 10 + setting 1: a far view closes at `closeAt` (farSince + farLimit; null = no limit), never
     * without a warning at least farWarn ticks before — from then on the steady bottom line is the warning (switches
     * keep it), plus a chat line with the limit and the time left. Near views: no limit.
     */
    timeCheck(id, now) {
        const s = this.sessions.get(id);
        if (!s || s.farSince == null || s.closeAt == null) return [];
        if (s.warned) return now >= s.closeAt ? this.exit(id, "timeLimit") : [];
        if (now < s.closeAt - this.farWarn) return [];
        s.warned = true;
        s.closeAt = Math.max(s.closeAt, now + this.farWarn); // a lowered limit never cuts a view without its warning
        /** @type {Effect[]} */
        const fx = s.confirmed ? [this._bar(s)] : []; // a connecting view shows the warning once it is confirmed
        fx.push({ do: "say", key: "vcams.view.time_warning_chat", args: [this._limitArg(), { ticks: s.closeAt - now }] });
        return fx;
    }
    /** The limit as an effect argument: {ticks} (a duration) or {key} (the «no limit» caption). */
    _limitArg() {
        return this.farLimit == null ? { key: "vcams.opt.farLimit.off" } : { ticks: this.farLimit };
    }

    /**
     * An operator changed setting 1 while views run (design critique): sessions not warned yet just get the new close
     * time (if it is less than farWarn away, timeCheck warns first); a warned session never closes before the time its
     * warning promised, and if the new time is later than now + farWarn (or the limit is off) the warning is taken
     * back with a chat line. → Map playerId → effects.
     * @param {number | null} limit ticks, null = no limit
     */
    setFarLimit(limit, now) {
        this.farLimit = limit;
        /** @type {Map<string, Effect[]>} */
        const out = new Map();
        for (const [id, s] of this.sessions) {
            if (s.farSince == null) continue;
            const next = limit == null ? null : s.farSince + limit;
            if (!s.warned) {
                s.closeAt = next;
                continue;
            }
            if (next == null || next > now + this.farWarn) {
                s.warned = false;
                s.closeAt = next;
                /** @type {Effect[]} */
                const fx = s.confirmed ? [this._bar(s)] : [];
                fx.push({ do: "say", key: "vcams.view.limit_changed", args: [this._limitArg()] });
                out.set(id, fx);
            } else s.closeAt = Math.max(s.closeAt, next);
        }
        return out;
    }

    /** Does a jump press at tick `now` end viewer `id`'s view? Not in the first JUMP_ARM ticks after the view opened. */
    jumpArmed(id, now) {
        const s = this.sessions.get(id);
        return !!s && now - (s.since ?? 0) >= JUMP_ARM;
    }

    /** Setting 3 changed. → the ids of the far views to end (reason "farOff") when far cameras were switched off. */
    setFarOn(on) {
        this.farOn = on;
        return on ? [] : [...this.sessions].filter(([, s]) => s.area).map(([id]) => id);
    }

    /** End the view (every exit path). alive = false: the player is dead or gone — only world effects; the marker stays. */
    exit(id, reason, alive = true) {
        const s = this.sessions.get(id);
        if (!s) return [];
        this.sessions.delete(id);
        /** @type {Effect[]} */
        const fx = alive ? [{ do: "clear" }, { do: "unlock" }, { do: "hudReset" }, { do: "barClear" }] : [];
        if (s.source?.kind === "monitor" && this.monitorViewers(s.source.key) === 0) fx.push({ do: "screen", key: s.source.key, on: false });
        const gone = s.area ? this.pool.release(id, s.area) : null;
        if (gone) fx.push({ do: "areaRemove", name: gone });
        if (alive) fx.push({ do: "markerDelete" });
        const msg = EXIT_MESSAGES[reason];
        if (alive && msg) fx.push(reason === "timeLimit" ? { do: "say", key: msg, args: [this._limitArg()] } : { do: "say", key: msg });
        return fx;
    }

    viewersOfCamera(camKey) {
        return [...this.sessions].filter(([, s]) => s.cam === camKey).map(([id]) => id);
    }
    viewersFromMonitor(monKey) {
        return [...this.sessions].filter(([, s]) => s.source?.kind === "monitor" && s.source.key === monKey).map(([id]) => id);
    }
    /** A camera was unregistered: drop it from every session's list (the viewer on it exits separately). */
    forget(camKey) {
        for (const s of this.sessions.values()) {
            const i = s.list.indexOf(camKey);
            if (i < 0 || s.cam === camKey) continue;
            s.list.splice(i, 1);
            if (i < s.index) s.index--;
        }
    }
}
