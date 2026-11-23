"use client";

import { createContext, useContext } from "react";
import type { Address, EIP1193Provider } from "viem";
import type { Tokens } from "@/lib/tapeout.ts";

/** The wallet a chip is made by. A learner keeps one for the whole course: a pass belongs to it. */
export interface Learner {
  address: Address;
  /** Made for the learner at sign-in, the learner's own, or the test node's on a private fork. */
  kind: "made" | "own" | "fork";
  provider: () => Promise<EIP1193Provider>;
  /** The two sign-in tokens the relay asks for before a free chip, or null when there are none. */
  tokens: () => Promise<Tokens | null>;
}

export interface LearnerState {
  /** False until sign-in has finished loading and knows whether someone is already signed in. */
  ready: boolean;
  /** True from the moment someone has signed in, which can be a moment before their wallet is there. */
  signedIn: boolean;
  learner: Learner | null;
  signIn: () => void;
  signOut: () => void;
}

export const LOADING: LearnerState = { ready: false, signedIn: false, learner: null, signIn: () => {}, signOut: () => {} };

export const LearnerContext = createContext<LearnerState>(LOADING);

export const useLearner = () => useContext(LearnerContext);
