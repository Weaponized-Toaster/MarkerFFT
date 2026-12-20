# MarkerFFT

Online Sequencer FFT, but with markers and synthesizers.

MarkerFFT turns a song into an [Online Sequencer](https://onlinesequencer.net) `.sequence` file.
It follows the method spl@ (profile linked in credits) used for their FFT sequences: 144 synthesizer voices each hold one
long note, and hundreds of thousands of volume, pan and detune markers turn them into the song.

- **112 sine voices** carry anything with a pitch: vocals, instruments, bass.
- **32 band-passed noise voices** carry breath, consonants, cymbals and hiss.

## Requirements

- Windows for the GUI. The command line works anywhere Python does.
- Python 3 (tested with 3.14), then: `pip install -r requirements.txt`
- Optional: [ffmpeg](https://ffmpeg.org), for M4A and MP4 files, including ones misnamed as `.mp3`.
- 8 GB of free memory is comfortable. Lower "Jobs at once" if you have less.

## The GUI

Double-click **`OS FFT.hta`**. It's a plain HTML page; the `.hta` ending lets Windows run Python
from it without a server. Keep it next to `main.py` and the `osfft` folder.

Pick a song, pick a preset, press **Convert**. Every setting can be changed, has a short
explanation, and can be saved as your own preset.

| Preset | What it's for |
|---|---|
| Publish on OS | You can post it :D |
| Best quality | HOW IS THIS SO ACCURATE. Might be too many markers to publish. |
| Punchy | Go hits! |
| Light | If you have a potato computer. |
| Sines only | Goodbye noise. |

## The command line

```
python main.py song.mp3 -o song.sequence --preview song_preview.wav
```

Run `python main.py` with no arguments to be asked for everything, or `--help` for the options.
`--preview` renders roughly what OS will play and scores it against the original.

## Publishing on Online Sequencer

- **Keep the `.sequence` file under about 28 MB** (about 1.4 million markers). OS saves bigger
  files but its server can't load them afterwards, so the published page comes out empty.
  Much bigger files (around 65 MB) fail to save at all.
- After publishing, reload the page to check the notes are there.
- 900 BPM gives 60 ticks a second. 1800 BPM (with "Volume points per tick" at 1 to 3 and
  "Shortest pitch" at 4) can sound better on busy songs, and publishes fine.
- Busy songs may show OS's "too loud" warning. It's a rough check that adds up all the voices'
  volumes, not real clipping.

## How it works

| File | Step |
|---|---|
| `osfft/spectrum.py` | Finds the pitches at every tick, with long windows for bass and short ones for treble, then sharpens their timing. |
| `osfft/hits.py` | Finds hits so that windows don't smear them backwards. |
| `osfft/tracking.py` | Joins pitches into notes, places them in stereo and hands them to the 112 sine voices. |
| `osfft/loudness.py` | Matches the sines' loudness to the original, band by band. |
| `osfft/noise.py` | Sets the noise voices to fill in what the sines can't. |
| `osfft/markers.py` | Thins the curves into as few markers as possible, within a marker target. |
| `osfft/sequence.py` | Writes OS's protobuf `.sequence` format. |
| `osfft/render.py`, `osfft/evaluate.py` | Preview and scoring. |
| `osfft/config.py`, `osfft/settings.json` | Every setting with its default, and how the GUI shows them. |

## Credits

Made by [Sans_the_Skeleton](https://onlinesequencer.net/members/195356).

The sines-plus-noise marker method comes from [spl@](https://onlinesequencer.net/members/102139)'s FFT sequences on Online Sequencer.
