/**
 * Velouraz Centralized Order Lifecycle, Tax, Cancellation, RTO, Refund & Credit Note Constants/Helpers
 */

// A. Order Status (17 canonical stages)
export const ORDER_STATUSES = [
  "Pending",
  "Confirmed",
  "Processing",
  "Packed",
  "Ready to Ship",
  "Shipped",
  "In Transit",
  "Out for Delivery",
  "Delivered",
  "Cancellation Requested",
  "Cancelled",
  "Delivery Failed",
  "Return Initiated",
  "RTO In Transit",
  "Returned to Seller",
  "Return QC Pending",
  "Return Completed",
];

// B. Shipment Status
export const SHIPMENT_STATUSES = [
  "Not Shipped",
  "Label Generated",
  "Manifested",
  "Picked Up",
  "In Transit",
  "Out for Delivery",
  "Delivered",
  "NDR / Delivery Failed",
  "Cancellation Requested",
  "Cancelled",
  "RTO Initiated",
  "RTO In Transit",
  "RTO Delivered",
];

// C. Return Status
export const RETURN_STATUSES = [
  "None",
  "Return Initiated",
  "RTO In Transit",
  "Returned to Seller",
  "Return QC Pending",
  "QC Passed",
  "QC Failed - Damaged",
  "Return Completed",
];

// D. Payment Status
export const PAYMENT_STATUSES = [
  "Pending",
  "Paid",
  "Failed",
  "COD Pending",
  "COD Collected",
  "Voided",
];

// E. Refund Status
export const REFUND_STATUSES = [
  "Not Applicable",
  "Pending",
  "Processing",
  "Successful",
  "Failed",
  "Cancelled",
];

// F. Credit Note Status
export const CREDIT_NOTE_STATUSES = [
  "Not Issued",
  "Issued",
  "Partially Issued",
  "Amended",
  "Reversed",
];

// G. Inventory Restoration Status
export const INVENTORY_RESTORATION_STATUSES = [
  "Not Applicable",
  "Pending Physical Return",
  "QC Pending",
  "Restored",
  "Damaged - Not Restored",
  "Partially Restored",
];

// Customer & Admin Cancellation Reasons
export const CANCELLATION_REASONS = [
  "Incorrect shipping address",
  "Ordered by mistake",
  "Changed my mind",
  "Duplicate order",
  "Payment issue",
  "Delivery delay",
  "Other",
];

// Credit Note Reasons
export const CREDIT_NOTE_REASONS = [
  "Order Cancelled",
  "Wrong Address",
  "Shipment Returned (RTO)",
  "Product Returned",
  "Product Damaged",
  "Product Defective",
  "Partial Order Cancellation",
  "Duplicate Payment",
  "Pricing Adjustment",
  "Other",
];

// Return Quality Check Conditions
export const RETURN_QC_CONDITIONS = [
  "Good Condition",
  "Damaged",
  "Defective",
  "Missing Items",
  "Incorrect Product Received",
  "Other",
];

export const SELLER_BUSINESS_INFO = {
  name: "VELOURAZ",
  legalName: "House of Velouraz",
  address: "783, Raj Gold Residency, Flat No. 104, Khatiwala Tank, Indore, Madhya Pradesh - 452014, India",
  state: "Madhya Pradesh",
  stateCode: "23",
  gstin: import.meta?.env?.VITE_VELOURAZ_GSTIN || "",
  email: "contact@thevelouraz.com",
  phone: "+91 83494 40045",
  website: "thevelouraz.com",
};

/**
 * Backward-compatible normalizer returning all 7 independent lifecycle statuses for any order
 */
export function resolveOrderLifecycle(order = {}) {
  const payRaw = String(order.paymentStatus || "").trim().toUpperCase();
  const methodRaw = String(order.paymentMethod || "").trim().toUpperCase();
  const isCod = methodRaw === "COD" || methodRaw.includes("CASH");

  let paymentStatus = "Pending";
  if (payRaw === "PAID" || payRaw === "CAPTURED" || payRaw === "SUCCESS") paymentStatus = isCod ? "COD Collected" : "Paid";
  else if (payRaw === "FAILED") paymentStatus = "Failed";
  else if (payRaw === "VOIDED") paymentStatus = "Voided";
  else if (isCod) paymentStatus = "COD Pending";

  const orderStatus = order.orderStatus || order.status || (paymentStatus === "Paid" ? "Confirmed" : "Pending");

  const shippingObj = order.shipping || {};
  let shipmentStatus = order.shipmentStatus || "Not Shipped";
  if (!order.shipmentStatus) {
    if (shippingObj.rtoStatus) shipmentStatus = shippingObj.rtoStatus;
    else if (shippingObj.status) shipmentStatus = shippingObj.status;
    else if (shippingObj.awbCode) shipmentStatus = "Manifested";
  }

  const returnStatus = order.returnStatus || "None";
  const refundStatus = order.refundStatus || "Not Applicable";
  const creditNoteStatus = order.creditNoteStatus || "Not Issued";
  const inventoryRestorationStatus = order.inventoryRestorationStatus || "Not Applicable";

  return {
    orderStatus,
    shipmentStatus,
    returnStatus,
    paymentStatus,
    refundStatus,
    creditNoteStatus,
    inventoryRestorationStatus,
  };
}

/**
 * Checks if an order has already been handed over to courier / shipped
 */
export function isOrderHandedToCourier(order = {}) {
  const s = String(order.orderStatus || order.status || "").toLowerCase();
  const ship = String(order.shipmentStatus || order.shipping?.status || "").toLowerCase();
  const postPickupKeywords = [
    "shipped",
    "in transit",
    "out for delivery",
    "delivered",
    "picked up",
    "dispatched",
    "rto",
    "delivery failed",
    "ndr",
    "return",
  ];
  return postPickupKeywords.some((kw) => s.includes(kw) || ship.includes(kw));
}

/**
 * Checks if a customer can request cancellation directly
 */
export function canCustomerRequestCancellation(order = {}) {
  if (!order) return { allowed: false, reason: "Order not found." };
  const s = String(order.orderStatus || order.status || "").toLowerCase();
  const pay = String(order.paymentStatus || "").toLowerCase();

  if (pay === "pending" || pay === "failed") {
    return { allowed: false, reason: "Unpaid orders cannot be cancelled." };
  }
  if (order.cancellationRequest?.status === "Pending" || s === "cancellation requested") {
    return { allowed: false, reason: "A cancellation request is already under review." };
  }
  const blocked = [
    "cancelled",
    "delivered",
    "rto in transit",
    "returned to seller",
    "return qc pending",
    "return completed",
    "return initiated",
  ];
  if (blocked.some((b) => s.includes(b))) {
    return { allowed: false, reason: `Order is already in "${order.orderStatus || order.status}" state.` };
  }
  return { allowed: true };
}

/**
 * Computes GST breakdown respecting intra-state (CGST+SGST) vs inter-state (IGST).
 * Never double-calculates tax: extracts inclusive GST if prices are tax-inclusive,
 * or computes on taxable value if explicit gstRate is configured on the order/invoice.
 */
export function computeGstBreakdown({
  grossAmount = 0,
  gstRate = 3, // Standard 3% GST for jewellery in India when GST invoice applies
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
      supplyType: "Exempt / Commercial",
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

/**
 * Converts a numeric INR value into Indian English words (e.g. Rupees Three Thousand Two Hundred Only)
 */
export function amountToWordsINR(amount) {
  const num = Math.round(Math.abs(Number(amount || 0)));
  if (num === 0) return "Rupees Zero Only";

  const ones = [
    "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
    "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
    "Seventeen", "Eighteen", "Nineteen",
  ];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

  const twoDigits = (n) => {
    if (n < 20) return ones[n];
    return `${tens[Math.floor(n / 10)]}${n % 10 ? " " + ones[n % 10] : ""}`;
  };

  const parts = [];
  const crore = Math.floor(num / 10000000);
  const lakh = Math.floor((num % 10000000) / 100000);
  const thousand = Math.floor((num % 100000) / 1000);
  const hundred = Math.floor((num % 1000) / 100);
  const rest = num % 100;

  if (crore) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (hundred) parts.push(`${ones[hundred]} Hundred`);
  if (rest) parts.push(twoDigits(rest));

  return `Rupees ${parts.join(" ")} Only`;
}

/**
 * Verifies whether an order represents a verified confirmed/paid purchase (excludes unpaid/pending checkout attempts).
 */
export function isConfirmedPaidOrder(order) {
  if (!order) return false;
  const payStatus = String(order.paymentStatus || "").trim().toUpperCase();
  if (["PAID", "SUCCESS", "CAPTURED", "PARTIALLY REFUNDED", "COD COLLECTED", "REFUNDED"].includes(payStatus)) {
    return true;
  }
  const ordStatus = String(order.orderStatus || order.status || "").trim().toUpperCase();
  const hasPaymentRef = Boolean(order.razorpayPaymentId || order.paymentDetails?.razorpayPaymentId);
  const payMethod = String(order.paymentMethod || "").trim().toUpperCase();
  const isCod = payMethod === "COD" || payMethod.includes("CASH");
  if (
    !isCod &&
    hasPaymentRef &&
    !["FAILED", "PENDING", "UNPAID", "VOIDED", "COD PENDING"].includes(payStatus) &&
    ["CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED"].includes(ordStatus)
  ) {
    return true;
  }
  return false;
}

/**
 * Verifies whether a confirmed order should count toward active Gross Revenue & Confirmed Order totals
 * (excludes cancelled, voided, or fully refunded orders).
 */
export function isActiveRevenueOrder(order) {
  if (!isConfirmedPaidOrder(order)) return false;
  const payStatus = String(order.paymentStatus || "").trim().toUpperCase();
  const ordStatus = String(order.orderStatus || order.status || "").trim().toUpperCase();
  if (payStatus === "VOIDED" || payStatus === "REFUNDED") return false;
  if (ordStatus === "CANCELLED") return false;
  if (order.isPreDispatchCancelled || order.cancellationRequest?.status === "Approved") return false;
  return true;
}
