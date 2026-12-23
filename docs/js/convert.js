// Runs the steps in order, sharing the heavy ones out over the pool. See osfft/pipeline.py.
import { bandEdges, clip, percentile, rint, searchLeft, searchRight, smoothAll } from './dsp.js';
import { findHits } from './hits.js';
import { OVER } from './spectrum.js';
import { assignVoices, buildPartials, limitPolyphony, placeInStereo } from './tracking.js';
import { slices } from './noise.js';
import { cover, importance } from './markers.js';
import { encode, matchLevel, sortMarkers } from './sequence.js';
import { NUM_NOISE, SET_DETUNE, SET_PAN, SET_VOLUME, UNITS, ticksPerSecond, usedUnits } from './osmodel.js';

/**
 * audio: [left, right] Float32Arrays at 44.1 kHz. tell(step, share done) reports progress; steps are 0, 1 and 2.
 * Returns { file, markers, preview }, where preview is what renderPreview() needs.
 */
export async function convert(audio, cfg, pool, tell = () => {}, debug = null) {
  const [L, R] = audio, sr = cfg.sr, len = L.length, fps = ticksPerSecond(cfg.bpm) * cfg.subticks;
  const nTicks = Math.ceil(len / sr * ticksPerSecond(cfg.bpm)), nFrames = nTicks * cfg.subticks, nFine = nFrames * OVER;
  const edges = bandEdges(sr), nb = edges.length - 1;
  let done = 0, all = 1;
  tell(0, 0);

  /** The part of the song needed for windows of `size` around samples a..b. */
  const cut = (a, b, size) => {
    const off = clip(Math.floor(a) - size - 2, 0, len), to = clip(Math.ceil(b) + size + 2, 0, len);
    return { L: L.slice(off, to), R: R.slice(off, to), off, sr };
  };
  /** Split `n` points into pieces, run them on the pool and hand each result to `use`. Weight = share of the progress bar. */
  const pieces = (n, size, weight, name, make, use) => {
    const jobs = [], per = weight * Math.min(size, n) / n;
    for (let from = 0; from < n; from += size) {
      const to = Math.min(n, from + size);
      jobs.push(pool.run(name, () => make(from, to), true).then(r => { use(r, from, to); done += per; tell(0, Math.min(done / all, 1)); }));
    }
    return Promise.all(jobs);
  };
  const STEP = Math.max(600, Math.round(8 * fps)), at = t => t * sr / fps;       // about 8 seconds a piece
  all = 30 + 7 + 12 * cfg.regions.length + (cfg.sine_fill ? 4 : 0) + (cfg.use_noise ? 45 : 0);

  let peak = 0, have = 0;
  for (let i = 0; i < len; i++) { const a = Math.abs(L[i]), b = Math.abs(R[i]); if (a > peak) peak = a; if (b > peak) peak = b; have += a * a + b * b; }
  have /= len;
  if (!peak) throw new Error('That song is completely silent.');
  const hits = cfg.split_at_hits ? findHits(L, R, sr, cfg.hit_strictness) : null;

  // --- pitches ---
  const curve = [new Float32Array(nFine * nb), new Float32Array(nFine * nb)], now = [new Float32Array(nFrames * nb), new Float32Array(nFrames * nb)];
  const sizes = cfg.envelope_windows, big = Math.max(...sizes);
  if (cfg.use_envelope) {
    await Promise.all([
      pieces(nFine, STEP * 2, 30, 'envelope', (from, to) => ({ ...cut(at(from / OVER), at(to / OVER), big), rate: fps * OVER, from, to, sizes, hits: null }),
        (r, from) => { curve[0].set(r.left, from * nb); curve[1].set(r.right, from * nb); }),
      pieces(nFrames, STEP, 7, 'envelope', (from, to) => ({ ...cut(at(from), at(to), big), rate: fps, from, to, sizes, hits: hits && hits.slice() }),
        (r, from) => { now[0].set(r.left, from * nb); now[1].set(r.right, from * nb); })]);
  }
  const curveMax = curve.map(c => { let m = 0; for (let i = 0; i < c.length; i++) if (c[i] > m) m = c[i]; return m; }), found = [];
  await Promise.all(cfg.regions.map(([lo, size], g) => {
    const hi = g + 1 < cfg.regions.length ? cfg.regions[g + 1][0] : Math.min(20000, sr / 2), reach = Math.ceil(size * OVER * fps / sr) + 8;
    const floor = peak * 10 ** ((lo >= 6000 ? cfg.treble_floor_db : cfg.peak_floor_db) / 20);
    return pieces(nFrames, STEP, 12, 'regionPeaks', (from, to) => {
      const c0 = Math.max(0, from * OVER - reach), c1 = Math.min(nFine, to * OVER + reach);
      return { ...cut(at(from), at(to), size), cfg, fps, from, to, nFine, floor, lo, hi, size, hits: hits && hits.slice(), curveFrom: c0, curveMax,
        curve: curve.map(c => c.slice(c0 * nb, c1 * nb)), now: now.map(c => c.slice(from * nb, to * nb)) };
    }, (r, from) => { (found[from / STEP] ||= [])[g] = r; });
  }));
  curve.length = now.length = 0;
  let partials = buildPartials(gather(found, nFrames), cfg);
  if (debug) debug.partials = partials.length;
  partials = limitPolyphony(placeInStereo(partials, cfg), nFrames, cfg);
  const voices = assignVoices(partials, cfg.subticks, cfg.sine_voices);
  if (debug) { debug.hits = hits; debug.placed = voices.reduce((n, v) => n + v.length, 0); }

  // --- loudness of the sines, band by band ---
  if (cfg.sine_fill) {
    const power = new Float32Array(nFrames * nb), ours = new Float64Array(nFrames * nb);
    await pieces(nFrames, STEP, 4, 'bandPower', (from, to) => ({ ...cut(at(from), at(to), 2048), fps, from, to }), (r, from) => power.set(r.power, from * nb));
    each(voices, (p, i, t) => { ours[t * nb + searchRight(edges, p.freq[i]) - 1] += 0.5 * p.amp[i] ** 2; });
    const n = Math.max(1, Math.floor(0.15 * fps)), a = smoothAll(power, n, false, nb), b = smoothAll(ours, n, false, nb);
    for (let i = 0; i < a.length; i++) a[i] = clip(Math.sqrt((a[i] + 1e-12) / (b[i] + 1e-12)), 0.7, 1.6) ** cfg.sine_fill;
    const mid = Array.from({ length: nb }, (_, k) => (edges[k] + edges[k + 1]) / 2);
    each(voices, (p, i, t) => {
      const f = p.freq[i], hi = clip(searchLeft(mid, f), 1, nb - 1), k = clip((f - mid[hi - 1]) / (mid[hi] - mid[hi - 1]), 0, 1);
      p.amp[i] *= a[t * nb + hi - 1] * (1 - k) + a[t * nb + hi] * k;
    });
  }

  const noise = cfg.use_noise ? await noiseVolumes() : null;
  tell(0, 1);

  // --- markers ---
  tell(1, 0);
  const loudest = new Float64Array(nFrames);
  each(voices, (p, i, t) => { if (p.amp[i] > loudest[t]) loudest[t] = p.amp[i]; });
  const scale = cfg.target_volume / Math.max(percentile(loudest, 99.5), 1e-6);
  const ease = cfg.hit_focus !== 1 ? importance(voices, nFrames, cfg) : null, covered = cfg.masking || cfg.drop_db ? cover(voices, scale, nFrames, cfg) : null;
  await Promise.all(pool.threads.map((_, w) => pool.on(w, 'markerSetup', { cfg, scale, nFrames, ease, covered,
    units: usedUnits(cfg).filter((_, i) => i % pool.size === w).map(unit => ({ unit, ...UNITS[unit] })).map(({ unit, band, gen }) => band < 0
      ? { unit, partials: voices[unit].map(p => ({ start: p.start, freq: p.freq.slice(), amp: p.amp.slice(), angle: p.angle.slice() })) }
      : { unit, noise: { gain: column(noise.gain, band * 2 + gen), pan: column(noise.pan, band * 2 + gen) } }) })));
  const pass = async (loosen, send = false) => {
    const r = await Promise.all(pool.threads.map((_, w) => pool.on(w, 'markerPass', { loosen, send })));
    return { count: r.reduce((n, x) => n + x.count, 0), units: r.flatMap(x => x.units).sort((a, b) => a.unit - b.unit) };
  };
  let best = 1;
  if (cfg.target_markers) {                   // loosen or tighten until we land at or just under the target
    let lo = 0.25, hi = 60, off = null;
    for (let i = 0; i < 10; i++) {
      const mid = Math.sqrt(lo * hi), { count } = await pass(mid), over = count > cfg.target_markers, d = Math.abs(count - cfg.target_markers);
      tell(1, (i + 1) / 11);
      if (!off || (over === off.over ? d < off.d : !over)) { off = { over, d }; best = mid; }
      if (0.97 * cfg.target_markers <= count && !over) break;
      if (over) lo = mid; else hi = mid;
    }
  }
  const { units } = await pass(best, true);
  tell(2, 0);
  const m = sortMarkers(units, nFrames, cfg.subticks), level = matchLevel(have, m, nTicks, cfg);
  if (debug) { debug.loosen = best; debug.scale = scale; debug.level = level; }
  const file = encode(m, nTicks, cfg, level);
  tell(2, 1);
  return { file, markers: m.n + (cfg.fast_graphics ? 1 : 0), preview: { m, nTicks, level, sr, tps: ticksPerSecond(cfg.bpm) } };

  function column(a, c) { const w = 2 * NUM_NOISE, out = new Float32Array(nFrames); for (let t = 0; t < nFrames; t++) out[t] = a[t * w + c]; return out; }

  async function noiseVolumes() {
    const cuts = slices(sr), ns = cuts.length - 1, sines = [new Float32Array(nFrames * ns), new Float32Array(nFrames * ns)];
    each(voices, (p, i, t) => {
      const s = t * ns + searchRight(cuts, p.freq[i]) - 1, a = p.amp[i];
      sines[0][s] += 0.5 * (a * Math.cos(p.angle[i])) ** 2; sines[1][s] += 0.5 * (a * Math.sin(p.angle[i])) ** 2;
    });
    const table = w => new Float32Array(nFrames * w), total = [table(ns), table(ns)], share = [table(NUM_NOISE), table(NUM_NOISE)], ears = [0, 1, 2].map(() => table(NUM_NOISE));
    await pieces(nFrames, STEP, 30, 'noiseMeasure', (from, to) => ({ ...cut(at(from), at(to), 4096), fps, from, to, hits: hits && hits.slice() }), (r, from) => {
      total[0].set(r.totalL, from * ns); total[1].set(r.totalR, from * ns); share[0].set(r.shareL, from * NUM_NOISE); share[1].set(r.shareR, from * NUM_NOISE);
      [r.ll, r.rr, r.lr].forEach((x, k) => ears[k].set(x, from * NUM_NOISE));
    });
    const power = [table(NUM_NOISE), table(NUM_NOISE)], keep = cfg.noise_takeover ? [table(ns), table(ns)] : null;
    await Promise.all([0, 1].map(e => {
      const rows = new Float64Array(nFrames);
      for (let t = 0; t < nFrames; t++) for (let s = 0; s < ns; s++) rows[t] += total[e][t * ns + s];
      const loud = percentile(rows, 95);
      return pieces(nFrames, STEP, 7.5, 'noiseSolve', (from, to) => ({ total: total[e].slice(from * ns, to * ns), share: share[e].slice(from * NUM_NOISE, to * NUM_NOISE),
        sines: sines[e].slice(from * ns, to * ns), cfg, loud }), (r, from) => { power[e].set(r.power, from * NUM_NOISE); if (keep) keep[e].set(r.keep, from * ns); });
    }));
    if (keep) each(voices, (p, i, t) => { const s = t * ns + searchRight(cuts, p.freq[i]) - 1; p.amp[i] *= Math.min(Math.sqrt((keep[0][s] ** 2 + keep[1][s] ** 2) / 2), 1); });
    const n = Math.max(3, rint(0.12 * fps)), slow = power.map(p => smoothAll(p, n, true, NUM_NOISE));
    const ll = smoothAll(ears[0], n, true, NUM_NOISE), rr = smoothAll(ears[1], n, true, NUM_NOISE), lr = smoothAll(ears[2], n, true, NUM_NOISE, true);
    const gain = table(2 * NUM_NOISE), pan = table(2 * NUM_NOISE);
    for (let i = 0; i < nFrames * NUM_NOISE; i++) {
      const a = 0.5 * Math.asin(clip(lr[i] / Math.sqrt(Math.max(ll[i], 1e-12) * Math.max(rr[i], 1e-12)), 0, 1)), c = Math.cos(a), s = Math.sin(a);
      const l = Math.sqrt(power[0][i]), r = Math.sqrt(power[1][i]), sl = Math.sqrt(slow[0][i]) + 1e-9, sR = Math.sqrt(slow[1][i]) + 1e-9;
      if (!cfg.wide_noise) { gain[2 * i] = cfg.noise_gain * Math.hypot(l, r); pan[2 * i] = Math.atan2(sR, sl) * 4 / Math.PI - 1; continue; }
      gain[2 * i] = cfg.noise_gain * Math.hypot(l * c, r * s); pan[2 * i] = Math.atan2(sR * s, sl * c) * 4 / Math.PI - 1;
      gain[2 * i + 1] = cfg.noise_gain * Math.hypot(l * s, r * c); pan[2 * i + 1] = Math.atan2(sR * c, sl * s) * 4 / Math.PI - 1;
    }
    return { gain, pan };
  }
}

/** Call f(partial, index, frame) for every point of every partial. */
function each(voices, f) { for (const v of voices) for (const p of v) for (let i = 0; i < p.freq.length; i++) f(p, i, p.start + i); }

/** Join the peaks of all regions and pieces, in order of time and then pitch. */
function gather(found, nFrames) {
  let n = 0, k = 0, t = 0;
  for (const piece of found) for (const r of piece) n += r.freq.length;
  const out = { counts: new Int32Array(nFrames), freq: new Float32Array(n), amp: new Float32Array(n), angle: new Float32Array(n), sync: new Float32Array(n) }, keys = ['freq', 'amp', 'angle', 'sync'];
  for (const piece of found) {
    const pos = piece.map(() => 0);
    for (let j = 0; j < piece[0].counts.length; j++, t++) {
      const first = k;
      piece.forEach((r, g) => {
        for (let c = r.counts[j]; c > 0; c--, k++) {
          const s = pos[g]++, f = r.freq[s];
          let at = k;                         // neighbouring regions can overlap by a hair
          while (at > first && out.freq[at - 1] > f) { for (const q of keys) out[q][at] = out[q][at - 1]; at--; }
          for (const q of keys) out[q][at] = r[q][s];
        }
      });
      out.counts[t] = k - first;
    }
  }
  return out;
}

/** Plays the finished sequence like OS would. Returns [left, right]. */
export async function renderPreview({ m, nTicks, level, sr, tps }, pool, tell = () => {}) {
  const n = Math.floor(nTicks / tps * sr), names = { [SET_VOLUME]: 'volume', [SET_PAN]: 'pan', [SET_DETUNE]: 'detune' };
  const voices = UNITS.map((_, unit) => ({ unit, volume: [], pan: [], detune: [] })), L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < m.n; i++) voices[m.unit[i]][names[m.setting[i]]].push(m.time[i], m.value[i], m.blend[i]);
  const heard = voices.filter(v => v.volume.some((x, i) => i % 3 === 1 && x)), jobs = [], size = 12;
  let done = 0;
  for (let i = 0; i < heard.length; i += size) jobs.push(pool.run('renderVoices', () => ({ voices: heard.slice(i, i + size), n, sr, tps, gain: level.note * level.song })).then(r => {
    for (let k = 0; k < n; k++) { L[k] += r.L[k]; R[k] += r.R[k]; }
    tell(++done / jobs.length);
  }));
  await Promise.all(jobs);
  return [L, R];
}
