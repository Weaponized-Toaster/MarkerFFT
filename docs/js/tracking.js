// Step 2: join the peaks into partials and give them to the 112 sines. See osfft/tracking.py.
import { clip, rint, smooth } from './dsp.js';
import { SINE_CLONES, cloneHz, ticksPerSecond } from './osmodel.js';

// A partial is { start, freq, amp, angle, sync }: one value per frame in each array.
const end = p => p.start + p.freq.length;
const part = (p, s, e) => ({ start: p.start + s, freq: p.freq.subarray(s, e), amp: p.amp.subarray(s, e), angle: p.angle.subarray(s, e), sync: p.sync.subarray(s, e) });

/** peaks: { counts per frame, freq, amp, angle, sync } with every frame's peaks in order of pitch. */
export function buildPartials(peaks, cfg) {
  const { counts, freq, amp, angle, sync } = peaks, total = freq.length, shortest = cfg.min_track_ticks * cfg.subticks;
  const before = new Int32Array(total).fill(-1), missed = new Uint8Array(total);      // each peak's previous one, and frames between
  const lf = new Float64Array(total), la = new Float64Array(total), allow = new Float64Array(total);
  for (let i = 0; i < total; i++) {
    lf[i] = Math.log2(freq[i]) * 12; la[i] = Math.log2(amp[i] + 1e-9);
    allow[i] = Math.max(cfg.max_jump_semitones, 12 * Math.log2(1 + 6 / freq[i]));   // low pitches are measured less exactly
  }
  const far = Math.max(cfg.max_jump_semitones, 12 * Math.log2(1 + 6 / 20)), done = [];
  const finish = p => {
    if (p.length < shortest) return;
    const o = { start: p.start, freq: new Float32Array(p.length), amp: new Float32Array(p.length), angle: new Float32Array(p.length), sync: new Float32Array(p.length) };
    for (let i = p.last, at = p.length - 1; i >= 0;) {
      const b = before[i], g = missed[i];
      for (const [to, from] of [[o.freq, freq], [o.amp, amp], [o.angle, angle], [o.sync, sync]]) {
        to[at] = from[i];
        for (let j = 1; j <= g; j++) to[at - g - 1 + j] = from[b] + (from[i] - from[b]) * j / (g + 1);     // a straight line over the gap
      }
      at -= g + 1; i = b;
    }
    done.push(o);
  };
  let live = [];
  for (let t = 0, base = 0; t < counts.length; t++) {
    const n = counts[t], stop = base + n, used = new Uint8Array(n), pairs = [];
    if (n) live.forEach((p, pi) => {
      const x = lf[p.last], gap = t - p.seen - 1;
      let a = base, b = stop;
      while (a < b) { const m = (a + b) >> 1; if (lf[m] < x - far) a = m + 1; else b = m; }
      for (; a < stop && lf[a] <= x + far; a++) {
        const d = Math.abs(x - lf[a]);
        if (d < allow[a]) pairs.push({ cost: d + 0.05 * Math.abs(la[p.last] - la[a]) + 0.05 * gap, pi, q: a, gap });
      }
    });
    pairs.sort((a, b) => a.cost - b.cost);
    for (const { pi, q, gap } of pairs) {
      const p = live[pi];
      if (p.seen === t || used[q - base]) continue;
      used[q - base] = 1; before[q] = p.last; missed[q] = gap;
      p.last = q; p.length += gap + 1; p.seen = t;
    }
    const next = [];
    for (const p of live) if (t - p.seen > cfg.max_gap) finish(p); else next.push(p);
    for (let q = 0; q < n; q++) if (!used[q]) next.push({ start: t, last: base + q, length: 1, seen: t });
    live = next; base = stop;
  }
  live.forEach(finish);
  return done;
}

export function placeInStereo(partials, cfg) {
  const out = [], n = Math.max(3, rint(0.08 * ticksPerSecond(cfg.bpm) * cfg.subticks));
  for (const p of partials) {
    const len = p.freq.length, w = new Float64Array(len), l2 = new Float64Array(len), r2 = new Float64Array(len), ws = new Float64Array(len);
    let sw = 0, ss = 0, sl = 0, sr = 0;
    for (let i = 0; i < len; i++) {
      const a = p.amp[i];
      w[i] = a * a + 1e-20; l2[i] = (a * Math.cos(p.angle[i])) ** 2; r2[i] = (a * Math.sin(p.angle[i])) ** 2; ws[i] = w[i] * p.sync[i];
      sw += w[i]; ss += ws[i]; sl += l2[i]; sr += r2[i];
    }
    if (ss / sw < cfg.split_below && Math.min(sl, sr) > 0.02 * sw) {
      out.push({ start: p.start, freq: p.freq, amp: Float32Array.from(l2, x => Math.sqrt(x) + 1e-12), angle: new Float32Array(len), sync: p.sync });
      out.push({ start: p.start, freq: p.freq, amp: Float32Array.from(r2, x => Math.sqrt(x) + 1e-12), angle: new Float32Array(len).fill(Math.PI / 2), sync: p.sync });
      continue;
    }
    const a = smooth(l2, n), b = smooth(r2, n), angle = new Float64Array(len);
    for (let i = 0; i < len; i++) angle[i] = Math.atan2(Math.sqrt(b[i]), Math.sqrt(a[i]));
    if (cfg.width) widen(angle, w, ws, n, cfg.width);
    p.angle = Float32Array.from(angle);
    out.push(p);
  }
  return out;
}

function widen(angle, w, ws, n, width) {
  let lean = 0;
  for (let i = 0; i < w.length; i++) lean += w[i] * (angle[i] - Math.PI / 4);
  const pos = smooth(ws.map(x => Math.max(x, 0)), n), neg = smooth(ws.map(x => Math.max(-x, 0)), n), all = smooth(w, n), whole = lean >= 0 ? 1 : -1;
  for (let i = 0; i < w.length; i++) {
    const sync = clip((pos[i] - neg[i]) / Math.max(all[i], 1e-20), 0, 1), c = angle[i] - Math.PI / 4;
    const o = Math.PI / 4 - 0.5 * Math.asin(clip(Math.sin(2 * angle[i]) * sync ** width, -1, 1));
    angle[i] = Math.PI / 4 + o * (Math.abs(c) > 0.15 ? Math.sign(c) : whole);
  }
}

/** Keep the most audible partials so that no frame needs more than cfg.sine_voices. */
export function limitPolyphony(partials, nFrames, cfg) {
  const voices = cfg.sine_voices;
  const starts = partials.map((_, i) => i).sort((a, b) => partials[a].start - partials[b].start || a - b);
  const score = partials.map(p => {
    const s = new Float32Array(p.freq.length);
    let mean = 0;
    for (let i = 0; i < s.length; i++) { s[i] = p.amp[i] * clip(p.freq[i] / 1000, 0.1, 6) ** cfg.treble_bias; mean += s[i]; }
    mean /= s.length;
    for (let i = 0; i < s.length; i++) s[i] = Math.sqrt((s[i] + 1e-9) * (mean + 1e-9));
    return s;
  });
  const keep = partials.map(p => new Uint8Array(p.freq.length)), held = new Uint8Array(partials.length);
  let active = [], next = 0, vals = new Float64Array(4096);
  for (let t = 0; t < nFrames + 2; t++) {
    active = active.filter(i => end(partials[i]) > t);
    while (next < starts.length && partials[starts[next]].start === t) active.push(starts[next++]);
    const n = active.length;
    if (n <= voices) { for (const i of active) { held[i] = 1; keep[i][t - partials[i].start] = 1; } continue; }
    if (n > vals.length) vals = new Float64Array(2 * n);
    for (let k = 0; k < n; k++) { const i = active[k]; vals[k] = score[i][t - partials[i].start] * (held[i] ? cfg.hold : 1); }
    const least = vals.slice(0, n).sort()[n - voices];
    let left = voices;
    for (let k = 0; k < n; k++) if (vals[k] > least) left--;
    for (let k = n - 1; k >= 0; k--) {
      const i = active[k], yes = vals[k] > least || (vals[k] === least && left-- > 0);
      held[i] = yes ? 1 : 0; if (yes) keep[i][t - partials[i].start] = 1;
    }
  }
  const out = [], shortest = cfg.min_track_ticks * cfg.subticks;
  partials.forEach((p, i) => {
    const k = keep[i];
    for (let s = 0; s < k.length; s++) if (k[s]) {
      let e = s; while (e < k.length && k[e]) e++;
      if (e - s >= shortest) out.push(part(p, s, e));
      s = e;
    }
  });
  return out;
}

/** Last whole tick at which a partial starting at frame `start` is still silent. */
export const retuneFrame = (start, sub) => Math.floor((start - 1) / sub) * sub;

export function assignVoices(partials, sub, n) {
  const clones = SINE_CLONES.slice(0, n), voices = clones.map(() => []), ends = new Int32Array(n).fill(-1e6), last = Float64Array.from(clones, c => Math.log2(cloneHz(c)));
  const loud = new Map(partials.map(p => { let m = 0; for (const a of p.amp) if (a > m) m = a; return [p, m]; }));
  for (const p of partials.slice().sort((a, b) => a.start - b.start || loud.get(b) - loud.get(a))) {
    const retune = retuneFrame(p.start, sub), f = Math.log2(p.freq[0]);
    let v = -1, near = Infinity;
    for (let i = 0; i < n; i++) if (ends[i] <= retune && Math.abs(last[i] - f) < near) { v = i; near = Math.abs(last[i] - f); }
    if (v < 0) for (let i = 0; i < n; i++) {
      const own = voices[i];
      if (ends[i] <= retune + 2 * sub && own[own.length - 1].freq.length > 2 * sub && Math.abs(last[i] - f) < near) { v = i; near = Math.abs(last[i] - f); }
    }
    if (v < 0) continue;
    const cut = ends[v] - retune, own = voices[v];
    if (cut > 0) own[own.length - 1] = part(own[own.length - 1], 0, own[own.length - 1].freq.length - cut);
    own.push(p); ends[v] = end(p); last[v] = Math.log2(p.freq[p.freq.length - 1]);
  }
  return voices;
}
