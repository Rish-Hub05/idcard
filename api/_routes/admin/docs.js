// Admin only: a person's Aadhaar card photos (front / back).
//  GET    ?rid=..&side=front|back   -> the image bytes (never cached, never a public link)
//  PUT    ?rid=..&side=front|back   {image: dataURL}  -> admin uploads / replaces one side
//  DELETE ?rid=..[&side=front|back] -> delete one or both sides (e.g. after checking them)
import { people } from '../../_lib/db.js';
import { fail, ok, onlyMethods, requireAdmin, body, clean, checkPhotoDataUrl, uploadImage, deleteImage, imageBytes, audit, rateLimited } from '../../_lib/util.js';

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['GET', 'PUT', 'DELETE'])) return;
  if (!requireAdmin(req, res)) return;
  const rid = clean(req.query?.rid, 40);
  const side = clean(req.query?.side, 10);
  if (!/^[\w-]+$/.test(rid)) return fail(res, 400, 'Bad id');
  if (side && !['front', 'back'].includes(side)) return fail(res, 400, 'Bad side');
  if (req.method !== 'DELETE' && !side) return fail(res, 400, 'Bad side');
  try {
    const col = await people();
    const p = await col.findOne({ rid });
    if (!p) return fail(res, 404, 'Not found');
    const key = side === 'back' ? 'aadhaarBackId' : 'aadhaarFrontId';

    if (req.method === 'GET') {
      if (await rateLimited(req, 'docs-view', 400, 60 * 60 * 1000)) return fail(res, 429, 'Too many requests');
      const bytes = await imageBytes(p[key]);
      if (!bytes) return fail(res, 404, 'No photo');
      await audit(req, 'view-aadhaar-photo', { rid, id: p.id, side });
      res.statusCode = 200;
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'no-store, private, max-age=0');
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.end(bytes);
    }
    if (req.method === 'PUT') {
      const b = await body(req);
      const err = checkPhotoDataUrl(b.image, 3 * 1024 * 1024);
      if (err) return fail(res, 400, err);
      const up = await uploadImage(b.image, 'aadhaar', { doc: true });
      await deleteImage(p[key], 'authenticated');
      await col.updateOne({ rid }, { $set: { [key]: up.publicId } });
      await audit(req, 'upload-aadhaar-photo', { rid, id: p.id, side });
      return ok(res, { ok: true });
    }
    // DELETE
    const keys = side ? [key] : ['aadhaarFrontId', 'aadhaarBackId'];
    for (const k of keys) await deleteImage(p[k], 'authenticated');
    await col.updateOne({ rid }, { $unset: Object.fromEntries(keys.map((k) => [k, ''])) });
    await audit(req, 'delete-aadhaar-photo', { rid, id: p.id, side: side || 'both' });
    ok(res, { ok: true });
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Server error');
  }
}
