// One background thread: does the tasks the pool sends it.
import { answer } from './tasks.js';
onmessage = e => answer(e.data, (m, transfer) => postMessage(m, transfer));
