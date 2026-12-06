import React, { useEffect } from "react";
import { motion } from "framer-motion";
import { X, Truck, ExternalLink, FileText, Download, Package, CreditCard } from "lucide-react";
import { getThumbnailUrl, handleImageError } from "../../config/cloudinary";
import { generateCreditNotePDF } from "../../utils/creditNotePdf";
import { formatDateIN, formatINR } from "./accountHelpers";
import StatusBadge from "./StatusBadge";
import ReturnTimeline from "./ReturnTimeline";

const ReturnDetailModal = ({ item, onClose, onOpenOrder }) => {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!item) return null;

  const isRto = item.kind === "COURIER_RTO";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="return-detail-title"
      className="fixed inset-0 z-[210] flex items-center justify-center p-3 sm:p-5"
    >
      <div onClick={onClose} className="fixed inset-0 bg-[#0B0711]/75 backdrop-blur-sm" />
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 12 }}
        className="relative z-10 w-full max-w-3xl max-h-[90vh] bg-white rounded-2xl border border-[#D8CBBE] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 sm:px-6 bg-[#FAF8F5] border-b border-[#E5D7C5] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#7B6D63] block">
              {item.kindLabel}
            </span>
            <h2 id="return-detail-title" className="text-[18px] sm:text-[22px] font-serif text-[#14111E] font-normal truncate">
              Return #{item.returnId}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close return details"
            className="p-2 rounded-full text-[#7B6D63] hover:text-[#14111E] hover:bg-white transition-colors cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6 text-[14px]">
          {/* Summary Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-[#FAF8F5] border border-[#E5D7C5]">
              <span className="text-[12px] text-[#7B6D63] block">Original Order</span>
              <span className="font-mono font-bold text-[#14111E] mt-0.5 block">#{item.orderNumber}</span>
            </div>
            <div className="p-3.5 rounded-xl bg-[#FAF8F5] border border-[#E5D7C5]">
              <span className="text-[12px] text-[#7B6D63] block">Request Date</span>
              <span className="font-semibold text-[#14111E] mt-0.5 block">{formatDateIN(item.requestDate)}</span>
            </div>
            <div className="p-3.5 rounded-xl bg-[#FAF8F5] border border-[#E5D7C5]">
              <span className="text-[12px] text-[#7B6D63] block">Return Status</span>
              <div className="mt-1">
                <StatusBadge status={item.statusLabel} kind={isRto ? "rto" : "return"} />
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#FAF8F5] border border-[#E5D7C5]">
              <span className="text-[12px] text-[#7B6D63] block">Refund Status</span>
              <div className="mt-1">
                <StatusBadge status={item.refundStatus || "Not Applicable"} />
              </div>
            </div>
          </div>

          {/* Product Details */}
          <section className="space-y-3">
            <h3 className="text-[14px] font-semibold uppercase tracking-wider text-[#7B6D63] flex items-center gap-1.5">
              <Package size={15} className="text-[#2e0e43]" aria-hidden="true" />
              Returned Product Details
            </h3>
            <div className="space-y-2.5">
              {(item.products || []).map((p, idx) => (
                <div
                  key={`${p.productId || "p"}-${idx}`}
                  className="p-3 rounded-xl bg-[#FAF8F5] border border-[#E5D7C5] flex items-center gap-3.5"
                >
                  <img
                    src={getThumbnailUrl(p.image || "/img/jewellery/j.png", 160)}
                    alt={p.productName || p.name || "Product"}
                    className="w-14 h-14 rounded-lg object-cover border border-[#E5D7C5] shrink-0"
                    onError={(e) => handleImageError(e, p.image)}
                  />
                  <div className="flex-1 min-w-0">
                    <p className="font-serif text-[15px] text-[#14111E] truncate">{p.productName || p.name}</p>
                    <p className="text-[13px] text-[#7B6D63]">Returned Qty: {p.quantity || 1}</p>
                  </div>
                  {Number(p.price || 0) > 0 && (
                    <span className="font-semibold text-[#14111E] shrink-0">
                      {formatINR(Number(p.price) * Number(p.quantity || 1))}
                    </span>
                  )}
                </div>
              ))}
            </div>
            <div className="p-3.5 rounded-xl bg-[#F6F2EC] border border-[#E5D7C5] text-[13px] space-y-1">
              <p><strong>Reason:</strong> {item.reason}</p>
              {item.description && <p className="text-[#4A3E3D]">{item.description}</p>}
            </div>
          </section>

          {/* Logistics / Return AWB & Original vs Return Info */}
          <section className="space-y-3">
            <h3 className="text-[14px] font-semibold uppercase tracking-wider text-[#7B6D63] flex items-center gap-1.5">
              <Truck size={15} className="text-[#2e0e43]" aria-hidden="true" />
              {isRto ? "Return-to-Origin (RTO) Logistics" : "Return Pickup & Courier Details"}
            </h3>
            <div className="p-4 rounded-xl bg-[#FAF8F5] border border-[#E5D7C5] grid grid-cols-1 sm:grid-cols-3 gap-4 text-[13px]">
              <div>
                <span className="text-[12px] text-[#7B6D63] block">Courier Partner</span>
                <span className="font-semibold text-[#14111E]">{item.courierName || "Awaiting Courier Assignment"}</span>
              </div>
              {isRto && item.originalAwb && (
                <div>
                  <span className="text-[12px] text-[#7B6D63] block">Original Forward AWB</span>
                  <span className="font-mono font-semibold text-[#14111E]">{item.originalAwb}</span>
                </div>
              )}
              <div>
                <span className="text-[12px] text-[#7B6D63] block">Return AWB Number</span>
                <span className="font-mono font-semibold text-[#14111E]">{item.returnAwb || "Not assigned yet"}</span>
              </div>
              {item.trackingUrl && (
                <div className="flex items-end">
                  <a
                    href={item.trackingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#2e0e43] hover:underline"
                  >
                    <ExternalLink size={14} aria-hidden="true" /> Track Return Shipment
                  </a>
                </div>
              )}
            </div>
          </section>

          {/* Refund & Credit Note Details */}
          {(item.refundAmount !== null || (item.refunds && item.refunds.length > 0) || (item.creditNotes && item.creditNotes.length > 0)) && (
            <section className="space-y-3">
              <h3 className="text-[14px] font-semibold uppercase tracking-wider text-[#7B6D63] flex items-center gap-1.5">
                <CreditCard size={15} className="text-[#2e0e43]" aria-hidden="true" />
                Refund & Credit Note Documents
              </h3>
              <div className="space-y-2.5">
                {item.refunds?.map((rf) => (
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
                        {rf.completionDate ? ` · Completed ${formatDateIN(rf.completionDate)}` : ""}
                      </p>
                    </div>
                    <StatusBadge status={rf.status} />
                  </div>
                ))}

                {item.creditNotes?.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {item.creditNotes.map((cn) => (
                      <button
                        key={cn.id}
                        type="button"
                        onClick={() => generateCreditNotePDF(cn)}
                        className="h-10 px-4 rounded-xl bg-[#FAF3E8] border border-[#C8A97A] text-[#8B6B38] hover:bg-[#14111E] hover:text-white text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Download size={14} aria-hidden="true" />
                        <span>Credit Note {cn.creditNoteNumber} ({formatINR(cn.totalAmount)})</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Event-Driven Return Timeline (Only events that occurred) */}
          <section className="space-y-3">
            <h3 className="text-[14px] font-semibold uppercase tracking-wider text-[#7B6D63] flex items-center gap-1.5">
              <FileText size={15} className="text-[#2e0e43]" aria-hidden="true" />
              Return Timeline
            </h3>
            <ReturnTimeline events={item.timeline} rejectionReason={item.rejectionReason} />
          </section>
        </div>

        {/* Footer */}
        <div className="px-5 py-4 sm:px-6 bg-[#FAF8F5] border-t border-[#E5D7C5] flex flex-wrap items-center justify-between gap-3">
          {item.order && onOpenOrder ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenOrder(item.order);
              }}
              className="text-[13px] font-semibold text-[#2e0e43] hover:underline cursor-pointer"
            >
              View Original Order #{item.orderNumber} →
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-5 rounded-xl bg-[#2e0e43] hover:bg-[#1A0829] text-white text-[14px] font-semibold cursor-pointer transition-colors"
          >
            Close
          </button>
        </div>
      </motion.div>
    </div>
  );
};

export default ReturnDetailModal;
