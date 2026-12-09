import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiServer } from './index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const SHARED_BROWSER_DIR = path.join(ROOT_DIR, 'shared', 'browser');

const CLIENT_DIRS = {
  authority: path.join(ROOT_DIR, 'client-authority', 'public'),
  clinic: path.join(ROOT_DIR, 'client-clinic', 'public'),
  patient: path.join(ROOT_DIR, 'client-patient', 'public'),
  verifier: path.join(ROOT_DIR, 'client-verifier', 'public'),
  telemetry: path.join(ROOT_DIR, 'client-telemetry', 'public'),
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function serveStaticFile(res, baseDir, relPath) {
  const safeRel = !relPath || relPath === '/' ? 'index.html' : relPath.replace(/^\/+/, '');
  const fullPath = path.resolve(baseDir, safeRel);
  if (!fullPath.startsWith(baseDir) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
  });
  fs.createReadStream(fullPath).pipe(res);
}

const PORTAL_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>STI/STD ZK Health Suite — Portal Directory</title>
  <link rel="stylesheet" href="/shared/styles.css" />
</head>
<body>
  <main class="container" style="max-width: 1020px; padding-top: 44px;">
    <section class="card" style="padding: 32px;">
      <span class="brand-badge">MIDNIGHT + CARDANO · PRIVACY-PRESERVING HEALTH</span>
      <h1 style="margin: 14px 0 8px; font-size: 26px; font-weight: 700;">STI/STD Zero-Knowledge Credential &amp; Clinic Platform</h1>
      <p class="subtitle">Each role operates in its own isolated portal. Choose the workspace that matches your role.</p>

      <div class="grid-3" style="margin-top: 24px;">
        <div class="stat-card" style="display:flex; flex-direction:column; justify-content:space-between;">
          <div>
            <span class="badge badge-warn">Portal 1 · Restricted</span>
            <h2 style="margin: 10px 0 6px; font-size: 17px;">Health Governance &amp; Registry</h2>
            <p class="subtitle" style="margin-bottom: 16px;">For health board administrators: deploy Midnight contract, onboard clinics, rotate &amp; revoke keys.</p>
          </div>
          <a href="/authority/" class="btn" style="text-decoration:none; text-align:center;">Open Administration →</a>
        </div>

        <div class="stat-card" style="display:flex; flex-direction:column; justify-content:space-between;">
          <div>
            <span class="badge badge-active">Portal 2 · Healthcare Staff</span>
            <h2 style="margin: 10px 0 6px; font-size: 17px;">Clinic Operations Console</h2>
            <p class="subtitle" style="margin-bottom: 16px;">For clinic reception &amp; labs: manage appointments, kit inventory, physical NIC check-in, and certificate issuance.</p>
          </div>
          <a href="/clinic/" class="btn" style="text-decoration:none; text-align:center;">Open Clinic Console →</a>
        </div>

        <div class="stat-card" style="display:flex; flex-direction:column; justify-content:space-between; border-color: var(--accent);">
          <div>
            <span class="badge" style="background:var(--surface-tint); color:var(--accent);">Portal 3 · Public &amp; 3rd-Party</span>
            <h2 style="margin: 10px 0 6px; font-size: 17px;">Public Health &amp; Verification Services</h2>
            <p class="subtitle" style="margin-bottom: 14px;">For patients, authorized screening desks, and public epidemiological analytics.</p>
          </div>
          <div style="display:flex; flex-direction:column; gap:8px;">
            <a href="/patient/" class="btn" style="text-decoration:none; text-align:center;">Patient Health Wallet →</a>
            <a href="/verifier/" class="btn-secondary" style="text-decoration:none; text-align:center;">Verification Desk →</a>
            <a href="/telemetry/" class="btn-secondary" style="text-decoration:none; text-align:center;">Public Health Telemetry →</a>
          </div>
        </div>
      </div>
    </section>
  </main>
</body>
</html>`;

export function startProdServer() {
  const { server: apiServer } = createApiServer();
  const apiHandler = apiServer.listeners('request')[0];

  const prodServer = http.createServer((req, res) => {
    const cleanPath = (req.url || '/').split('?')[0];

    if (cleanPath.startsWith('/api/')) {
      return apiHandler(req, res);
    }

    if (cleanPath === '/' || cleanPath === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(PORTAL_HTML);
    }

    if (cleanPath.startsWith('/shared/')) {
      return serveStaticFile(res, SHARED_BROWSER_DIR, cleanPath.slice('/shared/'.length));
    }

    const match = cleanPath.match(/^\/(authority|clinic|patient|verifier|telemetry)(\/.*)?$/);
    if (match) {
      const clientKey = match[1];
      const subPath = match[2];
      if (!subPath) {
        const qs = (req.url || '').includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
        res.writeHead(302, { Location: `/${clientKey}/${qs}` });
        return res.end();
      }
      return serveStaticFile(res, CLIENT_DIRS[clientKey], subPath);
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });

  const port = Number(process.env.PORT || 8080);
  const host = process.env.HOST || '0.0.0.0';
  prodServer.listen(port, host, () => {
    console.log('\n==============================================================');
    console.log(` STI/STD ZK Suite (Single-Port Production) on http://${host}:${port}`);
    console.log('--------------------------------------------------------------');
    console.log(` Portal Home       : http://127.0.0.1:${port}/`);
    console.log(` 1. Authority      : http://127.0.0.1:${port}/authority/`);
    console.log(` 2. Clinic         : http://127.0.0.1:${port}/clinic/`);
    console.log(` 3. Patient Wallet : http://127.0.0.1:${port}/patient/`);
    console.log(` 4. Verifier Desk  : http://127.0.0.1:${port}/verifier/`);
    console.log(` 5. Telemetry      : http://127.0.0.1:${port}/telemetry/`);
    console.log(` API Health        : http://127.0.0.1:${port}/api/health`);
    console.log('==============================================================\n');
  });

  return prodServer;
}

if (process.argv[1] && process.argv[1].endsWith('server/prod.mjs')) {
  startProdServer();
}
