import crypto from "crypto";
import {
  db,
  doc,
  getDoc,
  updateDoc,
  collection,
  query,
  where,
  getDocs,
  runTransaction,
  serverTimestamp,
  verifyAdminRequest,
} from "../server-utils/firebaseServer.js";
import {
  setCorsHeaders,
  parseJsonBody,
  verifyCustomerOrAdminRequest,
  doesUserOwnOrder,
  logActivity,
  sendDeduplicatedLifecycleEmail,
} from "../server-utils/lifecycleHelpers.js";

function getRazorpayAuthHeader() {
  const keyId = (process.env.RAZORPAY_KEY_ID || "").trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || "").trim();
  if (!keyId || !keySecret) return null;
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
}

/**
 * Reconciles whether Razorpay already processed a refund for a payment & refundId/operationId
 * before risking a duplicate POST /refund after timeout/uncertainty.
 */
async function reconcileRazorpayRefund({ paymentId, refundId, operationId, amountPaise }) {
  const authHeader = getRazorpayAuthHeader();
  if (!authHeader || !paymentId) return { found: false };

  try {
    const resp = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refunds?count=20`,
      {
        method: "GET",
        headers: { Authorization: authHeader },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!resp.ok) return { found: false };
    const data = await resp.json().catch(() => ({}));
    const items = Array.isArray(data?.items) ? data.items : [];
    const match = items.find(
      (r) =>
        (refundId && r?.notes?.refundId === refundId) ||
        (operationId && r?.notes?.operationId === operationId) ||
        (r?.receipt && refundId && r.receipt === refundId && Number(r.amount) === Math.round(amountPaise))
    );
    if (match && match.id) {
      return {
        found: true,
        gatewayRefundId: match.id,
        gatewayStatus: match.status || "pending",
        raw: match,
      };
    }
    return { found: false };
  } catch {
    return { found: false };
  }
}

async function executeRazorpayRefund({ paymentId, amountPaise, idempotencyKey, notes = {} }) {
  const authHeader = getRazorpayAuthHeader();
  if (!authHeader) {
    return {
      ok: false,
      uncertain: false,
      error: "Razorpay API credentials (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are not configured on the server.",
    };
  }
  if (!paymentId) {
    return { ok: false, uncertain: false, error: "Original Razorpay Payment ID is missing on this order." };
  }

  try {
    const resp = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: authHeader,
        ...(idempotencyKey ? { "X-Razorpay-Idempotency": idempotencyKey } : {}),
      },
      body: JSON.stringify({
        amount: Math.round(amountPaise),
        speed: "normal",
        receipt: notes.refundId || undefined,
        notes,
      }),
      signal: AbortSignal.timeout(7000),
    });

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.id) {
      const isServerOrRateError = resp.status >= 500 || resp.status === 429;
      return {
        ok: false,
        uncertain: isServerOrRateError,
        status: resp.status,
        error: data.error?.description || data.message || `Razorpay refund API error (${resp.status}).`,
        raw: data,
      };
    }

    return {
      ok: true,
      uncertain: false,
      gatewayRefundId: data.id,
      gatewayStatus: data.status || "pending",
      raw: data,
    };
  } catch (err) {
    // Network timeout / abort -> gateway outcome is uncertain; DO NOT blindly release reservation
    return {
      ok: false,
      uncertain: true,
      error: err?.message || "Network timeout communicating with Razorpay Refund API.",
    };
  }
}

export default async function handler(req, res) {
  setCorsHeaders(res);
  if (req.method === "OPTIONS") return res.status(200).end();

  const body = parseJsonBody(req);
  const action = req.query?.action || body?.action;

  try {
    // ─────────────────────────────────────────────────────────────────────────
    // GET: Fetch Refunds (Admin sees all; Customer sees only their own)
    // ─────────────────────────────────────────────────────────────────────────
    if (req.method === "GET") {
      const authRes = await verifyCustomerOrAdminRequest(req);
      if (!authRes.authorized) {
        return res.status(401).json({ success: false, message: authRes.error || "Unauthorized." });
      }

      const { orderId } = req.query || {};
      if (orderId) {
        const orderSnap = await getDoc(doc(db, "orders", String(orderId)));
        if (orderSnap.exists() && !authRes.isAdmin && !doesUserOwnOrder(authRes, orderSnap.data())) {
          return res.status(403).json({ success: false, message: "Access denied." });
        }
        const snap = await getDocs(query(collection(db, "refunds"), where("orderId", "==", String(orderId))));
        return res.status(200).json({
          success: true,
          refunds: snap.docs.map((d) => ({ ...d.data(), id: d.id })),
        });
      }

      if (!authRes.isAdmin) {
        const snap = await getDocs(query(collection(db, "refunds"), where("customerEmail", "==", authRes.email)));
        return res.status(200).json({
          success: true,
          refunds: snap.docs.map((d) => ({ ...d.data(), id: d.id })),
        });
      }

      const allSnap = await getDocs(collection(db, "refunds"));
      const list = allSnap.docs.map((d) => ({ ...d.data(), id: d.id }));
      list.sort((a, b) => new Date(b.initiatedDate || 0) - new Date(a.initiatedDate || 0));
      return res.status(200).json({ success: true, refunds: list });
    }

    if (req.method !== "POST") {
      return res.status(405).json({ success: false, message: "Method not allowed." });
    }

    const adminAuth = await verifyAdminRequest(req);
    if (!adminAuth.authorized) {
      return res.status(401).json({ success: false, message: adminAuth.error || "Administrator privileges required." });
    }
    const adminIdentifier = adminAuth.email || adminAuth.uid || "Admin";

    // ─────────────────────────────────────────────────────────────────────────
    // ACTION: initiate (Transactional Balance Reservation -> Razorpay -> Reconcile)
    // ─────────────────────────────────────────────────────────────────────────
    if (action === "initiate") {
      const {
        orderId,
        creditNoteId = null,
        amount,
        refundMethod = "Original Payment Method",
        refundReason = "Order Cancelled / Returned",
        authorizationNote = "",
        idempotencyKey = "",
      } = body;

      if (!orderId) return res.status(400).json({ success: false, message: "orderId is required." });

      const orderRef = doc(db, "orders", String(orderId));
      const existingQuery = query(collection(db, "refunds"), where("orderId", "==", String(orderId)));
      const year = new Date().getFullYear();
      const counterRef = doc(db, "counters", `refund_${year}`);
      const nowIso = new Date().toISOString();
      const operationId = `OP-${crypto.randomUUID()}`;

      // STEP 1: Atomic Firestore Transaction to reserve balance & allocate sequential Refund ID
      const reservation = await runTransaction(db, async (tx) => {
        const [orderSnap, existingSnap, counterSnap] = await Promise.all([
          tx.get(orderRef),
          tx.get(existingQuery),
          tx.get(counterRef),
        ]);

        if (!orderSnap.exists()) {
          return { errorStatus: 404, message: "Order not found." };
        }

        const orderData = orderSnap.data();
        const payMethod = String(orderData.paymentMethod || "").toUpperCase();
        const payStatus = String(orderData.paymentStatus || "").toUpperCase();
        const isCod = payMethod === "COD" || payMethod.includes("CASH");

        if (isCod && payStatus !== "PAID" && payStatus !== "COD COLLECTED") {
          return {
            errorStatus: 400,
            codNotCollected: true,
            message: "Payment was never collected on this COD order. Refund cannot be processed.",
          };
        }

        if (["PENDING", "FAILED", "VOIDED", "COD PENDING"].includes(payStatus)) {
          return {
            errorStatus: 400,
            message: `Cannot initiate refund for order with payment status "${orderData.paymentStatus}".`,
          };
        }

        const existingRefunds = existingSnap.docs.map((d) => ({ ...d.data(), id: d.id }));
        if (idempotencyKey) {
          const dup = existingRefunds.find((r) => r.idempotencyKey === idempotencyKey);
          if (dup) {
            return { alreadyProcessed: true, refund: dup, orderData };
          }
        }

        const requestedAmount = Number(amount || orderData.totalAmount || orderData.total || 0);
        if (Number.isNaN(requestedAmount) || requestedAmount <= 0) {
          return { errorStatus: 400, message: "Refund amount must be greater than ₹0." };
        }

        const isGatewayRefund = refundMethod === "Original Payment Method" && !isCod;
        if (!isGatewayRefund && refundMethod === "Manual Refund Record" && !String(authorizationNote || "").trim()) {
          return {
            errorStatus: 400,
            message: "Authorization note / reference is required for Manual Refund Records.",
          };
        }

        const committedOrHeld = existingRefunds
          .filter((r) => ["Successful", "Processing", "Pending", "Uncertain", "Retrying"].includes(r.status))
          .reduce((acc, r) => acc + Number(r.refundAmount || 0), 0);

        const orderPaidTotal = Number(orderData.totalAmount || orderData.total || 0);
        const trackedHeld = Math.max(
          committedOrHeld,
          Number(orderData.refundedAmountTotal || 0) + Number(orderData.refundReservedTotal || 0)
        );

        if (trackedHeld + requestedAmount > orderPaidTotal + 0.5) {
          return {
            errorStatus: 400,
            message: `Refund amount (₹${requestedAmount}) exceeds remaining refundable balance (₹${Math.max(0, orderPaidTotal - trackedHeld)}).`,
          };
        }

        const nextSeq = counterSnap.exists() ? Number(counterSnap.data().seq || 0) + 1 : 1;
        const refundId = `REF-VLZ-${year}-${String(nextSeq).padStart(4, "0")}`;
        const effectiveIdemKey = idempotencyKey || `${orderId}_${refundId}`;
        const rzpPaymentId = orderData.razorpayPaymentId || orderData.paymentDetails?.razorpayPaymentId || "";
        const customerEmail = String(orderData.email || orderData.shippingAddress?.email || "").trim().toLowerCase();
        const customerName = orderData.customerName || orderData.shippingAddress?.name || "Valued Client";

        const initialStatus = isGatewayRefund ? "Pending" : "Successful";
        const refundRecord = {
          refundId,
          operationId,
          orderId,
          orderNumber: orderData.orderNumber || orderId,
          creditNoteId: creditNoteId || null,
          customerId: orderData.userId || "guest",
          customerName,
          customerEmail,
          paymentGateway: isGatewayRefund ? "Razorpay" : refundMethod,
          originalTransactionId: rzpPaymentId || orderData.razorpayOrderId || "MANUAL",
          gatewayRefundId: null,
          refundAmount: requestedAmount,
          isPartial: requestedAmount < orderPaidTotal,
          refundMethod,
          refundReason: String(refundReason).trim(),
          authorizationNote: String(authorizationNote || "").trim(),
          status: initialStatus,
          failureReason: null,
          idempotencyKey: effectiveIdemKey,
          initiatedBy: adminIdentifier,
          initiatedDate: nowIso,
          completionDate: isGatewayRefund ? null : nowIso,
          createdAt: serverTimestamp(),
        };

        tx.set(counterRef, { seq: nextSeq, year, prefix: "REF-VLZ", updatedAt: serverTimestamp() }, { merge: true });
        tx.set(doc(db, "refunds", refundId), refundRecord);

        const prevReserved = Number(orderData.refundReservedTotal || 0);
        const prevRefunded = Number(orderData.refundedAmountTotal || 0);

        tx.update(orderRef, {
          refundStatus: initialStatus,
          latestRefundId: refundId,
          refundReservedTotal: isGatewayRefund ? Number((prevReserved + requestedAmount).toFixed(2)) : prevReserved,
          refundedAmountTotal: isGatewayRefund ? prevRefunded : Number((prevRefunded + requestedAmount).toFixed(2)),
          updatedAt: serverTimestamp(),
        });

        return {
          reserved: true,
          isGatewayRefund,
          refundRecord,
          rzpPaymentId,
          orderPaidTotal,
          previousRefundStatus: orderData.refundStatus || "Not Applicable",
        };
      });

      if (reservation.errorStatus) {
        return res.status(reservation.errorStatus).json({
          success: false,
          ...(reservation.codNotCollected ? { codNotCollected: true } : {}),
          message: reservation.message,
        });
      }

      if (reservation.alreadyProcessed) {
        return res.status(200).json({
          success: true,
          alreadyProcessed: true,
          message: "Duplicate refund prevented via idempotency check.",
          refund: reservation.refund,
        });
      }

      const { refundRecord, isGatewayRefund, rzpPaymentId, previousRefundStatus } = reservation;
      const refundId = refundRecord.refundId;
      const requestedAmount = refundRecord.refundAmount;
      let finalRefundStatus = refundRecord.status;
      let gatewayRefundId = null;
      let failureReason = "";
      let completionDate = refundRecord.completionDate;

      // STEP 2: Execute Razorpay Refund ONLY after atomic balance reservation committed
      if (isGatewayRefund) {
        let rzpResult = await executeRazorpayRefund({
          paymentId: rzpPaymentId,
          amountPaise: Math.round(requestedAmount * 100),
          idempotencyKey: refundRecord.idempotencyKey,
          notes: {
            orderId,
            orderNumber: refundRecord.orderNumber,
            refundId,
            operationId,
            reason: refundReason,
          },
        });

        // If gateway response was uncertain (timeout/5xx), reconcile before declaring failed
        if (!rzpResult.ok && rzpResult.uncertain) {
          const recon = await reconcileRazorpayRefund({
            paymentId: rzpPaymentId,
            refundId,
            operationId,
            amountPaise: Math.round(requestedAmount * 100),
          });
          if (recon.found) {
            rzpResult = {
              ok: true,
              gatewayRefundId: recon.gatewayRefundId,
              gatewayStatus: recon.gatewayStatus,
            };
          }
        }

        const finishIso = new Date().toISOString();
        if (!rzpResult.ok) {
          finalRefundStatus = rzpResult.uncertain ? "Uncertain" : "Failed";
          failureReason = rzpResult.error;

          await runTransaction(db, async (tx) => {
            const ordSnap = await tx.get(orderRef);
            const ord = ordSnap.exists() ? ordSnap.data() : {};
            const curRes = Number(ord.refundReservedTotal || 0);
            // Release reservation ONLY on explicit failure; hold it on Uncertain gateway state
            const nextRes = rzpResult.uncertain ? curRes : Math.max(0, Number((curRes - requestedAmount).toFixed(2)));
            tx.update(doc(db, "refunds", refundId), {
              status: finalRefundStatus,
              failureReason,
              updatedAt: serverTimestamp(),
            });
            tx.update(orderRef, {
              refundStatus: finalRefundStatus,
              refundReservedTotal: nextRes,
              updatedAt: serverTimestamp(),
            });
          });
        } else {
          gatewayRefundId = rzpResult.gatewayRefundId;
          finalRefundStatus = rzpResult.gatewayStatus === "processed" ? "Successful" : "Processing";
          if (finalRefundStatus === "Successful") completionDate = finishIso;

          await runTransaction(db, async (tx) => {
            const ordSnap = await tx.get(orderRef);
            const ord = ordSnap.exists() ? ordSnap.data() : {};
            const curRes = Number(ord.refundReservedTotal || 0);
            const curDone = Number(ord.refundedAmountTotal || 0);
            tx.update(doc(db, "refunds", refundId), {
              status: finalRefundStatus,
              gatewayRefundId,
              completionDate,
              failureReason: null,
              updatedAt: serverTimestamp(),
            });
            tx.update(orderRef, {
              refundStatus: finalRefundStatus,
              refundReservedTotal: Math.max(0, Number((curRes - requestedAmount).toFixed(2))),
              refundedAmountTotal: Number((curDone + requestedAmount).toFixed(2)),
              updatedAt: serverTimestamp(),
            });
          });
        }
      }

      if (creditNoteId) {
        await updateDoc(doc(db, "creditNotes", creditNoteId), {
          refundStatus: finalRefundStatus,
          refundId,
        }).catch(() => {});
      }

      await logActivity({
        entityType: "refund",
        entityId: refundId,
        orderId,
        action: `REFUND_${finalRefundStatus.toUpperCase()}`,
        previousValue: previousRefundStatus,
        newValue: `${finalRefundStatus} (₹${requestedAmount})`,
        performedBy: adminIdentifier,
        actorRole: adminAuth.role,
        notes: failureReason || refundReason,
      });

      const emailEventType =
        finalRefundStatus === "Failed" || finalRefundStatus === "Uncertain"
          ? "refund_failed"
          : finalRefundStatus === "Successful"
          ? "refund_completed"
          : "refund_initiated";

      await sendDeduplicatedLifecycleEmail({
        dedupKey: `ref_${refundId}_${finalRefundStatus}`,
        eventType: emailEventType,
        orderId,
        recipientEmail: refundRecord.customerEmail,
        customerName: refundRecord.customerName,
        context: {
          orderNumber: refundRecord.orderNumber,
          amount: requestedAmount,
          method: refundMethod,
          gatewayRefundId,
        },
      });

      const updatedRefund = {
        ...refundRecord,
        status: finalRefundStatus,
        gatewayRefundId,
        failureReason: failureReason || null,
        completionDate,
      };

      if (finalRefundStatus === "Failed" || finalRefundStatus === "Uncertain") {
        return res.status(502).json({
          success: false,
          refund: updatedRefund,
          message:
            finalRefundStatus === "Uncertain"
              ? `Gateway timeout/uncertainty: refund ${refundId} held for reconciliation before retry.`
              : `Gateway refund failed: ${failureReason}.`,
        });
      }

      return res.status(200).json({
        success: true,
        message: `Refund ${refundId} (${finalRefundStatus}) recorded.`,
        refund: updatedRefund,
      });
    }

    // ─────────────────────────────────────────────────────────────────────────
    // ACTION: retry (Reconcile with Razorpay first, never double-refund if processed)
    // ─────────────────────────────────────────────────────────────────────────
    if (action === "retry") {
      const { refundId } = body;
      if (!refundId) return res.status(400).json({ success: false, message: "refundId is required." });

      const refDocRef = doc(db, "refunds", String(refundId));
      const claimResult = await runTransaction(db, async (tx) => {
        const refSnap = await tx.get(refDocRef);
        if (!refSnap.exists()) return { errorStatus: 404, message: "Refund record not found." };
        const refundData = refSnap.data();

        if (!["Failed", "Uncertain"].includes(refundData.status)) {
          return {
            errorStatus: 400,
            message: `Only Failed or Uncertain refunds can be retried/reconciled. Current status: ${refundData.status}`,
          };
        }

        const orderRef = doc(db, "orders", refundData.orderId);
        const ordSnap = await tx.get(orderRef);
        const ordData = ordSnap.exists() ? ordSnap.data() : {};

        // If previously Failed (released), re-reserve cleanly inside transaction
        if (refundData.status === "Failed") {
          const held = Number(ordData.refundedAmountTotal || 0) + Number(ordData.refundReservedTotal || 0);
          const paid = Number(ordData.totalAmount || ordData.total || 0);
          if (held + Number(refundData.refundAmount) > paid + 0.5) {
            return { errorStatus: 400, message: "Refund amount exceeds remaining refundable balance." };
          }
          if (ordSnap.exists()) {
            tx.update(orderRef, {
              refundReservedTotal: Number((Number(ordData.refundReservedTotal || 0) + Number(refundData.refundAmount)).toFixed(2)),
            });
          }
        }

        tx.update(refDocRef, { status: "Retrying", lastRetryAt: new Date().toISOString() });
        return { claimed: true, refundData, prevStatus: refundData.status };
      });

      if (claimResult.errorStatus) {
        return res.status(claimResult.errorStatus).json({ success: false, message: claimResult.message });
      }

      const { refundData, prevStatus } = claimResult;
      const amountNum = Number(refundData.refundAmount);
      const amountPaise = Math.round(amountNum * 100);
      const orderRef = doc(db, "orders", refundData.orderId);

      // Reconcile FIRST with Razorpay before issuing any new refund POST!
      let rzpResult = { ok: false };
      const recon = await reconcileRazorpayRefund({
        paymentId: refundData.originalTransactionId,
        refundId,
        operationId: refundData.operationId,
        amountPaise,
      });

      if (recon.found) {
        rzpResult = {
          ok: true,
          gatewayRefundId: recon.gatewayRefundId,
          gatewayStatus: recon.gatewayStatus,
        };
      } else {
        const retryKey = `${refundId}_RETRY_${Date.now()}`;
        rzpResult = await executeRazorpayRefund({
          paymentId: refundData.originalTransactionId,
          amountPaise,
          idempotencyKey: retryKey,
          notes: {
            orderId: refundData.orderId,
            refundId,
            operationId: refundData.operationId || refundId,
            retry: "true",
          },
        });
      }

      const nowIso = new Date().toISOString();
      if (!rzpResult.ok) {
        const nextFailStatus = rzpResult.uncertain ? "Uncertain" : "Failed";
        await runTransaction(db, async (tx) => {
          const ordSnap = await tx.get(orderRef);
          const ord = ordSnap.exists() ? ordSnap.data() : {};
          const nextRes = rzpResult.uncertain
            ? Number(ord.refundReservedTotal || 0)
            : Math.max(0, Number((Number(ord.refundReservedTotal || 0) - amountNum).toFixed(2)));
          tx.update(refDocRef, {
            status: nextFailStatus,
            failureReason: rzpResult.error,
            lastRetryAt: nowIso,
            lastRetryBy: adminIdentifier,
          });
          if (ordSnap.exists()) {
            tx.update(orderRef, {
              refundStatus: nextFailStatus,
              refundReservedTotal: nextRes,
              updatedAt: serverTimestamp(),
            });
          }
        });
        return res.status(502).json({ success: false, status: nextFailStatus, message: `Retry failed: ${rzpResult.error}` });
      }

      const newStatus = rzpResult.gatewayStatus === "processed" ? "Successful" : "Processing";
      await runTransaction(db, async (tx) => {
        const ordSnap = await tx.get(orderRef);
        const ord = ordSnap.exists() ? ordSnap.data() : {};
        tx.update(refDocRef, {
          status: newStatus,
          gatewayRefundId: rzpResult.gatewayRefundId,
          failureReason: null,
          completionDate: newStatus === "Successful" ? nowIso : null,
          lastRetryAt: nowIso,
          lastRetryBy: adminIdentifier,
        });
        if (ordSnap.exists()) {
          tx.update(orderRef, {
            refundStatus: newStatus,
            refundReservedTotal: Math.max(0, Number((Number(ord.refundReservedTotal || 0) - amountNum).toFixed(2))),
            refundedAmountTotal: Number((Number(ord.refundedAmountTotal || 0) + amountNum).toFixed(2)),
            updatedAt: serverTimestamp(),
          });
        }
      });

      if (refundData.creditNoteId) {
        await updateDoc(doc(db, "creditNotes", refundData.creditNoteId), {
          refundStatus: newStatus,
        }).catch(() => {});
      }

      await logActivity({
        entityType: "refund",
        entityId: refundId,
        orderId: refundData.orderId,
        action: recon.found ? "REFUND_RECONCILED" : "REFUND_RETRIED",
        previousValue: prevStatus,
        newValue: newStatus,
        performedBy: adminIdentifier,
        actorRole: adminAuth.role,
      });

      await sendDeduplicatedLifecycleEmail({
        dedupKey: `ref_${refundId}_${newStatus}_retry`,
        eventType: newStatus === "Successful" ? "refund_completed" : "refund_initiated",
        orderId: refundData.orderId,
        recipientEmail: refundData.customerEmail,
        customerName: refundData.customerName,
        context: {
          orderNumber: refundData.orderNumber || refundData.orderId,
          amount: refundData.refundAmount,
          method: refundData.refundMethod,
          gatewayRefundId: rzpResult.gatewayRefundId,
        },
      });

      return res.status(200).json({
        success: true,
        reconciled: Boolean(recon.found),
        message: recon.found
          ? `Existing Razorpay refund (${rzpResult.gatewayRefundId}) reconciled cleanly.`
          : `Refund ${refundId} retry succeeded (${newStatus}).`,
        status: newStatus,
        gatewayRefundId: rzpResult.gatewayRefundId,
      });
    }

    return res.status(400).json({ success: false, message: `Unsupported action: ${action}` });
  } catch (error) {
    console.error("[Refunds API Error]:", error);
    return res.status(500).json({ success: false, message: error?.message || "Internal server error." });
  }
}
