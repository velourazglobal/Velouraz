import { resolveOrderLifecycle } from "../../utils/orderLifecycle.js";

export const parseDateMs = (val) => {
  if (!val) return 0;
  if (typeof val?.toDate === "function") return val.toDate().getTime();
  if (val?.seconds) return val.seconds * 1000;
  const ms = new Date(val).getTime();
  return Number.isNaN(ms) ? 0 : ms;
};

export const formatDateIN = (val, withTime = false) => {
  const ms = parseDateMs(val);
  if (!ms) return "—";
  return new Date(ms).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
};

export const formatINR = (val) =>
  `₹${Number(val || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/**
 * Classifies an order cleanly for Order History tabs without mixing RTO & Customer Return
 */
export const classifyOrderTab = (order, replacementRequests = []) => {
  const lc = resolveOrderLifecycle(order);
  const st = String(lc.orderStatus || "").toLowerCase();
  const ret = String(lc.returnStatus || "None").toLowerCase();

  const hasCustomerReturn = replacementRequests.some(
    (r) => r.orderId === order.id || (order.orderNumber && r.orderNumber === order.orderNumber)
  );
  const hasRto =
    (ret && ret !== "none") ||
    Boolean(order.shipping?.rtoInitiatedAt) ||
    st.includes("rto") ||
    st.includes("return") ||
    st.includes("delivery failed");

  const isCancelled = st === "cancelled" || st.includes("cancelled");
  const isDelivered = st === "delivered" && !hasRto;

  return {
    lifecycle: lc,
    hasCustomerReturn,
    hasRto,
    isCancelled,
    isDelivered,
    isReturnOrRto: hasCustomerReturn || hasRto,
    isActive: !isCancelled && !isDelivered && !hasRto,
  };
};

/**
 * Maps replacementRequests status into clean customer-facing filter buckets
 */
export const RETURN_FILTER_OPTIONS = [
  { id: "all", label: "All Returns" },
  { id: "requested", label: "Requested" },
  { id: "approved", label: "Approved" },
  { id: "pickup_scheduled", label: "Pickup Scheduled" },
  { id: "in_transit", label: "In Transit" },
  { id: "received", label: "Received" },
  { id: "inspection", label: "Inspection" },
  { id: "completed", label: "Completed" },
  { id: "rejected", label: "Rejected" },
  { id: "rto", label: "Courier RTO" },
];

export const mapReturnBucket = (rawStatus = "", kind = "CUSTOMER_RETURN") => {
  if (kind === "COURIER_RTO") return "rto";
  const s = String(rawStatus || "").toUpperCase();
  if (s === "REQUESTED" || s === "UNDER_REVIEW") return "requested";
  if (s === "APPROVED") return "approved";
  if (s === "REVERSE_PICKUP_PENDING" || s === "REVERSE_PICKUP_SCHEDULED") return "pickup_scheduled";
  if (s === "REVERSE_PICKED_UP" || s === "RTO IN TRANSIT") return "in_transit";
  if (s === "RETURN_RECEIVED" || s === "RETURNED TO SELLER") return "received";
  if (s === "INSPECTION_PENDING" || s === "INSPECTION_APPROVED" || s === "RETURN QC PENDING") return "inspection";
  if (s === "REPLACEMENT_SHIPPED" || s === "REPLACEMENT_DELIVERED" || s === "CLOSED" || s === "RETURN COMPLETED") return "completed";
  if (s === "REJECTED" || s === "INSPECTION_REJECTED" || s === "CANCELLED") return "rejected";
  return "requested";
};

/**
 * Merges Customer-Initiated Returns (`replacementRequests`) + Shiprocket RTO Orders cleanly
 * while keeping them strictly separate via `kind: "CUSTOMER_RETURN" | "COURIER_RTO"`
 */
export const buildUnifiedCustomerReturns = (
  orders = [],
  replacementRequests = [],
  creditNotes = [],
  refunds = []
) => {
  const orderMap = new Map();
  orders.forEach((o) => {
    orderMap.set(o.id, o);
    if (o.orderNumber) orderMap.set(o.orderNumber, o);
  });

  const cnByOrder = new Map();
  creditNotes.forEach((cn) => {
    if (!cn.orderId) return;
    if (!cnByOrder.has(cn.orderId)) cnByOrder.set(cn.orderId, []);
    cnByOrder.get(cn.orderId).push(cn);
  });

  const refundByOrder = new Map();
  refunds.forEach((rf) => {
    if (!rf.orderId) return;
    if (!refundByOrder.has(rf.orderId)) refundByOrder.set(rf.orderId, []);
    refundByOrder.get(rf.orderId).push(rf);
  });

  const records = [];
  const handledRtoOrderIds = new Set();

  // A. Customer-Initiated Returns / Replacements
  for (const req of replacementRequests) {
    const linkedOrder = orderMap.get(req.orderId) || orderMap.get(req.orderNumber) || null;
    const orderId = linkedOrder?.id || req.orderId;
    const orderCns = cnByOrder.get(orderId) || [];
    const orderRefunds = refundByOrder.get(orderId) || [];
    const latestRefund = orderRefunds[0] || null;
    const products = Array.isArray(req.products) ? req.products : [];
    const totalQty = products.reduce((s, p) => s + Number(p.quantity || 1), 0) || 1;

    records.push({
      uid: `CR-${req.id || req.requestId}`,
      kind: "CUSTOMER_RETURN",
      kindLabel: "Customer Return / Replacement",
      returnId: req.requestId || req.id,
      orderId,
      orderNumber: req.orderNumber || linkedOrder?.orderNumber || orderId,
      products,
      primaryProduct: products[0] || { productName: "Jewellery Piece", image: "/img/jewellery/j.png", quantity: totalQty },
      returnedQuantity: totalQty,
      reason: req.reason || "Customer Return Request",
      description: req.description || "",
      requestDate: req.createdAt || req.timeline?.[0]?.timestamp || linkedOrder?.createdAt,
      statusRaw: req.status || "REQUESTED",
      statusLabel: req.statusDetails?.label || req.status || "Requested",
      filterBucket: mapReturnBucket(req.status, "CUSTOMER_RETURN"),
      courierName: req.reversePickup?.courierName || "",
      returnAwb: req.reversePickup?.awb || "",
      trackingUrl: req.reversePickup?.trackingUrl || (req.reversePickup?.awb ? `https://shiprocket.co/tracking/${req.reversePickup.awb}` : ""),
      rejectionReason: req.admin?.rejectionReason || req.admin?.inspectionRemarks || "",
      adminRemarks: req.admin?.remarks || "",
      timeline: Array.isArray(req.timeline) ? req.timeline : [],
      refundAmount: latestRefund ? Number(latestRefund.refundAmount || 0) : null,
      refundStatus: latestRefund?.status || (linkedOrder?.refundStatus && linkedOrder.refundStatus !== "Not Applicable" ? linkedOrder.refundStatus : "Not Applicable"),
      refunds: orderRefunds,
      creditNotes: orderCns,
      order: linkedOrder,
      rawRequest: req,
    });
  }

  // B. Courier-Triggered RTOs (Strictly kept distinct from Customer Returns)
  for (const o of orders) {
    const lc = resolveOrderLifecycle(o);
    const hasRto =
      lc.returnStatus !== "None" ||
      Boolean(o.shipping?.rtoInitiatedAt) ||
      Boolean(o.shipping?.returnAwb) ||
      ["delivery failed", "return initiated", "rto in transit", "returned to seller", "return qc pending", "return completed"].includes(
        String(lc.orderStatus || "").toLowerCase()
      );

    if (!hasRto || handledRtoOrderIds.has(o.id)) continue;
    handledRtoOrderIds.add(o.id);

    const orderCns = cnByOrder.get(o.id) || [];
    const orderRefunds = refundByOrder.get(o.id) || [];
    const latestRefund = orderRefunds[0] || null;
    const products = (Array.isArray(o.items) ? o.items : []).map((it) => ({
      productId: it.id,
      productName: it.name,
      quantity: Number(it.quantity || 1),
      price: Number(it.price || 0),
      image: it.image || it.primaryImage || "/img/jewellery/j.png",
    }));
    const totalQty = products.reduce((s, p) => s + Number(p.quantity || 1), 0) || 1;

    const rtoTimeline = [];
    if (o.shipping?.ndrReason || lc.orderStatus === "Delivery Failed") {
      rtoTimeline.push({
        status: "DELIVERY_FAILED",
        title: "Delivery Unsuccessful (NDR)",
        description: o.shipping?.ndrReason || "Courier reported delivery attempt unsuccessful.",
        timestamp: o.shipping?.updatedAt || o.updatedAt,
      });
    }
    if (o.shipping?.rtoInitiatedAt || lc.returnStatus !== "None") {
      rtoTimeline.push({
        status: "RTO_INITIATED",
        title: "Return-to-Origin (RTO) Initiated",
        description: "Parcel marked Return-to-Origin by courier partner.",
        timestamp: o.shipping?.rtoInitiatedAt || o.updatedAt,
      });
    }
    if (lc.returnStatus === "RTO In Transit" || o.shipping?.returnAwb) {
      rtoTimeline.push({
        status: "RTO_IN_TRANSIT",
        title: "RTO In Transit to Seller",
        description: o.shipping?.returnAwb ? `Return AWB: ${o.shipping.returnAwb}` : "In transit back to Indore atelier.",
        timestamp: o.shipping?.updatedAt,
      });
    }
    if (o.physicalReturnReceivedAt || ["Returned to Seller", "Return QC Pending", "Return Completed", "QC Passed", "QC Failed - Damaged"].includes(lc.returnStatus)) {
      rtoTimeline.push({
        status: "RTO_RECEIVED",
        title: "Returned to Seller",
        description: "Undelivered parcel safely received at Velouraz facility.",
        timestamp: o.physicalReturnReceivedAt || o.shipping?.receivedAt || o.shipping?.actualReturnDeliveryDate,
      });
    }
    if (o.qcInspection?.inspectedAt) {
      rtoTimeline.push({
        status: "QC_COMPLETED",
        title: "Return Quality Check",
        description: `Inspection status: ${o.qcInspection.condition || "Verified"}`,
        timestamp: o.qcInspection.inspectedAt,
      });
    }
    for (const rf of orderRefunds) {
      if (rf.initiatedDate) {
        rtoTimeline.push({
          status: "REFUND_INITIATED",
          title: `Refund Initiated (${rf.refundMethod})`,
          description: `${formatINR(rf.refundAmount)} · ${rf.status}`,
          timestamp: rf.initiatedDate,
        });
      }
      if (rf.status === "Successful" && rf.completionDate) {
        rtoTimeline.push({
          status: "REFUND_COMPLETED",
          title: "Refund Completed",
          description: `${formatINR(rf.refundAmount)} settled to ${rf.refundMethod}`,
          timestamp: rf.completionDate,
        });
      }
    }

    records.push({
      uid: `RTO-${o.id}`,
      kind: "COURIER_RTO",
      kindLabel: "Courier Return-to-Origin (RTO)",
      returnId: `RTO-${(o.orderNumber || o.id).slice(-6).toUpperCase()}`,
      orderId: o.id,
      orderNumber: o.orderNumber || o.id,
      products,
      primaryProduct: products[0] || { productName: "Order Shipment", image: "/img/jewellery/j.png", quantity: totalQty },
      returnedQuantity: totalQty,
      reason: o.shipping?.ndrReason || o.cancellationRequest?.reason || "Undeliverable Shipment (Courier RTO)",
      description: "Automated Return-to-Origin triggered by courier logistics (not a customer-initiated return).",
      requestDate: o.shipping?.rtoInitiatedAt || o.updatedAt || o.createdAt,
      statusRaw: lc.returnStatus !== "None" ? lc.returnStatus : lc.orderStatus,
      statusLabel: lc.returnStatus !== "None" ? lc.returnStatus : lc.orderStatus,
      filterBucket: "rto",
      courierName: o.shipping?.returnCourierName || o.shipping?.courierName || "",
      originalAwb: o.shipping?.awbCode || o.trackingNumber || "",
      returnAwb: o.shipping?.returnAwb || "",
      trackingUrl: (o.shipping?.returnAwb || o.shipping?.awbCode)
        ? `https://shiprocket.co/tracking/${o.shipping?.returnAwb || o.shipping?.awbCode}`
        : "",
      rejectionReason: "",
      adminRemarks: "",
      timeline: rtoTimeline,
      refundAmount: latestRefund ? Number(latestRefund.refundAmount || 0) : null,
      refundStatus: latestRefund?.status || (lc.refundStatus !== "Not Applicable" ? lc.refundStatus : "Not Applicable"),
      refunds: orderRefunds,
      creditNotes: orderCns,
      order: o,
      rawRequest: null,
    });
  }

  records.sort((a, b) => parseDateMs(b.requestDate) - parseDateMs(a.requestDate));
  return records;
};
