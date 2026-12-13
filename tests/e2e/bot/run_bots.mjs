#!/usr/bin/env node
// Real-client checks (tests/e2e/run.sh --bots): bedrock-protocol bots join the cheats-off test BDS like players.
// Extend with the add-on's own checks; the skill's assets/examples/tests/run_bots.mjs is a full V1–V10 run.
// Bot protocol: bedrock-protocol 3.61.0 knows up to 1.26.60 — BDS 1.26.13.x and 1.26.66.x are verified, 1.26.70.x isn't.
import { Bot, hook, consoleCmd, serverLog, check, out, setTest, results, sleep, hasKey } from "./lib.mjs";
import { selectSlot, useItem, useItemOn, blockHash } from "./items.mjs";

/** Log a received form in the renderer's format (tests/e2e/render_forms.mjs). */
function logForm(test, player, f) {
    if (f) out({ test, form: { kind: f.kind, player, title: f.title, body: f.body, buttons: f.buttons, fields: f.fields, b1: f.b1, b2: f.b2, real: true } });
}

async function main() {
    serverLog.start();
    await sleep(500);
    const host = new Bot("BotHost"), guest = new Bot("BotGuest");
    try {
        const T = "bot: rights, commands and a real form as real clients";
        setTest(T);
        await hook("setup");
        const g0 = Date.now();
        await guest.connect();
        check("a joining player is a Member", guest.abilities?.perm === "member" && guest.abilities?.cmd === "normal", guest.abilities);
        // K1: every player gets the V-Book once, ~2 s after the first spawn (a real client's playerSpawn initialSpawn)
        let bk = -1;
        for (let i = 0; i < 100 && bk < 0; i++) { bk = guest.findSlot("vcams:book"); if (bk < 0) await sleep(100); }
        const gb = await hook("books", { name: guest.name });
        check("a joining Member gets the V-Book by itself (first spawn), once, with the welcome line", bk >= 0 && gb.n === 1 && gb.marker === true &&
            guest.chat.some((c) => hasKey(c.message, "vcams.book.welcome")), { slot: bk, gb, after: Date.now() - g0 });
        await host.connect();
        consoleCmd(`op ${host.name}`);
        for (let i = 0; i < 40 && host.abilities?.perm !== "operator"; i++) await sleep(100);
        check("op from the console makes a real Operator", host.abilities?.perm === "operator", host.abilities);
        let r = await host.cmd("/time set 1000");
        check("cheats are off (control: /time set is disabled)", !r.ok && r.ids.includes("commands.generic.disabled"), r);
        const mine = (guest.commands ?? []).filter((c) => c.name.startsWith("vcams:"));
        check("the add-on's commands reach clients: operator-only, except /vcams:exit and /vcams:book for anyone", mine.length > 0 &&
            mine.every((c) => (["vcams:exit", "vcams:book"].includes(c.name) ? c.permission_level !== "gamedirectors" : c.permission_level === "gamedirectors")) &&
            mine.some((c) => c.name === "vcams:cameras") && !mine.some((c) => c.name === "vcams:list"),
            mine.map((c) => [c.name, c.permission_level]));
        r = await host.cmd("/vcams:status", 1500);
        const f = await host.nextForm();
        logForm(T, host.name, f);
        check("a real Operator types /vcams:status with cheats off and gets the status form", hasKey(f?.title, "vcams.status.title"), { r, title: f?.title });
        if (f) host.answer(f, 0);
        r = await guest.cmd("/vcams:status");
        check("the engine refuses a Member's /vcams:status", !r.ok && r.ids.includes("commands.generic.error.permissions"), r.ids);
        check("…and the Member gets no form", await guest.noForm(), guest.forms.length);

        // ── V5: the tablet as a real client (cheats off, a Member) ──
        const T2 = "bot V5: a Member's tablet — the real form, the view packets, damage ends the view";
        setTest(T2);
        const seen = [];
        guest.packetHooks.push((n, params) => {
            if (["camera_instruction", "update_client_input_locks", "set_hud"].includes(n)) seen.push({ n, params, at: Date.now() });
        });
        await hook("cam", { name: guest.name, loc: { x: 4, y: -60, z: 20 } });
        await hook("give", { name: guest.name, item: "vcams:v_tablet" });
        await hook("give", { name: guest.name, item: "minecraft:stick" }); // for V6, given early (the inventory update can lag)
        let slot = -1;
        for (let i = 0; i < 40 && slot < 0; i++) { slot = guest.findSlot("vcams:v_tablet"); if (slot < 0) await sleep(100); }
        check("V5 the tablet arrives in the Member's hotbar", slot >= 0, slot);
        if (slot >= 0) {
            await selectSlot(guest, slot);
            await useItem(guest);
            const tf = await guest.nextForm();
            logForm(T2, guest.name, tf);
            check("V5 using the tablet in the air opens the camera list (a real form)", hasKey(tf?.title, "V-Tablet") && tf?.buttons?.length === 1 &&
                hasKey(tf.buttons[0].text, "vcams.cam.name"), { title: tf?.title, buttons: tf?.buttons });
            const t0 = Date.now();
            if (tf) guest.answer(tf, 0);
            await sleep(1500);
            const cam = seen.filter((x) => x.at >= t0 && x.n === "camera_instruction");
            const locks = seen.filter((x) => x.at >= t0 && x.n === "update_client_input_locks").map((x) => x.params?.locks?._value);
            // the guest's floor camera at (4, -60, 20) looking north: the eye 0.6 up, 0.4 ahead; pitch 8, yaw 180 (spike S3)
            const near = (a, b) => Math.abs(a - b) < 1e-3;
            const at = cam.map((x) => x.params?.instruction_set).find((s) => s?.position);
            const rot = at?.rotation ?? {};
            check("V5 picking the camera sends this client the free camera at the lens: (4.5, -59.4, 20.1), pitch 8, yaw 180", !!at &&
                near(at.position.x, 4.5) && near(at.position.y, -59.4) && near(at.position.z, 20.1) && near(rot.x, 8) && near(rot.y ?? rot.z, 180),
                cam.map((x) => x.params));
            check("V5 …locks Movement + Jump + Sneak (bits 4 + 64 + 32)", locks.includes(100), locks);
            check("V5 …and hides the HUD", seen.some((x) => x.at >= t0 && x.n === "set_hud"), seen.filter((x) => x.n === "set_hud").length);
            const v = await hook("viewing", { name: guest.name });
            check("V5 the add-on has the Member in the view", v.viewing === true, v);
            const t1 = Date.now();
            await hook("hurt", { name: guest.name });
            await sleep(1500);
            const after = seen.filter((x) => x.at >= t1);
            check("V5 damage ends the view: the camera is cleared and the locks lifted",
                after.some((x) => x.n === "camera_instruction" && x.params?.clear) && after.some((x) => x.n === "update_client_input_locks" && x.params?.locks?._value === 0),
                after.map((x) => [x.n, x.params?.clear ?? x.params?.locks?._value]));
            const r5 = await guest.cmd("/vcams:cameras");
            check("V5 the engine refuses a Member's /vcams:cameras", !r5.ok && r5.ids.includes("commands.generic.error.permissions"), r5.ids);
            // the way out that needs no button: a Member types /vcams:exit (cheats off) while watching
            await useItem(guest);
            const tf2 = await guest.nextForm();
            if (tf2) guest.answer(tf2, 0);
            await sleep(1500);
            const before = await hook("viewing", { name: guest.name });
            const t2 = Date.now();
            const rx = await guest.cmd("/vcams:exit");
            await sleep(1500);
            const after2 = await hook("viewing", { name: guest.name });
            // a custom command that succeeds without a message sends no command_output: judge it by what it does
            const cleared = seen.some((x) => x.at >= t2 && x.n === "camera_instruction" && x.params?.clear);
            check("V5 a Member types /vcams:exit (cheats off): not refused, the view ends and the camera is cleared", before.viewing === true &&
                !rx.ids.includes("commands.generic.error.permissions") && after2.viewing === false && cleared,
                { before: before.viewing, rx, after: after2.viewing, cleared });
            const k0 = guest.chat.length;
            const ry = await guest.cmd("/vcams:exit");
            await sleep(800);
            check("V5 …typed again with no view, it says «you are not watching a camera»", !ry.ids.includes("commands.generic.error.permissions") &&
                guest.chat.slice(k0).some((c) => hasKey(c.message, "vcams.cmd.not_viewing_self")), { ry, chat: guest.chat.slice(k0).map((c) => c.message) });
        }
        // ── V6: a Member taps the host's monitor as a real client → the host's cameras ──
        const T3 = "bot V6: a Member taps the host's monitor (a real client) and gets the host's cameras";
        setTest(T3);
        await hook("cam", { name: host.name, loc: { x: 8, y: -60, z: 20 } });
        await hook("mon", { name: host.name, loc: { x: 6, y: -60, z: 20 } });
        let st = -1;
        for (let i = 0; i < 100 && st < 0; i++) { st = guest.findSlot("minecraft:stick"); if (st < 0) await sleep(100); }
        if (st >= 0) {
            await hook("tp", { name: guest.name, loc: { x: 6.5, y: -60, z: 17.5 }, rot: { x: 30, y: 0 } }); // 2.5 blocks north of the monitor
            await sleep(1500);
            await selectSlot(guest, st);
            await useItemOn(guest, { x: 6, y: -60, z: 20 }, 2, { rid: blockHash("vcams:v_monitor", { "minecraft:cardinal_direction": "north", "vcams:screen": false }) });
            const mf = await guest.nextForm();
            logForm(T3, guest.name, mf);
            check("V6 tapping the monitor opens the list of the monitor owner's cameras (the title names the owner)", hasKey(mf?.title, "vcams.list.monitor_title") &&
                JSON.stringify(mf?.title).includes(host.name) && mf?.buttons?.length === 1 && hasKey(mf.buttons[0].text, "vcams.cam.name"),
                { title: mf?.title, buttons: mf?.buttons, guest: { error: guest.error, kicked: guest.kicked, closed: guest.closed }, host: { error: host.error, kicked: host.kicked, closed: host.closed } });
            if (mf) guest.answer(mf, "close");
        } else check("V6 the stick arrives", false, st);
        // ── V7: the tablet on a chest lets the chest open (rule B: blocks that do something act as usual) ──
        const T4 = "bot V7: a Member's tablet on a chest opens the chest, not the camera list";
        setTest(T4);
        await hook("chest", { loc: { x: 12, y: -60, z: 20 } });
        const tab = guest.findSlot("vcams:v_tablet");
        if (tab >= 0) {
            await hook("tp", { name: guest.name, loc: { x: 12.5, y: -60, z: 17.5 }, rot: { x: 30, y: 0 } }); // 2.5 blocks north of the chest
            await sleep(1500);
            await selectSlot(guest, tab);
            const n0 = guest.containers.length;
            await useItemOn(guest, { x: 12, y: -60, z: 20 }, 2);
            const noList = await guest.noForm(2000);
            check("V7 the chest opens (container_open) and no camera list appears", guest.containers.length > n0 && noList,
                { opened: guest.containers.length - n0, noList });
        } else check("V7 the tablet is still in the hotbar", false, tab);
        // ── V8: the V-Book as a real client (decisions 13–15): commands, «Read» in the air, taps on blocks (spike C2) ──
        const T5 = "bot V8: a Member's V-Book — /vcams:book, «Read», a tap on stone, on a chest, on the own camera (card → rename)";
        setTest(T5);
        let k0 = guest.chat.length;
        await guest.cmd("/vcams:book", 1500);
        await sleep(800);
        check("V8 a Member types /vcams:book with one in the inventory: «you already have a V-Book»", guest.chatWith(k0, "vcams.book.have").length === 1,
            guest.chat.slice(k0).map((c) => c.message));
        const rb = await guest.cmd("/vcams:book @a", 1500);
        check("V8 a Member's /vcams:book @a: the game itself refuses a selector from a Member", !rb.ok && rb.ids.includes("commands.generic.permission.selector"), rb);
        k0 = guest.chat.length;
        const rn = await guest.cmd(`/vcams:book ${host.name}`, 1500);
        await sleep(800);
        // 1.26.13.1 refuses even a player's name from a Member (commands.generic.permission.selector) before the add-on
        // sees it; 1.26.66.1 lets the name through and the add-on refuses it. Either way nobody gets a book.
        const byGame = rn.ids.includes("commands.generic.permission.selector");
        check("V8 a Member's /vcams:book <another player's name>: refused (by the game, or by the add-on: «only operators can give it to others»)",
            !rn.ok && (byGame || guest.chatWith(k0, "vcams.book.no_rights_other").length === 1), { rn, byGame, chat: guest.chat.slice(k0).map((c) => c.message) });
        const bs = guest.findSlot("vcams:book");
        if (bs >= 0) {
            await hook("tp", { name: guest.name, loc: { x: 16.5, y: -60, z: 17.5 }, rot: { x: 40, y: 0 } });
            await sleep(1500);
            await selectSlot(guest, bs);
            await useItem(guest);
            let bf = await guest.nextForm();
            logForm(T5, guest.name, bf);
            check("V8 «Read» in the air opens the book's main page (4 buttons for a Member)", hasKey(bf?.title, "V-Book") && bf?.buttons?.length === 4, { title: bf?.title, n: bf?.buttons?.length });
            if (bf) guest.answer(bf, "close");
            await sleep(600);
            await hook("stone", { loc: { x: 16, y: -61, z: 19 } });
            await sleep(300);
            await useItemOn(guest, { x: 16, y: -61, z: 19 }, 1);
            bf = await guest.nextForm();
            check("V8 C2: the book tapped on stone opens the book (playerInteractWithBlock, no itemUse needed)", hasKey(bf?.title, "V-Book"), bf?.title);
            if (bf) guest.answer(bf, "close");
            await sleep(600);
            // a fresh chest: the server still has V7's chest open for this bot (a real client closes it first)
            await hook("chest", { loc: { x: 14, y: -60, z: 20 } });
            for (const c of guest.containers) {
                try { guest.client.queue("container_close", { window_id: c.window_id, window_type: c.window_type ?? "container", server: false }); } catch { /* */ }
            }
            await hook("tp", { name: guest.name, loc: { x: 14.5, y: -60, z: 17.5 }, rot: { x: 30, y: 0 } });
            await sleep(1500);
            const n0 = guest.containers.length;
            await useItemOn(guest, { x: 14, y: -60, z: 20 }, 2);
            const noBook = await guest.noForm(2000);
            check("V8 C2: the book on a chest lets the chest open, no book", guest.containers.length > n0 && noBook, { opened: guest.containers.length - n0, noBook });
            await hook("cam", { name: guest.name, loc: { x: 16, y: -60, z: 20 } });
            await hook("tp", { name: guest.name, loc: { x: 16.5, y: -60, z: 17.5 }, rot: { x: 30, y: 0 } });
            await sleep(1500);
            await useItemOn(guest, { x: 16, y: -60, z: 20 }, 1, { rid: blockHash("vcams:v_cam", { "minecraft:block_face": "up", "minecraft:cardinal_direction": "north" }) });
            const card = await guest.nextForm();
            logForm(T5, guest.name, card);
            check("V8 C2: the book tapped on the Member's own V-Cam opens its card", hasKey(card?.body, "vcams.card.number") && card?.buttons?.length === 2, { title: card?.title, body: card?.body });
            if (card && guest.press(card, "vcams.card.btn.rename") >= 0) {
                const mf = await guest.nextForm();
                logForm(T5, guest.name, mf);
                check("V8 Rename: a real modal form with one text field", mf?.kind === "modal" && mf.fields?.length === 1, mf?.fields);
                if (mf) guest.answer(mf, ["Back door"]);
                await sleep(1200);
                const b = await hook("block", { loc: { x: 16, y: -60, z: 20 } });
                check("V8 …the name typed on a real client is stored", b.rec?.nm === "Back door", b.rec);
                const again = await guest.nextForm(3000);
                if (again) guest.answer(again, "close");
            } else check("V8 the card has a Rename button", false, card?.buttons);
            await hook("tp", { name: guest.name, loc: { x: 8.5, y: -60, z: 17.5 }, rot: { x: 30, y: 0 } });
            await sleep(1500);
            await useItemOn(guest, { x: 8, y: -60, z: 20 }, 1, { rid: blockHash("vcams:v_cam", { "minecraft:block_face": "up", "minecraft:cardinal_direction": "north" }) });
            bf = await guest.nextForm();
            check("V8 C2: on someone else's V-Cam a Member gets the book, not the card", hasKey(bf?.title, "V-Book"), bf?.title);
            if (bf) guest.answer(bf, "close");
            // the tablet on a plain block (PC right-click, PS5 L2, a tap on the ground): the list
            const tb = guest.findSlot("vcams:v_tablet");
            if (tb >= 0) {
                await hook("tp", { name: guest.name, loc: { x: 16.5, y: -60, z: 17.5 }, rot: { x: 40, y: 0 } });
                await sleep(1500);
                await selectSlot(guest, tb);
                await useItemOn(guest, { x: 16, y: -61, z: 19 }, 1);
                const lf = await guest.nextForm();
                check("V8 the tablet tapped on stone opens the camera list", hasKey(lf?.title, "V-Tablet"), lf?.title);
                if (lf) guest.answer(lf, "close");
            } else check("V8 the tablet is in the hotbar", false, tb);
        } else check("V8 the V-Book is in the Member's hotbar", false, bs);
        // ── V9: setting 6 for a real client: the sixth V-Cam isn't placed ──
        const T6 = "bot V9: «cameras per player» = 5 stops a Member's sixth V-Cam (the block's beforeOnPlayerPlace)";
        setTest(T6);
        await hook("settings", { values: { perPlayer: "5" } });
        for (const x of [2, 4, 6]) await hook("cam", { name: guest.name, loc: { x, y: -60, z: 22 } });
        await hook("give", { name: guest.name, item: "vcams:v_cam", count: 3 });
        let cs = -1;
        for (let i = 0; i < 50 && cs < 0; i++) { cs = guest.findSlot("vcams:v_cam"); if (cs < 0) await sleep(100); }
        if (cs >= 0) {
            await hook("stone", { loc: { x: 18, y: -61, z: 19 } });
            await hook("tp", { name: guest.name, loc: { x: 18.5, y: -60, z: 17.5 }, rot: { x: 40, y: 0 } });
            await sleep(1500);
            await selectSlot(guest, cs);
            const c0 = guest.inv[cs]?.count;
            k0 = guest.chat.length;
            await useItemOn(guest, { x: 18, y: -61, z: 19 }, 1);
            await sleep(1500);
            const b = await hook("block", { loc: { x: 18, y: -60, z: 19 } });
            check("V9 the sixth V-Cam is not placed, the stack stays, «limit: 5 cameras»", b.type !== "vcams:v_cam" && guest.inv[cs]?.count === c0 &&
                guest.chatWith(k0, "vcams.cam.limit").length === 1, { b, c0, c1: guest.inv[cs]?.count, chat: guest.chat.slice(k0).map((c) => c.message) });
            await hook("settings", { values: {} });
            await useItemOn(guest, { x: 18, y: -61, z: 19 }, 1);
            await sleep(1500);
            const b2 = await hook("block", { loc: { x: 18, y: -60, z: 19 } });
            check("V9 with the limit off the same tap places it", b2.type === "vcams:v_cam" && b2.reg === true, b2);
        } else check("V9 the V-Cam arrives", false, cs);
        await hook("cleanup");
    } catch (e) {
        check("no exception", false, `${e}\n${e?.stack ?? ""}`);
    } finally {
        host.close();
        guest.close();
        await sleep(500);
        serverLog.stop();
        const failed = results.filter((x) => !x.pass);
        out({ done: true, phase: "bots", passed: results.length - failed.length, failed: failed.length });
        process.exit(0);
    }
}
main();
