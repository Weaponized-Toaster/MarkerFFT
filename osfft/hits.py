"""
Finding the hits, and keeping analysis windows from looking across them.

A window centred just before a hit already contains the hit, so the note seems to
start early and soft. Sliding the window until it ends at the hit (or starts at it,
for moments just after) makes it see only "before" or only "after".
"""
import librosa
import numpy as np

HOP = 128


def find_hits(y, sr, strictness=0.8):
    """Sample positions of sudden rises, using both ears."""
    mono = y.mean(0) if np.mean(y.mean(0) ** 2) > 0.1 * np.mean(y ** 2) else y[0]
    m = librosa.feature.melspectrogram(y=mono, sr=sr, n_fft=512, hop_length=HOP, n_mels=32)
    db = 10 * np.log10(m + 1e-12)
    db = np.maximum(db, db.max() - 65)
    rise = np.maximum(db[:, 3:] - db[:, :-3], 0).mean(0)
    peaks = librosa.util.peak_pick(rise, pre_max=10, post_max=10, pre_avg=40, post_avg=40,
                                   delta=max(rise.std() * strictness, 0.3), wait=12)
    # Pin down the exact spot: where the next 3 ms are loudest compared with the last 3.
    edge = np.diff(mono, prepend=0.0).astype(np.float64)        # favours the sharp highs
    power = np.concatenate([[0.0], np.cumsum(edge ** 2)])
    n, out = int(0.003 * sr), []
    for p in peaks:
        mid = int((p + 1.5) * HOP)
        t = np.arange(max(n, mid - 350), min(len(mono) - n, mid + 350), 8)
        if len(t):
            after, before = power[t + n] - power[t], power[t] - power[t - n]
            out.append(int(t[np.argmax((after + 1e-9) / (before + 1e-9 + 0.01 * after.max()))]))
    return np.array(sorted(set(out)), int)


def clear_of_hits(centres, size, hits):
    """Move window centres so that a window of `size` doesn't reach across a hit."""
    if hits is None or len(hits) == 0:
        return centres
    far = 10 ** 9
    h = np.concatenate([[-far], hits, [far]])
    i = np.searchsorted(h, centres, side="right")
    prev, nxt = h[i - 1], h[i]
    lo, hi = prev + size // 2, nxt - size // 2
    moved = np.where(lo <= hi, np.clip(centres, lo, np.maximum(lo, hi)), (prev + nxt) // 2)
    return np.clip(moved, centres - size // 2, centres + size // 2)
