"""
Step 1: find the pitches (spectral peaks) at every tick.

A long window is needed to tell pitches apart, but it also smears every hit over
its whole length: the note fades in early and the attack goes soft. To undo that,
we measure the real loudness curve of each frequency band with a SHORT window,
compare it with what the long window saw, and scale the peaks by the difference.
"""
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from numba import njit
from scipy.ndimage import convolve1d

from .hits import clear_of_hits

WINDOWS = ["Hann", "Hamming", "Bartlett", "Blackman", "Paulstretch", "None"]


def get_window(name, size):
    n = np.arange(size)
    x = 2.0 * n / (size - 1) - 1.0
    return {
        "hann": lambda: 0.5 + 0.5 * np.cos(np.pi * x),
        "hamming": lambda: 0.54 + 0.46 * np.cos(np.pi * x),
        "bartlett": lambda: 1.0 - np.abs(x),
        "blackman": lambda: np.blackman(size),
        "paulstretch": lambda: np.maximum(0.0, 1.0 - x * x) ** 1.25,
        "none": lambda: np.ones(size),
    }[name.lower()]()


def stft(y, centres, win, n_fft, chunk=512):
    """Yield (first frame index, complex spectra) with windows centred on `centres`."""
    half = len(win) // 2
    centres = np.maximum(centres, 0)
    padded = np.pad(y, (half, len(win) + int(max(0, centres.max() - len(y))) + 1))
    for i in range(0, len(centres), chunk):
        idx = centres[i:i + chunk, None] + np.arange(len(win))
        yield i, np.fft.rfft(padded[idx] * win, n_fft)


def stft_power(y, centres, win, n_fft):
    for i, z in stft(y, centres, win, n_fft):
        yield i, np.abs(z) ** 2


def band_edges(sr):
    """Roughly third-octave bands, wider at the bottom."""
    e = [0.0, 150.0, 300.0, 450.0, 600.0]
    while e[-1] * 1.3 < sr / 2:
        e.append(e[-1] * 1.3)
    return np.array(e + [sr / 2])


def envelope_gain(y, sr, fps, n_frames, long_win, long_centres, sizes, hits=None):
    """
    gain[frame, band]: amplitude at this instant / what the long window reports.
    """
    over = 4                        # points per frame on the fine curve
    edges = band_edges(sr)
    fine = np.round(np.arange(n_frames * over) * sr / (fps * over)).astype(int)
    here = np.round(np.arange(n_frames) * sr / fps).astype(int)
    curve = np.zeros((len(fine), len(edges) - 1))
    now = np.zeros((n_frames, len(edges) - 1))
    n_fft = 2048
    f = np.fft.rfftfreq(n_fft, 1 / sr)
    # Low bands need a slightly longer "short" window to contain a full cycle.
    for (lo, hi), size in zip(((0, 600), (600, 2500), (2500, sr)), sizes):
        win = np.hanning(size)
        use = [b for b in range(len(edges) - 1) if lo <= edges[b] < hi]
        mat = np.stack([(f >= edges[b]) & (f < edges[b + 1]) for b in use], 1).astype(float)
        for i, p in stft_power(y, fine, win, n_fft):
            curve[i:i + len(p), use] = p @ mat
        for i, p in stft_power(y, clear_of_hits(here, size, hits), win, n_fft):
            now[i:i + len(p), use] = p @ mat
    hop = sr / (fps * over)
    half = int(len(long_win) / 2 / hop)
    pos = np.arange(-half, half + 1) * hop + (len(long_win) - 1) / 2
    k = np.interp(pos, np.arange(len(long_win)), long_win, left=0, right=0)
    # The long window averages amplitude with weight w, so smooth amplitude the same way.
    curve, now = np.sqrt(curve), np.sqrt(now)
    smooth = convolve1d(curve, k / k.sum(), axis=0, mode="constant")
    smooth = smooth[np.clip(np.round(long_centres / hop).astype(int), 0, len(fine) - 1)]
    eps = curve.max() * 1e-5 + 1e-12
    return np.clip((now + eps) / (smooth + eps), 0.03, 4.0), edges


@njit(cache=True)
def _pick(mag, lo_bin, hi_bin, floor, lobe, side):
    """Local maxima that aren't just a side lobe of a louder neighbour."""
    out_b, out_a = [], []
    for b in range(max(2, lo_bin), min(len(mag) - 2, hi_bin)):
        m = mag[b]
        if m < floor or m <= mag[b - 1] or m < mag[b + 1]:
            continue
        top = mag[max(0, b - lobe):b + lobe + 1].max()
        if m < top * side:
            continue
        x, y, z = np.log(mag[b - 1] + 1e-20), np.log(m), np.log(mag[b + 1] + 1e-20)
        d = x - 2 * y + z
        p = 0.5 * (x - z) / d if d < -1e-12 else 0.0
        out_b.append(b + p)
        out_a.append(np.exp(y - 0.25 * (x - z) * p))
    return np.array(out_b), np.array(out_a)


def _region_peaks(job):
    """Peaks of both ears together, for one frequency region."""
    y, cfg, fps, n_frames, floor, lo, hi, size, hits = job
    sr = cfg.sr
    centres = np.round(np.arange(n_frames) * sr / fps).astype(int)
    if size <= cfg.hit_window_max:
        centres = clear_of_hits(centres, size, hits)
    win = get_window(cfg.window, size)
    n_fft = int(2 ** np.ceil(np.log2(size * 2)))
    bin_hz = sr / n_fft
    scale = 2.0 / win.sum()
    gains = [envelope_gain(ch, sr, fps, n_frames, win, centres, cfg.envelope_windows, hits) for ch in y]
    edges = gains[0][1]
    mid = 0.5 * (edges[1:] + edges[:-1])
    out = []
    for (i, L), (_, R) in zip(stft(y[0], centres, win, n_fft), stft(y[1], centres, win, n_fft)):
        pl, pr = np.abs(L) * scale, np.abs(R) * scale
        both = np.sqrt(pl ** 2 + pr ** 2)
        sync = (L * R.conj()).real * scale ** 2 / (pl * pr + 1e-20)
        for j, mag in enumerate(both):
            b, a = _pick(mag, int(max(lo, 25) / bin_hz), int(hi / bin_hz), floor,
                         int(6 * n_fft / size), 10 ** (cfg.neighbour_db / 20))
            if len(b) == 0:
                out.append(np.zeros((0, 4)))
                continue
            k = np.round(b).astype(int)
            f = b * bin_hz
            l, r = pl[j, k] / mag[k], pr[j, k] / mag[k]
            if cfg.use_envelope:
                l = l * np.interp(f, mid, gains[0][0][i + j])
                r = r * np.interp(f, mid, gains[1][0][i + j])
            out.append(np.stack([f, a * np.hypot(l, r) + 1e-12, np.arctan2(r, l), sync[j, k]], 1))
    return out


def find_peaks(y, cfg, fps, n_frames, hits=None):
    """
    One array per frame with a row per peak:
    Hz, amplitude (both ears), pan angle (0 = left, pi/2 = right), ear sync (-1..1).
    """
    top = float(np.abs(y).max())
    his = [r[0] for r in cfg.regions[1:]] + [min(20000.0, cfg.sr / 2)]
    jobs = [(y, cfg, fps, n_frames,
             top * 10 ** ((cfg.treble_floor_db if lo >= 6000 else cfg.peak_floor_db) / 20), lo, hi, size, hits) for (lo, size), hi in zip(cfg.regions, his)]
    with ProcessPoolExecutor(max(1, min(cfg.workers, len(jobs)))) as ex:
        regions = list(ex.map(_region_peaks, jobs))
    return [np.concatenate(rows) for rows in zip(*regions)]
