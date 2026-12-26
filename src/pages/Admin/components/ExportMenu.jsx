import React, { useState, useRef, useEffect } from "react";
import { Download, FileSpreadsheet, FileText, FileDown, ChevronDown, Loader2 } from "lucide-react";
import { downloadExport } from "../../../utils/exportData";

const ExportMenu = ({
  getData,
  headers,
  rows,
  filename = "velouraz-export",
  title = "Velouraz Report",
  subtitle = "",
  sheetName = "Data",
  disabled = false,
  isDarkMode = false,
  label = "Export",
}) => {
  const [open, setOpen] = useState(false);
  const [busyFormat, setBusyFormat] = useState(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [open]);

  const handleExport = async (format) => {
    setBusyFormat(format);
    try {
      const resolved = typeof getData === "function" ? getData() : { headers, rows };
      if (!resolved?.rows || resolved.rows.length === 0) {
        alert("No records available to export for the current filter.");
        return;
      }
      await downloadExport(format, {
        filename,
        title,
        subtitle,
        sheetName,
        headers: resolved.headers,
        rows: resolved.rows,
      });
      setOpen(false);
    } catch (err) {
      console.error("[Export Error]:", err);
      alert(err?.message || "Export failed. Please try again.");
    } finally {
      setBusyFormat(null);
    }
  };

  return (
    <div ref={menuRef} className="relative inline-block text-left">
      <button
        type="button"
        disabled={disabled || Boolean(busyFormat)}
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-bold transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
          isDarkMode
            ? "bg-slate-800 border-slate-700 text-slate-100 hover:bg-slate-700"
            : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50 shadow-2xs"
        }`}
        title="Export to Excel, CSV, or PDF"
      >
        {busyFormat ? (
          <Loader2 size={14} className="animate-spin text-[#811331]" />
        ) : (
          <Download size={14} className="text-[#811331]" />
        )}
        <span>{busyFormat ? `Exporting ${busyFormat.toUpperCase()}...` : label}</span>
        <ChevronDown size={13} className={`transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          className={`absolute right-0 mt-2 w-48 rounded-2xl border shadow-xl z-50 p-1.5 ${
            isDarkMode
              ? "bg-slate-900 border-slate-700 text-slate-100"
              : "bg-white border-slate-200 text-slate-800"
          }`}
        >
          <button
            type="button"
            onClick={() => handleExport("excel")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              isDarkMode ? "hover:bg-slate-800" : "hover:bg-emerald-50/70"
            }`}
          >
            <FileSpreadsheet size={15} className="text-emerald-600 shrink-0" />
            <div className="text-left">
              <div>Export Excel</div>
              <div className="text-[10px] opacity-60">.xlsx Workbook</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleExport("csv")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              isDarkMode ? "hover:bg-slate-800" : "hover:bg-blue-50/70"
            }`}
          >
            <FileText size={15} className="text-blue-600 shrink-0" />
            <div className="text-left">
              <div>Export CSV</div>
              <div className="text-[10px] opacity-60">.csv (UTF-8 Excel)</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleExport("pdf")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              isDarkMode ? "hover:bg-slate-800" : "hover:bg-rose-50/70"
            }`}
          >
            <FileDown size={15} className="text-[#811331] shrink-0" />
            <div className="text-left">
              <div>Export PDF</div>
              <div className="text-[10px] opacity-60">.pdf Formatted Report</div>
            </div>
          </button>
        </div>
      )}
    </div>
  );
};

export default ExportMenu;
