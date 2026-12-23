"""
Step 4: turn the curves into as few OS markers as possible.

OS draws a straight line from one blend marker to the next, so a curve is thinned
by keeping only the corners needed to stay within a tolerance. The old script
skipped markers while a value was steady and then blended to the next one, which
made OS start fading in from the last marker it had seen. That was the lost attacks.
"""
import numpy as np
from numba import njit
from scipy.ndimage import maximum_filter1d, uniform_filter1d

from . import osmodel as om
from .spectrum import band_edges
from .tracking import retune_frame


# However loose the tolerance, a sound may only be off by this share of its volume.
# At 1 or more, silence would count as close enough and the sound would vanish.
MAX_OFF = 0.5


@njit(cache=True)
def corners(v, tol):
    """Indices to keep so straight lines stay within tol[i] of every v[i]."""
    n = len(v)
    keep = [0]
    a = 0
    while a < n - 1:
        lo, hi = -np.inf, np.inf
        best = a + 1
        for b in range(a + 1, n):
            slope = (v[b] - v[a]) / (b - a)
            if lo <= slope <= hi:
                best = b
            lo = max(lo, (v[b] - tol[b] - v[a]) / (b - a))
            hi = min(hi, (v[b] + tol[b] - v[a]) / (b - a))
            if lo > hi:
                break
        keep.append(best)
        a = best
    return np.array(keep)


@njit(cache=True)
def steps(v, tol):
    """(index, value) pairs so that jumping to each value stays within tol[i] of every v[i]."""
    out = []
    a, lo, hi = 0, -np.inf, np.inf
    for i in range(len(v)):
        if max(lo, v[i] - tol[i]) > min(hi, v[i] + tol[i]):
            out.append((a, (lo + hi) / 2))
            a, lo, hi = i, -np.inf, np.inf
        lo, hi = max(lo, v[i] - tol[i]), min(hi, v[i] + tol[i])
    out.append((a, (lo + hi) / 2))
    return out


def importance(voices, n_frames, cfg):
    """Allowed error per frame, as a factor: small around hits, larger where little changes."""
    edges = band_edges(cfg.sr)
    power = np.zeros((n_frames + 1, len(edges) - 1))
    for p in (p for v in voices for p in v):
        np.add.at(power, (np.arange(p.start, p.end), np.searchsorted(edges, p.freq, side="right") - 1), p.amp ** 2)
    db = 10 * np.log10(power + np.percentile(power.sum(1), 95) * 1e-5 + 1e-20)
    lag = max(1, cfg.subticks // 2)             # about 9 ms
    rise = np.zeros(n_frames + 1)
    rise[lag:] = np.maximum(db[lag:] - db[:-lag], 0).mean(1)
    rise = maximum_filter1d(rise, 2 * lag + 1)
    strong = np.percentile(rise, 90) + 1e-9
    k = np.clip(rise / strong, 0, 1)
    return cfg.hit_focus ** (1 - 2 * k)


def cover(voices, scale, n_frames, cfg):
    """
    cover[frame, band]: how loud everything close in pitch is, as a marker volume.
    An error far below this is hidden, so no markers need to be spent on it.
    """
    edges = band_edges(cfg.sr)
    power = np.zeros((n_frames + 1, len(edges) - 1))
    for p in (p for v in voices for p in v):
        np.add.at(power, (np.arange(p.start, p.end), np.searchsorted(edges, p.freq, side="right") - 1), (p.amp * scale) ** 2)
    near = power.copy()
    near[:, 1:] += 0.3 * power[:, :-1]          # low sounds cover higher ones better
    near[:, :-1] += 0.1 * power[:, 1:]
    near += 1e-5 * power.sum(1, keepdims=True)  # 50 dB under the whole sound
    return np.sqrt(near), edges


@njit(cache=True)
def fit_line(v, w, idx):
    """Best heights for the corners idx, so the lines follow all of v. Silence stays silent."""
    n = len(idx)
    d, e, r = np.zeros(n), np.zeros(n), np.zeros(n)     # tridiagonal least squares
    for k in range(n - 1):
        a, b = idx[k], idx[k + 1]
        for i in range(a, b if k < n - 2 else b + 1):
            x = (i - a) / (b - a)
            d[k] += w[i] * (1 - x) ** 2
            d[k + 1] += w[i] * x * x
            e[k] += w[i] * x * (1 - x)
            r[k] += w[i] * (1 - x) * v[i]
            r[k + 1] += w[i] * x * v[i]
    for k in range(n):
        if v[idx[k]] == 0:
            d[k], r[k] = 1.0, 0.0
            if k:
                e[k - 1] = 0.0
            e[k] = 0.0
    for k in range(1, n):
        m = e[k - 1] / d[k - 1]
        d[k] -= m * e[k - 1]
        r[k] -= m * r[k - 1]
    out = np.zeros(n)
    out[-1] = r[-1] / d[-1]
    for k in range(n - 2, -1, -1):
        out[k] = (r[k] - e[k] * out[k + 1]) / d[k]
    return np.maximum(out, 0.0)


def even_out(a, size):
    """Smooth small wiggles but leave real rises alone."""
    if size < 2 or len(a) < 3:
        return a
    smooth = np.sqrt(np.maximum(uniform_filter1d(a ** 2, size, mode="nearest"), 0))
    rise = a[3:] / np.maximum(a[:-3], 1e-12) if len(a) > 3 else np.ones(0)
    hit = np.zeros(len(a), bool)
    for i in np.flatnonzero(rise > 1.6):
        hit[max(0, i - size // 2):i + 4 + size // 2] = True
    return np.where(hit, a, smooth)


def voice_markers(partials, base_hz, scale, n_frames, cfg, loosen=1.0, covered=None, ease=1.0):
    """Markers for one sine voice: [(frame, setting, value, blend), ...]."""
    sub = cfg.subticks
    vol, level = np.zeros(n_frames + 1), np.zeros(n_frames + 1)
    out = []
    last_end, last_pan = -10, None
    for p in partials:
        s = max(p.start, 1)                     # frame 0 must be silent
        f, a = p.freq[s - p.start:], p.amp[s - p.start:]
        if len(f) == 0:
            continue
        pan = p.angle[s - p.start:] * 4 / np.pi - 1
        if covered is not None and cfg.drop_db:
            near = covered[0][np.arange(s, s + len(a)), np.searchsorted(covered[1], f, side="right") - 1]
            if np.all(a * scale < near * 10 ** (-cfg.drop_db / 20)):
                continue
        vol[s:s + len(a)] = np.minimum(even_out(a, cfg.vol_smooth) * scale, om.MAX_VOLUME)
        cents = 1200 * np.log2(f / base_hz)
        slack = 1.0
        if covered is not None:
            t = np.arange(s, s + len(a))
            around = covered[0][t, np.searchsorted(covered[1], f, side="right") - 1]
            level[t] = vol[t] + cfg.masking * np.maximum(around - vol[t], 0)
            slack = min(float(np.sqrt((level[t] ** 2).sum() / ((vol[t] ** 2).sum() + 1e-20))), 4.0)
        rows, last_pan = pitch_and_pan(s, a, cents, pan, last_end, last_pan, sub, loosen * slack, cfg)
        out += rows
        last_end = s + len(a)
    out += volume_markers(vol, cfg, loosen, np.maximum(vol, level), ease)
    return out


def pitch_and_pan(s, a, cents, pan, last_end, last_pan, sub, loosen, cfg):
    """
    Pitch and pan markers for one partial: exact where it is loud, relaxed where it is
    quiet. Returns them and where the voice's pan ends up.
    """
    # Retune while silent, a tick early if possible because OS glides it.
    step = retune_frame(s, sub)
    if step - sub >= last_end and s - step < 2:
        step -= sub
    step = max(0, step)
    w = a ** 2 / (a ** 2).sum()
    ticks = np.arange(-(-s // sub) * sub, s + len(a), sub)
    quiet = np.clip(a.max() / np.maximum(a, 1e-12), 1, 4)
    out = []
    for setting, x, tol in ((om.SET_DETUNE, cents, min(cfg.detune_tol * loosen, cfg.detune_cap)),
                            (om.SET_PAN, pan, min(cfg.pan_tol * loosen, cfg.pan_cap))):
        is_pan = setting == om.SET_PAN
        mean = float(w @ x)
        steady = len(ticks) < 2 or np.sqrt(w @ (x - mean) ** 2) <= 0.6 * tol
        if steady:                              # one value is enough for all of it
            if is_pan:                          # keeps the sides as loud as they were
                mean = float(np.copysign(np.sqrt(w @ x ** 2), mean))
                if last_pan is not None and abs(last_pan - mean) < 0.01:
                    continue                    # the voice already sits there
                last_pan = mean
            out.append((step, setting, mean, False))
            continue
        c, allowed = x[ticks - s], tol * quiet[ticks - s]
        if cfg.glide:
            out.append((step, setting, x[0], False))
            out += [(ticks[i], setting, c[i], True) for i in corners(c, allowed)]
        else:
            out += [(ticks[i] if i else step, setting, y, False) for i, y in steps(c, allowed)]
        if is_pan:
            last_pan = out[-1][2]
    return out, last_pan


def volume_markers(vol, cfg, loosen=1.0, level=None, ease=1.0):
    rel = np.minimum(10 ** (cfg.vol_tol_db * loosen * ease / 20) - 1, MAX_OFF)
    tol = np.where(vol > 0, np.maximum((vol if level is None else level) * rel, cfg.quiet_tol * loosen * ease), 0.0)
    idx = corners(vol, tol)
    y = vol[idx]
    if cfg.vol_fit and len(idx) > 2:
        y = np.minimum(fit_line(vol, 1 / np.maximum(tol, cfg.quiet_tol) ** 2, idx), om.MAX_VOLUME)
    return [(i, om.SET_VOLUME, x, i > 0) for i, x in zip(idx, y)]


def all_markers(voices, noise, scale, n_frames, cfg, loosen=1.0):
    """voices: partials per sine, noise: (gain, pan) or None -> list of marker dicts."""
    out = []

    def add(clone, rows):
        iid = om.instrument_id(clone)
        out.extend((t, iid, s, x, b) for t, s, x, b in rows)

    ease = importance(voices, n_frames, cfg) if cfg.hit_focus != 1 else 1.0
    covered = cover(voices, scale, n_frames, cfg) if cfg.masking or cfg.drop_db else None
    for clone, partials in zip(om.SINE_CLONES, voices):
        add(clone, voice_markers(partials, om.clone_hz(clone), scale, n_frames, cfg, loosen, covered, ease))
    for j, pair in enumerate(om.NOISE_CLONES if noise is not None else []):
        for k in range(noise[0].shape[2]):
            clone, vol = pair[k], np.zeros(n_frames + 1)
            vol[1:n_frames] = np.minimum(noise[0][1:, j, k] * scale, om.MAX_VOLUME)
            vol[vol < cfg.quiet_tol] = 0.0
            x = noise[1][::cfg.subticks, j, k]
            tol = np.full(len(x), min(2 * cfg.pan_tol * loosen, 0.3))
            moves = [(i, x[i], i > 0) for i in corners(x, tol)] if cfg.glide else [(i, y, False) for i, y in steps(x, tol)]
            add(clone, [(i * cfg.subticks, om.SET_PAN, y, b) for i, y, b in moves])
            add(clone, volume_markers(vol, cfg, loosen * cfg.noise_tol))
    out.sort(key=lambda m: m[0])
    sub = cfg.subticks
    return [{"time": int(t // sub) if t % sub == 0 else float(t / sub), "setting": s, "instrument": i,
             "value": round(float(x), 4), "blend": bool(b)} for t, i, s, x, b in out]


def fit_marker_budget(voices, noise, scale, n_frames, cfg, log=print):
    """Loosen or tighten the tolerances until we land at or just under cfg.target_markers."""
    if not cfg.target_markers:
        return all_markers(voices, noise, scale, n_frames, cfg)
    lo, hi, best, best_off = 0.25, 60.0, None, None
    for step in range(10):
        mid = (lo * hi) ** 0.5
        m = all_markers(voices, noise, scale, n_frames, cfg, mid)
        log(f"      pass {step + 1}: tolerance x{mid:.2f} -> {len(m):,} markers")
        off = (len(m) > cfg.target_markers, abs(len(m) - cfg.target_markers))   # too many is worse than too few
        if best is None or off < best_off:
            best, best_off = m, off
        if 0.97 * cfg.target_markers <= len(m) <= cfg.target_markers:
            break
        lo, hi = (mid, hi) if len(m) > cfg.target_markers else (lo, mid)
    return best
