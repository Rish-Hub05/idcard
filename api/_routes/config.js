// Public: what the registration form needs (no personal data).
import { getMeta, leaders } from '../_lib/db.js';
import { ok, fail, onlyMethods, aadhaarDocMode } from '../_lib/util.js';

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['GET'])) return;
  try {
    const s = (await getMeta('settings', {})) || {};
    const tlCode = String(req.query?.tl || '').replace(/[^\w]/g, '').slice(0, 20);
    const tl = tlCode ? await (await leaders()).findOne({ code: tlCode, active: true }) : null;
    ok(res, {
      open: s.regOpen !== false,
      selfEdit: s.selfEdit !== false,
      aadhaarDocs: aadhaarDocMode(s),
      leader: tl ? tl.name : '',
      // the form has its own header (regOrg/regSubtitle); the card's organisation name is used only if that is empty
      org: s.regOrg || s.org || 'J.V. ENTERPRISES',
      subtitle: s.regOrg ? (s.regSubtitle || '') : (s.subtitle || ''),
      event: s.regShowEvent ? (s.regEvent ?? s.event ?? '') : '',
      eventDate: s.regShowEvent ? (s.regEventDate ?? s.eventDate ?? '') : '',
      title: s.regTitle || 'Videographer Registration',
      note: s.regNote || '',
      closedNote: s.regClosedNote || 'Registration is closed right now. Please contact the organiser.',
      color: /^#[0-9a-f]{6}$/i.test(s.color || '') ? s.color : '#7a1f1f',
      accent: /^#[0-9a-f]{6}$/i.test(s.accent || '') ? s.accent : '#f2b705',
      logo: typeof s.logo === 'string' && s.logo.startsWith('data:image/') ? s.logo : null,
    });
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Server error');
  }
}
