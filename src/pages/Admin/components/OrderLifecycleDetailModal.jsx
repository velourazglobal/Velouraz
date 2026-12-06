import React, { useState, useEffect } from "react";
import {
  X, Printer, User, MapPin, CreditCard, Box, Truck, RefreshCw, ExternalLink,
  FileText, RotateCcw, CheckCircle2, XCircle, AlertTriangle, Package, ShieldCheck,
  DollarSign, Clock, Download, Copy, Check, ClipboardCheck, Layers, Ban
} from "lucide-react";
import { motion } from "framer-motion";
import { statusBadgeClasses } from "./AdminUtils";
import {
  ORDER_STATUSES,
  CREDIT_NOTE_REASONS,
  RETURN_QC_CONDITIONS,
  resolveOrderLifecycle,
  isOrderHandedToCourier,
  computeGstBreakdown,
} from "../../../utils/orderLifecycle";
import { generateInvoicePDF } from "../../../utils/invoice";
import { generateCreditNotePDF } from "../../../utils/creditNotePdf";
import {
  reviewOrderCancellation,
  cancelShiprocketShipment,
  initiateOrderRto,
  markReturnReceived,
  submitReturnQC,
  restoreOrderInventory,
  generateCreditNote,
  reverseOrAmendCreditNote,
  voidOrderInvoice,
  initiateRefund,
  retryFailedRefund,
  listenToOrderCreditNotes,
  listenToOrderRefunds,
  listenToOrderInventoryTransactions,
  listenToOrderActivityLogs,
  listenToOrderTrackingEvents,
  listenToOrderReturns,
} from "../../../services/lifecycleService";
import {
  generateShippingLabel,
  generateShippingManifest,
  syncShipmentTracking,
} from "../../../services/shiprocketService";
import { getThumbnailUrl, handleImageError } from "../../../config/cloudinary";

const TABS = [
  { id: "overview", label: "Order & Payment" },
  { id: "logistics", label: "Shipment & RTO" },
  { id: "qc_inventory", label: "Return QC & Stock" },
  { id: "finance", label: "Credit Notes & Refunds" },
  { id: "timeline", label: "Activity Timeline" },
];

const OrderLifecycleDetailModal = ({
  order,
  onClose,
  onManualStatusChange,
  onOpenPackedModal,
}) => {
  const [activeTab, setActiveTab] = useState("overview");
  const [busyAction, setBusyAction] = useState("");
  const [feedback, setFeedback] = useState({ type: "", text: "" });
  const [confirmState, setConfirmState] = useState(null); // { title, message, onConfirm }

  // Live subcollections / linked financial records
  const [creditNotes, setCreditNotes] = useState([]);
  const [refunds, setRefunds] = useState([]);
  const [invTx, setInvTx] = useState([]);
  const [activityLogs, setActivityLogs] = useState([]);
  const [trackingEvents, setTrackingEvents] = useState([]);
  const [returnsList, setReturnsList] = useState([]);

  // Contextual forms
  const [cancelNotes, setCancelNotes] = useState("");
  const [rtoForm, setRtoForm] = useState({ ndrReason: "Customer Unavailable / Wrong Address", returnAwb: "", returnCourierName: "" });
  const [receivedNotes, setReceivedNotes] = useState("");
  const [qcForm, setQcForm] = useState({ condition: "Good Condition", qcNotes: "" });

  // Credit Note Generation Form
  const [showCnForm, setShowCnForm] = useState(false);
  const [cnForm, setCnForm] = useState({
    reason: "Order Cancelled",
    isPartial: false,
    shippingAdjustment: 0,
    discountAdjustment: 0,
    gstRate: 3,
    applyGst: true,
    customerGstin: "",
    internalNotes: "",
    selectedItems: {},
  });

  // Refund Form
  const [showRefundForm, setShowRefundForm] = useState(false);
  const [refundForm, setRefundForm] = useState({
    amount: "",
    refundMethod: "Original Payment Method",
    refundReason: "Order Cancelled / Returned",
    creditNoteId: "",
    authorizationNote: "",
  });

  useEffect(() => {
    if (!order?.id) return undefined;
    const u1 = listenToOrderCreditNotes(order.id, setCreditNotes, () => {});
    const u2 = listenToOrderRefunds(order.id, setRefunds, () => {});
    const u3 = listenToOrderInventoryTransactions(order.id, setInvTx, () => {});
    const u4 = listenToOrderActivityLogs(order.id, setActivityLogs, () => {});
    const u5 = listenToOrderTrackingEvents(order.id, setTrackingEvents, () => {});
    const u6 = listenToOrderReturns(order.id, setReturnsList, () => {});

    // Initialize partial item quantities & default refund amount
    const map = {};
    (order.items || []).forEach((it) => {
      map[it.id || it.name] = { selected: true, qty: Number(it.quantity || 1), max: Number(it.quantity || 1) };
    });
    setCnForm((prev) => ({ ...prev, selectedItems: map }));
    setRefundForm((prev) => ({
      ...prev,
      amount: String(Number(order.totalAmount || order.total || 0)),
    }));

    return () => {
      u1(); u2(); u3(); u4(); u5(); u6();
    };
  }, [order?.id]);

  if (!order) return null;

  const lifecycle = resolveOrderLifecycle(order);
  const shippingObj = order.shipping || {};
  const handedToCourier = isOrderHandedToCourier(order);
  const orderTotal = Number(order.totalAmount || order.total || 0);
  const isPaid = ["Paid", "COD Collected"].includes(lifecycle.paymentStatus);
  const isCodUnpaid = lifecycle.paymentStatus === "COD Pending";

  const showMsg = (type, text) => {
    setFeedback({ type, text });
    setTimeout(() => setFeedback({ type: "", text: "" }), 5500);
  };

  const runAction = async (key, fn) => {
    setBusyAction(key);
    setFeedback({ type: "", text: "" });
    try {
      const res = await fn();
      showMsg("success", res?.message || "Action completed successfully.");
    } catch (err) {
      showMsg("error", err?.message || "Operation failed.");
    } finally {
      setBusyAction("");
    }
  };

  const askConfirm = (title, message, onConfirm) => {
    setConfirmState({ title, message, onConfirm });
  };

  // Preview CN GST calculation in UI
  const cnPreviewTotal = (() => {
    const items = order.items || [];
    let sum = 0;
    items.forEach((it) => {
      const key = it.id || it.name;
      const sel = cnForm.selectedItems[key];
      const q = cnForm.isPartial ? (sel?.selected ? Number(sel.qty || 0) : 0) : Number(it.quantity || 1);
      sum += Number(it.price || 0) * q;
    });
    const gross = Math.max(0, sum + Number(cnForm.shippingAdjustment || 0) - Number(cnForm.discountAdjustment || 0));
    return computeGstBreakdown({
      grossAmount: gross,
      gstRate: cnForm.gstRate,
      customerState: order.shippingAddress?.state || "",
      taxInclusive: true,
      applyTax: cnForm.applyGst,
    });
  })();

  const handleGenerateCreditNoteSubmit = (e) => {
    e.preventDefault();
    const partialItems = cnForm.isPartial
      ? (order.items || [])
          .map((it) => {
            const sel = cnForm.selectedItems[it.id || it.name];
            if (!sel?.selected || Number(sel.qty) <= 0) return null;
            return { productId: it.id, name: it.name, quantity: Number(sel.qty) };
          })
          .filter(Boolean)
      : null;

    askConfirm(
      "Issue Official Credit Note",
      `Confirm generating ${cnForm.isPartial ? "partial" : "full"} credit note of ₹${cnPreviewTotal.totalAmount.toLocaleString("en-IN")}? Issued financial documents cannot be silently modified later.`,
      async () => {
        setConfirmState(null);
        await runAction("gen_cn", async () => {
          const r = await generateCreditNote({
            orderId: order.id,
            reason: cnForm.reason,
            lineItems: partialItems,
            shippingAdjustment: Number(cnForm.shippingAdjustment || 0),
            discountAdjustment: Number(cnForm.discountAdjustment || 0),
            gstRate: Number(cnForm.gstRate || 0),
            applyGst: cnForm.applyGst,
            customerGstin: cnForm.customerGstin,
            internalNotes: cnForm.internalNotes,
          });
          setShowCnForm(false);
          return r;
        });
      }
    );
  };

  const handleInitiateRefundSubmit = (e) => {
    e.preventDefault();
    askConfirm(
      "Confirm Refund Execution",
      `Initiate refund of ₹${Number(refundForm.amount || 0).toLocaleString("en-IN")} via ${refundForm.refundMethod}?`,
      async () => {
        setConfirmState(null);
        await runAction("init_refund", async () => {
          const r = await initiateRefund({
            orderId: order.id,
            amount: Number(refundForm.amount),
            refundMethod: refundForm.refundMethod,
            refundReason: refundForm.refundReason,
            creditNoteId: refundForm.creditNoteId || null,
            authorizationNote: refundForm.authorizationNote,
          });
          setShowRefundForm(false);
          return r;
        });
      }
    );
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-2 sm:p-5 bg-slate-900/65 backdrop-blur-sm overflow-y-auto">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        className="bg-white rounded-3xl w-full max-w-5xl max-h-[94vh] flex flex-col shadow-2xl overflow-hidden border border-slate-200 my-auto text-slate-800"
      >
        {/* Top Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/90 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-bold text-slate-900">Order Lifecycle Center</h3>
              <span className="font-mono text-xs font-bold text-[#811331] bg-rose-50 px-2.5 py-1 rounded-lg border border-rose-200">
                #{order.orderNumber || order.id}
              </span>
              {order.invoiceVoided && (
                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-300">
                  Invoice Voided
                </span>
              )}
            </div>

            {/* 7 Independent Status Matrix */}
            <div className="flex flex-wrap gap-1.5 mt-2">
              {[
                ["Order", lifecycle.orderStatus],
                ["Shipment", lifecycle.shipmentStatus],
                ["Return", lifecycle.returnStatus],
                ["Payment", lifecycle.paymentStatus],
                ["Refund", lifecycle.refundStatus],
                ["Credit Note", lifecycle.creditNoteStatus],
                ["Inventory", lifecycle.inventoryRestorationStatus],
              ].map(([lbl, val]) => (
                <span
                  key={lbl}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${statusBadgeClasses(val)}`}
                >
                  <span className="opacity-65 uppercase">{lbl}:</span> {val}
                </span>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => generateInvoicePDF(order)}
              className="px-3 py-2 bg-slate-800 text-white text-xs font-bold rounded-xl hover:bg-slate-700 flex items-center gap-1.5 cursor-pointer"
            >
              <Printer size={14} /> Invoice
            </button>
            <button
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-full cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-6 pt-2 border-b border-slate-200 bg-white flex gap-2 overflow-x-auto no-scrollbar">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`px-4 py-2.5 text-xs font-bold uppercase tracking-wider border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === t.id
                  ? "border-[#811331] text-[#811331]"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Feedback Banner */}
        {feedback.text && (
          <div
            className={`mx-6 mt-3 px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 border ${
              feedback.type === "error"
                ? "bg-rose-50 text-rose-800 border-rose-200"
                : "bg-emerald-50 text-emerald-800 border-emerald-200"
            }`}
          >
            {feedback.type === "error" ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Tab Body */}
        <div className="overflow-y-auto p-6 space-y-6 flex-1 text-xs sm:text-sm">

          {/* ══ TAB 1: ORDER, CUSTOMER, PAYMENT & CANCELLATION ════════════════ */}
          {activeTab === "overview" && (
            <div className="space-y-6">
              {/* Cancellation Request Banner if present or Admin direct cancel */}
              {(order.cancellationRequest || lifecycle.orderStatus === "Cancellation Requested") && (
                <div className="p-5 rounded-2xl border border-amber-300 bg-amber-50/70 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-bold text-amber-950 flex items-center gap-2 text-sm">
                      <Ban size={16} className="text-amber-700" />
                      Cancellation Request ({order.cancellationRequest?.status || "Pending"})
                    </h4>
                    <span className="text-xs text-amber-800 font-mono">
                      Requested: {order.cancellationRequest?.requestedAt ? new Date(order.cancellationRequest.requestedAt).toLocaleString("en-IN") : "N/A"}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-white/80 p-3.5 rounded-xl border border-amber-200">
                    <div>
                      <span className="font-bold text-slate-500 uppercase text-[10px] block">Reason</span>
                      <span className="font-semibold text-slate-900">{order.cancellationRequest?.reason || "Not provided"}</span>
                    </div>
                    <div>
                      <span className="font-bold text-slate-500 uppercase text-[10px] block">Customer Note</span>
                      <span className="text-slate-700">{order.cancellationRequest?.description || "—"}</span>
                    </div>
                    {order.cancellationRequest?.adminDecision && (
                      <>
                        <div>
                          <span className="font-bold text-slate-500 uppercase text-[10px] block">Admin Decision</span>
                          <span className="font-bold text-slate-900">{order.cancellationRequest.adminDecision} by {order.cancellationRequest.decidedBy}</span>
                        </div>
                        <div>
                          <span className="font-bold text-slate-500 uppercase text-[10px] block">Internal Admin Notes</span>
                          <span className="text-slate-700">{order.cancellationRequest.adminNotes || "—"}</span>
                        </div>
                      </>
                    )}
                  </div>

                  {order.cancellationRequest?.status === "Pending" && (
                    <div className="space-y-3 pt-1">
                      <input
                        type="text"
                        value={cancelNotes}
                        onChange={(e) => setCancelNotes(e.target.value)}
                        placeholder="Add internal review notes (visible in audit log / rejection reason)..."
                        className="w-full px-3.5 py-2 rounded-xl border border-amber-300 bg-white text-xs outline-none focus:border-[#811331]"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          disabled={Boolean(busyAction)}
                          onClick={() =>
                            askConfirm(
                              "Approve Order Cancellation",
                              handedToCourier
                                ? "This parcel is already handed over to the courier. Approving will attempt Shiprocket cancel or initiate RTO (will NOT falsely mark returned or restore stock)."
                                : "Approve cancellation and attempt pre-pickup Shiprocket cancellation if applicable?",
                              () => {
                                setConfirmState(null);
                                runAction("approve_cancel", () =>
                                  reviewOrderCancellation({
                                    orderId: order.id,
                                    decision: "approve",
                                    adminNotes: cancelNotes,
                                    attemptShiprocketCancel: true,
                                  })
                                );
                              }
                            )
                          }
                          className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                        >
                          <CheckCircle2 size={14} /> Approve Cancellation
                        </button>
                        <button
                          disabled={Boolean(busyAction)}
                          onClick={() =>
                            askConfirm(
                              "Reject Cancellation Request",
                              "Reject cancellation and restore order back to active fulfillment?",
                              () => {
                                setConfirmState(null);
                                runAction("reject_cancel", () =>
                                  reviewOrderCancellation({
                                    orderId: order.id,
                                    decision: "reject",
                                    adminNotes: cancelNotes,
                                  })
                                );
                              }
                            )
                          }
                          className="px-4 py-2 bg-rose-700 hover:bg-rose-800 text-white rounded-xl text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                        >
                          <XCircle size={14} /> Reject Cancellation
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Grid: Customer, Address, Order Status, Payment */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200/70 space-y-2 text-xs">
                  <h4 className="font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <User size={13} className="text-[#811331]" /> Customer Information
                  </h4>
                  <p className="font-bold text-slate-900 text-sm">{order.customerName || order.shippingAddress?.name || "Customer"}</p>
                  <p className="text-slate-600">{order.email || order.shippingAddress?.email || "No email"}</p>
                  <p className="text-slate-600 font-mono">{order.phone || order.shippingAddress?.phone || "No phone"}</p>
                </div>

                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200/70 space-y-2 text-xs">
                  <h4 className="font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <MapPin size={13} className="text-[#811331]" /> Delivery Destination
                  </h4>
                  <p className="text-slate-700 leading-relaxed">
                    {order.shippingAddress?.fullAddress ||
                      [order.shippingAddress?.flat, order.shippingAddress?.address, order.shippingAddress?.city, order.shippingAddress?.state, order.shippingAddress?.pincode]
                        .filter(Boolean)
                        .join(", ")}
                  </p>
                </div>

                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200/70 space-y-2.5 text-xs">
                  <h4 className="font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <Box size={13} className="text-[#811331]" /> Order Lifecycle Status
                  </h4>
                  <select
                    value={ORDER_STATUSES.find((s) => s.toLowerCase() === String(lifecycle.orderStatus).toLowerCase()) || lifecycle.orderStatus}
                    onChange={(e) => onManualStatusChange(order, e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl font-bold uppercase text-xs text-slate-800 outline-none focus:border-[#811331]"
                  >
                    {ORDER_STATUSES.map((st) => (
                      <option key={st} value={st}>{st}</option>
                    ))}
                  </select>
                </div>

                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200/70 space-y-1.5 text-xs">
                  <h4 className="font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <CreditCard size={13} className="text-[#811331]" /> Payment Information
                  </h4>
                  <div className="flex justify-between"><span>Method:</span><strong>{order.paymentMethod || "RAZORPAY"}</strong></div>
                  <div className="flex justify-between"><span>Payment Status:</span><strong>{lifecycle.paymentStatus}</strong></div>
                  <div className="flex justify-between"><span>Transaction ID:</span><span className="font-mono">{order.razorpayPaymentId || "N/A"}</span></div>
                  <div className="flex justify-between"><span>Total Amount:</span><strong className="text-[#811331]">₹{orderTotal.toLocaleString("en-IN")}</strong></div>
                </div>
              </div>

              {/* Ordered Items */}
              <div className="border border-slate-200 rounded-2xl overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-bold text-[11px]">
                    <tr>
                      <th className="px-4 py-3">Product</th>
                      <th className="px-4 py-3 text-center">Qty</th>
                      <th className="px-4 py-3 text-right">Unit Price</th>
                      <th className="px-4 py-3 text-right">Line Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(order.items || []).map((item, i) => (
                      <tr key={i}>
                        <td className="px-4 py-3 flex items-center gap-3">
                          <img
                            src={getThumbnailUrl(item.image || item.primaryImage || "/img/jewellery/j.png", 80)}
                            alt=""
                            onError={(e) => handleImageError(e, item.image)}
                            className="w-9 h-9 rounded-lg object-cover border border-slate-200"
                          />
                          <div>
                            <p className="font-bold text-slate-800">{item.name}</p>
                            <p className="text-[11px] text-slate-500">
                              {[item.size && `Size: ${item.size}`, item.metal && `Metal: ${item.metal}`].filter(Boolean).join(" • ") || `SKU: ${item.sku || item.id}`}
                            </p>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-center font-bold">{item.quantity || 1}</td>
                        <td className="px-4 py-3 text-right font-mono">₹{Number(item.price || 0).toLocaleString("en-IN")}</td>
                        <td className="px-4 py-3 text-right font-mono font-bold">₹{(Number(item.price || 0) * Number(item.quantity || 1)).toLocaleString("en-IN")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ══ TAB 2: SHIPMENT, NDR & RTO TRACKING ═══════════════════════════ */}
          {activeTab === "logistics" && (
            <div className="space-y-6 text-xs">
              {/* Original Shipment Tracking */}
              <div className="p-5 rounded-2xl border border-purple-200 bg-purple-50/40 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                      <Truck size={16} className="text-purple-700" /> Original Shipment (Shiprocket)
                    </h4>
                    <p className="text-slate-500">Status: <strong>{lifecycle.shipmentStatus}</strong></p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {shippingObj.awbCode ? (
                      <>
                        <button
                          disabled={Boolean(busyAction)}
                          onClick={() =>
                            runAction("sync_sr", () =>
                              syncShipmentTracking(order.id, shippingObj.awbCode)
                            )
                          }
                          className="px-3 py-1.5 bg-white border border-slate-300 rounded-xl font-bold uppercase flex items-center gap-1.5 cursor-pointer hover:bg-slate-50"
                        >
                          <RefreshCw size={12} className={busyAction === "sync_sr" ? "animate-spin" : ""} /> Refresh Tracking
                        </button>
                        {!handedToCourier && (
                          <button
                            disabled={Boolean(busyAction)}
                            onClick={() =>
                              askConfirm(
                                "Cancel Shiprocket Shipment",
                                "Request immediate shipment cancellation in Shiprocket before courier pickup?",
                                () => {
                                  setConfirmState(null);
                                  runAction("cancel_sr", () =>
                                    cancelShiprocketShipment({
                                      orderId: order.id,
                                      awbCode: shippingObj.awbCode,
                                      shiprocketOrderId: shippingObj.shiprocketOrderId,
                                    })
                                  );
                                }
                              )
                            }
                            className="px-3 py-1.5 bg-rose-600 text-white rounded-xl font-bold uppercase cursor-pointer hover:bg-rose-700"
                          >
                            Request Shipment Cancel
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        onClick={() => onOpenPackedModal(order)}
                        className="px-4 py-2 bg-purple-700 text-white rounded-xl font-bold uppercase cursor-pointer"
                      >
                        Create Shipment in Shiprocket
                      </button>
                    )}
                  </div>
                </div>

                {shippingObj.awbCode && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="bg-white p-3 rounded-xl border border-slate-200">
                      <span className="text-[10px] uppercase text-slate-400 font-bold block">Original SR Order ID</span>
                      <span className="font-mono font-bold">{shippingObj.shiprocketOrderId || "N/A"}</span>
                    </div>
                    <div className="bg-white p-3 rounded-xl border border-slate-200">
                      <span className="text-[10px] uppercase text-slate-400 font-bold block">Original Shipment ID</span>
                      <span className="font-mono font-bold">{shippingObj.shipmentId || "N/A"}</span>
                    </div>
                    <div className="bg-white p-3 rounded-xl border border-slate-200">
                      <span className="text-[10px] uppercase text-slate-400 font-bold block">Original AWB</span>
                      <span className="font-mono font-bold text-emerald-700">{shippingObj.awbCode}</span>
                    </div>
                    <div className="bg-white p-3 rounded-xl border border-slate-200">
                      <span className="text-[10px] uppercase text-slate-400 font-bold block">Original Courier</span>
                      <span className="font-bold">{shippingObj.courierName || "Shiprocket"}</span>
                    </div>
                  </div>
                )}

                {shippingObj.awbCode && (
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={shippingObj.trackingUrl || `https://shiprocket.co/tracking/${shippingObj.awbCode}`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3 py-1.5 bg-purple-700 text-white rounded-lg font-bold flex items-center gap-1"
                    >
                      <ExternalLink size={12} /> Original Tracking URL
                    </a>
                    {shippingObj.shipmentId && (
                      <>
                        <button
                          onClick={async () => {
                            const url = shippingObj.labelUrl || (await generateShippingLabel(shippingObj.shipmentId, order.id));
                            if (url) window.open(url, "_blank");
                          }}
                          className="px-3 py-1.5 bg-slate-800 text-white rounded-lg font-bold cursor-pointer"
                        >
                          Shipping Label
                        </button>
                        <button
                          onClick={async () => {
                            const url = await generateShippingManifest(shippingObj.shipmentId, order.id);
                            if (url) window.open(url, "_blank");
                          }}
                          className="px-3 py-1.5 bg-slate-200 text-slate-800 rounded-lg font-bold cursor-pointer"
                        >
                          Manifest
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* NDR & RTO / Return Tracking Card */}
              <div className="p-5 rounded-2xl border border-orange-200 bg-orange-50/40 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                    <RotateCcw size={16} className="text-orange-700" /> NDR & RTO / Return Tracking
                  </h4>
                  <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${statusBadgeClasses(lifecycle.returnStatus)}`}>
                    Return Status: {lifecycle.returnStatus}
                  </span>
                </div>

                {/* Live RTO Metadata (Never fabricated) */}
                {(shippingObj.rtoInitiatedAt || shippingObj.ndrReason || shippingObj.returnAwb || returnsList.length > 0) ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="bg-white p-3 rounded-xl border border-orange-200/60">
                      <span className="text-[10px] uppercase text-slate-400 font-bold block">NDR / RTO Reason</span>
                      <span className="font-semibold text-slate-800">{shippingObj.ndrReason || returnsList[0]?.returnReason || "N/A"}</span>
                    </div>
                    <div className="bg-white p-3 rounded-xl border border-orange-200/60">
                      <span className="text-[10px] uppercase text-slate-400 font-bold block">RTO Initiated Date</span>
                      <span className="font-semibold">{shippingObj.rtoInitiatedAt ? new Date(shippingObj.rtoInitiatedAt).toLocaleString("en-IN") : "N/A"}</span>
                    </div>
                    <div className="bg-white p-3 rounded-xl border border-orange-200/60">
                      <span className="text-[10px] uppercase text-slate-400 font-bold block">Return AWB</span>
                      <span className="font-mono font-bold text-orange-800">
                        {shippingObj.returnAwb || (shippingObj.awbCode ? `${shippingObj.awbCode} (Original AWB)` : "Not separately assigned")}
                      </span>
                    </div>
                    <div className="bg-white p-3 rounded-xl border border-orange-200/60">
                      <span className="text-[10px] uppercase text-slate-400 font-bold block">Return Courier</span>
                      <span className="font-semibold">{shippingObj.returnCourierName || shippingObj.courierName || "N/A"}</span>
                    </div>
                    <div className="bg-white p-3 rounded-xl border border-orange-200/60">
                      <span className="text-[10px] uppercase text-slate-400 font-bold block">Return Shipment ID</span>
                      <span className="font-mono">{shippingObj.returnShipmentId || "Same as forward"}</span>
                    </div>
                    <div className="bg-white p-3 rounded-xl border border-orange-200/60">
                      <span className="text-[10px] uppercase text-slate-400 font-bold block">Estimated Return Date</span>
                      <span>{shippingObj.estimatedReturnDate || "Not provided by carrier"}</span>
                    </div>
                    <div className="bg-white p-3 rounded-xl border border-orange-200/60">
                      <span className="text-[10px] uppercase text-slate-400 font-bold block">Actual Return Delivery</span>
                      <span className="font-bold text-emerald-700">
                        {shippingObj.actualReturnDeliveryDate ? new Date(shippingObj.actualReturnDeliveryDate).toLocaleString("en-IN") : "In Transit"}
                      </span>
                    </div>
                    <div className="bg-white p-3 rounded-xl border border-orange-200/60">
                      <span className="text-[10px] uppercase text-slate-400 font-bold block">Last Tracking Update</span>
                      <span>{shippingObj.lastTrackingUpdate ? new Date(shippingObj.lastTrackingUpdate).toLocaleString("en-IN") : "N/A"}</span>
                    </div>
                  </div>
                ) : (
                  <p className="text-slate-500 italic">No NDR or RTO recorded on this order yet.</p>
                )}

                {/* Contextual Initiate RTO Form (only if not yet returned/delivered/cancelled) */}
                {!order.physicalReturnReceived && lifecycle.returnStatus === "None" && (
                  <div className="bg-white p-4 rounded-xl border border-orange-200 space-y-3">
                    <p className="font-bold text-slate-700 uppercase text-[11px]">Initiate Manual RTO / NDR</p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <input
                        type="text"
                        value={rtoForm.ndrReason}
                        onChange={(e) => setRtoForm({ ...rtoForm, ndrReason: e.target.value })}
                        placeholder="NDR / RTO Reason"
                        className="px-3 py-2 border border-slate-200 rounded-lg outline-none focus:border-[#811331]"
                      />
                      <input
                        type="text"
                        value={rtoForm.returnAwb}
                        onChange={(e) => setRtoForm({ ...rtoForm, returnAwb: e.target.value })}
                        placeholder="Separate Return AWB (optional)"
                        className="px-3 py-2 border border-slate-200 rounded-lg font-mono outline-none focus:border-[#811331]"
                      />
                      <input
                        type="text"
                        value={rtoForm.returnCourierName}
                        onChange={(e) => setRtoForm({ ...rtoForm, returnCourierName: e.target.value })}
                        placeholder="Return Courier (optional)"
                        className="px-3 py-2 border border-slate-200 rounded-lg outline-none focus:border-[#811331]"
                      />
                    </div>
                    <button
                      disabled={Boolean(busyAction)}
                      onClick={() =>
                        askConfirm(
                          "Initiate RTO Workflow",
                          "Mark this shipment as RTO In Transit and notify customer? Inventory will NOT be restored until physical return is received and QC'd.",
                          () => {
                            setConfirmState(null);
                            runAction("init_rto", () => initiateOrderRto({ orderId: order.id, ...rtoForm }));
                          }
                        )
                      }
                      className="px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-xl font-bold uppercase cursor-pointer"
                    >
                      Initiate RTO
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ══ TAB 3: RETURN QC & ATOMIC INVENTORY RESTORATION ═══════════════ */}
          {activeTab === "qc_inventory" && (
            <div className="space-y-6 text-xs">
              {/* Step 1: Mark Physical Parcel Received */}
              <div className="p-5 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                    <Package size={16} className="text-[#811331]" /> 1. Physical Return Receipt (Indore Hub)
                  </h4>
                  <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${statusBadgeClasses(order.physicalReturnReceived ? "Returned to Seller" : lifecycle.inventoryRestorationStatus)}`}>
                    {order.physicalReturnReceived ? "Physically Received" : order.isPreDispatchCancelled ? "Pre-Dispatch Cancelled" : "Awaiting Physical Parcel"}
                  </span>
                </div>

                {!order.physicalReturnReceived && !order.isPreDispatchCancelled ? (
                  <div className="flex flex-col sm:flex-row gap-2 pt-1">
                    <input
                      type="text"
                      value={receivedNotes}
                      onChange={(e) => setReceivedNotes(e.target.value)}
                      placeholder="Warehouse receiving note (seal condition, weight check)..."
                      className="flex-1 px-3 py-2 bg-white border border-slate-200 rounded-xl outline-none"
                    />
                    <button
                      disabled={Boolean(busyAction)}
                      onClick={() =>
                        askConfirm(
                          "Confirm Physical Return Received",
                          "Confirm that the parcel has physically arrived at the Indore fulfillment center?",
                          () => {
                            setConfirmState(null);
                            runAction("recv_return", () => markReturnReceived({ orderId: order.id, receivedNotes }));
                          }
                        )
                      }
                      className="px-4 py-2 bg-[#811331] hover:bg-[#640d24] text-white rounded-xl font-bold uppercase cursor-pointer shrink-0"
                    >
                      Mark Return Received
                    </button>
                  </div>
                ) : (
                  <p className="text-slate-600">
                    {order.physicalReturnReceivedAt
                      ? `Received at: ${new Date(order.physicalReturnReceivedAt).toLocaleString("en-IN")}`
                      : "Verified pre-dispatch cancellation (never left warehouse)."}
                  </p>
                )}
              </div>

              {/* Step 2: Return Quality Check */}
              <div className="p-5 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
                <h4 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                  <ClipboardCheck size={16} className="text-[#811331]" /> 2. Return Quality Check (QC)
                </h4>

                {order.qcInspection ? (
                  <div className="bg-white p-4 rounded-xl border border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <span className="text-[10px] uppercase text-slate-400 font-bold block">QC Condition</span>
                      <span className="font-bold text-slate-900">{order.qcInspection.condition}</span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase text-slate-400 font-bold block">Inspected By</span>
                      <span>{order.qcInspection.inspectedBy}</span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase text-slate-400 font-bold block">QC Notes</span>
                      <span>{order.qcInspection.notes || "—"}</span>
                    </div>
                  </div>
                ) : order.physicalReturnReceived ? (
                  <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-bold text-[11px] text-slate-600 mb-1">Inspection Condition *</label>
                        <select
                          value={qcForm.condition}
                          onChange={(e) => setQcForm({ ...qcForm, condition: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-200 rounded-xl font-semibold outline-none"
                        >
                          {RETURN_QC_CONDITIONS.map((c) => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block font-bold text-[11px] text-slate-600 mb-1">Inspection Remarks</label>
                        <input
                          type="text"
                          value={qcForm.qcNotes}
                          onChange={(e) => setQcForm({ ...qcForm, qcNotes: e.target.value })}
                          placeholder="Notes on clasp, polish, packaging, stones..."
                          className="w-full px-3 py-2 border border-slate-200 rounded-xl outline-none"
                        />
                      </div>
                    </div>
                    <button
                      disabled={Boolean(busyAction)}
                      onClick={() =>
                        runAction("submit_qc", () =>
                          submitReturnQC({ orderId: order.id, condition: qcForm.condition, qcNotes: qcForm.qcNotes })
                        )
                      }
                      className="px-4 py-2 bg-slate-900 text-white rounded-xl font-bold uppercase cursor-pointer"
                    >
                      Save QC Result
                    </button>
                  </div>
                ) : (
                  <p className="text-slate-500 italic">QC unlocks after physical parcel is received (or if pre-dispatch cancelled).</p>
                )}
              </div>

              {/* Step 3: Idempotent Inventory Restoration */}
              <div className="p-5 rounded-2xl border border-emerald-200 bg-emerald-50/40 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                      <Layers size={16} className="text-emerald-700" /> 3. Atomic Inventory Restoration
                    </h4>
                    <p className="text-slate-500">Status: <strong>{lifecycle.inventoryRestorationStatus}</strong></p>
                  </div>

                  {!order.inventoryRestored && (order.qcInspection || order.isPreDispatchCancelled) && (
                    <button
                      disabled={Boolean(busyAction)}
                      onClick={() =>
                        askConfirm(
                          "Execute Inventory Transaction",
                          order.qcInspection && order.qcInspection.condition !== "Good Condition"
                            ? `QC condition is "${order.qcInspection.condition}". Damaged/Defective units will NOT be added to sellable stock and will be logged separately.`
                            : "Atomically restore returned units back into sellable product stock? This action is idempotent and can only run once per order.",
                          () => {
                            setConfirmState(null);
                            runAction("restore_inv", () => restoreOrderInventory({ orderId: order.id }));
                          }
                        )
                      }
                      className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-bold uppercase cursor-pointer"
                    >
                      {order.qcInspection && order.qcInspection.condition !== "Good Condition"
                        ? "Log Damaged Inventory (No Sellable Restock)"
                        : "Approve Stock Restoration"}
                    </button>
                  )}
                </div>

                {invTx.length > 0 && (
                  <div className="border border-emerald-200 rounded-xl overflow-hidden bg-white">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-emerald-50 border-b border-emerald-200 text-emerald-900 uppercase font-bold">
                        <tr>
                          <th className="px-3 py-2">Tx ID</th>
                          <th className="px-3 py-2">Product</th>
                          <th className="px-3 py-2">Condition</th>
                          <th className="px-3 py-2 text-center">Prev Stock</th>
                          <th className="px-3 py-2 text-center">Restored</th>
                          <th className="px-3 py-2 text-center">Damaged</th>
                          <th className="px-3 py-2 text-center">New Stock</th>
                          <th className="px-3 py-2">Admin</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {invTx.map((tx) => (
                          <tr key={tx.id}>
                            <td className="px-3 py-2 font-mono">{tx.transactionId}</td>
                            <td className="px-3 py-2 font-semibold">{tx.productName}</td>
                            <td className="px-3 py-2">{tx.condition}</td>
                            <td className="px-3 py-2 text-center">{tx.previousStock}</td>
                            <td className="px-3 py-2 text-center font-bold text-emerald-700">+{tx.restoredQuantity}</td>
                            <td className="px-3 py-2 text-center font-bold text-rose-700">{tx.damagedQuantity}</td>
                            <td className="px-3 py-2 text-center font-bold">{tx.newStock}</td>
                            <td className="px-3 py-2">{tx.adminId}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ══ TAB 4: CREDIT NOTES & REFUNDS ═════════════════════════════════ */}
          {activeTab === "finance" && (
            <div className="space-y-6 text-xs">
              {/* Credit Notes Section */}
              <div className="p-5 rounded-2xl border border-slate-200 bg-slate-50 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                      <FileText size={16} className="text-[#811331]" /> Credit Notes ({creditNotes.length})
                    </h4>
                    <p className="text-slate-500">GST-compliant credit notes & adjustments linked to original invoice.</p>
                  </div>
                  <div className="flex gap-2">
                    {!isPaid && !order.invoiceVoided && (
                      <button
                        onClick={() =>
                          askConfirm("Void Unpaid Invoice", "Void the invoice for this unpaid order instead of issuing a GST Credit Note?", () => {
                            setConfirmState(null);
                            runAction("void_inv", () => voidOrderInvoice({ orderId: order.id, reason: "Cancelled before payment collection" }));
                          })
                        }
                        className="px-3 py-1.5 bg-amber-600 text-white rounded-xl font-bold uppercase cursor-pointer"
                      >
                        Void Invoice
                      </button>
                    )}
                    {isPaid && !order.invoiceVoided && (
                      <button
                        onClick={() => setShowCnForm(!showCnForm)}
                        className="px-3.5 py-2 bg-[#811331] text-white rounded-xl font-bold uppercase cursor-pointer"
                      >
                        {showCnForm ? "Cancel Form" : "+ Generate Credit Note"}
                      </button>
                    )}
                  </div>
                </div>

                {showCnForm && (
                  <form onSubmit={handleGenerateCreditNoteSubmit} className="bg-white p-4 rounded-xl border border-slate-200 space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block font-bold text-[11px] mb-1">Reason *</label>
                        <select
                          value={cnForm.reason}
                          onChange={(e) => setCnForm({ ...cnForm, reason: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                        >
                          {CREDIT_NOTE_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="block font-bold text-[11px] mb-1">Scope</label>
                        <select
                          value={cnForm.isPartial ? "partial" : "full"}
                          onChange={(e) => setCnForm({ ...cnForm, isPartial: e.target.value === "partial" })}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                        >
                          <option value="full">Full Order Credit Note</option>
                          <option value="partial">Partial Line-Item Credit Note</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-bold text-[11px] mb-1">GST Rate (%)</label>
                        <input
                          type="number"
                          min="0"
                          max="28"
                          step="0.5"
                          value={cnForm.gstRate}
                          onChange={(e) => setCnForm({ ...cnForm, gstRate: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                        />
                      </div>
                    </div>

                    {cnForm.isPartial && (
                      <div className="border border-slate-200 rounded-lg p-3 space-y-2 bg-slate-50">
                        <p className="font-bold text-[11px] uppercase text-slate-600">Select Items & Quantities to Credit:</p>
                        {(order.items || []).map((it) => {
                          const key = it.id || it.name;
                          const sel = cnForm.selectedItems[key] || { selected: true, qty: it.quantity || 1, max: it.quantity || 1 };
                          return (
                            <div key={key} className="flex items-center justify-between gap-2 bg-white p-2 rounded border border-slate-200">
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={sel.selected}
                                  onChange={(e) =>
                                    setCnForm((p) => ({
                                      ...p,
                                      selectedItems: { ...p.selectedItems, [key]: { ...sel, selected: e.target.checked } },
                                    }))
                                  }
                                />
                                <span className="font-semibold">{it.name} (₹{it.price})</span>
                              </label>
                              <input
                                type="number"
                                min="1"
                                max={sel.max}
                                disabled={!sel.selected}
                                value={sel.qty}
                                onChange={(e) =>
                                  setCnForm((p) => ({
                                    ...p,
                                    selectedItems: { ...p.selectedItems, [key]: { ...sel, qty: Math.min(sel.max, Math.max(1, Number(e.target.value))) } },
                                  }))
                                }
                                className="w-16 px-2 py-1 border border-slate-200 rounded text-center font-mono"
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block font-bold text-[11px] mb-1">Shipping Refund Adj (₹)</label>
                        <input
                          type="number"
                          min="0"
                          value={cnForm.shippingAdjustment}
                          onChange={(e) => setCnForm({ ...cnForm, shippingAdjustment: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-[11px] mb-1">Extra Discount Deducted (₹)</label>
                        <input
                          type="number"
                          min="0"
                          value={cnForm.discountAdjustment}
                          onChange={(e) => setCnForm({ ...cnForm, discountAdjustment: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-[11px] mb-1">Internal Notes</label>
                        <input
                          type="text"
                          value={cnForm.internalNotes}
                          onChange={(e) => setCnForm({ ...cnForm, internalNotes: e.target.value })}
                          placeholder="Accounting audit note..."
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                        />
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap justify-between items-center gap-3">
                      <div className="space-y-0.5 text-[11px]">
                        <div><strong>Supply:</strong> {cnPreviewTotal.supplyType}</div>
                        <div>
                          <strong>Taxable:</strong> ₹{cnPreviewTotal.taxableValue} |{" "}
                          {cnPreviewTotal.cgst > 0
                            ? `CGST: ₹${cnPreviewTotal.cgst} + SGST: ₹${cnPreviewTotal.sgst}`
                            : `IGST: ₹${cnPreviewTotal.igst}`}
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] uppercase text-slate-400 block">Credit Note Total</span>
                        <span className="text-base font-bold text-[#811331]">₹{cnPreviewTotal.totalAmount.toLocaleString("en-IN")}</span>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={Boolean(busyAction)}
                      className="px-5 py-2.5 bg-[#811331] text-white rounded-xl font-bold uppercase cursor-pointer"
                    >
                      Issue Credit Note
                    </button>
                  </form>
                )}

                {creditNotes.length > 0 ? (
                  <div className="space-y-2">
                    {creditNotes.map((cn) => (
                      <div key={cn.id} className="bg-white p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-slate-900">{cn.creditNoteNumber}</span>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusBadgeClasses(cn.status)}`}>{cn.status}</span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {cn.reason} • Tax: ₹{Number(cn.taxAmount || 0).toLocaleString("en-IN")} ({cn.taxBreakup?.supplyType})
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-sm text-[#811331]">₹{Number(cn.totalAmount || 0).toLocaleString("en-IN")}</span>
                          <button
                            onClick={() => generateCreditNotePDF(cn, { autoPrint: false })}
                            className="px-2.5 py-1.5 bg-slate-900 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Download size={12} /> PDF
                          </button>
                          {cn.status === "Issued" && (
                            <button
                              onClick={() =>
                                askConfirm("Reverse Credit Note", `Mark ${cn.creditNoteNumber} as Reversed in audit trail?`, () => {
                                  setConfirmState(null);
                                  runAction("rev_cn", () =>
                                    reverseOrAmendCreditNote({ creditNoteId: cn.id, action: "reverse", reason: "Admin Auditable Reversal" })
                                  );
                                })
                              }
                              className="px-2.5 py-1.5 bg-rose-50 text-rose-700 border border-rose-200 rounded-lg text-[11px] font-bold cursor-pointer"
                            >
                              Reverse
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-slate-500 italic">No credit notes generated for this order yet.</p>
                )}
              </div>

              {/* Refunds Section */}
              <div className="p-5 rounded-2xl border border-slate-200 bg-slate-50 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                      <DollarSign size={16} className="text-emerald-700" /> Refund History ({refunds.length})
                    </h4>
                    <p className="text-slate-500">Refund Status: <strong>{lifecycle.refundStatus}</strong></p>
                  </div>

                  {!isCodUnpaid && isPaid && (
                    <button
                      onClick={() => setShowRefundForm(!showRefundForm)}
                      className="px-3.5 py-2 bg-emerald-700 text-white rounded-xl font-bold uppercase cursor-pointer"
                    >
                      {showRefundForm ? "Cancel" : "+ Initiate Refund"}
                    </button>
                  )}
                  {isCodUnpaid && (
                    <span className="text-[11px] font-bold text-amber-800 bg-amber-100 px-3 py-1.5 rounded-lg border border-amber-300">
                      COD Uncollected — Refund Not Applicable
                    </span>
                  )}
                </div>

                {showRefundForm && (
                  <form onSubmit={handleInitiateRefundSubmit} className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block font-bold text-[11px] mb-1">Refund Amount (₹) *</label>
                        <input
                          type="number"
                          step="0.01"
                          min="1"
                          max={orderTotal}
                          required
                          value={refundForm.amount}
                          onChange={(e) => setRefundForm({ ...refundForm, amount: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono font-bold"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-[11px] mb-1">Method *</label>
                        <select
                          value={refundForm.refundMethod}
                          onChange={(e) => setRefundForm({ ...refundForm, refundMethod: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                        >
                          <option value="Original Payment Method">Original Payment Method (Razorpay)</option>
                          <option value="Store Credit">Store Credit</option>
                          <option value="Manual Refund Record">Manual Refund Record</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-bold text-[11px] mb-1">Linked Credit Note</label>
                        <select
                          value={refundForm.creditNoteId}
                          onChange={(e) => setRefundForm({ ...refundForm, creditNoteId: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                        >
                          <option value="">None / Direct</option>
                          {creditNotes.map((c) => (
                            <option key={c.id} value={c.id}>{c.creditNoteNumber} (₹{c.totalAmount})</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        value={refundForm.refundReason}
                        onChange={(e) => setRefundForm({ ...refundForm, refundReason: e.target.value })}
                        placeholder="Refund Reason"
                        className="px-3 py-2 border border-slate-200 rounded-lg"
                      />
                      <input
                        type="text"
                        value={refundForm.authorizationNote}
                        onChange={(e) => setRefundForm({ ...refundForm, authorizationNote: e.target.value })}
                        placeholder="Authorization Note / UTR (required for Manual Refund)"
                        className="px-3 py-2 border border-slate-200 rounded-lg"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={Boolean(busyAction)}
                      className="px-5 py-2.5 bg-emerald-700 text-white rounded-xl font-bold uppercase cursor-pointer"
                    >
                      Execute Refund
                    </button>
                  </form>
                )}

                {refunds.length > 0 ? (
                  <div className="space-y-2">
                    {refunds.map((rf) => (
                      <div key={rf.id} className="bg-white p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-slate-900">{rf.refundId}</span>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusBadgeClasses(rf.status)}`}>{rf.status}</span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {rf.refundMethod} • Gateway Ref: <span className="font-mono">{rf.gatewayRefundId || "N/A"}</span>
                          </p>
                          {rf.failureReason && <p className="text-[11px] text-rose-600 font-semibold mt-0.5">Error: {rf.failureReason}</p>}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-sm text-emerald-700">₹{Number(rf.refundAmount || 0).toLocaleString("en-IN")}</span>
                          {rf.status === "Failed" && (
                            <button
                              disabled={Boolean(busyAction)}
                              onClick={() => runAction(`retry_${rf.id}`, () => retryFailedRefund({ refundId: rf.refundId || rf.id }))}
                              className="px-3 py-1.5 bg-amber-600 text-white rounded-lg text-[11px] font-bold uppercase cursor-pointer"
                            >
                              Retry Refund
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-slate-500 italic">No refund transactions recorded yet.</p>
                )}
              </div>
            </div>
          )}

          {/* ══ TAB 5: ACTIVITY TIMELINE ══════════════════════════════════════ */}
          {activeTab === "timeline" && (
            <div className="space-y-4 text-xs">
              <h4 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <Clock size={16} className="text-[#811331]" /> Complete Audit & Tracking Timeline
              </h4>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                  <p className="font-bold uppercase text-[11px] text-slate-500">Admin & System Audit Logs</p>
                  {activityLogs.length > 0 ? activityLogs.map((log) => (
                    <div key={log.id} className="bg-white p-3 rounded-xl border border-slate-200 space-y-1">
                      <div className="flex justify-between">
                        <span className="font-bold text-[#811331]">{log.action}</span>
                        <span className="text-[10px] text-slate-400">{log.createdAtIso ? new Date(log.createdAtIso).toLocaleString("en-IN") : ""}</span>
                      </div>
                      <p className="text-slate-700">{log.previousValue ? `${log.previousValue} → ` : ""}<strong>{log.newValue}</strong></p>
                      {log.notes && <p className="text-slate-500 italic">{log.notes}</p>}
                      <p className="text-[10px] text-slate-400">By: {log.performedBy} ({log.actorRole})</p>
                    </div>
                  )) : <p className="text-slate-400 italic">No audit events recorded yet.</p>}
                </div>

                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                  <p className="font-bold uppercase text-[11px] text-slate-500">Logistics & Tracking Events</p>
                  {[...trackingEvents, ...(order.trackingHistory || [])].length > 0 ? (
                    [...trackingEvents.map((t) => ({
                      status: t.eventStatus,
                      activity: t.description,
                      location: t.location,
                      timestamp: t.timestamp,
                      source: t.source,
                    })), ...(order.trackingHistory || [])].map((ev, i) => (
                      <div key={i} className="bg-white p-3 rounded-xl border border-slate-200 space-y-1">
                        <div className="flex justify-between">
                          <span className="font-bold text-slate-800">{ev.status}</span>
                          <span className="text-[10px] text-slate-400">{ev.timestamp ? new Date(ev.timestamp).toLocaleString("en-IN") : ""}</span>
                        </div>
                        <p className="text-slate-600">{ev.activity}</p>
                        <p className="text-[10px] text-slate-400">{ev.location} {ev.source ? `• ${ev.source}` : ""}</p>
                      </div>
                    ))
                  ) : <p className="text-slate-400 italic">No tracking scans yet.</p>}
                </div>
              </div>
            </div>
          )}

        </div>
      </motion.div>

      {/* Confirmation Dialog */}
      {confirmState && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <h4 className="font-bold text-base text-slate-900 flex items-center gap-2">
              <ShieldCheck size={18} className="text-[#811331]" /> {confirmState.title}
            </h4>
            <p className="text-xs text-slate-600 leading-relaxed">{confirmState.message}</p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setConfirmState(null)}
                className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={confirmState.onConfirm}
                className="px-4 py-2 bg-[#811331] text-white rounded-xl text-xs font-bold cursor-pointer"
              >
                Confirm Action
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default OrderLifecycleDetailModal;
