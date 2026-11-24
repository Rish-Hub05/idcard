// Public: a person's digital ID card.  POST {t}
import { people, assigns, exams } from '../_lib/db.js';
import { ok, fail, onlyMethods, body, readToken, tokenValidFor, rateLimited, sameOrigin } from '../_lib/util.js';
import { examBundle, dutyText, cardImageUrls } from '../_lib/model.js';

export default async function handler(req, res) {
  if (!onlyMethods(req, res, ['POST'])) return;
  try {
    if (!sameOrigin(req)) return fail(res, 403, 'Blocked request');
    if (await rateLimited(req, 'card', 60, 10 * 60 * 1000)) return fail(res, 429, 'Too many requests. Try again later.');
    const b = await body(req);
    const t = readToken(b.t, 'card');
    const p = t ? await (await people()).findOne({ rid: t.rid }) : null;
    if (!tokenValidFor(t, p)) return fail(res, 404, 'This card link is not valid. Ask the organiser for a new link.');
    const [a, ex] = await Promise.all([(await assigns()).findOne({ _id: t.examId + ':' + t.rid }), (await exams()).findOne({ _id: t.examId })]);
    if (!ex) return fail(res, 404, 'This exam has been removed.');
    const bundle = await examBundle(t.examId);
    const imgs = cardImageUrls(a);
    ok(res, { ok: true, exam: ex.name, id: p.id, name: p.name, front: imgs.front, back: imgs.back, cardAt: a?.cardAt || null, duties: dutyText(a?.duties, bundle) });
  } catch (e) {
    console.error(e);
    fail(res, 500, 'Server error');
  }
}
