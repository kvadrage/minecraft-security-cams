// Shared helpers of the stage-0 bot spikes (spike_bots.mjs, spike_bots2.mjs): the spike ops (spike.js) and a bot
// that records chunks, the chunk publisher, camera/lock/HUD packets and entity spawns, and can press Jump/Sneak.
import { Bot, consoleCmd, serverLog, sleep } from "../../tests/e2e/bot/lib.mjs";

export const out = (o) => console.log("SPIKE " + JSON.stringify(o, (k, v) => (typeof v === "bigint" ? Number(v) : v)));
let seq = Math.floor(Math.random() * 1e6) * 1000;
/** Run a spike op (spikes/stage0/spike.js) through the server console and return its reply. */
export async function op(name, args = {}, ms = 15000) {
    const id = ++seq;
    const got = serverLog.waitFor((l) => l.includes(`VCAMS_SPIKE {"id":${id},`) || l.includes(`VCAMS_SPIKE {"id":${id}}`), ms);
    consoleCmd(`scriptevent vcams_spike:op ${JSON.stringify({ id, op: name, ...args })}`);
    const line = await got;
    return JSON.parse(line.slice(line.indexOf("VCAMS_SPIKE ") + "VCAMS_SPIKE ".length));
}
export const logsSince = (n, tag) => serverLog.lines.slice(n).filter((l) => l.includes(tag + " ")).map((l) => JSON.parse(l.slice(l.indexOf(tag + " ") + tag.length + 1)));

const round = (p) => (p ? { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) } : p);
export class SpikeBot extends Bot {
    constructor(name) {
        super(name);
        this.chunks = new Map(); // "x,z" → arrival ms
        this.publisher = []; // {at, x, z, radius}
        this.pk = []; // {at, name, params} for the packets of interest
        this.ents = []; // {at, kind, type, pos}
        this.press = []; // queued input_data flag sets, one per auth tick
        this.packetHooks.push((n, p) => {
            const at = Date.now();
            if (n === "level_chunk") { const k = `${p.x},${p.z}`; if (!this.chunks.has(k)) this.chunks.set(k, at); }
            else if (n === "network_chunk_publisher_update") this.publisher.push({ at, x: p.coordinates.x, z: p.coordinates.z, radius: p.radius });
            else if (n === "add_entity") this.ents.push({ at, kind: n, type: p.entity_type, pos: round(p.position) });
            else if (n === "add_player") this.ents.push({ at, kind: n, type: p.username, pos: round(p.position) });
            else if (["camera_instruction", "update_client_input_locks", "set_hud", "chunk_radius_update", "camera_presets", "set_player_game_type", "update_abilities"].includes(n)) this.pk.push({ at, name: n, params: p });
        });
    }
    sendAuthInput() {
        const extra = this.press.shift();
        if (!extra) return super.sendAuthInput();
        this.tick++;
        const flags = { ...extra };
        if (this.teleported) { flags.handled_teleport = true; this.teleported = false; }
        this.client.queue("player_auth_input", {
            pitch: this.pitch, yaw: this.yaw, position: this.pos, move_vector: { x: 0, z: 0 }, head_yaw: this.yaw, input_data: flags,
            input_mode: "mouse", play_mode: "normal", interaction_model: "crosshair", interact_rotation: { x: this.pitch, z: this.yaw },
            tick: this.tick, delta: { x: 0, y: 0, z: 0 }, analogue_move_vector: { x: 0, z: 0 }, camera_orientation: { x: 0, y: 0, z: 1 },
            raw_move_vector: { x: 0, z: 0 },
        });
    }
    /** Press and release a button the way a client reports it (raw + legacy flags), held for `hold` ticks. */
    tap(button, hold = 4) {
        const b = button === "jump" ? "jump" : "sneak";
        const down = b === "jump" ? { jump_down: true, jumping: true } : { sneak_down: true, sneaking: true };
        this.press.push({ ...down, [`${b}_pressed_raw`]: true, [`${b}_current_raw`]: true, ...(b === "jump" ? { start_jumping: true } : { start_sneaking: true }) });
        for (let i = 0; i < hold; i++) this.press.push({ ...down, [`${b}_current_raw`]: true });
        this.press.push({ [`${b}_released_raw`]: true, ...(b === "sneak" ? { stop_sneaking: true } : {}) });
    }
    radius(r) { this.client.queue("request_chunk_radius", { chunk_radius: r, max_radius: r }); }
    chunksSince(t) { return [...this.chunks].filter(([, at]) => at >= t).map(([k]) => k); }
    packetsSince(t, name) { return this.pk.filter((x) => x.at >= t && (!name || x.name === name)); }
    entitiesSince(t) { return this.ents.filter((e) => e.at >= t).map(({ kind, type, pos }) => ({ kind, type, pos })); }
}

/** Wait until no new chunk has arrived for `quiet` ms (max `ms`). */
export async function settle(bot, quiet = 2500, ms = 30000) {
    const t0 = Date.now();
    let n = -1, last = Date.now();
    while (Date.now() - t0 < ms) {
        if (bot.chunks.size !== n) { n = bot.chunks.size; last = Date.now(); }
        if (Date.now() - last >= quiet) break;
        await sleep(250);
    }
    return bot.chunks.size;
}
export { consoleCmd, serverLog, sleep };
