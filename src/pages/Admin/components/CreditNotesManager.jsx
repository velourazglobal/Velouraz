import React, { useState, useEffect, useMemo } from "react";
import {
  FileText, Search, Download, Eye, RotateCcw, Calendar, Filter, CheckCircle2, X
} from "lucide-react";
import { statusBadgeClasses } from "./AdminUtils";
import { CREDIT_NOTE_REASONS, CREDIT_NOTE_STATUSES } from "../../../utils/orderLifecycle";
import { generateCreditNotePDF } from "../../../utils/creditNotePdf";
import { listenToAllCreditNotes, reverseOrAmendCreditNote } from "../../../services/lifecycleService";
import ExportMenu from "./ExportMenu";
import { formatExportDate } from "../../../utils/exportData";

const CreditNotesManager = ({ orders = [], onSelectOrder }) => {
  const [creditNotes, setCreditNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [reasonFilter, setReasonFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [minAmount, setMinAmount] = useState("");
  const [maxAmount, setMaxAmount] = useState("");
  const [selectedCn, setSelectedCn] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);

  useEffect(() => {
    const unsub = listenToAllCreditNotes(
      (list) => {
        setCreditNotes(list);
        setLoading(false);
      },
      () => setLoading(false)
    );
    return () => unsub();
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return creditNotes.filter((cn) => {
      if (q) {
        const hay = `${cn.creditNoteNumber || ""} ${cn.orderNumber || ""} ${cn.orderId || ""} ${cn.customerName || ""} ${cn.customerEmail || ""} ${cn.originalInvoiceNumber || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (statusFilter !== "all" && String(cn.status || "").toLowerCase() !== statusFilter.toLowerCase()) return false;
      if (reasonFilter !== "all" && String(cn.reason || "").toLowerCase() !== reasonFilter.toLowerCase()) return false;

      const dt = new Date(cn.creditNoteDate || 0).getTime();
      if (dateFrom && dt < new Date(dateFrom).getTime()) return false;
      if (dateTo && dt > new Date(dateTo + "T23:59:59").getTime()) return false;

      const amt = Number(cn.totalAmount || 0);
      if (minAmount && amt < Number(minAmount)) return false;
      if (maxAmount && amt > Number(maxAmount)) return false;

      return true;
    });
  }, [creditNotes, search, statusFilter, reasonFilter, dateFrom, dateTo, minAmount, maxAmount]);

  const handleReverse = async (cn) => {
    const reason = window.prompt(`Enter reason to reverse Credit Note ${cn.creditNoteNumber}:`, "Accounting Correction");
    if (!reason) return;
    setActionBusy(true);
    try {
      await reverseOrAmendCreditNote({ creditNoteId: cn.id, action: "reverse", reason });
    } catch (err) {
      alert(err.message || "Failed to reverse credit note.");
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
      <div className="px-6 py-5 border-b border-slate-100 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <FileText size={18} className="text-[#811331]" /> Credit Note Registry
          </h2>
          <p className="text-xs text-slate-500">Immutable GST & commercial credit notes linked to orders and invoices</p>
        </div>
        <div className="flex items-center gap-2.5 flex-wrap">
          <ExportMenu
            filename="velouraz-credit-notes"
            title="GST & Commercial Credit Notes Ledger"
            subtitle={`Status: ${statusFilter} | Reason: ${reasonFilter}`}
            sheetName="Credit Notes"
            getData={() => ({
              headers: [
                "Credit Note #",
                "Date",
                "Order #",
                "Original Invoice #",
                "Customer Name",
                "Email",
                "Reason",
                "Taxable Value (₹)",
                "Tax Amount (₹)",
                "Total Amount (₹)",
                "Status",
                "Refund Status",
              ],
              rows: filtered.map((cn) => [
                cn.creditNoteNumber || cn.id,
                formatExportDate(cn.creditNoteDate || cn.createdAt),
                cn.orderNumber || cn.orderId || "",
                cn.originalInvoiceNumber || "",
                cn.customerName || "",
                cn.customerEmail || "",
                cn.reason || "",
                Number(cn.taxableAmount ?? cn.subtotal ?? 0),
                Number(cn.taxAmount ?? cn.totalTax ?? 0),
                Number(cn.totalAmount || 0),
                cn.status || "",
                cn.refundStatus || "",
              ]),
            })}
          />
          <span className="px-3 py-1 bg-[#811331] text-white text-xs font-bold rounded-full">
            {filtered.length} Credit Notes
          </span>
        </div>
      </div>

      {/* Filters */}
      <div className="p-5 border-b border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
        <div className="lg:col-span-2 relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search CN #, Order #, Customer, Email, Invoice #..."
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-[#811331]"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none"
        >
          <option value="all">All Statuses</option>
          {CREDIT_NOTE_STATUSES.filter((s) => s !== "Not Issued").map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>

        <select
          value={reasonFilter}
          onChange={(e) => setReasonFilter(e.target.value)}
          className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none"
        >
          <option value="all">All Reasons</option>
          {CREDIT_NOTE_REASONS.map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>

        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          title="From Date"
          className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none"
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          title="To Date"
          className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none"
        />
      </div>

      {/* Amount Range quick bar */}
      <div className="px-5 py-2.5 border-b border-slate-100 bg-slate-50/40 flex flex-wrap items-center gap-3 text-xs">
        <span className="font-bold text-slate-500 uppercase text-[10px]">Amount Range (₹):</span>
        <input
          type="number"
          placeholder="Min ₹"
          value={minAmount}
          onChange={(e) => setMinAmount(e.target.value)}
          className="w-24 px-2.5 py-1 bg-white border border-slate-200 rounded-lg font-mono"
        />
        <span className="text-slate-400">–</span>
        <input
          type="number"
          placeholder="Max ₹"
          value={maxAmount}
          onChange={(e) => setMaxAmount(e.target.value)}
          className="w-24 px-2.5 py-1 bg-white border border-slate-200 rounded-lg font-mono"
        />
        {(search || statusFilter !== "all" || reasonFilter !== "all" || dateFrom || dateTo || minAmount || maxAmount) && (
          <button
            onClick={() => {
              setSearch(""); setStatusFilter("all"); setReasonFilter("all");
              setDateFrom(""); setDateTo(""); setMinAmount(""); setMaxAmount("");
            }}
            className="text-[#811331] font-bold underline cursor-pointer ml-auto"
          >
            Reset Filters
          </button>
        )}
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-4 py-3.5">Credit Note #</th>
              <th className="px-4 py-3.5">Order #</th>
              <th className="px-4 py-3.5">Customer</th>
              <th className="px-4 py-3.5">Orig. Invoice #</th>
              <th className="px-4 py-3.5">Date</th>
              <th className="px-4 py-3.5 text-right">Amount</th>
              <th className="px-4 py-3.5 text-right">Tax</th>
              <th className="px-4 py-3.5">Reason</th>
              <th className="px-4 py-3.5">CN Status</th>
              <th className="px-4 py-3.5">Refund Status</th>
              <th className="px-4 py-3.5">Created By</th>
              <th className="px-4 py-3.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td colSpan={12} className="px-6 py-10 text-center text-slate-400">Loading credit notes...</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={12} className="px-6 py-12 text-center text-slate-400">No credit notes match the current filters.</td></tr>
            ) : (
              filtered.map((cn) => (
                <tr key={cn.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-mono font-bold text-slate-900">{cn.creditNoteNumber}</td>
                  <td className="px-4 py-3 font-mono">
                    <button
                      onClick={() => {
                        const match = orders.find((o) => o.id === cn.orderId);
                        if (match && onSelectOrder) onSelectOrder(match);
                      }}
                      className="text-[#811331] hover:underline font-bold cursor-pointer"
                    >
                      #{cn.orderNumber || cn.orderId}
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-800">{cn.customerName}</div>
                    <div className="text-[11px] text-slate-500">{cn.customerEmail}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-600">{cn.originalInvoiceNumber || "N/A"}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {cn.creditNoteDate ? new Date(cn.creditNoteDate).toLocaleDateString("en-IN") : "N/A"}
                  </td>
                  <td className="px-4 py-3 text-right font-bold font-mono text-slate-900">
                    ₹{Number(cn.totalAmount || 0).toLocaleString("en-IN")}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-slate-600">
                    ₹{Number(cn.taxAmount || 0).toLocaleString("en-IN")}
                  </td>
                  <td className="px-4 py-3 text-slate-700">{cn.reason}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusBadgeClasses(cn.status)}`}>
                      {cn.status}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusBadgeClasses(cn.refundStatus)}`}>
                      {cn.refundStatus || "Pending"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-500">{cn.createdBy || "Admin"}</td>
                  <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                    <button
                      onClick={() => setSelectedCn(cn)}
                      title="Inspect Details"
                      className="p-1.5 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                    >
                      <Eye size={13} />
                    </button>
                    <button
                      onClick={() => generateCreditNotePDF(cn, { autoPrint: false })}
                      title="Preview / Print PDF"
                      className="p-1.5 bg-slate-900 text-white rounded-lg hover:bg-slate-700 cursor-pointer"
                    >
                      <Download size={13} />
                    </button>
                    {cn.status === "Issued" && (
                      <button
                        disabled={actionBusy}
                        onClick={() => handleReverse(cn)}
                        title="Reverse Credit Note"
                        className="p-1.5 bg-rose-50 text-rose-700 border border-rose-200 rounded-lg hover:bg-rose-100 cursor-pointer"
                      >
                        <RotateCcw size={13} />
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Quick Detail Preview Modal */}
      {selectedCn && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 space-y-4 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto text-xs">
            <div className="flex justify-between items-center border-b pb-3">
              <div>
                <h3 className="font-bold text-base text-slate-900">{selectedCn.creditNoteNumber}</h3>
                <p className="text-slate-500">Order #{selectedCn.orderNumber} • Invoice #{selectedCn.originalInvoiceNumber}</p>
              </div>
              <button onClick={() => setSelectedCn(null)} className="p-1.5 rounded-full hover:bg-slate-100 cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-xl">
              <div><strong>Customer:</strong> {selectedCn.customerName} ({selectedCn.customerEmail})</div>
              <div><strong>Reason:</strong> {selectedCn.reason}</div>
              <div><strong>Taxable Value:</strong> ₹{Number(selectedCn.taxableValue || 0).toLocaleString("en-IN")}</div>
              <div><strong>Tax ({selectedCn.taxBreakup?.supplyType}):</strong> ₹{Number(selectedCn.taxAmount || 0).toLocaleString("en-IN")}</div>
              <div><strong>Total Credit:</strong> ₹{Number(selectedCn.totalAmount || 0).toLocaleString("en-IN")}</div>
              <div><strong>Status:</strong> {selectedCn.status}</div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => generateCreditNotePDF(selectedCn, { autoPrint: false })}
                className="px-4 py-2 bg-[#811331] text-white rounded-xl font-bold uppercase cursor-pointer flex items-center gap-1.5"
              >
                <Download size={13} /> Preview / Print PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CreditNotesManager;
