// Local test server that mimics Vercel: serves /public and runs /api/*.js functions.
// Usage: node dev-server.js   (reads .env if present)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
if (fs.existsSync(path.join(root, '.env'))) {
  for (const line of fs.readFileSync(path.join(root, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const PORT = +process.env.PORT || 3000;
// apply the same security headers as vercel.json (minus the https upgrade, which breaks plain-http localhost)
const SEC_HEADERS = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8')).headers[0].headers
  .map((h) => (h.key === 'Content-Security-Policy' ? { ...h, value: h.value.replace('; upgrade-insecure-requests', '') } : h))
  .filter((h) => h.key !== 'Strict-Transport-Security');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) {
      const file = path.join(root, url.pathname.replace(/\/$/, '') + '.js');
      if (!file.startsWith(path.join(root, 'api')) || path.basename(file).startsWith('_') || !fs.existsSync(file)) { res.statusCode = 404; return res.end('Not found'); }
      const chunks = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > 4.5 * 1024 * 1024) { res.statusCode = 413; return res.end('Body too large (Vercel limit 4.5 MB)'); } chunks.push(c); }
      const raw = Buffer.concat(chunks).toString();
      req.body = (req.headers['content-type'] || '').includes('application/json') && raw ? JSON.parse(raw) : raw;
      req.query = Object.fromEntries(url.searchParams);
      const mod = await import(pathToFileURL(file).href);
      return await mod.default(req, res);
    }
    let p = path.join(root, 'public', decodeURIComponent(url.pathname));
    if (!p.startsWith(path.join(root, 'public'))) { res.statusCode = 403; return res.end(); }
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
    else if (!fs.existsSync(p) && fs.existsSync(p + '.html')) p += '.html';
    if (!fs.existsSync(p)) { res.statusCode = 404; return res.end('Not found'); }
    for (const h of SEC_HEADERS) res.setHeader(h.key, h.value);
    res.setHeader('Content-Type', TYPES[path.extname(p)] || 'application/octet-stream');
    fs.createReadStream(p).pipe(res);
  } catch (e) {
    console.error(e); res.statusCode = 500; res.end('Server error');
  }
}).listen(PORT, () => console.log(`Running at http://localhost:${PORT}  (form: /   admin: /admin)`));
