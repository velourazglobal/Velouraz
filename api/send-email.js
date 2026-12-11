import {
  sendMailWithFallback,
  getOrderFromAddress,
  getNoReplyFromAddress,
  BRAND_SUPPORT_EMAIL,
} from "../server-utils/mailer.js";
import {
  db,
  doc,
  getDoc,
  setDoc,
  collection,
  query,
  where,
  getDocs,
  runTransaction,
  serverTimestamp,
  verifyAdminRequest,
  verifyCustomerOrAdminToken,
  maskEmail,
} from "../server-utils/firebaseServer.js";
import {
  sanitizeEmailHeader,
  escapeHtml,
  checkEmailRateLimit,
} from "../server-utils/lifecycleHelpers.js";

const normalizeEmail = (email) => {
  if (!email || typeof email !== "string") return "";
  return email.trim().toLowerCase();
};

const formatItemsHtml = (items = []) => {
  if (!items || items.length === 0) {
    return `<tr><td colspan="3" style="padding: 14px; color: #8a8292;">No items specified</td></tr>`;
  }
  return items
    .map(
      (item) => `
      <tr style="border-bottom: 1px solid #2e2633;">
        <td style="padding: 14px; color: #ffffff; font-size: 14px;">
          <strong>${escapeHtml(item.name || item.title || "Jewellery Item")}</strong>
        </td>
        <td style="padding: 14px; color: #b5adc0; font-size: 14px; text-align: center;">
          ${item.quantity || 1}
        </td>
        <td style="padding: 14px; color: #d4af37; font-size: 14px; text-align: right; font-weight: 500;">
          ₹${(Number(item.price || 0) * (item.quantity || 1)).toLocaleString("en-IN")}
        </td>
      </tr>
    `
    )
    .join("");
};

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
    return res.status(405).json({ success: false, error: "Method not allowed. Use POST." });
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch (e) {
      // fallback
    }
  }

  if (!body) {
    return res.status(400).json({ error: "Request payload missing." });
  }

  const isAdmin =
    req.query?.type === "admin" ||
    body?.type === "admin" ||
    Boolean(body?.adminId);

  const isShipping =
    req.query?.type === "shipping" ||
    body?.type === "shipping" ||
    Boolean(body?.awbCode || body?.awbNumber || body?.shipping?.awbCode);

  const isReplacement =
    req.query?.type === "replacement" ||
    body?.type === "replacement" ||
    Boolean(body?.requestId || body?.replacementRequestId);

  // ─── ADMIN CREDENTIALS EMAIL ────────────────────────────────────────────────

  if (isAdmin) {
    const authCheck = await verifyAdminRequest(req);
    if (!authCheck.authorized) {
      return res.status(401).json({
        success: false,
        message: authCheck.error || "Unauthorized. SuperAdmin privileges required to send admin credentials.",
      });
    }

    const cleanEmail = normalizeEmail(body?.email);
    const adminId = body?.adminId || "";
    const displayName = body?.displayName || adminId;
    const password = body?.password || "";
    const loginUrl = body?.loginUrl || "https://thevelouraz.com/admin";

    if (!cleanEmail || !cleanEmail.includes("@")) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid email address.",
      });
    }

    if (!adminId || !password) {
      return res.status(400).json({
        success: false,
        message: "Admin ID and Password are required.",
      });
    }

    try {
      const fromAddress = getNoReplyFromAddress("VELOURAZ");

      const mailOptions = {
        from: fromAddress,
        replyTo: BRAND_SUPPORT_EMAIL,
        to: cleanEmail,
        subject: `Velouraz Admin Portal - Login Credentials for ${displayName}`,
        html: `
          <!DOCTYPE html>
          <html>
          <head>
            <meta charset="utf-8">
            <title>Velouraz Admin Credentials</title>
          </head>
          <body style="margin: 0; padding: 0; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; background-color: #0d0b0e; color: #ffffff;">
            <table width="100%" cellpadding="0" cellspacing="0" style="padding: 40px 20px;">
              <tr>
                <td align="center">
                  <table width="100%" maxWidth="580" cellpadding="0" cellspacing="0" style="max-width: 580px; background-color: #161217; border: 1px solid #2e2633; border-radius: 14px; overflow: hidden; padding: 40px 30px;">
                    <tr>
                      <td align="center" style="padding-bottom: 20px;">
                        <h1 style="margin: 0; font-family: Georgia, serif; font-size: 26px; font-weight: normal; letter-spacing: 4px; color: #d4af37;">VELOURAZ</h1>
                        <p style="margin: 5px 0 0 0; font-size: 13px; letter-spacing: 2px; text-transform: uppercase; color: #8a8292;">Store Administration Portal</p>
                      </td>
                    </tr>
                    <tr>
                      <td style="border-top: 1px solid #2e2633; padding-top: 25px;">
                        <h2 style="font-size: 18px; font-weight: 500; color: #ffffff; margin-bottom: 14px;">Welcome to Velouraz Admin Team</h2>
                        <p style="font-size: 14px; color: #b5adc0; line-height: 1.6; margin: 0 0 24px 0;">
                          Hello <strong>${displayName}</strong>,<br><br>
                          Your Store Administrator account for Velouraz has been created successfully. Below are your official login credentials:
                        </p>

                        <div style="background: #1e1921; border-radius: 10px; border: 1px solid #2e2633; padding: 20px; margin-bottom: 25px;">
                          <table width="100%" cellpadding="6" cellspacing="0" style="font-size: 14px; color: #ffffff;">
                            <tr>
                              <td width="35%" style="color: #8a8292; font-weight: bold;">Account Role:</td>
                              <td style="color: #d4af37; font-weight: bold;">Store Administrator (Admin)</td>
                            </tr>
                            <tr>
                              <td style="color: #8a8292; font-weight: bold;">Admin ID:</td>
                              <td style="font-family: monospace; font-size: 15px; color: #ffffff;">${adminId}</td>
                            </tr>
                            <tr>
                              <td style="color: #8a8292; font-weight: bold;">Email ID:</td>
                              <td style="color: #ffffff;">${cleanEmail}</td>
                            </tr>
                            <tr>
                              <td style="color: #8a8292; font-weight: bold;">Password:</td>
                              <td style="font-family: monospace; font-size: 15px; color: #d4af37; font-weight: bold;">${password}</td>
                            </tr>
                          </table>
                        </div>

                        <div style="text-align: center; margin: 25px 0;">
                          <a href="${loginUrl}" target="_blank" style="display: inline-block; background-color: #811331; color: #ffffff; text-decoration: none; padding: 14px 28px; border-radius: 8px; font-weight: bold; font-size: 14px; letter-spacing: 1px;">
                            LOGIN TO ADMIN PORTAL
                          </a>
                        </div>

                        <p style="font-size: 13px; color: #8a8292; line-height: 1.5; margin: 0;">
                          For security reasons, please do not share these credentials with unauthorized persons.
                        </p>
                      </td>
                    </tr>
                    <tr>
                      <td align="center" style="border-top: 1px solid #2e2633; margin-top: 30px; padding-top: 25px;">
                        <p style="font-size: 12px; color: #6b6374; margin: 0;">
                          © ${new Date().getFullYear()} VELOURAZ. All rights reserved.
                        </p>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
          </body>
          </html>
        `,
      };

      await sendMailWithFallback(mailOptions);
      console.log(`[Velouraz API] Admin credentials email dispatched via Nodemailer to ${maskEmail(cleanEmail)}`);
      return res.status(200).json({
        success: true,
        message: "Admin credentials emailed successfully via Nodemailer.",
      });
    } catch (error) {
      console.error("[Velouraz API] Failed to send admin credentials email:", error?.message || error);
      return res.status(500).json({
        success: false,
        message: error?.message || "Failed to send credentials email.",
      });
    }
  }

  // ─── SHIPPING NOTIFICATION EMAIL (SHIPROCKET DISPATCH — ADMIN ONLY) ────────
  if (isShipping) {
    const authCheck = await verifyAdminRequest(req);
    if (!authCheck.authorized) {
      return res.status(401).json({
        success: false,
        message: authCheck.error || "Administrator privileges required for shipping notifications.",
      });
    }
    const shippingData = body;
    const cleanCustomerEmail = normalizeEmail(
      shippingData.email ||
      shippingData.shippingAddress?.email ||
      shippingData.customerEmail ||
      shippingData.billing_email
    );

    if (!cleanCustomerEmail) {
      return res.status(400).json({ success: false, message: "Customer email is required for shipping notification." });
    }

    const rate = await checkEmailRateLimit({ key: `ship_${cleanCustomerEmail}`, maxCount: 10 });
    if (!rate.allowed) {
      return res.status(429).json({ success: false, message: "Email rate limit exceeded. Please try again shortly." });
    }

    const smtpUser = process.env.SMTP_USER;
    const smtpPass = process.env.SMTP_PASS;

    if (!smtpUser || !smtpPass) {
      console.warn(`[DEV MODE] SMTP not configured. Simulated shipping email for AWB ${shippingData.awbCode || shippingData.awbNumber}`);
      return res.status(200).json({ success: true, simulated: true, message: "Dev Mode: Shipping email simulated." });
    }

    const orderId = sanitizeEmailHeader(shippingData.orderNumber || shippingData.orderId || shippingData.id || "N/A");
    const customerName = escapeHtml(shippingData.customerName || shippingData.shippingAddress?.name || "Valued Collector");
    const courierName = escapeHtml(shippingData.courierName || shippingData.shipping?.courierName || "Shiprocket Express Air");
    const awbCode = sanitizeEmailHeader(shippingData.awbCode || shippingData.awbNumber || shippingData.shipping?.awbCode || "N/A");
    const estDelivery = escapeHtml(shippingData.estimatedDeliveryDate || shippingData.estimatedDelivery || shippingData.shipping?.estimatedDeliveryDate || "3-5 Business Days");
    const trackingUrl = escapeHtml(shippingData.trackingUrl || shippingData.shipping?.trackingUrl || `https://shiprocket.co/tracking/${awbCode}`);

    const fromAddress = getOrderFromAddress("VELOURAZ");

    const shippingMailOptions = {
      from: fromAddress,
      replyTo: BRAND_SUPPORT_EMAIL,
      to: cleanCustomerEmail,
      subject: `Your Velouraz Order #${orderId} Has Been Dispatched! (AWB: ${awbCode})`,
      html: `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <title>Order Dispatched - Velouraz</title>
        </head>
        <body style="margin: 0; padding: 0; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; background-color: #0d0b0e; color: #ffffff;">
          <table width="100%" cellpadding="0" cellspacing="0" style="padding: 40px 20px;">
            <tr>
              <td align="center">
                <table width="100%" maxWidth="580" cellpadding="0" cellspacing="0" style="max-width: 580px; background-color: #161217; border: 1px solid #2e2633; border-radius: 14px; overflow: hidden; padding: 40px 30px;">
                  <tr>
                    <td align="center" style="padding-bottom: 20px;">
                      <h1 style="margin: 0; font-family: Georgia, serif; font-size: 26px; font-weight: normal; letter-spacing: 4px; color: #d4af37;">VELOURAZ</h1>
                      <p style="margin: 5px 0 0 0; font-size: 13px; letter-spacing: 2px; text-transform: uppercase; color: #8a8292;">Insured Express Logistics</p>
                    </td>
                  </tr>
                  <tr>
                    <td style="border-top: 1px solid #2e2633; padding-top: 25px;">
                      <h2 style="font-size: 18px; font-weight: 500; color: #ffffff; margin-bottom: 12px;">Your Piece Has Been Packed & Shipped</h2>
                      <p style="font-size: 14px; color: #b5adc0; line-height: 1.6; margin: 0 0 24px 0;">
                        Dear <strong>${customerName}</strong>,<br><br>
                        Great news! Your handcrafted jewellery piece from Velouraz has been inspected, packed in secure packaging, and handed over to our official shipping partner <strong>${courierName}</strong>.
                      </p>

                      <div style="background: #1e1921; border-radius: 10px; border: 1px solid #2e2633; padding: 20px; margin-bottom: 25px;">
                        <table width="100%" cellpadding="6" cellspacing="0" style="font-size: 14px; color: #ffffff;">
                          <tr>
                            <td width="40%" style="color: #8a8292; font-weight: bold;">Order Reference:</td>
                            <td style="color: #ffffff; font-weight: bold;">#${orderId}</td>
                          </tr>
                          <tr>
                            <td style="color: #8a8292; font-weight: bold;">Logistics Partner:</td>
                            <td style="color: #d4af37; font-weight: bold;">${courierName}</td>
                          </tr>
                          <tr>
                            <td style="color: #8a8292; font-weight: bold;">AWB / Tracking No:</td>
                            <td style="font-family: monospace; font-size: 15px; color: #22c55e; font-weight: bold;">${awbCode}</td>
                          </tr>
                          <tr>
                            <td style="color: #8a8292; font-weight: bold;">Est. Delivery:</td>
                            <td style="color: #ffffff;">${estDelivery}</td>
                          </tr>
                        </table>
                      </div>

                      <div style="text-align: center; margin: 30px 0;">
                        <a href="${trackingUrl}" target="_blank" style="display: inline-block; background-color: #811331; color: #ffffff; text-decoration: none; padding: 14px 30px; border-radius: 8px; font-weight: bold; font-size: 14px; letter-spacing: 1px;">
                          TRACK SHIPMENT LIVE
                        </a>
                      </div>

                      <p style="font-size: 13px; color: #8a8292; line-height: 1.5; margin: 0;">
                        You can also track your live shipment progress at any time directly on our website in your account's Orders page.
                      </p>
                    </td>
                  </tr>
                  <tr>
                    <td align="center" style="border-top: 1px solid #2e2633; margin-top: 30px; padding-top: 25px;">
                      <p style="font-size: 12px; color: #6b6374; margin: 0;">
                        © ${new Date().getFullYear()} VELOURAZ. All rights reserved.
                      </p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </body>
        </html>
      `,
    };

    try {
      await sendMailWithFallback(shippingMailOptions);
      console.log(`[Velouraz API] Shipping notification email dispatched to ${maskEmail(cleanCustomerEmail)} for AWB ${awbCode}`);
      return res.status(200).json({ success: true, message: "Shipping notification email sent." });
    } catch (shipErr) {
      console.error("[Velouraz API] Failed to send shipping email:", shipErr);
      return res.status(500).json({ success: false, message: shipErr.message || "Failed to send shipping email." });
    }
  }

  // ─── REPLACEMENT NOTIFICATION EMAILS (AUTHENTICATED) ──────────────────────
  if (isReplacement) {
    const repData = body;
    const subType = String(repData.subType || "SUBMITTED").toUpperCase();
    const cleanCustomerEmail = normalizeEmail(
      repData.customerEmail ||
      repData.email ||
      repData.shippingAddress?.email
    );

    if (!cleanCustomerEmail) {
      return res.status(400).json({ success: false, message: "Customer email is required for replacement notification." });
    }

    if (subType === "SUBMITTED") {
      const caller = await verifyCustomerOrAdminToken(req);
      if (!caller.authorized) {
        return res.status(401).json({ success: false, message: caller.error || "Authentication required." });
      }
      if (!caller.isAdmin && caller.email !== cleanCustomerEmail) {
        return res.status(403).json({ success: false, message: "Forbidden: Customer email mismatch." });
      }
    } else {
      const adminCheck = await verifyAdminRequest(req);
      if (!adminCheck.authorized) {
        return res.status(401).json({ success: false, message: adminCheck.error || "Admin privileges required for replacement status emails." });
      }
    }

    const rate = await checkEmailRateLimit({ key: `rep_${cleanCustomerEmail}`, maxCount: 10 });
    if (!rate.allowed) {
      return res.status(429).json({ success: false, message: "Replacement email rate limit exceeded." });
    }

    const smtpUser = process.env.SMTP_USER;
    const smtpPass = process.env.SMTP_PASS;

    if (!smtpUser || !smtpPass) {
      console.warn(`[DEV MODE] Simulated replacement email for Request #${repData.requestId || "N/A"}`);
      return res.status(200).json({ success: true, simulated: true, message: "Dev Mode: Replacement email simulated." });
    }

    const customerName = escapeHtml(repData.customerName || "Valued Collector");
    const orderId = sanitizeEmailHeader(repData.orderId || "N/A");
    const requestId = sanitizeEmailHeader(repData.requestId || "N/A");
    const courierName = escapeHtml(repData.courierName || "Shiprocket Express");
    const awbCode = sanitizeEmailHeader(repData.awbCode || "N/A");
    const trackingUrl = escapeHtml(repData.trackingUrl || `https://shiprocket.co/tracking/${awbCode}`);
    const reason = escapeHtml(repData.reason || "Defect / Quality issue");
    const remarks = escapeHtml(repData.remarks || repData.rejectionReason || repData.inspectionRemarks || "");

    let subject = `Velouraz Replacement Update - Request #${requestId}`;
    let heading = "Replacement Request Status Update";
    let bodyHtml = "";

    if (subType === "SUBMITTED") {
      subject = `Replacement Request Received - Velouraz Order #${orderId} (Req: #${requestId})`;
      heading = "We Have Received Your Replacement Request";
      bodyHtml = `
        <p style="font-size: 14px; color: #b5adc0; line-height: 1.6; margin: 0 0 20px 0;">
          Dear <strong>${customerName}</strong>,<br><br>
          We have successfully received your replacement request for Order <strong>#${orderId}</strong>. Our quality assessment team has been notified and is currently reviewing the photographic evidence you provided.
        </p>
        <div style="background: #1e1921; border-radius: 10px; border: 1px solid #2e2633; padding: 20px; margin-bottom: 25px;">
          <table width="100%" cellpadding="6" cellspacing="0" style="font-size: 14px; color: #ffffff;">
            <tr><td width="40%" style="color: #8a8292;">Request ID:</td><td style="color: #d4af37; font-weight: bold; font-family: monospace;">#${requestId}</td></tr>
            <tr><td style="color: #8a8292;">Order Reference:</td><td style="color: #ffffff; font-weight: bold;">#${orderId}</td></tr>
            <tr><td style="color: #8a8292;">Reason:</td><td style="color: #ffffff;">${reason}</td></tr>
            <tr><td style="color: #8a8292;">Current Status:</td><td style="color: #22c55e; font-weight: bold;">Under Verification</td></tr>
          </table>
        </div>
        <p style="font-size: 13px; color: #8a8292; line-height: 1.5;">
          You will receive an update as soon as our jewellery experts complete the review.
        </p>
      `;
    } else if (subType === "APPROVED") {
      subject = `Replacement Request Approved - Velouraz Order #${orderId}`;
      heading = "Your Replacement Request Has Been Approved";
      bodyHtml = `
        <p style="font-size: 14px; color: #b5adc0; line-height: 1.6; margin: 0 0 20px 0;">
          Dear <strong>${customerName}</strong>,<br><br>
          Your replacement request for Request <strong>#${requestId}</strong> has been approved by our quality control specialists. We are arranging for our logistics partner to collect the defective piece from your address.
        </p>
        <div style="background: #1e1921; border-radius: 10px; border: 1px solid #2e2633; padding: 20px; margin-bottom: 25px;">
          <table width="100%" cellpadding="6" cellspacing="0" style="font-size: 14px; color: #ffffff;">
            <tr><td width="40%" style="color: #8a8292;">Request ID:</td><td style="color: #d4af37; font-weight: bold; font-family: monospace;">#${requestId}</td></tr>
            <tr><td style="color: #8a8292;">Status:</td><td style="color: #22c55e; font-weight: bold;">Approved - Reverse Pickup Pending</td></tr>
            ${remarks ? `<tr><td style="color: #8a8292;">Admin Remarks:</td><td style="color: #ffffff;">${remarks}</td></tr>` : ""}
          </table>
        </div>
        <p style="font-size: 13px; color: #8a8292; line-height: 1.5;">
          Please ensure the jewellery piece is safely placed in its original elegant packaging or protective pouch ready for the courier pickup.
        </p>
      `;
    } else if (subType === "REJECTED") {
      subject = `Update on Your Velouraz Replacement Request #${requestId}`;
      heading = "Regarding Your Replacement Request";
      bodyHtml = `
        <p style="font-size: 14px; color: #b5adc0; line-height: 1.6; margin: 0 0 20px 0;">
          Dear <strong>${customerName}</strong>,<br><br>
          Thank you for reaching out to us. After carefully reviewing your submitted information and photographs for Request <strong>#${requestId}</strong>, our team was unable to approve this replacement request.
        </p>
        <div style="background: #1e1921; border-radius: 10px; border: 1px solid #2e2633; padding: 20px; margin-bottom: 25px;">
          <table width="100%" cellpadding="6" cellspacing="0" style="font-size: 14px; color: #ffffff;">
            <tr><td width="40%" style="color: #8a8292;">Request ID:</td><td style="color: #d4af37; font-weight: bold; font-family: monospace;">#${requestId}</td></tr>
            <tr><td style="color: #8a8292;">Status:</td><td style="color: #f43f5e; font-weight: bold;">Request Rejected</td></tr>
            <tr><td style="color: #8a8292;">Reason:</td><td style="color: #ffffff;">${remarks || "Does not meet replacement policy eligibility criteria."}</td></tr>
          </table>
        </div>
        <p style="font-size: 13px; color: #8a8292; line-height: 1.5;">
          If you believe this was in error, please reply to this email or contact our customer concierge at contact@thevelouraz.com.
        </p>
      `;
    } else if (subType === "REVERSE_SCHEDULED") {
      subject = `Reverse Pickup Scheduled - Velouraz Return (AWB: ${awbCode})`;
      heading = "Defective Item Pickup Scheduled";
      bodyHtml = `
        <p style="font-size: 14px; color: #b5adc0; line-height: 1.6; margin: 0 0 20px 0;">
          Dear <strong>${customerName}</strong>,<br><br>
          Our logistics partner <strong>${courierName}</strong> has been scheduled to collect the defective jewellery piece from your address.
        </p>
        <div style="background: #1e1921; border-radius: 10px; border: 1px solid #2e2633; padding: 20px; margin-bottom: 25px;">
          <table width="100%" cellpadding="6" cellspacing="0" style="font-size: 14px; color: #ffffff;">
            <tr><td width="40%" style="color: #8a8292;">Request ID:</td><td style="color: #d4af37; font-weight: bold; font-family: monospace;">#${requestId}</td></tr>
            <tr><td style="color: #8a8292;">Reverse Courier:</td><td style="color: #ffffff; font-weight: bold;">${courierName}</td></tr>
            <tr><td style="color: #8a8292;">Reverse AWB:</td><td style="color: #22c55e; font-weight: bold; font-family: monospace;">${awbCode}</td></tr>
            ${repData.pickupAddress ? `<tr><td style="color: #8a8292;">Pickup Address:</td><td style="color: #ffffff;">${repData.pickupAddress}</td></tr>` : ""}
          </table>
        </div>
        <div style="text-align: center; margin: 25px 0;">
          <a href="${trackingUrl}" target="_blank" style="display: inline-block; background-color: #811331; color: #ffffff; text-decoration: none; padding: 12px 26px; border-radius: 8px; font-weight: bold; font-size: 13px; letter-spacing: 1px;">
            TRACK REVERSE PICKUP
          </a>
        </div>
      `;
    } else if (subType === "RETURN_RECEIVED" || subType === "INSPECTION_PASSED") {
      subject = `Returned Item Received - Preparing Brand-New Replacement Piece (Req: #${requestId})`;
      heading = "Defective Item Received & Verified";
      bodyHtml = `
        <p style="font-size: 14px; color: #b5adc0; line-height: 1.6; margin: 0 0 20px 0;">
          Dear <strong>${customerName}</strong>,<br><br>
          The defective piece has arrived at our Indore fulfillment center and has passed our craftsmanship inspection. Our master artisans are now packaging a fresh, flawless replacement piece for immediate dispatch.
        </p>
        <div style="background: #1e1921; border-radius: 10px; border: 1px solid #2e2633; padding: 20px; margin-bottom: 25px;">
          <table width="100%" cellpadding="6" cellspacing="0" style="font-size: 14px; color: #ffffff;">
            <tr><td width="40%" style="color: #8a8292;">Request ID:</td><td style="color: #d4af37; font-weight: bold; font-family: monospace;">#${requestId}</td></tr>
            <tr><td style="color: #8a8292;">Inspection Status:</td><td style="color: #22c55e; font-weight: bold;">Passed - Approved for Dispatch</td></tr>
          </table>
        </div>
      `;
    } else if (subType === "REPLACEMENT_DISPATCHED") {
      subject = `Your Brand New Replacement Piece Has Been Dispatched! (AWB: ${awbCode})`;
      heading = "Your Replacement Piece is On Its Way";
      bodyHtml = `
        <p style="font-size: 14px; color: #b5adc0; line-height: 1.6; margin: 0 0 20px 0;">
          Dear <strong>${customerName}</strong>,<br><br>
          We are pleased to inform you that your brand-new replacement jewellery piece has been securely packed in insured luxury casing and dispatched with <strong>${courierName}</strong>.
        </p>
        <div style="background: #1e1921; border-radius: 10px; border: 1px solid #2e2633; padding: 20px; margin-bottom: 25px;">
          <table width="100%" cellpadding="6" cellspacing="0" style="font-size: 14px; color: #ffffff;">
            <tr><td width="40%" style="color: #8a8292;">Request ID:</td><td style="color: #d4af37; font-weight: bold; font-family: monospace;">#${requestId}</td></tr>
            <tr><td style="color: #8a8292;">Replacement AWB:</td><td style="color: #22c55e; font-weight: bold; font-family: monospace; font-size: 15px;">${awbCode}</td></tr>
            <tr><td style="color: #8a8292;">Courier Partner:</td><td style="color: #ffffff; font-weight: bold;">${courierName}</td></tr>
          </table>
        </div>
        <div style="text-align: center; margin: 25px 0;">
          <a href="${trackingUrl}" target="_blank" style="display: inline-block; background-color: #811331; color: #ffffff; text-decoration: none; padding: 14px 30px; border-radius: 8px; font-weight: bold; font-size: 14px; letter-spacing: 1px;">
            TRACK REPLACEMENT LIVE
          </a>
        </div>
      `;
    }

    const fromAddress = getOrderFromAddress("VELOURAZ");

    const replacementMailOptions = {
      from: fromAddress,
      replyTo: BRAND_SUPPORT_EMAIL,
      to: cleanCustomerEmail,
      subject,
      html: `
        <!DOCTYPE html>
        <html>
        <head><meta charset="utf-8"><title>${subject}</title></head>
        <body style="margin: 0; padding: 0; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; background-color: #0d0b0e; color: #ffffff;">
          <table width="100%" cellpadding="0" cellspacing="0" style="padding: 40px 20px;">
            <tr>
              <td align="center">
                <table width="100%" maxWidth="580" cellpadding="0" cellspacing="0" style="max-width: 580px; background-color: #161217; border: 1px solid #2e2633; border-radius: 14px; overflow: hidden; padding: 40px 30px;">
                  <tr>
                    <td align="center" style="padding-bottom: 20px;">
                      <h1 style="margin: 0; font-family: Georgia, serif; font-size: 26px; font-weight: normal; letter-spacing: 4px; color: #d4af37;">VELOURAZ</h1>
                      <p style="margin: 5px 0 0 0; font-size: 13px; letter-spacing: 2px; text-transform: uppercase; color: #8a8292;">Luxury Care & Guarantee</p>
                    </td>
                  </tr>
                  <tr>
                    <td style="border-top: 1px solid #2e2633; padding-top: 25px;">
                      <h2 style="font-size: 18px; font-weight: 500; color: #ffffff; margin-bottom: 14px;">${heading}</h2>
                      ${bodyHtml}
                    </td>
                  </tr>
                  <tr>
                    <td align="center" style="border-top: 1px solid #2e2633; margin-top: 30px; padding-top: 25px;">
                      <p style="font-size: 12px; color: #6b6374; margin: 0;">
                        © ${new Date().getFullYear()} VELOURAZ. All rights reserved.
                      </p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </body>
        </html>
      `,
    };

    try {
      await sendMailWithFallback(replacementMailOptions);
      console.log(`[Velouraz API] Replacement notification email sent to ${maskEmail(cleanCustomerEmail)} (Sub: ${subType})`);
      return res.status(200).json({ success: true, message: "Replacement email sent successfully." });
    } catch (repErr) {
      console.error("[Velouraz API] Failed to send replacement email:", repErr);
      return res.status(500).json({ success: false, message: repErr.message || "Failed to send replacement email." });
    }
  }

  // ─── ORDER CONFIRMATION EMAIL (AUTHENTICATED OR VERIFIED ORDER DEDUP) ────
  const orderData = body;
  const customerEmail =
    normalizeEmail(orderData.email) ||
    normalizeEmail(orderData.shippingAddress?.email) ||
    normalizeEmail(orderData.customerEmail) ||
    normalizeEmail(orderData.billing_email);

  if (!customerEmail) {
    return res.status(400).json({ error: "Customer email address is required." });
  }

  const orderLookupId = sanitizeEmailHeader(orderData.id || orderData.orderId || orderData.orderNumber || "");
  const callerAuth = await verifyCustomerOrAdminToken(req);

  let verifiedOrderRecord = null;
  if (orderLookupId) {
    try {
      const directSnap = await getDoc(doc(db, "orders", orderLookupId));
      if (directSnap.exists()) {
        verifiedOrderRecord = { id: directSnap.id, ...directSnap.data() };
      } else {
        const ordSnap = await getDocs(
          query(collection(db, "orders"), where("orderNumber", "==", orderLookupId))
        );
        if (!ordSnap.empty) {
          verifiedOrderRecord = { id: ordSnap.docs[0].id, ...ordSnap.docs[0].data() };
        }
      }
    } catch {
      verifiedOrderRecord = null;
    }
  }

  if (callerAuth.authorized) {
    if (!callerAuth.isAdmin && callerAuth.email && callerAuth.email !== customerEmail) {
      return res.status(403).json({ success: false, message: "Forbidden: Email recipient does not match authenticated account." });
    }
  } else {
    // Guest checkout fallback: verify authoritative persisted order & confirmed payment status
    if (!orderLookupId || !verifiedOrderRecord) {
      return res.status(403).json({ success: false, message: "Unverified order recipient rejected." });
    }
    const em = normalizeEmail(verifiedOrderRecord.email || verifiedOrderRecord.shippingAddress?.email);
    if (em !== customerEmail) {
      return res.status(403).json({ success: false, message: "Unverified order recipient rejected." });
    }
    const vPayStatus = String(verifiedOrderRecord.paymentStatus || "").toUpperCase();
    const vPayMethod = String(verifiedOrderRecord.paymentMethod || "").toUpperCase();
    if (vPayStatus !== "PAID" && vPayMethod !== "COD") {
      return res.status(409).json({
        success: false,
        message: "Order payment is still pending verification. Confirmation email deferred until payment settles.",
      });
    }
  }

  const rate = await checkEmailRateLimit({ key: `order_${customerEmail}`, maxCount: 6 });
  if (!rate.allowed) {
    return res.status(429).json({ success: false, message: "Order email rate limit exceeded." });
  }

  const canonicalLogKey = String(verifiedOrderRecord?.orderNumber || orderLookupId || "")
    .replace(/[^a-zA-Z0-9_-]/g, "_");
  const orderEmailLogRef = canonicalLogKey
    ? doc(db, "notificationLogs", `order_email_${canonicalLogKey}`)
    : null;

  if (orderEmailLogRef) {
    try {
      const claimed = await runTransaction(db, async (tx) => {
        const existing = await tx.get(orderEmailLogRef);
        const d = existing.exists() ? existing.data() : null;
        if (d && (d.sent === true || d.status === "SENDING")) return false;
        tx.set(orderEmailLogRef, { eventType: "order_confirmation", orderId: orderLookupId, status: "SENDING", sent: false, attempts: Number(d?.attempts || 0) + 1, claimedAt: new Date().toISOString() }, { merge: true });
        return true;
      });
      if (!claimed) {
        return res.status(200).json({ success: true, deduplicated: true, message: "Order confirmation email already sent." });
      }
    } catch {
      // allow if lock unavailable
    }
  }

  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  const OWNER_NOTIFICATION_EMAIL = "contact@thevelouraz.com";
  const configuredAdmin = sanitizeEmailHeader(
    process.env.OWNER_ORDER_EMAIL || process.env.ADMIN_EMAIL || process.env.VITE_ADMIN_EMAIL || ""
  );
  const ownerRecipients = Array.from(
    new Set(
      [OWNER_NOTIFICATION_EMAIL, configuredAdmin]
        .map((e) => String(e || "").trim().toLowerCase())
        .filter((e) => e && e.includes("@"))
    )
  ).join(", ");

  if (!smtpUser || !smtpPass) {
    console.warn(`[DEV MODE] SMTP not configured in .env. Simulated order email for Order #${orderLookupId}`);
    return res.status(200).json({
      success: true,
      simulated: true,
      message: "Dev Mode: SMTP credentials not set in .env. Email dispatch simulated.",
    });
  }

  const srcOrder = verifiedOrderRecord ? { ...verifiedOrderRecord, ...orderData } : orderData;
  const orderId = sanitizeEmailHeader(
    srcOrder.orderNumber || orderLookupId || "VEL-" + Math.floor(100000 + Math.random() * 900000)
  );
  const customerName = escapeHtml(srcOrder.customerName || srcOrder.shippingAddress?.name || "Valued Customer");
  const orderDateFormatted = new Date(srcOrder.orderDate || Date.now()).toLocaleDateString("en-IN", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  
  // Calculate Subtotal, Delivery Charges, and Discount
  const orderItems = Array.isArray(orderData.items) && orderData.items.length > 0 ? orderData.items : (srcOrder.items || []);
  const itemsTotal = orderItems.reduce(
    (acc, item) => acc + Number(item.price || 0) * Number(item.quantity || 1),
    0
  );
  const subtotal = Number(srcOrder.subtotal !== undefined ? srcOrder.subtotal : (itemsTotal || srcOrder.total || 0));
  const discountAmount = Number(srcOrder.discountAmount || 0);
  const totalVal = Number(srcOrder.totalAmount || srcOrder.total || (subtotal - discountAmount));
  const shippingFee = srcOrder.shippingFee !== undefined
    ? Number(srcOrder.shippingFee)
    : Math.max(0, totalVal - (subtotal - discountAmount));

  const subtotalFormatted = `₹${subtotal.toLocaleString("en-IN")}`;
  const shippingFormatted = shippingFee > 0 ? `₹${shippingFee.toLocaleString("en-IN")}` : "FREE";
  const discountFormatted = discountAmount > 0 ? `- ₹${discountAmount.toLocaleString("en-IN")}` : null;
  const totalFormatted = `₹${totalVal.toLocaleString("en-IN")}`;
  const addressFormatted =
    srcOrder.shippingAddress?.fullAddress ||
    `${srcOrder.shippingAddress?.address || ""}, ${srcOrder.shippingAddress?.city || ""} - ${srcOrder.shippingAddress?.pincode || ""}`;
  const paymentMethod = (srcOrder.paymentMethod || "online").toUpperCase();
  const paymentStatus = srcOrder.paymentStatus || "Paid";

  const customerMailOptions = {
    from: getOrderFromAddress("VELOURAZ"),
    replyTo: BRAND_SUPPORT_EMAIL,
    to: customerEmail,
    subject: `Order Confirmation #${orderId} - VELOURAZ`,
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>Order Confirmation #${orderId}</title>
      </head>
      <body style="margin: 0; padding: 0; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; background-color: #0d0b0e; color: #ffffff;">
        <table width="100%" cellpadding="0" cellspacing="0" style="padding: 40px 20px;">
          <tr>
            <td align="center">
              <table width="100%" maxWidth="600" cellpadding="0" cellspacing="0" style="max-width: 600px; background-color: #161217; border: 1px solid #2e2633; border-radius: 14px; overflow: hidden; padding: 40px 30px;">
                <tr>
                  <td align="center" style="padding-bottom: 20px;">
                    <h1 style="margin: 0; font-family: Georgia, serif; font-size: 26px; font-weight: normal; letter-spacing: 4px; color: #d4af37;">VELOURAZ</h1>
                  </td>
                </tr>
                <tr>
                  <td style="border-top: 1px solid #2e2633; padding-top: 25px;">
                    <h2 style="font-size: 18px; color: #ffffff; margin-bottom: 8px;">Order Confirmed!</h2>
                    <p style="font-size: 14px; color: #b5adc0; line-height: 1.6; margin: 0 0 20px 0;">
                      Dear ${customerName},<br>
                      Thank you for choosing VELOURAZ. Your order has been placed successfully and is currently being processed.
                    </p>

                    <div style="background: #1e1921; padding: 15px 20px; border-radius: 8px; margin-bottom: 25px; border-left: 3px solid #d4af37;">
                      <p style="margin: 3px 0; font-size: 14px; color: #b5adc0;"><strong>Order ID:</strong> #${orderId}</p>
                      <p style="margin: 3px 0; font-size: 14px; color: #b5adc0;"><strong>Date:</strong> ${orderDateFormatted}</p>
                      <p style="margin: 3px 0; font-size: 14px; color: #b5adc0;"><strong>Payment Method:</strong> ${paymentMethod} (${paymentStatus})</p>
                    </div>

                    <h3 style="font-size: 15px; color: #d4af37; margin-bottom: 14px;">Order Summary</h3>
                    <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse: collapse; margin-bottom: 20px;">
                      <thead>
                        <tr style="border-bottom: 1px solid #2e2633; background: #1e1921;">
                          <th style="padding: 14px; text-align: left; color: #8a8292; font-size: 14px; text-transform: uppercase;">Item</th>
                          <th style="padding: 14px; text-align: center; color: #8a8292; font-size: 14px; text-transform: uppercase;">Qty</th>
                          <th style="padding: 14px; text-align: right; color: #8a8292; font-size: 14px; text-transform: uppercase;">Price</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${formatItemsHtml(orderItems)}
                      </tbody>
                    </table>

                    <table width="100%" cellpadding="0" cellspacing="0" style="margin-top: 15px; border-top: 1px dashed #2e2633; padding-top: 15px;">
                      <tr>
                        <td style="padding: 5px 0; color: #8a8292; font-size: 14px;">Subtotal:</td>
                        <td style="padding: 5px 0; color: #ffffff; font-size: 14px; text-align: right;">${subtotalFormatted}</td>
                      </tr>
                      <tr>
                        <td style="padding: 5px 0; color: #8a8292; font-size: 14px;">Delivery Charges:</td>
                        <td style="padding: 5px 0; color: ${shippingFee === 0 ? "#22c55e" : "#ffffff"}; font-size: 14px; text-align: right; font-weight: ${shippingFee === 0 ? "bold" : "normal"};">${shippingFormatted}</td>
                      </tr>
                      ${
                        discountFormatted
                          ? `<tr>
                              <td style="padding: 5px 0; color: #22c55e; font-size: 14px;">Discount Applied:</td>
                              <td style="padding: 5px 0; color: #22c55e; font-size: 14px; text-align: right; font-weight: bold;">${discountFormatted}</td>
                            </tr>`
                          : ""
                      }
                      <tr>
                        <td style="padding: 12px 0 0 0; color: #ffffff; font-size: 16px; font-weight: bold; border-top: 1px solid #2e2633;">Total Amount Paid:</td>
                        <td style="padding: 12px 0 0 0; color: #d4af37; font-size: 18px; font-weight: bold; text-align: right; border-top: 1px solid #2e2633;">${totalFormatted}</td>
                      </tr>
                    </table>

                    <div style="margin-top: 30px; padding: 20px; background: #1e1921; border-radius: 8px;">
                      <h4 style="margin: 0 0 8px 0; font-size: 14px; color: #ffffff;">Shipping Address</h4>
                      <p style="margin: 0; font-size: 14px; color: #b5adc0; line-height: 1.5;">${escapeHtml(addressFormatted)}</p>
                    </div>
                  </td>
                </tr>
                <tr>
                  <td align="center" style="border-top: 1px solid #2e2633; margin-top: 30px; padding-top: 25px;">
                    <p style="font-size: 14px; color: #8a8292; margin: 0;">
                      Need assistance? Reply to this email or contact support at ${BRAND_SUPPORT_EMAIL}.
                    </p>
                    <p style="font-size: 14px; color: #6b6374; margin-top: 14px;">
                      © ${new Date().getFullYear()} VELOURAZ. All rights reserved.
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
      </html>
    `,
  };

  const customerPhone = escapeHtml(srcOrder.phone || srcOrder.shippingAddress?.phone || "N/A");
  const adminMailOptions = {
    from: getOrderFromAddress("VELOURAZ Orders"),
    replyTo: customerEmail,
    to: ownerRecipients,
    subject: `A New Order Received — #${orderId} (${totalFormatted}) | VELOURAZ`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 640px; padding: 22px; color: #111; border: 1px solid #e5d7c5; border-radius: 10px;">
        <h2 style="color: #811331; margin-top: 0;">A New Order Received — VELOURAZ</h2>
        <p><strong>Order ID:</strong> #${orderId}</p>
        <p><strong>Customer Name:</strong> ${customerName}</p>
        <p><strong>Customer Phone:</strong> ${customerPhone}</p>
        <p><strong>Customer Email:</strong> ${escapeHtml(customerEmail)}</p>
        <p><strong>Subtotal:</strong> ${subtotalFormatted}</p>
        <p><strong>Delivery Charges:</strong> ${shippingFormatted}</p>
        ${discountFormatted ? `<p><strong>Discount:</strong> ${discountFormatted}</p>` : ""}
        <p><strong>Total Amount:</strong> <strong style="color: #811331;">${totalFormatted}</strong></p>
        <p><strong>Payment Method:</strong> ${paymentMethod} (${escapeHtml(String(paymentStatus))})</p>
        <p><strong>Payment ID:</strong> ${escapeHtml(srcOrder.razorpayPaymentId || "Verified")}</p>
        <p><strong>Shipping Address:</strong> ${escapeHtml(addressFormatted)}</p>
        ${srcOrder.giftMessage ? `<p><strong>Gift Message:</strong> ${escapeHtml(srcOrder.giftMessage)}</p>` : ""}
        <hr />
        <h3>Purchased Items:</h3>
        <ul>
          ${orderItems.map((i) => `<li>${escapeHtml(i.name || "Jewellery Item")} (x${i.quantity || 1}) - ₹${i.price}</li>`).join("")}
        </ul>
      </div>
    `,
  };

  try {
    const results = await Promise.allSettled([
      sendMailWithFallback(customerMailOptions),
      sendMailWithFallback(adminMailOptions),
    ]);
    const custDelivered = results[0]?.status === "fulfilled";
    const successCount = results.filter((r) => r.status === "fulfilled").length;
    if (orderEmailLogRef) {
      await setDoc(
        orderEmailLogRef,
        { status: custDelivered ? "SENT" : "FAILED", sent: custDelivered, recipientEmail: maskEmail(customerEmail), sentAt: serverTimestamp() },
        { merge: true }
      ).catch(() => {});
    }
    if (!custDelivered) {
      return res.status(502).json({ success: false, message: results[0]?.reason?.message || "Order email delivery failed; safe to retry." });
    }
    console.log(`[Velouraz API] Order confirmation emails sent for Order #${orderId} (${successCount}/2 delivered)`);
    return res.status(200).json({ success: true, message: "Order emails sent successfully." });
  } catch (error) {
    if (orderEmailLogRef) {
      await setDoc(orderEmailLogRef, { status: "FAILED", sent: false, error: error?.message || "Failed" }, { merge: true }).catch(() => {});
    }
    console.error("[Velouraz API] Failed to send order confirmation emails:", error);
    return res.status(500).json({ error: error.message || "Failed to send order emails." });
  }
}

