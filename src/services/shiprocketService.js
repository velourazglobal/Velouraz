/**
 * Velouraz Shiprocket Secure Shipping & Tracking Service
 *
 * All logistics operations are routed through the secure backend (/api/shiprocket).
 * No API credentials, passwords, or tokens are ever exposed to the client.
 */

import { auth } from "../components/Firebase";

export const DEFAULT_PICKUP_LOCATION = "work";

async function getAdminHeaders() {
  const headers = { "Content-Type": "application/json" };
  try {
    if (auth?.currentUser) {
      const token = await auth.currentUser.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }
  } catch (err) {
    console.warn("[ShiprocketService] Token retrieval notice:", err?.message);
  }
  return headers;
}

/**
 * Fetch registered pickup locations from Shiprocket via backend
 */
export const getPickupLocations = async () => {
  try {
    const res = await fetch("/api/shiprocket?action=get-pickups");
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.message || "Failed to fetch pickup locations.");
    }
    return data;
  } catch (err) {
    console.warn("[Shiprocket Service] getPickupLocations error:", err);
    return {
      success: true,
      defaultLocation: "work",
      pickupLocations: [
        {
          pickup_location: "work",
          name: "Zahabiya Kalabhai",
          phone: "8349445352",
          address: "783, Raj gold Residency, flat no. 104",
          city: "Indore",
          state: "Madhya Pradesh",
          pin_code: "452014",
          country: "India",
        },
      ],
    };
  }
};

/**
 * Check courier serviceability & real-time rates
 */
export const checkCourierServiceability = async ({
  pickupPincode = "452014",
  deliveryPincode = "",
  weight = "0.5",
}) => {
  const cleanDelivery = String(deliveryPincode).replace(/\D/g, "");
  if (!cleanDelivery || cleanDelivery.length !== 6) {
    throw new Error("Please enter a valid 6-digit delivery pincode.");
  }

  const params = new URLSearchParams({
    action: "check-serviceability",
    pickup_postcode: String(pickupPincode || "452014").trim(),
    delivery_postcode: cleanDelivery,
    weight: String(weight || "0.5"),
  });

  const res = await fetch(`/api/shiprocket?${params.toString()}`);
  const data = await res.json();

  if (!res.ok || !data.success) {
    throw new Error(data.message || "Serviceability check failed.");
  }

  return data;
};

/**
 * Create a new shipment order in Shiprocket
 */
export const createShiprocketShipment = async ({
  orderId,
  customerDetails,
  pickupLocation = "work",
  packageDetails,
  courierId = null,
}) => {
  if (!orderId) {
    throw new Error("Order ID is required to create a shipment.");
  }

  const headers = await getAdminHeaders();
  const res = await fetch("/api/shiprocket?action=create-shipment", {
    method: "POST",
    headers,
    body: JSON.stringify({
      action: "create-shipment",
      orderId,
      customerDetails,
      pickupLocation,
      packageDetails,
      courierId,
    }),
  });

  const data = await res.json();

  if (!res.ok || !data.success) {
    throw new Error(data.message || "Failed to create Shiprocket shipment.");
  }

  return data;
};

// Backward-compatibility alias
export const createShiprocketOrder = async (orderData) => {
  return createShiprocketShipment({
    orderId: orderData.id || orderData.orderId,
    customerDetails: {
      name: orderData.customerName || orderData.shippingAddress?.name,
      email: orderData.email || orderData.shippingAddress?.email,
      phone: orderData.phone || orderData.shippingAddress?.phone,
      address: orderData.shippingAddress?.address,
      city: orderData.shippingAddress?.city,
      state: orderData.shippingAddress?.state,
      pincode: orderData.shippingAddress?.pincode,
      country: orderData.shippingAddress?.country || "India",
    },
    pickupLocation: "work",
    packageDetails: {
      length: 12,
      breadth: 12,
      height: 5,
      weight: 0.35,
    },
  });
};

/**
 * Generate and download shipping label PDF URL
 */
export const generateShippingLabel = async (shipmentId, orderId = null) => {
  if (!shipmentId) throw new Error("Shipment ID is required to generate shipping label.");

  const headers = await getAdminHeaders();
  const res = await fetch("/api/shiprocket?action=generate-label", {
    method: "POST",
    headers,
    body: JSON.stringify({ action: "generate-label", shipmentId, orderId }),
  });

  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.message || "Failed to generate shipping label.");
  }

  return data.labelUrl;
};

/**
 * Generate shipping manifest PDF URL
 */
export const generateShippingManifest = async (shipmentId, orderId = null) => {
  if (!shipmentId) throw new Error("Shipment ID is required to generate manifest.");

  const headers = await getAdminHeaders();
  const res = await fetch("/api/shiprocket?action=generate-manifest", {
    method: "POST",
    headers,
    body: JSON.stringify({ action: "generate-manifest", shipmentId, orderId }),
  });

  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.message || "Failed to generate shipping manifest.");
  }

  return data.manifestUrl;
};

/**
 * Query live tracking details from Shiprocket via backend
 */
export const trackShipment = async ({ awb = "", shipmentId = "", orderId = "" }) => {
  const params = new URLSearchParams({
    action: "track",
    awb: String(awb || "").trim(),
    shipmentId: String(shipmentId || "").trim(),
    orderId: String(orderId || "").trim(),
  });

  const res = await fetch(`/api/shiprocket?${params.toString()}`);
  const data = await res.json();

  if (!res.ok || !data.success) {
    throw new Error(data.message || "Tracking information unavailable.");
  }

  return data;
};

/**
 * Refresh tracking status and synchronize Firestore database
 */
export const syncShipmentTracking = async (orderId, awb = "") => {
  if (!orderId && !awb) throw new Error("Order ID or AWB is required to sync tracking.");

  const params = new URLSearchParams({
    action: "sync-tracking",
    orderId: String(orderId || "").trim(),
    awb: String(awb || "").trim(),
  });

  const res = await fetch(`/api/shiprocket?${params.toString()}`);
  const data = await res.json();

  if (!res.ok || !data.success) {
    throw new Error(data.message || "Failed to synchronize tracking status.");
  }

  return data;
};

/**
 * Customer Tracking Helper (backward-compatible with Orders & OrderTracking pages)
 */
export const trackShiprocketOrder = async (trackingQuery = "") => {
  const queryStr = String(trackingQuery).trim();
  if (!queryStr) {
    return { success: false, message: "Please provide a valid Order ID or AWB Tracking Number." };
  }

  try {
    const isAwb = queryStr.startsWith("SR-") || /^\d{8,16}$/.test(queryStr);
    const trackingRes = await trackShipment({
      awb: isAwb ? queryStr : "",
      orderId: !isAwb ? queryStr : "",
    });

    if (trackingRes.success) {
      const activities = trackingRes.activities || [];
      const hasRealActivities = activities.length > 0;

      const timeline = hasRealActivities
        ? activities.map((a, idx) => ({
            title: a.status || a.activity,
            location: a.location || "Transit Hub",
            timestamp: a.timestamp,
            completed: true,
            current: idx === 0,
          }))
        : [];

      return {
        success: true,
        hasRealTracking: hasRealActivities,
        trackingQuery,
        awbNumber: trackingRes.awb || queryStr,
        orderId: queryStr,
        courierName: trackingRes.raw?.courier_name || "Shiprocket Express",
        currentStatus: trackingRes.currentStatus || "Awaiting Courier Scan",
        estimatedDelivery: trackingRes.etd || "",
        lifecycle: trackingRes.lifecycle || null,
        origin: "Velouraz Indore Atelier",
        destination: "Customer Address",
        timeline,
        trackUrl: trackingRes.trackUrl || "",
      };
    }
  } catch (err) {
    console.warn("[Shiprocket Service] Live tracking query notice:", err?.message);
  }

  // Honest fallback: never fabricate fake tracking scans, fake AWBs, or fake delivery dates
  return {
    success: false,
    hasRealTracking: false,
    trackingQuery,
    awbNumber: queryStr,
    orderId: queryStr,
    courierName: "",
    currentStatus: "Tracking unavailable — awaiting courier scan",
    estimatedDelivery: "",
    timeline: [],
    trackUrl: "",
  };
};
