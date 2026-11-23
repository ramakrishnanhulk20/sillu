import type { Metadata } from "next";
import { Grain } from "@/components/Grain";
import { SmoothScroll } from "@/components/SmoothScroll";
import { T } from "@/components/T";
import { Hero } from "@/components/hero/Hero";

// The lab is where a screen is looked at before it becomes part of the site. Nothing links here.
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
        <section className="about">
          <T
            as="p"
            className="about-text"
            en="Sillu is a course for people new to TapeOut. You wire a chip from NAND gates in your browser and tape it out, and the chain itself checks that it works. Pass a lesson and the next one opens. In the last one you build a small computer out of the chips you made on the way."
            zh="Sillu 是为 TapeOut 新手准备的课程。你在浏览器里用 NAND 门连出一颗芯片，把它流片上链，由链本身来检查它是否正确。通过一课，下一课才会打开。最后一课，你会用自己一路做出的芯片，搭出一台小计算机。"
          />
          <T
            as="p"
            className="about-caption"
            en="The chip above is the Sillu-4 computer, circuit 19 on the Sillu processor, drawn from its netlist on X Layer."
            zh="上面这颗芯片是 Sillu-4 计算机，Sillu 处理器上的第 19 号电路，按它在 X Layer 上的网表画出。"
          />
        </section>
      </main>
    </>
  );
}
