// Minimal in-memory stand-in for the MongoDB calls this app uses. For local tests only (DB_MOCK=1).
const stores = new Map();
const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const match = (doc, f = {}) => Object.entries(f).every(([k, v]) => (v && typeof v === 'object' && '$in' in v) ? v.$in.includes(doc[k]) : doc[k] === v);

function collection(name) {
  if (!stores.has(name)) stores.set(name, []);
  const rows = stores.get(name);
  const api = {
    async createIndex() {},
    find(filter = {}, opts = {}) {
      let out = rows.filter((d) => match(d, filter));
      const cur = {
        sort(s) { const [[k, dir]] = Object.entries(s); out = [...out].sort((a, b) => ((a[k] ?? 0) > (b[k] ?? 0) ? 1 : -1) * dir); return cur; },
        limit(n) { out = out.slice(0, n); return cur; },
        async toArray() {
          return out.map((d) => {
            const c = clone(d);
            if (opts.projection) for (const [k, v] of Object.entries(opts.projection)) if (v === 0) delete c[k];
            return c;
          });
        },
      };
      return cur;
    },
    async findOne(filter) { const d = rows.find((x) => match(x, filter)); return d ? clone(d) : null; },
    async countDocuments(filter = {}) { return rows.filter((d) => match(d, filter)).length; },
    async insertOne(doc) { rows.push(clone({ _id: doc._id ?? Math.random().toString(36).slice(2), ...doc })); return { acknowledged: true }; },
    async replaceOne(filter, doc, opts = {}) {
      const i = rows.findIndex((x) => match(x, filter));
      if (i >= 0) rows[i] = clone({ _id: rows[i]._id, ...doc });
      else if (opts.upsert) rows.push(clone({ _id: Math.random().toString(36).slice(2), ...doc }));
      return { acknowledged: true };
    },
    async updateOne(filter, upd, opts = {}) {
      let i = rows.findIndex((x) => match(x, filter));
      if (i < 0) { if (!opts.upsert) return { matchedCount: 0 }; rows.push(clone({ ...filter, ...(upd.$setOnInsert || {}) })); i = rows.length - 1; }
      Object.assign(rows[i], clone(upd.$set || {})); for (const k of Object.keys(upd.$unset || {})) delete rows[i][k];
      for (const [k, v] of Object.entries(upd.$inc || {})) rows[i][k] = (rows[i][k] || 0) + v;
      return { matchedCount: 1 };
    },
    async findOneAndUpdate(filter, upd, opts = {}) { await api.updateOne(filter, upd, opts); return clone(rows.find((x) => match(x, filter))); },
    async deleteMany(filter) { let n = 0; for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], filter)) { rows.splice(i, 1); n++; } return { deletedCount: n }; },
    async updateMany(filter, upd) { const ids = rows.filter((x) => match(x, filter)); for (const r of ids) { Object.assign(r, clone(upd.$set || {})); for (const k of Object.keys(upd.$unset || {})) delete r[k]; } return { matchedCount: ids.length }; },
    async deleteOne(filter) { const i = rows.findIndex((x) => match(x, filter)); if (i >= 0) rows.splice(i, 1); return { deletedCount: i >= 0 ? 1 : 0 }; },
  };
  return api;
}
export const mockDb = { collection };
