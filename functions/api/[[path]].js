import { ObjectId } from "mongodb";
import {
  VOTE_PRICE_KES, MAX_VOTES_PER_PURCHASE, ALLOWED_PHASES,
  openDatabase, settingsFromEnv, json, readJson, requireText,
  normaliseKenyanPhone, darajaReady, adminAuthorized, parseProfileImage,
  mapNomination, currentPhase, currentCategories, approvedNominations,
  recordAdminEvent, getResults, adminOverview, findApprovedNominee
} from "../_lib/shared.js";
import {
  callbackSecretMatches, initiateMpesaPayment, processMpesaCallback
} from "../_lib/mpesa.js";

function errorJson(error) {
  const status = Number.isInteger(error?.status) ? error.status : 500;
  return json({
    error: status >= 500
      ? (status === 503 ? error.message : "Something went wrong. Please try again.")
      : error.message
  }, status);
}

function paymentStatusMessage(status) {
  if (status === "paid") return "Payment confirmed. Your votes have been added.";
  if (status === "failed") return "Payment was not completed. Please try again.";
  if (status === "review") return "Payment needs a manual check. Please contact the awards team before paying again.";
  return "Waiting for M-PESA payment confirmation.";
}

async function readNomineeImage(db, settings, id) {
  const nominee = await findApprovedNominee(db, settings, id);
  if (!nominee?.profileImage?.data) return null;
  const data = nominee.profileImage.data;
  if (Buffer.isBuffer(data)) return { data, contentType: nominee.profileImage.contentType || "application/octet-stream" };
  if (data instanceof Uint8Array) return { data: new Uint8Array(data), contentType: nominee.profileImage.contentType || "application/octet-stream" };
  if (typeof data.value === "function") return { data: data.value(true), contentType: nominee.profileImage.contentType || "application/octet-stream" };
  return null;
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const pathname = url.pathname;
  if (!pathname.startsWith("/api/")) return context.next();

  let client;
  try {
    const settings = settingsFromEnv(env);

    if (request.method === "GET" && pathname === "/api/payments/config") {
      if (!env.MONGODB_URI) {
        return json({ pricePerVoteKes: VOTE_PRICE_KES, maxVotesPerPurchase: MAX_VOTES_PER_PURCHASE, paymentsEnabled: false });
      }
      const connection = await openDatabase(env);
      client = connection.client;
      const phase = await currentPhase(connection.db, settings);
      return json({
        pricePerVoteKes: VOTE_PRICE_KES,
        maxVotesPerPurchase: MAX_VOTES_PER_PURCHASE,
        paymentsEnabled: Boolean(darajaReady(settings) && phase === "voting")
      });
    }

    const connection = await openDatabase(env);
    client = connection.client;
    const { db } = connection;

    if (request.method === "GET" && pathname === "/api/health") {
      await db.command({ ping: 1 });
      return json({ status: "ok", storageMode: "mongodb" });
    }

    if (request.method === "GET" && pathname === "/api/state") {
      const [phase, nominees, categories] = await Promise.all([
        currentPhase(db, settings),
        approvedNominations(db, settings),
        currentCategories(db, settings)
      ]);
      const ready = Boolean(darajaReady(settings));
      return json({
        phase,
        categories,
        nominees: ["voting", "closed"].includes(phase) ? nominees : [],
        storageMode: "mongodb",
        votingReady: ready,
        votePriceKes: VOTE_PRICE_KES,
        paymentsEnabled: Boolean(ready && phase === "voting")
      });
    }

    if (request.method === "GET" && pathname === "/api/results") {
      if (await currentPhase(db, settings) !== "closed") {
        return json({ error: "Results will be shared after voting closes." }, 403);
      }
      return json({ results: await getResults(db, settings) });
    }

    if (request.method === "POST" && pathname === "/api/nominations") {
      if (await currentPhase(db, settings) !== "nominations") {
        return json({ error: "Nominations are not open right now." }, 409);
      }
      const body = await readJson(request, 1.5 * 1024 * 1024);
      const categories = await currentCategories(db, settings);
      const category = categories.find((item) => item.id === body.category);
      if (!category) return json({ error: "Choose a valid award category." }, 400);
      if (body.consent !== true) return json({ error: "Please confirm the nominee has agreed to be considered." }, 400);
      const profileImage = parseProfileImage(body.profileImageData);
      if (profileImage && body.publicProfileConsent !== true) {
        return json({ error: "Confirm that you have permission to publish the nominee photo before uploading it." }, 400);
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
      await db.collection("nominations").insertOne(entry);
      return json({ message: "Nomination received for staff review." }, 201);
    }

    if (request.method === "POST" && pathname === "/api/votes") {
      return json({ error: "One-time-code voting has been retired. Purchase votes using M-PESA instead." }, 410);
    }

    const callbackMatch = pathname.match(/^\/api\/payments\/mpesa\/callback\/([^/]+)$/);
    if (request.method === "POST" && callbackMatch) {
      const suppliedSecret = decodeURIComponent(callbackMatch[1]);
      if (!callbackSecretMatches(suppliedSecret, settings.mpesaCallbackSecret)) {
        return json({ error: "Not found." }, 404);
      }
      const body = await readJson(request);
      await processMpesaCallback(db, client, settings, body);
      return json({ ResultCode: 0, ResultDesc: "Accepted" });
    }

    if (request.method === "POST" && pathname === "/api/payments/mpesa/stkpush") {
      if (await currentPhase(db, settings) !== "voting") {
        return json({ error: "Paid voting is not open right now." }, 409);
      }
      if (!darajaReady(settings)) {
        return json({ error: "M-PESA payments are not configured yet. Please contact the awards team." }, 503);
      }

      const body = await readJson(request);
      const idempotencyKey = requireText(body.idempotencyKey, "Purchase request reference", 64);
      if (!/^[a-f0-9-]{36}$/i.test(idempotencyKey)) {
        return json({ error: "Refresh the checkout and try again." }, 400);
      }
      const existing = await db.collection("payments").findOne({
        electionId: settings.electionId, idempotencyKey
      });
      if (existing) {
        return json({
          paymentId: existing.paymentId,
          status: existing.status,
          quantity: existing.quantity,
          amountKes: existing.amountKes,
          nomineeName: existing.nomineeName,
          message: existing.status === "paid" ? "This purchase has already been confirmed." :
            existing.status === "failed" ? "The previous M-PESA request was rejected. You can start a new purchase." :
            existing.status === "review" ? "The previous M-PESA request needs reconciliation. Do not pay again for this purchase." :
            "This purchase request already exists. Check your phone and payment status; no second STK prompt has been sent."
        }, 202);
      }

      const nomineeId = requireText(body.nomineeId, "Nominee", 64);
      if (!ObjectId.isValid(nomineeId)) return json({ error: "Choose a valid approved nominee." }, 400);
      const nominee = await db.collection("nominations").findOne({
        _id: new ObjectId(nomineeId),
        electionId: settings.electionId,
        status: "approved"
      });
      if (!nominee) return json({ error: "That nominee is not available for voting." }, 404);

      const quantity = Number(body.quantity);
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_VOTES_PER_PURCHASE) {
        return json({ error: "Choose between 1 and " + MAX_VOTES_PER_PURCHASE + " votes per payment." }, 400);
      }
      const phoneNumber = normaliseKenyanPhone(body.phoneNumber);
      const activePayment = await db.collection("payments").findOne({
        electionId: settings.electionId,
        phoneNumber,
        status: { $in: ["initiating", "pending", "review"] }
      });
      if (activePayment) {
        return json({
          error: activePayment.status === "review"
            ? "This M-PESA number has a purchase awaiting staff reconciliation. Do not start another payment until it has been resolved."
            : "This M-PESA number already has a payment awaiting confirmation. Complete or check that payment before starting another."
        }, 409);
      }

      const amountKes = quantity * VOTE_PRICE_KES;
      const paymentId = crypto.randomUUID();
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
        await db.collection("payments").insertOne(payment);
      } catch (error) {
        if (error.code === 11000) {
          const concurrent = await db.collection("payments").findOne({ electionId: settings.electionId, idempotencyKey });
          if (concurrent) {
            return json({
              paymentId: concurrent.paymentId,
              status: concurrent.status,
              quantity: concurrent.quantity,
              amountKes: concurrent.amountKes,
              nomineeName: concurrent.nomineeName,
              message: "This purchase request already exists. No second STK prompt has been sent."
            }, 202);
          }
        }
        throw error;
      }

      try {
        const stk = await initiateMpesaPayment(settings, { accountReference, phoneNumber, amountKes });
        await db.collection("payments").updateOne(
          { paymentId, status: "initiating" },
          { $set: {
            status: "pending",
            merchantRequestId: stk.MerchantRequestID || null,
            checkoutRequestId: stk.CheckoutRequestID,
            customerMessage: String(stk.CustomerMessage || "Check your phone and enter your M-PESA PIN.").slice(0, 220),
            updatedAt: new Date()
          } }
        );
        return json({
          paymentId, status: "pending", quantity, amountKes, nomineeName: nominee.name,
          message: "M-PESA prompt sent. Check your phone and enter your PIN to complete payment."
        }, 202);
      } catch (error) {
        const uncertain = error.paymentOutcomeUnknown === true;
        const nextStatus = uncertain ? "review" : "failed";
        await db.collection("payments").updateOne(
          { paymentId, status: "initiating" },
          { $set: {
            status: nextStatus,
            resultDescription: String(error.message || "M-PESA request could not be completed.").slice(0, 220),
            updatedAt: new Date(),
            ...(uncertain ? { reviewRequiredAt: new Date() } : { failedAt: new Date() })
          } }
        );
        await recordAdminEvent(db, settings, {
          type: uncertain ? "mpesa_payment_review" : "mpesa_payment_failed",
          paymentId,
          reason: uncertain ? "stk_request_outcome_unknown" : "stk_request_rejected"
        });
        return json({
          paymentId, status: nextStatus, quantity, amountKes, nomineeName: nominee.name,
          message: uncertain
            ? "We could not confirm whether M-PESA accepted this request. Do not pay again yet; the awards team must reconcile this purchase."
            : "M-PESA rejected the payment request. No votes were added. You may start a new purchase."
        }, 202);
      }
    }

    const paymentStatusMatch = pathname.match(/^\/api\/payments\/([a-f0-9-]{36})$/i);
    if (request.method === "GET" && paymentStatusMatch) {
      const payment = await db.collection("payments").findOne({
        paymentId: paymentStatusMatch[1],
        electionId: settings.electionId
      }, {
        projection: {
          _id: 0, paymentId: 1, status: 1, nomineeName: 1, quantity: 1,
          amountKes: 1, mpesaReceiptNumber: 1, createdAt: 1, paidAt: 1
        }
      });
      if (!payment) return json({ error: "Payment reference not found." }, 404);
      return json({
        paymentId: payment.paymentId,
        status: payment.status,
        nomineeName: payment.nomineeName,
        quantity: payment.quantity,
        amountKes: payment.amountKes,
        receipt: payment.mpesaReceiptNumber || null,
        createdAt: payment.createdAt,
        paidAt: payment.paidAt || null,
        message: paymentStatusMessage(payment.status)
      });
    }

    if (pathname.startsWith("/api/admin/") && !adminAuthorized(request, settings.adminToken)) {
      return json({ error: "Staff access required." }, 401);
    }

    if (request.method === "GET" && pathname === "/api/admin/overview") {
      return json(await adminOverview(db, settings));
    }

    if (request.method === "GET" && pathname === "/api/admin/events") {
      const records = await db.collection("adminEvents")
        .find(
          { electionId: settings.electionId },
          { projection: { _id: 0, type: 1, from: 1, to: 1, count: 1, quantity: 1, amountKes: 1, createdAt: 1 } }
        )
        .sort({ createdAt: -1 }).limit(20).toArray();
      return json({
        events: records.map((event) => ({
          type: event.type,
          from: event.from || null,
          to: event.to || null,
          count: Number.isInteger(event.count) ? event.count : null,
          quantity: Number.isInteger(event.quantity) ? event.quantity : null,
          amountKes: Number.isInteger(event.amountKes) ? event.amountKes : null,
          createdAt: event.createdAt instanceof Date ? event.createdAt.toISOString() : event.createdAt || null
        }))
      });
    }

    if (request.method === "GET" && pathname === "/api/admin/payments") {
      const filter = url.searchParams.get("status") || "all";
      if (!["all", "pending", "paid", "failed", "review"].includes(filter)) {
        return json({ error: "Invalid payment status filter." }, 400);
      }
      const query = { electionId: settings.electionId };
      if (filter === "pending") query.status = { $in: ["initiating", "pending"] };
      else if (filter !== "all") query.status = filter;
      const records = await db.collection("payments")
        .find(query, {
          projection: {
            _id: 0, paymentId: 1, accountReference: 1, status: 1, nomineeName: 1,
            category: 1, phoneNumber: 1, quantity: 1, amountKes: 1,
            mpesaReceiptNumber: 1, createdAt: 1, paidAt: 1, resultDescription: 1
          }
        })
        .sort({ createdAt: -1 }).limit(100).toArray();
      return json({
        payments: records.map((entry) => ({
          ...entry,
          phoneNumber: entry.phoneNumber ? entry.phoneNumber.slice(0, 6) + "••••" + entry.phoneNumber.slice(-3) : null
        }))
      });
    }

    const reconcileMatch = pathname.match(/^\/api\/admin\/payments\/([a-f0-9-]{36})\/reconcile$/i);
    if (request.method === "POST" && reconcileMatch) {
      const body = await readJson(request);
      const paymentId = reconcileMatch[1];
      const decision = String(body.decision || "").toLowerCase();
      const note = requireText(body.note, "Reconciliation note", 500);
      if (note.length < 20) return json({ error: "Add a meaningful reconciliation note of at least 20 characters." }, 400);
      if (!["paid", "failed"].includes(decision)) return json({ error: "Choose confirm paid or mark not paid." }, 400);

      const payment = await db.collection("payments").findOne({
        electionId: settings.electionId, paymentId, status: "review"
      });
      if (!payment) return json({ error: "A payment awaiting review was not found." }, 404);

      if (decision === "paid") {
        const receipt = requireText(body.mpesaReceiptNumber, "M-PESA receipt", 20).toUpperCase();
        if (!/^[A-Z0-9]{8,20}$/.test(receipt)) {
          return json({ error: "Enter the exact M-PESA receipt from the verified transaction record." }, 400);
        }
        const session = client.startSession();
        try {
          await session.withTransaction(async () => {
            const updated = await db.collection("payments").updateOne(
              { _id: payment._id, status: "review" },
              { $set: {
                status: "paid", mpesaReceiptNumber: receipt, paidAt: new Date(),
                settlementSource: "manual_reconciliation", manualReconciliationNote: note,
                manuallyReconciledAt: new Date(), updatedAt: new Date()
              } },
              { session }
            );
            if (updated.modifiedCount !== 1) {
              throw Object.assign(new Error("This payment has already been resolved."), { status: 409 });
            }
            await db.collection("votePurchases").insertOne({
              electionId: settings.electionId, paymentId: payment.paymentId,
              nomineeId: payment.nomineeId, category: payment.category,
              quantity: payment.quantity, amountKes: payment.amountKes,
              mpesaReceiptNumber: receipt, settlementSource: "manual_reconciliation",
              createdAt: new Date()
            }, { session });
            await recordAdminEvent(db, settings, {
              type: "mpesa_payment_manually_confirmed",
              paymentId: payment.paymentId,
              quantity: payment.quantity,
              amountKes: payment.amountKes
            }, session);
          });
        } catch (error) {
          if (error.code === 11000) return json({ error: "That M-PESA receipt has already been used for another purchase." }, 409);
          throw error;
        } finally {
          await session.endSession();
        }
        return json({ message: "Payment manually reconciled as paid. The purchase votes have been credited once." });
      }

      const updated = await db.collection("payments").updateOne(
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
      if (updated.modifiedCount !== 1) return json({ error: "This payment has already been resolved." }, 409);
      await recordAdminEvent(db, settings, { type: "mpesa_payment_manually_declined", paymentId });
      return json({ message: "Payment marked as not received. No votes were credited." });
    }

    if (request.method === "POST" && pathname === "/api/admin/phase") {
      const body = await readJson(request);
      const phase = String(body.phase || "").toLowerCase();
      if (!ALLOWED_PHASES.has(phase)) return json({ error: "Choose a valid election phase." }, 400);
      const previousPhase = await currentPhase(db, settings);
      await db.collection("elections").updateOne(
        { _id: settings.electionId },
        { $set: { phase, updatedAt: new Date() }, $setOnInsert: { title: "MMU Awards", createdAt: new Date() } },
        { upsert: true }
      );
      await recordAdminEvent(db, settings, { type: "phase_changed", from: previousPhase, to: phase });
      return json({ message: "Election phase changed to " + phase + ".", phase });
    }

    if (request.method === "GET" && pathname === "/api/admin/nominations") {
      const filter = url.searchParams.get("status") || "pending";
      if (!["pending", "approved", "rejected"].includes(filter)) return json({ error: "Invalid nomination status." }, 400);
      const entries = await db.collection("nominations")
        .find({ electionId: settings.electionId, status: filter })
        .sort({ submittedAt: 1 }).toArray();
      return json({ nominations: entries.map(mapNomination) });
    }

    if (request.method === "POST" && pathname === "/api/admin/voter-tokens") {
      return json({ error: "One-time voter codes are retired. Voting now uses confirmed M-PESA purchases." }, 410);
    }

    const reviewMatch = pathname.match(/^\/api\/admin\/nominations\/([a-f\d-]+)\/(approve|reject)$/i);
    if (request.method === "POST" && reviewMatch) {
      const [, id, action] = reviewMatch;
      if (!ObjectId.isValid(id)) return json({ error: "Nomination not found." }, 404);
      const status = action === "approve" ? "approved" : "rejected";
      const result = await db.collection("nominations").updateOne(
        { _id: new ObjectId(id), electionId: settings.electionId, status: "pending" },
        { $set: { status, reviewedAt: new Date() } }
      );
      if (!result.modifiedCount) return json({ error: "Pending nomination not found." }, 404);
      await recordAdminEvent(db, settings, { type: "nomination_" + status, nominationId: id });
      return json({ message: "Nomination " + status + "." });
    }

    return json({ error: "Not found." }, 404);
  } catch (error) {
    return errorJson(error);
  } finally {
    if (client) await client.close().catch(() => {});
  }
}
