#!/usr/bin/env node
// Stage-0 spike, round 2 (SPIKE_BOTS=spike_bots2.mjs spikes/stage0/run.sh): cheats OFF, players are Members.
//   S5 a viewer disconnects and rejoins: what persists (input locks, HUD, camera)?
//   S6 does a viewer receive the entities and players near a far camera (with / without a ticking area)?
//   S7 ticking areas from a script with cheats off: the limit, the error, and a check that they are listed.
import { consoleCmd, serverLog, sleep } from "../../tests/e2e/bot/lib.mjs";
import { SpikeBot, op, out, logsSince, settle } from "./spike_lib.mjs";

const Y = -58;
async function main() {
    serverLog.start();
    await sleep(500);
    const a = new SpikeBot("CamA"), b = new SpikeBot("CamB");
    try {
        await op("ping");
        await a.connect();
        a.radius(6);
        await b.connect();
        b.radius(6);
        await sleep(1500);
        await op("tp", { name: a.name, loc: { x: 0.5, y: -60, z: 0.5 } });
        await op("tp", { name: b.name, loc: { x: 2.5, y: -60, z: 0.5 } });
        await settle(a);

        // ── S6a: B stands 256 blocks away (its own presence loads the area); A looks at it through a camera ──
        await op("tp", { name: b.name, loc: { x: 262.5, y: -60, z: 2.5 } });
        await settle(b, 2000, 20000);
        await op("cmd", { name: b.name, cmd: "summon cow 258 -60 4" });
        await sleep(1000);
        let t = Date.now();
        await op("cam", { name: a.name, loc: { x: 250.5, y: Y + 8, z: 10.5 }, facing: { x: 261.5, y: -59, z: 0.5 } });
        await sleep(5000);
        out({ s: "S6", what: "B + a cow 256 blocks away, A's camera there, no ticking area",
            chunksNearCamera: a.chunksSince(t).filter((k) => Math.abs(Number(k.split(",")[0]) - 16) <= 2).length,
            entities: a.entitiesSince(t) });
        await op("clear", { name: a.name });
        // ── S6b: B goes home; a ticking area keeps the camera's area loaded; B walks back in while A watches ──
        await op("tp", { name: b.name, loc: { x: 2.5, y: -60, z: 0.5 } });
        await sleep(3000);
        await op("cmd", { name: a.name, cmd: "tickingarea add circle 256 -60 4 2 vcams_s6" });
        await sleep(2000);
        t = Date.now();
        await op("cam", { name: a.name, loc: { x: 250.5, y: Y + 8, z: 10.5 }, facing: { x: 261.5, y: -59, z: 0.5 } });
        await sleep(5000);
        const ent1 = a.entitiesSince(t);
        const t2 = Date.now();
        await op("tp", { name: b.name, loc: { x: 259.5, y: -60, z: 6.5 } });
        await sleep(4000);
        out({ s: "S6", what: "ticking area at 256, B away: what A's camera gets; then B walks in", beforeB: ent1, afterB: a.entitiesSince(t2) });
        await op("clear", { name: a.name });
        await op("cmd", { name: a.name, cmd: "tickingarea remove vcams_s6" });
        await op("tp", { name: b.name, loc: { x: 2.5, y: -60, z: 0.5 } });

        // ── S7: ticking areas from a script, cheats off ──
        const made = [];
        for (let i = 0; i < 12; i++) {
            const r = await op("cmd", { name: a.name, cmd: `tickingarea add circle ${1000 + i * 64} -60 0 1 vcams_s7_${i}` });
            made.push(r.successCount ?? r.error);
        }
        const list = await op("cmd", { name: a.name, cmd: "tickingarea list" });
        out({ s: "S7", what: "12 ticking areas from a script (cheats off)", results: made, list });
        await op("cmd", { name: a.name, cmd: "tickingarea remove_all" });

        // ── S5: a viewer disconnects and rejoins ──
        await op("view", { name: b.name, loc: { x: -30.5, y: Y + 6, z: 0.5 }, rot: { x: 30, y: 90 } });
        await sleep(800);
        b.close();
        await serverLog.waitFor((l) => /Player disconnected: CamB/.test(l), 20000).catch(() => undefined);
        await sleep(3000);
        const n0 = serverLog.lines.length;
        const b2 = new SpikeBot("CamB");
        await b2.connect(45000);
        await sleep(3000);
        out({ s: "S5", what: "viewer rejoined", spawn: logsSince(n0, "VCAMS_SPIKE_SPAWN"), perms: (await op("perm", { name: b2.name })).perms,
            hud: (await op("hudstate", { name: b2.name })).hud, locksOnJoin: b2.packetsSince(0, "update_client_input_locks").map((x) => x.params),
            hudOnJoin: b2.packetsSince(0, "set_hud").map((x) => x.params), cameraOnJoin: b2.packetsSince(0, "camera_instruction").length,
            stillViewingInScript: (await op("viewing")).viewing });
        await op("leave", { name: b2.name });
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
