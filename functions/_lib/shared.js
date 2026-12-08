import { Buffer } from "node:buffer";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { MongoClient, ObjectId } from "mongodb";

export const ELECTION_DEFAULTS = {
  electionId: "mmu-awards-2026",
  databaseName: "mmu_awards",
  title: "MMU Awards",
  defaultPhase: "draft"
};

export const CATEGORIES = [
  { id: "influential", title: "Most Influential Student", description: "For the student whose ideas, initiative and actions leave a lasting mark on campus.", symbol: "✦", sortOrder: 1 },
  { id: "lecturer", title: "Best Lecturer", description: "For the lecturer who makes learning meaningful, challenging and inspiring.", symbol: "✧", sortOrder: 2 },
  { id: "popular", title: "Most Popular Student", description: "Celebrating the student whose warmth and spirit bring the campus community together.", symbol: "◈", sortOrder: 3 },
  { id: "leader", title: "Best Student Leader", description: "For thoughtful leadership, representation and service to fellow students.", symbol: "✥", sortOrder: 4 },
  { id: "club", title: "Best Club or Society", description: "Recognising the community that makes student life more vibrant and connected.", symbol: "✺", sortOrder: 5 },
  { id: "support", title: "Most Supportive Staff Member", description: "For the staff member whose care and dedication make a real difference.", symbol: "❋", sortOrder: 6 },
  { id: "sports", title: "Sports Personality of the Year", description: "Celebrating discipline, sportsmanship and pride in representing the university.", symbol: "✪", sortOrder: 7 },
  { id: "rising-star", title: "Rising Star", description: "For a new voice already making an exceptional contribution to campus life.", symbol: "✷", sortOrder: 8 },
  { id: "fashionista", title: "Fashionista of the Year", description: "Recognising a distinctive personal style, creativity and confidence in campus fashion.", symbol: "✧", sortOrder: 9 },
  { id: "content-creator", title: "Content Creator of the Year", description: "For the creator whose original digital work informs, entertains or connects the campus community.", symbol: "✦", sortOrder: 10 },
  { id: "most-impactful-club", title: "Most Impactful Club", description: "Celebrating the club or society creating meaningful, visible change across the university community.", symbol: "✥", sortOrder: 11 },
  { id: "student-innovator", title: "Student Innovator of the Year", description: "Celebrating a student who turns original ideas into practical solutions for campus or society.", symbol: "✧", sortOrder: 12 },
  { id: "student-entrepreneur", title: "Student Entrepreneur of the Year", description: "Recognising a student building a venture, creating value and showing initiative through enterprise.", symbol: "◈", sortOrder: 13 }
];

export const ALLOWED_PHASES = new Set(["draft", "nominations", "voting", "closed"]);
export const VOTE_PRICE_KES = 10;
export const MAX_VOTES_PER_PURCHASE = 100;

export function settingsFromEnv(env) {
  const configuredPhase = String(env.AWARDS_PHASE || "").toLowerCase();
  return {
    electionId: env.AWARDS_ELECTION_ID || ELECTION_DEFAULTS.electionId,
    databaseName: env.MONGODB_DATABASE || ELECTION_DEFAULTS.databaseName,
    phase: ALLOWED_PHASES.has(configuredPhase) ? configuredPhase : ELECTION_DEFAULTS.defaultPhase,
    publicBaseUrl: String(env.PUBLIC_BASE_URL || "").replace(/\/+$/, ""),
    mpesaEnvironment: env.MPESA_ENVIRONMENT === "sandbox" ? "sandbox" : "production",
    mpesaConsumerKey: env.MPESA_CONSUMER_KEY || "",
    mpesaConsumerSecret: env.MPESA_CONSUMER_SECRET || "",
    mpesaShortcode: env.MPESA_SHORTCODE || "",
    mpesaPasskey: env.MPESA_PASSKEY || "",
    mpesaTransactionType: env.MPESA_TRANSACTION_TYPE === "CustomerBuyGoodsOnline" ? "CustomerBuyGoodsOnline" : "CustomerPayBillOnline",
    mpesaCallbackSecret: env.MPESA_CALLBACK_SECRET || "",
    adminToken: env.AWARDS_ADMIN_TOKEN || ""
  };
}

export async function openDatabase(env) {
  if (!env.MONGODB_URI || !/^mongodb(\+srv)?:\/\//i.test(env.MONGODB_URI)) {
    throw Object.assign(new Error("MongoDB is not configured. Add the MONGODB_URI secret in Cloudflare Pages."), { status: 503 });
  }
  const settings = settingsFromEnv(env);
  const client = new MongoClient(env.MONGODB_URI, {
    appName: "mmu-awards-cloudflare-pages",
    maxPoolSize: 1,
    minPoolSize: 0,
    serverSelectionTimeoutMS: 10000,
    connectTimeoutMS: 10000
  });
  try {
    await client.connect();
    return { client, db: client.db(settings.databaseName), settings };
  } catch (error) {
    await client.close().catch(() => {});
    throw Object.assign(new Error("The awards database is currently unavailable."), { status: 503, cause: error });
  }
}

export function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "x-frame-options": "DENY",
      "permissions-policy": "camera=(), microphone=(), geolocation=()",
      "content-security-policy": "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      ...extraHeaders
    }
  });
}

export function textResponse(body, status = 200, contentType = "text/plain; charset=utf-8", extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      "content-type": contentType,
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "x-frame-options": "DENY",
      "cache-control": "no-store",
      ...extraHeaders
    }
  });
}

export async function readJson(request, limit = 16 * 1024) {
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > limit) throw Object.assign(new Error("Request body is too large."), { status: 413 });
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > limit) throw Object.assign(new Error("Request body is too large."), { status: 413 });
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Expected JSON object.");
    return parsed;
  } catch {
    throw Object.assign(new Error("Please send valid JSON."), { status: 400 });
  }
}

export function requireText(value, label, maxLength) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw Object.assign(new Error(label + " is required and must be " + maxLength + " characters or fewer."), { status: 400 });
  }
  return value.trim();
}

export function normaliseKenyanPhone(value) {
  if (typeof value !== "string") throw Object.assign(new Error("Enter a Kenyan M-PESA phone number."), { status: 400 });
  let phone = value.trim().replace(/[\s()-]/g, "");
  if (phone.startsWith("+")) phone = phone.slice(1);
  if (/^0[17]\d{8}$/.test(phone)) phone = "254" + phone.slice(1);
  if (!/^254[17]\d{8}$/.test(phone)) {
    throw Object.assign(new Error("Use a valid Kenyan number, for example 0712345678 or 254712345678."), { status: 400 });
  }
  return phone;
}

export function darajaTimestamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return values.year + values.month + values.day + values.hour + values.minute + values.second;
}

export function darajaReady(settings) {
  return Boolean(settings.mpesaConsumerKey && settings.mpesaConsumerSecret &&
    settings.mpesaShortcode && settings.mpesaPasskey && String(settings.mpesaCallbackSecret || "").length >= 32 &&
    settings.publicBaseUrl.startsWith("https://"));
}

export function adminAuthorized(request, token) {
  if (!token) return false;
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
  const expectedBuffer = Buffer.from(token);
  const suppliedBuffer = Buffer.from(supplied);
  return suppliedBuffer.length === expectedBuffer.length && timingSafeEqual(suppliedBuffer, expectedBuffer);
}

export function profileImageBuffer(profileImage) {
  if (!profileImage?.data) return null;
  if (Buffer.isBuffer(profileImage.data)) return profileImage.data;
  if (profileImage.data instanceof Uint8Array) return Buffer.from(profileImage.data);
  if (typeof profileImage.data.value === "function") return Buffer.from(profileImage.data.value(true));
  return null;
}

export function parseProfileImage(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || value.length > Math.ceil(900 * 1024 * 4 / 3) + 128) {
    throw Object.assign(new Error("The profile photo must be 900 KB or smaller."), { status: 400 });
  }
  const match = value.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/i);
  if (!match) throw Object.assign(new Error("Upload a JPEG, PNG or WebP profile photo."), { status: 400 });
  const contentType = match[1].toLowerCase();
  const encoded = match[2];
  const data = Buffer.from(encoded, "base64");
  if (!data.length || data.length > 900 * 1024 || data.toString("base64") !== encoded) {
    throw Object.assign(new Error("The profile photo must be a valid image no larger than 900 KB."), { status: 400 });
  }
  const isJpeg = contentType === "image/jpeg" && data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  const isPng = contentType === "image/png" && data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isWebp = contentType === "image/webp" && data.length >= 12 && data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP";
  if (!isJpeg && !isPng && !isWebp) throw Object.assign(new Error("The uploaded file does not match a supported image format."), { status: 400 });
  return { contentType, data, size: data.length, uploadedAt: new Date() };
}

export function mapNomination(nomination) {
  const id = nomination._id?.toString() || nomination.id;
  return {
    id,
    profileImageUrl: profileImageBuffer(nomination.profileImage) ? "/media/nominees/" + encodeURIComponent(id) : null,
    shareUrl: "/nominee/" + encodeURIComponent(id),
    category: nomination.category,
    name: nomination.name,
    affiliation: nomination.affiliation,
    reason: nomination.reason,
    status: nomination.status,
    submittedAt: nomination.submittedAt instanceof Date ? nomination.submittedAt.toISOString() : nomination.submittedAt || null,
    reviewedAt: nomination.reviewedAt instanceof Date ? nomination.reviewedAt.toISOString() : nomination.reviewedAt || null
  };
}

export async function currentPhase(db, settings) {
  const election = await db.collection("elections").findOne({ _id: settings.electionId }, { projection: { phase: 1 } });
  return ALLOWED_PHASES.has(election?.phase) ? election.phase : settings.phase;
}

export async function currentCategories(db, settings) {
  const stored = await db.collection("categories")
    .find({ electionId: settings.electionId, active: { $ne: false } })
    .sort({ sortOrder: 1 })
    .toArray();
  if (stored.length) {
    return stored.map((item) => ({
      id: item.categoryId, title: item.title, description: item.description,
      symbol: item.symbol || "✦", sortOrder: item.sortOrder
    }));
  }
  return CATEGORIES;
}

export async function approvedNominations(db, settings) {
  const entries = await db.collection("nominations")
    .find({ electionId: settings.electionId, status: "approved" })
    .sort({ name: 1 }).toArray();
  return entries.map(mapNomination);
}

export async function recordAdminEvent(db, settings, event, session = undefined) {
  await db.collection("adminEvents").insertOne(
    { electionId: settings.electionId, ...event, createdAt: new Date() },
    session ? { session } : {}
  );
}

export async function findApprovedNominee(db, settings, id) {
  if (!/^([a-f0-9]{24}|[a-f0-9-]{36})$/i.test(id)) return null;
  if (!ObjectId.isValid(id)) return null;
  return db.collection("nominations").findOne({
    _id: new ObjectId(id), electionId: settings.electionId, status: "approved"
  });
}

export async function getResults(db, settings) {
  const purchases = await db.collection("votePurchases")
    .aggregate([
      { $match: { electionId: settings.electionId } },
      { $group: { _id: "$nomineeId", votes: { $sum: "$quantity" } } }
    ]).toArray();
  const totals = new Map(purchases.map((item) => [item._id, item.votes]));
  return (await approvedNominations(db, settings))
    .map((nominee) => ({ ...nominee, votes: totals.get(nominee.id) || 0 }))
    .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
}

export async function adminOverview(db, settings) {
  const phase = await currentPhase(db, settings);
  const [
    pending, approved, rejected, tokensIssued, tokensRedeemed, ballotsSubmitted,
    pendingPayments, paidPayments, reviewPayments, failedPayments, voteTotals
  ] = await Promise.all([
    db.collection("nominations").countDocuments({ electionId: settings.electionId, status: "pending" }),
    db.collection("nominations").countDocuments({ electionId: settings.electionId, status: "approved" }),
    db.collection("nominations").countDocuments({ electionId: settings.electionId, status: "rejected" }),
    db.collection("voterTokens").countDocuments({ electionId: settings.electionId }),
    db.collection("voterTokens").countDocuments({ electionId: settings.electionId, redeemedAt: { $ne: null } }),
    db.collection("ballots").countDocuments({ electionId: settings.electionId }),
    db.collection("payments").countDocuments({ electionId: settings.electionId, status: { $in: ["initiating", "pending"] } }),
    db.collection("payments").countDocuments({ electionId: settings.electionId, status: "paid" }),
    db.collection("payments").countDocuments({ electionId: settings.electionId, status: "review" }),
    db.collection("payments").countDocuments({ electionId: settings.electionId, status: "failed" }),
    db.collection("votePurchases").aggregate([
      { $match: { electionId: settings.electionId } },
      { $group: { _id: null, votes: { $sum: "$quantity" }, revenueKes: { $sum: "$amountKes" } } }
    ]).toArray()
  ]);
  return {
    phase, electionId: settings.electionId, title: ELECTION_DEFAULTS.title,
    summary: {
      pending, approved, rejected, tokensIssued, tokensRedeemed, ballotsSubmitted,
      pendingPayments, paidPayments, reviewPayments, failedPayments,
      paidVotes: voteTotals[0]?.votes || 0, revenueKes: voteTotals[0]?.revenueKes || 0
    }
  };
}
