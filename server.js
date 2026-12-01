require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const path = require('path');

const LANGS = ['cpp', 'java', 'js', 'python', 'go'];

const app = express();
app.use(express.json({ limit: '300kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const Section = mongoose.model('Section', new mongoose.Schema({
  slug: { type: String, unique: true, required: true },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  order: { type: Number, default: 0 },
}));

const Entry = mongoose.model('Entry', new mongoose.Schema({
  section: { type: String, required: true, index: true },
  title: { type: String, default: '', trim: true, maxlength: 200 },
  note: { type: String, default: '', maxlength: 5000 },
  code: Object.fromEntries(LANGS.map(k => [k, { type: String, default: '' }])),
  order: { type: Number, default: 0 },
}, { timestamps: true }));

const Setting = mongoose.model('Setting', new mongoose.Schema({
  key: { type: String, unique: true, required: true },
  langOrder: { type: [String], default: LANGS },
  hiddenLangs: { type: [String], default: [] },
}));

function normalizeLangOrder(order) {
  const seen = new Set();
  const out = [];
  for (const k of Array.isArray(order) ? order : []) {
    if (LANGS.includes(k) && !seen.has(k)) { seen.add(k); out.push(k); }
  }
  for (const k of LANGS) if (!seen.has(k)) out.push(k);
  return out;
}

function normalizeHiddenLangs(hidden) {
  const valid = [...new Set((Array.isArray(hidden) ? hidden : []).filter(k => LANGS.includes(k)))];
  return valid.length < LANGS.length ? valid : valid.slice(0, LANGS.length - 1);
}

function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function auth(req, res, next) {
  if (!process.env.JWT_SECRET) return res.status(500).json({ error: 'JWT_SECRET not configured' });
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'unauthorized' });
  }
}

function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
}

// Keep only known languages, as strings.
function cleanCode(c = {}) {
  return Object.fromEntries(LANGS.map(k => [k, typeof c[k] === 'string' ? c[k].slice(0, 20000) : '']));
}

// Older entries stored cpp/js at the top level; this maps them into code.
function present(e) {
  const c = e.code || {};
  return { ...e, code: Object.fromEntries(LANGS.map(k => [k, c[k] ?? e[k] ?? ''])) };
}

const slugify = t => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'section';
async function uniqueSlug(title) {
  const base = slugify(title);
  let slug = base, n = 2;
  while (await Section.exists({ slug })) slug = `${base}-${n++}`;
  return slug;
}

app.get('/api/health', (req, res) => {
  res.json({ ok: true, db: mongoose.connection.readyState === 1 });
});

app.get('/api/settings', async (req, res) => {
  const doc = await Setting.findOne({ key: 'ui' }).lean();
  res.json({
    langOrder: normalizeLangOrder(doc?.langOrder),
    hiddenLangs: normalizeHiddenLangs(doc?.hiddenLangs),
  });
});

app.put('/api/settings', auth, async (req, res) => {
  const langOrder = normalizeLangOrder(req.body?.langOrder);
  const hiddenLangs = normalizeHiddenLangs(req.body?.hiddenLangs);
  const doc = await Setting.findOneAndUpdate(
    { key: 'ui' },
    { $set: { langOrder, hiddenLangs } },
    { upsert: true, new: true, lean: true }
  );
  res.json({ langOrder: doc.langOrder, hiddenLangs: doc.hiddenLangs });
});

app.post('/api/login', (req, res) => {
  if (!process.env.ADMIN_USER || !process.env.ADMIN_PASSWORD || !process.env.JWT_SECRET) {
    return res.status(500).json({ error: 'Server auth not configured' });
  }
  const { username = '', password = '' } = req.body || {};
  const ok = safeEq(username, process.env.ADMIN_USER) && safeEq(password, process.env.ADMIN_PASSWORD);
  if (!ok) return res.status(401).json({ error: 'Wrong username or password' });
  res.json({ token: jwt.sign({ sub: username }, process.env.JWT_SECRET, { expiresIn: '7d' }) });
});

app.get('/api/sections', async (req, res) => {
  const [sections, entries] = await Promise.all([
    Section.find().sort({ order: 1 }).lean(),
    Entry.find().sort({ order: 1, createdAt: 1 }).lean(),
  ]);
  res.json(sections.map(s => ({
    ...s,
    entries: entries.filter(e => e.section === s.slug).map(present),
  })));
});

// Reorder routes must come before the /:id routes.
app.put('/api/sections/reorder', auth, async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
  if (ids.length) {
    await Section.bulkWrite(ids.map((id, i) => ({ updateOne: { filter: { _id: id }, update: { $set: { order: i } } } })));
  }
  res.json({ ok: true });
});

app.put('/api/entries/reorder', auth, async (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (items.length) {
    await Entry.bulkWrite(items.map(({ id, section, order }) => ({
      updateOne: { filter: { _id: id }, update: { $set: { section, order } } },
    })));
  }
  res.json({ ok: true });
});

app.post('/api/sections', auth, async (req, res) => {
  const title = String(req.body?.title || '').trim();
  if (!title) return res.status(400).json({ error: 'Title is required' });
  const slug = await uniqueSlug(title);
  const order = await Section.countDocuments();
  res.status(201).json(await Section.create({ slug, title, order }));
});

app.put('/api/sections/:id', auth, async (req, res) => {
  const s = await Section.findByIdAndUpdate(req.params.id, pick(req.body || {}, ['title']), { new: true, runValidators: true });
  if (!s) return res.status(404).json({ error: 'Section not found' });
  res.json(s);
});

app.delete('/api/sections/:id', auth, async (req, res) => {
  const s = await Section.findByIdAndDelete(req.params.id);
  if (!s) return res.status(404).json({ error: 'Section not found' });
  await Entry.deleteMany({ section: s.slug });
  res.json({ ok: true });
});

app.post('/api/entries', auth, async (req, res) => {
  const b = req.body || {};
  const order = await Entry.countDocuments({ section: b.section });
  const e = await Entry.create({
    section: b.section,
    title: b.title || '',
    note: b.note || '',
    code: cleanCode(b.code),
    order,
  });
  res.status(201).json(present(e.toObject()));
});

app.put('/api/entries/:id', auth, async (req, res) => {
  const b = req.body || {};
  const update = pick(b, ['title', 'note']);
  if (b.code) update.code = cleanCode(b.code);
  const e = await Entry.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true }).lean();
  if (!e) return res.status(404).json({ error: 'Entry not found' });
  res.json(present(e));
});

app.delete('/api/entries/:id', auth, async (req, res) => {
  const e = await Entry.findByIdAndDelete(req.params.id);
  if (!e) return res.status(404).json({ error: 'Entry not found' });
  res.json({ ok: true });
});

const SEED = require('./seed-data');

async function seed() {
  for (const [i, s] of SEED.entries()) {
    await Section.create({ slug: s.slug, title: s.title, order: i });
    for (const [j, e] of (s.entries || []).entries()) {
      await Entry.create({
        section: s.slug,
        title: e.title,
        note: e.note || '',
        code: cleanCode(e),
        order: j,
      });
    }
  }
}

app.use((err, req, res, next) => {
  console.error(err);
  const status = err.name === 'ValidationError' || err.name === 'CastError' || err.code === 11000 ? 400 : 500;
  res.status(status).json({ error: err.message || 'Internal server error' });
});

const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
if (!mongoUri) {
  console.error('Missing MONGODB_URI environment variable');
  process.exit(1);
}

mongoose.connect(mongoUri, {
  ...(process.env.MONGODB_DB_NAME ? { dbName: process.env.MONGODB_DB_NAME } : {}),
}).then(async () => {
  if (!(await Section.countDocuments())) await seed();
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log('Running on port', port));
}).catch(err => {
  console.error('Mongo connection failed:', err.message);
  process.exit(1);
});
