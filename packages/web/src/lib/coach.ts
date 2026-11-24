import type { Design, Source } from "./design.ts";
import type { Target } from "./editor-layout.ts";
import type { Words } from "./lesson-text.ts";

/** A port the learner has pressed and not yet joined to anything. */
export type Armed = { end: "source"; source: Source } | { end: "target"; target: Target } | null;

/** Something on the screen the guide points at. */
export type Spot =
  | { kind: "add" }
  | { kind: "add-latch" }
  | { kind: "add-block"; chipId: number }
  | { kind: "reset" }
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
  /** True when the chip is wrong on every row and each answer is the exact opposite of the one wanted. */
  inverted?: boolean;
  /** Set when the learner asked to be shown the steps: a design known to pass, the pins' names, and the chips it reuses. */
  walk?: { target: Design; ins: string[]; outs: string[]; blocks?: BlockNames };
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
    why: { en: "These answers are the ones stored on X Layer, so the chain will agree. Scroll down and tape it out.", zh: "这些答案就是保存在 X Layer 上的答案，所以链上的检查也会通过。往下滚动，把它流片上链。" },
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
  if (input.walk !== undefined) {
    const walked = walkToward(input.design, input.armed, input.walk.target, input.walk.ins, input.walk.outs, input.walk.blocks);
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
  if (input.inverted === true && !input.stateful) {
    return {
      say: { en: "Your chip answers the exact opposite on every row. Turn its answer over with one more gate.", zh: "你的芯片在每一行给出的答案都正好相反。再加一个门，把它的答案翻转过来。" },
      why: {
        en: "A NAND with both inputs joined to the same signal turns that signal over. That is the NOT gate you built in lesson 1.",
        zh: "把 NAND 的两个输入接到同一个信号上，它就会把这个信号翻转。这正是你在第 1 课做的 NOT 门。",
      },
      spots: [{ kind: "add" }],
    };
  }
  if (input.passed < input.total) {
    const wrong = input.total - input.passed;
    return {
      say: input.stateful
        ? { en: `Your chip is wired, but it gets ${wrong} of ${input.total} beats wrong.`, zh: `你的芯片接好了，但 ${input.total} 拍里有 ${wrong} 拍答错了。` }
        : { en: `Your chip is wired, but it gets ${wrong} of ${input.total} rows wrong. Press a wrong row in the table: the switches jump to it, and the lamp shows what your chip answers there.`, zh: `你的芯片接好了，但 ${input.total} 行里有 ${wrong} 行答错了。点表里答错的一行：开关会跳到那一行的输入，灯会显示你的芯片在那里给出的答案。` },
      spots: [{ kind: "tests" }],
    };
  }
  if (input.overParts) {
    return { say: { en: "Every row is right, but the chip uses more parts than this lesson allows. Find a design with fewer.", zh: "每一行都答对了，但芯片用的零件比这节课允许的多。想一个用得更少的设计。" }, spots: [] };
  }
  return { done: true, say: { en: "Every row is right. Your chip does the job. Scroll down and tape it out.", zh: "每一行都答对了。你的芯片完成了任务。往下滚动，把它流片上链。" }, spots: [] };
}

/** What a reused chip is called and what its pins are called, so a step can name them. */
export type BlockNames = (chipId: number) => { name: string; ins: string[]; outs: string[] } | undefined;

/**
 * Whether the page can walk a learner to this design: every wire must start at a switch or a part,
 * or at the fixed 0 or 1 when the board offers those. A design that reuses chips can be walked when
 * the caller can name those chips.
 */
export function canWalk(target: Design, blocks?: BlockNames, constants = false): boolean {
  const plain = (s: Source | null) => s !== null && (s.from === "input" || s.from === "node" || constants);
  return target.nodes.length > 0 && target.nodes.every((n) => (n.kind !== "ref" || blocks?.(n.chipId) !== undefined) && n.ins.every(plain)) && target.outs.every(plain);
}

/**
 * The next press on the way to a design known to pass, for a learner who asked to be shown. The
 * board's parts are taken, in the order they were added, to be the target's parts in its order, so
 * the walk can start from whatever is on the board: a wire in the wrong place is moved, never left.
 * Returns null once the board is the target, and asks for a fresh start when the board has parts
 * the target has no use for.
 */
export function walkToward(design: Design, armed: Armed, target: Design, ins: string[], outs: string[], blocks?: BlockNames): Step | null {
  const alike = (a: Design["nodes"][number], b: Design["nodes"][number]) => a.kind === b.kind && (a.kind !== "ref" || (b.kind === "ref" && a.chipId === b.chipId));
  const fits = design.nodes.length <= target.nodes.length && design.nodes.every((n, i) => alike(n, target.nodes[i]!));
  if (!fits) {
    return {
      say: { en: "This board has parts the steps do not use. Press Start over, and the steps begin again from there.", zh: "板上有这些步骤用不到的零件。点“重新开始”，步骤会从那里重新开始。" },
      spots: [{ kind: "reset" }],
    };
  }

  const place = new Map(target.nodes.map((n, i) => [n.id, i]));
  const called = (i: number) => {
    const n = target.nodes[i]!;
    return n.kind === "ref" ? blocks?.(n.chipId) : undefined;
  };
  const part = (i: number): Words => {
    const kind = target.nodes[i]!.kind;
    if (kind === "latch") return { en: `latch ${i + 1}`, zh: `锁存器 ${i + 1}` };
    if (kind === "ref") return { en: `block ${i + 1}`, zh: `方块 ${i + 1}` };
    return { en: `gate ${i + 1}`, zh: `门 ${i + 1}` };
  };
  /** A source of the target as a source on the board, or undefined while the part it comes from is not there yet. */
  const here = (s: Source | null): Source | undefined => {
    if (s === null || s.from !== "node") return s ?? undefined;
    const made = design.nodes[place.get(s.id)!];
    return made === undefined ? undefined : { from: "node", id: made.id, port: s.port };
  };
  const what = (s: Source | null): Words => {
    if (s !== null && s.from === "input") return { en: ins[s.index] ?? "an input", zh: ins[s.index] ?? "某个输入" };
    if (s !== null && s.from === "node") {
      const i = place.get(s.id)!;
      const name = part(i);
      const pin = called(i)?.outs[s.port];
      return pin === undefined ? { en: `${name.en}'s answer`, zh: `${name.zh}的输出` } : { en: `${name.en}'s ${pin}`, zh: `${name.zh}的 ${pin}` };
    }
    if (s !== null && s.from === "low") return { en: "a fixed 0", zh: "固定的 0" };
    if (s !== null && s.from === "high") return { en: "a fixed 1", zh: "固定的 1" };
    return { en: "a signal", zh: "某个信号" };
  };
  const whereFrom = (s: Source | null): Words => {
    if (s !== null && s.from === "input") return { en: `beside switch ${ins[s.index]}`, zh: `开关 ${ins[s.index]} 旁边的` };
    if (s !== null && s.from === "low") return { en: "beside the fixed 0", zh: "固定的 0 旁边的" };
    if (s !== null && s.from === "high") return { en: "beside the fixed 1", zh: "固定的 1 旁边的" };
    const from = s as { id: string; port: number };
    const i = place.get(from.id)!;
    const name = part(i);
    const pin = called(i)?.outs[from.port];
    return pin === undefined ? { en: `on the right of ${name.en}`, zh: `${name.zh}右侧的` } : { en: `marked ${pin} on the right of ${name.en}`, zh: `${name.zh}右侧标着 ${pin} 的` };
  };

  const wires = target.nodes.reduce((sum, n) => sum + n.ins.length, 0) + target.outs.length;
  const of = target.nodes.length + wires;
  let joined = 0;
  for (const [i, n] of design.nodes.entries()) n.ins.forEach((s, p) => same(s, here(target.nodes[i]!.ins[p]!)) && (joined += 1));
  target.outs.forEach((s, k) => here(s) !== undefined && same(design.outs[k], here(s)) && (joined += 1));
  const step = design.nodes.length + joined + 1;
  const letGo: Step = { step, of, say: { en: "Press an empty part of the board to let go, then follow the pulse.", zh: "先点一下板上的空白处放开，再跟着闪动的位置点。" }, spots: [] };

  const wire = (want: Source, from: Source | null, to: Target, into: Words, toRing: Words, taken: boolean): Step => {
    const holdingIt = armed?.end === "source" && same(armed.source, want);
    if (armed !== null && !holdingIt) return letGo;
    if (holdingIt) {
      return {
        step,
        of,
        say: { en: `Now press ${toRing.en}.`, zh: `现在点${toRing.zh}。` },
        why: taken ? { en: "A wire ends there already. This press moves it.", zh: "那里已经有一根线了。这一下会把它改接过来。" } : { en: "A wire joins the two rings.", zh: "一根线会把这两个圆环连起来。" },
        spots: [{ kind: "target", target: to }],
      };
    }
    const fromRing = whereFrom(from);
    const carried = what(from);
    return {
      step,
      of,
      say: { en: `Press the ring ${fromRing.en}.`, zh: `点${fromRing.zh}圆环。` },
      why: { en: `${carried.en[0]!.toUpperCase()}${carried.en.slice(1)} goes ${into.en}.`, zh: `${carried.zh}要送${into.zh}。` },
      spots: [{ kind: "source", source: want }],
    };
  };

  for (const [i, n] of design.nodes.entries()) {
    const name = part(i);
    const pins = called(i);
    for (const [p, has] of n.ins.entries()) {
      const from = target.nodes[i]!.ins[p]!;
      const want = here(from);
      if (want === undefined || same(has, want)) continue;
      const pin = pins?.ins[p];
      const ring: Words =
        pin !== undefined
          ? { en: `the ring marked ${pin} on the left of ${name.en}`, zh: `${name.zh}左侧标着 ${pin} 的圆环` }
          : n.kind === "latch"
            ? { en: `the ring on the left of ${name.en}`, zh: `${name.zh}左侧的圆环` }
            : p === 0
              ? { en: `the top ring on the left of ${name.en}`, zh: `${name.zh}左侧上面的圆环` }
              : { en: `the bottom ring on the left of ${name.en}`, zh: `${name.zh}左侧下面的圆环` };
      return wire(want, from, { node: n.id, port: p }, { en: `into ${name.en}`, zh: `进${name.zh}` }, ring, has !== null);
    }
  }

  if (design.nodes.length < target.nodes.length) {
    const i = design.nodes.length;
    const next = target.nodes[i]!;
    const name = part(i);
    if (armed !== null) return letGo;
    if (next.kind === "ref") {
      const chip = called(i)!;
      return {
        step,
        of,
        say: { en: `Press Add ${chip.name}. This will be ${name.en}.`, zh: `点“添加${chip.name}”。它将是${name.zh}。` },
        why: { en: `It is the ${chip.name} you made in an earlier lesson, used here as one part.`, zh: `它就是你在前面的课里做的${chip.name}，在这里当作一个零件来用。` },
        spots: [{ kind: "add-block", chipId: next.chipId }],
      };
    }
    if (next.kind === "latch") {
      return {
        step,
        of,
        say: { en: `Press Add LATCH. This will be ${name.en}.`, zh: `点“添加 LATCH”。它将是${name.zh}。` },
        why: { en: "A latch remembers one bit. On each beat it shows what it took in on the beat before.", zh: "锁存器记住一位数据。每一拍它显示的是上一拍存入的值。" },
        spots: [{ kind: "add-latch" }],
      };
    }
    const [a, b] = [what(next.ins[0]!), what(next.ins[1]!)];
    return {
      step,
      of,
      say: { en: `Press Add NAND. This will be ${name.en}.`, zh: `点“添加 NAND”。它将是${name.zh}。` },
      why: same(next.ins[0], next.ins[1])
        ? { en: `Both of its inputs will get ${a.en}, so it turns that signal over: 1 becomes 0 and 0 becomes 1.`, zh: `它的两个输入都会接到${a.zh}，所以它会把这个信号翻转：1 变 0，0 变 1。` }
        : { en: `It will read ${a.en} and ${b.en}. A NAND answers 0 only when both are 1.`, zh: `它会读取${a.zh}和${b.zh}。只有两个都是 1 时，NAND 才输出 0。` },
      spots: [{ kind: "add" }],
    };
  }

  for (const [k, from] of target.outs.entries()) {
    const want = here(from)!;
    if (same(design.outs[k], want)) continue;
    const lamp = outs[k] ?? "out";
    return wire(want, from, { out: k }, { en: `to the lamp marked ${lamp}`, zh: `到标着 ${lamp} 的灯` }, { en: `the ring beside the lamp marked ${lamp}`, zh: `标着 ${lamp} 的灯旁边的圆环` }, design.outs[k] !== null);
  }
  // The board is the design. A ring still held would only start a wire nobody needs.
  return armed !== null ? letGo : null;
}
