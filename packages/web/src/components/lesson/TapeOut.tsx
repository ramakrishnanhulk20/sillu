"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { formatEther, type Hex } from "viem";
import { T } from "@/components/T";
import { useLearner } from "@/components/learner/learner";
import data from "@/data/chips.json";
import { GRADER, chainClient, type CourseLesson } from "@/lib/course.ts";
import { graderAbi } from "@/lib/abi.ts";
import type { Words } from "@/lib/lesson-text.ts";
import { PROBLEM_TEXT } from "@/lib/problem-text.ts";
import { RELAY_URL, addressUrl, txUrl } from "@/lib/site.ts";
import { Problem, finishGrading, readAccess, readChip, readCredential, tapeOutFree, tapeOutPaid, toProblem, type Access, type ChipState, type CredentialCard } from "@/lib/tapeout.ts";

type Path = "free" | "paid";
type Stage = "confirm" | "mining" | "grade-wait" | "grade-confirm" | "grade-mining";

interface Result {
  circuitId: bigint;
  hash: Hex | null;
  chip: ChipState;
  credential: CredentialCard | null;
  /** An earlier chip of the same design on this lesson, or 0n when this one is the first. */
  sameAs: bigint;
}

type Phase = { at: "idle" } | { at: "working"; path: Path; stage: Stage; hash: Hex | null; chip: ChipState | null } | { at: "done"; result: Result } | { at: "problem"; problem: Problem };

const REFERENCE_CHIPS = new Set(data.chips.map((c) => BigInt(c.id)));
const short = (address: string) => `${address.slice(0, 6)}...${address.slice(-4)}`;
const okb = (wei: bigint) => {
  const text = formatEther(wei);
  const dot = text.indexOf(".");
  return dot === -1 ? text : text.slice(0, dot + 7).replace(/\.?0+$/, "");
};

function ShareChip({ address, lesson }: { address: string; lesson: CourseLesson }) {
  const proof = `https://sillu.dev/verify/?address=${address}`;
  const intent = (text: string) => `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(proof)}`;
  return (
    <>
      <a
        className="tape-next"
        data-l="en"
        lang="en"
        href={intent(`I designed a ${lesson.name} chip in lesson ${lesson.place} of Sillu, and X Layer made it and checked it on chain. @silluchip`)}
        target="_blank"
        rel="noreferrer"
      >
        Share your chip on X
      </a>
      <a
        className="tape-next"
        data-l="zh"
        lang="zh-Hans"
        href={intent(`我在 Sillu 第 ${lesson.place} 课设计了一颗 ${lesson.name} 芯片，X Layer 在链上把它造出来并检查通过了。@silluchip`)}
        target="_blank"
        rel="noreferrer"
      >
        分享到 X
      </a>
    </>
  );
}

const STAGE_TEXT: Record<Path, Record<Stage, Words>> = {
  free: {
    confirm: { en: "Sign your design in the wallet prompt. It costs nothing.", zh: "请在钱包的确认窗口里为你的设计签名。这不花任何费用。" },
    mining: { en: "Making your chip on X Layer. This takes a few seconds.", zh: "正在 X Layer 上制造你的芯片。需要几秒钟。" },
    "grade-wait": { en: "Your chip is made. Waiting for the next block, which picks its tests.", zh: "你的芯片已经造好了。正在等待下一个区块，它会决定测试哪些输入。" },
    "grade-confirm": { en: "Confirm the grading call in your wallet. It costs only gas.", zh: "请在钱包里确认评分调用。它只需要燃料费。" },
    "grade-mining": { en: "X Layer is running your chip against its tests.", zh: "X Layer 正在用测试运行你的芯片。" },
  },
  paid: {
    confirm: { en: "Confirm the payment in your wallet.", zh: "请在钱包里确认付款。" },
    mining: { en: "Making your chip on X Layer. This takes a few seconds.", zh: "正在 X Layer 上制造你的芯片。需要几秒钟。" },
    "grade-wait": { en: "Your chip is made. Waiting for the next block, which picks its tests.", zh: "你的芯片已经造好了。正在等待下一个区块，它会决定测试哪些输入。" },
    "grade-confirm": { en: "One more step: confirm the grading call in your wallet. It costs only gas.", zh: "还有一步：请在钱包里确认评分调用。它只需要燃料费。" },
    "grade-mining": { en: "X Layer is running your chip against its tests.", zh: "X Layer 正在用测试运行你的芯片。" },
  },
};

/**
 * The last step of a lesson: send the design to the Fab, wait for the chain to grade it, and show the
 * credential. Free where the lesson is free and tries are left, through the relay; otherwise paid from
 * the learner's own wallet. Nothing is sent until the design has passed every stored test in the browser.
 */
export function TapeOut({ lesson, course, netlist, blocked, hrefTo }: { lesson: CourseLesson; course: CourseLesson[]; netlist: Hex | null; blocked: Words; hrefTo: (place: number) => string }) {
  const { ready, signedIn, learner, signIn, signOut } = useLearner();
  const [access, setAccess] = useState<Access | null>(null);
  const [passed, setPassed] = useState<CredentialCard | null>(null);
  const [phase, setPhase] = useState<Phase>({ at: "idle" });
  const [copied, setCopied] = useState(false);
  const address = learner?.address;

  const refresh = useCallback(async () => {
    if (address === undefined) return;
    try {
      const client = chainClient();
      const next = await readAccess(client, lesson, address);
      setAccess(next);
      setPassed(next.passedChip === 0n ? null : await readCredential(client, address, lesson.id));
    } catch {
      setAccess(null);
    }
  }, [address, lesson]);

  useEffect(() => {
    setAccess(null);
    setPassed(null);
    setPhase({ at: "idle" });
    void refresh();
  }, [refresh]);

  const run = async (path: Path) => {
    if (learner === null || netlist === null) return;
    const client = chainClient();
    let circuitId: bigint | null = null;
    let hash: Hex | null = null;
    setPhase({ at: "working", path, stage: "confirm", hash: null, chip: null });
    try {
      const provider = await learner.provider();
      const stage = (at: "confirm" | "mining", sent?: Hex) => {
        hash = sent ?? hash;
        setPhase({ at: "working", path, stage: at, hash, chip: null });
      };
      if (path === "free") {
        const tokens = await learner.tokens();
        if (tokens === null) throw new Problem("sign-in");
        ({ circuitId, hash } = await tapeOutFree(client, provider, learner.address, lesson, netlist, tokens, RELAY_URL, stage));
      } else {
        ({ circuitId, hash } = await tapeOutPaid(client, provider, learner.address, lesson, netlist, stage));
      }
      let chip = await readChip(client, circuitId);
      if (chip.status === "waiting" || chip.status === "running") {
        chip = await finishGrading(client, provider, learner.address, circuitId, lesson.place === course.length, (now, at) =>
          setPhase({ at: "working", path, stage: at === "waiting" ? "grade-wait" : at === "confirm" ? "grade-confirm" : "grade-mining", hash, chip: now }),
        );
      }
      const [credential, sameAs] = await Promise.all([
        chip.status === "passed" ? readCredential(client, learner.address, lesson.id) : null,
        client.readContract({ address: GRADER, abi: graderAbi, functionName: "sameDesignAs", args: [circuitId] }),
      ]);
      setPhase({ at: "done", result: { circuitId, hash, chip, credential, sameAs } });
    } catch (err) {
      const problem = toProblem(err);
      console.warn("tape-out stopped:", problem.code, problem.detail);
      setPhase({ at: "problem", problem });
    }
    void refresh();
  };

  // A result belongs to the design that was sent. Once the learner changes the design, it steps aside.
  useEffect(() => setPhase((now) => (now.at === "working" ? now : { at: "idle" })), [netlist]);

  const justPassed = phase.at === "done" && phase.result.chip.status === "passed";
  const next = course.find((l) => l.place === lesson.place + 1);
  const needs = access?.missing == null ? undefined : course.find((l) => l.id === access.missing);
  const canFree = access !== null && lesson.free && access.freeOpen && access.freeTriesLeft > 0 && access.passedChip === 0n;
  const price = access?.price ?? lesson.priceWei;
  const poor = access !== null && access.balance <= price;
  const working = phase.at === "working";

  const copy = () => {
    if (address === undefined) return;
    void navigator.clipboard?.writeText(address).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1_500);
    });
  };

  const who =
    learner === null ? null : (
      <p className="tape-who label">
        <span>
          <T en={learner.kind === "made" ? "Your Sillu wallet" : learner.kind === "own" ? "Your wallet" : "Fork test wallet"} zh={learner.kind === "made" ? "你的 Sillu 钱包" : learner.kind === "own" ? "你的钱包" : "分叉测试钱包"} />{" "}
          <a href={addressUrl(learner.address)} target="_blank" rel="noreferrer">
            {short(learner.address)}
          </a>
          {access !== null ? ` · ${okb(access.balance)} OKB` : ""}
        </span>
        <button type="button" className="coach-quiet" onClick={signOut}>
          <T en="Sign out" zh="退出" />
        </button>
      </p>
    );

  let action: ReactNode;
  if (netlist === null) {
    action = (
      <>
        <button type="button" className="button button-large" disabled>
          <T en="Tape it out" zh="流片上链" />
        </button>
        <T as="p" className="lesson-note" en={blocked.en} zh={blocked.zh} />
      </>
    );
  } else if (!ready) {
    action = (
      <>
        <button type="button" className="button button-large" disabled>
          <T en="Tape it out" zh="流片上链" />
        </button>
        <T as="p" className="lesson-note" en="Your chip passes every test here. Getting sign-in ready..." zh="你的芯片在这里通过了全部测试。正在准备登录..." />
      </>
    );
  } else if (learner === null) {
    action = (
      <>
        <button type="button" className="button button-large" onClick={signIn} disabled={signedIn}>
          {signedIn ? <T en="Setting up your account..." zh="正在准备你的账户..." /> : <T en="Sign in free to make your chip" zh="免费登录，制造你的芯片" />}
        </button>
        <T
          as="p"
          className="lesson-note"
          en="Your chip passes every test here. Sign in with email or Google (free, no crypto needed) and X Layer makes it as a real circuit and checks it again. Your progress is kept, and you get a page anyone can open to see that you passed."
          zh="你的芯片在这里通过了全部测试。用邮箱或 Google 免费登录（不需要任何加密货币），X Layer 就会把它做成真正的电路，并再检查一次。你的进度会被保存，你还会得到一个任何人都能打开、证明你通过了的页面。"
        />
      </>
    );
  } else if (access === null) {
    action = (
      <>
        <button type="button" className="button button-large" disabled>
          <T en="Tape it out" zh="流片上链" />
        </button>
        <T as="p" className="lesson-note" en="Reading your place in the course from X Layer..." zh="正在从 X Layer 读取你的课程进度..." />
      </>
    );
  } else if (needs !== undefined) {
    action = (
      <>
        <a className="button button-large" href={hrefTo(needs.place)}>
          <T en={`Go to lesson ${needs.place}`} zh={`前往第 ${needs.place} 课`} />
        </a>
        <T
          as="p"
          className="lesson-note"
          en={`The course goes in order. This wallet has not passed lesson ${needs.place}, ${needs.name}, which this lesson builds on.`}
          zh={`课程要按顺序学习。这个钱包还没有通过第 ${needs.place} 课（${needs.name}），而这节课是建立在它之上的。`}
        />
      </>
    );
  } else if (access.paused) {
    action = <T as="p" className="lesson-note" en={PROBLEM_TEXT.paused.en} zh={PROBLEM_TEXT.paused.zh} />;
  } else {
    action = (
      <>
        {canFree ? (
          <button type="button" className="button button-large" onClick={() => void run("free")} disabled={working}>
            <T en="Tape it out, free" zh="免费流片上链" />
          </button>
        ) : (
          <button type="button" className="button button-large" onClick={() => void run("paid")} disabled={working || poor}>
            <T en={`Tape it out for ${okb(price)} OKB`} zh={`支付 ${okb(price)} OKB 流片上链`} />
          </button>
        )}
        {canFree ? (
          <T
            as="p"
            className="lesson-note"
            en={`This lesson is free: ${access.freeTriesLeft} free ${access.freeTriesLeft === 1 ? "try" : "tries"} left. You sign the design and Sillu pays for the chip.`}
            zh={`这节课是免费的：还剩 ${access.freeTriesLeft} 次免费机会。你为设计签名，芯片的费用由 Sillu 支付。`}
          />
        ) : poor ? (
          <>
            <T
              as="p"
              className="lesson-note"
              en={`This lesson costs ${okb(price)} OKB and a little gas, and this wallet holds ${okb(access.balance)} OKB. Send OKB on X Layer to the address below, then come back.`}
              zh={`这节课需要 ${okb(price)} OKB 和少量燃料费，而这个钱包里有 ${okb(access.balance)} OKB。请在 X Layer 上向下面的地址转入 OKB，然后回来。`}
            />
            <button type="button" className="tape-address" onClick={copy}>
              <span>{learner.address}</span>
              <span className="label">{copied ? <T en="Copied" zh="已复制" /> : <T en="Copy" zh="复制" />}</span>
            </button>
          </>
        ) : (
          <T
            as="p"
            className="lesson-note"
            en={
              lesson.free && access.passedChip === 0n
                ? access.freeTriesLeft === 0
                  ? PROBLEM_TEXT["no-tries"].en
                  : PROBLEM_TEXT["free-closed"].en
                : lesson.tests === 0
                  ? "One payment. X Layer makes the chip and grades it in the same transaction."
                  : "Two steps in your wallet: the payment, then a grading call that costs only gas. The tests are picked by the block after your chip is made."
            }
            zh={
              lesson.free && access.passedChip === 0n
                ? access.freeTriesLeft === 0
                  ? PROBLEM_TEXT["no-tries"].zh
                  : PROBLEM_TEXT["free-closed"].zh
                : lesson.tests === 0
                  ? "只需付款一次。X Layer 会在同一笔交易里制造芯片并评分。"
                  : "钱包里要确认两步：先付款，再发一次只需燃料费的评分调用。测试的输入由芯片造好之后的那个区块决定。"
            }
          />
        )}
      </>
    );
  }

  return (
    <div className="lesson-send tape" data-phase={phase.at}>
      {who}

      {phase.at === "idle" && access !== null && access.passedChip !== 0n ? (
        <div className="tape-card is-passed">
          {passed !== null ? <img className="tape-credential" src={passed.image} alt={passed.name} /> : null}
          <div>
            <T as="p" className="tape-title" en="You have passed this lesson." zh="你已经通过了这节课。" />
            <T
              as="p"
              className="lesson-note"
              en={`Chip ${access.passedChip} earned this wallet the credential. You can tape out another design for it: the smallest passing chip holds the lesson's record.`}
              zh={`芯片 ${access.passedChip} 为这个钱包赢得了证书。你还可以为这节课再流片别的设计：通过测试的最小芯片保持这节课的纪录。`}
            />
            <p className="tape-links">
              {address !== undefined ? <ShareChip address={address} lesson={lesson} /> : null}
              {next !== undefined ? (
                <a className="tape-next" href={hrefTo(next.place)}>
                  <T en={`Next: lesson ${next.place}, ${next.name}`} zh={`下一课：第 ${next.place} 课，${next.name}`} />
                </a>
              ) : null}
            </p>
          </div>
        </div>
      ) : null}

      {phase.at === "working" ? (
        <div className="tape-card is-working" role="status">
          <span className="tape-spin" aria-hidden="true" />
          <div>
            <T as="p" className="tape-title" en={STAGE_TEXT[phase.path][phase.stage].en} zh={STAGE_TEXT[phase.path][phase.stage].zh} />
            {phase.chip !== null && phase.chip.testsTotal > 0 ? (
              <T as="p" className="lesson-note" en={`${phase.chip.testsDone} of ${phase.chip.testsTotal} tests run so far.`} zh={`目前已运行 ${phase.chip.testsTotal} 个测试中的 ${phase.chip.testsDone} 个。`} />
            ) : null}
            {phase.hash !== null ? (
              <a className="tape-link label" href={txUrl(phase.hash)} target="_blank" rel="noreferrer">
                <T en="See the transaction" zh="查看交易" />
              </a>
            ) : null}
          </div>
        </div>
      ) : null}

      {phase.at === "done" ? (
        <div className={`tape-card ${phase.result.chip.status === "passed" ? "is-passed" : "is-failed"}`} role="status">
          {phase.result.credential !== null ? <img className="tape-credential" src={phase.result.credential.image} alt={phase.result.credential.name} /> : null}
          <div>
            {phase.result.chip.status === "passed" ? (
              <>
                <T as="p" className="tape-title" en={`Passed. Chip ${phase.result.circuitId} is yours, on X Layer.`} zh={`通过了。芯片 ${phase.result.circuitId} 现在是你的，就在 X Layer 上。`} />
                <T
                  as="p"
                  className="lesson-note"
                  en={
                    lesson.tests !== 0
                      ? `X Layer ran it on ${phase.result.chip.testsDone} tests, some of them picked by a block that did not exist when you sent it, and every answer was right. The credential is tied to your wallet and cannot be moved.`
                      : "X Layer ran it on every input of the lesson and every answer was right. The credential is tied to your wallet and cannot be moved."
                  }
                  zh={
                    lesson.tests !== 0
                      ? `X Layer 用 ${phase.result.chip.testsDone} 个测试运行了它，其中一部分由你发送时还不存在的区块选出，每一个答案都正确。证书与你的钱包绑定，无法转移。`
                      : "X Layer 用这节课的每一种输入运行了它，每一个答案都正确。证书与你的钱包绑定，无法转移。"
                  }
                />
                <T
                  as="p"
                  className="lesson-note"
                  en={`${lesson.name}: a chip you own now. ${lesson.place < 8 ? "From lesson 8 on, you build bigger chips out of the ones you have made." : "The lessons after this one build on it."}`}
                  zh={`${lesson.name}：现在它是属于你的芯片了。${lesson.place < 8 ? "从第 8 课开始，你会用自己做过的芯片来搭更大的芯片。" : "后面的课会在它的基础上继续搭建。"}`}
                />
                {phase.result.sameAs !== 0n ? (
                  <T
                    as="p"
                    className="lesson-note"
                    en={REFERENCE_CHIPS.has(phase.result.sameAs) ? "Your design matches the reference design for this lesson, wire for wire." : `Your design is the same as chip ${phase.result.sameAs}, made earlier. The pass is yours; the lesson's record stays with the earlier chip.`}
                    zh={REFERENCE_CHIPS.has(phase.result.sameAs) ? "你的设计与这节课的参考设计完全一致，每一根线都相同。" : `你的设计与更早制造的芯片 ${phase.result.sameAs} 相同。通过记录归你；这节课的纪录仍属于更早的那个芯片。`}
                  />
                ) : null}
              </>
            ) : phase.result.chip.status === "failed" ? (
              <>
                <T as="p" className="tape-title" en={`Chip ${phase.result.circuitId} was made, but it failed on X Layer.`} zh={`芯片 ${phase.result.circuitId} 造出来了，但在 X Layer 上没有通过。`} />
                <T
                  as="p"
                  className="lesson-note"
                  en="It passed every test here, so the likely cause is speed: on chain each run gets a fixed amount of gas, and a very long chain of gates can run out. Try a design with fewer gates in a row."
                  zh="它在这里通过了全部测试，所以最可能的原因是速度：在链上每次运行只有固定的燃料，很长的一串门可能会用完。试试让串在一起的门少一些。"
                />
              </>
            ) : (
              <>
                <T as="p" className="tape-title" en={`Chip ${phase.result.circuitId} was made, but its grading is not finished.`} zh={`芯片 ${phase.result.circuitId} 造出来了，但评分还没有完成。`} />
                <T
                  as="p"
                  className="lesson-note"
                  en={phase.result.chip.status === "expired" ? "Too much time passed before it was graded, so it can no longer be. Tape the design out again." : "Reload the page in a minute to see where it stands."}
                  zh={phase.result.chip.status === "expired" ? "评分之前过去的时间太长了，现在已经无法评分。请重新流片这个设计。" : "一分钟后刷新页面，查看它的状态。"}
                />
              </>
            )}
            <p className="tape-links">
              {phase.result.hash !== null ? (
                <a className="tape-link label" href={txUrl(phase.result.hash)} target="_blank" rel="noreferrer">
                  <T en="See the transaction" zh="查看交易" />
                </a>
              ) : null}
              {phase.result.chip.status === "passed" && learner !== null ? <ShareChip address={learner.address} lesson={lesson} /> : null}
              {phase.result.chip.status === "passed" && next !== undefined ? (
                <a className="tape-next" href={hrefTo(next.place)}>
                  <T en={`Next: lesson ${next.place}, ${next.name}`} zh={`下一课：第 ${next.place} 课，${next.name}`} />
                </a>
              ) : null}
            </p>
          </div>
        </div>
      ) : null}

      {phase.at === "problem" ? (
        <div className="tape-card is-problem" role="alert">
          <T as="p" className="lesson-note" en={PROBLEM_TEXT[phase.problem.code].en} zh={PROBLEM_TEXT[phase.problem.code].zh} />
        </div>
      ) : null}

      {working || justPassed ? null : action}
    </div>
  );
}
