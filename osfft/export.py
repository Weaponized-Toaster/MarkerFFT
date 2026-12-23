"""Step 5: the instruments, the held notes, and an optional JSON copy."""
import json

from . import osmodel as om


def parse_hex(text, default):
    s = (text or "").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    try:
        if len(s) == 6:
            return tuple(int(s[i:i + 2], 16) for i in (0, 2, 4))
    except ValueError:
        pass
    return default


def voice_color(rgb, i, total, gradient):
    k = 0.25 + 0.75 * i / (total - 1) if gradient else 1.0
    r, g, b = (int(round(c * k)) for c in rgb)
    return (0xFF << 24) | (r << 16) | (g << 8) | b


def build_song(source, markers, n_ticks, cfg, note_volume=1.0, song_volume=1.0):
    sine_rgb = parse_hex(cfg.sine_color, (255, 255, 255))
    noise_rgb = parse_hex(cfg.noise_color, (255, 59, 48))
    instruments, notes = [], []
    if cfg.fast_graphics:           # less lag, and no volume line on every note
        markers = [{"time": 0, "setting": om.SET_FAST_GRAPHICS, "instrument": 0, "value": 1.0, "blend": False}] + markers
    used = set(om.used_clones(cfg))
    for bank, name in enumerate("AB"):
        for v in range(om.VOICES_PER_BANK):
            if bank * om.VOICES_PER_BANK + v not in used:
                continue
            noise = v >= om.NUM_SINES
            iid = om.instrument_id(bank * om.VOICES_PER_BANK + v)
            fc, q = om.NOISE_BANDS[v - om.NUM_SINES] if noise else (20000.0, 0.0)
            color = (voice_color(noise_rgb, v - om.NUM_SINES, om.NUM_NOISE, cfg.gradients) if noise
                     else voice_color(sine_rgb, v, om.NUM_SINES, cfg.gradients))
            instruments.append({"id": iid, "bank": name, "isNoise": noise,
                                "synthType": 4 if noise else 0, "filter": fc, "resonance": q,
                                "filterType": 2 if noise else 0, "color": color})
            notes.append({"type": om.FIRST_NOTE_TYPE + v, "time": 0, "length": n_ticks,
                          "instrument": iid, "volume": note_volume})
    return {"meta": {"sourceFile": source, "bpm": cfg.bpm, "ticksPerBeat": 4, "totalTicks": n_ticks, "volume": song_volume,
                     "numNotes": len(notes), "numMarkers": len(markers)},
            "instruments": instruments, "notes": notes, "markers": markers}


def write_json(song, path):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(song, f)
