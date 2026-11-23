"use client";

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useEffect, useRef } from "react";

/**
 * The copper trace down the side of the story. It fills as the reader scrolls, and each chapter is
 * marked as the one being read while it crosses the middle of the screen. Both are set as a CSS
 * variable and an attribute, so nothing renders in React on scroll.
 */
export function StoryRail() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const rail = ref.current;
    const story = rail?.parentElement;
    if (rail === null || story === null || story === undefined) return;
    gsap.registerPlugin(ScrollTrigger);

    const triggers = [
      ScrollTrigger.create({
        trigger: story,
        start: "top 60%",
        end: "bottom 60%",
        onUpdate: (self) => story.style.setProperty("--story", self.progress.toFixed(4)),
      }),
      ...Array.from(story.querySelectorAll<HTMLElement>("[data-chapter]"), (chapter) =>
        ScrollTrigger.create({
          trigger: chapter,
          start: "top 60%",
          end: "bottom 60%",
          onToggle: (self) => chapter.toggleAttribute("data-reading", self.isActive),
        }),
      ),
    ];
    return () => {
      for (const t of triggers) t.kill();
    };
  }, []);

  return <div ref={ref} className="story-rail" aria-hidden="true" />;
}
