import type { Metadata } from "next";
import { Grain } from "@/components/Grain";
import { SmoothScroll } from "@/components/SmoothScroll";
import { Hero } from "@/components/hero/Hero";
import { Intro } from "@/components/home/Intro";
import { Story } from "@/components/story/Story";

// The lab is where a section is looked at before it becomes part of the site. Nothing links here.
// It shows the home page as approved so far, with the section under review added below it.
export const metadata: Metadata = {
  title: "Lab",
  robots: { index: false, follow: false },
};

export default function Lab() {
  return (
    <>
      <SmoothScroll />
      <Grain />
      <main>
        <Hero />
        <Intro />
        <Story />
      </main>
    </>
  );
}
