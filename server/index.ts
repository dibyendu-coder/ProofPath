import { resolve } from 'node:path';
import { z } from 'zod';
import { createApp } from './app.js';
import { loadEnvironment } from './load-environment.js';
import { stopWorkers } from './worker-registry.js';

loadEnvironment();

const port = z.coerce
  .number()
  .int()
  .min(1)
  .max(65535)
  .parse(process.env.PORT ?? 3000);
const clientDirectory = resolve(process.cwd(), 'dist');

const server = createApp(clientDirectory).listen(port, '0.0.0.0', () => {
  console.log(`ProofPath listening on http://localhost:${port}`);
});

let closing = false;
function shutdown(signal: 'SIGINT' | 'SIGTERM') {
  if (closing) return;
  closing = true;
  console.info(JSON.stringify({ event: 'shutdown', signal }));
  server.close();
  const deadline = setTimeout(() => {
    const stopped = stopWorkers();
    server.closeAllConnections();
    console.info(
      JSON.stringify({ event: 'shutdown_deadline', workers: stopped }),
    );
  }, 4_000);
  deadline.unref();
  server.once('close', () => clearTimeout(deadline));
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
