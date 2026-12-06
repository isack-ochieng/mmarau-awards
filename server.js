import { createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { access } from "node:fs/promises";
import { createServer as httpCreateServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient, ObjectId } from "mongodb";

const root = path.dirname(fileURLToPath(import.meta.url));
const publicRoot = path.join(root, "public");
const maxBodyBytes = 16 * 1024;
const categories = [
  { id: "influential", title: "Most Influential Student", description: "For the student whose ideas and actions make a lasting difference." },
  { id: "lecturer", title: "Best Lecturer", description: "Recognising a lecturer who makes learning inspiring and meaningful." },
  { id: "popular", title: "Most Popular Student", description: "For someone whose warmth and spirit bring the campus together." },
  { id: "leader", title: "Best Student Leader", description: "Celebrating thoughtful leadership and service to fellow students." },
  { id: "club", title: "Best Club or Society", description: "For the student community making campus life more vibrant." },
  { id: "support", title: "Most Supportive Staff Member", description: "Recognising a staff member who goes the extra mile for students." },
  { id: "sports", title: "Sports Personality of the Year", description: "For dedication, sportsmanship, and campus pride." },
  { id: "rising-star", title: "Rising Star", description: "A new face already making a remarkable impact." }
];

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml"
};

function getSettings(env = process.env) {
  const allowedPhases = new Set(["draft", "nominations", "voting", "closed"]);
  const configuredPhase = env.AWARDS_PHASE?.toLowerCase();
  return {
    phase: allowedPhases.has(configuredPhase) ? configuredPhase : (env.MONGODB_URI ? "draft" : "nominations"),
    electionId: env.AWARDS_ELECTION_ID || "mmu-awards-2026",
    emailDomain: env.VOTER_EMAIL_DOMAIN?.trim().toLowerCase().replace(/^@/, "") || "",
    voterHashSecret: env.VOTER_HASH_SECRET || "",
    adminToken: env.AWARDS_ADMIN_TOKEN || ""
  };
}

function sendJson(response, status, body) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

function applySecurityHeaders(response) {
  response.setHeader("x-content-type-options", "nosniff");
  response.setHeader("referrer-policy", "no-referrer");
  response.setHeader("x-frame-options", "DENY");
  response.setHeader("content-security-policy", "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
}

async function readJson(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBodyBytes) {
      const error = new Error("Request body is too large.");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Please send valid JSON.");
    error.status = 400;
    throw error;
  }
}

function requireText(value, label, maxLength) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw Object.assign(new Error(`${label} is required and must be ${maxLength} characters or fewer.`), { status: 400 });
  }
  return value.trim();
}

function adminAuthorized(request, token) {
  if (!token) return false;
  const supplied = request.headers.authorization?.replace(/^Bearer\s+/i, "") || "";
  const expectedBuffer = Buffer.from(token);
  const suppliedBuffer = Buffer.from(supplied);
  return suppliedBuffer.length === expectedBuffer.length && timingSafeEqual(suppliedBuffer, expectedBuffer);
}

function mapNomination(nomination) {
  return {
    id: nomination._id?.toString() || nomination.id,
    category: nomination.category,
    name: nomination.name,
    affiliation: nomination.affiliation,
    reason: nomination.reason,
    status: nomination.status
  };
}

export function createApp({ database = null, mongoClient = null, settings = getSettings() } = {}) {
  const preview = { nominations: [], ballots: [], voterHashes: new Set() };

  async function approvedNominations() {
    const entries = database
      ? await database.collection("nominations").find({ status: "approved" }).sort({ name: 1 }).toArray()
      : preview.nominations.filter((entry) => entry.status === "approved");
    return entries.map(mapNomination);
  }

  async function addNomination(entry) {
    if (database) return database.collection("nominations").insertOne(entry);
    const nomination = { ...entry, id: randomUUID() };
    preview.nominations.push(nomination);
    return { insertedId: nomination.id };
  }

  async function getResults() {
    const ballots = database
      ? await database.collection("ballots").find({ electionId: settings.electionId }, { projection: { choices: 1 } }).toArray()
      : preview.ballots;
    const totals = new Map();
    for (const ballot of ballots) {
      for (const choice of ballot.choices) totals.set(choice.nomineeId, (totals.get(choice.nomineeId) || 0) + 1);
    }
    return (await approvedNominations())
      .map((nominee) => ({ ...nominee, votes: totals.get(nominee.id) || 0 }))
      .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
  }

  async function handleApi(request, response, url) {
    const { pathname } = url;
    if (request.method === "GET" && pathname === "/api/state") {
      const nominees = await approvedNominations();
      return sendJson(response, 200, {
        phase: settings.phase,
        categories,
        nominees,
        storageMode: database ? "mongodb" : "preview",
        emailDomain: settings.emailDomain,
        votingReady: Boolean(settings.emailDomain && (!database || settings.voterHashSecret.length >= 32))
      });
    }

    if (request.method === "POST" && pathname === "/api/nominations") {
      if (settings.phase !== "nominations") return sendJson(response, 409, { error: "Nominations are not open right now." });
      const body = await readJson(request);
      const category = categories.find((item) => item.id === body.category);
      if (!category) return sendJson(response, 400, { error: "Choose a valid award category." });
      if (body.consent !== true) return sendJson(response, 400, { error: "Please confirm the nominee has agreed to be considered." });
      const entry = {
        category: category.id,
        name: requireText(body.name, "Nominee name", 80),
        affiliation: requireText(body.affiliation, "Campus role or group", 80),
        reason: requireText(body.reason, "Nomination reason", 500),
        status: "pending",
        submittedAt: new Date()
      };
      await addNomination(entry);
      return sendJson(response, 201, { message: "Nomination received for staff review." });
    }

    if (request.method === "POST" && pathname === "/api/votes") {
      if (settings.phase !== "voting") return sendJson(response, 409, { error: "Voting is not open right now." });
      if (!settings.emailDomain) return sendJson(response, 503, { error: "Voting is not configured for an eligible campus email domain yet." });
      if (database && settings.voterHashSecret.length < 32) return sendJson(response, 503, { error: "Voting is not configured yet. Please contact the awards team." });
      const body = await readJson(request);
      const email = requireText(body.email, "Campus email", 254).toLowerCase();
      const emailPattern = /^[^\s@]+@[^\s@]+$/;
      if (!emailPattern.test(email) || email.split("@")[1] !== settings.emailDomain) {
        return sendJson(response, 400, { error: `Use your @${settings.emailDomain} campus email address.` });
      }
      if (!Array.isArray(body.choices) || body.choices.length < 1 || body.choices.length > categories.length) {
        return sendJson(response, 400, { error: "Choose at least one nominee before submitting your ballot." });
      }
      const nominees = await approvedNominations();
      const nomineeById = new Map(nominees.map((nominee) => [nominee.id, nominee]));
      const seenCategories = new Set();
      const choices = body.choices.map((choice) => {
        const nominee = nomineeById.get(choice?.nomineeId);
        if (!nominee || !categories.some((category) => category.id === choice?.category && category.id === nominee.category)) {
          throw Object.assign(new Error("Choose an approved nominee for each selected category."), { status: 400 });
        }
        if (seenCategories.has(choice.category)) {
          throw Object.assign(new Error("Choose only one nominee in each category."), { status: 400 });
        }
        seenCategories.add(choice.category);
        return { category: choice.category, nomineeId: nominee.id };
      });
      const voterHash = createHmac("sha256", settings.voterHashSecret || "preview-only")
        .update(`${settings.electionId}:${email}`)
        .digest("hex");
      const ballot = { electionId: settings.electionId, choices, submittedAt: new Date() };
      if (database) {
        const session = mongoClient.startSession();
        try {
          await session.withTransaction(async () => {
            await database.collection("voterReceipts").insertOne({
              electionId: settings.electionId,
              voterHash,
              redeemedAt: new Date()
            }, { session });
            await database.collection("ballots").insertOne(ballot, { session });
          });
        } catch (error) {
          if (error.code === 11000) return sendJson(response, 409, { error: "A ballot has already been submitted for this campus email." });
          throw error;
        } finally {
          await session.endSession();
        }
      } else {
        if (preview.voterHashes.has(voterHash)) return sendJson(response, 409, { error: "A ballot has already been submitted for this campus email." });
        preview.voterHashes.add(voterHash);
        preview.ballots.push(ballot);
      }
      return sendJson(response, 201, { message: "Your ballot has been recorded. Thank you for celebrating campus excellence." });
    }

    if (request.method === "GET" && pathname === "/api/results") {
      if (settings.phase !== "closed") return sendJson(response, 403, { error: "Results will be shared after voting closes." });
      return sendJson(response, 200, { results: await getResults() });
    }

    if (pathname === "/api/admin/nominations" && request.method === "GET") {
      if (!adminAuthorized(request, settings.adminToken)) return sendJson(response, 401, { error: "Staff access required." });
      const filter = url.searchParams.get("status") || "pending";
      if (!["pending", "approved"].includes(filter)) return sendJson(response, 400, { error: "Invalid nomination status." });
      const entries = database
        ? await database.collection("nominations").find({ status: filter }).sort({ submittedAt: 1 }).toArray()
        : preview.nominations.filter((entry) => entry.status === filter);
      return sendJson(response, 200, { nominations: entries.map(mapNomination) });
    }

    const approveMatch = pathname.match(/^\/api\/admin\/nominations\/([a-f\d-]+)\/approve$/i);
    if (request.method === "POST" && approveMatch) {
      if (!adminAuthorized(request, settings.adminToken)) return sendJson(response, 401, { error: "Staff access required." });
      const id = approveMatch[1];
      if (database) {
        if (!ObjectId.isValid(id)) return sendJson(response, 404, { error: "Nomination not found." });
        const result = await database.collection("nominations").updateOne(
          { _id: new ObjectId(id), status: "pending" },
          { $set: { status: "approved", reviewedAt: new Date() } }
        );
        if (!result.modifiedCount) return sendJson(response, 404, { error: "Pending nomination not found." });
      } else {
        const entry = preview.nominations.find((item) => item.id === id && item.status === "pending");
        if (!entry) return sendJson(response, 404, { error: "Pending nomination not found." });
        entry.status = "approved";
      }
      return sendJson(response, 200, { message: "Nomination approved." });
    }

    return sendJson(response, 404, { error: "Not found." });
  }

  async function serveStatic(response, pathname) {
    const requested = pathname === "/" ? "index.html" : decodeURIComponent(pathname.slice(1));
    const file = path.resolve(publicRoot, requested);
    if (!file.startsWith(`${publicRoot}${path.sep}`)) {
      response.writeHead(404);
      return response.end("Not found");
    }
    try {
      await access(file);
    } catch {
      response.writeHead(404);
      return response.end("Not found");
    }
    response.writeHead(200, {
      "content-type": mimeTypes[path.extname(file)] || "application/octet-stream",
      "cache-control": "no-cache"
    });
    createReadStream(file).pipe(response);
  }

  return httpCreateServer(async (request, response) => {
    applySecurityHeaders(response);
    try {
      const url = new URL(request.url, "http://localhost");
      if (url.pathname.startsWith("/api/")) await handleApi(request, response, url);
      else if (request.method === "GET" || request.method === "HEAD") await serveStatic(response, url.pathname);
      else sendJson(response, 405, { error: "Method not allowed." });
    } catch (error) {
      if (!response.headersSent) sendJson(response, error.status || 500, { error: error.status ? error.message : "Something went wrong. Please try again." });
      else response.destroy();
    }
  });
}

export async function connectToMongo(uri) {
  const client = new MongoClient(uri);
  await client.connect();
  const database = client.db(process.env.MONGODB_DATABASE || "mmu_awards");
  await Promise.all([
    database.collection("nominations").createIndex({ status: 1, category: 1 }),
    database.collection("voterReceipts").createIndex({ electionId: 1, voterHash: 1 }, { unique: true }),
    database.collection("ballots").createIndex({ electionId: 1 })
  ]);
  return { client, database };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const settings = getSettings();
  let database = null;
  let mongoClient = null;
  if (process.env.MONGODB_URI) {
    try {
      ({ database, client: mongoClient } = await connectToMongo(process.env.MONGODB_URI));
    } catch (error) {
      console.error("Could not connect to MongoDB:", error.message);
      process.exit(1);
    }
  } else {
    console.warn("MONGODB_URI is not set. Running in preview mode; data is temporary.");
  }
  const server = createApp({ database, mongoClient, settings });
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, "0.0.0.0", () => console.log(`MMU Awards listening on ${port} (${database ? "MongoDB" : "preview"} mode)`));
}
