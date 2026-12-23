"""Runs the steps in order."""
import math

import numpy as np

from . import osmodel as om
from .audio import load_stereo
from .export import build_song
from .markers import fit_marker_budget
from .hits import find_hits
from .level import match_level
from .loudness import match_loudness
from .noise import noise_volumes
from .spectrum import find_peaks
from .tracking import assign_voices, build_partials, limit_polyphony, place_in_stereo


def analyse(y, cfg, n_frames):
    """Stereo audio -> (partials per sine voice, noise settings)."""
    fps = om.ticks_per_second(cfg.bpm) * cfg.subticks
    hits = find_hits(y, cfg.sr, cfg.hit_strictness) if cfg.split_at_hits else None
    partials = place_in_stereo(build_partials(find_peaks(y, cfg, fps, n_frames, hits), cfg), cfg)
    partials = limit_polyphony(partials, n_frames, cfg)
    voices = assign_voices(partials, [om.clone_hz(c) for c in om.SINE_CLONES[:cfg.sine_voices]], cfg.subticks)
    if cfg.sine_fill:
        match_loudness(y, voices, cfg, fps, n_frames)
    noise = noise_volumes(y, voices, cfg, fps, n_frames, hits) if cfg.use_noise else None
    return voices, noise


def convert(y, cfg, source="", log=print):
    """(2, samples) audio -> the song dict that gets written out."""
    n_ticks = math.ceil(y.shape[1] / cfg.sr * om.ticks_per_second(cfg.bpm))
    n_frames = n_ticks * cfg.subticks
    log(f"[1/3] Finding pitches, partials and noise ({n_ticks:,} ticks)...")
    voices, noise = analyse(y, cfg, n_frames)
    loudest = np.zeros(n_frames)
    for p in (p for v in voices for p in v):
        np.maximum.at(loudest, np.arange(p.start, p.end), p.amp)
    scale = cfg.target_volume / max(float(np.percentile(loudest, 99.5)), 1e-6)
    log("[2/3] Building markers...")
    markers = fit_marker_budget(voices, noise, scale, n_frames, cfg, log)
    log(f"      {len(markers):,} markers")
    note_volume, song_volume = match_level(y, markers, n_ticks, cfg, log)
    return build_song(source, markers, n_ticks, cfg, note_volume, song_volume)


def convert_file(path, cfg, log=print):
    return convert(load_stereo(path, cfg.sr), cfg, path, log)
