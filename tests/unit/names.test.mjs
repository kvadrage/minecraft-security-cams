// Camera names (src/behavior_pack/scripts/names.js) — run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanName, storedName, shortName, MAX_NAME } from "../../src/behavior_pack/scripts/names.js";
import { isPixelGlyph } from "../../src/behavior_pack/scripts/text.js";

test("ordinary names pass unchanged (Latin, Cyrillic, digits, punctuation)", () => {
    for (const s of ["Front door", "Ворота", "Ферма 2", "Cam #3 (north)", "Сарай — вход", "A", "x".repeat(MAX_NAME)]) {
        assert.deepEqual(cleanName(s), { name: s }, s);
    }
});

test("spaces: trimmed, runs collapsed, line breaks and tabs become spaces", () => {
    assert.deepEqual(cleanName("  Front   door \n"), { name: "Front door" });
    assert.deepEqual(cleanName("a\tb\nc"), { name: "a b c" });
    assert.deepEqual(cleanName("a b"), { name: "a b" });
});

test("empty means: back to the default «Camera N»", () => {
    for (const s of ["", "   ", "\n", undefined, null]) assert.deepEqual(cleanName(s), { name: "" });
});

test("colour and format codes go together with their code character", () => {
    assert.deepEqual(cleanName("§aGreen §lBold"), { name: "Green Bold" });
    assert.deepEqual(cleanName("Door§"), { name: "Door" }, "a trailing § alone");
    assert.deepEqual(cleanName("§§x"), { name: "x" });
});

test("an iPad's typographic quotes and dashes become ASCII (no thin fallback font)", () => {
    assert.deepEqual(cleanName("Mom’s room"), { name: "Mom's room" });
    assert.deepEqual(cleanName("“Gate” – north"), { name: '"Gate" - north' });
});

test("characters the pixel font lacks are dropped and reported; «∙» can't fake an owner", () => {
    assert.deepEqual(cleanName("Вход ∙ Alex"), { name: "Вход Alex", error: "chars" });
    assert.deepEqual(cleanName("Farm 🐄"), { name: "Farm", error: "chars" });
    assert.deepEqual(cleanName("a→b"), { name: "ab", error: "chars" });
    assert.deepEqual(cleanName("x\u0000y"), { name: "xy", error: "chars" });
});

test("NFC: a decomposed «й» is one character", () => {
    const decomposed = "Пойма"; // и + combining breve
    assert.deepEqual(cleanName(decomposed), { name: "Пойма" });
});

test("length: at most MAX_NAME code points after cleaning", () => {
    assert.equal(MAX_NAME, 20);
    assert.deepEqual(cleanName("Ж".repeat(20)), { name: "Ж".repeat(20) });
    assert.deepEqual(cleanName("Ж".repeat(21)), { name: "Ж".repeat(21), error: "too_long" });
    assert.deepEqual(cleanName(`  ${"a".repeat(20)}  `), { name: "a".repeat(20) }, "edge spaces don't count");
});

test("every character a clean name keeps is a pixel glyph and not «∙» or a control", () => {
    const all = Array.from({ length: 0x500 }, (_, i) => String.fromCodePoint(i)).join("") + "—…×≤∙■«»·’“–🐄";
    for (const chunk of all.match(/[\s\S]{1,15}/gu)) {
        for (const ch of cleanName(chunk).name) {
            assert.ok(ch === " " || (isPixelGlyph(ch) && ch !== "∙" && ch.codePointAt(0) >= 0x20 && ch !== "§"), `U+${ch.codePointAt(0).toString(16)}`);
        }
    }
});

test("storedName cleans what a record holds and caps it", () => {
    assert.equal(storedName("§cDoor"), "Door");
    assert.equal(storedName("Ж".repeat(30)), "Ж".repeat(20));
    for (const v of [undefined, null, 5, "", "  "]) assert.equal(storedName(v), "");
});

test("shortName keeps short names and ends shortened ones with «…»", () => {
    assert.equal(shortName("Gate", 12), "Gate");
    assert.equal(shortName("abcdefghijklmnop", 12), "abcdefghijk…");
    assert.equal(shortName("Front door left", 11), "Front door…");
    assert.equal([...shortName("Ж".repeat(20), 12)].length, 12);
});

test("cleanName looks at no more than 256 characters (a modded client can send megabytes)", () => {
    const r = cleanName("a".repeat(1_000_000));
    assert.equal(r.error, "too_long");
    assert.equal(r.name.length, 256);
});

test("shortName at exactly the limit keeps the name; a cut that ends on a space is trimmed", () => {
    assert.equal(shortName("x".repeat(20), 20), "x".repeat(20));
    assert.equal(shortName("Front door left", 12), "Front door…");
});

test("cleanName maps every typographic quote and dash an iPad keyboard substitutes", () => {
    assert.equal(cleanName("’‘‚").name, "\'\'\'");
    assert.equal(cleanName("“”„").name, '"""');
    assert.equal(cleanName("a–b‑c").name, "a-b-c");
});
