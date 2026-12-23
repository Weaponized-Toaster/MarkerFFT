// Step 1: find the pitches at every frame. See osfft/spectrum.py. Each function handles a slice of the song.
import { bandEdges, clip, getWindow, hanning, pairPower, pairSpectrum, plan, rint, searchRight, sum } from './dsp.js';
import { clearOfHits } from './hits.js';

export const OVER = 4;                        // points per frame on the fine loudness curve
const N_FFT = 2048;

/** Amplitude per band with the short windows, for points from..to of a grid with `rate` points a second. */
export function envelope({ L, R, off, sr, rate, from, to, sizes, hits }) {
  const edges = bandEdges(sr), nb = edges.length - 1, n = to - from;
  const out = [new Float32Array(n * nb), new Float32Array(n * nb)];
  const p = plan(N_FFT), pl = new Float64Array(N_FFT / 2 + 1), pr = new Float64Array(N_FFT / 2 + 1);
  [[0, 600], [600, 2500], [2500, sr]].forEach(([lo, hi], z) => {
    const win = hanning(sizes[z]), move = clearOfHits(sizes[z], hits), use = [];
    for (let b = 0; b < nb; b++) if (lo <= edges[b] && edges[b] < hi) {
      // bins with edge <= f < next edge
      use.push([b, Math.ceil(edges[b] * N_FFT / sr - 1e-9), Math.min(Math.ceil(edges[b + 1] * N_FFT / sr - 1e-9), N_FFT / 2)]);
    }
    const first = use[0][1], last = use[use.length - 1][2];
    for (let i = 0; i < n; i++) {
      pairSpectrum(p, L, R, off, move(rint((from + i) * sr / rate)), win);
      pairPower(p, pl, pr, first, last);
      for (const [b, k0, k1] of use) {
        let a = 0, c = 0;
        for (let k = k0; k < k1; k++) { a += pl[k]; c += pr[k]; }
        out[0][i * nb + b] = Math.sqrt(a); out[1][i * nb + b] = Math.sqrt(c);
      }
    }
  });
  return { left: out[0], right: out[1] };
}

/**
 * Peaks of both ears together for one frequency region, frames from..to.
 * curve/now: [left, right] envelope tables, where curve starts at fine point curveFrom.
 */
export function regionPeaks({ L, R, off, cfg, fps, from, to, nFine, floor, lo, hi, size, hits, curve, now, curveFrom, curveMax }) {
  const sr = cfg.sr, win = getWindow(cfg.window, size), nFft = 2 ** Math.ceil(Math.log2(size * 2));
  const p = plan(nFft), binHz = sr / nFft, scale = 2 / sum(win), half = nFft / 2 + 1;
  const move = size <= cfg.hit_window_max ? clearOfHits(size, hits) : c => c;
  const pl = new Float64Array(half), pr = new Float64Array(half), mag = new Float64Array(half);
  const lobe = Math.floor(6 * nFft / size), side = 10 ** (cfg.neighbour_db / 20);
  const b0 = Math.max(2, Math.floor(Math.max(lo, 25) / binHz)), b1 = Math.min(half - 2, Math.floor(hi / binHz));
  const m0 = Math.max(0, b0 - lobe - 1), m1 = Math.min(half, b1 + lobe + 2);
  // How the long window averages loudness over time.
  const edges = bandEdges(sr), nb = edges.length - 1, mid = Float64Array.from({ length: nb }, (_, b) => (edges[b] + edges[b + 1]) / 2);
  const g0 = clip(searchRight(edges, lo) - 3, 0, nb - 1), g1 = clip(searchRight(edges, hi) + 2, 1, nb);
  const hop = sr / (fps * OVER), reach = Math.floor(size / 2 / hop), kernel = new Float64Array(2 * reach + 1);
  for (let i = -reach; i <= reach; i++) {
    const x = i * hop + (size - 1) / 2, j = Math.floor(x);
    kernel[i + reach] = x < 0 || x > size - 1 ? 0 : j + 1 < size ? win[j] + (win[j + 1] - win[j]) * (x - j) : win[j];
  }
  const total = sum(kernel), gains = [new Float64Array(nb), new Float64Array(nb)];
  const counts = new Int32Array(to - from);
  let cap = 4096, n = 0, out = [0, 1, 2, 3].map(() => new Float32Array(cap));
  const interp = (g, f) => {
    if (f <= mid[0]) return g[0];
    if (f >= mid[nb - 1]) return g[nb - 1];
    const j = searchRight(mid, f) - 1;
    return g[j] + (g[j + 1] - g[j]) * (f - mid[j]) / (mid[j + 1] - mid[j]);
  };
  for (let t = from; t < to; t++) {
    const centre = move(rint(t * sr / fps));
    pairSpectrum(p, L, R, off, centre, win);
    pairPower(p, pl, pr, m0, m1);
    let any = false;
    for (let k = m0; k < m1; k++) { mag[k] = Math.sqrt(pl[k] + pr[k]) * scale; if (mag[k] >= floor) any = true; }
    if (!any) continue;
    let ready = !cfg.use_envelope;
    for (let b = b0; b < b1; b++) {
      const m = mag[b];
      if (m < floor || m <= mag[b - 1] || m < mag[b + 1]) continue;
      let top = m;
      for (let k = Math.max(0, b - lobe), e = Math.min(half, b + lobe + 1); k < e; k++) if (mag[k] > top) top = mag[k];
      if (m < top * side) continue;
      if (!ready) {                           // amplitude right now / what the long window reports
        const at = clip(rint(Math.max(centre, 0) / hop), 0, nFine - 1);
        for (let ear = 0; ear < 2; ear++) {
          const eps = curveMax[ear] * 1e-5 + 1e-12, table = curve[ear];
          for (let g = g0; g < g1; g++) {
            let s = 0;
            for (let i = Math.max(0, at - reach), e = Math.min(nFine - 1, at + reach); i <= e; i++) s += table[(i - curveFrom) * nb + g] * kernel[i - at + reach];
            gains[ear][g] = clip((now[ear][(t - from) * nb + g] + eps) / (s / total + eps), 0.03, 4);
          }
        }
        ready = true;
      }
      const x = Math.log(mag[b - 1] + 1e-20), y = Math.log(m), z = Math.log(mag[b + 1] + 1e-20), d = x - 2 * y + z;
      const q = d < -1e-12 ? 0.5 * (x - z) / d : 0, f = (b + q) * binHz, a = Math.exp(y - 0.25 * (x - z) * q), k = rint(b + q);
      const al = Math.sqrt(pl[k]) * scale, ar = Math.sqrt(pr[k]) * scale;
      let l = al / mag[k], r = ar / mag[k];
      if (cfg.use_envelope) { l *= interp(gains[0], f); r *= interp(gains[1], f); }
      // Real part of L * conj(R) from the packed spectrum: how far the ears are in step.
      const w = (nFft - k) & (nFft - 1), lr = p.re[k] + p.re[w], li = p.im[k] - p.im[w], rr = p.im[k] + p.im[w], ri = p.re[w] - p.re[k];
      if (n === cap) { cap *= 2; out = out.map(o => { const c = new Float32Array(cap); c.set(o); return c; }); }
      out[0][n] = f; out[1][n] = a * Math.hypot(l, r) + 1e-12; out[2][n] = Math.atan2(r, l);
      out[3][n++] = 0.25 * (lr * rr + li * ri) * scale * scale / (al * ar + 1e-20);
      counts[t - from]++;
    }
  }
  return { counts, freq: out[0].slice(0, n), amp: out[1].slice(0, n), angle: out[2].slice(0, n), sync: out[3].slice(0, n) };
}

/** Power of both ears together per band, for matching the sines' loudness. */
export function bandPower({ L, R, off, sr, fps, from, to }) {
  const size = 2048, edges = bandEdges(sr), nb = edges.length - 1, win = hanning(size), p = plan(size);
  const pl = new Float64Array(size / 2 + 1), pr = new Float64Array(size / 2 + 1), out = new Float32Array((to - from) * nb);
  let ws = 0; for (const w of win) ws += w * w;
  const which = Int32Array.from({ length: size / 2 + 1 }, (_, k) => searchRight(edges, k * sr / size) - 1), norm = 2 / (size * ws);
  const row = new Float64Array(nb + 1);
  for (let t = from; t < to; t++) {
    pairSpectrum(p, L, R, off, rint(t * sr / fps), win); pairPower(p, pl, pr, 0, size / 2 + 1);
    row.fill(0);
    for (let k = 0; k <= size / 2; k++) row[which[k]] += pl[k] + pr[k];
    for (let b = 0; b < nb; b++) out[(t - from) * nb + b] = row[b] * norm;
  }
  return { power: out };
}
