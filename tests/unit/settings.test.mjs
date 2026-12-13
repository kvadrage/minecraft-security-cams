// Operators' settings (src/behavior_pack/scripts/settings.js) — run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    OPTIONS, SETTINGS_VERSION, defaults, parseStored, serializeSettings, changedOptions, optionById, isChoice,
    farLimitTicks, farSlots, farCamsOn, damageExitOn, monitorOwnerOnly, perPlayerLimit, settingsText,
} from "../../src/behavior_pack/scripts/settings.js";
import { FAR_LIMIT } from "../../src/behavior_pack/scripts/view.js";

test("the six approved options, each default one of its choices (decision 13)", () => {
    assert.deepEqual(OPTIONS.map((o) => o.id), ["farLimit", "farSlots", "farCams", "damageExit", "monitor", "perPlayer"]);
    assert.deepEqual(optionById("farLimit").choices, ["5m", "10m", "20m", "30m", "off"]);
    assert.deepEqual(optionById("farSlots").choices, ["1", "2", "4"]);
    assert.deepEqual(optionById("farCams").choices, ["on", "off"]);
    assert.deepEqual(optionById("damageExit").choices, ["on", "off"]);
    assert.deepEqual(optionById("monitor").choices, ["all", "owner"]);
    assert.deepEqual(optionById("perPlayer").choices, ["off", "5", "10", "20"]);
    for (const o of OPTIONS) {
        assert.ok(o.choices.includes(o.def), `${o.id}: default ${o.def} is a choice`);
        assert.equal(new Set(o.choices).size, o.choices.length, `${o.id}: choices unique`);
        assert.match(o.icon, /^textures\//);
    }
});

test("the defaults are the v0.1 behaviour", () => {
    const d = defaults();
    assert.equal(farLimitTicks(d), FAR_LIMIT, "10 min = view.js FAR_LIMIT");
    assert.equal(farSlots(d), 4);
    assert.equal(farCamsOn(d), true);
    assert.equal(damageExitOn(d), true);
    assert.equal(monitorOwnerOnly(d), false);
    assert.equal(perPlayerLimit(d), null);
    assert.equal(serializeSettings(d), JSON.stringify({ v: SETTINGS_VERSION }), "defaults store nothing but the version");
});

test("accessors: every choice maps to a value; «no limit» is null, never a number", () => {
    const with_ = (id, v) => ({ ...defaults(), [id]: v });
    assert.deepEqual(optionById("farLimit").choices.map((c) => farLimitTicks(with_("farLimit", c))), [6000, 12000, 24000, 36000, null]);
    assert.deepEqual(optionById("farSlots").choices.map((c) => farSlots(with_("farSlots", c))), [1, 2, 4]);
    assert.equal(farCamsOn(with_("farCams", "off")), false);
    assert.equal(damageExitOn(with_("damageExit", "off")), false);
    assert.equal(monitorOwnerOnly(with_("monitor", "owner")), true);
    assert.deepEqual(optionById("perPlayer").choices.map((c) => perPlayerLimit(with_("perPlayer", c))), [null, 5, 10, 20]);
});

test("every choice of every option survives serialize → parse", () => {
    for (const o of OPTIONS) for (const c of o.choices) {
        const values = { ...defaults(), [o.id]: c };
        const back = parseStored(serializeSettings(values));
        assert.ok(back.ok);
        assert.deepEqual(back.values, values, `${o.id}=${c}`);
        assert.deepEqual(back.bad, []);
    }
});

test("stored JSON: missing, unreadable, unknown keys, bad values", () => {
    for (const raw of [undefined, null, ""]) assert.deepEqual(parseStored(raw), { values: defaults(), extra: {}, bad: [], ok: true });
    const broken = parseStored("{not json");
    assert.equal(broken.ok, false);
    assert.deepEqual(broken.values, defaults());
    assert.equal(parseStored(42).ok, false, "only a string is read");
    const p = parseStored(JSON.stringify({ v: 1, farLimit: "5m", future: { x: 1 }, farSlots: 3, monitor: null, perPlayer: "20" }));
    assert.equal(p.values.farLimit, "5m");
    assert.equal(p.values.farSlots, "4", "3 is not a choice → default");
    assert.equal(p.values.monitor, "all", "null → default");
    assert.equal(p.values.perPlayer, "20");
    assert.deepEqual(p.extra, { future: { x: 1 } }, "unknown keys kept");
    assert.deepEqual(p.bad.sort(), ["farSlots=3", "monitor=null"]);
    const again = JSON.parse(serializeSettings(p.values, p.extra));
    assert.deepEqual(again, { v: 1, future: { x: 1 }, farLimit: "5m", perPlayer: "20" });
});

test("serialize drops invalid values and never writes a default", () => {
    const out = JSON.parse(serializeSettings({ ...defaults(), farLimit: "7m", farCams: "off", damageExit: "on" }));
    assert.deepEqual(out, { v: 1, farCams: "off" });
});

test("changedOptions / isChoice / settingsText", () => {
    const a = defaults(), b = { ...a, farSlots: "1", monitor: "owner" };
    assert.deepEqual(changedOptions(a, b), ["farSlots", "monitor"]);
    assert.deepEqual(changedOptions(a, a), []);
    assert.equal(isChoice(optionById("farCams"), "on"), true);
    assert.equal(isChoice(optionById("farCams"), "yes"), false);
    assert.equal(isChoice(undefined, "on"), false);
    assert.equal(settingsText(b), "farLimit=10m farSlots=1 farCams=on damageExit=on monitor=owner perPlayer=off");
});
