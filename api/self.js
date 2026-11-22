// Public: a registered person finds and corrects their own details.
//  POST {action:'find', id, mobile, dob}  -> {token, data}
//  POST {action:'load', token}             -> {token, data}
//  POST {action:'save', token, ...fields, photo?(data URL, optional), consent:true}
import { people, getMeta } from './_lib/db.js';
import { ok, fail, onlyMethods, body, clean, digits, validatePerson, uploadPhoto, deletePhoto, rateLimited, makeEditToken, readEditToken } from './_lib/util.js';

const pub = (p) => ({
  id: p.id, name: p.name, father: p.father, mobile: p.mobile, dob: p.dob, gender: p.gender, blood: p.blood || '', email: p.email || '',
  address: p.address, policeStation: p.policeStation, photo: p.photo || null,
  aadhaarLast4: String(p.aadhaar || '').slice(-4),
  locked: !!p.issuedAt,
});

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['POST'])) return;
  try {
    const b = await body(req);
    const settings = (await getMeta('settings', {})) || {};
    if (settings.selfEdit === false) return fail(res, 403, 'Editing is turned off. Please contact the organiser to change your details.');
    const col = await people();

    if (b.action === 'find') {
      if (rateLimited(req, 'find', 10, 15 * 60 * 1000)) return fail(res, 429, 'Too many attempts. Try again in 15 minutes.');
      const id = clean(b.id, 30).toUpperCase().replace(/\s+/g, '');
      const mobile = digits(b.mobile).replace(/^91(?=\d{10}$)/, '');
      const dob = clean(b.dob, 10);
      const p = id ? await col.findOne({ id }) : null;
      if (!p || p.source !== 'self' || p.mobile !== mobile || p.dob !== dob)
        return fail(res, 404, 'No registration matches these details. Check your registration number, mobile number and date of birth.');
      return ok(res, { ok: true, token: makeEditToken(p.rid), data: pub(p) });
    }

    const rid = readEditToken(b.token);
    if (!rid) return fail(res, 401, 'This edit link is not valid. Find your registration again.');
    const p = await col.findOne({ rid });
    if (!p) return fail(res, 404, 'This registration no longer exists. Please contact the organiser.');

    if (b.action === 'load') return ok(res, { ok: true, token: b.token, data: pub(p) });

    if (b.action === 'save') {
      if (rateLimited(req, 'save', 15, 15 * 60 * 1000)) return fail(res, 429, 'Too many attempts. Try again later.');
      if (p.issuedAt) return fail(res, 423, 'Your ID card has already been printed, so details can no longer be changed here. Please contact the organiser.');
      // Aadhaar: blank keeps the current number
      const input = { ...b, aadhaar: digits(b.aadhaar) ? b.aadhaar : p.aadhaar };
      const { r, errors } = validatePerson(input, { requirePhoto: false });
      if (Object.keys(errors).length) return fail(res, 400, 'Please fix the highlighted fields', { errors });
      if (r.aadhaar !== p.aadhaar) {
        const dup = await col.findOne({ aadhaar: r.aadhaar });
        if (dup && dup.rid !== rid) return fail(res, 409, 'This Aadhaar number is already registered by someone else.', { errors: { aadhaar: 'Already registered' } });
      }
      const set = { ...r, updatedAt: new Date().toISOString(), selfEditedAt: new Date().toISOString(), selfEdits: (p.selfEdits || 0) + 1 };
      if (p.status !== 'new') set.status = 'edited';
      if (b.photo) {
        const up = await uploadPhoto(b.photo, 'registrations');
        await deletePhoto(p.photoPublicId);
        set.photo = up.url; set.photoPublicId = up.publicId;
      }
      await col.updateOne({ rid }, { $set: set });
      return ok(res, { ok: true, id: p.id });
    }
    fail(res, 400, 'Unknown action');
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Something went wrong on the server. Please try again.');
  }
}
