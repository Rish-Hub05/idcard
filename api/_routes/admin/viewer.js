// Admin: manage the read-only viewer login.
//  GET  -> {enabled, hasPassword, showMobile, showPhoto}
//  PUT  {password?, enabled?, showMobile?, showPhoto?, logoutAll?}
import { getMeta, setMeta } from '../../_lib/db.js';
import { ok, fail, onlyMethods, requireAdmin, body, hashPin, audit } from '../../_lib/util.js';

const pub = (v) => ({ enabled: !!v.enabled && !!v.hash, hasPassword: !!v.hash, showMobile: v.showMobile !== false, showPhoto: v.showPhoto !== false });
export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['GET', 'PUT'])) return;
  if (!requireAdmin(req, res)) return;
  try {
    const v = (await getMeta('viewer', {})) || {};
    if (req.method === 'GET') return ok(res, pub(v));
    const b = await body(req);
    const changes = [];
    if (b.enabled != null) { v.enabled = !!b.enabled; changes.push(v.enabled ? 'enabled' : 'disabled'); }
    if (b.password != null) {
      const pw = String(b.password);
      if (pw.length < 8) return fail(res, 400, 'Password must be at least 8 characters');
      if (pw === process.env.ADMIN_PASSWORD) return fail(res, 400, 'Use a different password from the admin password');
      v.hash = hashPin(pw); v.ver = (v.ver || 0) + 1; v.enabled = true; changes.push('password');
    }
    if (b.showMobile != null) v.showMobile = !!b.showMobile;
    if (b.showPhoto != null) v.showPhoto = !!b.showPhoto;
    if (b.logoutAll) { v.ver = (v.ver || 0) + 1; changes.push('logout-all'); }
    await setMeta('viewer', v);
    await audit(req, 'viewer-settings', { name: changes.join(', ') || 'options' });
    ok(res, pub(v));
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Could not save');
  }
}
