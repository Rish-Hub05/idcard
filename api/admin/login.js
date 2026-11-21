import { ok, fail, onlyMethods, body, passwordMatches, makeSessionCookie, clearSessionCookie, isAdmin, rateLimited } from '../_lib/util.js';

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['GET', 'POST', 'DELETE'])) return;
  try {
    if (req.method === 'GET') return ok(res, { authed: isAdmin(req) });
    if (req.method === 'DELETE') { res.setHeader('Set-Cookie', clearSessionCookie()); return ok(res); }
    if (rateLimited(req, 'login', 10, 15 * 60 * 1000)) return fail(res, 429, 'Too many attempts. Try again in 15 minutes.');
    const b = await body(req);
    if (!passwordMatches(b.password)) return fail(res, 401, 'Wrong password');
    res.setHeader('Set-Cookie', makeSessionCookie(7));
    ok(res);
  } catch (e) {
    console.error(e);
    fail(res, 500, e.message.includes('not set') || e.message.includes('must be set') ? e.message : 'Server error');
  }
}
