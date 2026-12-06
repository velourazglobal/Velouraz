import React, { useState, useEffect, useMemo } from "react";
import {
  BarChart3,
  Calendar,
  Download,
  RefreshCw,
  XCircle,
  Truck,
  PackageCheck,
  AlertTriangle,
  FileText,
  IndianRupee,
  Clock,
  CheckCircle2,
  Percent,
} from "lucide-react";
import {
  listenToAllCreditNotes,
  listenToAllRefunds,
  listenToAllInventoryTransactions,
} from "../../../services/lifecycleService";
import { resolveOrderLifecycle } from "../../../utils/orderLifecycle";
import { statusBadgeClasses } from "./AdminUtils";

const parseDateMs = (val) => {
  if (!val) return 0;
  if (typeof val?.toDate === "function") return val.toDate().getTime();
  if (val?.seconds) return val.seconds * 1000;
  const ms = new Date(val).getTime();
  return Number.isNaN(ms) ? 0 : ms;
};

const formatCurrency = (n) =>
  `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const DATE_PRESETS = [
  { id: "daily", label: "Daily (Today)" },
  { id: "weekly", label: "Weekly (7D)" },
  { id: "monthly", label: "Monthly (30D)" },
  { id: "all", label: "All Time" },
  { id: "custom", label: "Custom Range" },
];

const ReturnsRefundsAnalytics = ({ orders = [], onSelectOrder }) => {
  const [creditNotes, setCreditNotes] = useState([]);
  const [refunds, setRefunds] = useState([]);
  const [invTransactions, setInvTransactions] = useState([]);
  const [loading, setLoading] = useState(true);

  const [preset, setPreset] = useState("monthly");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");

  useEffect(() => {
    let loaded = 0;
    const markLoaded = () => {
      loaded += 1;
      if (loaded >= 3) setLoading(false);
    };

    const unsubCn = listenToAllCreditNotes(
      (list) => {
        setCreditNotes(list);
        markLoaded();
      },
      markLoaded
    );
    const unsubRef = listenToAllRefunds(
      (list) => {
        setRefunds(list);
        markLoaded();
      },
      markLoaded
    );
    const unsubInv = listenToAllInventoryTransactions(
      (list) => {
        setInvTransactions(list);
        markLoaded();
      },
      markLoaded
    );

    return () => {
      unsubCn();
      unsubRef();
      unsubInv();
    };
  }, []);

  const dateBounds = useMemo(() => {
    const now = new Date();
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();
    if (preset === "daily") {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
      return { start, end: endOfToday };
    }
    if (preset === "weekly") {
      return { start: endOfToday - 7 * 24 * 60 * 60 * 1000, end: endOfToday };
    }
    if (preset === "monthly") {
      return { start: endOfToday - 30 * 24 * 60 * 60 * 1000, end: endOfToday };
    }
    if (preset === "custom") {
      const s = customFrom ? new Date(`${customFrom}T00:00:00`).getTime() : 0;
      const e = customTo ? new Date(`${customTo}T23:59:59.999`).getTime() : Number.MAX_SAFE_INTEGER;
      return { start: s, end: e };
    }
    return { start: 0, end: Number.MAX_SAFE_INTEGER };
  }, [preset, customFrom, customTo]);

  const analytics = useMemo(() => {
    const inRange = (ms) => ms >= dateBounds.start && ms <= dateBounds.end;
    // 1. Filter Orders relevant in range
    const filteredOrders = orders.filter((o) => {
      const refTime =
        parseDateMs(o.cancellationRequest?.decidedAt) ||
        parseDateMs(o.cancellationRequest?.requestedAt) ||
        parseDateMs(o.shipping?.rtoInitiatedAt) ||
        parseDateMs(o.createdAt) ||
        parseDateMs(o.orderDate);
      return inRange(refTime);
    });

    const cancelledOrders = [];
    const rtoOrders = [];
    const returnedOrders = [];
    const reasonMap = {};

    const recordReason = (label, category) => {
      const clean = String(label || "Unspecified").trim();
      const key = `${category}::${clean}`;
      if (!reasonMap[key]) reasonMap[key] = { reason: clean, category, count: 0 };
      reasonMap[key].count += 1;
    };

    for (const o of filteredOrders) {
      const lc = resolveOrderLifecycle(o);
      const isCancelled = lc.orderStatus === "Cancelled";
      const isRto =
        lc.returnStatus === "RTO Initiated" ||
        lc.returnStatus === "RTO In Transit" ||
        Boolean(o.shipping?.rtoInitiatedAt) ||
        Boolean(o.shipping?.returnAwb);
      const isReturnedToSeller =
        lc.returnStatus === "Returned to Seller" ||
        lc.returnStatus === "Return QC Pending" ||
        lc.returnStatus === "Return Completed" ||
        lc.orderStatus === "Return Completed";

      if (isCancelled) {
        cancelledOrders.push(o);
        const rsn = o.cancellationRequest?.reason || o.cancellationReason || "Cancelled by Admin/Customer";
        recordReason(rsn, "Cancellation");
      }

      if (isRto || isReturnedToSeller) {
        rtoOrders.push(o);
        const ndr = o.shipping?.ndrReason || (isRto ? "Courier RTO / Undelivered" : "Customer Return");
        if (!isCancelled) {
          recordReason(ndr, "RTO / Return");
        }
      }

      if (isReturnedToSeller) {
        returnedOrders.push(o);
      }
    }

    // 2. Inventory Transactions & Damaged/Restored stats (prevents double counting via unique tx records)
    const filteredInv = invTransactions.filter((t) => inRange(parseDateMs(t.timestamp || t.createdAt)));
    let stockRestoredUnits = 0;
    let stockRestoredValue = 0;
    let damagedUnits = 0;
    let damagedLossValue = 0;
    const processedReturnOrderIds = new Set();

    // Build order price lookup for damaged item loss estimation
    const orderItemPriceLookup = {};
    for (const o of orders) {
      orderItemPriceLookup[o.id] = Array.isArray(o.items) ? o.items : [];
    }

    for (const tx of filteredInv) {
      if (tx.orderId) processedReturnOrderIds.add(tx.orderId);
      const rQty = Number(tx.restoredQuantity || 0);
      const dQty = Number(tx.damagedQuantity || 0);
      stockRestoredUnits += rQty;
      stockRestoredValue += Number(tx.restoredValue || 0);
      damagedUnits += dQty;

      if (dQty > 0) {
        const matchedItem = (orderItemPriceLookup[tx.orderId] || []).find((it) => it.id === tx.productId);
        const unitPrice = Number(matchedItem?.price || 0);
        damagedLossValue += dQty * unitPrice;
      }
    }

    // Also include returned item quantities from orders that have completed receipt/QC or inv tx
    let returnedItemsQty = filteredInv.reduce((s, t) => s + Number(t.returnedQuantity || 0), 0);
    for (const ro of returnedOrders) {
      if (!processedReturnOrderIds.has(ro.id)) {
        const qty = Array.isArray(ro.items)
          ? ro.items.reduce((acc, it) => acc + Number(it.quantity || 1), 0)
          : 1;
        returnedItemsQty += qty;
      }
    }

    // 3. Credit Notes & GST Tax Reversal (exclude Reversed CNs from active totals)
    const filteredCns = creditNotes.filter((cn) => inRange(parseDateMs(cn.creditNoteDate || cn.createdAt)));
    const activeCns = filteredCns.filter((cn) => cn.status !== "Reversed");
    const reversedCns = filteredCns.filter((cn) => cn.status === "Reversed");

    let creditNoteTotalAmount = 0;
    let cgstReversed = 0;
    let sgstReversed = 0;
    let igstReversed = 0;
    let taxableCreditTotal = 0;

    for (const cn of activeCns) {
      creditNoteTotalAmount += Number(cn.totalAmount || 0);
      const tb = cn.taxBreakup || cn.taxBreakdown || {};
      cgstReversed += Number(tb.cgst ?? tb.cgstAmount ?? 0);
      sgstReversed += Number(tb.sgst ?? tb.sgstAmount ?? 0);
      igstReversed += Number(tb.igst ?? tb.igstAmount ?? 0);
      taxableCreditTotal += Number(cn.taxableValue ?? tb.taxableSubtotal ?? cn.subtotal ?? 0);
    }

    // 4. Refunds Pending vs Completed
    const filteredRefunds = refunds.filter((rf) =>
      inRange(parseDateMs(rf.initiatedDate || rf.createdAt))
    );
    const pendingRefunds = filteredRefunds.filter(
      (rf) => rf.status === "Pending" || rf.status === "Processing" || rf.status === "Failed"
    );
    const completedRefunds = filteredRefunds.filter((rf) => rf.status === "Successful");

    const pendingRefundAmount = pendingRefunds.reduce((s, r) => s + Number(r.refundAmount || 0), 0);
    const completedRefundAmount = completedRefunds.reduce((s, r) => s + Number(r.refundAmount || 0), 0);

    // 5. Reasons breakdown sorted descending
    const reasonList = Object.values(reasonMap).sort((a, b) => b.count - a.count);
    const totalReasonCount = reasonList.reduce((s, r) => s + r.count, 0) || 1;

    return {
      totalOrdersInRange: filteredOrders.length,
      cancelledCount: cancelledOrders.length,
      cancelledValue: cancelledOrders.reduce((s, o) => s + Number(o.totalAmount || o.total || 0), 0),
      rtoCount: rtoOrders.length,
      rtoValue: rtoOrders.reduce((s, o) => s + Number(o.totalAmount || o.total || 0), 0),
      returnedItemsQty,
      activeCnCount: activeCns.length,
      reversedCnCount: reversedCns.length,
      creditNoteTotalAmount,
      taxableCreditTotal,
      cgstReversed,
      sgstReversed,
      igstReversed,
      totalTaxReversed: cgstReversed + sgstReversed + igstReversed,
      pendingRefundCount: pendingRefunds.length,
      pendingRefundAmount,
      completedRefundCount: completedRefunds.length,
      completedRefundAmount,
      stockRestoredUnits,
      stockRestoredValue,
      damagedUnits,
      damagedLossValue,
      reasonList,
      totalReasonCount,
      pendingRefunds,
      recentCns: activeCns.slice(0, 8),
      filteredInv: filteredInv.slice(0, 10),
    };
  }, [orders, creditNotes, refunds, invTransactions, dateBounds]);

  const handleExportCsv = () => {
    const rows = [
      ["Velouraz Lifecycle & Financial Analytics Export", new Date().toISOString()],
      ["Preset", preset, "From", customFrom || "-", "To", customTo || "-"],
      [],
      ["Metric", "Count / Units", "Amount (INR)"],
      ["Total Cancelled Orders", analytics.cancelledCount, analytics.cancelledValue.toFixed(2)],
      ["Total RTO / Return Orders", analytics.rtoCount, analytics.rtoValue.toFixed(2)],
      ["Total Returned Items Quantity", analytics.returnedItemsQty, "-"],
      ["Credit Notes Issued (Active)", analytics.activeCnCount, analytics.creditNoteTotalAmount.toFixed(2)],
      ["Credit Notes Reversed", analytics.reversedCnCount, "-"],
      ["CGST Reversed", "-", analytics.cgstReversed.toFixed(2)],
      ["SGST Reversed", "-", analytics.sgstReversed.toFixed(2)],
      ["IGST Reversed", "-", analytics.igstReversed.toFixed(2)],
      ["Total Tax Reversal", "-", analytics.totalTaxReversed.toFixed(2)],
      ["Refunds Pending / Processing / Failed", analytics.pendingRefundCount, analytics.pendingRefundAmount.toFixed(2)],
      ["Refunds Completed", analytics.completedRefundCount, analytics.completedRefundAmount.toFixed(2)],
      ["Inventory Restored", analytics.stockRestoredUnits, analytics.stockRestoredValue.toFixed(2)],
      ["Damaged Return Losses", analytics.damagedUnits, analytics.damagedLossValue.toFixed(2)],
      [],
      ["Category", "Reason", "Occurrences"],
      ...analytics.reasonList.map((r) => [r.category, r.reason, r.count]),
    ];

    const csvContent =
      "data:text/csv;charset=utf-8," +
      rows.map((e) => e.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `velouraz_returns_analytics_${preset}_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      {/* Header & Date Controls */}
      <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-100 shadow-sm p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 flex items-center gap-2">
            <BarChart3 size={20} className="text-[#811331]" />
            Cancellation, RTO, Refund & Credit Note Analytics
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Live reconciled metrics across Orders, Credit Notes, Payment Gateway Refunds & Stock Ledger
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {DATE_PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() => setPreset(p.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                preset === p.id
                  ? "bg-[#811331] text-white shadow-sm"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {p.label}
            </button>
          ))}

          {preset === "custom" && (
            <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1 text-xs">
              <Calendar size={13} className="text-slate-400" />
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="bg-transparent outline-none"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="bg-transparent outline-none"
              />
            </div>
          )}

          <button
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition"
          >
            <Download size={13} /> Export CSV
          </button>
        </div>
      </div>

      {loading ? (
        <div className="bg-white rounded-2xl p-12 text-center border border-slate-100 text-slate-400 text-sm flex items-center justify-center gap-2">
          <RefreshCw size={16} className="animate-spin" /> Reconciling financial & warehouse ledgers...
        </div>
      ) : (
        <>
          {/* Primary 10-Metric KPI Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
              <div className="flex items-center justify-between text-xs font-bold text-slate-400 uppercase tracking-wider">
                <span>Cancelled Orders</span>
                <XCircle size={16} className="text-red-500" />
              </div>
              <p className="text-2xl font-bold text-slate-900 mt-2">{analytics.cancelledCount}</p>
              <p className="text-xs text-slate-500 mt-1">Gross value: {formatCurrency(analytics.cancelledValue)}</p>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
              <div className="flex items-center justify-between text-xs font-bold text-slate-400 uppercase tracking-wider">
                <span>RTO / Return Orders</span>
                <Truck size={16} className="text-orange-500" />
              </div>
              <p className="text-2xl font-bold text-slate-900 mt-2">{analytics.rtoCount}</p>
              <p className="text-xs text-slate-500 mt-1">
                {analytics.returnedItemsQty} units returned ({formatCurrency(analytics.rtoValue)})
              </p>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
              <div className="flex items-center justify-between text-xs font-bold text-slate-400 uppercase tracking-wider">
                <span>Credit Notes Issued</span>
                <FileText size={16} className="text-[#811331]" />
              </div>
              <p className="text-2xl font-bold text-slate-900 mt-2">
                {formatCurrency(analytics.creditNoteTotalAmount)}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {analytics.activeCnCount} active · {analytics.reversedCnCount} reversed
              </p>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
              <div className="flex items-center justify-between text-xs font-bold text-slate-400 uppercase tracking-wider">
                <span>Refunds Completed</span>
                <CheckCircle2 size={16} className="text-emerald-600" />
              </div>
              <p className="text-2xl font-bold text-emerald-700 mt-2">
                {formatCurrency(analytics.completedRefundAmount)}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {analytics.completedRefundCount} settled · {analytics.pendingRefundCount} pending ({formatCurrency(analytics.pendingRefundAmount)})
              </p>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
              <div className="flex items-center justify-between text-xs font-bold text-slate-400 uppercase tracking-wider">
                <span>Stock Restored / Lost</span>
                <PackageCheck size={16} className="text-blue-600" />
              </div>
              <p className="text-2xl font-bold text-slate-900 mt-2">
                +{analytics.stockRestoredUnits} <span className="text-sm font-semibold text-slate-400">units</span>
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Value: {formatCurrency(analytics.stockRestoredValue)} · Damaged: {analytics.damagedUnits} ({formatCurrency(analytics.damagedLossValue)})
              </p>
            </div>
          </div>

          {/* GST Reversal + Pending Refunds Row */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* GST Credit Note Tax Reversal Breakdown */}
            <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-4">
                <Percent size={16} className="text-[#811331]" /> Credit Note GST Tax Reversal
              </h3>
              <div className="space-y-3 text-xs">
                <div className="flex justify-between items-center py-2 border-b border-slate-100">
                  <span className="text-slate-500">Taxable Credit Subtotal</span>
                  <span className="font-bold text-slate-800">{formatCurrency(analytics.taxableCreditTotal)}</span>
                </div>
                <div className="flex justify-between items-center py-2 border-b border-slate-100">
                  <span className="text-slate-500">CGST Reversed (Intra-State)</span>
                  <span className="font-bold text-slate-800">{formatCurrency(analytics.cgstReversed)}</span>
                </div>
                <div className="flex justify-between items-center py-2 border-b border-slate-100">
                  <span className="text-slate-500">SGST Reversed (Intra-State)</span>
                  <span className="font-bold text-slate-800">{formatCurrency(analytics.sgstReversed)}</span>
                </div>
                <div className="flex justify-between items-center py-2 border-b border-slate-100">
                  <span className="text-slate-500">IGST Reversed (Inter-State)</span>
                  <span className="font-bold text-slate-800">{formatCurrency(analytics.igstReversed)}</span>
                </div>
                <div className="flex justify-between items-center pt-1 text-sm">
                  <span className="font-bold text-[#811331]">Total Output GST Reversed</span>
                  <span className="font-bold text-[#811331]">{formatCurrency(analytics.totalTaxReversed)}</span>
                </div>
              </div>
            </div>

            {/* Cancellation & RTO Reason Breakdown */}
            <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-4">
                <AlertTriangle size={16} className="text-amber-500" /> Cancellation & RTO Reason Breakdown
              </h3>
              {analytics.reasonList.length === 0 ? (
                <p className="text-xs text-slate-400 py-8 text-center">No cancellation or RTO events in this date range.</p>
              ) : (
                <div className="space-y-3 max-h-60 overflow-y-auto pr-1">
                  {analytics.reasonList.map((item, idx) => {
                    const pct = Math.round((item.count / analytics.totalReasonCount) * 100);
                    return (
                      <div key={idx} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium text-slate-700 truncate pr-2">
                            <span className="text-[10px] uppercase font-bold text-slate-400 mr-1.5">[{item.category}]</span>
                            {item.reason}
                          </span>
                          <span className="font-bold text-slate-900 shrink-0">
                            {item.count} ({pct}%)
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div className="h-full bg-[#811331] rounded-full" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Refunds Action Queue */}
            <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-4">
                <Clock size={16} className="text-orange-500" /> Pending & Failed Refunds Queue
              </h3>
              {analytics.pendingRefunds.length === 0 ? (
                <p className="text-xs text-slate-400 py-8 text-center">All initiated refunds are settled.</p>
              ) : (
                <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                  {analytics.pendingRefunds.map((rf) => (
                    <div
                      key={rf.id}
                      className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between text-xs"
                    >
                      <div>
                        <p className="font-bold text-slate-800">{rf.refundId || rf.id}</p>
                        <p className="text-[11px] text-slate-500">
                          Order #{rf.orderNumber || rf.orderId} · {rf.refundMethod}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-bold text-slate-900">{formatCurrency(rf.refundAmount)}</p>
                        <span
                          className={`inline-block px-2 py-0.5 mt-0.5 rounded-full text-[10px] font-bold border ${statusBadgeClasses(
                            rf.status
                          )}`}
                        >
                          {rf.status}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Inventory Restoration & Damage Ledger */}
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <IndianRupee size={16} className="text-[#811331]" /> Recent Return Inventory Restoration & Damage Transactions
              </h3>
              <span className="text-xs text-slate-400">{analytics.filteredInv.length} entries shown</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] font-bold">
                  <tr>
                    <th className="px-5 py-3">Transaction ID</th>
                    <th className="px-4 py-3">Order</th>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3">QC Condition</th>
                    <th className="px-4 py-3">Restored</th>
                    <th className="px-4 py-3">Damaged</th>
                    <th className="px-4 py-3">Restored Value</th>
                    <th className="px-5 py-3">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {analytics.filteredInv.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-5 py-8 text-center text-slate-400">
                        No inventory restoration transactions recorded in this period.
                      </td>
                    </tr>
                  ) : (
                    analytics.filteredInv.map((tx) => {
                      const matchedOrder = orders.find((o) => o.id === tx.orderId);
                      return (
                        <tr key={tx.id} className="hover:bg-slate-50/70">
                          <td className="px-5 py-3 font-mono font-semibold text-slate-700">
                            {tx.transactionId || tx.id}
                          </td>
                          <td className="px-4 py-3">
                            {matchedOrder && onSelectOrder ? (
                              <button
                                onClick={() => onSelectOrder(matchedOrder)}
                                className="font-bold text-[#811331] hover:underline"
                              >
                                #{tx.orderNumber || tx.orderId}
                              </button>
                            ) : (
                              <span className="font-semibold">#{tx.orderNumber || tx.orderId}</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-700 font-medium">{tx.productName || tx.productId}</td>
                          <td className="px-4 py-3">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusBadgeClasses(
                                tx.condition
                              )}`}
                            >
                              {tx.condition}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-bold text-emerald-700">+{tx.restoredQuantity || 0}</td>
                          <td className="px-4 py-3 font-bold text-red-600">{tx.damagedQuantity || 0}</td>
                          <td className="px-4 py-3 font-bold text-slate-800">{formatCurrency(tx.restoredValue)}</td>
                          <td className="px-5 py-3 text-slate-500">
                            {tx.timestamp ? new Date(tx.timestamp).toLocaleString("en-IN") : "-"}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default ReturnsRefundsAnalytics;
