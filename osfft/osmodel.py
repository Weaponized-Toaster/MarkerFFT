"""
Facts about how Online Sequencer actually plays things.

Everything here was read out of the JavaScript that onlinesequencer.net serves,
so if OS playback ever changes, this is the file to update.

  * Grid: 1 tick = a quarter of a beat, so ticks/sec = bpm / 60 * 4.
  * Note pitch is ROUNDED to a whole Hz (getFrequency), e.g. C2 = 65, not 65.41.
    Detune has to be measured from the rounded pitch.
  * A voice's gain is 0.1 * its volume marker * its note's volume. The mix is multiplied
    by the song volume and then hard clipped at +-1.
  * blend=True ramps linearly from the PREVIOUS MARKER to this one, no matter
    how long ago that previous marker was.
  * blend=False on volume is an instant step.
  * blend=False on detune is NOT instant: OS glides it over 10 ms.
  * Marker times are floats. Volume markers between ticks are scheduled exactly, but
    detune is re-sent at every tick (with that glide), so keep detune on whole ticks.
  * The noise synth is uniform random [-1, 1] through a Web Audio bandpass.
"""
import numpy as np

SYNTH_ID = 55               # "Synthesizer" instrument
CLONE_STEP = 10000          # clone n has id n * 10000 + 55
SET_VOLUME, SET_PAN, SET_DETUNE = 1, 2, 11
SET_FAST_GRAPHICS = 9       # for the whole song, so its instrument is 0
MAX_VOLUME = 2.0            # of a volume marker, in OS's editor
MAX_NOTE_VOLUME = 5.0       # of a note, also in the editor
MAX_SONG_VOLUME = 2.0
INSTRUMENT_GAIN = 0.1
DETUNE_GLIDE_SEC = 0.010
FIRST_NOTE_TYPE = 24        # NoteType number of C2
NOISE_POWER = 1.0 / 3.0     # variance of uniform [-1, 1]

NUM_SINES = 56
NUM_NOISE = 16
VOICES_PER_BANK = NUM_SINES + NUM_NOISE
BANKS = 2                   # two full sets of 72 = 144 instruments

# Clone numbers of every sine, and of the two noise generators for each band.
SINE_CLONES = [b * VOICES_PER_BANK + v for b in range(BANKS) for v in range(NUM_SINES)]
NOISE_CLONES = [[b * VOICES_PER_BANK + NUM_SINES + j for b in range(BANKS)] for j in range(NUM_NOISE)]


def used_clones(cfg):
    """The clones a song gets. Even a silent one makes OS work, so leave out what isn't needed."""
    noise = [c for pair in NOISE_CLONES for c in pair[:2 if cfg.wide_noise else 1]] if cfg.use_noise else []
    return sorted(SINE_CLONES[:cfg.sine_voices] + noise)


# (centre Hz, Q) of the 16 noise clones, from spl@'s "undertale the musical v2"
NOISE_BANDS = [
    (445.72015380859375, 4.213551044464111),
    (604.56494140625, 4.629324436187744),
    (800.5740966796875, 4.965520858764648),
    (1042.49755859375, 5.237534999847412),
    (1341.1239013671875, 5.457696914672852),
    (1709.765380859375, 5.635931015014648),
    (2164.8525390625, 5.780242919921875),
    (2726.667236328125, 5.897100448608398),
    (3420.247314453125, 5.991734027862549),
    (4276.50244140625, 6.068374156951904),
    (5333.5908203125, 6.130444526672363),
    (6638.62158203125, 6.180716514587402),
    (8249.7529296875, 6.221433162689209),
    (10238.783203125, 6.2544121742248535),
    (12694.353515625, 6.281123638153076),
    (15725.8935546875, 6.302759170532227),
]


def ticks_per_second(bpm):
    return bpm / 60.0 * 4.0


def instrument_id(clone):
    return clone * CLONE_STEP + SYNTH_ID


def clone_hz(clone):
    return note_hz(FIRST_NOTE_TYPE + clone % VOICES_PER_BANK)


def pan_value(left, right):
    """Pan position that gives this left/right balance (equal-power, like Web Audio)."""
    return np.arctan2(right, left) * 4 / np.pi - 1


def pan_gains(pan):
    angle = (np.clip(pan, -1, 1) + 1) * np.pi / 4
    return np.cos(angle), np.sin(angle)


def note_hz(note_type):
    """The frequency OS gives a note, including its rounding to whole Hz."""
    i = note_type - FIRST_NOTE_TYPE
    return float(np.floor(440.0 * 2.0 ** ((i - 33) / 12.0) + 0.5))


def bandpass_coeffs(fc, q, sr):
    """Web Audio 'bandpass' biquad (0 dB at the centre)."""
    w = 2 * np.pi * fc / sr
    a = np.sin(w) / (2 * q)
    return np.array([a, 0, -a]) / (1 + a), np.array([1, -2 * np.cos(w) / (1 + a), (1 - a) / (1 + a)])


def bandpass_power(freqs, fc, q, sr):
    """Power response |H(f)|^2 of that filter."""
    b, a = bandpass_coeffs(fc, q, sr)
    z = np.exp(-2j * np.pi * np.asarray(freqs) / sr)
    return np.abs((b[0] + b[1] * z + b[2] * z * z) / (a[0] + a[1] * z + a[2] * z * z)) ** 2
