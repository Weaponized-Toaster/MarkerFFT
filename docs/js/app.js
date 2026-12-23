// The page itself: choosing a song, the styles and settings, and showing how it's going.
import { DEFAULTS } from './config.js';

const el = id => document.getElementById(id), copy = x => JSON.parse(JSON.stringify(x)), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const make = (tag, cls = '', text = '') => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e; };
const mix = (a, b) => { const o = copy(a); for (const k in b) if (k in DEFAULTS) o[k] = copy(b[k]); return o; };
const STORE = 'markerfft', PUBLISHABLE = 28e6;   // OS saves bigger files but then can't load them

let spec, values = {}, base = {}, baseName = '', saved = { presets: [] }, song = null, running = null, runner = null, result = null, frugal = false;
const byKey = {};

/* ---- settings ---- */
const show = (s, v) => s.type === 'regions' ? v.map(r => r.join(':')).join(', ') : s.type === 'ints' ? v.join(', ') : s.type === 'color' ? '#' + v.toLowerCase() : String(v);
function number(t, s) {
  t = t.trim(); if (s.type !== 'float') t = t.replace(/,/g, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) throw 'Needs a number.';
  const n = Number(t);
  if (s.type !== 'float' && n % 1) throw 'Needs a whole number.';
  if (n < s.min || n > s.max) throw `Must be from ${s.min} to ${s.max}.`;
  return n;
}
function parse(s, t) {
  if (s.type === 'int' || s.type === 'float') return number(t, s);
  if (s.type === 'color') return t.slice(1).toUpperCase();
  if (s.type === 'ints') {
    const p = t.split(','); if (p.length !== s.count) throw `Needs ${s.count} numbers with commas between.`;
    return p.map(x => number(x, s));
  }
  if (s.type === 'regions') {
    const r = t.split(',').map(x => {
      const q = x.split(':'); if (q.length !== 2) throw 'Needs pairs like 0:4096, 500:2048.';
      return [number(q[0], { type: 'float', min: 0, max: 19000 }), number(q[1], s)];
    });
    if (r[0][0] !== 0) throw 'The first one must start at 0 Hz.';
    if (r.some((x, i) => i && x[0] <= r[i - 1][0])) throw 'Start frequencies must go up.';
    return r;
  }
  return t;
}
function fits(s, v) { try { return s.type === 'bool' ? typeof v === 'boolean' : s.type === 'choice' ? s.options.includes(v) : s.type === 'color' ? /^[0-9A-F]{6}$/.test(v) : (parse(s, show(s, v)), true); } catch { return false; } }

function buildSetting(s) {
  const row = make('div', 'set'), text = make('div'), ctl = make('div', 'ctl'), name = make('label', 'name', s.label), err = make('div', 'err');
  const input = document.createElement(s.type === 'choice' ? 'select' : 'input');
  if (s.type === 'choice') for (const o of s.options) input.append(new Option(o, o));
  else input.type = s.type === 'bool' ? 'checkbox' : s.type === 'color' ? 'color' : 'text';
  input.id = name.htmlFor = 'set_' + s.key; err.id = 'err_' + s.key; input.setAttribute('aria-describedby', err.id);
  const back = make('button', 'back', 'Undo'); back.title = "Back to the style's value";
  text.append(name, make('div', 'help', s.type === 'color' ? 'Click the color to change it.' : s.help), err); ctl.append(input, back); row.append(text, ctl);
  const item = byKey[s.key] = { s, row, bad: false };
  item.paint = () => { row.className = 'set' + (item.bad || !same(values[s.key], base[s.key]) ? ' changed' : '') + (item.bad ? ' bad' : ''); };
  item.load = () => { item.bad = false; err.textContent = ''; if (s.type === 'bool') input.checked = values[s.key]; else input.value = show(s, values[s.key]); item.paint(); };
  input.addEventListener('input', () => {
    try { values[s.key] = s.type === 'bool' ? input.checked : parse(s, input.value); item.bad = false; err.textContent = ''; }
    catch (e) { item.bad = true; err.textContent = typeof e === 'string' ? e : e.message; }
    item.paint(); paintPresets(); ready(); keep();
  });
  back.onclick = () => { values[s.key] = copy(base[s.key]); item.load(); paintPresets(); ready(); keep(); };
  return row;
}
function buildGroups() {
  for (const g of spec.groups) {
    const box = make('div', 'group'), head = make('button', '', g.name), items = make('div', 'items');
    g.note = make('span'); head.append(g.note); items.append(...g.settings.map(buildSetting));
    Object.assign(g, { box, head, items, shown: !!g.open });
    head.onclick = () => { g.shown = !g.shown; paintGroups(); };
    box.append(head, items); el('groups').append(box);
  }
}
function paintGroups() {
  const q = el('find').value.toLowerCase().trim();
  for (const g of spec.groups) {
    let any = 0, diff = 0;
    for (const s of g.settings) {
      const it = byKey[s.key], hit = !q || (s.label + ' ' + s.help + ' ' + s.key).toLowerCase().includes(q);
      if (it.bad || !same(values[s.key], base[s.key])) diff++;
      it.row.hidden = !hit; if (hit) any++;
    }
    g.note.textContent = g.settings.length + (g.settings.length === 1 ? ' setting' : ' settings') + (diff ? `, ${diff} changed` : '');
    g.box.hidden = !any; g.items.hidden = !(q || g.shown); g.head.setAttribute('aria-expanded', String(!g.items.hidden));
  }
  el('expand').textContent = spec.groups.every(g => g.shown) ? 'Close all' : 'Open all';
}

/* ---- styles ---- */
const anyBad = () => { const b = Object.values(byKey).find(i => i.bad); return b ? b.s.label : ''; };
function usePreset(p) {
  baseName = p.name; base = mix(DEFAULTS, p.values); values = copy(base);
  for (const k in byKey) byKey[k].load();
  paintPresets(); ready(); keep();
}
function paintPresets() {
  paintGroups();
  const box = el('presets'), focus = document.activeElement && document.activeElement.dataset.style, custom = !!anyBad() || Object.keys(byKey).some(k => !same(values[k], base[k]));
  box.textContent = '';
  const add = (p, mine) => {
    const on = p.name === baseName, b = make('button', 'preset'), cell = make('div', 'cell');
    b.dataset.style = p.name; b.setAttribute('aria-pressed', String(on));
    b.append(make('b', '', p.name + (on && custom ? ' (changed)' : '')), make('span', 'help', p.help || 'Your own style'));
    b.onclick = () => { if (on && custom && !confirm(`Undo your changes and go back to "${p.name}"?`)) return; usePreset(p); };
    cell.append(b); box.append(cell);
    if (focus === p.name) b.focus();
    if (!mine) return;
    const d = make('button', '', 'Delete'); d.setAttribute('aria-label', 'Delete ' + p.name); cell.append(d);
    d.onclick = () => {
      if (!confirm(`Delete your style "${p.name}"?`)) return;
      saved.presets = saved.presets.filter(x => x !== p);
      if (on) usePreset(spec.presets[0]); else { paintPresets(); keep(); }
    };
  };
  spec.presets.forEach(p => add(p, false)); saved.presets.forEach(p => add(p, true));
}
function keep() {
  saved.last = { preset: baseName, values };
  try { localStorage.setItem(STORE, JSON.stringify(saved)); } catch { /* private windows may not allow it */ }
}
el('savePreset').onclick = () => {
  const name = el('presetName').value.trim(), bad = anyBad();
  if (!name) return el('presetName').focus();
  if (bad) return alert(`Fix "${bad}" first.`);
  if (spec.presets.some(p => p.name === name)) return alert('That name belongs to a built-in style. Choose another.');
  const old = saved.presets.find(p => p.name === name), p = { name, values: copy(values) };
  if (old && !confirm(`Replace your style "${name}"?`)) return;
  saved.presets = saved.presets.filter(x => x !== old).concat(p);
  el('presetName').value = ''; usePreset(p);
};

/* ---- the song ---- */
function choose(file) {
  if (!file || running) return;
  song = file; clear();
  el('pick').className = 'has'; el('songName').textContent = file.name; el('songNote').textContent = 'Click to choose a different one';
  ready();
}
el('pick').onclick = () => el('file').click();
el('file').onchange = e => { choose(e.target.files[0]); e.target.value = ''; };
let depth = 0;
const files = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
addEventListener('dragenter', e => { if (files(e)) { e.preventDefault(); depth++; document.body.classList.add('drop'); } });
addEventListener('dragover', e => { if (files(e)) e.preventDefault(); });
addEventListener('dragleave', e => { if (files(e) && --depth <= 0) { depth = 0; document.body.classList.remove('drop'); } });
addEventListener('drop', e => { if (files(e)) { e.preventDefault(); depth = 0; document.body.classList.remove('drop'); choose(e.dataTransfer.files[0]); } });

function say(now, detail = '') { el('now').textContent = now; el('detail').textContent = detail; }
function clear() {                            // forget the last result
  if (runner) { runner.terminate(); runner = null; }
  if (result) for (const u of result.urls) URL.revokeObjectURL(u);
  result = null;
  el('after').hidden = el('fix').hidden = el('player').hidden = el('progress').hidden = true;
  el('player').removeAttribute('src'); el('listen').hidden = false; el('listen').disabled = false; el('listen').textContent = 'Listen to a preview';
}
let shown = false;                            // a result or a problem is on screen
function ready() {
  if (running) return;
  const bad = anyBad(), msg = bad ? `Fix "${bad}" in the advanced settings first.` : !song ? 'Choose a song first.' : '';
  el('go').disabled = !!msg;
  if (msg) { say(msg); shown = false; } else if (!shown || !result) { say('Ready! Press Convert.', 'A full song usually takes a minute or two.'); shown = false; }
}

/* ---- converting ---- */
async function decode(file) {                 // the browser reads the file and resamples it to 44.1 kHz
  const data = await file.arrayBuffer(), Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  let a;
  try { a = await new Ctx(2, 1, DEFAULTS.sr).decodeAudioData(data); }
  catch { throw new Error("Your browser can't read that file as audio. Try an MP3 or WAV file, or another browser."); }
  const L = a.getChannelData(0).slice();
  return [L, a.numberOfChannels > 1 ? a.getChannelData(1).slice() : L.slice()];
}
function threads() {
  if (frugal) return 1;
  const cores = navigator.hardwareConcurrency || 4, memory = navigator.deviceMemory || 8;
  return Math.max(1, Math.min(cores - 1, memory <= 4 ? 3 : 8));
}
const clock = ms => { const s = Math.round(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const WEIGHT = [0.86, 0.12, 0.02], NAMES = ['Listening to the song...', 'Building the sequence...', 'Saving...'];
function progress(step, part) {
  const pct = 100 * (WEIGHT.slice(0, step).reduce((a, b) => a + b, 0) + WEIGHT[step] * part);
  el('bar').firstElementChild.style.width = pct + '%'; el('bar').setAttribute('aria-valuenow', Math.round(pct));
  [...el('steps').children].forEach((li, i) => { li.className = i === step ? 'doing' : ''; });
  if (el('now').textContent !== NAMES[step]) el('now').textContent = NAMES[step];
}
function end() { clearInterval(running.timer); running = null; el('go').hidden = false; el('stop').hidden = true; el('progress').hidden = true; el('pick').disabled = false; }
function problem(message) {
  end(); if (runner) { runner.terminate(); runner = null; }
  const memory = /memory|allocat|array length|clone|thread/i.test(message);
  say("That didn't work.", memory ? 'Your browser ran out of memory. Close some tabs or programs' + (frugal ? ', or try a shorter song.' : ', or try again with less memory (slower, same result).') : message);
  el('fix').hidden = !memory || frugal; shown = true;
}
async function start() {
  if (running || el('go').disabled) return;
  clear(); keep(); shown = true;
  const run = running = { t0: performance.now() }, cfg = { ...DEFAULTS, ...copy(values) }, name = song.name.replace(/\.[^.]+$/, '');
  el('go').hidden = true; el('stop').hidden = false; el('progress').hidden = false; el('pick').disabled = true;
  const tick = () => { el('detail').textContent = clock(performance.now() - run.t0) + ' so far. You can use other tabs meanwhile, but keep this one open.'; };
  progress(0, 0); tick(); run.timer = setInterval(tick, 500);
  try {
    const audio = await decode(song);
    if (running !== run) return;
    if (audio[0].length < DEFAULTS.sr / 10) throw new Error('That song is too short.');
    runner = new Worker(new URL('./runner.js', import.meta.url), { type: 'module' });
    runner.onerror = e => { if (running === run) problem(e.message || 'A background thread stopped.'); };
    runner.onmessage = ({ data }) => {
      if (running !== run) return listening(data);
      if (data.error) return problem(data.error);
      if (data.step !== undefined) return progress(data.step, data.part);
      end(); finished(data, name, performance.now() - run.t0);
    };
    runner.postMessage({ audio, cfg, threads: threads() }, audio.map(a => a.buffer));
  } catch (e) { if (running === run) problem(e.message || String(e)); }
}
function finished({ file, markers }, name, ms) {
  const url = URL.createObjectURL(new Blob([file], { type: 'application/octet-stream' })), big = file.length > PUBLISHABLE;
  result = { urls: [url] };
  el('save').href = url; el('save').download = name + '.sequence';
  say(big ? "Done, but it's too big to publish." : 'Done!', (big ? 'You can still open and play it. To publish it, use the "Publish on OS" style. ' : 'Small enough to publish. ')
    + `${(file.length / 1e6).toFixed(1)} MB, ${markers.toLocaleString('en-US')} markers, took ${clock(ms)}.`);
  el('after').hidden = false;
}
function listening(data) {
  const b = el('listen');
  if (data.error) { b.disabled = false; b.textContent = 'Listen to a preview'; el('detail').textContent = "The preview didn't work, but your sequence is fine."; }
  else if (data.listening !== undefined) b.textContent = `Making the preview... ${Math.round(100 * data.listening)}%`;
  else if (data.sound) {
    const url = URL.createObjectURL(new Blob([data.sound], { type: 'audio/wav' })); result.urls.push(url);
    b.hidden = true; el('player').src = url; el('player').hidden = false; el('player').play().catch(() => {});
  }
}
el('go').onclick = start;
el('fix').onclick = () => { frugal = true; start(); };
el('stop').onclick = () => { end(); if (runner) { runner.terminate(); runner = null; } say('Stopped.', 'Press Convert to start over.'); shown = true; };
el('listen').onclick = () => { el('listen').disabled = true; el('listen').textContent = 'Making the preview...'; runner.postMessage({ threads: Math.min(threads(), 6) }); };
addEventListener('beforeunload', e => { if (running) e.preventDefault(); });

/* ---- start ---- */
el('find').oninput = paintGroups;
el('expand').onclick = () => { const all = spec.groups.every(g => g.shown); for (const g of spec.groups) g.shown = !all; paintGroups(); };
el('advBtn').onclick = () => { const on = el('adv').hidden; el('adv').hidden = !on; el('advBtn').textContent = on ? 'Hide advanced settings' : 'Show advanced settings'; el('advBtn').setAttribute('aria-expanded', String(on)); };

spec = await (await fetch(new URL('../settings.json', import.meta.url))).json();
for (const g of spec.groups) g.settings = g.settings.filter(s => s.key in DEFAULTS);      // no "Jobs at once": that's automatic here
buildGroups();
try { const s = JSON.parse(localStorage.getItem(STORE)); if (s && Array.isArray(s.presets)) saved = s; } catch { /* start fresh */ }
const last = saved.last, first = spec.presets.concat(saved.presets).find(p => last && p.name === last.preset) || spec.presets[0];
usePreset(first);
if (last && last.values && !(last.preset === 'Light' && !('glide' in last.values))) {      // Light was rebuilt: drop its old values
  for (const k in byKey) if (k in last.values && fits(byKey[k].s, last.values[k])) values[k] = copy(last.values[k]);
  for (const k in byKey) byKey[k].load();
  paintPresets(); ready(); keep();
}
