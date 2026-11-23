import { Grain } from "@/components/Grain";
import { SmoothScroll } from "@/components/SmoothScroll";
import { Hero } from "@/components/hero/Hero";
import { Intro } from "@/components/home/Intro";

export default function Home() {
  return (
    <>
      <SmoothScroll />
      <Grain />
      <main>
        <Hero />
        <Intro />
      </main>
    </>
  );
}
