// Finding the hits, and keeping analysis windows from looking across them. See osfft/hits.py.
import { plan, clip } from './dsp.js';

const HOP = 128, N_FFT = 512, MELS = 32;

function melBank(sr) {                        // librosa's default (Slaney) filters
  const toHz = m => m >= 15 ? 1000 * Math.exp((m - 15) * Math.log(6.4) / 27) : m * 200 / 3;
  const top = 15 + Math.log(sr / 2 / 1000) / (Math.log(6.4) / 27);
  const f = Array.from({ length: MELS + 2 }, (_, i) => toHz(top * i / (MELS + 1)));
  return Array.from({ length: MELS }, (_, i) => Float64Array.from({ length: N_FFT / 2 + 1 }, (_, k) => {
    const hz = k * sr / N_FFT;
    return Math.max(0, Math.min((hz - f[i]) / (f[i + 1] - f[i]), (f[i + 2] - hz) / (f[i + 2] - f[i + 1]))) * 2 / (f[i + 2] - f[i]);
  }));
}

export function peakPick(x, preMax, postMax, preAvg, postAvg, delta, wait) {
  const out = [], n = x.length;
  for (let i = 0; i < n;) {
    let max = -Infinity, s = 0;
    const a = Math.max(0, i - preMax), b = Math.min(i + postMax, n);
    for (let k = a; k < b; k++) if (x[k] > max) max = x[k];
    if (x[i] !== max) { i++; continue; }
    const c = Math.max(0, i - preAvg), d = Math.min(i + postAvg, n);
    for (let k = c; k < d; k++) s += x[k];
    if (x[i] < s / (d - c) + delta) { i++; continue; }
    out.push(i); i += wait + 1;
  }
  return out;
}

/** Sample positions of sudden rises, using both ears. */
export function findHits(L, R, sr, strictness) {
  const len = L.length;
  let mono = new Float32Array(len), pm = 0, py = 0;
  for (let i = 0; i < len; i++) { mono[i] = (L[i] + R[i]) / 2; pm += mono[i] ** 2; py += L[i] ** 2 + R[i] ** 2; }
  if (!(pm > 0.1 * py / 2)) mono = L;
  const frames = 1 + Math.floor(len / HOP), db = new Float32Array(frames * MELS), bank = melBank(sr);
  const span = bank.map(b => [b.findIndex(v => v > 0), b.length - [...b].reverse().findIndex(v => v > 0)]);
  const win = Float64Array.from({ length: N_FFT }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N_FFT));
  const p = plan(N_FFT), pw = [new Float64Array(257), new Float64Array(257)];
  let top = -Infinity;
  for (let t = 0; t < frames; t += 2) {       // two moments per FFT
    p.re.fill(0); p.im.fill(0);
    for (let q = 0; q < 2; q++) {
      const from = (t + q) * HOP - N_FFT / 2, into = q ? p.im : p.re;
      for (let i = Math.max(0, -from), e = Math.min(N_FFT, len - from); i < e; i++) into[p.rev[i]] = mono[from + i] * win[i];
    }
    p.run();
    for (let k = 0; k <= 256; k++) {
      const m = (N_FFT - k) & (N_FFT - 1), a = p.re[k] + p.re[m], b = p.im[k] - p.im[m], c = p.im[k] + p.im[m], d = p.re[m] - p.re[k];
      pw[0][k] = 0.25 * (a * a + b * b); pw[1][k] = 0.25 * (c * c + d * d);
    }
    for (let q = 0; q < 2 && t + q < frames; q++) for (let m = 0; m < MELS; m++) {
      let s = 0;
      for (let k = span[m][0]; k < span[m][1]; k++) s += pw[q][k] * bank[m][k];
      const v = 10 * Math.log10(s + 1e-12);
      db[(t + q) * MELS + m] = v; if (v > top) top = v;
    }
  }
  const n3 = frames - 3;
  if (n3 < 1) return new Int32Array(0);
  const rise = new Float64Array(n3), floor = top - 65;
  let mean = 0, sq = 0;
  for (let t = 0; t < n3; t++) {
    let s = 0;
    for (let m = 0; m < MELS; m++) s += Math.max(Math.max(db[(t + 3) * MELS + m], floor) - Math.max(db[t * MELS + m], floor), 0);
    rise[t] = s / MELS; mean += rise[t];
  }
  mean /= n3;
  for (const v of rise) sq += (v - mean) ** 2;
  const peaks = peakPick(rise, 10, 10, 40, 40, Math.max(Math.sqrt(sq / n3) * strictness, 0.3), 12);
  // Pin down the exact spot: where the next 3 ms are loudest compared with the last 3.
  const n = Math.floor(0.003 * sr), out = new Set(), power = new Float64Array(701 + 2 * n);
  for (const pk of peaks) {
    const mid = Math.floor((pk + 1.5) * HOP), a = Math.max(n, mid - 350), b = Math.min(len - n, mid + 350);
    if (a >= b) continue;
    const base = a - n;                       // running power from here on
    for (let i = base, s = 0; i <= b + n; i++) {
      power[i - base] = s;
      if (i < len) { const e = Math.fround(mono[i] - (i ? mono[i - 1] : 0)); s += e * e; }
    }
    let most = 0, best = -1, at = a;
    for (let t = a; t < b; t += 8) most = Math.max(most, power[t + n - base] - power[t - base]);
    for (let t = a; t < b; t += 8) {
      const v = (power[t + n - base] - power[t - base] + 1e-9) / (power[t - base] - power[t - n - base] + 1e-9 + 0.01 * most);
      if (v > best) { best = v; at = t; }
    }
    out.add(at);
  }
  return Int32Array.from([...out].sort((a, b) => a - b));
}

/** Returns a function that moves a window centre so that the window doesn't reach across a hit. */
export function clearOfHits(size, hits) {
  if (!hits || !hits.length) return c => c;
  const half = size >> 1;
  let i = 0;                                  // centres come in rising order, so walk along
  return c => {
    while (i > 0 && hits[i - 1] > c) i--;
    while (i < hits.length && hits[i] <= c) i++;
    const prev = i ? hits[i - 1] : -1e9, next = i < hits.length ? hits[i] : 1e9, lo = prev + half, hi = next - half;
    return clip(lo <= hi ? clip(c, lo, hi) : Math.floor((prev + next) / 2), c - half, c + half);
  };
}
