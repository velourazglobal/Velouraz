import React, { useState, useEffect, useMemo } from "react";
import { useAuth } from "../components/useAuth";
import { db, auth } from "../components/Firebase";
import { updateProfile } from "firebase/auth";
import {
  doc,
  getDoc,
  setDoc,
  collection,
  getDocs,
  onSnapshot,
  query,
  where,
  serverTimestamp,
} from "firebase/firestore";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  Package,
  MapPin,
  Crown,
  ArrowRight,
  FileText,
  Search,
  Plus,
  Edit2,
  Trash2,
  CheckCircle2,
  Printer,
  X,
  ShieldCheck,
  RotateCcw,
  ShoppingBag,
  Check,
  Download,
} from "lucide-react";

import { generateInvoicePDF } from "../utils/invoice";
import { generateCreditNotePDF } from "../utils/creditNotePdf";
import { syncUserGuestOrders } from "../services/otpService";
import {
  listenToCustomerReplacements,
  checkOrderEligibility,
} from "../services/replacementService";
import { fetchCreditNotes, fetchRefunds } from "../services/lifecycleService";
import ReplacementRequestModal from "../components/ReplacementRequestModal";
import { CustomerCancellationModal } from "../components/CustomerOrderLifecycleModal";
import AccountBreadcrumbs from "../components/account/AccountBreadcrumbs";
import ProfileHeaderCard from "../components/account/ProfileHeaderCard";
import AccountSidebar from "../components/account/AccountSidebar";
import OrderCard from "../components/account/OrderCard";
import ReturnCard from "../components/account/ReturnCard";
import ReturnsSection from "../components/account/ReturnsSection";
import ReturnDetailModal from "../components/account/ReturnDetailModal";
import OrderDetailsModal from "../components/account/OrderDetailsModal";
import StatusBadge from "../components/account/StatusBadge";
import {
  classifyOrderTab,
  buildUnifiedCustomerReturns,
  formatDateIN,
  formatINR,
  parseDateMs,
} from "../components/account/accountHelpers";
import useSEO from "../hooks/useSEO";

const VALID_TABS = new Set(["dashboard", "orders", "returns", "addresses", "invoices", "profile"]);

const isConfirmedOrPaidOrder = (order) => {
  if (!order) return false;
  const payStatus = String(order.paymentStatus || "").trim().toUpperCase();
  if (["PAID", "SUCCESS", "CAPTURED", "REFUNDED", "PARTIALLY REFUNDED", "VOIDED", "COD COLLECTED"].includes(payStatus)) {
    return true;
  }
  const ordStatus = String(order.orderStatus || order.status || "").trim().toLowerCase();
  return Boolean(ordStatus && ordStatus !== "pending" && ordStatus !== "failed");
};

const TAB_LABELS = {
  dashboard: "Dashboard",
  orders: "Order History",
  returns: "Returns & Refunds",
  addresses: "Saved Addresses",
  invoices: "Invoices & Receipts",
  profile: "Account Settings",
};

const ORDER_HISTORY_TABS = [
  { id: "all", label: "All Orders" },
  { id: "active", label: "Active" },
  { id: "delivered", label: "Delivered" },
  { id: "cancelled", label: "Cancelled" },
  { id: "returns", label: "Returns" },
];

const Account = () => {
  useSEO({
    title: "My Account",
    description: "Manage your Velouraz orders, saved addresses, and account profile.",
    canonical: "/account",
    noIndex: true,
  });
  const { user, loading: authLoading, logout, deleteAccount, changePassword } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialTab = searchParams.get("tab");
  const [activeTab, setActiveTabState] = useState(
    initialTab && VALID_TABS.has(initialTab) ? initialTab : "dashboard"
  );

  // Sync URL query param -> tab when navigating from Hamburger Drawer
  useEffect(() => {
    const paramTab = searchParams.get("tab");
    if (paramTab && VALID_TABS.has(paramTab)) {
      setActiveTabState(paramTab);
    } else if (!paramTab) {
      setActiveTabState("dashboard");
    }
  }, [searchParams]);

  const setActiveTab = (nextTab) => {
    const safe = VALID_TABS.has(nextTab) ? nextTab : "dashboard";
    setActiveTabState(safe);
    setSearchParams(safe === "dashboard" ? {} : { tab: safe });
  };

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [userData, setUserData] = useState(null);
  const [orders, setOrders] = useState([]);
  const [replacementRequests, setReplacementRequests] = useState([]);
  const [customerCreditNotes, setCustomerCreditNotes] = useState([]);
  const [customerRefunds, setCustomerRefunds] = useState([]);

  // Order History Filter State
  const [orderTabFilter, setOrderTabFilter] = useState("all");
  const [orderSearch, setOrderSearch] = useState("");

  // Modals
  const [detailsModalOrder, setDetailsModalOrder] = useState(null);
  const [selectedReturnItem, setSelectedReturnItem] = useState(null);
  const [cancelModalOrder, setCancelModalOrder] = useState(null);
  const [returnModalOrder, setReturnModalOrder] = useState(null);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [invoiceOrder, setInvoiceOrder] = useState(null);

  const [cartCount, setCartCount] = useState(0);
  const [wishlistCount, setWishlistCount] = useState(0);

  // Address State
  const [addresses, setAddresses] = useState([]);
  const [showAddressModal, setShowAddressModal] = useState(false);
  const [editingAddrIndex, setEditingAddrIndex] = useState(null);
  const [addrForm, setAddrForm] = useState({
    type: "Home",
    name: "",
    phone: "",
    address: "",
    city: "",
    state: "",
    pincode: "",
    isDefault: false,
  });

  // Profile Edit State
  const [profileForm, setProfileForm] = useState({ displayName: "", phone: "", email: "" });
  const [profileUpdating, setProfileUpdating] = useState(false);
  const [profileMessage, setProfileMessage] = useState("");

  // Change Password State
  const [passForm, setPassForm] = useState({ newPassword: "", confirmPassword: "" });
  const [passLoading, setPassLoading] = useState(false);
  const [passMessage, setPassMessage] = useState("");
  const [passError, setPassError] = useState("");
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // Load Profile, Addresses, Cart & Wishlist counts
  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      navigate("/login");
      return;
    }

    const loadProfileData = async () => {
      setLoading(true);
      setLoadError("");
      try {
        const userRef = doc(db, "users", user.uid);
        const userSnap = await getDoc(userRef);
        if (userSnap.exists()) {
          const d = userSnap.data();
          setUserData(d);
          setProfileForm({
            displayName: d.displayName || user.displayName || "",
            phone: d.phone || d.phoneNumber || "",
            email: d.email || user.email || "",
          });
          const savedAddrs = d.savedAddresses || [];
          if (savedAddrs.length === 0 && d.defaultAddress) {
            savedAddrs.push({ ...d.defaultAddress, isDefault: true, type: "Home" });
          }
          setAddresses(savedAddrs);
        } else {
          setProfileForm({
            displayName: user.displayName || "",
            phone: "",
            email: user.email || "",
          });
        }
      } catch (err) {
        console.error("Error loading profile:", err);
        setLoadError("Unable to load your profile right now. Please try again.");
      } finally {
        setLoading(false);
      }

      try {
        const [cartSnap, wishlistSnap] = await Promise.all([
          getDocs(collection(db, "users", user.uid, "cart")),
          getDocs(collection(db, "users", user.uid, "wishlist")),
        ]);
        setCartCount(cartSnap.size);
        setWishlistCount(wishlistSnap.size);
      } catch {
        // non-blocking
      }
    };

    loadProfileData();
  }, [user, authLoading, navigate]);

  // Real-time Orders + Replacements + Scoped Credit Notes & Refunds
  useEffect(() => {
    if (authLoading || !user) return undefined;

    const cleanEmail = (user.email || "").trim().toLowerCase();
    if (user.uid && cleanEmail) {
      syncUserGuestOrders(user.uid, cleanEmail).catch(() => {});
    }

    const ordersRef = collection(db, "orders");
    let mapUserId = new Map();
    let mapEmail = new Map();
    let mapShippingEmail = new Map();
    const reconciledIds = new Set();

    const combineAndUpdate = () => {
      const mergedMap = new Map([...mapUserId, ...mapEmail, ...mapShippingEmail]);
      const allOrders = Array.from(mergedMap.values());

      allOrders.forEach((o) => {
        const payStatus = String(o.paymentStatus || "").toUpperCase();
        if (payStatus === "PENDING" && o.razorpayOrderId && !reconciledIds.has(o.id)) {
          reconciledIds.add(o.id);
          fetch(`/api/verify-payment?orderId=${encodeURIComponent(o.id)}`).catch(() => {});
        }
      });

      const confirmedList = allOrders.filter(isConfirmedOrPaidOrder);
      confirmedList.sort(
        (a, b) => parseDateMs(b.createdAt || b.orderDate) - parseDateMs(a.createdAt || a.orderDate)
      );
      setOrders(confirmedList);
    };

    const unsub1 = onSnapshot(
      query(ordersRef, where("userId", "==", user.uid)),
      (snap) => {
        mapUserId = new Map();
        snap.docs.forEach((d) => mapUserId.set(d.id, { ...d.data(), id: d.id }));
        combineAndUpdate();
      },
      () => {}
    );

    let unsub2 = () => {};
    let unsub3 = () => {};
    if (cleanEmail) {
      unsub2 = onSnapshot(
        query(ordersRef, where("email", "==", cleanEmail)),
        (snap) => {
          mapEmail = new Map();
          snap.docs.forEach((d) => mapEmail.set(d.id, { ...d.data(), id: d.id }));
          combineAndUpdate();
        },
        () => {}
      );
      unsub3 = onSnapshot(
        query(ordersRef, where("shippingAddress.email", "==", cleanEmail)),
        (snap) => {
          mapShippingEmail = new Map();
          snap.docs.forEach((d) => mapShippingEmail.set(d.id, { ...d.data(), id: d.id }));
          combineAndUpdate();
        },
        () => {}
      );
    }

    const unsubReps = listenToCustomerReplacements(
      cleanEmail,
      user.uid,
      (list) => setReplacementRequests(list),
      () => {}
    );

    // Fetch customer-owned Credit Notes & Refunds (backend enforces ownership)
    fetchCreditNotes({ userId: user.uid, userEmail: cleanEmail })
      .then((res) => {
        if (Array.isArray(res?.creditNotes)) setCustomerCreditNotes(res.creditNotes);
      })
      .catch(() => {});
    fetchRefunds({ userId: user.uid, userEmail: cleanEmail })
      .then((res) => {
        if (Array.isArray(res?.refunds)) setCustomerRefunds(res.refunds);
      })
      .catch(() => {});

    return () => {
      unsub1();
      unsub2();
      unsub3();
      unsubReps();
    };
  }, [user, authLoading]);

  // Unified Customer Returns & Courier RTOs (strictly separated)
  const unifiedReturns = useMemo(
    () => buildUnifiedCustomerReturns(orders, replacementRequests, customerCreditNotes, customerRefunds),
    [orders, replacementRequests, customerCreditNotes, customerRefunds]
  );

  // Order classifications for tabs
  const classifiedOrders = useMemo(
    () =>
      orders.map((order) => ({
        order,
        classification: classifyOrderTab(order, replacementRequests),
      })),
    [orders, replacementRequests]
  );

  const orderTabCounts = useMemo(() => {
    let active = 0;
    let delivered = 0;
    let cancelled = 0;
    let returns = 0;
    for (const entry of classifiedOrders) {
      if (entry.classification.isActive) active += 1;
      if (entry.classification.isDelivered) delivered += 1;
      if (entry.classification.isCancelled) cancelled += 1;
      if (entry.classification.isReturnOrRto) returns += 1;
    }
    return { all: orders.length, active, delivered, cancelled, returns };
  }, [classifiedOrders, orders.length]);

  const filteredOrderEntries = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return classifiedOrders.filter(({ order, classification }) => {
      if (orderTabFilter === "active" && !classification.isActive) return false;
      if (orderTabFilter === "delivered" && !classification.isDelivered) return false;
      if (orderTabFilter === "cancelled" && !classification.isCancelled) return false;
      if (orderTabFilter === "returns" && !classification.isReturnOrRto) return false;

      if (q) {
        const num = String(order.orderNumber || order.id || "").toLowerCase();
        const itemsMatch = (order.items || []).some((it) =>
          String(it.name || "").toLowerCase().includes(q)
        );
        if (!num.includes(q) && !itemsMatch) return false;
      }
      return true;
    });
  }, [classifiedOrders, orderTabFilter, orderSearch]);

  // Handlers
  const handleLogout = async () => {
    try {
      await logout();
      navigate("/");
    } catch (err) {
      console.error("Logout failed:", err);
    }
  };

  const handleDeleteAccount = async () => {
    try {
      await deleteAccount();
      navigate("/");
    } catch {
      alert("Failed to delete account. Please re-authenticate and try again.");
    }
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setProfileUpdating(true);
    setProfileMessage("");
    try {
      if (auth.currentUser) {
        await updateProfile(auth.currentUser, { displayName: profileForm.displayName });
      }
      await setDoc(
        doc(db, "users", user.uid),
        {
          displayName: profileForm.displayName,
          phone: profileForm.phone,
          email: profileForm.email,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setUserData((prev) => ({
        ...prev,
        displayName: profileForm.displayName,
        phone: profileForm.phone,
      }));
      setProfileMessage("Profile details updated successfully.");
    } catch {
      setProfileMessage("Failed to update profile. Please try again.");
    } finally {
      setProfileUpdating(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPassError("");
    setPassMessage("");
    if (passForm.newPassword !== passForm.confirmPassword) {
      setPassError("New passwords do not match.");
      return;
    }
    if (passForm.newPassword.length < 6) {
      setPassError("Password must be at least 6 characters long.");
      return;
    }
    setPassLoading(true);
    try {
      await changePassword(passForm.newPassword);
      setPassMessage("Password updated successfully.");
      setPassForm({ newPassword: "", confirmPassword: "" });
    } catch (err) {
      setPassError(err.message || "Failed to update password.");
    } finally {
      setPassLoading(false);
    }
  };

  const handleSaveAddress = async (e) => {
    e.preventDefault();
    let updated = [...addresses];
    if (addrForm.isDefault) {
      updated = updated.map((a) => ({ ...a, isDefault: false }));
    }
    if (editingAddrIndex !== null) updated[editingAddrIndex] = addrForm;
    else updated.push(addrForm);

    setAddresses(updated);
    setShowAddressModal(false);
    setEditingAddrIndex(null);

    try {
      const defaultAddr = updated.find((a) => a.isDefault) || updated[0] || null;
      await setDoc(
        doc(db, "users", user.uid),
        { savedAddresses: updated, defaultAddress: defaultAddr, updatedAt: serverTimestamp() },
        { merge: true }
      );
    } catch (err) {
      console.error("Error saving address:", err);
    }
  };

  const handleDeleteAddress = async (index) => {
    const updated = addresses.filter((_, i) => i !== index);
    setAddresses(updated);
    try {
      await setDoc(
        doc(db, "users", user.uid),
        { savedAddresses: updated, defaultAddress: updated[0] || null },
        { merge: true }
      );
    } catch (err) {
      console.error("Error deleting address:", err);
    }
  };

  const openEditAddress = (index) => {
    setEditingAddrIndex(index);
    setAddrForm(addresses[index]);
    setShowAddressModal(true);
  };

  const openNewAddress = () => {
    setEditingAddrIndex(null);
    setAddrForm({
      type: "Home",
      name: userData?.displayName || user?.displayName || "",
      phone: userData?.phone || "",
      address: "",
      city: "",
      state: "",
      pincode: "",
      isDefault: addresses.length === 0,
    });
    setShowAddressModal(true);
  };

  if (loading || authLoading) {
    return (
      <div className="min-h-screen bg-[#FDFAF5] pt-28 sm:pt-32 lg:pt-40 pb-16 px-4 sm:px-6 lg:px-8">
        <div className="max-w-[1320px] mx-auto space-y-6 animate-pulse">
          <div className="h-6 w-56 bg-[#E5D7C5]/60 rounded-lg" />
          <div className="h-28 w-full bg-[#180826]/15 rounded-2xl" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="hidden lg:block lg:col-span-3 h-72 bg-white rounded-2xl border border-[#D8CBBE]/40" />
            <div className="lg:col-span-9 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-28 bg-white rounded-2xl border border-[#D8CBBE]/40" />
                ))}
              </div>
              <div className="h-60 bg-white rounded-2xl border border-[#D8CBBE]/40" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#FDFAF5] pt-32 px-4 flex items-center justify-center">
        <div className="bg-white rounded-2xl border border-[#D8CBBE] p-8 max-w-md text-center space-y-4">
          <p className="text-[16px] font-serif text-[#14111E]">{loadError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="h-10 px-6 rounded-xl bg-[#2e0e43] text-white text-[14px] font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const displayName = userData?.displayName || user?.displayName || "Valued Client";
  const breadcrumbItems = [
    { label: "Home", href: "/" },
    { label: "My Account", onClick: () => setActiveTab("dashboard") },
    ...(activeTab !== "dashboard" ? [{ label: TAB_LABELS[activeTab], active: true }] : [{ label: "Dashboard", active: true }]),
  ];

  return (
    <div className="min-h-screen bg-[#FDFAF5] font-sans text-[#2A2623] pt-28 sm:pt-32 lg:pt-40 pb-16 overflow-x-hidden">
      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 lg:px-8 space-y-5 sm:space-y-6">
        {/* Consistent Single-Line Breadcrumb */}
        <AccountBreadcrumbs
          items={breadcrumbItems}
          onBack={activeTab !== "dashboard" ? () => setActiveTab("dashboard") : () => navigate(-1)}
          backLabel="Back"
        />

        {/* Refined Profile Header */}
        <ProfileHeaderCard
          displayName={displayName}
          email={user?.email}
          wishlistCount={wishlistCount}
          cartCount={cartCount}
        />

        {/* Main Grid: Desktop Sidebar + Responsive Content */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <AccountSidebar
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            onSignOut={handleLogout}
            ordersCount={orders.length}
            returnsCount={unifiedReturns.length}
            addressesCount={addresses.length}
          />

          <main className="lg:col-span-9 min-w-0">
            <AnimatePresence mode="wait">
              {/* TAB 1: DASHBOARD */}
              {activeTab === "dashboard" && (
                <motion.div
                  key="dashboard"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="space-y-5"
                >
                  {/* Summary Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <button
                      type="button"
                      onClick={() => setActiveTab("orders")}
                      className="text-left bg-white p-5 rounded-2xl border border-[#D8CBBE]/60 shadow-xs hover:border-[#C8A97A] transition-colors space-y-1.5 cursor-pointer"
                    >
                      <div className="flex justify-between items-center text-[#2e0e43]">
                        <Package size={20} aria-hidden="true" />
                        <span className="text-[12px] uppercase font-bold tracking-wider text-[#7B6D63]">Orders</span>
                      </div>
                      <p className="text-[24px] font-serif font-semibold text-[#14111E]">{orders.length}</p>
                      <p className="text-[13px] text-[#7B6D63]">Placed jewellery orders</p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab("returns")}
                      className="text-left bg-white p-5 rounded-2xl border border-[#D8CBBE]/60 shadow-xs hover:border-[#C8A97A] transition-colors space-y-1.5 cursor-pointer"
                    >
                      <div className="flex justify-between items-center text-[#2e0e43]">
                        <RotateCcw size={20} aria-hidden="true" />
                        <span className="text-[12px] uppercase font-bold tracking-wider text-[#7B6D63]">Returns & RTO</span>
                      </div>
                      <p className="text-[24px] font-serif font-semibold text-[#14111E]">{unifiedReturns.length}</p>
                      <p className="text-[13px] text-[#7B6D63]">Return & refund records</p>
                    </button>

                    <div className="bg-white p-5 rounded-2xl border border-[#D8CBBE]/60 shadow-xs space-y-1.5">
                      <div className="flex justify-between items-center text-[#2e0e43]">
                        <Crown size={20} aria-hidden="true" />
                        <span className="text-[12px] uppercase font-bold tracking-wider text-[#7B6D63]">Membership</span>
                      </div>
                      <p className="text-[24px] font-serif font-semibold text-[#2e0e43]">Privé Gold</p>
                      <p className="text-[13px] text-[#7B6D63]">Insured Express Shipping</p>
                    </div>
                  </div>

                  {/* Recent Purchases */}
                  <section className="bg-white p-5 sm:p-6 rounded-2xl border border-[#D8CBBE]/60 shadow-xs space-y-4">
                    <div className="flex justify-between items-center border-b border-[#F0E8DE] pb-3.5">
                      <div>
                        <h2 className="text-[18px] sm:text-[20px] font-serif text-[#14111E] font-normal">
                          Recent Purchases
                        </h2>
                        <p className="text-[13px] text-[#7B6D63]">Latest orders and delivery updates</p>
                      </div>
                      {orders.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setActiveTab("orders")}
                          className="text-[13px] font-semibold text-[#2e0e43] hover:underline inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>View All ({orders.length})</span>
                          <ArrowRight size={13} aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    {classifiedOrders.length > 0 ? (
                      <div className="space-y-3">
                        {classifiedOrders.slice(0, 3).map(({ order, classification }) => (
                          <OrderCard
                            key={order.id}
                            order={order}
                            classification={classification}
                            onViewDetails={(o) => setDetailsModalOrder(o)}
                            onTrackOrder={(o) => navigate(`/orders?track=${encodeURIComponent(o.id)}`)}
                            onRequestReturn={
                              checkOrderEligibility(order, replacementRequests).eligible
                                ? (o) => setReturnModalOrder(o)
                                : null
                            }
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="text-center py-10 space-y-3">
                        <ShoppingBag size={32} className="mx-auto text-[#C8A97A]" aria-hidden="true" />
                        <p className="text-[15px] font-serif text-[#7B6D63]">No orders found.</p>
                        <Link
                          to="/shop"
                          className="inline-flex items-center h-10 px-5 rounded-xl bg-[#2e0e43] text-white text-[14px] font-semibold"
                        >
                          Explore Boutique
                        </Link>
                      </div>
                    )}
                  </section>

                  {/* Recent Returns */}
                  <section className="bg-white p-5 sm:p-6 rounded-2xl border border-[#D8CBBE]/60 shadow-xs space-y-4">
                    <div className="flex justify-between items-center border-b border-[#F0E8DE] pb-3.5">
                      <div>
                        <h2 className="text-[18px] sm:text-[20px] font-serif text-[#14111E] font-normal">
                          Recent Returns & Refunds
                        </h2>
                        <p className="text-[13px] text-[#7B6D63]">Return requests, RTO shipments & refund status</p>
                      </div>
                      {unifiedReturns.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setActiveTab("returns")}
                          className="text-[13px] font-semibold text-[#2e0e43] hover:underline inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>View All ({unifiedReturns.length})</span>
                          <ArrowRight size={13} aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    {unifiedReturns.length > 0 ? (
                      <div className="space-y-3">
                        {unifiedReturns.slice(0, 2).map((item) => (
                          <ReturnCard
                            key={item.uid}
                            item={item}
                            onViewDetails={(r) => setSelectedReturnItem(r)}
                          />
                        ))}
                      </div>
                    ) : (
                      <p className="text-[14px] text-[#7B6D63] py-4 text-center">
                        You haven&apos;t returned any products yet.
                      </p>
                    )}
                  </section>
                </motion.div>
              )}

              {/* TAB 2: ORDER HISTORY (Redesigned Tabs + Cards) */}
              {activeTab === "orders" && (
                <motion.div
                  key="orders"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="space-y-5"
                >
                  <div className="bg-white rounded-2xl border border-[#D8CBBE]/60 p-4 sm:p-6 shadow-xs space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h2 className="text-[20px] sm:text-[22px] font-serif text-[#14111E] font-normal">
                          Order History
                        </h2>
                        <p className="text-[13px] sm:text-[14px] text-[#7B6D63]">
                          View orders, track Shiprocket shipments, request cancellations or returns.
                        </p>
                      </div>
                      <Link
                        to="/orders"
                        className="h-9 px-4 rounded-xl bg-[#FAF8F5] border border-[#D8CBBE] text-[#2e0e43] hover:bg-[#2e0e43] hover:text-white text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors shrink-0"
                      >
                        <span>Open Live Shipment Tracker →</span>
                      </Link>
                    </div>

                    {/* Horizontal Scrollable Order Tabs */}
                    <div
                      className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1"
                      role="tablist"
                      aria-label="Order History Categories"
                    >
                      {ORDER_HISTORY_TABS.map((t) => {
                        const active = orderTabFilter === t.id;
                        const cnt = orderTabCounts[t.id] || 0;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => setOrderTabFilter(t.id)}
                            className={`h-9 px-3.5 rounded-xl text-[13px] font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                              active
                                ? "bg-[#2e0e43] text-white"
                                : "bg-[#FAF8F5] text-[#7B6D63] border border-[#E5D7C5] hover:text-[#14111E]"
                            }`}
                          >
                            <span>{t.label}</span>
                            {cnt > 0 && (
                              <span
                                className={`text-[11px] px-1.5 py-0.5 rounded-full ${
                                  active ? "bg-white/20 text-white" : "bg-[#E5D7C5]/60 text-[#2A2623]"
                                }`}
                              >
                                {cnt}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {/* Search */}
                    <div className="relative">
                      <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#7B6D63]" aria-hidden="true" />
                      <input
                        type="text"
                        value={orderSearch}
                        onChange={(e) => setOrderSearch(e.target.value)}
                        placeholder="Search by Order Number or Product Name..."
                        aria-label="Search order history"
                        className="w-full h-11 pl-10 pr-4 rounded-xl bg-[#FAF8F5] border border-[#D8CBBE]/70 text-[14px] text-[#14111E] placeholder:text-[#7B6D63] outline-none focus:border-[#2e0e43]"
                      />
                    </div>
                  </div>

                  {filteredOrderEntries.length > 0 ? (
                    <div className="space-y-4">
                      {filteredOrderEntries.map(({ order, classification }) => (
                        <OrderCard
                          key={order.id}
                          order={order}
                          classification={classification}
                          onViewDetails={(o) => setDetailsModalOrder(o)}
                          onTrackOrder={(o) => navigate(`/orders?track=${encodeURIComponent(o.id)}`)}
                          onRequestReturn={
                            checkOrderEligibility(order, replacementRequests).eligible
                              ? (o) => setReturnModalOrder(o)
                              : null
                          }
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="bg-white rounded-2xl border border-[#D8CBBE]/60 p-10 text-center space-y-3">
                      <Package size={36} className="mx-auto text-[#C8A97A]" aria-hidden="true" />
                      <h3 className="text-[18px] font-serif text-[#14111E]">No orders found.</h3>
                      <p className="text-[14px] text-[#7B6D63]">
                        {orderSearch || orderTabFilter !== "all"
                          ? "Try adjusting your filter or search query."
                          : "Discover our handcrafted jewellery collection."}
                      </p>
                      <Link
                        to="/shop"
                        className="inline-flex items-center h-10 px-5 rounded-xl bg-[#2e0e43] text-white text-[14px] font-semibold"
                      >
                        Shop Now
                      </Link>
                    </div>
                  )}
                </motion.div>
              )}

              {/* TAB 3: RETURNS & REFUNDS */}
              {activeTab === "returns" && (
                <motion.div
                  key="returns"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                >
                  <ReturnsSection
                    returnsList={unifiedReturns}
                    orders={orders}
                    replacementRequests={replacementRequests}
                    onSelectReturn={(item) => setSelectedReturnItem(item)}
                    onRequestReturnForOrder={(ord) => setReturnModalOrder(ord)}
                  />
                </motion.div>
              )}

              {/* TAB 4: SAVED ADDRESSES */}
              {activeTab === "addresses" && (
                <motion.div
                  key="addresses"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="bg-white p-5 sm:p-6 rounded-2xl border border-[#D8CBBE]/60 shadow-xs space-y-5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#F0E8DE] pb-4">
                    <div>
                      <h2 className="text-[20px] sm:text-[22px] font-serif text-[#14111E] font-normal">
                        Saved Delivery Addresses
                      </h2>
                      <p className="text-[13px] sm:text-[14px] text-[#7B6D63]">
                        Manage shipping locations for faster checkout
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={openNewAddress}
                      className="h-10 px-4 rounded-xl bg-[#2e0e43] hover:bg-[#1A0829] text-white text-[14px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Plus size={15} aria-hidden="true" />
                      <span>Add Address</span>
                    </button>
                  </div>

                  {addresses.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {addresses.map((addr, idx) => (
                        <div
                          key={idx}
                          className={`p-4 rounded-2xl border flex flex-col justify-between space-y-3 ${
                            addr.isDefault ? "border-[#2e0e43] bg-[#2e0e43]/[0.03]" : "border-[#D8CBBE]/60 bg-[#FDFAF5]"
                          }`}
                        >
                          <div className="space-y-1.5 text-[14px]">
                            <div className="flex justify-between items-center">
                              <span className="text-[12px] font-semibold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-[#2A2623] text-white">
                                {addr.type || "Home"}
                              </span>
                              {addr.isDefault && (
                                <span className="text-[12px] font-semibold text-[#2e0e43] inline-flex items-center gap-1">
                                  <CheckCircle2 size={13} aria-hidden="true" /> Default
                                </span>
                              )}
                            </div>
                            <h3 className="text-[15px] font-semibold text-[#14111E]">{addr.name}</h3>
                            <p className="text-[13px] text-[#4A3E3D] leading-relaxed">
                              {addr.address}, {addr.city}, {addr.state} - {addr.pincode}
                            </p>
                            <p className="text-[13px] text-[#7B6D63] font-mono">Phone: {addr.phone}</p>
                          </div>

                          <div className="flex items-center gap-4 pt-2.5 border-t border-[#E5D7C5]">
                            <button
                              type="button"
                              onClick={() => openEditAddress(idx)}
                              className="text-[13px] font-semibold text-[#2e0e43] inline-flex items-center gap-1 hover:underline cursor-pointer"
                            >
                              <Edit2 size={13} aria-hidden="true" /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteAddress(idx)}
                              className="text-[13px] font-semibold text-rose-700 inline-flex items-center gap-1 hover:underline ml-auto cursor-pointer"
                            >
                              <Trash2 size={13} aria-hidden="true" /> Remove
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-center py-10 space-y-3">
                      <MapPin size={32} className="mx-auto text-[#C8A97A]" aria-hidden="true" />
                      <p className="text-[15px] font-serif text-[#7B6D63]">No saved addresses yet.</p>
                      <button
                        type="button"
                        onClick={openNewAddress}
                        className="h-10 px-5 rounded-xl bg-[#2e0e43] text-white text-[14px] font-semibold cursor-pointer"
                      >
                        Add Your First Address
                      </button>
                    </div>
                  )}
                </motion.div>
              )}

              {/* TAB 5: INVOICES & CREDIT NOTES */}
              {activeTab === "invoices" && (
                <motion.div
                  key="invoices"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="bg-white p-5 sm:p-6 rounded-2xl border border-[#D8CBBE]/60 shadow-xs space-y-5"
                >
                  <div className="border-b border-[#F0E8DE] pb-4">
                    <h2 className="text-[20px] sm:text-[22px] font-serif text-[#14111E] font-normal">
                      Invoices, Receipts & Credit Notes
                    </h2>
                    <p className="text-[13px] sm:text-[14px] text-[#7B6D63]">
                      Download official Velouraz tax invoices and GST credit notes
                    </p>
                  </div>

                  {orders.length > 0 || customerCreditNotes.length > 0 ? (
                    <div className="space-y-4">
                      {customerCreditNotes.length > 0 && (
                        <div className="space-y-2.5">
                          <h3 className="text-[13px] font-semibold uppercase tracking-wider text-[#7B6D63]">
                            Issued Credit Notes
                          </h3>
                          {customerCreditNotes.map((cn) => (
                            <div
                              key={cn.id}
                              className="p-4 rounded-xl bg-[#FAF3E8] border border-[#C8A97A]/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                            >
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[14px] font-bold font-mono text-[#14111E]">
                                    {cn.creditNoteNumber}
                                  </span>
                                  <StatusBadge status={cn.status} />
                                </div>
                                <p className="text-[13px] text-[#4A3E3D] mt-0.5">
                                  Order #{cn.orderNumber} · {formatDateIN(cn.creditNoteDate)} · {cn.reason}
                                </p>
                              </div>
                              <div className="flex items-center justify-between sm:justify-end gap-3">
                                <span className="text-[15px] font-semibold text-[#14111E]">
                                  {formatINR(cn.totalAmount)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => generateCreditNotePDF(cn)}
                                  className="h-9 px-3.5 rounded-xl bg-[#2e0e43] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Download size={14} aria-hidden="true" /> Credit Note
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="space-y-2.5">
                        <h3 className="text-[13px] font-semibold uppercase tracking-wider text-[#7B6D63]">
                          Order Tax Invoices
                        </h3>
                        {orders.map((order) => (
                          <div
                            key={order.id}
                            className="p-4 rounded-xl bg-[#FDFAF5] border border-[#D8CBBE]/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <FileText size={20} className="text-[#2e0e43] shrink-0" aria-hidden="true" />
                              <div className="min-w-0">
                                <p className="text-[14px] font-bold font-mono text-[#14111E] truncate">
                                  Invoice #{order.orderNumber || order.id.slice(0, 10).toUpperCase()}
                                </p>
                                <p className="text-[13px] text-[#7B6D63]">
                                  Issued: {formatDateIN(order.createdAt || order.orderDate)}
                                  {order.invoiceVoided ? " · Voided" : ""}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center justify-between sm:justify-end gap-3">
                              <span className="text-[15px] font-semibold text-[#2e0e43]">
                                {formatINR(order.totalAmount || order.total || 0)}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setInvoiceOrder(order);
                                  setShowInvoiceModal(true);
                                }}
                                className="h-9 px-3.5 rounded-xl border border-[#D8CBBE] bg-white hover:bg-[#FAF8F5] text-[#2A2623] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <Printer size={14} aria-hidden="true" /> View
                              </button>
                              {!order.invoiceVoided && (
                                <button
                                  type="button"
                                  onClick={() => generateInvoicePDF(order)}
                                  className="h-9 px-3.5 rounded-xl bg-[#2e0e43] hover:bg-[#1A0829] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Download size={14} aria-hidden="true" /> PDF
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="text-center py-10 space-y-2">
                      <FileText size={32} className="mx-auto text-[#C8A97A]" aria-hidden="true" />
                      <p className="text-[15px] font-serif text-[#7B6D63]">No invoices available.</p>
                    </div>
                  )}
                </motion.div>
              )}

              {/* TAB 6: ACCOUNT SETTINGS */}
              {activeTab === "profile" && (
                <motion.div
                  key="profile"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="bg-white p-5 sm:p-6 rounded-2xl border border-[#D8CBBE]/60 shadow-xs space-y-6"
                >
                  <div className="border-b border-[#F0E8DE] pb-4">
                    <h2 className="text-[20px] sm:text-[22px] font-serif text-[#14111E] font-normal">
                      Account Settings
                    </h2>
                    <p className="text-[13px] sm:text-[14px] text-[#7B6D63]">
                      Update contact details and account password
                    </p>
                  </div>

                  {profileMessage && (
                    <div className="p-3.5 bg-[#2e0e43]/10 border border-[#2e0e43]/25 text-[#2e0e43] rounded-xl text-[14px] font-medium">
                      {profileMessage}
                    </div>
                  )}

                  <form onSubmit={handleSaveProfile} className="space-y-4 max-w-lg">
                    <div className="space-y-1.5">
                      <label htmlFor="acc-name" className="text-[13px] font-semibold uppercase tracking-wider text-[#7B6D63] block">
                        Full Name
                      </label>
                      <input
                        id="acc-name"
                        type="text"
                        value={profileForm.displayName}
                        onChange={(e) => setProfileForm({ ...profileForm, displayName: e.target.value })}
                        className="w-full h-11 bg-[#FDFAF5] border border-[#D8CBBE]/70 rounded-xl px-4 text-[14px] outline-none focus:border-[#2e0e43]"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="acc-phone" className="text-[13px] font-semibold uppercase tracking-wider text-[#7B6D63] block">
                        Mobile Number
                      </label>
                      <input
                        id="acc-phone"
                        type="tel"
                        value={profileForm.phone}
                        onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                        placeholder="+91 98765 43210"
                        className="w-full h-11 bg-[#FDFAF5] border border-[#D8CBBE]/70 rounded-xl px-4 text-[14px] outline-none focus:border-[#2e0e43]"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="acc-email" className="text-[13px] font-semibold uppercase tracking-wider text-[#7B6D63] block">
                        Email Address
                      </label>
                      <input
                        id="acc-email"
                        type="email"
                        disabled
                        value={profileForm.email}
                        className="w-full h-11 bg-stone-100 border border-stone-200 rounded-xl px-4 text-[14px] text-stone-500 cursor-not-allowed"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={profileUpdating}
                      className="h-10 px-6 bg-[#2e0e43] hover:bg-[#1A0829] text-white text-[14px] font-semibold rounded-xl transition-colors cursor-pointer"
                    >
                      {profileUpdating ? "Saving..." : "Save Profile Details"}
                    </button>
                  </form>

                  {/* Password Reset */}
                  <div className="pt-6 border-t border-[#F0E8DE] space-y-4 max-w-lg">
                    <div className="flex items-center gap-2">
                      <ShieldCheck size={18} className="text-[#2e0e43]" aria-hidden="true" />
                      <h3 className="font-serif text-[18px] text-[#14111E] font-normal">
                        Security & Password
                      </h3>
                    </div>

                    {passMessage && (
                      <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-[13px] font-medium flex items-center gap-2">
                        <CheckCircle2 size={15} className="shrink-0" aria-hidden="true" />
                        <span>{passMessage}</span>
                      </div>
                    )}

                    {passError && (
                      <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-[13px] font-medium flex items-center gap-2">
                        <X size={15} className="shrink-0" aria-hidden="true" />
                        <span>{passError}</span>
                      </div>
                    )}

                    <form onSubmit={handleChangePassword} className="space-y-3.5">
                      <div className="space-y-1">
                        <label htmlFor="acc-new-pass" className="text-[13px] font-semibold uppercase tracking-wider text-[#7B6D63] block">
                          New Password
                        </label>
                        <input
                          id="acc-new-pass"
                          type="password"
                          required
                          value={passForm.newPassword}
                          onChange={(e) => setPassForm({ ...passForm, newPassword: e.target.value })}
                          placeholder="••••••••"
                          className="w-full h-11 bg-[#FDFAF5] border border-[#D8CBBE]/70 rounded-xl px-4 text-[14px] outline-none focus:border-[#2e0e43]"
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="acc-conf-pass" className="text-[13px] font-semibold uppercase tracking-wider text-[#7B6D63] block">
                          Confirm New Password
                        </label>
                        <input
                          id="acc-conf-pass"
                          type="password"
                          required
                          value={passForm.confirmPassword}
                          onChange={(e) => setPassForm({ ...passForm, confirmPassword: e.target.value })}
                          placeholder="••••••••"
                          className="w-full h-11 bg-[#FDFAF5] border border-[#D8CBBE]/70 rounded-xl px-4 text-[14px] outline-none focus:border-[#2e0e43]"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={passLoading}
                        className="h-10 px-5 bg-[#2A2623] hover:bg-[#2e0e43] text-white text-[14px] font-semibold rounded-xl transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {passLoading ? "Updating..." : "Update Password"}
                      </button>
                    </form>
                  </div>

                  {/* Danger Zone */}
                  <div className="pt-5 border-t border-[#F0E8DE]">
                    <button
                      type="button"
                      onClick={() => setShowDeleteConfirm(!showDeleteConfirm)}
                      className="text-[14px] font-semibold text-rose-700 hover:underline cursor-pointer"
                    >
                      Deactivate Account
                    </button>
                    {showDeleteConfirm && (
                      <div className="mt-3 p-4 bg-rose-50 border border-rose-200 rounded-xl space-y-3">
                        <p className="text-[14px] text-rose-800 font-medium">
                          Are you sure? This will permanently delete your account.
                        </p>
                        <button
                          type="button"
                          onClick={handleDeleteAccount}
                          className="h-9 px-4 bg-rose-700 text-white text-[13px] font-semibold rounded-lg cursor-pointer"
                        >
                          Confirm Permanent Delete
                        </button>
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </main>
        </div>
      </div>

      {/* 9-SECTION ORDER DETAILS MODAL */}
      <AnimatePresence>
        {detailsModalOrder && (
          <OrderDetailsModal
            order={orders.find((o) => o.id === detailsModalOrder.id) || detailsModalOrder}
            replacementRequests={replacementRequests}
            onClose={() => setDetailsModalOrder(null)}
            onTrackOrder={(o) => navigate(`/orders?track=${encodeURIComponent(o.id)}`)}
            onOpenCancelModal={(o) => setCancelModalOrder(o)}
            onOpenReturnModal={(o) => setReturnModalOrder(o)}
          />
        )}
      </AnimatePresence>

      {/* RETURN DETAILS MODAL */}
      <AnimatePresence>
        {selectedReturnItem && (
          <ReturnDetailModal
            item={selectedReturnItem}
            onClose={() => setSelectedReturnItem(null)}
            onOpenOrder={(ord) => setDetailsModalOrder(ord)}
          />
        )}
      </AnimatePresence>

      {/* CANCELLATION REQUEST MODAL */}
      <AnimatePresence>
        {cancelModalOrder && (
          <CustomerCancellationModal
            order={cancelModalOrder}
            user={user}
            onClose={() => setCancelModalOrder(null)}
          />
        )}
      </AnimatePresence>

      {/* RETURN / REPLACEMENT REQUEST MODAL */}
      <AnimatePresence>
        {returnModalOrder && (
          <ReplacementRequestModal
            isOpen={Boolean(returnModalOrder)}
            order={returnModalOrder}
            onClose={() => setReturnModalOrder(null)}
            onSuccess={() => {
              setReturnModalOrder(null);
              setActiveTab("returns");
            }}
          />
        )}
      </AnimatePresence>

      {/* INVOICE PREVIEW MODAL */}
      <AnimatePresence>
        {showInvoiceModal && invoiceOrder && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[200] flex items-center justify-center p-4">
            <div onClick={() => setShowInvoiceModal(false)} className="fixed inset-0 bg-black/60 backdrop-blur-sm" />
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="bg-white rounded-2xl p-6 sm:p-7 max-w-2xl w-full max-h-[90vh] overflow-y-auto relative z-10 border border-[#D8CBBE] shadow-2xl space-y-5"
            >
              <div className="flex justify-between items-center pb-4 border-b border-stone-200">
                <div>
                  <p className="text-[12px] tracking-[0.2em] uppercase font-bold text-[#2e0e43]">Tax Invoice</p>
                  <p className="text-[16px] font-bold text-stone-800 font-mono">
                    #{invoiceOrder.orderNumber || invoiceOrder.id.slice(0, 12).toUpperCase()}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {!invoiceOrder.invoiceVoided && (
                    <button
                      type="button"
                      onClick={() => generateInvoicePDF(invoiceOrder)}
                      className="h-9 px-3.5 text-[13px] font-semibold bg-[#2e0e43] text-white rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer size={14} aria-hidden="true" /> Print / PDF
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Close invoice"
                    onClick={() => setShowInvoiceModal(false)}
                    className="p-2 text-stone-400 hover:text-black cursor-pointer"
                  >
                    <X size={20} />
                  </button>
                </div>
              </div>

              <div className="space-y-4 text-[14px] text-stone-700">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#FDFAF5] p-4 rounded-xl border border-[#D8CBBE]/50 text-[13px]">
                  <div>
                    <p className="text-[11px] uppercase font-bold text-[#7B6D63]">Billed To</p>
                    <p className="font-semibold text-stone-900">{invoiceOrder.shippingAddress?.name || invoiceOrder.customerName}</p>
                    <p>{invoiceOrder.shippingAddress?.fullAddress || invoiceOrder.shippingAddress?.address}</p>
                    <p>{[invoiceOrder.shippingAddress?.city, invoiceOrder.shippingAddress?.pincode].filter(Boolean).join(", ")}</p>
                  </div>
                  <div className="sm:text-right">
                    <p className="text-[11px] uppercase font-bold text-[#7B6D63]">Merchant</p>
                    <p className="font-bold text-[#2e0e43]">VELOURAZ</p>
                    <p>Date: {formatDateIN(invoiceOrder.createdAt || invoiceOrder.orderDate)}</p>
                  </div>
                </div>

                <table className="w-full text-left border-collapse text-[13px]">
                  <thead>
                    <tr className="border-b border-stone-200 text-[12px] uppercase text-stone-500 font-semibold">
                      <th className="py-2">Item</th>
                      <th className="py-2 text-center">Qty</th>
                      <th className="py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {invoiceOrder.items?.map((item, idx) => (
                      <tr key={idx}>
                        <td className="py-2.5 font-medium text-stone-900">{item.name}</td>
                        <td className="py-2.5 text-center">{item.quantity || 1}</td>
                        <td className="py-2.5 text-right font-semibold text-[#2e0e43]">
                          {formatINR(Number(item.price || 0) * Number(item.quantity || 1))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="border-t border-stone-200 pt-3 flex justify-between font-bold text-[15px] text-[#2e0e43]">
                  <span>Total Paid</span>
                  <span>{formatINR(invoiceOrder.totalAmount || invoiceOrder.total || 0)}</span>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ADDRESS MODAL */}
      <AnimatePresence>
        {showAddressModal && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[200] flex items-center justify-center p-4">
            <div onClick={() => setShowAddressModal(false)} className="fixed inset-0 bg-black/60 backdrop-blur-sm" />
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="bg-white rounded-2xl p-5 sm:p-6 max-w-lg w-full relative z-10 border border-[#D8CBBE] shadow-2xl space-y-4"
            >
              <div className="flex justify-between items-center border-b border-[#F0E8DE] pb-3">
                <h3 className="font-serif text-[18px] text-[#14111E] font-normal">
                  {editingAddrIndex !== null ? "Edit Delivery Address" : "Add Delivery Address"}
                </h3>
                <button
                  type="button"
                  aria-label="Close address dialog"
                  onClick={() => setShowAddressModal(false)}
                  className="p-1.5 rounded-full hover:bg-stone-100 text-stone-500 cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleSaveAddress} className="space-y-3.5 text-[14px]">
                <div className="flex gap-2">
                  {["Home", "Work", "Other"].map((t) => (
                    <button
                      type="button"
                      key={t}
                      onClick={() => setAddrForm({ ...addrForm, type: t })}
                      className={`h-9 px-3.5 rounded-xl text-[13px] font-semibold border cursor-pointer ${
                        addrForm.type === t
                          ? "bg-[#2e0e43] text-white border-[#2e0e43]"
                          : "bg-[#FDFAF5] text-[#7B6D63] border-[#D8CBBE]"
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    placeholder="Recipient Full Name"
                    value={addrForm.name}
                    onChange={(e) => setAddrForm({ ...addrForm, name: e.target.value })}
                    className="h-10 bg-[#FDFAF5] border border-[#D8CBBE] rounded-xl px-3 outline-none focus:border-[#2e0e43]"
                  />
                  <input
                    type="tel"
                    required
                    placeholder="Phone Number"
                    value={addrForm.phone}
                    onChange={(e) => setAddrForm({ ...addrForm, phone: e.target.value })}
                    className="h-10 bg-[#FDFAF5] border border-[#D8CBBE] rounded-xl px-3 outline-none focus:border-[#2e0e43]"
                  />
                </div>

                <textarea
                  rows={2}
                  required
                  placeholder="Street address, apartment, landmark"
                  value={addrForm.address}
                  onChange={(e) => setAddrForm({ ...addrForm, address: e.target.value })}
                  className="w-full bg-[#FDFAF5] border border-[#D8CBBE] rounded-xl px-3 py-2 outline-none focus:border-[#2e0e43] resize-none"
                />

                <div className="grid grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    required
                    placeholder="City"
                    value={addrForm.city}
                    onChange={(e) => setAddrForm({ ...addrForm, city: e.target.value })}
                    className="h-10 bg-[#FDFAF5] border border-[#D8CBBE] rounded-xl px-3 outline-none focus:border-[#2e0e43]"
                  />
                  <input
                    type="text"
                    required
                    placeholder="State"
                    value={addrForm.state}
                    onChange={(e) => setAddrForm({ ...addrForm, state: e.target.value })}
                    className="h-10 bg-[#FDFAF5] border border-[#D8CBBE] rounded-xl px-3 outline-none focus:border-[#2e0e43]"
                  />
                  <input
                    type="text"
                    required
                    maxLength={6}
                    placeholder="PIN Code"
                    value={addrForm.pincode}
                    onChange={(e) => setAddrForm({ ...addrForm, pincode: e.target.value })}
                    className="h-10 bg-[#FDFAF5] border border-[#D8CBBE] rounded-xl px-3 outline-none focus:border-[#2e0e43] font-mono"
                  />
                </div>

                <label className="flex items-center gap-2 text-[13px] text-[#4A3E3D] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(addrForm.isDefault)}
                    onChange={(e) => setAddrForm({ ...addrForm, isDefault: e.target.checked })}
                    className="rounded border-[#D8CBBE]"
                  />
                  <span>Set as default delivery address</span>
                </label>

                <button
                  type="submit"
                  className="w-full h-11 bg-[#2e0e43] hover:bg-[#1A0829] text-white text-[14px] font-semibold rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Check size={16} aria-hidden="true" />
                  <span>Save Address</span>
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default Account;
