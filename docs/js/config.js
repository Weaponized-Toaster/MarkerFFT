// Every setting and its default, copied from osfft/config.py by osfft/sync_web.py.
export const DEFAULTS = {
  "bpm": 900,
  "sr": 44100,
  "subticks": 6,
  "regions": [
    [
      0.0,
      4096
    ],
    [
      500.0,
      2048
    ],
    [
      2000.0,
      1024
    ],
    [
      6000.0,
      512
    ]
  ],
  "window": "Hann",
  "envelope_windows": [
    1024,
    512,
    256
  ],
  "split_at_hits": true,
  "hit_window_max": 2048,
  "hit_strictness": 3.0,
  "peak_floor_db": -65.0,
  "treble_floor_db": -90.0,
  "neighbour_db": -40.0,
  "use_envelope": true,
  "sine_voices": 112,
  "max_jump_semitones": 1.0,
  "max_gap": 8,
  "min_track_ticks": 2.0,
  "hold": 5.0,
  "split_below": 0.6,
  "width": 0.8,
  "treble_bias": 0.35,
  "use_noise": true,
  "wide_noise": true,
  "sine_fill": 1.0,
  "noise_takeover": 0.0,
  "noise_gain": 0.85,
  "noise_knee": 0.0,
  "loudness": 1.0,
  "target_volume": 0.8,
  "vol_tol_db": 1.5,
  "detune_tol": 5.0,
  "detune_cap": 30.0,
  "pan_tol": 0.1,
  "pan_cap": 0.07,
  "glide": true,
  "vol_fit": true,
  "hit_focus": 2.5,
  "vol_smooth": 5,
  "drop_db": 0.0,
  "masking": 0.0,
  "noise_tol": 6.0,
  "quiet_tol": 0.0015,
  "noise_iterations": 100,
  "target_markers": 0,
  "sine_color": "FFFFFF",
  "noise_color": "FF3B30",
  "gradients": true,
  "fast_graphics": true
};
