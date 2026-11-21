// Public: self-registration with photo.
import crypto from 'node:crypto';
import { people, getMeta, nextSeq } from './_lib/db.js';
import { ok, fail, onlyMethods, body, clean, digits, validAadhaar, validMobile, checkPhotoDataUrl, uploadPhoto, rateLimited } from './_lib/util.js';

const GENDERS = ['Male', 'Female', 'Other'];
const BLOOD = ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['POST'])) return;
  try {
    if (rateLimited(req, 'reg', 8, 10 * 60 * 1000)) return fail(res, 429, 'Too many attempts. Please wait a few minutes and try again.');
    const b = await body(req);
    if (b.website) return ok(res, { ok: true, id: '' }); // honeypot: bots fill hidden field

    const settings = (await getMeta('settings', {})) || {};
    if (settings.regOpen === false) return fail(res, 403, 'Registration is closed.');

    const errors = {};
    const r = {
      name: clean(b.name, 80).toUpperCase(),
      father: clean(b.father, 80),
      mobile: digits(b.mobile).replace(/^91(?=\d{10}$)/, ''),
      aadhaar: digits(b.aadhaar),
      gender: clean(b.gender, 10),
      dob: clean(b.dob, 10),
      address: clean(b.address, 250),
      policeStation: clean(b.policeStation, 60).toUpperCase(),
      blood: clean(b.blood, 3),
      email: clean(b.email, 100).toLowerCase(),
    };
    if (r.name.length < 2) errors.name = 'Enter your full name';
    if (r.father.length < 2) errors.father = "Enter your father's name";
    if (!validMobile(r.mobile)) errors.mobile = 'Enter a valid 10-digit mobile number';
    if (!validAadhaar(r.aadhaar)) errors.aadhaar = 'Enter a valid 12-digit Aadhaar number';
    if (!GENDERS.includes(r.gender)) errors.gender = 'Choose gender';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.dob)) errors.dob = 'Enter date of birth';
    else {
      const age = (Date.now() - new Date(r.dob).getTime()) / (365.25 * 864e5);
      if (!(age >= 14 && age <= 90)) errors.dob = 'Check the date of birth';
      else r.age = String(Math.floor(age));
    }
    if (r.address.length < 5) errors.address = 'Enter your address';
    if (r.policeStation.length < 2) errors.policeStation = 'Enter your police station (thana)';
    if (!BLOOD.includes(r.blood)) errors.blood = 'Choose a blood group';
    if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) errors.email = 'Check the email address';
    const photoErr = checkPhotoDataUrl(b.photo);
    if (photoErr) errors.photo = photoErr;
    if (b.consent !== true) errors.consent = 'Please tick the consent box';
    if (Object.keys(errors).length) return fail(res, 400, 'Please fix the highlighted fields', { errors });

    const col = await people();
    const dup = await col.findOne({ aadhaar: r.aadhaar });
    if (dup) return fail(res, 409, `This Aadhaar number is already registered (ID ${dup.id || ''}). Contact the organiser to change details.`, { errors: { aadhaar: 'Already registered' } });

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
      status: 'new',
      source: 'self',
      extra: {},
      issuedAt: null,
      createdAt: new Date().toISOString(),
      order: Date.now(),
    };
    await col.insertOne(doc);
    ok(res, { ok: true, id: doc.id, name: doc.name });
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Something went wrong on the server. Please try again.');
  }
}
