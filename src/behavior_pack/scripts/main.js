// V-Cams — main.js: events, persistence, engine glue. Logic lives in pure modules (no Minecraft imports).
// Script API: @minecraft/server 2.1.0 (stable). 2.x runs this module before the world exists ("early
// execution"): subscribe to events and system.run* here, read the world only after worldLoad (init()).
import { world, system, PlayerPermissionLevel, CommandPermissionLevel } from "@minecraft/server";
import { registerCommands } from "./commands.js";
import { actionForm, show } from "./forms.js";
import { tr, lines, durationRaw, durationText, NS } from "./text.js";
import { createEngine } from "./cams_engine.js";
import { createBook } from "./book.js";

export const VERSION = "0.1.1";
const LOG = "[VCams]";
let ready = false;
let loadedAt = 0;
const log = (m) => console.warn(`${LOG} ${m}`);
/** Routine events: console.log (the server console), not a warning in a player's content log. */
const info = (m) => console.log(`${LOG} ${m}`);
/** Operators are resolved lazily (isAdmin is defined below); so is the book (created right after the engine). */
const engine = createEngine({
    isAdmin: (p) => isAdmin(p), log, info,
    openBook: (p) => book.openFromEvent(p),
    openCard: (p, key) => book.openFromEvent(p, key),
});
const book = createBook({ isAdmin: (p) => isAdmin(p), log, info, version: VERSION, engine });
engine.subscribe(); // events may be subscribed in early execution; the engine ignores them until init()
book.subscribe();

function init() {
    if (ready) return;
    // Fail closed: world reads throw before the world is loaded — never start half-initialised.
    try {
        world.getDynamicPropertyIds();
    } catch {
        return;
    }
    engine.init(); // the camera/monitor registry, leftover ticking areas, players' view markers
    ready = true;
    loadedAt = system.currentTick;
    // tests/e2e/run.sh and tools/client-emu/scene.sh wait for this line
    console.log(`${LOG} v${VERSION} loaded`);
}

world.afterEvents.worldLoad.subscribe(() => init());
system.runInterval(() => {
    if (!ready) init();
}, 20);

/** Operator: the local world's host / a Realm's owner (Operator) or anyone with GameDirectors command rights. */
function isAdmin(player) {
    try {
        if (player.playerPermissionLevel === PlayerPermissionLevel.Operator) return true;
    } catch { /* not a player */ }
    try {
        return player.commandPermissionLevel >= CommandPermissionLevel.GameDirectors;
    } catch {
        return false;
    }
}

const uptime = () => Math.max(0, system.currentTick - loadedAt);
const countsText = () => {
    const c = engine.counts();
    return `cameras ${c.cams}, monitors ${c.mons}, viewers ${c.viewers}, ticking areas ${c.areas}/${c.budget}`;
};
const statusText = () => `V-Cams v${VERSION}, running ${durationText(uptime())}; ${countsText()}`;

/** The status page — an example of a form: title + body + buttons only, text from the RP lang files. */
function openStatus(player) {
    if (!isAdmin(player)) return; // rights re-checked right before showing/changing anything
    const c = engine.counts();
    const body = lines(tr(`${NS}.status.version`, VERSION), tr(`${NS}.status.uptime`, durationRaw(uptime())),
        tr(`${NS}.status.counts`, String(c.cams), String(c.mons), String(c.viewers), String(c.areas), String(c.budget)));
    show(actionForm(tr(`${NS}.status.title`), body, [{ text: tr(`${NS}.status.ok`) }]), player, (m) => console.warn(`${LOG} ${m}`));
}

function errorMessage(player, key) {
    try {
        player.sendMessage(tr(key));
    } catch { /* player left */ }
}

// Custom commands and the V-Cam block's custom component (setting 6: cameras per player) are registered before the
// world loads (read-only callbacks: writes via system.run).
system.beforeEvents.startup.subscribe((ev) => {
    ev.blockComponentRegistry.registerCustomComponent("vcams:cam_rules", engine.camRules);
    registerCommands(ev.customCommandRegistry, {
        isAdmin, statusText, openStatus, errorMessage, countsText,
        openAllCameras: (p) => engine.openAll(p),
        release: (p) => engine.release(p),
        exitSelf: (p) => engine.exitSelf(p),
        isViewing: (p) => engine.isViewing(p),
        tell: (p, key, ...args) => { try { p.sendMessage(tr(key, ...args)); } catch { /* left */ } },
        giveBook: (by, targets) => book.giveCommand(by, targets),
    });
});

// Exposed for the E2E test build only (tests/e2e). Not used by the game.
export const __internals = { isReady: () => ready, init, isAdmin, statusText, openStatus, VERSION, engine, book };
