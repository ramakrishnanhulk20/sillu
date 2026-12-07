import { T } from "@/components/T";

/** The quiet paragraph under the first screen: what Sillu is, and what the chip above it is. */
export function Intro() {
  return (
    <section className="about">
      <T
        as="p"
        className="about-text"
        en="Sillu teaches chip design from scratch. You wire a chip from NAND gates in your browser, then tape it out: TapeOut makes it as a real circuit on X Layer, a public blockchain, and the chain itself checks that it works. You can practise any lesson; you tape them out in order, and each pass opens the next. In the last one you build a small computer out of the chips you made on the way."
        zh="Sillu 从零开始教你设计芯片。你在浏览器里用 NAND 门连出一颗芯片，然后把它流片：TapeOut 会在公链 X Layer 上把它做成真正的电路，由链本身来检查它是否正确。每一课都可以先练习；流片要按顺序来，每通过一课，下一课的流片就会打开。最后一课，你会用自己一路做出的芯片，搭出一台小计算机。"
      />
      <T
        as="p"
        className="about-caption"
        en="The chip above is the Sillu-4 computer, circuit 19 on the Sillu processor, drawn from its netlist on X Layer."
        zh="上面这颗芯片是 Sillu-4 计算机，Sillu 处理器上的第 19 号电路，按它在 X Layer 上的网表画出。"
      />
    </section>
  );
}
