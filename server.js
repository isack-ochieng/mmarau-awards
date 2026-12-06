import { createHmac, randomBytes, timingSafeEqual, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { createServer as httpCreateServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient, ObjectId } from "mongodb";

const root = path.dirname(fileURLToPath(import.meta.url));
const publicRoot = path.join(root, "public");
const maxBodyBytes = 16 * 1024;
const maxNominationBodyBytes = 1.5 * 1024 * 1024;
const maxProfileImageBytes = 900 * 1024;
const votePriceKes = 10;
const maxVotesPerPurchase = 100;
const allowedPhases = new Set(["draft", "nominations", "voting", "closed"]);
const categories = JSON.parse(await readFile(path.join(root, "data", "award-categories.json"), "utf8"));
const electionDefaults = JSON.parse(await readFile(path.join(root, "data", "election.json"), "utf8"));

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8"
};

export function getSettings(env = process.env) {
  const configuredPhase = env.AWARDS_PHASE?.toLowerCase();
  return {
    phase: allowedPhases.has(configuredPhase) ? configuredPhase : electionDefaults.defaultPhase,
    electionId: env.AWARDS_ELECTION_ID || electionDefaults.electionId,
    databaseName: env.MONGODB_DATABASE || electionDefaults.databaseName || "mmu_awards",
    voterHashSecret: env.VOTER_HASH_SECRET || "",
    adminToken: env.AWARDS_ADMIN_TOKEN || "",
    publicBaseUrl: (env.PUBLIC_BASE_URL || "https://mmarau-awards.onrender.com").replace(/\/+$/, ""),
    mpesaEnvironment: env.MPESA_ENVIRONMENT === "sandbox" ? "sandbox" : "production",
    mpesaConsumerKey: env.MPESA_CONSUMER_KEY || "",
    mpesaConsumerSecret: env.MPESA_CONSUMER_SECRET || "",
    mpesaShortcode: env.MPESA_SHORTCODE || "",
    mpesaPasskey: env.MPESA_PASSKEY || "",
    mpesaTransactionType: env.MPESA_TRANSACTION_TYPE === "CustomerBuyGoodsOnline" ? "CustomerBuyGoodsOnline" : "CustomerPayBillOnline",
    mpesaCallbackSecret: env.MPESA_CALLBACK_SECRET || ""
  };
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  response.end(JSON.stringify(body));
}

function applySecurityHeaders(response) {
  response.setHeader("x-content-type-options", "nosniff");
  response.setHeader("referrer-policy", "strict-origin-when-cross-origin");
  response.setHeader("x-frame-options", "DENY");
  response.setHeader("permissions-policy", "camera=(), microphone=(), geolocation=()");
  response.setHeader(
    "content-security-policy",
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
  );
}

async function readJson(request, limit = maxBodyBytes) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) {
      throw Object.assign(new Error("Request body is too large."), { status: 413 });
    }
    chunks.push(chunk);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Expected a JSON object.");
    return parsed;
  } catch {
    throw Object.assign(new Error("Please send valid JSON."), { status: 400 });
  }
}

function requireText(value, label, maxLength) {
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
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return values.year + values.month + values.day + values.hour + values.minute + values.second;
}

function darajaReady(settings) {
  return Boolean(settings.mpesaConsumerKey && settings.mpesaConsumerSecret &&
    settings.mpesaShortcode && settings.mpesaPasskey && String(settings.mpesaCallbackSecret || "").length >= 32);
}

function adminAuthorized(request, token) {
  if (!token) return false;
  const supplied = request.headers.authorization?.replace(/^Bearer\s+/i, "") || "";
  const expectedBuffer = Buffer.from(token);
  const suppliedBuffer = Buffer.from(supplied);
  return suppliedBuffer.length === expectedBuffer.length && timingSafeEqual(suppliedBuffer, expectedBuffer);
}

function profileImageBuffer(profileImage) {
  if (!profileImage?.data) return null;
  if (Buffer.isBuffer(profileImage.data)) return profileImage.data;
  if (profileImage.data instanceof Uint8Array) return Buffer.from(profileImage.data);
  if (typeof profileImage.data.value === "function") return Buffer.from(profileImage.data.value(true));
  return null;
}

function parseProfileImage(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || value.length > Math.ceil(maxProfileImageBytes * 4 / 3) + 128) {
    throw Object.assign(new Error("The profile photo must be 900 KB or smaller."), { status: 400 });
  }
  const match = value.match(new RegExp("^data:(image/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$", "i"));
  if (!match) throw Object.assign(new Error("Upload a JPEG, PNG or WebP profile photo."), { status: 400 });
  const contentType = match[1].toLowerCase();
  const encoded = match[2];
  const data = Buffer.from(encoded, "base64");
  if (!data.length || data.length > maxProfileImageBytes || data.toString("base64") !== encoded) {
    throw Object.assign(new Error("The profile photo must be a valid image no larger than 900 KB."), { status: 400 });
  }
  const isJpeg = contentType === "image/jpeg" && data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  const isPng = contentType === "image/png" && data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isWebp = contentType === "image/webp" && data.length >= 12 && data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP";
  if (!isJpeg && !isPng && !isWebp) {
    throw Object.assign(new Error("The uploaded file does not match a supported image format."), { status: 400 });
  }
  return { contentType, data, size: data.length, uploadedAt: new Date() };
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function mapNomination(nomination) {
  const id = nomination._id?.toString() || nomination.id;
  const hasProfileImage = Boolean(profileImageBuffer(nomination.profileImage));
  return {
    id,
    profileImageUrl: hasProfileImage ? "/media/nominees/" + encodeURIComponent(id) : null,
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

export function createApp({ database = null, mongoClient = null, settings = getSettings() } = {}) {
  const preview = { nominations: [], ballots: [], voterTokens: new Map(), payments: new Map(), votePurchases: [], events: [] };
  let cachedMpesaToken = "";
  let cachedMpesaTokenExpiresAt = 0;

  async function currentPhase() {
    if (!database) return settings.phase;
    const election = await database.collection("elections").findOne({ _id: settings.electionId }, { projection: { phase: 1 } });
    return allowedPhases.has(election?.phase) ? election.phase : settings.phase;
  }

  async function currentCategories() {
    if (database) {
      const stored = await database.collection("categories")
        .find({ electionId: settings.electionId, active: { $ne: false } })
        .sort({ sortOrder: 1 })
        .toArray();
      if (stored.length) {
        return stored.map((item) => ({
          id: item.categoryId,
          title: item.title,
          description: item.description,
          symbol: item.symbol || "✦",
          sortOrder: item.sortOrder
        }));
      }
    }
    return categories;
  }

  function hashVoterToken(token) {
    return createHmac("sha256", settings.voterHashSecret || "preview-only")
      .update(settings.electionId + ":" + token)
      .digest("hex");
  }

  async function approvedNominations() {
    const entries = database
      ? await database.collection("nominations").find({ electionId: settings.electionId, status: "approved" }).sort({ name: 1 }).toArray()
      : preview.nominations.filter((entry) => entry.electionId === settings.electionId && entry.status === "approved");
    return entries.map(mapNomination);
  }

  async function addNomination(entry) {
    if (database) return database.collection("nominations").insertOne(entry);
    const nomination = { ...entry, id: randomUUID() };
    preview.nominations.push(nomination);
    return { insertedId: nomination.id };
  }

  async function getResults() {
    const purchases = database
      ? await database.collection("votePurchases").find({ electionId: settings.electionId }, { projection: { nomineeId: 1, quantity: 1 } }).toArray()
      : preview.votePurchases.filter((purchase) => purchase.electionId === settings.electionId);
    const totals = new Map();
    for (const purchase of purchases) {
      totals.set(purchase.nomineeId, (totals.get(purchase.nomineeId) || 0) + purchase.quantity);
    }
    return (await approvedNominations())
      .map((nominee) => ({ ...nominee, votes: totals.get(nominee.id) || 0 }))
      .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
  }

  async function recordAdminEvent(event) {
    const record = { electionId: settings.electionId, ...event, createdAt: new Date() };
    if (database) await database.collection("adminEvents").insertOne(record);
    else preview.events.push(record);
  }

  async function getMpesaAccessToken() {
    if (cachedMpesaToken && Date.now() < cachedMpesaTokenExpiresAt - 60000) return cachedMpesaToken;
    const base = settings.mpesaEnvironment === "sandbox" ? "https://sandbox.safaricom.co.ke" : "https://api.safaricom.co.ke";
    const credentials = Buffer.from(settings.mpesaConsumerKey + ":" + settings.mpesaConsumerSecret).toString("base64");
    const response = await fetch(base + "/oauth/v1/generate?grant_type=client_credentials", {
      headers: { authorization: "Basic " + credentials, accept: "application/json" },
      signal: AbortSignal.timeout(15000)
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.access_token) throw new Error("M-PESA authentication failed. Check Daraja credentials and environment.");
    cachedMpesaToken = payload.access_token;
    cachedMpesaTokenExpiresAt = Date.now() + Math.max(60, Number(payload.expires_in) || 3599) * 1000;
    return cachedMpesaToken;
  }

  async function initiateMpesaPayment({ paymentId, accountReference, phoneNumber, quantity, amountKes }) {
    const base = settings.mpesaEnvironment === "sandbox" ? "https://sandbox.safaricom.co.ke" : "https://api.safaricom.co.ke";
    const timestamp = darajaTimestamp();
    const password = Buffer.from(settings.mpesaShortcode + settings.mpesaPasskey + timestamp).toString("base64");
    const callbackUrl = settings.publicBaseUrl + "/api/payments/mpesa/callback/" + encodeURIComponent(settings.mpesaCallbackSecret);
    if (!callbackUrl.startsWith("https://")) throw new Error("The M-PESA callback URL must use HTTPS.");
    const payload = {
      BusinessShortCode: settings.mpesaShortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: settings.mpesaTransactionType,
      Amount: amountKes,
      PartyA: phoneNumber,
      PartyB: settings.mpesaShortcode,
      PhoneNumber: phoneNumber,
      CallBackURL: callbackUrl,
      AccountReference: accountReference,
      TransactionDesc: "MMU Awards"
    };
    const accessToken = await getMpesaAccessToken();
    let response;
    try {
      response = await fetch(base + "/mpesa/stkpush/v1/processrequest", {
        method: "POST",
        headers: { authorization: "Bearer " + accessToken, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20000)
      });
    } catch (error) {
      throw Object.assign(
        new Error("M-PESA did not return a response. The payment request outcome is unknown; do not submit another purchase."),
        { paymentOutcomeUnknown: true, cause: error }
      );
    }
    const result = await response.json().catch(() => null);
    if (!response.ok || !result || result.ResponseCode !== "0" || !result.CheckoutRequestID) {
      const explicitRejection = Boolean(result?.ResponseCode && result.ResponseCode !== "0");
      throw Object.assign(
        new Error(String(result?.errorMessage || result?.ResponseDescription || "M-PESA could not confirm whether the payment request was accepted.").slice(0, 220)),
        { paymentOutcomeUnknown: !explicitRejection }
      );
    }
    return result;
  }

  function callbackMetadata(items) {
    const output = {};
    for (const item of Array.isArray(items) ? items : []) {
      if (item && typeof item.Name === "string") output[item.Name] = item.Value;
    }
    return output;
  }

  async function processMpesaCallback(body) {
    const callback = body?.Body?.stkCallback;
    if (!callback || typeof callback.CheckoutRequestID !== "string") return;
    const payment = await database.collection("payments").findOne({
      electionId: settings.electionId,
      checkoutRequestId: callback.CheckoutRequestID
    });
    if (!payment) return;
    const resultCode = Number(callback.ResultCode);
    if (resultCode !== 0) {
      const update = await database.collection("payments").updateOne(
        { _id: payment._id, status: { $in: ["initiating", "pending"] } },
        { $set: {
          status: "failed",
          resultCode,
          resultDescription: String(callback.ResultDesc || "Payment was not completed.").slice(0, 220),
          updatedAt: new Date(),
          failedAt: new Date()
        } }
      );
      if (update.modifiedCount) await recordAdminEvent({ type: "mpesa_payment_failed", paymentId: payment.paymentId, resultCode });
      return;
    }

    const metadata = callbackMetadata(callback.CallbackMetadata?.Item);
    const receivedAmount = Number(metadata.Amount);
    const receipt = typeof metadata.MpesaReceiptNumber === "string" ? metadata.MpesaReceiptNumber.trim() : "";
    let paidPhone = "";
    try { paidPhone = normaliseKenyanPhone(String(metadata.PhoneNumber || "")); } catch {}
    const detailsMatch = receivedAmount === payment.amountKes &&
      paidPhone === payment.phoneNumber &&
      /^[A-Z0-9]{8,20}$/i.test(receipt);

    if (!detailsMatch) {
      const update = await database.collection("payments").updateOne(
        { _id: payment._id, status: { $in: ["initiating", "pending"] } },
        { $set: {
          status: "review",
          resultCode,
          resultDescription: "Payment callback details require manual reconciliation.",
          callbackAmountKes: Number.isFinite(receivedAmount) ? receivedAmount : null,
          callbackPhoneNumber: paidPhone || null,
          callbackReceipt: receipt || null,
          updatedAt: new Date()
        } }
      );
      if (update.modifiedCount) await recordAdminEvent({ type: "mpesa_payment_review", paymentId: payment.paymentId });
      return;
    }

    const session = mongoClient.startSession();
    try {
      await session.withTransaction(async () => {
        const updated = await database.collection("payments").updateOne(
          { _id: payment._id, status: { $in: ["initiating", "pending"] } },
          { $set: {
            status: "paid",
            mpesaReceiptNumber: receipt,
            paidAt: new Date(),
            resultCode,
            resultDescription: String(callback.ResultDesc || "Payment confirmed.").slice(0, 220),
            updatedAt: new Date()
          } },
          { session }
        );
        if (updated.modifiedCount !== 1) return;
        await database.collection("votePurchases").insertOne({
          electionId: settings.electionId,
          paymentId: payment.paymentId,
          nomineeId: payment.nomineeId,
          category: payment.category,
          quantity: payment.quantity,
          amountKes: payment.amountKes,
          mpesaReceiptNumber: receipt,
          createdAt: new Date()
        }, { session });
        await database.collection("adminEvents").insertOne({
          electionId: settings.electionId,
          type: "mpesa_payment_confirmed",
          paymentId: payment.paymentId,
          quantity: payment.quantity,
          amountKes: payment.amountKes,
          createdAt: new Date()
        }, { session });
      });
    } finally {
      await session.endSession();
    }
  }

  async function adminOverview() {
    const phase = await currentPhase();
    if (database) {
      const [
        pending, approved, rejected, tokensIssued, tokensRedeemed, ballotsSubmitted,
        pendingPayments, paidPayments, reviewPayments, failedPayments, voteTotals
      ] = await Promise.all([
        database.collection("nominations").countDocuments({ electionId: settings.electionId, status: "pending" }),
        database.collection("nominations").countDocuments({ electionId: settings.electionId, status: "approved" }),
        database.collection("nominations").countDocuments({ electionId: settings.electionId, status: "rejected" }),
        database.collection("voterTokens").countDocuments({ electionId: settings.electionId }),
        database.collection("voterTokens").countDocuments({ electionId: settings.electionId, redeemedAt: { $ne: null } }),
        database.collection("ballots").countDocuments({ electionId: settings.electionId }),
        database.collection("payments").countDocuments({ electionId: settings.electionId, status: { $in: ["initiating", "pending"] } }),
        database.collection("payments").countDocuments({ electionId: settings.electionId, status: "paid" }),
        database.collection("payments").countDocuments({ electionId: settings.electionId, status: "review" }),
        database.collection("payments").countDocuments({ electionId: settings.electionId, status: "failed" }),
        database.collection("votePurchases").aggregate([
          { $match: { electionId: settings.electionId } },
          { $group: { _id: null, votes: { $sum: "$quantity" }, revenueKes: { $sum: "$amountKes" } } }
        ]).toArray()
      ]);
      return {
        phase,
        electionId: settings.electionId,
        title: electionDefaults.title,
        summary: { pending, approved, rejected, tokensIssued, tokensRedeemed, ballotsSubmitted, pendingPayments, paidPayments, reviewPayments, failedPayments, paidVotes: voteTotals[0]?.votes || 0, revenueKes: voteTotals[0]?.revenueKes || 0 }
      };
    }
    const nominations = preview.nominations.filter((entry) => entry.electionId === settings.electionId);
    const tokens = [...preview.voterTokens.values()];
    return {
      phase,
      electionId: settings.electionId,
      title: electionDefaults.title,
      summary: {
        pending: nominations.filter((entry) => entry.status === "pending").length,
        approved: nominations.filter((entry) => entry.status === "approved").length,
        rejected: nominations.filter((entry) => entry.status === "rejected").length,
        tokensIssued: tokens.length,
        tokensRedeemed: tokens.filter((entry) => entry.redeemed).length,
        ballotsSubmitted: preview.ballots.filter((entry) => entry.electionId === settings.electionId).length,
        pendingPayments: [...preview.payments.values()].filter((entry) => ["initiating", "pending"].includes(entry.status)).length,
        paidPayments: [...preview.payments.values()].filter((entry) => entry.status === "paid").length,
        reviewPayments: [...preview.payments.values()].filter((entry) => entry.status === "review").length,
        failedPayments: [...preview.payments.values()].filter((entry) => entry.status === "failed").length,
        paidVotes: preview.votePurchases.reduce((sum, entry) => sum + entry.quantity, 0),
        revenueKes: preview.votePurchases.reduce((sum, entry) => sum + entry.amountKes, 0)
      }
    };
  }

  async function findApprovedNominee(id) {
    if (database) {
      if (!ObjectId.isValid(id)) return null;
      return database.collection("nominations").findOne({
        _id: new ObjectId(id),
        electionId: settings.electionId,
        status: "approved"
      });
    }
    return preview.nominations.find((entry) =>
      entry.id === id && entry.electionId === settings.electionId && entry.status === "approved"
    ) || null;
  }

  async function serveNomineeImage(response, id, method = "GET") {
    if (!/^([a-f0-9]{24}|[a-f0-9-]{36})$/i.test(id)) {
      response.writeHead(404, { "cache-control": "no-store" });
      return response.end("Not found");
    }
    const nominee = await findApprovedNominee(id);
    const image = profileImageBuffer(nominee?.profileImage);
    if (!image) {
      response.writeHead(404, { "cache-control": "no-store" });
      return response.end("Not found");
    }
    response.writeHead(200, {
      "content-type": nominee.profileImage.contentType || "application/octet-stream",
      "content-length": image.length,
      "cache-control": "public, max-age=3600, stale-while-revalidate=86400",
      "x-content-type-options": "nosniff"
    });
    if (method === "HEAD") return response.end();
    return response.end(image);
  }

  async function serveNomineePage(response, id, method = "GET") {
    if (!/^([a-f0-9]{24}|[a-f0-9-]{36})$/i.test(id)) {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      return response.end("Nominee not found");
    }
    const phase = await currentPhase();
    if (!["voting", "closed"].includes(phase)) {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      return response.end("Nominee not found");
    }
    const nominee = await findApprovedNominee(id);
    if (!nominee) {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      return response.end("Nominee not found");
    }

    const awardCategories = await currentCategories();
    const category = awardCategories.find((item) => item.id === nominee.category);
    const publicBaseUrl = settings.publicBaseUrl || "https://mmarau-awards.onrender.com";
    const hasProfileImage = Boolean(profileImageBuffer(nominee.profileImage));
    const profileUrl = publicBaseUrl + "/nominee/" + encodeURIComponent(id);
    const imageUrl = hasProfileImage
      ? publicBaseUrl + "/media/nominees/" + encodeURIComponent(id)
      : publicBaseUrl + "/mmarau-logo.png";
    const title = nominee.name + " — " + (category?.title || "MMU Awards");
    const description = (nominee.affiliation || "Maasai Mara University") + ". " +
      String(nominee.reason || "Recognised in the MMU Awards.").slice(0, 180);
    const template = await readFile(path.join(publicRoot, "nominee.html"), "utf8");
    const replacements = {
      "{{PAGE_TITLE}}": escapeHtml(title + " | MMU Awards"),
      "{{OG_TITLE}}": escapeHtml(title),
      "{{OG_DESCRIPTION}}": escapeHtml(description),
      "{{CANONICAL_URL}}": escapeHtml(profileUrl),
      "{{OG_IMAGE}}": escapeHtml(imageUrl),
      "{{NOMINEE_IMAGE}}": escapeHtml(hasProfileImage ? "/media/nominees/" + id : "/mmarau-logo.png"),
      "{{NOMINEE_ALT}}": escapeHtml(hasProfileImage ? "Portrait of " + nominee.name : "Maasai Mara University emblem"),
      "{{NOMINEE_NAME}}": escapeHtml(nominee.name),
      "{{NOMINEE_AFFILIATION}}": escapeHtml(nominee.affiliation || ""),
      "{{CATEGORY_TITLE}}": escapeHtml(category?.title || "MMU Awards"),
      "{{NOMINEE_SUMMARY}}": escapeHtml(String(nominee.reason || "").slice(0, 260)),
      "{{VOTE_LINK}}": "/?nominee=" + encodeURIComponent(id) + "#vote",
      "{{SHARE_TEXT}}": escapeHtml("Vote for " + nominee.name + " in " + (category?.title || "MMU Awards") + " at Maasai Mara University."),
      "{{WHATSAPP_URL}}": escapeHtml("https://wa.me/?text=" + encodeURIComponent("Vote for " + nominee.name + " in " + (category?.title || "MMU Awards") + " at Maasai Mara University. " + profileUrl)),
      "{{FACEBOOK_URL}}": escapeHtml("https://www.facebook.com/sharer/sharer.php?u=" + encodeURIComponent(profileUrl)),
      "{{X_URL}}": escapeHtml("https://twitter.com/intent/tweet?text=" + encodeURIComponent("Vote for " + nominee.name + " in " + (category?.title || "MMU Awards") + " at Maasai Mara University.") + "&url=" + encodeURIComponent(profileUrl)),
      "{{LINKEDIN_URL}}": escapeHtml("https://www.linkedin.com/sharing/share-offsite/?url=" + encodeURIComponent(profileUrl))
    };
    const html = Object.entries(replacements).reduce((output, [key, value]) => output.split(key).join(value), template);
    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=60, stale-while-revalidate=300",
      "x-content-type-options": "nosniff"
    });
    if (method === "HEAD") return response.end();
    return response.end(html);
  }

  async function handleApi(request, response, url) {
    const { pathname } = url;
    if (request.method === "GET" && pathname === "/api/payments/config") {
      return sendJson(response, 200, {
        pricePerVoteKes: votePriceKes,
        maxVotesPerPurchase,
        paymentsEnabled: Boolean(database && darajaReady(settings) && await currentPhase() === "voting")
      });
    }

    const callbackMatch = pathname.match(new RegExp("^/api/payments/mpesa/callback/([^/]+)$"));
    if (request.method === "POST" && callbackMatch) {
      const supplied = Buffer.from(decodeURIComponent(callbackMatch[1]));
      const expected = Buffer.from(settings.mpesaCallbackSecret || "");
      if (!expected.length || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        return sendJson(response, 404, { error: "Not found." });
      }
      if (!database || !mongoClient) return sendJson(response, 503, { error: "Payment callback storage is unavailable." });
      const body = await readJson(request);
      await processMpesaCallback(body);
      return sendJson(response, 200, { ResultCode: 0, ResultDesc: "Accepted" });
    }

    if (request.method === "POST" && pathname === "/api/payments/mpesa/stkpush") {
      if (await currentPhase() !== "voting") return sendJson(response, 409, { error: "Paid voting is not open right now." });
      if (!database) return sendJson(response, 503, { error: "Paid voting requires persistent MongoDB storage." });
      if (!darajaReady(settings)) return sendJson(response, 503, { error: "M-PESA payments are not configured yet. Please contact the awards team." });
      const body = await readJson(request);
      const idempotencyKey = requireText(body.idempotencyKey, "Purchase request reference", 64);
      if (!/^[a-f0-9-]{36}$/i.test(idempotencyKey)) {
        return sendJson(response, 400, { error: "Refresh the checkout and try again." });
      }
      const existing = await database.collection("payments").findOne({
        electionId: settings.electionId,
        idempotencyKey
      });
      if (existing) {
        return sendJson(response, 202, {
          paymentId: existing.paymentId,
          status: existing.status,
          quantity: existing.quantity,
          amountKes: existing.amountKes,
          nomineeName: existing.nomineeName,
          message: existing.status === "paid" ? "This purchase has already been confirmed." :
            existing.status === "failed" ? "The previous M-PESA request was rejected. You can start a new purchase." :
            existing.status === "review" ? "The previous M-PESA request needs reconciliation. Do not pay again for this purchase." :
            "This purchase request already exists. Check your phone and payment status; no second STK prompt has been sent."
        });
      }

      const nomineeId = requireText(body.nomineeId, "Nominee", 64);
      if (!ObjectId.isValid(nomineeId)) return sendJson(response, 400, { error: "Choose a valid approved nominee." });
      const nominee = await database.collection("nominations").findOne({
        _id: new ObjectId(nomineeId),
        electionId: settings.electionId,
        status: "approved"
      });
      if (!nominee) return sendJson(response, 404, { error: "That nominee is not available for voting." });
      const quantity = Number(body.quantity);
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > maxVotesPerPurchase) {
        return sendJson(response, 400, { error: "Choose between 1 and " + maxVotesPerPurchase + " votes per payment." });
      }
      const phoneNumber = normaliseKenyanPhone(body.phoneNumber);
      const activePayment = await database.collection("payments").findOne({
        electionId: settings.electionId,
        phoneNumber,
        status: { $in: ["initiating", "pending", "review"] }
      });
      if (activePayment) {
        return sendJson(response, 409, {
          error: activePayment.status === "review"
            ? "This M-PESA number has a purchase awaiting staff reconciliation. Do not start another payment until it has been resolved."
            : "This M-PESA number already has a payment awaiting confirmation. Complete or check that payment before starting another."
        });
      }
      const amountKes = quantity * votePriceKes;
      const paymentId = randomUUID();
      const accountReference = "MMUA" + paymentId.replace(/-/g, "").slice(0, 8).toUpperCase();
      const payment = {
        paymentId,
        idempotencyKey,
        accountReference,
        electionId: settings.electionId,
        nomineeId: nominee._id.toString(),
        nomineeName: nominee.name,
        category: nominee.category,
        phoneNumber,
        quantity,
        amountKes,
        currency: "KES",
        status: "initiating",
        createdAt: new Date(),
        updatedAt: new Date()
      };
      try {
        await database.collection("payments").insertOne(payment);
      } catch (error) {
        if (error.code === 11000) {
          const concurrent = await database.collection("payments").findOne({ electionId: settings.electionId, idempotencyKey });
          if (concurrent) {
            return sendJson(response, 202, {
              paymentId: concurrent.paymentId,
              status: concurrent.status,
              quantity: concurrent.quantity,
              amountKes: concurrent.amountKes,
              nomineeName: concurrent.nomineeName,
              message: "This purchase request already exists. No second STK prompt has been sent."
            });
          }
        }
        throw error;
      }

      try {
        const stk = await initiateMpesaPayment({ paymentId, accountReference, phoneNumber, quantity, amountKes });
        await database.collection("payments").updateOne(
          { paymentId, status: "initiating" },
          { $set: {
            status: "pending",
            merchantRequestId: stk.MerchantRequestID || null,
            checkoutRequestId: stk.CheckoutRequestID,
            customerMessage: String(stk.CustomerMessage || "Check your phone and enter your M-PESA PIN.").slice(0, 220),
            updatedAt: new Date()
          } }
        );
        return sendJson(response, 202, {
          paymentId, status: "pending", quantity, amountKes, nomineeName: nominee.name,
          message: "M-PESA prompt sent. Check your phone and enter your PIN to complete payment."
        });
      } catch (error) {
        const uncertain = error.paymentOutcomeUnknown === true;
        const nextStatus = uncertain ? "review" : "failed";
        await database.collection("payments").updateOne(
          { paymentId, status: "initiating" },
          { $set: {
            status: nextStatus,
            resultDescription: String(error.message || "M-PESA request could not be completed.").slice(0, 220),
            updatedAt: new Date(),
            ...(uncertain ? { reviewRequiredAt: new Date() } : { failedAt: new Date() })
          } }
        );
        await recordAdminEvent({
          type: uncertain ? "mpesa_payment_review" : "mpesa_payment_failed",
          paymentId,
          reason: uncertain ? "stk_request_outcome_unknown" : "stk_request_rejected"
        });
        return sendJson(response, 202, {
          paymentId,
          status: nextStatus,
          quantity,
          amountKes,
          nomineeName: nominee.name,
          message: uncertain
            ? "We could not confirm whether M-PESA accepted this request. Do not pay again yet; the awards team must reconcile this purchase."
            : "M-PESA rejected the payment request. No votes were added. You may start a new purchase."
        });
      }
    }

    const paymentStatusMatch = pathname.match(new RegExp("^/api/payments/([a-f0-9-]{36})$"));
    if (request.method === "GET" && paymentStatusMatch) {
      if (!database) return sendJson(response, 503, { error: "Payment status is unavailable." });
      const payment = await database.collection("payments").findOne({
        paymentId: paymentStatusMatch[1],
        electionId: settings.electionId
      }, { projection: { paymentId: 1, status: 1, nomineeName: 1, quantity: 1, amountKes: 1, mpesaReceiptNumber: 1, createdAt: 1, paidAt: 1 } });
      if (!payment) return sendJson(response, 404, { error: "Payment reference not found." });
      return sendJson(response, 200, {
        paymentId: payment.paymentId,
        status: payment.status,
        nomineeName: payment.nomineeName,
        quantity: payment.quantity,
        amountKes: payment.amountKes,
        receipt: payment.mpesaReceiptNumber || null,
        createdAt: payment.createdAt,
        paidAt: payment.paidAt || null,
        message: payment.status === "paid" ? "Payment confirmed. Your votes have been added." :
          payment.status === "failed" ? "Payment was not completed. Please try again." :
          payment.status === "review" ? "Payment needs a manual check. Please contact the awards team before paying again." :
          "Waiting for M-PESA payment confirmation."
      });
    }



    if (request.method === "GET" && pathname === "/api/health") {
      if (!database) return sendJson(response, 503, { status: "degraded", storageMode: "preview" });
      await database.command({ ping: 1 });
      return sendJson(response, 200, { status: "ok", storageMode: "mongodb" });
    }

    if (request.method === "GET" && pathname === "/api/state") {
      const [phase, nominees, awardCategories] = await Promise.all([
        currentPhase(),
        approvedNominations(),
        currentCategories()
      ]);
      return sendJson(response, 200, {
        phase,
        categories: awardCategories,
        nominees: ["voting", "closed"].includes(phase) ? nominees : [],
        storageMode: database ? "mongodb" : "preview",
        votingReady: Boolean(database && darajaReady(settings)),
        votePriceKes,
        paymentsEnabled: Boolean(database && darajaReady(settings) && phase === "voting")
      });
    }

    if (request.method === "POST" && pathname === "/api/nominations") {
      if (await currentPhase() !== "nominations") return sendJson(response, 409, { error: "Nominations are not open right now." });
      const body = await readJson(request, maxNominationBodyBytes);
      const awardCategories = await currentCategories();
      const category = awardCategories.find((item) => item.id === body.category);
      if (!category) return sendJson(response, 400, { error: "Choose a valid award category." });
      if (body.consent !== true) return sendJson(response, 400, { error: "Please confirm the nominee has agreed to be considered." });
      const profileImage = parseProfileImage(body.profileImageData);
      if (profileImage && body.publicProfileConsent !== true) {
        return sendJson(response, 400, { error: "Confirm that you have permission to publish the nominee photo before uploading it." });
      }
      const entry = {
        electionId: settings.electionId,
        category: category.id,
        name: requireText(body.name, "Nominee name", 80),
        affiliation: requireText(body.affiliation, "Campus role or group", 80),
        reason: requireText(body.reason, "Nomination reason", 500),
        status: "pending",
        submittedAt: new Date(),
        ...(profileImage ? { profileImage } : {})
      };
      await addNomination(entry);
      return sendJson(response, 201, { message: "Nomination received for staff review." });
    }

    if (request.method === "POST" && pathname === "/api/votes") {
      return sendJson(response, 410, { error: "One-time-code voting has been retired. Purchase votes using M-PESA instead." });
    }

    if (request.method === "GET" && pathname === "/api/results") {
      if (await currentPhase() !== "closed") {
        return sendJson(response, 403, { error: "Results will be shared after voting closes." });
      }
      return sendJson(response, 200, { results: await getResults() });
    }

    if (pathname.startsWith("/api/admin/")) {
      if (!adminAuthorized(request, settings.adminToken)) return sendJson(response, 401, { error: "Staff access required." });
    }

    if (request.method === "GET" && pathname === "/api/admin/overview") {
      return sendJson(response, 200, await adminOverview());
    }

    const reconcilePaymentMatch = pathname.match(new RegExp("^/api/admin/payments/([a-f0-9-]{36})/reconcile$"));
    if (request.method === "POST" && reconcilePaymentMatch) {
      if (!database || !mongoClient) return sendJson(response, 503, { error: "Payment reconciliation requires MongoDB." });
      const body = await readJson(request);
      const paymentId = reconcilePaymentMatch[1];
      const decision = String(body.decision || "").toLowerCase();
      const note = requireText(body.note, "Reconciliation note", 500);
      if (note.length < 20) return sendJson(response, 400, { error: "Add a meaningful reconciliation note of at least 20 characters." });
      if (!["paid", "failed"].includes(decision)) return sendJson(response, 400, { error: "Choose confirm paid or mark not paid." });
      const payment = await database.collection("payments").findOne({
        electionId: settings.electionId,
        paymentId,
        status: "review"
      });
      if (!payment) return sendJson(response, 404, { error: "A payment awaiting review was not found." });

      if (decision === "paid") {
        const receipt = requireText(body.mpesaReceiptNumber, "M-PESA receipt", 20).toUpperCase();
        if (!/^[A-Z0-9]{8,20}$/.test(receipt)) {
          return sendJson(response, 400, { error: "Enter the exact M-PESA receipt from the verified transaction record." });
        }
        const session = mongoClient.startSession();
        try {
          await session.withTransaction(async () => {
            const updated = await database.collection("payments").updateOne(
              { _id: payment._id, status: "review" },
              { $set: {
                status: "paid",
                mpesaReceiptNumber: receipt,
                paidAt: new Date(),
                settlementSource: "manual_reconciliation",
                manualReconciliationNote: note,
                manuallyReconciledAt: new Date(),
                updatedAt: new Date()
              } },
              { session }
            );
            if (updated.modifiedCount !== 1) {
              throw Object.assign(new Error("This payment has already been resolved."), { status: 409 });
            }
            await database.collection("votePurchases").insertOne({
              electionId: settings.electionId,
              paymentId: payment.paymentId,
              nomineeId: payment.nomineeId,
              category: payment.category,
              quantity: payment.quantity,
              amountKes: payment.amountKes,
              mpesaReceiptNumber: receipt,
              settlementSource: "manual_reconciliation",
              createdAt: new Date()
            }, { session });
            await database.collection("adminEvents").insertOne({
              electionId: settings.electionId,
              type: "mpesa_payment_manually_confirmed",
              paymentId: payment.paymentId,
              quantity: payment.quantity,
              amountKes: payment.amountKes,
              createdAt: new Date()
            }, { session });
          });
        } catch (error) {
          if (error.code === 11000) return sendJson(response, 409, { error: "That M-PESA receipt has already been used for another purchase." });
          throw error;
        } finally {
          await session.endSession();
        }
        return sendJson(response, 200, { message: "Payment manually reconciled as paid. The purchase votes have been credited once." });
      }

      const updated = await database.collection("payments").updateOne(
        { _id: payment._id, status: "review" },
        { $set: {
          status: "failed",
          settlementSource: "manual_reconciliation",
          manualReconciliationNote: note,
          manuallyReconciledAt: new Date(),
          updatedAt: new Date(),
          failedAt: new Date()
        } }
      );
      if (updated.modifiedCount !== 1) return sendJson(response, 409, { error: "This payment has already been resolved." });
      await recordAdminEvent({
        type: "mpesa_payment_manually_declined",
        paymentId: payment.paymentId
      });
      return sendJson(response, 200, { message: "Payment marked as not received. No votes were credited." });
    }

    if (request.method === "GET" && pathname === "/api/admin/payments") {
      if (!database) return sendJson(response, 503, { error: "Payment records require MongoDB." });
      const filter = url.searchParams.get("status") || "all";
      if (!["all", "pending", "paid", "failed", "review"].includes(filter)) {
        return sendJson(response, 400, { error: "Invalid payment status filter." });
      }
      const query = { electionId: settings.electionId };
      if (filter === "pending") query.status = { $in: ["initiating", "pending"] };
      else if (filter !== "all") query.status = filter;
      const records = await database.collection("payments")
        .find(query, { projection: { _id: 0, paymentId: 1, accountReference: 1, status: 1, nomineeName: 1, category: 1, phoneNumber: 1, quantity: 1, amountKes: 1, mpesaReceiptNumber: 1, createdAt: 1, paidAt: 1, resultDescription: 1 } })
        .sort({ createdAt: -1 })
        .limit(100)
        .toArray();
      return sendJson(response, 200, {
        payments: records.map((entry) => ({
          ...entry,
          phoneNumber: entry.phoneNumber ? entry.phoneNumber.slice(0, 6) + "••••" + entry.phoneNumber.slice(-3) : null
        }))
      });
    }

    if (request.method === "GET" && pathname === "/api/admin/events") {
      const records = database
        ? await database.collection("adminEvents")
          .find(
            { electionId: settings.electionId },
            { projection: { _id: 0, type: 1, from: 1, to: 1, count: 1, quantity: 1, amountKes: 1, createdAt: 1 } }
          )
          .sort({ createdAt: -1 })
          .limit(20)
          .toArray()
        : preview.events
          .filter((event) => event.electionId === settings.electionId)
          .slice(-20)
          .reverse();

      const events = records.map((event) => ({
        type: event.type,
        from: event.from || null,
        to: event.to || null,
        count: Number.isInteger(event.count) ? event.count : null,
        quantity: Number.isInteger(event.quantity) ? event.quantity : null,
        amountKes: Number.isInteger(event.amountKes) ? event.amountKes : null,
        createdAt: event.createdAt instanceof Date ? event.createdAt.toISOString() : event.createdAt || null
      }));
      return sendJson(response, 200, { events });
    }

    if (request.method === "POST" && pathname === "/api/admin/phase") {
      const body = await readJson(request);
      const phase = String(body.phase || "").toLowerCase();
      if (!allowedPhases.has(phase)) return sendJson(response, 400, { error: "Choose a valid election phase." });
      const previousPhase = await currentPhase();
      if (database) {
        await database.collection("elections").updateOne(
          { _id: settings.electionId },
          { $set: { phase, updatedAt: new Date() }, $setOnInsert: { title: electionDefaults.title, createdAt: new Date() } },
          { upsert: true }
        );
      } else {
        settings.phase = phase;
      }
      await recordAdminEvent({ type: "phase_changed", from: previousPhase, to: phase });
      return sendJson(response, 200, { message: "Election phase changed to " + phase + ".", phase });
    }

    if (request.method === "GET" && pathname === "/api/admin/nominations") {
      const filter = url.searchParams.get("status") || "pending";
      if (!["pending", "approved", "rejected"].includes(filter)) return sendJson(response, 400, { error: "Invalid nomination status." });
      const entries = database
        ? await database.collection("nominations").find({ electionId: settings.electionId, status: filter }).sort({ submittedAt: 1 }).toArray()
        : preview.nominations.filter((entry) => entry.electionId === settings.electionId && entry.status === filter);
      return sendJson(response, 200, { nominations: entries.map(mapNomination) });
    }

    if (request.method === "POST" && pathname === "/api/admin/voter-tokens") {
      return sendJson(response, 410, { error: "One-time voter codes are retired. Voting now uses confirmed M-PESA purchases." });
    }

    const reviewMatch = pathname.match(/^\/api\/admin\/nominations\/([a-f\d-]+)\/(approve|reject)$/i);
    if (request.method === "POST" && reviewMatch) {
      const [, id, action] = reviewMatch;
      const status = action === "approve" ? "approved" : "rejected";
      if (database) {
        if (!ObjectId.isValid(id)) return sendJson(response, 404, { error: "Nomination not found." });
        const result = await database.collection("nominations").updateOne(
          { _id: new ObjectId(id), electionId: settings.electionId, status: "pending" },
          { $set: { status, reviewedAt: new Date() } }
        );
        if (!result.modifiedCount) return sendJson(response, 404, { error: "Pending nomination not found." });
      } else {
        const entry = preview.nominations.find((item) => item.id === id && item.electionId === settings.electionId && item.status === "pending");
        if (!entry) return sendJson(response, 404, { error: "Pending nomination not found." });
        entry.status = status;
        entry.reviewedAt = new Date().toISOString();
      }
      await recordAdminEvent({ type: "nomination_" + status, nominationId: id });
      return sendJson(response, 200, { message: "Nomination " + status + "." });
    }

    return sendJson(response, 404, { error: "Not found." });
  }

  async function serveStatic(response, pathname, method) {
    let requested;
    try {
      requested = pathname === "/" ? "index.html" : decodeURIComponent(pathname.replace(/^\/+/, ""));
    } catch {
      response.writeHead(400);
      return response.end("Bad request");
    }
    if (requested === "admin" || requested === "admin/") requested = "admin.html";
    const file = path.resolve(publicRoot, requested);
    if (file !== publicRoot && !file.startsWith(publicRoot + path.sep)) {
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
      "cache-control": path.extname(file) === ".png" ? "public, max-age=86400" : "no-cache"
    });
    if (method === "HEAD") return response.end();
    createReadStream(file).pipe(response);
  }

  return httpCreateServer(async (request, response) => {
    applySecurityHeaders(response);
    try {
      const url = new URL(request.url, "http://localhost");
      const nomineePageMatch = url.pathname.match(new RegExp("^/nominee/([^/]+)/?$"));
      const nomineeImageMatch = url.pathname.match(new RegExp("^/media/nominees/([^/]+)/?$"));
      if (url.pathname.startsWith("/api/")) await handleApi(request, response, url);
      else if ((request.method === "GET" || request.method === "HEAD") && nomineePageMatch) {
        await serveNomineePage(response, decodeURIComponent(nomineePageMatch[1]), request.method);
      } else if ((request.method === "GET" || request.method === "HEAD") && nomineeImageMatch) {
        await serveNomineeImage(response, decodeURIComponent(nomineeImageMatch[1]), request.method);
      } else if (request.method === "GET" || request.method === "HEAD") await serveStatic(response, url.pathname, request.method);
      else sendJson(response, 405, { error: "Method not allowed." });
    } catch (error) {
      if (!response.headersSent) sendJson(response, error.status || 500, { error: error.status ? error.message : "Something went wrong. Please try again." });
      else response.destroy();
      if (process.env.NODE_ENV !== "test") console.error("Request failed:", error.status || 500, error.status ? error.message : "Internal error");
    }
  });
}

export async function connectToMongo(uri, settings = getSettings()) {
  if (typeof uri !== "string" || !/^mongodb(\+srv)?:\/\//i.test(uri.trim())) {
    throw new Error("MONGODB_URI must begin with mongodb:// or mongodb+srv://.");
  }
  const client = new MongoClient(uri.trim(), { serverSelectionTimeoutMS: 12000 });
  await client.connect();
  const database = client.db(settings.databaseName);
  const now = new Date();

  await Promise.all([
    database.collection("nominations").createIndex({ electionId: 1, status: 1, submittedAt: 1 }),
    database.collection("nominations").createIndex({ electionId: 1, category: 1 }),
    database.collection("voterTokens").createIndex({ electionId: 1, tokenHash: 1 }, { unique: true }),
    database.collection("voterTokens").createIndex({ electionId: 1, redeemedAt: 1 }),
    database.collection("ballots").createIndex({ electionId: 1, submittedAt: 1 }),
    database.collection("categories").createIndex({ electionId: 1, categoryId: 1 }, { unique: true }),
    database.collection("adminEvents").createIndex({ electionId: 1, createdAt: -1 }),
    database.collection("payments").createIndex({ paymentId: 1 }, { unique: true }),
    database.collection("payments").createIndex({ idempotencyKey: 1 }, { unique: true, sparse: true }),
    database.collection("payments").createIndex({ checkoutRequestId: 1 }, { unique: true, sparse: true }),
    database.collection("payments").createIndex({ mpesaReceiptNumber: 1 }, { unique: true, sparse: true }),
    database.collection("payments").createIndex({ electionId: 1, status: 1, createdAt: -1 }),
    database.collection("payments").createIndex({ electionId: 1, phoneNumber: 1, status: 1, createdAt: -1 }),
    database.collection("votePurchases").createIndex({ paymentId: 1 }, { unique: true }),
    database.collection("votePurchases").createIndex({ electionId: 1, nomineeId: 1 })
  ]);

  await database.collection("elections").updateOne(
    { _id: settings.electionId },
    {
      $setOnInsert: {
        title: electionDefaults.title,
        phase: settings.phase,
        createdAt: now,
        updatedAt: now
      }
    },
    { upsert: true }
  );

  await database.collection("categories").bulkWrite(categories.map((category) => ({
    updateOne: {
      filter: { electionId: settings.electionId, categoryId: category.id },
      update: {
        $setOnInsert: {
          electionId: settings.electionId,
          categoryId: category.id,
          title: category.title,
          description: category.description,
          symbol: category.symbol,
          sortOrder: category.sortOrder,
          active: true,
          createdAt: now
        }
      },
      upsert: true
    }
  })));

  await database.command({ ping: 1 });
  return { client, database };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const settings = getSettings();
  let database = null;
  let mongoClient = null;
  if (process.env.MONGODB_URI) {
    try {
      ({ database, client: mongoClient } = await connectToMongo(process.env.MONGODB_URI, settings));
      console.log("MongoDB connected and indexes verified.");
    } catch (error) {
      console.error("Could not connect to MongoDB:", error.message);
      process.exit(1);
    }
  } else {
    console.warn("MONGODB_URI is not set. Running in preview mode; data is temporary.");
  }

  const server = createApp({ database, mongoClient, settings });
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, "0.0.0.0", () => {
    console.log("MMU Awards listening on " + port + " (" + (database ? "MongoDB" : "preview") + " mode)");
  });

  async function shutdown(signal) {
    console.log(signal + " received; shutting down gracefully.");
    server.close(async () => {
      if (mongoClient) await mongoClient.close();
      process.exit(0);
    });
  }
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}
