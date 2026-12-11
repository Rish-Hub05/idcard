// Admin: save design settings, centres or shifts for one exam.  PUT ?key=settings|centres|sessions&exam=<id>
import { setMeta, getMeta } from '../../_lib/db.js';
import { ok, fail, onlyMethods, requireAdmin, body, clean } from '../../_lib/util.js';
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
      // texts that appear on the public form: strip anything unsafe
      if ('regAadhaarDocs' in v && !['required', 'optional', 'off'].includes(v.regAadhaarDocs)) v.regAadhaarDocs = 'required';
      for (const k of ['org', 'subtitle', 'regOrg', 'regSubtitle', 'regTitle', 'regEvent', 'regEventDate', 'regClosedNote', 'idPrefix']) if (typeof v[k] === 'string') v[k] = clean(v[k], 150);
      if (typeof v.regNote === 'string') v.regNote = v.regNote.split('\n').map((l) => clean(l, 300)).join('\n').slice(0, 1500);
      for (const k of ['color', 'accent']) if (v[k] && !/^#[0-9a-f]{6}$/i.test(v[k])) delete v[k];
      if (v.logo && !/^data:image\/(png|jpeg|jpg|webp);base64,/.test(v.logo)) v.logo = null;
      if (v.signature && !/^data:image\/(png|jpeg|jpg|webp);base64,/.test(v.signature)) v.signature = null;
      await setMeta('settings:' + examId, v);
      const g = (await getMeta('settings', {})) || {};
      for (const k of REG_KEYS) if (k in v) g[k] = v[k];
      await setMeta('settings', g);
    } else if (key === 'centres') {
      const list = (Array.isArray(b.list) ? b.list.slice(0, 500) : []).map((c) => ({
        code: clean(c?.code, 20).toUpperCase(), name: clean(c?.name, 150).toUpperCase(), address: clean(c?.address, 250).toUpperCase(),
        incharge: clean(c?.incharge, 80).toUpperCase(), mobile: clean(c?.mobile, 20), rooms: clean(c?.rooms, 6), need: clean(c?.need, 4),
        phone: clean(c?.phone, 30), capacity: clean(c?.capacity, 6),
        leader: /^[\w-]{1,40}$/.test(String(c?.leader || '')) ? String(c.leader) : '',
      })).filter((c) => c.code && c.name);
      await setMeta('centres:' + examId, list);
    } else {
      const list = (Array.isArray(b.list) ? b.list.slice(0, 200) : []).map((x) => ({
        sid: clean(x?.sid, 40), date: /^\d{4}-\d{2}-\d{2}$/.test(String(x?.date || '')) ? x.date : '', name: clean(x?.name, 40),
        start: /^\d{2}:\d{2}$/.test(String(x?.start || '')) ? x.start : '', end: /^\d{2}:\d{2}$/.test(String(x?.end || '')) ? x.end : '',
      })).filter((x) => /^[\w-]+$/.test(x.sid));
      if (JSON.stringify(list).length > 1024 * 1024) return fail(res, 413, 'Too large');
      await setMeta(key + ':' + examId, list);
    }
    ok(res);
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Could not save');
  }
}
