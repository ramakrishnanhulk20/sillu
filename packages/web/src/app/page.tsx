import { Footer } from "@/components/Footer";
import { Grain } from "@/components/Grain";
import { SmoothScroll } from "@/components/SmoothScroll";
import { Hero } from "@/components/hero/Hero";
import { Intro } from "@/components/home/Intro";
import { Story } from "@/components/story/Story";

export default function Home() {
  return (
    <>
      <SmoothScroll />
      <Grain />
      <main>
        <Hero />
        <Intro />
        <Story />
      </main>
      <Footer />
    </>
  );
}
