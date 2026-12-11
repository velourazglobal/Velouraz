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
  computeServerGst,
  sendDeduplicatedLifecycleEmail,
} from "../server-utils/lifecycleHelpers.js";

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

function getSellerInfo() {
  const gstin = String(process.env.VELOURAZ_GSTIN || process.env.VITE_VELOURAZ_GSTIN || "")
    .trim()
    .toUpperCase();
  const hasValidGstin = GSTIN_REGEX.test(gstin);
  return {
    businessName: "VELOURAZ",
    legalName: "House of Velouraz",
    address: "783, Raj Gold Residency, Flat No. 104, Khatiwala Tank, Indore, Madhya Pradesh - 452014, India",
    state: "Madhya Pradesh",
    stateCode: "23",
    gstin: hasValidGstin ? gstin : "",
    hasValidGstin,
    email: "contact@thevelouraz.com",
    phone: "+91 83494 40045",
    website: "thevelouraz.com",
  };
}

export default async function handler(req, res) {
  setCorsHeaders(res);
  if (req.method === "OPTIONS") return res.status(200).end();

  const body = parseJsonBody(req);
  const action = req.query?.action || body?.action;
  const sellerInfo = getSellerInfo();

  try {
    // ─────────────────────────────────────────────────────────────────────────
    // GET: Retrieve Credit Notes (Admin sees all; Customer sees ONLY their own)
    // ─────────────────────────────────────────────────────────────────────────
    if (req.method === "GET") {
      const authRes = await verifyCustomerOrAdminRequest(req);
      if (!authRes.authorized) {
        return res.status(401).json({ success: false, message: authRes.error || "Unauthorized." });
      }

      const { creditNoteId, orderId } = req.query || {};

      if (creditNoteId) {
        const cnSnap = await getDoc(doc(db, "creditNotes", String(creditNoteId)));
        if (!cnSnap.exists()) {
          return res.status(404).json({ success: false, message: "Credit note not found." });
        }
        const cn = { ...cnSnap.data(), id: cnSnap.id };
        if (!authRes.isAdmin) {
          const ownsByUid = authRes.uid && cn.customerId === authRes.uid;
          const ownsByEmail = authRes.email && String(cn.customerEmail || "").toLowerCase() === authRes.email;
          if (!ownsByUid && !ownsByEmail) {
            return res.status(403).json({ success: false, message: "Access denied to another customer's credit note." });
          }
        }
        return res.status(200).json({ success: true, creditNote: cn });
      }

      if (orderId) {
        const orderSnap = await getDoc(doc(db, "orders", String(orderId)));
        if (orderSnap.exists() && !authRes.isAdmin && !doesUserOwnOrder(authRes, orderSnap.data())) {
          return res.status(403).json({ success: false, message: "Access denied to another customer's credit notes." });
        }
        const q = query(collection(db, "creditNotes"), where("orderId", "==", String(orderId)));
        const snap = await getDocs(q);
        const list = snap.docs
          .map((d) => ({ ...d.data(), id: d.id }))
          .filter((cn) => authRes.isAdmin || cn.customerId === authRes.uid || String(cn.customerEmail || "").toLowerCase() === authRes.email);
        return res.status(200).json({ success: true, creditNotes: list });
      }

      if (!authRes.isAdmin) {
        const q = query(collection(db, "creditNotes"), where("customerEmail", "==", authRes.email));
        const snap = await getDocs(q);
        const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
        list.sort((a, b) => new Date(b.creditNoteDate || 0) - new Date(a.creditNoteDate || 0));
        return res.status(200).json({ success: true, creditNotes: list });
      }

      const allSnap = await getDocs(collection(db, "creditNotes"));
      const list = allSnap.docs.map((d) => ({ ...d.data(), id: d.id }));
      list.sort((a, b) => new Date(b.creditNoteDate || 0) - new Date(a.creditNoteDate || 0));
      return res.status(200).json({ success: true, creditNotes: list });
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
    // ACTION: void-invoice (Void unpaid/cancelled invoice when GST CN is not applicable)
    // ─────────────────────────────────────────────────────────────────────────
    if (action === "void-invoice") {
      const { orderId, reason = "Order Cancelled Prior to Payment/Dispatch" } = body;
      if (!orderId) return res.status(400).json({ success: false, message: "orderId is required." });

      const orderRef = doc(db, "orders", String(orderId));
      const orderSnap = await getDoc(orderRef);
      if (!orderSnap.exists()) return res.status(404).json({ success: false, message: "Order not found." });

      const orderData = orderSnap.data() || {};
      const curPay = String(orderData.paymentStatus || "").toUpperCase();
      const shouldVoidPayment = !["PAID", "SUCCESS", "CAPTURED", "COD COLLECTED"].includes(curPay);
      const nowIso = new Date().toISOString();

      await updateDoc(orderRef, {
        invoiceVoided: true,
        invoiceStatus: "Voided",
        ...(shouldVoidPayment ? { paymentStatus: "Voided" } : {}),
        invoiceVoidedReason: String(reason).trim(),
        invoiceVoidedAt: nowIso,
        invoiceVoidedBy: adminIdentifier,
        updatedAt: serverTimestamp(),
      });

      await logActivity({
        entityType: "invoice",
        entityId: orderId,
        orderId,
        action: "INVOICE_VOIDED",
        newValue: "Voided",
        performedBy: adminIdentifier,
        actorRole: adminAuth.role,
        notes: reason,
      });

      return res.status(200).json({ success: true, message: "Original invoice voided." });
    }

    // ─────────────────────────────────────────────────────────────────────────
    // ACTION: generate (Transactional Reserve + Sequential CN Number + GST Check)
    // ─────────────────────────────────────────────────────────────────────────
    if (action === "generate") {
      const {
        orderId,
        reason = "Order Cancelled",
        lineItems = null,
        shippingAdjustment = 0,
        discountAdjustment = 0,
        gstRate = 3,
        applyGst = true,
        taxInclusive = true,
        customerGstin = "",
        internalNotes = "",
        idempotencyKey = "",
      } = body;

      if (!orderId) return res.status(400).json({ success: false, message: "orderId is required." });

      const orderRef = doc(db, "orders", String(orderId));
      const existingQuery = query(collection(db, "creditNotes"), where("orderId", "==", String(orderId)));
      const year = new Date().getFullYear();
      const counterRef = doc(db, "counters", `creditNote_${year}`);
      const nowIso = new Date().toISOString();

      const txRes = await runTransaction(db, async (tx) => {
        const [orderSnap, existingSnap, counterSnap] = await Promise.all([
          tx.get(orderRef),
          tx.get(existingQuery),
          tx.get(counterRef),
        ]);

        if (!orderSnap.exists()) return { errorStatus: 404, message: "Order not found." };

        const orderData = orderSnap.data();
        const existingCNs = existingSnap.docs.map((d) => ({ ...d.data(), id: d.id }));

        if (idempotencyKey) {
          const dup = existingCNs.find((c) => c.idempotencyKey === idempotencyKey);
          if (dup) return { alreadyExists: true, creditNote: dup };
        }

        const activeFromDocs = existingCNs
          .filter((c) => c.status !== "Reversed")
          .reduce((acc, c) => acc + Number(c.totalAmount || 0), 0);
        const activeCreditedTotal = Math.max(activeFromDocs, Number(orderData.creditedAmountTotal || 0));

        const orderTotalPaid = Number(orderData.totalAmount || orderData.total || 0);
        if (activeCreditedTotal >= orderTotalPaid && orderTotalPaid > 0) {
          return {
            errorStatus: 400,
            message: `Full order value (₹${orderTotalPaid.toLocaleString("en-IN")}) has already been credited.`,
          };
        }

        const payStatus = String(orderData.paymentStatus || "").toUpperCase();
        const isPaidOrInvoiced =
          ["PAID", "SUCCESS", "CAPTURED", "COD COLLECTED", "REFUNDED", "PARTIALLY REFUNDED"].includes(payStatus) ||
          Boolean(orderData.invoiceNumber);

        if (!isPaidOrInvoiced) {
          return {
            errorStatus: 400,
            noOriginalInvoice: true,
            message: "No paid invoice exists for this order. Use Void Invoice instead of Credit Note.",
          };
        }

        if (orderData.invoiceVoided) {
          return { errorStatus: 400, message: "Original invoice for this order has already been voided." };
        }

        // GST Compliance Check: Issue GST Tax Credit Note only with valid seller GSTIN or explicit invoice tax treatment
        const originalHadGst = Number(orderData.gstAmount || 0) > 0 || orderData.isTaxInvoice === true;
        const effectiveGstRate = orderData.gstRate !== undefined ? Number(orderData.gstRate) : Number(gstRate);
        const isTaxApplicable = Boolean(
          applyGst && effectiveGstRate > 0 && (sellerInfo.hasValidGstin || originalHadGst)
        );

        const customerState = orderData.shippingAddress?.state || "";
        const orderItems = Array.isArray(orderData.items) ? orderData.items : [];
        const computedItems = [];
        let subtotalAdjustment = 0;

        for (const item of orderItems) {
          const orderedQty = Math.max(1, Number(item.quantity || 1));
          const unitPrice = Number(item.price || 0);
          let qtyCredited = orderedQty;
          let effectiveUnit = unitPrice;
          let itemDiscountAdj = 0;

          if (Array.isArray(lineItems) && lineItems.length > 0) {
            const match = lineItems.find(
              (li) =>
                (li.productId && li.productId === item.id) ||
                (li.id && li.id === item.id) ||
                (li.name && li.name === item.name)
            );
            if (!match || Number(match.quantity ?? 1) <= 0) continue;
            qtyCredited = Math.min(orderedQty, Math.max(0, Number(match.quantity ?? 1)));
            effectiveUnit =
              match.unitPrice !== undefined ? Math.min(unitPrice, Math.max(0, Number(match.unitPrice))) : unitPrice;
            itemDiscountAdj = Math.max(0, Number(match.discountAdjustment || 0));
          }

          const grossLine = Math.max(0, effectiveUnit * qtyCredited - itemDiscountAdj);
          const taxBreak = computeServerGst({
            grossAmount: grossLine,
            gstRate: effectiveGstRate,
            customerState,
            sellerState: sellerInfo.state,
            taxInclusive,
            applyTax: isTaxApplicable,
          });

          subtotalAdjustment += effectiveUnit * qtyCredited;
          computedItems.push({
            productId: item.id || "",
            productName: item.name || "Jewellery Item",
            sku: item.sku || `SKU-${String(item.id || "VLZ").slice(-6).toUpperCase()}`,
            variant:
              [
                item.size ? `Size: ${item.size}` : "",
                item.metal ? `Metal: ${item.metal}` : "",
                item.color ? `Color: ${item.color}` : "",
              ]
                .filter(Boolean)
                .join(" | ") || "Standard",
            orderedQuantity: orderedQty,
            quantity: qtyCredited,
            originalUnitPrice: unitPrice,
            creditedUnitPrice: effectiveUnit,
            discount: itemDiscountAdj,
            taxableValue: taxBreak.taxableValue,
            gstRate: taxBreak.gstRate,
            cgst: taxBreak.cgst,
            sgst: taxBreak.sgst,
            igst: taxBreak.igst,
            totalTax: taxBreak.totalTax,
            totalAmount: taxBreak.totalAmount,
          });
        }

        if (computedItems.length === 0) {
          return { errorStatus: 400, message: "At least one valid line item is required for a credit note." };
        }

        const cleanShippingAdj = Math.max(0, Number(shippingAdjustment || 0));
        const cleanDiscountAdj = Math.max(0, Number(discountAdjustment || 0));

        const shipTaxBreak = computeServerGst({
          grossAmount: cleanShippingAdj,
          gstRate: effectiveGstRate,
          customerState,
          sellerState: sellerInfo.state,
          taxInclusive,
          applyTax: isTaxApplicable && cleanShippingAdj > 0,
        });

        const itemsNetSum = computedItems.reduce((s, i) => s + Number(i.totalAmount || 0), 0);
        const rawCreditTotal = Math.max(0, Number((itemsNetSum + shipTaxBreak.totalAmount - cleanDiscountAdj).toFixed(2)));
        const remainingAllowed = Number(Math.max(0, orderTotalPaid - activeCreditedTotal).toFixed(2));

        if (rawCreditTotal <= 0) {
          return { errorStatus: 400, message: "Credit note total value must be greater than ₹0." };
        }
        if (rawCreditTotal > remainingAllowed + 0.5) {
          return {
            errorStatus: 400,
            message: `Credit note amount (₹${rawCreditTotal}) exceeds remaining creditable balance (₹${remainingAllowed}).`,
          };
        }

        const finalTotalAmount = Math.min(rawCreditTotal, remainingAllowed);
        const totalTaxable = Number(
          (computedItems.reduce((s, i) => s + i.taxableValue, 0) + shipTaxBreak.taxableValue - cleanDiscountAdj).toFixed(2)
        );
        const totalCgst = Number((computedItems.reduce((s, i) => s + i.cgst, 0) + shipTaxBreak.cgst).toFixed(2));
        const totalSgst = Number((computedItems.reduce((s, i) => s + i.sgst, 0) + shipTaxBreak.sgst).toFixed(2));
        const totalIgst = Number((computedItems.reduce((s, i) => s + i.igst, 0) + shipTaxBreak.igst).toFixed(2));
        const totalTaxAmount = Number((totalCgst + totalSgst + totalIgst).toFixed(2));

        // Sequential counter incremented atomically INSIDE the same transaction
        const nextSeq = counterSnap.exists() ? Number(counterSnap.data().seq || 0) + 1 : 1;
        const creditNoteNumber = `CN-VLZ-${year}-${String(nextSeq).padStart(4, "0")}`;
        const cnDocRef = doc(collection(db, "creditNotes"));
        const creditNoteId = cnDocRef.id;

        const isFullCredit =
          !Array.isArray(lineItems) &&
          Math.abs(activeCreditedTotal + finalTotalAmount - orderTotalPaid) < 1;

        const originalInvoiceNumber = orderData.invoiceNumber || orderData.orderNumber || orderId;
        const originalInvoiceDate =
          orderData.paidAt ||
          orderData.orderDate ||
          (orderData.createdAt?.seconds ? new Date(orderData.createdAt.seconds * 1000).toISOString() : nowIso);

        const customerEmail = String(orderData.email || orderData.shippingAddress?.email || "").trim().toLowerCase();
        const customerName = orderData.customerName || orderData.shippingAddress?.name || "Valued Customer";
        const customerPhone = orderData.phone || orderData.shippingAddress?.phone || "";

        const cnDocument = {
          creditNoteId,
          creditNoteNumber,
          documentType: isTaxApplicable ? "GST_TAX_CREDIT_NOTE" : "COMMERCIAL_CREDIT_NOTE",
          isTaxCreditNote: isTaxApplicable,
          gstinFallbackApplied: Boolean(applyGst && effectiveGstRate > 0 && !isTaxApplicable),
          orderId,
          orderNumber: orderData.orderNumber || orderId,
          orderDate: orderData.orderDate || originalInvoiceDate,
          originalInvoiceId: originalInvoiceNumber,
          originalInvoiceNumber,
          originalInvoiceDate,
          originalPaymentMethod: orderData.paymentMethod || "RAZORPAY",
          customerId: orderData.userId || "guest",
          customerName,
          customerEmail,
          customerPhone,
          customerGstin: String(customerGstin || orderData.customerGstin || "").trim(),
          billingAddress: orderData.billingAddress || orderData.shippingAddress || {},
          shippingAddress: orderData.shippingAddress || {},
          businessDetails: sellerInfo,
          reason: String(reason).trim(),
          isPartial: !isFullCredit,
          lineItems: computedItems,
          subtotalAdjustment: Number(subtotalAdjustment.toFixed(2)),
          discountAdjustment: cleanDiscountAdj,
          shippingAdjustment: cleanShippingAdj,
          taxableValue: Math.max(0, totalTaxable),
          taxBreakup: {
            gstRate: isTaxApplicable ? effectiveGstRate : 0,
            supplyType:
              totalIgst > 0
                ? "Inter-State (IGST)"
                : totalCgst > 0
                ? "Intra-State (CGST + SGST)"
                : "Commercial / Non-GST",
            cgst: totalCgst,
            sgst: totalSgst,
            igst: totalIgst,
            totalTax: totalTaxAmount,
          },
          taxAmount: totalTaxAmount,
          totalAmount: finalTotalAmount,
          refundAmount: finalTotalAmount,
          refundStatus: orderData.refundStatus || "Pending",
          status: "Issued",
          internalNotes: String(internalNotes || "").trim(),
          idempotencyKey: idempotencyKey || `${orderId}_${creditNoteNumber}`,
          creditNoteDate: nowIso,
          createdBy: adminIdentifier,
          createdAt: serverTimestamp(),
        };

        const newCreditedTotal = Number((activeCreditedTotal + finalTotalAmount).toFixed(2));
        const newOrderCnStatus = newCreditedTotal >= orderTotalPaid - 0.5 ? "Issued" : "Partially Issued";

        tx.set(counterRef, { seq: nextSeq, year, prefix: "CN-VLZ", updatedAt: serverTimestamp() }, { merge: true });
        tx.set(cnDocRef, cnDocument);
        tx.update(orderRef, {
          creditNoteStatus: newOrderCnStatus,
          creditedAmountTotal: newCreditedTotal,
          latestCreditNoteId: creditNoteId,
          latestCreditNoteNumber: creditNoteNumber,
          updatedAt: serverTimestamp(),
        });

        return {
          created: true,
          creditNote: { ...cnDocument, id: creditNoteId },
          previousCnStatus: orderData.creditNoteStatus || "Not Issued",
          customerEmail,
          customerName,
          orderNumber: orderData.orderNumber || orderId,
        };
      });

      if (txRes.errorStatus) {
        return res.status(txRes.errorStatus).json({
          success: false,
          ...(txRes.noOriginalInvoice ? { noOriginalInvoice: true } : {}),
          message: txRes.message,
        });
      }

      if (txRes.alreadyExists) {
        return res.status(200).json({
          success: true,
          alreadyExists: true,
          message: "Credit note already issued for this adjustment.",
          creditNote: txRes.creditNote,
        });
      }

      const cnDoc = txRes.creditNote;
      await logActivity({
        entityType: "credit_note",
        entityId: cnDoc.creditNoteId,
        orderId,
        action: "CREDIT_NOTE_GENERATED",
        previousValue: txRes.previousCnStatus,
        newValue: `${cnDoc.creditNoteNumber} (₹${cnDoc.totalAmount})`,
        performedBy: adminIdentifier,
        actorRole: adminAuth.role,
        notes: reason,
      });

      await sendDeduplicatedLifecycleEmail({
        dedupKey: `cn_${cnDoc.creditNoteId}`,
        eventType: "credit_note_generated",
        orderId,
        recipientEmail: txRes.customerEmail,
        customerName: txRes.customerName,
        context: {
          orderNumber: txRes.orderNumber,
          creditNoteNumber: cnDoc.creditNoteNumber,
          amount: cnDoc.totalAmount,
          reason,
        },
      });

      return res.status(201).json({
        success: true,
        message: `Credit Note ${cnDoc.creditNoteNumber} generated successfully.`,
        creditNote: cnDoc,
      });
    }

    // ─────────────────────────────────────────────────────────────────────────
    // ACTION: amend / reverse (Transactional Immutable Audit Reversal)
    // ─────────────────────────────────────────────────────────────────────────
    if (action === "reverse" || action === "amend") {
      const { creditNoteId, reason = "Auditable Reversal / Amendment", internalNotes = "" } = body;
      if (!creditNoteId) return res.status(400).json({ success: false, message: "creditNoteId is required." });

      const cnRef = doc(db, "creditNotes", String(creditNoteId));
      const revResult = await runTransaction(db, async (tx) => {
        const cnSnap = await tx.get(cnRef);
        if (!cnSnap.exists()) return { errorStatus: 404, message: "Credit note not found." };
        const origCn = cnSnap.data();
        if (origCn.status === "Reversed") {
          return { errorStatus: 400, message: "Credit note is already reversed." };
        }

        const ordRef = doc(db, "orders", origCn.orderId);
        const ordSnap = await tx.get(ordRef);
        const ordData = ordSnap.exists() ? ordSnap.data() : {};
        const nowIso = new Date().toISOString();

        tx.update(cnRef, {
          status: "Reversed",
          reversalReason: String(reason).trim(),
          reversedBy: adminIdentifier,
          reversedAt: nowIso,
          internalNotes: internalNotes || origCn.internalNotes || "",
          updatedAt: serverTimestamp(),
        });

        const nextCredited = Math.max(
          0,
          Number((Number(ordData.creditedAmountTotal || 0) - Number(origCn.totalAmount || 0)).toFixed(2))
        );
        if (ordSnap.exists()) {
          tx.update(ordRef, {
            creditNoteStatus: nextCredited > 0 ? "Partially Issued" : "Reversed",
            creditedAmountTotal: nextCredited,
            updatedAt: serverTimestamp(),
          });
        }

        return { ok: true, origCn };
      });

      if (revResult.errorStatus) {
        return res.status(revResult.errorStatus).json({ success: false, message: revResult.message });
      }

      const { origCn } = revResult;
      await logActivity({
        entityType: "credit_note",
        entityId: creditNoteId,
        orderId: origCn.orderId,
        action: action === "amend" ? "CREDIT_NOTE_AMENDED_REVERSED" : "CREDIT_NOTE_REVERSED",
        previousValue: origCn.status,
        newValue: "Reversed",
        performedBy: adminIdentifier,
        actorRole: adminAuth.role,
        notes: reason,
      });

      return res.status(200).json({
        success: true,
        message: `Credit Note ${origCn.creditNoteNumber} marked as Reversed cleanly.`,
      });
    }

    return res.status(400).json({ success: false, message: `Unsupported action: ${action}` });
  } catch (error) {
    console.error("[Credit Notes API Error]:", error);
    return res.status(500).json({ success: false, message: error?.message || "Internal server error." });
  }
}
