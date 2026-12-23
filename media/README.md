# The files on the shelf

The player opens with a few files to try. Every one was made for this site, and
nobody else's work is ever added: see `docs/specs/2026-08-26-website-design.md`
in the docs repository.

| File | Made by |
|---|---|
| `keepers-watch.mod` | `tune.py` |
| `fog-signal.sid` | `sid.py` (the notes) and `fog-signal.a` (the C64 program) |
| `lighthouse.anim`, `moonrise.scr` | `pictures.py` |
| `sunset.ilbm` | Drawn for Play198x's Windows thumbnail check |

To make them again, run these from the top of the repository. Python needs
nothing installed; the SID tune needs [Asm198x](https://github.com/asm198x/asm198x).

```sh
python3 media/tune.py public/demo/keepers-watch.mod
python3 media/pictures.py public/demo
mkdir -p build
python3 media/sid.py notes build/fog-notes.a
asm198x --dialect acme media/fog-signal.a -I . -o build/fog.bin
python3 media/sid.py wrap build/fog.bin public/demo/fog-signal.sid
```
