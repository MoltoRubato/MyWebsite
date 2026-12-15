"""Soften a few shipped sound effects in place: a gentle low-pass and a slower attack.

Dev-only. Run from the repo root:
    python scripts/soften_sfx.py [--dir public/assets/sfx] [--dry-run]

Most of the island and footstep samples were softened by swapping in calmer
recordings (see public/assets/sfx/yard-credits.txt). The files listed in RECIPES
kept their recording and get this treatment instead:
  - a 2-pole Butterworth low-pass, which takes the hiss and grit off the top
  - a sine-squared fade-in over the first milliseconds of the sound, so the
    onset swells in instead of clicking
  - where a click sits inside the sound (a heel strike, a gravel crunch), a
    transient softener: the level may rise at most a few dB per millisecond, so
    the click becomes a soft onset while the body of the sound is left as it was
  - re-levelled to the file's own loudness before processing (BS.1770 K-weighted,
    100 ms max), peaks held under -1 dBFS, so the call sites' volumes still apply

Every processed file is tagged with a SOFTENED=<recipe> Vorbis comment. A file that
already carries the tag is skipped, so running the script twice changes nothing.
To change a recipe, restore the original file first and run the script again.

Needs ffmpeg/ffprobe on PATH and numpy. Writes mono 44.1 kHz Ogg Vorbis (q4).
"""
import argparse
import math
import subprocess
import sys
from pathlib import Path

import numpy as np

SR = 44100

# name -> (low-pass Hz or 0, fade-in ms or 0, max rise in dB per ms or 0)
HEEL = (0, 0, 3)  # soft-soled steps: only the heel click is taken off
RECIPES = {
    # canoe paddle: the splash take of the three keeps its body, loses the hiss and the slap
    "yard-paddle-2": (2500, 20, 0),
    # sprint start / skid / landing on sand: gravel scuffs, darkened to a soft brush
    "yard-scuff-0": (2500, 10, 3),
    "yard-scuff-1": (2000, 10, 3),
    # indoor sneaker steps and dock boot steps: the heel strike rises 3 dB/ms at most
    **{f"world-step-{i}": HEEL for i in range(5)},
    **{f"world-step-dock-{i}": HEEL for i in range(3)},
}


def recipe_tag(lp, att, rise):
    parts = [f"lp{lp}" if lp else "", f"att{att}" if att else "", f"rise{rise}" if rise else ""]
    return "+".join(p for p in parts if p)


def tags(path):
    """All Vorbis comments and container tags of a file, keys upper-cased."""
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "stream_tags:format_tags", "-of", "default=noprint_wrappers=1", str(path)],
        capture_output=True, text=True, check=True,
    ).stdout
    found = {}
    for line in out.splitlines():
        if "=" in line:
            k, v = line.split("=", 1)
            found[k.split(":")[-1].upper()] = v
    return found


def decode(path, lp):
    af = f"lowpass=f={lp}:poles=2" if lp else "anull"
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-nostdin", "-i", str(path), "-af", af, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
        capture_output=True, check=True,
    ).stdout
    return np.frombuffer(raw, dtype="<f4").astype(np.float64)


def _biquad_mag2(b, a, f):
    z = np.exp(-2j * np.pi * f / SR)
    return np.abs((b[0] + b[1] * z + b[2] * z * z) / (a[0] + a[1] * z + a[2] * z * z)) ** 2


def _kweight_mag2(f):
    # BS.1770 K-weighting at 44.1 kHz: high shelf (+4 dB above ~1.5 kHz) and a 38 Hz high-pass
    A = 10 ** (4.0 / 40)
    w0 = 2 * math.pi * 1500.0 / SR
    al = math.sin(w0) / (2 / math.sqrt(2))
    c = math.cos(w0)
    b = [A * ((A + 1) + (A - 1) * c + 2 * math.sqrt(A) * al), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - 2 * math.sqrt(A) * al)]
    a = [(A + 1) - (A - 1) * c + 2 * math.sqrt(A) * al, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - 2 * math.sqrt(A) * al]
    w0 = 2 * math.pi * 38.0 / SR
    al = math.sin(w0) / (2 * 0.5)
    c = math.cos(w0)
    b2 = [(1 + c) / 2, -(1 + c), (1 + c) / 2]
    a2 = [1 + al, -2 * c, 1 - al]
    return _biquad_mag2(b, a, f) * _biquad_mag2(b2, a2, f)


def loudness_max(x):
    """Max K-weighted power over 100 ms windows (10 ms hop), in LUFS-like dB."""
    n = len(x)
    X = np.fft.rfft(x, 2 * n)
    k = np.fft.irfft(X * np.sqrt(_kweight_mag2(np.fft.rfftfreq(2 * n, 1 / SR))), 2 * n)[:n]
    w, hop = int(0.1 * SR), int(0.01 * SR)
    c = np.concatenate([[0.0], np.cumsum(k * k)])
    if n <= w:
        return -0.691 + 10 * math.log10(c[-1] / w + 1e-20)
    i = np.arange(0, n - w + 1, hop)
    return -0.691 + 10 * math.log10(float(((c[i + w] - c[i]) / w).max()) + 1e-20)


def limit_rise(x, db_per_ms, floor_db=-45.0, release_ms=40.0):
    """Transient softener. A peak follower (instant rise, release_ms fall) tracks the level;
    a copy of it may rise at most db_per_ms. The gain is the ratio of the two, so a click
    that jumps 20 dB in a fraction of a millisecond is held down and let up over several
    ms, while the slower body of the sound passes untouched. The gain is applied half a
    millisecond early (running minimum) and smoothed, so it does not crackle."""
    a = np.abs(x)
    fall = 10 ** (-60 / 20 / (release_ms * SR / 1000))
    rise = 10 ** (db_per_ms / 20 / (SR / 1000))
    floor = a.max() * 10 ** (floor_db / 20)
    g = np.ones_like(a)
    env = 0.0
    held = floor
    for i, v in enumerate(a):
        env = max(v, env * fall)
        held = min(env, max(held, floor) * rise)
        if env > 0:
            g[i] = held / env
    k = int(0.0005 * SR)
    win = 2 * k + 1
    g = np.lib.stride_tricks.sliding_window_view(np.pad(g, (k, k), mode="edge"), win).min(axis=1)
    g = np.convolve(np.pad(g, (k, k), mode="edge"), np.ones(win) / win, mode="valid")
    return x * g


def soften(x, att_ms):
    """Silence the pre-roll below -30 dB of the peak, then fade in over att_ms from the onset."""
    y = x.copy()
    win = int(0.001 * SR)
    env = np.sqrt(np.convolve(y * y, np.ones(win) / win, mode="same") + 1e-20)
    on = max(0, int(np.argmax(env >= env.max() * 10 ** (-30 / 20))) - int(0.002 * SR))
    a = int(att_ms / 1000 * SR)
    y[:on] = 0
    ramp = np.sin(np.linspace(0, np.pi / 2, a)) ** 2
    seg = y[on:on + a]
    seg *= ramp[: len(seg)]
    return y


def encode(y, path, recipe):
    tmp = path.with_suffix(".tmp.ogg")
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-",
         "-c:a", "libvorbis", "-q:a", "4", "-metadata", f"SOFTENED={recipe}", str(tmp)],
        input=y.astype("<f4").tobytes(), check=True,
    )
    tmp.replace(path)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--dir", default="public/assets/sfx")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    root = Path(args.dir)
    for name, (lp, att, rise) in RECIPES.items():
        path = root / f"{name}.ogg"
        if not path.exists():
            print(f"{name}: missing, skipped")
            continue
        recipe = recipe_tag(lp, att, rise)
        done = tags(path).get("SOFTENED")
        if done:
            note = "" if done == recipe else f" (recipe is now {recipe}: restore the original to re-run)"
            print(f"{name}: already softened ({done}), left alone{note}")
            continue
        x0 = decode(path, 0)
        y = decode(path, lp)
        if att:
            y = soften(y, att)
        if rise:
            y = limit_rise(y, rise)
        g = 10 ** ((loudness_max(x0) - loudness_max(y)) / 20)
        g = min(g, 10 ** (-1 / 20) / (np.abs(y).max() + 1e-12))
        if args.dry_run:
            print(f"{name}: would apply {recipe}, gain {20 * math.log10(g):+.1f} dB")
            continue
        encode(y * g, path, recipe)
        print(f"{name}: {recipe}, gain {20 * math.log10(g):+.1f} dB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
