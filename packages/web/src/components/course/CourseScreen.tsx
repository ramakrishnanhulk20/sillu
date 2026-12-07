"use client";

import { useEffect, useMemo, useState } from "react";
import { formatEther } from "viem";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { T } from "@/components/T";
import { useLearner } from "@/components/learner/learner";
import data from "@/data/chips.json";
import { chainClient, loadCourse, type CourseLesson } from "@/lib/course.ts";
import type { DieModel } from "@/lib/die.ts";
import { LESSON_TEXT, type Words } from "@/lib/lesson-text.ts";
import { loadOwnChips, NO_CHIPS, type OwnChips } from "@/lib/own-chips.ts";
import { FORK_WALLET, VERIFY_PATH, addressUrl, lessonPath, verifyPath } from "@/lib/site.ts";
import { GATE_CAP, MiniDie, referenceDie } from "./MiniDie";
import { layOutChips } from "./dies.ts";

interface Stage {
  title: Words;
  say: Words;
  from: number;
  to: number;
}

// How the course climbs. The lessons and their order are the chain's; the four stage names are ours.
const STAGES: Stage[] = [
  { from: 1, to: 5, title: { en: "Gates", zh: "逻辑门" }, say: { en: "Five kinds of gate, all made from the one part you are given.", zh: "五种逻辑门，全部用你拿到的那一种零件做成。" } },
  { from: 6, to: 10, title: { en: "Numbers", zh: "数字" }, say: { en: "Chips that add, add one, and spot a zero.", zh: "会相加、会加一、会认出零的芯片。" } },
  { from: 11, to: 14, title: { en: "Orders and memory", zh: "命令与记忆" }, say: { en: "A chip that reads orders, and chips that remember.", zh: "一颗读得懂命令的芯片，和几颗会记忆的芯片。" } },
  { from: 15, to: 16, title: { en: "The computer", zh: "计算机" }, say: { en: "Everything you made, inside one chip that runs a program.", zh: "把你做过的一切，装进一颗能运行程序的芯片。" } },
];

const lessons = [...data.chips].sort((a, b) => a.lesson - b.lesson);
const short = (address: string) => `${address.slice(0, 6)}...${address.slice(-4)}`;
const two = (n: number) => String(n).padStart(2, "0");

/**
 * The course on one page: sixteen lessons in the order they are taken, each beside the chip it ends
 * in. The list is in the page as built, from the reference chips. Prices and which lessons are free
 * are read from X Layer when the page opens, and a signed-in learner sees which chips are theirs.
 */
export function CourseScreen() {
  const { ready, signedIn, learner, signIn, signOut } = useLearner();
  const [course, setCourse] = useState<CourseLesson[] | null>(null);
  const [own, setOwn] = useState<OwnChips | null>(null);
  const [carry, setCarry] = useState("");

  useEffect(() => {
    const wallet = FORK_WALLET === null ? null : new URLSearchParams(window.location.search).get("wallet");
    if (wallet !== null && /^[0-9]+$/.test(wallet)) setCarry(`?wallet=${wallet}`);
    loadCourse().then(setCourse, () => setCourse(null));
  }, []);

  const wallet = learner?.address;
  useEffect(() => {
    setOwn(null);
    if (wallet === undefined || course === null) return;
    let current = true;
    loadOwnChips(chainClient(), wallet, course).then(
      (chips) => current && setOwn(chips),
      () => current && setOwn(NO_CHIPS),
    );
    return () => {
      current = false;
    };
  }, [wallet, course]);

  // A passed lesson shows the chip its learner made, which need not be built like the reference.
  const ownDies = useMemo(() => {
    if (own === null) return new Map<number, DieModel>();
    const nameOf = (id: number) => own.chips.find((c) => c.id === id)?.name ?? `chip ${id}`;
    const byId = layOutChips(own.sources, own.chips.map((c) => c.id), nameOf, GATE_CAP);
    return new Map(own.chips.flatMap((c) => (byId.has(c.id) ? [[c.place, byId.get(c.id)!] as const] : [])));
  }, [own]);

  const hrefTo = (place: number) => `${lessonPath(place)}${carry}`;
  const mineAt = (place: number) => own?.chips.find((c) => c.place === place);
  const next = own === null ? undefined : lessons.find((l) => mineAt(l.lesson) === undefined)?.lesson;
  const free = course?.filter((l) => l.free).map((l) => l.place) ?? [];
  // "The first three" only when the free lessons are the first ones, which is how the course is set.
  const leading = free.length > 0 && free.every((place, i) => place === i + 1);

  return (
    <main className="lesson course">
      <header className="lesson-bar">
        <a href="/" className="brand">
          Sillu
        </a>
        <p className="label lesson-place">
          <T en="The course" zh="课程" />
        </p>
        <nav className="lesson-nav label" aria-label="pages">
          <a className="navlink" href={VERIFY_PATH}>
            <T en="Verify a chip" zh="验证芯片" />
          </a>
        </nav>
        <div className="lesson-bar-end">
          <LanguageSwitch />
        </div>
      </header>

      <section className="course-head">
        <p className="label course-eyebrow">
          <T en={`${lessons.length} lessons · ${lessons.length} chips · on X Layer`} zh={`${lessons.length} 节课 · ${lessons.length} 颗芯片 · 在 X Layer 上`} />
        </p>
        <h1 className="course-title">
          <T
            en="From one gate to a computer."
            zh={
              <>
                从一个门，
                <br />
                到一台计算机。
              </>
            }
          />
        </h1>
        <p className="course-lede">
          <T
            en="Every lesson ends with a chip of your own, made and graded on X Layer. Each chip becomes a part you build the later ones from."
            zh="每一节课的结尾，都是一颗属于你自己的芯片，在 X Layer 上制造并评分。每一颗芯片，都会成为你搭建后面芯片的零件。"
          />
          {free.length > 0 ? (
            <>
              {" "}
              {leading ? <T en={`The first ${free.length} are free.`} zh={`前 ${free.length} 节课免费。`} /> : <T en={`${free.length} of them are free.`} zh={`其中 ${free.length} 节课免费。`} />}
            </>
          ) : null}
        </p>

        <div className="course-me">
          {learner !== null && own !== null ? (
            <>
              {next === undefined ? (
                <p className="course-count">
                  <T en="You own all of them." zh="你已经拥有全部芯片。" />
                </p>
              ) : (
                <a className="button button-large" href={hrefTo(next)}>
                  {own.chips.length === 0 ? <T en="Start with lesson 1" zh="从第 1 课开始" /> : <T en={`Go on with lesson ${next}`} zh={`继续第 ${next} 课`} />}
                </a>
              )}
              <div className="course-progress">
                <p className="label">
                  <T en={`${own.chips.length} of ${lessons.length} chips are yours`} zh={`${lessons.length} 颗芯片中，你已拥有 ${own.chips.length} 颗`} />
                </p>
                <div className="course-pips" aria-hidden="true">
                  {lessons.map((l) => (
                    <span key={l.lesson} className={mineAt(l.lesson) !== undefined ? "is-on" : ""} />
                  ))}
                </div>
                <p className="label course-wallet">
                  <a href={addressUrl(learner.address)} target="_blank" rel="noreferrer">
                    {short(learner.address)}
                  </a>
                  {own.chips.length === 0 ? null : (
                    <a href={verifyPath(learner.address)}>
                      <T en="What a stranger sees" zh="别人看到的样子" />
                    </a>
                  )}
                  {learner.kind === "fork" ? null : (
                    <button type="button" className="coach-quiet" onClick={signOut}>
                      <T en="Sign out" zh="退出" />
                    </button>
                  )}
                </p>
              </div>
            </>
          ) : (
            <>
              <a className="button button-large" href={hrefTo(1)}>
                <T en="Start with lesson 1" zh="从第 1 课开始" />
              </a>
              {learner !== null ? (
                <p className="label course-reading">
                  <T en="Reading your chips from X Layer..." zh="正在从 X Layer 读取你的芯片..." />
                </p>
              ) : (
                <button type="button" className="ghost ghost-strong" onClick={signIn} disabled={!ready || signedIn}>
                  {signedIn ? <T en="Setting up your account..." zh="正在准备你的账户..." /> : <T en="Sign in to see your chips" zh="登录查看你的芯片" />}
                </button>
              )}
            </>
          )}
        </div>
      </section>

      {STAGES.map((stage, s) => (
        <section key={stage.from} className="course-stage">
          <header className="course-stage-head">
            <p className="label course-stage-step">
              <T en={`Part ${s + 1} of ${STAGES.length}`} zh={`第 ${s + 1} 部分，共 ${STAGES.length} 部分`} />
            </p>
            <h2 className="course-stage-title">
              <T en={stage.title.en} zh={stage.title.zh} />
            </h2>
            <T as="p" className="course-stage-say" en={stage.say.en} zh={stage.say.zh} />
          </header>
          <ol className="course-list">
            {lessons
              .filter((l) => l.lesson >= stage.from && l.lesson <= stage.to)
              .map((l) => {
                const live = course?.find((c) => c.place === l.lesson);
                const mine = mineAt(l.lesson);
                const goal = LESSON_TEXT[l.name]?.goal;
                const state = mine !== undefined ? " is-yours" : next === l.lesson ? " is-next" : "";
                const ownDie = ownDies.get(l.lesson);
                const die = ownDie ?? referenceDie(l.lesson);
                const gates = ownDie?.gates ?? l.gateCount;
                return (
                  <li key={l.lesson}>
                    <a className={`course-row${state}`} href={hrefTo(l.lesson)}>
                      <span className="course-number">{two(l.lesson)}</span>
                      <span className="course-die">
                        {die === undefined ? null : <MiniDie die={die} label={`${ownDie === undefined ? "" : "Your "}${l.name}, ${gates} ${gates === 1 ? "gate" : "gates"}`} />}
                      </span>
                      <span className="course-what">
                        <span className="course-name">{l.name}</span>
                        {goal ? <T className="course-goal" en={goal.en} zh={goal.zh} /> : null}
                      </span>
                      <span className="course-meta label">
                        {mine !== undefined ? (
                          <span className="course-tag">
                            <T en={`Yours · chip ${mine.id}`} zh={`你的 · 芯片 ${mine.id}`} />
                          </span>
                        ) : next === l.lesson ? (
                          <span className="course-tag">
                            <T en="Your next chip" zh="你的下一颗芯片" />
                          </span>
                        ) : null}
                        {mine !== undefined || live === undefined ? null : live.free ? <T en="Free" zh="免费" /> : <span>{`${formatEther(live.priceWei)} OKB`}</span>}
                        <T en={`${gates} ${gates === 1 ? "gate" : "gates"}`} zh={`${gates} 个门`} />
                      </span>
                      <span className="course-go" aria-hidden="true">
                        &rarr;
                      </span>
                    </a>
                  </li>
                );
              })}
          </ol>
        </section>
      ))}
    </main>
  );
}
