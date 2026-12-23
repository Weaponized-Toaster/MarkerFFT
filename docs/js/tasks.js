// Everything a background thread can be asked to do.
import { bandPower, envelope, regionPeaks } from './spectrum.js';
import { noiseMeasure, noiseSolve } from './noise.js';
import { markerPass, markerSetup } from './markers.js';
import { renderVoices } from './render.js';

const TASKS = { bandPower, envelope, regionPeaks, noiseMeasure, noiseSolve, markerPass, markerSetup, renderVoices };

export function buffers(x, out = new Set()) { // everything that can be handed over instead of copied
  if (ArrayBuffer.isView(x)) { if (x.byteLength === x.buffer.byteLength) out.add(x.buffer); }
  else if (x && typeof x === 'object') for (const k in x) buffers(x[k], out);
  return out;
}
export function answer({ id, name, args }, post) {
  try { const result = TASKS[name](args); post({ id, result }, [...buffers(result)]); }
  catch (e) { post({ id, error: String(e && e.message || e) }, []); }
}
