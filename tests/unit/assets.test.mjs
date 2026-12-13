// Resource-pack integrity for add-ons with their own textures/models (custom blocks, items) — run: npm test
// A missing texture key shows as the black/purple checkerboard only in the game; these checks catch it here.
// Lesson from Prank Chest v0.2: an RP file at a vanilla texture path repaints that block EVERYWHERE (it
// overrode the chest textures for every chest) → the add-on's own textures live under a folder named after
// the namespace. Vanilla keys are checked against the vanilla RP that BDS ships (tests/e2e/.data-*/…) when
// an E2E run has downloaded it; without it, unknown keys are only reported.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BP = join(ROOT, "src/behavior_pack"), RP = join(ROOT, "src/resource_pack");
const NS = "vcams";

/** Bedrock JSON allows // comments in some files: strip them before parsing. */
const readJson = (p) => JSON.parse(readFileSync(p, "utf8").replace(/^\s*\/\/.*$/gm, ""));
function files(dir, re) {
    const out = [];
    const walk = (d) => {
        if (!existsSync(d)) return;
        for (const f of readdirSync(d, { withFileTypes: true })) {
            const p = join(d, f.name);
            if (f.isDirectory()) walk(p);
            else if (re.test(f.name)) out.push(p);
        }
    };
    walk(dir);
    return out;
}
/** texture_data of an atlas (item_texture.json / terrain_texture.json) → Map key → [paths]. */
function atlas(path) {
    const m = new Map();
    if (!existsSync(path)) return m;
    for (const [k, v] of Object.entries(readJson(path).texture_data ?? {})) {
        const list = Array.isArray(v.textures) ? v.textures : [v.textures];
        m.set(k, list.map((t) => (typeof t === "string" ? t : t?.path)).filter(Boolean));
    }
    return m;
}
function vanillaAtlas(name) {
    const e2e = join(ROOT, "tests/e2e");
    const dirs = existsSync(e2e) ? readdirSync(e2e).filter((d) => d.startsWith(".data-")) : [];
    for (const d of dirs) {
        const p = join(e2e, d, "resource_packs/vanilla/textures", name);
        if (existsSync(p)) return atlas(p);
    }
    return undefined;
}
const textureFile = (p) => [".png", ".tga"].some((ext) => existsSync(join(RP, p + ext)));
const ITEM_ATLAS = atlas(join(RP, "textures/item_texture.json")), TERRAIN_ATLAS = atlas(join(RP, "textures/terrain_texture.json"));

test("every texture path in the RP atlases exists as a .png/.tga", () => {
    for (const [name, a] of [["item_texture.json", ITEM_ATLAS], ["terrain_texture.json", TERRAIN_ATLAS]]) {
        for (const [k, paths] of a) for (const p of paths) assert.ok(textureFile(p), `${name} ${k}: ${p}(.png|.tga) missing`);
    }
});

test("the add-on's own textures live under a namespaced folder (never at a vanilla texture path)", () => {
    for (const f of files(join(RP, "textures"), /\.(png|tga)$/)) {
        const rel = relative(RP, f);
        assert.ok(rel.split("/").includes(NS), `${rel}: put it under textures/…/${NS}/ — a file at a vanilla path repaints that vanilla texture everywhere`);
    }
});

test("item icons and block textures resolve to an atlas key (RP or vanilla)", (t) => {
    const unknown = [];
    const vItems = vanillaAtlas("item_texture.json"), vTerrain = vanillaAtlas("terrain_texture.json");
    for (const f of files(join(BP, "items"), /\.json$/)) {
        const icon = readJson(f)["minecraft:item"]?.components?.["minecraft:icon"];
        const key = typeof icon === "string" ? icon : icon?.textures?.default ?? icon?.texture;
        if (key === undefined || ITEM_ATLAS.has(key)) continue;
        assert.ok(!key.startsWith(`${NS}_`), `${relative(BP, f)}: our icon "${key}" is missing from the RP item atlas`);
        if (vItems) assert.ok(vItems.has(key), `${relative(BP, f)}: icon "${key}" is neither in the RP nor the vanilla item_texture.json`);
        else unknown.push(`${relative(BP, f)}: ${key}`);
    }
    for (const f of files(join(BP, "blocks"), /\.json$/)) {
        const block = readJson(f)["minecraft:block"];
        // the block's own components and every permutation's (the monitor's lit screen is set in a permutation)
        for (const comps of [block?.components, ...(block?.permutations ?? []).map((p) => p.components)]) {
            const mi = comps?.["minecraft:material_instances"] ?? {};
            for (const [face, inst] of Object.entries(mi)) {
                const key = inst?.texture;
                if (key === undefined || TERRAIN_ATLAS.has(key)) continue;
                assert.ok(!key.startsWith(`${NS}_`), `${relative(BP, f)} ${face}: our texture "${key}" is missing from the RP terrain atlas`);
                if (vTerrain) assert.ok(vTerrain.has(key), `${relative(BP, f)} ${face}: texture "${key}" is neither in the RP nor the vanilla terrain_texture.json`);
                else unknown.push(`${relative(BP, f)} ${face}: ${key}`);
            }
        }
    }
    if (unknown.length) t.diagnostic(`not in the RP; vanilla atlas not downloaded yet (run tests/e2e/run.sh once): ${unknown.join(", ")}`);
});

test("block geometry identifiers exist in the RP models (or are vanilla full blocks)", () => {
    const ids = new Set(["minecraft:geometry.full_block"]);
    for (const f of files(join(RP, "models"), /\.json$/)) {
        for (const g of readJson(f)["minecraft:geometry"] ?? []) if (g?.description?.identifier) ids.add(g.description.identifier);
    }
    let n = 0;
    for (const f of files(join(BP, "blocks"), /\.json$/)) {
        const block = readJson(f)["minecraft:block"];
        // the block's own components and every permutation's (the camera picks its model per mount there)
        for (const comps of [block?.components, ...(block?.permutations ?? []).map((p) => p.components)]) {
            const geo = comps?.["minecraft:geometry"];
            const id = typeof geo === "string" ? geo : geo?.identifier;
            if (id === undefined) continue;
            n++;
            assert.ok(ids.has(id), `${relative(BP, f)}: geometry "${id}" not found in src/resource_pack/models`);
        }
    }
    assert.ok(n >= 4, `only ${n} geometry references found (the camera's three mounts and the monitor at least)`);
});

test("pack icons: present in both packs and the same picture", () => {
    const icons = ["behavior_pack", "resource_pack"].map((p) => join(ROOT, "src", p, "pack_icon.png"));
    const present = icons.filter(existsSync);
    if (!present.length) return; // the build refuses until there is one (tools/build-mcaddon.sh)
    assert.equal(present.length, 2, "pack_icon.png in both packs");
    assert.ok(readFileSync(icons[0]).equals(readFileSync(icons[1])), "the same pack_icon.png in BP and RP");
    assert.ok(statSync(icons[0]).size > 0);
});

/** A permutation condition like q.block_state('a') == 'b' && q.block_state('c') == 'd' (or a bare bool state). */
function matches(cond, states) {
    return cond.split("&&").every((part) => {
        const m = part.trim().match(/^q\.block_state\('([^']+)'\)(?:\s*==\s*'([^']*)')?$/);
        assert.ok(m, `unsupported condition: ${part}`);
        return m[2] === undefined ? states[m[1]] === true : states[m[1]] === m[2];
    });
}

test("the camera's permutation table: each of the 24 placements matches exactly one model, rotated to the view's yaw", () => {
    const block = readJson(join(BP, "blocks/v_cam.json"))["minecraft:block"];
    const ROT = { north: 0, west: 90, south: 180, east: 270 }; // checked visually (stage 0b); = 180 − the view's yaw
    const YAW = { north: 180, south: 0, east: -90, west: 90 };
    for (const face of ["north", "south", "east", "west", "up", "down"]) {
        for (const card of ["north", "south", "east", "west"]) {
            const st = { "minecraft:block_face": face, "minecraft:cardinal_direction": card };
            const hit = block.permutations.filter((p) => matches(p.condition, st));
            assert.equal(hit.length, 1, `${face}/${card}: ${hit.length} permutations`);
            const mount = face === "up" ? "floor" : face === "down" ? "ceiling" : "wall";
            const dir = mount === "wall" ? face : card;
            assert.equal(hit[0].components["minecraft:geometry"], `geometry.vcams.v_cam_${mount}`, `${face}/${card}`);
            const rot = hit[0].components["minecraft:transformation"].rotation;
            assert.deepEqual(rot, [0, ROT[dir], 0], `${face}/${card}`);
            assert.equal((((180 - YAW[dir]) % 360) + 360) % 360, ROT[dir], `${dir}: the model faces where the view looks`);
        }
    }
});

test("the monitor's permutations: one rotation per direction, the lit screen by its own state", () => {
    const block = readJson(join(BP, "blocks/v_monitor.json"))["minecraft:block"];
    const ROT = { north: 0, west: 90, south: 180, east: 270 };
    for (const dir of Object.keys(ROT)) {
        for (const screen of [false, true]) {
            const st = { "minecraft:cardinal_direction": dir, "vcams:screen": screen };
            const rots = block.permutations.filter((p) => matches(p.condition, st) && p.components["minecraft:transformation"]);
            assert.equal(rots.length, 1, `${dir}: one rotation`);
            assert.deepEqual(rots[0].components["minecraft:transformation"].rotation, [0, ROT[dir], 0]);
            const lit = block.permutations.filter((p) => matches(p.condition, st) && p.components["minecraft:material_instances"]);
            assert.equal(lit.length, screen ? 1 : 0, `${dir}/${screen}: the lit texture only when the screen is on`);
        }
    }
});
