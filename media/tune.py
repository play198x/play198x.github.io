"""Writes keepers-watch.mod, an original four-channel tune for the demo shelf.

Run: python3 media/tune.py public/demo/keepers-watch.mod
Needs nothing outside the standard library, and always writes the same bytes.
"""

import math
import random
import sys

PERIODS = [856, 808, 762, 720, 678, 640, 604, 570, 538, 508, 480, 453,
           428, 404, 381, 360, 339, 320, 302, 285, 269, 254, 240, 226,
           214, 202, 190, 180, 170, 160, 151, 143, 135, 127, 120, 113]
NAMES = {"c": 0, "c#": 1, "d": 2, "d#": 3, "e": 4, "f": 5, "f#": 6,
         "g": 7, "g#": 8, "a": 9, "a#": 10, "b": 11}
rng = random.Random(198)


def pcm(values, peak=1.0):
    top = max(abs(v) for v in values) or 1
    data = [round(v / top * 127 * peak) for v in values]
    data += [0] * (len(data) % 2)
    return bytes(v & 255 for v in data)


def pulse(phase, width, harmonics=12):
    """A band-limited pulse, so high notes stay clean."""
    return sum(2 / (n * math.pi) * math.sin(n * math.pi * width) * math.cos(2 * math.pi * n * phase)
               for n in range(1, harmonics + 1))


def lead():
    # 64 cycles of 32 samples, with the pulse width breathing once a loop.
    return pcm([pulse(i / 32, 0.34 + 0.14 * math.sin(2 * math.pi * i / 2048), 10) for i in range(2048)], 0.8)


def bass():
    # The top end closes over the first half second, then one cycle repeats.
    out = []
    for i in range(4096):
        bright = max(0.12, math.exp(-i / 900))
        out.append(sum(math.sin(2 * math.pi * n * i / 64) / n * bright ** (n / 5) for n in range(1, 16)))
    return pcm(out)


def pluck():
    out = []
    for i in range(3000):
        fade = math.exp(-i / 800)
        out.append(fade * pulse(i / 32, 0.25 + i / 12000, 12))
    return pcm(out, 0.9)


def kick():
    phase, out = 0.0, []
    for i in range(1800):
        phase += (45 + 190 * math.exp(-i / 130)) / 8287
        out.append(math.sin(2 * math.pi * phase) * math.exp(-i / 520) + rng.uniform(-1, 1) * 0.25 * math.exp(-i / 25))
    return pcm(out)


def snare():
    out, last = [], 0.0
    for i in range(1900):
        noise = rng.uniform(-1, 1)
        out.append((noise - last * 0.4) * math.exp(-i / 420) + 0.7 * math.sin(2 * math.pi * 185 * i / 8287) * math.exp(-i / 230))
        last = noise
    return pcm(out, 0.95)


def hat():
    out, last = [], 0.0
    for i in range(500):
        noise = rng.uniform(-1, 1)
        out.append((noise - last) * math.exp(-i / 90))
        last = noise
    return pcm(out, 0.8)


# name, sound, volume, loop start and length in bytes
SAMPLES = [
    ("the lamp", lead(), 44, (0, 2048)),
    ("the swell", bass(), 60, (4032, 64)),
    ("the rigging", pluck(), 34, None),
    ("the door", kick(), 64, None),
    ("the surf", snare(), 46, None),
    ("the clock", hat(), 20, None),
]
MESSAGE = ["", "keeper's watch", "", "written for the", "play198x website,", "december 2026", "",
           "mute a channel to", "hear the others", "", "drop your own mod", "anywhere on the page"]
LEAD, BASS, PLUCK, KICK, SNARE, HAT = range(1, 7)

# Each chord: the bass note, the pluck's note, and the arpeggio on top of it.
CHORDS = {
    "am": ("a", "a", 0x37), "f": ("f", "f", 0x47), "c": ("c", "c", 0x47), "g": ("g", "g", 0x47),
    "dm": ("d", "d", 0x37), "e": ("e", "e", 0x47), "em": ("e", "e", 0x37),
}
# Four bars, eight steps to a bar. A dot holds; a number is the octave.
A = ("am f c g", ["e3 . . d3 c3 . a2 .", "c3 . . a2 . . f2 g2", "g2 . c3 . e3 . . d3", "d3 . . b2 . . . ."])
B = ("am f dm e", ["e3 . . d3 c3 . e3 .", "a3 . . g3 f3 . e3 .", "f3 . e3 . d3 . c3 .", "b2 . . . g#2 . b2 ."])
C = ("f g em am", ["a2 . c3 . f3 . . e3", "d3 . . b2 . g2 . .", "g2 . b2 . e3 . . d3", "c3 . . . a2 . . ."])
D = ("f g e e", ["a2 . c3 . f3 . g3 .", "g3 . . f3 d3 . . .", "e3 . . . g#3 . . .", "b3 . . . . . . ."])


def note(text):
    return PERIODS[NAMES[text[:-1]] + 12 * (int(text[-1]) - 1)]


def pattern(section, drums="full", tune=True, fill=False, last=False):
    chords, melody = section
    rows = [[(0, 0, 0, 0)] * 4 for _ in range(64)]
    for bar, chord in enumerate(chords.split()):
        root, top, arpeggio = CHORDS[chord]
        at = bar * 16
        low = root + ("2" if NAMES[root] < 5 else "1")
        high = low[:-1] + str(int(low[-1]) + 1)
        for step, name in ((0, low), (3, low), (6, high), (8, low), (11, low), (14, high)):
            rows[at + step][0] = (note(name), BASS, 0, 0)
        pitch = note(top + ("2" if NAMES[top] < 7 else "1"))
        for step in range(16):
            hit = step in (0, 3, 6, 8, 11, 14)
            rows[at + step][2] = (pitch if hit else 0, PLUCK if hit else 0, 0, arpeggio)
        if tune:
            steps = melody[bar].split()
            for step, name in enumerate(steps):
                if name == ".":
                    continue
                rows[at + step * 2][1] = (note(name), LEAD, 0, 0)
                held = steps[step + 1:step + 4]
                # A long note gains vibrato, then a quiet echo of itself.
                if held[:1] == ["."]:
                    rows[at + step * 2 + 1][1] = (0, 0, 0xA, 0x02)
                    for row in range(2, 6):
                        if step * 2 + row < 16 and all(it == "." for it in held[: row // 2]) and len(held) >= row // 2:
                            rows[at + step * 2 + row][1] = (0, 0, 0x4, 0x53 if row == 2 else 0)
        for step in range(16):
            hit = None
            if drums == "full":
                hit = {0: KICK, 4: SNARE, 7: KICK, 10: KICK, 12: SNARE}.get(step, HAT if step % 2 == 0 else None)
            elif drums == "light":
                hit = {0: KICK, 8: KICK}.get(step, HAT if step % 4 == 2 else None)
            if fill and bar == 3 and step >= 10:
                hit = SNARE
            if hit:
                loud = (0xC, 24 + (step - 10) * 6) if fill and bar == 3 and step >= 10 else (0, 0)
                rows[at + step][3] = (note("c2"), hit, *loud)
    if last:
        # Go round again from the second position, leaving out the opening.
        rows[63][3] = (*rows[63][3][:2], 0xB, 1)
    return rows


PATTERNS = [
    pattern(A, "light", tune=False),
    pattern(A),
    pattern(B, fill=True),
    pattern(C, "light"),
    pattern(D, fill=True),
    pattern(B, fill=True, last=True),
]
ORDERS = [0, 1, 2, 1, 2, 3, 4, 1, 5]


def main(path):
    out = bytearray(b"keeper's watch".ljust(20, b"\0"))
    names = [it[0] for it in SAMPLES] + MESSAGE
    for slot in range(31):
        name = names[slot] if slot < len(names) else ""
        out += name.encode("ascii").ljust(22, b"\0")
        if slot < len(SAMPLES):
            _, data, volume, loop = SAMPLES[slot]
            start, length = loop or (0, 2)
            for value in (len(data) // 2,):
                out += value.to_bytes(2, "big")
            out += bytes([0, volume]) + (start // 2).to_bytes(2, "big") + (length // 2).to_bytes(2, "big")
        else:
            out += bytes([0, 0, 0, 0, 0, 0, 0, 0])[:4] + b"\0\0\0\1"
    out += bytes([len(ORDERS), 127]) + bytes(ORDERS).ljust(128, b"\0") + b"M.K."
    for rows in PATTERNS:
        for row in rows:
            for period, sample, effect, value in row:
                out += bytes([(sample & 0xF0) | period >> 8, period & 255, (sample & 15) << 4 | effect, value])
    for _, data, _, _ in SAMPLES:
        out += data
    with open(path, "wb") as file:
        file.write(out)


if __name__ == "__main__":
    main(sys.argv[1])
