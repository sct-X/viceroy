import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
const ROOT = new URL('../dist', import.meta.url).pathname;
const MIME = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css',
  '.png':'image/png', '.svg':'image/svg+xml', '.json':'application/json',
  '.webmanifest':'application/manifest+json', '.woff2':'font/woff2', '.ico':'image/x-icon' };
createServer(async (req, res) => {
  try {
    let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    let file = join(ROOT, p);
    let body; try { body = await readFile(file); } catch { file = join(ROOT, 'index.html'); body = await readFile(file); }
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(500); res.end(); }
}).listen(8787, '127.0.0.1', () => console.log('viceroy on http://127.0.0.1:8787'));
