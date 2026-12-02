// Public: a registered person checks their status and corrects their own details.
//  POST {action:'find', mobile, dob}      -> {token, data}  (or {choices} if several people match)
//  POST {action:'load', token}             -> {token, data}
//  POST {action:'save', token, ...fields, photo?(optional data URL), consent:true}
//  POST {action:'duties', token}           -> all upcoming duties (with maps + in-charge) for active exams
import { people, assigns, exams, getMeta } from '../_lib/db.js';
import { listExams, examBundle, dutyText } from '../_lib/model.js';
import { ensureKeyMatches, ok, fail, onlyMethods, body, clean, digits, validatePerson, uploadImage, deleteImage, rateLimited, makeToken, readToken, tokenValidFor,
  setAadhaar, aadhaarHash, personPhotoUrl, audit, sameOrigin, aadhaarDocMode, checkAadhaarDocs } from '../_lib/util.js';

const STATUS_TEXT = { new: 'Waiting for review', edited: 'Waiting for review (corrected)', reviewed: 'Approved', rejected: 'Needs correction' };
async function pub(p) {
  const printed = (await (await assigns()).find({ rid: p.rid }).toArray()).some((a) => a.issuedAt);
  return {
    id: p.id, name: p.name, father: p.father, mobile: p.mobile, dob: p.dob, gender: p.gender, blood: p.blood || '', email: p.email || '',
    address: p.address, policeStation: p.policeStation, photo: personPhotoUrl(p), aadhaarLast4: p.aadhaarLast4 || '', aadhaarDocs: { front: !!p.aadhaarFrontId, back: !!p.aadhaarBackId },
    status: p.status || 'new', statusText: printed ? 'ID card printed' : (STATUS_TEXT[p.status] || 'Waiting for review'),
    rejectReason: p.status === 'rejected' ? (p.rejectReason || '') : '', locked: printed || p.source !== 'self', canEdit: p.source === 'self',
  };
}

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['POST'])) return;
  try {
    if (!sameOrigin(req)) return fail(res, 403, 'Blocked request');
    await ensureKeyMatches();
    await (await import('../_lib/model.js')).migrate();
    const b = await body(req);
    const settings = (await getMeta('settings', {})) || {};
    if (settings.selfEdit === false) return fail(res, 403, 'Online corrections are turned off. Please contact the organiser to change your details.');
    const col = await people();

    if (b.action === 'find') {
      if (await rateLimited(req, 'find', 8, 15 * 60 * 1000)) return fail(res, 429, 'Too many attempts. Try again in 15 minutes.');
      if (await rateLimited(req, 'find-all', 300, 60 * 60 * 1000, false)) return fail(res, 429, 'Too many lookups right now. Please try again in a while.');
      const mobile = digits(b.mobile).replace(/^91(?=\d{10}$)/, '');
      const dob = clean(b.dob, 10);
      if (mobile.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return fail(res, 400, 'Enter your 10-digit mobile number and date of birth.');
      const found = (await col.find({ mobile, dob }).toArray());
      if (!found.length) {
        await audit(req, 'self-find-failed', { mobile: 'XXXXXX' + mobile.slice(-4) });
        return fail(res, 404, 'No registration matches this mobile number and date of birth. Check both and try again.');
      }
      if (found.length === 1) {
        const p = found[0];
        return ok(res, { ok: true, token: makeToken('edit', p.rid, p.tokenVer || 0), data: await pub(p) });
      }
      // same mobile + date of birth used by more than one person: let them pick by name
      return ok(res, { ok: true, choices: found.map((p) => ({ name: p.name, id: p.id, token: makeToken('edit', p.rid, p.tokenVer || 0) })) });
    }

    if (await rateLimited(req, 'self', 40, 15 * 60 * 1000)) return fail(res, 429, 'Too many attempts. Try again later.');
    const t = readToken(b.token, 'edit');
    const p = t ? await col.findOne({ rid: t.rid }) : null;
    if (!tokenValidFor(t, p)) return fail(res, 401, 'This link is not valid any more. Find your registration again with your registration number.');

    if (b.action === 'load') return ok(res, { ok: true, token: b.token, data: await pub(p) });

    if (b.action === 'duties') {
      const out = [];
      if (p.status !== 'rejected') {
        for (const ex of (await listExams()).filter((e) => !e.archived)) {
          const a = await (await assigns()).findOne({ _id: ex.id + ':' + p.rid });
          if (!a || !(a.duties?.length || a.centre)) continue;
          const bundle = await examBundle(ex.id);
          const list = a.duties?.length ? a.duties : [{ sid: '', centre: a.centre }];
          out.push({ exam: ex.name, duties: dutyText(list, bundle), card: a.cardFront ? makeToken('card', p.rid, p.tokenVer || 0, ex.id) : null });
        }
      }
      return ok(res, { ok: true, name: p.name, id: p.id, status: p.status || 'new', exams: out });
    }

    if (b.action === 'save') {
      const info = await pub(p);
      if (p.source !== 'self') return fail(res, 403, 'Please contact the organiser to change your details.');
      if (info.locked) return fail(res, 423, 'Your ID card has already been printed, so details can no longer be changed here. Please contact the organiser.');
      const keepAadhaar = !digits(b.aadhaar);
      const { r, errors } = validatePerson(b, { requirePhoto: false, requireAadhaar: !keepAadhaar });
      if (Object.keys(errors).length) return fail(res, 400, 'Please fix the highlighted fields', { errors });
      const set = { ...r, updatedAt: new Date().toISOString(), selfEditedAt: new Date().toISOString(), selfEdits: (p.selfEdits || 0) + 1 };
      delete set.aadhaar;
      if (!keepAadhaar) {
        const h = aadhaarHash(r.aadhaar);
        if (h !== p.aadhaarHash) {
          const dup = await col.findOne({ aadhaarHash: h });
          if (dup && dup.rid !== p.rid) return fail(res, 409, 'This Aadhaar number is already registered by someone else.', { errors: { aadhaar: 'Already registered' } });
        }
        setAadhaar(set, r.aadhaar);
      }
      if (p.status !== 'new') set.status = 'edited';
      const docMode = aadhaarDocMode(settings);
      if (docMode !== 'off') {
        const de = checkAadhaarDocs(b, docMode, { have: { front: !!p.aadhaarFrontId, back: !!p.aadhaarBackId } });
        if (Object.keys(de).length) return fail(res, 400, 'Please fix the highlighted fields', { errors: de });
        for (const side of ['Front', 'Back']) if (b['aadhaar' + side]) {
          const up = await uploadImage(b['aadhaar' + side], 'aadhaar', { doc: true });
          await deleteImage(p['aadhaar' + side + 'Id'], 'authenticated');
          set['aadhaar' + side + 'Id'] = up.publicId;
        }
      }
      if (b.photo) {
        const up = await uploadImage(b.photo, 'registrations', { face: true });
        await deleteImage(p.photoPublicId, p.photoType);
        set.photoPublicId = up.publicId; set.photoType = up.type; set.photo = null;
      }
      await col.updateOne({ rid: p.rid }, { $set: set });
      await audit(req, 'self-edit', { rid: p.rid, id: p.id });
      return ok(res, { ok: true, id: p.id });
    }
    fail(res, 400, 'Unknown action');
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Something went wrong on the server. Please try again.');
  }
}
