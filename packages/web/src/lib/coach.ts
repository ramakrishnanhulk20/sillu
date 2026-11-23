import type { Design, Source } from "./design.ts";
import type { Target } from "./editor-layout.ts";
import type { Words } from "./lesson-text.ts";

/** A port the learner has pressed and not yet joined to anything. */
export type Armed = { end: "source"; source: Source } | { end: "target"; target: Target } | null;

/** Something on the screen the guide points at. */
export type Spot =
  | { kind: "add" }
  | { kind: "source"; source: Source }
  | { kind: "target"; target: Target }
  | { kind: "switch"; index: number }
  | { kind: "tests" };

export interface Step {
  say: Words;
  why?: Words;
  spots: Spot[];
  /** Set only in the first lesson's walkthrough. */
  step?: number;
  of?: number;
  done?: boolean;
}

export interface CoachInput {
  design: Design;
  armed: Armed;
  compiles: boolean;
  loop: boolean;
  passed: number;
  total: number;
  overParts: boolean;
  stateful: boolean;
  /** The first lesson is walked through press by press. */
  walkthrough: boolean;
  /** Whether the learner has pressed a switch since the chip was last changed. */
  tried: boolean;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function openTargets(design: Design): Target[] {
  const open: Target[] = [];
  for (const n of design.nodes) n.ins.forEach((s, port) => s === null && open.push({ node: n.id, port }));
  design.outs.forEach((s, out) => s === null && open.push({ out }));
  return open;
}

export function allSources(design: Design): Source[] {
  const list: Source[] = Array.from({ length: design.nIn }, (_, index) => ({ from: "input", index }) as Source);
  for (const n of design.nodes) {
    const count = n.kind === "ref" ? n.nOut : 1;
    for (let port = 0; port < count; port++) list.push({ from: "node", id: n.id, port });
  }
  return list;
}

const WALK_STEPS = 5;

/** The first lesson, press by press. Gives up, and hands over to the general guide, the moment the learner goes another way. */
function walkthrough(input: CoachInput): Step | null {
  const { design, armed } = input;
  const of = WALK_STEPS;
  if (design.nodes.length === 0) {
    return {
      step: 1,
      of,
      say: { en: "Press Add NAND.", zh: "点一下“添加 NAND”。" },
      why: { en: "A NAND gate is the one part you start with. It has two inputs on its left and one output on its right.", zh: "NAND 门是你一开始唯一拥有的零件。它左边有两个输入，右边有一个输出。" },
      spots: [{ kind: "add" }],
    };
  }
  const gate = design.nodes[0]!;
  if (design.nodes.length !== 1 || gate.kind !== "nand") return null;
  const a: Source = { from: "input", index: 0 };
  const gateOut: Source = { from: "node", id: gate.id, port: 0 };
  const holdingA = armed?.end === "source" && same(armed.source, a);
  const holdingGate = armed?.end === "source" && same(armed.source, gateOut);
  if (armed !== null && !holdingA && !holdingGate) return null;

  for (const port of [0, 1] as const) {
    if (gate.ins[port] !== null) {
      if (!same(gate.ins[port], a)) return null;
      continue;
    }
    if (holdingGate) return null;
    const which = port === 0 ? { en: "top", zh: "上面" } : { en: "bottom", zh: "下面" };
    if (holdingA) {
      return {
        step: 2 + port,
        of,
        say: { en: `Now press the ${which.en} ring on the left of the gate.`, zh: `现在点门左侧${which.zh}的那个圆环。` },
        why: { en: "A wire joins the two rings.", zh: "一根线会把这两个圆环连起来。" },
        spots: [{ kind: "target", target: { node: gate.id, port } }],
      };
    }
    return {
      step: 2 + port,
      of,
      say: port === 0 ? { en: "Press the ring beside switch A.", zh: "点开关 A 旁边的圆环。" } : { en: "Once more: press the ring beside switch A.", zh: "再来一次：点开关 A 旁边的圆环。" },
      why:
        port === 0
          ? { en: "That ring is where A's signal comes out.", zh: "A 的信号就是从这个圆环出来的。" }
          : { en: "Both inputs of the gate get the same signal. That is what makes a NAND turn its input over.", zh: "门的两个输入接到同一个信号上。正是这样，NAND 才会把输入翻转过来。" },
      spots: [{ kind: "source", source: a }],
    };
  }

  if (design.outs[0] === null) {
    if (holdingA) return null;
    if (holdingGate) {
      return {
        step: 4,
        of,
        say: { en: "Now press the ring beside the lamp marked out.", zh: "现在点标着 out 的灯旁边的圆环。" },
        why: { en: "The lamp shows what your chip answers.", zh: "这盏灯显示你的芯片给出的答案。" },
        spots: [{ kind: "target", target: { out: 0 } }],
      };
    }
    return {
      step: 4,
      of,
      say: { en: "Press the ring on the right of the gate.", zh: "点门右侧的圆环。" },
      why: { en: "That is the gate's answer.", zh: "那是这个门的输出。" },
      spots: [{ kind: "source", source: gateOut }],
    };
  }
  if (armed !== null || !same(design.outs[0], gateOut) || input.passed !== input.total) return null;
  if (!input.tried) {
    return {
      step: 5,
      of,
      say: { en: "Your NOT gate is wired. Press switch A and watch the lamp do the opposite.", zh: "你的 NOT 门接好了。点一下开关 A，看看灯是不是正好相反。" },
      why: { en: "A lit wire is carrying a 1.", zh: "亮起来的线表示它正在传送 1。" },
      spots: [{ kind: "switch", index: 0 }],
    };
  }
  return {
    step: 5,
    of,
    done: true,
    say: { en: "That is lesson 1 done. Every row in the table is right.", zh: "第 1 课完成了。表里的每一行都答对了。" },
    why: { en: "These answers are the ones stored on X Layer, so the chain will agree.", zh: "这些答案就是保存在 X Layer 上的答案，所以链上的检查也会通过。" },
    spots: [],
  };
}

/**
 * The one thing to do next, worked out from the design as it stands, so it is right whatever order
 * the learner works in. It never gives the wiring of a lesson away, except in the first lesson,
 * which is the tutorial.
 */
export function nextStep(input: CoachInput): Step {
  if (input.walkthrough) {
    const walked = walkthrough(input);
    if (walked !== null) return walked;
  }
  const { design, armed } = input;
  const open = openTargets(design);

  if (armed?.end === "source") {
    if (open.length === 0) {
      return { say: { en: "Every input is joined already. Press an input ring to move this signal there, or press the board to let go.", zh: "所有输入都已经接好了。点某个输入圆环可以把这个信号改接过去，点空白处可以放开。" }, spots: [] };
    }
    return {
      say: { en: "Now press an orange ring: the input this signal should go into.", zh: "现在点一个橙色圆环：这个信号要送进去的输入。" },
      spots: open.map((target) => ({ kind: "target", target })),
    };
  }
  if (armed?.end === "target") {
    return {
      say: { en: "Now press where its signal comes from: the ring beside a switch, or the ring on the right of a gate.", zh: "现在点它的信号来源：开关旁边的圆环，或者某个门右侧的圆环。" },
      spots: allSources(design).map((source) => ({ kind: "source", source })),
    };
  }
  if (design.nodes.length === 0) {
    return { say: { en: "Press Add NAND to put your first gate on the board.", zh: "点“添加 NAND”，把第一个门放到板上。" }, spots: [{ kind: "add" }] };
  }
  if (open.length > 0) {
    const first = open[0]!;
    return {
      say:
        "out" in first
          ? { en: "The lamp needs a signal. Press its orange ring, then the ring of the gate that should drive it.", zh: "这盏灯还没有信号。点它的橙色圆环，再点要驱动它的那个门的圆环。" }
          : { en: "This orange ring has nothing joined to it. Press it, then press where its signal should come from.", zh: "这个橙色圆环还没有接线。先点它，再点它的信号来源。" },
      why: { en: "You can add another gate at any time, and press a wire to remove it.", zh: "你随时可以再添加一个门；点一根线可以把它删掉。" },
      spots: [{ kind: "target", target: first }],
    };
  }
  if (input.loop) {
    return {
      say: { en: "Some gates feed each other in a circle, so they can never settle. Press a wire in the circle to remove it.", zh: "有几个门互相连成了一个圈，永远稳定不下来。点圈里的一根线把它删掉。" },
      why: input.stateful ? { en: "A loop is allowed only through a LATCH.", zh: "只有经过 LATCH 的回路才是允许的。" } : undefined,
      spots: [],
    };
  }
  if (!input.compiles) {
    return { say: { en: "A wire comes from a part that is gone. Press it to remove it.", zh: "有一根线来自已经删除的零件。点一下把它删掉。" }, spots: [] };
  }
  if (input.passed < input.total) {
    const wrong = input.total - input.passed;
    return {
      say: input.stateful
        ? { en: `Your chip is wired, but it gets ${wrong} of ${input.total} beats wrong.`, zh: `你的芯片接好了，但 ${input.total} 拍里有 ${wrong} 拍答错了。` }
        : { en: `Your chip is wired, but it gets ${wrong} of ${input.total} rows wrong. Press a row in the table to set the switches to it, then follow the lit wires.`, zh: `你的芯片接好了，但 ${input.total} 行里有 ${wrong} 行答错了。点表里的一行，开关会变成那一行的输入，然后顺着亮起的线看一看。` },
      spots: [{ kind: "tests" }],
    };
  }
  if (input.overParts) {
    return { say: { en: "Every row is right, but the chip uses more parts than this lesson allows. Find a design with fewer.", zh: "每一行都答对了，但芯片用的零件比这节课允许的多。想一个用得更少的设计。" }, spots: [] };
  }
  return { done: true, say: { en: "Every row is right. Your chip does the job.", zh: "每一行都答对了。你的芯片完成了任务。" }, spots: [] };
}
