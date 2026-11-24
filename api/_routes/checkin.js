// Public (staff): QR check-in.
//  POST {action:'login', pin}       -> sets staff cookie for the exam whose PIN matches
//  POST {action:'whoami'}           -> {exam}
//  POST {action:'logout'}
//  POST {action:'lookup', t}        -> person + duties + check-ins          (staff only)
//  POST {action:'mark'|'unmark', t, sid}                                     (staff only)
//  POST {action:'search', q}        -> up to 10 matches with their tokens    (staff only)
//  POST {action:'summary'}          -> present/expected per shift            (staff only)
import { people, assigns, exams } from '../_lib/db.js';
import { ok, fail, onlyMethods, body, clean, readToken, tokenValidFor, rateLimited, makeCheckerCookie, clearCheckerCookie, checkerExam, pinMatches,
  personPhotoUrl, makeToken, audit, sameOrigin } from '../_lib/util.js';
import { examBundle, dutyText } from '../_lib/model.js';

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['POST'])) return;
  try {
    if (!sameOrigin(req)) return fail(res, 403, 'Blocked request');
    const b = await body(req);
    const eCol = await exams();

    if (b.action === 'login') {
      if (await rateLimited(req, 'pin', 6, 15 * 60 * 1000)) return fail(res, 429, 'Too many wrong PINs. Try again in 15 minutes.');
      if (await rateLimited(req, 'pin-all', 100, 60 * 60 * 1000, false)) return fail(res, 429, 'Check-in login is locked for a while. Try again later.');
      const pin = String(b.pin || '').trim();
      const ex = pin ? (await eCol.find({}).toArray()).find((e) => !e.archived && pinMatches(pin, e.pinHash)) : null;
      if (!ex) { await audit(req, 'checkin-login-failed'); await new Promise((r) => setTimeout(r, 600)); return fail(res, 401, 'Wrong PIN'); }
      res.setHeader('Set-Cookie', makeCheckerCookie(ex._id));
      await audit(req, 'checkin-login', { examId: ex._id });
      return ok(res, { ok: true, exam: ex.name });
    }
    if (b.action === 'logout') { res.setHeader('Set-Cookie', clearCheckerCookie()); return ok(res); }

    const examId = checkerExam(req);
    const ex = examId ? await eCol.findOne({ _id: examId }) : null;
    if (!ex || ex.archived || !ex.pinHash) return fail(res, 401, 'Staff login required');
    if (b.action === 'whoami') return ok(res, { ok: true, exam: ex.name });
    if (await rateLimited(req, 'chk', 600, 10 * 60 * 1000)) return fail(res, 429, 'Too many requests. Slow down a little.');

    const bundle = await examBundle(examId);
    const aCol = await assigns(), pCol = await people();

    if (b.action === 'summary') {
      const all = await aCol.find({ examId }).toArray();
      const rows = bundle.sessions.map((s) => {
        const exp = all.filter((a) => (a.duties || []).some((d) => d.sid === s.sid));
        return { sid: s.sid, date: s.date, shift: s.name, start: s.start, end: s.end, expected: exp.length, present: exp.filter((a) => (a.checkins || []).some((c) => c.sid === s.sid)).length };
      });
      return ok(res, { ok: true, exam: ex.name, rows });
    }

    if (b.action === 'search') {
      const q = clean(b.q, 40).toUpperCase();
      if (q.length < 2) return ok(res, { ok: true, list: [] });
      const list = (await pCol.find({}).toArray()).filter((p) => p.status !== 'rejected' && (String(p.id || '').toUpperCase().includes(q) || String(p.name || '').includes(q) || String(p.mobile || '').endsWith(q))).slice(0, 10);
      const out = [];
      for (const p of list) { const a = await aCol.findOne({ _id: examId + ':' + p.rid }); if (a && (a.duties?.length || a.centre)) out.push({ id: p.id, name: p.name, t: makeToken('chk', p.rid, p.tokenVer || 0, examId) }); }
      return ok(res, { ok: true, list: out });
    }

    const t = readToken(b.t, 'chk');
    const p = t ? await pCol.findOne({ rid: t.rid }) : null;
    if (!tokenValidFor(t, p) || t.examId !== examId) return fail(res, 404, t && t.examId !== examId ? 'This card belongs to a different exam.' : 'Card not recognised (old or invalid QR code).');
    const _id = examId + ':' + p.rid;
    let a = await aCol.findOne({ _id });

    if (b.action === 'mark' || b.action === 'unmark') {
      const sid = clean(b.sid, 40);
      if (!bundle.sessions.some((s) => s.sid === sid) && sid !== 'all') return fail(res, 400, 'Unknown shift');
      let list = (a?.checkins || []).filter((c) => c.sid !== sid);
      if (b.action === 'mark') list.push({ sid, at: new Date().toISOString() });
      await aCol.updateOne({ _id }, { $set: { examId, rid: p.rid, checkins: list } }, { upsert: true });
      await audit(req, b.action === 'mark' ? 'checkin' : 'checkin-undo', { examId, rid: p.rid, id: p.id, sid });
      a = await aCol.findOne({ _id });
    }
    ok(res, {
      ok: true, exam: ex.name, t: b.t,
      person: { id: p.id, name: p.name, father: p.father, mobile: p.mobile ? 'XXXXXX' + String(p.mobile).slice(-4) : '', photo: personPhotoUrl(p), status: p.status },
      duties: dutyText(a?.duties, bundle), checkins: a?.checkins || [], sessions: bundle.sessions,
    });
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Server error');
  }
}
