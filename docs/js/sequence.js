// Loudness, instruments, notes and the .sequence file itself. See osfft/level.py, export.py and sequence.py.
import { rint } from './dsp.js';
import * as om from './osmodel.js';

const round4 = x => rint(x * 1e4) / 1e4;

/** Put every voice's rows in order of time. Returns { time (ticks), setting, unit, value, blend }. */
export function sortMarkers(units, nFrames, sub) {
  const at = new Uint32Array(nFrames + 2);
  let n = 0;
  for (const { rows } of units) { n += rows.length / 4; for (let i = 0; i < rows.length; i += 4) at[rows[i] + 1]++; }
  for (let t = 1; t < at.length; t++) at[t] += at[t - 1];
  const m = { n, time: new Float64Array(n), setting: new Uint8Array(n), unit: new Uint8Array(n), value: new Float64Array(n), blend: new Uint8Array(n) };
  for (const { unit, rows } of units) for (let i = 0; i < rows.length; i += 4) {
    const k = at[rows[i]]++;
    m.time[k] = rows[i] / sub; m.setting[k] = rows[i + 1]; m.unit[k] = unit; m.value[k] = round4(rows[i + 2]); m.blend[k] = rows[i + 3];
  }
  return m;
}

/** Average power (left + right) OS plays these markers at, with all other volumes at 1. */
function playedPower(m, nTicks, sr) {
  const unit = om.UNITS.map(({ band }) => {
    if (band < 0) return 0.5;
    let s = 0;
    for (let i = 0; i < 8192; i++) s += om.bandpassPower(sr / 2 * i / 8191, ...om.NOISE_BANDS[band], sr);
    return om.NOISE_POWER * s / 8192;
  });
  const lastT = new Float64Array(unit.length).fill(-1), lastV = new Float64Array(unit.length);
  let total = 0;
  const add = (u, t, a, b) => { if (lastT[u] >= 0) total += unit[u] * (a * a + a * b + b * b) / 3 * (t - lastT[u]); };
  for (let i = 0; i < m.n; i++) if (m.setting[i] === om.SET_VOLUME) {
    const u = m.unit[i];
    add(u, m.time[i], lastV[u], m.blend[i] ? m.value[i] : lastV[u]);
    lastT[u] = m.time[i]; lastV[u] = m.value[i];
  }
  for (let u = 0; u < unit.length; u++) add(u, nTicks, lastV[u], lastV[u]);
  return total * om.INSTRUMENT_GAIN ** 2 / Math.max(nTicks, 1);
}

/** Note and song volume that make it as loud as the original. Raises the markers too if those aren't enough. */
export function matchLevel(have, m, nTicks, cfg) {
  const ours = playedPower(m, nTicks, cfg.sr);
  if (!have || !ours) return { note: 1, song: 1 };
  const gain = cfg.loudness * Math.sqrt(have / ours), note = Math.min(gain, om.MAX_NOTE_VOLUME);
  const song = note ? Math.min(Math.max(gain / note, 1), om.MAX_SONG_VOLUME) : 1, rest = note ? gain / (note * song) : 1;
  if (rest > 1.001) for (let i = 0; i < m.n; i++) if (m.setting[i] === om.SET_VOLUME) m.value[i] = round4(Math.min(m.value[i] * rest, om.MAX_VOLUME));
  return { note: round4(note), song: round4(song) };
}

/** Protocol Buffers writer. Like OS itself, it leaves out values that are zero. */
class Writer {
  constructor(size) { this.b = new Uint8Array(size); this.v = new DataView(this.b.buffer); this.n = 0; }
  varint(x) { while (x > 127) { this.b[this.n++] = x % 128 | 128; x = Math.floor(x / 128); } this.b[this.n++] = x; }
  integer(field, x) { if (x) { this.varint(field << 3); this.varint(x); } return this; }
  real(field, x) { if (x) { this.varint(field << 3 | 5); this.v.setFloat32(this.n, x, true); this.n += 4; } return this; }
  message(field, w) { this.varint(field << 3 | 2); this.varint(w.n); this.b.set(w.b.subarray(0, w.n), this.n); this.n += w.n; return this; }
  bytes() { return this.b.slice(0, this.n); }
}

function color(hex, i, total, gradient) {
  const k = gradient ? 0.25 + 0.75 * i / (total - 1) : 1, c = [0, 2, 4].map(j => rint(parseInt(hex.slice(j, j + 2), 16) * k));
  return 0xFF000000 + c[0] * 65536 + c[1] * 256 + c[2];
}

export function encode(m, nTicks, cfg, level) {
  const w = new Writer(m.n * 24 + 65536), settings = new Writer(32768), empty = new Writer(0);
  const clones = om.usedUnits(cfg).map(u => om.UNITS[u].clone).sort((a, b) => a - b);
  settings.integer(1, cfg.bpm);
  for (const c of clones) {
    const v = c % om.VOICES_PER_BANK, noise = v >= om.NUM_SINES, [fc, q] = noise ? om.NOISE_BANDS[v - om.NUM_SINES] : [20000, 0];
    const synth = new Writer(64).integer(1, noise ? 4 : 0).message(2, empty).message(3, empty).real(4, fc).real(5, q).integer(6, noise ? 2 : 0);
    const paint = noise ? color(cfg.noise_color, v - om.NUM_SINES, om.NUM_NOISE, cfg.gradients) : color(cfg.sine_color, v, om.NUM_SINES, cfg.gradients);
    // Volume is left at 0 on purpose: the markers set it.
    const inst = new Writer(128).integer(10, 1).integer(19, 12).real(20, 0.5).integer(17, paint).message(14, synth);
    settings.message(3, new Writer(160).integer(1, om.instrumentId(c)).message(2, inst));
  }
  settings.real(4, 1 - level.song);
  w.message(1, settings);
  for (const c of clones) {
    w.message(2, new Writer(64).integer(1, om.FIRST_NOTE_TYPE + c % om.VOICES_PER_BANK).real(3, nTicks).integer(4, om.instrumentId(c)).real(5, level.note));
  }
  if (cfg.fast_graphics) w.message(3, new Writer(32).integer(2, om.SET_FAST_GRAPHICS).real(4, 1));
  const ids = om.UNITS.map(u => om.instrumentId(u.clone));
  for (let i = 0; i < m.n; i++) {
    w.b[w.n] = 0x1a;
    const from = w.n + 2; w.n = from;         // always under 128 bytes, so the length takes one
    w.real(1, m.time[i]).integer(2, m.setting[i]).integer(3, ids[m.unit[i]]).real(4, m.value[i]);
    if (m.blend[i]) { w.b[w.n++] = 0x28; w.b[w.n++] = 1; }
    w.b[from - 1] = w.n - from;
  }
  return w.bytes();
}
