import React from "react";
import { ORDER_STATUSES } from "../../../utils/orderLifecycle";

export { ORDER_STATUSES };

export const statusBadgeClasses = (status) => {
  const s = String(status || "").trim().toLowerCase();
  switch (s) {
    case "order placed":
    case "pending":
    case "not shipped":
    case "not issued":
    case "not applicable":
      return "bg-slate-100 text-slate-800 border-slate-300";
    case "confirmed":
    case "order confirmed":
    case "paid":
    case "cod collected":
    case "successful":
    case "restored":
    case "issued":
    case "qc passed":
    case "return completed":
      return "bg-emerald-50 text-emerald-800 border-emerald-300 font-semibold";
    case "processing":
    case "label generated":
    case "manifested":
      return "bg-blue-50 text-blue-800 border-blue-300";
    case "packed":
    case "ready to ship":
    case "picked up":
      return "bg-purple-50 text-purple-800 border-purple-300";
    case "shipped":
    case "dispatched":
      return "bg-sky-50 text-sky-800 border-sky-300";
    case "in transit":
    case "rto in transit":
    case "partially issued":
    case "partially restored":
      return "bg-indigo-50 text-indigo-800 border-indigo-300";
    case "out for delivery":
    case "cancellation requested":
    case "return qc pending":
    case "qc pending":
    case "pending physical return":
    case "cod pending":
      return "bg-amber-50 text-amber-900 border-amber-300";
    case "delivered":
    case "returned to seller":
      return "bg-teal-50 text-teal-900 border-teal-300 font-bold";
    case "cancelled":
    case "canceled":
    case "failed":
    case "delivery failed":
    case "ndr / delivery failed":
    case "qc failed - damaged":
    case "damaged - not restored":
    case "voided":
    case "reversed":
      return "bg-rose-50 text-rose-800 border-rose-300";
    case "return requested":
    case "return initiated":
    case "rto initiated":
    case "amended":
      return "bg-orange-50 text-orange-800 border-orange-300";
    case "returned":
      return "bg-stone-100 text-stone-700 border-stone-300";

    // Stock statuses
    case "in stock":
      return "bg-emerald-50 text-emerald-700 border-emerald-100";
    case "low stock":
      return "bg-amber-50 text-amber-700 border-amber-100";
    case "out of stock":
      return "bg-rose-50 text-rose-700 border-rose-100";

    default:
      return "bg-slate-50 text-slate-700 border-slate-200";
  }
};
