// The Express app, shared by the local server (server.js) and Vercel (api/index.js).
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const mongoose = require('mongoose');
const Entry = require('./models/Entry');
const Topic = require('./models/Topic');
const Material = require('./models/Material');
const Job = require('./models/Job');
const PrepTopic = require('./models/PrepTopic');
const subjects = require('./subjects');
const users = require('./users');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/bcs_tracker';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SUBJECT_IDS = new Set(subjects.map((s) => s.id));
const USER_IDS = new Set(users.map((u) => u.id));

// Fail fast instead of hanging when the database is down.
mongoose.set('bufferCommands', false);

const app = express();
app.use(express.json({ limit: '20kb' }));
app.use(express.static(path.join(__dirname, '..', 'frontend')));

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// A cell can hold several topics: one per line or separated by commas.
function splitTopics(text) {
  return [...new Set(
    String(text || '')
      .split(/[\n,;]+/)
      .map((t) => t.trim().replace(/\s+/g, ' '))
      .filter((t) => t && t.length <= 200)
  )];
}

async function addTopicsToList(user, subject, date, text) {
  for (const name of splitTopics(text)) {
    await Topic.updateOne(
      { user, subject, name },
      { $setOnInsert: { date } },
      { upsert: true }
    );
  }
}

const badRequest = (res, msg) => res.status(400).json({ error: msg });

app.get('/api/subjects', (req, res) => res.json(subjects));
app.get('/api/users', (req, res) => res.json(users));

// Everything below needs the database (connects on first use — works on Vercel too).
app.use('/api', async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (err) {
    console.error('MongoDB connection failed:', err.message);
    res.status(503).json({ error: 'Database not connected' });
  }
});

// ---------- weekly table ----------

// GET /api/week?user=esha&start=2026-12-12  -> that person's entries for start .. start+6
app.get('/api/week', async (req, res, next) => {
  try {
    const { user, start } = req.query;
    if (!USER_IDS.has(user)) return badRequest(res, 'Unknown user');
    if (!DATE_RE.test(start || '')) return badRequest(res, 'start must be YYYY-MM-DD');
    const end = addDays(start, 6);
    const entries = await Entry.find(
      { user, date: { $gte: start, $lte: end } },
      { _id: 0, date: 1, subject: 1, topic: 1 }
    ).lean();
    res.json({ start, end, entries });
  } catch (err) {
    next(err);
  }
});

// PUT /api/entry  { user, date, subject, topic, final }
// Empty topic deletes the cell. `final: true` (sent when you leave the cell)
// also adds the cell's topics to the completed-topics list.
app.put('/api/entry', async (req, res, next) => {
  try {
    const { user, date, subject, final } = req.body || {};
    const topic = String(req.body?.topic ?? '').trim();
    if (!USER_IDS.has(user)) return badRequest(res, 'Unknown user');
    if (!DATE_RE.test(date || '')) return badRequest(res, 'Invalid date');
    if (!SUBJECT_IDS.has(subject)) return badRequest(res, 'Unknown subject');
    if (topic.length > 1000) return badRequest(res, 'Topic too long');

    if (!topic) {
      await Entry.deleteOne({ user, date, subject });
      return res.json({ ok: true, deleted: true });
    }
    await Entry.updateOne({ user, date, subject }, { $set: { topic } }, { upsert: true, runValidators: true });
    if (!final) return res.json({ ok: true });

    // Add the cell's topics to the list and send them back (with their colours).
    await addTopicsToList(user, subject, date, topic);
    const topics = await Topic.find(
      { user, subject, name: { $in: splitTopics(topic) } },
      { user: 0, __v: 0, updatedAt: 0 }
    ).lean();
    res.json({ ok: true, topics });
  } catch (err) {
    next(err);
  }
});

// ---------- completed-topics list ----------

// GET /api/topics?user=esha
app.get('/api/topics', async (req, res, next) => {
  try {
    const { user } = req.query;
    if (!USER_IDS.has(user)) return badRequest(res, 'Unknown user');
    const topics = await Topic.find({ user }, { user: 0, __v: 0, updatedAt: 0 })
      .sort({ date: 1, createdAt: 1 })
      .lean();
    res.json(topics);
  } catch (err) {
    next(err);
  }
});

const STATUSES = new Set(['done', 'pending']);

// POST /api/topics  { user, subject, name, status?, date? }  -> add a topic
app.post('/api/topics', async (req, res, next) => {
  try {
    const { user, subject } = req.body || {};
    const name = String(req.body?.name ?? '').trim().replace(/\s+/g, ' ');
    const status = req.body?.status ?? 'pending';
    if (!USER_IDS.has(user)) return badRequest(res, 'Unknown user');
    if (!SUBJECT_IDS.has(subject)) return badRequest(res, 'Unknown subject');
    if (!name || name.length > 200) return badRequest(res, 'Invalid name');
    if (!STATUSES.has(status)) return badRequest(res, 'Invalid status');
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const date = DATE_RE.test(req.body?.date || '') ? req.body.date : today;
    const topic = await Topic.create({ user, subject, name, date, status });
    res.status(201).json(topic);
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ error: 'Topic already in list' });
    next(err);
  }
});

// PATCH /api/topics/:id  { name?, status? }  -> rename and/or change colour
app.patch('/api/topics/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return badRequest(res, 'Invalid id');
    const update = {};
    if (req.body?.name !== undefined) {
      const name = String(req.body.name).trim().replace(/\s+/g, ' ');
      if (!name || name.length > 200) return badRequest(res, 'Invalid name');
      update.name = name;
    }
    if (req.body?.status !== undefined) {
      if (!STATUSES.has(req.body.status)) return badRequest(res, 'Invalid status');
      update.status = req.body.status;
    }
    if (!Object.keys(update).length) return badRequest(res, 'Nothing to change');
    const topic = await Topic.findByIdAndUpdate(req.params.id, { $set: update }, { new: true });
    if (!topic) return res.status(404).json({ error: 'Not found' });
    res.json(topic);
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ error: 'Topic already in list' });
    next(err);
  }
});

// DELETE /api/topics/:id
app.delete('/api/topics/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return badRequest(res, 'Invalid id');
    await Topic.deleteOne({ _id: req.params.id });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------- study materials ----------

const cleanName = (v) => String(v ?? '').trim().replace(/\s+/g, ' ');
// Empty string is fine; otherwise it must be an http(s) URL. Returns null if invalid.
function cleanLink(v) {
  const link = String(v ?? '').trim();
  if (!link) return '';
  if (link.length > 500) return null;
  try {
    const u = new URL(link);
    return u.protocol === 'http:' || u.protocol === 'https:' ? link : null;
  } catch {
    return null;
  }
}

// GET /api/materials?user=esha
app.get('/api/materials', async (req, res, next) => {
  try {
    const { user } = req.query;
    if (!USER_IDS.has(user)) return badRequest(res, 'Unknown user');
    const materials = await Material.find({ user }, { user: 0, __v: 0, updatedAt: 0 })
      .sort({ createdAt: 1 })
      .lean();
    res.json(materials);
  } catch (err) {
    next(err);
  }
});

// POST /api/materials  { user, subject, name, link?, status? }
app.post('/api/materials', async (req, res, next) => {
  try {
    const { user, subject } = req.body || {};
    const name = cleanName(req.body?.name);
    const link = cleanLink(req.body?.link);
    const status = req.body?.status ?? 'pending';
    if (!USER_IDS.has(user)) return badRequest(res, 'Unknown user');
    if (!SUBJECT_IDS.has(subject)) return badRequest(res, 'Unknown subject');
    if (!name || name.length > 200) return badRequest(res, 'Invalid name');
    if (link === null) return badRequest(res, 'Invalid link');
    if (!STATUSES.has(status)) return badRequest(res, 'Invalid status');
    const material = await Material.create({ user, subject, name, link, status });
    res.status(201).json(material);
  } catch (err) {
    next(err);
  }
});

// PATCH /api/materials/:id  { name?, link?, status? }
app.patch('/api/materials/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return badRequest(res, 'Invalid id');
    const update = {};
    if (req.body?.name !== undefined) {
      const name = cleanName(req.body.name);
      if (!name || name.length > 200) return badRequest(res, 'Invalid name');
      update.name = name;
    }
    if (req.body?.link !== undefined) {
      const link = cleanLink(req.body.link);
      if (link === null) return badRequest(res, 'Invalid link');
      update.link = link;
    }
    if (req.body?.status !== undefined) {
      if (!STATUSES.has(req.body.status)) return badRequest(res, 'Invalid status');
      update.status = req.body.status;
    }
    if (!Object.keys(update).length) return badRequest(res, 'Nothing to change');
    const material = await Material.findByIdAndUpdate(req.params.id, { $set: update }, { new: true });
    if (!material) return res.status(404).json({ error: 'Not found' });
    res.json(material);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/materials/:id
app.delete('/api/materials/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return badRequest(res, 'Invalid id');
    await Material.deleteOne({ _id: req.params.id });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------- IT job: job posts ----------

const JOB_STATUSES = new Set(Job.STATUSES);

// Reads the job fields from a request body. With partial=true only the fields present are read.
// Returns an object of clean fields, or a string with the error.
function readJob(body, partial) {
  const out = {};
  const want = (k) => !partial || body[k] !== undefined;
  if (want('title')) {
    const title = cleanName(body.title);
    if (!title || title.length > 200) return 'Invalid title';
    out.title = title;
  }
  if (want('company')) {
    const company = cleanName(body.company);
    if (company.length > 200) return 'Invalid company';
    out.company = company;
  }
  if (want('link')) {
    const link = cleanLink(body.link);
    if (link === null) return 'Invalid link';
    out.link = link;
  }
  if (want('deadline')) {
    const deadline = String(body.deadline ?? '').trim();
    if (deadline && !DATE_RE.test(deadline)) return 'Invalid deadline';
    out.deadline = deadline;
  }
  if (want('status')) {
    const status = body.status ?? 'saved';
    if (!JOB_STATUSES.has(status)) return 'Invalid status';
    out.status = status;
  }
  if (want('note')) {
    const note = String(body.note ?? '').trim();
    if (note.length > 2000) return 'Note too long';
    out.note = note;
  }
  return out;
}

// GET /api/jobs?user=esha
app.get('/api/jobs', async (req, res, next) => {
  try {
    const { user } = req.query;
    if (!USER_IDS.has(user)) return badRequest(res, 'Unknown user');
    const jobs = await Job.find({ user }, { user: 0, __v: 0, updatedAt: 0 }).sort({ createdAt: 1 }).lean();
    res.json(jobs);
  } catch (err) {
    next(err);
  }
});

// POST /api/jobs  { user, title, company?, link?, deadline?, status?, note? }
app.post('/api/jobs', async (req, res, next) => {
  try {
    const body = req.body || {};
    if (!USER_IDS.has(body.user)) return badRequest(res, 'Unknown user');
    const fields = readJob(body, false);
    if (typeof fields === 'string') return badRequest(res, fields);
    const job = await Job.create({ user: body.user, ...fields });
    res.status(201).json(job);
  } catch (err) {
    next(err);
  }
});

// PATCH /api/jobs/:id  { title?, company?, link?, deadline?, status?, note? }
app.patch('/api/jobs/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return badRequest(res, 'Invalid id');
    const fields = readJob(req.body || {}, true);
    if (typeof fields === 'string') return badRequest(res, fields);
    if (!Object.keys(fields).length) return badRequest(res, 'Nothing to change');
    const job = await Job.findByIdAndUpdate(req.params.id, { $set: fields }, { new: true });
    if (!job) return res.status(404).json({ error: 'Not found' });
    res.json(job);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/jobs/:id
app.delete('/api/jobs/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return badRequest(res, 'Invalid id');
    await Job.deleteOne({ _id: req.params.id });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------- IT job: preparation topics ----------

function readPrep(body, partial) {
  const out = {};
  if (!partial || body.name !== undefined) {
    const name = cleanName(body.name);
    if (!name || name.length > 200) return 'Invalid name';
    out.name = name;
  }
  if (!partial || body.description !== undefined) {
    const description = String(body.description ?? '').trim();
    if (description.length > 5000) return 'Description too long';
    out.description = description;
  }
  if (body.date !== undefined) {
    if (!DATE_RE.test(String(body.date))) return 'Invalid date';
    out.date = body.date;
  } else if (!partial) {
    const now = new Date();
    out.date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }
  if (!partial || body.status !== undefined) {
    const status = body.status ?? 'pending';
    if (!STATUSES.has(status)) return 'Invalid status';
    out.status = status;
  }
  return out;
}

// GET /api/prep?user=esha
app.get('/api/prep', async (req, res, next) => {
  try {
    const { user } = req.query;
    if (!USER_IDS.has(user)) return badRequest(res, 'Unknown user');
    const list = await PrepTopic.find({ user }, { user: 0, __v: 0, updatedAt: 0 }).sort({ createdAt: 1 }).lean();
    res.json(list);
  } catch (err) {
    next(err);
  }
});

// POST /api/prep  { user, name, description?, date?, status? }
app.post('/api/prep', async (req, res, next) => {
  try {
    const body = req.body || {};
    if (!USER_IDS.has(body.user)) return badRequest(res, 'Unknown user');
    const fields = readPrep(body, false);
    if (typeof fields === 'string') return badRequest(res, fields);
    const topic = await PrepTopic.create({ user: body.user, ...fields });
    res.status(201).json(topic);
  } catch (err) {
    next(err);
  }
});

// PATCH /api/prep/:id  { name?, description?, date?, status? }
app.patch('/api/prep/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return badRequest(res, 'Invalid id');
    const fields = readPrep(req.body || {}, true);
    if (typeof fields === 'string') return badRequest(res, fields);
    if (!Object.keys(fields).length) return badRequest(res, 'Nothing to change');
    const topic = await PrepTopic.findByIdAndUpdate(req.params.id, { $set: fields }, { new: true });
    if (!topic) return res.status(404).json({ error: 'Not found' });
    res.json(topic);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/prep/:id
app.delete('/api/prep/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return badRequest(res, 'Invalid id');
    await PrepTopic.deleteOne({ _id: req.params.id });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

// One-time upgrades for data saved before the two-person version.
async function migrate() {
  const owned = await Entry.updateMany({ user: { $exists: false } }, { $set: { user: users[0].id } });
  if (owned.modifiedCount) console.log(`Gave ${owned.modifiedCount} old entries to ${users[0].name}`);
  await Entry.syncIndexes(); // drops the old one-person unique index
  await Topic.syncIndexes();
  await Material.syncIndexes();
  await Job.syncIndexes();
  await PrepTopic.syncIndexes();

  if ((await Topic.estimatedDocumentCount()) === 0) {
    const all = await Entry.find().sort({ date: 1 }).lean();
    for (const e of all) await addTopicsToList(e.user, e.subject, e.date, e.topic);
    if (all.length) console.log('Built completed-topics list from existing entries');
  }
}

// Connect once and reuse the connection; if it fails, the next request tries again.
let connecting = null;
function connectDB() {
  if (mongoose.connection.readyState === 1) return Promise.resolve();
  if (!connecting) {
    connecting = mongoose
      .connect(MONGO_URI, { serverSelectionTimeoutMS: 8000 })
      .then(() => { console.log('MongoDB connected'); return migrate(); })
      .catch((err) => { connecting = null; throw err; });
  }
  return connecting;
}

module.exports = app;
module.exports.connectDB = connectDB;
