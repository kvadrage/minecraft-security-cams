// V-Cams — book.js: the V-Book (owner decisions 13–15). Its pages are server-ui forms (title + body + buttons, the
// camera name in a one-field modal form); what they say comes from book_content.js (pure, unit-tested); values,
// rights and actions come from the engine (cams_engine.js) through ctx — no import of main.js, so no import cycle.
//
// Who sees what: everyone — «How it works», «My cameras» (→ the camera card → rename), «Recipes», «If something is
// wrong»; operators also «Settings», «Status and views», «All cameras». Rights are checked when a page opens AND again
// before every change (a player can be de-opped while a page is open).
//
// Giving the book (K1): every player once, at the first spawn (a player property marks it given once the book is
// really in the inventory; a full inventory is retried every 40 ticks); /vcams:book gives yourself one if you have
// none; operators can give one to others. The book keeps on death.

import { world, system, ItemStack } from "@minecraft/server";
import { actionForm, messageForm, textForm, show } from "./forms.js";
import { tr, txt, cat, lines, argRaw, durationRaw, BULLET, NS } from "./text.js";
import { OPTIONS, optionById, defaults, perPlayerLimit } from "./settings.js";
import { MAX_NAME } from "./names.js";
import { howPages, HOW_TITLES, troubleLines, RECIPES, recipeGrid, recipeCounts, INGREDIENT, cardLines, BOOK_ICON } from "./book_content.js";

export const BOOK_ITEM = "vcams:book";
export const BOOK_GIVEN = "vcams:book_given"; // player property: true once the automatic V-Book reached the inventory
const PAGE_TURN = "item.book.page_turn";
const RETRY_EVERY = 40; // ticks: a full inventory is tried again
const FIRST_GIVE_DELAY = 40; // ticks after the first spawn (the client is still loading the world before that)
const SELF_GIVE_GAP = 600; // ticks between two /vcams:book for yourself (drop it, ask again: no stream of books)

/**
 * @typedef {{
 *   isAdmin: (player: any) => boolean,
 *   log: (msg: string) => void,
 *   info?: (msg: string) => void,
 *   version: string,
 *   engine: any,
 * }} BookCtx
 */

/** @param {BookCtx} ctx */
export function createBook(ctx) {
    const E = ctx.engine;
    const log = (m) => ctx.log(m);
    /** Routine events (a book given): the server log, not a content-log warning. */
    const info = (m) => (ctx.info ?? ctx.log)(m);
    /** E2E seam (never set in play): false = no automatic book at the first spawn (the suite's players get none). */
    const test = { autoBook: true };
    const line = (l) => tr(l.key, ...(l.args ?? []).map(argRaw));
    const say = (p, key, ...args) => {
        try { p.sendMessage(tr(key, ...args)); } catch { /* left */ }
    };
    const turn = (p) => {
        try { p.playSound(PAGE_TURN, { volume: 0.6 }); } catch { /* cosmetic */ }
    };

    /** Players with a page of the book on screen (or waiting to be shown): one page at a time per player. */
    const reading = new Set();
    /** Show one of the book's forms, marking the player as reading while it is pending. */
    async function showPage(form, player) {
        reading.add(player.id);
        try {
            return await show(form, player, log);
        } finally {
            reading.delete(player.id);
        }
    }
    /**
     * The book opened by an event (Read, a tap on a block or a camera): nothing new while one of the book's pages or a
     * camera list is still pending for this player — a quick second tap would otherwise wait in the busy-retry loop and
     * pop up again after the player closes the first page.
     * @param {any} player @param {string} [key] a camera: its card instead of the main page
     */
    function openFromEvent(player, key) {
        if (!player?.isValid || reading.has(player.id) || E.isBusy(player)) return;
        return key ? openCard(player, key) : openMain(player);
    }

    /**
     * An action form from buttons [{ text, icon, go }]; runs the chosen button's go() — detached, so an earlier page is
     * not kept in memory while the next ones are read.
     * @param {any} player @param {any} title @param {any} body
     * @param {{ text: any, icon?: string, go: () => any }[]} buttons
     */
    async function menu(player, title, body, buttons) {
        const r = await showPage(actionForm(title, body, buttons), player);
        if (!r || r.canceled || r.selection === undefined || !player.isValid) return;
        const b = buttons[r.selection];
        if (!b) return;
        turn(player);
        Promise.resolve().then(() => b.go()).catch((e) => log(`V-Book: ${e}`));
    }
    const back = (go) => ({ text: tr(`${NS}.book.btn.back`), icon: BOOK_ICON.back, go });
    const bullets = (ls) => lines(...ls.map((l) => cat(BULLET, line(l))));

    // ── the main page ─────────────────────────────────────────────────────────────
    async function openMain(player) {
        if (!player?.isValid) return;
        const admin = ctx.isAdmin(player);
        /** @type {any[]} */
        const body = [tr(`${NS}.book.intro`)];
        if (admin) {
            const c = E.counts();
            body.push(cat("§7", tr(`${NS}.book.stats`, String(c.cams), String(c.mons), String(c.viewers)), "§r"));
        }
        const buttons = [
            { text: tr(`${NS}.book.btn.how`), icon: BOOK_ICON.how, go: () => openHow(player, 0) },
            { text: tr(`${NS}.book.btn.mine`), icon: BOOK_ICON.mine, go: () => openMine(player) },
            { text: tr(`${NS}.book.btn.recipes`), icon: BOOK_ICON.recipes, go: () => openRecipes(player) },
            { text: tr(`${NS}.book.btn.trouble`), icon: BOOK_ICON.trouble, go: () => openTrouble(player) },
        ];
        if (admin) {
            buttons.push(
                { text: tr(`${NS}.book.btn.settings`), icon: BOOK_ICON.settings, go: () => openSettings(player) },
                { text: tr(`${NS}.book.btn.status`), icon: BOOK_ICON.status, go: () => openStatus(player) },
                { text: tr(`${NS}.book.btn.all`), icon: BOOK_ICON.all, go: () => openAllCameras(player) },
            );
        }
        await menu(player, tr("V-Book"), lines(...body), buttons);
    }

    // ── for everyone ──────────────────────────────────────────────────────────────
    async function openHow(player, i) {
        const pages = howPages(E.settings(), ctx.isAdmin(player));
        const n = Math.max(0, Math.min(i, pages.length - 1));
        const body = lines(bullets(pages[n]), cat("§7", tr(`${NS}.book.page`, String(n + 1), String(pages.length)), "§r"));
        const buttons = [];
        if (n + 1 < pages.length) buttons.push({ text: tr(`${NS}.book.btn.next`), icon: BOOK_ICON.next, go: () => openHow(player, n + 1) });
        buttons.push(back(() => (n ? openHow(player, n - 1) : openMain(player))));
        await menu(player, tr(HOW_TITLES[n]), body, buttons);
    }

    function openMine(player) {
        const limit = perPlayerLimit(E.settings());
        const hint = limit != null && !ctx.isAdmin(player)
            ? lines(tr(`${NS}.book.mine.hint`), tr(`${NS}.book.mine.count`, String(E.ownCount(player)), String(limit)))
            : tr(`${NS}.book.mine.hint`);
        return E.openList(player, "own", { kind: "book" }, tr(`${NS}.book.btn.mine`), 0, {
            hint,
            onPick: (p, key) => openCard(p, key, () => openMine(p)),
            back: () => openMain(player),
        });
    }

    async function openRecipes(player) {
        /** @type {any[]} */
        const body = [tr(`${NS}.recipe.note`)];
        for (const r of RECIPES) {
            body.push(cat("§l", tr(r.item), "§r"));
            for (const row of recipeGrid(r)) {
                body.push(cat("    ", ...row.flatMap((id, i) => [i ? "   " : "", id ? tr(INGREDIENT[id].letter) : "∙"])));
            }
            const legend = recipeCounts(r).flatMap(({ id, n }, i) => [i ? ", " : "", tr(INGREDIENT[id].letter), " — ", tr(INGREDIENT[id].name), ` ×${n}`]);
            body.push(cat("§7", ...legend, "§r"));
            // when the recipe book shows it: any of the recipe's unlock items in the inventory
            body.push(cat("§7", tr(`${NS}.recipe.unlock`), " ", ...r.unlock.flatMap((id, i) => [i ? " / " : "", tr(INGREDIENT[id].name)]), "§r"));
        }
        await menu(player, tr(`${NS}.book.btn.recipes`), lines(...body), [back(() => openMain(player))]);
    }

    async function openTrouble(player) {
        await menu(player, tr(`${NS}.book.btn.trouble`), bullets(troubleLines(E.settings())), [back(() => openMain(player))]);
    }

    // ── the camera card (one for every path: «My cameras», «All cameras», the book tapped on a camera) ───────
    /** @param {any} player @param {string} key @param {(() => any)} [up] where «Back» goes (default: the main page) */
    async function openCard(player, key, up) {
        const upTo = up ?? (() => openMain(player));
        const c = E.cameraCard(key, player);
        if (!c) {
            say(player, `${NS}.card.gone`);
            return;
        }
        if (!E.canSeeCard(player, key)) {
            say(player, `${NS}.cmd.no_access`);
            return;
        }
        const shown = { o: c.rec.o, n: c.rec.n, nm: c.rec.nm ?? "" };
        await menu(player, c.name, lines(...cardLines(c).map(line)), [
            { text: tr(`${NS}.card.btn.rename`), icon: BOOK_ICON.rename, go: () => rename(player, key, shown, upTo) },
            back(upTo),
        ]);
    }

    /**
     * The name field. `shown` = the record the card showed ({o, n, nm}): the engine writes only if the camera at this
     * key is still that one. An error comes back in the label with the cleaned text to edit.
     */
    async function rename(player, key, shown, up, error, typed) {
        const cur = E.cameraCard(key, player);
        if (!cur || cur.rec.o !== shown.o || cur.rec.n !== shown.n) { // broken or replaced while the card was open
            say(player, `${NS}.card.gone`);
            return;
        }
        if (!E.canSeeCard(player, key)) {
            say(player, `${NS}.cmd.no_access`);
            return;
        }
        const label = tr(`${NS}.rename.label`, String(MAX_NAME));
        const f = textForm(tr(`${NS}.rename.title`), error ? lines(tr(error), label) : label, tr(`${NS}.cam.name`, String(shown.n)), typed ?? shown.nm);
        const r = await showPage(f, player);
        if (!r || r.canceled || !player.isValid) return r?.canceled ? openCard(player, key, up) : undefined;
        const text = String(r.formValues?.[0] ?? "");
        const res = E.renameCamera(player, key, shown, text);
        if (res.error === "too_long" || res.error === "chars") return rename(player, key, shown, up, `${NS}.rename.error.${res.error}`, res.name);
        if (res.error === "gone") {
            say(player, `${NS}.card.gone`);
            return;
        }
        if (res.error) {
            say(player, `${NS}.cmd.no_access`);
            return;
        }
        if (res.name) say(player, `${NS}.rename.done`, txt(res.name));
        else say(player, `${NS}.rename.reset`, tr(`${NS}.cam.name`, String(shown.n)));
        return openCard(player, key, up);
    }

    // ── operators ─────────────────────────────────────────────────────────────────
    async function openSettings(player) {
        if (!ctx.isAdmin(player)) return;
        const s = E.settings();
        /** @type {{ text: any, icon?: string, go: () => any }[]} */
        const buttons = OPTIONS.map((o) => ({
            text: cat(tr(`${NS}.opt.${o.id}`), ": ", tr(`${NS}.opt.${o.id}.${s[o.id]}`)),
            icon: o.icon,
            go: () => openOption(player, o.id),
        }));
        buttons.push({ text: tr(`${NS}.settings.btn.reset`), icon: BOOK_ICON.reset, go: () => confirmReset(player) }, back(() => openMain(player)));
        await menu(player, tr(`${NS}.book.btn.settings`), tr(`${NS}.settings.body`), buttons);
    }

    async function openOption(player, id) {
        if (!ctx.isAdmin(player)) return;
        const o = optionById(id);
        if (!o) return;
        const cur = E.settings()[id];
        /** @type {{ text: any, icon?: string, go: () => any }[]} */
        const buttons = o.choices.map((ch) => ({
            text: tr(`${NS}.opt.${id}.${ch}`),
            icon: ch === cur ? BOOK_ICON.check : o.icon, // the current choice: the check icon (no colour codes on buttons)
            go: () => setOption(player, id, ch),
        }));
        buttons.push(back(() => openSettings(player)));
        await menu(player, tr(`${NS}.opt.${id}`), lines(tr(`${NS}.opt.${id}.desc`), tr(`${NS}.settings.current`, tr(`${NS}.opt.${id}.${cur}`))), buttons);
    }

    function setOption(player, id, choice) {
        if (!ctx.isAdmin(player)) {
            say(player, `${NS}.cmd.no_access`);
            return;
        }
        E.applySettings({ ...E.settings(), [id]: choice }, player);
        say(player, `${NS}.settings.set`, tr(`${NS}.opt.${id}`), tr(`${NS}.opt.${id}.${choice}`));
        return openSettings(player);
    }

    async function confirmReset(player) {
        if (!ctx.isAdmin(player)) return;
        const r = await showPage(messageForm(tr(`${NS}.settings.reset.title`), tr(`${NS}.settings.reset.body`),
            tr(`${NS}.settings.reset.no`), tr(`${NS}.settings.reset.yes`)), player);
        if (r && !r.canceled && r.selection === 1) {
            if (!ctx.isAdmin(player)) {
                say(player, `${NS}.cmd.no_access`);
                return;
            }
            E.applySettings(defaults(), player);
            say(player, `${NS}.settings.reset.done`);
        }
        return openSettings(player);
    }

    async function openStatus(player) {
        if (!ctx.isAdmin(player)) return;
        const c = E.counts();
        const vs = E.viewers();
        const body = lines(
            tr(`${NS}.status.version`, ctx.version),
            tr(`${NS}.statuspage.counts`, String(c.cams), String(c.mons)),
            tr(`${NS}.statuspage.far`, String(c.areas), String(c.budget)),
            vs.length ? tr(`${NS}.statuspage.viewers`, String(vs.length)) : tr(`${NS}.statuspage.none`),
        );
        /** @type {{ text: any, icon?: string, go: () => any }[]} */
        const buttons = vs.map((v) => ({ text: cat(v.name, " ∙ ", v.camName), icon: BOOK_ICON.viewer, go: () => confirmClose(player, v) }));
        buttons.push(back(() => openMain(player)));
        await menu(player, tr(`${NS}.book.btn.status`), body, buttons);
    }

    async function confirmClose(player, v) {
        if (!ctx.isAdmin(player)) return;
        const r = await showPage(messageForm(tr(`${NS}.closeview.title`), tr(`${NS}.closeview.body`, v.name, v.camName),
            tr(`${NS}.closeview.no`), tr(`${NS}.closeview.yes`)), player);
        if (r && !r.canceled && r.selection === 1) {
            if (!ctx.isAdmin(player)) {
                say(player, `${NS}.cmd.no_access`);
                return;
            }
            say(player, E.closeView(player, v.id) ? `${NS}.closeview.done` : `${NS}.closeview.gone`, v.name);
        }
        return openStatus(player);
    }

    function openAllCameras(player) {
        if (!ctx.isAdmin(player)) return;
        return E.openAll(player, {
            hint: tr(`${NS}.book.all.hint`),
            onPick: (p, key) => openCard(p, key, () => openAllCameras(p)),
            back: () => openMain(player),
        });
    }

    // ── giving the book out ───────────────────────────────────────────────────────
    const pending = new Set(); // ids of players whose automatic book didn't fit (retried; not saved: the marker is)
    const selfGivenAt = new Map(); // player id → tick of their last /vcams:book for themselves
    let errorWarned = false;

    /** Does the player carry a V-Book (inventory)? */
    function hasBook(player) {
        try {
            const inv = /** @type {any} */ (player.getComponent("minecraft:inventory"))?.container;
            if (!inv) return false;
            for (let i = 0; i < inv.size; i++) if (inv.getItem(i)?.typeId === BOOK_ITEM) return true;
        } catch { /* not a player any more */ }
        return false;
    }

    /** → "given" | "full" | "error". The automatic book marks the player once it is really in the inventory. */
    function addBook(player, auto) {
        let left;
        try {
            const inv = /** @type {any} */ (player.getComponent("minecraft:inventory"))?.container;
            const item = new ItemStack(BOOK_ITEM, 1);
            item.keepOnDeath = true;
            left = !inv || !!inv.addItem(item);
        } catch (e) {
            if (!errorWarned) log(`could not give the V-Book: ${e}`);
            errorWarned = true;
            return "error";
        }
        if (left) return "full";
        if (auto) {
            try { player.setDynamicProperty(BOOK_GIVEN, true); } catch { /* left */ }
        }
        return "given";
    }

    /** The automatic book (K1): once per player; a full inventory waits for a free slot (one chat line). */
    function autoGive(player) {
        if (!test.autoBook || !player?.isValid) return;
        if (safeGet(player, BOOK_GIVEN) === true) {
            pending.delete(player.id);
            return;
        }
        if (hasBook(player)) { // got one another way (creative inventory, /give): that counts
            try { player.setDynamicProperty(BOOK_GIVEN, true); } catch { /* left */ }
            pending.delete(player.id);
            return;
        }
        const r = addBook(player, true);
        if (r === "given") {
            pending.delete(player.id);
            say(player, `${NS}.book.welcome`);
            info(`V-Book given to ${player.name} (first spawn)`);
        } else if (r === "full") {
            if (!pending.has(player.id)) say(player, `${NS}.book.full_auto`);
            pending.add(player.id);
        } else pending.delete(player.id);
    }
    const safeGet = (p, k) => {
        try { return p.getDynamicProperty(k); } catch { return undefined; }
    };

    /**
     * /vcams:book [player]: no targets = yourself (only if you have none); targets = operators only (checked by the
     * caller). `by` = the player who ran it (undefined: the console).
     */
    function giveCommand(by, targets) {
        for (const t of targets) {
            if (!t?.isValid) continue;
            const self = !!by && by.id === t.id;
            if (hasBook(t)) {
                if (self) say(t, `${NS}.book.have`);
                else if (by) say(by, `${NS}.book.have_other`, t.name);
                continue;
            }
            if (self) {
                const wait = (selfGivenAt.get(t.id) ?? -1e9) + SELF_GIVE_GAP - system.currentTick;
                if (wait > 0) {
                    say(t, `${NS}.book.wait`, durationRaw(wait));
                    continue;
                }
            }
            const r = addBook(t, false);
            if (r === "given") {
                if (self) selfGivenAt.set(t.id, system.currentTick);
                say(t, `${NS}.book.got`);
                if (by && !self) say(by, `${NS}.book.given_to`, t.name);
                if (!self) info(`V-Book given to ${t.name} by ${by?.name ?? "the console"}`);
            } else if (r === "full") {
                if (self) say(t, `${NS}.book.full_cmd`);
                else if (by) say(by, `${NS}.book.full_other`, t.name);
            }
        }
    }

    function subscribe() {
        world.afterEvents.playerSpawn.subscribe((ev) => {
            if (!ev.initialSpawn) return;
            const p = ev.player;
            system.runTimeout(() => {
                try { autoGive(p); } catch (e) { log(`V-Book: ${e}`); }
            }, FIRST_GIVE_DELAY);
        });
        world.afterEvents.playerLeave.subscribe((ev) => {
            pending.delete(ev.playerId);
            reading.delete(ev.playerId);
        });
        system.runInterval(() => {
            if (!pending.size) return;
            for (const p of world.getAllPlayers()) if (pending.has(p.id)) autoGive(p);
        }, RETRY_EVERY);
    }

    return {
        subscribe, openFromEvent, openMain, openCard, openSettings, openStatus, openAllCameras, openMine, giveCommand, autoGive, hasBook,
        // for the E2E build
        _: { test, pending, reading, selfGivenAt },
    };
}
