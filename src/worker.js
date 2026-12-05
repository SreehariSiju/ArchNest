import { handle } from './core.js';
self.onmessage = (e) => handle(e.data, (m) => self.postMessage(m));
