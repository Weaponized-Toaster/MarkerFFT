"""All the knobs in one place."""
from dataclasses import dataclass


@dataclass
class Config:
    bpm: int = 900
    sr: int = 44100
    workers: int = 4                # jobs at once; fewer needs less memory, same result
    # Volume points per tick. 6 = also use marker times between ticks (e.g. 10.5), which
    # OS plays exactly and which makes attacks tighter. Set 1 for whole ticks only.
    subticks: int = 6

    # --- spectrum.py: finding the pitches ---
    # (from Hz, window length in samples). Long windows separate close pitches,
    # short ones follow fast changes, so bass gets long and treble gets short.
    regions: tuple = ((0.0, 4096), (500.0, 2048), (2000.0, 1024), (6000.0, 512))
    window: str = "Hann"
    # Windows (samples) for the loudness curves below 600 Hz, below 2500 Hz, and above.
    # Shorter = sharper attacks, but too short makes steady bass wobble.
    envelope_windows: tuple = (1024, 512, 256)
    split_at_hits: bool = True      # keep windows from looking across a hit
    hit_window_max: int = 2048      # longer pitch windows than this stay centred at hits
    hit_strictness: float = 3.0     # higher = only clear hits count
    peak_floor_db: float = -65.0    # ignore peaks this far below the song's loudest peak
    treble_floor_db: float = -90.0  # the same above 6 kHz, where everything is quieter
    neighbour_db: float = -40.0     # ignore peaks this far below a louder close neighbour
    use_envelope: bool = True       # put sharp timing back into the long windows

    # --- tracking.py: joining pitches into voices ---
    sine_voices: int = 112          # OS works for every voice all the time, so fewer = less lag
    max_jump_semitones: float = 1.0
    max_gap: int = 8                # a pitch may go missing for this many frames
    min_track_ticks: float = 2.0      # shorter blips are left to the noise voices
    hold: float = 5.0               # a newcomer must be this many times louder to take a voice in use
    split_below: float = 0.6        # ears less in sync than this get a voice each
    width: float = 0.8              # 0..1, pan outwards to make up for ears out of sync
    treble_bias: float = 0.35       # how strongly quiet highs (consonants) win voices

    # --- noise.py ---
    use_noise: bool = True
    wide_noise: bool = True         # two noise voices per band; one is lighter but less wide
    sine_fill: float = 1.0          # 0..1, correct sine loudness towards the original's
    noise_takeover: float = 0.0     # 0..1, how much noisy sound the sines hand to the noise
    noise_gain: float = 0.85        # 1 = all the noise we measure; lower = less hiss

    noise_knee: float = 0.0         # bands less noisy than this (0..1) get faded out

    # --- level.py ---
    loudness: float = 1.0           # 1 = as loud as the original

    # --- markers.py ---
    target_volume: float = 0.8      # marker volume of the loudest partials; level.py sets the real loudness
    vol_tol_db: float = 1.5         # allowed volume error when thinning markers
    detune_tol: float = 5.0         # allowed pitch error in cents
    detune_cap: float = 30.0        # never allow more pitch error than this, whatever the marker target
    pan_tol: float = 0.1            # allowed pan error (-1..1 scale)
    pan_cap: float = 0.07           # never allow more pan error than this
    glide: bool = True              # slide pitch and pan; jumping instead is much less work for OS
    vol_fit: bool = True            # fit volume lines to the whole curve, not to single points
    hit_focus: float = 2.5          # more exact at hits, less exact elsewhere (1 = same everywhere)
    vol_smooth: int = 5             # even out volume wiggles over this many points, not at attacks
    drop_db: float = 0.0            # leave out pitches this far below what covers them (0 = keep all)
    masking: float = 0.0            # 0..1, allow more error where louder sound nearby covers it
    noise_tol: float = 6.0          # noise voices may be this many times less exact
    quiet_tol: float = 0.0015       # volume error always allowed, however quiet
    noise_iterations: int = 100
    target_markers: int = 0         # 0 = use the tolerances as they are

    # --- export.py ---
    sine_color: str = "FFFFFF"
    noise_color: str = "FF3B30"
    gradients: bool = True
    fast_graphics: bool = True      # start with a marker that turns on OS's Fast Graphics
