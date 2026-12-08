import { MongoClient } from "mongodb";
import { readFile } from "node:fs/promises";

const uri = process.env.MONGODB_URI;
if (!uri || !/^mongodb(\+srv)?:\/\//i.test(uri)) {
  throw new Error("Set a valid MONGODB_URI before running the MongoDB seed.");
}

const [categories, election] = await Promise.all([
  readFile(new URL("../data/award-categories.json", import.meta.url), "utf8").then(JSON.parse),
  readFile(new URL("../data/election.json", import.meta.url), "utf8").then(JSON.parse)
]);
const databaseName = process.env.MONGODB_DATABASE || election.databaseName;
const electionId = process.env.AWARDS_ELECTION_ID || election.electionId;
const phase = process.env.AWARDS_PHASE || election.defaultPhase;
if (!["draft", "nominations", "voting", "closed"].includes(phase)) {
  throw new Error("AWARDS_PHASE must be draft, nominations, voting, or closed.");
}

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 12000 });
try {
  await client.connect();
  const db = client.db(databaseName);
  const now = new Date();

  await Promise.all([
    db.collection("nominations").createIndex({ electionId: 1, status: 1, submittedAt: 1 }),
    db.collection("nominations").createIndex({ electionId: 1, category: 1 }),
    db.collection("voterTokens").createIndex({ electionId: 1, tokenHash: 1 }, { unique: true }),
    db.collection("voterTokens").createIndex({ electionId: 1, redeemedAt: 1 }),
    db.collection("ballots").createIndex({ electionId: 1, submittedAt: 1 }),
    db.collection("categories").createIndex({ electionId: 1, categoryId: 1 }, { unique: true }),
    db.collection("adminEvents").createIndex({ electionId: 1, createdAt: -1 }),
    db.collection("payments").createIndex({ paymentId: 1 }, { unique: true }),
    db.collection("payments").createIndex({ idempotencyKey: 1 }, { unique: true, sparse: true }),
    db.collection("payments").createIndex({ checkoutRequestId: 1 }, { unique: true, sparse: true }),
    db.collection("payments").createIndex({ mpesaReceiptNumber: 1 }, { unique: true, sparse: true }),
    db.collection("payments").createIndex({ electionId: 1, status: 1, createdAt: -1 }),
    db.collection("payments").createIndex({ electionId: 1, phoneNumber: 1, status: 1, createdAt: -1 }),
    db.collection("votePurchases").createIndex({ paymentId: 1 }, { unique: true }),
    db.collection("votePurchases").createIndex({ electionId: 1, nomineeId: 1 })
  ]);

  await db.collection("elections").updateOne(
    { _id: electionId },
    {
      $setOnInsert: {
        title: election.title,
        phase,
        createdAt: now,
        updatedAt: now
      }
    },
    { upsert: true }
  );

  const operations = categories.map((category) => ({
    updateOne: {
      filter: { electionId, categoryId: category.id },
      update: {
        $set: {
          title: category.title,
          description: category.description,
          symbol: category.symbol,
          sortOrder: category.sortOrder,
          active: true,
          updatedAt: now
        },
        $setOnInsert: { electionId, categoryId: category.id, createdAt: now }
      },
      upsert: true
    }
  }));
  if (operations.length) await db.collection("categories").bulkWrite(operations);

  console.log("MongoDB seed completed.");
  console.log("Database: " + databaseName);
  console.log("Election: " + electionId);
  console.log("Categories configured: " + categories.length);
  console.log("Current election phase was preserved if this election already existed.");
} finally {
  await client.close();
}
