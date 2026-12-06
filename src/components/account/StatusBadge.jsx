import React from "react";

const TONE_MAP = {
  success: "bg-emerald-50 text-emerald-800 border-emerald-200",
  info: "bg-sky-50 text-sky-800 border-sky-200",
  warning: "bg-amber-50 text-amber-800 border-amber-200",
  danger: "bg-rose-50 text-rose-800 border-rose-200",
  plum: "bg-[#2e0e43]/10 text-[#2e0e43] border-[#2e0e43]/20",
  rto: "bg-orange-50 text-orange-900 border-orange-200",
  neutral: "bg-stone-100 text-stone-700 border-stone-200",
};

function inferTone(status = "", kind = "") {
  const s = String(status || "").toLowerCase();
  if (kind === "rto" || s.includes("rto") || s.includes("delivery failed") || s.includes("undelivered")) return "rto";
  if (["delivered", "paid", "successful", "completed", "approved", "qc passed", "restored", "replacement_delivered"].some((k) => s.includes(k))) {
    return "success";
  }
  if (["cancel", "rejected", "failed", "damaged", "voided"].some((k) => s.includes(k))) {
    return "danger";
  }
  if (["shipped", "in transit", "out for delivery", "picked up", "processing", "scheduled", "dispatched", "under_review"].some((k) => s.includes(k))) {
    return "info";
  }
  if (["pending", "requested", "inspection", "initiated"].some((k) => s.includes(k))) {
    return "warning";
  }
  if (["confirmed", "packed", "ready"].some((k) => s.includes(k))) {
    return "plum";
  }
  return "neutral";
}

const StatusBadge = ({ status, label, prefix = "", kind = "", className = "" }) => {
  const display = label || status || "—";
  const tone = TONE_MAP[inferTone(status || display, kind)] || TONE_MAP.neutral;

  return (
    <span
      role="status"
      aria-label={`${prefix ? prefix + ": " : ""}${display}`}
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[12px] font-semibold tracking-wide whitespace-nowrap ${tone} ${className}`}
    >
      {prefix ? <span className="opacity-75 font-normal">{prefix}:</span> : null}
      <span>{display}</span>
    </span>
  );
};

export default StatusBadge;
