"""Cut the crew's engine and M2 recordings into the game's sample files.

Sources (supplied by the team, not committed):
  WWII_Sherman_tank_engine_startup.mp3        (43.7 s)
  Ma_Deuce_M2HB_.50_Cal_BMG_Belt-Fed_Full_Auto.mp3 (68.2 s)

Cut points were chosen by ear-free analysis of the loudness and pitch tracks
(see docs/tank-effects.md): the engine catches at 4.5 s and idles until 14 s,
revs from 21 s and is steady near 114 Hz firing pitch by 24.4 s; the M2 is
charged twice at 0.4-1.9 s, then fires a burst of 18 rounds from 4.50 s and
one of 9 from 7.92 s, about 0.142 s apart, and rings out to the ambience by
10.3 s.

The M2 burst becomes one stereo WAV of one-cycle slices (each round's report
plus the echo of the rounds before it, cut just before the next round), the
burst's first round, and the ring-out after its last; the slice table goes
into public/audio/manifest.json as "m2Burst". The game plays one slice per
round on the gun's own cadence and lets the ring-out follow the last.

python3 tools/audio/make_recorded_sfx.py ENGINE.mp3 M2.mp3  ->  public/audio/*
"""

import json
import os
import subprocess
import sys
import wave

import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "public", "audio")
SR = 44100


def decode(path, channels=1):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", str(channels), "-ar", str(SR), "-f", "s16le", "-"],
                         check=True, capture_output=True).stdout
    a = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768
    return a if channels == 1 else a.reshape(-1, channels)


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


def onsets(stereo, t0, t1, period=0.142):
    """Each round's report: where the 1.5-8 kHz envelope starts its climb to a peak."""
    mono = stereo.mean(axis=1)
    seg = mono[int(t0 * SR):int(t1 * SR)]
    spec = np.fft.rfft(seg)
    freq = np.fft.rfftfreq(len(seg), 1 / SR)
    spec[(freq < 1500) | (freq > 8000)] = 0
    env = np.convolve(np.abs(np.fft.irfft(spec, len(seg))), np.ones(66) / 66, "same")
    gap = int(period * 0.7 * SR)
    peaks, taken = [], np.zeros(len(env), bool)
    for i in np.argsort(env)[::-1]:
        if env[i] < 0.45 * env.max():
            break
        if not taken[max(0, i - gap):i + gap].any():
            taken[i] = True
            peaks.append(i)
    out = []
    for p in sorted(peaks):
        j = p
        while j > 0 and env[j] > 0.3 * env[p] and p - j < int(0.02 * SR):
            j -= 1
        out.append(t0 + j / SR)
    return out


def m2_burst(m2, pre=0.004):
    """Slices of the two recorded bursts for round-by-round playback."""
    bursts = [onsets(m2, 4.3, 7.0), onsets(m2, 7.85, 9.1)]
    for b in bursts:
        print("burst", len(b), "rounds, mean period %.4f s" % np.mean(np.diff(b)))

    def piece(t0, t1, fade_in=0.0015, fade_out=0.0025):
        x = m2[int(round(t0 * SR)):int(round(t1 * SR))].copy()
        k, j = int(fade_in * SR), int(fade_out * SR)
        x[:k] *= np.linspace(0, 1, k)[:, None]
        x[-j:] *= np.linspace(1, 0, j)[:, None]
        return x

    # match the quieter first burst to the second, round for round
    def peak(b):
        return np.median([np.abs(m2[int(t * SR):int((t + 0.03) * SR)]).max() for t in b])

    match = peak(bursts[1]) / peak(bursts[0])
    first = piece(bursts[0][0] - pre, bursts[0][1] - pre) * match
    mids = [piece(a - pre, b - pre) * (match if n == 0 else 1.0)
            for n, burst in enumerate(bursts) for a, b in zip(burst[1:-1], burst[2:])]
    last = bursts[1][-1]
    tail = piece(last + np.mean(np.diff(bursts[1])) - pre, 10.3, fade_out=0.3)
    gap = np.zeros((int(0.01 * SR), 2), np.float32)
    parts, table, at = [], {"first": None, "mid": [], "tail": None}, 0.0
    for kind, x in [("first", first)] + [("mid", x) for x in mids] + [("tail", tail)]:
        entry = [round(at, 5), round(len(x) / SR, 5)]
        if kind == "mid":
            table["mid"].append(entry)
        else:
            table[kind] = entry
        parts += [x, gap]
        at += (len(x) + len(gap)) / SR
    pcm = np.concatenate(parts)
    pcm *= 10 ** (-1 / 20) / np.abs(pcm).max()
    with wave.open(os.path.join(OUT, "mg-burst.wav"), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((np.clip(pcm, -1, 1) * 32767).astype(np.int16).tobytes())
    return {"file": "mg-burst.wav", **table}


def loop(a, t0, length, overlap):
    """A seamless loop: the start is cross-faded with what follows the end."""
    n, k = int(length * SR), int(overlap * SR)
    seg = cut(a, t0, t0 + length + overlap)
    out = seg[:n].copy()
    ramp = np.sin(np.linspace(0, np.pi / 2, k)) ** 2
    out[:k] = seg[:k] * ramp + seg[n:n + k] * (1 - ramp)
    return out


def main():
    engine, m2 = decode(sys.argv[1]), decode(sys.argv[2])
    os.makedirs(OUT, exist_ok=True)
    # Engine: start-up (crank, catch, rough idle), the run up to cruising, and a loop of the cruise.
    start = level(fades(cut(engine, 3.0, 14.0), 0.25, 0.6), rms_db=-18)
    drive = level(fades(cut(engine, 15.0, 27.0), 0.15, 0.4), rms_db=-18)
    run = level(loop(engine, 24.4, 2.6, 0.35), rms_db=-18)
    mp3(start, "engine-start.mp3", 128)
    mp3(drive, "engine-drive.mp3", 128)
    wav(run, "engine-run.wav")  # WAV: MP3 padding would click at the loop point
    # M2: both pulls of the retracting slide, and the burst sliced round by round (stereo).
    mp3(level(fades(cut(m2, 0.38, 1.9), 0.01, 0.06), peak_db=-3), "mg-charge.mp3")
    burst = m2_burst(decode(sys.argv[2], 2))
    path = os.path.join(OUT, "manifest.json")
    manifest = json.load(open(path))
    manifest["samples"] = {k: v for k, v in manifest["samples"].items() if not k.startswith("mg-shot")}
    manifest["m2Burst"] = burst
    with open(path, "w") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)
        f.write("\n")
    for name in sorted(os.listdir(OUT)):
        if name.startswith(("engine-", "mg-")):
            print(name, os.path.getsize(os.path.join(OUT, name)))


if __name__ == "__main__":
    main()
