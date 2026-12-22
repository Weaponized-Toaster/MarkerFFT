"""Command line and the friendly prompts."""
import argparse
import os

from .config import Config
from .export import write_json
from .pipeline import convert_file
from .sequence import write_sequence
from .spectrum import WINDOWS


# About 27 MB. OS saves files over about 28 MB but can't load them again.
PUBLISHABLE = 1_400_000


def ask(text, default, kind=str):
    raw = input(f"{text} [{default}]: ").strip().strip("\"'")
    if not raw:
        return default
    try:
        return kind(raw.replace(",", "") if kind is not str else raw)
    except ValueError:
        print(f"  Didn't understand that, using {default}.")
        return default


def yes(text, default=True):
    raw = input(f"{text} [{'Y/n' if default else 'y/N'}]: ").strip().lower()
    return default if not raw else raw.startswith("y")


def prompts(cfg):
    print("=" * 55 + "\n Online Sequencer Sines+Noise FFT\n" + "=" * 55)
    while True:
        path = input("Audio file path (drag & drop or type path): ").strip().strip("\"'")
        if os.path.isfile(path):
            break
        print("  File not found.")
    out = ask("Output file (.sequence or .json)", default_output(path))
    while os.path.exists(out) and not yes(f"  {out} already exists. Overwrite it?", False):
        out = ask("Output file", "_new".join(os.path.splitext(out)))
    cfg.bpm = ask("BPM", cfg.bpm, int)
    cfg.target_markers = ask("Target marker count (0 = no target, may be too big to publish)", PUBLISHABLE, int)
    cfg.sine_color = ask("Sine color hex", cfg.sine_color)
    cfg.noise_color = ask("Noise color hex", cfg.noise_color)
    cfg.gradients = yes("Use light-to-dark gradients?")
    return path, out


def default_output(path):
    return os.path.splitext(os.path.basename(path))[0] + "_os_fft.sequence"


def run(path, out, preview, cfg):
    """Convert, write and optionally preview. Files only appear once they are complete."""
    song = convert_file(path, cfg)
    print(f"[3/3] Writing {out}")
    part = out + ".part"
    try:
        (write_json if out.lower().endswith(".json") else write_sequence)(song, part)
        os.replace(part, out)
    finally:
        if os.path.exists(part):
            os.remove(part)
    if preview:
        import soundfile as sf
        from .audio import load_stereo
        from .evaluate import score
        from .render import render
        print("Rendering preview...")
        ref = load_stereo(path)
        y = render(song, seconds=ref.shape[1] / 44100, workers=2 * cfg.workers)
        sf.write(preview, y.T, 44100)
        for k, v in score(ref, y).items():
            print(f"  {k:16s} {v:.3f}")
    print("Done! Drag the .sequence file onto onlinesequencer.net to open it.")


def main():
    d = Config()
    p = argparse.ArgumentParser(description="Turn audio into an OS sines+noise .sequence file. Run with no arguments for prompts.")
    p.add_argument("input", nargs="?", help="audio file (mp3, wav, flac, ogg)")
    p.add_argument("-o", "--output", help="output file; ends in .sequence or .json (default: <song>_os_fft.sequence)")
    p.add_argument("--bpm", type=int, default=d.bpm)
    p.add_argument("--subticks", type=int, default=d.subticks, help="volume points per tick; 1 = whole ticks only (default: %(default)s)")
    p.add_argument("--target-markers", type=int, default=PUBLISHABLE, help="aim for this many markers; OS's server fails on songs that are far bigger. "
                   "0 = no target, for playing from a file only (default: %(default)s)")
    p.add_argument("--vol-tol", type=float, default=d.vol_tol_db, help="volume tolerance in dB (default: %(default)s)")
    p.add_argument("--detune-tol", type=float, default=d.detune_tol, help="pitch tolerance in cents (default: %(default)s)")
    p.add_argument("--noise-gain", type=float, default=d.noise_gain, help="loudness of the noise voices (default: %(default)s)")
    p.add_argument("--loudness", type=float, default=d.loudness, help="1 = as loud as the original (default: %(default)s)")
    p.add_argument("--no-noise", action="store_true", help="sines only")
    p.add_argument("--workers", type=int, default=d.workers, help="jobs at once; lower it if memory runs out (default: %(default)s)")
    p.add_argument("--window", default=d.window, choices=WINDOWS)
    p.add_argument("--sine-color", default=d.sine_color)
    p.add_argument("--noise-color", default=d.noise_color)
    p.add_argument("--no-gradient", action="store_true")
    p.add_argument("--no-fast-graphics", action="store_true", help="don't turn on OS's Fast Graphics")
    p.add_argument("--preview", metavar="WAV", help="also render what OS should sound like, and score it")
    p.add_argument("--job", help=argparse.SUPPRESS)       # used by the GUI
    a = p.parse_args()
    if a.job:
        from .job import run_job
        return run_job(a.job)
    cfg = Config(bpm=a.bpm, workers=a.workers, subticks=a.subticks, target_markers=a.target_markers, vol_tol_db=a.vol_tol,
                 detune_tol=a.detune_tol, noise_gain=a.noise_gain, loudness=a.loudness, use_noise=not a.no_noise, window=a.window,
                 sine_color=a.sine_color, noise_color=a.noise_color, gradients=not a.no_gradient,
                 fast_graphics=not a.no_fast_graphics)
    path, out = (a.input, a.output or default_output(a.input)) if a.input else prompts(cfg)

    run(path, out, a.preview, cfg)
