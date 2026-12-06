import React from "react";
import { CheckCircle2, XCircle, Clock } from "lucide-react";
import { formatDateIN } from "./accountHelpers";

/**
 * Renders ONLY events that have actually occurred in chronological order.
 * Never renders unreached future milestones as completed.
 */
const ReturnTimeline = ({ events = [], rejectionReason = "" }) => {
  if ((!Array.isArray(events) || events.length === 0) && !rejectionReason) {
    return (
      <div className="p-4 rounded-xl bg-[#FAF8F5] border border-[#E5D7C5] text-[13px] text-[#7B6D63]">
        No return activity recorded yet. Status updates will appear here as our team processes your request.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {rejectionReason && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 flex items-start gap-2.5 text-[13px]"
        >
          <XCircle size={17} className="text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-semibold">Return Request Declined</p>
            <p className="mt-0.5 text-rose-800">{rejectionReason}</p>
          </div>
        </div>
      )}

      {events.length > 0 && (
        <ol className="relative pl-6 space-y-4 before:absolute before:left-2.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-[#E5D7C5]">
          {events.map((ev, idx) => {
            const stLower = String(ev.status || ev.title || "").toLowerCase();
            const isRejected = stLower.includes("reject") || stLower.includes("fail") || stLower.includes("cancel");

            return (
              <li key={`${ev.status || "ev"}-${idx}`} className="relative">
                <span
                  aria-hidden="true"
                  className={`absolute -left-[22px] top-1 w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                    isRejected
                      ? "bg-rose-600 border-rose-200 text-white"
                      : "bg-[#2e0e43] border-[#C8A97A] text-white"
                  }`}
                >
                  {isRejected ? <XCircle size={9} /> : <CheckCircle2 size={9} />}
                </span>

                <div className="p-3.5 rounded-xl bg-[#FAF8F5] border border-[#E5D7C5]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[14px] font-semibold text-[#14111E]">
                      {ev.title || ev.status}
                    </p>
                    {ev.timestamp && (
                      <span className="text-[12px] text-[#7B6D63] inline-flex items-center gap-1">
                        <Clock size={11} aria-hidden="true" />
                        {formatDateIN(ev.timestamp, true)}
                      </span>
                    )}
                  </div>
                  {ev.description && (
                    <p className="text-[13px] text-[#4A3E3D] mt-1 leading-relaxed">
                      {ev.description}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
};

export default ReturnTimeline;
