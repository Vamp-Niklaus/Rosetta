import { MongoClient } from "mongodb";
import SEED from "../seed-data.js";

const LANGS = ["cpp", "java", "js", "python", "go"];

let client = null;
let db = null;

export function getDb() {
  if (!db) throw new Error("Database not initialized");
  return db;
}

export async function connectDb() {
  if (db) return db;
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error("Missing MONGODB_URI environment variable");

  const dbName = process.env.MONGODB_DB_NAME || "rosetta";
  client = new MongoClient(uri);
  await client.connect();
  db = client.db(dbName);

  // Ensure indexes (ignore conflicts if already created)
  await Promise.all([
    db.collection("users").createIndex({ email: 1 }, { unique: true }).catch(() => {}),
    db.collection("problems").createIndex({ user_id: 1, category: 1 }).catch(() => {}),
    db.collection("folders").createIndex({ user_id: 1, parent_id: 1 }).catch(() => {}),
    db.collection("file_items").createIndex({ user_id: 1, folder_id: 1 }).catch(() => {}),
    db.collection("vault_rows").createIndex({ user_id: 1 }).catch(() => {}),
    db.collection("journal_entries").createIndex({ user_id: 1, date: 1 }, { unique: true }).catch(() => {}),
    db.collection("rosetta_sections").createIndex({ slug: 1 }, { unique: true }).catch(() => {}),
    db.collection("rosetta_entries").createIndex({ section: 1 }).catch(() => {}),
  ]);

  // Seed Rosetta sections & entries if empty
  const count = await db.collection("rosetta_sections").countDocuments();
  if (count === 0) {
    const now = new Date();
    for (const [i, s] of SEED.entries()) {
      await db.collection("rosetta_sections").insertOne({
        slug: s.slug,
        title: s.title,
        order: i,
      });
      const entryDocs = (s.entries || []).map((e, j) => ({
        section: s.slug,
        title: e.title || "",
        note: e.note || "",
        code: Object.fromEntries(LANGS.map((k) => [k, e[k] || ""])),
        order: j,
        createdAt: now,
        updatedAt: now,
      }));
      if (entryDocs.length) {
        await db.collection("rosetta_entries").insertMany(entryDocs);
      }
    }
    console.log(`Seeded ${SEED.length} Rosetta sections`);
  }

  return db;
}
