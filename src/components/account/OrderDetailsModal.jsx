import React, { useState, useEffect, useMemo } from "react";
import { motion } from "framer-motion";
import {
  X,
  Package,
  MapPin,
  CreditCard,
  Truck,
  Ban,
  RotateCcw,
  DollarSign,
  FileText,
  Download,
  ExternalLink,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  Star,
} from "lucide-react";
import { getThumbnailUrl, handleImageError } from "../../config/cloudinary";
import { generateInvoicePDF } from "../../utils/invoice";
import { generateCreditNotePDF } from "../../utils/creditNotePdf";
import {
  resolveOrderLifecycle,
  canCustomerRequestCancellation,
} from "../../utils/orderLifecycle";
import { checkOrderEligibility } from "../../services/replacementService";
import {
  listenToOrderCreditNotes,
  listenToOrderRefunds,
  listenToOrderReturns,
  listenToOrderTrackingEvents,
} from "../../services/lifecycleService";
import { formatDateIN, formatINR } from "./accountHelpers";
import StatusBadge from "./StatusBadge";
import ReturnTimeline from "./ReturnTimeline";

const CollapsibleSection = ({ title, icon: Icon, defaultOpenMobile = true, children }) => {
  const [open, setOpen] = useState(defaultOpenMobile);

  return (
    <section className="rounded-2xl border border-[#E5D7C5] bg-white overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full px-4 py-3.5 sm:px-5 bg-[#FAF8F5] flex items-center justify-between gap-2 text-left cursor-pointer sm:cursor-default"
      >
        <span className="flex items-center gap-2 text-[14px] font-semibold text-[#14111E]">
          <Icon size={16} className="text-[#2e0e43] shrink-0" aria-hidden="true" />
          <span>{title}</span>
        </span>
        <span className="sm:hidden text-[#7B6D63]">
          {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </span>
      </button>
      <div className={`${open ? "block" : "hidden"} sm:block p-4 sm:p-5 border-t border-[#F0E8DE]`}>
        {children}
      </div>
    </section>
  );
};

const OrderDetailsModal = ({
  order,
  replacementRequests = [],
  onClose,
  onTrackOrder,
  onOpenCancelModal,
  onOpenReturnModal,
  onOpenReviewModal,
}) => {
  const [creditNotes, setCreditNotes] = useState([]);
  const [refunds, setRefunds] = useState([]);
  const [returnsSub, setReturnsSub] = useState([]);
  const [trackingEvents, setTrackingEvents] = useState([]);
  const [copiedKey, setCopiedKey] = useState("");

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (!order?.id) return;
    const u1 = listenToOrderCreditNotes(order.id, setCreditNotes, () => {});
    const u2 = listenToOrderRefunds(order.id, setRefunds, () => {});
    const u3 = listenToOrderReturns(order.id, setReturnsSub, () => {});
    const u4 = listenToOrderTrackingEvents(order.id, setTrackingEvents, () => {});
    return () => {
      u1();
      u2();
      u3();
      u4();
    };
  }, [order?.id]);

  const lifecycle = useMemo(() => resolveOrderLifecycle(order || {}), [order]);
  const cancelCheck = useMemo(() => canCustomerRequestCancellation(order), [order]);
  const returnCheck = useMemo(
    () => checkOrderEligibility(order, replacementRequests),
    [order, replacementRequests]
  );

  const customerReturn = useMemo(
    () =>
      replacementRequests.find(
        (r) => r.orderId === order?.id || (order?.orderNumber && r.orderNumber === order.orderNumber)
      ) || null,
    [replacementRequests, order]
  );

  const handleCopy = (val, key) => {
    if (!val) return;
    navigator.clipboard.writeText(String(val));
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(""), 1800);
  };

  if (!order) return null;

  const orderNum = order.orderNumber || order.orderId || order.id;
  const items = Array.isArray(order.items) ? order.items : [];
  const shippingObj = order.shipping || {};
  const origAwb = shippingObj.awbCode || order.trackingNumber || "";
  const rzpPayId = order.razorpayPaymentId || order.paymentDetails?.razorpayPaymentId || "";
  const returnDoc = returnsSub[0] || null;
  const returnAwb = shippingObj.returnAwb || returnDoc?.returnAWB || customerReturn?.reversePickup?.awb || "";

  const hasRtoSection =
    lifecycle.returnStatus !== "None" ||
    Boolean(shippingObj.rtoInitiatedAt) ||
    Boolean(returnDoc) ||
    Boolean(shippingObj.returnAwb);

  const explicitShipping =
    order.shippingFee !== undefined && order.shippingFee !== null ? Number(order.shippingFee) : null;
  const itemsSub = items.reduce((sum, it) => sum + Number(it.price || 0) * Number(it.quantity || 1), 0);
  const sub = Number(order.subtotal || itemsSub || order.total || 0);
  const disc = Number(order.discountAmount || 0);
  const tot = Number(order.totalAmount || order.total || 0);
  const shipFee = explicitShipping !== null ? explicitShipping : Math.max(0, tot - Math.max(0, sub - disc));

  // Build real occurred events for RTO section
  const rtoTimeline = [];
  if (shippingObj.ndrReason || lifecycle.orderStatus === "Delivery Failed") {
    rtoTimeline.push({
      status: "NDR",
      title: "Delivery Unsuccessful",
      description: shippingObj.ndrReason || "Delivery attempt marked unsuccessful by courier.",
      timestamp: shippingObj.updatedAt,
    });
  }
  if (shippingObj.rtoInitiatedAt || hasRtoSection) {
    rtoTimeline.push({
      status: "RTO_INITIATED",
      title: "Return-to-Origin (RTO) Initiated",
      description: "Courier initiated return to seller.",
      timestamp: shippingObj.rtoInitiatedAt || returnDoc?.rtoInitiatedAt,
    });
  }
  if (order.physicalReturnReceivedAt || returnDoc?.receivedAt) {
    rtoTimeline.push({
      status: "RTO_RECEIVED",
      title: "Returned to Seller",
      description: "Parcel received back at Velouraz facility.",
      timestamp: order.physicalReturnReceivedAt || returnDoc?.receivedAt,
    });
  }
  for (const ev of trackingEvents) {
    if (String(ev.eventType || ev.eventStatus || "").toLowerCase().includes("rto")) {
      rtoTimeline.push({
        status: ev.eventStatus || ev.eventType,
        title: ev.eventStatus || "RTO Update",
        description: ev.description || "",
        timestamp: ev.timestamp || ev.createdAtIso,
      });
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="order-details-heading"
      className="fixed inset-0 z-[210] flex items-center justify-center p-2.5 sm:p-5"
    >
      <div onClick={onClose} className="fixed inset-0 bg-[#0B0711]/75 backdrop-blur-sm" />
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 12 }}
        className="relative z-10 w-full max-w-4xl max-h-[92vh] bg-[#FDFAF5] rounded-2xl border border-[#D8CBBE] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-5 py-4 sm:px-6 bg-white border-b border-[#E5D7C5] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#7B6D63] block">
              Order Details
            </span>
            <h2 id="order-details-heading" className="text-[18px] sm:text-[22px] font-serif font-normal text-[#14111E] truncate font-mono">
              #{orderNum}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close order details"
            className="p-2 rounded-full text-[#7B6D63] hover:text-[#14111E] hover:bg-[#FAF8F5] transition-colors cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* Scrollable 9 Sections */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 text-[14px]">
          {/* 1. Order Summary */}
          <CollapsibleSection title="1. Order Summary" icon={Package} defaultOpenMobile={true}>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[13px]">
              <div>
                <span className="text-[#7B6D63] text-[12px] block">Order Date</span>
                <span className="font-semibold text-[#14111E]">{formatDateIN(order.createdAt || order.orderDate)}</span>
              </div>
              <div>
                <span className="text-[#7B6D63] text-[12px] block">Order Status</span>
                <div className="mt-1"><StatusBadge status={lifecycle.orderStatus} /></div>
              </div>
              <div>
                <span className="text-[#7B6D63] text-[12px] block">Shipment Status</span>
                <div className="mt-1"><StatusBadge status={lifecycle.shipmentStatus} /></div>
              </div>
              <div>
                <span className="text-[#7B6D63] text-[12px] block">Payment Status</span>
                <div className="mt-1"><StatusBadge status={lifecycle.paymentStatus} /></div>
              </div>
            </div>
          </CollapsibleSection>

          {/* 2. Product Information */}
          <CollapsibleSection title={`2. Product Information (${items.length})`} icon={Package} defaultOpenMobile={true}>
            <div className="space-y-3">
              {items.map((item, idx) => (
                <div
                  key={`${item.id || "item"}-${idx}`}
                  className="p-3 rounded-xl bg-[#FAF8F5] border border-[#E5D7C5] flex items-center gap-3.5"
                >
                  <img
                    src={getThumbnailUrl(item.image || item.primaryImage || "/img/jewellery/j.png", 160)}
                    alt={item.name || "Jewellery item"}
                    loading="lazy"
                    decoding="async"
                    onError={(e) => handleImageError(e, item.image)}
                    className="w-14 h-16 rounded-lg object-cover border border-[#E5D7C5] shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="font-serif text-[15px] text-[#14111E] truncate">{item.name}</p>
                    <p className="text-[13px] text-[#7B6D63]">
                      Qty: {item.quantity || 1}
                      {item.size ? ` · Size: ${item.size}` : ""}
                      {item.metal ? ` · ${item.metal}` : ""}
                    </p>
                    {onOpenReviewModal && (
                      <button
                        type="button"
                        onClick={() => onOpenReviewModal(order, item)}
                        className="mt-1 inline-flex items-center gap-1 text-[12px] font-semibold text-[#8B6B38] hover:underline cursor-pointer"
                      >
                        <Star size={11} className="fill-[#B89355]" /> Write Review
                      </button>
                    )}
                  </div>
                  <span className="font-semibold text-[#14111E] shrink-0">
                    {formatINR(Number(item.price || 0) * Number(item.quantity || 1))}
                  </span>
                </div>
              ))}
            </div>
          </CollapsibleSection>

          {/* 3. Delivery Address & 4. Payment Details */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <CollapsibleSection title="3. Delivery Address" icon={MapPin} defaultOpenMobile={false}>
              <div className="text-[13px] space-y-1 text-[#4A3E3D]">
                <p className="font-semibold text-[#14111E] text-[14px]">
                  {order.customerName || order.shippingAddress?.name || "Valued Client"}
                </p>
                <p>
                  {order.shippingAddress?.fullAddress ||
                    [order.shippingAddress?.flat, order.shippingAddress?.address, order.shippingAddress?.city, order.shippingAddress?.state]
                      .filter(Boolean)
                      .join(", ")}
                  {order.shippingAddress?.pincode ? ` - ${order.shippingAddress.pincode}` : ""}
                </p>
                {(order.phone || order.shippingAddress?.phone) && (
                  <p className="font-mono pt-1 text-[#2A2623]">
                    Phone: {order.phone || order.shippingAddress?.phone}
                  </p>
                )}
              </div>
            </CollapsibleSection>

            <CollapsibleSection title="4. Payment Details" icon={CreditCard} defaultOpenMobile={false}>
              <div className="text-[13px] space-y-2">
                <div className="flex justify-between">
                  <span className="text-[#7B6D63]">Method</span>
                  <span className="font-semibold uppercase text-[#14111E]">{order.paymentMethod || "RAZORPAY"}</span>
                </div>
                {rzpPayId && (
                  <div className="flex justify-between items-center gap-2">
                    <span className="text-[#7B6D63]">Transaction ID</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(rzpPayId, "pay")}
                      className="font-mono text-[12px] text-[#2e0e43] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>{rzpPayId}</span>
                      {copiedKey === "pay" ? <Check size={12} /> : <Copy size={12} />}
                    </button>
                  </div>
                )}
                <div className="border-t border-[#F0E8DE] pt-2 space-y-1">
                  <div className="flex justify-between text-[#7B6D63]">
                    <span>Items Subtotal</span>
                    <span>{formatINR(sub)}</span>
                  </div>
                  <div className="flex justify-between text-[#7B6D63]">
                    <span>Insured Express Delivery</span>
                    <span>{shipFee > 0 ? formatINR(shipFee) : "FREE"}</span>
                  </div>
                  {disc > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>Discount</span>
                      <span>-{formatINR(disc)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-[#14111E] pt-1 border-t border-[#F0E8DE] text-[15px]">
                    <span>Total Paid</span>
                    <span>{formatINR(tot)}</span>
                  </div>
                </div>
              </div>
            </CollapsibleSection>
          </div>

          {/* 5. Original Shipment Tracking */}
          <CollapsibleSection title="5. Original Shipment Tracking" icon={Truck} defaultOpenMobile={true}>
            {origAwb ? (
              <div className="space-y-3 text-[13px]">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#FAF8F5] p-3.5 rounded-xl border border-[#E5D7C5]">
                  <div>
                    <span className="text-[12px] text-[#7B6D63] block">Courier Partner</span>
                    <span className="font-semibold text-[#14111E]">{shippingObj.courierName || "Shiprocket Courier"}</span>
                  </div>
                  <div>
                    <span className="text-[12px] text-[#7B6D63] block">Original Forward AWB</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(origAwb, "awb")}
                      className="font-mono font-semibold text-[#14111E] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>{origAwb}</span>
                      {copiedKey === "awb" ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} className="text-[#7B6D63]" />}
                    </button>
                  </div>
                  <div className="flex items-end">
                    <a
                      href={shippingObj.trackingUrl || `https://shiprocket.co/tracking/${origAwb}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 font-semibold text-[#2e0e43] hover:underline"
                    >
                      <ExternalLink size={14} aria-hidden="true" /> Official Tracking
                    </a>
                  </div>
                </div>

                {Array.isArray(order.trackingHistory) && order.trackingHistory.length > 0 ? (
                  <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                    {order.trackingHistory.map((scan, i) => (
                      <div key={i} className="p-2.5 rounded-xl bg-[#FAF8F5] border border-[#F0E8DE] flex justify-between gap-2 text-[12px]">
                        <span className="font-medium text-[#14111E]">
                          {scan.activity || scan.status}
                          {scan.location ? ` · ${scan.location}` : ""}
                        </span>
                        <span className="text-[#7B6D63] shrink-0">{scan.timestamp ? formatDateIN(scan.timestamp, true) : ""}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[13px] text-[#7B6D63]">Awaiting next courier tracking scan.</p>
                )}
              </div>
            ) : (
              <p className="text-[13px] text-[#7B6D63]">
                Your handcrafted jewellery is currently being prepared. Tracking details will appear here once dispatched.
              </p>
            )}
          </CollapsibleSection>

          {/* 6. Cancellation Details (only when present) */}
          {order.cancellationRequest && (
            <CollapsibleSection title="6. Cancellation Details" icon={Ban} defaultOpenMobile={true}>
              <div className="space-y-2 text-[13px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#14111E]">Reason: {order.cancellationRequest.reason}</span>
                  <StatusBadge status={order.cancellationRequest.status} />
                </div>
                {order.cancellationRequest.description && (
                  <p className="text-[#4A3E3D] italic">"{order.cancellationRequest.description}"</p>
                )}
                <p className="text-[12px] text-[#7B6D63]">
                  Requested: {formatDateIN(order.cancellationRequest.requestedAt, true)}
                  {order.cancellationRequest.decidedAt
                    ? ` · Reviewed: ${formatDateIN(order.cancellationRequest.decidedAt, true)}`
                    : ""}
                </p>
              </div>
            </CollapsibleSection>
          )}

          {/* 7. Return / RTO Details (Strictly separated Customer Return vs Courier RTO) */}
          {(hasRtoSection || customerReturn) && (
            <CollapsibleSection title="7. Return & RTO Details" icon={RotateCcw} defaultOpenMobile={true}>
              <div className="space-y-4">
                {customerReturn && (
                  <div className="p-4 rounded-xl bg-[#FAF8F5] border border-[#E5D7C5] space-y-2.5 text-[13px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#14111E]">
                        Customer-Initiated Return / Replacement (#{customerReturn.requestId})
                      </span>
                      <StatusBadge status={customerReturn.statusDetails?.label || customerReturn.status} />
                    </div>
                    <p className="text-[#4A3E3D]">Reason: {customerReturn.reason}</p>
                    {customerReturn.reversePickup?.awb && (
                      <p className="font-mono text-[12px] text-[#2e0e43]">
                        Reverse Pickup AWB: {customerReturn.reversePickup.awb}
                      </p>
                    )}
                    <ReturnTimeline
                      events={customerReturn.timeline}
                      rejectionReason={customerReturn.admin?.rejectionReason}
                    />
                  </div>
                )}

                {hasRtoSection && (
                  <div className="p-4 rounded-xl bg-orange-50/60 border border-orange-200 space-y-3 text-[13px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-orange-950">
                        Courier Return-to-Origin (RTO — Undeliverable Shipment)
                      </span>
                      <StatusBadge status={lifecycle.returnStatus} kind="rto" />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[12px]">
                      <div>
                        <span className="text-orange-800/80 block">Original Forward AWB</span>
                        <span className="font-mono font-semibold text-orange-950">{origAwb || "—"}</span>
                      </div>
                      <div>
                        <span className="text-orange-800/80 block">Return AWB</span>
                        <span className="font-mono font-semibold text-orange-950">{returnAwb || "Pending courier return AWB"}</span>
                      </div>
                      <div>
                        <span className="text-orange-800/80 block">RTO Reason</span>
                        <span className="font-semibold text-orange-950">{shippingObj.ndrReason || "Courier RTO"}</span>
                      </div>
                    </div>
                    <ReturnTimeline events={rtoTimeline} />
                  </div>
                )}
              </div>
            </CollapsibleSection>
          )}

          {/* 8. Refund Information */}
          {(refunds.length > 0 || (lifecycle.refundStatus && lifecycle.refundStatus !== "Not Applicable")) && (
            <CollapsibleSection title="8. Refund Information" icon={DollarSign} defaultOpenMobile={true}>
              {refunds.length > 0 ? (
                <div className="space-y-2.5">
                  {refunds.map((rf) => (
                    <div
                      key={rf.id}
                      className="p-3.5 rounded-xl bg-[#FAF8F5] border border-[#E5D7C5] flex flex-wrap items-center justify-between gap-2 text-[13px]"
                    >
                      <div>
                        <p className="font-semibold text-[#14111E]">
                          {formatINR(rf.refundAmount)} · {rf.refundMethod}
                        </p>
                        <p className="text-[12px] text-[#7B6D63]">
                          Ref #{rf.refundId || rf.id} · Initiated {formatDateIN(rf.initiatedDate)}
                          {rf.completionDate ? ` · Settled ${formatDateIN(rf.completionDate)}` : ""}
                        </p>
                      </div>
                      <StatusBadge status={rf.status} />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[#4A3E3D]">Current Refund Status</span>
                  <StatusBadge status={lifecycle.refundStatus} />
                </div>
              )}
            </CollapsibleSection>
          )}

          {/* 9. Invoice & Credit Note Documents */}
          <CollapsibleSection title="9. Invoice & Credit Note Documents" icon={FileText} defaultOpenMobile={true}>
            <div className="flex flex-wrap gap-2.5">
              {!order.invoiceVoided ? (
                <button
                  type="button"
                  onClick={() => generateInvoicePDF(order)}
                  className="h-10 px-4 rounded-xl bg-[#2e0e43] hover:bg-[#1A0829] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Download size={14} aria-hidden="true" />
                  <span>Download Tax Invoice</span>
                </button>
              ) : (
                <span className="text-[13px] text-rose-700 font-semibold">Original invoice was voided prior to fulfillment.</span>
              )}

              {creditNotes.map((cn) => (
                <button
                  key={cn.id}
                  type="button"
                  onClick={() => generateCreditNotePDF(cn)}
                  className="h-10 px-4 rounded-xl bg-[#FAF3E8] border border-[#C8A97A] text-[#8B6B38] hover:bg-[#14111E] hover:text-white text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <FileText size={14} aria-hidden="true" />
                  <span>
                    Credit Note {cn.creditNoteNumber}
                    {cn.status === "Reversed" ? " [REVERSED]" : ""} ({formatINR(cn.totalAmount)})
                  </span>
                </button>
              ))}
            </div>
          </CollapsibleSection>
        </div>

        {/* Contextual Footer Actions (Only show valid actions for order state) */}
        <div className="px-5 py-3.5 sm:px-6 bg-white border-t border-[#E5D7C5] flex flex-wrap items-center justify-end gap-2.5">
          {origAwb && onTrackOrder && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onTrackOrder(order);
              }}
              className="h-10 px-4 rounded-xl border border-[#D8CBBE] bg-[#FAF8F5] hover:bg-[#14111E] hover:text-white text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Truck size={14} aria-hidden="true" /> Track Order
            </button>
          )}

          {cancelCheck.allowed && onOpenCancelModal && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenCancelModal(order);
              }}
              className="h-10 px-4 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Ban size={14} aria-hidden="true" /> Cancel Order
            </button>
          )}

          {returnCheck.eligible && onOpenReturnModal && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenReturnModal(order);
              }}
              className="h-10 px-4 rounded-xl border border-[#C8A97A] bg-[#FAF3E8] hover:bg-[#14111E] hover:text-white text-[#8B6B38] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <RotateCcw size={14} aria-hidden="true" /> Request Return
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="h-10 px-5 rounded-xl bg-[#2e0e43] hover:bg-[#1A0829] text-white text-[13px] font-semibold cursor-pointer transition-colors"
          >
            Close
          </button>
        </div>
      </motion.div>
    </div>
  );
};

export default OrderDetailsModal;
