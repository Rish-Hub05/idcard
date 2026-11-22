import crypto from 'node:crypto';
import { v2 as cloudinary } from 'cloudinary';

/* ---------- responses ---------- */
export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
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

/* ---------- admin session (signed cookie) ---------- */
const COOKIE = 'jv_admin';
const secret = () => {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 16) throw new Error('SESSION_SECRET must be set (16+ characters)');
  return s;
};
const sign = (data) => crypto.createHmac('sha256', secret()).update(data).digest('base64url');

export function makeSessionCookie(days = 7) {
  const exp = Date.now() + days * 864e5;
  const payload = Buffer.from(JSON.stringify({ exp })).toString('base64url');
  const token = payload + '.' + sign(payload);
  const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL ? '; Secure' : '';
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${days * 86400}${secure}`;
}
export const clearSessionCookie = () => `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

export function isAdmin(req) {
  const raw = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='));
  if (!raw) return false;
  const [payload, sig] = raw.slice(COOKIE.length + 1).split('.');
  if (!payload || !sig) return false;
  const expect = sign(payload);
  if (expect.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(expect), Buffer.from(sig))) return false;
  try { return JSON.parse(Buffer.from(payload, 'base64url').toString()).exp > Date.now(); } catch { return false; }
}
export function requireAdmin(req, res) {
  if (isAdmin(req)) return true;
  fail(res, 401, 'Not logged in');
  return false;
}
export function passwordMatches(input) {
  const real = process.env.ADMIN_PASSWORD || '';
  if (!real) throw new Error('ADMIN_PASSWORD is not set');
  const a = crypto.createHash('sha256').update(String(input || '')).digest();
  const b = crypto.createHash('sha256').update(real).digest();
  return crypto.timingSafeEqual(a, b);
}

/* ---------- best-effort rate limit (per warm instance) ---------- */
const hits = new Map();
export function rateLimited(req, key, max, windowMs) {
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'x';
  const k = key + ':' + ip, now = Date.now();
  const arr = (hits.get(k) || []).filter((t) => now - t < windowMs);
  arr.push(now); hits.set(k, arr);
  return arr.length > max;
}

/* ---------- validation ---------- */
export const clean = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const digits = (v) => String(v ?? '').replace(/\D/g, '');
// Verhoeff checksum — every valid Aadhaar number passes it
const vD = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const vP = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
export function validAadhaar(a) {
  if (!/^[2-9]\d{11}$/.test(a)) return false;
  let c = 0;
  a.split('').reverse().forEach((d, i) => { c = vD[c][vP[i % 8][+d]]; });
  return c === 0;
}
export const validMobile = (m) => /^[6-9]\d{9}$/.test(m);

/* ---------- Cloudinary ---------- */
let cloudReady = false;
function cloudInit() {
  if (cloudReady) return;
  if (!process.env.CLOUDINARY_URL) {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET,
    });
  }
  cloudinary.config({ secure: true });
  cloudReady = true;
}
const PHOTO_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;
export function checkPhotoDataUrl(d, maxBytes = 4 * 1024 * 1024) {
  if (typeof d !== 'string' || !PHOTO_RE.test(d)) return 'Photo must be a JPG, PNG or WEBP image';
  if ((d.length * 3) / 4 > maxBytes) return 'Photo is too large';
  return null;
}
export async function uploadPhoto(dataUrl, sub = 'people') {
  if (process.env.CLOUDINARY_MOCK) return { url: dataUrl, publicId: 'mock_' + Date.now() };
  cloudInit();
  const r = await cloudinary.uploader.upload(dataUrl, {
    folder: `${process.env.CLOUDINARY_FOLDER || 'idcard'}/${sub}`,
    resource_type: 'image',
    format: 'jpg',
    transformation: [{ width: 720, height: 900, crop: 'fill', gravity: 'face', quality: 'auto:good' }],
  });
  return { url: r.secure_url, publicId: r.public_id };
}
export async function deletePhoto(publicId) {
  if (!publicId || process.env.CLOUDINARY_MOCK) return;
  try { cloudInit(); await cloudinary.uploader.destroy(publicId, { invalidate: true }); } catch (e) { console.error('cloudinary destroy', e?.message); }
}

/* ---------- self-service edit link (signed, no expiry; edits stop once the card is printed) ---------- */
export function makeEditToken(rid) {
  const p = Buffer.from(String(rid)).toString('base64url');
  return p + '.' + sign('edit:' + p).slice(0, 22);
}
export function readEditToken(t) {
  const [p, sig] = String(t || '').split('.');
  if (!p || !sig) return null;
  const expect = sign('edit:' + p).slice(0, 22);
  if (expect.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(expect), Buffer.from(sig))) return null;
  return Buffer.from(p, 'base64url').toString();
}

/* ---------- shared validation for registration + self-edit ---------- */
const GENDERS = ['Male', 'Female', 'Other'];
const BLOOD = ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
export function validatePerson(b, { requirePhoto = true } = {}) {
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
  if (requirePhoto || b.photo) { const pe = checkPhotoDataUrl(b.photo); if (pe) errors.photo = pe; }
  if (b.consent !== true) errors.consent = 'Please tick the consent box';
  return { r, errors };
}
