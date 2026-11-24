"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { T } from "@/components/T";
import { Schematic } from "@/components/story/Schematic";
import { resolveFigure, type Beat } from "@/lib/figure.ts";
import type { Frame } from "@/lib/lesson-frames.ts";

type Played = Exclude<Frame, { kind: "build" }>;

const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
// A figure wider than this, a row of blocks, gets the full width of the page instead of half of it.
const WIDE = 620;

/** The dashes that say where in the lesson the learner is. */
export function FrameSteps({ at, count }: { at: number; count: number }) {
  return (
    <p className="frame-steps label" aria-label={`step ${at + 1} of ${count}`}>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className={i < at ? "is-done" : i === at ? "is-now" : undefined} />
      ))}
      <T en={`${at + 1} of ${count}`} zh={`${at + 1} / ${count}`} />
    </p>
  );
}

/**
 * One frame before the board: a live figure to press, and either a thing to find or a question to
 * answer about it. The learner goes on only after finding or answering, and is told at once why an
 * answer was right or wrong. The figure runs in the same simulator as a lesson's tests. A figure
 * with memory answers beat by beat: its lamps show what it answered on the last beat.
 */
export function Intro({ frame, place, lessonName, at, count, onNext, onBack, onSkip }: { frame: Played; place: number; lessonName: string; at: number; count: number; onNext: () => void; onBack: (() => void) | null; onSkip: () => void }) {
  const figure = useMemo(() => resolveFigure(frame.figure, place), [frame, place]);
  const [inputs, setInputs] = useState(figure.start);
  const [presses, setPresses] = useState(0);
  const [found, setFound] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [memory, setMemory] = useState(() => figure.cleared());
  const [last, setLast] = useState<Beat | null>(null);
  const [beats, setBeats] = useState(0);

  const live = figure.stateful ? null : figure.run(inputs);
  const signals = live !== null ? live.signals : figure.between(inputs, last);
  const outputs = live !== null ? live.outputs : last?.outputs;
  const choice = frame.kind === "ask" && picked !== null ? frame.choices[picked] : undefined;
  const solved = frame.kind === "ask" ? choice?.right === true : found;
  // A prediction is made before looking: the figure wakes up once an answer is in.
  const locked = frame.kind === "ask" && frame.predict === true && picked === null;
  const goal = frame.kind === "toy" ? frame.goal : null;

  const toggle = (index: number) => {
    const next = inputs.map((v, i) => (i === index ? 1 - v : v));
    setInputs(next);
    setPresses(presses + 1);
    if (goal === null) return;
    if (goal.kind === "presses" && presses + 1 >= goal.count) setFound(true);
    if (goal.kind === "inputs" && same(next, goal.inputs)) setFound(true);
    if (goal.kind === "outs" && !figure.stateful && same(figure.run(next).outputs, goal.outs)) setFound(true);
  };

  const beat = () => {
    const answered = figure.step(memory, inputs);
    setMemory(answered.state);
    setLast(answered);
    setBeats(beats + 1);
    if (goal?.kind === "outs" && same(answered.outputs, goal.outs)) setFound(true);
  };

  const clear = () => {
    setMemory(figure.cleared());
    setLast(null);
    setBeats(0);
  };

  const lamp = figure.nOut === 1 && outputs !== undefined ? outputs[0] === 1 : null;

  return (
    <div className={`lesson-grid frame${figure.layout.width > WIDE ? " is-wide" : ""}`}>
      <section className="lesson-brief">
        <p className="label frame-lesson">{lessonName}</p>
        <FrameSteps at={at} count={count} />
        <h1 className="frame-title">
          <T en={frame.title.en} zh={frame.title.zh} />
        </h1>
        <T as="p" className="lesson-text" en={frame.say.en} zh={frame.say.zh} />

        {frame.kind === "toy" ? (
          <T as="p" className="frame-task" en={frame.task.en} zh={frame.task.zh} />
        ) : (
          <>
            <T as="p" className="frame-task" en={frame.question.en} zh={frame.question.zh} />
            <div className="frame-choices" role="group" aria-label="answers">
              {frame.choices.map((c, i) => (
                <button
                  key={i}
                  type="button"
                  className={`frame-choice${picked === i ? (c.right ? " is-right" : " is-wrong") : ""}`}
                  aria-pressed={picked === i}
                  disabled={solved && picked !== i}
                  onClick={() => setPicked(i)}
                >
                  <T en={c.label.en} zh={c.label.zh} />
                </button>
              ))}
            </div>
            {choice !== undefined ? (
              <div className={choice.right ? "frame-reply is-right" : "frame-reply"} aria-live="polite">
                <T as="p" en={choice.reply.en} zh={choice.reply.zh} />
              </div>
            ) : null}
          </>
        )}

        {solved ? (
          <div className="frame-found" aria-live="polite">
            <T as="p" en={frame.found.en} zh={frame.found.zh} />
          </div>
        ) : null}

        <div className="frame-nav">
          <button type="button" className="button button-large" disabled={!solved} onClick={onNext}>
            <T en="Continue" zh="继续" />
          </button>
          {onBack ? (
            <button type="button" className="coach-quiet" onClick={onBack}>
              <T en="Back" zh="上一步" />
            </button>
          ) : null}
          <button type="button" className="coach-quiet" onClick={onSkip}>
            <T en="Skip to the board" zh="直接去搭建" />
          </button>
        </div>
      </section>

      <section className="lesson-work">
        <div className={`frame-stage${solved ? " is-solved" : ""}${locked ? " is-locked" : ""}`}>
          <div className="frame-drawing" style={{ "--w": figure.layout.width } as CSSProperties}>
            <Schematic layout={figure.layout} signals={signals} inputLabels={figure.ins} outputLabels={figure.outs} onToggle={locked ? undefined : toggle} label={frame.title.en} />
          </div>
          {figure.stateful ? (
            <div className="frame-clock">
              <button type="button" className="ghost ghost-strong" disabled={locked} onClick={beat}>
                <T en="Beat" zh="下一拍" />
              </button>
              <span className="label frame-beats" aria-live="polite">
                <T en={beats === 0 ? "no beat yet" : `${beats} ${beats === 1 ? "beat" : "beats"} run`} zh={beats === 0 ? "还没有运行" : `已运行 ${beats} 拍`} />
              </span>
              <button type="button" className="coach-quiet" disabled={beats === 0} onClick={clear}>
                <T en="Clear its memory" zh="清空记忆" />
              </button>
            </div>
          ) : null}
          <p className="frame-readout label" aria-live="polite">
            {locked ? (
              <T en="Answer first, then try it" zh="先回答，再动手试" />
            ) : figure.stateful && beats === 0 ? (
              <T en="Set the switches, then press Beat" zh="先设好开关，再点“下一拍”" />
            ) : lamp === null ? (
              figure.stateful ? (
                <T en="The lamps show what it answered on the last beat" zh="灯显示的是它在上一拍给出的答案" />
              ) : (
                <T en="Press a switch on the left" zh="点左边的开关" />
              )
            ) : lamp ? (
              <T en="The lamp is on" zh="灯是亮的" />
            ) : (
              <T en="The lamp is off" zh="灯是灭的" />
            )}
          </p>
        </div>
      </section>
    </div>
  );
}
