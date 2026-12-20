import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Bus } from './events.js';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', 'web');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
};

/** Resolve a URL path to a file inside web/, or null if it escapes or does not exist. */
function webFile(pathname: string): string | null {
  const rel = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  const file = join(WEB, rel || 'index.html');
  if (file !== WEB && !file.startsWith(WEB + sep)) return null;
  return existsSync(file) && statSync(file).isFile() ? file : null;
}

/** Live dashboard: serves the web/ UI and streams every swarm event over SSE. */
export function startDashboard(bus: Bus, port: number): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      const send = (e: unknown) => res.write(`data: ${JSON.stringify(e)}\n\n`);
      for (const e of bus.history) send(e);
      const off = bus.subscribe(send);
      const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
      req.on('close', () => {
        off();
        clearInterval(ping);
      });
      return;
    }
    // The dashboard page runs in live mode when given ?events=/events.
    if ((url.pathname === '/' || url.pathname === '/index.html') && !url.searchParams.has('events')) {
      res.writeHead(302, { location: '/?events=/events' }).end();
      return;
    }
    let file: string | null = null;
    try {
      file = webFile(url.pathname);
    } catch {
      file = null;
    }
    if (!file) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(file));
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => resolve({ server, url: `http://localhost:${port}` }));
  });
}
