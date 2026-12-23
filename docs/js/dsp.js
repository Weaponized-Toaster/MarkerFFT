// Small signal tools: the FFT, windows, filters and percentiles that numpy and scipy give the Python version.
export function rint(x) {                     // round half to even, like numpy
  const r = Math.round(x);
  return r - x === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

const plans = new Map();
class Plan {
  constructor(n) {
    this.n = n; this.re = new Float64Array(n); this.im = new Float64Array(n);
    this.cos = new Float64Array(n); this.sin = new Float64Array(n);
    for (let i = 0; i < n; i++) { this.cos[i] = Math.cos(2 * Math.PI * i / n); this.sin[i] = -Math.sin(2 * Math.PI * i / n); }
    this.bits = Math.log2(n); this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) this.rev[i] = (this.rev[i >> 1] >> 1) | (i & 1 ? n >> 1 : 0);
  }
  // In place on this.re / this.im, which must be filled in bit-reversed order (through this.rev).
  run() {
    const { n, re, im, cos, sin } = this;
    let m = 1;
    if (this.bits & 1) {
      for (let i = 0; i < n; i += 2) {
        const r = re[i + 1], q = im[i + 1];
        re[i + 1] = re[i] - r; im[i + 1] = im[i] - q; re[i] += r; im[i] += q;
      }
      m = 2;
    }
    for (; m < n; m *= 4) {                   // two radix-2 stages at a time
      const step = n / (4 * m);
      for (let j = 0; j < m; j++) {
        const w2r = cos[j * step], w2i = sin[j * step], w1r = cos[2 * j * step], w1i = sin[2 * j * step];
        for (let a = j; a < n; a += 4 * m) {
          const b = a + m, c = b + m, d = c + m;
          const br = re[b] * w1r - im[b] * w1i, bi = re[b] * w1i + im[b] * w1r;
          const dr = re[d] * w1r - im[d] * w1i, di = re[d] * w1i + im[d] * w1r;
          const a1r = re[a] + br, a1i = im[a] + bi, b1r = re[a] - br, b1i = im[a] - bi;
          const cr = re[c] + dr, ci = im[c] + di, er = re[c] - dr, ei = im[c] - di;
          const c1r = cr * w2r - ci * w2i, c1i = cr * w2i + ci * w2r;
          const d1r = er * w2i + ei * w2r, d1i = ei * w2i - er * w2r;    // times -i
          re[a] = a1r + c1r; im[a] = a1i + c1i; re[c] = a1r - c1r; im[c] = a1i - c1i;
          re[b] = b1r + d1r; im[b] = b1i + d1i; re[d] = b1r - d1r; im[d] = b1i - d1i;
        }
      }
    }
  }
}
export function plan(n) {
  if (!plans.has(n)) plans.set(n, new Plan(n));
  return plans.get(n);
}

/**
 * Spectra of two real signals at once. L and R are pieces of the song starting at sample `off`; the window is
 * centred on `centre`. Read the result with p.re/p.im: bin k of L is (Z[k] + conj Z[n-k]) / 2, and R the rest.
 */
export function pairSpectrum(p, L, R, off, centre, win) {
  const { re, im, rev } = p, size = win.length, from = Math.max(centre, 0) - (size >> 1) - off, len = L.length;
  re.fill(0); im.fill(0);
  const lo = Math.max(0, -from), hi = Math.min(size, len - from);
  for (let i = lo; i < hi; i++) { const w = win[i], k = rev[i]; re[k] = L[from + i] * w; im[k] = R[from + i] * w; }
  p.run();
}
/** Power of both signals in bins lo..hi-1. */
export function pairPower(p, pl, pr, lo, hi) {
  const { re, im, n } = p;
  for (let k = lo; k < hi; k++) {
    const m = (n - k) & (n - 1), a = re[k] + re[m], b = im[k] - im[m], c = im[k] + im[m], d = re[m] - re[k];
    pl[k] = 0.25 * (a * a + b * b); pr[k] = 0.25 * (c * c + d * d);
  }
}

export function hanning(n) {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = n > 1 ? 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)) : 1;
  return w;
}
export function getWindow(name, size) {
  const w = new Float64Array(size), pi = Math.PI, kind = name.toLowerCase();
  for (let i = 0; i < size; i++) {
    const x = 2 * i / (size - 1) - 1;
    w[i] = kind === 'hann' ? 0.5 + 0.5 * Math.cos(pi * x) : kind === 'hamming' ? 0.54 + 0.46 * Math.cos(pi * x)
      : kind === 'bartlett' ? 1 - Math.abs(x) : kind === 'blackman' ? 0.42 + 0.5 * Math.cos(pi * x) + 0.08 * Math.cos(2 * pi * x)
      : kind === 'paulstretch' ? Math.max(0, 1 - x * x) ** 1.25 : 1;
  }
  return w;
}
export const sum = a => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
export const sumSq = a => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return s; };

export function percentile(a, q) {
  const s = Float64Array.from(a).sort(), x = (s.length - 1) * q / 100, i = Math.floor(x);
  return i + 1 < s.length ? s[i] + (s[i + 1] - s[i]) * (x - i) : s[i];
}
/** Moving average of `n` points down column c of a table with `cols` columns. Outside the ends: 0, or the nearest value. */
export function smooth(a, n, nearest = true, cols = 1, c = 0, out = new Float64Array(a.length)) {
  const rows = a.length / cols, back = n >> 1;
  const at = i => i < 0 ? (nearest ? a[c] : 0) : i >= rows ? (nearest ? a[(rows - 1) * cols + c] : 0) : a[i * cols + c];
  let s = 0;
  for (let i = -back; i < n - back; i++) s += at(i);
  for (let i = 0; i < rows; i++) {
    out[i * cols + c] = Math.max(s / n, 0);
    s += at(i - back + n) - at(i - back);
  }
  return out;
}
/** Smooth every column of a table. */
export function smoothAll(a, n, nearest, cols, keepSign = false) {
  if (keepSign) {                             // the average may be negative
    const lift = a.reduce((m, x) => Math.min(m, x), 0), b = Float64Array.from(a, x => x - lift);
    const out = smoothAll(b, n, nearest, cols);
    for (let i = 0; i < out.length; i++) out[i] += lift;
    return out;
  }
  const out = new Float64Array(a.length);
  for (let c = 0; c < cols; c++) smooth(a, n, nearest, cols, c, out);
  return out;
}
/** numpy.searchsorted */
export function searchRight(e, x) { let lo = 0, hi = e.length; while (lo < hi) { const m = (lo + hi) >> 1; if (e[m] <= x) lo = m + 1; else hi = m; } return lo; }
export function searchLeft(e, x) { let lo = 0, hi = e.length; while (lo < hi) { const m = (lo + hi) >> 1; if (e[m] < x) lo = m + 1; else hi = m; } return lo; }
export const clip = (x, lo, hi) => x < lo ? lo : x > hi ? hi : x;

export function bandEdges(sr) {               // roughly third-octave, wider at the bottom
  const e = [0, 150, 300, 450, 600];
  while (e[e.length - 1] * 1.3 < sr / 2) e.push(e[e.length - 1] * 1.3);
  return e.concat(sr / 2);
}
