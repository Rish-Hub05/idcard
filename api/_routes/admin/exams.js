// Admin: manage exams.
//  GET                              -> list
//  POST {name, copyFrom?, copyCentres?, copySessions?}  -> create
//  PUT  {id, name?, archived?, pin?}                   -> update (pin '' removes check-in PIN)
//  DELETE ?id=                      -> delete the exam's centres, shifts, duties, cards, check-ins
import { exams, assigns, getMeta, setMeta, meta } from '../../_lib/db.js';
import { ok, fail, onlyMethods, requireAdmin, body, clean, hashPin, deleteImage, audit } from '../../_lib/util.js';
import { listExams, newId, migrate } from '../../_lib/model.js';

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['GET', 'POST', 'PUT', 'DELETE'])) return;
  if (!requireAdmin(req, res)) return;
  try {
    await migrate();
    const col = await exams();
    if (req.method === 'GET') return ok(res, { exams: await listExams() });

    if (req.method === 'POST') {
      const b = await body(req);
      const name = clean(b.name, 80);
      if (name.length < 2) return fail(res, 400, 'Enter an exam name');
      const e = { _id: newId('e'), name, createdAt: new Date().toISOString(), archived: false, pinHash: '' };
      await col.insertOne(e);
      const from = clean(b.copyFrom, 40);
      if (from) {
        const s = await getMeta('settings:' + from, null);
        if (s) await setMeta('settings:' + e._id, { ...s, savedDesigns: s.savedDesigns || [], event: name });
        if (b.copyCentres) { const c = await getMeta('centres:' + from, null); if (c) await setMeta('centres:' + e._id, c); }
        if (b.copySessions) { const ss = await getMeta('sessions:' + from, null); if (ss) await setMeta('sessions:' + e._id, ss); }
      }
      await audit(req, 'exam-create', { examId: e._id, name });
      return ok(res, { ok: true, id: e._id, exams: await listExams() });
    }

    if (req.method === 'PUT') {
      const b = await body(req);
      const id = clean(b.id, 40);
      const e = await col.findOne({ _id: id });
      if (!e) return fail(res, 404, 'Exam not found');
      const $set = {};
      if (b.name != null) { const n = clean(b.name, 80); if (n.length < 2) return fail(res, 400, 'Enter an exam name'); $set.name = n; }
      if (b.archived != null) $set.archived = !!b.archived;
      if (b.pin != null) {
        const pin = String(b.pin).trim();
        if (pin && !/^\d{6,10}$/.test(pin)) return fail(res, 400, 'PIN must be 6 to 10 digits');
        if (pin) {
          // a PIN must be unique across active exams, because staff log in with the PIN alone
          const { pinMatches } = await import('../../_lib/util.js');
          for (const o of await col.find({}).toArray()) if (o._id !== id && !o.archived && pinMatches(pin, o.pinHash)) return fail(res, 400, 'Another exam already uses this PIN');
        }
        $set.pinHash = pin ? hashPin(pin) : '';
      }
      await col.updateOne({ _id: id }, { $set });
      await audit(req, 'exam-update', { examId: id, fields: Object.keys($set).map((k) => (k === 'pinHash' ? 'pin' : k)) });
      return ok(res, { ok: true, exams: await listExams() });
    }

    // DELETE
    const id = clean(req.query?.id, 40);
    const e = await col.findOne({ _id: id });
    if (!e) return fail(res, 404, 'Exam not found');
    const aCol = await assigns();
    for (const a of await aCol.find({ examId: id }).toArray()) { await deleteImage(a.cardFront, 'authenticated'); await deleteImage(a.cardBack, 'authenticated'); }
    await aCol.deleteMany({ examId: id });
    const m = await meta();
    for (const k of ['settings:', 'centres:', 'sessions:']) await m.deleteOne({ _id: k + id });
    await col.deleteOne({ _id: id });
    await audit(req, 'exam-delete', { examId: id, name: e.name });
    ok(res, { ok: true, exams: await listExams() });
  } catch (err) {
    console.error(err);
    fail(res, 500, 'Could not update exams');
  }
}
