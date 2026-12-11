// Admin: manage team leaders.
//  GET    ?exam=                       -> list with counts (+ invite token while the leader has not set a password)
//  POST   {name, mobile}               -> create
//  POST   ?action=move {rids, lid}     -> tag people to a team leader ('' = none)
//  PUT    {lid, name?, mobile?, active?, canApprove?, resetAccess?}
//  DELETE ?lid=                        -> remove (their people and centres become unassigned)
import crypto from 'node:crypto';
import { people, assigns, leaders, getMeta, setMeta } from '../../_lib/db.js';
import { ok, fail, onlyMethods, requireAdmin, body, clean, digits, validMobile, makeToken, audit } from '../../_lib/util.js';
import { newId, listExams } from '../../_lib/model.js';

const view = (l) => ({ lid: l.lid, code: l.code, name: l.name, mobile: l.mobile, active: l.active !== false, canApprove: l.canApprove !== false,
  ready: !!l.pwHash, invite: l.pwHash ? null : makeToken('tlinv', l.lid, l.ver || 0), createdAt: l.createdAt, lastLogin: l.lastLogin || null });

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['GET', 'POST', 'PUT', 'DELETE'])) return;
  if (!requireAdmin(req, res)) return;
  try {
    const col = await leaders();
    if (req.method === 'GET') {
      const examId = clean(req.query?.exam, 40);
      const list = await col.find({}).sort({ createdAt: 1 }).toArray();
      const ppl = await (await people()).find({ leader: { $in: list.map((l) => l.lid) } }).toArray();
      const amap = new Map(examId ? (await (await assigns()).find({ examId }).toArray()).map((a) => [a.rid, a]) : []);
      const centres = examId ? ((await getMeta('centres:' + examId, [])) || []) : [];
      return ok(res, { ok: true, leaders: list.map((l) => {
        const mine = ppl.filter((p) => p.leader === l.lid);
        return { ...view(l), counts: {
          people: mine.length,
          newCount: mine.filter((p) => p.status === 'new' || p.status === 'edited').length,
          team: mine.filter((p) => { const a = amap.get(p.rid); return a && (a.inTeam || (a.duties || []).length || a.centre); }).length,
          assigned: mine.filter((p) => { const a = amap.get(p.rid); return a && ((a.duties || []).length || a.centre); }).length,
          centres: centres.filter((c) => c.leader === l.lid).length,
        } };
      }) });
    }
    const b = await body(req);
    if (req.method === 'POST' && req.query?.action === 'move') {
      const lid = clean(b.lid, 40);
      if (lid && !(await col.findOne({ lid }))) return fail(res, 400, 'Unknown team leader');
      const rids = (Array.isArray(b.rids) ? b.rids : []).slice(0, 2000).map((r) => clean(r, 40)).filter((r) => /^[\w-]+$/.test(r));
      const pc = await people();
      for (const rid of rids) await pc.updateOne({ rid }, { $set: { leader: lid } });
      await audit(req, 'tl-move', { count: rids.length, lid });
      return ok(res, { ok: true, count: rids.length });
    }
    if (req.method === 'POST') {
      const name = clean(b.name, 80).toUpperCase(), mobile = digits(b.mobile).replace(/^91(?=\d{10}$)/, '');
      if (name.length < 2) return fail(res, 400, 'Enter the team leader\'s name');
      if (!validMobile(mobile)) return fail(res, 400, 'Enter a valid 10-digit mobile number');
      if (await col.findOne({ mobile })) return fail(res, 409, 'A team leader with this mobile already exists');
      if ((await col.countDocuments({})) >= 200) return fail(res, 400, 'Too many team leaders');
      const l = { lid: newId('tl'), code: crypto.randomBytes(5).toString('hex'), name, mobile, active: true, canApprove: true, ver: 0, pwHash: null, createdAt: new Date().toISOString() };
      await col.insertOne(l);
      await audit(req, 'tl-create', { lid: l.lid, name });
      return ok(res, { ok: true, leader: view(l) });
    }
    const lid = clean(req.method === 'DELETE' ? req.query?.lid : b.lid, 40);
    const l = await col.findOne({ lid });
    if (!l) return fail(res, 404, 'Not found');
    if (req.method === 'PUT') {
      const set = {};
      if (b.name != null) { set.name = clean(b.name, 80).toUpperCase(); if (set.name.length < 2) return fail(res, 400, 'Enter a name'); }
      if (b.mobile != null) {
        set.mobile = digits(b.mobile).replace(/^91(?=\d{10}$)/, '');
        if (!validMobile(set.mobile)) return fail(res, 400, 'Enter a valid 10-digit mobile number');
        const d = await col.findOne({ mobile: set.mobile }); if (d && d.lid !== lid) return fail(res, 409, 'Another team leader has this mobile');
      }
      if (typeof b.active === 'boolean') { set.active = b.active; if (!b.active) set.ver = (l.ver || 0) + 1; }
      if (typeof b.canApprove === 'boolean') set.canApprove = b.canApprove;
      if (b.resetAccess === true) { set.pwHash = null; set.ver = (set.ver ?? l.ver ?? 0) + 1; }
      await col.updateOne({ lid }, { $set: set });
      await audit(req, b.resetAccess ? 'tl-reset' : 'tl-update', { lid, name: set.name || l.name });
      return ok(res, { ok: true, leader: view(await col.findOne({ lid })) });
    }
    // DELETE
    await (await people()).updateMany({ leader: lid }, { $set: { leader: '' } });
    for (const e of await listExams()) {
      const cs = (await getMeta('centres:' + e.id, [])) || [];
      if (cs.some((c) => c.leader === lid)) await setMeta('centres:' + e.id, cs.map((c) => (c.leader === lid ? { ...c, leader: '' } : c)));
    }
    await col.deleteOne({ lid });
    await audit(req, 'tl-delete', { lid, name: l.name });
    ok(res, { ok: true });
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Server error');
  }
}
