// Facts about how Online Sequencer plays things. The same as osfft/osmodel.py, which explains them.
export const SYNTH_ID = 55, CLONE_STEP = 10000;
export const SET_VOLUME = 1, SET_PAN = 2, SET_DETUNE = 11, SET_FAST_GRAPHICS = 9;
export const MAX_VOLUME = 2, MAX_NOTE_VOLUME = 5, MAX_SONG_VOLUME = 2;
export const INSTRUMENT_GAIN = 0.1, DETUNE_GLIDE_SEC = 0.01, FIRST_NOTE_TYPE = 24, NOISE_POWER = 1 / 3;
export const NUM_SINES = 56, NUM_NOISE = 16, VOICES_PER_BANK = 72, BANKS = 2;

export const NOISE_BANDS = [
  [445.72015380859375, 4.213551044464111], [604.56494140625, 4.629324436187744],
  [800.5740966796875, 4.965520858764648], [1042.49755859375, 5.237534999847412],
  [1341.1239013671875, 5.457696914672852], [1709.765380859375, 5.635931015014648],
  [2164.8525390625, 5.780242919921875], [2726.667236328125, 5.897100448608398],
  [3420.247314453125, 5.991734027862549], [4276.50244140625, 6.068374156951904],
  [5333.5908203125, 6.130444526672363], [6638.62158203125, 6.180716514587402],
  [8249.7529296875, 6.221433162689209], [10238.783203125, 6.2544121742248535],
  [12694.353515625, 6.281123638153076], [15725.8935546875, 6.302759170532227]];

// Every voice in the order its markers are written: 112 sines, then the noise bands in pairs.
export const SINE_CLONES = [], UNITS = [];
for (let b = 0; b < BANKS; b++) for (let v = 0; v < NUM_SINES; v++) SINE_CLONES.push(b * VOICES_PER_BANK + v);
for (const c of SINE_CLONES) UNITS.push({ clone: c, band: -1, gen: 0 });
for (let j = 0; j < NUM_NOISE; j++) for (let b = 0; b < BANKS; b++) UNITS.push({ clone: b * VOICES_PER_BANK + NUM_SINES + j, band: j, gen: b });

/** The units a song gets. Even a silent one makes OS work, so leave out what isn't needed. */
export const usedUnits = cfg => UNITS.map((_, i) => i).filter(i => UNITS[i].band < 0 ? i < cfg.sine_voices : cfg.use_noise && (cfg.wide_noise || !UNITS[i].gen));

export const ticksPerSecond = bpm => bpm / 60 * 4;
export const instrumentId = clone => clone * CLONE_STEP + SYNTH_ID;
export const noteHz = type => Math.floor(440 * 2 ** ((type - FIRST_NOTE_TYPE - 33) / 12) + 0.5);
export const cloneHz = clone => noteHz(FIRST_NOTE_TYPE + clone % VOICES_PER_BANK);

export function bandpass(fc, q, sr) {         // Web Audio's biquad: b0, b1, b2, a1, a2
  const w = 2 * Math.PI * fc / sr, a = Math.sin(w) / (2 * q);
  return [a / (1 + a), 0, -a / (1 + a), -2 * Math.cos(w) / (1 + a), (1 - a) / (1 + a)];
}
export function bandpassPower(f, fc, q, sr) {
  const [b0, b1, b2, a1, a2] = bandpass(fc, q, sr), w = 2 * Math.PI * f / sr;
  const c1 = Math.cos(w), s1 = -Math.sin(w), c2 = Math.cos(2 * w), s2 = -Math.sin(2 * w);
  const nr = b0 + b1 * c1 + b2 * c2, ni = b1 * s1 + b2 * s2, dr = 1 + a1 * c1 + a2 * c2, di = a1 * s1 + a2 * s2;
  return (nr * nr + ni * ni) / (dr * dr + di * di);
}
