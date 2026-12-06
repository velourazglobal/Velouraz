import { auth, db } from "../components/Firebase";
import {
  collection,
  query,
  where,
  onSnapshot,
  orderBy,
} from "firebase/firestore";

async function getAuthHeaders() {
  const headers = { "Content-Type": "application/json" };
  try {
    if (auth?.currentUser) {
      const token = await auth.currentUser.getIdToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
        return headers;
      }
    }
    if (typeof window !== "undefined") {
      const otpSess = localStorage.getItem("velouraz_session_token");
      if (otpSess) {
        headers.Authorization = `Bearer ${otpSess}`;
      }
    }
  } catch (err) {
    console.warn("[LifecycleService] Token retrieval notice:", err?.message);
  }
  return headers;
}

async function callApi(url, method = "GET", body = null) {
  const headers = await getAuthHeaders();
  const res = await fetch(url, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    const err = new Error(data.message || `API request failed (${res.status})`);
    err.data = data;
    err.status = res.status;
    throw err;
  }
  return data;
}

// ─── Customer & Admin Lifecycle APIs ─────────────────────────────────────────

export const requestOrderCancellation = ({ orderId, reason, description, userId, userEmail }) =>
  callApi("/api/order-lifecycle?action=request-cancel", "POST", {
    action: "request-cancel",
    orderId,
    reason,
    description,
    userId,
    userEmail,
  });

export const reviewOrderCancellation = ({
  orderId,
  decision,
  adminNotes = "",
  attemptShiprocketCancel = true,
  reason = "",
  partialItems = null,
}) =>
  callApi("/api/order-lifecycle?action=review-cancel", "POST", {
    action: "review-cancel",
    orderId,
    decision,
    adminNotes,
    attemptShiprocketCancel,
    reason,
    partialItems,
  });

export const cancelShiprocketShipment = ({ orderId, awbCode, shiprocketOrderId }) =>
  callApi("/api/shiprocket?action=cancel-shipment", "POST", {
    action: "cancel-shipment",
    orderId,
    awbCode,
    shiprocketOrderId,
  });

export const initiateOrderRto = ({ orderId, ndrReason, returnAwb = "", returnCourierName = "" }) =>
  callApi("/api/order-lifecycle?action=initiate-rto", "POST", {
    action: "initiate-rto",
    orderId,
    ndrReason,
    returnAwb,
    returnCourierName,
  });

export const markReturnReceived = ({ orderId, receivedNotes = "" }) =>
  callApi("/api/order-lifecycle?action=mark-return-received", "POST", {
    action: "mark-return-received",
    orderId,
    receivedNotes,
  });

export const submitReturnQC = ({ orderId, condition, qcNotes = "", itemConditions = [] }) =>
  callApi("/api/order-lifecycle?action=submit-qc", "POST", {
    action: "submit-qc",
    orderId,
    condition,
    qcNotes,
    itemConditions,
  });

export const restoreOrderInventory = ({ orderId, itemAdjustments = null }) =>
  callApi("/api/order-lifecycle?action=restore-inventory", "POST", {
    action: "restore-inventory",
    orderId,
    itemAdjustments,
  });

// ─── Credit Notes APIs ───────────────────────────────────────────────────────

export const generateCreditNote = (payload) =>
  callApi("/api/credit-notes?action=generate", "POST", {
    action: "generate",
    ...payload,
  });

export const reverseOrAmendCreditNote = ({ creditNoteId, action = "reverse", reason, internalNotes = "" }) =>
  callApi(`/api/credit-notes?action=${action}`, "POST", {
    action,
    creditNoteId,
    reason,
    internalNotes,
  });

export const voidOrderInvoice = ({ orderId, reason }) =>
  callApi("/api/credit-notes?action=void-invoice", "POST", {
    action: "void-invoice",
    orderId,
    reason,
  });

export const fetchCreditNotes = ({ orderId, creditNoteId, userId, userEmail } = {}) => {
  const params = new URLSearchParams();
  if (orderId) params.set("orderId", orderId);
  if (creditNoteId) params.set("creditNoteId", creditNoteId);
  if (userId) params.set("userId", userId);
  if (userEmail) params.set("email", userEmail);
  return callApi(`/api/credit-notes?${params.toString()}`, "GET");
};

// ─── Refunds APIs ────────────────────────────────────────────────────────────

export const initiateRefund = (payload) =>
  callApi("/api/refunds?action=initiate", "POST", {
    action: "initiate",
    ...payload,
  });

export const retryFailedRefund = ({ refundId }) =>
  callApi("/api/refunds?action=retry", "POST", {
    action: "retry",
    refundId,
  });

export const fetchRefunds = ({ orderId, userId, userEmail } = {}) => {
  const params = new URLSearchParams();
  if (orderId) params.set("orderId", orderId);
  if (userId) params.set("userId", userId);
  if (userEmail) params.set("email", userEmail);
  return callApi(`/api/refunds?${params.toString()}`, "GET");
};

// ─── Real-Time Firestore Listeners ───────────────────────────────────────────

export const listenToAllCreditNotes = (onData, onError) =>
  onSnapshot(
    collection(db, "creditNotes"),
    (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      list.sort((a, b) => new Date(b.creditNoteDate || 0) - new Date(a.creditNoteDate || 0));
      onData(list);
    },
    onError
  );

export const listenToOrderCreditNotes = (orderId, onData, onError) =>
  onSnapshot(
    query(collection(db, "creditNotes"), where("orderId", "==", orderId)),
    (snap) => onData(snap.docs.map((d) => ({ ...d.data(), id: d.id }))),
    onError
  );

export const listenToAllRefunds = (onData, onError) =>
  onSnapshot(
    collection(db, "refunds"),
    (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      list.sort((a, b) => new Date(b.initiatedDate || 0) - new Date(a.initiatedDate || 0));
      onData(list);
    },
    onError
  );

export const listenToOrderRefunds = (orderId, onData, onError) =>
  onSnapshot(
    query(collection(db, "refunds"), where("orderId", "==", orderId)),
    (snap) => onData(snap.docs.map((d) => ({ ...d.data(), id: d.id }))),
    onError
  );

export const listenToAllInventoryTransactions = (onData, onError) =>
  onSnapshot(
    collection(db, "inventoryTransactions"),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...d.data(), id: d.id }))
        .filter((t) => t.transactionType !== "ORDER_RESTORATION_LOCK");
      list.sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
      onData(list);
    },
    onError
  );

export const listenToOrderInventoryTransactions = (orderId, onData, onError) =>
  onSnapshot(
    query(collection(db, "inventoryTransactions"), where("orderId", "==", orderId)),
    (snap) =>
      onData(
        snap.docs
          .map((d) => ({ ...d.data(), id: d.id }))
          .filter((t) => t.transactionType !== "ORDER_RESTORATION_LOCK")
      ),
    onError
  );

export const listenToOrderActivityLogs = (orderId, onData, onError) =>
  onSnapshot(
    query(collection(db, "activityLogs"), where("orderId", "==", orderId)),
    (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      list.sort((a, b) => new Date(b.createdAtIso || 0) - new Date(a.createdAtIso || 0));
      onData(list);
    },
    onError
  );

export const listenToOrderTrackingEvents = (orderId, onData, onError) =>
  onSnapshot(
    query(collection(db, "orders", orderId, "trackingEvents"), orderBy("timestamp", "desc")),
    (snap) => onData(snap.docs.map((d) => ({ ...d.data(), id: d.id }))),
    onError
  );

export const listenToOrderReturns = (orderId, onData, onError) =>
  onSnapshot(
    collection(db, "orders", orderId, "returns"),
    (snap) => onData(snap.docs.map((d) => ({ ...d.data(), id: d.id }))),
    onError
  );
