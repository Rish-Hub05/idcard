import { ok, fail, onlyMethods, body, passwordMatches, makeAdminCookie, clearAdminCookie, isAdmin, rateLimited, audit, sameOrigin } from '../../_lib/util.js';

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['GET', 'POST', 'DELETE'])) return;
  try {
    if (req.method === 'GET') return ok(res, { authed: isAdmin(req) });
    if (!sameOrigin(req)) return fail(res, 403, 'Blocked request');
    if (req.method === 'DELETE') { res.setHeader('Set-Cookie', clearAdminCookie()); await audit(req, 'logout'); return ok(res); }
    if (await rateLimited(req, 'login', 8, 15 * 60 * 1000)) return fail(res, 429, 'Too many attempts. Try again in 15 minutes.');
    if (await rateLimited(req, 'login-all', 60, 60 * 60 * 1000, false)) return fail(res, 429, 'Login is temporarily locked because of many failed attempts. Try again in an hour.');
    const b = await body(req);
    if (!passwordMatches(b.password)) { await audit(req, 'login-failed'); await new Promise((r) => setTimeout(r, 600)); return fail(res, 401, 'Wrong password'); }
    res.setHeader('Set-Cookie', makeAdminCookie(12));
    await audit(req, 'login');
    ok(res);
  } catch (e) {
    console.error(e);
    fail(res, 500, /not set|must be set|shorter/.test(e.message) ? e.message : 'Server error');
  }
}
