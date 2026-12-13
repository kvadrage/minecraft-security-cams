// Recipes: exactly the ones the owner approved (docs/DESIGN.md «Рецепты», 2026-12-12; a diamond in the monitor's and
// the tablet's, decision 12) and no collision with a vanilla shaped recipe (Prank Chest v0.1's recipe was the note
// block's). Vanilla recipes come from the BDS cache
// (tests/e2e/.data-*/behavior_packs/vanilla/__brarchive/recipes.brarchive: JSON documents inside an archive).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DIR = join(ROOT, "src/behavior_pack/recipes");
const APPROVED = {
    "vcams:v_cam": { pattern: [" I ", "IGI", " R "], key: { I: "minecraft:iron_ingot", G: "minecraft:glass_pane", R: "minecraft:redstone" } },
    "vcams:v_monitor": { pattern: ["IDI", "IGI", " R "], key: { I: "minecraft:iron_ingot", D: "minecraft:diamond", G: "minecraft:glass_pane", R: "minecraft:redstone" } },
    "vcams:v_tablet": { pattern: ["CGC", "CRC", "CDC"], key: { C: "minecraft:copper_ingot", D: "minecraft:diamond", G: "minecraft:glass_pane", R: "minecraft:redstone" } },
};
const ours = () => readdirSync(DIR).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8"))["minecraft:recipe_shaped"]);

/** A shaped recipe as a trimmed grid of item ids (null = empty), so equal shapes compare equal wherever they sit. */
function grid(pattern, key) {
    let rows = pattern.map((r) => [...r].map((c) => (c === " " ? null : key[c])));
    const w = Math.max(...rows.map((r) => r.length));
    rows = rows.map((r) => [...r, ...Array(w - r.length).fill(null)]);
    const empty = (a) => a.every((c) => c === null);
    while (rows.length && empty(rows[0])) rows.shift();
    while (rows.length && empty(rows.at(-1))) rows.pop();
    let cols = rows[0].map((_, i) => rows.map((r) => r[i]));
    while (cols.length && empty(cols[0])) cols.shift();
    while (cols.length && empty(cols.at(-1))) cols.pop();
    rows = cols[0].map((_, i) => cols.map((c) => c[i]));
    return JSON.stringify(rows);
}
const mirror = (g) => JSON.stringify(JSON.parse(g).map((r) => [...r].reverse()));
const itemOf = (v) => (typeof v === "string" ? v : v?.item ?? (v?.tag ? `#${v.tag}` : JSON.stringify(v)));

test("the recipes are exactly the approved three (pattern, ingredients, result, crafting table)", () => {
    const got = ours();
    assert.deepEqual(got.map((r) => r.result.item).sort(), Object.keys(APPROVED).sort());
    for (const r of got) {
        const want = APPROVED[r.result.item];
        assert.equal(grid(r.pattern, Object.fromEntries(Object.entries(r.key).map(([k, v]) => [k, itemOf(v)]))),
            grid(want.pattern, want.key), `${r.result.item}: not the approved pattern`);
        assert.deepEqual(r.tags, ["crafting_table"]);
        assert.equal(r.result.count, 1);
        assert.ok(r.description.identifier.startsWith("vcams:"));
        assert.ok(Array.isArray(r.unlock) && r.unlock.length > 0, `${r.result.item}: an unlock list puts it in the recipe book`);
    }
});

test("no recipe collides with a vanilla shaped recipe or with another of ours (mirrors included)", (t) => {
    const e2e = join(ROOT, "tests/e2e");
    const dirs = existsSync(e2e) ? readdirSync(e2e).filter((d) => d.startsWith(".data-")).sort().reverse() : [];
    const archive = dirs.map((d) => join(e2e, d, "behavior_packs/vanilla/__brarchive/recipes.brarchive")).find(existsSync);
    const mine = ours().map((r) => ({ id: r.result.item, g: grid(r.pattern, Object.fromEntries(Object.entries(r.key).map(([k, v]) => [k, itemOf(v)]))) }));
    for (let i = 0; i < mine.length; i++) for (let j = i + 1; j < mine.length; j++) {
        assert.ok(mine[i].g !== mine[j].g && mine[i].g !== mirror(mine[j].g), `${mine[i].id} vs ${mine[j].id}`);
    }
    if (!archive) {
        t.diagnostic("no BDS cache with vanilla recipes (run tests/e2e/run.sh once) — vanilla collisions not checked");
        return;
    }
    const text = readFileSync(archive).toString("latin1");
    /** End index of the JSON value that starts at `start` (string-aware brace matching). */
    const endOf = (start) => {
        let depth = 0, inStr = false;
        for (let i = start; i < text.length; i++) {
            const c = text[i];
            if (inStr) {
                if (c === "\\") i++;
                else if (c === '"') inStr = false;
            } else if (c === '"') inStr = true;
            else if (c === "{") depth++;
            else if (c === "}" && --depth === 0) return i;
        }
        return -1;
    };
    const vanilla = new Map();
    let docs = 0, shaped = 0;
    for (const m of text.matchAll(/\{\s*"format_version"/g)) {
        const end = endOf(m.index);
        if (end < 0) continue;
        let doc;
        try { doc = JSON.parse(Buffer.from(text.slice(m.index, end + 1), "latin1").toString("utf8")); } catch { continue; }
        docs++;
        const s = doc["minecraft:recipe_shaped"];
        if (!s?.pattern) continue;
        shaped++;
        const key = Object.fromEntries(Object.entries(s.key ?? {}).map(([k, v]) => [k, itemOf(v)]));
        vanilla.set(grid(s.pattern, key), s.description?.identifier);
    }
    assert.ok(docs > 600 && shaped > 300, `parsed only ${docs} vanilla recipe documents, ${shaped} shaped`);
    t.diagnostic(`vanilla: ${docs} recipe documents, ${shaped} shaped, ${vanilla.size} distinct grids`);
    for (const { id, g } of mine) {
        assert.ok(!vanilla.has(g) && !vanilla.has(mirror(g)), `${id} collides with vanilla ${vanilla.get(g) ?? vanilla.get(mirror(g))}`);
    }
});
