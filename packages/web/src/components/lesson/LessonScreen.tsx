"use client";

import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { formatEther, hexToBytes } from "viem";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { T } from "@/components/T";
import { loadCourse, loadRows, SILLU_CIRCUITS, type CourseLesson } from "@/lib/course.ts";
import { compile, type Design, type Problem, type Source } from "@/lib/design.ts";
import { layoutDesign, type LaidNode, type Target } from "@/lib/editor-layout.ts";
import { Simulator } from "@/lib/sim.ts";

const DRAFT = 0;
const LETTERS = "ABCDEFGHIJKLMNOP";
const ROWS_SHOWN = 16;

type Armed = { end: "source"; source: Source } | { end: "target"; target: Target } | null;

interface TestRow {
  inputs: number[];
  expected: number[];
  got: number[] | null;
  right: boolean;
}

const bit = (bytes: Uint8Array, i: number) => ((bytes[i >> 3] ?? 0) >> (i & 7)) & 1;
const sameSource = (a: Source | null, b: Source) => a !== null && JSON.stringify(a) === JSON.stringify(b);
const sameTarget = (a: Target, b: Target) => JSON.stringify(a) === JSON.stringify(b);
const empty = (lesson: CourseLesson): Design => ({ nIn: lesson.nIn, nOut: lesson.nOut, nodes: [], outs: Array.from({ length: lesson.nOut }, () => null) });

function nandPath(n: LaidNode): string {
  const flat = n.w * 0.45;
  const r = n.h / 2;
  return `M${n.x} ${n.y}H${n.x + flat}A${r} ${r} 0 0 1 ${n.x + flat} ${n.y + n.h}H${n.x}Z`;
}

function problemText(p: Problem): { en: string; zh: string } {
  if (p.kind === "open-input") return { en: "A part has an input with nothing joined to it.", zh: "有一个零件的输入还没有接线。" };
  if (p.kind === "open-output") return { en: "An output has nothing joined to it.", zh: "有一个输出还没有接线。" };
  if (p.kind === "loop") return { en: "Some gates feed each other in a circle. A loop needs a LATCH in it.", zh: "有几个门互相连成了一个圈。回路里必须有一个 LATCH。" };
  return { en: "A wire comes from a part that is no longer there.", zh: "有一根线来自已经删除的零件。" };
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

export function LessonScreen() {
  const [course, setCourse] = useState<CourseLesson[] | "failed" | null>(null);
  const [place, setPlace] = useState(1);
  const [rows, setRows] = useState<Uint8Array | null>(null);
  const [design, setDesign] = useState<Design | null>(null);
  const [inputs, setInputs] = useState<number[]>([]);
  const [armed, setArmed] = useState<Armed>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [made, setMade] = useState(0);

  useEffect(() => {
    const asked = Number(new URLSearchParams(window.location.search).get("n") ?? "1");
    if (Number.isInteger(asked) && asked >= 1) setPlace(asked);
    loadCourse().then(setCourse, () => setCourse("failed"));
  }, []);

  const lesson = Array.isArray(course) ? (course.find((l) => l.place === place) ?? course[0]) : undefined;

  useEffect(() => {
    if (lesson === undefined) return;
    setDesign(empty(lesson));
    setInputs(Array.from({ length: lesson.nIn }, () => 0));
    setArmed(null);
    setSelected(null);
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

  const valueOf = (s: Source | null): number => {
    if (s === null || s.from === "low") return 0;
    if (s.from === "high") return 1;
    if (s.from === "input") return inputs[s.index] ?? 0;
    if (!compiled.ok || live === null) return 0;
    const signal = compiled.signals.get(s.id)?.[s.port];
    return signal === undefined ? 0 : (live.trace.signals[signal] ?? 0);
  };

  const join = (source: Source, target: Target) => {
    setDesign((d) => {
      if (d === null) return d;
      if ("out" in target) return { ...d, outs: d.outs.map((s, i) => (i === target.out ? source : s)) };
      return { ...d, nodes: d.nodes.map((n) => (n.id === target.node ? ({ ...n, ins: n.ins.map((s, i) => (i === target.port ? source : s)) } as typeof n) : n)) };
    });
    setArmed(null);
  };
  const unjoin = (target: Target) => {
    setDesign((d) => {
      if (d === null) return d;
      if ("out" in target) return { ...d, outs: d.outs.map((s, i) => (i === target.out ? null : s)) };
      return { ...d, nodes: d.nodes.map((n) => (n.id === target.node ? ({ ...n, ins: n.ins.map((s, i) => (i === target.port ? null : s)) } as typeof n) : n)) };
    });
  };
  const pressSource = (source: Source) => {
    if (armed?.end === "target") join(source, armed.target);
    else setArmed(armed?.end === "source" && sameSource(armed.source, source) ? null : { end: "source", source });
  };
  const pressTarget = (target: Target, joined: boolean) => {
    if (armed?.end === "source") return join(armed.source, target);
    if (joined) unjoin(target);
    setArmed(armed?.end === "target" && sameTarget(armed.target, target) ? null : { end: "target", target });
  };
  const add = (kind: "nand" | "latch") => {
    const id = `p${made + 1}`;
    setMade(made + 1);
    setDesign((d) => (d === null ? d : { ...d, nodes: [...d.nodes, kind === "nand" ? { id, kind, ins: [null, null] } : { id, kind, ins: [null] }] }));
  };
  const remove = (id: string) => {
    const gone = (s: Source | null) => (s !== null && s.from === "node" && s.id === id ? null : s);
    setDesign((d) =>
      d === null ? d : { ...d, nodes: d.nodes.filter((n) => n.id !== id).map((n) => ({ ...n, ins: n.ins.map(gone) }) as typeof n), outs: d.outs.map(gone) },
    );
    setSelected(null);
    setArmed(null);
  };
  const onKey = (act: () => void) => (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      act();
    }
  };

  const parts = compiled.ok ? compiled.nands + compiled.latches : design.nodes.filter((n) => n.kind !== "ref").length;
  const passed = tests?.filter((t) => t.right).length ?? 0;
  const total = tests?.length ?? 0;
  const allRight = compiled.ok && total > 0 && passed === total;
  const overParts = parts > lesson.maxParts;
  const shown = tests === null ? [] : total <= ROWS_SHOWN ? tests : tests.filter((t) => !t.right).slice(0, 8);
  const hint: { en: string; zh: string } =
    armed === null
      ? design.nodes.length === 0
        ? { en: "Start by adding a NAND gate.", zh: "先添加一个 NAND 门。" }
        : { en: "Press a small round port, then the port to join it to. Press a switch to try your chip.", zh: "先点一个小圆端口，再点要连接的端口。点左边的开关可以试试你的芯片。" }
      : armed.end === "source"
        ? { en: "Now press the input it should feed.", zh: "现在点它要连到的输入端口。" }
        : { en: "Now press where the signal comes from.", zh: "现在点信号的来源端口。" };

  const portClass = (isArmed: boolean, open: boolean) => `ed-port${isArmed ? " is-armed" : ""}${open ? " is-open" : ""}`;
  const armedSource = (s: Source) => armed?.end === "source" && sameSource(armed.source, s);
  const armedTarget = (t: Target) => armed?.end === "target" && sameTarget(armed.target, t);

  return (
    <main className="lesson">
      <header className="lesson-bar">
        <a href="/" className="brand">
          Sillu
        </a>
        <p className="label lesson-place">
          <T en={`Lesson ${lesson.place} of ${course.length}`} zh={`第 ${lesson.place} 课，共 ${course.length} 课`} />
        </p>
        <div className="lesson-bar-end">
          <LanguageSwitch />
        </div>
      </header>

      <div className="lesson-grid">
        <section className="lesson-brief">
          <h1 className="lesson-title">{lesson.name}</h1>
          <T
            as="p"
            className="lesson-text"
            en={`Build a chip with ${lesson.nIn} ${lesson.nIn === 1 ? "input" : "inputs"} and ${lesson.nOut} ${lesson.nOut === 1 ? "output" : "outputs"} that gives the answers below. The answers are the ones stored on X Layer for this lesson.`}
            zh={`做一颗有 ${lesson.nIn} 个输入、${lesson.nOut} 个输出的芯片，让它给出下面的答案。这些答案就是 X Layer 上为这节课保存的答案。`}
          />

          <h2 className="label lesson-heading">
            <T en="Tests" zh="测试" />
          </h2>
          {tests === null ? (
            <T as="p" className="lesson-note" en="Reading the tests." zh="正在读取测试。" />
          ) : (
            <>
              <p className={`lesson-score${allRight ? " is-right" : ""}`} aria-live="polite">
                <span className="figure-number">
                  {compiled.ok ? passed : 0} / {total}
                </span>
                <T en={lesson.stateful ? "beats right" : "rows right"} zh={lesson.stateful ? "拍正确" : "行正确"} />
              </p>
              {shown.length > 0 ? (
                <table className="tests">
                  <thead>
                    <tr>
                      {Array.from({ length: lesson.nIn }, (_, i) => (
                        <th key={`i${i}`}>{LETTERS[i]}</th>
                      ))}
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
                        className={t.got === null ? undefined : t.right ? "is-right" : "is-wrong"}
                        {...(lesson.stateful ? {} : { tabIndex: 0, role: "button", onClick: () => setInputs(t.inputs), onKeyDown: onKey(() => setInputs(t.inputs)) })}
                      >
                        {t.inputs.map((v, k) => (
                          <td key={k}>{v}</td>
                        ))}
                        <td className="tests-gap">{t.expected.join("")}</td>
                        <td>{t.got === null ? "?" : t.got.join("")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
              {total > ROWS_SHOWN && compiled.ok && passed < total ? (
                <T as="p" className="lesson-note" en="The first rows your chip gets wrong are shown." zh="这里显示的是你的芯片最先答错的几行。" />
              ) : null}
            </>
          )}
        </section>

        <section className="lesson-work">
          <div className="lesson-tools">
            <button type="button" className="ghost ghost-strong" onClick={() => add("nand")}>
              <T en="Add NAND" zh="添加 NAND" />
            </button>
            {lesson.stateful ? (
              <button type="button" className="ghost" onClick={() => add("latch")}>
                <T en="Add LATCH" zh="添加 LATCH" />
              </button>
            ) : null}
            <button type="button" className="ghost" disabled={selected === null} onClick={() => selected !== null && remove(selected)}>
              <T en="Remove part" zh="删除零件" />
            </button>
            <button
              type="button"
              className="ghost"
              disabled={design.nodes.length === 0}
              onClick={() => {
                setDesign(empty(lesson));
                setArmed(null);
                setSelected(null);
              }}
            >
              <T en="Start over" zh="重新开始" />
            </button>
          </div>

          <div className="lesson-canvas">
            <svg className="schem ed" viewBox={`0 0 ${layout.width} ${layout.height}`} style={{ minWidth: Math.round(layout.width * 0.9), maxWidth: Math.round(layout.width * 1.6) }} role="group" aria-label="Your chip">
              {layout.wires.map((w) => (
                <path key={w.key} className={valueOf(w.source) === 1 ? "schem-wire is-high" : "schem-wire"} d={w.d} />
              ))}

              {layout.nodes.map((n) => {
                const node = design.nodes.find((x) => x.id === n.id)!;
                const lit = valueOf({ from: "node", id: n.id, port: 0 }) === 1;
                const picked = selected === n.id;
                return (
                  <g key={n.id}>
                    <g
                      className={`${n.kind === "nand" ? "schem-gate" : n.kind === "latch" ? "schem-latch" : "schem-block"}${lit ? " is-high" : ""}${picked ? " is-picked" : ""} ed-part`}
                      role="button"
                      tabIndex={0}
                      aria-label={`${n.kind} part${picked ? ", selected" : ""}`}
                      onClick={() => setSelected(picked ? null : n.id)}
                      onKeyDown={onKey(() => setSelected(picked ? null : n.id))}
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
                    </g>
                    {n.ins.map((p, port) => {
                      const target = { node: n.id, port };
                      const joined = node.ins[port] !== null;
                      return (
                        <circle
                          key={`i${port}`}
                          className={portClass(armedTarget(target), !joined)}
                          cx={p.x - 2}
                          cy={p.y}
                          r="5.5"
                          role="button"
                          tabIndex={0}
                          aria-label={`input ${port + 1} of a ${n.kind}${joined ? ", joined" : ", open"}`}
                          onClick={() => pressTarget(target, joined)}
                          onKeyDown={onKey(() => pressTarget(target, joined))}
                        />
                      );
                    })}
                    {n.outs.map((p, port) => {
                      const source: Source = { from: "node", id: n.id, port };
                      return (
                        <circle
                          key={`o${port}`}
                          className={portClass(armedSource(source), false)}
                          cx={p.x + 4}
                          cy={p.y}
                          r="5.5"
                          role="button"
                          tabIndex={0}
                          aria-label={`output of a ${n.kind}`}
                          onClick={() => pressSource(source)}
                          onKeyDown={onKey(() => pressSource(source))}
                        />
                      );
                    })}
                  </g>
                );
              })}

              {layout.inPins.map((p) => {
                const on = inputs[p.index] === 1;
                const source: Source = { from: "input", index: p.index };
                const flip = () => setInputs((v) => v.map((x, i) => (i === p.index ? 1 - x : x)));
                return (
                  <g key={`in${p.index}`}>
                    <g className={`schem-switch${on ? " is-high" : ""}`} role="switch" aria-checked={on} aria-label={`input ${LETTERS[p.index]}`} tabIndex={0} onClick={flip} onKeyDown={onKey(flip)}>
                      <text className="schem-label" x={p.x - 22} y={p.y + 4} textAnchor="end">
                        {LETTERS[p.index]}
                      </text>
                      <circle cx={p.x} cy={p.y} r="13" />
                      <text className="schem-value" x={p.x} y={p.y + 4} textAnchor="middle">
                        {on ? "1" : "0"}
                      </text>
                    </g>
                    <circle
                      className={portClass(armedSource(source), false)}
                      cx={p.port.x + 8}
                      cy={p.port.y}
                      r="6"
                      role="button"
                      tabIndex={0}
                      aria-label={`port of input ${LETTERS[p.index]}`}
                      onClick={() => pressSource(source)}
                      onKeyDown={onKey(() => pressSource(source))}
                    />
                  </g>
                );
              })}

              {layout.outPins.map((p) => {
                const on = valueOf(design.outs[p.index] ?? null) === 1;
                const target = { out: p.index };
                const joined = design.outs[p.index] !== null;
                return (
                  <g key={`out${p.index}`}>
                    <g className={on ? "schem-lamp is-high" : "schem-lamp"}>
                      <circle cx={p.x} cy={p.y} r="12" />
                      <text className="schem-value" x={p.x} y={p.y + 4} textAnchor="middle">
                        {on ? "1" : "0"}
                      </text>
                      <text className="schem-label" x={p.x + 22} y={p.y + 4}>
                        {lesson.nOut === 1 ? "out" : `out ${p.index + 1}`}
                      </text>
                    </g>
                    <circle
                      className={portClass(armedTarget(target), !joined)}
                      cx={p.port.x - 8}
                      cy={p.port.y}
                      r="6"
                      role="button"
                      tabIndex={0}
                      aria-label={`output ${p.index + 1}${joined ? ", joined" : ", open"}`}
                      onClick={() => pressTarget(target, joined)}
                      onKeyDown={onKey(() => pressTarget(target, joined))}
                    />
                  </g>
                );
              })}
            </svg>
          </div>

          <p className="lesson-hint" aria-live="polite">
            <T en={hint.en} zh={hint.zh} />
          </p>
          {!compiled.ok && design.nodes.length > 0 ? (
            <ul className="lesson-problems">
              {[...new Map(compiled.problems.map((p) => [p.kind, p])).values()].map((p) => (
                <li key={p.kind}>
                  <T en={problemText(p).en} zh={problemText(p).zh} />
                </li>
              ))}
            </ul>
          ) : null}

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
            <div className="lesson-send">
              <button type="button" className="button button-large" disabled>
                <T en="Tape it out" zh="流片上链" />
              </button>
              <T
                as="p"
                className="lesson-note"
                en={
                  allRight && !overParts
                    ? "Your chip passes every test here. Taping out from this page comes next."
                    : "When your chip passes every test here, you can tape it out and the chain checks it again."
                }
                zh={allRight && !overParts ? "你的芯片在这里通过了全部测试。下一步是从这个页面流片上链。" : "当你的芯片在这里通过全部测试后，就可以流片上链，由链再检查一次。"}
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
          </div>
        </section>
      </div>
    </main>
  );
}
