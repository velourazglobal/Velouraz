import crypto from "crypto";
import fs from "node:fs";
import path from "node:path";
import { initializeApp, getApps, getApp, cert } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

let cachedDb = null;
let cachedAuth = null;
let initError = null;

function stripOuterQuotes(str = "") {
  const s = String(str || "").trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function validateParsedServiceAccount(parsed, sourceLabel) {
  if (!parsed || typeof parsed !== "object") {
    throw new Error(`${sourceLabel} did not parse to a JSON object.`);
  }
  if (parsed.private_key && typeof parsed.private_key === "string") {
    parsed.private_key = parsed.private_key.replace(/\\n/g, "\n").trim();
  }
  if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
    throw new Error(`${sourceLabel} must contain project_id, client_email, and private_key.`);
  }
  const expectedProjectId =
    stripOuterQuotes(process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || "") ||
    "velouraz-e708a";
  if (parsed.project_id !== expectedProjectId) {
    throw new Error(
      `Firebase Admin project_id mismatch from ${sourceLabel}: expected "${expectedProjectId}", got "${parsed.project_id}".`
    );
  }
  return parsed;
}

function parseServiceAccountFromEnv() {
  // 1. Local / Server file path (e.g. FIREBASE_SERVICE_ACCOUNT_PATH=C:\...\velouraz_firebase_admin_sdk.json)
  const rawPath = stripOuterQuotes(process.env.FIREBASE_SERVICE_ACCOUNT_PATH || "");
  if (rawPath) {
    const resolvedPath = path.resolve(rawPath);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error("FIREBASE_SERVICE_ACCOUNT_PATH file does not exist at configured location.");
    }
    try {
      const fileContent = fs.readFileSync(resolvedPath, "utf8");
      const parsed = JSON.parse(fileContent);
      return validateParsedServiceAccount(parsed, "FIREBASE_SERVICE_ACCOUNT_PATH");
    } catch (err) {
      throw new Error(
        err?.message?.startsWith("Firebase Admin project_id") || err?.message?.includes("must contain")
          ? err.message
          : "Invalid JSON in FIREBASE_SERVICE_ACCOUNT_PATH file."
      );
    }
  }

  // 2. Inline JSON or Base64 JSON (recommended for Vercel Production & Preview)
  const rawJson = stripOuterQuotes(process.env.FIREBASE_SERVICE_ACCOUNT || "");
  if (rawJson) {
    try {
      const jsonStr = rawJson.startsWith("{")
        ? rawJson
        : Buffer.from(rawJson, "base64").toString("utf8");
      const parsed = JSON.parse(jsonStr);
      return validateParsedServiceAccount(parsed, "FIREBASE_SERVICE_ACCOUNT");
    } catch (err) {
      throw new Error(
        err?.message?.startsWith("Firebase Admin project_id") || err?.message?.includes("must contain")
          ? err.message
          : `Invalid FIREBASE_SERVICE_ACCOUNT JSON/base64 format.`
      );
    }
  }

  // 3. Individual environment variables
  const projectId = stripOuterQuotes(
    process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || ""
  );
  const clientEmail = stripOuterQuotes(process.env.FIREBASE_CLIENT_EMAIL || "");
  const privateKeyRaw = stripOuterQuotes(process.env.FIREBASE_PRIVATE_KEY || "");

  if (projectId && clientEmail && privateKeyRaw) {
    return validateParsedServiceAccount(
      {
        project_id: projectId,
        client_email: clientEmail,
        private_key: privateKeyRaw.replace(/\\n/g, "\n"),
      },
      "FIREBASE_CLIENT_EMAIL/FIREBASE_PRIVATE_KEY"
    );
  }
  return null;
}

function ensureAdminInitialized() {
  if (cachedDb && cachedAuth) return { db: cachedDb, auth: cachedAuth };
  if (initError) throw initError;

  try {
    let app;
    if (getApps().length > 0) {
      app = getApp();
    } else {
      const sa = parseServiceAccountFromEnv();
      const projectId = (
        sa?.project_id ||
        process.env.FIREBASE_PROJECT_ID ||
        process.env.VITE_FIREBASE_PROJECT_ID ||
        ""
      ).trim();

      if (sa) {
        app = initializeApp({
          credential: cert(sa),
          ...(projectId ? { projectId } : {}),
        });
      } else if (process.env.FIRESTORE_EMULATOR_HOST && projectId) {
        // Firestore / Auth Emulator test mode (requires explicit emulator host)
        app = initializeApp({ projectId });
      } else {
        throw new Error(
          "[Velouraz Security] FIREBASE_SERVICE_ACCOUNT_PATH, FIREBASE_SERVICE_ACCOUNT, or FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY is required on server."
        );
      }
    }

    cachedDb = getFirestore(app);
    cachedAuth = getAuth(app);
    return { db: cachedDb, auth: cachedAuth };
  } catch (err) {
    initError = err;
    console.error("[Firebase Admin Init Error]:", err.message);
    throw err;
  }
}

// Lazy proxy so module imports succeed at build/boot and validate cleanly on DB usage
export const db = new Proxy(
  {},
  {
    get(_t, prop) {
      const { db: realDb } = ensureAdminInitialized();
      const val = realDb[prop];
      return typeof val === "function" ? val.bind(realDb) : val;
    },
  }
);

export const adminAuth = new Proxy(
  {},
  {
    get(_t, prop) {
      const { auth: realAuth } = ensureAdminInitialized();
      const val = realAuth[prop];
      return typeof val === "function" ? val.bind(realAuth) : val;
    },
  }
);

// ─── Modular Compatibility Wrappers Built Directly on firebase-admin/firestore ──

export function collection(_db, ...segments) {
  const { db: realDb } = ensureAdminInitialized();
  const path = segments.map(String).join("/");
  return realDb.collection(path);
}

export function doc(dbOrCol, ...segments) {
  const { db: realDb } = ensureAdminInitialized();
  if (segments.length === 0 && typeof dbOrCol?.doc === "function") {
    return dbOrCol.doc();
  }
  const path = segments.map(String).join("/");
  return realDb.doc(path);
}

export function where(field, op, value) {
  return { type: "where", field, op, value };
}

export function orderBy(field, direction = "asc") {
  return { type: "orderBy", field, direction };
}

export function limit(count) {
  return { type: "limit", count: Number(count) };
}

export function query(colRef, ...constraints) {
  let q = colRef;
  for (const c of constraints) {
    if (!c) continue;
    if (c.type === "where") q = q.where(c.field, c.op, c.value);
    else if (c.type === "orderBy") q = q.orderBy(c.field, c.direction);
    else if (c.type === "limit") q = q.limit(c.count);
  }
  return q;
}

export async function getDoc(docRef) {
  const snap = await docRef.get();
  return {
    id: snap.id,
    ref: snap.ref,
    exists: () => snap.exists,
    data: () => snap.data(),
  };
}

export async function setDoc(docRef, data, opts = {}) {
  if (opts && opts.merge) {
    return docRef.set(data, { merge: true });
  }
  return docRef.set(data);
}

export async function updateDoc(docRef, updates) {
  return docRef.update(updates);
}

export async function addDoc(colRef, data) {
  return colRef.add(data);
}

export async function deleteDoc(docRef) {
  return docRef.delete();
}

export async function getDocs(qOrCol) {
  const snap = await qOrCol.get();
  const docs = snap.docs.map((d) => ({
    id: d.id,
    ref: d.ref,
    exists: () => d.exists,
    data: () => d.data(),
  }));
  return {
    empty: snap.empty,
    size: snap.size,
    docs,
  };
}

export async function runTransaction(_db, updateFn) {
  const { db: realDb } = ensureAdminInitialized();
  return realDb.runTransaction(async (adminTx) => {
    const wrappedTx = {
      async get(docRefOrQuery) {
        const snap = await adminTx.get(docRefOrQuery);
        if (typeof snap.exists === "boolean") {
          return {
            id: snap.id,
            ref: snap.ref,
            exists: () => snap.exists,
            data: () => snap.data(),
          };
        }
        // QuerySnapshot
        const docs = snap.docs.map((d) => ({
          id: d.id,
          ref: d.ref,
          exists: () => d.exists,
          data: () => d.data(),
        }));
        return { empty: snap.empty, size: snap.size, docs };
      },
      set(docRef, data, opts) {
        if (opts && opts.merge) {
          adminTx.set(docRef, data, { merge: true });
        } else {
          adminTx.set(docRef, data);
        }
        return wrappedTx;
      },
      update(docRef, updates) {
        adminTx.update(docRef, updates);
        return wrappedTx;
      },
      delete(docRef) {
        adminTx.delete(docRef);
        return wrappedTx;
      },
    };
    return updateFn(wrappedTx);
  });
}

export function writeBatch() {
  const { db: realDb } = ensureAdminInitialized();
  const batch = realDb.batch();
  return {
    set(docRef, data, opts) {
      if (opts && opts.merge) batch.set(docRef, data, { merge: true });
      else batch.set(docRef, data);
    },
    update(docRef, data) {
      batch.update(docRef, data);
    },
    delete(docRef) {
      batch.delete(docRef);
    },
    commit() {
      return batch.commit();
    },
  };
}

export function serverTimestamp() {
  return FieldValue.serverTimestamp();
}

export function increment(n) {
  return FieldValue.increment(Number(n || 0));
}

// ─── Cryptographic Auth & Session Verification ───────────────────────────────

function getSessionSecret() {
  const secret = (process.env.SESSION_SECRET || process.env.OTP_SECRET || "").trim();
  if (!secret) {
    throw new Error("[Velouraz Security] OTP_SECRET / SESSION_SECRET is not configured on server.");
  }
  return secret;
}

function safeEqualHexOrUtf8(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Issues a signed HMAC session token for verified OTP customers (valid 7 days)
 */
export function issueCustomerSessionToken({ uid, email, ttlMs = 7 * 24 * 60 * 60 * 1000 }) {
  const secret = getSessionSecret();
  const cleanEmail = String(email || "").trim().toLowerCase();
  const payload = {
    uid: String(uid || ""),
    email: cleanEmail,
    iat: Date.now(),
    exp: Date.now() + ttlMs,
    type: "customer_otp",
  };
  const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(b64).digest("base64url");
  return `VLZ_OTP.${b64}.${sig}`;
}

export function verifyCustomerSessionToken(token) {
  try {
    if (typeof token !== "string" || !token.startsWith("VLZ_OTP.")) {
      return { valid: false };
    }
    const parts = token.split(".");
    if (parts.length !== 3) return { valid: false };
    const [, b64, providedSig] = parts;
    const secret = getSessionSecret();
    const expectedSig = crypto.createHmac("sha256", secret).update(b64).digest("base64url");
    if (!safeEqualHexOrUtf8(expectedSig, providedSig)) {
      return { valid: false };
    }
    const payload = JSON.parse(Buffer.from(b64, "base64url").toString("utf8"));
    if (!payload?.uid || !payload?.email || !payload?.exp || Date.now() > payload.exp) {
      return { valid: false };
    }
    return {
      valid: true,
      uid: String(payload.uid),
      email: String(payload.email).trim().toLowerCase(),
    };
  } catch {
    return { valid: false };
  }
}

export async function createFirebaseCustomToken(uid, claims = {}) {
  try {
    const { auth } = ensureAdminInitialized();
    return await auth.createCustomToken(String(uid), claims);
  } catch (err) {
    console.warn("[CustomToken Warning]:", err?.message);
    return null;
  }
}

export async function verifyFirebaseIdToken(idToken) {
  const { auth } = ensureAdminInitialized();
  const checkRevoked = !process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const decoded = await auth.verifyIdToken(idToken, checkRevoked);
  return {
    uid: decoded.uid,
    email: String(decoded.email || "").trim().toLowerCase(),
    decoded,
  };
}

/**
 * Verifies Administrator or SuperAdmin request using server secret OR Firebase Admin ID Token
 */
export async function verifyAdminRequest(req) {
  const authHeader = req.headers?.authorization || req.headers?.Authorization || "";
  const adminKey = req.headers?.["x-admin-key"] || req.headers?.["x-admin-secret"] || "";

  // 1. Timing-safe ADMIN_API_SECRET check for internal ops
  const configuredAdminSecret = (process.env.ADMIN_API_SECRET || "").trim();
  if (configuredAdminSecret && adminKey && safeEqualHexOrUtf8(String(adminKey), configuredAdminSecret)) {
    return { authorized: true, uid: "system_admin", email: "ops@thevelouraz.com", role: "superadmin" };
  }

  // 2. Cryptographic Firebase Admin ID Token verification
  if (authHeader.startsWith("Bearer ")) {
    const idToken = authHeader.slice(7).trim();
    if (!idToken) return { authorized: false, error: "Empty authorization token." };
    if (idToken.startsWith("VLZ_OTP.")) {
      return { authorized: false, error: "Administrator token required." };
    }

    try {
      const verified = await verifyFirebaseIdToken(idToken);
      const { uid, email } = verified;

      const superDoc = await getDoc(doc(db, "superadmins", uid));
      if (superDoc.exists()) {
        return { authorized: true, uid, email, role: "superadmin" };
      }

      const adminDoc = await getDoc(doc(db, "admins", uid));
      if (adminDoc.exists()) {
        return { authorized: true, uid, email, role: "admin" };
      }

      if (email) {
        const superSnap = await getDocs(query(collection(db, "superadmins"), where("email", "==", email)));
        if (!superSnap.empty) {
          return { authorized: true, uid, email, role: "superadmin" };
        }
        const adminSnap = await getDocs(query(collection(db, "admins"), where("email", "==", email)));
        if (!adminSnap.empty) {
          return { authorized: true, uid, email, role: "admin" };
        }
      }

      return { authorized: false, error: "User does not possess administrator permissions." };
    } catch (err) {
      return { authorized: false, error: err?.message || "Invalid or expired token." };
    }
  }

  return { authorized: false, error: "Authorization required. Valid admin Bearer token missing." };
}

/**
 * Verifies either Admin OR authenticated Customer (Firebase ID Token OR signed OTP session token).
 * NEVER trusts unverified userId or email from request query or body.
 */
export function maskEmail(email = "") {
  const s = String(email || "").trim();
  const at = s.indexOf("@");
  if (at <= 0) return s ? "***" : "";
  const local = s.slice(0, at);
  const domain = s.slice(at + 1);
  return `${local.slice(0, Math.min(2, local.length))}***@${domain}`;
}

export function maskPhone(phone = "") {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length <= 4) return digits ? "****" : "";
  return `${"*".repeat(digits.length - 4)}${digits.slice(-4)}`;
}

export function safeStructuredLog(scope, event, meta = {}) {
  const sanitized = {};
  for (const [k, v] of Object.entries(meta || {})) {
    if (v === undefined) continue;
    const lk = k.toLowerCase();
    if (lk.includes("secret") || lk.includes("password") || lk.includes("token") || lk.includes("private")) {
      sanitized[k] = "[REDACTED]";
    } else if (lk.includes("email") && typeof v === "string") {
      sanitized[k] = maskEmail(v);
    } else if (lk.includes("phone") && typeof v === "string") {
      sanitized[k] = maskPhone(v);
    } else {
      sanitized[k] = v;
    }
  }
  console.log(JSON.stringify({ ts: new Date().toISOString(), scope, event, ...sanitized }));
}

export async function checkFirebaseAdminHealth() {
  const hasServiceAccountPath = Boolean((process.env.FIREBASE_SERVICE_ACCOUNT_PATH || "").trim());
  const hasServiceAccountJson = Boolean((process.env.FIREBASE_SERVICE_ACCOUNT || "").trim());
  const hasIndividualEnvVars = Boolean(
    (process.env.FIREBASE_CLIENT_EMAIL || "").trim() && (process.env.FIREBASE_PRIVATE_KEY || "").trim()
  );
  const emulatorHost = (process.env.FIRESTORE_EMULATOR_HOST || "").trim() || null;
  const projectId =
    stripOuterQuotes(process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || "") || null;
  const credentialSource = hasServiceAccountPath
    ? "service_account_path"
    : hasServiceAccountJson
    ? "service_account_json"
    : hasIndividualEnvVars
    ? "individual_env_vars"
    : emulatorHost
    ? "emulator"
    : "unconfigured";

  try {
    const sa = parseServiceAccountFromEnv();
    const { db: realDb } = ensureAdminInitialized();
    // Safe minimal non-destructive probe against Firestore
    await realDb.doc("_system_health/probe").get();
    return {
      ok: true,
      initialized: true,
      mode: sa ? "service_account" : "emulator",
      credentialSource,
      projectId: sa?.project_id || projectId,
      hasServiceAccountPath,
      hasServiceAccountJson,
      hasIndividualEnvVars,
      emulatorHost,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      initialized: getApps().length > 0,
      mode: emulatorHost
        ? "emulator"
        : hasServiceAccountPath || hasServiceAccountJson || hasIndividualEnvVars
        ? "service_account"
        : "unconfigured",
      credentialSource,
      projectId,
      hasServiceAccountPath,
      hasServiceAccountJson,
      hasIndividualEnvVars,
      emulatorHost,
      error: err?.message || "Firebase Admin initialization failed.",
    };
  }
}

export async function verifyCustomerOrAdminToken(req) {
  const adminCheck = await verifyAdminRequest(req);
  if (adminCheck.authorized) {
    return {
      authorized: true,
      isAdmin: true,
      uid: adminCheck.uid || "admin",
      email: adminCheck.email || "admin@thevelouraz.com",
      role: adminCheck.role || "admin",
    };
  }

  const authHeader = req.headers?.authorization || req.headers?.Authorization || "";
  if (!authHeader.startsWith("Bearer ")) {
    return { authorized: false, error: "Authentication required (missing Bearer token)." };
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return { authorized: false, error: "Authentication required (empty Bearer token)." };
  }

  // Path A: Signed OTP session token issued by /api/otp?action=verify
  if (token.startsWith("VLZ_OTP.")) {
    const sess = verifyCustomerSessionToken(token);
    if (!sess.valid) {
      return { authorized: false, error: "Invalid or expired OTP session token." };
    }
    return {
      authorized: true,
      isAdmin: false,
      uid: sess.uid,
      email: sess.email,
      role: "customer",
    };
  }

  // Path B: Cryptographic Firebase ID Token verified by Firebase Admin SDK
  try {
    const verified = await verifyFirebaseIdToken(token);
    return {
      authorized: true,
      isAdmin: false,
      uid: verified.uid,
      email: verified.email,
      role: "customer",
    };
  } catch (err) {
    return { authorized: false, error: err?.message || "Invalid or expired Firebase session." };
  }
}
