"use client";

import { useEffect } from "react";

/**
 * Marks <html data-standalone> when running as an installed app so CSS can
 * drop website chrome and apply app behaviour (no bounce, no text selection
 * on controls, safe areas).
 */
export function StandaloneMode() {
  useEffect(() => {
    const mq = window.matchMedia("(display-mode: standalone)");
    const nav = navigator as Navigator & { standalone?: boolean };
    const apply = () => {
      const on = mq.matches || nav.standalone === true;
      document.documentElement.toggleAttribute("data-standalone", on);
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);
  return null;
}
