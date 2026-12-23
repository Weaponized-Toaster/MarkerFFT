"""
Step 3: drive the noise voices with the part of the sound that has no pitch.

Pitched sound is a few tall spikes with deep valleys between them; noise (breath,
consonants, hammer clicks) fills the valleys. So the MEDIAN of a band's spectrum
ignores the spikes and measures just the noise.
"""
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from scipy.ndimage import uniform_filter1d

from . import osmodel as om
from .hits import clear_of_hits
from .spectrum import stft, stft_power

MEDIAN_TO_MEAN = 1 / np.log(2)      # for noise, mean power = median / ln 2


def _band_power(y, sr, centres, size, n_fft, H):
    win = np.hanning(size)
    out = np.zeros((len(centres), H.shape[1]))
    for i, p in stft_power(y, centres, win, n_fft):
        out[i:i + len(p)] = p @ H * (2.0 / (n_fft * np.sum(win ** 2)))
    return out


def _slices(sr):
    """Edges that cut the spectrum into one slice per band, plus one below and one above."""
    c = np.array([fc for fc, _ in om.NOISE_BANDS])
    return np.concatenate([[0, 350], np.sqrt(c[1:] * c[:-1]), [17500, sr / 2 + 1]])


def _ear_noise(y, sines, cfg, centres, hits):
    """Power each band's generator needs for one ear. `sines` is their power per slice."""
    sr, n_fft = cfg.sr, 4096
    edges = _slices(sr)
    f = np.fft.rfftfreq(n_fft, 1 / sr)
    inside = np.stack([(f >= lo) & (f < hi) for lo, hi in zip(edges, edges[1:])], 1).astype(float)
    total = _band_power(y, sr, clear_of_hits(centres, 512, hits), 512, n_fft, inside)     # sharp in time

    # Share of each band that is noise, from a window long enough to see valleys.
    share = np.zeros((len(centres), om.NUM_NOISE))
    for size, bands in _sizes():
        win = np.hanning(size)
        ff = np.fft.rfftfreq(size, 1 / sr)
        for i, p in stft_power(y, clear_of_hits(centres, size, hits), win, size):
            for b in bands:
                fc, q = om.NOISE_BANDS[b]
                h = om.bandpass_power(ff, fc, q, sr)
                near = np.abs(ff - fc) < fc / q * 0.75
                noise = np.median(p[:, near], axis=1) * MEDIAN_TO_MEAN * h.sum()
                share[i:i + len(p), b] = noise / (p @ h + 1e-20)

    # A nearly pure band only looks slightly noisy because of the window, so fade it.
    share = np.clip(share, 0, 1)
    if cfg.noise_knee:
        share = share * np.clip(share / cfg.noise_knee, 0, 1)

    # Never add what the sines already cover.
    covered = np.minimum(sines, total)
    missing = np.zeros_like(total)
    wanted = total[:, 1:-1] * share
    missing[:, 1:-1] = np.minimum(wanted, np.maximum((total - covered)[:, 1:-1], cfg.noise_takeover * wanted))
    covered = np.minimum(covered, total - missing)

    # spill[band, slice]: power one full-scale generator puts in every slice. The OS
    # bandpass is gentle, so a loud band leaks far up into the highs. Solving for all
    # slices at once, judged in dB, stops that leak from drowning out a quiet top end.
    spill = np.stack([om.bandpass_power(f, fc, q, sr) for fc, q in om.NOISE_BANDS]) @ inside
    spill *= om.NOISE_POWER / len(f)
    # Below this nobody hears it: 80 dB under the loud parts, 65 for the very top.
    floor = np.full(total.shape[1], np.percentile(total.sum(1), 95) * 1e-8 + 1e-15)
    floor[-1] *= 30
    goal = covered + missing + floor
    x = missing[:, 1:-1] / np.diagonal(spill[:, 1:-1]) + 1e-15
    for _ in range(cfg.noise_iterations):
        have = covered + floor + x @ spill
        x *= np.sqrt((goal / have ** 2) @ spill.T / ((1 / have) @ spill.T))
    return x, np.sqrt(covered / (np.minimum(sines, total) + 1e-20))


def _sizes():
    """(window size, band numbers) pairs."""
    for lo, hi, size in ((0, 1500, 4096), (1500, 5000, 2048), (5000, 1e9, 1024)):
        yield size, [b for b, (fc, _) in enumerate(om.NOISE_BANDS) if lo <= fc < hi]


def _ear_sync(y, cfg, centres, fps):
    """How alike the two ears are in each band, 0 (unrelated) to 1 (identical)."""
    out = np.zeros((len(centres), om.NUM_NOISE))
    n = max(3, round(0.12 * fps))
    for size, bands in _sizes():
        win = np.hanning(size)
        ff = np.fft.rfftfreq(size, 1 / cfg.sr)
        H = np.stack([om.bandpass_power(ff, *om.NOISE_BANDS[b], cfg.sr) for b in bands], 1)
        ll, rr, lr = (np.zeros((len(centres), len(bands))) for _ in range(3))
        for (i, L), (_, R) in zip(stft(y[0], centres, win, size), stft(y[1], centres, win, size)):
            j = slice(i, i + len(L))
            ll[j], rr[j], lr[j] = np.abs(L) ** 2 @ H, np.abs(R) ** 2 @ H, (L * R.conj()).real @ H
        ll, rr, lr = (uniform_filter1d(x, n, axis=0, mode="nearest") for x in (ll, rr, lr))
        out[:, bands] = lr / np.sqrt(np.maximum(ll, 1e-12) * np.maximum(rr, 1e-12))
    return np.clip(out, 0, 1)


def noise_volumes(y, voices, cfg, fps, n_frames, hits=None):
    """
    Return (gain, pan), each [frame, band, generator]. Every band has two independent
    generators, or a single one without cfg.wide_noise. Both centred gives identical ears, hard left + right gives unrelated
    ears, and anything between recreates the original's width.
    """
    sr = cfg.sr
    edges = _slices(sr)
    centres = np.round(np.arange(n_frames) * sr / fps).astype(int)
    sines = np.zeros((2, n_frames, len(edges) - 1))
    for p in (p for voice in voices for p in voice):
        l, r = p.ears()
        at = np.arange(p.start, p.end), np.searchsorted(edges, p.freq, side="right") - 1
        np.add.at(sines[0], at, 0.5 * l ** 2)
        np.add.at(sines[1], at, 0.5 * r ** 2)
    with ThreadPoolExecutor(3) as ex:
        sync = ex.submit(_ear_sync, y, cfg, centres, fps)
        (left, keep_l), (right, keep_r) = ex.map(lambda k: _ear_noise(y[k], sines[k], cfg, centres, hits), (0, 1))
        a = 0.5 * np.arcsin(sync.result())
    if cfg.noise_takeover:
        keep = np.minimum(np.sqrt((keep_l ** 2 + keep_r ** 2) / 2), 1.0)
        for p in (p for voice in voices for p in voice):
            p.amp = p.amp * keep[np.arange(p.start, p.end), np.searchsorted(edges, p.freq, side="right") - 1]
    left, right = np.sqrt(left), np.sqrt(right)
    n = max(3, round(0.12 * fps))
    sl, sr_ = (np.sqrt(np.maximum(uniform_filter1d(x ** 2, n, axis=0, mode="nearest"), 0)) + 1e-9 for x in (left, right))
    gain, pan = [], []
    for toward_l, toward_r in ((np.cos(a), np.sin(a)), (np.sin(a), np.cos(a))) if cfg.wide_noise else ((1.0, 1.0),):
        gain.append(np.hypot(left * toward_l, right * toward_r))
        pan.append(om.pan_value(sl * toward_l, sr_ * toward_r))     # width changes slowly
    return cfg.noise_gain * np.stack(gain, 2), np.stack(pan, 2)
