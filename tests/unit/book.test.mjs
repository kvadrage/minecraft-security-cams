// The V-Book's content (book_content.js) — run: npm test
// The pages describe the rules in force: each settings value picks its own lines, and every line's key exists in every
// language with as many %s as the line has arguments. The recipe page shows exactly the recipes in recipes/*.json.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { howPages, HOW_TITLES, troubleLines, RECIPES, recipeGrid, recipeCounts, INGREDIENT, cardLines, DIM_KEY, BOOK_ICON } from "../../src/behavior_pack/scripts/book_content.js";
import { OPTIONS, defaults } from "../../src/behavior_pack/scripts/settings.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BP = join(ROOT, "src/behavior_pack");
const RP = join(ROOT, "src/resource_pack");
const LANGS = JSON.parse(readFileSync(join(RP, "texts/languages.json"), "utf8"));
const lang = (code) => new Map(readFileSync(join(RP, `texts/${code}.lang`), "utf8").split("\n")
    .filter((l) => l && !l.startsWith("##")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const L = Object.fromEntries(LANGS.map((c) => [c, lang(c)]));
const placeholders = (v) => (v.match(/%s/g) ?? []).length;
const keysOf = (pages) => pages.flat().map((l) => l.key);

/** Every combination of the settings that change a page (farLimit, farCams, damageExit, monitor, perPlayer). */
function* allSettings() {
    const ids = OPTIONS.map((o) => o.id);
    const walk = function* (i, acc) {
        if (i === ids.length) { yield { ...acc }; return; }
        for (const c of OPTIONS[i].choices) yield* walk(i + 1, { ...acc, [ids[i]]: c });
    };
    yield* walk(0, {});
}

test("«How it works» with the defaults: the v0.1 rules (no camera limit, monitor for everyone, damage exit, 10 min, 4 places)", () => {
    const p = howPages(defaults(), false);
    assert.equal(p.length, HOW_TITLES.length);
    const k = keysOf(p);
    assert.ok(!k.some((x) => x.startsWith("vcams.how.cam.limit")), "no camera limit by default");
    assert.ok(k.includes("vcams.how.monitor.all") && !k.includes("vcams.how.monitor.owner"));
    assert.ok(k.includes("vcams.how.view.damage_on") && !k.includes("vcams.how.view.damage_off"));
    assert.ok(!k.includes("vcams.how.tablet.op"), "a Member doesn't read about «All cameras»");
    assert.deepEqual(p[3].find((l) => l.key === "vcams.how.far.limit")?.args, [{ ticks: 12000 }]);
    assert.deepEqual(p[3].find((l) => l.key === "vcams.how.far.slots")?.args, ["4"]);
});

test("«How it works» follows each setting (and the reader's rights)", () => {
    const s = (o) => ({ ...defaults(), ...o });
    const k = (o, admin = false) => keysOf(howPages(s(o), admin));
    assert.deepEqual(howPages(s({ farLimit: "5m" }), false)[3][1], { key: "vcams.how.far.limit", args: [{ ticks: 6000 }] });
    assert.ok(k({ farLimit: "off" }).includes("vcams.how.far.nolimit"));
    assert.deepEqual(howPages(s({ farSlots: "1" }), false)[3][2].args, ["1"]);
    assert.deepEqual(k({ farCams: "off" }).filter((x) => x.startsWith("vcams.how.far")), ["vcams.how.far.off", "vcams.how.far.dim"]);
    assert.ok(k({ damageExit: "off" }).includes("vcams.how.view.damage_off"));
    assert.ok(k({ monitor: "owner" }).includes("vcams.how.monitor.owner"));
    assert.deepEqual(howPages(s({ perPlayer: "5" }), false)[0][2], { key: "vcams.how.cam.limit", args: ["5"] });
    assert.deepEqual(howPages(s({ perPlayer: "10" }), true)[0][2], { key: "vcams.how.cam.limit_op", args: ["10"] });
    assert.ok(k({}, true).includes("vcams.how.tablet.op"), "an operator reads about «All cameras»");
    assert.deepEqual(troubleLines(s({ farSlots: "2" }))[2], { key: "vcams.trouble.full", args: ["2"] });
    assert.equal(troubleLines(s({ farCams: "off" }))[2].key, "vcams.trouble.far_off");
});

test("every line of every settings combination exists in every language with as many %s as it has arguments", () => {
    let n = 0;
    for (const set of allSettings()) {
        for (const admin of [false, true]) {
            const ls = [...howPages(set, admin).flat(), ...troubleLines(set)];
            for (const l of ls) {
                for (const c of LANGS) {
                    const v = L[c].get(l.key);
                    assert.ok(v !== undefined, `${c}: missing ${l.key}`);
                    assert.equal(placeholders(v), (l.args ?? []).length, `${c}: ${l.key} has ${placeholders(v)} %s for ${(l.args ?? []).length} argument(s)`);
                    for (const a of l.args ?? []) if (a && typeof a === "object" && "key" in a) assert.ok(L[c].has(a.key), `${c}: missing ${a.key}`);
                }
                n++;
            }
        }
    }
    assert.ok(n > 1000);
    for (const t of HOW_TITLES) for (const c of LANGS) assert.ok(L[c].has(t), `${c}: missing ${t}`);
});

test("settings: every option has a name, a description and a caption per choice in every language", () => {
    for (const o of OPTIONS) {
        for (const c of LANGS) {
            for (const k of [`vcams.opt.${o.id}`, `vcams.opt.${o.id}.desc`, ...o.choices.map((ch) => `vcams.opt.${o.id}.${ch}`)]) {
                assert.ok(L[c].has(k), `${c}: missing ${k}`);
                assert.equal(placeholders(L[c].get(k)), 0, `${c}: ${k} takes no arguments`);
            }
        }
    }
});

test("the recipe page shows exactly the recipes in recipes/*.json (result ↔ the item's lang name)", () => {
    const nameOf = new Map();
    for (const dir of ["items", "blocks"]) {
        for (const f of readdirSync(join(BP, dir)).filter((n) => n.endsWith(".json"))) {
            const j = JSON.parse(readFileSync(join(BP, dir, f), "utf8"));
            const root = j["minecraft:item"] ?? j["minecraft:block"];
            const dn = root.components?.["minecraft:display_name"];
            if (dn) nameOf.set(root.description.identifier, typeof dn === "string" ? dn : dn.value);
        }
    }
    const files = readdirSync(join(BP, "recipes")).filter((n) => n.endsWith(".json"))
        .map((f) => JSON.parse(readFileSync(join(BP, "recipes", f), "utf8"))["minecraft:recipe_shaped"]);
    assert.equal(RECIPES.length, files.length);
    for (const f of files) {
        const r = RECIPES.find((x) => x.item === nameOf.get(f.result.item));
        assert.ok(r, `no book recipe for ${f.result.item}`);
        const key = Object.fromEntries(Object.entries(f.key).map(([k, v]) => [k, typeof v === "string" ? v : v.item]));
        assert.deepEqual(recipeGrid(r), recipeGrid({ pattern: f.pattern, key }), `${r.item}: grid`);
        assert.deepEqual(r.unlock, (f.unlock ?? []).map((u) => (typeof u === "string" ? u : u.item)), `${r.item}: the unlock list the page names`);
        for (const id of r.unlock) assert.ok(INGREDIENT[id], `${r.item}: unlock item ${id} has a name on the page`);
    }
});

test("recipe counts and letters: what each recipe takes; letters differ inside a recipe in every language", () => {
    assert.deepEqual(recipeCounts(RECIPES[0]), [
        { id: "minecraft:iron_ingot", n: 3 }, { id: "minecraft:glass_pane", n: 1 }, { id: "minecraft:redstone", n: 1 },
    ]);
    assert.deepEqual(recipeCounts(RECIPES[2]).map((x) => x.n), [6, 1, 1, 1]);
    for (const r of RECIPES) {
        for (const c of LANGS) {
            const letters = recipeCounts(r).map(({ id }) => L[c].get(INGREDIENT[id].letter));
            assert.ok(letters.every((x) => x && [...x].length === 1), `${c}: one letter per ingredient`);
            assert.equal(new Set(letters).size, letters.length, `${c}: ${r.item} letters ${letters.join(",")} repeat`);
            assert.ok(L[c].has(r.item), `${c}: missing the item name ${r.item}`);
        }
    }
});

test("the camera card: owner only for someone else's camera, the game's dimension names, safe mount/direction", () => {
    const base = { own: true, owner: "Alex", n: 3, x: 1, y: -60, z: 2, dim: "minecraft:overworld", mount: "floor", dir: "east" };
    assert.deepEqual(cardLines(base), [
        { key: "vcams.card.number", args: ["3"] },
        { key: "vcams.card.pos", args: ["1", "-60", "2", { key: "dimension.dimensionName0" }] },
        { key: "vcams.card.mount.floor", args: [{ key: "vcams.dir.east" }] },
    ]);
    const other = cardLines({ ...base, own: false, dim: "minecraft:nether", mount: "?", dir: undefined });
    assert.deepEqual(other[0], { key: "vcams.card.owner", args: ["Alex"] });
    assert.deepEqual(other[2].args[3], { key: "dimension.dimensionName1" });
    assert.deepEqual(other[3], { key: "vcams.card.mount.wall", args: [{ key: "vcams.dir.north" }] });
    assert.equal(cardLines({ ...base, dim: "custom:dim" })[1].args[3], "custom:dim");
    for (const c of LANGS) {
        for (const k of ["vcams.card.owner", "vcams.card.number", "vcams.card.pos", "vcams.card.mount.wall", "vcams.card.mount.floor", "vcams.card.mount.ceiling",
            "vcams.dir.north", "vcams.dir.south", "vcams.dir.east", "vcams.dir.west"]) assert.ok(L[c].has(k), `${c}: missing ${k}`);
    }
    assert.deepEqual(Object.keys(DIM_KEY).sort(), ["minecraft:nether", "minecraft:overworld", "minecraft:the_end"]);
});

test("book icons: our own paths exist in the resource pack; vanilla ones are the verified P-Book/settings icons", () => {
    // checked in Mojang/bedrock-samples (Prank Chest's P-Book uses the same ones, retail 1.26.70.3)
    const VERIFIED = new Set(["textures/items/book_writable", "textures/items/diamond", "textures/items/paper", "textures/ui/settings_glyph_color_2x",
        "textures/items/clock_item", "textures/ui/arrow_left", "textures/ui/arrow_right", "textures/ui/check", "textures/ui/refresh_light",
        "textures/items/book_written"]);
    for (const [name, p] of Object.entries(BOOK_ICON)) {
        if (p.startsWith("textures/items/vcams/")) assert.ok(existsSync(join(RP, `${p}.png`)), `${name}: ${p}.png is missing`);
        else assert.ok(VERIFIED.has(p), `${name}: ${p} is not a verified vanilla path`);
    }
});

test("pinned: the ingredient names the recipe legend uses, the navigation icons, the settings icons", () => {
    assert.deepEqual(Object.fromEntries(Object.entries(INGREDIENT).map(([id, v]) => [id, v.name])), {
        "minecraft:iron_ingot": "item.iron_ingot.name", "minecraft:glass_pane": "tile.glass_pane.name", "minecraft:redstone": "item.redstone.name",
        "minecraft:diamond": "item.diamond.name", "minecraft:copper_ingot": "item.copper_ingot.name",
    });
    assert.equal(BOOK_ICON.back, "textures/ui/arrow_left");
    assert.equal(BOOK_ICON.next, "textures/ui/arrow_right");
    assert.equal(BOOK_ICON.check, "textures/ui/check");
    // checked in Mojang/bedrock-samples (2026-12-12)
    assert.deepEqual(Object.fromEntries(OPTIONS.map((o) => [o.id, o.icon])), {
        farLimit: "textures/items/clock_item", farSlots: "textures/items/map_filled", farCams: "textures/items/ender_eye",
        damageExit: "textures/items/iron_sword", monitor: "textures/items/redstone_dust", perPlayer: "textures/items/iron_ingot",
    });
});

test("pinned: the default «How it works» pages line by line", () => {
    assert.deepEqual(howPages(defaults(), false).map((p) => p.map((l) => l.key)), [
        ["vcams.how.cam.place", "vcams.how.cam.name", "vcams.how.cam.blocked"],
        ["vcams.how.tablet", "vcams.how.monitor.all", "vcams.how.monitor.screen"],
        ["vcams.how.view.controls", "vcams.how.view.damage_on", "vcams.how.view.exit_cmd"],
        ["vcams.how.far.on", "vcams.how.far.limit", "vcams.how.far.slots", "vcams.how.far.dim"],
    ]);
    assert.deepEqual(troubleLines(defaults()).map((l) => l.key), ["vcams.trouble.stuck", "vcams.trouble.signal", "vcams.trouble.full",
        "vcams.trouble.blocked", "vcams.trouble.unregistered", "vcams.trouble.cheats"]);
});

test("the card: a ceiling camera, a west-facing one, the End", () => {
    const base = { own: true, owner: "A", n: 1, x: 0, y: 0, z: 0, dim: "minecraft:the_end", mount: "ceiling", dir: "west" };
    const ls = cardLines(base);
    assert.deepEqual(ls[1].args[3], { key: "dimension.dimensionName2" });
    assert.deepEqual(ls[2], { key: "vcams.card.mount.ceiling", args: [{ key: "vcams.dir.west" }] });
});
