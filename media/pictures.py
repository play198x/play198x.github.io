"""Draws the demo shelf's Spectrum screen and Amiga animation.

Run: python3 media/pictures.py public/demo
Needs nothing outside the standard library, and always writes the same bytes.
"""

import math
import random
import sys

BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]


def dither(x, y, level):
    """Whether this pixel is on, for a level from 0 to 1."""
    return level * 16 > BAYER[y & 3][x & 3] + 0.5


def moonrise():
    """A boat against the moon. Every cell needs two colours at most."""
    rng = random.Random(48)
    sea, mx, my, radius = 128, 132, 84, 60
    stars = {(rng.randrange(256), rng.randrange(100)) for _ in range(46)}
    hull = lambda x, y: 118 <= y <= 131 and 88 + (y - 118) * 0.9 <= x <= 176 - (y - 118) * 1.1
    mast = lambda x, y: 46 <= y < 118 and x in (127, 128)
    sail = lambda x, y: 50 <= y < 112 and 131 <= x <= 131 + (y - 50) * 0.62
    jib = lambda x, y: 58 <= y < 112 and 124 - (y - 58) * 0.55 <= x <= 124
    pixels = [[0] * 256 for _ in range(192)]
    colours = [[0] * 32 for _ in range(24)]
    for y in range(192):
        for x in range(256):
            away = math.hypot(x - mx, y - my)
            boat = hull(x, y) or mast(x, y) or sail(x, y) or jib(x, y)
            if y < sea:
                crater = any(math.hypot(x - a, (y - b) * 1.2) < r for a, b, r in
                             ((100, 60, 9), (164, 62, 7), (98, 92, 6), (170, 92, 10), (112, 40, 5), (150, 38, 6)))
                on = away <= radius and not (crater and dither(x, y, 0.4))
                if away > radius + 8:
                    on = (x, y) in stars
                pixels[y][x] = int(on and not boat)
            else:
                # The moon's path on the water, breaking up as it nears us.
                depth = (y - sea) / 64
                wide = 16 + depth * 46 + 9 * math.sin(y * 1.9)
                band = (y + round(2 * math.sin(x / 9 + y))) % 4 < 2
                lit = abs(x - mx - 5 * math.sin(y * 0.8)) < wide and band
                ripple = not lit and (y * 3 + x // 14 * 7) % 23 == 0 and (x + y * 5) % 14 < 9
                pixels[y][x] = int((lit or ripple) and not boat)
    for row in range(24):
        for column in range(32):
            x, y = column * 8 + 4, row * 8 + 4
            near = math.hypot(max(abs(x - mx) - 4, 0), max(abs(y - my) - 4, 0))
            if y < sea:
                colours[row][column] = 0x46 if near <= radius else 0x47 if (row + column) % 3 else 0x45
            else:
                # Blue paper: yellow where the moon's path is, cyan elsewhere.
                path = abs(x - mx) < 22 + (y - sea) / 64 * 46
                colours[row][column] = 0x4E if path else 0x0D
    for row in (16,):
        for column in range(11, 22):
            colours[row][column] = 0x4E
    out = bytearray(6912)
    for y in range(192):
        at = (y & 0xC0) << 5 | (y & 7) << 8 | (y & 0x38) << 2
        for column in range(32):
            out[at + column] = sum(pixels[y][column * 8 + bit] << (7 - bit) for bit in range(8))
    for row in range(24):
        out[6144 + row * 32:6176 + row * 32] = bytes(colours[row])
    return bytes(out)


WIDTH, HEIGHT, FRAMES = 320, 200, 32
# The second eight are the first eight with the light on them, so the turning
# beam only ever changes the fourth bitplane.
PALETTE = [(4, 6, 24), (12, 18, 52), (30, 32, 82), (72, 52, 104),
           (8, 26, 50), (6, 8, 16), (170, 44, 40), (222, 214, 198),
           (98, 92, 74), (120, 112, 92), (146, 132, 116), (182, 146, 128),
           (88, 112, 104), (255, 196, 92), (232, 92, 60), (255, 246, 190)]
HORIZON, LAMP = 146, (214, 50)


def night(x, y, stars):
    """The still scene, from 0 to 15."""
    lx, ly = LAMP
    half = 9 + (y - 62) * 0.085
    if 62 <= y < 160 and abs(x - lx) <= half:
        if abs(x - lx) <= 1 and y in range(84, 91) or abs(x - lx) <= 1 and y in range(114, 122):
            return 13
        band = 6 if (y - 62) // 18 % 2 else 7
        shade = (x - lx + half) / (2 * half)
        return 5 if dither(x, y, max(0, shade - 0.45) * 1.5) else band
    if 58 <= y < 62 and abs(x - lx) <= 14 or 42 <= y < 58 and abs(x - lx) in (8, 9):
        return 5
    if 42 <= y < 58 and abs(x - lx) < 8:
        return 15
    if 32 <= y < 42 and abs(x - lx) <= (y - 32) * 1.1 + 1 or 26 <= y < 32 and x == lx:
        return 6 if y >= 33 else 7
    # The keeper's cottage, with a light in the window.
    if 144 <= y < 162 and 238 <= x < 276:
        if 149 <= y < 156 and (245 <= x < 251 or 262 <= x < 268):
            return 5 if x in (248, 265) or y == 152 else 13
        return 7 if not dither(x, y, 0.35) else 3
    if 132 <= y < 144 and 236 + (144 - y) * 0.8 <= x <= 277 - (144 - y) * 0.8 or 128 <= y < 137 and 264 <= x < 269:
        return 6 if y % 3 else 5
    cliff = 160 + 5 * math.sin(x / 11) + 3 * math.sin(x / 4.3) + max(0, 176 - x) ** 1.35 * 0.35
    if y >= cliff:
        return 3 if y < cliff + 2 else 2 if dither(x, y, 0.35 - (y - cliff) / 60) else 5
    if y >= HORIZON:
        wave = math.sin(y * 1.7 + x / (6 + (y - HORIZON) * 0.4)) + math.sin(x / 23 - y)
        return 2 if wave > 1.45 else 1 if wave > 0.9 else 4
    if (x, y) in stars:
        return 7
    level = (y / HORIZON) ** 1.5 * 3
    return int(level) + dither(x, y, level % 1)


def beam(x, y, turn):
    """How much of the light reaches here, from 0 to 1."""
    dx, dy = x - LAMP[0], y - LAMP[1]
    total = 0.0
    for angle in (turn, turn + math.pi):
        across, toward = math.cos(angle), math.sin(angle)
        along = dx * across
        if along > 0 and abs(across) > 0.05:
            reach = along / abs(across)
            wide = 3 + reach * 0.085 * (1 + 0.8 * max(0, toward))
            middle = dy - reach * 0.05 * toward
            if abs(middle) < wide and reach < 420:
                total = max(total, (1 - abs(middle) / wide) ** 0.6 * (1 - reach / 440))
        if toward > 0.8:
            glare = (toward - 0.8) * 5
            total = max(total, glare * max(0, 1 - math.hypot(dx, dy) / 78))
    return max(total, 0.75 * max(0, 1 - math.hypot(dx, dy) / 20))


def chunk(name, data):
    return name + len(data).to_bytes(4, "big") + data + b"\0" * (len(data) % 2)


def planes(frame):
    row = WIDTH // 8
    out = [bytearray(row * HEIGHT) for _ in range(4)]
    for y in range(HEIGHT):
        for x in range(WIDTH):
            value = frame[y][x]
            for plane in range(4):
                if value >> plane & 1:
                    out[plane][y * row + x // 8] |= 128 >> (x & 7)
    return out


def pack(row):
    """ByteRun1, the packing ILBM uses."""
    out, i = bytearray(), 0
    while i < len(row):
        run = 1
        while i + run < len(row) and row[i + run] == row[i] and run < 128:
            run += 1
        if run > 2:
            out += bytes([257 - run, row[i]])
            i += run
            continue
        end = i + 1
        while end < len(row) and end - i < 128 and row[end:end + 3] != row[end:end + 1] * 3:
            end += 1
        out += bytes([end - i - 1]) + row[i:end]
        i = end
    return bytes(out)


def column(old, new):
    """One byte-wide column of changes, in ANIM operation 5."""
    ops, count, y = bytearray(), 0, 0
    while y < HEIGHT:
        if old[y:] == new[y:]:
            break
        skip = 0
        while y + skip < HEIGHT and old[y + skip] == new[y + skip] and skip < 127:
            skip += 1
        if skip:
            ops.append(skip)
        else:
            run = 1
            while y + run < HEIGHT and new[y + run] == new[y] and run < 255:
                run += 1
            if run > 3:
                ops += bytes([0, run, new[y]])
                skip = run
            else:
                skip = 1
                while y + skip < HEIGHT and old[y + skip] != new[y + skip] and skip < 127:
                    skip += 1
                ops += bytes([128 | skip]) + new[y:y + skip]
        count += 1
        y += skip
    return bytes([count]) + ops


def lighthouse():
    rng = random.Random(1200)
    stars = {(rng.randrange(WIDTH), rng.randrange(118)) for _ in range(90)}
    still = [[night(x, y, stars) for x in range(WIDTH)] for y in range(HEIGHT)]
    frames = []
    for number in range(FRAMES):
        turn = math.pi * number / FRAMES
        frames.append(planes([[
            # Light falls on sky and sea, not on the tower or the shore.
            still[y][x] | 8 if still[y][x] < 5 and y < 172 and dither(x, y, beam(x, y, turn)) else still[y][x]
            for x in range(WIDTH)] for y in range(HEIGHT)]))
    row = WIDTH // 8
    size = WIDTH.to_bytes(2, "big") + HEIGHT.to_bytes(2, "big")
    header = size + bytes([0, 0, 0, 0, 4, 0, 1, 0, 0, 0, 10, 11]) + size
    body = b"".join(pack(bytes(plane[y * row:(y + 1) * row])) for y in range(HEIGHT) for plane in frames[0])
    first = chunk(b"BMHD", header) + chunk(b"CMAP", bytes(v for it in PALETTE for v in it))
    parts = chunk(b"FORM", b"ILBM" + first + chunk(b"CAMG", bytes(4)) + chunk(b"BODY", body))
    # Each frame changes the one two before it, because an Amiga drew into two
    # screens in turn.
    for number in range(1, FRAMES):
        new, old = frames[number], frames[max(number - 2, 0)]
        offsets, data = [0] * 16, bytearray()
        for plane in range(4):
            if new[plane] != old[plane]:
                offsets[plane] = 64 + len(data)
                for x in range(row):
                    data += column(bytes(old[plane][x::row]), bytes(new[plane][x::row]))
        delta = b"".join(value.to_bytes(4, "big") for value in offsets) + data
        info = bytes([5]) + bytes(13) + (5).to_bytes(4, "big") + bytes(22)
        parts += chunk(b"FORM", b"ILBM" + chunk(b"ANHD", info) + chunk(b"DLTA", bytes(delta)))
    return chunk(b"FORM", b"ANIM" + parts)


if __name__ == "__main__":
    for name, draw in (("moonrise.scr", moonrise), ("lighthouse.anim", lighthouse)):
        with open(f"{sys.argv[1]}/{name}", "wb") as file:
            file.write(draw())
