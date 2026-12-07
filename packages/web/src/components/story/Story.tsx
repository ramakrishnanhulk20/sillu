import type { ReactNode } from "react";
import { T } from "@/components/T";
import { StoryRail } from "./StoryRail";
import { AdderFigure, ComputerFigure, CounterFigure, GateFigure, HalfAdderFigure } from "./figures";

function Chapter({ number, label, title, children, figure }: { number: string; label: ReactNode; title: ReactNode; children: ReactNode; figure: ReactNode }) {
  return (
    <article className="chapter" data-chapter>
      <p className="chapter-label label">
        <span className="chapter-number">{number}</span>
        {label}
      </p>
      <h2 className="chapter-title">{title}</h2>
      <div className="chapter-text">{children}</div>
      {figure}
    </article>
  );
}

/**
 * The course in five steps, each with the real thing to press: one gate, five gates that add, four
 * adders in a chain, a counter, and the computer running a program. Every figure runs the chip's
 * own netlist in the browser.
 */
export function Story() {
  return (
    <section className="story" id="how">
      <StoryRail />

      <Chapter
        number="01"
        label={<T en="The only part" zh="唯一的零件" />}
        title={<T en="It starts with one gate." zh="一切从一个门开始。" />}
        figure={<GateFigure />}
      >
        <T
          as="p"
          en={
            <>
              This is a NAND gate. It has two inputs and one output, and it does one thing: the output goes off <strong>only when both inputs are on</strong>. Press A and B and watch.
            </>
          }
          zh={
            <>
              这是一个 NAND 门。它有两个输入、一个输出，只做一件事：<strong>只有两个输入都开着</strong>，输出才会关。按一按 A 和 B 看看。
            </>
          }
        />
        <T
          as="p"
          en="TapeOut gives you this part, and one more that remembers a single bit. Everything else in the course, you build."
          zh="TapeOut 给你这个零件，外加一个能记住一位数据的零件。课程里其余的一切，都由你自己搭出来。"
        />
      </Chapter>

      <Chapter
        number="02"
        label={<T en="Lesson 6" zh="第 6 课" />}
        title={<T en="Five gates can add." zh="五个门就能做加法。" />}
        figure={<HalfAdderFigure />}
      >
        <T
          as="p"
          en={
            <>
              Wire five NAND gates this way and they add two bits. Turn both inputs on: one plus one is two, which in binary is <strong>10</strong>. One lamp is the sum, the other the carry.
            </>
          }
          zh={
            <>
              把五个 NAND 门这样连起来，它们就能把两位数相加。把两个输入都打开：一加一等于二，写成二进制就是 <strong>10</strong>。一盏灯是和，另一盏是进位。
            </>
          }
        />
        <T
          as="p"
          en="This is the half adder. The drawing is the chip itself: circuit 9 on X Layer, running here from the same wiring that is stored on chain."
          zh="这就是半加器。这张图就是芯片本身：X Layer 上的第 9 号电路，在这里按链上保存的同一份连线运行。"
        />
      </Chapter>

      <Chapter
        number="03"
        label={<T en="Lesson 8" zh="第 8 课" />}
        title={<T en="Chain four and they add real numbers." zh="连起四个，就能算真正的数。" />}
        figure={<AdderFigure />}
      >
        <T
          as="p"
          en={
            <>
              A chip you have passed becomes <strong>a block you can drop into the next one</strong>. Four full adders in a row add two four-bit numbers, each handing its carry to the next.
            </>
          }
          zh={
            <>
              你通过的芯片，会变成<strong>下一颗芯片里可以直接使用的模块</strong>。四个全加器排成一排，就能把两个 4 位数相加，每一个都把进位交给下一个。
            </>
          }
        />
        <T as="p" en="Change the numbers. Every lamp is worked out by the same 42 gates that sit on chain." zh="改一改这两个数。每一盏灯的结果，都由链上那 42 个门算出来。" />
      </Chapter>

      <Chapter
        number="04"
        label={<T en="Lesson 14" zh="第 14 课" />}
        title={<T en="Give it a memory and it counts." zh="给它记忆，它就会数数。" />}
        figure={<CounterFigure />}
      >
        <T
          as="p"
          en={
            <>
              The second part, the LATCH, holds one bit from one beat to the next. Feed a chip&apos;s own answer <strong>back into its memory</strong> and it can count.
            </>
          }
          zh={
            <>
              第二个零件 LATCH，能把一位数据从这一拍保存到下一拍。把芯片自己的输出<strong>送回它的记忆里</strong>，它就能数数了。
            </>
          }
        />
        <T as="p" en="Press Tick to give it a beat. Reset sends it back to zero." zh="按“走一拍”给它一个节拍。按“清零”让它回到零。" />
      </Chapter>

      <Chapter
        number="05"
        label={<T en="The last lesson" zh="最后一课" />}
        title={<T en="Then it runs a program." zh="然后，它开始运行程序。" />}
        figure={<ComputerFigure />}
      >
        <T
          as="p"
          en={
            <>
              Put an adder, a decoder and nine bits of memory together and you have <strong>Sillu-4</strong>, a small computer. It reads one instruction a beat.
            </>
          }
          zh={
            <>
              把加法器、译码器和九位记忆放在一起，就得到一台小计算机：<strong>Sillu-4</strong>。它每一拍读入一条指令。
            </>
          }
        />
        <T
          as="p"
          en="This program counts down from five. Step through it. Nothing here is a recording: your browser is running the 168 gates of circuit 19."
          zh="这段程序从五倒数到零。一步一步走走看。这里没有任何录像：你的浏览器正在运行第 19 号电路的 168 个门。"
        />
      </Chapter>

      <div className="story-end">
        <T as="p" className="story-end-text" en="You will build every one of these, starting with the gate." zh="上面的每一颗，你都会亲手做出来，就从这个门开始。" />
        <a className="button button-large" href="/lessons/1/">
          <T en="Build your first chip" zh="做出你的第一颗芯片" />
        </a>
      </div>
    </section>
  );
}
