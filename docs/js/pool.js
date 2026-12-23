// Shares tasks out over background threads. `make` creates one thread: { post(message, transfer), listen(fn), stop() }.
import { buffers } from './tasks.js';

export class Pool {
  constructor(make, size) {
    this.size = size; this.queue = []; this.waiting = new Map(); this.id = 0; this.failed = null;
    this.threads = Array.from({ length: size }, () => {
      const t = { io: make(), busy: 0 };
      t.io.listen(m => {
        const w = this.waiting.get(m.id);
        if (m.fatal || !w) { this.fail(new Error(m.fatal || 'A background thread stopped.')); return; }
        this.waiting.delete(m.id); t.busy--;
        if (m.error) w.no(new Error(m.error)); else w.yes(m.result);
        this.next();
      });
      return t;
    });
  }
  fail(e) { this.failed = e; for (const w of this.waiting.values()) w.no(e); for (const q of this.queue) q.no(e); this.waiting.clear(); this.queue = []; }
  send(t, name, args, yes, no, give) {
    const id = ++this.id; t.busy++; this.waiting.set(id, { yes, no });
    try { t.io.post({ id, name, args }, give ? [...buffers(args)] : []); } catch (e) { this.waiting.delete(id); t.busy--; no(e); }
  }
  next() {
    for (const t of this.threads) if (!t.busy && this.queue.length) { const q = this.queue.shift(); this.send(t, q.name, q.make(), q.yes, q.no, q.give); }
  }
  /** `make` builds the arguments only when a thread is free, so slices of the song don't pile up. */
  run(name, make, give = false) {
    if (this.failed) return Promise.reject(this.failed);
    return new Promise((yes, no) => { this.queue.push({ name, make, yes, no, give }); this.next(); });
  }
  on(i, name, args, give = false) { return new Promise((yes, no) => this.send(this.threads[i], name, args, yes, no, give)); }
  close() { this.threads.forEach(t => t.io.stop()); }
}
