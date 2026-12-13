// Slash commands /vcams:… — they all work WITHOUT cheats (cheatsRequired: false), so using them never turns
// achievements off. Operators only, except /vcams:exit and /vcams:book (owner decision 15, K4):
//
//   /vcams:status        players: the status page (a form); the server console: an English line
//   /vcams:cameras       players: every camera (the operator's list form); the console: the counts. It replaced
//                        /vcams:list: the alias "list" is the vanilla /list (a content-log warning at every load)
//   /vcams:release <p>   end that player's view through a camera and give the controls back (support)
//   /vcams:exit          ANYONE: leave the camera view (the way out that needs no button; acts on the caller only)
//   /vcams:book [p]      ANYONE: a V-Book for yourself if you have none; for other players: operators only
//
// Verified on Prank Chest (skill bedrock-addon-pipeline, references/pipeline.md §6):
//  * registered in system.beforeEvents.startup; enum names need the namespace; parameters can't be
//    redefined on /reload (restart the server after changing them);
//  * the callbacks run in restricted (read-only) mode: writes, form.show and addItem go through system.run;
//  * a command a SCRIPT runs as a player (player.runCommand) is held neither to that player's permission
//    level nor to the cheats setting → every command checks isAdmin itself for a player source;
//  * a String parameter can't take "30" (lexed as a number) or "1:30" (split at ":"): use Float + an enum;
//  * CustomCommandResult.message is plain English for the console; players get translated chat/forms.

import { system, CommandPermissionLevel, CustomCommandStatus, CustomCommandSource, CustomCommandParamType } from "@minecraft/server";

/**
 * @typedef {{
 *   isAdmin: (player: any) => boolean,
 *   statusText: () => string,
 *   openStatus: (player: any) => void,
 *   errorMessage: (player: any, key: string) => void,
 *   openAllCameras: (player: any) => void,
 *   countsText: () => string,
 *   release: (player: any) => boolean,
 *   exitSelf: (player: any) => boolean,
 *   isViewing: (player: any) => boolean,
 *   tell: (player: any, key: string, ...args: string[]) => void,
 *   giveBook: (by: any, targets: any[]) => void,
 * }} CommandHandlers
 */

const NS = "vcams";

/** The command definitions as registered (the E2E tests check their permission and cheats flags). */
export const REGISTERED = [];

const ok = (message) => ({ status: CustomCommandStatus.Success, message });
const fail = (message) => ({ status: CustomCommandStatus.Failure, message });

/** The player who ran the command, if a player did (for an NPC button: the player who clicked it). */
function playerOf(origin) {
    const e = origin.sourceType === CustomCommandSource.NPCDialogue ? origin.initiator : (origin.sourceEntity ?? origin.initiator);
    try {
        return e && e.typeId === "minecraft:player" ? e : undefined;
    } catch {
        return undefined;
    }
}

/**
 * @param {any} registry StartupEvent.customCommandRegistry
 * @param {CommandHandlers} h
 */
export function registerCommands(registry, h) {
    const base = { permissionLevel: CommandPermissionLevel.GameDirectors, cheatsRequired: false };
    // Our own check on top of permissionLevel (script-run commands bypass it). Consoles, command blocks
    // and NPC buttons set up by operators pass.
    const register = (def, cb) => (REGISTERED.push(def), registry.registerCommand(def, (origin, ...args) => {
        const p = origin.sourceType === CustomCommandSource.NPCDialogue ? undefined : playerOf(origin);
        if (p && !h.isAdmin(p)) {
            system.run(() => h.errorMessage(p, `${NS}.cmd.no_access`));
            return fail(undefined);
        }
        return cb(origin, ...args);
    }));

    register(
        { ...base, name: `${NS}:status`, description: "V-Cams: version and status" },
        (origin) => {
            const p = playerOf(origin);
            if (p) {
                system.run(() => h.openStatus(p));
                return ok(undefined);
            }
            return ok(h.statusText());
        },
    );

    register(
        { ...base, name: `${NS}:cameras`, description: "V-Cams: every camera in the world" },
        (origin) => {
            const p = playerOf(origin);
            if (p) {
                system.run(() => h.openAllCameras(p));
                return ok(undefined);
            }
            return ok(h.countsText());
        },
    );

    register(
        {
            ...base, name: `${NS}:release`, description: "V-Cams: end a player's camera view and give the controls back",
            mandatoryParameters: [{ name: "player", type: CustomCommandParamType.PlayerSelector }],
        },
        (origin, targets) => {
            const list = Array.isArray(targets) ? targets : [];
            const by = playerOf(origin);
            const watching = list.filter((t) => h.isViewing(t)).length; // read-only here: the work runs in system.run
            system.run(() => {
                for (const t of list) {
                    const was = h.release(t);
                    if (by) h.tell(by, was ? `${NS}.cmd.released` : `${NS}.cmd.not_viewing`, t.name);
                }
            });
            return ok(by ? undefined : `${watching} of ${list.length} player(s) were watching a camera; their views end now`);
        },
    );

    // /vcams:exit — any player, cheats off, outside the operator wrapper: it only ever acts on the caller.
    const exitDef = { name: `${NS}:exit`, description: "V-Cams: leave the camera view", permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false };
    REGISTERED.push(exitDef);
    registry.registerCommand(exitDef, (origin) => {
        const p = playerOf(origin);
        if (!p) return fail("only a player can leave a camera view");
        system.run(() => {
            if (!h.exitSelf(p)) h.tell(p, `${NS}.cmd.not_viewing_self`);
        });
        return ok(undefined);
    });

    // /vcams:book [player] — any player, cheats off: a V-Book for yourself; for other players only operators (and the
    // console, command blocks). Outside the operator wrapper: the rights check depends on the target.
    const bookDef = {
        name: `${NS}:book`, description: "V-Cams: get the V-Book (operators: give it to players)",
        permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false,
        optionalParameters: [{ name: "player", type: CustomCommandParamType.PlayerSelector }],
    };
    REGISTERED.push(bookDef);
    registry.registerCommand(bookDef, (origin, targets) => {
        const p = origin.sourceType === CustomCommandSource.NPCDialogue ? undefined : playerOf(origin);
        const list = Array.isArray(targets) ? targets : undefined;
        if (!list) {
            if (!p) return fail("give a player: /vcams:book <player>");
            system.run(() => h.giveBook(p, [p]));
            return ok(undefined);
        }
        const others = list.some((t) => !p || t.id !== p.id);
        if (p && others && !h.isAdmin(p)) {
            system.run(() => h.errorMessage(p, `${NS}.book.no_rights_other`));
            return fail(undefined);
        }
        system.run(() => h.giveBook(p, list));
        return ok(p ? undefined : `V-Book for ${list.length} player(s): given unless they have one or their inventory is full`);
    });
}
