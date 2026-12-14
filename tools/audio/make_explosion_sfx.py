"""Shell bursts and a wreck going up, cut from the explosion compilation the
user supplied on 2026-12-12 ("40 Free Explosion Sound Effects | No Visuals |
Pure Sound Only", https://www.youtube.com/watch?v=T48NsfdOzfw).

    python3 tools/audio/make_explosion_sfx.py <compilation.mp3>

The takes were chosen by measurement, not by ear: a near-instant attack, a
crack above 1.5 kHz on top of a heavy low end, then one to two seconds of
body rolling away. The wreck is a long take that stays loud for seconds.
Each is cut a moment before its onset, high-passed at 28 Hz (inaudible
rumble only eats headroom), faded out, peak-normalised to -2 dBFS (the
source is brick-wall limited, so MP3 decoding overshoots full scale by up to
2 dB) and written as 192 kbps MP3 into public/audio. The game raises them
back to about the synthesized blasts' loudness (preferGain 2.5 for the
shells, 1.7 for the wreck, in web/tank-battle-audio.ts).
"""

import os
import subprocess
import sys
import tempfile

import numpy as np
from scipy import signal

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "public", "audio")
SR = 44100

# (file, where the take starts in the compilation, seconds kept, fade-out)
TAKES = [
    ("explosion-shell-1.mp3", 6.15, 2.9, 0.7),  # 0:06, the punchiest
    ("explosion-shell-2.mp3", 10.02, 2.6, 0.7),  # 0:10, bassier
    ("explosion-shell-3.mp3", 18.22, 1.8, 0.5),  # 0:18, short and sharp
    ("explosion-wreck.mp3", 304.13, 6.0, 1.6),  # 5:04, a long roar
]


def decode(path):
    raw = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", path, "-vn",
         "-ac", "2", "-ar", str(SR), "-f", "f32le", "-"],
        check=True, capture_output=True,
    ).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2)


def onset(audio, around):
    """First 5 ms block within 1 s of `around` that reaches -30 dB of the take's peak."""
    start = int(around * SR) - SR // 2
    window = np.abs(audio[max(0, start):start + 3 * SR]).max(axis=1)
    peak = window.max()
    blocks = window[: len(window) // 220 * 220].reshape(-1, 220).max(axis=1)
    first = int(np.argmax(blocks > peak * 10 ** (-30 / 20)))
    return max(0, start) + first * 220


def cut(audio, at, keep, fade):
    begin = max(0, at - int(0.02 * SR))
    take = audio[begin:begin + int(keep * SR)].astype(np.float64)
    sos = signal.butter(2, 28, btype="highpass", fs=SR, output="sos")
    take = signal.sosfilt(sos, take, axis=0)
    n = len(take)
    ramp = np.ones(n)
    ramp[: int(0.004 * SR)] = np.linspace(0, 1, int(0.004 * SR))
    f = int(fade * SR)
    ramp[n - f:] *= np.cos(np.linspace(0, np.pi / 2, f)) ** 2
    take *= ramp[:, None]
    return (take / np.abs(take).max() * 0.8).astype(np.float32)


def encode(take, name):
    with tempfile.NamedTemporaryFile(suffix=".f32") as raw:
        take.tofile(raw.name)
        subprocess.run(
            ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "f32le",
             "-ar", str(SR), "-ac", "2", "-i", raw.name, "-c:a", "libmp3lame",
             "-b:a", "192k", os.path.join(OUT, name)],
            check=True,
        )


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    audio = decode(sys.argv[1])
    for name, where, keep, fade in TAKES:
        at = onset(audio, where)
        encode(cut(audio, at, keep, fade), name)
        print(f"{name}: from {at / SR:.2f} s, {keep} s", file=sys.stderr)


if __name__ == "__main__":
    main()
