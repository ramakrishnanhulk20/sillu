import type { Metadata } from "next";
import { SocialCard } from "@/components/card/SocialCard";

// The link preview picture at its real size, alone on the page, so that it can be looked at and
// photographed at exactly 1200 by 630. Lab only: the published build has no /lab.
export const metadata: Metadata = {
  title: "Lab: link preview",
  robots: { index: false, follow: false },
};

export default function LabCard() {
  return (
    <main className="lab-card">
      <SocialCard />
    </main>
  );
}
