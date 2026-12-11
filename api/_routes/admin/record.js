// Admin: save (PUT) / delete (DELETE) one person, or POST ?action=resetLinks.   ?rid=...&exam=...
import { people, assigns } from '../../_lib/db.js';
import { ok, fail, onlyMethods, requireAdmin, body, clean, digits, checkPhotoDataUrl, uploadImage, deleteImage, setAadhaar, aadhaarHash, validAadhaar, audit } from '../../_lib/util.js';
import { PERSON_TEXT, SELF_FIELDS, cleanDuties, adminView } from '../../_lib/model.js';

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['PUT', 'DELETE', 'POST'])) return;
  if (!requireAdmin(req, res)) return;
  const rid = clean(req.query?.rid, 40);
  const examId = clean(req.query?.exam, 40);
  if (!/^[\w-]+$/.test(rid)) return fail(res, 400, 'Bad id');
  if (examId && !/^[\w-]+$/.test(examId)) return fail(res, 400, 'Bad exam');
  try {
    const col = await people(), aCol = await assigns();
    const existing = await col.findOne({ rid });

    if (req.method === 'DELETE') {
      if (existing) {
        const all = await aCol.find({ rid }).toArray();
        for (const a of all) { await deleteImage(a.cardFront, 'authenticated'); await deleteImage(a.cardBack, 'authenticated'); }
        await aCol.deleteMany({ rid });
        await col.deleteOne({ rid });
        await deleteImage(existing.photoPublicId, existing.photoType);
        await deleteImage(existing.aadhaarFrontId, 'authenticated'); await deleteImage(existing.aadhaarBackId, 'authenticated');
        await audit(req, 'delete-person', { rid, id: existing.id });
      }
      return ok(res);
    }

    if (req.method === 'POST' && req.query?.action === 'checkin') {
      if (!existing || !examId) return fail(res, 400, 'Bad request');
      const bb = await body(req);
      const sid = clean(bb.sid, 40);
      if (!sid) return fail(res, 400, 'Choose a shift');
      const _id = examId + ':' + rid;
      const a0 = await aCol.findOne({ _id });
      const list = (a0?.checkins || []).filter((c) => c.sid !== sid);
      if (bb.present) list.push({ sid, at: new Date().toISOString(), by: 'admin' });
      await aCol.updateOne({ _id }, { $set: { examId, rid, checkins: list } }, { upsert: true });
      await audit(req, bb.present ? 'checkin' : 'checkin-undo', { examId, rid, id: existing.id, sid, by: 'admin' });
      return ok(res, { ok: true, checkins: list });
    }
    if (req.method === 'POST') {
      if (req.query?.action !== 'resetLinks' || !existing) return fail(res, 400, 'Unknown action');
      await col.updateOne({ rid }, { $set: { tokenVer: (existing.tokenVer || 0) + 1 } });
      await audit(req, 'reset-links', { rid, id: existing.id });
      const p = await col.findOne({ rid });
      const a = examId ? await aCol.findOne({ _id: examId + ':' + rid }) : null;
      return ok(res, { ok: true, record: adminView(p, a, examId) });
    }

    // ---- PUT: person part
    const b = await body(req);
    const doc = { ...(existing || {}), rid };
    delete doc._id; delete doc.aadhaar;
    const KEEP_CASE = ['email', 'status', 'source', 'createdAt', 'selfEditedAt', 'dob', 'photoFile', 'rejectReason'];
    for (const [k, max] of Object.entries(PERSON_TEXT)) if (b[k] != null) { const v = clean(b[k], max); doc[k] = k === 'email' ? v.toLowerCase() : KEEP_CASE.includes(k) ? v : v.toUpperCase(); }
    doc.order = Number(b.order) || existing?.order || Date.now();
    if ('leader' in b) doc.leader = /^[\w-]{1,40}$/.test(String(b.leader || '')) ? String(b.leader) : '';
    doc.extra = {};
    if (b.extra && typeof b.extra === 'object') for (const [k, v] of Object.entries(b.extra).slice(0, 20)) { const kk = clean(k, 40).toUpperCase(); if (kk) doc.extra[kk] = clean(v, 200).toUpperCase(); }
    const aad = digits(b.aadhaar);
    if (aad) {
      if (!validAadhaar(aad)) return fail(res, 400, 'Aadhaar number is not valid');
      const h = aadhaarHash(aad);
      if (h !== existing?.aadhaarHash) {
        const dup = await col.findOne({ aadhaarHash: h });
        if (dup && dup.rid !== rid) return fail(res, 409, `This Aadhaar is already used by ${dup.name} (${dup.id})`);
      }
      setAadhaar(doc, aad);
    } else if (b.aadhaar === '') setAadhaar(doc, '');
    if (typeof b.photo === 'string' && b.photo.startsWith('data:')) {
      const err = checkPhotoDataUrl(b.photo);
      if (err) return fail(res, 400, err);
      const up = await uploadImage(b.photo, 'people', { face: true });
      await deleteImage(existing?.photoPublicId, existing?.photoType);
      doc.photoPublicId = up.publicId; doc.photoType = up.type; doc.photo = null;
    } else if (!b.photo && (existing?.photoPublicId || existing?.photo)) {
      await deleteImage(existing.photoPublicId, existing.photoType);
      doc.photoPublicId = null; doc.photoType = null; doc.photo = null;
    }
    // keep the person's own corrections if this dashboard copy is older than them
    let merged = false;
    if (existing?.selfEditedAt && existing.selfEditedAt > (clean(b.selfEditedAt, 40) || '')) {
      for (const k of SELF_FIELDS) doc[k] = existing[k] ?? doc[k];
      doc.selfEditedAt = existing.selfEditedAt;
      if (existing.status === 'edited') doc.status = 'edited';
      merged = true;
    }
    if (!['new', 'edited', 'reviewed', 'rejected', ''].includes(doc.status || '')) doc.status = 'reviewed';
    doc.tokenVer = existing?.tokenVer || 0;
    doc.createdAt = existing?.createdAt || doc.createdAt || new Date().toISOString();
    doc.updatedAt = new Date().toISOString();
    await col.replaceOne({ rid }, doc, { upsert: true });

    // ---- PUT: exam part
    let a = null;
    if (examId) {
      const _id = examId + ':' + rid;
      const prev = await aCol.findOne({ _id });
      const set = {
        examId, rid,
        centre: clean(b.centre, 20),
        duties: cleanDuties(b.duties),
        issuedAt: b.issuedAt ? clean(b.issuedAt, 40) : null,
        sentAt: b.sentAt ? clean(b.sentAt, 40) : null,
        inTeam: b.inTeam === true,
      };
      if (prev || set.centre || set.duties.length || set.issuedAt || set.sentAt || set.inTeam) {
        await aCol.updateOne({ _id }, { $set: set }, { upsert: true });
      }
      a = await aCol.findOne({ _id });
    }
    if (!existing) await audit(req, 'add-person', { rid, id: doc.id });
    else if (existing.status !== doc.status) await audit(req, 'status-' + (doc.status || 'none'), { rid, id: doc.id, reason: doc.rejectReason || '' });
    const out = adminView(doc, a, examId);
    ok(res, merged ? { ok: true, photo: out.photo, record: out } : { ok: true, photo: out.photo });
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Could not save');
  }
}
