// V-Cams — names.js: camera names (owner decisions 14, 15/K3) — pure, unit-tested in tests/unit/names.test.mjs.
//
// One function cleans every name before it is stored or shown (design critique):
//   NFC → "§" removed together with the next character (colour/format codes) → typographic quotes and dashes an iPad
//   keyboard substitutes become ASCII (’ ‘ → ', “ ” → ", – → -) → only characters ≥ space that the pixel font has
//   (text.js isPixelGlyph), except "∙" (the separator of the bottom line: «Вход ∙ Alex» would fake an owner) →
//   runs of spaces collapsed → trimmed → at most MAX_NAME code points.
// A name is always shown as { text } (never as a lang key), so "vcams.exit.deop" or "50%s" stays literal.

import { isPixelGlyph } from "./text.js";

export const MAX_NAME = 20;
const QUOTES = new Map([["’", "'"], ["‘", "'"], ["‚", "'"], ["“", '"'], ["”", '"'], ["„", '"'], ["–", "-"], ["‑", "-"]]);

/**
 * @param {unknown} raw what the player typed
 * @returns {{ name: string, error?: "too_long" | "chars" }} name = the cleaned text ("" = back to the default
 *   «Camera N»); error = reject and show the form again with the typed text: "too_long" (> MAX_NAME after cleaning),
 *   "chars" (characters the game can't show were dropped — the player decides whether the rest is what they meant)
 */
export function cleanName(raw) {
    // a real name is short: never look at more than 256 characters (a modded client could send megabytes)
    let s = String(raw ?? "").slice(0, 256).normalize("NFC");
    let dropped = false;
    let out = "";
    const chars = [...s];
    for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];
        if (ch === "§") {
            i++; // the code character after it goes too
            continue;
        }
        const mapped = QUOTES.get(ch) ?? ch;
        if (/\s/u.test(mapped)) {
            out += " ";
            continue;
        }
        const c = mapped.codePointAt(0) ?? 0;
        if (c < 0x20 || mapped === "∙" || !isPixelGlyph(mapped)) {
            dropped = true;
            continue;
        }
        out += mapped;
    }
    const name = out.replace(/ {2,}/g, " ").trim();
    if ([...name].length > MAX_NAME) return { name, error: "too_long" };
    if (dropped) return { name, error: "chars" };
    return { name };
}

/** The stored name, cleaned again on read (a record could come from an older or a modified writer). */
export function storedName(nm) {
    if (typeof nm !== "string" || !nm) return "";
    const { name } = cleanName(nm);
    return [...name].slice(0, MAX_NAME).join("");
}

/** A name for a narrow line: at most `max` code points, "…" when shortened (the full name stays in lists). */
export function shortName(name, max) {
    const cps = [...name];
    return cps.length <= max ? name : cps.slice(0, Math.max(1, max - 1)).join("").trimEnd() + "…";
}
