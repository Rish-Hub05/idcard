// In-process API tests (no network): node test/api.test.js
process.env.DB_MOCK = '1'; process.env.CLOUDINARY_MOCK = '1';
process.env.ADMIN_PASSWORD = 'test-password-123'; process.env.SESSION_SECRET = 'x'.repeat(40);
process.env.DATA_KEY = 'a'.repeat(64);
import assert from 'node:assert/strict';
const router = (await import(new URL('../api/index.js', import.meta.url))).default;
const { mockDb } = await import('../api/_lib/mockdb.js');
let cookie = '', chk = '', tlc = '';
async function call(path, { method = 'GET', body, query = {}, headers = {}, ip = '1.1.1.1' } = {}) {
  const h = router;
  const req = { method, body, query: { ...query, __r: path.replace(/\.js$/, '') }, headers: { host: 'x.test', 'x-jv': '1', cookie: [cookie, chk, tlc].filter(Boolean).join('; '), 'x-forwarded-for': ip, ...headers }, socket: {} };
  let status = 200, out = '', hdr = {};
  const res = { set statusCode(v) { status = v; }, get statusCode() { return status; }, setHeader(k, v) { hdr[k.toLowerCase()] = v; }, end(b) { out = b; } };
  await h(req, res);
  const sc = hdr['set-cookie'];
  if (sc) { const v = sc.split(';')[0]; if (v.startsWith('jv_admin=')) cookie = v.endsWith('=') ? '' : v; if (v.startsWith('jv_chk=')) chk = v.endsWith('=') ? '' : v; if (v.startsWith('jv_tl=')) tlc = v.endsWith('=') ? '' : v; }
  if (/^image\//.test(hdr['content-type'] || '')) return { status, raw: out, hdr };
  return { status, data: out ? JSON.parse(out) : null, hdr };
}
const vD=[[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const vP=[[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];const vInv=[0,4,3,2,1,5,6,7,8,9];
const aad=(b)=>{let c=0;b.split('').reverse().forEach((d,i)=>{c=vD[c][vP[(i+1)%8][+d]]});return b+vInv[c]};
const PHOTO = 'data:image/jpeg;base64,' + Buffer.from('fakejpeg').toString('base64');
const person = (o = {}) => ({ name: 'Test One', father: 'Dad', mobile: '9876543210', dob: '1995-01-01', aadhaar: aad('29876543210'), gender: 'Male', address: '12 Some Road', policeStation: 'Kotegate', consent: true, photo: PHOTO, aadhaarFront: PHOTO, aadhaarBack: PHOTO, ...o });
let pass = 0; const t = async (name, fn) => { await fn(); pass++; console.log('✓', name); };

// ---- legacy data (old single-exam version) to test migration
await mockDb.collection('people').insertOne({ rid: 'old1', id: 'JV-001', name: 'OLD PERSON', aadhaar: aad('31234567890'), centre: '08001', duties: [{ sid: 's1', centre: '08001' }], issuedAt: '2026-01-01', order: 1 });
await mockDb.collection('meta').insertOne({ _id: 'centres', value: [{ code: '08001', name: 'SCHOOL A' }] });
await mockDb.collection('meta').insertOne({ _id: 'sessions', value: [{ sid: 's1', date: '2026-11-17', name: 'Shift 1', start: '09:00', end: '12:00' }] });

await t('CSRF: POST without X-JV header is refused', async () => { const r = await call('register.js', { method: 'POST', body: person(), headers: { 'x-jv': '' } }); assert.equal(r.status, 403); });
await t('CSRF: cross-origin POST is refused', async () => { const r = await call('register.js', { method: 'POST', body: person(), headers: { origin: 'https://evil.example' } }); assert.equal(r.status, 403); });
await t('register validates fields', async () => { const r = await call('register.js', { method: 'POST', body: { name: 'x' } }); assert.equal(r.status, 400); assert.ok(r.data.errors.aadhaar); });
let reg;
await t('register works and returns edit token', async () => { reg = await call('register.js', { method: 'POST', body: person() }); assert.equal(reg.status, 200); assert.ok(reg.data.editToken); });
await t('Aadhaar is encrypted at rest (no plain number stored)', async () => {
  const p = (await mockDb.collection('people').find({}).toArray()).find((x) => x.id === reg.data.id);
  assert.equal(p.aadhaar, undefined); assert.ok(p.aadhaarEnc.startsWith('v1:')); assert.ok(!JSON.stringify(p).includes(aad('29876543210'))); assert.equal(p.aadhaarLast4, aad('29876543210').slice(-4));
});
await t('duplicate Aadhaar blocked', async () => { const r = await call('register.js', { method: 'POST', body: person({ name: 'Other' }), ip: '2.2.2.2' }); assert.equal(r.status, 409); });
await t('HTML/script in input is stripped', async () => { const r = await call('register.js', { method: 'POST', body: person({ name: '<script>x</script>Ram', aadhaar: aad('41234567890') }), ip: '3.3.3.3' }); assert.equal(r.status, 200);
  const p = (await mockDb.collection('people').find({}).toArray()).find((x) => x.id === r.data.id); assert.ok(!p.name.includes('<')); });
await t('registration rate limit (8 per 10 min per IP)', async () => { let last; for (let i = 0; i < 9; i++) last = await call('register.js', { method: 'POST', body: { name: '' }, ip: '9.9.9.9' }); assert.equal(last.status, 429); });
await t('admin APIs need login', async () => { const r = await call('admin/data.js'); assert.equal(r.status, 401); });
await t('wrong admin password refused + logged', async () => { const r = await call('admin/login.js', { method: 'POST', body: { password: 'nope' } }); assert.equal(r.status, 401); });
await t('admin login sets strict HttpOnly cookie', async () => { const r = await call('admin/login.js', { method: 'POST', body: { password: 'test-password-123' } }); assert.equal(r.status, 200); assert.match(r.hdr['set-cookie'], /HttpOnly; SameSite=Strict/); });
let data;
await t('migration creates an exam from old data and moves duties', async () => {
  data = await call('admin/data.js'); assert.equal(data.status, 200); assert.equal(data.data.exams.length, 1);
  const old = data.data.recs.find((r) => r.rid === 'old1'); assert.equal(old.centre, '08001'); assert.equal(old.duties.length, 1); assert.equal(old.issuedAt, '2026-01-01'); assert.equal(old.aadhaar, aad('31234567890'));
  const raw = (await mockDb.collection('people').find({}).toArray()).find((x) => x.rid === 'old1'); assert.equal(raw.aadhaar, undefined); assert.equal(raw.centre, undefined);
  assert.equal(data.data.centres.length, 1); assert.equal(data.data.sessions.length, 1);
});
const examId = () => data.data.examId;
await t('admin record save splits person / exam data', async () => {
  const r0 = data.data.recs.find((r) => r.id === reg.data.id);
  const r = await call('admin/record.js', { method: 'PUT', query: { rid: r0.rid, exam: examId() }, body: { ...r0, duties: [{ sid: 's1', centre: '08001' }], centre: '08001', status: 'reviewed' } });
  assert.equal(r.status, 200);
  const a = await mockDb.collection('assign').findOne({ _id: examId() + ':' + r0.rid }); assert.equal(a.duties.length, 1);
});
await t('team membership (inTeam) is saved per exam only', async () => {
  const r0 = data.data.recs.find((r) => r.rid === 'old1') ;
  const other = (await call('admin/data.js', { query: { exam: examId() } })).data.recs.find((r) => r.rid !== r0.rid && !r.centre && !(r.duties||[]).length);
  assert.ok(other, 'need an unassigned person'); {
    let r = await call('admin/record.js', { method: 'PUT', query: { rid: other.rid, exam: examId() }, body: { ...other, inTeam: true } }); assert.equal(r.status, 200);
    let a = await mockDb.collection('assign').findOne({ _id: examId() + ':' + other.rid }); assert.equal(a.inTeam, true);
    const d = await call('admin/data.js', { query: { exam: examId() } }); assert.equal(d.data.recs.find((x) => x.rid === other.rid).inTeam, true);
    r = await call('admin/record.js', { method: 'PUT', query: { rid: other.rid, exam: examId() }, body: { ...other, inTeam: 'yes' } });
    a = await mockDb.collection('assign').findOne({ _id: examId() + ':' + other.rid }); assert.equal(a.inTeam, false);
  }
});
await t('Aadhaar photos: required by default, admin-only, never sent as a link', async () => {
  const r = await call('register.js', { method: 'POST', body: person({ aadhaar: aad('51234567890'), aadhaarBack: undefined }), ip: '4.4.4.4' });
  assert.equal(r.status, 400); assert.ok(r.data.errors.aadhaarBack);
  const bad = await call('register.js', { method: 'POST', body: person({ aadhaar: aad('51234567890'), aadhaarFront: 'data:text/html;base64,PHNjcmlwdD4=' }), ip: '4.4.4.5' });
  assert.equal(bad.status, 400); assert.ok(bad.data.errors.aadhaarFront);
  const p = (await mockDb.collection('people').find({}).toArray()).find((x) => x.id === reg.data.id);
  assert.ok(p.aadhaarFrontId && p.aadhaarBackId);
  const d = await call('admin/data.js', { query: { exam: examId() } }); const v = d.data.recs.find((x) => x.rid === p.rid);
  assert.deepEqual(v.aadhaarDocs, { front: true, back: true }); assert.ok(!JSON.stringify(d.data).includes(p.aadhaarFrontId));
  const img = await call('admin/docs.js', { query: { rid: p.rid, side: 'front' } });
  assert.equal(img.status, 200); assert.equal(img.hdr['content-type'], 'image/jpeg'); assert.match(img.hdr['cache-control'], /no-store/); assert.equal(Buffer.from(img.raw).toString(), 'fakejpeg');
  const saved = cookie; cookie = '';
  assert.equal((await call('admin/docs.js', { query: { rid: p.rid, side: 'front' } })).status, 401);
  cookie = saved;
  const del = await call('admin/docs.js', { method: 'DELETE', query: { rid: p.rid, side: 'back' } }); assert.equal(del.status, 200);
  const p2 = await mockDb.collection('people').findOne({ rid: p.rid }); assert.ok(p2.aadhaarFrontId); assert.ok(!p2.aadhaarBackId);
  const up = await call('admin/docs.js', { method: 'PUT', query: { rid: p.rid, side: 'back' }, body: { image: PHOTO } }); assert.equal(up.status, 200);
  await call('admin/meta.js', { method: 'PUT', query: { key: 'settings', exam: examId() }, body: { value: { regAadhaarDocs: 'off' } } });
  const c = await call('config.js'); assert.equal(c.data.aadhaarDocs, 'off');
  const r2 = await call('register.js', { method: 'POST', body: person({ aadhaar: aad('71234567891'), aadhaarFront: undefined, aadhaarBack: undefined, mobile: '9111111111' }), ip: '4.4.4.6' });
  assert.equal(r2.status, 200);
  await call('admin/meta.js', { method: 'PUT', query: { key: 'settings', exam: examId() }, body: { value: { regAadhaarDocs: 'required' } } });
});
await t('new exam is separate; design copied', async () => {
  await call('admin/meta.js', { method: 'PUT', query: { key: 'settings', exam: examId() }, body: { value: { org: 'JV', cardW: 60, regOpen: true } } });
  const r = await call('admin/exams.js', { method: 'POST', body: { name: 'Patwari 2027', copyFrom: examId() } }); assert.equal(r.status, 200);
  const d2 = await call('admin/data.js', { query: { exam: r.data.id } }); assert.equal(d2.data.examId, r.data.id); assert.equal(d2.data.settings.cardW, 60);
  assert.ok(d2.data.recs.every((x) => !x.duties.length)); assert.equal((d2.data.centres || []).length, 0);
});
let ctok;
await t('self-service: find + correct details; status becomes edited', async () => {
  const f = await call('self.js', { method: 'POST', body: { action: 'find', mobile: '9876543210', dob: '1995-01-01' } }); assert.equal(f.status, 200);
  // two test registrations share this mobile + DOB, so the person is asked to choose
  assert.equal(f.data.choices.length, 2); const mine = f.data.choices.find((c) => c.id === reg.data.id);
  const s = await call('self.js', { method: 'POST', body: { action: 'save', token: mine.token, ...person({ name: 'Test Fixed', aadhaar: '', photo: undefined }) } }); assert.equal(s.status, 200);
  const p = (await mockDb.collection('people').find({}).toArray()).find((x) => x.id === reg.data.id); assert.equal(p.name, 'TEST FIXED'); assert.equal(p.status, 'edited'); assert.ok(p.aadhaarEnc);
});
await t('self-service: single match opens directly', async () => {
  const f = await call('self.js', { method: 'POST', body: { action: 'find', mobile: '9876543210', dob: '1995-01-01' }, ip: '6.6.6.1' });
  assert.ok(f.data.choices); // still two
  const r = await call('register.js', { method: 'POST', body: person({ name: 'Solo Person', mobile: '9123456780', dob: '1990-05-05', aadhaar: aad('51234567890') }), ip: '6.6.6.2' }); assert.equal(r.status, 200);
  const g = await call('self.js', { method: 'POST', body: { action: 'find', mobile: '9123456780', dob: '1990-05-05' }, ip: '6.6.6.3' }); assert.equal(g.status, 200); assert.ok(g.data.token); assert.equal(g.data.data.id, r.data.id);
});
await t('self-service lookup with wrong DOB fails', async () => { const f = await call('self.js', { method: 'POST', body: { action: 'find', mobile: '9876543210', dob: '1990-01-01' }, ip: '5.5.5.5' }); assert.equal(f.status, 404); });
await t('check-in: needs PIN; PIN login; mark present', async () => {
  data = await call('admin/data.js', { query: { exam: examId() } });
  const r0 = data.data.recs.find((r) => r.id === reg.data.id); ctok = r0.tokens.chk;
  let r = await call('checkin.js', { method: 'POST', body: { action: 'lookup', t: ctok } }); assert.equal(r.status, 401);
  await call('admin/exams.js', { method: 'PUT', body: { id: examId(), pin: '482915' } });
  r = await call('checkin.js', { method: 'POST', body: { action: 'login', pin: '111111' }, ip: '7.7.7.7' }); assert.equal(r.status, 401);
  r = await call('checkin.js', { method: 'POST', body: { action: 'login', pin: '482915' } }); assert.equal(r.status, 200);
  r = await call('checkin.js', { method: 'POST', body: { action: 'lookup', t: ctok } }); assert.equal(r.status, 200); assert.equal(r.data.person.mobile, 'XXXXXX3210');
  r = await call('checkin.js', { method: 'POST', body: { action: 'mark', t: ctok, sid: 's1' } }); assert.equal(r.data.checkins.length, 1);
  r = await call('checkin.js', { method: 'POST', body: { action: 'summary' } }); assert.equal(r.data.rows[0].present, 1);
});
await t('check-in PIN brute force is locked out', async () => { let last; for (let i = 0; i < 7; i++) last = await call('checkin.js', { method: 'POST', body: { action: 'login', pin: '00000' + i }, ip: '8.8.8.8' }); assert.equal(last.status, 429); });
await t('reset links: old check-in QR + edit link stop working', async () => {
  const r0 = data.data.recs.find((r) => r.id === reg.data.id);
  const r = await call('admin/record.js', { method: 'POST', query: { rid: r0.rid, exam: examId(), action: 'resetLinks' }, body: {} }); assert.equal(r.status, 200);
  const l = await call('checkin.js', { method: 'POST', body: { action: 'lookup', t: ctok } }); assert.equal(l.status, 404);
  const s = await call('self.js', { method: 'POST', body: { action: 'load', token: reg.data.editToken } }); assert.equal(s.status, 401);
  assert.notEqual(r.data.record.tokens.chk, ctok);
});
await t('tampered token is rejected', async () => { const bad = ctok.slice(0, -2) + (ctok.endsWith('A') ? 'BB' : 'AA'); const r = await call('card.js', { method: 'POST', body: { t: bad } }); assert.equal(r.status, 404); });
await t('digital card: publish images, open with card link', async () => {
  data = await call('admin/data.js', { query: { exam: examId() } }); const r0 = data.data.recs.find((r) => r.id === reg.data.id);
  const p = await call('admin/cardimg.js', { method: 'POST', query: { rid: r0.rid, exam: examId() }, body: { front: PHOTO, back: PHOTO } }); assert.equal(p.status, 200);
  const c = await call('card.js', { method: 'POST', body: { t: r0.tokens.card } }); assert.equal(c.status, 200); assert.ok(c.data.front); assert.equal(c.data.duties[0].centre, '08001');
});
await t('admin can be logged out; cookie cleared', async () => { await call('admin/login.js', { method: 'DELETE' }); const r = await call('admin/data.js'); assert.equal(r.status, 401); });
await t('audit log recorded key events', async () => { const rows = await mockDb.collection('audit').find({}).toArray(); const acts = new Set(rows.map((r) => r.action));
  for (const a of ['register', 'login', 'login-failed', 'self-edit', 'checkin', 'checkin-login-failed', 'reset-links']) assert.ok(acts.has(a), a); });
await t('changing DATA_KEY is detected (no silent data corruption)', async () => {
  const util = await import('../api/_lib/util.js');
  await mockDb.collection('meta').updateOne({ _id: 'keycheck' }, { $set: { value: 'different' } });
  await assert.rejects(util.ensureKeyMatches(), /DATA_KEY/);
  await mockDb.collection('meta').deleteOne({ _id: 'keycheck' }); await util.ensureKeyMatches();
});
await t('viewer: off by default, admin sets password, viewer sees data but no Aadhaar/address, cannot use admin APIs', async () => {
  let r = await call('view.js', { method: 'POST', body: { action: 'login', password: 'whatever1' }, ip: '4.4.4.1' }); assert.equal(r.status, 401);
  await call('admin/login.js', { method: 'POST', body: { password: 'test-password-123' } });
  r = await call('admin/viewer.js', { method: 'PUT', body: { password: 'short' } }); assert.equal(r.status, 400);
  r = await call('admin/viewer.js', { method: 'PUT', body: { password: 'viewer-pass-1' } }); assert.equal(r.status, 200); assert.equal(r.data.enabled, true);
  const adminCookie = cookie; cookie = '';
  r = await call('view.js', { method: 'POST', body: { action: 'login', password: 'viewer-pass-1' }, ip: '4.4.4.2' }); assert.equal(r.status, 200);
  const vc = r.hdr['set-cookie'].split(';')[0];
  const asViewer = (path, o = {}) => { const keep = chk; chk = vc; return call(path, o).finally(() => { chk = keep; }); };
  r = await asViewer('view.js', { method: 'POST', body: { action: 'data' } }); assert.equal(r.status, 200); assert.ok(r.data.people.length > 0);
  const txt = JSON.stringify(r.data); assert.ok(!/aadhaar|address":"12|dob/i.test(txt.replace(/"address":""/g, '')), 'no sensitive fields');
  assert.ok(!r.data.people.some((p) => p.name === 'DEEPAK') );
  r = await asViewer('admin/data.js'); assert.equal(r.status, 401);
  r = await asViewer('admin/record.js', { method: 'PUT', query: { rid: 'old1', exam: 'x' }, body: {} }); assert.equal(r.status, 401);
  cookie = adminCookie; await call('admin/viewer.js', { method: 'PUT', body: { logoutAll: true } }); cookie = '';
  r = await asViewer('view.js', { method: 'POST', body: { action: 'data' } }); assert.equal(r.status, 401);
});
await t('inputs are cleaned (no script/HTML/quotes) and stored in CAPITALS', async () => {
  const evil = person({ name: 'ram"><img src=x onerror=alert(1)>', father: 'shyam<script>alert(1)</script>', address: 'javascript:alert(1) gali no. 5, bikaner {}=`', policeStation: 'sadar', email: 'Ram@Example.COM', aadhaar: aad('61234567890'), mobile: '9988776655' });
  const r = await call('register.js', { method: 'POST', body: evil, ip: '11.1.1.1' }); assert.equal(r.status, 200);
  const p = (await mockDb.collection('people').find({}).toArray()).find((x) => x.id === r.data.id);
  for (const v of [p.name, p.father, p.address, p.policeStation]) { assert.ok(!/[<>"`={}]/.test(v), v); assert.ok(!/<script|javascript:|onerror=/i.test(v), v); }
  assert.equal(p.name, 'RAM'); assert.equal(p.father, 'SHYAM ALERT(1)');
  assert.equal(p.name, p.name.toUpperCase()); assert.equal(p.father, p.father.toUpperCase()); assert.equal(p.address, p.address.toUpperCase()); assert.equal(p.email, 'ram@example.com');
  assert.ok(p.address.includes('GALI NO. 5, BIKANER'));
  const { clean } = await import('../api/_lib/util.js');
  assert.equal(clean('माली समाज भवन के पीछे'), 'माली समाज भवन के पीछे');
});
await t('my duties: lookup returns duties with Google Maps link and in-charge', async () => {
  const f = await call('self.js', { method: 'POST', body: { action: 'find', mobile: '9123456780', dob: '1990-05-05' }, ip: '12.1.1.1' }); assert.equal(f.status, 200);
  const d = await call('self.js', { method: 'POST', body: { action: 'duties', token: f.data.token }, ip: '12.1.1.1' }); assert.equal(d.status, 200); assert.ok(Array.isArray(d.data.exams));
  const r0 = (await call('admin/login.js', { method: 'POST', body: { password: 'test-password-123' } }), await call('admin/data.js')).data;
  const p = r0.recs.find((x) => x.id === d.data.id);
  await call('admin/meta.js', { method: 'PUT', query: { key: 'centres', exam: r0.examId }, body: { list: [{ code: '08001', name: 'School A', address: 'Station Road, Bikaner', incharge: 'Umrao', mobile: '9079646535' }] } });
  await call('admin/record.js', { method: 'PUT', query: { rid: p.rid, exam: r0.examId }, body: { ...p, duties: [{ sid: 's1', centre: '08001' }] } });
  cookie = '';
  const d2 = await call('self.js', { method: 'POST', body: { action: 'duties', token: f.data.token }, ip: '12.1.1.2' });
  const du = d2.data.exams[0].duties[0]; assert.equal(du.centre, '08001'); assert.match(du.maps, /google\.com\/maps\/search/); assert.equal(du.incharge, 'UMRAO'); assert.equal(du.inchargeMobile, '9079646535');
});
await t('team leaders: invite, login, own people only, own centres only, audit', async () => {
  await call('admin/login.js', { method: 'POST', body: { password: 'test-password-123' } });
  const d0 = (await call('admin/data.js')).data; const ex = d0.examId;
  const c1 = await call('admin/leaders.js', { method: 'POST', body: { name: 'ramesh', mobile: '9811111111' } }); assert.equal(c1.status, 200);
  const c2 = await call('admin/leaders.js', { method: 'POST', body: { name: 'suresh', mobile: '9822222222' } });
  assert.equal((await call('admin/leaders.js', { method: 'POST', body: { name: 'dup', mobile: '9811111111' } })).status, 409);
  const L1 = c1.data.leader, L2 = c2.data.leader; assert.equal(L1.name, 'RAMESH'); assert.ok(L1.invite);
  // centres: 08001 + 08002 for Ramesh, 08003 for Suresh
  await call('admin/meta.js', { method: 'PUT', query: { key: 'centres', exam: ex }, body: { list: [{ code: '08001', name: 'A', leader: L1.lid }, { code: '08002', name: 'B', leader: L1.lid }, { code: '08003', name: 'C', leader: L2.lid }, { code: '08004', name: 'D', leader: '<x>' }] } });
  const cs = (await call('admin/data.js', { query: { exam: ex } })).data.centres; assert.equal(cs.find((c) => c.code === '08004').leader, '');
  await call('admin/meta.js', { method: 'PUT', query: { key: 'sessions', exam: ex }, body: { list: [{ sid: 's1', date: '2026-12-20', name: 'Shift 1', start: '09:00', end: '12:00' }, { sid: 's2', date: '2026-12-20', name: 'Shift 2', start: '14:00', end: '17:00' }] } });
  // registration through the team leader's link is tagged
  const cfg = await call('config.js', { query: { tl: L1.code } }); assert.equal(cfg.data.leader, 'RAMESH');
  const r1 = await call('register.js', { method: 'POST', body: person({ name: 'tl person', mobile: '9700000001', aadhaar: aad('81234567890'), tl: L1.code }), ip: '20.0.0.1' }); assert.equal(r1.status, 200);
  const r2 = await call('register.js', { method: 'POST', body: person({ name: 'other tl person', mobile: '9700000002', aadhaar: aad('81234567891'), tl: L2.code }), ip: '20.0.0.2' }); assert.equal(r2.status, 200);
  const all = await mockDb.collection('people').find({}).toArray();
  const p1 = all.find((x) => x.id === r1.data.id), p2 = all.find((x) => x.id === r2.data.id);
  assert.equal(p1.leader, L1.lid); assert.equal(p2.leader, L2.lid);
  cookie = '';
  // not logged in
  assert.equal((await call('leader.js', { method: 'POST', body: { action: 'data' } })).status, 401);
  // invite: short password refused, then set
  assert.equal((await call('leader.js', { method: 'POST', body: { action: 'setup', token: L1.invite, password: 'short' }, ip: '21.0.0.1' })).status, 400);
  const su = await call('leader.js', { method: 'POST', body: { action: 'setup', token: L1.invite, password: 'ramesh-pass-1' }, ip: '21.0.0.1' }); assert.equal(su.status, 200); assert.ok(tlc);
  // invite link cannot be reused
  const tl1 = tlc; tlc = '';
  assert.equal((await call('leader.js', { method: 'POST', body: { action: 'setup', token: L1.invite, password: 'hijack-pass-1' }, ip: '21.0.0.2' })).status, 400);
  assert.equal((await call('leader.js', { method: 'POST', body: { action: 'login', mobile: '9811111111', password: 'wrong-pass' }, ip: '21.0.0.3' })).status, 401);
  const li = await call('leader.js', { method: 'POST', body: { action: 'login', mobile: '9811111111', password: 'ramesh-pass-1' }, ip: '21.0.0.4' }); assert.equal(li.status, 200); assert.ok(tlc);
  const d = await call('leader.js', { method: 'POST', body: { action: 'data', exam: ex } });
  assert.equal(d.status, 200); assert.deepEqual(d.data.centres.map((c) => c.code).sort(), ['08001', '08002']);
  assert.ok(d.data.people.some((x) => x.rid === p1.rid)); assert.ok(!d.data.people.some((x) => x.rid === p2.rid));
  assert.ok(!JSON.stringify(d.data).includes(aad('81234567890'))); assert.ok(!('aadhaar' in d.data.people[0]));
  // admin APIs stay closed
  assert.equal((await call('admin/data.js')).status, 401);
  // assign own person to own centre: ok; to someone else's centre: refused; someone else's person: refused
  let s1 = await call('leader.js', { method: 'POST', body: { action: 'save', exam: ex, items: [{ rid: p1.rid, duties: [{ sid: 's1', centre: '08001' }] }] } });
  assert.equal(s1.data.results[0].ok, true);
  s1 = await call('leader.js', { method: 'POST', body: { action: 'save', exam: ex, items: [{ rid: p1.rid, duties: [{ sid: 's1', centre: '08003' }] }, { rid: p2.rid, inTeam: true }] } });
  assert.ok(s1.data.results[0].error, JSON.stringify(s1.data)); assert.ok(s1.data.results[1].error);
  const a1 = await mockDb.collection('assign').findOne({ _id: ex + ':' + p1.rid }); assert.equal(a1.duties[0].centre, '08001'); assert.equal(a1.inTeam, true);
  // approve + reject
  s1 = await call('leader.js', { method: 'POST', body: { action: 'save', exam: ex, items: [{ rid: p1.rid, status: 'reviewed' }] } }); assert.equal(s1.data.results[0].ok, true);
  assert.equal((await mockDb.collection('people').findOne({ rid: p1.rid })).status, 'reviewed');
  // check-in only for duties at own centres
  assert.equal((await call('leader.js', { method: 'POST', body: { action: 'checkin', exam: ex, rid: p1.rid, sid: 's1', present: true } })).status, 200);
  assert.equal((await call('leader.js', { method: 'POST', body: { action: 'checkin', exam: ex, rid: p2.rid, sid: 's1', present: true } })).status, 403);
  // admin turns the leader off -> session ends at once
  const tlSaved = tlc; tlc = '';
  await call('admin/login.js', { method: 'POST', body: { password: 'test-password-123' } });
  await call('admin/leaders.js', { method: 'PUT', body: { lid: L1.lid, canApprove: false } });
  const lst = await call('admin/leaders.js', { query: { exam: ex } }); const row = lst.data.leaders.find((l) => l.lid === L1.lid);
  assert.equal(row.counts.people, 1); assert.equal(row.counts.assigned, 1); assert.equal(row.counts.centres, 2); assert.equal(row.invite, null); assert.equal(row.ready, true);
  const au = (await call('admin/audit.js')).data.rows; assert.ok(au.some((x) => x.action === 'tl-save' && x.by === 'TL RAMESH'));
  await call('admin/leaders.js', { method: 'PUT', body: { lid: L1.lid, active: false } });
  cookie = ''; tlc = tlSaved;
  assert.equal((await call('leader.js', { method: 'POST', body: { action: 'data', exam: ex } })).status, 401);
  // move + delete
  await call('admin/login.js', { method: 'POST', body: { password: 'test-password-123' } });
  await call('admin/leaders.js', { method: 'POST', query: { action: 'move' }, body: { rids: [p2.rid], lid: L1.lid } });
  assert.equal((await mockDb.collection('people').findOne({ rid: p2.rid })).leader, L1.lid);
  await call('admin/leaders.js', { method: 'DELETE', query: { lid: L1.lid } });
  assert.equal((await mockDb.collection('people').findOne({ rid: p2.rid })).leader, '');
  const cs2 = (await call('admin/data.js', { query: { exam: ex } })).data.centres; assert.ok(!cs2.some((c) => c.leader === L1.lid));
});
console.log(`\nAll ${pass} tests passed`);
