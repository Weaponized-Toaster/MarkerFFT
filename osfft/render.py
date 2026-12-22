"""
Preview: play a result JSON the way Online Sequencer would and save a WAV.

    python -m osfft.render song_os_fft.json preview.wav
"""
import argparse
import json
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import soundfile as sf
from scipy.signal import lfilter

from . import osmodel as om


def automation(points, n, sr, tps, initial, glide=0.0):
    """Expand [(tick, value, blend), ...] into one value per sample."""
    if not points:
        return np.full(n, initial, np.float32)
    if points[0][0] == 0:           # a marker at the very start leaves no trace of the default
        initial = points[0][1]
    xs, ys = [0.0], [initial]
    last_t, last_v = 0.0, initial
    for tick, value, blend in points:
        t = tick / tps * sr
        if not blend:
            # Hold, then step. With glide, OS lands on the value slightly late and
            # interpolates from the last automation event rather than from "now".
            end = t + (glide * sr if float(tick).is_integer() else 0)
            start_v = last_v + (value - last_v) * ((t - last_t) / (end - last_t)) if glide and end > last_t else value
            xs += [t, t + 1e-3]
            ys += [last_v, start_v]
            t = max(end, t + 2e-3)
        xs.append(max(t, xs[-1]))
        ys.append(value)
        last_t, last_v = t, value
    return np.interp(np.arange(n), xs, ys).astype(np.float32)


def _voice(job):
    inst, note_type, gain, pts, n, sr, tps, seed = job
    vol = automation(pts.get(om.SET_VOLUME, []), n, sr, tps, 1.0)
    if not np.any(vol):
        return None
    pan = automation(pts.get(om.SET_PAN, []), n, sr, tps, 0.0)
    if inst["isNoise"]:
        b, a = om.bandpass_coeffs(inst["filter"], inst["resonance"], sr)
        sig = lfilter(b, a, np.random.default_rng(seed).uniform(-1, 1, n))
    else:
        cents = automation(pts.get(om.SET_DETUNE, []), n, sr, tps, 0.0, om.DETUNE_GLIDE_SEC)
        hz = om.note_hz(note_type) * np.exp2(cents.astype(np.float64) / 1200.0)
        sig = np.sin(2 * np.pi * np.cumsum(hz) / sr)
        sig[hz >= sr / 2] = 0
    sig = sig * vol * gain * om.INSTRUMENT_GAIN
    angle = (np.clip(pan, -1, 1) + 1) * np.pi / 4
    return np.stack([sig * np.cos(angle), sig * np.sin(angle)]).astype(np.float32)


def render(data, sr=44100, seconds=None, workers=8):
    tps = om.ticks_per_second(data["meta"]["bpm"])
    n = int((seconds or data["meta"]["totalTicks"] / tps) * sr)
    limit = n / sr * tps + 1
    pts = {i["id"]: {} for i in data["instruments"]}
    for m in data["markers"]:
        if m["time"] <= limit and m["instrument"] in pts:
            pts[m["instrument"]].setdefault(m["setting"], []).append((m["time"], m["value"], m["blend"]))
    notes = {x["instrument"]: x for x in data["notes"]}
    song = data["meta"].get("volume", 1.0)
    jobs = [(i, notes[i["id"]]["type"], notes[i["id"]]["volume"] * song, pts[i["id"]], n, sr, tps, k) for k, i in enumerate(data["instruments"])]
    out = np.zeros((2, n), np.float32)
    with ThreadPoolExecutor(workers) as ex:
        for y in ex.map(_voice, jobs):
            if y is not None:
                out += y
    return np.clip(out, -1, 1)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("json")
    p.add_argument("wav")
    p.add_argument("--seconds", type=float)
    a = p.parse_args()
    with open(a.json, encoding="utf-8") as f:
        data = json.load(f)
    sf.write(a.wav, render(data, seconds=a.seconds).T, 44100)
    print("Wrote", a.wav)


if __name__ == "__main__":
    main()
