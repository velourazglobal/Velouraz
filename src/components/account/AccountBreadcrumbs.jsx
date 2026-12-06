import React from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ChevronRight } from "lucide-react";

/**
 * Accessible, single-line responsive breadcrumb used across all Customer Account,
 * Order History, Order Details, and Returns & Refunds screens.
 */
const AccountBreadcrumbs = ({ items = [], onBack, backLabel = "Back" }) => {
  return (
    <div className="w-full flex items-center justify-between gap-3 py-1">
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          aria-label={`Go ${backLabel.toLowerCase()}`}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white border border-[#D8CBBE]/70 text-[#2A2623] hover:bg-[#2e0e43] hover:text-white hover:border-[#2e0e43] transition-colors text-[13px] font-semibold shrink-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2e0e43]"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>{backLabel}</span>
        </button>
      ) : null}

      <nav
        aria-label="Breadcrumb"
        className="flex-1 min-w-0 overflow-x-auto no-scrollbar"
      >
        <ol className="flex items-center gap-1.5 sm:gap-2 whitespace-nowrap text-[13px] text-[#7B6D63] font-sans">
          {items.map((item, idx) => {
            const isLast = idx === items.length - 1 || item.active;
            return (
              <li key={`${item.label}-${idx}`} className="inline-flex items-center gap-1.5 sm:gap-2 shrink-0">
                {idx > 0 && (
                  <ChevronRight
                    size={13}
                    className="text-[#C8A97A] shrink-0"
                    aria-hidden="true"
                  />
                )}
                {isLast ? (
                  <span
                    aria-current="page"
                    className="font-semibold text-[#2e0e43]"
                  >
                    {item.label}
                  </span>
                ) : item.onClick ? (
                  <button
                    type="button"
                    onClick={item.onClick}
                    className="hover:text-[#2e0e43] transition-colors cursor-pointer font-medium focus:outline-none focus-visible:underline"
                  >
                    {item.label}
                  </button>
                ) : (
                  <Link
                    to={item.href || "/"}
                    className="hover:text-[#2e0e43] transition-colors font-medium focus:outline-none focus-visible:underline"
                  >
                    {item.label}
                  </Link>
                )}
              </li>
            );
          })}
        </ol>
      </nav>
    </div>
  );
};

export default AccountBreadcrumbs;
