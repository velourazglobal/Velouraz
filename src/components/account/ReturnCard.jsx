import React from "react";
import { Eye, Truck } from "lucide-react";
import { getThumbnailUrl, handleImageError } from "../../config/cloudinary";
import { formatDateIN } from "./accountHelpers";
import StatusBadge from "./StatusBadge";

const ReturnCard = ({ item, onViewDetails }) => {
  const isRto = item.kind === "COURIER_RTO";
  const thumb = item.primaryProduct?.image || "/img/jewellery/j.png";
  const title = item.primaryProduct?.productName || item.primaryProduct?.name || "Velouraz Jewellery";

  return (
    <article className="bg-white rounded-2xl border border-[#D8CBBE]/60 p-4 sm:p-5 shadow-xs hover:border-[#C8A97A] transition-colors space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#F0E8DE]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[14px] font-bold font-mono text-[#14111E]">
            #{item.returnId}
          </span>
          <span className="text-[12px] sm:text-[13px] text-[#7B6D63]">
            Order <strong className="font-mono text-[#2A2623]">#{item.orderNumber}</strong> · {formatDateIN(item.requestDate)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge
            status={item.statusLabel}
            kind={isRto ? "rto" : "return"}
          />
          {isRto && (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-orange-50 text-orange-800 border border-orange-200 text-[12px] font-medium">
              <Truck size={11} aria-hidden="true" />
              Courier RTO
            </span>
          )}
          {item.refundStatus && item.refundStatus !== "Not Applicable" && (
            <StatusBadge status={item.refundStatus} prefix="Refund" />
          )}
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <img
            src={getThumbnailUrl(thumb, 160)}
            alt={title}
            loading="lazy"
            decoding="async"
            onError={(e) => handleImageError(e, thumb)}
            className="w-14 h-16 sm:w-16 sm:h-18 rounded-xl object-cover border border-[#E5D7C5] bg-[#FAF8F5] shrink-0"
          />
          <div className="min-w-0 space-y-1">
            <h3 className="text-[15px] sm:text-[16px] font-serif font-medium text-[#14111E] truncate">
              {title}
            </h3>
            <p className="text-[13px] text-[#7B6D63]">
              Returned Qty: <strong className="text-[#2A2623]">{item.returnedQuantity}</strong>
            </p>
            <p className="text-[13px] text-[#4A3E3D] truncate">
              Reason: {item.reason}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-[#F0E8DE]">
          <button
            type="button"
            onClick={() => onViewDetails(item)}
            className="w-full sm:w-auto h-9 px-4 rounded-xl bg-[#2e0e43] hover:bg-[#1A0829] text-white text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Eye size={14} aria-hidden="true" />
            <span>View Details</span>
          </button>
        </div>
      </div>
    </article>
  );
};

export default ReturnCard;
