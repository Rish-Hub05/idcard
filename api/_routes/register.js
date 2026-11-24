// Public: self-registration with photo.
import { people, getMeta, nextSeq } from '../_lib/db.js';
import { ensureKeyMatches, ok, fail, onlyMethods, body, validatePerson, uploadImage, rateLimited, makeToken, setAadhaar, aadhaarHash, audit, sameOrigin } from '../_lib/util.js';
import { newId } from '../_lib/model.js';

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['POST'])) return;
  try {
    if (!sameOrigin(req)) return fail(res, 403, 'Blocked request');
    if (await rateLimited(req, 'reg', 8, 10 * 60 * 1000)) return fail(res, 429, 'Too many attempts. Please wait a few minutes and try again.');
    if (await rateLimited(req, 'reg-all', 600, 60 * 60 * 1000, false)) return fail(res, 429, 'The form is very busy. Please try again in a little while.');
    await ensureKeyMatches();
    await (await import('../_lib/model.js')).migrate();
    const b = await body(req);
    if (b.website) return ok(res, { ok: true, id: '' }); // honeypot

    const settings = (await getMeta('settings', {})) || {};
    if (settings.regOpen === false) return fail(res, 403, 'Registration is closed.');

    const { r, errors } = validatePerson(b, { requirePhoto: true });
    if (Object.keys(errors).length) return fail(res, 400, 'Please fix the highlighted fields', { errors });

    const col = await people();
    const dup = await col.findOne({ aadhaarHash: aadhaarHash(r.aadhaar) });
    if (dup) return fail(res, 409, `This Aadhaar number is already registered (ID ${dup.id || ''}). Use “Correct your details” at the top of the form to change your details.`, { errors: { aadhaar: 'Already registered' } });

    const photo = await uploadImage(b.photo, 'registrations', { face: true });
    const seq = await nextSeq('regId');
    const prefix = String(settings.idPrefix || 'JV-').replace(/[^\w\-\/]/g, '').slice(0, 10);
    const doc = setAadhaar({
      ...r,
      rid: newId('r'),
      id: `${prefix}R${String(seq).padStart(3, '0')}`,
      designation: 'Videographer',
      photoPublicId: photo.publicId,
      photoType: photo.type,
      status: 'new',
      source: 'self',
      tokenVer: 0,
      extra: {},
      createdAt: new Date().toISOString(),
      order: Date.now(),
    }, r.aadhaar);
    await col.insertOne(doc);
    await audit(req, 'register', { rid: doc.rid, id: doc.id });
    ok(res, { ok: true, id: doc.id, name: doc.name, editToken: makeToken('edit', doc.rid, 0) });
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Something went wrong on the server. Please try again.');
  }
}
