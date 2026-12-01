// scripts/reseed.js – wipes and re-seeds the Rosetta DB using shared seed-data.js
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const SECTIONS = require('../seed-data');

const LANGS = ['cpp', 'java', 'js', 'python', 'go'];

const Section = mongoose.model('Section', new mongoose.Schema({
  slug:  { type: String, unique: true, required: true },
  title: { type: String, required: true },
  order: { type: Number, default: 0 },
}));

const Entry = mongoose.model('Entry', new mongoose.Schema({
  section: { type: String, required: true, index: true },
  title:   { type: String, default: '' },
  note:    { type: String, default: '' },
  code:    Object.fromEntries(LANGS.map(k => [k, { type: String, default: '' }])),
  order:   { type: Number, default: 0 },
}, { timestamps: true }));

function cleanCode(obj) {
  return Object.fromEntries(LANGS.map(k => [k, obj[k] || '']));
}

async function run() {
  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) { console.error('MONGODB_URI missing'); process.exit(1); }

  await mongoose.connect(mongoUri, { dbName: process.env.MONGODB_DB_NAME || 'rosetta' });
  console.log('Connected to MongoDB');

  await Promise.all([Section.deleteMany({}), Entry.deleteMany({})]);
  console.log('Wiped existing sections & entries');

  let totalEntries = 0;
  for (const [i, sec] of SECTIONS.entries()) {
    await Section.create({ slug: sec.slug, title: sec.title, order: i });
    for (const [j, e] of (sec.entries || []).entries()) {
      await Entry.create({
        section: sec.slug,
        title:   e.title,
        note:    e.note || '',
        code:    cleanCode(e),
        order:   j,
      });
      totalEntries++;
    }
    console.log(`  ✓ ${sec.title} (${sec.entries.length} entries)`);
  }

  console.log(`\nDone. ${SECTIONS.length} sections, ${totalEntries} entries seeded.`);
  await mongoose.disconnect();
}

run().catch(err => { console.error(err); process.exit(1); });
