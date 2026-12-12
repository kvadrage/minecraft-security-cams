#!/usr/bin/env node
// Spike S2 (docs/v0.1-SPEC.md): is player.id stable for the same player across a rejoin and a server restart?
// Run twice: SPIKE_BOTS=spike_id.mjs spikes/stage0/run.sh (run.sh restarts the server each time); compare the ids.
import { serverLog, sleep } from "../../tests/e2e/bot/lib.mjs";
import { SpikeBot, op, out } from "./spike_lib.mjs";

async function main() {
    serverLog.start();
    await sleep(500);
    const ids = [];
    try {
        await op("ping");
        for (const round of [1, 2]) {
            const b = new SpikeBot("IdBot");
            await b.connect(45000);
            await sleep(1500);
            const p = (await op("players")).players.find((q) => q.name === "IdBot");
            ids.push(p?.id);
            out({ s: "S2", round, id: p?.id, uniqueIdFromStartGame: b.uniqueId });
            b.close();
            await serverLog.waitFor((l) => /Player disconnected: IdBot/.test(l), 20000).catch(() => undefined);
            await sleep(8000);
        }
        out({ s: "S2", what: "same id within one server run", ids, same: ids[0] === ids[1] });
    } catch (e) {
        out({ s: "error", error: String(e), ids });
    } finally {
        serverLog.stop();
        process.exit(0);
    }
}
main();
