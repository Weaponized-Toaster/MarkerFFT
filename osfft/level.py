"""
Step 4b: make the whole song as loud as the original.

The markers only hold the shape of the sound. What they add up to is far quieter than
the original, so the rest of the loudness comes from the note volumes, then the song
volume, and only if that isn't enough from the markers themselves. OS plays any value,
but we stay within what its editor allows.
"""
import numpy as np

from . import osmodel as om


def played_power(markers, n_ticks, sr):
    """Average power (left + right) OS plays these markers at, with all other volumes at 1."""
    points = {}
    for m in markers:
        if m["setting"] == om.SET_VOLUME:
            points.setdefault(m["instrument"], []).append((m["time"], m["value"], m["blend"]))
    f = np.linspace(0, sr / 2, 8192)
    unit = {om.instrument_id(c): 0.5 for c in om.SINE_CLONES}       # a sine at volume 1
    for (fc, q), pair in zip(om.NOISE_BANDS, om.NOISE_CLONES):
        for c in pair:
            unit[om.instrument_id(c)] = om.NOISE_POWER * om.bandpass_power(f, fc, q, sr).mean()
    total = 0.0
    for inst, rows in points.items():
        t, v, blend = (np.array(x) for x in zip(*rows, (n_ticks, rows[-1][1], True)))
        a, b = v[:-1], np.where(blend[1:], v[1:], v[:-1])           # a straight line, or hold and step
        total += unit[inst] * float(((a * a + a * b + b * b) / 3 * np.diff(t)).sum())
    return total * om.INSTRUMENT_GAIN ** 2 / max(n_ticks, 1)


def match_level(y, markers, n_ticks, cfg, log=print):
    """Return (note volume, song volume). Raises the markers too if those two aren't enough."""
    have = float((y.astype(np.float64) ** 2).sum(0).mean())
    ours = played_power(markers, n_ticks, cfg.sr)
    if not have or not ours:
        return 1.0, 1.0
    gain = cfg.loudness * np.sqrt(have / ours)
    note = min(gain, om.MAX_NOTE_VOLUME)
    song = min(max(gain / note, 1.0), om.MAX_SONG_VOLUME) if note else 1.0
    rest = gain / (note * song) if note else 1.0
    if rest > 1.001:
        rows = [m for m in markers if m["setting"] == om.SET_VOLUME]
        loudest = max(m["value"] for m in rows)
        for m in rows:
            m["value"] = round(min(m["value"] * rest, om.MAX_VOLUME), 4)
        if loudest * rest > 1.5 * om.MAX_VOLUME:
            log("      This is as loud as OS goes; the loudest parts may be a bit quieter than asked for.")
    log(f"      Loudness: note volume {note:.2f}, song volume {song:.2f}")
    return round(float(note), 4), round(float(song), 4)
