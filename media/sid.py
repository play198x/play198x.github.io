"""Writes the notes for fog-signal.sid and wraps the assembled tune as a PSID.

Run: python3 media/sid.py notes build/fog-notes.a
     asm198x --dialect acme media/fog-signal.a -I . -o build/fog.bin
     python3 media/sid.py wrap build/fog.bin public/demo/fog-signal.sid
"""

import sys

NAMES = {"c": 0, "c#": 1, "d": 2, "d#": 3, "e": 4, "f": 5, "f#": 6,
         "g": 7, "g#": 8, "a": 9, "a#": 10, "b": 11}
HOLD, REST = 0, 1
# Two bars to a line, twelve steps to a bar. A dot holds and a dash rests.
LEAD = [
    "- . . . . . . . . . . .  - . . . . . . . . . . .",
    "- . . . . . . . . . . .  - . . . . . a3 . . c4 . .",
    "d4 . . . . . f4 . . e4 . d4  a3 . . . . . . . . - . .",
    "g3 . . a#3 . . d4 . . c4 . a#3  a3 . . . . . . . . - . .",
    "f4 . . . . . a4 . . g4 . f4  e4 . . . . . c4 . . . . .",
    "d4 . . e4 . . f4 . e4 d4 . c#4  d4 . . . . . . . . - . .",
    "a4 . . . . . a#4 . a4 g4 . .  f4 . . . . . d4 . . . . .",
    "g4 . . f4 . . e4 . . d4 . .  c#4 . . . . . e4 . . . . .",
    "a4 . . . . . d5 . . c5 . a4  a#4 . . a4 . . g4 . . . . .",
    "f4 . . e4 . . d4 . . c#4 . .  d4 . . . . . . . . . . -",
]
CHORDS = ["d-m d-m", "d-m a-M", "d-m d-m", "g-m d-m", "f-M c-M", "d-m d-m",
          "d-m a#-M", "g-m a-M", "d-m g-m", "a-M d-m"]


def number(name):
    return 12 * int(name[-1]) + NAMES[name[:-1]]


def notes(path):
    lead, chord, bass = [], [], []
    for line, pair in zip(LEAD, CHORDS):
        steps = line.split()
        assert len(steps) == 24, (len(steps), line)
        lead += [HOLD if it == "." else REST if it == "-" else number(it) for it in steps]
        for name in pair.split():
            root, kind = name.split("-")
            top = number(root + "3") + (128 if kind == "M" else 0)
            # A quiet broken chord, six strikes to the bar.
            chord += [top, HOLD] * 6
            low = number(root + ("2" if NAMES[root] < 5 else "1"))
            bass += [low, 0, 0, 0, 0, 0, low + 12, 0, 0, low + 7, 0, 0]
    steps = len(lead)
    with open(path, "w") as file:
        file.write(f"STEPS = {steps}\n")
        pal = [round(440 * 2 ** ((n - 57) / 12) * 16777216 / 985248) for n in range(96)]
        for label, row in (("lead", lead), ("chord", chord), ("bass", bass),
                           ("freqlo", [it & 255 for it in pal]), ("freqhi", [min(it >> 8, 255) for it in pal])):
            file.write(label + "\n")
            for at in range(0, len(row), 24):
                file.write("        !byte " + ",".join(map(str, row[at:at + 24])) + "\n")


def wrap(source, path):
    body = open(source, "rb").read()
    text = lambda it: it.encode("ascii").ljust(32, b"\0")
    words = lambda *it: b"".join(value.to_bytes(2, "big") for value in it)
    header = b"PSID" + words(2, 0x7C, 0x1000, 0x1000, 0x1003, 1, 1, 0, 0)
    header += text("Fog Signal") + text("198x") + text("2026 play198x.github.io")
    header += words(0b010100, 0, 0)  # PAL, 6581
    open(path, "wb").write(header + body)


if __name__ == "__main__":
    {"notes": notes, "wrap": wrap}[sys.argv[1]](*sys.argv[2:])
