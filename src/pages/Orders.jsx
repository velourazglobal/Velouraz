import React, { useState, useEffect, useMemo, useCallback } from "react";
import { useAuth } from "../components/useAuth";
import { db } from "../components/Firebase";
import {
  collection,
  query,
  where,
  doc,
  getDoc,
  addDoc,
  serverTimestamp,
  onSnapshot,
} from "firebase/firestore";
import { useNavigate, useSearchParams, useParams, Link } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  Package,
  Truck,
  CheckCircle2,
  Clock,
  Download,
  Search,
  X,
  ShoppingBag,
  MapPin,
  ExternalLink,
  Sparkles,
  RefreshCw,
  Calendar,
  Building,
  Star,
  Check,
  Copy,
} from "lucide-react";
import { getThumbnailUrl, handleImageError } from "../config/cloudinary";
import { generateInvoicePDF } from "../utils/invoice";
import {
  trackShiprocketOrder,
  trackShipment,
  syncShipmentTracking,
} from "../services/shiprocketService";
import { syncUserGuestOrders } from "../services/otpService";
import ReplacementRequestModal from "../components/ReplacementRequestModal";
import ReplacementTrackingModal from "../components/ReplacementTrackingModal";
import {
  checkOrderEligibility,
  listenToCustomerReplacements,
} from "../services/replacementService";
import { fetchCreditNotes, fetchRefunds } from "../services/lifecycleService";
import { CustomerCancellationModal } from "../components/CustomerOrderLifecycleModal";
import AccountBreadcrumbs from "../components/account/AccountBreadcrumbs";
import OrderCard from "../components/account/OrderCard";
import OrderDetailsModal from "../components/account/OrderDetailsModal";
import ReturnsSection from "../components/account/ReturnsSection";
import ReturnDetailModal from "../components/account/ReturnDetailModal";
import {
  classifyOrderTab,
  buildUnifiedCustomerReturns,
  parseDateMs,
  formatINR,
} from "../components/account/accountHelpers";
import useSEO from "../hooks/useSEO";

const isConfirmedOrPaidOrder = (order) => {
  if (!order) return false;
  const payStatus = String(order.paymentStatus || "").trim().toUpperCase();
  if (["PAID", "SUCCESS", "CAPTURED", "REFUNDED", "PARTIALLY REFUNDED", "VOIDED", "COD COLLECTED"].includes(payStatus)) {
    return true;
  }
  const ordStatus = String(order.orderStatus || order.status || "").trim().toLowerCase();
  return Boolean(ordStatus && ordStatus !== "pending" && ordStatus !== "failed");
};

const ORDER_TABS = [
  { id: "all", label: "All Orders" },
  { id: "active", label: "Active" },
  { id: "delivered", label: "Delivered" },
  { id: "cancelled", label: "Cancelled" },
  { id: "returns", label: "Returns" },
];

const Orders = () => {
  useSEO({
    title: "My Orders",
    description: "View and track your Velouraz orders.",
    canonical: "/orders",
    noIndex: true,
  });
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { id: routeId } = useParams();

  const queryId = searchParams.get("id") || searchParams.get("track") || routeId || "";
  const queryOrderId = searchParams.get("orderId") || searchParams.get("id") || "";
  const isPaymentSuccess = searchParams.get("success") === "true";
  const [successBannerDismissed, setSuccessBannerDismissed] = useState(false);

  const initialMode =
    searchParams.get("tab") === "tracking" || Boolean(queryId) ? "tracking" : "history";

  const [activeTabMode, setActiveTabMode] = useState(initialMode);
  const [orderSubTab, setOrderSubTab] = useState(
    searchParams.get("filter") === "returns" ? "returns" : "all"
  );
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [customerReplacements, setCustomerReplacements] = useState([]);
  const [customerCreditNotes, setCustomerCreditNotes] = useState([]);
  const [customerRefunds, setCustomerRefunds] = useState([]);

  // Modals
  const [detailsModalOrder, setDetailsModalOrder] = useState(null);
  const [selectedReturnItem, setSelectedReturnItem] = useState(null);
  const [cancelModalOrder, setCancelModalOrder] = useState(null);
  const [replacementModalOrder, setReplacementModalOrder] = useState(null);
  const [activeReplacementTrackingId, setActiveReplacementTrackingId] = useState(null);
  const [lifecycleToast, setLifecycleToast] = useState("");

  // Review Modal State
  const [selectedOrderForReview, setSelectedOrderForReview] = useState(null);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [selectedItemForReview, setSelectedItemForReview] = useState(null);
  const [reviewForm, setReviewForm] = useState({
    rating: 5,
    headline: "Verified Buyer",
    quote: "",
    customerName: "",
    location: "",
  });
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewSuccess, setReviewSuccess] = useState(false);

  // Live Shiprocket Tracker Tab & Modal
  const [trackingInput, setTrackingInput] = useState(queryId);
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackingOrderData, setTrackingOrderData] = useState(null);
  const [trackingInfo, setTrackingInfo] = useState(null);
  const [trackingError, setTrackingError] = useState("");
  const [activeTrackingModalOrder, setActiveTrackingModalOrder] = useState(null);
  const [modalTrackingLoading, setModalTrackingLoading] = useState(false);
  const [modalTrackingData, setModalTrackingData] = useState(null);
  const [copyFeedback, setCopyFeedback] = useState("");

  const handleCopy = (text, label) => {
    if (!text) return;
    navigator.clipboard.writeText(String(text));
    setCopyFeedback(label || "Copied!");
    setTimeout(() => setCopyFeedback(""), 2000);
  };

  // Fetch Customer Returns, Credit Notes & Refunds
  useEffect(() => {
    if (!user?.email && !user?.uid) return undefined;
    const cleanEmail = (user?.email || "").trim().toLowerCase();
    const unsub = listenToCustomerReplacements(
      cleanEmail,
      user?.uid,
      (list) => setCustomerReplacements(list),
      () => {}
    );

    fetchCreditNotes({ userId: user?.uid, userEmail: cleanEmail })
      .then((res) => {
        if (Array.isArray(res?.creditNotes)) setCustomerCreditNotes(res.creditNotes);
      })
      .catch(() => {});
    fetchRefunds({ userId: user?.uid, userEmail: cleanEmail })
      .then((res) => {
        if (Array.isArray(res?.refunds)) setCustomerRefunds(res.refunds);
      })
      .catch(() => {});

    return () => unsub();
  }, [user?.email, user?.uid]);

  // Subscribe to Orders
  useEffect(() => {
    if (authLoading) return undefined;

    let recentGuestOrderId = "";
    try {
      recentGuestOrderId = sessionStorage.getItem("velouraz_recent_order") || "";
    } catch {
      // ignore
    }

    const targetLookupId = queryOrderId || recentGuestOrderId;
    if (!user && !targetLookupId) {
      navigate("/login");
      return undefined;
    }

    setLoading(true);
    const ordersRef = collection(db, "orders");
    let mapUserId = new Map();
    let mapEmail = new Map();
    let mapShippingEmail = new Map();
    let mapDirect = new Map();
    const reconciledIds = new Set();

    const combineAndSetOrders = () => {
      const combinedMap = new Map([...mapDirect, ...mapUserId, ...mapEmail, ...mapShippingEmail]);
      const allOrders = Array.from(combinedMap.values());

      allOrders.forEach((o) => {
        const payStatus = String(o.paymentStatus || "").toUpperCase();
        if (payStatus === "PENDING" && o.razorpayOrderId && !reconciledIds.has(o.id)) {
          reconciledIds.add(o.id);
          fetch(`/api/verify-payment?orderId=${encodeURIComponent(o.id)}`).catch(() => {});
        }
      });

      const list = allOrders.filter(
        (o) =>
          isConfirmedOrPaidOrder(o) ||
          (isPaymentSuccess && queryOrderId && (o.id === queryOrderId || o.orderId === queryOrderId))
      );

      list.sort((a, b) => {
        if (targetLookupId && (a.id === targetLookupId || a.orderId === targetLookupId)) return -1;
        if (targetLookupId && (b.id === targetLookupId || b.orderId === targetLookupId)) return 1;
        return parseDateMs(b.createdAt || b.orderDate) - parseDateMs(a.createdAt || a.orderDate);
      });
      setOrders(list);
      setLoading(false);
    };

    let unsubDirect = () => {};
    if (targetLookupId) {
      unsubDirect = onSnapshot(
        doc(db, "orders", targetLookupId),
        (snap) => {
          if (snap.exists()) {
            mapDirect.set(snap.id, { ...snap.data(), id: snap.id });
            combineAndSetOrders();
          }
        },
        () => {
          if (!user) setLoading(false);
        }
      );
    }

    if (!user) return () => unsubDirect();

    const cleanEmail = (user.email || "").trim().toLowerCase();
    if (user.uid && cleanEmail) {
      syncUserGuestOrders(user.uid, cleanEmail).catch(() => {});
    }

    const unsub1 = onSnapshot(
      query(ordersRef, where("userId", "==", user.uid)),
      (snap) => {
        mapUserId = new Map();
        snap.docs.forEach((d) => mapUserId.set(d.id, { ...d.data(), id: d.id }));
        combineAndSetOrders();
      },
      () => setLoading(false)
    );

    let unsub2 = () => {};
    let unsub3 = () => {};
    if (cleanEmail) {
      unsub2 = onSnapshot(
        query(ordersRef, where("email", "==", cleanEmail)),
        (snap) => {
          mapEmail = new Map();
          snap.docs.forEach((d) => mapEmail.set(d.id, { ...d.data(), id: d.id }));
          combineAndSetOrders();
        },
        () => {}
      );
      unsub3 = onSnapshot(
        query(ordersRef, where("shippingAddress.email", "==", cleanEmail)),
        (snap) => {
          mapShippingEmail = new Map();
          snap.docs.forEach((d) => mapShippingEmail.set(d.id, { ...d.data(), id: d.id }));
          combineAndSetOrders();
        },
        () => {}
      );
    }

    return () => {
      unsubDirect();
      unsub1();
      unsub2();
      unsub3();
    };
  }, [user, authLoading, navigate, queryOrderId, isPaymentSuccess]);

  // Open direct order modal if queryOrderId was passed cleanly
  useEffect(() => {
    if (!queryOrderId || isPaymentSuccess || orders.length === 0) return;
    const target = orders.find((o) => o.id === queryOrderId || o.orderId === queryOrderId);
    if (target) setDetailsModalOrder(target);
  }, [queryOrderId, isPaymentSuccess, orders]);

  const handleTrackLookup = useCallback(
    async (targetCode) => {
      const code = String(targetCode || trackingInput).trim();
      if (!code) {
        setTrackingError("Please enter a valid Order Reference or Shiprocket AWB Code.");
        return;
      }

      setTrackingLoading(true);
      setTrackingError("");
      setTrackingOrderData(null);

      try {
        const snap = await getDoc(doc(db, "orders", code));
        let found = null;
        if (snap.exists()) {
          found = { id: snap.id, ...snap.data() };
          setTrackingOrderData(found);
        }

        const info = await trackShiprocketOrder(code);
        setTrackingInfo(info);

        if (!found && !info.success) {
          setTrackingError("No active shipment found with reference #" + code);
        }
      } catch {
        setTrackingError("Failed to fetch live tracking. Please try again.");
      } finally {
        setTrackingLoading(false);
      }
    },
    [trackingInput]
  );

  useEffect(() => {
    if (queryId) {
      setActiveTabMode("tracking");
      setTrackingInput(queryId);
      handleTrackLookup(queryId);
    }
  }, [queryId, handleTrackLookup]);

  const handleOpenLiveTrackingModal = async (order) => {
    setActiveTrackingModalOrder(order);
    setModalTrackingLoading(true);
    setModalTrackingData(null);
    try {
      const targetAwb = order.shipping?.awbCode || order.trackingNumber || "";
      const res = await trackShipment({ awb: targetAwb, orderId: order.id });
      setModalTrackingData(res);
    } catch {
      // ignore
    } finally {
      setModalTrackingLoading(false);
    }
  };

  const handleRefreshModalTracking = async () => {
    if (!activeTrackingModalOrder) return;
    setModalTrackingLoading(true);
    try {
      const targetAwb =
        activeTrackingModalOrder.shipping?.awbCode ||
        activeTrackingModalOrder.trackingNumber ||
        "";
      await syncShipmentTracking(activeTrackingModalOrder.id, targetAwb);
      const res = await trackShipment({
        awb: targetAwb,
        orderId: activeTrackingModalOrder.id,
      });
      setModalTrackingData(res);
    } catch {
      // ignore
    } finally {
      setModalTrackingLoading(false);
    }
  };

  const handleOpenReviewModal = (order, item = null) => {
    setSelectedOrderForReview(order);
    setSelectedItemForReview(item || (order.items && order.items[0]) || null);
    setReviewForm({
      rating: 5,
      headline: "Verified Buyer",
      quote: "",
      customerName: order.customerName || order.shippingAddress?.name || user?.displayName || "",
      location: order.shippingAddress?.city ? `${order.shippingAddress.city}, India` : "India",
    });
    setReviewSuccess(false);
    setShowReviewModal(true);
  };

  const handleSubmitReview = async (e) => {
    e.preventDefault();
    if (!reviewForm.quote.trim()) return;
    setSubmittingReview(true);
    try {
      await addDoc(collection(db, "reviews"), {
        customerName:
          reviewForm.customerName.trim() ||
          user?.displayName ||
          selectedOrderForReview?.customerName ||
          "Verified Collector",
        name:
          reviewForm.customerName.trim() ||
          user?.displayName ||
          selectedOrderForReview?.customerName ||
          "Verified Collector",
        location:
          reviewForm.location.trim() ||
          (selectedOrderForReview?.shippingAddress?.city
            ? `${selectedOrderForReview.shippingAddress.city}, India`
            : "India"),
        place:
          reviewForm.location.trim() ||
          (selectedOrderForReview?.shippingAddress?.city
            ? `${selectedOrderForReview.shippingAddress.city}, India`
            : "India"),
        title: reviewForm.headline.trim() || "Verified Buyer",
        date: new Date().toLocaleDateString("en-GB", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        }),
        quote: reviewForm.quote.trim(),
        review: reviewForm.quote.trim(),
        rating: Number(reviewForm.rating) || 5,
        orderId: selectedOrderForReview?.id || "",
        productId: selectedItemForReview?.id || selectedItemForReview?.productId || "",
        productName: selectedItemForReview?.name || "",
        productImage: selectedItemForReview?.image || "",
        userId: user?.uid || "",
        userEmail: user?.email || "",
        createdAt: serverTimestamp(),
        visible: true,
      });

      setReviewSuccess(true);
      setTimeout(() => {
        setShowReviewModal(false);
        setReviewSuccess(false);
      }, 1800);
    } catch {
      alert("Failed to submit review. Please try again.");
    } finally {
      setSubmittingReview(false);
    }
  };

  const unifiedReturns = useMemo(
    () =>
      buildUnifiedCustomerReturns(
        orders,
        customerReplacements,
        customerCreditNotes,
        customerRefunds
      ),
    [orders, customerReplacements, customerCreditNotes, customerRefunds]
  );

  const classifiedOrders = useMemo(
    () =>
      orders.map((order) => ({
        order,
        classification: classifyOrderTab(order, customerReplacements),
      })),
    [orders, customerReplacements]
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
    const q = searchQuery.trim().toLowerCase();
    return classifiedOrders.filter(({ order, classification }) => {
      if (orderSubTab === "active" && !classification.isActive) return false;
      if (orderSubTab === "delivered" && !classification.isDelivered) return false;
      if (orderSubTab === "cancelled" && !classification.isCancelled) return false;

      if (paymentFilter === "paid") {
        const p = String(order.paymentStatus || "").toLowerCase();
        const m = String(order.paymentMethod || "").toLowerCase();
        if (!p.includes("paid") && !m.includes("razorpay")) return false;
      }

      if (q) {
        const matchId =
          String(order.id || "").toLowerCase().includes(q) ||
          String(order.orderNumber || "").toLowerCase().includes(q);
        const matchItem = (order.items || []).some((it) =>
          String(it.name || "").toLowerCase().includes(q)
        );
        if (!matchId && !matchItem) return false;
      }

      return true;
    });
  }, [classifiedOrders, orderSubTab, paymentFilter, searchQuery]);

  if (loading || authLoading) {
    return (
      <div className="min-h-screen bg-[#FDFAF5] pt-28 sm:pt-32 lg:pt-40 pb-16 px-4 sm:px-6 lg:px-8">
        <div className="max-w-[1280px] mx-auto space-y-5 animate-pulse">
          <div className="h-6 w-52 bg-[#E5D7C5]/60 rounded-lg" />
          <div className="h-32 bg-white rounded-2xl border border-[#D8CBBE]/40" />
          <div className="h-44 bg-white rounded-2xl border border-[#D8CBBE]/40" />
          <div className="h-44 bg-white rounded-2xl border border-[#D8CBBE]/40" />
        </div>
      </div>
    );
  }

  const breadcrumbItems = [
    { label: "Home", href: "/" },
    { label: "My Account", href: "/account" },
    {
      label: activeTabMode === "tracking" ? "Shipment Tracker" : "Order History",
      active: true,
    },
  ];

  return (
    <div className="min-h-screen bg-[#FDFAF5] font-sans text-[#2A2623] pt-28 sm:pt-32 lg:pt-40 pb-20 overflow-x-hidden">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 space-y-5 sm:space-y-6">
        {/* Consistent Single-Line Breadcrumb */}
        <AccountBreadcrumbs
          items={breadcrumbItems}
          onBack={() => navigate("/account")}
          backLabel="Account"
        />

        {/* Order Success Confirmation Banner */}
        {isPaymentSuccess && !successBannerDismissed && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-white rounded-2xl border border-emerald-200 p-5 sm:p-6 shadow-xs space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center shrink-0">
                  <CheckCircle2 size={22} />
                </div>
                <div>
                  <span className="text-[12px] font-semibold uppercase tracking-wider text-emerald-700 block">
                    Payment Verified & Confirmed
                  </span>
                  <h2 className="font-serif text-[22px] sm:text-[26px] text-[#14111E] font-normal">
                    Thank You for Your Order
                  </h2>
                </div>
              </div>
              <button
                type="button"
                aria-label="Dismiss confirmation"
                onClick={() => setSuccessBannerDismissed(true)}
                className="p-1.5 text-stone-400 hover:text-stone-700 rounded-lg cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            {orders[0] && (
              <div className="bg-[#FAF8F5] rounded-xl p-4 border border-[#E5D7C5] grid grid-cols-2 sm:grid-cols-4 gap-3 text-[13px]">
                <div>
                  <span className="text-[12px] text-[#7B6D63] block">Order Reference</span>
                  <span className="font-mono font-bold text-[#14111E]">#{orders[0].orderNumber || orders[0].id}</span>
                </div>
                <div>
                  <span className="text-[12px] text-[#7B6D63] block">Payment ID</span>
                  <span className="font-mono font-semibold text-emerald-700">{orders[0].razorpayPaymentId || "Captured"}</span>
                </div>
                <div>
                  <span className="text-[12px] text-[#7B6D63] block">Status</span>
                  <span className="font-semibold text-emerald-700">PAID</span>
                </div>
                <div>
                  <span className="text-[12px] text-[#7B6D63] block">Amount Paid</span>
                  <span className="font-semibold text-[#14111E]">{formatINR(orders[0].totalAmount || orders[0].total)}</span>
                </div>
              </div>
            )}
          </motion.div>
        )}

        {/* Concierge Header + Mode Switcher + Order Tabs */}
        <div className="bg-white rounded-2xl border border-[#D8CBBE]/60 p-4 sm:p-6 shadow-xs space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#F0E8DE] pb-4">
            <div>
              <span className="text-[12px] uppercase tracking-[0.2em] font-semibold text-[#C8A46A] block">
                Velouraz Order Hub
              </span>
              <h1 className="font-serif text-[24px] sm:text-[30px] font-normal text-[#14111E] leading-tight">
                {activeTabMode === "history" ? "Order History" : "Shiprocket Live Tracker"}
              </h1>
            </div>

            <div className="flex items-center bg-[#F6F2EC] p-1 rounded-xl border border-[#E5D7C5] w-full md:w-auto">
              <button
                type="button"
                onClick={() => {
                  setActiveTabMode("history");
                  setSearchParams({});
                }}
                className={`flex-1 md:flex-none h-9 px-4 rounded-lg text-[13px] font-semibold transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  activeTabMode === "history"
                    ? "bg-[#2e0e43] text-white"
                    : "text-[#7B6D63] hover:text-[#14111E]"
                }`}
              >
                <Package size={15} aria-hidden="true" />
                <span>My Purchases{orders.length > 0 ? ` (${orders.length})` : ""}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTabMode("tracking");
                  if (orders.length > 0 && !trackingInput) {
                    const firstId = orders[0].id;
                    setTrackingInput(firstId);
                    handleTrackLookup(firstId);
                  }
                }}
                className={`flex-1 md:flex-none h-9 px-4 rounded-lg text-[13px] font-semibold transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  activeTabMode === "tracking"
                    ? "bg-[#2e0e43] text-white"
                    : "text-[#7B6D63] hover:text-[#14111E]"
                }`}
              >
                <Truck size={15} aria-hidden="true" />
                <span>Shiprocket Tracker</span>
              </button>
            </div>
          </div>

          {activeTabMode === "history" && (
            <div className="space-y-3">
              {/* Compact Horizontal Order Tabs */}
              <div
                className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1"
                role="tablist"
                aria-label="Order History Tabs"
              >
                {ORDER_TABS.map((t) => {
                  const active = orderSubTab === t.id;
                  const cnt = orderTabCounts[t.id] || 0;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setOrderSubTab(t.id)}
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

              {/* Search + Payment Filter Row */}
              {orderSubTab !== "returns" && (
                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="relative flex-1">
                    <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#7B6D63]" aria-hidden="true" />
                    <input
                      type="text"
                      placeholder="Search by Order Reference or Item..."
                      aria-label="Search orders"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full h-10 bg-[#FAF8F5] border border-[#D8CBBE]/70 rounded-xl pl-10 pr-4 text-[14px] outline-none focus:border-[#2e0e43] text-[#14111E]"
                    />
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {[
                      { id: "all", label: "All Payments" },
                      { id: "paid", label: "Paid Online" },
                    ].map((pf) => (
                      <button
                        key={pf.id}
                        type="button"
                        onClick={() => setPaymentFilter(pf.id)}
                        className={`h-10 px-3.5 rounded-xl text-[13px] font-semibold border transition-colors cursor-pointer ${
                          paymentFilter === pf.id
                            ? "bg-[#14111E] text-white border-[#14111E]"
                            : "bg-[#FAF8F5] text-[#7B6D63] border-[#E5D7C5] hover:text-[#14111E]"
                        }`}
                      >
                        {pf.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* MODE 1: ORDER HISTORY OR RETURNS TAB */}
        {activeTabMode === "history" && (
          orderSubTab === "returns" ? (
            <ReturnsSection
              returnsList={unifiedReturns}
              orders={orders}
              replacementRequests={customerReplacements}
              onSelectReturn={(item) => setSelectedReturnItem(item)}
              onRequestReturnForOrder={(ord) => setReplacementModalOrder(ord)}
            />
          ) : filteredOrderEntries.length > 0 ? (
            <div className="space-y-4">
              {filteredOrderEntries.map(({ order, classification }) => (
                <OrderCard
                  key={order.id}
                  order={order}
                  classification={classification}
                  onViewDetails={(o) => setDetailsModalOrder(o)}
                  onTrackOrder={(o) => handleOpenLiveTrackingModal(o)}
                  onRequestReturn={
                    checkOrderEligibility(order, customerReplacements).eligible
                      ? (o) => setReplacementModalOrder(o)
                      : null
                  }
                />
              ))}
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-[#D8CBBE]/60 p-10 sm:p-14 text-center space-y-3">
              <ShoppingBag size={40} className="mx-auto text-[#C8A97A]" aria-hidden="true" />
              <h3 className="font-serif text-[20px] text-[#14111E] font-normal">No orders found.</h3>
              <p className="text-[14px] text-[#7B6D63] max-w-sm mx-auto">
                {searchQuery || orderSubTab !== "all"
                  ? "No orders match your current tab or search terms."
                  : "You have not placed any orders with Velouraz yet."}
              </p>
              <Link
                to="/shop"
                className="inline-flex items-center h-10 px-5 bg-[#2e0e43] text-white text-[14px] font-semibold rounded-xl"
              >
                Explore Boutique Catalogue
              </Link>
            </div>
          )
        )}

        {/* MODE 2: SHIPROCKET LIVE TRACKER */}
        {activeTabMode === "tracking" && (
          <div className="space-y-5">
            <div className="bg-white p-5 sm:p-6 rounded-2xl border border-[#D8CBBE]/60 shadow-xs space-y-4 text-center">
              <div className="max-w-md mx-auto space-y-1">
                <span className="text-[12px] uppercase font-semibold tracking-[0.2em] text-[#C8A46A] inline-flex items-center gap-1.5">
                  <Truck size={14} aria-hidden="true" /> Direct Logistics Lookup
                </span>
                <h2 className="font-serif text-[20px] sm:text-[22px] text-[#14111E] font-normal">
                  Check Shiprocket Tracking Status
                </h2>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleTrackLookup(trackingInput);
                }}
                className="max-w-xl mx-auto flex flex-col sm:flex-row gap-2.5"
              >
                <div className="relative flex-1">
                  <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#7B6D63]" aria-hidden="true" />
                  <input
                    type="text"
                    placeholder="Enter Order ID or Shiprocket AWB"
                    value={trackingInput}
                    onChange={(e) => setTrackingInput(e.target.value)}
                    className="w-full h-11 pl-10 pr-4 bg-[#FAF8F5] border border-[#D8CBBE]/70 rounded-xl text-[14px] outline-none focus:border-[#2e0e43]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={trackingLoading}
                  className="h-11 px-6 bg-[#2e0e43] hover:bg-[#1A0829] text-white text-[14px] font-semibold rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer shrink-0"
                >
                  {trackingLoading ? (
                    <RefreshCw size={15} className="animate-spin" />
                  ) : (
                    <Truck size={15} />
                  )}
                  <span>{trackingLoading ? "Checking..." : "Track"}</span>
                </button>
              </form>

              {trackingError && (
                <p className="text-[13px] text-rose-700 font-medium">{trackingError}</p>
              )}
            </div>

            {trackingInfo && (
              <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
                <div className="bg-white rounded-2xl border border-[#D8CBBE]/60 p-5 shadow-xs grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 text-[13px]">
                  <div>
                    <span className="text-[12px] text-[#7B6D63] block">AWB Code</span>
                    <p className="font-mono font-bold text-[#14111E] mt-0.5">{trackingInfo.awbNumber || "—"}</p>
                  </div>
                  <div>
                    <span className="text-[12px] text-[#7B6D63] block">Carrier Partner</span>
                    <p className="font-semibold text-[#14111E] mt-0.5 inline-flex items-center gap-1">
                      <Building size={13} className="text-[#C8A46A]" aria-hidden="true" /> {trackingInfo.courierName || "Shiprocket"}
                    </p>
                  </div>
                  <div>
                    <span className="text-[12px] text-[#7B6D63] block">Est. Delivery</span>
                    <p className="font-semibold text-emerald-700 mt-0.5 inline-flex items-center gap-1">
                      <Calendar size={13} aria-hidden="true" /> {trackingInfo.estimatedDelivery || "Awaiting scan"}
                    </p>
                  </div>
                  <div>
                    <span className="text-[12px] text-[#7B6D63] block">Current Status</span>
                    <p className="font-semibold text-[#2e0e43] mt-0.5">{trackingInfo.currentStatus || "Pending"}</p>
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-[#D8CBBE]/60 p-5 sm:p-6 shadow-xs space-y-4">
                  <h3 className="font-serif text-[18px] text-[#14111E] flex items-center gap-2 font-normal">
                    <Sparkles size={16} className="text-[#C8A46A]" aria-hidden="true" />
                    Shiprocket Logistics Timeline
                  </h3>

                  {Array.isArray(trackingInfo.timeline) && trackingInfo.timeline.length > 0 ? (
                    <div className="relative pl-6 space-y-5 before:absolute before:left-2.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-[#E5D7C5]">
                      {trackingInfo.timeline.map((step, idx) => (
                        <div key={idx} className="relative flex items-start gap-3">
                          <div
                            className={`absolute -left-6 top-1 w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                              step.completed
                                ? "bg-[#2e0e43] border-[#C8A46A] text-white"
                                : "bg-white border-[#E5D7C5] text-[#7B6D63]"
                            }`}
                          >
                            {step.completed ? <CheckCircle2 size={11} /> : <Clock size={10} />}
                          </div>
                          <div>
                            <p className="text-[14px] font-semibold text-[#14111E]">{step.title}</p>
                            <p className="text-[12px] text-[#7B6D63]">
                              {step.location ? `${step.location} · ` : ""}{step.timestamp}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[14px] text-[#7B6D63]">
                      Awaiting courier pickup or initial logistics scan from Shiprocket.
                    </p>
                  )}
                </div>

                {trackingOrderData && (
                  <div className="bg-white rounded-2xl border border-[#D8CBBE]/60 p-5 shadow-xs space-y-4">
                    <div className="flex flex-wrap justify-between items-center gap-3 border-b border-[#F0E8DE] pb-3">
                      <h4 className="font-serif text-[18px] text-[#14111E] font-normal">
                        Order #{trackingOrderData.orderNumber || trackingOrderData.id}
                      </h4>
                      <button
                        type="button"
                        onClick={() => generateInvoicePDF(trackingOrderData)}
                        className="h-9 px-3.5 bg-[#FAF8F5] border border-[#D8CBBE] text-[#14111E] text-[13px] font-semibold rounded-xl hover:bg-[#2e0e43] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download size={14} aria-hidden="true" /> Tax Invoice
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[13px]">
                      <div className="bg-[#FAF8F5] p-4 rounded-xl border border-[#E5D7C5] space-y-1">
                        <span className="font-semibold text-[#14111E] inline-flex items-center gap-1.5">
                          <MapPin size={14} className="text-[#2e0e43]" aria-hidden="true" /> Delivery Address
                        </span>
                        <p className="font-semibold text-[#14111E]">
                          {trackingOrderData.customerName || trackingOrderData.shippingAddress?.name}
                        </p>
                        <p className="text-[#4A3E3D]">
                          {trackingOrderData.shippingAddress?.fullAddress ||
                            `${trackingOrderData.shippingAddress?.address || ""}, ${trackingOrderData.shippingAddress?.city || ""} - ${trackingOrderData.shippingAddress?.pincode || ""}`}
                        </p>
                      </div>
                      <div className="bg-[#FAF8F5] p-4 rounded-xl border border-[#E5D7C5] space-y-2">
                        <span className="font-semibold text-[#14111E] inline-flex items-center gap-1.5">
                          <Package size={14} className="text-[#2e0e43]" aria-hidden="true" /> Items ({(trackingOrderData.items || []).length})
                        </span>
                        {(trackingOrderData.items || []).map((it, i) => (
                          <div key={i} className="flex justify-between text-[13px]">
                            <span className="truncate max-w-[220px]">{it.name} × {it.quantity || 1}</span>
                            <span className="font-semibold">{formatINR(Number(it.price || 0) * Number(it.quantity || 1))}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </motion.div>
            )}
          </div>
        )}
      </div>

      {/* 9-SECTION ORDER DETAILS MODAL */}
      <AnimatePresence>
        {detailsModalOrder && (
          <OrderDetailsModal
            order={orders.find((o) => o.id === detailsModalOrder.id) || detailsModalOrder}
            replacementRequests={customerReplacements}
            onClose={() => setDetailsModalOrder(null)}
            onTrackOrder={(o) => handleOpenLiveTrackingModal(o)}
            onOpenCancelModal={(o) => setCancelModalOrder(o)}
            onOpenReturnModal={(o) => setReplacementModalOrder(o)}
            onOpenReviewModal={(o, item) => {
              setDetailsModalOrder(null);
              handleOpenReviewModal(o, item);
            }}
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

      {/* CANCELLATION MODAL */}
      <AnimatePresence>
        {cancelModalOrder && (
          <CustomerCancellationModal
            order={cancelModalOrder}
            user={user}
            onClose={() => setCancelModalOrder(null)}
            onSuccess={() => {
              setLifecycleToast("Cancellation request submitted.");
              setTimeout(() => setLifecycleToast(""), 3500);
            }}
          />
        )}
      </AnimatePresence>

      {/* REPLACEMENT / RETURN REQUEST MODAL */}
      <AnimatePresence>
        {replacementModalOrder && (
          <ReplacementRequestModal
            isOpen={Boolean(replacementModalOrder)}
            order={replacementModalOrder}
            onClose={() => setReplacementModalOrder(null)}
            onSuccess={(newRep) => {
              setReplacementModalOrder(null);
              if (newRep?.id) setActiveReplacementTrackingId(newRep.id);
            }}
          />
        )}
      </AnimatePresence>

      {/* REPLACEMENT TRACKING MODAL */}
      <AnimatePresence>
        {activeReplacementTrackingId && (
          <ReplacementTrackingModal
            isOpen={Boolean(activeReplacementTrackingId)}
            requestId={activeReplacementTrackingId}
            onClose={() => setActiveReplacementTrackingId(null)}
          />
        )}
      </AnimatePresence>

      {/* LIVE COURIER TRACKING MODAL */}
      <AnimatePresence>
        {activeTrackingModalOrder && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[210] flex items-center justify-center p-4">
            <div onClick={() => setActiveTrackingModalOrder(null)} className="fixed inset-0 bg-[#0B0711]/75 backdrop-blur-sm" />
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="relative z-10 bg-white rounded-2xl p-6 max-w-xl w-full max-h-[88vh] overflow-y-auto border border-[#E5D7C5] shadow-2xl space-y-5"
            >
              <div className="flex justify-between items-center border-b border-[#F0E8DE] pb-3.5">
                <div>
                  <span className="text-[12px] font-semibold uppercase tracking-wider text-[#C8A46A] block">
                    Live Shipment Tracking
                  </span>
                  <h3 className="font-serif text-[20px] text-[#14111E] font-mono">
                    #{activeTrackingModalOrder.orderNumber || activeTrackingModalOrder.id}
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label="Close tracking modal"
                  onClick={() => setActiveTrackingModalOrder(null)}
                  className="p-2 text-stone-400 hover:text-black cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 bg-[#FAF8F5] p-4 rounded-xl border border-[#E5D7C5] text-[13px]">
                <div>
                  <span className="text-[11px] uppercase text-[#7B6D63] block">Courier Partner</span>
                  <span className="font-semibold text-[#14111E]">
                    {modalTrackingData?.courierName || activeTrackingModalOrder.shipping?.courierName || "Shiprocket"}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] uppercase text-[#7B6D63] block">AWB Code</span>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy(
                        activeTrackingModalOrder.shipping?.awbCode || activeTrackingModalOrder.trackingNumber,
                        "AWB Copied!"
                      )
                    }
                    className="font-mono font-semibold text-[#14111E] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>
                      {activeTrackingModalOrder.shipping?.awbCode || activeTrackingModalOrder.trackingNumber || "Assigned"}
                    </span>
                    <Copy size={12} className="text-[#7B6D63]" />
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-[13px] font-semibold uppercase tracking-wider text-[#7B6D63]">
                    Shipment Scans
                  </h4>
                  <button
                    type="button"
                    onClick={handleRefreshModalTracking}
                    disabled={modalTrackingLoading}
                    className="text-[13px] font-semibold text-[#2e0e43] hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw size={12} className={modalTrackingLoading ? "animate-spin" : ""} />
                    <span>{modalTrackingLoading ? "Syncing..." : "Sync Status"}</span>
                  </button>
                </div>

                {modalTrackingLoading && !modalTrackingData ? (
                  <div className="py-8 text-center text-[13px] text-[#7B6D63]">
                    Fetching live updates from Shiprocket...
                  </div>
                ) : (
                  (() => {
                    const scans =
                      modalTrackingData?.timeline ||
                      modalTrackingData?.activities ||
                      (Array.isArray(activeTrackingModalOrder.trackingHistory)
                        ? activeTrackingModalOrder.trackingHistory
                        : []);
                    if (scans.length === 0) {
                      return (
                        <p className="text-[13px] text-[#7B6D63] italic py-2">
                          Awaiting first courier scan from Shiprocket.
                        </p>
                      );
                    }
                    return (
                      <div className="relative pl-6 space-y-4 before:absolute before:left-2.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-[#E5D7C5]">
                        {scans.map((step, sIdx) => {
                          const done = step.completed !== false;
                          return (
                            <div key={sIdx} className="relative">
                              <span
                                className={`absolute -left-[22px] top-1 w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                                  done
                                    ? "bg-[#2e0e43] border-[#C8A46A] text-white"
                                    : "bg-white border-[#E5D7C5] text-[#7B6D63]"
                                }`}
                              >
                                {done ? <Check size={9} /> : <Clock size={9} />}
                              </span>
                              <p className="text-[13px] font-semibold text-[#14111E]">
                                {step.title || step.status || step.activity}
                              </p>
                              <p className="text-[12px] text-[#7B6D63]">
                                {step.location ? `${step.location} · ` : ""}{step.timestamp || step.date || ""}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()
                )}
              </div>

              <div className="flex flex-wrap justify-between items-center gap-3 pt-3 border-t border-[#F0E8DE]">
                <a
                  href={
                    modalTrackingData?.trackUrl ||
                    activeTrackingModalOrder.shipping?.trackingUrl ||
                    `https://shiprocket.co/tracking/${activeTrackingModalOrder.shipping?.awbCode || activeTrackingModalOrder.trackingNumber || ""}`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[13px] font-semibold text-[#2e0e43] hover:underline inline-flex items-center gap-1.5"
                >
                  <ExternalLink size={14} aria-hidden="true" /> Open Shiprocket Tracking Page
                </a>
                <button
                  type="button"
                  onClick={() => setActiveTrackingModalOrder(null)}
                  className="h-9 px-4 rounded-xl bg-[#2e0e43] text-white text-[13px] font-semibold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* REVIEW MODAL */}
      <AnimatePresence>
        {showReviewModal && selectedOrderForReview && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[210] flex items-center justify-center p-4">
            <div onClick={() => setShowReviewModal(false)} className="fixed inset-0 bg-[#0B0711]/75 backdrop-blur-sm" />
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="relative z-10 bg-white rounded-2xl p-6 max-w-xl w-full max-h-[90vh] overflow-y-auto border border-[#E5D7C5] shadow-2xl space-y-5"
            >
              <div className="flex justify-between items-start border-b border-[#F0E8DE] pb-3.5">
                <div>
                  <span className="text-[12px] font-semibold uppercase tracking-wider text-[#C8A46A] block">
                    Share Your Experience
                  </span>
                  <h3 className="font-serif text-[20px] text-[#14111E] font-normal">Write a Product Review</h3>
                </div>
                <button
                  type="button"
                  aria-label="Close review modal"
                  onClick={() => setShowReviewModal(false)}
                  className="p-2 text-stone-400 hover:text-black cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              {reviewSuccess ? (
                <div className="py-10 text-center space-y-3">
                  <CheckCircle2 size={36} className="mx-auto text-emerald-600" />
                  <h4 className="font-serif text-[20px] text-[#14111E]">Thank you for your review!</h4>
                </div>
              ) : (
                <form onSubmit={handleSubmitReview} className="space-y-4 text-[14px]">
                  {selectedOrderForReview.items?.length > 0 && (
                    <div className="space-y-1.5">
                      <span className="text-[12px] font-semibold uppercase tracking-wider text-[#7B6D63] block">
                        Select Item
                      </span>
                      <div className="space-y-2 max-h-32 overflow-y-auto">
                        {selectedOrderForReview.items.map((item, idx) => (
                          <button
                            type="button"
                            key={idx}
                            onClick={() => setSelectedItemForReview(item)}
                            className={`w-full text-left flex items-center gap-3 p-2.5 rounded-xl border cursor-pointer ${
                              selectedItemForReview?.name === item.name
                                ? "bg-[#FAF3E8] border-[#C8A97A]"
                                : "bg-[#FAF8F5] border-[#E5D7C5]"
                            }`}
                          >
                            <img
                              src={getThumbnailUrl(item.image || "/img/jewellery/j.png", 120)}
                              alt={item.name}
                              onError={(e) => handleImageError(e, item.image)}
                              className="w-10 h-10 rounded-lg object-cover border border-[#E5D7C5]"
                            />
                            <span className="flex-1 truncate font-medium">{item.name}</span>
                            {selectedItemForReview?.name === item.name && <Check size={15} className="text-[#8B6B38]" />}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-center gap-2 bg-[#FAF8F5] p-3 rounded-xl border border-[#E5D7C5]">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setReviewForm({ ...reviewForm, rating: s })}
                        className="p-1 cursor-pointer"
                      >
                        <Star
                          size={24}
                          className={s <= reviewForm.rating ? "fill-[#B89355] text-[#B89355]" : "text-stone-300"}
                        />
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      required
                      placeholder="Your Name"
                      value={reviewForm.customerName}
                      onChange={(e) => setReviewForm({ ...reviewForm, customerName: e.target.value })}
                      className="h-10 bg-[#FAF8F5] border border-[#D8CBBE] rounded-xl px-3 outline-none focus:border-[#2e0e43]"
                    />
                    <input
                      type="text"
                      required
                      placeholder="City / Location"
                      value={reviewForm.location}
                      onChange={(e) => setReviewForm({ ...reviewForm, location: e.target.value })}
                      className="h-10 bg-[#FAF8F5] border border-[#D8CBBE] rounded-xl px-3 outline-none focus:border-[#2e0e43]"
                    />
                  </div>

                  <textarea
                    rows={4}
                    required
                    placeholder="Share your thoughts on craftsmanship and fit..."
                    value={reviewForm.quote}
                    onChange={(e) => setReviewForm({ ...reviewForm, quote: e.target.value })}
                    className="w-full bg-[#FAF8F5] border border-[#D8CBBE] rounded-xl p-3 outline-none focus:border-[#2e0e43] resize-none"
                  />

                  <button
                    type="submit"
                    disabled={submittingReview}
                    className="w-full h-11 bg-[#2e0e43] hover:bg-[#1A0829] text-white text-[14px] font-semibold rounded-xl cursor-pointer"
                  >
                    {submittingReview ? "Submitting..." : "Submit Review"}
                  </button>
                </form>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* TOAST NOTIFICATIONS */}
      {(copyFeedback || lifecycleToast) && (
        <div className="fixed bottom-6 right-6 z-[250] bg-[#14111E] text-white px-4 py-2.5 rounded-xl shadow-xl border border-[#C8A46A]/40 text-[13px] font-semibold flex items-center gap-2">
          <Check size={14} className="text-[#C8A46A]" />
          <span>{lifecycleToast || copyFeedback}</span>
        </div>
      )}
    </div>
  );
};

export default Orders;
