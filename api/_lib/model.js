// Data model helpers shared by the API routes.
//   people  – one doc per registered person (shared by all exams)
//   exams   – one doc per exam
//   assign  – one doc per (exam, person): centre/duties/card/check-in for that exam
//   meta    – settings (global + per exam), centres:<exam>, sessions:<exam>, counters
import crypto from 'node:crypto';
import { people, assigns, exams, meta, getMeta, setMeta } from './db.js';
import { readAadhaar, setAadhaar, personPhotoUrl, imageUrl, makeToken, clean, ensureKeyMatches } from './util.js';

export const PERSON_TEXT = {
  id: 40, name: 80, father: 80, mobile: 20, policeStation: 60, address: 250, designation: 60, blood: 5, dob: 20, email: 100,
  pan: 20, voterId: 30, dl: 30, gender: 10, age: 5, status: 20, rejectReason: 300, source: 10, photoFile: 120, createdAt: 40, sno: 10, selfEditedAt: 40,
};
export const ASSIGN_KEYS = ['centre', 'duties', 'issuedAt', 'sentAt', 'inTeam'];
// settings keys that belong to the public registration form (stored globally, not per exam)
export const REG_KEYS = ['regOrg', 'regSubtitle', 'regAadhaarDocs', 'regOpen', 'regTitle', 'regNote', 'regShowEvent', 'regEvent', 'regEventDate', 'regClosedNote', 'selfEdit', 'idPrefix', 'org', 'subtitle', 'color', 'accent', 'logo'];
export const SELF_FIELDS = ['name', 'father', 'mobile', 'gender', 'dob', 'age', 'address', 'policeStation', 'blood', 'email', 'aadhaarEnc', 'aadhaarHash', 'aadhaarLast4', 'photo', 'photoPublicId', 'photoType'];

export const newId = (p) => p + crypto.randomBytes(6).toString('hex');

export function cleanDuties(list) {
  return Array.isArray(list) ? list.slice(0, 60).map((d) => ({ sid: clean(d?.sid, 40), centre: clean(d?.centre, 20) })).filter((d) => d.sid && d.centre) : [];
}

/** One-time upgrade of data saved by the earlier single-exam version. Safe to call often. */
export async function migrate() {
  await ensureKeyMatches();
  if (await getMeta('migrated:v2', false)) return;
  const exCol = await exams();
  let first = (await exCol.find({}).toArray())[0];
  const g = (await getMeta('settings', null)) || {};
  if (!first) {
    first = { _id: newId('e'), name: g.event || 'Exam 1', createdAt: new Date().toISOString(), archived: false, pinHash: '' };
    await exCol.insertOne(first);
    const [cen, ses] = await Promise.all([getMeta('centres', null), getMeta('sessions', null)]);
    if (cen) await setMeta('centres:' + first._id, cen);
    if (ses) await setMeta('sessions:' + first._id, ses);
    if (g && Object.keys(g).length) await setMeta('settings:' + first._id, g);
  }
  const pCol = await people(), aCol = await assigns();
  for (const p of await pCol.find({}).toArray()) {
    const $set = {};
    if (p.aadhaar && !p.aadhaarEnc) Object.assign($set, setAadhaar({}, String(p.aadhaar)));
    const a = {};
    for (const k of ASSIGN_KEYS) if (p[k] != null && p[k] !== '' && !(Array.isArray(p[k]) && !p[k].length)) a[k] = p[k];
    if (Object.keys(a).length) await aCol.updateOne({ _id: first._id + ':' + p.rid }, { $set: { examId: first._id, rid: p.rid, ...a } }, { upsert: true });
    if (Object.keys($set).length || p.aadhaar !== undefined || ASSIGN_KEYS.some((k) => k in p)) {
      const doc = { ...p, ...$set };
      delete doc.aadhaar; for (const k of ASSIGN_KEYS) delete doc[k];
      await pCol.replaceOne({ rid: p.rid }, doc);
    }
  }
  await setMeta('migrated:v2', true);
}

export async function listExams() {
  return (await (await exams()).find({}).toArray())
    .map((e) => ({ id: e._id, name: e.name, createdAt: e.createdAt, archived: !!e.archived, hasPin: !!e.pinHash }))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}
export async function resolveExam(examId) {
  const list = await listExams();
  return list.find((e) => e.id === examId) || list.find((e) => !e.archived) || list[0] || null;
}

/** Everything the dashboard shows for one person in one exam. Admin only. */
export function adminView(p, a, examId) {
  const { _id, aadhaarEnc, aadhaarHash, photoPublicId, photoType, aadhaarFrontId, aadhaarBackId, ...rest } = p;
  const ver = p.tokenVer || 0;
  return {
    ...rest,
    aadhaar: readAadhaar(p),
    photo: personPhotoUrl(p),
    aadhaarDocs: { front: !!aadhaarFrontId, back: !!aadhaarBackId },
    centre: a?.centre || '',
    duties: a?.duties || [],
    issuedAt: a?.issuedAt || null,
    sentAt: a?.sentAt || null,
    inTeam: !!a?.inTeam,
    checkins: a?.checkins || [],
    cardAt: a?.cardAt || null,
    tokens: {
      edit: makeToken('edit', p.rid, ver),
      card: examId ? makeToken('card', p.rid, ver, examId) : null,
      chk: examId ? makeToken('chk', p.rid, ver, examId) : null,
    },
  };
}

export async function examBundle(examId) {
  const [centres, sessions] = await Promise.all([getMeta('centres:' + examId, []), getMeta('sessions:' + examId, [])]);
  return { centres: centres || [], sessions: sessions || [] };
}
export function dutyText(duties, bundle) {
  return (duties || []).map((d) => {
    const se = bundle.sessions.find((s) => s.sid === d.sid);
    const c = bundle.centres.find((x) => x.code === d.centre);
    const q = [c?.name, c?.address].filter(Boolean).join(', ');
    return { sid: d.sid, date: se?.date || '', shift: se?.name || '', start: se?.start || '', end: se?.end || '', centre: d.centre, centreName: c?.name || '', centreAddress: c?.address || '',
      incharge: c?.incharge || '', inchargeMobile: c?.mobile || '', maps: q ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q) : '' };
  }).sort((x, y) => (x.date + x.start).localeCompare(y.date + y.start));
}
export const cardImageUrls = (a) => ({
  front: a?.cardFront ? imageUrl(a.cardFront, 'authenticated') : null,
  back: a?.cardBack ? imageUrl(a.cardBack, 'authenticated') : null,
});
export { people, assigns, exams, meta, getMeta, setMeta };
