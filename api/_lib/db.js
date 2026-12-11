// MongoDB connection (cached across serverless invocations).
// Set DB_MOCK=1 to use an in-memory store for local testing without Atlas.
import { MongoClient } from 'mongodb';

let clientPromise = null;
let indexesReady = null;

export async function getDb() {
  if (process.env.DB_MOCK) {
    const { mockDb } = await import('./mockdb.js');
    return mockDb;
  }
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not set');
  if (!clientPromise) {
    clientPromise = new MongoClient(process.env.MONGODB_URI, { maxPoolSize: 5 }).connect();
  }
  const client = await clientPromise;
  const db = client.db(process.env.MONGODB_DB || 'idcard');
  if (!indexesReady) {
    indexesReady = Promise.all([
      db.collection('people').createIndex({ rid: 1 }, { unique: true }),
      db.collection('people').createIndex({ aadhaarHash: 1 }),
      db.collection('people').createIndex({ id: 1 }),
      db.collection('people').createIndex({ order: 1 }),
      db.collection('assign').createIndex({ examId: 1 }),
      db.collection('assign').createIndex({ rid: 1 }),
      db.collection('ratelimits').createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 }),
      db.collection('audit').createIndex({ at: -1 }),
      db.collection('people').createIndex({ leader: 1 }),
      db.collection('leaders').createIndex({ lid: 1 }, { unique: true }),
      db.collection('leaders').createIndex({ code: 1 }, { unique: true }),
    ]).catch((e) => { indexesReady = null; console.error('index error', e); });
  }
  return db;
}

export const people = async () => (await getDb()).collection('people');
export const meta = async () => (await getDb()).collection('meta');
export const assigns = async () => (await getDb()).collection('assign');
export const exams = async () => (await getDb()).collection('exams');
export const leaders = async () => (await getDb()).collection('leaders');

export async function getMeta(id, fallback = null) {
  const doc = await (await meta()).findOne({ _id: id });
  return doc ? doc.value : fallback;
}
export async function setMeta(id, value) {
  await (await meta()).updateOne({ _id: id }, { $set: { value, updatedAt: new Date() } }, { upsert: true });
}
export async function nextSeq(name) {
  const r = await (await meta()).findOneAndUpdate(
    { _id: 'seq:' + name },
    { $inc: { value: 1 } },
    { upsert: true, returnDocument: 'after' }
  );
  return (r && (r.value?.value ?? r.value)) || 1;
}
