import React from "react";
import { Link } from "react-router-dom";
import { Crown, Heart, ShoppingBag } from "lucide-react";

const ProfileHeaderCard = ({
  displayName,
  email,
  wishlistCount = 0,
  cartCount = 0,
  tierLabel = "Velouraz Privé Member",
}) => {
  const initial = (displayName || email || "V").trim().charAt(0).toUpperCase();

  return (
    <section
      aria-label="Customer Profile Summary"
      className="bg-[#180826] rounded-2xl p-4 sm:p-6 text-white shadow-md border border-[#C8A97A]/25"
    >
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        {/* Left: Avatar & Identity */}
        <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
          <div
            aria-hidden="true"
            className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-[#2e0e43] border border-[#C8A97A] flex items-center justify-center text-white text-xl sm:text-2xl font-serif font-semibold shrink-0"
          >
            {initial}
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-1.5 text-[12px] tracking-[0.16em] uppercase font-semibold text-[#C8A97A]">
              <Crown size={12} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{tierLabel}</span>
            </div>
            <h1 className="text-[20px] sm:text-[26px] font-serif font-normal text-white leading-tight truncate">
              {displayName || "Valued Client"}
            </h1>
            {email && (
              <p className="text-[13px] sm:text-[14px] text-white/70 truncate font-sans">
                {email}
              </p>
            )}
          </div>
        </div>

        {/* Right: Quick Access Pills (Wishlist & Bag) */}
        <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
          <Link
            to="/wishlist"
            className="flex-1 md:flex-none h-10 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-[13px] sm:text-[14px] font-semibold text-white flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <Heart size={15} className="text-[#C8A97A] shrink-0" aria-hidden="true" />
            <span>Wishlist{wishlistCount > 0 ? ` (${wishlistCount})` : ""}</span>
          </Link>
          <Link
            to="/cart"
            className="flex-1 md:flex-none h-10 px-4 rounded-xl bg-[#2e0e43] hover:bg-[#421660] border border-[#C8A97A]/35 text-[13px] sm:text-[14px] font-semibold text-white flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <ShoppingBag size={15} className="text-[#C8A97A] shrink-0" aria-hidden="true" />
            <span>Bag{cartCount > 0 ? ` (${cartCount})` : ""}</span>
          </Link>
        </div>
      </div>
    </section>
  );
};

export default ProfileHeaderCard;
