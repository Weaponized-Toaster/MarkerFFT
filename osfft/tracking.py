"""
Step 2: join the peaks into continuous partials, then hand them to the 112 sines.

A partial always starts and ends at volume 0 and a voice only changes pitch while
it is silent. That is what keeps attacks clean: OS takes 10 ms to glide a detune,
so retuning an audible voice would chirp right on the hit.
"""
from dataclasses import dataclass

import numpy as np
from scipy.ndimage import uniform_filter1d

from . import osmodel as om


@dataclass
class Partial:
    start: int              # tick of the first value
    freq: np.ndarray
    amp: np.ndarray         # both ears together
    angle: np.ndarray       # 0 = left, pi/4 = centre, pi/2 = right
    sync: np.ndarray        # how well the ears line up, -1..1

    @property
    def end(self):
        return self.start + len(self.freq)      # one past the last value

    def part(self, s, e):
        return Partial(self.start + s, self.freq[s:e], self.amp[s:e], self.angle[s:e], self.sync[s:e])

    def ears(self):
        """Amplitude in the left and right ear."""
        return self.amp * np.cos(self.angle), self.amp * np.sin(self.angle)


def build_partials(peaks, cfg):
    """
    Greedy peak continuation: nearest pitch first, within max_jump_semitones. A pitch
    that goes missing for up to max_gap frames is carried on instead of restarted.
    """
    done, live = [], []             # live: [start, rows, frame last seen]
    for t, rows in enumerate(peaks):
        f, a = rows[:, 0], rows[:, 1]
        used = np.zeros(len(f), bool)
        if live and len(f):
            last = np.log2([p[1][-1][0] for p in live]) * 12
            lf = np.log2(f) * 12
            dist = np.abs(last[:, None] - lf[None])
            # Low pitches are measured less exactly, so allow a few Hz there.
            allow = np.maximum(cfg.max_jump_semitones, 12 * np.log2(1 + 6.0 / f))[None]
            pi, fi = np.nonzero(dist < allow)
            # Prefer close pitch, then similar loudness, then what was there just now.
            la = np.log2([p[1][-1][1] + 1e-9 for p in live])
            gap = np.array([t - p[2] - 1 for p in live])
            cost = dist[pi, fi] + 0.05 * np.abs(la[pi] - np.log2(a[fi] + 1e-9)) + 0.05 * gap[pi]
            taken = np.zeros(len(live), bool)
            for k in np.argsort(cost):
                p, q = pi[k], fi[k]
                if not taken[p] and not used[q]:
                    taken[p] = used[q] = True
                    old = live[p][1][-1]
                    for j in range(1, gap[p] + 1):      # fill the gap with a straight line
                        live[p][1].append(old + (rows[q] - old) * j / (gap[p] + 1))
                    live[p][1].append(rows[q])
                    live[p][2] = t
        done += [p for p in live if t - p[2] > cfg.max_gap]
        live = [p for p in live if t - p[2] <= cfg.max_gap]
        live += [[t, [rows[q]], t] for q in np.nonzero(~used)[0]]
    done += live
    return [Partial(s, *np.array(r).T) for s, r, _ in done if len(r) >= cfg.min_track_ticks * cfg.subticks]


def place_in_stereo(partials, cfg):
    """
    One panned voice keeps a centred sound truly centred. Only when the two ears are
    out of step (wide reverb, chorus) does a partial become a left and a right voice.
    """
    out = []
    n = max(3, round(0.08 * om.ticks_per_second(cfg.bpm) * cfg.subticks))
    for p in partials:
        w = p.amp ** 2 + 1e-20
        l, r = p.ears()
        if np.sum(w * p.sync) / w.sum() < cfg.split_below and min((l ** 2).sum(), (r ** 2).sum()) > 0.02 * w.sum():
            for ear, angle in ((l, 0.0), (r, np.pi / 2)):
                out.append(Partial(p.start, p.freq.copy(), ear + 1e-12, np.full(len(l), angle), p.sync))
        else:
            # The balance shouldn't jitter, so average it over about 80 ms.
            l2, r2 = (uniform_filter1d(x ** 2, n, mode="nearest") for x in (l, r))
            p.angle = np.arctan2(np.sqrt(np.maximum(r2, 0)), np.sqrt(np.maximum(l2, 0)))
            if cfg.width:
                widen(p, w, n, cfg.width)
            out.append(p)
    return out


def widen(p, w, n, width):
    """
    A single voice can't be out of sync with itself, which makes the result too narrow.
    Panning it outwards until left minus right has the original's energy fixes that.
    """
    sync = uniform_filter1d(w * p.sync, n, mode="nearest") / np.maximum(uniform_filter1d(w, n, mode="nearest"), 1e-20)
    out = np.pi / 4 - 0.5 * np.arcsin(np.sin(2 * p.angle) * np.clip(sync, 0, 1) ** width)
    centre = p.angle - np.pi / 4
    whole = 1.0 if np.sum(w * centre) >= 0 else -1.0        # near the centre, don't flip sides
    p.angle = np.pi / 4 + out * np.where(np.abs(centre) > 0.15, np.sign(centre), whole)


def loudness_weight(freq, bias):
    """Amplitude weighting used only to decide WHICH partials get a voice."""
    return np.clip(np.asarray(freq) / 1000.0, 0.1, 6.0) ** bias


def limit_polyphony(partials, n_ticks, cfg):
    """Keep the most audible partials so that no tick needs more than cfg.sine_voices."""
    voices = cfg.sine_voices
    cols = len(partials)
    if not cols:
        return []
    order = [[] for _ in range(n_ticks + 2)]
    scores = []
    for i, p in enumerate(partials):
        s = p.amp * loudness_weight(p.freq, cfg.treble_bias)
        # Blend with the partial's own average so voices don't flicker on and off.
        s = np.sqrt((s + 1e-9) * (s.mean() + 1e-9))
        scores.append(s)
        for j, v in enumerate(s):
            order[p.start + j].append((v, i))
    keep = [np.zeros(len(p.freq), bool) for p in partials]
    held = set()
    for t, items in enumerate(order):
        if len(items) > voices:
            # Whoever has a voice keeps it unless the newcomer is clearly louder. Otherwise
            # dense songs get chopped into tiny pieces that eat up all the markers.
            items = sorted(((v * cfg.hold if i in held else v, i) for v, i in items), reverse=True)[:voices]
        held = {i for _, i in items}
        for i in held:
            keep[i][t - partials[i].start] = True
    out = []
    for p, k in zip(partials, keep):
        edges = np.flatnonzero(np.diff(np.concatenate([[0], k.astype(int), [0]])))
        for s, e in zip(edges[::2], edges[1::2]):
            if e - s >= cfg.min_track_ticks * cfg.subticks:
                out.append(p.part(s, e))
    return out


def retune_frame(start, subticks):
    """Last whole tick at which a partial starting at frame `start` is still silent."""
    return (start - 1) // subticks * subticks


def assign_voices(partials, voice_hz, subticks=1):
    """
    Give every partial a voice. Returns one list of partials per voice.
    Each needs silence on the whole tick where it gets retuned; if a voice is still busy, the end of its
    old partial is trimmed by a tick or two so the new attack can land on time.
    """
    voices = [[] for _ in voice_hz]
    ends = np.full(len(voice_hz), -10)
    last = np.log2(np.asarray(voice_hz))
    for p in sorted(partials, key=lambda p: (p.start, -p.amp.max())):
        # The new one is silent up to start-1, the old one from its end onwards.
        retune = retune_frame(p.start, subticks)
        free = np.flatnonzero(ends <= retune)
        if len(free) == 0:
            free = np.flatnonzero(ends <= retune + 2 * subticks)
            free = np.array([v for v in free if len(voices[v][-1].freq) > 2 * subticks], int)
            if len(free) == 0:
                continue
        v = free[np.argmin(np.abs(last[free] - np.log2(p.freq[0])))]
        cut = ends[v] - retune
        if cut > 0:
            voices[v][-1] = voices[v][-1].part(0, len(voices[v][-1].freq) - cut)
        voices[v].append(p)
        ends[v], last[v] = p.end, np.log2(p.freq[-1])
    return voices
