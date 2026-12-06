import {
  db,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  addDoc,
  collection,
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
  addOrderTrackingEvent,
  sendDeduplicatedLifecycleEmail,
} from "../server-utils/lifecycleHelpers.js";

let cachedSrToken = null;
let srTokenExp = 0;

async function getSrToken(force = false) {
  const now = Date.now();
  if (!force && cachedSrToken && srTokenExp > now + 3600000) return cachedSrToken;
  const email = (process.env.SHIPROCKET_EMAIL || "").trim();
  const password = (process.env.SHIPROCKET_PASSWORD || "").trim();
  if (!email || !password) return null;

  const res = await fetch("https://apiv2.shiprocket.in/v1/external/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) return null;
  cachedSrToken = data.token;
  srTokenExp = now + 7 * 24 * 60 * 60 * 1000;
  return cachedSrToken;
}

async function callShiprocketCancel(shiprocketOrderId, awbCode) {
  const token = await getSrToken();
  if (!token) {
    return { attempted: false, cancelled: false, message: "Shiprocket credentials not configured." };
  }

  const results = { attempted: true, cancelled: false, orderCancelResponse: null, awbCancelResponse: null, message: "" };

  try {
    if (awbCode && !String(awbCode).startsWith("SR-PENDING-")) {
      const awbRes = await fetch("https://apiv2.shiprocket.in/v1/external/orders/cancel/shipment/awbs", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ awbs: [String(awbCode)] }),
        signal: AbortSignal.timeout(5000),
      });
      const awbData = await awbRes.json().catch(() => ({}));
      results.awbCancelResponse = awbData;
      if (awbRes.ok) results.cancelled = true;
    }

    if (shiprocketOrderId) {
      const ordRes = await fetch("https://apiv2.shiprocket.in/v1/external/orders/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ids: [Number(shiprocketOrderId)] }),
        signal: AbortSignal.timeout(5000),
      });
      const ordData = await ordRes.json().catch(() => ({}));
      results.orderCancelResponse = ordData;
      if (ordRes.ok && (ordData.status === 200 || ordData.status_code === 200 || !ordData.errors)) {
        results.cancelled = true;
      }
      results.message = ordData.message || results.awbCancelResponse?.message || "Shiprocket cancellation processed.";
    }
  } catch (err) {
    results.message = err?.message || "Shiprocket cancel request failed.";
  }

  return results;
}

function isHandedToCourier(order) {
  const ord = String(order.orderStatus || order.status || "").toLowerCase();
  const ship = String(order.shipmentStatus || order.shipping?.status || "").toLowerCase();
  const postPickup = ["shipped", "in transit", "out for delivery", "delivered", "picked up", "dispatched", "rto", "ndr", "delivery failed"];
  return postPickup.some((k) => ord.includes(k) || ship.includes(k));
}

export default async function handler(req, res) {
  setCorsHeaders(res);
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ success: false, message: "Method not allowed." });

  const body = parseJsonBody(req);
  const action = req.query?.action || body?.action;

  try {
    // ─────────────────────────────────────────────────────────────────────────
    // 1. CUSTOMER: Request Order Cancellation
    // ─────────────────────────────────────────────────────────────────────────
    if (action === "request-cancel") {
      const { orderId, reason, description = "" } = body;
      if (!orderId || !reason) {
        return res.status(400).json({ success: false, message: "orderId and cancellation reason are required." });
      }

      const authRes = await verifyCustomerOrAdminRequest(req, body);
      if (!authRes.authorized) {
        return res.status(401).json({ success: false, message: authRes.error || "Unauthorized." });
      }

      const orderRef = doc(db, "orders", orderId);
      const orderSnap = await getDoc(orderRef);
      if (!orderSnap.exists()) {
        return res.status(404).json({ success: false, message: "Order not found." });
      }

      const orderData = orderSnap.data();
      if (!doesUserOwnOrder(authRes, orderData)) {
        return res.status(403).json({ success: false, message: "You do not have permission to cancel this order." });
      }

      const payRaw = String(orderData.paymentStatus || "").toUpperCase();
      if (payRaw === "PENDING" || payRaw === "FAILED") {
        return res.status(400).json({ success: false, message: "Unpaid orders cannot be cancelled." });
      }

      const curStatus = String(orderData.orderStatus || orderData.status || "").toLowerCase();
      if (["cancelled", "delivered", "rto in transit", "returned to seller", "return completed"].some((s) => curStatus.includes(s))) {
        return res.status(400).json({
          success: false,
          message: `Cannot request cancellation when order status is "${orderData.orderStatus || orderData.status}".`,
        });
      }

      if (orderData.cancellationRequest?.status === "Pending" || curStatus === "cancellation requested") {
        return res.status(400).json({ success: false, message: "A cancellation request is already pending review." });
      }

      const nowIso = new Date().toISOString();
      const previousOrderStatus = orderData.orderStatus || orderData.status || "Confirmed";
      const cancelRecord = {
        status: "Pending",
        reason: String(reason).trim(),
        description: String(description || "").trim().slice(0, 600),
        requestedBy: authRes.email || authRes.uid,
        requestedAt: nowIso,
        previousOrderStatus,
        adminDecision: null,
        adminNotes: "",
        decidedAt: null,
        decidedBy: null,
      };

      const existingHistory = Array.isArray(orderData.trackingHistory) ? orderData.trackingHistory : [];
      const event = {
        status: "Cancellation Requested",
        activity: `Customer requested cancellation. Reason: ${cancelRecord.reason}`,
        location: "Customer Portal",
        timestamp: nowIso,
      };

      await updateDoc(orderRef, {
        orderStatus: "Cancellation Requested",
        status: "Cancellation Requested",
        cancellationRequest: cancelRecord,
        trackingHistory: [...existingHistory, event],
        updatedAt: serverTimestamp(),
      });

      await addOrderTrackingEvent(orderId, {
        eventType: "CANCELLATION_REQUESTED",
        eventStatus: "Cancellation Requested",
        description: `Cancellation requested: ${cancelRecord.reason}`,
        source: "CUSTOMER",
        timestamp: nowIso,
      });

      await logActivity({
        entityType: "order",
        entityId: orderId,
        action: "CANCELLATION_REQUESTED",
        previousValue: previousOrderStatus,
        newValue: "Cancellation Requested",
        performedBy: authRes.email || authRes.uid,
        actorRole: authRes.isAdmin ? "admin" : "customer",
        notes: cancelRecord.reason,
      });

      await sendDeduplicatedLifecycleEmail({
        dedupKey: `cancel_req_${orderId}_${nowIso.slice(0, 13)}`,
        eventType: "cancellation_requested",
        orderId,
        recipientEmail: orderData.email || orderData.shippingAddress?.email,
        customerName: orderData.customerName || orderData.shippingAddress?.name,
        context: {
          orderNumber: orderData.orderNumber || orderId,
          reason: cancelRecord.reason,
        },
      });

      return res.status(200).json({
        success: true,
        message: "Cancellation request submitted successfully.",
        cancellationRequest: cancelRecord,
      });
    }

    // ─── ADMIN-ONLY ACTIONS BELOW ────────────────────────────────────────────
    const adminAuth = await verifyAdminRequest(req);
    if (!adminAuth.authorized) {
      return res.status(401).json({ success: false, message: adminAuth.error || "Administrator privileges required." });
    }
    const adminIdentifier = adminAuth.email || adminAuth.uid || "Admin";

    // ─────────────────────────────────────────────────────────────────────────
    // 2. ADMIN: Review Cancellation (Approve / Reject) + Real Shiprocket Cancel or RTO
    // ─────────────────────────────────────────────────────────────────────────
    if (action === "review-cancel") {
      const { orderId, decision, adminNotes = "", attemptShiprocketCancel = true, partialItems = null } = body;
      if (!orderId || !["approve", "reject"].includes(String(decision || "").toLowerCase())) {
        return res.status(400).json({ success: false, message: "orderId and decision ('approve' | 'reject') are required." });
      }

      const orderRef = doc(db, "orders", orderId);
      const orderSnap = await getDoc(orderRef);
      if (!orderSnap.exists()) {
        return res.status(404).json({ success: false, message: "Order not found." });
      }

      const orderData = orderSnap.data();
      const nowIso = new Date().toISOString();
      const existingHistory = Array.isArray(orderData.trackingHistory) ? orderData.trackingHistory : [];
      const curReq = orderData.cancellationRequest || {
        reason: body.reason || "Admin Initiated Cancellation",
        description: "",
        requestedAt: nowIso,
        previousOrderStatus: orderData.orderStatus || "Confirmed",
      };

      if (decision.toLowerCase() === "reject") {
        const restoredStatus = curReq.previousOrderStatus && curReq.previousOrderStatus !== "Cancellation Requested"
          ? curReq.previousOrderStatus
          : "Confirmed";

        const updatedReq = {
          ...curReq,
          status: "Rejected",
          adminDecision: "Rejected",
          adminNotes: String(adminNotes || "").trim(),
          decidedAt: nowIso,
          decidedBy: adminIdentifier,
        };

        const event = {
          status: restoredStatus,
          activity: `Cancellation request rejected by admin.${adminNotes ? ` Note: ${adminNotes}` : ""}`,
          location: "Velouraz Operations",
          timestamp: nowIso,
        };

        await updateDoc(orderRef, {
          orderStatus: restoredStatus,
          status: restoredStatus,
          cancellationRequest: updatedReq,
          trackingHistory: [...existingHistory, event],
          updatedAt: serverTimestamp(),
        });

        await addOrderTrackingEvent(orderId, {
          eventType: "CANCELLATION_REJECTED",
          eventStatus: restoredStatus,
          description: `Cancellation rejected. Order restored to ${restoredStatus}.`,
          source: "ADMIN",
          timestamp: nowIso,
        });

        await logActivity({
          entityType: "order",
          entityId: orderId,
          action: "CANCELLATION_REJECTED",
          previousValue: orderData.orderStatus,
          newValue: restoredStatus,
          performedBy: adminIdentifier,
          actorRole: adminAuth.role,
          notes: adminNotes,
        });

        await sendDeduplicatedLifecycleEmail({
          dedupKey: `cancel_rej_${orderId}_${nowIso.slice(0, 16)}`,
          eventType: "cancellation_rejected",
          orderId,
          recipientEmail: orderData.email || orderData.shippingAddress?.email,
          customerName: orderData.customerName || orderData.shippingAddress?.name,
          context: {
            orderNumber: orderData.orderNumber || orderId,
            reason: adminNotes,
            orderStatus: restoredStatus,
          },
        });

        return res.status(200).json({ success: true, message: "Cancellation request rejected.", orderStatus: restoredStatus });
      }

      // ─── APPROVE CANCELLATION ──────────────────────────────────────────────
      const shippingObj = orderData.shipping || {};
      const srOrderId = shippingObj.shiprocketOrderId;
      const awbCode = shippingObj.awbCode || orderData.trackingNumber || "";
      const handedToCourier = isHandedToCourier(orderData);
      const isPartial = Array.isArray(partialItems) && partialItems.length > 0;

      let shiprocketCancelResult = null;
      let newOrderStatus = "Cancelled";
      let newShipmentStatus = orderData.shipmentStatus || "Not Shipped";
      let newReturnStatus = orderData.returnStatus || "None";
      let newInventoryStatus = orderData.inventoryRestorationStatus || "Not Applicable";

      if (handedToCourier) {
        // Parcel already handed over to courier: CANNOT mark physically returned!
        // Attempt Shiprocket cancel only if requested, otherwise initiate NDR/RTO workflow
        if (attemptShiprocketCancel && (srOrderId || awbCode)) {
          shiprocketCancelResult = await callShiprocketCancel(srOrderId, awbCode);
        }

        if (shiprocketCancelResult?.cancelled) {
          newShipmentStatus = "Cancelled";
          newOrderStatus = isPartial ? orderData.orderStatus : "Cancelled";
          // Still require physical warehouse verification before restoring stock if shipment already left
          newInventoryStatus = "Pending Physical Return";
        } else {
          // Courier already has parcel -> handle through RTO workflow!
          newOrderStatus = "RTO In Transit";
          newShipmentStatus = "RTO Initiated";
          newReturnStatus = "RTO In Transit";
          newInventoryStatus = "Pending Physical Return";

          // Create return tracking subdoc
          const returnId = `RTO-${Date.now().toString().slice(-6)}`;
          await setDoc(doc(db, "orders", orderId, "returns", returnId), {
            returnId,
            type: "RTO",
            returnReason: curReq.reason || "Cancelled After Dispatch - RTO Initiated",
            originalShipmentId: shippingObj.shipmentId || null,
            originalShiprocketOrderId: srOrderId || null,
            originalAwb: awbCode || null,
            returnShipmentId: null,
            returnAWB: null,
            returnStatus: "RTO Initiated",
            rtoInitiatedAt: nowIso,
            receivedAt: null,
            qcStatus: "Pending",
            qcNotes: "",
            createdBy: adminIdentifier,
            createdAt: serverTimestamp(),
          });
        }
      } else {
        // Pre-dispatch: either no shipment created yet, or shipment created/packed before pickup
        if (attemptShiprocketCancel && (srOrderId || awbCode)) {
          shiprocketCancelResult = await callShiprocketCancel(srOrderId, awbCode);
          newShipmentStatus = shiprocketCancelResult.cancelled ? "Cancelled" : "Cancellation Requested";
        } else {
          newShipmentStatus = srOrderId ? "Cancellation Requested" : "Not Shipped";
        }
        newOrderStatus = isPartial ? (orderData.orderStatus || "Confirmed") : "Cancelled";
        if (orderData.stockDeducted) {
          newInventoryStatus = "Pending Physical Return"; // Wait for explicit atomic restoration or pre-dispatch release
        }
      }

      const updatedReq = {
        ...curReq,
        status: "Approved",
        adminDecision: "Approved",
        adminNotes: String(adminNotes || "").trim(),
        decidedAt: nowIso,
        decidedBy: adminIdentifier,
        shiprocketCancelResponse: shiprocketCancelResult,
        isPartialCancellation: isPartial,
        cancelledItems: isPartial ? partialItems : null,
      };

      const isPreDispatchAndUnshipped = !handedToCourier;
      const refundEligible = ["PAID", "SUCCESS", "CAPTURED", "COD COLLECTED"].includes(
        String(orderData.paymentStatus || "").toUpperCase()
      );

      const updates = {
        orderStatus: newOrderStatus,
        status: newOrderStatus,
        shipmentStatus: newShipmentStatus,
        returnStatus: newReturnStatus,
        inventoryRestorationStatus: newInventoryStatus,
        refundStatus: refundEligible && (!orderData.refundStatus || orderData.refundStatus === "Not Applicable")
          ? "Pending"
          : (orderData.refundStatus || "Not Applicable"),
        cancellationRequest: updatedReq,
        cancelledAt: nowIso,
        isPreDispatchCancelled: isPreDispatchAndUnshipped,
        trackingHistory: [
          ...existingHistory,
          {
            status: newOrderStatus,
            activity: handedToCourier && !shiprocketCancelResult?.cancelled
              ? `Cancellation approved post-dispatch; RTO workflow initiated. ${shiprocketCancelResult?.message || ""}`
              : `Cancellation approved by ${adminIdentifier}. ${shiprocketCancelResult?.message || ""}`,
            location: "Velouraz Operations",
            timestamp: nowIso,
          },
        ],
        updatedAt: serverTimestamp(),
      };

      if (orderData.shipping && typeof orderData.shipping === "object") {
        updates["shipping.currentStatus"] = newShipmentStatus;
        if (newReturnStatus === "RTO In Transit") {
          updates["shipping.rtoInitiatedAt"] = nowIso;
          updates["shipping.rtoStatus"] = "RTO Initiated";
        }
      }

      await updateDoc(orderRef, updates);

      await addOrderTrackingEvent(orderId, {
        eventType: newReturnStatus === "RTO In Transit" ? "RTO_INITIATED" : "CANCELLATION_APPROVED",
        eventStatus: newOrderStatus,
        description: handedToCourier && !shiprocketCancelResult?.cancelled
          ? "Cancellation approved; parcel handed to courier so RTO workflow initiated."
          : `Order cancellation approved.${shiprocketCancelResult?.cancelled ? " Shiprocket shipment cancelled." : ""}`,
        source: "ADMIN",
        awb: awbCode,
        timestamp: nowIso,
      });

      await logActivity({
        entityType: "order",
        entityId: orderId,
        action: "CANCELLATION_APPROVED",
        previousValue: orderData.orderStatus,
        newValue: newOrderStatus,
        performedBy: adminIdentifier,
        actorRole: adminAuth.role,
        notes: `${adminNotes} | Shiprocket: ${shiprocketCancelResult?.message || "N/A"}`,
      });

      await sendDeduplicatedLifecycleEmail({
        dedupKey: `cancel_app_${orderId}`,
        eventType: shiprocketCancelResult?.cancelled ? "shipment_cancelled" : "cancellation_approved",
        orderId,
        recipientEmail: orderData.email || orderData.shippingAddress?.email,
        customerName: orderData.customerName || orderData.shippingAddress?.name,
        context: {
          orderNumber: orderData.orderNumber || orderId,
          orderStatus: newOrderStatus,
          shipmentStatus: newShipmentStatus,
          awb: awbCode,
          note: newReturnStatus === "RTO In Transit"
            ? "Since the shipment was already with the courier, a Return-to-Origin (RTO) has been initiated."
            : "",
        },
      });

      return res.status(200).json({
        success: true,
        message: "Cancellation decision processed.",
        orderStatus: newOrderStatus,
        shipmentStatus: newShipmentStatus,
        returnStatus: newReturnStatus,
        shiprocketCancelResult,
      });
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 3. ADMIN: Initiate RTO / Record NDR
    // ─────────────────────────────────────────────────────────────────────────
    if (action === "initiate-rto") {
      const { orderId, ndrReason = "Customer Unavailable / Wrong Address", returnAwb = "", returnCourierName = "" } = body;
      if (!orderId) return res.status(400).json({ success: false, message: "orderId is required." });

      const orderRef = doc(db, "orders", orderId);
      const orderSnap = await getDoc(orderRef);
      if (!orderSnap.exists()) return res.status(404).json({ success: false, message: "Order not found." });

      const orderData = orderSnap.data();
      const nowIso = new Date().toISOString();
      const shippingObj = orderData.shipping || {};
      const origAwb = shippingObj.awbCode || orderData.trackingNumber || "";

      const rtoShippingUpdates = {
        ...shippingObj,
        ndrReason: String(ndrReason).trim(),
        rtoInitiatedAt: shippingObj.rtoInitiatedAt || nowIso,
        rtoStatus: "RTO Initiated",
        currentStatus: "RTO In Transit",
        ...(returnAwb ? { returnAwb: String(returnAwb).trim() } : {}),
        ...(returnCourierName ? { returnCourierName: String(returnCourierName).trim() } : {}),
        updatedAt: nowIso,
      };

      const returnId = `RTO-${orderId.slice(-6).toUpperCase()}`;
      await setDoc(
        doc(db, "orders", orderId, "returns", returnId),
        {
          returnId,
          type: "RTO",
          returnReason: String(ndrReason).trim(),
          originalShipmentId: shippingObj.shipmentId || null,
          originalShiprocketOrderId: shippingObj.shiprocketOrderId || null,
          originalAwb: origAwb || null,
          returnShipmentId: shippingObj.returnShipmentId || null,
          returnAWB: returnAwb ? String(returnAwb).trim() : (shippingObj.returnAwb || null),
          returnCourierName: returnCourierName ? String(returnCourierName).trim() : (shippingObj.returnCourierName || shippingObj.courierName || null),
          returnStatus: "RTO In Transit",
          rtoInitiatedAt: nowIso,
          receivedAt: null,
          qcStatus: "Pending",
          createdBy: adminIdentifier,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      const existingHistory = Array.isArray(orderData.trackingHistory) ? orderData.trackingHistory : [];
      await updateDoc(orderRef, {
        orderStatus: "RTO In Transit",
        status: "RTO In Transit",
        shipmentStatus: "RTO In Transit",
        returnStatus: "RTO In Transit",
        inventoryRestorationStatus: "Pending Physical Return",
        shipping: rtoShippingUpdates,
        trackingHistory: [
          ...existingHistory,
          {
            status: "RTO In Transit",
            activity: `Return-to-Origin (RTO) initiated. Reason: ${ndrReason}`,
            location: "Courier Transit Hub",
            timestamp: nowIso,
          },
        ],
        updatedAt: serverTimestamp(),
      });

      await addOrderTrackingEvent(orderId, {
        eventType: "RTO_INITIATED",
        eventStatus: "RTO In Transit",
        description: `RTO initiated: ${ndrReason}`,
        source: "ADMIN",
        awb: returnAwb || origAwb,
        timestamp: nowIso,
      });

      await logActivity({
        entityType: "order",
        entityId: orderId,
        action: "RTO_INITIATED",
        previousValue: orderData.orderStatus,
        newValue: "RTO In Transit",
        performedBy: adminIdentifier,
        actorRole: adminAuth.role,
        notes: ndrReason,
      });

      await sendDeduplicatedLifecycleEmail({
        dedupKey: `rto_init_${orderId}`,
        eventType: "rto_initiated",
        orderId,
        recipientEmail: orderData.email || orderData.shippingAddress?.email,
        customerName: orderData.customerName || orderData.shippingAddress?.name,
        context: {
          orderNumber: orderData.orderNumber || orderId,
          reason: ndrReason,
          awb: returnAwb || origAwb,
          courierName: returnCourierName || shippingObj.courierName,
        },
      });

      return res.status(200).json({ success: true, message: "RTO initiated and recorded." });
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 4. ADMIN: Mark Physical Return Parcel Received at Warehouse
    // ─────────────────────────────────────────────────────────────────────────
    if (action === "mark-return-received") {
      const { orderId, receivedNotes = "" } = body;
      if (!orderId) return res.status(400).json({ success: false, message: "orderId is required." });

      const orderRef = doc(db, "orders", orderId);
      const orderSnap = await getDoc(orderRef);
      if (!orderSnap.exists()) return res.status(404).json({ success: false, message: "Order not found." });

      const orderData = orderSnap.data();
      const nowIso = new Date().toISOString();
      const existingHistory = Array.isArray(orderData.trackingHistory) ? orderData.trackingHistory : [];
      const shippingObj = orderData.shipping || {};

      const returnId = `RTO-${orderId.slice(-6).toUpperCase()}`;
      await setDoc(
        doc(db, "orders", orderId, "returns", returnId),
        {
          returnId,
          returnStatus: "Returned to Seller",
          receivedAt: nowIso,
          receivedBy: adminIdentifier,
          receivedNotes: String(receivedNotes || "").trim(),
          qcStatus: "Return QC Pending",
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      await updateDoc(orderRef, {
        orderStatus: "Return QC Pending",
        status: "Return QC Pending",
        shipmentStatus: "RTO Delivered",
        returnStatus: "Returned to Seller",
        inventoryRestorationStatus: orderData.inventoryRestored ? "Restored" : "QC Pending",
        physicalReturnReceived: true,
        physicalReturnReceivedAt: nowIso,
        shipping: {
          ...shippingObj,
          rtoStatus: "Returned to Seller",
          actualReturnDeliveryDate: shippingObj.actualReturnDeliveryDate || nowIso,
          currentStatus: "Returned to Seller",
        },
        trackingHistory: [
          ...existingHistory,
          {
            status: "Returned to Seller",
            activity: `Physical parcel received at Indore fulfillment center. Queued for Quality Check.${receivedNotes ? ` (${receivedNotes})` : ""}`,
            location: "Indore Fulfillment Hub",
            timestamp: nowIso,
          },
        ],
        updatedAt: serverTimestamp(),
      });

      await addOrderTrackingEvent(orderId, {
        eventType: "RETURN_RECEIVED",
        eventStatus: "Returned to Seller",
        description: "Parcel physically received at Indore warehouse. Return QC Pending.",
        source: "ADMIN",
        timestamp: nowIso,
      });

      await logActivity({
        entityType: "order",
        entityId: orderId,
        action: "RETURN_RECEIVED",
        previousValue: orderData.returnStatus || orderData.orderStatus,
        newValue: "Return QC Pending",
        performedBy: adminIdentifier,
        actorRole: adminAuth.role,
        notes: receivedNotes,
      });

      await sendDeduplicatedLifecycleEmail({
        dedupKey: `rto_recv_${orderId}`,
        eventType: "returned_to_seller",
        orderId,
        recipientEmail: orderData.email || orderData.shippingAddress?.email,
        customerName: orderData.customerName || orderData.shippingAddress?.name,
        context: { orderNumber: orderData.orderNumber || orderId },
      });

      return res.status(200).json({ success: true, message: "Return receipt recorded; ready for Quality Check." });
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 5. ADMIN: Submit Return Quality Check (QC)
    // ─────────────────────────────────────────────────────────────────────────
    if (action === "submit-qc") {
      const { orderId, condition, qcNotes = "", itemConditions = [] } = body;
      if (!orderId || !condition) {
        return res.status(400).json({ success: false, message: "orderId and QC condition are required." });
      }

      const orderRef = doc(db, "orders", orderId);
      const orderSnap = await getDoc(orderRef);
      if (!orderSnap.exists()) return res.status(404).json({ success: false, message: "Order not found." });

      const orderData = orderSnap.data();
      if (!orderData.physicalReturnReceived && !orderData.isPreDispatchCancelled) {
        return res.status(400).json({
          success: false,
          message: "Cannot run Quality Check before physical parcel is marked received at the warehouse.",
        });
      }

      const nowIso = new Date().toISOString();
      const isGood = String(condition).toLowerCase() === "good condition";
      const qcStatus = isGood ? "QC Passed" : `QC Failed - ${condition}`;
      const returnId = `RTO-${orderId.slice(-6).toUpperCase()}`;

      await setDoc(
        doc(db, "orders", orderId, "returns", returnId),
        {
          qcStatus,
          qcCondition: condition,
          qcNotes: String(qcNotes || "").trim(),
          itemConditions,
          qcInspectedBy: adminIdentifier,
          qcInspectedAt: nowIso,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      await updateDoc(orderRef, {
        returnStatus: isGood ? "QC Passed" : "QC Failed - Damaged",
        qcInspection: {
          condition,
          status: qcStatus,
          notes: String(qcNotes || "").trim(),
          itemConditions,
          inspectedBy: adminIdentifier,
          inspectedAt: nowIso,
        },
        updatedAt: serverTimestamp(),
      });

      await logActivity({
        entityType: "return_qc",
        entityId: orderId,
        action: "QC_SUBMITTED",
        previousValue: orderData.returnStatus,
        newValue: qcStatus,
        performedBy: adminIdentifier,
        actorRole: adminAuth.role,
        notes: `${condition}: ${qcNotes}`,
      });

      return res.status(200).json({ success: true, message: `Quality Check recorded: ${qcStatus}`, qcStatus });
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 6. ADMIN: Idempotent Return- & Item-Level Atomic Inventory Restoration
    // ─────────────────────────────────────────────────────────────────────────
    if (action === "restore-inventory") {
      const { orderId, itemAdjustments = null, returnId = "", idempotencyKey = "" } = body;
      if (!orderId) return res.status(400).json({ success: false, message: "orderId is required." });

      const orderRef = doc(db, "orders", orderId);
      const orderSnap = await getDoc(orderRef);
      if (!orderSnap.exists()) return res.status(404).json({ success: false, message: "Order not found." });

      const preCheck = orderSnap.data();
      const ordLower = String(preCheck.orderStatus || "").toLowerCase();

      // Strict Business Guards: Never restore during Cancellation Requested, RTO In Transit, or unreceived parcel
      if (ordLower === "cancellation requested") {
        return res.status(400).json({ success: false, message: "Cannot restore stock while cancellation is only requested." });
      }
      if (ordLower === "rto in transit" && !preCheck.physicalReturnReceived) {
        return res.status(400).json({ success: false, message: "Cannot restore stock while RTO parcel is still in transit." });
      }
      if (!preCheck.physicalReturnReceived && !preCheck.isPreDispatchCancelled) {
        return res.status(400).json({
          success: false,
          message: "Parcel has not been physically received or verified as pre-dispatch cancelled. Mark return received first.",
        });
      }
      if (!preCheck.isPreDispatchCancelled && !preCheck.qcInspection) {
        return res.status(400).json({
          success: false,
          message: "Please complete Return Quality Check (QC) before restoring or logging damaged inventory.",
        });
      }

      const nowIso = new Date().toISOString();
      const adjFingerprint = Array.isArray(itemAdjustments)
        ? itemAdjustments
            .filter((a) => Number(a?.quantity || 0) > 0)
            .map((a) => `${a.productId || a.id}:${a.quantity}:${a.condition || ""}`)
            .sort()
            .join("_")
        : "FULL";
      const rawReturnKey = String(returnId || idempotencyKey || adjFingerprint || "FULL")
        .replace(/[^a-zA-Z0-9_-]/g, "_")
        .slice(0, 64);
      const txLockRef = doc(db, "inventoryTransactions", `LOCK_${orderId}_${rawReturnKey}`);

      const txResult = await runTransaction(db, async (tx) => {
        // 1. Check return-level idempotency lock + order item-level remaining eligibility
        const lockSnap = await tx.get(txLockRef);
        const freshOrderSnap = await tx.get(orderRef);
        const freshOrder = freshOrderSnap.data();

        if (lockSnap.exists() || freshOrder.inventoryRestored === true) {
          return { alreadyRestored: true, order: freshOrder };
        }

        const items = Array.isArray(freshOrder.items) ? freshOrder.items : [];
        const defaultCondition = freshOrder.qcInspection?.condition || "Good Condition";
        const restoredMap = { ...(freshOrder.restoredQuantities || {}) };
        const damagedMap = { ...(freshOrder.damagedQuantities || {}) };

        // Pre-read all product documents inside transaction before writing (Firestore transaction rule)
        const productReads = [];
        for (const item of items) {
          const itemKey = String(item.id || item.productId || item.name || "");
          const orderedQty = Math.max(0, Number(item.quantity ?? 1));
          const alreadyHandled = Number(restoredMap[itemKey] || 0) + Number(damagedMap[itemKey] || 0);
          const eligibleRemaining = Math.max(0, orderedQty - alreadyHandled);

          const adj = Array.isArray(itemAdjustments)
            ? itemAdjustments.find((a) => a.productId === item.id || a.id === item.id)
            : null;
          const requestedQty = Math.max(0, Number(adj ? adj.quantity : orderedQty));
          const qtyToProcess = Math.min(requestedQty, eligibleRemaining);
          const cond = adj?.condition || defaultCondition;

          if (!item.id || String(item.id).startsWith("bs-") || qtyToProcess <= 0) continue;

          const pRef = doc(db, "products", item.id);
          const pSnap = await tx.get(pRef);
          if (pSnap.exists()) {
            productReads.push({ item, itemKey, cond, qtyToProcess, pRef, pData: pSnap.data() });
          }
        }

        if (productReads.length === 0) {
          return { alreadyRestored: true, order: freshOrder };
        }

        let totalRestoredUnits = 0;
        let totalDamagedUnits = 0;
        let restoredValue = 0;
        const createdTxRecords = [];

        for (const entry of productReads) {
          const { item, itemKey, cond, qtyToProcess, pRef, pData } = entry;
          const prevStock = Number(pData.stock || 0);
          const prevDamaged = Number(pData.damagedStock || 0);
          const isGood = String(cond).toLowerCase() === "good condition";

          const restoredQty = isGood ? qtyToProcess : 0;
          const damagedQty = isGood ? 0 : qtyToProcess;
          const newStock = prevStock + restoredQty;
          const newDamaged = prevDamaged + damagedQty;

          const productUpdate = {
            updatedAt: serverTimestamp(),
          };
          if (restoredQty > 0) {
            productUpdate.stock = newStock;
            productUpdate.stock_status = newStock > 0 ? "In Stock" : "Out of Stock";

            // Restore variant stock if product maintains a variants array with matching size/metal/color
            if (Array.isArray(pData.variants) && (item.size || item.metal || item.color)) {
              productUpdate.variants = pData.variants.map((v) => {
                const matchSize = !item.size || v.size === item.size;
                const matchMetal = !item.metal || v.metal === item.metal;
                const matchColor = !item.color || v.color === item.color;
                if (matchSize && matchMetal && matchColor && v.stock !== undefined) {
                  return { ...v, stock: Number(v.stock || 0) + restoredQty };
                }
                return v;
              });
            }
          }
          if (damagedQty > 0) {
            productUpdate.damagedStock = newDamaged;
          }

          tx.update(pRef, productUpdate);

          restoredMap[itemKey] = Number(restoredMap[itemKey] || 0) + restoredQty;
          damagedMap[itemKey] = Number(damagedMap[itemKey] || 0) + damagedQty;

          totalRestoredUnits += restoredQty;
          totalDamagedUnits += damagedQty;
          restoredValue += restoredQty * Number(item.price || pData.price || 0);

          const txId = `INV-${orderId.slice(-6)}-${item.id.slice(-5)}-${rawReturnKey.slice(0, 12)}-${Date.now()}`;
          const itemTxRef = doc(db, "inventoryTransactions", txId);
          const txRecord = {
            transactionId: txId,
            productId: item.id,
            productName: item.name || pData.name || "",
            variantId: [item.size, item.metal, item.color].filter(Boolean).join("/") || "default",
            orderId,
            orderNumber: freshOrder.orderNumber || orderId,
            returnId: returnId || `RTO-${orderId.slice(-6).toUpperCase()}`,
            returnKey: rawReturnKey,
            transactionType: isGood ? "RETURN_RESTORED" : "RETURN_DAMAGED_QUARANTINED",
            condition: cond,
            returnedQuantity: qtyToProcess,
            restoredQuantity: restoredQty,
            damagedQuantity: damagedQty,
            previousStock: prevStock,
            newStock,
            previousDamagedStock: prevDamaged,
            newDamagedStock: newDamaged,
            restoredValue: restoredQty * Number(item.price || pData.price || 0),
            adminId: adminIdentifier,
            timestamp: nowIso,
            createdAt: serverTimestamp(),
          };
          tx.set(itemTxRef, txRecord);
          createdTxRecords.push(txRecord);
        }

        // Check whether all eligible items in the order are now accounted for
        let totalOrderedUnits = 0;
        let totalHandledAfter = 0;
        for (const it of items) {
          if (!it.id || String(it.id).startsWith("bs-")) continue;
          const k = String(it.id || it.productId || it.name || "");
          totalOrderedUnits += Math.max(0, Number(it.quantity ?? 1));
          totalHandledAfter += Number(restoredMap[k] || 0) + Number(damagedMap[k] || 0);
        }
        const allItemsCompleted = totalOrderedUnits > 0 && totalHandledAfter >= totalOrderedUnits;
        const cumRestored = Object.values(restoredMap).reduce((s, v) => s + Number(v || 0), 0);
        const cumDamaged = Object.values(damagedMap).reduce((s, v) => s + Number(v || 0), 0);

        let invStatus = "Partially Restored";
        if (allItemsCompleted) {
          if (cumRestored > 0 && cumDamaged > 0) invStatus = "Partially Restored";
          else if (cumRestored === 0 && cumDamaged > 0) invStatus = "Damaged - Not Restored";
          else invStatus = "Restored";
        } else if (totalRestoredUnits === 0 && totalDamagedUnits > 0) {
          invStatus = "Damaged - Not Restored";
        }

        const finalOrderStatus = freshOrder.isPreDispatchCancelled
          ? "Cancelled"
          : allItemsCompleted
          ? "Return Completed"
          : freshOrder.orderStatus || "Return QC Pending";
        const finalReturnStatus = freshOrder.isPreDispatchCancelled
          ? freshOrder.returnStatus || "None"
          : allItemsCompleted
          ? "Return Completed"
          : freshOrder.returnStatus || "Returned to Seller";

        // Lock document prevents duplicate executions for this specific return/adjustment permanently
        tx.set(txLockRef, {
          lockId: `LOCK_${orderId}_${rawReturnKey}`,
          orderId,
          returnKey: rawReturnKey,
          transactionType: "ORDER_RESTORATION_LOCK",
          restoredQuantity: totalRestoredUnits,
          damagedQuantity: totalDamagedUnits,
          restoredValue,
          adminId: adminIdentifier,
          timestamp: nowIso,
          createdAt: serverTimestamp(),
        });

        tx.update(orderRef, {
          inventoryRestored: allItemsCompleted,
          inventoryRestorationStatus: invStatus,
          restoredQuantities: restoredMap,
          damagedQuantities: damagedMap,
          inventoryRestoredAt: nowIso,
          inventoryRestoredBy: adminIdentifier,
          inventoryRestoredSummary: {
            totalRestoredUnits: cumRestored,
            totalDamagedUnits: cumDamaged,
            restoredValue: Number(freshOrder.inventoryRestoredSummary?.restoredValue || 0) + restoredValue,
            transactions: [
              ...(freshOrder.inventoryRestoredSummary?.transactions || []),
              ...createdTxRecords.map((t) => t.transactionId),
            ],
          },
          orderStatus: finalOrderStatus,
          status: finalOrderStatus,
          returnStatus: finalReturnStatus,
          updatedAt: serverTimestamp(),
        });

        return {
          alreadyRestored: false,
          allItemsCompleted,
          inventoryRestorationStatus: invStatus,
          totalRestoredUnits,
          totalDamagedUnits,
          restoredValue,
          transactions: createdTxRecords,
        };
      });

      if (txResult.alreadyRestored) {
        return res.status(200).json({
          success: true,
          alreadyRestored: true,
          message: "Inventory restoration was already completed for this order. Duplicate increment prevented.",
        });
      }

      await logActivity({
        entityType: "inventory",
        entityId: orderId,
        action: "INVENTORY_RESTORED",
        previousValue: preCheck.inventoryRestorationStatus || "Pending",
        newValue: txResult.inventoryRestorationStatus,
        performedBy: adminIdentifier,
        actorRole: adminAuth.role,
        notes: `Restored ${txResult.totalRestoredUnits} unit(s), Damaged ${txResult.totalDamagedUnits} unit(s)`,
      });

      return res.status(200).json({
        success: true,
        alreadyRestored: false,
        message: "Inventory updated atomically.",
        ...txResult,
      });
    }

    return res.status(400).json({ success: false, message: `Unsupported lifecycle action: ${action}` });
  } catch (error) {
    console.error("[Order Lifecycle API Error]:", error);
    return res.status(500).json({ success: false, message: error?.message || "Internal server error." });
  }
}
