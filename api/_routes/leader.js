// Team leader app. All checks are done here on the server: a team leader only ever sees and changes
// the people tagged to them and the centres the admin gave them.
//  POST {action:'setup', token, password}     first time: set own password from the admin's invite link
//  POST {action:'login', mobile, password} | {action:'logout'}
//  POST {action:'data', exam?}                their people, centres, shifts
//  POST {action:'save', exam, items:[{rid, inTeam?, duties?, centre?, status?, rejectReason?, sentAt?}]}
//  POST {action:'checkin', exam, rid, sid, present}
import { people, assigns, leaders, getMeta } from '../_lib/db.js';
import { ok, fail, onlyMethods, body, clean, digits, rateLimited, readToken, hashPin, pinMatches, makeLeaderCookie, clearLeaderCookie, leaderSession,
  personPhotoUrl, makeToken, audit, sameOrigin } from '../_lib/util.js';
import { migrate, listExams, examBundle, cleanDuties } from '../_lib/model.js';

const ownDuties = (a, sessions) => (a?.duties?.length ? a.duties : (a?.centre && !sessions.length ? [{ sid: '', centre: a.centre }] : []));

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['POST'])) return;
  try {
    if (!sameOrigin(req)) return fail(res, 403, 'Blocked request');
    const b = await body(req);
    const col = await leaders();

    if (b.action === 'setup') {
      if (await rateLimited(req, 'tl-setup', 10, 15 * 60 * 1000)) return fail(res, 429, 'Too many attempts. Try again later.');
      const t = readToken(clean(b.token, 300), 'tlinv');
      const l = t ? await col.findOne({ lid: t.rid }) : null;
      if (!l || l.active === false || l.pwHash || (l.ver || 0) !== t.ver) return fail(res, 400, 'This invite link is not valid any more. Ask the admin for a new one.');
      const pw = String(b.password || '');
      if (pw.length < 8 || pw.length > 100) return fail(res, 400, 'Password must be at least 8 characters');
      const ver = (l.ver || 0) + 1;
      await col.updateOne({ lid: l.lid }, { $set: { pwHash: hashPin(pw), ver, lastLogin: new Date().toISOString() } });
      res.setHeader('Set-Cookie', makeLeaderCookie(l.lid, ver));
      await audit(req, 'tl-setup', { lid: l.lid, name: l.name });
      return ok(res, { ok: true, mobile: l.mobile });
    }
    if (b.action === 'login') {
      if (await rateLimited(req, 'tl-login', 8, 15 * 60 * 1000)) return fail(res, 429, 'Too many attempts. Try again in 15 minutes.');
      if (await rateLimited(req, 'tl-login-all', 100, 60 * 60 * 1000, false)) return fail(res, 429, 'Login is locked for a while because of many failed attempts.');
      const mobile = digits(b.mobile).replace(/^91(?=\d{10}$)/, '');
      const l = mobile ? await col.findOne({ mobile }) : null;
      if (!l || l.active === false || !l.pwHash || !pinMatches(String(b.password || ''), l.pwHash)) {
        await audit(req, 'tl-login-failed', { mobile: mobile.slice(-4) });
        await new Promise((r) => setTimeout(r, 600));
        return fail(res, 401, l && l.active === false ? 'Your access is turned off. Contact the admin.' : 'Wrong mobile number or password');
      }
      await col.updateOne({ lid: l.lid }, { $set: { lastLogin: new Date().toISOString() } });
      res.setHeader('Set-Cookie', makeLeaderCookie(l.lid, l.ver || 0));
      await audit(req, 'tl-login', { lid: l.lid, name: l.name });
      return ok(res);
    }
    if (b.action === 'logout') { res.setHeader('Set-Cookie', clearLeaderCookie()); return ok(res); }

    // ---- everything below needs a valid team leader session
    const sess = leaderSession(req);
    const me = sess ? await col.findOne({ lid: sess.l }) : null;
    if (!me || me.active === false || !me.pwHash || (me.ver || 0) !== sess.ver) { res.setHeader('Set-Cookie', clearLeaderCookie()); return fail(res, 401, 'Please log in'); }
    if (await rateLimited(req, 'tl', 300, 10 * 60 * 1000)) return fail(res, 429, 'Too many requests. Try again shortly.');
    await migrate();

    const examsAll = (await listExams()).filter((e) => !e.archived);
    const exam = examsAll.find((e) => e.id === clean(b.exam, 40)) || examsAll[0] || null;
    const bundle = exam ? await examBundle(exam.id) : { centres: [], sessions: [] };
    const myCodes = new Set(bundle.centres.filter((c) => c.leader === me.lid).map((c) => c.code));
    const sids = new Set(bundle.sessions.map((s) => s.sid));
    const pc = await people(), ac = await assigns();
    const by = { by: 'TL ' + me.name, lid: me.lid };

    if (b.action === 'data') {
      const mine = await pc.find({ leader: me.lid }).sort({ order: 1 }).toArray();
      const all = exam ? await ac.find({ examId: exam.id }).toArray() : [];
      const amap = new Map(all.map((a) => [a.rid, a]));
      // other people the admin placed at my centres (needed for head counts and attendance)
      const mineIds = new Set(mine.map((p) => p.rid));
      const otherIds = all.filter((a) => !mineIds.has(a.rid) && ownDuties(a, bundle.sessions).some((d) => myCodes.has(d.centre))).map((a) => a.rid);
      const others = otherIds.length ? await pc.find({ rid: { $in: otherIds } }).toArray() : [];
      const settings = exam ? ((await getMeta('settings:' + exam.id, {})) || {}) : {};
      const g = (await getMeta('settings', {})) || {};
      const out = (p, own) => {
        const a = amap.get(p.rid);
        const ds = ownDuties(a, bundle.sessions);
        return {
          rid: p.rid, id: p.id, name: p.name, father: p.father || '', mobile: p.mobile || '', gender: p.gender || '', policeStation: p.policeStation || '',
          photo: personPhotoUrl(p), own,
          ...(own ? { status: p.status || 'reviewed', rejectReason: p.rejectReason || '', aadhaarLast4: p.aadhaarLast4 || '', createdAt: p.createdAt || '' } : {}),
          inTeam: !!(a?.inTeam || ds.length), duties: own ? ds : ds.filter((d) => myCodes.has(d.centre)),
          checkins: (a?.checkins || []).map((c) => c.sid), sentAt: a?.sentAt || null, issuedAt: a?.issuedAt || null,
          links: own ? { duties: makeToken('edit', p.rid, p.tokenVer || 0), card: a?.cardAt ? makeToken('card', p.rid, p.tokenVer || 0, exam?.id || '') : null } : null,
        };
      };
      return ok(res, {
        ok: true,
        me: { name: me.name, mobile: me.mobile, code: me.code, canApprove: me.canApprove !== false },
        org: settings.org || g.org || '', msgDuty: settings.msgDuty || '',
        exams: examsAll.map((e) => ({ id: e.id, name: e.name })), examId: exam?.id || '', examName: exam?.name || '',
        centres: bundle.centres.filter((c) => myCodes.has(c.code)).map((c) => ({ code: c.code, name: c.name, address: c.address || '', incharge: c.incharge || '', mobile: c.mobile || '', phone: c.phone || '', need: c.need || '' })),
        sessions: bundle.sessions.map((s) => ({ sid: s.sid, date: s.date, name: s.name, start: s.start, end: s.end })),
        defaultNeed: settings.defaultNeed || 2,
        people: [...mine.map((p) => out(p, true)), ...others.map((p) => out(p, false))],
      });
    }

    if (!exam) return fail(res, 400, 'No exam yet');

    if (b.action === 'save') {
      const items = (Array.isArray(b.items) ? b.items : []).slice(0, 500);
      const results = [];
      for (const it of items) {
        const rid = clean(it?.rid, 40);
        const p = /^[\w-]+$/.test(rid) ? await pc.findOne({ rid }) : null;
        if (!p || p.leader !== me.lid) { results.push({ rid, error: 'Not your person' }); continue; }
        const _id = exam.id + ':' + rid;
        const a = await ac.findOne({ _id });
        const set = { examId: exam.id, rid };
        let status = p.status;
        // approve / reject
        if (it.status != null && it.status !== p.status) {
          if (me.canApprove === false) { results.push({ rid, error: 'You are not allowed to approve or reject' }); continue; }
          if (!['reviewed', 'rejected'].includes(it.status)) { results.push({ rid, error: 'Bad status' }); continue; }
          status = it.status;
          const reason = status === 'rejected' ? clean(it.rejectReason, 300) : '';
          if (status === 'rejected' && !reason) { results.push({ rid, error: 'Give a reason' }); continue; }
          await pc.updateOne({ rid }, { $set: { status, rejectReason: reason, reviewedBy: me.name, updatedAt: new Date().toISOString() } });
          await audit(req, 'status-' + status, { rid, id: p.id, reason, ...by });
        }
        // duties: only at my centres; duties the admin set elsewhere are kept
        const cur = ownDuties(a, bundle.sessions);
        let duties = cur;
        if (it.duties != null || it.centre != null) {
          const keep = cur.filter((d) => !myCodes.has(d.centre));
          let want;
          if (bundle.sessions.length) want = cleanDuties(it.duties || []).filter((d) => d.centre);
          else { const c0 = it.centre != null ? it.centre : (Array.isArray(it.duties) && it.duties[0] ? it.duties[0].centre : ''); want = c0 ? [{ sid: '', centre: clean(c0, 20) }] : []; }
          const bad = want.find((d) => !myCodes.has(d.centre) || (bundle.sessions.length ? !sids.has(d.sid) : d.sid !== ''));
          if (bad) { results.push({ rid, error: 'Centre ' + bad.centre + ' is not yours' }); continue; }
          const clash = want.find((d) => keep.some((k) => k.sid === d.sid) || want.filter((x) => x.sid === d.sid).length > 1);
          if (clash) { results.push({ rid, error: 'Already has a duty in that shift' }); continue; }
          if (want.length && status === 'rejected') { results.push({ rid, error: 'Rejected people cannot get duties' }); continue; }
          duties = [...keep, ...want];
          set.duties = bundle.sessions.length ? duties : [];
          set.centre = duties[0]?.centre || '';
        }
        let inTeam = !!(a?.inTeam || cur.length);
        if (typeof it.inTeam === 'boolean') inTeam = it.inTeam;
        if (duties.length) inTeam = true;
        set.inTeam = inTeam;
        if (it.sentAt === true) set.sentAt = new Date().toISOString();
        await ac.updateOne({ _id }, { $set: set }, { upsert: true });
        results.push({ rid, ok: true });
      }
      const n = results.filter((r) => r.ok).length;
      if (n) await audit(req, 'tl-save', { examId: exam.id, count: n, ...by });
      return ok(res, { ok: true, results });
    }

    if (b.action === 'checkin') {
      const rid = clean(b.rid, 40), sid = clean(b.sid, 40);
      const p = /^[\w-]+$/.test(rid) ? await pc.findOne({ rid }) : null;
      const _id = exam.id + ':' + rid;
      const a = await ac.findOne({ _id });
      if (!p || !ownDuties(a, bundle.sessions).some((d) => d.sid === sid && myCodes.has(d.centre))) return fail(res, 403, 'This person has no duty at your centres in this shift');
      const list = (a?.checkins || []).filter((c) => c.sid !== sid);
      if (b.present) list.push({ sid, at: new Date().toISOString(), by: 'TL ' + me.name });
      await ac.updateOne({ _id }, { $set: { checkins: list } });
      await audit(req, b.present ? 'checkin' : 'checkin-undo', { examId: exam.id, rid, id: p.id, sid, ...by });
      return ok(res, { ok: true, checkins: list.map((c) => c.sid) });
    }
    fail(res, 400, 'Unknown action');
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Server error');
  }
}
