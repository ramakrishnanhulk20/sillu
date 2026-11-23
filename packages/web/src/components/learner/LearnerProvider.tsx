"use client";

import dynamic from "next/dynamic";
import { useState, type ReactNode } from "react";
import { FORK_WALLET } from "@/lib/site.ts";
import { LearnerContext, LOADING, type LearnerState } from "./learner";

// Sign-in is a large piece of code and only a lesson needs it. It loads beside the page, after it:
// the editor works at once, and the tape-out button learns who the learner is when sign-in arrives.
const PrivySource = dynamic(() => import("./PrivySource"), { ssr: false });
const ForkSource = dynamic(() => import("./ForkSource"), { ssr: false });

export function LearnerProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<LearnerState>(LOADING);
  return (
    <LearnerContext.Provider value={state}>
      {children}
      {FORK_WALLET === null ? <PrivySource report={setState} /> : <ForkSource report={setState} />}
    </LearnerContext.Provider>
  );
}
