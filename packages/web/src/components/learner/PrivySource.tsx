"use client";

import { PrivyProvider, getIdentityToken, useIdentityToken, usePrivy, useWallets } from "@privy-io/react-auth";
import { useEffect, useMemo } from "react";
import type { Address, EIP1193Provider } from "viem";
import { PRIVY_APP_ID } from "@/lib/site.ts";
import { xlayer } from "@/lib/tapeout.ts";
import type { LearnerState } from "./learner";

/**
 * Sign-in through Privy. Someone who signs in with Google or an email address gets a wallet made for
 * them; someone who signs in with their own wallet keeps it. Which ways are offered is set in the
 * Privy dashboard, not here; this file only orders the wallets and leaves Solana ones out. Signing
 * prompts stay on: a learner sees every design before it is signed.
 */
export default function PrivySource({ report }: { report: (state: LearnerState) => void }) {
  return (
    <PrivyProvider
      appId={PRIVY_APP_ID}
      config={{
        appearance: {
          theme: "dark",
          accentColor: "#D9822B",
          landingHeader: "Sign in to Sillu",
          loginMessage: "Free with email or Google, no crypto needed. Your chips are made on X Layer and kept under this account.",
          walletChainType: "ethereum-only",
          // OKX Wallet leads the list: Sillu lives on X Layer, and that is the wallet its people hold.
          walletList: ["okx_wallet", "detected_ethereum_wallets", "metamask", "wallet_connect"],
        },
        embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" } },
        defaultChain: xlayer,
        supportedChains: [xlayer],
      }}
    >
      <Bridge report={report} />
    </PrivyProvider>
  );
}

function Bridge({ report }: { report: (state: LearnerState) => void }) {
  const { ready, authenticated, user, login, logout, getAccessToken } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { identityToken } = useIdentityToken();

  // Only a wallet Privy vouches for as this person's: the relay checks the same list.
  const linked = (user?.linkedAccounts ?? []).flatMap((a) => (a.type === "wallet" ? [a.address.toLowerCase()] : []));
  const mine = wallets.filter((w) => linked.includes(w.address.toLowerCase()));
  const wallet = mine.find((w) => w.walletClientType === "privy") ?? mine[0];
  const address = wallet?.address as Address | undefined;
  const made = wallet?.walletClientType === "privy";

  const state = useMemo<LearnerState>(
    () => ({
      ready: ready && walletsReady,
      signedIn: ready && authenticated,
      learner:
        !ready || !authenticated || wallet === undefined || address === undefined
          ? null
          : {
              address,
              kind: made ? "made" : "own",
              provider: async () => (await wallet.getEthereumProvider()) as EIP1193Provider,
              tokens: async () => {
                const access = await getAccessToken();
                const identity = identityToken ?? (await getIdentityToken());
                return access === null || identity === null ? null : { access, identity };
              },
            },
      signIn: () => login(),
      signOut: () => void logout(),
    }),
    // The wallet object is a new one on every render, so it is left out on purpose: its address and
    // kind say whether it is another wallet.
    [ready, walletsReady, authenticated, address, made, identityToken],
  );

  useEffect(() => report(state), [report, state]);
  return null;
}
