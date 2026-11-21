// Admin: save design settings (?key=settings) or the centre list (?key=centres).
import { setMeta } from '../_lib/db.js';
import { ok, fail, onlyMethods, requireAdmin, body } from '../_lib/util.js';

const KEYS = ['settings', 'centres', 'sessions'];
export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['PUT'])) return;
  if (!requireAdmin(req, res)) return;
  const key = String(req.query?.key || '');
  if (!KEYS.includes(key)) return fail(res, 400, 'Unknown key');
  try {
    const b = await body(req);
    const value = key !== 'settings' ? (Array.isArray(b.list) ? b.list.slice(0, 500) : []) : b.value;
    if (key === 'settings' && (!value || typeof value !== 'object')) return fail(res, 400, 'Bad settings');
    if (JSON.stringify(value).length > 8 * 1024 * 1024) return fail(res, 413, 'Too large');
    await setMeta(key, value);
    ok(res);
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Could not save');
  }
}
