#!/usr/bin/env python3
"""Draw the V-Cams pack icon: simple pixel art on dark green (pure Python, no Pillow).

    python3 tools/make-icon.py                  # every variant -> docs/icon/<n>-<name>.png (512x512)
    python3 tools/make-icon.py --pack side      # that variant -> src/{behavior,resource}_pack/pack_icon.png

src/ must not change under a released version: bump the version together with --pack.
Five variants are drawn on a 32x32 grid (16 px cells), "quarter" on 64x64 (8 px) from a small ray-cast model.
"""
import math
import struct
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def hx(s):
    return tuple(int(s.lstrip("#")[i:i + 2], 16) for i in (0, 2, 4))


GREEN, INK = hx("#1b4033"), hx("#0d1517")                       # background, outline
W1, W2, W3 = hx("#e6ebef"), hx("#b7c1ca"), hx("#8693a0")       # housing: light, shade, underside
D1, D2, D3 = hx("#55626f"), hx("#36414c"), hx("#1e262e")       # sun hood, dark parts
S1, S2 = hx("#5b6876"), hx("#414d59")                           # mounts and stands
B1, B2, B3 = hx("#cfe8ff"), hx("#4f9bee"), hx("#1d4c8c")       # the lens: glint, glass, pupil
RED = hx("#ff4338")                                               # the REC light


class Grid:
    def __init__(self, fill=None, n=32):
        self.n, self.c = n, [[fill] * n for _ in range(n)]

    def put(self, x, y, col):
        if 0 <= x < self.n and 0 <= y < self.n:
            self.c[y][x] = col

    def rect(self, x, y, w, h, col):
        for j in range(y, y + h):
            for i in range(x, x + w):
                self.put(i, j, col)
        return self

    def disc(self, cx, cy, r, col):
        for j in range(self.n):
            for i in range(self.n):
                if (i + .5 - cx) ** 2 + (j + .5 - cy) ** 2 <= r * r:
                    self.c[j][i] = col
        return self

    def over(self, layer, width=1):
        """Paste a layer (cells or None) with an outline of `width` cells (0 = none), rounded at the corners."""
        n, r2 = self.n, (width + 0.35) ** 2
        off = [(a, b) for a in range(-width, width + 1) for b in range(-width, width + 1) if a * a + b * b <= r2]
        for j in range(n):
            for i in range(n):
                if any(0 <= i + a < n and 0 <= j + b < n and layer.c[j + b][i + a] is not None for a, b in off):
                    self.c[j][i] = INK if width else layer.c[j][i]
        for j in range(n):
            for i in range(n):
                if layer.c[j][i] is not None:
                    self.c[j][i] = layer.c[j][i]
        return self

    def png(self, size=512):
        k = size // self.n
        raw = b"".join((b"\0" + b"".join(bytes(c) * k for c in row)) * k for row in self.c)
        def chunk(tag, data):
            return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
                + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


# ── 1: the camera on a wall, three quarters from below ─────────────────────────────
def quarter():
    """Boxes (lo, hi, colour(face, x, y)) seen orthographically at yaw 45, pitch 30 (clean 2:1 pixel slopes)."""
    def faces(front, side, under):
        return lambda f, x, y: under if f == 2 else front if f in (3, 4) else side

    def body(f, x, y):
        if f != 4:
            return W3 if f == 2 else W2
        if abs(x) > 3.5 or abs(y) > 2.75:
            return W1                                             # the light rim of the front
        lx, ly = x + 0.55, y - 0.2
        r = math.hypot(lx, ly)
        if r < 2.35:
            return B1 if -1.35 < lx < -0.35 and 0.25 < ly < 1.2 else B3 if r < 1.2 else B2
        return RED if 1.9 < x < 3.2 and -2.5 < y < -1.45 else D3

    z0, z1 = -5.0, 4.6                                            # -z = the camera's front
    boxes = [((-4.05, -3.3, z0), (4.05, 3.2, z1), body),
             ((-4.8, 3.2, z0 - 1.9), (4.8, 4.6, z1 - 0.6), faces(S1, hx("#3b4752"), hx("#28323b"))),
             ((-1.4, -1.8, z1), (1.4, 1.0, z1 + 1.7), faces(hx("#3f4b56"), hx("#303a44"), hx("#303a44"))),
             ((-3.0, -4.6, z1 + 1.7), (3.0, 3.6, z1 + 3.0), faces(D1, hx("#3f4b56"), hx("#303a44")))]
    a, b, scale, n, ss = math.radians(45), math.radians(30), 3.4, 64, 5
    m = [[math.cos(a), 0, math.sin(a)],
         [math.sin(b) * math.sin(a), math.cos(b), -math.sin(b) * math.cos(a)],
         [-math.cos(b) * math.sin(a), math.sin(b), math.cos(b) * math.cos(a)]]
    model = lambda v: tuple(sum(m[k][i] * v[k] for k in range(3)) for i in range(3))   # view -> model space
    d = model((0, 0, 1))

    def cast(sx, sy):
        o, best = model((sx, sy, -90)), None
        for k, (lo, hi, _) in enumerate(boxes):
            t0, t1, f = -1e9, 1e9, 0
            for i in range(3):
                p, q, s = (lo[i] - o[i]) / d[i], (hi[i] - o[i]) / d[i], 0
                if p > q:
                    p, q, s = q, p, 1
                if p > t0:
                    t0, f = p, i * 2 + s
                t1 = min(t1, q)
            if t0 <= t1 and (best is None or t0 < best[0]):
                best = (t0, k, f)
        return best and (best[1], best[2], o[0] + best[0] * d[0], o[1] + best[0] * d[1])

    layer = Grid(n=n)
    for y in range(n):
        for x in range(n):
            votes = {}
            for j in range(ss):
                for i in range(ss):
                    h = cast((x + (i + .5) / ss - 30.5) / scale, -(y + (j + .5) / ss - 32.5) / scale)
                    if h:
                        votes.setdefault(h[:2], []).append(h[2:])
            if sum(map(len, votes.values())) * 2 >= ss * ss:
                (k, f), v = max(votes.items(), key=lambda q: len(q[1]))
                layer.c[y][x] = boxes[k][2](f, sum(p[0] for p in v) / len(v), sum(p[1] for p in v) / len(v))
    ys = [y for y in range(n) if any(layer.c[y])]
    xs = [x for x in range(n) if any(layer.c[y][x] for y in range(n))]
    dx, dy = round((n - 1 - xs[0] - xs[-1]) / 2), round((n - 1 - ys[0] - ys[-1]) / 2)
    centred = Grid(n=n)
    for y in ys:
        for x in xs:
            if layer.c[y][x]:
                centred.put(x + dx, y + dy, layer.c[y][x])
    return Grid(GREEN, n).over(centred, 2)


def side():
    """2: the camera from the side on an L bracket."""
    l = Grid()
    l.rect(3, 12, 3, 15, S1).rect(6, 22, 9, 3, S1).rect(12, 18, 3, 4, S1)                    # wall plate, bracket
    l.rect(5, 12, 1, 10, S2).rect(6, 24, 9, 1, S2).rect(3, 26, 3, 1, S2)
    l.rect(8, 8, 17, 10, W1).rect(8, 15, 17, 3, W2)                                           # housing
    l.rect(25, 9, 3, 8, D3).rect(26, 10, 2, 6, B3).rect(26, 10, 2, 3, B2)                     # lens
    l.rect(7, 5, 22, 3, D2).rect(7, 5, 22, 1, D1)                                             # sun hood
    l.rect(10, 10, 2, 2, RED)
    return Grid(GREEN).over(l)


def front():
    """3: the camera from the front, one big lens."""
    l = Grid()
    l.rect(10, 1, 12, 2, S1).rect(14, 3, 4, 3, S2)
    l.rect(6, 10, 20, 19, W1).rect(6, 26, 20, 3, W2)
    l.rect(4, 6, 24, 4, D2).rect(4, 6, 24, 1, D1)
    l.disc(16, 19, 7.1, D3).disc(16, 19, 5.1, B2).disc(16, 19, 3.1, B3).rect(13, 15, 3, 3, B1)
    l.rect(23, 26, 2, 2, RED)
    return Grid(GREEN).over(l)


def letter():
    """4: the letter V in the camera's own colours, the lens at its foot."""
    l = Grid()
    for y in range(3, 28):
        k = (y - 3) // 2
        for x in range(2 + k, min(10 + k, 16)):
            l.put(x, y, W1)
            l.put(31 - x, y, W2)
    g = Grid(GREEN).over(l)
    g.disc(16, 19, 6.1, D3).disc(16, 19, 4.9, B2).disc(16, 19, 2.3, B3).rect(13, 16, 2, 2, B1)
    for x in (12, 19):
        g.put(x, 24, INK)
    return g.rect(24, 6, 2, 2, RED)


def monitor():
    """5: the monitor with four cameras."""
    l = Grid()
    l.rect(2, 3, 28, 20, D2).rect(2, 3, 28, 1, D1).rect(4, 5, 24, 16, INK)
    for x, y, a, b in ((4, 5, "#6fb2f2", "#5fae4c"), (17, 5, "#f3b266", "#9a6438"),
                       (4, 14, "#263563", "#3a4d7c"), (17, 14, "#98a4ae", "#5d6872")):
        l.rect(x, y, 11, 4, hx(a)).rect(x, y + 4, 11, 3, hx(b))
    l.rect(5, 6, 2, 2, RED).rect(11, 15, 2, 2, hx("#f6e7a1"))
    l.rect(14, 23, 4, 3, S2).rect(9, 26, 14, 3, S1).rect(9, 28, 14, 1, S2)
    return Grid(GREEN).over(l)


def view():
    """6: what a camera sees: a house in night-vision green inside the viewfinder frame."""
    dark, ground, roof, wall, lit = hx("#0f2a20"), hx("#2c664c"), hx("#3d8562"), hx("#6cbd8a"), hx("#d3fbcf")
    g = Grid(GREEN)
    g.rect(0, 25, 32, 7, ground).rect(9, 15, 14, 11, wall)
    for k in range(6):
        g.rect(7 + k, 14 - k, 18 - 2 * k, 1, roof)
    g.rect(9, 15, 14, 1, dark).rect(14, 20, 4, 6, dark).rect(11, 18, 2, 2, lit).rect(19, 18, 2, 2, lit)
    for x, y, sx, sy in ((1, 1, 1, 1), (30, 1, -1, 1), (1, 30, 1, -1), (30, 30, -1, -1)):
        for i in range(7):
            for q in range(2):
                g.put(x + sx * i, y + sy * q, W1)
                g.put(x + sx * q, y + sy * i, W1)
    return g.rect(6, 5, 2, 4, RED).rect(5, 6, 4, 2, RED)


VARIANTS = [quarter, side, front, letter, monitor, view]


def main():
    if len(sys.argv) == 3 and sys.argv[1] == "--pack":
        data = {f.__name__: f for f in VARIANTS}[sys.argv[2]]().png()
        for pack in ("behavior_pack", "resource_pack"):
            (ROOT / "src" / pack / "pack_icon.png").write_bytes(data)
        print("written: src/{behavior,resource}_pack/pack_icon.png")
        return
    out = ROOT / "docs" / "icon"
    out.mkdir(parents=True, exist_ok=True)
    for i, f in enumerate(VARIANTS, 1):
        (out / f"{i}-{f.__name__}.png").write_bytes(f().png())
    print(f"written: docs/icon/ ({len(VARIANTS)} variants)")


if __name__ == "__main__":
    main()
