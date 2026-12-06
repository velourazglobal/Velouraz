import crypto from "crypto";
import {
  db,
  doc,
  getDoc,
  collection,
  query,
  where,
  getDocs,
} from "../server-utils/firebaseServer.js";
import {
  confirmOrderPaymentAndDeductStockAtomic,
  dispatchOrderConfirmationEmailsUnified,
} from "../server-utils/lifecycleHelpers.js";

export default async function handler(req, res) {
  // Enable CORS
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS,PATCH,DELETE,POST,PUT");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization"
  );

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  // ─── GET: Check order status & reconcile with Razorpay if pending ──────────
  if (req.method === "GET") {
    const { orderId, razorpayOrderId } = req.query || {};

    if (!orderId && !razorpayOrderId) {
      return res.status(400).json({ error: "orderId or razorpayOrderId query parameter is required." });
    }

    try {
      let orderDoc = null;
      let orderData = null;

      if (orderId) {
        const docRef = doc(db, "orders", orderId);
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          orderDoc = snap;
          orderData = snap.data();
        }
      }

      if (!orderData && razorpayOrderId) {
        const q = query(collection(db, "orders"), where("razorpayOrderId", "==", razorpayOrderId));
        const snap = await getDocs(q);
        if (!snap.empty) {
          orderDoc = snap.docs[0];
          orderData = orderDoc.data();
        }
      }

      if (!orderData) {
        return res.status(404).json({ error: "Order not found." });
      }

      // If order is still PENDING and razorpayOrderId exists, reconcile status with Razorpay
      if (orderData.paymentStatus === "PENDING" && orderData.razorpayOrderId) {
        const keyId = process.env.RAZORPAY_KEY_ID || process.env.VITE_RAZORPAY_KEY_ID;
        const keySecret = process.env.RAZORPAY_KEY_SECRET;

        if (keyId && keySecret) {
          try {
            const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
            const rzpRes = await fetch(
              `https://api.razorpay.com/v1/orders/${orderData.razorpayOrderId}/payments`,
              {
                headers: { Authorization: authHeader },
              }
            );

            if (rzpRes.ok) {
              const paymentsData = await rzpRes.json();
              const items = paymentsData.items || [];
              const capturedPayment = items.find((p) => p.status === "captured" || p.status === "authorized");

              if (capturedPayment) {
                const reconciled = await confirmOrderPaymentAndDeductStockAtomic({
                  orderId: orderDoc.id,
                  razorpayOrderId: orderData.razorpayOrderId,
                  razorpayPaymentId: capturedPayment.id,
                  source: "verify_payment_get_reconcile",
                });
                if (reconciled && !reconciled.notFound) {
                  orderData = reconciled.orderData;
                  await dispatchOrderConfirmationEmailsUnified(orderData, "verify_payment_get_reconcile");
                }
              }
            }
          } catch (fetchErr) {
            console.warn("[Order Status Reconciliation Notice]:", fetchErr?.message);
          }
        }
      }

      return res.status(200).json({
        success: true,
        orderId: orderDoc.id,
        orderNumber: orderData.orderNumber || orderDoc.id,
        paymentStatus: orderData.paymentStatus,
        orderStatus: orderData.orderStatus,
        paymentMethod: orderData.paymentMethod,
        razorpayPaymentId: orderData.razorpayPaymentId || null,
        totalAmount: orderData.totalAmount || orderData.total,
        currency: orderData.currency || "INR",
        customerName: orderData.customerName,
        items: orderData.items,
        createdAt: orderData.createdAt,
      });
    } catch (err) {
      console.error("[Order Status API Error]:", err);
      return res.status(500).json({ error: err.message || "Failed to fetch order status." });
    }
  }

  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed. Use GET or POST.",
    });
  }

  try {
    let body = req.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        return res.status(400).json({
          success: false,
          message: "Invalid JSON in request body.",
        });
      }
    }

    const {
      order_id,
      payment_id,
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      signature,
      orderId: internalOrderId,
    } = body || {};

    const resolvedOrderId = order_id || razorpay_order_id;
    const resolvedPaymentId = payment_id || razorpay_payment_id;
    const resolvedSignature = signature || razorpay_signature;

    // Check for missing required fields
    if (!resolvedOrderId || !resolvedPaymentId || !resolvedSignature) {
      return res.status(400).json({
        success: false,
        message: "Missing required payment fields: razorpay_order_id, razorpay_payment_id, and razorpay_signature are required.",
        missing: {
          razorpay_order_id: !resolvedOrderId,
          razorpay_payment_id: !resolvedPaymentId,
          razorpay_signature: !resolvedSignature,
        },
      });
    }

    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    const keyId = process.env.RAZORPAY_KEY_ID || process.env.VITE_RAZORPAY_KEY_ID;

    if (!keySecret) {
      console.error("[Razorpay Verify] RAZORPAY_KEY_SECRET is not configured on server.");
      return res.status(500).json({
        success: false,
        message: "Razorpay secret key is not configured on the server.",
      });
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 1. Cryptographic HMAC-SHA256 Signature Verification
    // ─────────────────────────────────────────────────────────────────────────────
    const textToSign = `${resolvedOrderId}|${resolvedPaymentId}`;
    const generatedSignature = crypto
      .createHmac("sha256", keySecret)
      .update(textToSign)
      .digest("hex");

    let isSignatureValid = false;
    try {
      const genBuf = Buffer.from(generatedSignature, "utf8");
      const sigBuf = Buffer.from(resolvedSignature, "utf8");
      if (genBuf.length === sigBuf.length && crypto.timingSafeEqual(genBuf, sigBuf)) {
        isSignatureValid = true;
      }
    } catch {
      isSignatureValid = false;
    }

    if (!isSignatureValid) {
      console.warn(
        `[Signature Mismatch] Order: ${resolvedOrderId}, Payment: ${resolvedPaymentId}. Received: ${resolvedSignature}, Generated: ${generatedSignature}`
      );
      return res.status(400).json({
        success: false,
        verified: false,
        message: "Payment signature verification failed. Signature mismatch.",
      });
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 2. Locate Pending Order in Firestore
    // ─────────────────────────────────────────────────────────────────────────────
    let targetOrderDoc = null;
    let targetOrderId = null;
    let orderData = null;

    // A. Search by razorpayOrderId
    try {
      const q = query(
        collection(db, "orders"),
        where("razorpayOrderId", "==", resolvedOrderId)
      );
      const querySnap = await getDocs(q);
      if (!querySnap.empty) {
        targetOrderDoc = querySnap.docs[0];
        targetOrderId = targetOrderDoc.id;
        orderData = targetOrderDoc.data();
      }
    } catch (queryErr) {
      console.warn("[Firestore Order Query Notice]:", queryErr?.message);
    }

    // B. Search by internalOrderId if provided and not yet found
    if (!orderData && internalOrderId) {
      try {
        const directDocRef = doc(db, "orders", internalOrderId);
        const directSnap = await getDoc(directDocRef);
        if (directSnap.exists()) {
          targetOrderDoc = directSnap;
          targetOrderId = directSnap.id;
          orderData = directSnap.data();
        }
      } catch (directDocErr) {
        console.warn("[Firestore Direct Doc Read Notice]:", directDocErr?.message);
      }
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 3. Idempotency Check (If already confirmed & paid)
    // ─────────────────────────────────────────────────────────────────────────────
    if (orderData && (orderData.paymentStatus === "PAID" || orderData.orderStatus === "CONFIRMED")) {
      // Ensure idempotent confirmation email retries cleanly if prior dispatch failed
      if (orderData.paymentStatus === "PAID") {
        await dispatchOrderConfirmationEmailsUnified({ id: targetOrderId, ...orderData }, "verify_payment_idempotent").catch(() => {});
      }
      console.log(`[Idempotent Payment Verification] Order ${targetOrderId} is already PAID.`);
      return res.status(200).json({
        success: true,
        verified: true,
        alreadyConfirmed: true,
        message: "Payment already verified and confirmed.",
        orderId: targetOrderId,
        orderNumber: orderData.orderNumber || targetOrderId,
        order: { id: targetOrderId, ...orderData },
      });
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 4. Server-to-Server Razorpay Payment API Verification
    // ─────────────────────────────────────────────────────────────────────────────
    if (keyId && keySecret) {
      try {
        const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
        const pResponse = await fetch(`https://api.razorpay.com/v1/payments/${resolvedPaymentId}`, {
          method: "GET",
          headers: {
            Authorization: authHeader,
          },
        });

        if (pResponse.ok) {
          const paymentDetails = await pResponse.json();

          // Verify order ID association
          if (paymentDetails.order_id && paymentDetails.order_id !== resolvedOrderId) {
            console.error(`[Fraud Alert] Payment ${resolvedPaymentId} belongs to Razorpay order ${paymentDetails.order_id}, but request specified ${resolvedOrderId}`);
            return res.status(400).json({
              success: false,
              verified: false,
              message: "Payment verification failed. Razorpay Order ID mismatch with captured payment.",
            });
          }

          // Verify payment status is authorized or captured
          const validStatuses = ["authorized", "captured"];
          if (!validStatuses.includes(paymentDetails.status)) {
            console.warn(`[Payment Status Warning] Payment status is ${paymentDetails.status}`);
            return res.status(400).json({
              success: false,
              verified: false,
              message: `Payment is in ${paymentDetails.status} state, not completed.`,
            });
          }

          // Verify currency is INR
          if (paymentDetails.currency && paymentDetails.currency.toUpperCase() !== "INR") {
            return res.status(400).json({
              success: false,
              verified: false,
              message: "Currency mismatch. Expected INR.",
            });
          }

          // Verify amount if order record exists
          if (orderData && orderData.totalAmount) {
            const expectedPaise = Math.round(Number(orderData.totalAmount) * 100);
            if (paymentDetails.amount && Math.abs(paymentDetails.amount - expectedPaise) > 10) {
              console.error(`[Amount Mismatch Alert] Order expects ${expectedPaise} paise, but payment is ${paymentDetails.amount} paise`);
              return res.status(400).json({
                success: false,
                verified: false,
                message: "Payment amount does not match the order total.",
              });
            }
          }
        }
      } catch (rzpApiErr) {
        console.warn("[Razorpay Payment Fetch Notice]:", rzpApiErr?.message);
        // Continue if API check had transient network failure, since cryptographic signature passed
      }
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 5. Atomic Payment Confirmation & Transactional Stock Deduction (Strictly Once)
    // ─────────────────────────────────────────────────────────────────────────────
    let finalOrder = null;

    if (targetOrderId) {
      const atomicResult = await confirmOrderPaymentAndDeductStockAtomic({
        orderId: targetOrderId,
        razorpayOrderId: resolvedOrderId,
        razorpayPaymentId: resolvedPaymentId,
        source: "verify_payment",
      });
      if (atomicResult && !atomicResult.notFound) {
        finalOrder = atomicResult.orderData;
      }
    }

    // Dispatch authoritative confirmation emails cleanly (deduplicated & safely retryable)
    if (finalOrder) {
      await dispatchOrderConfirmationEmailsUnified(finalOrder, "verify_payment");
    }

    return res.status(200).json({
      success: true,
      verified: true,
      message: "Payment verified successfully.",
      orderId: targetOrderId || resolvedOrderId,
      orderNumber: (finalOrder && finalOrder.orderNumber) || targetOrderId || resolvedOrderId,
      paymentId: resolvedPaymentId,
      order: finalOrder || {
        id: targetOrderId || resolvedOrderId,
        paymentStatus: "PAID",
        orderStatus: "CONFIRMED",
        paymentMethod: "RAZORPAY",
        razorpayPaymentId: resolvedPaymentId,
        razorpayOrderId: resolvedOrderId,
      },
    });
  } catch (error) {
    console.error("Unexpected error in /api/verify-payment:", error);
    return res.status(500).json({
      success: false,
      message: error?.message || "Internal server error verifying payment signature.",
    });
  }
}
