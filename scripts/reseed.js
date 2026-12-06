// scripts/reseed.js – wipes and re-seeds Rosetta syntax sections & entries into rosetta_sections / rosetta_entries
import "dotenv/config";
import { MongoClient } from "mongodb";
import SECTIONS from "../seed-data.js";

const LANGS = ["cpp", "java", "js", "python", "go"];

async function run() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) {
    console.error("MONGODB_URI missing");
    process.exit(1);
  }
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(process.env.MONGODB_DB_NAME || "rosetta");

  await Promise.all([
    db.collection("rosetta_sections").deleteMany({}),
    db.collection("rosetta_entries").deleteMany({}),
  ]);

  let totalEntries = 0;
  const now = new Date();
  for (const [i, sec] of SECTIONS.entries()) {
    await db.collection("rosetta_sections").insertOne({ slug: sec.slug, title: sec.title, order: i });
    const docs = (sec.entries || []).map((e, j) => ({
      section: sec.slug,
      title: e.title || "",
      note: e.note || "",
      code: Object.fromEntries(LANGS.map((k) => [k, e[k] || ""])),
      order: j,
      createdAt: now,
      updatedAt: now,
    }));
    if (docs.length) await db.collection("rosetta_entries").insertMany(docs);
    totalEntries += docs.length;
    console.log(`  ✓ ${sec.title} (${docs.length} entries)`);
  }

  console.log(`\nDone. ${SECTIONS.length} sections, ${totalEntries} entries seeded.`);
  await client.close();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
