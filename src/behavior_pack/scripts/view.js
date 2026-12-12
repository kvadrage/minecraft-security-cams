// V-Cams — view.js: who is looking through which camera, as pure logic (no Minecraft imports; unit-tested in
// tests/unit/view.test.mjs). Every operation returns an ordered list of EFFECTS that the engine layer
// (cams_engine.js) carries out; the order is the contract (docs/v0.1-SPEC.md §4a):
//   enter  : marker → areaAdd? → fade → camera → lock → hud → bar → screen(on)
//   switch : areaAdd(new)? → fade → camera → bar → areaRemove(old)?
//   exit   : clear → unlock → hudReset → barClear → screen(off)? → areaRemove? → markerDelete → say?
// A far camera (or one whose chunk the server hasn't loaded) gets a ticking area from a small pool, shared by all
// viewers of that camera (refcounted); the area goes only after the last viewer's camera is cleared.

/** @typedef {{ do: string, [k: string]: any }} Effect */

export const AREA_PREFIX = "vcams_v";

/** Ticking areas of the add-on: fixed names vcams_v1…vcams_vN, refcounted per camera key. */
export class AreaPool {
    constructor(budget = 4) {
        this.budget = budget;
        this.byCam = new Map(); // camKey → {name, refs}
    }
    /** All names this pool may create (for the cleanup of leftovers at world load). */
    names() {
        return Array.from({ length: this.budget }, (_, i) => `${AREA_PREFIX}${i + 1}`);
    }
    inUse() {
        return this.byCam.size;
    }
    has(camKey) {
        return this.byCam.has(camKey);
    }
    /** → {name, created} (created = the caller must add the area), or null when the pool is exhausted. */
    acquire(camKey) {
        const held = this.byCam.get(camKey);
        if (held) {
            held.refs++;
            return { name: held.name, created: false };
        }
        const used = new Set([...this.byCam.values()].map((a) => a.name));
        const name = this.names().find((n) => !used.has(n));
        if (!name) return null;
        this.byCam.set(camKey, { name, refs: 1 });
        return { name, created: true };
    }
    /** → the area's name when this was the last reference (the caller removes it), else null. */
    release(camKey) {
        const held = this.byCam.get(camKey);
        if (!held) return null;
        if (--held.refs > 0) return null;
        this.byCam.delete(camKey);
        return held.name;
    }
}

/** Joystick → prev/next with hysteresis: |x| ≥ 0.6 enters a side, |x| ≤ 0.25 returns to the centre; one action per push.
 * Left is +x (verified on retail, F20): left = previous, right = next. */
export function joystick(zone, x) {
    if (zone === "center") {
        if (x >= 0.6) return { zone: "left", action: "prev" };
        if (x <= -0.6) return { zone: "right", action: "next" };
        return { zone, action: null };
    }
    if (Math.abs(x) <= 0.25) return { zone: "center", action: null };
    return { zone, action: null };
}

/** Exit reasons and the chat line each one says (null = silent). */
export const EXIT_MESSAGES = {
    jump: null, leave: null, command: "vcams.exit.released", damage: "vcams.exit.damage", death: null, respawn: null,
    dimension: null, gamemode: null, cameraGone: "vcams.exit.camera_gone", monitorGone: "vcams.exit.monitor_gone",
    noSignal: "vcams.exit.no_signal", reload: null,
};

/**
 * The sessions. probe(camKey) → {exists, pose, near, loaded} is supplied by the engine (pure here):
 * exists = the block is still a registered camera; near = within the near radius of the viewer; loaded = the
 * server has the camera's chunk (getBlock defined). A camera needs an area unless it is near AND loaded.
 */
export class Viewing {
    constructor({ budget = 4 } = {}) {
        this.pool = new AreaPool(budget);
        this.sessions = new Map(); // playerId → {list, index, cam, area, source, since}
    }
    isViewing(id) {
        return this.sessions.has(id);
    }
    session(id) {
        return this.sessions.get(id);
    }
    /** Viewers of a monitor (its screen is on while > 0). */
    monitorViewers(monKey) {
        let n = 0;
        for (const s of this.sessions.values()) if (s.source?.kind === "monitor" && s.source.key === monKey) n++;
        return n;
    }
    /** Areas for a camera: {area, created} | {area: null} (none needed or none free but loaded) | null (no signal). */
    _area(camKey, p) {
        if (p.near && p.loaded) return { area: null, created: false };
        const got = this.pool.acquire(camKey);
        if (got) return { area: got.name, created: got.created };
        return p.loaded ? { area: null, created: false } : null;
    }
    _bar(s) {
        return { do: "bar", key: "vcams.view.bar", cam: s.cam, index: s.index + 1, total: s.list.length };
    }

    /** Start looking through list[index] (list = camera keys the viewer may pick, source = where they picked it). */
    open(id, list, index, source, probe, now = 0) {
        if (this.sessions.has(id)) return this.exit(id, "reopen").concat(this.open(id, list, index, source, probe, now));
        const cam = list[index];
        const p = cam ? probe(cam) : undefined;
        if (!p?.exists) return [{ do: "say", key: "vcams.exit.camera_gone" }];
        const a = this._area(cam, p);
        if (!a) return [{ do: "say", key: "vcams.exit.no_signal" }];
        const s = { list: [...list], index, cam, area: a.area, source, since: now };
        this.sessions.set(id, s);
        /** @type {Effect[]} */
        const fx = [{ do: "marker", area: a.area }];
        if (a.created) fx.push({ do: "areaAdd", name: a.area, cam });
        fx.push({ do: "fade", long: !!a.area }, { do: "camera", pose: p.pose, cam }, { do: "lock" }, { do: "hud" });
        fx.push(a.area && a.created ? { do: "bar", key: "vcams.view.connecting", cam, index: index + 1, total: s.list.length } : this._bar(s));
        if (source?.kind === "monitor") fx.push({ do: "screen", key: source.key, on: true });
        return fx;
    }

    /** Next (dir +1) / previous (dir -1) camera of the session's list, skipping cameras that are gone. */
    step(id, dir, probe) {
        const s = this.sessions.get(id);
        if (!s) return [];
        const n = s.list.length;
        for (let k = 1; k < n; k++) {
            const i = (((s.index + dir * k) % n) + n) % n;
            const cam = s.list[i];
            const p = probe(cam);
            if (!p?.exists) continue;
            const a = this._area(cam, p);
            if (!a) return [{ do: "bar", key: "vcams.view.no_signal_cam", cam, index: i + 1, total: n }];
            /** @type {Effect[]} */
            const fx = [];
            if (a.created) fx.push({ do: "areaAdd", name: a.area, cam });
            fx.push({ do: "fade", long: !!(a.area && a.created) }, { do: "camera", pose: p.pose, cam });
            const old = s.area ? this.pool.release(s.cam) : null;
            s.index = i;
            s.cam = cam;
            s.area = a.area;
            fx.push(this._bar(s), { do: "marker", area: a.area });
            if (old && old !== a.area) fx.push({ do: "areaRemove", name: old });
            return fx;
        }
        return [this._bar(s)]; // the only camera left: stay
    }

    /** End the view (every exit path). `alive` = false when the player object is gone (left the game). */
    exit(id, reason, alive = true) {
        const s = this.sessions.get(id);
        if (!s) return [];
        this.sessions.delete(id);
        /** @type {Effect[]} */
        const fx = alive ? [{ do: "clear" }, { do: "unlock" }, { do: "hudReset" }, { do: "barClear" }] : [];
        if (s.source?.kind === "monitor" && this.monitorViewers(s.source.key) === 0) fx.push({ do: "screen", key: s.source.key, on: false });
        const gone = s.area ? this.pool.release(s.cam) : null;
        if (gone) fx.push({ do: "areaRemove", name: gone });
        if (alive) fx.push({ do: "markerDelete" });
        const msg = EXIT_MESSAGES[reason];
        if (alive && msg) fx.push({ do: "say", key: msg });
        return fx;
    }

    /** The viewers of a camera that is gone / of a monitor that is gone → their exits. */
    viewersOfCamera(camKey) {
        return [...this.sessions].filter(([, s]) => s.cam === camKey).map(([id]) => id);
    }
    viewersFromMonitor(monKey) {
        return [...this.sessions].filter(([, s]) => s.source?.kind === "monitor" && s.source.key === monKey).map(([id]) => id);
    }
}
