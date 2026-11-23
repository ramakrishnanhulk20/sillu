"use client";

import { useEffect, useRef, type ReactNode } from "react";

const LEAN_X_DEGREES = 3;
const LEAN_Y_DEGREES = 2;
const EASE = 0.08;

/**
 * The first screen's frame. It publishes three numbers as CSS variables on itself: how far the
 * screen has scrolled away (--p) and how far the die leans toward the pointer (--lx, --ly). The
 * stylesheet does the rest, so nothing in React renders while the page moves.
 */
export function HeroStage({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const leans = window.matchMedia("(pointer: fine)").matches;

    let targetX = 0;
    let targetY = 0;
    let x = 0;
    let y = 0;
    let progress = -1;
    let frame = 0;

    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      targetX = ((e.clientX - r.left) / r.width - 0.5) * 2 * LEAN_X_DEGREES;
      targetY = (0.5 - (e.clientY - r.top) / r.height) * 2 * LEAN_Y_DEGREES;
    };
    const onLeave = () => {
      targetX = 0;
      targetY = 0;
    };

    const tick = () => {
      const p = Math.min(1, Math.max(0, window.scrollY / el.offsetHeight));
      if (Math.abs(p - progress) > 0.0005) {
        progress = p;
        el.style.setProperty("--p", p.toFixed(4));
      }
      if (Math.abs(targetX - x) > 0.002 || Math.abs(targetY - y) > 0.002) {
        x += (targetX - x) * EASE;
        y += (targetY - y) * EASE;
        el.style.setProperty("--lx", x.toFixed(3));
        el.style.setProperty("--ly", y.toFixed(3));
      }
      frame = requestAnimationFrame(tick);
    };

    // The loop only runs while the first screen is on screen.
    const seen = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting && frame === 0) frame = requestAnimationFrame(tick);
      if (!entry?.isIntersecting && frame !== 0) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    });
    seen.observe(el);
    if (leans) {
      el.addEventListener("pointermove", onMove);
      el.addEventListener("pointerleave", onLeave);
    }
    return () => {
      seen.disconnect();
      if (frame !== 0) cancelAnimationFrame(frame);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return (
    <section ref={ref} className="hero">
      {children}
    </section>
  );
}
