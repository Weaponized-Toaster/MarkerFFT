// Step 4: turn the curves into as few OS markers as possible. See osfft/markers.py.
import { bandEdges, percentile, searchRight, smooth } from './dsp.js';
import { MAX_VOLUME, SET_DETUNE, SET_PAN, SET_VOLUME, UNITS, cloneHz } from './osmodel.js';
import { retuneFrame } from './tracking.js';

const MAX_OFF = 0.5;                          // a sound may only be off by this share of its volume

/** Indices to keep so straight lines stay within tol[i] of every v[i]. */
function corners(v, tol) {
  const n = v.length, keep = [0];
  for (let a = 0; a < n - 1;) {
    let lo = -Infinity, hi = Infinity, best = a + 1;
    for (let b = a + 1; b < n; b++) {
      const d = b - a, y = v[b] - v[a], slope = y / d;
      if (lo <= slope && slope <= hi) best = b;
      const p = (y - tol[b]) / d, q = (y + tol[b]) / d;
      if (p > lo) lo = p;
      if (q < hi) hi = q;
      if (lo > hi) break;
    }
    keep.push(best); a = best;
  }
  return keep;
}

/** Calls put(index, value) so that jumping to each value stays within tol[i] of every v[i]. */
function steps(v, tol, put) {
  let a = 0, lo = -Infinity, hi = Infinity;
  for (let i = 0; i < v.length; i++) {
    if (Math.max(lo, v[i] - tol[i]) > Math.min(hi, v[i] + tol[i])) { put(a, (lo + hi) / 2); a = i; lo = -Infinity; hi = Infinity; }
    lo = Math.max(lo, v[i] - tol[i]); hi = Math.min(hi, v[i] + tol[i]);
  }
  put(a, (lo + hi) / 2);
}

/** Best heights for the corners, so the lines follow all of v. Silence stays silent. */
function fitLine(v, tol, quiet, idx) {
  const n = idx.length, d = new Float64Array(n), e = new Float64Array(n), r = new Float64Array(n), out = new Float64Array(n);
  for (let k = 0; k < n - 1; k++) {
    const a = idx[k], b = idx[k + 1], stop = k < n - 2 ? b : b + 1;
    for (let i = a; i < stop; i++) {
      const x = (i - a) / (b - a), w = 1 / Math.max(tol[i], quiet) ** 2, y = 1 - x;
      d[k] += w * y * y; d[k + 1] += w * x * x; e[k] += w * x * y; r[k] += w * y * v[i]; r[k + 1] += w * x * v[i];
    }
  }
  for (let k = 0; k < n; k++) if (v[idx[k]] === 0) { d[k] = 1; r[k] = 0; if (k) e[k - 1] = 0; e[k] = 0; }
  for (let k = 1; k < n; k++) { const m = e[k - 1] / d[k - 1]; d[k] -= m * e[k - 1]; r[k] -= m * r[k - 1]; }
  out[n - 1] = r[n - 1] / d[n - 1];
  for (let k = n - 2; k >= 0; k--) out[k] = (r[k] - e[k] * out[k + 1]) / d[k];
  return out.map(x => Math.min(Math.max(x, 0), MAX_VOLUME));
}

/** Power of all partials per frame and band. */
function bandTable(voices, nFrames, edges, scale = 1) {
  const nb = edges.length - 1, power = new Float64Array((nFrames + 1) * nb);
  for (const v of voices) for (const p of v) for (let i = 0; i < p.freq.length; i++) power[(p.start + i) * nb + searchRight(edges, p.freq[i]) - 1] += (p.amp[i] * scale) ** 2;
  return power;
}

/** Allowed error per frame, as a factor: small around hits, larger where little changes. */
export function importance(voices, nFrames, cfg) {
  const edges = bandEdges(cfg.sr), nb = edges.length - 1, db = bandTable(voices, nFrames, edges), rows = nFrames + 1, all = new Float64Array(rows);
  for (let t = 0; t < rows; t++) for (let b = 0; b < nb; b++) all[t] += db[t * nb + b];
  const floor = percentile(all, 95) * 1e-5 + 1e-20, lag = Math.max(1, cfg.subticks >> 1), rise = new Float64Array(rows), top = new Float64Array(rows);
  for (let i = 0; i < db.length; i++) db[i] = 10 * Math.log10(db[i] + floor);
  for (let t = lag; t < rows; t++) { for (let b = 0; b < nb; b++) rise[t] += Math.max(db[t * nb + b] - db[(t - lag) * nb + b], 0); rise[t] /= nb; }
  for (let t = 0; t < rows; t++) for (let i = Math.max(0, t - lag); i <= Math.min(rows - 1, t + lag); i++) if (rise[i] > top[t]) top[t] = rise[i];
  const strong = percentile(top, 90) + 1e-9;
  return top.map(x => cfg.hit_focus ** (1 - 2 * Math.min(x / strong, 1)));
}

/** How loud everything close in pitch is, per frame and band, as a marker volume. */
export function cover(voices, scale, nFrames, cfg) {
  const edges = bandEdges(cfg.sr), nb = edges.length - 1, power = bandTable(voices, nFrames, edges, scale), out = new Float32Array(power.length);
  for (let t = 0; t <= nFrames; t++) {
    let all = 0;
    for (let b = 0; b < nb; b++) all += power[t * nb + b];
    for (let b = 0; b < nb; b++) out[t * nb + b] = Math.sqrt(power[t * nb + b] + (b ? 0.3 * power[t * nb + b - 1] : 0) + (b < nb - 1 ? 0.1 * power[t * nb + b + 1] : 0) + 1e-5 * all);
  }
  return out;
}

/** Smooth small wiggles but leave real rises alone. */
function evenOut(a, size) {
  if (size < 2 || a.length < 3) return a;
  const out = smooth(a.map(x => x * x), size), back = size >> 1;
  for (let i = 0; i < out.length; i++) out[i] = Math.sqrt(out[i]);
  for (let i = 0; i + 3 < a.length; i++) if (a[i + 3] / Math.max(a[i], 1e-12) > 1.6) {
    for (let k = Math.max(0, i - back), e = Math.min(a.length, i + 4 + back); k < e; k++) out[k] = a[k];
  }
  return out;
}

// Rows are pushed as frame, setting, value, blend.
function volumeMarkers(out, vol, level, cfg, loosen, ease) {
  const n = vol.length, tol = new Float64Array(n), k = cfg.vol_tol_db * loosen / 20;
  for (let i = 0; i < n; i++) if (vol[i] > 0) {
    const e = ease ? ease[i] : 1;
    tol[i] = Math.max((level ? level[i] : vol[i]) * Math.min(10 ** (k * e) - 1, MAX_OFF), cfg.quiet_tol * loosen * e);
  }
  const idx = corners(vol, tol), y = cfg.vol_fit && idx.length > 2 ? fitLine(vol, tol, cfg.quiet_tol, idx) : null;
  for (let i = 0; i < idx.length; i++) out.push(idx[i], SET_VOLUME, y ? y[i] : vol[idx[i]], idx[i] > 0 ? 1 : 0);
}

/** Pitch and pan for one partial: exact where it is loud, relaxed where it is quiet. */
function pitchAndPan(out, s, a, cents, pan, lastEnd, lastPan, sub, loosen, cfg) {
  let step = retuneFrame(s, sub), all = 0, max = 0;
  if (step - sub >= lastEnd && s - step < 2) step -= sub;      // a tick early if possible, because OS glides it
  step = Math.max(0, step);
  const n = a.length, ticks = [];
  for (let i = 0; i < n; i++) { all += a[i] * a[i]; if (a[i] > max) max = a[i]; }
  for (let t = Math.ceil(s / sub) * sub; t < s + n; t += sub) ticks.push(t);
  for (const setting of [SET_DETUNE, SET_PAN]) {
    const isPan = setting === SET_PAN, x = isPan ? pan : cents;
    const tol = isPan ? Math.min(cfg.pan_tol * loosen, cfg.pan_cap) : Math.min(cfg.detune_tol * loosen, cfg.detune_cap);
    let mean = 0, spread = 0, sq = 0;
    for (let i = 0; i < n; i++) mean += a[i] * a[i] / all * x[i];
    for (let i = 0; i < n; i++) { const w = a[i] * a[i] / all; spread += w * (x[i] - mean) ** 2; sq += w * x[i] * x[i]; }
    if (ticks.length < 2 || Math.sqrt(spread) <= 0.6 * tol) {  // one value is enough for all of it
      if (isPan) {
        mean = mean < 0 || Object.is(mean, -0) ? -Math.sqrt(sq) : Math.sqrt(sq);
        if (lastPan !== null && Math.abs(lastPan - mean) < 0.01) continue;
        lastPan = mean;
      }
      out.push(step, setting, mean, 0);
      continue;
    }
    const c = ticks.map(t => x[t - s]), allowed = ticks.map(t => tol * Math.min(Math.max(max / Math.max(a[t - s], 1e-12), 1), 4));
    if (cfg.glide) {
      out.push(step, setting, x[0], 0);
      for (const i of corners(c, allowed)) out.push(ticks[i], setting, c[i], 1);
    } else steps(c, allowed, (i, y) => out.push(i ? ticks[i] : step, setting, y, 0));
    if (isPan) lastPan = out[out.length - 2];
  }
  return lastPan;
}

function sineMarkers(partials, baseHz, st, loosen) {
  const { cfg, scale, nFrames, ease, covered } = st, sub = cfg.subticks, vol = new Float64Array(nFrames + 1), out = [];
  const level = covered ? new Float64Array(nFrames + 1) : null, edges = covered ? bandEdges(cfg.sr) : null, nb = edges ? edges.length - 1 : 0;
  let lastEnd = -10, lastPan = null;
  for (const p of partials) {
    const s = Math.max(p.start, 1), f = p.freq.subarray(s - p.start), a = Float64Array.from(p.amp.subarray(s - p.start)), n = a.length;
    if (!n) continue;
    const pan = Float64Array.from(p.angle.subarray(s - p.start), x => x * 4 / Math.PI - 1), cents = Float64Array.from(f, x => 1200 * Math.log2(x / baseHz));
    const near = covered ? Float64Array.from(f, (x, i) => covered[(s + i) * nb + searchRight(edges, x) - 1]) : null;
    if (near && cfg.drop_db && a.every((x, i) => x * scale < near[i] * 10 ** (-cfg.drop_db / 20))) continue;
    const e = evenOut(a, cfg.vol_smooth);
    let slack = 1, sl = 0, sv = 0;
    for (let i = 0; i < n; i++) {
      const v = vol[s + i] = Math.min(e[i] * scale, MAX_VOLUME);
      if (near) { const l = level[s + i] = v + cfg.masking * Math.max(near[i] - v, 0); sl += l * l; sv += v * v; }
    }
    if (near) slack = Math.min(Math.sqrt(sl / (sv + 1e-20)), 4);
    lastPan = pitchAndPan(out, s, a, cents, pan, lastEnd, lastPan, sub, loosen * slack, cfg);
    lastEnd = s + n;
  }
  if (level) for (let i = 0; i <= nFrames; i++) level[i] = Math.max(vol[i], level[i]);
  volumeMarkers(out, vol, level, cfg, loosen, ease);
  return out;
}

function noiseMarkers(noise, st, loosen) {
  const { cfg, scale, nFrames } = st, sub = cfg.subticks, vol = new Float64Array(nFrames + 1), x = [], out = [];
  for (let t = 1; t < nFrames; t++) { const v = Math.min(noise.gain[t] * scale, MAX_VOLUME); vol[t] = v < cfg.quiet_tol ? 0 : v; }
  for (let t = 0; t < nFrames; t += sub) x.push(noise.pan[t]);
  const tol = new Float64Array(x.length).fill(Math.min(2 * cfg.pan_tol * loosen, 0.3));
  if (cfg.glide) for (const i of corners(x, tol)) out.push(i * sub, SET_PAN, x[i], i > 0 ? 1 : 0);
  else steps(x, tol, (i, y) => out.push(i * sub, SET_PAN, y, 0));
  volumeMarkers(out, vol, null, cfg, loosen * cfg.noise_tol, null);
  return out;
}

// Each thread keeps its own share of the voices between passes.
let state = null;
export function markerSetup(s) { state = s; return {}; }

/** Markers of this thread's voices. Returns only how many there are, unless `send` is set. */
export function markerPass({ loosen, send }) {
  let count = 0;
  const units = [];
  for (const u of state.units) {
    const { clone, band } = UNITS[u.unit], rows = band < 0 ? sineMarkers(u.partials, cloneHz(clone), state, loosen) : noiseMarkers(u.noise, state, loosen);
    count += rows.length / 4;
    if (send) units.push({ unit: u.unit, rows: Float64Array.from(rows) });
  }
  if (send) state = null;
  return { count, units };
}
