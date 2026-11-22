// Public: self-registration with photo.
import crypto from 'node:crypto';
import { people, getMeta, nextSeq } from './_lib/db.js';
import { ok, fail, onlyMethods, body, validatePerson, uploadPhoto, rateLimited, makeEditToken } from './_lib/util.js';

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['POST'])) return;
  try {
    if (rateLimited(req, 'reg', 8, 10 * 60 * 1000)) return fail(res, 429, 'Too many attempts. Please wait a few minutes and try again.');
    const b = await body(req);
    if (b.website) return ok(res, { ok: true, id: '' }); // honeypot: bots fill hidden field

    const settings = (await getMeta('settings', {})) || {};
    if (settings.regOpen === false) return fail(res, 403, 'Registration is closed.');

    const { r, errors } = validatePerson(b, { requirePhoto: true });
    if (Object.keys(errors).length) return fail(res, 400, 'Please fix the highlighted fields', { errors });

    const col = await people();
    const dup = await col.findOne({ aadhaar: r.aadhaar });
    if (dup) return fail(res, 409, `This Aadhaar number is already registered (ID ${dup.id || ''}). Use “Edit my registration” at the top of the form to change your details.`, { errors: { aadhaar: 'Already registered' } });

    const photo = await uploadPhoto(b.photo, 'registrations');
    const seq = await nextSeq('regId');
    const prefix = settings.idPrefix || 'JV-';
    const doc = {
      ...r,
      rid: 'r' + crypto.randomBytes(6).toString('hex'),
      id: `${prefix}R${String(seq).padStart(3, '0')}`,
      designation: 'Videographer',
      photo: photo.url,
      photoPublicId: photo.publicId,
      centre: '',
      duties: [],
      status: 'new',
      source: 'self',
      extra: {},
      issuedAt: null,
      createdAt: new Date().toISOString(),
      order: Date.now(),
    };
    await col.insertOne(doc);
    ok(res, { ok: true, id: doc.id, name: doc.name, editToken: makeEditToken(doc.rid) });
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Something went wrong on the server. Please try again.');
  }
}
