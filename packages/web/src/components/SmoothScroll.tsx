"use client";

import Lenis from "lenis";
import { useEffect } from "react";

/** Smooth scrolling for the whole page. Left off for readers who ask for reduced motion. */
export function SmoothScroll() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const lenis = new Lenis({ autoRaf: true });
    return () => lenis.destroy();
  }, []);
  return null;
}
