import test from "node:test";
import assert from "node:assert/strict";
import { createApp, darajaTimestamp, normaliseKenyanPhone } from "../server.js";

async function withServer(settings, run) {
  const server = createApp({ settings });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    await run("http://127.0.0.1:" + address.port);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

async function call(base, path, options = {}) {
  const response = await fetch(base + path, {
    method: options.method || "GET",
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(options.token ? { authorization: "Bearer " + options.token } : {})
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {})
  });
  return { status: response.status, body: await response.json() };
}

const defaultSettings = () => ({
  phase: "nominations",
  electionId: "test-election",
  voterHashSecret: "a-test-only-secret-with-more-than-32-characters",
  adminToken: "review-test-token",
  publicBaseUrl: "https://mmarau-awards.onrender.com"
});

test("Daraja STK timestamps use the Africa/Nairobi timezone", () => {
  assert.equal(darajaTimestamp(new Date("2026-12-06T12:00:00.000Z")), "20261206150000");
});

test("Kenyan M-PESA phone numbers are normalised and invalid numbers are rejected", () => {
  assert.equal(normaliseKenyanPhone("0712 345 678"), "254712345678");
  assert.equal(normaliseKenyanPhone("+254 712 345 678"), "254712345678");
  assert.equal(normaliseKenyanPhone("0112345678"), "254112345678");
  assert.equal(normaliseKenyanPhone("254712345678"), "254712345678");
  assert.throws(() => normaliseKenyanPhone("07123456"), /valid Kenyan number/);
  assert.throws(() => normaliseKenyanPhone("1234567890"), /valid Kenyan number/);
});

test("nomination review, election scoping, and phase protection work through the API", async () => {
  const settings = defaultSettings();
  await withServer(settings, async (base) => {
    const nomination = {
      category: "influential",
      name: "Amina Student",
      affiliation: "Student leader",
      reason: "Brings people together.",
      consent: true
    };
    assert.equal((await call(base, "/api/nominations", { method: "POST", body: nomination })).status, 201);
    assert.equal((await call(base, "/api/admin/nominations")).status, 401);

    const pending = await call(base, "/api/admin/nominations", { token: settings.adminToken });
    assert.equal(pending.status, 200);
    assert.equal(pending.body.nominations.length, 1);
    const id = pending.body.nominations[0].id;
    assert.equal((await call(base, "/api/admin/nominations/" + id + "/approve", {
      method: "POST", token: settings.adminToken
    })).status, 200);

    settings.electionId = "next-election";
    const otherNomination = await call(base, "/api/nominations", {
      method: "POST", body: { ...nomination, name: "Bina Student" }
    });
    assert.equal(otherNomination.status, 201);
    const otherPending = await call(base, "/api/admin/nominations", { token: settings.adminToken });
    assert.equal(otherPending.body.nominations.length, 1);
    const otherId = otherPending.body.nominations[0].id;
    assert.equal((await call(base, "/api/admin/nominations/" + otherId + "/approve", {
      method: "POST", token: settings.adminToken
    })).status, 200);

    settings.phase = "voting";
    const state = await call(base, "/api/state");
    assert.equal(state.body.nominees.length, 1);
    assert.equal(state.body.nominees[0].id, otherId);

    assert.equal((await call(base, "/api/results")).status, 403);
    settings.phase = "closed";
    const results = await call(base, "/api/results");
    assert.equal(results.status, 200);
    assert.equal(results.body.results.length, 1);
    assert.equal(results.body.results[0].votes, 0);
  });
});

test("paid voting publishes the KSh 10 price and never accepts free one-time-code votes", async () => {
  const settings = { ...defaultSettings(), phase: "voting" };
  await withServer(settings, async (base) => {
    const config = await call(base, "/api/payments/config");
    assert.equal(config.status, 200);
    assert.equal(config.body.pricePerVoteKes, 10);
    assert.equal(config.body.maxVotesPerPurchase, 100);
    assert.equal(config.body.paymentsEnabled, false);

    const state = await call(base, "/api/state");
    assert.equal(state.body.votePriceKes, 10);
    assert.equal(state.body.paymentsEnabled, false);
    assert.equal(state.body.votingReady, false);

    const retiredVote = await call(base, "/api/votes", {
      method: "POST",
      body: { token: "old-code", choices: [] }
    });
    assert.equal(retiredVote.status, 410);

    const retiredCodes = await call(base, "/api/admin/voter-tokens", {
      method: "POST",
      token: settings.adminToken,
      body: { count: 1 }
    });
    assert.equal(retiredCodes.status, 410);

    const noDatabase = await call(base, "/api/payments/mpesa/stkpush", {
      method: "POST",
      body: { nomineeId: "507f1f77bcf86cd799439011", quantity: 10, phoneNumber: "0712345678" }
    });
    assert.equal(noDatabase.status, 503);
  });
});

test("staff overview, payment records, phase control, and rejection require staff authorisation", async () => {
  const settings = defaultSettings();
  await withServer(settings, async (base) => {
    assert.equal((await call(base, "/api/admin/overview")).status, 401);
    assert.equal((await call(base, "/api/admin/payments")).status, 401);

    const overview = await call(base, "/api/admin/overview", { token: settings.adminToken });
    assert.equal(overview.status, 200);
    assert.equal(overview.body.phase, "nominations");
    assert.equal(overview.body.summary.pending, 0);
    assert.equal(overview.body.summary.pendingPayments, 0);
    assert.equal(overview.body.summary.paidVotes, 0);
    assert.equal(overview.body.summary.revenueKes, 0);

    assert.equal((await call(base, "/api/admin/payments", { token: settings.adminToken })).status, 503);

    const nomination = await call(base, "/api/nominations", {
      method: "POST",
      body: { category: "popular", name: "Campus Comrade", affiliation: "Student", reason: "Supports others.", consent: true }
    });
    assert.equal(nomination.status, 201);
    const pending = await call(base, "/api/admin/nominations?status=pending", { token: settings.adminToken });
    const id = pending.body.nominations[0].id;
    const rejected = await call(base, "/api/admin/nominations/" + id + "/reject", {
      method: "POST", token: settings.adminToken
    });
    assert.equal(rejected.status, 200);
    assert.equal((await call(base, "/api/admin/nominations?status=rejected", { token: settings.adminToken })).body.nominations.length, 1);

    const changed = await call(base, "/api/admin/phase", {
      method: "POST", token: settings.adminToken, body: { phase: "voting" }
    });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.phase, "voting");
    assert.equal((await call(base, "/api/state")).body.phase, "voting");
    assert.equal((await call(base, "/api/admin/phase", {
      method: "POST", token: settings.adminToken, body: { phase: "production" }
    })).status, 400);
  });
});

test("serves public and staff pages with security headers, 13 categories and correct health state", async () => {
  const settings = { ...defaultSettings(), voterHashSecret: "", adminToken: "" };
  await withServer(settings, async (base) => {
    const response = await fetch(base);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Greatness/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");

    const admin = await fetch(base + "/admin");
    assert.equal(admin.status, 200);
    assert.match(await admin.text(), /STAFF ACCESS/);

    const state = await call(base, "/api/state");
    assert.equal(state.body.votingReady, false);
    assert.equal(state.body.categories.length, 13);
    for (const categoryId of ["fashionista", "content-creator", "most-impactful-club", "student-innovator", "student-entrepreneur"]) {
      assert.ok(state.body.categories.some((category) => category.id === categoryId), categoryId);
    }
    assert.equal(state.body.storageMode, "preview");

    const health = await call(base, "/api/health");
    assert.equal(health.status, 503);
    assert.equal(health.body.storageMode, "preview");
  });
});

test("staff activity feed is protected and reports review actions without exposing payment credentials", async () => {
  const settings = defaultSettings();
  await withServer(settings, async (base) => {
    assert.equal((await call(base, "/api/admin/events")).status, 401);

    const nomination = await call(base, "/api/nominations", {
      method: "POST",
      body: {
        category: "leader",
        name: "Activity Feed Nominee",
        affiliation: "Student representative",
        reason: "Keeps the campus community connected.",
        consent: true
      }
    });
    assert.equal(nomination.status, 201);

    const pending = await call(base, "/api/admin/nominations?status=pending", { token: settings.adminToken });
    const nominationId = pending.body.nominations[0].id;
    assert.equal((await call(base, "/api/admin/nominations/" + nominationId + "/approve", {
      method: "POST", token: settings.adminToken
    })).status, 200);

    const activity = await call(base, "/api/admin/events", { token: settings.adminToken });
    assert.equal(activity.status, 200);
    assert.ok(activity.body.events.some((event) => event.type === "nomination_approved"));
    assert.equal(JSON.stringify(activity.body).includes(settings.adminToken), false);
  });
});

test("approved nominee profiles expose consented images and social metadata only after voting opens", async () => {
  const settings = defaultSettings();
  const profileImageData = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/S6sAAAAASUVORK5CYII=";

  await withServer(settings, async (base) => {
    const nominationBody = {
      category: "fashionista",
      name: "Nia Fashion",
      affiliation: "Student, School of Arts",
      reason: "Expresses creativity through thoughtful and original campus style.",
      consent: true,
      profileImageData,
      publicProfileConsent: true
    };

    const created = await call(base, "/api/nominations", { method: "POST", body: nominationBody });
    assert.equal(created.status, 201);

    const pending = await call(base, "/api/admin/nominations?status=pending", { token: settings.adminToken });
    const id = pending.body.nominations[0].id;
    assert.ok(id);

    const hiddenBeforeApproval = await fetch(base + "/nominee/" + id);
    assert.equal(hiddenBeforeApproval.status, 404);

    assert.equal((await call(base, "/api/admin/nominations/" + id + "/approve", {
      method: "POST", token: settings.adminToken
    })).status, 200);

    const hiddenBeforeVoting = await fetch(base + "/nominee/" + id);
    assert.equal(hiddenBeforeVoting.status, 404);

    settings.phase = "voting";
    const state = await call(base, "/api/state");
    assert.equal(state.body.nominees.length, 1);
    assert.equal(state.body.nominees[0].profileImageUrl, "/media/nominees/" + id);
    assert.equal(state.body.nominees[0].shareUrl, "/nominee/" + id);

    const page = await fetch(base + "/nominee/" + id);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /og:title/);
    assert.match(html, /og:image/);
    assert.match(html, /Nia Fashion/);
    assert.match(html, /WhatsApp/);
    assert.match(html, /Facebook/);
    assert.match(html, /LinkedIn/);
    assert.ok(html.includes('href="/?nominee=' + id + '#vote"'));

    const image = await fetch(base + "/media/nominees/" + id);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get("content-type"), "image/png");
    assert.ok((await image.arrayBuffer()).byteLength > 0);
  });
});

test("profile photo publication requires separate consent and validates image type", async () => {
  const settings = defaultSettings();
  await withServer(settings, async (base) => {
    const nomination = {
      category: "content-creator",
      name: "Kito Creator",
      affiliation: "Student",
      reason: "Creates useful campus content.",
      consent: true,
      profileImageData: "data:image/png;base64,SGVsbG8="
    };
    assert.equal((await call(base, "/api/nominations", { method: "POST", body: nomination })).status, 400);
    assert.equal((await call(base, "/api/nominations", {
      method: "POST", body: { ...nomination, publicProfileConsent: true }
    })).status, 400);
  });
});


test("M-PESA checkout calculates quantity server-side and reuses an idempotency key", async () => {
  const nomineeId = "507f1f77bcf86cd799439011";
  const paymentRecords = [];
  const elections = { phase: "voting" };
  let darajaCalls = 0;
  let capturedStkBody = null;
  const database = {
    collection(name) {
      if (name === "elections") return { findOne: async () => elections };
      if (name === "nominations") return {
        findOne: async () => ({ _id: { toString: () => nomineeId }, name: "Nia Fashion", category: "fashionista" })
      };
      if (name === "payments") return {
        findOne: async (query) => paymentRecords.find((item) => {
          if (item.electionId !== query.electionId) return false;
          if (query.idempotencyKey) return item.idempotencyKey === query.idempotencyKey;
          if (query.phoneNumber) return item.phoneNumber === query.phoneNumber &&
            query.status?.$in?.includes(item.status);
          return false;
        }) || null,
        insertOne: async (record) => { paymentRecords.push({ ...record, _id: "payment-" + paymentRecords.length }); return { insertedId: "payment-" + paymentRecords.length }; },
        updateOne: async (query, update) => {
          const record = paymentRecords.find((item) => item.paymentId === query.paymentId && item.status === query.status);
          if (!record) return { matchedCount: 0, modifiedCount: 0 };
          Object.assign(record, update.$set);
          return { matchedCount: 1, modifiedCount: 1 };
        }
      };
      if (name === "adminEvents") return { insertOne: async () => ({ insertedId: "event" }) };
      throw new Error("Unexpected collection " + name);
    }
  };
  const settings = {
    ...defaultSettings(),
    phase: "voting",
    mpesaEnvironment: "sandbox",
    mpesaConsumerKey: "test-consumer-key",
    mpesaConsumerSecret: "test-consumer-secret",
    mpesaShortcode: "174379",
    mpesaPasskey: "test-passkey",
    mpesaTransactionType: "CustomerPayBillOnline",
    mpesaCallbackSecret: "callback-secret-for-tests-at-least-32-characters",
    publicBaseUrl: "https://mmarau-awards.onrender.com"
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).startsWith("http://127.0.0.1:")) return originalFetch(url, options);
    darajaCalls += 1;
    if (String(url).includes("/oauth/v1/generate")) {
      return { ok: true, json: async () => ({ access_token: "sandbox-token", expires_in: "3600" }) };
    }
    capturedStkBody = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({
        ResponseCode: "0",
        CheckoutRequestID: "ws_CO_test_idempotent",
        MerchantRequestID: "mr_test_idempotent",
        CustomerMessage: "Success. Request accepted for processing"
      })
    };
  };

  const server = createApp({ settings, database });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const base = "http://127.0.0.1:" + address.port;
  const purchase = {
    nomineeId,
    quantity: 10,
    phoneNumber: "0712345678",
    idempotencyKey: "d5d2b1d3-3a91-4a19-9e1d-8b0d4a8e7c20"
  };

  try {
    const first = await call(base, "/api/payments/mpesa/stkpush", { method: "POST", body: purchase });
    assert.equal(first.status, 202);
    assert.equal(first.body.status, "pending");
    assert.equal(first.body.amountKes, 100);
    assert.equal(paymentRecords.length, 1);
    assert.equal(paymentRecords[0].phoneNumber, "254712345678");
    assert.equal(capturedStkBody.Amount, 100);
    assert.equal(capturedStkBody.PartyA, "254712345678");

    const repeated = await call(base, "/api/payments/mpesa/stkpush", { method: "POST", body: purchase });
    assert.equal(repeated.status, 202);
    assert.equal(repeated.body.paymentId, first.body.paymentId);
    assert.equal(repeated.body.status, "pending");
    assert.equal(paymentRecords.length, 1);
    assert.equal(darajaCalls, 2);

    const secondPrompt = await call(base, "/api/payments/mpesa/stkpush", {
      method: "POST",
      body: { ...purchase, idempotencyKey: "b83bd44d-22c7-435c-84e6-3330edb0867a" }
    });
    assert.equal(secondPrompt.status, 409);
    assert.equal(paymentRecords.length, 1);
    assert.equal(darajaCalls, 2);
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("only an exact successful Daraja callback credits paid votes, and duplicate callbacks are idempotent", async () => {
  const secret = "callback-secret-for-tests-at-least-32-characters";
  const correctPayment = {
    _id: "payment-success",
    paymentId: "9f1e86ae-a1f0-4c8c-a232-c7214d37e57e",
    electionId: "test-election",
    checkoutRequestId: "ws_CO_success",
    nomineeId: "507f1f77bcf86cd799439011",
    nomineeName: "Nia Fashion",
    category: "fashionista",
    phoneNumber: "254712345678",
    quantity: 10,
    amountKes: 100,
    status: "pending"
  };
  const mismatchPayment = {
    ...correctPayment,
    _id: "payment-mismatch",
    paymentId: "af4fbc2e-9a7f-44c4-9ab4-4dc45324eace",
    checkoutRequestId: "ws_CO_mismatch",
    status: "pending"
  };
  const paymentRecords = [correctPayment, mismatchPayment];
  const votePurchases = [];
  const adminEvents = [];
  const database = {
    collection(name) {
      if (name === "payments") return {
        findOne: async (query) => paymentRecords.find((item) =>
          item.electionId === query.electionId &&
          (query.checkoutRequestId ? item.checkoutRequestId === query.checkoutRequestId : item.paymentId === query.paymentId)
        ) || null,
        updateOne: async (query, update) => {
          const record = paymentRecords.find((item) => {
            if (item._id !== query._id) return false;
            return Array.isArray(query.status?.$in)
              ? query.status.$in.includes(item.status)
              : item.status === query.status;
          });
          if (!record) return { matchedCount: 0, modifiedCount: 0 };
          Object.assign(record, update.$set);
          return { matchedCount: 1, modifiedCount: 1 };
        }
      };
      if (name === "votePurchases") return {
        insertOne: async (document) => { votePurchases.push(document); return { insertedId: "purchase-" + votePurchases.length }; }
      };
      if (name === "adminEvents") return {
        insertOne: async (document) => { adminEvents.push(document); return { insertedId: "event-" + adminEvents.length }; }
      };
      throw new Error("Unexpected collection " + name);
    }
  };
  const mongoClient = {
    startSession() {
      return {
        withTransaction: async (work) => work(),
        endSession: async () => {}
      };
    }
  };
  const settings = { ...defaultSettings(), mpesaCallbackSecret: secret };
  const server = createApp({ settings, database, mongoClient });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const base = "http://127.0.0.1:" + address.port;
  try {
    const successCallback = {
      Body: {
        stkCallback: {
          CheckoutRequestID: "ws_CO_success",
          ResultCode: 0,
          ResultDesc: "The service request is processed successfully",
          CallbackMetadata: {
            Item: [
              { Name: "Amount", Value: 100 },
              { Name: "MpesaReceiptNumber", Value: "QKL123ABC4" },
              { Name: "PhoneNumber", Value: 254712345678 }
            ]
          }
        }
      }
    };
    const first = await call(base, "/api/payments/mpesa/callback/" + secret, { method: "POST", body: successCallback });
    assert.equal(first.status, 200);
    assert.equal(correctPayment.status, "paid");
    assert.equal(votePurchases.length, 1);
    assert.equal(votePurchases[0].quantity, 10);
    assert.equal(votePurchases[0].amountKes, 100);

    const duplicate = await call(base, "/api/payments/mpesa/callback/" + secret, { method: "POST", body: successCallback });
    assert.equal(duplicate.status, 200);
    assert.equal(votePurchases.length, 1);

    const mismatchCallback = {
      Body: {
        stkCallback: {
          CheckoutRequestID: "ws_CO_mismatch",
          ResultCode: 0,
          ResultDesc: "The service request is processed successfully",
          CallbackMetadata: {
            Item: [
              { Name: "Amount", Value: 10 },
              { Name: "MpesaReceiptNumber", Value: "QKL123ABC5" },
              { Name: "PhoneNumber", Value: 254712345678 }
            ]
          }
        }
      }
    };
    const mismatch = await call(base, "/api/payments/mpesa/callback/" + secret, { method: "POST", body: mismatchCallback });
    assert.equal(mismatch.status, 200);
    assert.equal(mismatchPayment.status, "review");
    assert.equal(votePurchases.length, 1);
    assert.ok(adminEvents.some((event) => event.type === "mpesa_payment_review"));

    const reconciled = await call(base, "/api/admin/payments/" + mismatchPayment.paymentId + "/reconcile", {
      method: "POST",
      token: settings.adminToken,
      body: {
        decision: "paid",
        mpesaReceiptNumber: "QKL123ABC5",
        note: "Checked the M-PESA statement using the account reference, amount, time and payer details."
      }
    });
    assert.equal(reconciled.status, 200);
    assert.equal(mismatchPayment.status, "paid");
    assert.equal(votePurchases.length, 2);
    assert.equal(votePurchases[1].settlementSource, "manual_reconciliation");
    assert.ok(adminEvents.some((event) => event.type === "mpesa_payment_manually_confirmed"));
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
