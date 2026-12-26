import { useEffect, useState } from "react";

/**
 * Shared viewport-aware video hook for card carousels (World Edits, Reels).
 * - Uses IntersectionObserver so offscreen cards remain unmounted/paused.
 * - Automatically plays all visible cards in the viewport without hover/click.
 * - Enforces muted/playsInline and retries gracefully on media readiness events.
 */
export function useViewportVideo({ containerRef, videoRef, enabled = true, src = "" }) {
  const [isInView, setIsInView] = useState(false);
  const isSaveData =
    typeof navigator !== "undefined" && navigator.connection?.saveData === true;
  const isActive = Boolean(enabled && !isSaveData && isInView);

  useEffect(() => {
    if (!enabled || isSaveData) {
      setIsInView(false);
      return undefined;
    }

    const el = containerRef.current;
    if (!el) return undefined;

    if (typeof IntersectionObserver === "undefined") {
      setIsInView(true);
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setIsInView(entry.isIntersecting && entry.intersectionRatio >= 0.25);
      },
      { threshold: [0, 0.25, 0.5, 0.75, 1] }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [containerRef, enabled, isSaveData]);

  // Keep Android Chrome / iOS Safari muted inline playback clean and pause immediately when offscreen
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return undefined;

    if (isActive && isInView) {
      vid.defaultMuted = true;
      vid.muted = true;
      vid.playsInline = true;
      vid.setAttribute("muted", "");
      vid.setAttribute("playsinline", "");

      const tryPlay = () => {
        if (!vid.paused) return;
        const playPromise = vid.play();
        if (playPromise && typeof playPromise.catch === "function") {
          playPromise.catch(() => {});
        }
      };

      tryPlay();
      vid.addEventListener("loadeddata", tryPlay);
      vid.addEventListener("canplay", tryPlay);
      return () => {
        vid.removeEventListener("loadeddata", tryPlay);
        vid.removeEventListener("canplay", tryPlay);
      };
    }

    try {
      vid.pause();
    } catch {
      // Ignore pause on detached element
    }
    return undefined;
  }, [isActive, isInView, src, videoRef]);

  return { isInView, isActive };
}
