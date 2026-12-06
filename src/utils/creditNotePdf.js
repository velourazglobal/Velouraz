import { amountToWordsINR, SELLER_BUSINESS_INFO } from "./orderLifecycle";

function formatAddr(addr) {
  if (!addr) return "Not specified";
  if (typeof addr === "string") return addr;
  if (addr.fullAddress) return addr.fullAddress;
  return [
    addr.flat,
    addr.address,
    addr.city,
    addr.state,
    addr.pincode,
    addr.country,
  ]
    .filter(Boolean)
    .join(", ");
}

function formatDate(val) {
  if (!val) return "N/A";
  const d = val?.seconds ? new Date(val.seconds * 1000) : new Date(val);
  if (isNaN(d.getTime())) return String(val);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
}

export function generateCreditNotePDF(creditNote, { autoPrint = true } = {}) {
  if (!creditNote) return;

  const win = window.open("", "_blank");
  if (!win) {
    alert("Please allow popups in your browser to preview, download, or print the Credit Note PDF.");
    return;
  }

  const biz = creditNote.businessDetails || SELLER_BUSINESS_INFO;
  const tax = creditNote.taxBreakup || {};
  const isTaxNote = Boolean(creditNote.isTaxCreditNote && Number(tax.totalTax || creditNote.taxAmount || 0) > 0);
  const titleText = isTaxNote ? "GST TAX CREDIT NOTE" : "CREDIT NOTE";
  const isReversed = creditNote.status === "Reversed";
  const isAmended = creditNote.status === "Amended";

  const logoUrl = typeof window !== "undefined" ? `${window.location.origin}/img/logo.png` : "/img/logo.png";

  const itemsRows = (creditNote.lineItems || [])
    .map(
      (item, idx) => `
      <tr>
        <td style="text-align:center; color:#6B7280;">${idx + 1}</td>
        <td>
          <div style="font-weight:600; color:#1F2937;">${item.productName || item.name || "Jewellery Piece"}</div>
          <div style="font-size:11px; color:#6B7280; margin-top:2px;">SKU: ${item.sku || "N/A"} ${item.variant ? `• ${item.variant}` : ""}</div>
        </td>
        <td style="text-align:center;">${item.quantity || 1}</td>
        <td style="text-align:right;">₹${Number(item.originalUnitPrice || 0).toLocaleString("en-IN")}</td>
        <td style="text-align:right;">₹${Number(item.discount || 0).toLocaleString("en-IN")}</td>
        <td style="text-align:right;">₹${Number(item.taxableValue || 0).toLocaleString("en-IN")}</td>
        <td style="text-align:center;">${Number(item.gstRate || 0)}%</td>
        <td style="text-align:right;">₹${Number(item.cgst || 0).toLocaleString("en-IN")}</td>
        <td style="text-align:right;">₹${Number(item.sgst || 0).toLocaleString("en-IN")}</td>
        <td style="text-align:right;">₹${Number(item.igst || 0).toLocaleString("en-IN")}</td>
        <td style="text-align:right; font-weight:700; color:#2e0e43;">₹${Number(item.totalAmount || 0).toLocaleString("en-IN")}</td>
      </tr>`
    )
    .join("");

  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>${titleText} - ${creditNote.creditNoteNumber || creditNote.id}</title>
        <style>
          @page { size: A4; margin: 12mm; }
          * { box-sizing: border-box; }
          body { font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1F2937; margin: 0; padding: 20px; background: #fff; font-size: 12.5px; }
          .toolbar { display: flex; justify-content: flex-end; gap: 10px; margin-bottom: 16px; padding-bottom: 12px; border-bottom: 1px dashed #E5E7EB; }
          .btn { padding: 8px 16px; border-radius: 8px; border: 1px solid #2e0e43; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; cursor: pointer; }
          .btn-primary { background: #2e0e43; color: #fff; }
          .btn-secondary { background: #fff; color: #2e0e43; }
          @media print { .toolbar { display: none !important; } body { padding: 0; } }
          .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #2e0e43; padding-bottom: 16px; margin-bottom: 18px; position: relative; }
          .brand-wrap { display: flex; align-items: center; gap: 12px; }
          .brand-logo { height: 42px; object-fit: contain; }
          .brand-title { font-family: Georgia, serif; font-size: 24px; font-weight: 800; color: #2e0e43; letter-spacing: 0.12em; margin: 0; }
          .doc-title { font-size: 17px; font-weight: 800; color: #811331; letter-spacing: 0.08em; text-align: right; }
          .meta { text-align: right; font-size: 12px; color: #4B5563; line-height: 1.6; margin-top: 4px; }
          .status-stamp { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.1em; margin-top: 4px; border: 1px solid; }
          .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 18px; }
          .box { background: #FAF8F5; border: 1px solid #E5E7EB; border-radius: 8px; padding: 12px 14px; line-height: 1.5; }
          .box-title { font-size: 10.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.12em; color: #7B6D63; border-bottom: 1px solid #E5E7EB; padding-bottom: 5px; margin-bottom: 8px; }
          table { width: 100%; border-collapse: collapse; margin-bottom: 18px; font-size: 11.5px; }
          th { background: #2e0e43; color: #fff; text-transform: uppercase; font-size: 10px; letter-spacing: 0.08em; padding: 9px 7px; text-align: left; }
          td { padding: 9px 7px; border-bottom: 1px solid #E5E7EB; vertical-align: top; }
          .bottom-grid { display: grid; grid-template-columns: 1.2fr 1fr; gap: 20px; align-items: start; margin-top: 10px; }
          .summary { background: #FAF8F5; border: 1px solid #E5E7EB; border-radius: 8px; padding: 12px 16px; }
          .sum-row { display: flex; justify-content: space-between; padding: 4px 0; color: #4B5563; font-size: 12.5px; }
          .sum-grand { display: flex; justify-content: space-between; padding-top: 10px; margin-top: 6px; border-top: 2px solid #2e0e43; font-weight: 800; font-size: 15px; color: #2e0e43; }
          .words { margin-top: 10px; padding: 8px 12px; background: #F5EFE6; border-radius: 6px; font-size: 11.5px; color: #2A2623; }
          .sign-box { margin-top: 28px; display: flex; justify-content: space-between; align-items: flex-end; border-top: 1px solid #E5E7EB; padding-top: 16px; }
          .terms { font-size: 11px; color: #6B7280; max-width: 62%; line-height: 1.5; }
          .sig-area { text-align: right; min-width: 180px; }
          .sig-line { border-top: 1px solid #374151; margin-top: 34px; padding-top: 4px; font-size: 11px; font-weight: 700; color: #111827; }
        </style>
      </head>
      <body>
        <div class="toolbar">
          <button class="btn btn-secondary" onclick="window.close()">Close</button>
          <button class="btn btn-primary" onclick="window.print()">Download / Print PDF</button>
        </div>

        <div class="header">
          <div>
            <div class="brand-wrap">
              <img src="${logoUrl}" alt="VELOURAZ" class="brand-logo" onerror="this.style.display='none'" />
              <div>
                <h1 class="brand-title">${biz.businessName || biz.name || "VELOURAZ"}</h1>
                <div style="font-size:11px; color:#6B7280;">${biz.legalName || "House of Velouraz"}</div>
              </div>
            </div>
            <div style="margin-top:8px; font-size:11.5px; color:#4B5563; max-width:340px;">
              ${biz.address}<br/>
              ${biz.gstin ? `<strong>GSTIN:</strong> ${biz.gstin}<br/>` : ""}
              <strong>Email:</strong> ${biz.email} | <strong>Web:</strong> ${biz.website}
            </div>
          </div>

          <div class="meta">
            <div class="doc-title">${titleText}</div>
            <div><strong>Credit Note #:</strong> ${creditNote.creditNoteNumber}</div>
            <div><strong>Issue Date:</strong> ${formatDate(creditNote.creditNoteDate)}</div>
            <div><strong>Original Invoice #:</strong> ${creditNote.originalInvoiceNumber || creditNote.originalInvoiceId || "N/A"}</div>
            <div><strong>Original Invoice Date:</strong> ${formatDate(creditNote.originalInvoiceDate)}</div>
            <div><strong>Order Reference:</strong> #${creditNote.orderNumber || creditNote.orderId}</div>
            <div class="status-stamp" style="${
              isReversed
                ? "background:#FEF2F2; color:#B91C1C; border-color:#FCA5A5;"
                : isAmended
                ? "background:#FFFBEB; color:#B45309; border-color:#FCD34D;"
                : "background:#ECFDF5; color:#047857; border-color:#6EE7B7;"
            }">
              Status: ${creditNote.status || "Issued"}
            </div>
          </div>
        </div>

        <div class="grid">
          <div class="box">
            <div class="box-title">Customer / Recipient Details</div>
            <div><strong>Name:</strong> ${creditNote.customerName || "Valued Customer"}</div>
            <div><strong>Email:</strong> ${creditNote.customerEmail || "N/A"}</div>
            <div><strong>Phone:</strong> ${creditNote.customerPhone || "N/A"}</div>
            ${creditNote.customerGstin ? `<div><strong>Customer GSTIN:</strong> ${creditNote.customerGstin}</div>` : ""}
            <div style="margin-top:4px;"><strong>Billing Address:</strong> ${formatAddr(creditNote.billingAddress || creditNote.shippingAddress)}</div>
          </div>

          <div class="box">
            <div class="box-title">Credit Note Reference & Adjustment</div>
            <div><strong>Credit Reason:</strong> ${creditNote.reason || "Order Adjustment"}</div>
            <div><strong>Original Payment Method:</strong> ${creditNote.originalPaymentMethod || "Online"}</div>
            <div><strong>Supply Type:</strong> ${tax.supplyType || "Commercial"}</div>
            <div><strong>Refund Status:</strong> ${creditNote.refundStatus || "Pending"}</div>
            <div><strong>Adjustment Scope:</strong> ${creditNote.isPartial ? "Partial Credit Note" : "Full Order Credit Note"}</div>
          </div>
        </div>

        <table>
          <thead>
            <tr>
              <th style="text-align:center; width:28px;">#</th>
              <th>Product & SKU</th>
              <th style="text-align:center; width:38px;">Qty</th>
              <th style="text-align:right;">Unit Price</th>
              <th style="text-align:right;">Disc.</th>
              <th style="text-align:right;">Taxable</th>
              <th style="text-align:center;">GST%</th>
              <th style="text-align:right;">CGST</th>
              <th style="text-align:right;">SGST</th>
              <th style="text-align:right;">IGST</th>
              <th style="text-align:right;">Total</th>
            </tr>
          </thead>
          <tbody>
            ${itemsRows || `<tr><td colspan="11" style="text-align:center; color:#9CA3AF;">No line items</td></tr>`}
          </tbody>
        </table>

        <div class="bottom-grid">
          <div>
            <div class="words">
              <strong>Total Credit Value in Words:</strong><br/>
              ${amountToWordsINR(creditNote.totalAmount)}
            </div>
            <div style="margin-top:10px; font-size:11.5px; color:#4B5563;">
              <strong>Note:</strong> Issued against Invoice #${creditNote.originalInvoiceNumber || creditNote.orderNumber} in accordance with applicable accounting and GST adjustment norms.
            </div>
          </div>

          <div class="summary">
            <div class="sum-row"><span>Subtotal Adjustment:</span><span>₹${Number(creditNote.subtotalAdjustment || 0).toLocaleString("en-IN")}</span></div>
            <div class="sum-row"><span>Discount Adjustment:</span><span>- ₹${Number(creditNote.discountAdjustment || 0).toLocaleString("en-IN")}</span></div>
            <div class="sum-row"><span>Shipping Adjustment:</span><span>₹${Number(creditNote.shippingAdjustment || 0).toLocaleString("en-IN")}</span></div>
            <div class="sum-row"><span>Total Taxable Value:</span><span>₹${Number(creditNote.taxableValue || 0).toLocaleString("en-IN")}</span></div>
            ${Number(tax.cgst || 0) > 0 ? `<div class="sum-row"><span>CGST:</span><span>₹${Number(tax.cgst).toLocaleString("en-IN")}</span></div>` : ""}
            ${Number(tax.sgst || 0) > 0 ? `<div class="sum-row"><span>SGST:</span><span>₹${Number(tax.sgst).toLocaleString("en-IN")}</span></div>` : ""}
            ${Number(tax.igst || 0) > 0 ? `<div class="sum-row"><span>IGST:</span><span>₹${Number(tax.igst).toLocaleString("en-IN")}</span></div>` : ""}
            <div class="sum-row"><span>Total Tax Adjustment:</span><span>₹${Number(creditNote.taxAmount || tax.totalTax || 0).toLocaleString("en-IN")}</span></div>
            <div class="sum-grand"><span>Total Credit Note Value:</span><span>₹${Number(creditNote.totalAmount || 0).toLocaleString("en-IN")}</span></div>
            <div class="sum-row" style="margin-top:6px; font-weight:700; color:#047857;">
              <span>Linked Refund Amount:</span>
              <span>₹${Number(creditNote.refundAmount ?? creditNote.totalAmount ?? 0).toLocaleString("en-IN")}</span>
            </div>
          </div>
        </div>

        <div class="sign-box">
          <div class="terms">
            <strong>Terms & Conditions:</strong><br/>
            1. This Credit Note is valid solely against the referenced Original Invoice and Order.<br/>
            2. Issuance of a Credit Note is an accounting adjustment; actual monetary refund depends on payment settlement status and gateway timelines (3–7 business days).<br/>
            3. Issued records are immutable. Any corrections are recorded via an auditable amendment/reversal.<br/>
            4. Subject to Indore, Madhya Pradesh jurisdiction.
          </div>
          <div class="sig-area">
            <div style="font-size:11px; color:#6B7280;">For <strong>${biz.legalName || "House of Velouraz"}</strong></div>
            <div class="sig-line">Authorized Signatory</div>
          </div>
        </div>

        ${
          autoPrint
            ? `<script>window.onload = function() { setTimeout(function() { window.print(); }, 350); };</script>`
            : ""
        }
      </body>
    </html>
  `;

  win.document.write(html);
  win.document.close();
}
