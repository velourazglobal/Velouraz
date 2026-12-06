import React, { useState, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  LayoutGrid,
  Package,
  RotateCcw,
  MapPin,
  FileText,
  Heart,
  Settings,
  LogOut,
} from "lucide-react";
import { collection, query, where, getDocs } from "firebase/firestore";
import { db } from "../Firebase";
import { buildUnifiedCustomerReturns } from "./accountHelpers";

const isPaidOrConfirmed = (o) => {
  if (!o) return false;
  const p = String(o.paymentStatus || "").toUpperCase();
  if (["PAID", "SUCCESS", "CAPTURED", "REFUNDED", "PARTIALLY REFUNDED", "VOIDED"].includes(p)) return true;
  const st = String(o.orderStatus || o.status || "").toLowerCase();
  return Boolean(st && st !== "pending" && st !== "failed");
};

const AccountDrawerSection = ({
  user,
  wishlistCount = 0,
  isOpen = false,
  onClose,
  onLogout,
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [ordersCount, setOrdersCount] = useState(0);
  const [returnsCount, setReturnsCount] = useState(0);

  const searchParams = new URLSearchParams(location.search);
  const activeAccountTab = location.pathname.startsWith("/orders")
    ? "orders"
    : location.pathname.startsWith("/wishlist")
    ? "wishlist"
    : location.pathname.startsWith("/account")
    ? searchParams.get("tab") || "dashboard"
    : "";

  useEffect(() => {
    if (!isOpen || !user?.uid) return;
    let cancelled = false;

    const loadCounts = async () => {
      try {
        const orderMap = new Map();
        const qUid = query(collection(db, "orders"), where("userId", "==", user.uid));
        const sUid = await getDocs(qUid);
        sUid.docs.forEach((d) => orderMap.set(d.id, { ...d.data(), id: d.id }));

        if (user.email) {
          const cleanEmail = user.email.trim().toLowerCase();
          const qEmail = query(collection(db, "orders"), where("email", "==", cleanEmail));
          const sEmail = await getDocs(qEmail);
          sEmail.docs.forEach((d) => orderMap.set(d.id, { ...d.data(), id: d.id }));
        }

        const userOrders = Array.from(orderMap.values()).filter(isPaidOrConfirmed);

        const repMap = new Map();
        const qRepUid = query(collection(db, "replacementRequests"), where("customerId", "==", user.uid));
        const sRepUid = await getDocs(qRepUid).catch(() => ({ docs: [] }));
        sRepUid.docs.forEach((d) => repMap.set(d.id, { ...d.data(), id: d.id }));

        if (user.email) {
          const cleanEmail = user.email.trim().toLowerCase();
          const qRepEmail = query(collection(db, "replacementRequests"), where("customerEmail", "==", cleanEmail));
          const sRepEmail = await getDocs(qRepEmail).catch(() => ({ docs: [] }));
          sRepEmail.docs.forEach((d) => repMap.set(d.id, { ...d.data(), id: d.id }));
        }

        const unifiedReturns = buildUnifiedCustomerReturns(
          userOrders,
          Array.from(repMap.values()),
          [],
          []
        );

        if (!cancelled) {
          setOrdersCount(userOrders.length);
          setReturnsCount(unifiedReturns.length);
        }
      } catch {
        // fail gracefully without blocking drawer
      }
    };

    loadCounts();
    return () => {
      cancelled = true;
    };
  }, [isOpen, user?.uid, user?.email]);

  if (!user) return null;

  const displayName = user.displayName || user.email?.split("@")[0] || "Valued Client";
  const initial = displayName.charAt(0).toUpperCase();

  const items = [
    { id: "dashboard", label: "Dashboard", icon: LayoutGrid, to: "/account?tab=dashboard" },
    { id: "orders", label: "Order History", icon: Package, to: "/account?tab=orders", badge: ordersCount },
    { id: "returns", label: "Returns & Refunds", icon: RotateCcw, to: "/account?tab=returns", badge: returnsCount },
    { id: "addresses", label: "Saved Addresses", icon: MapPin, to: "/account?tab=addresses" },
    { id: "invoices", label: "Invoices & Receipts", icon: FileText, to: "/account?tab=invoices" },
    { id: "wishlist", label: "Wishlist", icon: Heart, to: "/wishlist", badge: wishlistCount },
    { id: "profile", label: "Account Settings", icon: Settings, to: "/account?tab=profile" },
  ];

  const handleGo = (to) => {
    onClose();
    navigate(to);
  };

  return (
    <div className="mb-4 pb-4 border-b border-[#C8A97A]/25 space-y-3" aria-label="Account Navigation">
      {/* Compact Profile Info inside Drawer */}
      <div className="flex items-center gap-3 p-3 rounded-xl bg-white/[0.06] border border-[#C8A97A]/25">
        <div
          aria-hidden="true"
          className="w-10 h-10 rounded-xl bg-[#2e0e43] border border-[#C8A97A] flex items-center justify-center text-white text-[16px] font-serif font-semibold shrink-0"
        >
          {initial}
        </div>
        <div className="min-w-0">
          <p className="text-[14px] font-semibold text-white truncate">{displayName}</p>
          {user.email && (
            <p className="text-[12px] text-white/65 truncate">{user.email}</p>
          )}
        </div>
      </div>

      {/* Account Links */}
      <nav aria-label="My Account Menu" className="space-y-1">
        {items.map((item) => {
          const Icon = item.icon;
          const active = activeAccountTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleGo(item.to)}
              aria-current={active ? "page" : undefined}
              className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-[14px] font-medium transition-colors cursor-pointer ${
                active
                  ? "bg-[#2e0e43] text-white border border-[#C8A97A]/40"
                  : "text-white/90 hover:bg-white/[0.07]"
              }`}
            >
              <span className="flex items-center gap-3">
                <Icon
                  size={17}
                  aria-hidden="true"
                  className={active ? "text-[#C8A97A] shrink-0" : "text-[#C8A97A]/80 shrink-0"}
                />
                <span>{item.label}</span>
              </span>
              {item.badge > 0 && (
                <span className="text-[12px] px-2 py-0.5 rounded-full bg-[#C8A97A]/20 text-[#F0D5A8] font-semibold">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}

        <button
          type="button"
          onClick={async () => {
            onClose();
            if (onLogout) await onLogout();
          }}
          className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[14px] font-medium text-rose-300 hover:bg-rose-500/15 transition-colors cursor-pointer"
        >
          <LogOut size={17} aria-hidden="true" className="shrink-0" />
          <span>Sign Out</span>
        </button>
      </nav>
    </div>
  );
};

export default AccountDrawerSection;
