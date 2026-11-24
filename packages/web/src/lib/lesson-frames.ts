import type { Design, DesignNode, Source } from "./design.ts";
import type { Words } from "./lesson-text.ts";

/**
 * A lesson is a short run of frames, one idea each. The learner plays with a live part and finds its
 * rule, answers one question about what they saw, and only then builds, on a board that starts
 * partly made in the first lessons and empty later. Beginners learn more from a solved example and
 * then a part-made one than from a blank page, and the help has to be skippable for those who know.
 */
export type FigureSpec =
  /** A small circuit drawn in full, so its wiring can be read. */
  | { kind: "circuit"; design: Design; ins: string[]; outs: string[]; set?: number[]; claim?: Claim }
  /** The lesson's own finished chip as one closed box: what it does, without how. */
  | { kind: "chip"; set?: number[] };

/** What a drawn circuit is said to be. scripts/check-frames.ts holds every figure to its claim. */
export type Claim = "same-as-lesson" | "opposite-of-lesson" | "nand" | "not";

export type Goal =
  /** Reach a setting of the switches where the lamps read exactly this. */
  | { kind: "outs"; outs: number[] }
  /** Flip switches this many times: enough to have looked. */
  | { kind: "flips"; count: number };

export interface Choice {
  label: Words;
  right: boolean;
  /** What the lesson says back to this answer, right or wrong. */
  reply: Words;
}

export type Frame =
  | { kind: "toy"; title: Words; say: Words; figure: FigureSpec; task: Words; goal: Goal; found: Words }
  | { kind: "ask"; title: Words; say: Words; figure: FigureSpec; question: Words; choices: Choice[]; found: Words; predict?: boolean }
  | { kind: "build"; title: Words; say: Words; start?: Design; first?: { say: Words; why: Words } };

const A: Source = { from: "input", index: 0 };
const B: Source = { from: "input", index: 1 };
const out = (id: string): Source => ({ from: "node", id, port: 0 });
const nand = (id: string, a: Source | null, b: Source | null): DesignNode => ({ id, kind: "nand", ins: [a, b] });

const NAND_ALONE: Design = { nIn: 2, nOut: 1, nodes: [nand("s1", A, B)], outs: [out("s1")] };
const NOT_FROM_NAND: Design = { nIn: 1, nOut: 1, nodes: [nand("s1", A, A)], outs: [out("s1")] };
const AND_FROM_NANDS: Design = { nIn: 2, nOut: 1, nodes: [nand("s1", A, B), nand("s2", out("s1"), out("s1"))], outs: [out("s2")] };
const OR_FROM_NANDS: Design = { nIn: 2, nOut: 1, nodes: [nand("s1", A, A), nand("s2", B, B), nand("s3", out("s1"), out("s2"))], outs: [out("s3")] };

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
};

export interface FrameLesson {
  name: string;
  stateful: boolean;
}

/**
 * The frames of a lesson. Lessons written out by hand get their own; any other lesson without memory
 * opens with its finished chip in a closed box to play with, so the goal is something seen before it
 * is a table to read. Every lesson ends on the board.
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
      goal: { kind: "flips", count: 4 },
      found: { en: "That is the job. The table on the next screen is the same thing, written out row by row.", zh: "这就是它的任务。下一屏的表格说的是同一件事，只是一行一行写了出来。" },
    },
    build,
  ];
}
