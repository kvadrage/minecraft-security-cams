#!/usr/bin/env python3
"""Generate V-Cams block models, block textures and item icons (pure Python, no Pillow).

    python3 tools/make-assets.py        # rewrites the files below; commit them together with this script

Writes (RP = src/resource_pack):
  RP/models/blocks/v_cam.geo.json       geometry.vcams.v_cam_wall | _floor | _ceiling (all look north, -Z)
  RP/models/blocks/v_monitor.geo.json   geometry.vcams.v_monitor (the screen faces north, -Z)
  RP/textures/blocks/vcams/v_cam.png, v_monitor_off.png, v_monitor_on.png   (box UV, see LAYOUT below)
  RP/textures/items/vcams/v_cam.png, v_monitor.png, v_tablet.png, v_book.png   (16x16 icons)
Block space: x and z from -8 to 8, y from 0 to 16 (pixels); a wall camera hangs on the wall at +Z (south) and
looks north; the block JSON rotates the model per placement state (src/behavior_pack/blocks/*.json).
"""
import json
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RP = ROOT / "src" / "resource_pack"


# ── a tiny RGBA image + PNG writer ────────────────────────────────────────────
class Img:
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.px = [[(0, 0, 0, 0)] * w for _ in range(h)]

    def put(self, x, y, c):
        if 0 <= x < self.w and 0 <= y < self.h:
            self.px[y][x] = c if len(c) == 4 else (*c, 255)

    def rect(self, x, y, w, h, c):
        for j in range(y, y + h):
            for i in range(x, x + w):
                self.put(i, j, c)

    def frame(self, x, y, w, h, c):
        for i in range(x, x + w):
            self.put(i, y, c)
            self.put(i, y + h - 1, c)
        for j in range(y, y + h):
            self.put(x, j, c)
            self.put(x + w - 1, j, c)

    def save(self, path):
        raw = b"".join(b"\x00" + bytes(v for p in row for v in p) for row in self.px)
        def chunk(tag, data):
            return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", self.w, self.h, 8, 6, 0, 0, 0))
        png += chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(png)


def hexc(s):
    s = s.lstrip("#")
    return tuple(int(s[i:i + 2], 16) for i in (0, 2, 4))


def shade(c, f):
    return tuple(max(0, min(255, round(v * f))) for v in c[:3])


# ── box UV: the faces of a cube [w, h, d] whose UV corner is (u, v) ───────────────────
def faces(u, v, w, h, d):
    """Java/Bedrock box-UV layout → {face: (x, y, width, height)} in the texture."""
    return {
        "up": (u + d, v, w, d), "down": (u + d + w, v, w, d),
        "east": (u, v + d, d, h), "north": (u + d, v + d, w, h),
        "west": (u + d + w, v + d, d, h), "south": (u + 2 * d + w, v + d, w, h),
    }


def paint_box(img, uv, size, base, outline=True):
    """Fill every face of a box with a lit/shaded base colour and a 1 px darker rim."""
    light = {"up": 1.15, "down": 0.7, "north": 1.0, "south": 0.85, "east": 0.9, "west": 0.9}
    out = {}
    for f, (x, y, w, h) in faces(*uv, *size).items():
        c = shade(base, light[f])
        img.rect(x, y, w, h, c)
        if outline and w > 2 and h > 2:
            img.frame(x, y, w, h, shade(c, 0.78))
        out[f] = (x, y, w, h)
    return out


def cube(origin, size, uv):
    return {"origin": origin, "size": size, "uv": uv}


# ── V-Cam: one texture, three mounts ──────────────────────────────────────────
BODY, BODY_UV = [6, 5, 9], [0, 0]        # housing
HOOD, HOOD_UV = [6, 1, 8], [0, 14]       # sun shade on top
LENS, LENS_UV = [4, 3, 1], [30, 0]       # lens at the front (north)
PLATE, PLATE_UV = [6, 4, 1], [30, 4]     # wall plate
ARM, ARM_UV = [2, 2, 4], [30, 9]         # wall arm
BASE, BASE_UV = [6, 1, 6], [0, 23]       # floor/ceiling plate
POLE_F, POLE_F_UV = [2, 6, 2], [24, 23]  # floor pole
POLE_C, POLE_C_UV = [2, 4, 2], [32, 23]  # ceiling pole


def cam_geometry():
    head = lambda y: [  # body + hood + lens with the body's bottom at height y, looking north
        cube([-3, y, -5], BODY, BODY_UV),
        cube([-3, y + 5, -6], HOOD, HOOD_UV),
        cube([-2, y + 1, -6], LENS, LENS_UV),
    ]
    desc = lambda name: {"identifier": f"geometry.vcams.v_cam_{name}", "texture_width": 64, "texture_height": 64,
                         "visible_bounds_width": 2, "visible_bounds_height": 2, "visible_bounds_offset": [0, 0.5, 0]}
    wall = head(8) + [cube([-3, 9, 7], PLATE, PLATE_UV), cube([-1, 10, 3], ARM, ARM_UV)]
    floor = head(7) + [cube([-3, 0, -3], BASE, BASE_UV), cube([-1, 1, -1], POLE_F, POLE_F_UV)]
    ceiling = head(6) + [cube([-3, 15, -3], BASE, BASE_UV), cube([-1, 11, -1], POLE_C, POLE_C_UV)]
    return {"format_version": "1.12.0", "minecraft:geometry": [
        {"description": desc(n), "bones": [{"name": "camera", "pivot": [0, 0, 0], "cubes": c}]}
        for n, c in (("wall", wall), ("floor", floor), ("ceiling", ceiling))]}


def cam_texture():
    img = Img(64, 64)
    body = paint_box(img, BODY_UV, BODY, hexc("#c9ced4"))
    x, y, w, h = body["north"]           # the front of the housing (around the lens)
    img.put(x + 1, y + 1, hexc("#ff3b30"))  # REC light
    x, y, w, h = body["up"]              # a seam along the top
    img.rect(x + 1, y + h // 2, w - 2, 1, hexc("#aab1b9"))
    paint_box(img, HOOD_UV, HOOD, hexc("#4b535d"))
    lens = paint_box(img, LENS_UV, LENS, hexc("#1c2126"))
    x, y, w, h = lens["north"]
    img.rect(x + 1, y + 1, w - 2, h - 2, hexc("#24303c"))
    img.put(x + 1, y + 1, hexc("#6fb6ff"))  # glint
    for uv, size in ((PLATE_UV, PLATE), (ARM_UV, ARM), (BASE_UV, BASE), (POLE_F_UV, POLE_F), (POLE_C_UV, POLE_C)):
        paint_box(img, uv, size, hexc("#7b838d"))
    return img


# ── V-Monitor: housing with a screen on the north face, on a desk stand ───────────────
HOUSING, HOUSING_UV = [14, 10, 2], [0, 0]
STAND, STAND_UV = [8, 1, 5], [0, 12]
NECK, NECK_UV = [2, 3, 2], [26, 12]


def monitor_geometry():
    return {"format_version": "1.12.0", "minecraft:geometry": [{
        "description": {"identifier": "geometry.vcams.v_monitor", "texture_width": 64, "texture_height": 32,
                        "visible_bounds_width": 2, "visible_bounds_height": 2, "visible_bounds_offset": [0, 0.5, 0]},
        "bones": [{"name": "monitor", "pivot": [0, 0, 0], "cubes": [
            cube([-4, 0, -1], STAND, STAND_UV), cube([-1, 1, 1], NECK, NECK_UV), cube([-7, 4, -1], HOUSING, HOUSING_UV)]}],
    }]}


def monitor_texture(on):
    img = Img(64, 32)
    f = paint_box(img, HOUSING_UV, HOUSING, hexc("#2b3036"))
    paint_box(img, STAND_UV, STAND, hexc("#3a4048"))
    paint_box(img, NECK_UV, NECK, hexc("#3a4048"))
    x, y, w, h = f["north"]              # 14x10: 1 px bezel, a 12x8 display
    img.rect(x, y, w, h, hexc("#202428"))
    dx, dy, dw, dh = x + 1, y + 1, w - 2, h - 2
    if not on:
        img.rect(dx, dy, dw, dh, hexc("#0e1216"))
        img.put(dx + dw - 2, dy + 1, hexc("#26313b"))  # a faint reflection
        img.put(dx + dw - 3, dy + 2, hexc("#1d262f"))
    else:                                 # a 2x2 split view, like a CCTV wall
        tiles = [("#4f8fd6", "#5da34a"), ("#6aa0de", "#7a6a52"), ("#3f7ec4", "#4c8f3e"), ("#5b97dc", "#8a8a8a")]
        for i, (sky, ground) in enumerate(tiles):
            tx, ty = dx + (i % 2) * 6, dy + (i // 2) * 4
            img.rect(tx, ty, 6, 2, hexc(sky))
            img.rect(tx, ty + 2, 6, 2, hexc(ground))
        img.rect(dx + 5, dy, 1, dh, hexc("#0e1216"))  # tile borders (on the right/bottom tile edges)
        img.rect(dx, dy + 3, dw, 1, hexc("#0e1216"))
        img.put(dx, dy, hexc("#ff3b30"))              # REC
    img.put(x + w - 2, y + h - 1, hexc("#59d16a" if on else "#5a1f1f"))  # power light in the bezel
    return img


# ── item icons (16x16) ───────────────────────────────────────────────────────
def icon_cam():
    img = Img(16, 16)
    o, b, s, l = hexc("#1f2328"), hexc("#d3d8de"), hexc("#a3abb4"), hexc("#1c2126")
    img.rect(2, 2, 4, 3, o); img.rect(3, 3, 2, 1, hexc("#7b838d"))      # wall plate
    img.rect(3, 5, 2, 2, o); img.put(4, 5, hexc("#7b838d")); img.put(4, 6, hexc("#7b838d"))  # arm
    img.rect(1, 6, 12, 6, o); img.rect(2, 7, 10, 3, b); img.rect(2, 10, 10, 1, s)  # body
    img.rect(3, 5, 10, 1, o); img.rect(12, 7, 3, 4, o); img.rect(13, 8, 1, 2, l)   # hood, lens
    img.put(13, 8, hexc("#6fb6ff")); img.put(3, 8, hexc("#ff3b30"))
    return img


def icon_monitor():
    img = Img(16, 16)
    o = hexc("#15181c")
    img.rect(1, 2, 14, 10, o); img.rect(2, 3, 12, 8, hexc("#202428"))
    tiles = [("#4f8fd6", "#5da34a"), ("#6aa0de", "#7a6a52"), ("#3f7ec4", "#4c8f3e"), ("#5b97dc", "#8a8a8a")]
    for i, (sky, ground) in enumerate(tiles):
        tx, ty = 3 + (i % 2) * 5, 4 + (i // 2) * 3
        img.rect(tx, ty, 5, 1, hexc(sky)); img.rect(tx, ty + 1, 5, 2, hexc(ground))
    img.put(3, 4, hexc("#ff3b30"))
    img.rect(7, 12, 2, 2, o); img.rect(4, 14, 8, 1, o)
    return img


def icon_tablet():
    img = Img(16, 16)
    o = hexc("#15181c")
    img.rect(2, 1, 12, 14, o); img.rect(3, 2, 10, 11, hexc("#2b3036"))
    img.rect(4, 3, 8, 4, hexc("#5b97dc")); img.rect(4, 7, 8, 5, hexc("#5da34a"))  # a camera view
    img.rect(8, 5, 2, 4, hexc("#c9ced4"))                                     # something on the screen
    img.put(4, 3, hexc("#ff3b30"))
    img.rect(7, 13, 2, 1, hexc("#7b838d"))                                    # home button
    return img


def icon_book():
    """The V-Book: a blue book with a camera lens on its cover (not the P-Book's vanilla written book)."""
    img = Img(16, 16)
    o = hexc("#14213d")
    img.rect(3, 1, 11, 14, o)                                   # outline
    img.rect(4, 2, 9, 12, hexc("#3a6fd0"))                      # cover
    img.rect(4, 2, 2, 12, hexc("#24488f"))                      # spine
    img.rect(13, 2, 1, 12, hexc("#f2efe6"))                     # page edges
    img.rect(13, 3, 1, 1, hexc("#cfc8b6")); img.rect(13, 7, 1, 1, hexc("#cfc8b6")); img.rect(13, 11, 1, 1, hexc("#cfc8b6"))
    img.rect(7, 5, 5, 5, o)                                     # the lens: ring
    img.rect(8, 6, 3, 3, hexc("#1c2126"))
    img.put(9, 7, hexc("#6fb6ff")); img.put(8, 6, hexc("#a9d4ff"))
    img.put(11, 3, hexc("#ff3b30"))                             # REC
    img.rect(7, 11, 5, 1, hexc("#c9ced4"))                      # a title line
    return img


def main():
    write_json = lambda p, o: (p.parent.mkdir(parents=True, exist_ok=True), p.write_text(json.dumps(o, indent=2) + "\n"))
    write_json(RP / "models/blocks/v_cam.geo.json", cam_geometry())
    write_json(RP / "models/blocks/v_monitor.geo.json", monitor_geometry())
    cam_texture().save(RP / "textures/blocks/vcams/v_cam.png")
    monitor_texture(False).save(RP / "textures/blocks/vcams/v_monitor_off.png")
    monitor_texture(True).save(RP / "textures/blocks/vcams/v_monitor_on.png")
    icon_cam().save(RP / "textures/items/vcams/v_cam.png")
    icon_monitor().save(RP / "textures/items/vcams/v_monitor.png")
    icon_tablet().save(RP / "textures/items/vcams/v_tablet.png")
    icon_book().save(RP / "textures/items/vcams/v_book.png")
    print("written: models/blocks/{v_cam,v_monitor}.geo.json, textures/blocks/vcams/*, textures/items/vcams/*")


if __name__ == "__main__":
    main()
