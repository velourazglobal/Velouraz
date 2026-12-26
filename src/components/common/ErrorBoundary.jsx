import React from "react";

const CHUNK_RELOAD_KEY = "velouraz_chunk_reload_at";
const CHUNK_RELOAD_COOLDOWN_MS = 15000;

function isChunkLoadError(error) {
  const msg = String(error?.message || error || "");
  return (
    error?.name === "ChunkLoadError" ||
    /ChunkLoadError/i.test(msg) ||
    /Failed to fetch dynamically imported module/i.test(msg) ||
    /Importing a module script failed/i.test(msg) ||
    /Loading chunk [\w-]+ failed/i.test(msg)
  );
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("[Velouraz ErrorBoundary]:", error, errorInfo);

    if (typeof window !== "undefined" && isChunkLoadError(error)) {
      try {
        const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
        const now = Date.now();
        if (!lastReload || now - lastReload > CHUNK_RELOAD_COOLDOWN_MS) {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
          window.location.reload();
        }
      } catch {
        // Ignore storage restrictions and show fallback UI
      }
    }
  }

  handleReload = () => {
    window.location.reload();
  };

  handleGoHome = () => {
    window.location.assign("/");
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#FAF6F0] text-[#2A2623] flex items-center justify-center px-6 py-16 font-sans">
          <div className="max-w-md w-full bg-white border border-[#E8DFC8] rounded-3xl p-8 text-center shadow-[0_20px_50px_rgba(46,14,67,0.08)] space-y-5">
            <img
              src="/img/logo.webp"
              onError={(e) => {
                e.currentTarget.onerror = null;
                e.currentTarget.src = "/img/logo.png";
              }}
              alt="Velouraz"
              width={160}
              height={48}
              className="h-10 w-auto mx-auto object-contain"
            />
            <div className="space-y-2">
              <h1 className="font-serif text-2xl sm:text-3xl text-[#2e0e43] font-normal">
                We’re refreshing your view
              </h1>
              <p className="text-sm text-[#7B6D63] leading-relaxed">
                A new version of Velouraz may have been published or a page resource failed to load. Please reload to continue seamlessly.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
              <button
                type="button"
                onClick={this.handleReload}
                className="px-6 py-3 rounded-xl bg-[#2e0e43] text-white text-xs font-semibold uppercase tracking-[0.2em] hover:bg-[#5E0B24] transition-colors cursor-pointer"
              >
                Reload Page
              </button>
              <button
                type="button"
                onClick={this.handleGoHome}
                className="px-6 py-3 rounded-xl border border-[#C8A46A] text-[#2e0e43] text-xs font-semibold uppercase tracking-[0.2em] hover:bg-[#FAF6F0] transition-colors cursor-pointer"
              >
                Back to Home
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
