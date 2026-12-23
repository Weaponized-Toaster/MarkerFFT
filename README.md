<div align="center">

# 🎛️ MarkerFFT

**Online Sequencer FFT, but with markers and synthesizers.**

Turn any song into an [Online Sequencer](https://onlinesequencer.net) `.sequence` file that *plays the song back*:
no samples, just 144 synthesizer voices and a mountain of markers.

![Python](https://img.shields.io/badge/python-3.x-3776AB?logo=python&logoColor=white)
![Platform](https://img.shields.io/badge/GUI-Windows-0078D6?logo=windows&logoColor=white)
![CLI](https://img.shields.io/badge/CLI-anywhere-555555?logo=gnubash&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-green)

[Quick start](#-quick-start) •
[The GUI](#%EF%B8%8F-the-gui) •
[Command line](#%EF%B8%8F-the-command-line) •
[Publishing](#-publishing-on-online-sequencer) •
[Settings](#%EF%B8%8F-every-setting) •
[How it works](#-how-it-works) •
[FAQ](#-faq) •
[Credits](#-credits)

</div>

---

## 🤔 What is this?

Online Sequencer can't play an audio file. It can, however, play a **Synthesizer** note for as long
as you like, and change that note's **volume**, **pan** and **detune** whenever you like using
*markers*. Put enough of those notes side by side, move their markers fast enough, and you can
rebuild almost any sound from scratch.

MarkerFFT follows the method spl@ (profile linked in credits) used for their FFT sequences.
It listens to your song, works out which pitches are sounding at every moment, and writes them out as:

| Voices | Count | What they carry |
|:--|:--:|:--|
| 🎵 **Sine voices** | **112** | Anything with a pitch: vocals, instruments, bass. |
| 🌫️ **Band-passed noise voices** | **32** | Breath, consonants, cymbals, hiss. |

Every voice is one long note. Hundreds of thousands of volume, pan and detune markers bend those
144 notes into the song.

> [!TIP]
> **Laggy in OS?** The number of voices matters far more than the number of markers, because your
> computer has to work out every voice all the time. The **Light** style uses fewer of them.

> [!NOTE]
> The output is a real OS `.sequence` file (OS's own protobuf format), so you can open it in the
> editor, play it, and publish it like any other sequence.

---

## 🚀 Quick start

### 🌐 The website *(nothing to install)*

**[weaponized-toaster.github.io/MarkerFFT](https://weaponized-toaster.github.io/MarkerFFT/)**

Drop in a song, choose a style, press <kbd>Convert</kbd>, and download the sequence. It runs entirely
in your browser, so your song never leaves your computer, and it sounds the same as the Python version.

### 🖱️ The Windows app

1. On GitHub, press **Code → Download ZIP**, then **unzip it** (right-click → *Extract All*).
2. Double-click **`OS FFT.hta`** in the unzipped folder.
3. If Python or its add-ons are missing, the window says so at the top and gives you a button for it.
   You only do this once.
4. **Choose your song**, choose a **style**, and press <kbd>Convert</kbd>.
5. When it's done, open [Online Sequencer](https://onlinesequencer.net), drag the file onto the page,
   press OK, and press play. 🎉

### ⌨️ The command line *(anywhere)*

```powershell
git clone https://github.com/Weaponized-Toaster/MarkerFFT.git
cd MarkerFFT
pip install -r requirements.txt
python main.py song.mp3
```

### 📋 Requirements

| | |
|:--|:--|
| **Python** | [3.9 or newer](https://www.python.org/downloads/) (tested with 3.14) plus `numpy`, `scipy`, `librosa`, `soundfile`, `numba` |
| **GUI** | Windows (it uses `mshta`, which comes with Windows) |
| **Command line** | Anywhere Python runs |
| **Memory** | About 8 GB free is comfortable. Lower *Jobs at once* if you have less. |
| **ffmpeg** *(optional)* | Needed for M4A / MP4 / AAC / Opus / WebM, and for "MP3s" that are secretly M4A files |

<details>
<summary>💡 Installing ffmpeg on Windows</summary>

```powershell
winget install Gyan.FFmpeg
```

Then open a new terminal so it's on your `PATH`. MarkerFFT uses it automatically, only for files
it can't open by itself.

</details>

---

## 🖥️ The GUI

Double-click **`OS FFT.hta`**. It's a plain HTML page; the `.hta` ending lets Windows run Python
from it without any server. Keep it next to `main.py` and the `osfft` folder.

### How to use it

1. **Choose your song.** The sequence is saved next to it, with a name filled in for you.
2. **Choose a style.** *Publish on OS* is a good start.
3. Press <kbd>Convert</kbd>. The steps light up as it works, and <kbd>Stop</kbd> cancels without
   touching any old file.
4. When it's done, the window tells you how to play it, with buttons to open Online Sequencer, show
   the file and listen to the preview.

**Want more control?** Press <kbd>Show advanced settings</kbd> for every setting, where to save, and
the log. Each setting has a short explanation and an <kbd>Undo</kbd> button, and there's a search box.

> [!TIP]
> Found settings you love? **Save them as your own style** at the bottom of the
> advanced settings. They're kept in `gui_settings.json`
> next to the GUI.

### 🎚️ Presets

The window calls these *styles*.

| Preset | What it's for | What it changes |
|:--|:--|:--|
| 📤 **Publish on OS** | You can post it :D | Aims for just under 1,400,000 markers |
| 💎 **Best quality** | HOW IS THIS SO ACCURATE. Might be too many markers to publish. | No marker target, tight errors everywhere |
| 🥁 **Punchy** | Go hits! | Spends more markers on hits, shorter loudness windows |
| 🥔 **Light** | If you have a potato computer. | 88 voices instead of 144, and pitch and pan jump in tiny steps instead of gliding. Less than half the work for your computer while it plays |
| 〰️ **Sines only** | Goodbye noise. | Turns the 32 noise voices off |

---

## ⌨️ The command line

```powershell
python main.py song.mp3 -o song.sequence --preview song_preview.wav
```

Run `python main.py` with **no arguments** to be asked for everything step by step.

<details>
<summary><b>All options</b></summary>

| Option | Default | What it does |
|:--|:--|:--|
| `input` | — | The song: mp3, wav, flac, ogg (and more with ffmpeg) |
| `-o`, `--output` | `<song>_os_fft.sequence` | Output file, ending in `.sequence` or `.json` |
| `--bpm` | `900` | Tick speed, not the song's tempo |
| `--subticks` | `6` | Volume points per tick. `1` = whole ticks only |
| `--target-markers` | `1400000` | Land at or just under this many markers. `0` = no target |
| `--vol-tol` | `1.5` | Volume error in dB |
| `--detune-tol` | `5.0` | Pitch error in cents |
| `--noise-gain` | `0.85` | Loudness of the noise voices |
| `--loudness` | `1.0` | How loud the result is. `1` = as loud as the original |
| `--no-noise` | | Sines only |
| `--workers` | `4` | Jobs at once. Lower it if memory runs out |
| `--window` | `Hann` | `Hann`, `Hamming`, `Bartlett`, `Blackman`, `Paulstretch` or `None` |
| `--sine-color` | `FFFFFF` | Color of the sine notes in OS |
| `--noise-color` | `FF3B30` | Color of the noise notes in OS |
| `--no-gradient` | | Same color for every voice, instead of dark lows to bright highs |
| `--no-fast-graphics` | | Don't turn on OS's Fast Graphics when the song starts |
| `--preview WAV` | | Also render roughly what OS will play, and score it against the original |

</details>

> [!TIP]
> `--preview` is the fastest way to judge a conversion: it renders the voices the way OS plays them
> and prints how closely the result matches the original song.

---

## 📤 Publishing on Online Sequencer

> [!IMPORTANT]
> **Keep the `.sequence` file under about 28 MB** (roughly **1.4 million markers**).
> OS will happily *save* bigger files and give them an ID, but its server can't load them
> afterwards, so the published page comes out **empty**. Much bigger files (around 65 MB) fail
> to save at all.

| File size | What happens |
|:--|:--|
| ✅ up to ~28 MB | Saves, publishes and plays |
| ⚠️ ~28 – 65 MB | Saves and gets an ID, but the published page is empty |
| ❌ ~65 MB and up | The save itself fails |

The GUI warns you when a finished file is over 28 MB, and the **Publish on OS** preset stays
under it.

**Checklist**

- [ ] File under 28 MB
- [ ] Imported into the OS editor and played back fine
- [ ] Published
- [ ] Reloaded the published page to check the notes are there

### ⏱️ 900 vs 1800 BPM

BPM here sets the **tick speed**, not the song's tempo. A tick is a quarter of a beat.

| BPM | Ticks per second | Good for |
|:--:|:--:|:--|
| `900` | 60 | Most songs (the default) |
| `1800` | 120 | Busy songs with lots going on. Use *Volume points per tick* `1`–`3` and *Shortest pitch* `4` to stay under the size limit |

Both publish fine.

> [!NOTE]
> The result is made **as loud as the original song**, so OS may well show its **"too loud"**
> warning. It's a rough check that adds up every voice's volume, not real clipping. If it really
> is too loud, turn your volume down, or lower the *Loudness* setting. 🔉

---

## ⚙️ Every setting

Every setting the GUI shows, with its default. The GUI, `osfft/config.py` and
`osfft/settings.json` are where they live.

<details>
<summary><b>Size and speed</b> · 4 settings</summary>

| Setting | Default | Range | What it does |
|:--|:--|:--|:--|
| **Target markers** | `0` | 0 to 20,000,000 | The converter lands close to this. 0 = no target. OS can't load published files over about 28 MB (roughly 1.4 million markers), even when saving works. |
| **BPM** | `900` | 60 to 3000 | Sets the tick speed, not the song's tempo. 900 BPM = 60 ticks a second. |
| **Volume points per tick** | `6` | 1 to 12 | More = tighter attacks. 1 = whole ticks only, like spl@. |
| **Jobs at once** | `4` | 1 to 4 | Lower it if your PC runs out of memory. The result is the same. |

</details>

<details>
<summary><b>Less lag in OS</b> · 3 settings</summary>

| Setting | Default | Range | What it does |
|:--|:--|:--|:--|
| **Sine voices** | `112` | 8 to 112 | Fewer = less lag while playing, but busy songs lose detail. This matters far more than the marker count. |
| **Wide noise** | on | on / off | Two noise voices per band for real stereo. Off = 16 voices fewer, so less lag. |
| **Glide pitch and pan** | on | on / off | Off = they jump in tiny steps instead. Less lag, and hard to hear. |

</details>

<details>
<summary><b>Loudness</b> · 1 setting</summary>

| Setting | Default | Range | What it does |
|:--|:--|:--|:--|
| **Loudness** | `1.0` | 0.05 to 2 | 1 = as loud as the original song. 0.5 = half the volume. Above 1 may distort. |

</details>

<details>
<summary><b>Look in OS</b> · 4 settings</summary>

| Setting | Default | Range | What it does |
|:--|:--|:--|:--|
| **Sine color** | `#FFFFFF` | — | Six-digit hex color. |
| **Noise color** | `#FF3B30` | — | Six-digit hex color. |
| **Dark-to-light gradient** | on | on / off | Low voices are darker, high ones brighter. |
| **Fast Graphics** | on | on / off | Turns on OS's simpler, less laggy look while the song plays. |

</details>

<details>
<summary><b>Noise</b> · 5 settings</summary>

| Setting | Default | Range | What it does |
|:--|:--|:--|:--|
| **Use noise voices** | on | on / off | For breath, consonants, cymbals and hiss. |
| **Noise loudness** | `0.85` | 0 to 3 | 1 = all the noise that was measured. Lower = less hiss. |
| **Noise takeover** | `0.0` | 0 to 1 | How much noisy sound the sines hand over to the noise voices. |
| **Noise cutoff** | `0.0` | 0 to 1 | Bands less noisy than this fade out. 0 = off. |
| **Noise solver rounds** | `100` | 1 to 2000 | More = noise levels fitted a little better, but slower. |

</details>

<details>
<summary><b>Attacks</b> · 6 settings</summary>

| Setting | Default | Range | What it does |
|:--|:--|:--|:--|
| **Keep hits apart** | on | on / off | Stops a hit from leaking into the moment before it. |
| **Hit strictness** | `3.0` | 0 to 20 | Higher = only clear hits count as hits. |
| **Longest window moved at hits** | `2048` | 0 to 16384 | In samples. Longer windows stay put, which keeps busy bass in tune. |
| **Hit focus** | `2.5` | 1 to 10 | Spends more markers on hits and fewer elsewhere. 1 = the same everywhere. |
| **Sharpen timing** | on | on / off | Puts fast loudness changes back after the long windows blur them. |
| **Loudness windows** | 1024 / 512 / 256 | 32 to 2048 | Samples for low, middle and high sounds. Shorter = sharper, but bass can wobble. |

</details>

<details>
<summary><b>Finding pitches</b> · 5 settings</summary>

| Setting | Default | Range | What it does |
|:--|:--|:--|:--|
| **Pitch windows** | 0 Hz → 4096<br>500 Hz → 2048<br>2000 Hz → 1024<br>6000 Hz → 512 | 128 to 32768 | start Hz:window samples. Longer = pitches separate better but blur in time. |
| **Window shape** | `Hann` | Hann, Hamming, Bartlett, Blackman, Paulstretch, None | Hann is the safe choice. |
| **Quietest pitch (dB)** | `-65.0` | -140 to 0 | Ignores pitches this far below the loudest. Lower = more detail, more markers. |
| **Quietest treble (dB)** | `-90.0` | -140 to 0 | The same, above 6 kHz. |
| **Quietest neighbour (dB)** | `-40.0` | -100 to 0 | Ignores pitches this far below a louder one right next to them. |

</details>

<details>
<summary><b>Voices and stereo</b> · 8 settings</summary>

| Setting | Default | Range | What it does |
|:--|:--|:--|:--|
| **Largest pitch jump** | `1.0` | 0.05 to 12 | In semitones per step. A bigger jump starts a new pitch. |
| **Gap to bridge** | `8` | 0 to 60 | A pitch may vanish for this many volume points without restarting. |
| **Shortest pitch (ticks)** | `2.0` | 0.1 to 60 | Shorter blips are left out. |
| **Hold voices** | `5.0` | 1 to 50 | When voices run out, a new pitch must be this many times louder to steal one. Higher = fewer chopped notes. |
| **Treble priority** | `0.35` | 0 to 2 | Helps quiet highs, like consonants, win a voice when all are busy. |
| **Loudness correction** | `1.0` | 0 to 1 | Pulls the sines towards the original's loudness. |
| **Stereo width** | `0.8` | 0 to 1 | Higher = wider. Lower = slightly truer tone in each ear. |
| **Split ears below** | `0.6` | -1 to 1 | Pitches whose ears match less than this get a left and a right voice. |

</details>

<details>
<summary><b>Marker detail</b> · 12 settings</summary>

| Setting | Default | Range | What it does |
|:--|:--|:--|:--|
| **Loudest volume** | `0.8` | 0.05 to 2 | Marker volume of the loudest pitches. For how loud the song is, use Loudness. |
| **Volume error (dB)** | `1.5` | 0.05 to 12 | Higher = fewer markers. A marker target adjusts this further. |
| **Quiet volume error** | `0.0015` | 1e-05 to 0.1 | Volume error that is always fine, however quiet the sound. |
| **Pitch error (cents)** | `5.0` | 0.1 to 50 | 100 cents = one semitone. |
| **Largest pitch error (cents)** | `30.0` | 0.1 to 100 | Pitch error never goes past this, whatever the marker target. |
| **Pan error** | `0.1` | 0.001 to 1 | On OS's -1 to 1 pan scale. |
| **Largest pan error** | `0.07` | 0.001 to 1 | Pan error never goes past this, whatever the marker target. |
| **Noise error factor** | `6.0` | 0.1 to 30 | Noise voices may be this many times less exact. |
| **Volume smoothing** | `5` | 0 to 60 | Evens out small wiggles over this many points. Attacks stay sharp. |
| **Fit volume lines** | on | on / off | Fits lines to the whole curve instead of single points. |
| **Drop covered pitches (dB)** | `0.0` | 0 to 100 | Leaves out pitches this far below what covers them. 0 = keep all. |
| **Masking** | `0.0` | 0 to 1 | Allows more error under louder sounds. It hurt the tone in tests, so 0 is best. |

</details>

---

## 🔬 How it works

```mermaid
flowchart LR
    A[🎵 Song] --> B[spectrum.py<br/>find pitches]
    A --> H[hits.py<br/>find hits]
    H --> B
    B --> T[tracking.py<br/>pitches → notes → 112 voices]
    T --> L[loudness.py<br/>match loudness band by band]
    L --> N[noise.py<br/>fill in with 32 noise voices]
    N --> M[markers.py<br/>thin curves into markers]
    M --> V[level.py<br/>match the original's volume]
    V --> S[sequence.py<br/>write .sequence]
    S --> O[🎹 Online Sequencer]
    V -. optional .-> R[render.py + evaluate.py<br/>preview & score]
```

| Step | File | What happens |
|:--:|:--|:--|
| 1 | `osfft/audio.py` | Loads the song in stereo, falling back to ffmpeg for formats it can't open. |
| 2 | `osfft/hits.py` | Finds hits (drums, plucks, consonants) so the long windows don't smear them backwards in time. |
| 3 | `osfft/spectrum.py` | Finds the pitches at every tick. Long windows for bass, short ones for treble, then sharpens their timing again. |
| 4 | `osfft/tracking.py` | Joins pitches into notes, places them in stereo and hands them to the 112 sine voices. A note that's playing keeps its voice unless something much louder needs it. |
| 5 | `osfft/loudness.py` | Matches the sines' loudness to the original, band by band. |
| 6 | `osfft/noise.py` | Sets the noise voices to fill in what the sines can't. |
| 7 | `osfft/markers.py` | Thins every curve into as few volume, pan and detune markers as possible, adjusting the allowed error until it lands near the marker target. |
| 8 | `osfft/level.py` | Makes the whole song as loud as the original, using the note volumes and the song volume. |
| 9 | `osfft/sequence.py` | Writes OS's protobuf `.sequence` format. |
| — | `osfft/render.py`, `osfft/evaluate.py` | Preview and scoring. |
| — | `osfft/config.py`, `osfft/settings.json` | Every setting with its default, and how the GUI shows them. |
| — | `docs/`, `osfft/sync_web.py` | The website: the same converter in JavaScript, and a tool that keeps its settings the same as Python's. |
| — | `osfft/job.py`, `osfft/pick.ps1` | How the GUI runs a conversion and shows Windows' file pickers. |

<details>
<summary><b>📖 OS terms used here</b></summary>

| Term | Meaning |
|:--|:--|
| **Tick** | A quarter of a beat. At 900 BPM that's 60 a second. |
| **Marker** | A point on a voice's automation lane that sets its volume, pan or detune. |
| **Detune** | Bends a voice's pitch, in cents (100 cents = one semitone). |
| **Volume points per tick** | How many volume markers can sit inside one tick. More = tighter attacks. |
| **Voice** | One Synthesizer instrument copy holding one long note. |

</details>

---

## ❓ FAQ

<details>
<summary><b>My published sequence is empty!</b></summary>

The file was too big for OS's server to load, even though it saved. Keep it under about 28 MB:
use the **Publish on OS** preset, or lower *Target markers*.

</details>

<details>
<summary><b>It says the song can't be read.</b></summary>

Install [ffmpeg](#-requirements). Some sites hand out M4A files with an `.mp3` name, and those need
ffmpeg to open.

</details>

<details>
<summary><b>My computer runs out of memory.</b></summary>

Press **Try again with less memory** when the GUI offers it, or lower **Jobs at once** (`--workers`) to
1 or 2. The result is exactly the same, just slower.

</details>

<details>
<summary><b>OS says it's too loud.</b></summary>

That warning just adds up every voice's volume; it isn't real clipping. If it actually sounds too
loud, turn your volume down or lower the *Loudness* setting.

</details>

<details>
<summary><b>The hits sound soft.</b></summary>

Try the **Punchy** preset, or raise *Hit focus* and *Volume points per tick*.

</details>

<details>
<summary><b>Why an <code>.hta</code> file and not a normal web page?</b></summary>

A normal web page isn't allowed to run Python on your computer. An `.hta` is the same HTML, but
Windows lets it start programs, so the GUI works with no server and nothing to install.

</details>

---

## 🙏 Credits

Made by [Sans_the_Skeleton](https://onlinesequencer.net/members/195356).

The sines-plus-noise marker method comes from [spl@](https://onlinesequencer.net/members/102139)'s FFT sequences on Online Sequencer.

## 📄 License

[MIT](LICENSE)
