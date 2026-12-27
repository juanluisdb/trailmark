import { once } from 'node:events';
import { createServer } from 'vite';
import { startJournal } from './journal.ts';

const journal = await startJournal();
try {
  const vite = await createServer({
    server: {
      host: '127.0.0.1',
      port: 0,
      proxy: { '/api': journal.url, '/healthz': journal.url, '/openapi.json': journal.url },
    },
  });
  try {
    await vite.listen();
    console.log('Temporary Trailmark journal. Stop with Ctrl+C to discard it.');
    vite.printUrls();
    await Promise.race([once(process, 'SIGINT'), once(process, 'SIGTERM'), journal.closed]);
  } finally {
    await vite.close();
  }
} finally {
  await journal.stop();
}
