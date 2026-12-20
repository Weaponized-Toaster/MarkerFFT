"""Loading audio files."""
import shutil
import subprocess

import librosa
import numpy as np
import soundfile as sf


def opens_directly(path):
    try:
        sf.info(path)
        return True
    except sf.LibsndfileError:
        return False


def load_with_ffmpeg(path, sr):
    """For M4A, MP4, WebM and so on, also when they are misnamed as .mp3."""
    exe = shutil.which("ffmpeg")
    if not exe:
        raise ValueError("That file isn't a real MP3, WAV, FLAC or OGG. Install ffmpeg to open it, or convert it first.")
    r = subprocess.run([exe, "-v", "error", "-nostdin", "-i", path, "-map", "0:a:0", "-f", "f32le", "-ac", "2",
                        "-ar", str(sr), "-"], stdin=subprocess.DEVNULL, capture_output=True,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if r.returncode or not r.stdout:
        raise ValueError("That file can't be read as audio. Try an MP3, WAV, FLAC, OGG or M4A.")
    return np.frombuffer(r.stdout, np.float32).reshape(-1, 2).T.copy()


def load_stereo(path, sr=44100):
    """Return a (2, samples) array. Mono files are copied to both sides."""
    if not opens_directly(path):
        return load_with_ffmpeg(path, sr)
    y, _ = librosa.load(path, sr=sr, mono=False)
    if y.ndim == 1:
        y = np.stack([y, y])
    return y[:2]
