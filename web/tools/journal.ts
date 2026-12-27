import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const root = resolve(import.meta.dirname, '../..');

export async function startJournal(options: { token?: string; photon?: string } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'trailmark-'));
  const server = resolve(root, process.env.CARGO_TARGET_DIR ?? 'target', 'debug/hiking');
  const child = spawn(server, {
    cwd: directory,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      BIND: '127.0.0.1:0',
      DB_PATH: join(directory, 'journal.db'),
      WEB_DIR: join(root, 'web/dist'),
      API_TOKEN: options.token,
      PHOTON_URL: options.photon,
    },
  });
  const lines = createInterface({ input: child.stdout });
  const closed = new Promise<void>((done) => {
    child.once('close', () => done());
  });
  async function stop() {
    child.kill();
    await closed;
    await rm(directory, { recursive: true, force: true });
  }
  try {
    const ready = once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
    const response: ReadonlyArray<unknown> = await Promise.race([
      ready,
      once(child, 'exit').then(() => {
        throw new Error('Trailmark exited before listening');
      }),
    ]);
    const [url] = response;
    if (typeof url !== 'string' || !/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) {
      throw new Error('Expected the loopback address from hiking');
    }
    return { url, closed, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
