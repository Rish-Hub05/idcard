// Admin: store the rendered front/back images of a person's ID card (for their digital card link).
//  POST ?rid=&exam=  {front: dataURL, back?: dataURL}     DELETE ?rid=&exam=
import { assigns, people } from '../../_lib/db.js';
import { ok, fail, onlyMethods, requireAdmin, body, clean, checkPhotoDataUrl, uploadImage, deleteImage } from '../../_lib/util.js';

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['POST', 'DELETE'])) return;
  if (!requireAdmin(req, res)) return;
  const rid = clean(req.query?.rid, 40), examId = clean(req.query?.exam, 40);
  if (!/^[\w-]+$/.test(rid) || !/^[\w-]+$/.test(examId)) return fail(res, 400, 'Bad request');
  try {
    if (!(await (await people()).findOne({ rid }))) return fail(res, 404, 'Person not found');
    const aCol = await assigns();
    const _id = examId + ':' + rid;
    const prev = await aCol.findOne({ _id });
    if (req.method === 'DELETE') {
      if (prev) { await deleteImage(prev.cardFront, 'authenticated'); await deleteImage(prev.cardBack, 'authenticated'); await aCol.updateOne({ _id }, { $set: { cardFront: null, cardBack: null, cardAt: null } }); }
      return ok(res);
    }
    const b = await body(req);
    const e1 = checkPhotoDataUrl(b.front, 2 * 1024 * 1024);
    if (e1) return fail(res, 400, 'Front image: ' + e1);
    if (b.back) { const e2 = checkPhotoDataUrl(b.back, 2 * 1024 * 1024); if (e2) return fail(res, 400, 'Back image: ' + e2); }
    const f = await uploadImage(b.front, 'cards/' + examId);
    const bk = b.back ? await uploadImage(b.back, 'cards/' + examId) : null;
    if (prev) { await deleteImage(prev.cardFront, 'authenticated'); await deleteImage(prev.cardBack, 'authenticated'); }
    const cardAt = new Date().toISOString();
    await aCol.updateOne({ _id }, { $set: { examId, rid, cardFront: f.publicId, cardBack: bk ? bk.publicId : null, cardAt } }, { upsert: true });
    ok(res, { ok: true, cardAt });
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Could not save card images');
  }
}
