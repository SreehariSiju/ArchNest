import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import fs from 'node:fs';

// dev only: lets automated tests save generated files to ./test-out
const devSave = {
  name: 'dev-save',
  configureServer(server) {
    server.middlewares.use('/__dev/save', (req, res) => {
      const name = new URL(req.url, 'http://x').searchParams.get('name').replace(/[^\w.-]/g, '_');
      const parts = [];
      req.on('data', (c) => parts.push(c));
      req.on('end', () => { fs.mkdirSync('test-out', { recursive: true }); fs.writeFileSync('test-out/' + name, Buffer.concat(parts)); res.end('ok'); });
    });
  },
};

export default defineConfig({
  base: './',
  plugins: [viteSingleFile(), devSave],
  build: { target: 'es2022' },
  worker: { format: 'es' },
  server: { proxy: { '/api': 'http://127.0.0.1:5180' } },
});
