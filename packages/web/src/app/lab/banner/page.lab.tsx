import type { Metadata } from "next";
import { XBanner } from "@/components/card/XBanner";

// The X header picture at its real size, alone on the page, so that it can be looked at and
// photographed at exactly 1500 by 500. Lab only: the published build has no /lab.
export const metadata: Metadata = {
  title: "Lab: X banner",
  robots: { index: false, follow: false },
};

export default function LabBanner() {
  return (
    <main className="lab-card">
      <XBanner />
    </main>
  );
}
