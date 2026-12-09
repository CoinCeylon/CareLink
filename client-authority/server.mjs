import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PORTS } from '../shared/constants.mjs';
import { startClientServer } from '../shared/static-server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
startClientServer({
  name: 'Trusted Authority Client',
  clientDir: path.join(__dirname, 'public'),
  port: PORTS.AUTHORITY,
});
