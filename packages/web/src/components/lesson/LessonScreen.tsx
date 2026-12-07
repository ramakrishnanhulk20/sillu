"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { formatEther, hexToBytes } from "viem";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { T } from "@/components/T";
import { useLearner } from "@/components/learner/learner";
import { FrameSteps, Intro } from "@/components/lesson/Intro";
import { TapeOut } from "@/components/lesson/TapeOut";
import data from "@/data/chips.json";
import { canWalk, nextStep, type Armed, type BlockNames, type Spot, type Step } from "@/lib/coach.ts";
import { chainClient, loadCourse, loadRows, SILLU_CIRCUITS, type CourseLesson } from "@/lib/course.ts";
import { compile, fromNetlist, withoutBuffers, type Design, type Source } from "@/lib/design.ts";
import { layoutDesign, type EditorLayout, type LaidNode, type Port, type Target } from "@/lib/editor-layout.ts";
import { framesFor } from "@/lib/lesson-frames.ts";
import { LESSON_TEXT, pinNames } from "@/lib/lesson-text.ts";
import { COURSE_PATH, FORK_WALLET, lessonPath } from "@/lib/site.ts";
import { loadOwnChips, NO_CHIPS, weigh, type OwnChip, type OwnChips } from "@/lib/own-chips.ts";
import { Simulator, type SimSource } from "@/lib/sim.ts";

const DRAFT = 0;
const ROWS_SHOWN = 16;
const WIDE_INPUTS = 5;

interface TestRow {
  inputs: number[];
  expected: number[];
  got: number[] | null;
  right: boolean;
}

const bit = (bytes: Uint8Array, i: number) => ((bytes[i >> 3] ?? 0) >> (i & 7)) & 1;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const empty = (lesson: CourseLesson): Design => ({ nIn: lesson.nIn, nOut: lesson.nOut, nodes: [], outs: Array.from({ length: lesson.nOut }, () => null) });
const framesOf = (lesson: CourseLesson) => framesFor({ name: lesson.name, stateful: lesson.stateful }, LESSON_TEXT[lesson.name]?.goal);
/** The board a lesson opens with: partly built in the first lessons, empty after. */
const startOf = (lesson: CourseLesson): Design => {
  const build = framesOf(lesson).at(-1);
  return build?.kind === "build" && build.start !== undefined ? (JSON.parse(JSON.stringify(build.start)) as Design) : empty(lesson);
};

// What a learner had on the board and how far into the lesson they were, kept in this browser so a
// reload or a visit to another lesson does not throw their work away.
const keyOf = (lesson: CourseLesson, what: "design" | "at") => `sillu:lesson:${lesson.id}:${what}`;
function saved(lesson: CourseLesson): { design: Design | null; at: number } {
  try {
    const at = Number(window.localStorage.getItem(keyOf(lesson, "at")) ?? "0");
    const raw = window.localStorage.getItem(keyOf(lesson, "design"));
    const design = raw === null ? null : (JSON.parse(raw) as Design);
    const fits = design !== null && design.nIn === lesson.nIn && design.nOut === lesson.nOut && Array.isArray(design.nodes) && Array.isArray(design.outs) && design.outs.length === lesson.nOut;
    return { design: fits ? design : null, at: Number.isInteger(at) && at >= 0 ? at : 0 };
  } catch {
    return { design: null, at: 0 };
  }
}
function keep(lesson: CourseLesson, what: "design" | "at", value: unknown) {
  try {
    window.localStorage.setItem(keyOf(lesson, what), typeof value === "number" ? String(value) : JSON.stringify(value));
  } catch {
    // A browser that refuses storage only loses the convenience.
  }
}

function nandPath(n: LaidNode): string {
  const flat = n.w * 0.45;
  const r = n.h / 2;
  return `M${n.x} ${n.y}H${n.x + flat}A${r} ${r} 0 0 1 ${n.x + flat} ${n.y + n.h}H${n.x}Z`;
}

/** Where a port is drawn, which is a little outside the part it belongs to. */
function sourcePoint(layout: EditorLayout, s: Source): Port | undefined {
  if (s.from === "input") {
    const pin = layout.inPins[s.index];
    return pin && { x: pin.port.x + 8, y: pin.port.y };
  }
  if (s.from === "node") {
    const p = layout.nodes.find((n) => n.id === s.id)?.outs[s.port];
    return p && { x: p.x + 5, y: p.y };
  }
  const fixed = layout.fixed[s.from === "low" ? 0 : 1];
  return fixed && { x: fixed.port.x + 8, y: fixed.port.y };
}

function targetPoint(layout: EditorLayout, t: Target): Port | undefined {
  if ("out" in t) {
    const pin = layout.outPins[t.out];
    return pin && { x: pin.port.x - 8, y: pin.port.y };
  }
  const p = layout.nodes.find((n) => n.id === t.node)?.ins[t.port];
  return p && { x: p.x - 3, y: p.y };
}

/** Runs the lesson's stored rows against a compiled netlist: every run from a cleared chip. */
function runTests(lesson: CourseLesson, rows: Uint8Array, netlist: string | null, reused: SimSource[]): TestRow[] {
  const inBytes = (lesson.nIn + 7) >> 3;
  const rowBytes = inBytes + ((lesson.nOut + 7) >> 3);
  const sim = netlist === null ? null : new Simulator([...reused, { id: DRAFT, nIn: lesson.nIn, nOut: lesson.nOut, netlist }]);
  const out: TestRow[] = [];
  for (let run = 0; run < lesson.runs; run++) {
    let state = sim?.cleared(DRAFT);
    for (let beat = 0; beat < lesson.beats; beat++) {
      const at = (run * lesson.beats + beat) * rowBytes;
      const inputs = Array.from({ length: lesson.nIn }, (_, i) => bit(rows.subarray(at, at + inBytes), i));
      const expected = Array.from({ length: lesson.nOut }, (_, i) => bit(rows.subarray(at + inBytes, at + rowBytes), i));
      let got: number[] | null = null;
      if (sim !== null && state !== undefined) {
        const r = sim.step(DRAFT, state, inputs);
        state = r.state;
        got = [...r.outputs];
      }
      out.push({ inputs, expected, got, right: got !== null && got.every((v, i) => v === expected[i]) });
    }
  }
  return out;
}

const REACH = 13;

/** How far a press may land from a port and still count: never past the halfway point to the next port of the same part. */
function reachOf(ports: Port[]): number {
  if (ports.length < 2) return REACH;
  return Math.min(REACH, (ports[1]!.y - ports[0]!.y) / 2 - 0.5);
}

/** A port to press. The ring that shows is small; the area that takes the press is not. */
function PortDot({ at, className, label, onPress, reach = REACH }: { at: Port; className: string; label: string; onPress: () => void; reach?: number }) {
  const key = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onPress();
    }
  };
  return (
    <g
      className={className}
      role="button"
      tabIndex={0}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onPress();
      }}
      onKeyDown={key}
    >
      <circle className="ed-hit" cx={at.x} cy={at.y} r={reach} />
      <circle className="ed-dot" cx={at.x} cy={at.y} r="5.5" />
    </g>
  );
}

/**
 * Keeps the guide card from moving the board under the learner's pointer. While the guide is open
 * the card never shrinks, and when a longer step makes it grow the page scrolls by the same amount,
 * so the ring about to be pressed stays where it was. A new window width measures the card afresh.
 */
function holdHeight(box: HTMLDivElement | null) {
  if (box === null) return;
  // Measured to the fraction of a pixel: a whole-pixel reading lets the card creep by a fraction.
  const height = () => box.getBoundingClientRect().height;
  let tallest = height();
  let wide = window.innerWidth;
  box.style.minHeight = `${tallest}px`;
  const watch = new ResizeObserver(() => {
    const now = height();
    if (now <= tallest) return;
    window.scrollBy(0, now - tallest);
    tallest = now;
    box.style.minHeight = `${now}px`;
  });
  const resize = () => {
    if (window.innerWidth === wide) return;
    wide = window.innerWidth;
    box.style.minHeight = "";
    tallest = height();
    box.style.minHeight = `${tallest}px`;
  };
  watch.observe(box);
  window.addEventListener("resize", resize);
  return () => {
    watch.disconnect();
    window.removeEventListener("resize", resize);
  };
}

export function LessonScreen({ place }: { place: number }) {
  const [course, setCourse] = useState<CourseLesson[] | "failed" | null>(null);
  const [rows, setRows] = useState<Uint8Array | null>(null);
  const [design, setDesign] = useState<Design | null>(null);
  const [inputs, setInputs] = useState<number[]>([]);
  const [armed, setArmed] = useState<Armed>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [made, setMade] = useState(0);
  const [tried, setTried] = useState(false);
  const [guide, setGuide] = useState(true);
  const [hinted, setHinted] = useState(false);
  const [steps, setSteps] = useState(false);
  const [at, setAt] = useState(0);
  const [carry, setCarry] = useState("");
  const hrefTo = (to: number) => `${lessonPath(to)}${carry}`;
  const { learner, signIn, ready: signInReady } = useLearner();
  const [own, setOwn] = useState<OwnChips>(NO_CHIPS);
  const [pointer, setPointer] = useState<Port | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const revealed = useRef("");

  useEffect(() => {
    // On the fork site a test account can be named in the address; links between lessons keep it.
    const wallet = FORK_WALLET === null ? null : new URLSearchParams(window.location.search).get("wallet");
    if (wallet !== null && /^[0-9]+$/.test(wallet)) setCarry(`?wallet=${wallet}`);
    loadCourse().then(setCourse, () => setCourse("failed"));
  }, []);

  const lesson = Array.isArray(course) ? (course.find((l) => l.place === place) ?? course[0]) : undefined;

  useEffect(() => {
    if (lesson === undefined) return;
    const before = saved(lesson);
    const board = before.design ?? startOf(lesson);
    setDesign(board);
    setMade(board.nodes.reduce((most, n) => Math.max(most, Number(/^p(\d+)$/.exec(n.id)?.[1] ?? 0)), 0));
    setAt(Math.min(before.at, framesOf(lesson).length - 1));
    setInputs(Array.from({ length: lesson.nIn }, () => 0));
    setArmed(null);
    setSelected(null);
    setTried(false);
    setHinted(false);
    setSteps(false);
    setRows(null);
    let current = true;
    loadRows(lesson.id).then(
      (hex) => current && setRows(hexToBytes(hex)),
      () => current && setCourse("failed"),
    );
    return () => {
      current = false;
    };
  }, [lesson?.id]);

  useEffect(() => {
    if (lesson !== undefined && design !== null) keep(lesson, "design", design);
  }, [lesson, design]);

  const wallet = learner?.address;
  useEffect(() => {
    if (wallet === undefined || !Array.isArray(course)) {
      setOwn(NO_CHIPS);
      return;
    }
    let current = true;
    loadOwnChips(chainClient(), wallet, course).then(
      (chips) => current && setOwn(chips),
      () => current && setOwn(NO_CHIPS),
    );
    return () => {
      current = false;
    };
  }, [wallet, course]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setArmed(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const compiled = useMemo(() => (design === null ? null : compile(design, SILLU_CIRCUITS)), [design]);
  const ownChip = (chipId: number): OwnChip | undefined => own.chips.find((c) => c.id === chipId);
  // A fixed 0 and a fixed 1 are on the board in the lessons whose own chip is built with one.
  const constants = useMemo(() => {
    const chip = lesson === undefined ? undefined : data.chips.find((c) => c.lesson === lesson.place && c.nIn === lesson.nIn && c.nOut === lesson.nOut);
    if (chip === undefined) return false;
    const read = fromNetlist(chip.netlist, chip.nIn, chip.nOut);
    const fixedSource = (s: Source | null) => s !== null && (s.from === "low" || s.from === "high");
    return read.nodes.some((n) => n.ins.some(fixedSource)) || read.outs.some(fixedSource);
  }, [lesson]);
  const layout = useMemo(() => (design === null ? null : layoutDesign(design, (id) => own.chips.find((c) => c.id === id)?.name ?? `chip ${id}`, constants)), [design, own, constants]);
  // A block can be run only when it is one of this wallet's chips: a board saved by another wallet,
  // or looked at before sign-in, may hold blocks that are not.
  const runnable = design !== null && design.nodes.every((n) => n.kind !== "ref" || own.sources.some((c) => c.id === n.chipId));
  const live = useMemo(() => {
    if (compiled === null || !compiled.ok || lesson === undefined || !runnable) return null;
    const sim = new Simulator([...own.sources, { id: DRAFT, nIn: lesson.nIn, nOut: lesson.nOut, netlist: compiled.netlist }]);
    return sim.step(DRAFT, sim.cleared(DRAFT), inputs);
  }, [compiled, inputs, lesson, own, runnable]);
  const tests = useMemo(
    () => (lesson === undefined || rows === null ? null : runTests(lesson, rows, compiled?.ok && runnable ? compiled.netlist : null, own.sources)),
    [lesson, rows, compiled, own, runnable],
  );
  const weight = useMemo(() => (compiled === null || !compiled.ok || lesson === undefined || !runnable ? null : weigh(compiled.netlist, lesson.nIn, own.sources)), [compiled, lesson, own, runnable]);

  // A design known to pass this lesson, for a learner who asks to be shown the steps: the reference
  // chip, without the gates that only carry a signal to an output, and with every chip it reuses
  // swapped for the learner's own chip of the same lesson. Null while a chip it needs is not theirs yet.
  const plan = useMemo(() => {
    const chip = lesson === undefined ? undefined : data.chips.find((c) => c.lesson === lesson.place && c.nIn === lesson.nIn && c.nOut === lesson.nOut);
    if (chip === undefined) return { reference: null, needs: [] as number[] };
    const design = withoutBuffers(fromNetlist(chip.netlist, chip.nIn, chip.nOut));
    const needs = new Set<number>();
    let complete = true;
    for (const part of design.nodes) {
      if (part.kind !== "ref") continue;
      const place = data.chips.find((c) => c.id === part.chipId)?.lesson ?? 0;
      needs.add(place);
      const mine = own.chips.find((c) => c.place === place);
      if (mine === undefined) complete = false;
      else part.chipId = mine.id;
    }
    return { reference: complete ? design : null, needs: [...needs].sort((a, b) => a - b) };
  }, [lesson, own]);
  const blockNames: BlockNames = (chipId) => {
    const chip = ownChip(chipId);
    return chip === undefined ? undefined : { name: chip.name, ...pinNames(chip.name, chip.nIn, chip.nOut) };
  };
  const reference = plan.reference !== null && canWalk(plan.reference, blockNames, constants) ? plan.reference : null;

  if (course === "failed") {
    return (
      <main className="lesson-wait">
        <T as="p" en="The chain could not be reached, so the lesson cannot be shown. Try again in a moment." zh="无法连接到链，所以暂时无法显示这节课。请稍后再试。" />
      </main>
    );
  }
  if (course === null || lesson === undefined || design === null || layout === null || compiled === null) {
    return (
      <main className="lesson-wait">
        <T as="p" en="Reading the lesson from X Layer." zh="正在从 X Layer 读取这节课。" />
      </main>
    );
  }

  const pins = pinNames(lesson.name, lesson.nIn, lesson.nOut);
  const text = LESSON_TEXT[lesson.name];
  const frames = framesOf(lesson);
  const frame = frames[Math.min(at, frames.length - 1)]!;
  const go = (to: number) => {
    const next = Math.max(0, Math.min(to, frames.length - 1));
    setAt(next);
    keep(lesson, "at", next);
    window.scrollTo({ top: 0 });
  };

  const valueOf = (s: Source | null): number => {
    if (s === null || s.from === "low") return 0;
    if (s.from === "high") return 1;
    if (s.from === "input") return inputs[s.index] ?? 0;
    if (!compiled.ok || live === null) return 0;
    const signal = compiled.signals.get(s.id)?.[s.port];
    return signal === undefined ? 0 : (live.trace.signals[signal] ?? 0);
  };

  const change = (next: (d: Design) => Design) => {
    setDesign((d) => (d === null ? d : next(d)));
    setTried(false);
  };
  const setInput = (target: Target, source: Source | null) =>
    change((d) =>
      "out" in target
        ? { ...d, outs: d.outs.map((s, i) => (i === target.out ? source : s)) }
        : { ...d, nodes: d.nodes.map((n) => (n.id === target.node ? ({ ...n, ins: n.ins.map((s, i) => (i === target.port ? source : s)) } as typeof n) : n)) },
    );
  const join = (source: Source, target: Target) => {
    setInput(target, source);
    setArmed(null);
    setPointer(null);
  };
  const pressSource = (source: Source) => {
    if (armed?.end === "target") return join(source, armed.target);
    setPointer(null);
    setArmed(armed?.end === "source" && same(armed.source, source) ? null : { end: "source", source });
  };
  const pressTarget = (target: Target, joined: boolean) => {
    if (armed?.end === "source") return join(armed.source, target);
    if (joined) setInput(target, null);
    setPointer(null);
    setArmed(armed?.end === "target" && same(armed.target, target) ? null : { end: "target", target });
  };
  const addBlock = (chip: OwnChip) => {
    const id = `p${made + 1}`;
    setMade(made + 1);
    change((d) => ({ ...d, nodes: [...d.nodes, { id, kind: "ref", chipId: chip.id, nOut: chip.nOut, ins: Array.from({ length: chip.nIn }, () => null) }] }));
  };
  const add = (kind: "nand" | "latch") => {
    const id = `p${made + 1}`;
    setMade(made + 1);
    change((d) => ({ ...d, nodes: [...d.nodes, kind === "nand" ? { id, kind, ins: [null, null] } : { id, kind, ins: [null] }] }));
  };
  const remove = (id: string) => {
    const gone = (s: Source | null) => (s !== null && s.from === "node" && s.id === id ? null : s);
    change((d) => ({ ...d, nodes: d.nodes.filter((n) => n.id !== id).map((n) => ({ ...n, ins: n.ins.map(gone) }) as typeof n), outs: d.outs.map(gone) }));
    setSelected(null);
    setArmed(null);
  };
  const onKey = (act: () => void) => (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      act();
    }
  };
  const follow = (e: PointerEvent<SVGSVGElement>) => {
    if (armed === null || svg.current === null) return;
    const matrix = svg.current.getScreenCTM();
    if (matrix === null) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    setPointer({ x: p.x, y: p.y });
  };

  const parts = compiled.ok ? compiled.nands + compiled.latches : design.nodes.filter((n) => n.kind !== "ref").length;
  const passed = compiled.ok ? (tests?.filter((t) => t.right).length ?? 0) : 0;
  const total = tests?.length ?? 0;
  const overParts = parts > lesson.maxParts;
  const blocks = lesson.maxReuses > 0;
  const overReuse = weight !== null && weight.reuses > lesson.maxReuses;
  const overGates = weight !== null && weight.gates > lesson.maxGates;
  const overMemory = weight !== null && weight.stateBits > lesson.maxStateBits;
  const missing = plan.needs.filter((place) => !own.chips.some((c) => c.place === place)).map((place) => course.find((l) => l.place === place)).filter((l): l is CourseLesson => l !== undefined);
  const overBytes = compiled.ok && compiled.bytes > lesson.maxNetlistBytes;
  const allRight = compiled.ok && total > 0 && passed === total;
  const wide = lesson.nIn > WIDE_INPUTS;
  const shown = tests === null ? [] : total <= ROWS_SHOWN ? tests : tests.filter((t) => !t.right).slice(0, 8);

  // Wired, running and wrong: the moment a learner is most likely to be stuck.
  const wrong = compiled.ok && total > 0 && passed < total;
  const inverted = wrong && passed === 0 && (tests ?? []).every((t) => t.got !== null && t.got.every((v, i) => v !== t.expected[i]));
  const tutorial = lesson.place === 1;
  const walking = steps && reference !== null && !tutorial;

  // A board that starts partly built can open with the lesson's own first move, while it is untouched.
  const opening = frame.kind === "build" && frame.first !== undefined && !walking && armed === null && same(design, startOf(lesson)) ? frame.first : undefined;
  const stranger: Step | undefined = runnable
    ? undefined
    : {
        say: {
          en: learner === null ? "This board holds blocks, and blocks are chips you made. Sign in, on the left, to use them." : "A block on this board is not a chip this wallet made. Press Start over, or sign in with the wallet that made it.",
          zh: learner === null ? "这块板上有方块，而方块就是你自己做过的芯片。请在左边登录后再使用它们。" : "板上有一个方块不是这个钱包做的芯片。点“重新开始”，或者用做出它的那个钱包登录。",
        },
        spots: learner === null ? [] : [{ kind: "reset" }],
      };
  const step: Step = stranger ?? (opening !== undefined ? { say: opening.say, why: opening.why, spots: [{ kind: "add" }] } : nextStep({
    design,
    armed,
    compiles: compiled.ok,
    loop: !compiled.ok && compiled.problems.some((p) => p.kind === "loop"),
    passed,
    total,
    overParts,
    stateful: lesson.stateful,
    walkthrough: tutorial,
    tried,
    inverted,
    walk: walking ? { target: reference, ins: pins.ins, outs: pins.outs, blocks: blockNames } : undefined,
  }));
  const spots = guide ? step.spots : [];
  const pointsAt = (spot: Spot) => spots.some((s) => same(s, spot));

  const beacons: Port[] = [];
  for (const s of spots) {
    const at = s.kind === "source" ? sourcePoint(layout, s.source) : s.kind === "target" ? targetPoint(layout, s.target) : undefined;
    if (at !== undefined) beacons.push(at);
  }
  const armedAt = armed === null ? undefined : armed.end === "source" ? sourcePoint(layout, armed.source) : targetPoint(layout, armed.target);

  // On a narrow screen the board scrolls sideways, and a board with many parts is taller than the
  // screen, so the spot to press can be out of sight. Each new spot is brought into view once; after
  // that the learner's own scrolling is left alone.
  const reveal = (el: SVGCircleElement | null) => {
    const box = canvas.current;
    if (el === null || box === null) return;
    const key = `${lesson.place}:${el.getAttribute("cx")},${el.getAttribute("cy")}`;
    if (revealed.current === key) return;
    revealed.current = key;
    // Two frames on, after holdHeight has moved the page for a taller guide card: an instant scroll
    // cuts a smooth one short, so this one starts only once the card has settled.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!el.isConnected) return;
        const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const spot = el.getBoundingClientRect();
        // A board with many parts is taller than the screen: the page itself moves to the spot too.
        const centre = spot.top + spot.height / 2;
        if (window.innerHeight > 0 && (centre < 96 || centre > window.innerHeight - 96)) {
          window.scrollBy({ top: centre - window.innerHeight / 2, behavior: calm ? "auto" : "smooth" });
        }
        if (box.scrollWidth <= box.clientWidth) return;
        const frame = box.getBoundingClientRect();
        const middle = spot.left + spot.width / 2;
        if (middle > frame.left + 32 && middle < frame.right - 32) return;
        box.scrollTo({ left: box.scrollLeft + middle - frame.left - frame.width / 2, behavior: calm ? "auto" : "smooth" });
      }),
    );
  };

  const portClass = (role: "source" | "target", isArmed: boolean, open: boolean) =>
    `ed-port is-${role}${isArmed ? " is-armed" : ""}${open ? " is-open" : ""}`;
  const armedSource = (s: Source) => armed?.end === "source" && same(armed.source, s);
  const armedTarget = (t: Target) => armed?.end === "target" && same(armed.target, t);
  const previous = course.find((l) => l.place === lesson.place - 1);
  const following = course.find((l) => l.place === lesson.place + 1);

  const guideText = (words: { en: string; zh: string }, className: string): ReactNode => <T as="p" className={className} en={words.en} zh={words.zh} />;

  const bar = (
      <header className="lesson-bar">
        <a href="/" className="brand">
          Sillu
        </a>
        <p className="label lesson-place">
          <T en={`Lesson ${lesson.place} of ${course.length}`} zh={`第 ${lesson.place} 课，共 ${course.length} 课`} />
        </p>
        <nav className="lesson-nav label" aria-label="Lessons">
          <a className="navlink" href={`${COURSE_PATH}${carry}`}>
            <T en="All lessons" zh="全部课程" />
          </a>
          {previous ? (
            <a className="navlink navlink-back" href={hrefTo(previous.place)}>
              <T en={`Back: ${previous.name}`} zh={`上一课：${previous.name}`} />
            </a>
          ) : null}
          {following ? (
            <a className="navlink" href={hrefTo(following.place)}>
              <T en={`Next: ${following.name}`} zh={`下一课：${following.name}`} />
            </a>
          ) : null}
          <a className="navlink" href="/docs/">
            <T en="Docs" zh="文档" />
          </a>
        </nav>
        <div className="lesson-bar-end">
          <LanguageSwitch />
        </div>
      </header>
  );

  if (frame.kind !== "build") {
    return (
      <main className="lesson">
        {bar}
        <Intro key={`${lesson.id}:${at}`} frame={frame} place={lesson.place} lessonName={lesson.name} at={at} count={frames.length} onNext={() => go(at + 1)} onBack={at > 0 ? () => go(at - 1) : null} onSkip={() => go(frames.length - 1)} />
      </main>
    );
  }

  return (
    <main className="lesson">
      {bar}

      <div className="lesson-grid">
        <section className="lesson-brief">
          {frames.length > 1 ? (
            <>
              <FrameSteps at={frames.length - 1} count={frames.length} />
              <button type="button" className="coach-quiet frame-back" onClick={() => go(frames.length - 2)}>
                <T en="Back to the idea" zh="回到讲解" />
              </button>
            </>
          ) : null}
          <h1 className="lesson-title">{lesson.name}</h1>
          {text ? (
            <T as="p" className="lesson-text" en={text.goal.en} zh={text.goal.zh} />
          ) : (
            <T
              as="p"
              className="lesson-text"
              en={`Build a chip with ${lesson.nIn} inputs and ${lesson.nOut} outputs that gives the answers below.`}
              zh={`做一颗有 ${lesson.nIn} 个输入、${lesson.nOut} 个输出的芯片，让它给出下面的答案。`}
            />
          )}

          <T as="p" className="lesson-text frame-say" en={frame.say.en} zh={frame.say.zh} />
          {blocks && learner === null ? (
            <div className="lesson-note frame-pending">
              <T
                as="p"
                en="This chip is built from chips you made in earlier lessons. Sign in and they appear beside Add NAND as parts you can place."
                zh="这颗芯片要用你在前面几课做的芯片来搭。登录之后，它们会出现在“添加 NAND”旁边，成为可以放置的零件。"
              />
              <button type="button" className="coach-quiet coach-ask" onClick={signIn} disabled={!signInReady}>
                <T en="Sign in to get your chips" zh="登录以取得你的芯片" />
              </button>
            </div>
          ) : blocks && missing.length > 0 ? (
            <T
              as="p"
              className="lesson-note frame-pending"
              en={`This chip is built from chips of earlier lessons, and this wallet has not passed ${missing.map((l) => `lesson ${l.place}, ${l.name}`).join("; ")}. Pass that first and it becomes a part here.`}
              zh={`这颗芯片要用前面几课的芯片来搭，而这个钱包还没有通过：${missing.map((l) => `第 ${l.place} 课（${l.name}）`).join("；")}。先通过它，它就会成为这里的一个零件。`}
            />
          ) : null}

          <h2 className="label lesson-heading">
            <T en="The answers it must give" zh="它必须给出的答案" />
          </h2>
          {tests === null ? (
            <T as="p" className="lesson-note" en="Reading the answers from X Layer." zh="正在从 X Layer 读取答案。" />
          ) : (
            <div className={pointsAt({ kind: "tests" }) ? "tests-wrap is-spot" : "tests-wrap"}>
              <p className={`lesson-score${allRight ? " is-right" : ""}`} aria-live="polite">
                <span className="figure-number">
                  {passed} / {total}
                </span>
                <T en={lesson.stateful ? "beats right" : "rows right"} zh={lesson.stateful ? "拍正确" : "行正确"} />
              </p>
              {shown.length > 0 ? (
                <table className="tests">
                  <thead>
                    <tr>
                      {wide ? (
                        <th>
                          <T en="inputs" zh="输入" />
                        </th>
                      ) : (
                        pins.ins.map((name) => <th key={name}>{name}</th>)
                      )}
                      <th className="tests-gap">
                        <T en="wants" zh="应为" />
                      </th>
                      <th>
                        <T en="yours" zh="你的" />
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((t, i) => (
                      <tr
                        key={i}
                        className={`${t.got === null ? "" : t.right ? "is-right" : "is-wrong"}${!lesson.stateful && same(t.inputs, inputs) ? " is-now" : ""}`}
                        {...(lesson.stateful
                          ? {}
                          : {
                              tabIndex: 0,
                              role: "button",
                              onClick: () => {
                                setInputs(t.inputs);
                                setTried(true);
                              },
                              onKeyDown: onKey(() => {
                                setInputs(t.inputs);
                                setTried(true);
                              }),
                            })}
                      >
                        {wide ? <td>{t.inputs.join("")}</td> : t.inputs.map((v, k) => <td key={k}>{v}</td>)}
                        <td className="tests-gap">{t.expected.join("")}</td>
                        <td>{t.got === null ? "?" : t.got.join("")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
              <T
                as="p"
                className="lesson-note"
                en={
                  total > ROWS_SHOWN
                    ? compiled.ok && passed < total
                      ? "The first rows your chip gets wrong are shown. These answers are stored on X Layer."
                      : "These answers are stored on X Layer."
                    : lesson.stateful
                      ? "These answers are stored on X Layer."
                      : "These answers are stored on X Layer. Press a row to set the switches to it."
                }
                zh={
                  total > ROWS_SHOWN
                    ? compiled.ok && passed < total
                      ? "这里显示的是你的芯片最先答错的几行。这些答案保存在 X Layer 上。"
                      : "这些答案保存在 X Layer 上。"
                    : lesson.stateful
                      ? "这些答案保存在 X Layer 上。"
                      : "这些答案保存在 X Layer 上。点一行，开关会变成那一行的输入。"
                }
              />
            </div>
          )}
        </section>

        <section className="lesson-work">
          {guide ? (
            <div ref={holdHeight} className={`coach${step.done ? " is-done" : ""}`} aria-live="polite">
              <div className="coach-head">
                <p className="label coach-label">
                  <T en="Guide" zh="向导" />
                  {step.step ? (
                    <span className="coach-count">
                      <T en={`step ${step.step} of ${step.of}`} zh={`第 ${step.step} 步，共 ${step.of} 步`} />
                    </span>
                  ) : null}
                </p>
                <button type="button" className="coach-quiet" onClick={() => setGuide(false)}>
                  <T en="Hide guide" zh="隐藏向导" />
                </button>
              </div>
              {guideText(step.say, "coach-say")}
              {step.why ? guideText(step.why, "coach-why") : null}
              {tutorial || step.done ? null : walking ? (
                <button type="button" className="coach-quiet coach-ask" onClick={() => setSteps(false)}>
                  <T en="Stop the steps, I will try myself" zh="停止步骤，我自己试试" />
                </button>
              ) : (
                <>
                  {text && (hinted || wrong) ? guideText(text.hint, "coach-hint") : null}
                  <p className="coach-asks">
                    {text && !hinted && !wrong ? (
                      <button type="button" className="coach-quiet coach-ask" onClick={() => setHinted(true)}>
                        <T en="Stuck? Show a hint" zh="卡住了？看一个提示" />
                      </button>
                    ) : null}
                    {reference !== null ? (
                      <button type="button" className="coach-quiet coach-ask" onClick={() => setSteps(true)}>
                        <T en={hinted || wrong ? "Still stuck? Show me the steps" : "Show me the steps"} zh={hinted || wrong ? "还是卡住？一步一步教我" : "一步一步教我"} />
                      </button>
                    ) : null}
                  </p>
                </>
              )}
            </div>
          ) : (
            <button type="button" className="coach-quiet coach-back" onClick={() => setGuide(true)}>
              <T en="Show the guide" zh="显示向导" />
            </button>
          )}

          <div className="lesson-tools">
            <button type="button" className={`ghost ghost-strong${pointsAt({ kind: "add" }) ? " is-spot" : ""}`} onClick={() => add("nand")}>
              <T en="Add NAND" zh="添加 NAND" />
            </button>
            {lesson.stateful ? (
              <button type="button" className={`ghost${pointsAt({ kind: "add-latch" }) ? " is-spot" : ""}`} onClick={() => add("latch")}>
                <T en="Add LATCH" zh="添加 LATCH" />
              </button>
            ) : null}
            {blocks
              ? own.chips
                  .filter((c) => c.place < lesson.place)
                  .map((c) => (
                    <button key={c.id} type="button" className={`ghost ghost-block${pointsAt({ kind: "add-block", chipId: c.id }) ? " is-spot" : ""}`} onClick={() => addBlock(c)} title={`chip ${c.id}`}>
                      <T en={`Add ${c.name}`} zh={`添加${c.name}`} />
                    </button>
                  ))
              : null}
            <button type="button" className="ghost" disabled={selected === null} onClick={() => selected !== null && remove(selected)}>
              <T en="Remove part" zh="删除零件" />
            </button>
            <button
              type="button"
              className={`ghost${pointsAt({ kind: "reset" }) ? " is-spot" : ""}`}
              disabled={same(design, startOf(lesson))}
              onClick={() => {
                change(() => startOf(lesson));
                setArmed(null);
                setSelected(null);
              }}
            >
              <T en="Start over" zh="重新开始" />
            </button>
          </div>

          <div className="lesson-canvas" ref={canvas}>
            <svg
              ref={svg}
              className={`schem ed${armed ? ` is-arming-${armed.end}` : ""}`}
              viewBox={`0 0 ${layout.width} ${layout.height}`}
              style={{ "--w": layout.width } as CSSProperties}
              role="group"
              aria-label="Your chip"
              onPointerMove={follow}
              onPointerLeave={() => setPointer(null)}
              onClick={() => {
                setArmed(null);
                setPointer(null);
              }}
            >
              {layout.wires.map((w) => (
                <g
                  key={w.key}
                  className="ed-wire"
                  role="button"
                  tabIndex={0}
                  aria-label="wire: press to remove"
                  onClick={(e) => {
                    e.stopPropagation();
                    setInput(w.target, null);
                  }}
                  onKeyDown={onKey(() => setInput(w.target, null))}
                >
                  <path className="ed-wire-hit" d={w.d} />
                  <path className={valueOf(w.source) === 1 ? "schem-wire is-high" : "schem-wire"} d={w.d} />
                </g>
              ))}

              {armedAt && pointer ? <line className="ed-band" x1={armedAt.x} y1={armedAt.y} x2={pointer.x} y2={pointer.y} /> : null}

              {layout.nodes.map((n) => {
                const node = design.nodes.find((x) => x.id === n.id)!;
                const lit = valueOf({ from: "node", id: n.id, port: 0 }) === 1;
                const picked = selected === n.id;
                const pick = () => setSelected(picked ? null : n.id);
                const block = node.kind === "ref" ? blockNames(node.chipId) : undefined;
                const called = n.kind === "ref" ? `block ${design.nodes.indexOf(node) + 1}` : `a ${n.kind}`;
                return (
                  <g key={n.id}>
                    <g
                      className={`${n.kind === "nand" ? "schem-gate" : n.kind === "latch" ? "schem-latch" : "schem-block"}${lit ? " is-high" : ""}${picked ? " is-picked" : ""} ed-part`}
                      role="button"
                      tabIndex={0}
                      aria-label={`${n.kind} part${picked ? ", selected" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        pick();
                      }}
                      onKeyDown={onKey(pick)}
                    >
                      {n.kind === "nand" ? (
                        <>
                          <path d={nandPath(n)} />
                          <circle cx={n.x + n.w * 0.45 + n.h / 2 + 4} cy={n.y + n.h / 2} r="4" />
                        </>
                      ) : (
                        <>
                          <rect x={n.x} y={n.y} width={n.w} height={n.h} rx="3" />
                          {n.kind === "latch" ? <rect className="schem-latch-bit" x={n.x + 10} y={n.y + 10} width={n.w - 20} height={n.h - 20} rx="1.5" /> : null}
                        </>
                      )}
                      <text className="ed-number" x={n.kind === "nand" ? n.x + n.w * 0.34 : n.x + n.w / 2} y={n.kind === "nand" ? n.y + n.h / 2 + 4 : n.y - 6} textAnchor="middle">
                        {design.nodes.indexOf(node) + 1}
                        {n.kind === "ref" ? ` ${n.label}` : ""}
                      </text>
                      {block?.ins.map((name, port) => (
                        <text key={`pi${port}`} className="ed-pin" x={n.x + 9} y={n.ins[port]!.y + 3}>
                          {name}
                        </text>
                      ))}
                      {block?.outs.map((name, port) => (
                        <text key={`po${port}`} className="ed-pin" x={n.x + n.w - 9} y={n.outs[port]!.y + 3} textAnchor="end">
                          {name}
                        </text>
                      ))}
                    </g>
                    {n.ins.map((_, port) => {
                      const target = { node: n.id, port };
                      const joined = node.ins[port] !== null;
                      return (
                        <PortDot
                          key={`i${port}`}
                          at={targetPoint(layout, target)!}
                          className={portClass("target", armedTarget(target), !joined)}
                          label={`input ${block?.ins[port] ?? port + 1} of ${called}${joined ? ", joined" : ", open"}`}
                          onPress={() => pressTarget(target, joined)}
                          reach={reachOf(n.ins)}
                        />
                      );
                    })}
                    {n.outs.map((_, port) => {
                      const source: Source = { from: "node", id: n.id, port };
                      return (
                        <PortDot
                          key={`o${port}`}
                          at={sourcePoint(layout, source)!}
                          className={portClass("source", armedSource(source), false)}
                          label={`output ${block?.outs[port] ?? ""} of ${called}`.replace("  ", " ")}
                          onPress={() => pressSource(source)}
                          reach={reachOf(n.outs)}
                        />
                      );
                    })}
                  </g>
                );
              })}

              {layout.inPins.map((p) => {
                const on = inputs[p.index] === 1;
                const source: Source = { from: "input", index: p.index };
                const name = pins.ins[p.index]!;
                const flip = () => {
                  setInputs((v) => v.map((x, i) => (i === p.index ? 1 - x : x)));
                  setTried(true);
                };
                return (
                  <g key={`in${p.index}`}>
                    {pointsAt({ kind: "switch", index: p.index }) ? <circle ref={reveal} className="ed-beacon" cx={p.x} cy={p.y} r="13" /> : null}
                    <g
                      className={`schem-switch${on ? " is-high" : ""}`}
                      role="switch"
                      aria-checked={on}
                      aria-label={`switch ${name}`}
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        flip();
                      }}
                      onKeyDown={onKey(flip)}
                    >
                      <text className="schem-label" x={p.x - 22} y={p.y + 4} textAnchor="end">
                        {name}
                      </text>
                      <circle cx={p.x} cy={p.y} r="13" />
                      <text className="schem-value" x={p.x} y={p.y + 4} textAnchor="middle">
                        {on ? "1" : "0"}
                      </text>
                    </g>
                    <line className={on ? "schem-wire is-high" : "schem-wire"} x1={p.x + 13} y1={p.y} x2={p.port.x + 8} y2={p.y} />
                    <PortDot at={sourcePoint(layout, source)!} className={portClass("source", armedSource(source), false)} label={`port of input ${name}`} onPress={() => pressSource(source)} />
                  </g>
                );
              })}

              {layout.fixed.map((p) => {
                const source: Source = p.value === 0 ? { from: "low" } : { from: "high" };
                return (
                  <g key={`fixed${p.value}`}>
                    <g className={`schem-fixed${p.value === 1 ? " is-high" : ""}`}>
                      <rect x={p.x - 11} y={p.y - 11} width="22" height="22" rx="4" />
                      <text className="schem-value" x={p.x} y={p.y + 4} textAnchor="middle">
                        {p.value}
                      </text>
                      <text className="schem-label" x={p.x - 20} y={p.y + 4} textAnchor="end">
                        fixed
                      </text>
                    </g>
                    <line className={p.value === 1 ? "schem-wire is-high" : "schem-wire"} x1={p.x + 11} y1={p.y} x2={p.port.x + 8} y2={p.y} />
                    <PortDot at={sourcePoint(layout, source)!} className={portClass("source", armedSource(source), false)} label={`port of fixed ${p.value}`} onPress={() => pressSource(source)} />
                  </g>
                );
              })}

              {layout.outPins.map((p) => {
                const on = valueOf(design.outs[p.index] ?? null) === 1;
                const target = { out: p.index };
                const joined = design.outs[p.index] !== null;
                const name = pins.outs[p.index]!;
                return (
                  <g key={`out${p.index}`}>
                    <g className={on ? "schem-lamp is-high" : "schem-lamp"}>
                      <circle cx={p.x} cy={p.y} r="12" />
                      <text className="schem-value" x={p.x} y={p.y + 4} textAnchor="middle">
                        {on ? "1" : "0"}
                      </text>
                      <text className="schem-label" x={p.x + 22} y={p.y + 4}>
                        {name}
                      </text>
                    </g>
                    <line className={on ? "schem-wire is-high" : "schem-wire"} x1={p.port.x - 8} y1={p.y} x2={p.x - 12} y2={p.y} />
                    <PortDot at={targetPoint(layout, target)!} className={portClass("target", armedTarget(target), !joined)} label={`output ${name}${joined ? ", joined" : ", open"}`} onPress={() => pressTarget(target, joined)} />
                  </g>
                );
              })}

              {beacons.map((at, i) => (
                <circle key={i} ref={i === 0 ? reveal : undefined} className="ed-beacon" cx={at.x} cy={at.y} r="6" />
              ))}
            </svg>
          </div>

          <div className="lesson-result">
            <dl className="lesson-facts">
              <div className={overParts ? "is-over" : undefined}>
                <dt>
                  <T en="Parts" zh="零件" />
                </dt>
                <dd>
                  {parts} / {lesson.maxParts}
                </dd>
              </div>
              {blocks ? (
                <div className={overReuse ? "is-over" : undefined}>
                  <dt>
                    <T en="Chips reused" zh="复用的芯片" />
                  </dt>
                  <dd>
                    {weight === null ? "..." : weight.reuses} / {lesson.maxReuses}
                  </dd>
                </div>
              ) : null}
              {blocks ? (
                <div className={overGates ? "is-over" : undefined}>
                  <dt>
                    <T en="Gates inside" zh="内部的门" />
                  </dt>
                  <dd>
                    {weight === null ? "..." : weight.gates} / {lesson.maxGates}
                  </dd>
                </div>
              ) : null}
              <div>
                <dt>
                  <T en="Netlist" zh="网表" />
                </dt>
                <dd>{compiled.ok ? `${compiled.bytes} bytes` : "..."}</dd>
              </div>
              <div>
                <dt>
                  <T en="Price" zh="价格" />
                </dt>
                <dd>{lesson.free ? <T en="free" zh="免费" /> : `${formatEther(lesson.priceWei)} OKB`}</dd>
              </div>
            </dl>
            <TapeOut
              lesson={lesson}
              course={course}
              hrefTo={hrefTo}
              netlist={compiled.ok && allRight && !overParts && !overBytes && !overReuse && !overGates && !overMemory ? compiled.netlist : null}
              blocked={
                allRight && (overReuse || overGates || overMemory)
                  ? {
                      en: overReuse
                        ? `Every row is right, but the chip reuses ${weight?.reuses} chips counting the ones inside them, and this lesson allows ${lesson.maxReuses}.`
                        : overGates
                          ? `Every row is right, but the chip holds ${weight?.gates} gates counting the ones inside its blocks, and this lesson allows ${lesson.maxGates}.`
                          : `Every row is right, but the chip holds ${weight?.stateBits} bits of memory and this lesson allows ${lesson.maxStateBits}.`,
                      zh: overReuse
                        ? `每一行都答对了，但把方块内部的也算上，芯片复用了 ${weight?.reuses} 颗芯片，而这节课只允许 ${lesson.maxReuses} 颗。`
                        : overGates
                          ? `每一行都答对了，但把方块内部的也算上，芯片里有 ${weight?.gates} 个门，而这节课只允许 ${lesson.maxGates} 个。`
                          : `每一行都答对了，但芯片里有 ${weight?.stateBits} 位记忆，而这节课只允许 ${lesson.maxStateBits} 位。`,
                    }
                  : allRight && overBytes
                  ? { en: `Every row is right, but the netlist is ${compiled.ok ? compiled.bytes : 0} bytes and this lesson takes at most ${lesson.maxNetlistBytes}.`, zh: `每一行都答对了，但网表有 ${compiled.ok ? compiled.bytes : 0} 字节，而这节课最多接受 ${lesson.maxNetlistBytes} 字节。` }
                  : allRight
                    ? { en: "Every row is right, but the chip uses more parts than this lesson allows.", zh: "每一行都答对了，但芯片用的零件比这节课允许的多。" }
                    : { en: "When your chip passes every test here, you can tape it out and the chain checks it again.", zh: "当你的芯片在这里通过全部测试后，就可以流片上链，由链再检查一次。" }
              }
            />
            {compiled.ok && compiled.added > 0 ? (
              <T
                as="p"
                className="lesson-note"
                en={`${compiled.added} of the parts were added for you: a chip's outputs must be its last signals, and two gates in a row carry a signal there.`}
                zh={`其中 ${compiled.added} 个零件是替你加上的：芯片的输出必须是它最后的几个信号，所以用两个连续的门把信号带到那里。`}
              />
            ) : null}
          </div>
        </section>
      </div>
    </main>
  );
}
