import data from "../data/chips.json" with { type: "json" };
import type { Design, DesignNode, Source } from "./design.ts";
import type { Words } from "./lesson-text.ts";

/**
 * A lesson is a short run of frames, one idea each. The learner plays with a live part and finds its
 * rule, answers one question about what they saw, and only then builds, on a board that starts
 * partly made in the first lessons and empty later. Beginners learn more from a solved example and
 * then a part-made one than from a blank page, and the help has to be skippable for those who know.
 */
export type FigureSpec =
  /** A small circuit drawn in full, so its wiring can be read. Blocks in it are chips from earlier lessons. */
  | { kind: "circuit"; design: Design; ins: string[]; outs: string[]; set?: number[]; claim: Claim }
  /** The lesson's own finished chip as one closed box: what it does, without how. */
  | { kind: "chip"; set?: number[] };

/** What a drawn circuit is said to be. scripts/check-frames.ts holds every figure to its claim. */
export type Claim = "same-as-lesson" | "opposite-of-lesson" | "nand" | "not";

export type Goal =
  /** Reach lamps that read exactly this. For a figure with memory: after a beat. */
  | { kind: "outs"; outs: number[] }
  /** Set the switches like this. `reads` is what the lamps then show, which the text may speak of. */
  | { kind: "inputs"; inputs: number[]; reads: number[] }
  /** Press switches this many times: enough to have looked. */
  | { kind: "presses"; count: number };

export interface Choice {
  label: Words;
  right: boolean;
  /** What the lesson says back to this answer, right or wrong. */
  reply: Words;
}

/** Something a frame's words rest on: with these switches, or after these beats, the lamps read this. */
export interface Fact {
  set?: number[];
  beats?: number[][];
  reads: number[];
}

export type Frame =
  | { kind: "toy"; title: Words; say: Words; figure: FigureSpec; task: Words; goal: Goal; found: Words; facts?: Fact[] }
  | { kind: "ask"; title: Words; say: Words; figure: FigureSpec; question: Words; choices: Choice[]; found: Words; predict?: boolean; facts?: Fact[] }
  | { kind: "build"; title: Words; say: Words; start?: Design; first?: { say: Words; why: Words } };

const input = (index: number): Source => ({ from: "input", index });
const A = input(0);
const B = input(1);
const out = (id: string, port = 0): Source => ({ from: "node", id, port });
const nand = (id: string, a: Source | null, b: Source | null): DesignNode => ({ id, kind: "nand", ins: [a, b] });
/** The finished chip of an earlier lesson, as one block inside a figure. */
const block = (id: string, lesson: number, ins: Source[]): DesignNode => {
  const chip = data.chips.find((c) => c.lesson === lesson);
  if (chip === undefined) throw new Error(`no chip for lesson ${lesson}`);
  return { id, kind: "ref", chipId: chip.id, nOut: chip.nOut, ins };
};
const bits = (value: number, count: number) => Array.from({ length: count }, (_, i) => (value >> i) & 1);

const NAND_ALONE: Design = { nIn: 2, nOut: 1, nodes: [nand("s1", A, B)], outs: [out("s1")] };
const NOT_FROM_NAND: Design = { nIn: 1, nOut: 1, nodes: [nand("s1", A, A)], outs: [out("s1")] };
const AND_FROM_NANDS: Design = { nIn: 2, nOut: 1, nodes: [nand("s1", A, B), nand("s2", out("s1"), out("s1"))], outs: [out("s2")] };
const OR_FROM_NANDS: Design = { nIn: 2, nOut: 1, nodes: [nand("s1", A, A), nand("s2", B, B), nand("s3", out("s1"), out("s2"))], outs: [out("s3")] };
const XOR_FROM_NANDS: Design = {
  nIn: 2,
  nOut: 1,
  nodes: [nand("s1", A, B), nand("s2", A, out("s1")), nand("s3", B, out("s1")), nand("s4", out("s2"), out("s3"))],
  outs: [out("s4")],
};
const HALF_ADDER_FROM_CHIPS: Design = { nIn: 2, nOut: 2, nodes: [block("x", 4, [A, B]), block("a", 2, [A, B])], outs: [out("x"), out("a")] };
const FULL_ADDER_FROM_CHIPS: Design = {
  nIn: 3,
  nOut: 2,
  nodes: [block("h1", 6, [A, B]), block("h2", 6, [out("h1", 0), input(2)]), block("o", 3, [out("h1", 1), out("h2", 1)])],
  outs: [out("h2", 0), out("o")],
};
const ADDER_FROM_CHIPS: Design = {
  nIn: 9,
  nOut: 5,
  nodes: [
    block("f1", 7, [input(0), input(4), input(8)]),
    block("f2", 7, [input(1), input(5), out("f1", 1)]),
    block("f3", 7, [input(2), input(6), out("f2", 1)]),
    block("f4", 7, [input(3), input(7), out("f3", 1)]),
  ],
  outs: [out("f1", 0), out("f2", 0), out("f3", 0), out("f4", 0), out("f4", 1)],
};
const INCREMENTER_FROM_CHIPS: Design = {
  nIn: 4,
  nOut: 4,
  nodes: [block("n", 1, [input(0)]), block("h2", 6, [input(1), input(0)]), block("h4", 6, [input(2), out("h2", 1)]), block("x", 4, [input(3), out("h4", 1)])],
  outs: [out("n"), out("h2", 0), out("h4", 0), out("x")],
};
const ZERO_FROM_CHIPS: Design = {
  nIn: 4,
  nOut: 1,
  nodes: [block("o1", 3, [input(0), input(1)]), block("o2", 3, [input(2), input(3)]), block("o3", 3, [out("o1"), out("o2")]), block("n", 1, [out("o3")])],
  outs: [out("n")],
};
const REGISTER_FROM_CHIPS: Design = {
  nIn: 5,
  nOut: 4,
  nodes: [0, 1, 2, 3].map((i) => block(`m${i}`, 12, [input(i), input(4)])),
  outs: [0, 1, 2, 3].map((i) => out(`m${i}`)),
};

/** One instruction for the Sillu-4 computer, as its seven switches: three for the operation, four for the number. */
const instruction = (op: number, n: number) => [...bits(op, 3), ...bits(n, 4)];
const NUMBER_PINS = ["1", "2", "4", "8"];

const AUTHORED: Record<string, Frame[]> = {
  "NOT gate": [
    {
      kind: "toy",
      title: { en: "Meet your only part", zh: "认识你唯一的零件" },
      say: {
        en: "Every chip in this course is made from one kind of part: the NAND gate. It has two inputs on its left and one output on its right. Here the two switches are its inputs, and the lamp shows its output.",
        zh: "这门课里的每一颗芯片都只用一种零件做成：NAND 门。它左边有两个输入，右边有一个输出。这里的两个开关就是它的输入，灯显示它的输出。",
      },
      figure: { kind: "circuit", design: NAND_ALONE, ins: ["A", "B"], outs: ["lamp"], set: [0, 0], claim: "nand" },
      task: { en: "Press the switches. Find the one setting that turns the lamp off.", zh: "点一点开关。找出唯一能让灯熄灭的那种组合。" },
      goal: { kind: "outs", outs: [0] },
      found: {
        en: "You found it. A NAND gate is on, unless both of its inputs are on. That one rule is all a computer is made of.",
        zh: "你找到了。NAND 门总是亮的，除非它的两个输入都是开的。一台计算机就是由这一条规则搭出来的。",
      },
    },
    {
      kind: "ask",
      predict: true,
      title: { en: "One switch, both inputs", zh: "一个开关，接两个输入" },
      say: {
        en: "Same gate, one change: both of its inputs are now joined to switch A. Whatever A is, both inputs are.",
        zh: "还是同一个门，只改了一处：它的两个输入现在都接在开关 A 上。A 是什么，两个输入就都是什么。",
      },
      figure: { kind: "circuit", design: NOT_FROM_NAND, ins: ["A"], outs: ["lamp"], set: [0], claim: "not" },
      question: { en: "A is off and the lamp is on. What will the lamp do when you turn A on?", zh: "现在 A 是关的，灯是亮的。把 A 打开时，灯会怎样？" },
      facts: [
        { set: [0], reads: [1] },
        { set: [1], reads: [0] },
      ],
      choices: [
        {
          label: { en: "It turns off", zh: "它会熄灭" },
          right: true,
          reply: { en: "Right. Turning A on turns both inputs on, and that is the one setting where a NAND is off. Press A and see.", zh: "对。打开 A 就等于两个输入都开了，而这正是 NAND 熄灭的唯一情况。点一下 A 看看。" },
        },
        {
          label: { en: "It stays on", zh: "它保持亮着" },
          right: false,
          reply: { en: "Think of the rule you just found: a NAND is off when both inputs are on. Here A feeds both. Press A and watch, then answer again.", zh: "想想你刚找到的规则：两个输入都开时，NAND 是灭的。这里 A 同时接着两个输入。点一下 A 看看，再回答一次。" },
        },
        {
          label: { en: "Nothing, until a second switch is set", zh: "不会变，要等第二个开关" },
          right: false,
          reply: { en: "There is no second switch here: both inputs come from A. Press A and watch, then answer again.", zh: "这里没有第二个开关：两个输入都来自 A。点一下 A 看看，再回答一次。" },
        },
      ],
      found: {
        en: "The lamp always shows the opposite of A. A part that turns a signal over is called a NOT gate, and you have just seen how to make one from a NAND.",
        zh: "灯显示的永远与 A 相反。能把信号翻转过来的零件叫作 NOT 门，而你刚刚看到了怎样用一个 NAND 做出它。",
      },
    },
    {
      kind: "build",
      title: { en: "Now build it", zh: "现在动手做" },
      say: { en: "Build the NOT gate you just saw: one NAND, both inputs from A. The guide shows every press.", zh: "把你刚才看到的 NOT 门做出来：一个 NAND，两个输入都接 A。向导会告诉你每一步点哪里。" },
    },
  ],

  "AND gate": [
    {
      kind: "ask",
      title: { en: "What AND asks for", zh: "AND 要的是什么" },
      say: {
        en: "An AND gate is on only when A and B are both on, like a safe that opens only when two keys are turned together. Below is the NAND you already know. Try all four settings of the switches.",
        zh: "AND 门只有在 A 和 B 都开的时候才亮，就像一个需要两把钥匙同时转动才能打开的保险箱。下面是你已经认识的 NAND。把开关的四种组合都试一遍。",
      },
      figure: { kind: "circuit", design: NAND_ALONE, ins: ["A", "B"], outs: ["lamp"], set: [0, 0], claim: "opposite-of-lesson" },
      question: { en: "How does this NAND compare with what AND asks for?", zh: "这个 NAND 和 AND 要的结果相比，怎么样？" },
      choices: [
        {
          label: { en: "It is the exact opposite, every time", zh: "每一次都正好相反" },
          right: true,
          reply: { en: "Right. Where AND should be off, the lamp is on. Where AND should be on, with both switches on, the lamp is off.", zh: "对。AND 该灭的时候，灯是亮的；AND 该亮的时候，也就是两个开关都开时，灯却灭了。" },
        },
        {
          label: { en: "It is the same", zh: "完全一样" },
          right: false,
          reply: { en: "Turn both switches on. AND should be on there, and the lamp is off. Try the other settings too, then answer again.", zh: "把两个开关都打开。这时 AND 应该亮，可是灯是灭的。再试试别的组合，然后再回答一次。" },
        },
        {
          label: { en: "It is wrong on one setting only", zh: "只有一种组合不对" },
          right: false,
          reply: { en: "Try all four. With both off, AND should be off, and the lamp is on. It disagrees every time, not once.", zh: "把四种都试一遍。两个都关时，AND 应该是灭的，灯却亮着。它每一次都不一样，而不是只有一次。" },
        },
      ],
      found: { en: "So an AND gate is a NAND with its answer turned over.", zh: "所以，AND 门就是把 NAND 的答案翻转过来。" },
    },
    {
      kind: "ask",
      title: { en: "Turn it over", zh: "把它翻转过来" },
      say: {
        en: "You already know a part that turns a signal over: the NOT gate from lesson 1. Here it sits after the NAND. Press the switches and watch both gates.",
        zh: "你已经认识一个能翻转信号的零件：第 1 课的 NOT 门。在这里，它接在 NAND 的后面。点一点开关，看看两个门各自的变化。",
      },
      figure: { kind: "circuit", design: AND_FROM_NANDS, ins: ["A", "B"], outs: ["lamp"], set: [1, 0], claim: "same-as-lesson" },
      question: { en: "What is the second gate doing?", zh: "第二个门在做什么？" },
      choices: [
        {
          label: { en: "Turning the first gate's answer over", zh: "把第一个门的答案翻转过来" },
          right: true,
          reply: { en: "Right. Both of its inputs come from the first gate, so it is the NOT gate from lesson 1.", zh: "对。它的两个输入都来自第一个门，所以它就是第 1 课的 NOT 门。" },
        },
        {
          label: { en: "Reading A and B a second time", zh: "把 A 和 B 再读一遍" },
          right: false,
          reply: { en: "Follow its wires back: neither reaches a switch. Both come from the first gate's output. Answer again.", zh: "顺着它的线往回看：没有一根接到开关上，两根都来自第一个门的输出。再回答一次。" },
        },
        {
          label: { en: "Passing the signal on unchanged", zh: "原样把信号传下去" },
          right: false,
          reply: { en: "Turn both switches on. The first gate goes dark and the lamp lights: the second gate changed it. Answer again.", zh: "把两个开关都打开。第一个门暗了，灯却亮了：是第二个门把它改变了。再回答一次。" },
        },
      ],
      found: { en: "NAND, then NOT. That is an AND gate, and it takes two parts.", zh: "先 NAND，再 NOT。这就是 AND 门，一共用两个零件。" },
    },
    {
      kind: "build",
      title: { en: "Build the AND gate", zh: "做出 AND 门" },
      say: {
        en: "The first gate is already on the board, reading A and B. Add a second gate and make it turn the first one's answer over.",
        zh: "第一个门已经放在板上，接着 A 和 B。再添加第二个门，让它把第一个门的答案翻转过来。",
      },
      start: { nIn: 2, nOut: 1, nodes: [nand("s1", A, B)], outs: [null] },
      // Without this the guide would point at the lamp, and a learner who wires gate 1 straight to
      // it has built a NAND, which is the opposite of what the lesson asks for.
      first: {
        say: { en: "Press Add NAND. The chip needs a second gate, to turn the first one's answer over.", zh: "点“添加 NAND”。这颗芯片还需要第二个门，用来把第一个门的答案翻转过来。" },
        why: { en: "A gate turns a signal over when both of its inputs are joined to that signal.", zh: "把一个门的两个输入都接到同一个信号上，它就会把这个信号翻转。" },
      },
    },
  ],

  "OR gate": [
    {
      kind: "toy",
      title: { en: "What OR asks for", zh: "OR 要的是什么" },
      say: {
        en: "An OR gate is on when A is on, or B is on, or both. Think of a doorbell with one button at the front door and one at the back. Here is a finished OR gate in a closed box.",
        zh: "A 开着，或者 B 开着，或者两个都开着，OR 门就亮。想象一个门铃，前门一个按钮，后门一个按钮。这里有一个做好的 OR 门，装在盒子里。",
      },
      figure: { kind: "chip", set: [1, 0] },
      task: { en: "Press the switches. Find the one setting that turns the lamp off.", zh: "点一点开关。找出唯一能让灯熄灭的那种组合。" },
      goal: { kind: "outs", outs: [0] },
      found: { en: "OR is off only when both inputs are off. Hold on to that: it is NAND's rule, upside down.", zh: "只有两个输入都关时，OR 才是灭的。记住这一点：它正好是把 NAND 的规则倒过来。" },
    },
    {
      kind: "ask",
      title: { en: "The same trick, on the inputs", zh: "同样的办法，用在输入上" },
      say: {
        en: "A NAND is off only when both of its inputs are on. OR must be off only when A and B are both off. Here is the box opened up. Press the switches and follow the wires.",
        zh: "NAND 只有在两个输入都开时才灭。而 OR 必须只在 A 和 B 都关时才灭。这是打开盒子后的样子。点一点开关，顺着线看一看。",
      },
      figure: { kind: "circuit", design: OR_FROM_NANDS, ins: ["A", "B"], outs: ["lamp"], set: [0, 0], claim: "same-as-lesson" },
      question: { en: "What happens to A and B before they reach the last gate?", zh: "A 和 B 在到达最后一个门之前，发生了什么？" },
      choices: [
        {
          label: { en: "Each one is turned over first", zh: "每一个都先被翻转了" },
          right: true,
          reply: { en: "Right. Each passes through a gate with both inputs joined, which is a NOT. Then a NAND reads the two.", zh: "对。它们各自先经过一个两个输入接在一起的门，也就是 NOT。然后由一个 NAND 读取这两个结果。" },
        },
        {
          label: { en: "They are joined into one wire", zh: "它们被合成了一根线" },
          right: false,
          reply: { en: "Follow the wires: A reaches only the top gate, and B only the one below it. Answer again.", zh: "顺着线看：A 只接到上面的门，B 只接到下面的门。再回答一次。" },
        },
        {
          label: { en: "Nothing, they go straight in", zh: "什么都没发生，直接进去" },
          right: false,
          reply: { en: "Turn A on and watch the top gate: it goes dark. A was turned over before the last gate saw it. Answer again.", zh: "把 A 打开，看看上面的门：它暗了。A 在最后一个门读到它之前就被翻转了。再回答一次。" },
        },
      ],
      found: {
        en: "Turn both inputs over, then NAND them. When both switches are off, both NOT gates are on, and that is the one time the NAND goes off.",
        zh: "先把两个输入都翻转，再接到 NAND 上。两个开关都关时，两个 NOT 门都是亮的，而这正是 NAND 熄灭的唯一情况。",
      },
    },
    {
      kind: "build",
      title: { en: "Build the OR gate", zh: "做出 OR 门" },
      say: {
        en: "Three gates are on the board with no wires yet. Make gate 1 a NOT for A and gate 2 a NOT for B, then feed both into gate 3.",
        zh: "板上已经有三个门，还没有接线。把门 1 接成 A 的 NOT，把门 2 接成 B 的 NOT，再把它们都接进门 3。",
      },
      start: { nIn: 2, nOut: 1, nodes: [nand("s1", null, null), nand("s2", null, null), nand("s3", null, null)], outs: [null] },
    },
  ],

  "XOR gate": [
    {
      kind: "toy",
      title: { en: "One or the other, not both", zh: "二选一，不能都选" },
      say: {
        en: "An XOR gate is on when exactly one of A and B is on. It is the hallway lamp with a switch at each end of the hall: flip either switch and the lamp changes. Here is a finished XOR in a closed box, with A on.",
        zh: "A 和 B 当中恰好只有一个开着时，XOR 门才亮。就像走廊两头各有一个开关的那盏灯：拨动任何一个开关，灯都会改变。这里是一个做好的 XOR，装在盒子里，A 是开着的。",
      },
      figure: { kind: "chip", set: [1, 0] },
      task: { en: "The lamp is on. Now turn B on as well.", zh: "灯现在亮着。再把 B 也打开。" },
      goal: { kind: "inputs", inputs: [1, 1], reads: [0] },
      found: { en: "With both on, the lamp goes off. That is the one place XOR and OR disagree.", zh: "两个都开时，灯灭了。这正是 XOR 和 OR 唯一不同的地方。" },
    },
    {
      kind: "ask",
      title: { en: "Four gates, opened up", zh: "打开来看：四个门" },
      say: {
        en: "Here is the box opened up. The first gate reads A and B directly. The two gates in the middle each read one switch and the first gate. The last gate reads the two in the middle.",
        zh: "这是打开盒子后的样子。第一个门直接读取 A 和 B。中间的两个门各读取一个开关和第一个门。最后一个门读取中间那两个门。",
      },
      figure: { kind: "circuit", design: XOR_FROM_NANDS, ins: ["A", "B"], outs: ["lamp"], set: [1, 0], claim: "same-as-lesson" },
      question: { en: "The lamp must go off when both switches are on. Which gate notices that both are on?", zh: "两个开关都开时，灯必须熄灭。是哪个门发现了“两个都开着”？" },
      facts: [{ set: [1, 1], reads: [0] }],
      choices: [
        {
          label: { en: "The first gate: it goes dark only when both are on", zh: "第一个门：只有两个都开时它才变暗" },
          right: true,
          reply: {
            en: "Right. It is a plain NAND of A and B. When it goes dark, both middle gates are forced on, and two on inputs turn the last gate off.",
            zh: "对。它就是 A 和 B 的一个普通 NAND。它一变暗，中间的两个门都被迫亮起，而两个输入都亮会让最后一个门熄灭。",
          },
        },
        {
          label: { en: "The last gate", zh: "最后一个门" },
          right: false,
          reply: { en: "The last gate never sees a switch. Follow its wires back: they come from the two middle gates. Answer again.", zh: "最后一个门根本看不到开关。顺着它的线往回看：它们来自中间的两个门。再回答一次。" },
        },
        {
          label: { en: "The two middle gates, between them", zh: "中间的两个门一起" },
          right: false,
          reply: { en: "Each middle gate sees only one switch. Turn both on and watch which gate goes dark first. Answer again.", zh: "中间的每个门只看得到一个开关。把两个都打开，看看是哪个门先变暗。再回答一次。" },
        },
      ],
      found: {
        en: "Gate 1 says 'not both'. Gates 2 and 3 each say 'my switch, alone'. Gate 4 joins the two, the way lesson 3 joined signals with a NAND.",
        zh: "门 1 表示“不是两个都开”。门 2 和门 3 各自表示“只有我这个开关开着”。门 4 把这两个结果合起来，就像第 3 课用 NAND 合并信号那样。",
      },
    },
    {
      kind: "build",
      title: { en: "Build the XOR gate", zh: "做出 XOR 门" },
      say: {
        en: "Four gates, on an empty board. Gate 1 reads A and B. Gate 2 reads A and gate 1. Gate 3 reads B and gate 1. Gate 4 reads gates 2 and 3 and drives the lamp.",
        zh: "四个门，板上是空的。门 1 读取 A 和 B。门 2 读取 A 和门 1。门 3 读取 B 和门 1。门 4 读取门 2 和门 3，并驱动灯。",
      },
    },
  ],

  Multiplexer: [
    {
      kind: "toy",
      title: { en: "A switch for signals", zh: "信号的选择开关" },
      say: {
        en: "A multiplexer has two inputs, A and B, and a third called pick that chooses which of them reaches the output. Here A is on, B is off, and pick is off.",
        zh: "选择器有两个输入 A 和 B，还有第三个输入叫 pick，由它决定哪一个能到达输出。这里 A 是开的，B 是关的，pick 是关的。",
      },
      figure: { kind: "chip", set: [1, 0, 0] },
      task: { en: "The lamp is following A. Press pick and see what it follows now.", zh: "灯现在跟着 A。点一下 pick，看看它现在跟着谁。" },
      goal: { kind: "inputs", inputs: [1, 0, 1], reads: [0] },
      found: {
        en: "The lamp went off, because now it follows B. Every time a computer chooses between two things, a part like this does the choosing.",
        zh: "灯灭了，因为它现在跟着 B。计算机每一次在两样东西之间做选择，都是由这样的零件完成的。",
      },
    },
    {
      kind: "ask",
      predict: true,
      title: { en: "The one not picked", zh: "没被选中的那个" },
      say: { en: "Now pick is on and B is on, so the lamp is lit. A is off.", zh: "现在 pick 是开的，B 是开的，所以灯亮着。A 是关的。" },
      figure: { kind: "chip", set: [0, 1, 1] },
      question: { en: "You turn A on as well. What happens to the lamp?", zh: "你把 A 也打开。灯会怎样？" },
      facts: [
        { set: [0, 1, 1], reads: [1] },
        { set: [1, 1, 1], reads: [1] },
      ],
      choices: [
        {
          label: { en: "Nothing: A is ignored while pick is on", zh: "不变：pick 开着时 A 被忽略" },
          right: true,
          reply: { en: "Right. pick chose B, so A can change all it likes. Press A and see.", zh: "对。pick 选中了 B，所以 A 怎么变都没关系。点一下 A 看看。" },
        },
        {
          label: { en: "It turns off", zh: "它会熄灭" },
          right: false,
          reply: { en: "Press A and watch: the lamp stays lit. While pick is on, only B matters. Answer again.", zh: "点一下 A 看看：灯还是亮的。pick 开着时，只有 B 起作用。再回答一次。" },
        },
        {
          label: { en: "It follows A from now on", zh: "从现在起它跟着 A" },
          right: false,
          reply: { en: "The lamp follows A only while pick is off. Press A a few times and watch. Answer again.", zh: "只有 pick 关着时，灯才跟着 A。多点几次 A 看看。再回答一次。" },
        },
      ],
      found: { en: "pick off: the output is A. pick on: the output is B. The other input is shut out.", zh: "pick 关：输出是 A。pick 开：输出是 B。另一个输入被挡在外面。" },
    },
    {
      kind: "build",
      title: { en: "Build the multiplexer", zh: "做出选择器" },
      say: {
        en: "Four gates. Gate 1 turns pick over. Gate 2 reads A and gate 1, so A gets through only while pick is off. Gate 3 reads B and pick. Gate 4 reads gates 2 and 3 and drives the lamp.",
        zh: "四个门。门 1 把 pick 翻转。门 2 读取 A 和门 1，所以只有 pick 关着时 A 才能通过。门 3 读取 B 和 pick。门 4 读取门 2 和门 3，并驱动灯。",
      },
    },
  ],

  "Half adder": [
    {
      kind: "toy",
      title: { en: "One plus one", zh: "一加一" },
      say: {
        en: "A computer counts with only two digits, 0 and 1. So one plus one cannot be written 2. It is written 10: a 1 carried to the next place and a 0 left behind. A half adder adds two bits. Its sum lamp is the digit left behind, and its carry lamp is the digit carried.",
        zh: "计算机只用 0 和 1 两个数字来计数。所以一加一不能写成 2，而要写成 10：向高位进一个 1，本位留下一个 0。半加器把两位数相加。它的 sum 灯是本位留下的数字，carry 灯是进位的数字。",
      },
      figure: { kind: "chip", set: [1, 0] },
      task: { en: "Right now it shows one plus zero. Add one and one: turn B on too.", zh: "现在它显示的是一加零。来算一加一：把 B 也打开。" },
      goal: { kind: "inputs", inputs: [1, 1], reads: [0, 1] },
      found: { en: "Sum off, carry on. Read carry first: 10, which is two.", zh: "sum 灭，carry 亮。先读 carry：就是 10，也就是二。" },
    },
    {
      kind: "ask",
      title: { en: "Two chips you already made", zh: "两颗你已经做过的芯片" },
      say: {
        en: "Look at the two lamps separately. Sum is on when exactly one switch is on. Carry is on only when both are. You have built both of those behaviours before.",
        zh: "把两盏灯分开来看。恰好只有一个开关开着时，sum 亮。只有两个都开着时，carry 才亮。这两种行为你以前都做过。",
      },
      figure: { kind: "circuit", design: HALF_ADDER_FROM_CHIPS, ins: ["A", "B"], outs: ["sum", "carry"], set: [1, 0], claim: "same-as-lesson" },
      question: { en: "Which two chips are inside a half adder?", zh: "半加器里面是哪两颗芯片？" },
      choices: [
        {
          label: { en: "XOR for sum, AND for carry", zh: "sum 用 XOR，carry 用 AND" },
          right: true,
          reply: { en: "Right. One or the other gives a 1 here. Both together carry a 1 to the next place.", zh: "对。二选一时，本位是 1。两个都有时，向高位进一个 1。" },
        },
        {
          label: { en: "OR for sum, AND for carry", zh: "sum 用 OR，carry 用 AND" },
          right: false,
          reply: { en: "OR would light sum when both switches are on, and sum must be off there: one plus one leaves a 0 behind. Answer again.", zh: "两个开关都开时，OR 会让 sum 亮起，可是那时 sum 必须是灭的：一加一的本位是 0。再回答一次。" },
        },
        {
          label: { en: "AND for sum, XOR for carry", zh: "sum 用 AND，carry 用 XOR" },
          right: false,
          reply: { en: "Turn on one switch only: sum lights. AND would need both. Answer again.", zh: "只打开一个开关：sum 就亮了。AND 需要两个都开才行。再回答一次。" },
        },
      ],
      found: { en: "A half adder is an XOR and an AND reading the same two inputs.", zh: "半加器就是读取同样两个输入的一个 XOR 和一个 AND。" },
    },
    {
      kind: "build",
      title: { en: "Build the half adder", zh: "做出半加器" },
      say: {
        en: "Five gates. Gates 1 to 4 are the XOR from lesson 4, and gate 4 drives sum. Gate 1 already says 'not both', so gate 5 only has to turn gate 1 over to get carry.",
        zh: "五个门。门 1 到门 4 就是第 4 课的 XOR，由门 4 驱动 sum。门 1 已经表示“不是两个都开”，所以门 5 只要把门 1 翻转，就得到 carry。",
      },
    },
  ],

  "Full adder": [
    {
      kind: "toy",
      title: { en: "One column of a sum", zh: "加法里的一列" },
      say: {
        en: "When you add long numbers by hand, each column takes in three things: a digit from each number, and whatever was carried from the column before. A full adder is one such column. It adds three bits: A, B and the carry coming in, called cin.",
        zh: "用笔算长数字相加时，每一列要处理三样东西：两个数各出一位，再加上前一列进上来的数。全加器就是这样的一列。它把三位相加：A、B，以及进来的进位 cin。",
      },
      figure: { kind: "chip", set: [0, 0, 0] },
      task: { en: "Turn all three switches on.", zh: "把三个开关都打开。" },
      goal: { kind: "inputs", inputs: [1, 1, 1], reads: [1, 1] },
      found: { en: "Both lamps on: 11, which is three. The two lamps always spell how many switches are on.", zh: "两盏灯都亮：11，也就是三。这两盏灯拼出来的，永远是开着的开关的个数。" },
    },
    {
      kind: "ask",
      title: { en: "Two half adders", zh: "两个半加器" },
      say: {
        en: "Inside are two half adders in a row. The first adds A and B. The second adds that result and cin, and gives sum. Each of them can raise a carry.",
        zh: "里面是两个前后相连的半加器。第一个把 A 和 B 相加。第二个把这个结果和 cin 相加，得到 sum。它们各自都可能产生进位。",
      },
      figure: { kind: "circuit", design: FULL_ADDER_FROM_CHIPS, ins: ["A", "B", "cin"], outs: ["sum", "carry"], set: [1, 1, 0], claim: "same-as-lesson" },
      question: { en: "What joins the two half adders' carries into the one carry lamp?", zh: "两个半加器的进位，是由什么合成一盏 carry 灯的？" },
      facts: [{ set: [1, 1, 0], reads: [0, 1] }],
      choices: [
        {
          label: { en: "An OR gate: carry if either one carries", zh: "一个 OR 门：任何一个进位，就进位" },
          right: true,
          reply: { en: "Right. And the two never carry at the same moment, so OR is all it takes.", zh: "对。而且这两个不会同时进位，所以用 OR 就够了。" },
        },
        {
          label: { en: "An AND gate: carry only if both carry", zh: "一个 AND 门：两个都进位才进位" },
          right: false,
          reply: { en: "They never both carry. With A and B on and cin off, only the first one carries, and the lamp must still light. Answer again.", zh: "它们不会同时进位。A 和 B 开、cin 关时，只有第一个进位，而灯仍然必须亮。再回答一次。" },
        },
        {
          label: { en: "Nothing: the second carry is the answer", zh: "不需要：第二个的进位就是答案" },
          right: false,
          reply: { en: "With A and B on and cin off, the second half adder does not carry, yet one plus one must. Answer again.", zh: "A 和 B 开、cin 关时，第二个半加器并不进位，可是一加一必须进位。再回答一次。" },
        },
      ],
      found: { en: "Two half adders and an OR. That is a full adder.", zh: "两个半加器，加一个 OR。这就是全加器。" },
    },
    {
      kind: "build",
      title: { en: "Build the full adder", zh: "做出全加器" },
      say: {
        en: "Nine gates, on an empty board. Gates 1 to 4 are an XOR of A and B. Gates 5 to 8 are a second XOR, of that result and cin, and give sum. Gate 9 joins the two carries. Press Show me the steps whenever you want a hand.",
        zh: "九个门，板上是空的。门 1 到门 4 是 A 和 B 的 XOR。门 5 到门 8 是第二个 XOR，把前面的结果和 cin 相加，得到 sum。门 9 把两个进位合起来。想要帮助时，随时点“一步一步教我”。",
      },
    },
  ],

  "4-bit adder": [
    {
      kind: "toy",
      title: { en: "Adding real numbers", zh: "真正的数字相加" },
      say: {
        en: "Four switches spell the number A and four spell B. A switch is worth 1, 2, 4 or 8, as its name says, and a number is the worth of its switches added up. The lamps spell the answer the same way, with one more lamp worth 16.",
        zh: "四个开关拼出数字 A，另外四个拼出 B。每个开关按它的名字值 1、2、4 或 8，一个数就是它开着的开关的值加在一起。灯用同样的方式拼出答案，另外多一盏值 16 的灯。",
      },
      figure: { kind: "chip", set: [1, 1, 0, 0, 0, 0, 0, 0, 0] },
      task: { en: "A1 and A2 are on, so A is 3. Add 1 to it: turn B1 on.", zh: "A1 和 A2 开着，所以 A 是 3。给它加 1：把 B1 打开。" },
      goal: { kind: "inputs", inputs: [1, 1, 0, 0, 1, 0, 0, 0, 0], reads: [0, 0, 1, 0, 0] },
      found: {
        en: "Lamp 4 lights alone: three plus one is four. The carry ran from the 1s column through the 2s column into the 4s, exactly as it does on paper.",
        zh: "只有 4 那盏灯亮：三加一等于四。进位从 1 的那一列经过 2 的那一列，一直进到 4 的那一列，和笔算时一模一样。",
      },
    },
    {
      kind: "ask",
      title: { en: "Four of your own chips", zh: "四颗你自己的芯片" },
      say: {
        en: "Inside are four full adders, one for each column. Each one hands its carry to the next, the way you carry by hand.",
        zh: "里面是四个全加器，每一列一个。每一个把自己的进位交给下一个，就像你笔算时进位那样。",
      },
      figure: { kind: "circuit", design: ADDER_FROM_CHIPS, ins: ["A1", "A2", "A4", "A8", "B1", "B2", "B4", "B8", "cin"], outs: ["1", "2", "4", "8", "16"], set: [1, 1, 1, 1, 1, 0, 0, 0, 0], claim: "same-as-lesson" },
      question: { en: "Where does the carry out of the last full adder go?", zh: "最后一个全加器的进位去了哪里？" },
      facts: [{ set: [1, 1, 1, 1, 1, 0, 0, 0, 0], reads: [0, 0, 0, 0, 1] }],
      choices: [
        {
          label: { en: "To the lamp worth 16", zh: "到值 16 的那盏灯" },
          right: true,
          reply: { en: "Right. The switches now spell 15 plus 1, and only the 16 lamp is lit: the carry ran through all four columns.", zh: "对。开关现在拼的是 15 加 1，只有 16 那盏灯亮着：进位一路穿过了四列。" },
        },
        {
          label: { en: "Back into the first full adder", zh: "回到第一个全加器" },
          right: false,
          reply: { en: "That would be a loop with no memory in it, which can never settle. Follow the last block's lower wire. Answer again.", zh: "那会形成一个没有记忆的回路，永远稳定不下来。顺着最后一个方块下面那根线看。再回答一次。" },
        },
        {
          label: { en: "Nowhere: it is thrown away", zh: "哪里都不去：被丢掉了" },
          right: false,
          reply: { en: "The switches spell 15 plus 1. Look at which lamp is lit. Answer again.", zh: "开关拼的是 15 加 1。看看是哪盏灯亮着。再回答一次。" },
        },
      ],
      found: { en: "Four copies of a chip you already made, chained by their carries. From here on you build with your own chips.", zh: "把你已经做过的一颗芯片复制四份，用进位串起来。从这里开始，你用自己的芯片来搭建。" },
    },
    {
      kind: "build",
      title: { en: "Build the 4-bit adder", zh: "做出 4 位加法器" },
      say: {
        en: "Use four of your full adders. Each takes one switch of A, the matching switch of B, and the carry of the one before it. The first takes cin. The last one's carry drives the 16 lamp.",
        zh: "用四个你自己的全加器。每一个接 A 的一个开关、B 对应的那个开关，以及前一个的进位。第一个接 cin。最后一个的进位驱动 16 那盏灯。",
      },
    },
  ],

  Incrementer: [
    {
      kind: "toy",
      title: { en: "Add one", zh: "加一" },
      say: {
        en: "An incrementer adds one to a 4-bit number. A computer uses one to step to its next instruction. The switches spell 3, and the lamps show 4.",
        zh: "加一器给一个 4 位数加一。计算机用它来走到下一条指令。现在开关拼的是 3，灯显示的是 4。",
      },
      figure: { kind: "chip", set: [1, 1, 0, 0] },
      task: { en: "Spell the biggest number four switches can: turn all four on.", zh: "拼出四个开关能表示的最大的数：把四个都打开。" },
      goal: { kind: "inputs", inputs: [1, 1, 1, 1], reads: [0, 0, 0, 0] },
      found: {
        en: "Every lamp is off. Fifteen plus one does not fit in four bits, so it wraps round to zero, as a car's mileage counter does when it runs out of digits.",
        zh: "所有的灯都灭了。十五加一放不进四位里，所以它绕回到零，就像汽车里程表的位数用完时那样。",
      },
    },
    {
      kind: "ask",
      predict: true,
      title: { en: "Which bits flip", zh: "哪些位会翻转" },
      say: {
        en: "Adding one always flips the lowest bit. A bit above it flips only when every bit below it is 1, because that is when a carry reaches it. The switches spell 3: 0011.",
        zh: "加一时，最低位总是翻转。更高的一位只有在它下面的每一位都是 1 时才翻转，因为那时进位才会传到它。现在开关拼的是 3：0011。",
      },
      figure: { kind: "circuit", design: INCREMENTER_FROM_CHIPS, ins: NUMBER_PINS, outs: NUMBER_PINS, set: [1, 1, 0, 0], claim: "same-as-lesson" },
      question: { en: "You turn switch 4 on as well, to spell 7: 0111. How many lamps will be lit?", zh: "你把开关 4 也打开，拼成 7：0111。会有几盏灯亮？" },
      facts: [{ set: [1, 1, 1, 0], reads: [0, 0, 0, 1] }],
      choices: [
        {
          label: { en: "One: only the 8 lamp", zh: "一盏：只有 8 那盏" },
          right: true,
          reply: { en: "Right. Seven plus one is eight, 1000. All three 1s flip to 0, and the carry they pass along turns the top bit on.", zh: "对。七加一等于八，也就是 1000。三个 1 全都翻成 0，它们传上去的进位把最高位变成了 1。" },
        },
        {
          label: { en: "Four", zh: "四盏" },
          right: false,
          reply: { en: "That would be 15. Seven plus one is eight. Press switch 4 and count the lamps. Answer again.", zh: "那是 15。七加一等于八。点一下开关 4，数一数亮着的灯。再回答一次。" },
        },
        {
          label: { en: "Three: the same three as the switches", zh: "三盏：和开关一样的那三盏" },
          right: false,
          reply: { en: "Then nothing would have been added. Press switch 4 and look. Answer again.", zh: "那样就等于什么都没加。点一下开关 4 看看。再回答一次。" },
        },
      ],
      found: {
        en: "A NOT for the lowest bit. Then one half adder per bit, each adding the carry from below, with a plain XOR at the top where no carry needs passing on.",
        zh: "最低位用一个 NOT。然后每一位一个半加器，各自加上从下面传来的进位；最高位不必再往上进位，用一个普通的 XOR 就行。",
      },
    },
    {
      kind: "build",
      title: { en: "Build the incrementer", zh: "做出加一器" },
      say: {
        en: "Fifteen gates, on an empty board. Take it one bit at a time, lowest first: a NOT, then a half adder, then another, then an XOR. The steps in the guide go in the same order.",
        zh: "十五个门，板上是空的。一位一位来，从最低位开始：一个 NOT，然后一个半加器，再一个半加器，最后一个 XOR。向导里的步骤也是这个顺序。",
      },
    },
  ],

  "Zero detector": [
    {
      kind: "toy",
      title: { en: "Is it zero?", zh: "它是零吗？" },
      say: {
        en: "A zero detector answers one question about a 4-bit number: is it zero? A computer asks exactly that before it decides whether to jump to another part of its program.",
        zh: "零检测器只回答关于一个 4 位数的一个问题：它是零吗？计算机在决定要不要跳到程序的另一处之前，问的正是这个问题。",
      },
      figure: { kind: "chip", set: [1, 0, 1, 0] },
      task: { en: "Find the one setting that lights the lamp.", zh: "找出唯一能让灯亮起来的那种组合。" },
      goal: { kind: "outs", outs: [1] },
      found: { en: "Only 0000 lights it. One switch on, anywhere, and it goes dark.", zh: "只有 0000 能让它亮。任何一个开关打开，它就灭了。" },
    },
    {
      kind: "ask",
      title: { en: "Ask the opposite question", zh: "把问题反过来问" },
      say: {
        en: "'Are all four off?' is the opposite of 'is any one on?'. And 'is any one on?' is a job for OR. Here three OR gates gather the four switches into one signal.",
        zh: "“四个是不是都关着？”正好是“有没有哪一个开着？”的反面。而“有没有哪一个开着？”正是 OR 的工作。这里用三个 OR 门把四个开关汇成了一个信号。",
      },
      figure: { kind: "circuit", design: ZERO_FROM_CHIPS, ins: NUMBER_PINS, outs: ["zero"], set: [0, 0, 0, 0], claim: "same-as-lesson" },
      question: { en: "What must the last part do with that signal?", zh: "最后一个零件要对这个信号做什么？" },
      choices: [
        {
          label: { en: "Turn it over", zh: "把它翻转过来" },
          right: true,
          reply: { en: "Right. The ORs say 'something is on'. The lamp must say the opposite.", zh: "对。那几个 OR 说的是“有东西开着”。灯必须说相反的话。" },
        },
        {
          label: { en: "OR it once more", zh: "再 OR 一次" },
          right: false,
          reply: { en: "More OR still answers 'is any one on?'. Turn a switch on and see what the lamp has to do. Answer again.", zh: "再多的 OR，回答的仍然是“有没有哪一个开着？”。打开一个开关，看看灯应该怎么做。再回答一次。" },
        },
        {
          label: { en: "Pass it on unchanged", zh: "原样传下去" },
          right: false,
          reply: { en: "Turn a switch on: the OR signal goes on, and the lamp must go off. Answer again.", zh: "打开一个开关：OR 的信号亮了，而灯必须熄灭。再回答一次。" },
        },
      ],
      found: { en: "OR everything together, then NOT.", zh: "先把所有输入 OR 在一起，再接一个 NOT。" },
    },
    {
      kind: "build",
      title: { en: "Build the zero detector", zh: "做出零检测器" },
      say: {
        en: "Ten gates. Remember OR from lesson 3: turn both inputs over, then NAND them. Make one OR for switches 1 and 2, one for 4 and 8, a third to join those two, and a last gate to turn the answer over.",
        zh: "十个门。回想第 3 课的 OR：把两个输入都翻转，再接到 NAND 上。给开关 1 和 2 做一个 OR，给 4 和 8 做一个，第三个把这两个合起来，最后用一个门把答案翻转。",
      },
    },
  ],

  "Instruction decoder": [
    {
      kind: "toy",
      title: { en: "Numbers that mean orders", zh: "代表命令的数字" },
      say: {
        en: "A computer's instructions are numbers. The decoder reads a 3-bit number and lights exactly one lamp, the one for that instruction: 1 is LDI, 2 is ADD, 3 is NAND, 4 is JMP, 5 is JZ and 6 is JC.",
        zh: "计算机的指令就是数字。译码器读入一个 3 位数，只点亮一盏灯，也就是对应那条指令的灯：1 是 LDI，2 是 ADD，3 是 NAND，4 是 JMP，5 是 JZ，6 是 JC。",
      },
      figure: { kind: "chip", set: [0, 0, 0] },
      task: { en: "Spell 5 on the switches: turn on 1 and 4.", zh: "用开关拼出 5：打开 1 和 4。" },
      goal: { kind: "inputs", inputs: [1, 0, 1], reads: [0, 0, 0, 0, 1, 0] },
      found: { en: "JZ lights, and no other. Each lamp belongs to one number. 0 and 7 light nothing.", zh: "JZ 亮了，别的都没亮。每盏灯只属于一个数字。0 和 7 不会点亮任何灯。" },
    },
    {
      kind: "ask",
      title: { en: "One lamp, one number", zh: "一盏灯，一个数字" },
      say: {
        en: "The JZ lamp must light for 5 and for nothing else. Five is 101: switch 4 on, switch 2 off, switch 1 on.",
        zh: "JZ 灯必须只在数字是 5 时亮，其他时候都不亮。五是 101：开关 4 开，开关 2 关，开关 1 开。",
      },
      figure: { kind: "chip", set: [1, 0, 1] },
      question: { en: "What should the gates behind the JZ lamp check?", zh: "JZ 灯后面的门应该检查什么？" },
      facts: [
        { set: [1, 0, 1], reads: [0, 0, 0, 0, 1, 0] },
        { set: [0, 0, 1], reads: [0, 0, 0, 1, 0, 0] },
        { set: [1, 1, 1], reads: [0, 0, 0, 0, 0, 0] },
      ],
      choices: [
        {
          label: { en: "That 4 is on, 2 is off and 1 is on, all at once", zh: "4 开、2 关、1 开，三个条件同时成立" },
          right: true,
          reply: { en: "Right. It is an AND of three signals, where switch 2 is turned over first.", zh: "对。这是三个信号的 AND，其中开关 2 要先翻转。" },
        },
        {
          label: { en: "That 4 is on and 1 is on", zh: "4 开，并且 1 开" },
          right: false,
          reply: { en: "Then 7 would light it too. Turn switch 2 on and see that nothing lights. Answer again.", zh: "那样 7 也会让它亮。把开关 2 打开，你会看到什么灯都不亮。再回答一次。" },
        },
        {
          label: { en: "That 2 is off", zh: "2 是关的" },
          right: false,
          reply: { en: "Switch 2 is off for 0, 1, 4 and 5. Turn switch 1 off and see that JMP answers, not JZ. Answer again.", zh: "数字是 0、1、4、5 时，开关 2 都是关的。把开关 1 关掉，你会看到亮的是 JMP，不是 JZ。再回答一次。" },
        },
      ],
      found: { en: "Make the opposite of each switch once. Then every lamp is an AND of three signals, chosen from the switches and their opposites.", zh: "先把每个开关的反面各做一次。然后每盏灯都是三个信号的 AND，这三个信号从开关和它们的反面里挑选。" },
    },
    {
      kind: "build",
      title: { en: "Build the decoder", zh: "做出译码器" },
      say: {
        en: "Twenty-three gates. First make the opposite of each switch with three NOT gates. Then each of the six lamps is a three-way AND. It is long but it repeats: once you have one lamp, the other five go the same way.",
        zh: "二十三个门。先用三个 NOT 门做出每个开关的反面。然后六盏灯中的每一盏都是一个三输入的 AND。它很长，但都是重复的：做出一盏灯之后，其余五盏都是同样的做法。",
      },
    },
  ],

  "Memory bit": [
    {
      kind: "toy",
      title: { en: "A chip that remembers", zh: "一颗会记忆的芯片" },
      say: {
        en: "Every chip so far forgets: change a switch and the lamp follows at once. A memory bit holds on. It works in beats, like a clock ticking. On each beat it shows the bit it is holding and then, if load is on, takes in data.",
        zh: "到目前为止的每一颗芯片都不会记忆：开关一变，灯马上跟着变。记忆位却能保持住。它按“拍”来工作，就像时钟的滴答。每一拍，它先显示自己保存的那一位，然后如果 load 开着，就把 data 存进去。",
      },
      figure: { kind: "chip", set: [1, 1] },
      task: { en: "data and load are on. Press Beat to store the 1, then press Beat again to see it.", zh: "data 和 load 都开着。点一下“下一拍”把 1 存进去，再点一下把它显示出来。" },
      goal: { kind: "outs", outs: [1] },
      facts: [
        { beats: [[1, 1]], reads: [0] },
        {
          beats: [
            [1, 1],
            [1, 1],
          ],
          reads: [1],
        },
      ],
      found: {
        en: "The lamp shows what was held before the beat, which is why the 1 appeared one beat late. That small delay is what lets a computer do one thing at a time.",
        zh: "灯显示的是这一拍之前保存的值，所以那个 1 晚了一拍才出现。正是这一点小小的延迟，让计算机能够一次只做一件事。",
      },
    },
    {
      kind: "ask",
      title: { en: "Holding on", zh: "保持住" },
      say: {
        en: "Storing is half of remembering. The other half is not letting go. Store a 1 as before, then turn both switches off and press Beat a few more times.",
        zh: "存进去只是记忆的一半。另一半是不放手。像刚才那样存入一个 1，然后把两个开关都关掉，再多点几次“下一拍”。",
      },
      figure: { kind: "chip", set: [1, 1] },
      question: { en: "A 1 is stored, load is off and data is off. What does the lamp show on every beat?", zh: "已经存了一个 1，load 关着，data 也关着。每一拍灯显示什么？" },
      facts: [
        {
          beats: [
            [1, 1],
            [0, 0],
            [0, 0],
            [0, 0],
          ],
          reads: [1],
        },
      ],
      choices: [
        {
          label: { en: "1, every time", zh: "每一次都是 1" },
          right: true,
          reply: { en: "Right. With load off it takes nothing in, so it keeps what it has.", zh: "对。load 关着时，它什么都不存入，所以保持原来的值。" },
        },
        {
          label: { en: "0, because data is 0", zh: "0，因为 data 是 0" },
          right: false,
          reply: { en: "data only gets in while load is on. Store a 1, turn both switches off and press Beat. Answer again.", zh: "只有 load 开着时，data 才进得去。存入一个 1，把两个开关都关掉，再点“下一拍”。再回答一次。" },
        },
        {
          label: { en: "1 once, then 0", zh: "先是一次 1，然后是 0" },
          right: false,
          reply: { en: "Nothing changes it while load is off. Try three beats and watch. Answer again.", zh: "load 关着时，没有任何东西能改变它。试三拍看看。再回答一次。" },
        },
      ],
      found: { en: "load on: remember what data says. load off: keep what you have.", zh: "load 开：记住 data 的值。load 关：保持原来的值。" },
    },
    {
      kind: "build",
      title: { en: "Build the memory bit", zh: "做出记忆位" },
      say: {
        en: "This lesson gives you a new part: the LATCH, which holds one bit from one beat to the next. In front of it goes the multiplexer from lesson 5, choosing what the latch takes in: its own output while load is off, data while load is on.",
        zh: "这节课给你一个新零件：LATCH，它能把一位数据从这一拍保存到下一拍。在它前面放上第 5 课的选择器，由它决定锁存器存入什么：load 关着时存入它自己的输出，load 开着时存入 data。",
      },
    },
  ],

  "4-bit register": [
    {
      kind: "toy",
      title: { en: "Remembering a number", zh: "记住一个数字" },
      say: {
        en: "A register is four memory bits side by side sharing one load switch, so it remembers a whole number. d1 and d4 are on, which spells 5, and load is on.",
        zh: "寄存器是四个并排的记忆位，共用一个 load 开关，所以它能记住一个完整的数字。现在 d1 和 d4 开着，拼的是 5，load 也开着。",
      },
      figure: { kind: "chip", set: [1, 0, 1, 0, 1] },
      task: { en: "Press Beat to store the 5, then press Beat again to see it.", zh: "点一下“下一拍”把 5 存进去，再点一下把它显示出来。" },
      goal: { kind: "outs", outs: [1, 0, 1, 0] },
      found: { en: "The lamps spell 5, and will keep spelling it until you load something else.", zh: "灯拼出了 5，而且会一直保持，直到你存入别的数字。" },
    },
    {
      kind: "ask",
      title: { en: "One switch for all four", zh: "一个开关管四位" },
      say: { en: "Inside are four of your memory bits, one for each data switch.", zh: "里面是四个你自己做的记忆位，每个 data 开关对应一个。" },
      figure: { kind: "circuit", design: REGISTER_FROM_CHIPS, ins: ["d1", "d2", "d4", "d8", "load"], outs: NUMBER_PINS, set: [1, 0, 1, 0, 1], claim: "same-as-lesson" },
      question: { en: "There are four memory bits and one load switch. Where does load go?", zh: "有四个记忆位，却只有一个 load 开关。load 接到哪里？" },
      choices: [
        {
          label: { en: "To all four at once", zh: "同时接到四个上" },
          right: true,
          reply: { en: "Right. One switch tells the whole number to be remembered in the same beat.", zh: "对。一个开关让整个数字在同一拍被记住。" },
        },
        {
          label: { en: "To the first, which passes it along", zh: "接到第一个，再由它往后传" },
          right: false,
          reply: { en: "Then the bits would load on different beats and the number would arrive in pieces. Follow the load wire. Answer again.", zh: "那样各位会在不同的拍存入，数字就会一段一段地到达。顺着 load 那根线看。再回答一次。" },
        },
        {
          label: { en: "Nowhere: each bit loads by itself", zh: "哪里都不接：每一位自己存" },
          right: false,
          reply: { en: "Turn load off and press Beat with new data: nothing is taken in. Something must be telling all four. Answer again.", zh: "把 load 关掉，换一组 data 再点“下一拍”：什么都没存进去。一定有东西在同时告诉这四位。再回答一次。" },
        },
      ],
      found: { en: "Four of your memory bits, sharing load.", zh: "四个你自己的记忆位，共用 load。" },
    },
    {
      kind: "build",
      title: { en: "Build the register", zh: "做出寄存器" },
      say: {
        en: "Use four of your memory bits. Each takes one data switch, and all four take load. Each drives one lamp.",
        zh: "用四个你自己的记忆位。每一个接一个 data 开关，四个都接 load。每一个驱动一盏灯。",
      },
    },
  ],

  "4-bit counter": [
    {
      kind: "toy",
      title: { en: "Counting by itself", zh: "自己会数数" },
      say: {
        en: "A counter adds one on every beat, with nobody telling it to. It is how a computer knows which instruction comes next. Its one switch, reset, sends it back to zero.",
        zh: "计数器每一拍自己加一，不需要任何人下命令。计算机就是靠它知道下一条指令是哪一条。它唯一的开关 reset 能让它回到零。",
      },
      figure: { kind: "chip", set: [0] },
      task: { en: "Press Beat until the lamps spell 5: lamps 1 and 4.", zh: "一直点“下一拍”，直到灯拼出 5：也就是 1 和 4 那两盏灯。" },
      goal: { kind: "outs", outs: [1, 0, 1, 0] },
      found: { en: "Five beats, five. Turn reset on and press Beat, and it is zero again.", zh: "五拍，数到五。把 reset 打开再点“下一拍”，它又回到零。" },
    },
    {
      kind: "ask",
      title: { en: "Past fifteen", zh: "数过十五之后" },
      say: { en: "Four lamps can spell nothing bigger than 15. The counter still adds one on every beat.", zh: "四盏灯最大只能拼出 15。可计数器每一拍仍然要加一。" },
      figure: { kind: "chip", set: [0] },
      question: { en: "The lamps spell 15 and reset is off. What does the next beat give?", zh: "灯拼的是 15，reset 关着。下一拍会得到什么？" },
      facts: [
        { beats: Array.from({ length: 15 }, () => [0]), reads: [1, 1, 1, 1] },
        { beats: Array.from({ length: 16 }, () => [0]), reads: [0, 0, 0, 0] },
      ],
      choices: [
        {
          label: { en: "0: it wraps round", zh: "0：它绕回去了" },
          right: true,
          reply: { en: "Right. Inside is the incrementer you built, and that wraps at 15.", zh: "对。它里面就是你做的加一器，而加一器到 15 就会绕回去。" },
        },
        {
          label: { en: "16", zh: "16" },
          right: false,
          reply: { en: "Four lamps cannot spell 16. Press Beat sixteen times and watch. Answer again.", zh: "四盏灯拼不出 16。点十六次“下一拍”看看。再回答一次。" },
        },
        {
          label: { en: "It stays at 15", zh: "停在 15" },
          right: false,
          reply: { en: "It adds one on every beat, with no exception. Press Beat sixteen times and watch. Answer again.", zh: "它每一拍都加一，没有例外。点十六次“下一拍”看看。再回答一次。" },
        },
      ],
      found: { en: "Memory to hold the number, your incrementer to add one, and a reset that forces zero.", zh: "用记忆保存数字，用你的加一器加一，再加一个能强制归零的 reset。" },
    },
    {
      kind: "build",
      title: { en: "Build the counter", zh: "做出计数器" },
      say: {
        en: "Four LATCHes hold the count. Your incrementer reads them and gives the count plus one. On each bit, a gate lets reset force a 0. What comes out goes to the lamps and back into the LATCHes.",
        zh: "四个 LATCH 保存计数值。你的加一器读取它们，给出计数值加一。在每一位上，用一个门让 reset 能把它强制成 0。得到的结果既送到灯上，也送回 LATCH。",
      },
    },
  ],

  ALU: [
    {
      kind: "toy",
      title: { en: "The part that does the work", zh: "真正干活的零件" },
      say: {
        en: "The ALU takes two numbers, A and B, and control switches say what to do with them. ldi passes B through. add adds them. nand NANDs them bit by bit. With none on, A comes out unchanged. Here A is 5 and B is 3.",
        zh: "ALU 接收两个数字 A 和 B，由几个控制开关决定怎样处理它们。ldi 让 B 直接通过。add 把它们相加。nand 把它们逐位做 NAND。一个都不开时，A 原样输出。这里 A 是 5，B 是 3。",
      },
      figure: { kind: "chip", set: [...bits(5, 4), ...bits(3, 4), 0, 0, 0, 0] },
      task: { en: "The lamps spell 5, which is A. Turn add on.", zh: "灯拼的是 5，也就是 A。把 add 打开。" },
      goal: { kind: "inputs", inputs: [...bits(5, 4), ...bits(3, 4), 0, 1, 0, 0], reads: [0, 0, 0, 1, 0] },
      found: { en: "Lamp 8 lights: five plus three is eight. One chip, several jobs, chosen by a switch.", zh: "8 那盏灯亮了：五加三等于八。一颗芯片，好几种工作，由开关来选择。" },
    },
    {
      kind: "ask",
      predict: true,
      title: { en: "Choosing the job", zh: "选择做哪种工作" },
      say: { en: "A is 5, B is 3, and no control switch is on, so the lamps spell 5.", zh: "A 是 5，B 是 3，控制开关一个都没开，所以灯拼的是 5。" },
      figure: { kind: "chip", set: [...bits(5, 4), ...bits(3, 4), 0, 0, 0, 0] },
      question: { en: "You turn ldi on. What do the lamps spell now?", zh: "你把 ldi 打开。现在灯拼的是什么？" },
      facts: [
        { set: [...bits(5, 4), ...bits(3, 4), 0, 0, 0, 0], reads: [1, 0, 1, 0, 0] },
        { set: [...bits(5, 4), ...bits(3, 4), 1, 0, 0, 0], reads: [1, 1, 0, 0, 0] },
      ],
      choices: [
        {
          label: { en: "3: ldi passes B through", zh: "3：ldi 让 B 直接通过" },
          right: true,
          reply: { en: "Right. ldi means load: the answer is B, whatever A was. Press ldi and see.", zh: "对。ldi 的意思是“装入”：不管 A 是什么，答案都是 B。点一下 ldi 看看。" },
        },
        {
          label: { en: "8", zh: "8" },
          right: false,
          reply: { en: "8 is what add gives. Press ldi and look. Answer again.", zh: "8 是 add 的结果。点一下 ldi 看看。再回答一次。" },
        },
        {
          label: { en: "5: nothing changes", zh: "5：没有变化" },
          right: false,
          reply: { en: "5 is what comes out when no control is on. Press ldi and look. Answer again.", zh: "5 是控制开关都没开时的输出。点一下 ldi 看看。再回答一次。" },
        },
      ],
      found: {
        en: "Work out every answer, then let the control switches pick one: the multiplexer from lesson 5, four bits wide. The last switch, flag, is a carry remembered from before, which the ALU hands on unless it is adding.",
        zh: "先把每一种答案都算出来，再让控制开关挑一个：这就是第 5 课的选择器，只是变成了四位宽。最后一个开关 flag 是之前记住的进位，除了做加法的时候，ALU 都把它原样传下去。",
      },
    },
    {
      kind: "build",
      title: { en: "Build the ALU", zh: "做出 ALU" },
      say: {
        en: "Your 4-bit adder gives A plus B. A NAND per bit gives the NAND answer. Then, for each of the four bits, gates choose between A, B, the sum and the NAND, as the control switches say. The carry lamp shows the adder's carry when adding, and flag otherwise.",
        zh: "你的 4 位加法器给出 A 加 B。每一位一个 NAND 给出 NAND 的结果。然后，对四位中的每一位，用门按控制开关的指示，在 A、B、和、NAND 结果之间做选择。做加法时，carry 灯显示加法器的进位；其他时候显示 flag。",
      },
    },
  ],

  "Sillu-4 computer": [
    {
      kind: "toy",
      title: { en: "A computer", zh: "一台计算机" },
      say: {
        en: "This is the whole thing. On every beat it reads one instruction: an operation, on the three op switches, and a number, on the four n switches. It keeps three things in memory: a program counter that says where it is, an accumulator that holds the number it is working on, and a carry flag.",
        zh: "这就是完整的一台。每一拍它读入一条指令：三个 op 开关表示操作，四个 n 开关表示一个数字。它在记忆里保存三样东西：表示自己走到哪里的程序计数器、保存当前工作数字的累加器，以及进位标志。",
      },
      figure: { kind: "chip", set: instruction(1, 5) },
      task: { en: "The switches spell LDI 5: load the number 5. Press Beat.", zh: "开关拼的是 LDI 5：装入数字 5。点一下“下一拍”。" },
      goal: { kind: "outs", outs: [...bits(1, 4), ...bits(5, 4), 0] },
      found: {
        en: "The accumulator lamps, a1 and a4, spell 5, and the program counter has moved to 1. You just ran an instruction on a computer made of NAND gates.",
        zh: "累加器的灯 a1 和 a4 拼出了 5，程序计数器走到了 1。你刚刚在一台用 NAND 门搭成的计算机上运行了一条指令。",
      },
    },
    {
      kind: "ask",
      title: { en: "The next instruction", zh: "下一条指令" },
      say: {
        en: "Run LDI 5 again with one beat. Then change the switches to ADD 3: op1 off, op2 on, and n1 and n2 on with n4 off.",
        zh: "先用一拍再运行一次 LDI 5。然后把开关改成 ADD 3：op1 关，op2 开，n1 和 n2 开，n4 关。",
      },
      figure: { kind: "chip", set: instruction(1, 5) },
      question: { en: "The accumulator holds 5 and the next beat runs ADD 3. What will the accumulator hold?", zh: "累加器里是 5，下一拍运行 ADD 3。之后累加器里是多少？" },
      facts: [{ beats: [instruction(1, 5), instruction(2, 3)], reads: [...bits(2, 4), ...bits(8, 4), 0] }],
      choices: [
        {
          label: { en: "8", zh: "8" },
          right: true,
          reply: { en: "Right. ADD adds its number to what the accumulator already holds. Lamp a8 will light, and the program counter will read 2.", zh: "对。ADD 把它的数字加到累加器原有的值上。a8 那盏灯会亮，程序计数器会显示 2。" },
        },
        {
          label: { en: "3", zh: "3" },
          right: false,
          reply: { en: "3 would be LDI 3, which replaces the number. ADD adds to it. Set the switches and press Beat. Answer again.", zh: "那是 LDI 3 的结果，它会替换原来的数字。ADD 是往上加。把开关设好，点“下一拍”。再回答一次。" },
        },
        {
          label: { en: "5: it is unchanged", zh: "5：没有变化" },
          right: false,
          reply: { en: "Only an operation the decoder does not know leaves the accumulator alone. Set the switches and press Beat. Answer again.", zh: "只有译码器不认识的操作才会让累加器保持不变。把开关设好，点“下一拍”。再回答一次。" },
        },
      ],
      found: {
        en: "A decoder to read the operation, an ALU to do it, an incrementer to move on, a zero detector to decide jumps, and nine bits of memory. Every chip you built is inside this one.",
        zh: "用译码器读出操作，用 ALU 执行，用加一器前进，用零检测器决定是否跳转，再加上九位记忆。你做过的每一颗芯片，都在这一颗里面。",
      },
    },
    {
      kind: "build",
      title: { en: "Build the computer", zh: "做出计算机" },
      say: {
        en: "Nine LATCHes hold the program counter, the accumulator and the carry flag. Your decoder reads the operation. Your ALU works on the accumulator and the number. Your incrementer gives the next program counter, unless a jump replaces it, and your zero detector tells JZ whether to jump.",
        zh: "九个 LATCH 保存程序计数器、累加器和进位标志。你的译码器读出操作。你的 ALU 处理累加器和那个数字。你的加一器给出下一个程序计数器的值，除非有跳转把它替换掉；你的零检测器告诉 JZ 要不要跳转。",
      },
    },
  ],
};

export interface FrameLesson {
  name: string;
  stateful: boolean;
}

/**
 * The frames of a lesson. A lesson that has none written for it opens on the board, or, when it has
 * no memory, with its finished chip in a closed box to play with first.
 */
export function framesFor(lesson: FrameLesson, goal: Words | undefined): Frame[] {
  const authored = AUTHORED[lesson.name];
  if (authored !== undefined) return authored;
  const build: Frame = {
    kind: "build",
    title: { en: `Build the ${lesson.name}`, zh: `做出${lesson.name}` },
    say: { en: "The board is empty. Press Show me the steps in the guide whenever you want a hand.", zh: "板上是空的。任何时候想要帮助，都可以点向导里的“一步一步教我”。" },
  };
  if (lesson.stateful || goal === undefined) return [build];
  return [
    {
      kind: "toy",
      title: { en: "Meet the chip you will build", zh: "认识你要做的芯片" },
      say: { en: `${goal.en} Here is a finished one in a closed box.`, zh: `${goal.zh}这里有一颗做好的，装在盒子里。` },
      figure: { kind: "chip" },
      task: { en: "Press the switches and watch the lamps until you can say what it does.", zh: "点一点开关，观察灯的变化，直到你能说出它在做什么。" },
      goal: { kind: "presses", count: 4 },
      found: { en: "That is the job. The table on the next screen is the same thing, written out row by row.", zh: "这就是它的任务。下一屏的表格说的是同一件事，只是一行一行写了出来。" },
    },
    build,
  ];
}
