#!/usr/bin/env python3
"""Builds the game's seven sound effects (src/client/sounds/*.mp3) from source WAVs.

    python3 tools/build-sounds.py [source_dir]

source_dir defaults to tools/sound-src (git-ignored: the originals are
third-party files, so they stay out of the public repository). Needs
ffmpeg with libmp3lame, Python 3 and numpy.

Each clip is: decoded to mono, trimmed to its audible part, shaped (fades,
and for `miss` a falling pitch), levelled so the set sits together and no
clip is louder than the "Bullseye" payoff, then encoded as a small MP3.
To change which source plays for which moment, edit CLIPS below and rerun.
src/client/sound.ts holds the other half: which clip plays when.
"""
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "src" / "client" / "sounds"
SR = 44100
BITRATE = "64k"
PEAK_CEILING_DB = -1.0
BUDGET_BYTES = 80_000  # the whole set; sound.ts promises "about 60 KB"

# name: the moment it plays.
#   src      source WAV file name (in source_dir)
#   max_ms   longest the clip may run; the audible tail is also auto-trimmed
#   fade_ms  fade-out at the end, so nothing clicks
#   rms_db   target loudness (RMS of the clip, dBFS); quieter for the
#            frequent sounds, louder for the payoff
#   fall     optional: play back slower and slower, so the pitch sags
CLIPS = {
    "lock": dict(src="mixkit-fast-sci-fi-bleep-903.wav", max_ms=230, fade_ms=40, rms_db=-24),
    "confirm": dict(src="mixkit-ui-zoom-out-2619.wav", max_ms=520, fade_ms=120, rms_db=-23),
    "revealIntro": dict(src="mixkit-interface-hint-notification-911.wav", max_ms=900, fade_ms=250, rms_db=-24),
    "beatStart": dict(src="mixkit-sci-fi-interface-zoom-890.wav", max_ms=600, fade_ms=150, rms_db=-26),
    "great": dict(src="mixkit-sci-fi-confirmation-914.wav", max_ms=1000, fade_ms=200, rms_db=-19),
    "good": dict(src="mixkit-sci-fi-positive-notification-266.wav", max_ms=900, fade_ms=250, rms_db=-21),
    "miss": dict(src="mixkit-futuristic-robotic-fast-sweep-171.wav", max_ms=1100, fade_ms=250, rms_db=-23, fall=(0.9, 0.45)),
}

ONSET_DB = -45.0  # the clip starts where it first rises within this of its peak
TAIL_DB = -40.0  # and ends where it last stays above this
PRE_ROLL_MS = 3


def db(x: float) -> float:
    return 20 * np.log10(max(float(x), 1e-9))


def decode(path: Path) -> np.ndarray:
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
        capture_output=True,
        check=True,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32).astype(np.float64)


def envelope(x: np.ndarray, win_ms: float = 5.0) -> np.ndarray:
    win = max(1, int(SR * win_ms / 1000))
    return np.sqrt(np.convolve(x**2, np.ones(win) / win, mode="same"))


def audible(x: np.ndarray) -> np.ndarray:
    """Cut the silence before the sound and the inaudible tail after it."""
    env = envelope(x)
    peak = env.max()
    loud = np.where(env > peak * 10 ** (ONSET_DB / 20))[0]
    start = max(0, int(loud[0]) - int(SR * PRE_ROLL_MS / 1000))
    keep = np.where(env > peak * 10 ** (TAIL_DB / 20))[0]
    return x[start : int(keep[-1]) + 1]


def sag(x: np.ndarray, rate_from: float, rate_to: float) -> np.ndarray:
    """Varispeed: read the clip at a rate that falls from rate_from to rate_to,
    so the pitch glides down and the sound slows, like something deflating."""
    # Output length n solves: sum of rates over n samples == len(x).
    mean_rate = (rate_from + rate_to) / 2
    n = int(len(x) / mean_rate)
    rates = np.linspace(rate_from, rate_to, n)
    pos = np.cumsum(rates)
    pos = pos[pos < len(x) - 1]
    return np.interp(pos, np.arange(len(x)), x)


def soften(x: np.ndarray, cutoff_hz: float) -> np.ndarray:
    """A gentle one-pole low-pass, applied twice."""
    a = np.exp(-2 * np.pi * cutoff_hz / SR)
    for _ in range(2):
        y = np.empty_like(x)
        acc = 0.0
        for i, v in enumerate(x):
            acc = (1 - a) * v + a * acc
            y[i] = acc
        x = y
    return x


def build_clip(spec: dict, source_dir: Path) -> np.ndarray:
    x = decode(source_dir / spec["src"])
    x = x - x.mean()
    x = audible(x)
    if "fall" in spec:
        x = sag(x, *spec["fall"])
        x = soften(x, 5500)
        x = audible(x)
    x = x[: int(SR * spec["max_ms"] / 1000)]
    fade_out = min(len(x) // 2, int(SR * spec["fade_ms"] / 1000))
    fade_in = int(SR * 0.002)
    x = x.copy()
    x[:fade_in] *= np.linspace(0, 1, fade_in)
    x[len(x) - fade_out :] *= np.cos(np.linspace(0, np.pi / 2, fade_out)) ** 2
    # Level to the target RMS, then never let the peak pass the ceiling.
    rms = np.sqrt(np.mean(x**2))
    x = x * 10 ** ((spec["rms_db"] - db(rms)) / 20)
    peak = np.abs(x).max()
    ceiling = 10 ** (PEAK_CEILING_DB / 20)
    if peak > ceiling:
        x = x * (ceiling / peak)
    return x


def encode(x: np.ndarray, path: Path) -> None:
    with tempfile.NamedTemporaryFile(suffix=".f32") as tmp:
        tmp.write(x.astype(np.float32).tobytes())
        tmp.flush()
        subprocess.run(
            [
                "ffmpeg", "-v", "error", "-y",
                "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", tmp.name,
                "-codec:a", "libmp3lame", "-b:a", BITRATE, "-ac", "1",
                "-map_metadata", "-1", "-id3v2_version", "0",
                str(path),
            ],
            check=True,
        )


def main() -> int:
    source_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "tools" / "sound-src"
    missing = [s["src"] for s in CLIPS.values() if not (source_dir / s["src"]).exists()]
    if missing:
        print(f"Missing in {source_dir}:\n  " + "\n  ".join(missing), file=sys.stderr)
        return 1
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    total = 0
    print(f"{'clip':<12}{'length':>8}{'size':>9}{'rms':>8}{'peak':>8}")
    for name, spec in CLIPS.items():
        x = build_clip(spec, source_dir)
        out = OUT_DIR / f"{name}.mp3"
        encode(x, out)
        size = out.stat().st_size
        total += size
        rms = db(np.sqrt(np.mean(x**2)))
        print(f"{name:<12}{len(x) / SR * 1000:>6.0f}ms{size:>8}B{rms:>7.1f}{db(np.abs(x).max()):>8.1f}")
    print(f"{'total':<12}{'':>8}{total:>8}B")
    if total > BUDGET_BYTES:
        print(f"Over the {BUDGET_BYTES} byte budget.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
