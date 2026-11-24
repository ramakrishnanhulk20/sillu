import type { Metadata } from "next";
import { Footer } from "@/components/Footer";
import { Grain } from "@/components/Grain";
import { VerifyScreen } from "@/components/verify/VerifyScreen";

export const metadata: Metadata = {
  title: "Verify a chip",
  description: "Paste a wallet address. X Layer lists every chip it designed in the Sillu course and runs any of them for you, free, with no wallet.",
};

// No sign-in is loaded on this page: checking someone's chips takes no wallet, and the page shows it.
export default function VerifyPage() {
  return (
    <>
      <Grain />
      <VerifyScreen />
      <Footer />
    </>
  );
}
