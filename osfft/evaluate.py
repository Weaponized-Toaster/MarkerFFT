"""
Score a rendered preview against the original song.

    python -m osfft.evaluate original.mp3 preview.wav

  loudness       : how much louder than the original it is, in dB (0 = the same)
  spectral error : average dB difference over mel bands (lower is better)
  stereo error   : the same for the middle (L+R) and sides (L-R)
  attack match   : correlation of the two "how hard is it hitting now" curves (1 = perfect)
  attack strength: size of the hits compared with the original's (1 = same punch)
"""
import argparse

import librosa
import numpy as np
from scipy.ndimage import gaussian_filter1d


def _mel_db(y, win, hop, bands):
    m = librosa.feature.melspectrogram(y=y, sr=44100, n_fft=win, hop_length=hop, n_mels=bands, power=2.0)
    return 10 * np.log10(m + 1e-12)


def score(ref, test):
    """ref and test are (2, samples) arrays at 44.1 kHz."""
    n = min(ref.shape[1], test.shape[1])
    ref, test = ref[:, :n], test[:, :n]
    louder = np.sqrt((np.mean(test ** 2) + 1e-20) / (np.mean(ref ** 2) + 1e-20))
    test = test / louder            # everything below is about the sound, not the volume
    err, corr, strength = {}, [], []
    for ch in range(2):
        for name, win, hop, bands in (("long", 4096, 1024, 96), ("short", 512, 128, 32)):
            a, b = _mel_db(ref[ch], win, hop, bands), _mel_db(test[ch], win, hop, bands)
            floor = a.max() - 65
            a, b = np.maximum(a, floor), np.maximum(b, floor)
            active = np.maximum(a, b) > floor
            err.setdefault(name, []).append(np.abs(a - b)[active].mean())
            if name == "short":
                lag = 3     # ~9 ms rise
                fa = np.maximum(a[:, lag:] - a[:, :-lag], 0).mean(0)
                fb = np.maximum(b[:, lag:] - b[:, :-lag], 0).mean(0)
                # A few ms of offset is inaudible, so blur slightly and allow a small lag.
                sa, sb = gaussian_filter1d(fa, 2.0), gaussian_filter1d(fb, 2.0)
                corr.append(max(np.corrcoef(sa[8:-8], np.roll(sb, k)[8:-8])[0, 1] for k in range(-4, 5)))
                peaks = librosa.util.peak_pick(fa, pre_max=12, post_max=12, pre_avg=40, post_avg=40,
                                               delta=fa.std(), wait=20)
                if len(peaks):
                    base_a, base_b = np.median(fa), np.median(fb)
                    near = np.array([fb[max(0, p - 4):p + 5].max() for p in peaks])
                    strength.append(np.median((near - base_b) / (fa[peaks] - base_a)))
    stereo = []
    for k in (1, -1):           # middle, then sides
        a, b = (_mel_db((x[0] + k * x[1]) / 2, 4096, 1024, 96) for x in (ref, test))
        floor = _mel_db((ref[0] + ref[1]) / 2, 4096, 1024, 96).max() - 65 if k == 1 else floor
        a, b = np.maximum(a, floor), np.maximum(b, floor)
        stereo.append(np.abs(a - b)[np.maximum(a, b) > floor].mean() if np.any(np.maximum(a, b) > floor) else 0.0)
    return {"loudness_dB": float(20 * np.log10(louder)), "stereo_err_dB": float(np.mean(stereo)), "spectral_err_dB": float(np.mean(err["long"])), "short_err_dB": float(np.mean(err["short"])),
            "attack_match": float(np.mean(corr)), "attack_strength": float(np.mean(strength or [np.nan]))}


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("original")
    p.add_argument("preview")
    a = p.parse_args()
    ys = [librosa.load(f, sr=44100, mono=False)[0] for f in (a.original, a.preview)]
    ys = [np.stack([y, y]) if y.ndim == 1 else y for y in ys]
    for k, v in score(*ys).items():
        print(f"{k:16s} {v:.3f}")


if __name__ == "__main__":
    main()
