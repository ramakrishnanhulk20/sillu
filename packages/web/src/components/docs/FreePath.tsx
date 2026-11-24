"use client";

import { useEffect, useState } from "react";
import { formatEther, parseAbi } from "viem";
import { FAB, MULTICALL3, chainClient, loadCourse } from "@/lib/course.ts";

const fabAbi = parseAbi([
  "function dailyFreeCap() view returns (uint64)",
  "function freeChipsToday() view returns (uint64)",
  "function freeTriesPerLesson() view returns (uint256)",
  "function paused() view returns (bool)",
]);

interface Standing {
  paused: boolean;
  cap: number;
  usedToday: number;
  tries: number;
  free: number[];
  price: bigint | null;
}

/**
 * Whether the free lessons can be taken right now, read from the Fab when the page opens. The docs
 * describe a path that the operator opens and closes, so they say which it is today instead of
 * promising either.
 */
export function FreePath() {
  const [standing, setStanding] = useState<Standing | "failed" | null>(null);

  useEffect(() => {
    let current = true;
    (async () => {
      const client = chainClient();
      const fab = { address: FAB, abi: fabAbi } as const;
      const [course, read] = await Promise.all([
        loadCourse(client),
        client.multicall({
          multicallAddress: MULTICALL3,
          allowFailure: false,
          contracts: [
            { ...fab, functionName: "dailyFreeCap" },
            { ...fab, functionName: "freeChipsToday" },
            { ...fab, functionName: "freeTriesPerLesson" },
            { ...fab, functionName: "paused" },
          ],
        }),
      ]);
      const paid = course.find((l) => !l.free && l.priceWei > 0n);
      return { cap: Number(read[0]), usedToday: Number(read[1]), tries: Number(read[2]), paused: read[3], free: course.filter((l) => l.free).map((l) => l.place), price: paid?.priceWei ?? null };
    })().then(
      (s) => current && setStanding(s),
      () => current && setStanding("failed"),
    );
    return () => {
      current = false;
    };
  }, []);

  if (standing === null) return <p className="docs-live">Reading the Fab on X Layer...</p>;
  if (standing === "failed") return <p className="docs-live">X Layer did not answer just now, so this page cannot say whether the free lessons are open. The lesson page will.</p>;

  const lessons = standing.free.length === 0 ? "No lesson" : standing.free.length === 1 ? `Lesson ${standing.free[0]}` : `Lessons ${standing.free.slice(0, -1).join(", ")} and ${standing.free[standing.free.length - 1]}`;
  const price = standing.price === null ? "" : ` Every other lesson costs ${formatEther(standing.price)} OKB a chip.`;
  const left = standing.cap - standing.usedToday;
  const open = !standing.paused && left > 0 && standing.free.length > 0;
  return (
    <p className={`docs-live${open ? " is-open" : ""}`}>
      <span className="docs-live-tag">Live from X Layer</span>
      {standing.paused
        ? "The Fab is paused right now: no chip can be made, free or paid."
        : open
          ? `${lessons} ${standing.free.length === 1 ? "is" : "are"} free right now, with ${standing.tries} tries each. ${left} free ${left === 1 ? "chip is" : "chips are"} left for today across all learners.${price}`
          : standing.free.length === 0
            ? `No lesson is marked free right now.${price}`
            : `${lessons} ${standing.free.length === 1 ? "is" : "are"} marked free, but the free path is closed right now (today's allowance of free chips is ${standing.cap === 0 ? "zero" : "used up"}), so ${standing.free.length === 1 ? "it costs" : "they cost"} the same as the rest until it opens.${price}`}
    </p>
  );
}
