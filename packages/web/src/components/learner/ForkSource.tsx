"use client";

import { useEffect, useMemo, useState } from "react";
import type { Address } from "viem";
import { forkTokens, nodeAccounts, nodeProvider } from "@/lib/fork.ts";
import { FORK_WALLET } from "@/lib/site.ts";
import type { LearnerState } from "./learner";

/**
 * Stands in for sign-in when the site was built to read a private fork on this machine: the learner
 * is one of the fork node's own accounts, the first unless the address says ?wallet=3, and the
 * fork's token server vouches for it. See scripts/fork-stack.mjs. FORK_WALLET is null in any other
 * build, and this file is then never loaded.
 */
export default function ForkSource({ report }: { report: (state: LearnerState) => void }) {
  const fork = FORK_WALLET;
  const [address, setAddress] = useState<Address | null>(null);
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    if (fork === null) return;
    const asked = Number(new URLSearchParams(window.location.search).get("wallet") ?? "0");
    nodeAccounts(fork.rpc).then(
      (accounts) => setAddress(accounts[Number.isInteger(asked) && asked >= 0 ? asked : 0] ?? null),
      () => setAddress(null),
    );
  }, [fork]);

  const state = useMemo<LearnerState>(
    () => ({
      ready: fork !== null && address !== null,
      signedIn,
      learner:
        fork === null || address === null || !signedIn
          ? null
          : {
              address,
              kind: "fork",
              provider: async () => nodeProvider(fork.rpc),
              tokens: async () => (fork.tokensUrl === null ? null : forkTokens(fork.tokensUrl, address)),
            },
      signIn: () => setSignedIn(true),
      signOut: () => setSignedIn(false),
    }),
    [fork, address, signedIn],
  );

  useEffect(() => report(state), [report, state]);
  return null;
}
