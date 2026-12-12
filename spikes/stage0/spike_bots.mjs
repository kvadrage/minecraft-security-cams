#!/usr/bin/env node
// Stage-0 spike, real-client part (spikes/stage0/run.sh): bedrock-protocol bots on the headless BDS, cheats OFF,
// both players Members. Measures what the server sends while a player looks through a camera:
//   S1 camera/locks/HUD packets, S2 chunks around the player vs around the camera at 16/64/128/256 blocks
//   (+ ticking area, + teleport as controls), S3 Jump/Sneak → playerButtonInput with and without locks and the
//   exit from the view, S4 two players on two cameras, S5 a viewer who disconnects and rejoins.
// Output: one JSON line per finding, prefixed SPIKE (the runner keeps them in tests/e2e/.build/spike-<v>.jsonl).
import { serverLog, sleep } from "../../tests/e2e/bot/lib.mjs";
import { SpikeBot, op, out, logsSince, settle } from "./spike_lib.mjs";

const cx = (k) => Number(k.split(",")[0]);
const span = (keys) => (keys.length ? { n: keys.length, minX: Math.min(...keys.map(cx)), maxX: Math.max(...keys.map(cx)) } : { n: 0 });
const Y = -58; // flat world: grass at y -61, players at -60

async function main() {
    serverLog.start();
    await sleep(500);
    const R = Number(process.env.SPIKE_RADIUS ?? 6); // chunk radius the bot asks for (a phone's render distance is ~6–12)
    const a = new SpikeBot("CamA"), b = new SpikeBot("CamB");
    try {
        await op("ping");
        await a.connect();
        a.radius(R);
        await sleep(1500);
        await op("tp", { name: a.name, loc: { x: 0.5, y: -60, z: 0.5 } });
        await settle(a);
        const pl = await op("players");
        out({ s: "S0", what: "joined", radiusAsked: R, radiusGranted: a.packetsSince(0, "chunk_radius_update").map((x) => x.params.chunk_radius),
            presets: a.packetsSince(0, "camera_presets").map((x) => x.params.presets?.map((q) => q.name)), players: pl.players,
            chunksAtSpawn: span([...a.chunks.keys()]), publisher: a.publisher.slice(-1) });

        // ── S1: what the client receives for the view (camera + locks + HUD) ──
        let t = Date.now();
        let r = await op("view", { name: a.name, loc: { x: 8.5, y: Y + 6, z: 0.5 }, rot: { x: 30, y: -90 } });
        await sleep(1000);
        out({ s: "S1", what: "view packets", reply: r, camera: a.packetsSince(t, "camera_instruction").map((x) => x.params),
            locks: a.packetsSince(t, "update_client_input_locks").map((x) => x.params), hud: a.packetsSince(t, "set_hud").map((x) => x.params) });
        t = Date.now();
        r = await op("leave", { name: a.name });
        await sleep(800);
        out({ s: "S1", what: "leave packets", reply: r, camera: a.packetsSince(t, "camera_instruction").map((x) => x.params),
            locks: a.packetsSince(t, "update_client_input_locks").map((x) => x.params), hud: a.packetsSince(t, "set_hud").map((x) => x.params) });

        // ── S2: chunks while the camera is far from the player ──
        for (const d of [16, 64, 128, 256, 512]) {
            t = Date.now();
            const before = a.chunks.size;
            await op("cam", { name: a.name, loc: { x: d + 0.5, y: Y + 6, z: 0.5 }, rot: { x: 30, y: -90 } });
            await sleep(5000);
            const near = []; // chunks within 2 of the camera's chunk
            const cc = Math.floor(d / 16);
            for (let x = cc - 2; x <= cc + 2; x++) for (let z = -2; z <= 2; z++) near.push(`${x},${z}`);
            const loaded = await op("loaded", { name: a.name, locs: [{ x: d, y: -61, z: 0 }] });
            out({ s: "S2", what: `camera at +${d} blocks (chunk ${cc})`, newChunks: span(a.chunksSince(t)), totalBefore: before,
                cameraAreaReceivedEver: near.filter((k) => a.chunks.has(k)).length + "/" + near.length,
                publisherSince: a.publisher.filter((x) => x.at >= t), serverHasBlockAtCamera: loaded.loaded });
            await op("clear", { name: a.name });
            await sleep(500);
        }
        // control 1: a ticking area at +512 (server-side loading) — does the client get those chunks?
        t = Date.now();
        r = await op("cmd", { name: a.name, cmd: "tickingarea add circle 512 -60 0 2 vcams_spike_ta" });
        await sleep(3000);
        await op("cam", { name: a.name, loc: { x: 512.5, y: Y + 6, z: 0.5 }, rot: { x: 30, y: -90 } });
        await sleep(5000);
        const loaded512 = await op("loaded", { name: a.name, locs: [{ x: 512, y: -61, z: 0 }] });
        out({ s: "S2", what: "ticking area at +512 + camera there", cmd: r, newChunks: span(a.chunksSince(t)),
            got512: [...a.chunks.keys()].filter((k) => Math.abs(cx(k) - 32) <= 2).length, serverHasBlockAtCamera: loaded512.loaded });
        await op("clear", { name: a.name });
        await op("cmd", { name: a.name, cmd: "tickingarea remove vcams_spike_ta" });
        // control 2: teleport the player to +256 (what a "teleport" viewer would do)
        t = Date.now();
        await op("tp", { name: a.name, loc: { x: 256.5, y: -60, z: 0.5 } });
        await settle(a, 2500, 20000);
        out({ s: "S2", what: "player teleported to +256", newChunks: span(a.chunksSince(t)), publisherSince: a.publisher.filter((x) => x.at >= t).slice(-2) });
        await op("tp", { name: a.name, loc: { x: 0.5, y: -60, z: 0.5 } });
        await settle(a, 1500, 15000);

        // ── S3: Jump / Sneak → playerButtonInput; with locks; exit from the view ──
        let n0 = serverLog.lines.length;
        a.tap("jump"); await sleep(800); a.tap("sneak"); await sleep(800);
        out({ s: "S3", what: "no locks: jump + sneak", buttons: logsSince(n0, "VCAMS_SPIKE_BUTTON"), input: (await op("input", { name: a.name })) });
        await op("lock", { name: a.name, cats: ["Movement", "Jump", "Sneak", "Camera"], enabled: false });
        n0 = serverLog.lines.length;
        a.tap("jump"); await sleep(800); a.tap("sneak"); await sleep(800);
        out({ s: "S3", what: "Movement+Jump+Sneak+Camera locked: jump + sneak", buttons: logsSince(n0, "VCAMS_SPIKE_BUTTON"), perms: (await op("perm", { name: a.name })).perms });
        await op("lock", { name: a.name, cats: ["Movement", "Jump", "Sneak", "Camera"], enabled: true });
        for (const btn of ["jump", "sneak"]) {
            await op("view", { name: a.name, loc: { x: 20.5, y: Y + 6, z: 0.5 }, rot: { x: 30, y: -90 } });
            n0 = serverLog.lines.length;
            t = Date.now();
            a.tap(btn);
            await sleep(1200);
            out({ s: "S3", what: `in view, press ${btn}`, exit: logsSince(n0, "VCAMS_SPIKE_EXIT"), buttons: logsSince(n0, "VCAMS_SPIKE_BUTTON").length,
                cameraCleared: a.packetsSince(t, "camera_instruction").map((x) => x.params.clear), locks: a.packetsSince(t, "update_client_input_locks").map((x) => x.params),
                hud: a.packetsSince(t, "set_hud").map((x) => x.params), viewing: (await op("viewing")).viewing });
        }

        // ── S4: two players, two cameras ──
        await b.connect();
        b.radius(R);
        await sleep(1500);
        t = Date.now();
        await op("view", { name: a.name, loc: { x: 30.5, y: Y + 6, z: 0.5 }, rot: { x: 30, y: -90 } });
        await op("view", { name: b.name, loc: { x: -30.5, y: Y + 6, z: 0.5 }, rot: { x: 30, y: 90 } });
        await sleep(1000);
        const camA = a.packetsSince(t, "camera_instruction").map((x) => x.params.instruction_set?.position);
        const camB = b.packetsSince(t, "camera_instruction").map((x) => x.params.instruction_set?.position);
        out({ s: "S4", what: "A and B on different cameras", camA, camB, viewing: (await op("viewing")).viewing,
            permsMember: (await op("players")).players.map((p) => [p.name, p.perm]) });
        await op("leave", { name: a.name });
        await op("leave", { name: b.name });

        // ── S5: a viewer disconnects and rejoins (what persists?) ──
        await op("view", { name: b.name, loc: { x: -30.5, y: Y + 6, z: 0.5 }, rot: { x: 30, y: 90 } });
        await sleep(500);
        b.close();
        await sleep(2500);
        n0 = serverLog.lines.length;
        const b2 = new SpikeBot("CamB");
        await b2.connect();
        await sleep(2500);
        out({ s: "S5", what: "viewer rejoined", spawn: logsSince(n0, "VCAMS_SPIKE_SPAWN"), perms: (await op("perm", { name: b2.name })).perms,
            hud: (await op("hudstate", { name: b2.name })).hud, locksOnJoin: b2.packetsSince(0, "update_client_input_locks").map((x) => x.params),
            hudOnJoin: b2.packetsSince(0, "set_hud").map((x) => x.params), cameraOnJoin: b2.packetsSince(0, "camera_instruction").length,
            stillViewing: (await op("viewing")).viewing });
        b2.close();
        out({ s: "done" });
    } catch (e) {
        out({ s: "error", error: String(e), stack: e?.stack });
    } finally {
        a.close();
        b.close();
        await sleep(500);
        serverLog.stop();
        process.exit(0);
    }
}
main();
