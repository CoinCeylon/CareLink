import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_BROWSER_DIR = path.join(__dirname, 'browser');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

export function startClientServer({ name, clientDir, port }) {
  const server = http.createServer((req, res) => {
    const cleanPath = (req.url || '/').split('?')[0];
    let filePath;

    if (cleanPath.startsWith('/shared/')) {
      const rel = cleanPath.slice('/shared/'.length);
      filePath = path.resolve(SHARED_BROWSER_DIR, rel);
      if (!filePath.startsWith(SHARED_BROWSER_DIR)) {
        res.writeHead(403);
        return res.end('Forbidden');
      }
    } else {
      const rel = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
      filePath = path.resolve(clientDir, rel);
      if (!filePath.startsWith(clientDir)) {
        res.writeHead(403);
        return res.end('Forbidden');
      }
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      return res.end('Not found');
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    });
    fs.createReadStream(filePath).pipe(res);
  });

  const host = process.env.HOST || '0.0.0.0';
  server.listen(port, host, () => {
    console.log(`[${name}] running at http://${host}:${port}`);
  });
  return server;
}
