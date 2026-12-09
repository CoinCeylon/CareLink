import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function detectLanIp() {
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const iface of list || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

const services = [
  { name: 'server', script: 'server/index.mjs' },
  { name: 'authority', script: 'client-authority/server.mjs' },
  { name: 'clinic', script: 'client-clinic/server.mjs' },
  { name: 'patient', script: 'client-patient/server.mjs' },
  { name: 'verifier', script: 'client-verifier/server.mjs' },
  { name: 'telemetry', script: 'client-telemetry/server.mjs' },
];

const children = [];

for (const svc of services) {
  const child = spawn(process.execPath, [path.join(rootDir, svc.script)], {
    cwd: rootDir,
    stdio: 'inherit',
  });
  children.push(child);
}

const lanIp = detectLanIp();

console.log('\n==============================================================');
console.log(' STI/STD ZK Credential & Clinic Operations Suite Started');
console.log('--------------------------------------------------------------');
console.log(` Core API (Midnight/Cardano) : http://127.0.0.1:4000`);
console.log(` 1. Trusted Authority Client : http://127.0.0.1:3001`);
console.log(` 2. Clinic Operations Client : http://127.0.0.1:3002`);
console.log(` 3. Patient Wallet Client    : http://127.0.0.1:3003`);
console.log(` 4. Verifier Desk Client     : http://127.0.0.1:3004`);
console.log(` 5. Public Telemetry Client  : http://127.0.0.1:3005`);
console.log('--------------------------------------------------------------');
console.log(' Phone / Mobile Access (Same Wi-Fi LAN):');
console.log(`   Patient Mobile Wallet     : http://${lanIp}:3003`);
console.log(`   Verifier Mobile/Tablet    : http://${lanIp}:3004`);
console.log(`   Public Telemetry          : http://${lanIp}:3005`);
console.log('==============================================================\n');

function shutdown() {
  for (const child of children) {
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
