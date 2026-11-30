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

const SEED = [
  { slug: 'io', title: 'Input / Output', entries: [
    { title: 'Print a line', note: 'endl adds a newline and flushes. console.log already adds the newline.',
      cpp: 'cout << "Hello" << endl;', java: 'System.out.println("Hello");',
      js: 'console.log("Hello");', python: 'print("Hello")', go: 'fmt.Println("Hello")' },
    { title: 'Read a number', note: 'Browser uses prompt(). In Node, read stdin with the readline module.',
      cpp: 'int n;\ncin >> n;', js: 'const n = Number(prompt());' },
  ]},
  { slug: 'loops', title: 'Loops', entries: [
    { title: 'for loop', note: 'Same shape in all of them. Use let, not var, in JavaScript.',
      cpp: 'for (int i = 0; i < n; i++) {\n  cout << i;\n}',
      java: 'for (int i = 0; i < n; i++) {\n  System.out.println(i);\n}',
      js: 'for (let i = 0; i < n; i++) {\n  console.log(i);\n}',
      python: 'for i in range(n):\n    print(i)',
      go: 'for i := 0; i < n; i++ {\n    fmt.Println(i)\n}' },
    { title: 'Range-for', cpp: 'for (int x : v) cout << x;', js: 'for (const x of v) console.log(x);' },
  ]},
  { slug: 'dsa', title: 'DSA: vector & map', entries: [
    { title: 'vector', cpp: 'vector<int> v;\nv.push_back(5);\nint s = v.size();', js: 'const v = [];\nv.push(5);\nconst s = v.length;' },
    { title: 'map', cpp: 'map<string,int> m;\nm["a"] = 1;', js: 'const m = new Map();\nm.set("a", 1);',
      note: 'unordered_map maps to Map as well. Plain objects work for simple cases.' },
  ]},
  { slug: 'dp', title: 'Dynamic Programming', entries: [] },
  { slug: 'graphs', title: 'Graphs', entries: [] },
  { slug: 'bits', title: 'Bit Manipulation', entries: [
    { title: 'Get bit i', cpp: 'int bit = (n >> i) & 1;', js: 'const bit = (n >> i) & 1;',
      note: 'JS bitwise ops are 32-bit signed. Use BigInt for 64-bit values.' },
  ]},
  { slug: 'linked', title: 'Pointers & Linked Lists', entries: [
    { title: 'Node', cpp: 'struct Node { int val; Node* next; };\nNode* head = nullptr;',
      js: 'class Node {\n  constructor(val) { this.val = val; this.next = null; }\n}\nlet head = null;',
      note: 'JS has no raw pointers. Object references play that role.' },
  ]},
];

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
