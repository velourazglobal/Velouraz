import React from "react";
import { Truck, Eye, RotateCcw } from "lucide-react";
import { getThumbnailUrl, handleImageError } from "../../config/cloudinary";
import { formatDateIN, formatINR } from "./accountHelpers";
import StatusBadge from "./StatusBadge";

const OrderCard = ({
  order,
  classification,
  onViewDetails,
  onTrackOrder,
  onRequestReturn,
}) => {
  const orderNum = order.orderNumber || order.orderId || order.id;
  const items = Array.isArray(order.items) ? order.items : [];
  const firstItem = items[0] || { name: "Velouraz Jewellery", quantity: 1, image: "/img/jewellery/j.png" };
  const totalQty = items.reduce((s, it) => s + Number(it.quantity || 1), 0) || 1;
  const extraCount = items.length > 1 ? items.length - 1 : 0;

  const { lifecycle, hasCustomerReturn, hasRto } = classification;
  const hasAwb = Boolean(order.shipping?.awbCode || order.trackingNumber);

  return (
    <article className="bg-white rounded-2xl border border-[#D8CBBE]/60 p-4 sm:p-5 shadow-xs hover:border-[#C8A97A] transition-colors space-y-4">
      {/* Top Meta Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#F0E8DE]">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="text-[14px] font-bold font-mono text-[#14111E]">
            #{orderNum}
          </span>
          <span className="text-[12px] sm:text-[13px] text-[#7B6D63]">
            • {formatDateIN(order.createdAt || order.orderDate)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={lifecycle.orderStatus} />
          <StatusBadge status={lifecycle.paymentStatus} prefix="Pay" />
          {hasRto && (
            <StatusBadge
              status={lifecycle.returnStatus !== "None" ? lifecycle.returnStatus : "RTO"}
              prefix="RTO"
              kind="rto"
            />
          )}
          {hasCustomerReturn && !hasRto && (
            <StatusBadge
              status={order.replacementStatus || "Return Requested"}
              prefix="Return"
            />
          )}
        </div>
      </div>

      {/* Product + Amount Content: Vertical on mobile, Horizontal on desktop */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <img
            src={getThumbnailUrl(firstItem.image || firstItem.primaryImage || "/img/jewellery/j.png", 160)}
            alt={firstItem.name || "Jewellery item"}
            loading="lazy"
            decoding="async"
            onError={(e) => handleImageError(e, firstItem.image)}
            className="w-14 h-16 sm:w-16 sm:h-18 rounded-xl object-cover border border-[#E5D7C5] bg-[#FAF8F5] shrink-0"
          />
          <div className="min-w-0 space-y-1">
            <h3 className="text-[15px] sm:text-[16px] font-serif font-medium text-[#14111E] truncate">
              {firstItem.name || "Velouraz Creation"}
            </h3>
            <p className="text-[13px] text-[#7B6D63]">
              Qty: <strong className="text-[#2A2623]">{totalQty}</strong>
              {extraCount > 0 ? ` (${extraCount} other item${extraCount > 1 ? "s" : ""})` : ""}
            </p>
            {order.cancellationRequest?.status === "Pending" && (
              <p className="text-[12px] font-medium text-rose-700">
                Cancellation request under review ({order.cancellationRequest.reason})
              </p>
            )}
          </div>
        </div>

        <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-[#F0E8DE] shrink-0">
          <div className="sm:text-right">
            <span className="text-[12px] text-[#7B6D63] block">Total Amount</span>
            <span className="text-[16px] sm:text-[18px] font-semibold text-[#14111E]">
              {formatINR(order.totalAmount || order.total || 0)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasAwb && onTrackOrder && (
              <button
                type="button"
                onClick={() => onTrackOrder(order)}
                className="h-9 px-3.5 rounded-xl border border-[#D8CBBE] bg-[#FAF8F5] text-[#2A2623] hover:bg-[#14111E] hover:text-white text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Truck size={14} aria-hidden="true" />
                <span>Track</span>
              </button>
            )}

            {onRequestReturn && (
              <button
                type="button"
                onClick={() => onRequestReturn(order)}
                className="h-9 px-3.5 rounded-xl border border-[#C8A97A] bg-[#FAF3E8] text-[#8B6B38] hover:bg-[#14111E] hover:text-white text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RotateCcw size={14} aria-hidden="true" />
                <span>Return</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onViewDetails(order)}
              className="h-9 px-4 rounded-xl bg-[#2e0e43] hover:bg-[#1A0829] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Eye size={14} aria-hidden="true" />
              <span>View Details</span>
            </button>
          </div>
        </div>
      </div>
    </article>
  );
};

export default OrderCard;
