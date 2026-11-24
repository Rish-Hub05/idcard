// Admin: everything the dashboard needs for one exam.  GET ?exam=<id>
import { people, assigns, getMeta } from '../../_lib/db.js';
import { ok, fail, onlyMethods, requireAdmin } from '../../_lib/util.js';
import { migrate, listExams, resolveExam, adminView, REG_KEYS } from '../../_lib/model.js';

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['GET'])) return;
  if (!requireAdmin(req, res)) return;
  try {
    await migrate();
    const exam = await resolveExam(String(req.query?.exam || ''));
    const examId = exam?.id || '';
    const [plist, alist, global, own, centres, sessions, examsList] = await Promise.all([
      (await people()).find({}).sort({ order: 1 }).toArray(),
      examId ? (await assigns()).find({ examId }).toArray() : [],
      getMeta('settings', null),
      examId ? getMeta('settings:' + examId, null) : null,
      examId ? getMeta('centres:' + examId, null) : null,
      examId ? getMeta('sessions:' + examId, null) : null,
      listExams(),
    ]);
    const amap = new Map(alist.map((a) => [a.rid, a]));
    let settings = own || global || null;
    if (settings && global) for (const k of REG_KEYS) if (k in global) settings[k] = global[k];
    ok(res, {
      exams: examsList, examId,
      recs: plist.map((p) => adminView(p, amap.get(p.rid), examId)),
      settings, centres, sessions,
    });
  } catch (e) {
    console.error(e);
    fail(res, 500, /DATA_KEY/.test(e.message) ? e.message : 'Could not load data');
  }
}
