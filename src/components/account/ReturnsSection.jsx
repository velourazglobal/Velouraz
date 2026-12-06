import React, { useState, useMemo } from "react";
import { Search, RotateCcw, ShieldCheck, Info } from "lucide-react";
import { Link } from "react-router-dom";
import { checkOrderEligibility } from "../../services/replacementService";
import { RETURN_FILTER_OPTIONS, formatDateIN } from "./accountHelpers";
import ReturnCard from "./ReturnCard";

const ReturnsSection = ({
  returnsList = [],
  orders = [],
  replacementRequests = [],
  loading = false,
  onSelectReturn,
  onRequestReturnForOrder,
}) => {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const eligibleDeliveredOrders = useMemo(() => {
    return orders.filter((o) => checkOrderEligibility(o, replacementRequests).eligible);
  }, [orders, replacementRequests]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return returnsList.filter((item) => {
      if (statusFilter !== "all" && item.filterBucket !== statusFilter) return false;
      if (q) {
        const hay = `${item.returnId} ${item.orderNumber} ${item.reason} ${item.primaryProduct?.productName || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [returnsList, search, statusFilter]);

  return (
    <div className="space-y-5">
      {/* Header & Controls Card */}
      <div className="bg-white rounded-2xl border border-[#D8CBBE]/60 p-4 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-[20px] sm:text-[22px] font-serif text-[#14111E] font-normal">
              Returns & Refunds
            </h2>
            <p className="text-[13px] sm:text-[14px] text-[#7B6D63] mt-0.5">
              Track customer-initiated returns, courier Return-to-Origin (RTO) shipments, refunds, and credit notes.
            </p>
          </div>
          <Link
            to="/return-policy"
            className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#2e0e43] hover:underline shrink-0"
          >
            <ShieldCheck size={15} aria-hidden="true" />
            <span>Read Return Policy</span>
          </Link>
        </div>

        {/* Search & Scrollable Filter Bar */}
        <div className="space-y-3 pt-1">
          <div className="relative">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#7B6D63]" aria-hidden="true" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by Return ID, Order #, Product, or Reason..."
              aria-label="Search returns"
              className="w-full h-11 pl-10 pr-4 rounded-xl bg-[#FAF8F5] border border-[#D8CBBE]/70 text-[14px] text-[#14111E] placeholder:text-[#7B6D63] outline-none focus:border-[#2e0e43] transition-colors"
            />
          </div>

          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1" role="tablist" aria-label="Filter returns by status">
            {RETURN_FILTER_OPTIONS.map((opt) => {
              const active = statusFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setStatusFilter(opt.id)}
                  className={`h-9 px-3.5 rounded-xl text-[13px] font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                    active
                      ? "bg-[#2e0e43] text-white"
                      : "bg-[#FAF8F5] text-[#7B6D63] border border-[#E5D7C5] hover:text-[#14111E]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Eligible Orders Prompt (only shown when customer has delivered orders eligible under return policy) */}
      {eligibleDeliveredOrders.length > 0 && onRequestReturnForOrder && (
        <div className="bg-[#FAF3E8] border border-[#C8A97A]/50 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-start gap-2.5 text-[13px] text-[#4A3E3D]">
            <Info size={16} className="text-[#8B6B38] shrink-0 mt-0.5" aria-hidden="true" />
            <p>
              <strong>Need to report a damaged, defective, or incorrect piece?</strong> Under our Return Policy (continuous unboxing video required), the delivered order(s) below are within the eligible return window:
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {eligibleDeliveredOrders.map((ord) => (
              <button
                key={ord.id}
                type="button"
                onClick={() => onRequestReturnForOrder(ord)}
                className="h-9 px-4 rounded-xl bg-white border border-[#C8A97A] text-[#2e0e43] hover:bg-[#2e0e43] hover:text-white text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RotateCcw size={13} aria-hidden="true" />
                <span>Request Return for #{ord.orderNumber || ord.id.slice(0, 8)} ({formatDateIN(ord.createdAt || ord.orderDate)})</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* List / Loading / Empty State */}
      {loading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading returns">
          {[1, 2].map((n) => (
            <div key={n} className="h-32 rounded-2xl bg-white border border-[#D8CBBE]/40 animate-pulse p-5" />
          ))}
        </div>
      ) : filtered.length > 0 ? (
        <div className="space-y-4">
          {filtered.map((item) => (
            <ReturnCard
              key={item.uid}
              item={item}
              onViewDetails={onSelectReturn}
            />
          ))}
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-[#D8CBBE]/60 p-10 sm:p-14 text-center space-y-3">
          <RotateCcw size={36} className="mx-auto text-[#C8A97A]" aria-hidden="true" />
          <h3 className="text-[18px] font-serif text-[#14111E]">
            {returnsList.length === 0 ? "You haven't returned any products yet." : "No matching return records found."}
          </h3>
          <p className="text-[14px] text-[#7B6D63] max-w-md mx-auto">
            {returnsList.length === 0
              ? "When you request a return for a delivered order or if an undelivered shipment returns to origin (RTO), full status and refund tracking will appear here."
              : "Try clearing your search filter or switching to All Returns."}
          </p>
          {statusFilter !== "all" || search ? (
            <button
              type="button"
              onClick={() => {
                setStatusFilter("all");
                setSearch("");
              }}
              className="h-10 px-5 rounded-xl bg-[#2e0e43] text-white text-[14px] font-semibold cursor-pointer"
            >
              Reset Filters
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
};

export default ReturnsSection;
