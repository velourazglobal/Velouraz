import Papa from "papaparse";

/**
 * Formats Firestore Timestamp, seconds object, Date, or ISO string safely.
 */
export const formatExportDate = (val) => {
  if (!val) return "";
  try {
    let dateObj = null;
    if (typeof val === "object" && typeof val.toDate === "function") {
      dateObj = val.toDate();
    } else if (typeof val === "object" && val.seconds !== undefined) {
      dateObj = new Date(val.seconds * 1000);
    } else if (typeof val === "number" || typeof val === "string") {
      dateObj = new Date(val);
    } else if (val instanceof Date) {
      dateObj = val;
    }
    if (dateObj && !Number.isNaN(dateObj.getTime())) {
      return dateObj.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    }
  } catch {
    // ignore parse errors
  }
  return String(val);
};

const normalizeCell = (val, { forSpreadsheet = false, forPdf = false } = {}) => {
  if (val === null || val === undefined) return "";
  if (typeof val === "boolean") return val ? "Yes" : "No";
  if (typeof val === "number") return Number.isFinite(val) ? val : "";

  let str = Array.isArray(val)
    ? val.map((item) => (typeof item === "object" ? JSON.stringify(item) : String(item))).join(", ")
    : typeof val === "object"
    ? JSON.stringify(val)
    : String(val);

  str = str.replace(/\r?\n/g, " ").trim();

  if (forPdf) {
    // Helvetica standard PDF font lacks the Unicode Rupee glyph (₹)
    str = str.replace(/₹/g, "INR ");
  }

  if (forSpreadsheet && typeof str === "string" && /^[=+@\t]/.test(str)) {
    // Neutralize formula injection in Excel/CSV without disturbing negative numbers
    str = `'${str}`;
  }

  return str;
};

const buildSafeFileBase = (filename = "velouraz-export") => {
  const dateStamp = new Date().toISOString().slice(0, 10);
  const clean = String(filename)
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${clean || "velouraz-export"}-${dateStamp}`;
};

const triggerBlobDownload = (blob, fullFilename) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fullFilename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/**
 * Exports rows as UTF-8 BOM CSV (clean Rupee symbol rendering in Microsoft Excel).
 */
export const exportToCSV = ({ filename, headers = [], rows = [] }) => {
  const safeRows = rows.map((row) =>
    headers.map((_, idx) => normalizeCell(row[idx], { forSpreadsheet: true }))
  );
  const csvString = Papa.unparse({ fields: headers, data: safeRows });
  const blob = new Blob(["\uFEFF" + csvString], {
    type: "text/csv;charset=utf-8;",
  });
  triggerBlobDownload(blob, `${buildSafeFileBase(filename)}.csv`);
};

/**
 * Exports rows as genuine binary .xlsx Excel workbook (lazy-loaded on demand).
 */
export const exportToExcel = async ({
  filename,
  sheetName = "Velouraz Data",
  headers = [],
  rows = [],
}) => {
  const XLSXMod = await import("xlsx");
  const XLSX = XLSXMod.default?.utils ? XLSXMod.default : XLSXMod;
  const safeRows = rows.map((row) =>
    row.map((cell) => normalizeCell(cell, { forSpreadsheet: true }))
  );
  const sheetData = [headers, ...safeRows];
  const worksheet = XLSX.utils.aoa_to_sheet(sheetData);

  // Auto-fit column widths cleanly
  worksheet["!cols"] = headers.map((header, colIdx) => {
    const headerLen = String(header || "").length;
    const maxCellLen = safeRows.reduce((max, r) => {
      const len = String(r[colIdx] ?? "").length;
      return Math.max(max, len);
    }, headerLen);
    return { wch: Math.min(46, Math.max(12, maxCellLen + 3)) };
  });

  const cleanSheetName = String(sheetName || "Data")
    .replace(/[\\/*?:[\]]/g, " ")
    .trim()
    .slice(0, 31) || "Data";

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, cleanSheetName);
  XLSX.writeFile(workbook, `${buildSafeFileBase(filename)}.xlsx`);
};

/**
 * Exports rows as a formatted tabular PDF document (lazy-loaded on demand).
 */
export const exportToPDF = async ({
  filename,
  title = "Velouraz Report",
  subtitle = "",
  headers = [],
  rows = [],
  orientation,
}) => {
  const [jspdfMod, autoTableMod] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const jsPDF = jspdfMod.jsPDF || jspdfMod.default?.jsPDF || jspdfMod.default;
  const autoTable = autoTableMod.autoTable || autoTableMod.default;

  const resolvedOrientation =
    orientation || (headers.length > 6 ? "landscape" : "portrait");
  const doc = new jsPDF({
    orientation: resolvedOrientation,
    unit: "pt",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const generatedStr = new Date().toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  // Branded Velouraz Header
  doc.setFillColor(129, 19, 49);
  doc.rect(0, 0, pageWidth, 58, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.text(`VELOURAZ  |  ${normalizeCell(title, { forPdf: true })}`, 32, 28);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  const subText = subtitle
    ? `${normalizeCell(subtitle, { forPdf: true })}  •  Generated: ${generatedStr}  •  Records: ${rows.length}`
    : `Generated: ${generatedStr}  •  Total Records: ${rows.length}`;
  doc.text(subText, 32, 45);

  const safeBody = rows.map((row) =>
    headers.map((_, idx) => normalizeCell(row[idx], { forPdf: true }))
  );

  autoTable(doc, {
    head: [headers.map((h) => normalizeCell(h, { forPdf: true }))],
    body: safeBody,
    startY: 74,
    margin: { left: 28, right: 28, bottom: 32 },
    styles: {
      fontSize: headers.length > 10 ? 7 : 8.5,
      cellPadding: 5,
      overflow: "linebreak",
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [46, 14, 67],
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    alternateRowStyles: {
      fillColor: [250, 247, 242],
    },
    didDrawPage: (data) => {
      const pageCount = doc.internal.getNumberOfPages();
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `VELOURAZ Export  •  Page ${data.pageNumber} of ${pageCount}`,
        28,
        doc.internal.pageSize.getHeight() - 14
      );
    },
  });

  doc.save(`${buildSafeFileBase(filename)}.pdf`);
};

/**
 * Unified export runner for Excel (.xlsx), CSV (.csv), and PDF (.pdf).
 */
export const downloadExport = async (format, config) => {
  if (!config || !Array.isArray(config.headers) || !Array.isArray(config.rows)) {
    throw new Error("Invalid export dataset configuration.");
  }
  if (format === "excel" || format === "xlsx") {
    return exportToExcel(config);
  }
  if (format === "csv") {
    return exportToCSV(config);
  }
  if (format === "pdf") {
    return exportToPDF(config);
  }
  throw new Error(`Unsupported export format: ${format}`);
};
