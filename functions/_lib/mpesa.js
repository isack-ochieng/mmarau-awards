import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import { darajaTimestamp, normaliseKenyanPhone, recordAdminEvent } from "./shared.js";

let cachedAccessToken = "";
let cachedAccessTokenExpiresAt = 0;

function darajaBase(settings) {
  return settings.mpesaEnvironment === "sandbox"
    ? "https://sandbox.safaricom.co.ke"
    : "https://api.safaricom.co.ke";
}

export function callbackSecretMatches(suppliedSecret, expectedSecret) {
  if (!expectedSecret || typeof suppliedSecret !== "string") return false;
  const supplied = Buffer.from(suppliedSecret);
  const expected = Buffer.from(expectedSecret);
  return supplied.length === expected.length && supplied.length > 0 && timingSafeEqual(supplied, expected);
}

async function getAccessToken(settings) {
  if (cachedAccessToken && Date.now() < cachedAccessTokenExpiresAt - 60000) return cachedAccessToken;
  const credentials = Buffer.from(settings.mpesaConsumerKey + ":" + settings.mpesaConsumerSecret).toString("base64");
  const response = await fetch(darajaBase(settings) + "/oauth/v1/generate?grant_type=client_credentials", {
    headers: { authorization: "Basic " + credentials, accept: "application/json" },
    signal: AbortSignal.timeout(15000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token) {
    throw new Error("M-PESA authentication failed. Check the Daraja credentials and environment.");
  }
  cachedAccessToken = payload.access_token;
  cachedAccessTokenExpiresAt = Date.now() + Math.max(60, Number(payload.expires_in) || 3599) * 1000;
  return cachedAccessToken;
}

export async function initiateMpesaPayment(settings, { accountReference, phoneNumber, amountKes }) {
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

  const accessToken = await getAccessToken(settings);
  let response;
  try {
    response = await fetch(darajaBase(settings) + "/mpesa/stkpush/v1/processrequest", {
      method: "POST",
      headers: {
        authorization: "Bearer " + accessToken,
        "content-type": "application/json",
        accept: "application/json"
      },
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
    const explicitlyRejected = Boolean(result?.ResponseCode && result.ResponseCode !== "0");
    throw Object.assign(
      new Error(String(result?.errorMessage || result?.ResponseDescription ||
        "M-PESA could not confirm whether the payment request was accepted.").slice(0, 220)),
      { paymentOutcomeUnknown: !explicitlyRejected }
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

export async function processMpesaCallback(db, client, settings, body) {
  const callback = body?.Body?.stkCallback;
  if (!callback || typeof callback.CheckoutRequestID !== "string") return;

  const payment = await db.collection("payments").findOne({
    electionId: settings.electionId,
    checkoutRequestId: callback.CheckoutRequestID
  });
  if (!payment) return;

  const resultCode = Number(callback.ResultCode);
  if (resultCode !== 0) {
    const update = await db.collection("payments").updateOne(
      { _id: payment._id, status: { $in: ["initiating", "pending"] } },
      { $set: {
        status: "failed",
        resultCode,
        resultDescription: String(callback.ResultDesc || "Payment was not completed.").slice(0, 220),
        updatedAt: new Date(),
        failedAt: new Date()
      } }
    );
    if (update.modifiedCount) {
      await recordAdminEvent(db, settings, { type: "mpesa_payment_failed", paymentId: payment.paymentId, resultCode });
    }
    return;
  }

  const metadata = callbackMetadata(callback.CallbackMetadata?.Item);
  const receivedAmount = Number(metadata.Amount);
  const receipt = typeof metadata.MpesaReceiptNumber === "string" ? metadata.MpesaReceiptNumber.trim().toUpperCase() : "";
  let paidPhone = "";
  try { paidPhone = normaliseKenyanPhone(String(metadata.PhoneNumber || "")); } catch {}
  const detailsMatch = receivedAmount === payment.amountKes &&
    paidPhone === payment.phoneNumber &&
    /^[A-Z0-9]{8,20}$/.test(receipt);

  if (!detailsMatch) {
    const update = await db.collection("payments").updateOne(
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
    if (update.modifiedCount) {
      await recordAdminEvent(db, settings, { type: "mpesa_payment_review", paymentId: payment.paymentId });
    }
    return;
  }

  const session = client.startSession();
  try {
    await session.withTransaction(async () => {
      const updated = await db.collection("payments").updateOne(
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
      await db.collection("votePurchases").insertOne({
        electionId: settings.electionId,
        paymentId: payment.paymentId,
        nomineeId: payment.nomineeId,
        category: payment.category,
        quantity: payment.quantity,
        amountKes: payment.amountKes,
        mpesaReceiptNumber: receipt,
        createdAt: new Date()
      }, { session });
      await recordAdminEvent(db, settings, {
        type: "mpesa_payment_confirmed",
        paymentId: payment.paymentId,
        quantity: payment.quantity,
        amountKes: payment.amountKes
      }, session);
    });
  } finally {
    await session.endSession();
  }
}
