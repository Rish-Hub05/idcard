// Read-only viewer (password protected): sees registered people, centres and duties. Cannot change anything.
//  POST {action:'login', password} | {action:'logout'} | {action:'data', exam?}
import { people, assigns, getMeta } from '../_lib/db.js';
import { ok, fail, onlyMethods, body, clean, rateLimited, makeViewerCookie, clearViewerCookie, viewerSession, pinMatches, personPhotoUrl, audit, sameOrigin } from '../_lib/util.js';
import { migrate, listExams, examBundle } from '../_lib/model.js';

const STATUS = { new: 'Waiting for review', edited: 'Waiting for review', reviewed: 'Approved', rejected: 'Rejected' };

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['POST'])) return;
  try {
    if (!sameOrigin(req)) return fail(res, 403, 'Blocked request');
    const b = await body(req);
    const v = (await getMeta('viewer', {})) || {};
    const active = !!v.enabled && !!v.hash;

    if (b.action === 'login') {
      if (await rateLimited(req, 'view-login', 8, 15 * 60 * 1000)) return fail(res, 429, 'Too many attempts. Try again in 15 minutes.');
      if (await rateLimited(req, 'view-login-all', 60, 60 * 60 * 1000, false)) return fail(res, 429, 'Login is locked for a while because of many failed attempts.');
      if (!active || !pinMatches(String(b.password || ''), v.hash)) { await audit(req, 'viewer-login-failed'); await new Promise((r) => setTimeout(r, 600)); return fail(res, 401, active ? 'Wrong password' : 'Viewer access is turned off'); }
      res.setHeader('Set-Cookie', makeViewerCookie(v.ver || 0));
      await audit(req, 'viewer-login');
      return ok(res);
    }
    if (b.action === 'logout') { res.setHeader('Set-Cookie', clearViewerCookie()); return ok(res); }

    const sess = viewerSession(req);
    if (!active || !sess || sess.ver !== (v.ver || 0)) return fail(res, 401, 'Please log in');
    if (await rateLimited(req, 'view', 120, 10 * 60 * 1000)) return fail(res, 429, 'Too many requests. Try again shortly.');
    if (b.action !== 'data') return fail(res, 400, 'Unknown action');

    await migrate();
    const exams = (await listExams()).filter((e) => !e.archived);
    const want = clean(b.exam, 40);
    const exam = exams.find((e) => e.id === want) || exams[0] || null;
    const bundle = exam ? await examBundle(exam.id) : { centres: [], sessions: [] };
    const amap = new Map(exam ? (await (await assigns()).find({ examId: exam.id }).toArray()).map((a) => [a.rid, a]) : []);
    const list = (await (await people()).find({}).sort({ order: 1 }).toArray()).filter((p) => p.status !== 'rejected').map((p) => {
      const a = amap.get(p.rid);
      const duties = (a?.duties?.length ? a.duties : (a?.centre && !bundle.sessions.length ? [{ sid: '', centre: a.centre }] : []));
      return {
        id: p.id, name: p.name, father: p.father || '', policeStation: p.policeStation || '',
        mobile: v.showMobile !== false ? (p.mobile || '') : '',
        photo: v.showPhoto !== false ? personPhotoUrl(p) : null,
        status: STATUS[p.status] || 'Approved',
        duties: duties.map((d) => ({ sid: d.sid, centre: d.centre })),
        present: (a?.checkins || []).map((c) => c.sid),
      };
    });
    ok(res, {
      ok: true,
      exams: exams.map((e) => ({ id: e.id, name: e.name })), examId: exam?.id || '',
      centres: bundle.centres.map((c) => ({ code: c.code, name: c.name, address: c.address || '', incharge: c.incharge || '', mobile: c.mobile || '', need: c.need || '' })),
      sessions: bundle.sessions.map((s) => ({ sid: s.sid, date: s.date, name: s.name, start: s.start, end: s.end })),
      people: list,
    });
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Server error');
  }
}
