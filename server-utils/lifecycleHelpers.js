import {
  db,
  doc,
  getDoc,
  setDoc,
  addDoc,
  collection,
  query,
  where,
  getDocs,
  runTransaction,
  serverTimestamp,
  verifyCustomerOrAdminToken,
  maskEmail,
} from "./firebaseServer.js";
import {
  sendMailWithFallback,
  getOrderFromAddress,
  BRAND_SUPPORT_EMAIL,
} from "./mailer.js";

export function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS,POST,PUT,PATCH");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization, X-Admin-Key, X-Admin-Secret"
  );
}

export function sanitizeEmailHeader(value = "") {
  return String(value || "").replace(/[\r\n\0]+/g, " ").trim();
}

export function escapeHtml(str = "") {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Non-secret Razorpay configuration diagnostic helper.
 * Detects missing values, whitespace/quoting errors, invalid prefixes, and test/live mode mismatches.
 */
export function diagnoseRazorpayConfig() {
  const rawKeyId = process.env.RAZORPAY_KEY_ID || "";
  const rawSecret = process.env.RAZORPAY_KEY_SECRET || "";
  const rawClientKey = process.env.VITE_RAZORPAY_KEY_ID || "";
  const rawWebhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || "";

  const keyId = rawKeyId.trim().replace(/^['"]|['"]$/g, "");
  const keySecret = rawSecret.trim().replace(/^['"]|['"]$/g, "");
  const clientKey = rawClientKey.trim().replace(/^['"]|['"]$/g, "");
  const webhookSecret = rawWebhookSecret.trim().replace(/^['"]|['"]$/g, "");

  const detectMode = (k) => (k.startsWith("rzp_test_") ? "test" : k.startsWith("rzp_live_") ? "live" : k ? "invalid_prefix" : "missing");
  const keyMode = detectMode(keyId);
  const clientKeyMode = detectMode(clientKey);
  const issues = [];

  if (!keyId) issues.push("RAZORPAY_KEY_ID is missing.");
  else if (keyMode === "invalid_prefix") issues.push("RAZORPAY_KEY_ID does not start with rzp_test_ or rzp_live_.");

  if (!keySecret) issues.push("RAZORPAY_KEY_SECRET is missing.");
  else if (keySecret.length < 16) issues.push("RAZORPAY_KEY_SECRET length is unusually short.");

  if (rawKeyId !== keyId || rawSecret !== keySecret || rawClientKey !== clientKey) {
    issues.push("Whitespace or accidental quotes detected around Razorpay env vars.");
  }

  const modeConsistent = !clientKey || keyMode === clientKeyMode;
  if (!modeConsistent) {
    issues.push(`Razorpay mode mismatch: server key is ${keyMode} while VITE_RAZORPAY_KEY_ID is ${clientKeyMode}.`);
  }

  const keyMatchesClient = !clientKey || !keyId || keyId === clientKey;
  if (!keyMatchesClient) {
    issues.push("RAZORPAY_KEY_ID and VITE_RAZORPAY_KEY_ID do not match.");
  }

  if (!webhookSecret) {
    issues.push("RAZORPAY_WEBHOOK_SECRET is not set (falling back to RAZORPAY_KEY_SECRET).");
  }

  return {
    configured: Boolean(keyId && keySecret),
    keyMode,
    clientKeyMode,
    modeConsistent,
    keyMatchesClient,
    hasWhitespaceOrQuotes: rawKeyId !== keyId || rawSecret !== keySecret,
    webhookSecretConfigured: Boolean(webhookSecret),
    issues,
  };
}

/**
 * Parses Cloudinary server configuration safely.
 * Supports separate CLOUDINARY_URL or numeric CLOUDINARY_API_KEY + CLOUDINARY_API_SECRET.
 */
export function parseCloudinaryServerConfig() {
  const rawUrl = (process.env.CLOUDINARY_URL || "").trim();
  const rawApiKey = (process.env.CLOUDINARY_API_KEY || "").trim();
  const rawSecret = (process.env.CLOUDINARY_API_SECRET || "").trim();
  let cloudName = (process.env.CLOUDINARY_CLOUD_NAME || process.env.VITE_CLOUDINARY_CLOUD_NAME || "").trim();
  let apiKey = rawApiKey;
  let apiSecret = rawSecret;
  let apiKeyWasUri = false;

  const parseUri = (uri) => {
    const m = String(uri).match(/^cloudinary:\/\/([^:]+):([^@]+)@([a-zA-Z0-9_-]+)$/);
    return m ? { apiKey: m[1].trim(), apiSecret: m[2].trim(), cloudName: m[3].trim() } : null;
  };

  if (rawUrl) {
    const parsed = parseUri(rawUrl);
    if (parsed) {
      apiKey = parsed.apiKey;
      apiSecret = parsed.apiSecret;
      cloudName = cloudName || parsed.cloudName;
    }
  }

  if (apiKey.startsWith("cloudinary://")) {
    apiKeyWasUri = true;
    const parsed = parseUri(apiKey);
    if (parsed) {
      apiKey = parsed.apiKey;
      apiSecret = apiSecret || parsed.apiSecret;
      cloudName = cloudName || parsed.cloudName;
    }
  }

  const isNumericApiKey = /^\d+$/.test(apiKey);
  return {
    configured: Boolean(cloudName && isNumericApiKey && apiSecret),
    cloudName,
    apiKey,
    apiSecret,
    isNumericApiKey,
    apiKeyWasUri,
  };
}

export async function checkEmailRateLimit({ key, maxCount = 8, windowMs = 15 * 60 * 1000 }) {
  try {
    const safeKey = String(key || "anon").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80);
    const ref = doc(db, "rateLimits", `email_${safeKey}`);
    const now = Date.now();
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.exists() ? snap.data() : null;
      const windowStart = data?.windowStart && now - Number(data.windowStart) < windowMs ? Number(data.windowStart) : now;
      const count = windowStart === Number(data?.windowStart) ? Number(data?.count || 0) + 1 : 1;
      if (count > maxCount) {
        return { allowed: false, remaining: 0, resetAt: windowStart + windowMs };
      }
      tx.set(ref, { count, windowStart, updatedAt: now }, { merge: true });
      return { allowed: true, remaining: maxCount - count, resetAt: windowStart + windowMs };
    });
  } catch {
    // Allow gracefully if rateLimit doc cannot be checked (e.g. cold init without Admin SDK), without crashing legitimate email flow
    return { allowed: true, bypassed: true };
  }
}

/**
 * Atomically confirms payment on an order and deducts product + variant stock ONCE inside a single Firestore transaction.
 * Prevents negative inventory, protects against duplicate or concurrent webhooks/verify calls, and writes audit records.
 */
export async function confirmOrderPaymentAndDeductStockAtomic({
  orderId,
  razorpayOrderId = "",
  razorpayPaymentId = "",
  webhookEventId = null,
  source = "verify_payment",
  extraOrderUpdates = {},
}) {
  if (!orderId) return { notFound: true };

  const orderRef = doc(db, "orders", orderId);
  const lockRef = doc(db, "inventoryTransactions", `FWD_LOCK_${orderId}`);
  const nowIso = new Date().toISOString();

  return await runTransaction(db, async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) {
      return { notFound: true };
    }
    const orderData = orderSnap.data() || {};
    const lockSnap = await tx.get(lockRef);

    // Aggregate items cleanly (skip static bs-* placeholder items)
    const items = Array.isArray(orderData.items) ? orderData.items : [];
    const productItemMap = new Map();
    for (const item of items) {
      const pid = String(item?.id || "").trim();
      if (!pid || pid.startsWith("bs-")) continue;
      const qty = Math.max(1, Number(item.quantity) || 1);
      const entry = productItemMap.get(pid) || { totalQty: 0, variantAdjustments: [] };
      entry.totalQty += qty;
      if (item.size || item.metal) {
        entry.variantAdjustments.push({
          size: item.size || null,
          metal: item.metal || null,
          qty,
        });
      }
      productItemMap.set(pid, entry);
    }

    // All reads MUST precede all writes in Firestore transactions
    const productRefs = new Map();
    const productSnaps = new Map();
    for (const pid of productItemMap.keys()) {
      const pRef = doc(db, "products", pid);
      productRefs.set(pid, pRef);
      productSnaps.set(pid, await tx.get(pRef));
    }

    const wasAlreadyPaid =
      orderData.paymentStatus === "PAID" && orderData.orderStatus === "CONFIRMED";
    const wasAlreadyDeducted = Boolean(orderData.stockDeducted) || lockSnap.exists();

    const orderUpdates = {
      paymentStatus: "PAID",
      orderStatus: "CONFIRMED",
      paymentMethod: orderData.paymentMethod || "RAZORPAY",
      razorpayPaymentId:
        razorpayPaymentId || orderData.razorpayPaymentId || "verified_payment",
      ...(razorpayOrderId || orderData.razorpayOrderId
        ? { razorpayOrderId: razorpayOrderId || orderData.razorpayOrderId }
        : {}),
      paidAt: orderData.paidAt || nowIso,
      stockDeducted: true,
      ...extraOrderUpdates,
      updatedAt: serverTimestamp(),
    };

    const mergedOrder = { id: orderId, ...orderData, ...orderUpdates };

    if (wasAlreadyDeducted) {
      if (!wasAlreadyPaid) {
        tx.update(orderRef, orderUpdates);
      }
      return {
        alreadyDeducted: true,
        alreadyPaid: wasAlreadyPaid,
        orderData: mergedOrder,
        deductions: [],
      };
    }

    const deductions = [];
    for (const [pid, reqItem] of productItemMap.entries()) {
      const pSnap = productSnaps.get(pid);
      if (!pSnap || !pSnap.exists()) continue;
      const pData = pSnap.data() || {};
      const previousStock = Math.max(0, Number(pData.stock ?? 0));
      const newStock = Math.max(0, previousStock - reqItem.totalQty);
      const deductedQty = previousStock - newStock;
      const shortfallQty = Math.max(0, reqItem.totalQty - previousStock);

      let updatedVariants = Array.isArray(pData.variants) ? [...pData.variants] : null;
      if (updatedVariants && reqItem.variantAdjustments.length > 0) {
        for (const adj of reqItem.variantAdjustments) {
          updatedVariants = updatedVariants.map((v) => {
            const matchSize = !adj.size || String(v.size) === String(adj.size);
            const matchMetal = !adj.metal || String(v.metal) === String(adj.metal);
            if (matchSize && matchMetal) {
              const curVarStock = Math.max(0, Number(v.stock ?? 0));
              return { ...v, stock: Math.max(0, curVarStock - adj.qty) };
            }
            return v;
          });
        }
      }

      const prodPatch = {
        stock: newStock,
        stock_status: newStock <= 0 ? "Out of Stock" : "In Stock",
        ...(updatedVariants ? { variants: updatedVariants } : {}),
        updatedAt: serverTimestamp(),
      };
      tx.update(productRefs.get(pid), prodPatch);

      const auditRef = doc(db, "inventoryTransactions", `FWD_DEDUCT_${orderId}_${pid}`);
      const auditRecord = {
        transactionId: `FWD_DEDUCT_${orderId}_${pid}`,
        type: "FORWARD_ORDER_DEDUCT",
        orderId,
        orderNumber: orderData.orderNumber || orderId,
        productId: pid,
        orderedQty: reqItem.totalQty,
        deductedQty,
        shortfallQty,
        previousStock,
        newStock,
        source,
        razorpayPaymentId: orderUpdates.razorpayPaymentId,
        ...(webhookEventId ? { webhookEventId } : {}),
        createdAt: serverTimestamp(),
      };
      tx.set(auditRef, auditRecord, { merge: true });
      deductions.push(auditRecord);
    }

    tx.set(
      lockRef,
      {
        orderId,
        orderNumber: orderData.orderNumber || orderId,
        source,
        razorpayPaymentId: orderUpdates.razorpayPaymentId,
        ...(webhookEventId ? { webhookEventId } : {}),
        lockedAt: nowIso,
        createdAt: serverTimestamp(),
      },
      { merge: true }
    );
    tx.update(orderRef, orderUpdates);

    return {
      alreadyDeducted: false,
      alreadyPaid: wasAlreadyPaid,
      orderData: mergedOrder,
      deductions,
    };
  });
}

/**
 * Authoritative, deduplicated order confirmation email dispatcher (Customer + Admin).
 * Only sends for PAID (or COD) orders; allows safe retries if previous attempt failed.
 */
export async function dispatchOrderConfirmationEmailsUnified(order = {}, source = "verify_payment") {
  const payStatus = String(order.paymentStatus || "").toUpperCase();
  const payMethod = String(order.paymentMethod || "").toUpperCase();
  if (payStatus !== "PAID" && payMethod !== "COD") {
    return { sent: false, reason: "payment_not_confirmed" };
  }

  const customerEmail = sanitizeEmailHeader(
    order.email || order.shippingAddress?.email || order.customerEmail || order.billing_email || ""
  ).toLowerCase();
  if (!customerEmail || !customerEmail.includes("@")) {
    return { sent: false, reason: "missing_email" };
  }

  const smtpUser = (process.env.SMTP_USER || "").trim();
  const smtpPass = (process.env.SMTP_PASS || "").trim();
  const OWNER_NOTIFICATION_EMAIL = "contact@thevelouraz.com";
  const configuredAdminEmail = sanitizeEmailHeader(
    process.env.OWNER_ORDER_EMAIL || process.env.ADMIN_EMAIL || process.env.VITE_ADMIN_EMAIL || ""
  );
  const adminRecipients = Array.from(
    new Set(
      [OWNER_NOTIFICATION_EMAIL, configuredAdminEmail]
        .map((e) => String(e || "").trim().toLowerCase())
        .filter((e) => e && e.includes("@"))
    )
  ).join(", ");

  const canonicalId = String(order.orderNumber || order.id || "").replace(/[^a-zA-Z0-9_-]/g, "_");
  const logRef = canonicalId ? doc(db, "notificationLogs", `order_email_${canonicalId}`) : null;

  if (logRef) {
    try {
      const claimed = await runTransaction(db, async (tx) => {
        const snap = await tx.get(logRef);
        const existing = snap.exists() ? snap.data() : null;
        if (existing && (existing.sent === true || existing.status === "SENDING")) {
          return false;
        }
        tx.set(
          logRef,
          {
            dedupKey: `order_email_${canonicalId}`,
            eventType: "order_confirmation",
            orderId: order.id || canonicalId,
            orderNumber: order.orderNumber || order.id || canonicalId,
            recipientEmail: maskEmail(customerEmail),
            source,
            status: "SENDING",
            sent: false,
            attempts: Number(existing?.attempts || 0) + 1,
            claimedAt: new Date().toISOString(),
          },
          { merge: true }
        );
        return true;
      });
      if (!claimed) {
        return { sent: false, deduplicated: true };
      }
    } catch {
      // Proceed cautiously if transaction claim hits transient error
    }
  }

  const orderId = escapeHtml(order.orderNumber || order.id || `VEL-${Date.now()}`);
  const customerName = escapeHtml(order.customerName || order.shippingAddress?.name || "Valued Customer");
  const itemsTotal = (order.items || []).reduce(
    (acc, item) => acc + Number(item.price || 0) * Number(item.quantity || 1),
    0
  );
  const subtotal = Number(order.subtotal !== undefined ? order.subtotal : itemsTotal || order.total || 0);
  const discountAmount = Number(order.discountAmount || 0);
  const totalVal = Number(order.totalAmount || order.total || subtotal - discountAmount);
  const shippingFee =
    order.shippingFee !== undefined ? Number(order.shippingFee) : Math.max(0, totalVal - (subtotal - discountAmount));

  const subtotalFormatted = `₹${subtotal.toLocaleString("en-IN")}`;
  const shippingFormatted = shippingFee > 0 ? `₹${shippingFee.toLocaleString("en-IN")}` : "FREE";
  const discountFormatted = discountAmount > 0 ? `- ₹${discountAmount.toLocaleString("en-IN")}` : null;
  const totalFormatted = `₹${totalVal.toLocaleString("en-IN")}`;
  const addressFormatted = escapeHtml(
    order.shippingAddress?.fullAddress ||
      `${order.shippingAddress?.flat ? order.shippingAddress.flat + ", " : ""}${order.shippingAddress?.address || ""}, ${order.shippingAddress?.city || ""}${order.shippingAddress?.state ? ", " + order.shippingAddress.state : ""} - ${order.shippingAddress?.pincode || ""}`
  );
  const customerPhone = escapeHtml(order.phone || order.shippingAddress?.phone || "N/A");
  const giftNoteHtml = order.giftMessage
    ? `<p style="margin:6px 0;color:#811331;"><strong>Gift Message:</strong> ${escapeHtml(order.giftMessage)}</p>`
    : "";
  const couponCode = order.couponDetails?.code ? ` (${escapeHtml(order.couponDetails.code)})` : "";
  const ownerOrderHtml = `
    <div style="font-family: Arial, sans-serif; max-width: 640px; margin: 0 auto; padding: 24px; color: #14111E; border: 1px solid #E5D7C5; border-radius: 12px;">
      <div style="border-bottom: 2px solid #811331; padding-bottom: 12px; margin-bottom: 16px;">
        <h2 style="margin: 0; color: #811331; font-size: 20px;">A New Order Received — VELOURAZ</h2>
        <p style="margin: 4px 0 0 0; color: #666; font-size: 13px;">Order Reference: <strong>#${orderId}</strong></p>
      </div>
      <div style="background: #FAF6F0; padding: 14px 16px; border-radius: 8px; margin-bottom: 16px; font-size: 14px;">
        <p style="margin: 4px 0;"><strong>Customer Name:</strong> ${customerName}</p>
        <p style="margin: 4px 0;"><strong>Phone:</strong> ${customerPhone}</p>
        <p style="margin: 4px 0;"><strong>Email:</strong> ${escapeHtml(customerEmail)}</p>
        <p style="margin: 4px 0;"><strong>Shipping Address:</strong> ${addressFormatted}</p>
        <p style="margin: 4px 0;"><strong>Payment Method:</strong> ${escapeHtml(String(order.paymentMethod || "RAZORPAY").toUpperCase())} (${escapeHtml(String(order.paymentStatus || "PAID").toUpperCase())})</p>
        <p style="margin: 4px 0;"><strong>Payment / Transaction ID:</strong> ${escapeHtml(order.razorpayPaymentId || "Verified")}</p>
        ${giftNoteHtml}
      </div>
      <h3 style="font-size: 15px; margin: 0 0 8px 0;">Ordered Items</h3>
      <table width="100%" cellpadding="8" cellspacing="0" style="border-collapse: collapse; margin-bottom: 14px; font-size: 13px; border: 1px solid #eee;">
        <thead>
          <tr style="background: #14111E; color: #fff;">
            <th align="left">Product</th>
            <th align="center">Qty</th>
            <th align="right">Amount</th>
          </tr>
        </thead>
        <tbody>
          ${(order.items || [])
            .map(
              (item) => `<tr style="border-bottom:1px solid #eee;">
                <td><strong>${escapeHtml(item.name || "Jewellery Item")}</strong>${item.size ? ` (Size: ${escapeHtml(item.size)})` : ""}${item.metal ? ` [${escapeHtml(item.metal)}]` : ""}</td>
                <td align="center">${Number(item.quantity || 1)}</td>
                <td align="right">₹${(Number(item.price || 0) * (Number(item.quantity) || 1)).toLocaleString("en-IN")}</td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table>
      <table width="100%" cellpadding="4" cellspacing="0" style="font-size: 14px;">
        <tr><td style="color:#666;">Subtotal:</td><td align="right">${subtotalFormatted}</td></tr>
        <tr><td style="color:#666;">Delivery Charges:</td><td align="right">${shippingFormatted}</td></tr>
        ${discountFormatted ? `<tr><td style="color:#15803d;">Discount${couponCode}:</td><td align="right" style="color:#15803d;">${discountFormatted}</td></tr>` : ""}
        <tr><td style="font-weight:bold; font-size:16px; border-top:1px solid #ddd; padding-top:8px;">Total Paid:</td><td align="right" style="font-weight:bold; font-size:16px; color:#811331; border-top:1px solid #ddd; padding-top:8px;">${totalFormatted}</td></tr>
      </table>
    </div>`;
  const itemsHtml = (order.items || [])
    .map(
      (item) => `
      <tr style="border-bottom: 1px solid #2e2633;">
        <td style="padding: 12px; color: #ffffff; font-size: 14px;">
          <strong>${escapeHtml(item.name || "Jewellery Item")}</strong>
          ${item.size ? `<br><span style="font-size: 12px; color: #8a8292;">Size: ${escapeHtml(item.size)}</span>` : ""}
          ${item.metal ? `<span style="font-size: 12px; color: #8a8292;"> | Metal: ${escapeHtml(item.metal)}</span>` : ""}
        </td>
        <td style="padding: 12px; color: #b5adc0; font-size: 14px; text-align: center;">${Number(item.quantity || 1)}</td>
        <td style="padding: 12px; color: #d4af37; font-size: 14px; text-align: right; font-weight: 500;">₹${(Number(item.price || 0) * (Number(item.quantity) || 1)).toLocaleString("en-IN")}</td>
      </tr>`
    )
    .join("");

  const emailHtml = `
    <!DOCTYPE html>
    <html>
    <body style="margin: 0; padding: 0; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; background-color: #0d0b0e; color: #ffffff;">
      <table width="100%" cellpadding="0" cellspacing="0" style="padding: 36px 16px;">
        <tr><td align="center">
          <table width="100%" style="max-width: 600px; background-color: #161217; border: 1px solid #2e2633; border-radius: 14px; padding: 36px 28px;">
            <tr><td align="center" style="padding-bottom: 18px;"><h1 style="margin: 0; font-family: Georgia, serif; font-size: 26px; color: #d4af37; letter-spacing: 4px;">VELOURAZ</h1></td></tr>
            <tr><td style="border-top: 1px solid #2e2633; padding-top: 22px;">
              <h2 style="margin: 0 0 10px 0; color: #ffffff; font-size: 19px;">Order Confirmed & Payment Received</h2>
              <p style="margin: 0 0 18px 0; color: #b5adc0; font-size: 14px; line-height: 1.6;">Dear ${customerName}, thank you for choosing VELOURAZ. Your payment has been verified (Ref: <strong>${escapeHtml(order.razorpayPaymentId || "Confirmed")}</strong>).</p>
              <table width="100%" cellspacing="0" cellpadding="0" style="margin-bottom: 20px;"><tbody>${itemsHtml}</tbody></table>
              <table width="100%" cellpadding="0" cellspacing="0" style="border-top: 1px solid #2e2633; padding-top: 12px;">
                <tr><td style="color:#8a8292;font-size:13px;">Subtotal:</td><td style="color:#fff;text-align:right;font-size:13px;">${subtotalFormatted}</td></tr>
                <tr><td style="color:#8a8292;font-size:13px;">Delivery Charges:</td><td style="color:#fff;text-align:right;font-size:13px;">${shippingFormatted}</td></tr>
                ${discountFormatted ? `<tr><td style="color:#22c55e;font-size:13px;">Discount:</td><td style="color:#22c55e;text-align:right;font-size:13px;">${discountFormatted}</td></tr>` : ""}
                <tr><td style="color:#fff;font-weight:bold;padding-top:8px;">Total Paid:</td><td style="color:#d4af37;font-weight:bold;text-align:right;padding-top:8px;">${totalFormatted}</td></tr>
              </table>
              <p style="font-size:12px;color:#8a8292;margin-top:16px;">Delivery Address: ${addressFormatted}</p>
              <p style="font-size:12px;color:#8a8292;margin-top:14px;">Need assistance? Reply to this email or write to <a href="mailto:${BRAND_SUPPORT_EMAIL}" style="color:#d4af37;text-decoration:none;">${BRAND_SUPPORT_EMAIL}</a>.</p>
            </td></tr>
          </table>
        </td></tr>
      </table>
    </body>
    </html>`;

  const customerFromAddress = getOrderFromAddress("VELOURAZ");
  const ownerFromAddress = getOrderFromAddress("VELOURAZ Orders");

  let sent = false;
  let errorMsg = "";
  try {
    const results = await Promise.race([
      Promise.allSettled([
        sendMailWithFallback({
          from: customerFromAddress,
          replyTo: BRAND_SUPPORT_EMAIL,
          to: customerEmail,
          subject: `Payment Confirmed — Order #${orderId} | VELOURAZ`,
          html: emailHtml,
        }),
        ...(smtpUser && smtpPass && adminRecipients
          ? [
              sendMailWithFallback({
                from: ownerFromAddress,
                replyTo: customerEmail,
                to: adminRecipients,
                subject: `A New Order Received — #${orderId} (${totalFormatted}) | VELOURAZ`,
                html: ownerOrderHtml,
              }),
            ]
          : []),
      ]),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Order email dispatch timed out")), 5500)),
    ]);
    const custRes = Array.isArray(results) ? results[0] : null;
    if (custRes && custRes.status === "fulfilled") {
      sent = true;
    } else {
      errorMsg = custRes?.reason?.message || "Customer email dispatch failed";
    }
  } catch (err) {
    errorMsg = err?.message || "Email dispatch failed";
  }

  if (logRef) {
    await setDoc(
      logRef,
      {
        status: sent ? "SENT" : "FAILED",
        sent,
        error: errorMsg,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    ).catch(() => {});
  }

  return { sent, error: errorMsg };
}

export function parseJsonBody(req) {
  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  return body || {};
}

/**
 * Verifies either an Admin OR an authenticated Customer token (Firebase ID token or signed OTP token).
 * NEVER trusts raw userId or email from request query or body.
 */
export async function verifyCustomerOrAdminRequest(req) {
  return verifyCustomerOrAdminToken(req);
}

export function doesUserOwnOrder(identity, orderData) {
  if (!identity || !orderData) return false;
  if (identity.isAdmin) return true;
  const uidMatch = identity.uid && orderData.userId && orderData.userId === identity.uid;
  const orderEmail = String(orderData.email || orderData.shippingAddress?.email || "").trim().toLowerCase();
  const emailMatch = identity.email && orderEmail && orderEmail === identity.email;
  return Boolean(uidMatch || emailMatch);
}

/**
 * Append immutable audit record in activityLogs
 */
export async function logActivity({
  entityType = "order",
  entityId,
  orderId = null,
  action,
  previousValue = null,
  newValue = null,
  performedBy = "system",
  actorRole = "system",
  notes = "",
}) {
  try {
    await addDoc(collection(db, "activityLogs"), {
      entityType,
      entityId: entityId || orderId || "",
      orderId: orderId || entityId || "",
      action,
      previousValue,
      newValue,
      performedBy,
      actorRole,
      notes,
      timestamp: serverTimestamp(),
      createdAtIso: new Date().toISOString(),
    });
  } catch (err) {
    console.warn("[ActivityLog Warning]:", err?.message);
  }
}

/**
 * Append structured tracking event into orders/{orderId}/trackingEvents
 */
export async function addOrderTrackingEvent(orderId, {
  eventType = "STATUS_UPDATE",
  eventStatus,
  description,
  source = "SYSTEM",
  awb = "",
  location = "Velouraz Operations",
  timestamp = new Date().toISOString(),
}) {
  if (!orderId) return;
  try {
    await addDoc(collection(db, "orders", orderId, "trackingEvents"), {
      eventType,
      eventStatus,
      description,
      source,
      awb,
      location,
      timestamp,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn("[TrackingEvent Subcollection Warning]:", err?.message);
  }
}

/**
 * Sequential Document Number Generator via Atomic Firestore Transaction
 * Generates format e.g. CN-VLZ-2026-0001
 */
export async function getNextSequentialNumber(counterId = "creditNote", prefix = "CN-VLZ") {
  const year = new Date().getFullYear();
  const counterRef = doc(db, "counters", `${counterId}_${year}`);

  const seq = await runTransaction(db, async (tx) => {
    const snap = await tx.get(counterRef);
    const nextVal = snap.exists() ? Number(snap.data().seq || 0) + 1 : 1;
    tx.set(
      counterRef,
      {
        seq: nextVal,
        year,
        prefix,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    return nextVal;
  });

  return `${prefix}-${year}-${String(seq).padStart(4, "0")}`;
}

/**
 * Server-side GST calculation helper (CGST+SGST for Madhya Pradesh vs IGST for Inter-State)
 * Ensures GST is never double-calculated and respects whether original invoice has GST enabled.
 */
export function computeServerGst({
  grossAmount = 0,
  gstRate = 3,
  customerState = "",
  sellerState = "Madhya Pradesh",
  taxInclusive = true,
  applyTax = true,
}) {
  const gross = Math.max(0, Number(grossAmount || 0));
  const rate = applyTax ? Math.max(0, Number(gstRate || 0)) : 0;

  if (!applyTax || rate === 0 || gross === 0) {
    return {
      taxableValue: Number(gross.toFixed(2)),
      gstRate: 0,
      cgstRate: 0,
      sgstRate: 0,
      igstRate: 0,
      cgst: 0,
      sgst: 0,
      igst: 0,
      totalTax: 0,
      totalAmount: Number(gross.toFixed(2)),
      supplyType: "Commercial / Non-GST",
    };
  }

  let taxableValue;
  let totalTax;
  let totalAmount;

  if (taxInclusive) {
    taxableValue = Number((gross / (1 + rate / 100)).toFixed(2));
    totalTax = Number((gross - taxableValue).toFixed(2));
    totalAmount = Number(gross.toFixed(2));
  } else {
    taxableValue = Number(gross.toFixed(2));
    totalTax = Number(((gross * rate) / 100).toFixed(2));
    totalAmount = Number((taxableValue + totalTax).toFixed(2));
  }

  const custNorm = String(customerState || "").trim().toLowerCase();
  const sellerNorm = String(sellerState || "Madhya Pradesh").trim().toLowerCase();
  const isIntraState = Boolean(custNorm && (custNorm === sellerNorm || custNorm === "mp"));

  if (isIntraState) {
    const halfTax = Number((totalTax / 2).toFixed(2));
    const remainder = Number((totalTax - halfTax).toFixed(2));
    return {
      taxableValue,
      gstRate: rate,
      cgstRate: rate / 2,
      sgstRate: rate / 2,
      igstRate: 0,
      cgst: halfTax,
      sgst: remainder,
      igst: 0,
      totalTax,
      totalAmount,
      supplyType: "Intra-State (CGST + SGST)",
    };
  }

  return {
    taxableValue,
    gstRate: rate,
    cgstRate: 0,
    sgstRate: 0,
    igstRate: rate,
    cgst: 0,
    sgst: 0,
    igst: totalTax,
    totalTax,
    totalAmount,
    supplyType: "Inter-State (IGST)",
  };
}

const LIFECYCLE_EMAIL_TEMPLATES = {
  cancellation_requested: (ctx) => ({
    subject: `Cancellation Request Received — Order #${ctx.orderNumber} | VELOURAZ`,
    heading: "Cancellation Request Received",
    intro: `We have received your cancellation request for Order <strong>#${ctx.orderNumber}</strong>. Our operations team is reviewing your request.`,
    details: [
      { label: "Reason", value: ctx.reason || "Customer Requested" },
      { label: "Current Status", value: "Cancellation Requested" },
    ],
  }),
  cancellation_approved: (ctx) => ({
    subject: `Order Cancellation Approved — #${ctx.orderNumber} | VELOURAZ`,
    heading: "Order Cancellation Approved",
    intro: `Your cancellation request for Order <strong>#${ctx.orderNumber}</strong> has been approved.${ctx.note ? ` ${ctx.note}` : ""}`,
    details: [
      { label: "Order Status", value: ctx.orderStatus || "Cancelled" },
      ...(ctx.shipmentStatus ? [{ label: "Shipment Status", value: ctx.shipmentStatus }] : []),
    ],
  }),
  cancellation_rejected: (ctx) => ({
    subject: `Update on Cancellation Request — Order #${ctx.orderNumber} | VELOURAZ`,
    heading: "Cancellation Request Declined",
    intro: `Your cancellation request for Order <strong>#${ctx.orderNumber}</strong> could not be approved${ctx.reason ? `: ${ctx.reason}` : "."}`,
    details: [
      { label: "Current Order Status", value: ctx.orderStatus || "Active" },
    ],
  }),
  shipment_cancelled: (ctx) => ({
    subject: `Shipment Cancelled — Order #${ctx.orderNumber} | VELOURAZ`,
    heading: "Shipment Cancellation Confirmed",
    intro: `The courier shipment for Order <strong>#${ctx.orderNumber}</strong> has been cancelled before dispatch.`,
    details: [
      ...(ctx.awb ? [{ label: "Cancelled AWB", value: ctx.awb }] : []),
      { label: "Shipment Status", value: "Cancelled" },
    ],
  }),
  rto_initiated: (ctx) => ({
    subject: `Return Shipment (RTO) Initiated — Order #${ctx.orderNumber} | VELOURAZ`,
    heading: "Return to Origin Initiated",
    intro: `Order <strong>#${ctx.orderNumber}</strong> is being returned to our Indore fulfillment hub.${ctx.reason ? ` Reason: ${ctx.reason}` : ""}`,
    details: [
      { label: "Return Status", value: "RTO Initiated" },
      ...(ctx.awb ? [{ label: "Tracking AWB", value: ctx.awb }] : []),
      ...(ctx.courierName ? [{ label: "Courier", value: ctx.courierName }] : []),
    ],
  }),
  rto_in_transit: (ctx) => ({
    subject: `Return Shipment In Transit — Order #${ctx.orderNumber} | VELOURAZ`,
    heading: "Return Shipment In Transit",
    intro: `Your return parcel for Order <strong>#${ctx.orderNumber}</strong> is currently in transit back to our warehouse.`,
    details: [
      { label: "Return Status", value: "RTO In Transit" },
      ...(ctx.awb ? [{ label: "Return / Shipment AWB", value: ctx.awb }] : []),
    ],
  }),
  returned_to_seller: (ctx) => ({
    subject: `Returned Parcel Received — Order #${ctx.orderNumber} | VELOURAZ`,
    heading: "Returned Parcel Received at Atelier",
    intro: `The parcel for Order <strong>#${ctx.orderNumber}</strong> has arrived safely at our Indore fulfillment hub and is queued for quality verification.`,
    details: [
      { label: "Return Status", value: "Returned to Seller" },
      { label: "Next Step", value: "Quality Check & Refund Processing" },
    ],
  }),
  refund_initiated: (ctx) => ({
    subject: `Refund Initiated — ₹${Number(ctx.amount || 0).toLocaleString("en-IN")} for #${ctx.orderNumber} | VELOURAZ`,
    heading: "Refund Initiated",
    intro: `A refund of <strong>₹${Number(ctx.amount || 0).toLocaleString("en-IN")}</strong> has been initiated for Order <strong>#${ctx.orderNumber}</strong>.`,
    details: [
      { label: "Refund Amount", value: `₹${Number(ctx.amount || 0).toLocaleString("en-IN")}` },
      { label: "Refund Method", value: ctx.method || "Original Payment Method" },
      { label: "Status", value: "Processing (3-7 business days depending on your bank)" },
    ],
  }),
  refund_completed: (ctx) => ({
    subject: `Refund Completed — ₹${Number(ctx.amount || 0).toLocaleString("en-IN")} for #${ctx.orderNumber} | VELOURAZ`,
    heading: "Refund Completed Successfully",
    intro: `Your refund of <strong>₹${Number(ctx.amount || 0).toLocaleString("en-IN")}</strong> for Order <strong>#${ctx.orderNumber}</strong> has been completed.`,
    details: [
      { label: "Refund Amount", value: `₹${Number(ctx.amount || 0).toLocaleString("en-IN")}` },
      ...(ctx.gatewayRefundId ? [{ label: "Gateway Reference", value: ctx.gatewayRefundId }] : []),
      { label: "Status", value: "Successful" },
    ],
  }),
  refund_failed: (ctx) => ({
    subject: `Refund Update Required — Order #${ctx.orderNumber} | VELOURAZ`,
    heading: "Refund Processing Update",
    intro: `We encountered an issue processing the refund for Order <strong>#${ctx.orderNumber}</strong>. Our finance team has been alerted and will retry or reach out shortly.`,
    details: [
      { label: "Attempted Amount", value: `₹${Number(ctx.amount || 0).toLocaleString("en-IN")}` },
      { label: "Status", value: "Failed — Under Finance Review" },
    ],
  }),
  credit_note_generated: (ctx) => ({
    subject: `Credit Note ${ctx.creditNoteNumber} Issued — Order #${ctx.orderNumber} | VELOURAZ`,
    heading: "Official Credit Note Issued",
    intro: `Credit Note <strong>${ctx.creditNoteNumber}</strong> has been issued for Order <strong>#${ctx.orderNumber}</strong>. You can download the PDF anytime from My Orders.`,
    details: [
      { label: "Credit Note #", value: ctx.creditNoteNumber },
      { label: "Credit Value", value: `₹${Number(ctx.amount || 0).toLocaleString("en-IN")}` },
      { label: "Reason", value: ctx.reason || "Order Adjustment" },
    ],
  }),
};

/**
 * Deduplicated customer notification dispatcher backed by atomic notificationLogs lock
 * Uses bounded SMTP timeout so Vercel serverless functions finish reliably.
 */
export async function sendDeduplicatedLifecycleEmail({
  dedupKey,
  eventType,
  orderId,
  recipientEmail,
  customerName = "Valued Client",
  context = {},
  timeoutMs = 4500,
}) {
  const cleanEmail = String(recipientEmail || "").trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes("@")) return { sent: false, reason: "missing_email" };

  const logId = dedupKey
    ? String(dedupKey).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120)
    : `${eventType}_${orderId}_${Date.now()}`;

  const logRef = doc(db, "notificationLogs", logId);

  const builder = LIFECYCLE_EMAIL_TEMPLATES[eventType];
  if (!builder) return { sent: false, reason: "unknown_template" };

  // Atomic transaction claim prevents concurrent requests from dispatching duplicate emails
  try {
    const claim = await runTransaction(db, async (tx) => {
      const existing = await tx.get(logRef);
      const data = existing.exists() ? existing.data() : null;
      if (data && (data.sent === true || data.status === "SENDING")) {
        return { skip: true, status: data.status };
      }
      tx.set(
        logRef,
        {
          dedupKey: logId,
          eventType,
          orderId: orderId || "",
          recipientEmail: cleanEmail,
          status: "SENDING",
          sent: false,
          attempts: Number(data?.attempts || 0) + 1,
          claimedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      return { skip: false };
    });

    if (claim?.skip) {
      return { sent: false, deduplicated: true };
    }
  } catch (claimErr) {
    console.warn("[Notification Claim Notice]:", claimErr?.message);
  }

  const tpl = builder(context);
  const fromAddress = getOrderFromAddress("VELOURAZ");

  const detailsRows = (tpl.details || [])
    .map(
      (d) => `
      <tr>
        <td style="padding: 8px 0; color: #8a8292; font-size: 13px;">${d.label}:</td>
        <td style="padding: 8px 0; color: #ffffff; font-size: 13px; text-align: right; font-weight: 600;">${d.value}</td>
      </tr>`
    )
    .join("");

  const html = `
    <!DOCTYPE html>
    <html>
    <body style="margin: 0; padding: 0; font-family: 'Helvetica Neue', Arial, sans-serif; background-color: #0d0b0e; color: #ffffff;">
      <table width="100%" cellpadding="0" cellspacing="0" style="padding: 36px 16px;">
        <tr>
          <td align="center">
            <table width="100%" style="max-width: 580px; background-color: #161217; border: 1px solid #2e2633; border-radius: 14px; padding: 36px 28px;">
              <tr>
                <td align="center" style="padding-bottom: 18px; border-bottom: 1px solid #2e2633;">
                  <h1 style="margin: 0; font-family: Georgia, serif; font-size: 26px; font-weight: normal; letter-spacing: 4px; color: #d4af37;">VELOURAZ</h1>
                </td>
              </tr>
              <tr>
                <td style="padding-top: 24px;">
                  <h2 style="margin: 0 0 10px 0; font-size: 19px; color: #ffffff;">${tpl.heading}</h2>
                  <p style="font-size: 14px; color: #c7bfd0; line-height: 1.6; margin: 0 0 20px 0;">
                    Dear ${customerName},<br/><br/>${tpl.intro}
                  </p>
                  <div style="background: #1e1921; border: 1px solid #2e2633; border-radius: 10px; padding: 14px 18px; margin-bottom: 22px;">
                    <table width="100%" cellpadding="0" cellspacing="0">${detailsRows}</table>
                  </div>
                  <p style="font-size: 13px; color: #8a8292; line-height: 1.5; margin: 0;">
                    Need assistance? Reply to this email or contact our concierge at
                    <a href="mailto:contact@thevelouraz.com" style="color: #d4af37; text-decoration: none;">contact@thevelouraz.com</a>
                    or WhatsApp +91 83494 40045.
                  </p>
                </td>
              </tr>
              <tr>
                <td align="center" style="padding-top: 22px; border-top: 1px solid #2e2633; margin-top: 24px;">
                  <p style="margin: 0; font-size: 12px; color: #6b6374;">© ${new Date().getFullYear()} VELOURAZ. All rights reserved.</p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;

  let sent = false;
  let errorMsg = "";
  try {
    await Promise.race([
      sendMailWithFallback({
        from: fromAddress,
        replyTo: BRAND_SUPPORT_EMAIL,
        to: cleanEmail,
        subject: tpl.subject,
        html,
      }),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`Email dispatch timed out after ${timeoutMs}ms`)), timeoutMs)
      ),
    ]);
    sent = true;
  } catch (err) {
    errorMsg = err?.message || "Mail delivery failed";
    console.warn(`[LifecycleEmail Warning (${eventType})]:`, errorMsg);
  }

  try {
    await setDoc(
      logRef,
      {
        dedupKey: logId,
        eventType,
        orderId: orderId || "",
        recipientEmail: cleanEmail,
        subject: tpl.subject,
        status: sent ? "SENT" : "FAILED",
        sent,
        error: errorMsg,
        sentAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch {
    // ignore log write err
  }

  return { sent, error: errorMsg };
}
