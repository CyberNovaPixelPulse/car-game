"""Cut the crew's engine and M2 recordings into the game's sample files.

Sources (supplied by the team, not committed):
  WWII_Sherman_tank_engine_startup.mp3        (43.7 s)
  Ma_Deuce_M2HB_.50_Cal_BMG_Belt-Fed_Full_Auto.mp3 (68.2 s)

Cut points were chosen by ear-free analysis of the loudness and pitch tracks
(see docs/tank-effects.md): the engine catches at 4.5 s and idles until 14 s,
revs from 21 s and is steady near 114 Hz firing pitch by 24.4 s; the M2 is
charged twice at 0.4-1.9 s, and each burst's last round (9.05 s, 15.98 s,
21.24 s) rings out cleanly into silence.

python3 tools/audio/make_recorded_sfx.py ENGINE.mp3 M2.mp3  ->  public/audio/*
"""

import os
import subprocess
import sys
import wave

import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "public", "audio")
SR = 44100


def decode(path):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(SR), "-f", "s16le", "-"],
                         check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768


def cut(a, t0, t1):
    return a[int(t0 * SR):int(t1 * SR)].copy()


def fades(x, fade_in=0.0, fade_out=0.0):
    n = len(x)
    if fade_in:
        k = int(fade_in * SR)
        x[:k] *= np.linspace(0, 1, k) ** 2
    if fade_out:
        k = int(fade_out * SR)
        x[n - k:] *= np.linspace(1, 0, k) ** 2
    return x


def level(x, peak_db=-1.0, rms_db=None):
    if rms_db is not None:
        x = x * (10 ** (rms_db / 20) / max(1e-9, np.sqrt(np.mean(x * x))))
    peak = np.max(np.abs(x))
    limit = 10 ** (peak_db / 20)
    return x * min(1.0, limit / max(peak, 1e-9))


def mp3(x, name, kbps=160):
    pcm = (np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes()
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ar", str(SR), "-ac", "1", "-i", "-",
                    "-codec:a", "libmp3lame", "-b:a", f"{kbps}k", os.path.join(OUT, name)], input=pcm, check=True)


def wav(x, name, rate=SR):
    if rate != SR:
        idx = np.arange(0, len(x), SR / rate)
        x = np.interp(idx, np.arange(len(x)), x)
    with wave.open(os.path.join(OUT, name), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())


def loop(a, t0, length, overlap):
    """A seamless loop: the start is cross-faded with what follows the end."""
    n, k = int(length * SR), int(overlap * SR)
    seg = cut(a, t0, t0 + length + overlap)
    out = seg[:n].copy()
    ramp = np.sin(np.linspace(0, np.pi / 2, k)) ** 2
    out[:k] = seg[:k] * ramp + seg[n:n + k] * (1 - ramp)
    return out


def main():
    engine, m2 = (decode(p) for p in sys.argv[1:3])
    os.makedirs(OUT, exist_ok=True)
    # Engine: start-up (crank, catch, rough idle), the run up to cruising, and a loop of the cruise.
    start = level(fades(cut(engine, 3.0, 14.0), 0.25, 0.6), rms_db=-18)
    drive = level(fades(cut(engine, 15.0, 27.0), 0.15, 0.4), rms_db=-18)
    run = level(loop(engine, 24.4, 2.6, 0.35), rms_db=-18)
    mp3(start, "engine-start.mp3", 128)
    mp3(drive, "engine-drive.mp3", 128)
    wav(run, "engine-run.wav")  # WAV: MP3 padding would click at the loop point
    # M2: both pulls of the retracting slide, and three single rounds with their ring-out.
    mp3(level(fades(cut(m2, 0.38, 1.9), 0.01, 0.06), peak_db=-3), "mg-charge.mp3")
    for i, (t, tail) in enumerate(((9.05, 0.6), (15.98, 0.6), (21.24, 0.32)), 1):
        mp3(level(fades(cut(m2, t - 0.004, t + tail), 0.002, 0.08), peak_db=-1), f"mg-shot-{i}.mp3")
    for name in sorted(os.listdir(OUT)):
        if name.startswith(("engine-", "mg-")):
            print(name, os.path.getsize(os.path.join(OUT, name)))


if __name__ == "__main__":
    main()
