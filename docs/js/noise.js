// Step 3: drive the noise voices with the part of the sound that has no pitch. See osfft/noise.py.
import { clip, hanning, pairPower, pairSpectrum, plan, rint, sumSq } from './dsp.js';
import { clearOfHits } from './hits.js';
import { NOISE_BANDS, NOISE_POWER, NUM_NOISE, bandpassPower } from './osmodel.js';

export function slices(sr) {                  // one slice of the spectrum per band, plus one below and one above
  const c = NOISE_BANDS.map(b => b[0]);
  return [0, 350, ...c.slice(1).map((x, i) => Math.sqrt(x * c[i])), 17500, sr / 2 + 1];
}
const SIZES = [[0, 1500, 4096], [1500, 5000, 2048], [5000, 1e9, 1024]].map(([lo, hi, size]) =>
  ({ size, bands: NOISE_BANDS.map((b, i) => i).filter(i => lo <= NOISE_BANDS[i][0] && NOISE_BANDS[i][0] < hi) }));

function median(a, n) {                       // sorts the first n values of a
  for (let i = 1; i < n; i++) { const x = a[i]; let j = i - 1; for (; j >= 0 && a[j] > x; j--) a[j + 1] = a[j]; a[j + 1] = x; }
  return n & 1 ? a[n >> 1] : (a[n / 2 - 1] + a[n / 2]) / 2;
}

/** Total power per slice, the share of each band that is noise, and the ears' products, for frames from..to. */
export function noiseMeasure({ L, R, off, sr, fps, from, to, hits }) {
  const n = to - from, edges = slices(sr), ns = edges.length - 1, nFft = 4096, nb = NUM_NOISE;
  const total = [new Float32Array(n * ns), new Float32Array(n * ns)], share = [new Float32Array(n * nb), new Float32Array(n * nb)];
  const ll = new Float32Array(n * nb), rr = new Float32Array(n * nb), lr = new Float32Array(n * nb);
  const pl = new Float64Array(nFft / 2 + 1), pr = new Float64Array(nFft / 2 + 1);
  {
    const win = hanning(512), p = plan(nFft), move = clearOfHits(512, hits), norm = 2 / (nFft * sumSq(win));
    const which = Int32Array.from({ length: nFft / 2 + 1 }, (_, k) => { const f = k * sr / nFft; let s = 0; while (f >= edges[s + 1]) s++; return s; });
    const a = new Float64Array(ns), b = new Float64Array(ns);
    for (let t = 0; t < n; t++) {
      pairSpectrum(p, L, R, off, move(rint((from + t) * sr / fps)), win); pairPower(p, pl, pr, 0, nFft / 2 + 1);
      a.fill(0); b.fill(0);
      for (let k = 0; k <= nFft / 2; k++) { a[which[k]] += pl[k]; b[which[k]] += pr[k]; }
      for (let s = 0; s < ns; s++) { total[0][t * ns + s] = a[s] * norm; total[1][t * ns + s] = b[s] * norm; }
    }
  }
  const buf = new Float64Array(4096);
  for (const { size, bands } of SIZES) {
    const win = hanning(size), p = plan(size), half = size / 2 + 1, move = clearOfHits(size, hits);
    const info = bands.map(b => {
      const [fc, q] = NOISE_BANDS[b], h = Float64Array.from({ length: half }, (_, k) => bandpassPower(k * sr / size, fc, q, sr));
      let k0 = -1, k1 = 0;
      for (let k = 0; k < half; k++) if (Math.abs(k * sr / size - fc) < fc / q * 0.75) { if (k0 < 0) k0 = k; k1 = k + 1; }
      return { b, h, k0, k1, all: h.reduce((x, y) => x + y, 0) };
    });
    for (let t = 0; t < n; t++) {
      const c = rint((from + t) * sr / fps), m = move(c);
      pairSpectrum(p, L, R, off, m, win); pairPower(p, pl, pr, 0, half);
      for (const { b, h, k0, k1, all } of info) for (let ear = 0; ear < 2; ear++) {
        const pw = ear ? pr : pl;
        let s = 0;
        for (let k = 0; k < half; k++) s += pw[k] * h[k];
        for (let k = k0; k < k1; k++) buf[k - k0] = pw[k];
        share[ear][t * nb + b] = median(buf, k1 - k0) / Math.LN2 * all / (s + 1e-20);
      }
      if (Math.max(m, 0) !== c) { pairSpectrum(p, L, R, off, c, win); pairPower(p, pl, pr, 0, half); }    // the ears are compared without moving
      for (const { b, h } of info) {
        let a = 0, d = 0, x = 0;
        for (let k = 0; k < half; k++) {
          const w = (size - k) & (size - 1);
          a += pl[k] * h[k]; d += pr[k] * h[k];
          x += 0.25 * h[k] * ((p.re[k] + p.re[w]) * (p.im[k] + p.im[w]) + (p.im[k] - p.im[w]) * (p.re[w] - p.re[k]));
        }
        ll[t * nb + b] = a; rr[t * nb + b] = d; lr[t * nb + b] = x;
      }
    }
  }
  return { totalL: total[0], totalR: total[1], shareL: share[0], shareR: share[1], ll, rr, lr };
}

/** Power each band's generator needs for one ear. `sines`: what the sines already put in every slice. */
export function noiseSolve({ total, share, sines, cfg, loud }) {
  const sr = cfg.sr, edges = slices(sr), ns = edges.length - 1, nb = NUM_NOISE, n = total.length / ns, bins = 2049;
  const spill = new Float64Array(nb * ns);    // what one full-scale generator puts in every slice
  NOISE_BANDS.forEach(([fc, q], b) => {
    for (let k = 0, s = 0; k < bins; k++) { const f = k * sr / 4096; while (f >= edges[s + 1]) s++; spill[b * ns + s] += bandpassPower(f, fc, q, sr) * NOISE_POWER / bins; }
  });
  const out = new Float32Array(n * nb), keep = cfg.noise_takeover ? new Float32Array(n * ns) : new Float32Array(0);
  const base = new Float64Array(ns), goal = new Float64Array(ns), x = new Float64Array(nb), inv = new Float64Array(ns), num = new Float64Array(ns), have = new Float64Array(ns);
  for (let t = 0; t < n; t++) {
    for (let s = 0; s < ns; s++) {
      const all = total[t * ns + s], own = Math.min(sines[t * ns + s], all), floor = (loud * 1e-8 + 1e-15) * (s === ns - 1 ? 30 : 1);
      let covered = own, missing = 0;
      if (s > 0 && s < ns - 1) {
        let q = clip(share[t * nb + s - 1], 0, 1);
        if (cfg.noise_knee) q *= clip(q / cfg.noise_knee, 0, 1);
        const wanted = all * q;
        missing = Math.min(wanted, Math.max(all - own, cfg.noise_takeover * wanted));
        x[s - 1] = missing / spill[(s - 1) * ns + s] + 1e-15;
      }
      covered = Math.min(covered, all - missing);
      base[s] = covered + floor; goal[s] = covered + missing + floor;
      if (keep.length) keep[t * ns + s] = Math.sqrt(covered / (own + 1e-20));
    }
    for (let it = 0; it < cfg.noise_iterations; it++) {
      have.set(base);
      for (let b = 0, k = 0; b < nb; b++) { const v = x[b]; for (let s = 0; s < ns; s++) have[s] += v * spill[k++]; }
      for (let s = 0; s < ns; s++) { inv[s] = 1 / have[s]; num[s] = goal[s] * inv[s] * inv[s]; }
      for (let b = 0, k = 0; b < nb; b++) {
        let a = 0, d = 0;
        for (let s = 0; s < ns; s++, k++) { a += num[s] * spill[k]; d += inv[s] * spill[k]; }
        x[b] *= Math.sqrt(a / d);
      }
    }
    out.set(x, t * nb);
  }
  return { power: out, keep };
}
