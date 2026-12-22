#!/usr/bin/env python3
"""Draw the V-Cams pack icon (pure Python, no Pillow): the owner's decision 16, the v0.1.0 picture on dark green.

    python3 tools/make-icon.py           # docs/icon/pack_icon.png (512x512)
    python3 tools/make-icon.py --pack    # src/{behavior,resource}_pack/pack_icon.png, the same picture in both packs

src/ must not change under a released version: run --pack together with a version bump.
"""
import struct
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SIZE = 512

PALETTE = {
    ".": "#1b4033",  # background: dark green (v0.1.0: #182230)
    ":": "#224e3f",  # its diagonal lines and the floor line (v0.1.0: #202e40)
    "#": "#282e36",  # outline
    "L": "#c8ced4",  # housing
    "l": "#a0a8b0",  # housing, shaded
    "K": "#78808a",  # mount
    "r": "#161a1f",  # lens
    "b": "#5aaaff",  # the V, the glint, the signal dots
    "g": "#ff3b30",  # the REC light
}

CELLS = """
:.......:.......:.......:.......
.......:.......:.......:.......:
......:.......:.......:.......:.
...#######...:.......:.......:..
...#KKKKK#..:.......:.......:...
...#KKKKK#.:.......:.......:....
..:#######:.......:.......:.....
.:....K#.:.......:.......:......
:.....K#:.......:.......:.....b.
......K#.......:.......:.......:
......K#......:....#########..:.
....########################.b..
....#LLLLLLLLLLLLLLLLLL######.b.
...:#LLggLLbLLLLLbLLLLL#rrrr#b..
..:.#LLggLLLbLLLbLLLLLL#rbrr#...
.:..#LLLLLLLLbLbLLLLLLL#rbrr#...
:...#LLLLLLLLLbLLLLLLLL#rrrr#...
....#llllllllllllllllll#rrrr#..:
....#llllllllllllllllll#rrrr#b:.
....#llllllllllllllllll######:b.
....####################....:b..
...:.......:.......:.......:....
..:.......:.......:.......:.....
.:.......:.......:.......:....b.
:.......:.......:.......:.......
.......:.......:.......:.......:
......:.......:.......:.......:.
::::::::::::::::::::::::::::::::
....:.......:.......:.......:...
...:.......:.......:.......:....
..:.......:.......:.......:.....
.:.......:.......:.......:......
""".split()


def png():
    k = SIZE // len(CELLS)
    rgb = {ch: bytes.fromhex(c[1:]) for ch, c in PALETTE.items()}
    raw = b"".join((b"\0" + b"".join(rgb[ch] * k for ch in row)) * k for row in CELLS)

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", SIZE, SIZE, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def main():
    assert len(CELLS) == 32 and all(len(row) == 32 for row in CELLS), "the icon is a 32x32 grid"
    if "--pack" in sys.argv[1:]:
        paths = [ROOT / "src" / p / "pack_icon.png" for p in ("behavior_pack", "resource_pack")]
    else:
        paths = [ROOT / "docs" / "icon" / "pack_icon.png"]
    for p in paths:
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(png())
        print("written:", p.relative_to(ROOT))


if __name__ == "__main__":
    main()
