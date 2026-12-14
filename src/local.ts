import { relative, resolve } from 'node:path';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serveStatic } from '@hono/node-server/serve-static';
import type { HostExtras } from './site.ts';

const PUBLIC_DIR = resolve(import.meta.dirname, '..', 'public');

/**
 * What the site needs when it runs as an ordinary Node server: serving the
 * `public` folder itself and reading the client address from the socket.
 * On Vercel the platform does both, so none of this is loaded there.
 */
export function localExtras(): HostExtras {
  return {
    staticFiles: serveStatic({
      root: relative(process.cwd(), PUBLIC_DIR) || '.',
      // Without this a browser guesses how long to keep each file, and can go
      // on using an old stylesheet for hours after the files change.
      onFound: (_path, c) => c.header('Cache-Control', 'no-cache'),
    }),
    clientAddress: (c) => getConnInfo(c).remote.address,
  };
}
