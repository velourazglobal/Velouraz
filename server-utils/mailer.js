import nodemailer from "nodemailer";

// ─── SMTP Configuration ────────────────────────────────────────────────────────
// All credentials come from environment variables only.
// Set SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS in:
//   Local → .env file
//   Production → Vercel Dashboard → Project → Settings → Environment Variables

const stripHeaderInjection = (val = "") =>
  String(val || "").replace(/[\r\n\0]+/g, " ").trim();

export const BRAND_SUPPORT_EMAIL = "contact@thevelouraz.com";

export const getOrderFromAddress = (senderName = "VELOURAZ") => {
  const configured = stripHeaderInjection(process.env.SMTP_FROM_ORDERS || "");
  if (configured) return configured;
  return `"${stripHeaderInjection(senderName) || "VELOURAZ"}" <auto-confirm@thevelouraz.com>`;
};

export const getNoReplyFromAddress = (senderName = "VELOURAZ") => {
  const configured = stripHeaderInjection(process.env.SMTP_FROM_NOREPLY || "");
  if (configured) return configured;
  const legacyFrom = stripHeaderInjection(process.env.SMTP_FROM || "");
  if (legacyFrom && !/velouraz\.in/i.test(legacyFrom)) return legacyFrom;
  return `"${stripHeaderInjection(senderName) || "VELOURAZ"}" <no-reply@thevelouraz.com>`;
};

const maskMailAddress = (email = "") => {
  const s = String(email || "").trim();
  const at = s.indexOf("@");
  if (at <= 1) return s ? "***" : "";
  return `${s.slice(0, 2)}***${s.slice(at)}`;
};

const createTransporter = (port, secure) => {
  const host = (process.env.SMTP_HOST || "").trim();
  const user = (process.env.SMTP_USER || "").trim();
  const pass = (process.env.SMTP_PASS || "").trim();

  if (!host || !user || !pass) {
    throw new Error(
      "[Velouraz Mailer] SMTP credentials not configured. " +
      "Set SMTP_HOST, SMTP_USER, and SMTP_PASS in your environment variables."
    );
  }

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    tls: { rejectUnauthorized: false },
    connectionTimeout: 4000,
    greetingTimeout: 4000,
    socketTimeout: 5000,
  });
};

/**
 * Sends mail with automatic fallback between Port 465 (SSL) and Port 587 (STARTTLS)
 * Sanitizes email headers to block CRLF injection and enforces bounded Vercel execution time.
 */
export const sendMailWithFallback = async (mailOptions = {}) => {
  const smtpUser = (process.env.SMTP_USER || "").trim();
  const smtpPass = (process.env.SMTP_PASS || "").trim();

  const safeOptions = {
    ...mailOptions,
    ...(mailOptions.from ? { from: stripHeaderInjection(mailOptions.from) } : {}),
    ...(mailOptions.to ? { to: stripHeaderInjection(mailOptions.to) } : {}),
    ...(mailOptions.replyTo ? { replyTo: stripHeaderInjection(mailOptions.replyTo) } : {}),
    ...(mailOptions.subject ? { subject: stripHeaderInjection(mailOptions.subject) } : {}),
  };

  // Dev mode: simulate email if SMTP not configured
  if (!smtpUser || !smtpPass) {
    console.warn(
      "[Velouraz Mailer] SMTP not configured — email simulated in dev mode.\n" +
      `  To: ${maskMailAddress(safeOptions.to)}\n  Subject: ${safeOptions.subject}`
    );
    return { simulated: true, messageId: `dev-${Date.now()}` };
  }

  const primaryPort = Number(process.env.SMTP_PORT) || 465;
  const primarySecure =
    process.env.SMTP_SECURE === "true" ||
    (process.env.SMTP_SECURE !== "false" && primaryPort === 465);

  const sendWithBoundedTimeout = (transporter) =>
    Promise.race([
      transporter.sendMail(safeOptions),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("SMTP dispatch exceeded 4500ms timeout")), 4500)
      ),
    ]);

  try {
    const transporter = createTransporter(primaryPort, primarySecure);
    return await sendWithBoundedTimeout(transporter);
  } catch (err) {
    console.warn(
      `[Velouraz Mailer] Primary attempt (port ${primaryPort}) failed: ${err.message}. Trying fallback port...`
    );
    const fallbackPort = primaryPort === 465 ? 587 : 465;
    const fallbackSecure = fallbackPort === 465;
    const fallbackTransporter = createTransporter(fallbackPort, fallbackSecure);
    return await sendWithBoundedTimeout(fallbackTransporter);
  }
};

// Named transporter export for direct use
export const transporter = {
  sendMail: sendMailWithFallback,
};

