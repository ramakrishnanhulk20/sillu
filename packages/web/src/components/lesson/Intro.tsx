"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { T } from "@/components/T";
import { Schematic } from "@/components/story/Schematic";
import { resolveFigure } from "@/lib/figure.ts";
import type { Frame } from "@/lib/lesson-frames.ts";

type Played = Exclude<Frame, { kind: "build" }>;

const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** The dots that say where in the lesson the learner is. */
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
 * answer was right or wrong. The figure runs in the same simulator as a lesson's tests.
 */
export function Intro({ frame, place, lessonName, at, count, onNext, onBack, onSkip }: { frame: Played; place: number; lessonName: string; at: number; count: number; onNext: () => void; onBack: (() => void) | null; onSkip: () => void }) {
  const figure = useMemo(() => resolveFigure(frame.figure, place), [frame, place]);
  const [inputs, setInputs] = useState(figure.start);
  const [presses, setPresses] = useState(0);
  const [found, setFound] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);

  const run = figure.run(inputs);
  const choice = frame.kind === "ask" && picked !== null ? frame.choices[picked] : undefined;
  const solved = frame.kind === "ask" ? choice?.right === true : found;
  // A prediction is made before looking: the switches wake up once an answer is in.
  const locked = frame.kind === "ask" && frame.predict === true && picked === null;

  const toggle = (index: number) => {
    const next = inputs.map((v, i) => (i === index ? 1 - v : v));
    setInputs(next);
    setPresses(presses + 1);
    if (frame.kind !== "toy") return;
    const reached = frame.goal.kind === "outs" ? same(figure.run(next).outputs, frame.goal.outs) : presses + 1 >= frame.goal.count;
    if (reached) setFound(true);
  };

  const lamp = figure.nOut === 1 ? run.outputs[0] === 1 : null;

  return (
    <div className="lesson-grid frame">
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
            <Schematic
              layout={figure.layout}
              signals={run.signals}
              inputLabels={figure.ins}
              outputLabels={figure.outs}
              onToggle={locked ? undefined : toggle}
              label={frame.title.en}
            />
          </div>
          <p className="frame-readout label" aria-live="polite">
            {locked ? (
              <T en="Answer first, then try it" zh="先回答，再动手试" />
            ) : lamp === null ? (
              <T en="Press a switch on the left" zh="点左边的开关" />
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
