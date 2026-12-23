// Runs a whole conversion away from the page, so the page stays responsive. It starts the other threads itself.
import { Pool } from './pool.js';
import { convert, renderPreview } from './convert.js';
import { wav } from './render.js';

const thread = () => {
  const w = new Worker(new URL('./thread.js', import.meta.url), { type: 'module' });
  return {
    post: (m, transfer) => w.postMessage(m, transfer), stop: () => w.terminate(),
    listen(f) { w.onmessage = e => f(e.data); w.onerror = e => f({ fatal: e.message || 'A background thread ran out of memory.' }); },
  };
};
let preview = null;

onmessage = async ({ data }) => {
  const pool = new Pool(thread, data.threads);
  try {
    if (data.audio) {
      const r = await convert(data.audio, data.cfg, pool, (step, part) => postMessage({ step, part }));
      preview = r.preview;
      postMessage({ file: r.file, markers: r.markers }, [r.file.buffer]);
    } else {
      const [L, R] = await renderPreview(preview, pool, part => postMessage({ listening: part })), sound = wav(L, R, preview.sr);
      postMessage({ sound }, [sound]);
    }
  } catch (e) { postMessage({ error: String(e && e.message || e) }); }
  pool.close();
};
