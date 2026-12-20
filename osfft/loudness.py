"""
Step 2b: match the sines' loudness to the original, band by band.

With a limited number of voices some quiet partials get dropped. Their energy is given back to
the neighbours that did get a voice, so no part of the sound ends up too quiet.
"""
import numpy as np
from scipy.ndimage import uniform_filter1d

from .spectrum import band_edges, stft_power


def match_loudness(y, voices, cfg, fps, n_frames):
    sr, size = cfg.sr, 2048
    edges = band_edges(sr)
    win = np.hanning(size)
    f = np.fft.rfftfreq(size, 1 / sr)
    which = np.searchsorted(edges, f, side="right") - 1
    mat = (which[:, None] == np.arange(len(edges) - 1)).astype(float)
    centres = np.round(np.arange(n_frames) * sr / fps).astype(int)
    have = np.zeros((n_frames, len(edges) - 1))
    for i, p in ((i, p) for ch in y for i, p in stft_power(ch, centres, win, size)):
        have[i:i + len(p)] += p @ mat * (2.0 / (size * np.sum(win ** 2)))
    ours = np.zeros_like(have)
    parts = [p for v in voices for p in v]
    for p in parts:
        b = np.searchsorted(edges, p.freq, side="right") - 1
        np.add.at(ours, (np.arange(p.start, p.end), b), 0.5 * p.amp ** 2)
    # Average over ~150 ms: this fixes the balance, not the attacks.
    n = max(1, int(0.15 * fps))
    have, ours = (np.maximum(uniform_filter1d(x, n, axis=0, mode="constant"), 0) for x in (have, ours))
    gain = np.clip(np.sqrt((have + 1e-12) / (ours + 1e-12)), 0.7, 1.6) ** cfg.sine_fill
    mid = 0.5 * (edges[1:] + edges[:-1])
    for p in parts:
        t = np.arange(p.start, p.end)
        hi = np.clip(np.searchsorted(mid, p.freq), 1, len(mid) - 1)
        k = np.clip((p.freq - mid[hi - 1]) / (mid[hi] - mid[hi - 1]), 0, 1)
        p.amp = p.amp * (gain[t, hi - 1] * (1 - k) + gain[t, hi] * k)
