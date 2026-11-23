"use client";

import { animate } from "motion";
import { useEffect, useRef, useState } from "react";
import { chipsOnProcessor } from "@/lib/chain";
import { T } from "@/components/T";

type Reading = { status: "reading" } | { status: "read"; chips: number } | { status: "failed" };

/**
 * How many chips exist on the Sillu processor, read from X Layer when the page opens. It says so
 * while it is reading and when the chain cannot be reached; it never shows a number it did not read.
 */
export function LiveChips() {
  const [reading, setReading] = useState<Reading>({ status: "reading" });
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let current = true;
    chipsOnProcessor()
      .then((chips) => {
        if (current) setReading({ status: "read", chips });
      })
      .catch(() => {
        if (current) setReading({ status: "failed" });
      });
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    if (reading.status !== "read" || ref.current === null) return;
    const numbers = ref.current.querySelectorAll<HTMLElement>(".live-number");
    const show = (value: number) => {
      for (const node of numbers) node.textContent = String(Math.round(value));
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      show(reading.chips);
      return;
    }
    const counting = animate(0, reading.chips, { duration: 0.9, ease: "easeOut", onUpdate: show });
    return () => counting.stop();
  }, [reading]);

  if (reading.status === "reading") return <T en="reading the chain" zh="正在读取链上数据" />;
  if (reading.status === "failed") return <T en="chain not reached" zh="未能连接到链" />;
  return (
    <span ref={ref}>
      <T
        en={
          <>
            <span className="live-number">{reading.chips}</span>&nbsp;chips on the Sillu processor
          </>
        }
        zh={
          <>
            Sillu 处理器上已有&nbsp;<span className="live-number">{reading.chips}</span>&nbsp;颗芯片
          </>
        }
      />
    </span>
  );
}
