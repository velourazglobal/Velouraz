import crypto from "crypto";
import {
  db,
  doc,
  setDoc,
  updateDoc,
  collection,
  query,
  where,
  getDocs,
  runTransaction,
  serverTimestamp,
  safeStructuredLog,
} from "../server-utils/firebaseServer.js";
import {
  confirmOrderPaymentAndDeductStockAtomic,
  dispatchOrderConfirmationEmailsUnified,
} from "../server-utils/lifecycleHelpers.js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use POST." });
  }

  try {
    const webhookSignature = req.headers["x-razorpay-signature"];
    const webhookSecret = String(process.env.RAZORPAY_WEBHOOK_SECRET || process.env.RAZORPAY_KEY_SECRET || "")
      .trim()
      .replace(/^['"]|['"]$/g, "");

    if (!webhookSignature) {
      console.warn("[Webhook Warning] Missing x-razorpay-signature header.");
      return res.status(400).json({ error: "Missing x-razorpay-signature header." });
    }

    if (!webhookSecret) {
      console.error("[Webhook Error] RAZORPAY_WEBHOOK_SECRET or RAZORPAY_KEY_SECRET is not configured.");
      return res.status(500).json({ error: "Webhook secret is not configured on server." });
    }

    // Retrieve raw body for HMAC signature verification
    let rawBody = req.rawBody;
    if (!rawBody) {
      if (typeof req.body === "string") {
        rawBody = req.body;
      } else if (Buffer.isBuffer(req.body)) {
        rawBody = req.body.toString("utf8");
      } else if (typeof req.body === "object") {
        rawBody = JSON.stringify(req.body);
      }
    }

    // Verify HMAC-SHA256 signature
    const generatedSignature = crypto
      .createHmac("sha256", webhookSecret)
      .update(rawBody)
      .digest("hex");

    let isSignatureValid = false;
    try {
      const genBuf = Buffer.from(generatedSignature, "utf8");
      const sigBuf = Buffer.from(webhookSignature, "utf8");
      if (genBuf.length === sigBuf.length && crypto.timingSafeEqual(genBuf, sigBuf)) {
        isSignatureValid = true;
      }
    } catch {
      isSignatureValid = false;
    }

    if (!isSignatureValid) {
      console.warn("[Webhook Signature Mismatch] Signature validation failed.");
      return res.status(400).json({ error: "Invalid webhook signature." });
    }

    // Parse payload
    let event = req.body;
    if (typeof event === "string") {
      try {
        event = JSON.parse(event);
      } catch {
        return res.status(400).json({ error: "Invalid JSON payload." });
      }
    }

    const eventId = event?.id;
    const eventType = event?.event;

    console.log(`[Razorpay Webhook Received] Event: ${eventType}, ID: ${eventId}`);

    // Atomic deduplication claim using Firestore transaction (prevents concurrent duplicate processing; allows safe retry on FAILED)
    const webhookDocRef = eventId ? doc(db, "processed_webhooks", eventId) : null;
    if (webhookDocRef) {
      const claimed = await runTransaction(db, async (tx) => {
        const webhookSnap = await tx.get(webhookDocRef);
        const existing = webhookSnap.exists() ? webhookSnap.data() : null;
        if (existing && (existing.status === "PROCESSED" || existing.status === "PROCESSING" || (!existing.status && webhookSnap.exists()))) {
          return false;
        }
        tx.set(
          webhookDocRef,
          {
            eventId,
            eventType,
            status: "PROCESSING",
            claimedAt: new Date().toISOString(),
          },
          { merge: true }
        );
        return true;
      });
      if (!claimed) {
        safeStructuredLog("razorpay-webhook", "duplicate_event_ignored", { eventId, eventType });
        return res.status(200).json({ status: "already_processed", deduplicated: true, eventId });
      }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // EVENT: payment.captured or order.paid
    // ─────────────────────────────────────────────────────────────────────────
    if (eventType === "payment.captured" || eventType === "order.paid") {
      const paymentEntity = event?.payload?.payment?.entity;
      const razorpayOrderId = paymentEntity?.order_id || event?.payload?.order?.entity?.id;
      const razorpayPaymentId = paymentEntity?.id;

      if (!razorpayOrderId) {
        return res.status(200).json({ status: "ignored_missing_order_id" });
      }

      // Find order in Firestore
      const q = query(
        collection(db, "orders"),
        where("razorpayOrderId", "==", razorpayOrderId)
      );
      const querySnap = await getDocs(q);

      if (!querySnap.empty) {
        const orderDoc = querySnap.docs[0];
        const atomicResult = await confirmOrderPaymentAndDeductStockAtomic({
          orderId: orderDoc.id,
          razorpayOrderId,
          razorpayPaymentId,
          webhookEventId: eventId || null,
          source: "razorpay_webhook",
          extraOrderUpdates: { webhookProcessedAt: new Date().toISOString() },
        });

        if (atomicResult && !atomicResult.notFound) {
          // Unified awaited email dispatch (deduplicated & safely retryable on prior failure)
          await dispatchOrderConfirmationEmailsUnified(atomicResult.orderData, "razorpay_webhook");

          if (atomicResult.alreadyPaid) {
            safeStructuredLog("razorpay-webhook", "order_already_paid", { orderId: orderDoc.id, eventId });
            if (webhookDocRef) {
              await setDoc(webhookDocRef, { status: "PROCESSED", processedAt: serverTimestamp() }, { merge: true }).catch(() => {});
            }
            return res.status(200).json({ status: "already_paid", deduplicated: atomicResult.alreadyDeducted });
          }

          safeStructuredLog("razorpay-webhook", "order_confirmed_atomic", {
            orderId: orderDoc.id,
            deductedItems: atomicResult.deductions?.length || 0,
            alreadyDeducted: atomicResult.alreadyDeducted,
          });
        }
      }

      if (webhookDocRef) {
        await setDoc(webhookDocRef, { status: "PROCESSED", processedAt: serverTimestamp() }, { merge: true }).catch(() => {});
      }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // EVENT: payment.failed
    // ─────────────────────────────────────────────────────────────────────────
    if (eventType === "payment.failed") {
      const paymentEntity = event?.payload?.payment?.entity;
      const razorpayOrderId = paymentEntity?.order_id;
      const failureReason = paymentEntity?.error_description || paymentEntity?.error_reason || "Payment failed";

      if (razorpayOrderId) {
        const q = query(
          collection(db, "orders"),
          where("razorpayOrderId", "==", razorpayOrderId)
        );
        const querySnap = await getDocs(q);

        if (!querySnap.empty) {
          const orderDoc = querySnap.docs[0];
          const orderData = orderDoc.data();

          if (orderData.paymentStatus !== "PAID") {
            await updateDoc(orderDoc.ref, {
              paymentStatus: "FAILED",
              failureReason,
              updatedAt: serverTimestamp(),
            });
            console.log(`[Webhook Failed] Order ${orderDoc.id} marked as FAILED: ${failureReason}`);
          }
        }
      }
    }

    return res.status(200).json({ status: "ok", received: true });
  } catch (error) {
    console.error("[Webhook Exception]:", error);
    return res.status(500).json({ error: error.message || "Webhook processing failed." });
  }
}

