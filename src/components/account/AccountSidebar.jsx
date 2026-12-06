import React from "react";
import {
  LayoutGrid,
  Package,
  RotateCcw,
  MapPin,
  FileText,
  Settings,
  LogOut,
} from "lucide-react";

export const getAccountNavItems = ({
  ordersCount = 0,
  returnsCount = 0,
  addressesCount = 0,
  wishlistCount = 0,
  includeWishlist = false,
}) => {
  const items = [
    { id: "dashboard", label: "Dashboard", icon: LayoutGrid },
    { id: "orders", label: "Order History", icon: Package, badge: ordersCount },
    { id: "returns", label: "Returns & Refunds", icon: RotateCcw, badge: returnsCount },
    { id: "addresses", label: "Saved Addresses", icon: MapPin, badge: addressesCount },
    { id: "invoices", label: "Invoices & Receipts", icon: FileText },
  ];
  if (includeWishlist) {
    items.push({ id: "wishlist", label: "Wishlist", icon: null, href: "/wishlist", badge: wishlistCount });
  }
  items.push({ id: "profile", label: "Account Settings", icon: Settings });
  return items;
};

const AccountSidebar = ({
  activeTab,
  onSelectTab,
  onSignOut,
  ordersCount = 0,
  returnsCount = 0,
  addressesCount = 0,
}) => {
  const navItems = getAccountNavItems({ ordersCount, returnsCount, addressesCount });

  return (
    <aside aria-label="Account Sidebar Navigation" className="hidden lg:block lg:col-span-3">
      <div className="bg-white rounded-2xl border border-[#D8CBBE]/50 p-3 shadow-xs sticky top-36 space-y-1">
        <div className="px-3 py-2 border-b border-[#D8CBBE]/30 mb-1.5">
          <p className="text-[12px] uppercase tracking-[0.2em] font-bold text-[#7B6D63]">
            Account Menu
          </p>
        </div>

        <nav className="space-y-1" aria-label="Customer Account Sections">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={active ? "page" : undefined}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-[14px] font-semibold transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2e0e43] ${
                  active
                    ? "bg-[#2e0e43] text-white shadow-xs"
                    : "text-[#2A2623] hover:bg-[#FDFAF5] hover:text-[#2e0e43]"
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon
                    size={17}
                    aria-hidden="true"
                    className={active ? "text-[#C8A97A] shrink-0" : "text-[#2e0e43] shrink-0"}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge > 0 && (
                  <span
                    className={`text-[12px] px-2 py-0.5 rounded-full font-semibold shrink-0 ${
                      active ? "bg-white/20 text-white" : "bg-[#F3ECE1] text-[#2e0e43]"
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="pt-2 mt-2 border-t border-[#D8CBBE]/30">
          <button
            type="button"
            onClick={onSignOut}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[14px] font-semibold text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-600"
          >
            <LogOut size={17} aria-hidden="true" className="shrink-0" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>
    </aside>
  );
};

export default AccountSidebar;
