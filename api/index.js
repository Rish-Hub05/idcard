// Single entry point for every /api/* call (keeps the project within Vercel's Hobby-plan function limit).
// vercel.json rewrites /api/<route> → /api/index?__r=<route>.
const ROUTES = {
  'config': () => import('./_routes/config.js'),
  'register': () => import('./_routes/register.js'),
  'self': () => import('./_routes/self.js'),
  'card': () => import('./_routes/card.js'),
  'checkin': () => import('./_routes/checkin.js'),
  'view': () => import('./_routes/view.js'),
  'admin/login': () => import('./_routes/admin/login.js'),
  'admin/data': () => import('./_routes/admin/data.js'),
  'admin/record': () => import('./_routes/admin/record.js'),
  'admin/meta': () => import('./_routes/admin/meta.js'),
  'admin/exams': () => import('./_routes/admin/exams.js'),
  'admin/cardimg': () => import('./_routes/admin/cardimg.js'),
  'admin/audit': () => import('./_routes/admin/audit.js'),
  'admin/docs': () => import('./_routes/admin/docs.js'),
  'leader': () => import('./_routes/leader.js'),
  'admin/leaders': () => import('./_routes/admin/leaders.js'),
  'admin/viewer': () => import('./_routes/admin/viewer.js'),
};

function routeOf(req) {
  let r = req.query?.__r;
  if (Array.isArray(r)) r = r.join('/');
  if (!r) {
    try { r = new URL(req.url, 'http://x').pathname.replace(/^\/api\/?/, ''); } catch { r = ''; }
  }
  return String(r || '').replace(/^\/+|\/+$/g, '').replace(/\.js$/, '');
}

export default async function handler(req, res) {
  const route = routeOf(req);
  const load = Object.prototype.hasOwnProperty.call(ROUTES, route) ? ROUTES[route] : null;
  if (!load) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ ok: false, error: 'Not found' }));
  }
  if (req.query) delete req.query.__r;
  const mod = await load();
  return mod.default(req, res);
}
