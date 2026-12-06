import crypto from "node:crypto";
import { verifyAdminRequest } from "../server-utils/firebaseServer.js";
import { parseCloudinaryServerConfig } from "../server-utils/lifecycleHelpers.js";

// ─── Cloudinary Deletion API ────────────────────────────────────────────────
// Requires: CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET
// Set these in Vercel Dashboard → Project → Settings → Environment Variables
// NEVER hardcode these values here — this file is tracked by Git.

export default async function handler(req, res) {
  // Enable CORS
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS,POST");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "X-CSRF-Token, X-Requested-With, Accept, Content-Type, Authorization"
  );

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use POST." });
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      // fallback
    }
  }

  // Verify administrator authorization before proceeding with media deletion
  const authCheck = await verifyAdminRequest(req);
  if (!authCheck.authorized) {
    return res.status(401).json({
      error: authCheck.error || "Unauthorized. Administrator credentials required to delete media.",
    });
  }

  const cld = parseCloudinaryServerConfig();
  const { cloudName, apiKey, apiSecret, isNumericApiKey, apiKeyWasUri } = cld;

  if (apiKeyWasUri) {
    console.warn("[Cloudinary Config Notice] CLOUDINARY_API_KEY contained a URI; parsed numeric key safely. Please separate CLOUDINARY_URL and numeric CLOUDINARY_API_KEY in environment settings.");
  }

  // Validate all three credentials are present and properly formatted
  if (!cloudName || !apiKey || !apiSecret || !isNumericApiKey) {
    const missing = [
      !cloudName && "CLOUDINARY_CLOUD_NAME",
      (!apiKey || !isNumericApiKey) && "CLOUDINARY_API_KEY (numeric)",
      !apiSecret && "CLOUDINARY_API_SECRET",
    ].filter(Boolean);
    return res.status(503).json({
      error: `Cloudinary deletion is not properly configured (${missing.join(", ")}). ` +
        `Configure CLOUDINARY_URL or separate numeric CLOUDINARY_API_KEY & CLOUDINARY_API_SECRET in Vercel.`,
    });
  }

  const assets = Array.isArray(body?.assets)
    ? body.assets.filter((asset) => asset?.publicId)
    : [];

  if (!assets.length) {
    return res.status(400).json({ error: "No media selected." });
  }

  const results = await Promise.all(
    assets.map(async ({ publicId, resourceType = "image" }) => {
      const timestamp = Math.floor(Date.now() / 1000);
      const signature = crypto
        .createHash("sha1")
        .update(`public_id=${publicId}&timestamp=${timestamp}${apiSecret}`)
        .digest("hex");
      const formBody = new URLSearchParams({
        public_id: publicId,
        timestamp: String(timestamp),
        api_key: apiKey,
        signature,
      });
      const response = await fetch(
        `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/destroy`,
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: formBody,
          signal: AbortSignal.timeout(5000),
        }
      );
      const data = await response.json();
      if (!response.ok || data.result !== "ok") {
        throw new Error(data.error?.message || `Could not delete ${publicId}`);
      }
      return data;
    })
  );

  return res.status(200).json({ deleted: results.length });
}

