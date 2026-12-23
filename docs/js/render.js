// The preview: play the markers the way Online Sequencer does. See osfft/render.py.
import * as om from './osmodel.js';

const BITS = 12, SIZE = 1 << BITS, SINE = Float32Array.from({ length: SIZE + 1 }, (_, i) => Math.sin(2 * Math.PI * i / SIZE));

/** Points of one setting -> breakpoints in samples, including OS's 10 ms detune glide. */
function lines(pts, n, sr, tps, first, glide) {
  if (pts.length && pts[0] === 0) first = pts[1];
  const xs = [0], ys = [first];
  let lastT = 0, lastV = first;
  for (let i = 0; i < pts.length; i += 3) {
    const tick = pts[i], v = pts[i + 1];
    let t = tick / tps * sr;
    if (!pts[i + 2]) {
      const end = t + (Number.isInteger(tick) ? glide * sr : 0);
      xs.push(t, t + 1e-3); ys.push(lastV, glide && end > lastT ? lastV + (v - lastV) * ((t - lastT) / (end - lastT)) : v);
      t = Math.max(end, t + 2e-3);
    }
    xs.push(Math.max(t, xs[xs.length - 1])); ys.push(v); lastT = t; lastV = v;
  }
  xs.push(n + 1); ys.push(lastV);
  return { xs, ys, k: 0 };
}
function fill(l, from, out) {                 // one value per sample
  const { xs, ys } = l;
  let k = l.k;
  for (let i = 0; i < out.length;) {
    const x = from + i;
    while (k + 2 < xs.length && xs[k + 1] <= x) k++;
    const stop = Math.min(out.length, Math.max(i + 1, Math.ceil(xs[k + 1]) - from)), w = xs[k + 1] - xs[k], g = w > 0 ? (ys[k + 1] - ys[k]) / w : 0;
    for (; i < stop; i++) out[i] = ys[k] + (from + i - xs[k]) * g;
  }
  l.k = k;
}

/** Mix some voices. voices: [{ unit, volume, pan, detune }], each a flat list of tick, value, blend. */
export function renderVoices({ voices, n, sr, tps, gain }) {
  const L = new Float32Array(n), R = new Float32Array(n), B = 4096, work = [0, 1, 2].map(() => new Float64Array(B));
  for (const { unit, volume, pan, detune } of voices) {
    const { clone, band } = om.UNITS[unit], hz0 = om.cloneHz(clone), g = gain * om.INSTRUMENT_GAIN;
    const lv = lines(volume, n, sr, tps, 1, 0), lp = lines(pan, n, sr, tps, 0, 0), ld = lines(detune, n, sr, tps, 0, om.DETUNE_GLIDE_SEC);
    const [b0, , b2, a1, a2] = band < 0 ? [] : om.bandpass(...om.NOISE_BANDS[band], sr);
    let phase = 0, seed = 1 + unit * 7919, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let from = 0; from < n; from += B) {
      const len = Math.min(B, n - from), [v, p, c] = work.map(w => w.subarray(0, len));
      fill(lv, from, v); fill(lp, from, p); if (band < 0) fill(ld, from, c);
      let pan0 = NaN, gl = 0, gr = 0, cents0 = NaN, step = 0;       // pitch and pan are looked up every 16 samples
      for (let i = 0; i < len; i++) {
        let s;
        if (band < 0) {
          if (!(i & 15) && c[i] !== cents0) { cents0 = c[i]; step = hz0 * 2 ** (c[Math.min(i + 8, len - 1)] / 1200) / sr; }
          phase += step; if (phase >= 1) phase -= Math.floor(phase);
          if (!v[i] || step >= 0.5) continue;
          const x = phase * SIZE, k = x | 0; s = SINE[k] + (SINE[k + 1] - SINE[k]) * (x - k);
        } else {
          seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
          const x = seed / 2147483648; s = b0 * x + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = s;
        }
        if ((!(i & 15) || pan0 !== pan0) && p[i] !== pan0) { pan0 = p[i]; const a = (Math.min(Math.max(pan0, -1), 1) + 1) * Math.PI / 4; gl = Math.cos(a) * g; gr = Math.sin(a) * g; }
        L[from + i] += s * v[i] * gl; R[from + i] += s * v[i] * gr;
      }
    }
  }
  return { L, R };
}

export function wav(L, R, sr) {               // 16-bit
  const n = L.length, b = new DataView(new ArrayBuffer(44 + n * 4)), text = (at, s) => [...s].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); b.setUint32(4, 36 + n * 4, true); text(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 2, true);
  b.setUint32(24, sr, true); b.setUint32(28, sr * 4, true); b.setUint16(32, 4, true); b.setUint16(34, 16, true); text(36, 'data'); b.setUint32(40, n * 4, true);
  const s = new Int16Array(b.buffer, 44);
  for (let i = 0; i < n; i++) { s[2 * i] = Math.max(-1, Math.min(1, L[i])) * 32767; s[2 * i + 1] = Math.max(-1, Math.min(1, R[i])) * 32767; }
  return b.buffer;
}
