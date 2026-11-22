// Admin: create/update (PUT) or delete (DELETE) one person. ?rid=...
import { people } from '../_lib/db.js';
import { ok, fail, onlyMethods, requireAdmin, body, clean, checkPhotoDataUrl, uploadPhoto, deletePhoto } from '../_lib/util.js';

const TEXT = { id: 40, name: 80, father: 80, mobile: 20, policeStation: 60, address: 250, centre: 20, designation: 60, blood: 5, dob: 20, email: 100,
  aadhaar: 20, pan: 20, voterId: 30, dl: 30, gender: 10, age: 5, status: 20, source: 10, photoFile: 120, createdAt: 40, sno: 10, selfEditedAt: 40 };

const SELF_FIELDS = ['name', 'father', 'mobile', 'aadhaar', 'gender', 'dob', 'age', 'address', 'policeStation', 'blood', 'email', 'photo', 'photoPublicId'];

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['PUT', 'DELETE'])) return;
  if (!requireAdmin(req, res)) return;
  const rid = clean(req.query?.rid, 40);
  if (!/^[\w-]+$/.test(rid)) return fail(res, 400, 'Bad id');
  try {
    const col = await people();
    const existing = await col.findOne({ rid });
    if (req.method === 'DELETE') {
      if (existing) { await col.deleteOne({ rid }); await deletePhoto(existing.photoPublicId); }
      return ok(res);
    }
    const b = await body(req);
    const doc = { rid };
    for (const [k, max] of Object.entries(TEXT)) if (b[k] != null) doc[k] = clean(b[k], max);
    doc.order = Number(b.order) || existing?.order || Date.now();
    doc.issuedAt = b.issuedAt ? clean(b.issuedAt, 40) : null;
    doc.extra = {};
    if (b.extra && typeof b.extra === 'object') for (const [k, v] of Object.entries(b.extra).slice(0, 20)) doc.extra[clean(k, 40)] = clean(v, 200);
    doc.duties = Array.isArray(b.duties) ? b.duties.slice(0, 60).map((d) => ({ sid: clean(d?.sid, 40), centre: clean(d?.centre, 20) })).filter((d) => d.sid && d.centre) : [];
    doc.photo = existing?.photo || null;
    doc.photoPublicId = existing?.photoPublicId || null;
    if (typeof b.photo === 'string' && b.photo.startsWith('data:')) {
      const err = checkPhotoDataUrl(b.photo);
      if (err) return fail(res, 400, err);
      const up = await uploadPhoto(b.photo, 'people');
      await deletePhoto(doc.photoPublicId);
      doc.photo = up.url; doc.photoPublicId = up.publicId;
    } else if (!b.photo && existing?.photo) {
      await deletePhoto(existing.photoPublicId);
      doc.photo = null; doc.photoPublicId = null;
    }
    // If the person corrected their own details after this dashboard copy was loaded, keep their corrections.
    let merged = false;
    if (existing?.selfEditedAt && existing.selfEditedAt > (doc.selfEditedAt || '')) {
      for (const k of SELF_FIELDS) doc[k] = existing[k] ?? doc[k];
      doc.selfEditedAt = existing.selfEditedAt;
      if (existing.status === 'edited') doc.status = 'edited';
      merged = true;
    }
    doc.createdAt = existing?.createdAt || doc.createdAt || new Date().toISOString();
    doc.updatedAt = new Date().toISOString();
    await col.replaceOne({ rid }, doc, { upsert: true });
    const { _id, ...out } = doc;
    ok(res, merged ? { ok: true, photo: doc.photo, record: out } : { ok: true, photo: doc.photo });
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Could not save');
  }
}
