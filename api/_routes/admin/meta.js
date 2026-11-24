// Admin: save design settings, centres or shifts for one exam.  PUT ?key=settings|centres|sessions&exam=<id>
import { setMeta, getMeta } from '../../_lib/db.js';
import { ok, fail, onlyMethods, requireAdmin, body } from '../../_lib/util.js';
import { REG_KEYS } from '../../_lib/model.js';

const KEYS = ['settings', 'centres', 'sessions'];
export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['PUT'])) return;
  if (!requireAdmin(req, res)) return;
  const key = String(req.query?.key || '');
  const examId = String(req.query?.exam || '');
  if (!KEYS.includes(key)) return fail(res, 400, 'Unknown key');
  if (!/^[\w-]+$/.test(examId)) return fail(res, 400, 'Choose an exam first');
  try {
    const b = await body(req);
    if (key === 'settings') {
      const v = b.value;
      if (!v || typeof v !== 'object' || Array.isArray(v)) return fail(res, 400, 'Bad settings');
      if (JSON.stringify(v).length > 3.5 * 1024 * 1024) return fail(res, 413, 'Settings too large (logo/signature images too big)');
      await setMeta('settings:' + examId, v);
      const g = (await getMeta('settings', {})) || {};
      for (const k of REG_KEYS) if (k in v) g[k] = v[k];
      await setMeta('settings', g);
    } else {
      const list = Array.isArray(b.list) ? b.list.slice(0, 500) : [];
      if (JSON.stringify(list).length > 1024 * 1024) return fail(res, 413, 'Too large');
      await setMeta(key + ':' + examId, list);
    }
    ok(res);
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Could not save');
  }
}
