import crypto from 'node:crypto';
import { v2 as cloudinary } from 'cloudinary';
import { getDb } from './db.js';

/* =========================================================================
   Responses
   ========================================================================= */
export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}
export const ok = (res, body = { ok: true }) => send(res, 200, body);
export const fail = (res, status, error, extra = {}) => send(res, status, { ok: false, error, ...extra });
export function onlyMethods(req, res, methods) {
  if (methods.includes(req.method)) return true;
  res.setHeader('Allow', methods.join(', '));
  fail(res, 405, 'Method not allowed');
  return false;
}
export async function body(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }
  return {};
}
export const clientIp = (req) => (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'x';

/* =========================================================================
   Keys
   ========================================================================= */
function sessionSecret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 16) throw new Error('SESSION_SECRET must be set (16+ characters)');
  return s;
}
let _dataKey = null;
function dataKey() {
  if (_dataKey) return _dataKey;
  const raw = process.env.DATA_KEY;
  if (raw) {
    const k = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    if (k.length !== 32) throw new Error('DATA_KEY must be 32 bytes (64 hex characters)');
    _dataKey = k;
  } else {
    // Fallback so existing deployments keep working; set DATA_KEY for production.
    _dataKey = crypto.createHash('sha256').update('jv-data-key:' + sessionSecret()).digest();
  }
  return _dataKey;
}
const sign = (data) => crypto.createHmac('sha256', sessionSecret()).update(data).digest('base64url');
const safeEq = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/* =========================================================================
   Aadhaar: encrypted at rest (AES-256-GCM) + keyed hash for duplicate checks
   ========================================================================= */
export function encrypt(plain) {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', dataKey(), iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
export function decrypt(enc) {
  if (!enc || !String(enc).startsWith('v1:')) return '';
  try {
    const buf = Buffer.from(String(enc).slice(3), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', dataKey(), buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
  } catch { return ''; }
}
export const aadhaarHash = (a) => crypto.createHmac('sha256', dataKey()).update('aadhaar:' + a).digest('hex');
/** Puts Aadhaar fields on a person doc from a plain number (never stores the plain number). */
export function setAadhaar(doc, plain) {
  delete doc.aadhaar;
  if (!plain) { doc.aadhaarEnc = ''; doc.aadhaarHash = ''; doc.aadhaarLast4 = ''; return doc; }
  doc.aadhaarEnc = encrypt(plain);
  doc.aadhaarHash = aadhaarHash(plain);
  doc.aadhaarLast4 = plain.slice(-4);
  return doc;
}
/** Stops the app from mixing data encrypted with two different keys (e.g. if DATA_KEY is added or changed later). */
export async function ensureKeyMatches() {
  const db = await getDb();
  const fp = crypto.createHmac('sha256', dataKey()).update('key-fingerprint').digest('hex').slice(0, 16);
  const doc = await db.collection('meta').findOne({ _id: 'keycheck' });
  if (!doc) { await db.collection('meta').updateOne({ _id: 'keycheck' }, { $set: { value: fp } }, { upsert: true }); return; }
  if (doc.value !== fp) throw new Error('DATA_KEY does not match the key used for existing data. Restore the previous DATA_KEY in Vercel and redeploy.');
}
export const readAadhaar = (p) => (p.aadhaarEnc ? decrypt(p.aadhaarEnc) : (p.aadhaar || ''));

/* =========================================================================
   Rate limiting + lockouts (stored in MongoDB so they work across instances)
   ========================================================================= */
export async function rateLimited(req, key, max, windowMs, ipBound = true) {
  try {
    const db = await getDb();
    const bucket = Math.floor(Date.now() / windowMs);
    const id = `${key}:${ipBound ? clientIp(req) : 'all'}:${bucket}`;
    const r = await db.collection('ratelimits').findOneAndUpdate(
      { _id: id },
      { $inc: { n: 1 }, $setOnInsert: { expireAt: new Date((bucket + 1) * windowMs + 60000) } },
      { upsert: true, returnDocument: 'after' }
    );
    const n = (r && (r.n ?? r.value?.n)) || 1;
    return n > max;
  } catch (e) {
    console.error('ratelimit', e.message);
    return false;
  }
}

/* =========================================================================
   Audit log
   ========================================================================= */
export async function audit(req, action, detail = {}) {
  try {
    const db = await getDb();
    await db.collection('audit').insertOne({ at: new Date().toISOString(), action, ip: clientIp(req), ua: String(req.headers['user-agent'] || '').slice(0, 120), ...detail });
  } catch (e) { console.error('audit', e.message); }
}

/* =========================================================================
   Admin session (signed, HttpOnly, SameSite=Strict) + CSRF guard
   ========================================================================= */
const ADMIN_COOKIE = 'jv_admin';
const isProd = () => !!(process.env.VERCEL || process.env.NODE_ENV === 'production');
function cookie(name, value, maxAge, sameSite = 'Strict') {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${isProd() ? '; Secure' : ''}`;
}
function readCookie(req, name) {
  const raw = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(name + '='));
  return raw ? raw.slice(name.length + 1) : '';
}
function makeSigned(payload) {
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return p + '.' + sign('c:' + p);
}
function readSigned(tok) {
  const [p, sig] = String(tok || '').split('.');
  if (!p || !sig || !safeEq(sign('c:' + p), sig)) return null;
  try { const d = JSON.parse(Buffer.from(p, 'base64url').toString()); return d.exp > Date.now() ? d : null; } catch { return null; }
}
export const makeAdminCookie = (hours = 12) => cookie(ADMIN_COOKIE, makeSigned({ a: 1, exp: Date.now() + hours * 36e5 }), hours * 3600);
export const clearAdminCookie = () => cookie(ADMIN_COOKIE, '', 0);
export const isAdmin = (req) => !!readSigned(readCookie(req, ADMIN_COOKIE))?.a;

/** Blocks cross-site requests: state-changing calls must carry our header and come from our own origin. */
export function sameOrigin(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return true;
  if (req.headers['x-jv'] !== '1') return false;
  const origin = req.headers.origin;
  if (origin) {
    try { if (new URL(origin).host !== req.headers.host) return false; } catch { return false; }
  }
  return true;
}
export function requireAdmin(req, res) {
  if (!sameOrigin(req)) { fail(res, 403, 'Blocked request'); return false; }
  if (isAdmin(req)) return true;
  fail(res, 401, 'Not logged in');
  return false;
}
export function passwordMatches(input) {
  const real = process.env.ADMIN_PASSWORD || '';
  if (real.length < 8) throw new Error('ADMIN_PASSWORD is not set or shorter than 8 characters');
  const a = crypto.createHash('sha256').update(String(input || '')).digest();
  const b = crypto.createHash('sha256').update(real).digest();
  return crypto.timingSafeEqual(a, b);
}

/* ---------- read-only viewer session ---------- */
const VIEW_COOKIE = 'jv_view';
export const makeViewerCookie = (ver, hours = 12) => cookie(VIEW_COOKIE, makeSigned({ v: 1, ver, exp: Date.now() + hours * 36e5 }), hours * 3600);
export const clearViewerCookie = () => cookie(VIEW_COOKIE, '', 0);
export const viewerSession = (req) => readSigned(readCookie(req, VIEW_COOKIE));

/* ---------- team leader session ---------- */
const TL_COOKIE = 'jv_tl';
export const makeLeaderCookie = (lid, ver, hours = 12) => cookie(TL_COOKIE, makeSigned({ l: lid, ver, exp: Date.now() + hours * 36e5 }), hours * 3600);
export const clearLeaderCookie = () => cookie(TL_COOKIE, '', 0);
export const leaderSession = (req) => readSigned(readCookie(req, TL_COOKIE));

/* ---------- check-in staff session (per exam, PIN based) ---------- */
const CHK_COOKIE = 'jv_chk';
export const makeCheckerCookie = (examId, hours = 18) => cookie(CHK_COOKIE, makeSigned({ e: examId, exp: Date.now() + hours * 36e5 }), hours * 3600, 'Lax');
export const clearCheckerCookie = () => cookie(CHK_COOKIE, '', 0, 'Lax');
export const checkerExam = (req) => readSigned(readCookie(req, CHK_COOKIE))?.e || null;

export function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(String(pin), salt, 32).toString('hex');
}
export function pinMatches(pin, stored) {
  if (!stored || !pin) return false;
  const [salt, h] = String(stored).split(':');
  const got = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return safeEq(got, h);
}

/* =========================================================================
   Personal links (edit / digital card / check-in). Signed + revocable via tokenVer.
   ========================================================================= */
export function makeToken(kind, rid, ver = 0, examId = '') {
  const p = Buffer.from(JSON.stringify([kind, rid, ver, examId])).toString('base64url');
  return p + '.' + sign('t:' + p).slice(0, 24);
}
export function readToken(tok, kind) {
  const [p, sig] = String(tok || '').split('.');
  if (!p || !sig || !safeEq(sign('t:' + p).slice(0, 24), sig)) return null;
  try {
    const [k, rid, ver, examId] = JSON.parse(Buffer.from(p, 'base64url').toString());
    return k === kind ? { rid, ver, examId } : null;
  } catch { return null; }
}
export const tokenValidFor = (t, person) => !!t && !!person && (person.tokenVer || 0) === t.ver;

/* =========================================================================
   Validation
   ========================================================================= */
/** Makes any user input safe to store and show: removes HTML/script, control and invisible characters, and anything
 *  except letters (any language, incl. Hindi), digits and normal punctuation. Keeps ZWJ/ZWNJ needed for Hindi conjuncts. */
export function clean(v, max = 200) {
  return String(v ?? '')
    .normalize('NFKC')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u001f\u007f\u200b\u200e\u200f\u2060\ufeff]/g, ' ')
    .replace(/(javascript|vbscript|data)\s*:/gi, '')
    .replace(/[^\p{L}\p{M}\p{N}\s.,\-\/()#&'@:;+_\u200c\u200d]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
export const cleanUpper = (v, max) => clean(v, max).toUpperCase();
export const digits = (v) => String(v ?? '').replace(/\D/g, '');
const vD = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const vP = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
export function validAadhaar(a) {
  if (!/^[2-9]\d{11}$/.test(a)) return false;
  let c = 0;
  a.split('').reverse().forEach((d, i) => { c = vD[c][vP[i % 8][+d]]; });
  return c === 0;
}
export const validMobile = (m) => /^[6-9]\d{9}$/.test(m);
const GENDERS = ['Male', 'Female', 'Other'];
const BLOOD = ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
export function validatePerson(b, { requirePhoto = true, requireAadhaar = true } = {}) {
  const errors = {};
  const r = {
    name: clean(b.name, 80).toUpperCase(),
    father: clean(b.father, 80).toUpperCase(),
    mobile: digits(b.mobile).replace(/^91(?=\d{10}$)/, ''),
    aadhaar: digits(b.aadhaar),
    gender: clean(b.gender, 10),
    dob: clean(b.dob, 10),
    address: clean(b.address, 250).toUpperCase(),
    policeStation: clean(b.policeStation, 60).toUpperCase(),
    blood: clean(b.blood, 3),
    email: clean(b.email, 100).toLowerCase(),
  };
  if (r.name.length < 2) errors.name = 'Enter your full name';
  if (r.father.length < 2) errors.father = "Enter your father's name";
  if (!validMobile(r.mobile)) errors.mobile = 'Enter a valid 10-digit mobile number';
  if (requireAadhaar && !validAadhaar(r.aadhaar)) errors.aadhaar = 'Enter a valid 12-digit Aadhaar number';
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
  if (requirePhoto || b.photo) { const pe = checkPhotoDataUrl(b.photo); if (pe) errors.photo = pe; }
  if (b.consent !== true) errors.consent = 'Please tick the consent box';
  return { r, errors };
}

/* =========================================================================
   Cloudinary (private "authenticated" images, delivered by signed URL)
   ========================================================================= */
let cloudReady = false;
function cloudInit() {
  if (cloudReady) return;
  if (!process.env.CLOUDINARY_URL) {
    cloudinary.config({ cloud_name: process.env.CLOUDINARY_CLOUD_NAME, api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET });
  }
  cloudinary.config({ secure: true });
  cloudReady = true;
}
const IMG_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;
export function checkPhotoDataUrl(d, maxBytes = 4 * 1024 * 1024) {
  if (typeof d !== 'string' || !IMG_RE.test(d)) return 'Photo must be a JPG, PNG or WEBP image';
  if ((d.length * 3) / 4 > maxBytes) return 'Photo is too large';
  return null;
}
const mockStore = new Map();
export async function uploadImage(dataUrl, sub, { face = false, doc = false } = {}) {
  if (process.env.CLOUDINARY_MOCK) { const id = 'mock/' + sub + '/' + crypto.randomBytes(6).toString('hex'); mockStore.set(id, dataUrl); return { publicId: id, type: 'authenticated' }; }
  cloudInit();
  const r = await cloudinary.uploader.upload(dataUrl, {
    folder: `${process.env.CLOUDINARY_FOLDER || 'idcard'}/${sub}`,
    resource_type: 'image',
    type: 'authenticated',
    format: 'jpg',
    transformation: face ? [{ width: 720, height: 900, crop: 'fill', gravity: 'face', quality: 'auto:good' }] : doc ? [{ width: 1600, height: 1600, crop: 'limit', quality: 'auto:good' }] : [{ quality: 'auto:good' }],
  });
  return { publicId: r.public_id, type: 'authenticated' };
}
/** URL for a stored image. Private images get a signed URL; old public uploads keep their stored URL. */
export function imageUrl(publicId, type, legacyUrl) {
  if (!publicId) return legacyUrl || null;
  if (type !== 'authenticated') return legacyUrl || null;
  if (process.env.CLOUDINARY_MOCK) return mockStore.get(publicId) || null;
  cloudInit();
  return cloudinary.url(publicId, { type: 'authenticated', sign_url: true, secure: true, format: 'jpg' });
}
export async function deleteImage(publicId, type) {
  if (!publicId) return;
  if (process.env.CLOUDINARY_MOCK) { mockStore.delete(publicId); return; }
  try { cloudInit(); await cloudinary.uploader.destroy(publicId, { invalidate: true, type: type === 'authenticated' ? 'authenticated' : 'upload' }); }
  catch (e) { console.error('cloudinary destroy', e?.message); }
}
export const personPhotoUrl = (p) => imageUrl(p.photoPublicId, p.photoType, p.photo);
/** Read a private image's bytes on the server (Aadhaar photos never leave as a URL). */
export async function imageBytes(publicId) {
  if (!publicId) return null;
  if (process.env.CLOUDINARY_MOCK) { const d = mockStore.get(publicId); return d ? Buffer.from(d.split(',')[1], 'base64') : null; }
  const url = imageUrl(publicId, 'authenticated');
  const r = await fetch(url);
  if (!r.ok) return null;
  return Buffer.from(await r.arrayBuffer());
}
export const AADHAAR_DOC_MODES = ['required', 'optional', 'off'];
export const aadhaarDocMode = (s) => (AADHAAR_DOC_MODES.includes(s?.regAadhaarDocs) ? s.regAadhaarDocs : 'required');
/** Check the Aadhaar front/back photos sent with a form. Returns {errors}. */
export function checkAadhaarDocs(b, mode, { have = {} } = {}) {
  const errors = {};
  if (mode === 'off') return errors;
  for (const side of ['Front', 'Back']) {
    const v = b['aadhaar' + side];
    if (v) { const e = checkPhotoDataUrl(v, 3 * 1024 * 1024); if (e) errors['aadhaar' + side] = e.replace('Photo', 'Aadhaar photo'); }
    else if (mode === 'required' && !have[side.toLowerCase()]) errors['aadhaar' + side] = 'Please add a photo of the ' + side.toLowerCase() + ' of your Aadhaar card';
  }
  return errors;
}
