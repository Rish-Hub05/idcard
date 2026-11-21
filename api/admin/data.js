// Admin: everything the dashboard needs in one call.
import { people, getMeta } from '../_lib/db.js';
import { ok, fail, onlyMethods, requireAdmin } from '../_lib/util.js';

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['GET'])) return;
  if (!requireAdmin(req, res)) return;
  try {
    const [recs, settings, centres, sessions] = await Promise.all([
      (await people()).find({}, { projection: { _id: 0 } }).sort({ order: 1 }).toArray(),
      getMeta('settings', null),
      getMeta('centres', null),
      getMeta('sessions', null),
    ]);
    ok(res, { recs, settings, centres, sessions });
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Could not load data');
  }
}
