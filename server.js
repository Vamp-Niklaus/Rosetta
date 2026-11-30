require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const path = require('path');

const app = express();
app.use(express.json({ limit: '200kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const Section = mongoose.model('Section', new mongoose.Schema({
  slug: { type: String, unique: true, required: true },
  title: { type: String, required: true },
  order: { type: Number, default: 0 },
}));

const Entry = mongoose.model('Entry', new mongoose.Schema({
  section: { type: String, required: true, index: true },
  title: { type: String, default: '' },
  cpp: { type: String, default: '' },
  js: { type: String, default: '' },
  note: { type: String, default: '' },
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
  const token = jwt.sign({ sub: username }, process.env.JWT_SECRET, { expiresIn: '7d' });
  res.json({ token });
});

app.get('/api/sections', async (req, res) => {
  const [sections, entries] = await Promise.all([
    Section.find().sort({ order: 1 }).lean(),
    Entry.find().sort({ order: 1, createdAt: 1 }).lean(),
  ]);
  res.json(sections.map(s => ({ ...s, entries: entries.filter(e => e.section === s.slug) })));
});

app.post('/api/sections', auth, async (req, res) => {
  const s = await Section.create(pick(req.body, ['slug', 'title', 'order']));
  res.status(201).json(s);
});

app.post('/api/entries', auth, async (req, res) => {
  const e = await Entry.create(pick(req.body, ['section', 'title', 'cpp', 'js', 'note', 'order']));
  res.status(201).json(e);
});

app.put('/api/entries/:id', auth, async (req, res) => {
  const e = await Entry.findByIdAndUpdate(req.params.id, pick(req.body, ['title', 'cpp', 'js', 'note', 'order']), { new: true });
  if (!e) return res.status(404).json({ error: 'Entry not found' });
  res.json(e);
});

app.delete('/api/entries/:id', auth, async (req, res) => {
  const e = await Entry.findByIdAndDelete(req.params.id);
  if (!e) return res.status(404).json({ error: 'Entry not found' });
  res.json({ ok: true });
});

const SEED = [
  { slug: 'io', title: 'Input / Output', entries: [
    { title: 'Print a line', cpp: 'cout << "Hello" << endl;', js: 'console.log("Hello");',
      note: 'endl adds a newline and flushes. console.log already adds the newline.' },
    { title: 'Read a number', cpp: 'int n;\ncin >> n;', js: 'const n = Number(prompt());',
      note: 'Browser uses prompt(). In Node, read stdin with the readline module.' },
  ]},
  { slug: 'loops', title: 'Loops', entries: [
    { title: 'for loop', cpp: 'for (int i = 0; i < n; i++) {\n  cout << i;\n}', js: 'for (let i = 0; i < n; i++) {\n  console.log(i);\n}',
      note: 'Same shape. Use let, not var.' },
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
    { title: 'Node', cpp: 'struct Node { int val; Node* next; };\nNode* head = nullptr;', js: 'class Node {\n  constructor(val) { this.val = val; this.next = null; }\n}\nlet head = null;',
      note: 'JS has no raw pointers. Object references play that role.' },
  ]},
];

async function seed() {
  for (const [i, s] of SEED.entries()) {
    await Section.create({ slug: s.slug, title: s.title, order: i });
    for (const [j, e] of (s.entries || []).entries()) {
      await Entry.create({ ...e, section: s.slug, order: j });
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
