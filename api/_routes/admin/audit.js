// Admin: recent activity log.
import { getDb } from '../../_lib/db.js';
import { ok, fail, onlyMethods, requireAdmin } from '../../_lib/util.js';

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['GET'])) return;
  if (!requireAdmin(req, res)) return;
  try {
    const rows = await (await getDb()).collection('audit').find({}, { projection: { _id: 0 } }).sort({ at: -1 }).limit(300).toArray();
    ok(res, { rows });
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Could not load the log');
  }
}
