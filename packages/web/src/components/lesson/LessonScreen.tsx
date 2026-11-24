"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { formatEther, hexToBytes } from "viem";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { T } from "@/components/T";
import { FrameSteps, Intro } from "@/components/lesson/Intro";
import { TapeOut } from "@/components/lesson/TapeOut";
import data from "@/data/chips.json";
import { canWalk, nextStep, type Armed, type Spot, type Step } from "@/lib/coach.ts";
import { loadCourse, loadRows, SILLU_CIRCUITS, type CourseLesson } from "@/lib/course.ts";
import { compile, fromNetlist, type Design, type Source } from "@/lib/design.ts";
import { layoutDesign, type EditorLayout, type LaidNode, type Port, type Target } from "@/lib/editor-layout.ts";
import { framesFor } from "@/lib/lesson-frames.ts";
import { LESSON_TEXT, pinNames } from "@/lib/lesson-text.ts";
import { Simulator } from "@/lib/sim.ts";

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
  return undefined;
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
function runTests(lesson: CourseLesson, rows: Uint8Array, netlist: string | null): TestRow[] {
  const inBytes = (lesson.nIn + 7) >> 3;
  const rowBytes = inBytes + ((lesson.nOut + 7) >> 3);
  const sim = netlist === null ? null : new Simulator([{ id: DRAFT, nIn: lesson.nIn, nOut: lesson.nOut, netlist }]);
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

export function LessonScreen() {
  const [course, setCourse] = useState<CourseLesson[] | "failed" | null>(null);
  const [place, setPlace] = useState(1);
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
  const [pointer, setPointer] = useState<Port | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const revealed = useRef("");

  useEffect(() => {
    const asked = Number(new URLSearchParams(window.location.search).get("n") ?? "1");
    if (Number.isInteger(asked) && asked >= 1) setPlace(asked);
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

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setArmed(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const compiled = useMemo(() => (design === null ? null : compile(design, SILLU_CIRCUITS)), [design]);
  const layout = useMemo(() => (design === null ? null : layoutDesign(design, (id) => `chip ${id}`)), [design]);
  const live = useMemo(() => {
    if (compiled === null || !compiled.ok || lesson === undefined) return null;
    const sim = new Simulator([{ id: DRAFT, nIn: lesson.nIn, nOut: lesson.nOut, netlist: compiled.netlist }]);
    return sim.step(DRAFT, sim.cleared(DRAFT), inputs);
  }, [compiled, inputs, lesson]);
  const tests = useMemo(
    () => (lesson === undefined || rows === null ? null : runTests(lesson, rows, compiled?.ok ? compiled.netlist : null)),
    [lesson, rows, compiled],
  );
  // A design known to pass this lesson, for a learner who asks to be shown the steps: the reference
  // chip, when it is built only from parts the editor can place.
  const referenceChip = useMemo(() => {
    const chip = lesson === undefined ? undefined : data.chips.find((c) => c.lesson === lesson.place && c.nIn === lesson.nIn && c.nOut === lesson.nOut);
    return chip === undefined ? null : fromNetlist(chip.netlist, chip.nIn, chip.nOut);
  }, [lesson]);
  const reference = referenceChip !== null && canWalk(referenceChip) ? referenceChip : null;
  // A lesson whose chip is made of the learner's earlier chips needs those as blocks on the board.
  const wantsBlocks = referenceChip !== null && referenceChip.nodes.some((n) => n.kind === "ref");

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
  const step: Step = opening !== undefined ? { say: opening.say, why: opening.why, spots: [{ kind: "add" }] } : nextStep({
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
    walk: walking ? { target: reference, ins: pins.ins, outs: pins.outs } : undefined,
  });
  const spots = guide ? step.spots : [];
  const pointsAt = (spot: Spot) => spots.some((s) => same(s, spot));

  const beacons: Port[] = [];
  for (const s of spots) {
    const at = s.kind === "source" ? sourcePoint(layout, s.source) : s.kind === "target" ? targetPoint(layout, s.target) : undefined;
    if (at !== undefined) beacons.push(at);
  }
  const armedAt = armed === null ? undefined : armed.end === "source" ? sourcePoint(layout, armed.source) : targetPoint(layout, armed.target);

  // On a narrow screen the board scrolls sideways, so the spot to press can be out of sight. Each
  // new spot is brought into view once; after that the learner's own scrolling is left alone.
  const reveal = (el: SVGCircleElement | null) => {
    const box = canvas.current;
    if (el === null || box === null) return;
    const key = `${lesson.place}:${el.getAttribute("cx")},${el.getAttribute("cy")}`;
    if (revealed.current === key) return;
    revealed.current = key;
    if (box.scrollWidth <= box.clientWidth) return;
    const spot = el.getBoundingClientRect();
    const frame = box.getBoundingClientRect();
    const middle = spot.left + spot.width / 2;
    if (middle > frame.left + 32 && middle < frame.right - 32) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.scrollTo({ left: box.scrollLeft + middle - frame.left - frame.width / 2, behavior: calm ? "auto" : "smooth" });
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
          {previous ? (
            <a className="navlink" href={`?n=${previous.place}`}>
              <T en={`Back: ${previous.name}`} zh={`上一课：${previous.name}`} />
            </a>
          ) : null}
          {following ? (
            <a className="navlink" href={`?n=${following.place}`}>
              <T en={`Next: ${following.name}`} zh={`下一课：${following.name}`} />
            </a>
          ) : null}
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
          {wantsBlocks ? (
            <T
              as="p"
              className="lesson-note frame-pending"
              en="This chip is made from chips of earlier lessons. Placing your own chips on the board as blocks is being built now. Until it is there, this lesson can be read and played with, but not finished on this board."
              zh="这颗芯片要用前面几课的芯片来搭。把你自己的芯片作为方块放到板上的功能正在开发中。在它完成之前，这节课可以阅读和试玩，但还不能在这块板上完成。"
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
            <div className={`coach${step.done ? " is-done" : ""}`} aria-live="polite">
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
                      </text>
                    </g>
                    {n.ins.map((_, port) => {
                      const target = { node: n.id, port };
                      const joined = node.ins[port] !== null;
                      return (
                        <PortDot
                          key={`i${port}`}
                          at={targetPoint(layout, target)!}
                          className={portClass("target", armedTarget(target), !joined)}
                          label={`input ${port + 1} of a ${n.kind}${joined ? ", joined" : ", open"}`}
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
                          label={`output of a ${n.kind}`}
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
              netlist={compiled.ok && allRight && !overParts && !overBytes ? compiled.netlist : null}
              blocked={
                allRight && overBytes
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
