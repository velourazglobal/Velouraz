import React, { useState, useEffect, useMemo } from "react";
import { motion } from "framer-motion";
import {
  X,
  Ban,
  Truck,
  CheckCircle2,
  Clock,
  AlertTriangle,
  FileText,
  Download,
  RefreshCw,
  ShieldCheck,
  RotateCcw,
  ExternalLink,
  MessageSquare,
  DollarSign,
} from "lucide-react";
import { Link } from "react-router-dom";
import {
  CANCELLATION_REASONS,
  resolveOrderLifecycle,
  isOrderHandedToCourier,
} from "../utils/orderLifecycle";
import { generateCreditNotePDF } from "../utils/creditNotePdf";
import { generateInvoicePDF } from "../utils/invoice";
import {
  requestOrderCancellation,
  listenToOrderCreditNotes,
  listenToOrderRefunds,
  listenToOrderTrackingEvents,
  listenToOrderReturns,
} from "../services/lifecycleService";

const fmtDateTime = (isoOrSec) => {
  if (!isoOrSec) return "";
  try {
    const ms =
      typeof isoOrSec?.toDate === "function"
        ? isoOrSec.toDate().getTime()
        : isoOrSec?.seconds
        ? isoOrSec.seconds * 1000
        : new Date(isoOrSec).getTime();
    if (!ms || Number.isNaN(ms)) return "";
    return new Date(ms).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
};

export const CustomerCancellationModal = ({ order, user, onClose, onSuccess }) => {
  const [reason, setReason] = useState(CANCELLATION_REASONS[0]);
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  if (!order) return null;

  const isDispatched = isOrderHandedToCourier(order);
  const orderNum = order.orderNumber || order.orderId || order.id;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg("");
    setSubmitting(true);
    try {
      const res = await requestOrderCancellation({
        orderId: order.id,
        reason,
        description,
        userId: user?.uid || order.userId || "",
        userEmail: user?.email || order.email || order.shippingAddress?.email || "",
      });
      if (onSuccess) onSuccess(res);
      onClose();
    } catch (err) {
      setErrorMsg(err?.message || "Unable to submit cancellation request. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[220] flex items-center justify-center p-4">
      <div onClick={onClose} className="fixed inset-0 bg-[#0B0711]/75 backdrop-blur-sm" />
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 12 }}
        className="relative z-10 w-full max-w-lg bg-white rounded-3xl border border-[#E5D7C5] shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-5 bg-[#FAF8F5] border-b border-[#E5D7C5] flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-widest text-[#811331]">
              Order Cancellation Request
            </span>
            <h3 className="font-serif text-xl text-[#14111E] mt-0.5">Order #{orderNum}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full text-slate-400 hover:text-slate-700 hover:bg-white transition"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 text-xs sm:text-sm">
          {isDispatched ? (
            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2.5">
              <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-600" />
              <p>
                This parcel has already been handed over to our courier partner. If approved by Velouraz operations, a Return-to-Origin (RTO) recall will be initiated and your refund will be processed once the parcel returns safely.
              </p>
            </div>
          ) : (
            <div className="p-3.5 rounded-2xl bg-[#F6F2EC] border border-[#E5D7C5] text-[#4A3E3D] text-xs flex items-start gap-2.5">
              <ShieldCheck size={16} className="shrink-0 mt-0.5 text-[#8B6B38]" />
              <p>
                Your cancellation request will be reviewed promptly by our concierge team before courier pickup.
              </p>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
              {errorMsg}
            </div>
          )}

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-[#786C60] mb-1.5">
              Reason for Cancellation *
            </label>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#E5D7C5] text-[#14111E] font-medium outline-none focus:border-[#811331]"
            >
              {CANCELLATION_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-[#786C60] mb-1.5">
              Additional Details (Optional)
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Share any context (e.g., updated delivery instructions, duplicate order ID)..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#E5D7C5] text-[#14111E] outline-none focus:border-[#811331] resize-none"
            />
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-[#E5D7C5] text-[#4A3E3D] text-xs font-bold uppercase tracking-wider hover:bg-[#F6F2EC] cursor-pointer"
            >
              Keep Order
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 rounded-xl bg-[#811331] text-white text-xs font-bold uppercase tracking-wider hover:bg-[#600e25] disabled:opacity-60 flex items-center gap-1.5 cursor-pointer"
            >
              {submitting ? <RefreshCw size={13} className="animate-spin" /> : <Ban size={13} />}
              <span>{submitting ? "Submitting..." : "Submit Cancellation Request"}</span>
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
};

export const CustomerOrderLifecycleModal = ({ order, onClose, onOpenCancelModal }) => {
  const [creditNotes, setCreditNotes] = useState([]);
  const [refunds, setRefunds] = useState([]);
  const [trackingEvents, setTrackingEvents] = useState([]);
  const [returnsList, setReturnsList] = useState([]);

  useEffect(() => {
    if (!order?.id) return;
    const u1 = listenToOrderCreditNotes(order.id, setCreditNotes, () => {});
    const u2 = listenToOrderRefunds(order.id, setRefunds, () => {});
    const u3 = listenToOrderTrackingEvents(order.id, setTrackingEvents, () => {});
    const u4 = listenToOrderReturns(order.id, setReturnsList, () => {});
    return () => {
      u1();
      u2();
      u3();
      u4();
    };
  }, [order?.id]);

  const lifecycle = useMemo(() => resolveOrderLifecycle(order || {}), [order]);
  const shippingObj = useMemo(() => order?.shipping || {}, [order?.shipping]);
  const returnDoc = returnsList[0] || null;

  const isLifecycleException = useMemo(() => {
    const oSt = lifecycle.orderStatus;
    return (
      Boolean(order?.cancellationRequest) ||
      lifecycle.returnStatus !== "None" ||
      lifecycle.refundStatus !== "No Refund" ||
      lifecycle.creditNoteStatus !== "Not Generated" ||
      ["Cancellation Requested", "Cancelled", "Delivery Failed", "Return Initiated", "RTO In Transit", "Returned to Seller", "Return QC Pending", "Return Completed"].includes(oSt) ||
      Boolean(shippingObj.rtoInitiatedAt)
    );
  }, [order, lifecycle, shippingObj.rtoInitiatedAt]);

  // Conditional Timeline: ONLY include events that actually occurred with real timestamps/records
  const conditionalEvents = useMemo(() => {
    if (!order || !isLifecycleException) return [];
    const list = [];

    if (order.cancellationRequest?.requestedAt) {
      list.push({
        label: "Cancellation Requested",
        detail: `Reason: ${order.cancellationRequest.reason || "Customer request"}`,
        time: fmtDateTime(order.cancellationRequest.requestedAt),
        tone: "amber",
      });
    }

    if (order.cancellationRequest?.decidedAt && order.cancellationRequest.status !== "Pending") {
      list.push({
        label:
          order.cancellationRequest.status === "Approved"
            ? "Cancellation Approved"
            : "Cancellation Request Reviewed",
        detail:
          order.cancellationRequest.status === "Approved"
            ? "Approved by Velouraz Operations"
            : "Request declined — order remains active",
        time: fmtDateTime(order.cancellationRequest.decidedAt),
        tone: order.cancellationRequest.status === "Approved" ? "emerald" : "slate",
      });
    }

    if (lifecycle.shipmentStatus === "Shipment Cancelled" || shippingObj.cancelledAt) {
      list.push({
        label: "Shipment Cancelled",
        detail: "Courier dispatch stopped prior to transit",
        time: fmtDateTime(shippingObj.cancelledAt || order.cancellationRequest?.decidedAt),
        tone: "slate",
      });
    }

    if (lifecycle.orderStatus === "Delivery Failed" || shippingObj.ndrReason) {
      list.push({
        label: "Delivery Attempt Unsuccessful",
        detail: shippingObj.ndrReason || "Delivery attempt marked unsuccessful by courier",
        time: fmtDateTime(shippingObj.updatedAt),
        tone: "amber",
      });
    }

    if (
      shippingObj.rtoInitiatedAt ||
      returnDoc?.rtoInitiatedAt ||
      ["RTO Initiated", "RTO In Transit", "Returned to Seller", "Return QC Pending", "Return Completed"].includes(lifecycle.returnStatus)
    ) {
      list.push({
        label: "RTO Initiated",
        detail: shippingObj.ndrReason
          ? `Return-to-Origin triggered (${shippingObj.ndrReason})`
          : "Shipment returning to Velouraz Atelier",
        time: fmtDateTime(shippingObj.rtoInitiatedAt || returnDoc?.rtoInitiatedAt),
        tone: "amber",
      });
    }

    if (lifecycle.returnStatus === "RTO In Transit" || shippingObj.returnAwb || returnDoc?.returnAWB) {
      list.push({
        label: "Return Shipment In Transit",
        detail: shippingObj.returnAwb || returnDoc?.returnAWB
          ? `Return AWB: ${shippingObj.returnAwb || returnDoc?.returnAWB}`
          : "Courier returning parcel to origin warehouse",
        time: fmtDateTime(shippingObj.updatedAt),
        tone: "blue",
      });
    }

    if (shippingObj.receivedAt || returnDoc?.receivedAt || ["Returned to Seller", "Return QC Pending", "Return Completed"].includes(lifecycle.returnStatus)) {
      list.push({
        label: "Returned to Seller",
        detail: "Parcel safely received at Velouraz facility",
        time: fmtDateTime(shippingObj.receivedAt || returnDoc?.receivedAt),
        tone: "emerald",
      });
    }

    if (order.qcInspection?.inspectedAt) {
      list.push({
        label: "Return Quality Inspection Completed",
        detail: `Inspection Result: ${order.qcInspection.condition || "Verified"}`,
        time: fmtDateTime(order.qcInspection.inspectedAt),
        tone: "emerald",
      });
    }

    for (const rf of refunds) {
      if (rf.initiatedDate) {
        list.push({
          label: `Refund Initiated (${rf.refundMethod || "Refund"})`,
          detail: `₹${Number(rf.refundAmount || 0).toLocaleString("en-IN")} · Status: ${rf.status}`,
          time: fmtDateTime(rf.initiatedDate),
          tone: rf.status === "Failed" ? "red" : "blue",
        });
      }
      if (rf.status === "Successful" && rf.completionDate) {
        list.push({
          label: "Refund Completed",
          detail: `₹${Number(rf.refundAmount || 0).toLocaleString("en-IN")} credited (${rf.refundMethod})`,
          time: fmtDateTime(rf.completionDate),
          tone: "emerald",
        });
      }
    }

    return list;
  }, [order, isLifecycleException, lifecycle, shippingObj, returnDoc, refunds]);

  const returnScans = useMemo(() => {
    const merged = [];
    if (Array.isArray(shippingObj.returnTrackingHistory)) {
      merged.push(...shippingObj.returnTrackingHistory);
    }
    for (const ev of trackingEvents) {
      if (String(ev.eventType || ev.status || "").toLowerCase().includes("rto") || String(ev.eventType || ev.status || "").toLowerCase().includes("return")) {
        merged.push({
          status: ev.status || ev.activity,
          location: ev.location || "",
          timestamp: ev.timestamp || ev.createdAtIso || "",
        });
      }
    }
    return merged;
  }, [shippingObj.returnTrackingHistory, trackingEvents]);

  if (!order) return null;

  const origAwb = shippingObj.awbCode || order.trackingNumber || "";
  const returnAwb = shippingObj.returnAwb || returnDoc?.returnAWB || "";
  const returnCourier = shippingObj.returnCourierName || returnDoc?.returnCourierName || shippingObj.courierName || "";
  const hasReturnSection =
    lifecycle.returnStatus !== "None" ||
    Boolean(shippingObj.rtoInitiatedAt) ||
    Boolean(returnDoc) ||
    Boolean(returnAwb);

  return (
    <div className="fixed inset-0 z-[210] flex items-center justify-center p-3 sm:p-6">
      <div onClick={onClose} className="fixed inset-0 bg-[#0B0711]/80 backdrop-blur-md" />
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 12 }}
        className="relative z-10 w-full max-w-3xl max-h-[90vh] bg-white rounded-3xl border border-[#E5D7C5] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-5 bg-[#FAF8F5] border-b border-[#E5D7C5] flex items-center justify-between gap-4">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-widest text-[#C8A46A]">
              Order Lifecycle, Return & Financial Ledger
            </span>
            <h3 className="font-serif text-xl text-[#14111E] mt-0.5 font-mono">
              #{order.orderNumber || order.id}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full text-slate-400 hover:text-slate-700 hover:bg-white transition"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs sm:text-sm">
          {/* Independent Status Grid (No private admin notes or gateway secrets) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#E5D7C5]">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#786C60] block">Order Status</span>
              <span className="font-bold text-[#14111E] mt-1 block">{lifecycle.orderStatus}</span>
            </div>
            <div className="p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#E5D7C5]">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#786C60] block">Payment Status</span>
              <span className="font-bold text-[#14111E] mt-1 block">{lifecycle.paymentStatus}</span>
            </div>
            <div className="p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#E5D7C5]">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#786C60] block">Return Status</span>
              <span className="font-bold text-[#14111E] mt-1 block">{lifecycle.returnStatus}</span>
            </div>
            <div className="p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#E5D7C5]">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#786C60] block">Refund Status</span>
              <span className="font-bold text-[#811331] mt-1 block">{lifecycle.refundStatus}</span>
            </div>
          </div>

          {/* Cancellation Request Decision Card */}
          {order.cancellationRequest && (
            <div className="p-5 rounded-2xl bg-[#F6F2EC] border border-[#E5D7C5] space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-xs uppercase tracking-wider text-[#14111E] flex items-center gap-1.5">
                  <Ban size={14} className="text-[#811331]" /> Cancellation Request
                </h4>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-white border border-[#C8A46A]/50 text-[#14111E]">
                  {order.cancellationRequest.status}
                </span>
              </div>
              <p className="text-xs text-[#4A3E3D]">
                <strong>Reason:</strong> {order.cancellationRequest.reason}
              </p>
              {order.cancellationRequest.description && (
                <p className="text-xs text-[#786C60] italic">
                  "{order.cancellationRequest.description}"
                </p>
              )}
              {order.cancellationRequest.requestedAt && (
                <p className="text-[11px] text-[#786C60]">
                  Submitted: {fmtDateTime(order.cancellationRequest.requestedAt)}
                  {order.cancellationRequest.decidedAt
                    ? ` · Decision recorded: ${fmtDateTime(order.cancellationRequest.decidedAt)}`
                    : ""}
                </p>
              )}
            </div>
          )}

          {/* Conditional Lifecycle Timeline (Only occurred events) */}
          {conditionalEvents.length > 0 && (
            <div className="space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#786C60] flex items-center gap-1.5">
                <Clock size={14} className="text-[#C8A46A]" /> Order & Return Milestone History
              </h4>
              <div className="relative pl-6 space-y-4 before:absolute before:left-2.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-[#E5D7C5]">
                {conditionalEvents.map((ev, idx) => (
                  <div key={idx} className="relative">
                    <span className="absolute -left-[19px] top-1.5 w-3 h-3 rounded-full bg-[#14111E] border-2 border-[#C8A46A]" />
                    <div className="bg-[#FAF8F5] border border-[#E5D7C5] rounded-xl p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-bold text-xs text-[#14111E]">{ev.label}</p>
                        {ev.time && <span className="text-[11px] text-[#786C60]">{ev.time}</span>}
                      </div>
                      <p className="text-xs text-[#4A3E3D] mt-0.5">{ev.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Dedicated Return Tracking Section */}
          {hasReturnSection && (
            <div className="p-5 rounded-2xl bg-[#14111E] text-white border border-[#C8A46A]/40 space-y-4">
              <div className="flex items-center justify-between border-b border-white/10 pb-3">
                <div className="flex items-center gap-2">
                  <RotateCcw size={16} className="text-[#C8A46A]" />
                  <h4 className="font-serif text-base">Return & RTO Logistics Tracking</h4>
                </div>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-white/10 text-[#C8A46A]">
                  {lifecycle.returnStatus}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <span className="text-white/60 text-[10px] uppercase font-bold block">Original Forward AWB</span>
                  <span className="font-mono font-bold text-white mt-0.5 block">
                    {origAwb || "Not assigned"}
                  </span>
                </div>
                <div>
                  <span className="text-white/60 text-[10px] uppercase font-bold block">Return AWB Number</span>
                  <span className="font-mono font-bold text-[#C8A46A] mt-0.5 block">
                    {returnAwb || "Pending courier return AWB"}
                  </span>
                </div>
                <div>
                  <span className="text-white/60 text-[10px] uppercase font-bold block">Courier Partner</span>
                  <span className="font-semibold text-white mt-0.5 block">
                    {returnCourier || "Courier Partner"}
                  </span>
                </div>
              </div>

              {(shippingObj.updatedAt || returnDoc?.updatedAt) && (
                <p className="text-[11px] text-white/70">
                  Last Updated: {fmtDateTime(shippingObj.updatedAt || returnDoc?.updatedAt)}
                </p>
              )}

              {returnScans.length > 0 ? (
                <div className="space-y-2 pt-2 border-t border-white/10">
                  <p className="text-[10px] uppercase font-bold tracking-wider text-[#C8A46A]">
                    Return Tracking History
                  </p>
                  <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                    {returnScans.map((sc, i) => (
                      <div key={i} className="text-xs bg-white/5 rounded-xl p-2.5 flex justify-between gap-3">
                        <span className="font-medium text-white">
                          {sc.status || sc.activity}
                          {sc.location ? ` (${sc.location})` : ""}
                        </span>
                        <span className="text-[11px] text-white/60 shrink-0">
                          {sc.timestamp ? fmtDateTime(sc.timestamp) : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-white/70 italic">
                  Return movement updates will appear here automatically as Shiprocket scans the parcel.
                </p>
              )}

              {(returnAwb || origAwb) && (
                <div>
                  <a
                    href={`https://shiprocket.co/tracking/${returnAwb || origAwb}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-[#C8A46A] hover:underline"
                  >
                    <ExternalLink size={12} /> View on Shiprocket Tracking Portal
                  </a>
                </div>
              )}
            </div>
          )}

          {/* Refunds Summary */}
          {refunds.length > 0 && (
            <div className="space-y-2.5">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#786C60] flex items-center gap-1.5">
                <DollarSign size={14} className="text-emerald-700" /> Refund Transactions
              </h4>
              <div className="space-y-2">
                {refunds.map((rf) => (
                  <div
                    key={rf.id}
                    className="p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#E5D7C5] flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <p className="font-bold text-[#14111E]">
                        ₹{Number(rf.refundAmount || 0).toLocaleString("en-IN")} · {rf.refundMethod}
                      </p>
                      <p className="text-[11px] text-[#786C60]">
                        Ref #{rf.refundId || rf.id} · Initiated {fmtDateTime(rf.initiatedDate)}
                      </p>
                      {rf.completionDate && (
                        <p className="text-[11px] text-emerald-700 font-semibold">
                          Completed {fmtDateTime(rf.completionDate)}
                        </p>
                      )}
                    </div>
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-white border border-[#E5D7C5] text-[#14111E]">
                      {rf.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Credit Notes & Tax Invoice Downloads */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#786C60] flex items-center gap-1.5">
              <FileText size={14} className="text-[#811331]" /> Invoices & GST Credit Notes
            </h4>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => generateInvoicePDF(order)}
                className="px-4 py-2.5 rounded-xl bg-[#14111E] text-[#FBF9F5] text-xs font-bold uppercase tracking-wider hover:bg-[#251D33] flex items-center gap-1.5 cursor-pointer"
              >
                <Download size={13} className="text-[#C8A46A]" /> Original Tax Invoice
              </button>

              {creditNotes.map((cn) => (
                <button
                  key={cn.id}
                  type="button"
                  onClick={() => generateCreditNotePDF(cn)}
                  className="px-4 py-2.5 rounded-xl bg-[#FAF3E8] border border-[#C8A46A] text-[#8B6B38] text-xs font-bold uppercase tracking-wider hover:bg-[#14111E] hover:text-white flex items-center gap-1.5 cursor-pointer transition"
                >
                  <FileText size={13} />
                  <span>
                    Credit Note {cn.creditNoteNumber}
                    {cn.status === "Reversed" ? " [REVERSED]" : ""} (₹{Number(cn.totalAmount || 0).toLocaleString("en-IN")})
                  </span>
                </button>
              ))}
            </div>
            {creditNotes.length === 0 && (
              <p className="text-xs text-[#786C60]">
                No Credit Note issued yet for this order. If a paid order is cancelled or returned, its GST Credit Note PDF will appear here automatically once issued.
              </p>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-[#FAF8F5] border-t border-[#E5D7C5] flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/contact"
            className="text-xs font-bold text-[#811331] hover:underline flex items-center gap-1.5"
          >
            <MessageSquare size={14} /> Need Help? Contact Velouraz Concierge
          </Link>

          <div className="flex items-center gap-2">
            {onOpenCancelModal && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenCancelModal(order);
                }}
                className="px-4 py-2 rounded-xl border border-rose-300 bg-rose-50 text-rose-800 text-xs font-bold uppercase tracking-wider hover:bg-rose-100 cursor-pointer"
              >
                Request Cancellation
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2 rounded-xl bg-[#14111E] text-white text-xs font-bold uppercase tracking-wider hover:bg-[#251D33] cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
