"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { getAddress, isAddress, type Address } from "viem";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { T } from "@/components/T";
import { GATE_CAP, MiniDie } from "@/components/course/MiniDie";
import { layOutChips } from "@/components/course/dies.ts";
import type { DieModel } from "@/lib/die.ts";
import { COURSE_PATH, REFERENCE_MAKER, addressUrl, verifyPath } from "@/lib/site.ts";
import { readCredential, type CredentialCard } from "@/lib/tapeout.ts";
import { chainNodes, loadPortfolio, loadTests, pickRuns, recheck, type ChainNode, type Portfolio, type ProvenChip, type Recheck, type Sample } from "@/lib/verify.ts";
import { LiveChip } from "./LiveChip";

const short = (address: string) => `${address.slice(0, 6)}...${address.slice(-4)}`;
const ms = (n: number) => `${Math.round(n)} ms`;
const seconds = (n: number) => `${(n / 1000).toFixed(1)} s`;
const gatesOf = (n: number) => `${n} ${n === 1 ? "gate" : "gates"}`;

type Read = { phase: "idle" } | { phase: "bad" } | { phase: "reading"; address: Address } | { phase: "failed"; address: Address } | { phase: "done"; portfolio: Portfolio; host: string };

/** What another endpoint said when asked for the same wallet. */
interface Second {
  host: string;
  same: boolean | null;
}

const fingerprint = (p: Portfolio) => JSON.stringify(p.chips.map((c) => [c.circuitId, c.lessonId, c.gates, c.netlist]));

interface Tested {
  sample: Sample;
  /** One entry per endpoint: its result, or null when it did not answer. */
  nodes: Array<{ host: string; result: Recheck | null }>;
}

/**
 * Has X Layer run a chip on its lesson's stored tests when the chip is shown, on every endpoint at
 * once, and says what came back. The tests asked for are picked in this browser each time.
 */
function Proof({ chip, portfolio, nodes, onProved }: { chip: ProvenChip; portfolio: Portfolio; nodes: ChainNode[]; onProved: () => void }) {
  const [tested, setTested] = useState<Tested | null>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    let current = true;
    setTested(null);
    (async () => {
      const sample = pickRuns(chip);
      let rows: Uint8Array | null = null;
      for (const node of nodes) {
        try {
          rows = await loadTests(node, chip.lessonId);
          break;
        } catch {
          // The next endpoint is asked for the lesson's tests.
        }
      }
      const answers = await Promise.all(
        nodes.map(async (node) => {
          if (rows === null) return { host: node.host, result: null };
          try {
            return { host: node.host, result: await recheck(node, chip, rows, sample.runs, portfolio.sources) };
          } catch {
            return { host: node.host, result: null };
          }
        }),
      );
      if (!current) return;
      setTested({ sample, nodes: answers });
      if (answers.some((a) => a.result !== null)) onProved();
    })();
    return () => {
      current = false;
    };
    // onProved only records a time; a new one each render must not start the tests again.
  }, [chip, portfolio, nodes, round]);

  if (tested === null) {
    return (
      <div className="verify-proof is-waiting" aria-live="polite">
        <p className="verify-verdict">
          <T en="X Layer is running the chip..." zh="X Layer 正在运行这颗芯片..." />
        </p>
      </div>
    );
  }

  const answered = tested.nodes.flatMap((n) => (n.result === null ? [] : [n.result]));
  const first = answered[0];
  if (first === undefined) {
    return (
      <div className="verify-proof is-silent" aria-live="polite">
        <p className="verify-verdict">
          <T en="X Layer did not answer." zh="X Layer 没有回应。" />
        </p>
        <button type="button" className="ghost ghost-strong" onClick={() => setRound(round + 1)}>
          <T en="Ask again" zh="再问一次" />
        </button>
      </div>
    );
  }

  const allRight = answered.every((r) => r.right === r.runs);
  const worst = answered.reduce((least, r) => Math.min(least, r.right), first.runs);
  const withMemory = chip.beats > 1;
  return (
    <div className={`verify-proof ${allRight ? "is-right" : "is-wrong"}`} aria-live="polite">
      <p className="label verify-proof-label">
        <T en="X Layer ran this chip just now" zh="X Layer 刚刚运行了这颗芯片" />
      </p>
      <p className="verify-verdict">
        <span className="verify-score">
          {worst} / {first.runs}
        </span>
        {allRight ? <T en={first.runs === 1 ? "test right" : "tests right"} zh="项测试正确" /> : <T en="tests right. This chip does not do its lesson's job." zh="项测试正确。这颗芯片没有完成课程的要求。" />}
      </p>
      <p className="verify-how">
        {tested.sample.sampled ? (
          <T
            en={`${first.runs} of the lesson's ${chip.runs} stored tests, picked at random by your browser a moment ago.`}
            zh={`课程存有 ${chip.runs} 项测试，你的浏览器刚刚随机挑了其中 ${first.runs} 项。`}
          />
        ) : (
          <T en={`Every test the lesson stores on X Layer.`} zh="课程存放在 X Layer 上的全部测试。" />
        )}
        {withMemory ? (
          <>
            {" "}
            <T en={`Each test is ${chip.beats} beats from a cleared memory: ${first.beats} beats in all.`} zh={`每项测试从清空的记忆开始运行 ${chip.beats} 拍，一共 ${first.beats} 拍。`} />
          </>
        ) : null}
      </p>
      <ul className="verify-nodes label">
        {tested.nodes.map((n) => (
          <li key={n.host} className={n.result === null ? "is-silent" : n.result.right === n.result.runs ? "is-right" : "is-wrong"}>
            <span>{n.host}</span>
            {n.result === null ? <T en="did not answer" zh="没有回应" /> : <span>{`${n.result.right} / ${n.result.runs} · ${ms(n.result.ms)}`}</span>}
          </li>
        ))}
        <li>
          <T en="cost" zh="花费" />
          <span>0 OKB</span>
        </li>
      </ul>
      <button type="button" className="coach-quiet" onClick={() => setRound(round + 1)}>
        {tested.sample.sampled ? <T en="Pick other tests and run again" zh="换一批测试再运行" /> : <T en="Run them again" zh="再运行一次" />}
      </button>
    </div>
  );
}

/**
 * The verify page: paste a wallet address, see every chip it passed a Sillu lesson with, and have
 * X Layer run any of them. No wallet, no sign-in, and nothing from a server of ours: the browser
 * asks X Layer's public endpoints directly, and every call is a free read.
 */
export function VerifyScreen() {
  const nodes = useMemo(() => chainNodes(), []);
  const [input, setInput] = useState("");
  const [read, setRead] = useState<Read>({ phase: "idle" });
  const [others, setOthers] = useState<Second[]>([]);
  const [picked, setPicked] = useState<number | null>(null);
  const [credential, setCredential] = useState<CredentialCard | null>(null);
  const [proved, setProved] = useState<number | null>(null);
  const started = useRef(0);
  const asked = useRef(0);
  const runner = useRef<HTMLElement | null>(null);

  const check = async (raw: string) => {
    const text = raw.trim();
    if (!isAddress(text, { strict: false })) {
      setRead({ phase: "bad" });
      return;
    }
    const address = getAddress(text);
    const mine = ++asked.current;
    started.current = performance.now();
    setProved(null);
    setPicked(null);
    setOthers([]);
    setRead({ phase: "reading", address });
    window.history.replaceState(null, "", verifyPath(address));

    let found: { portfolio: Portfolio; node: ChainNode } | null = null;
    for (const node of nodes) {
      try {
        found = { portfolio: await loadPortfolio(node, address), node };
        break;
      } catch {
        // The next endpoint is asked.
      }
    }
    if (mine !== asked.current) return;
    if (found === null) {
      setRead({ phase: "failed", address });
      return;
    }
    const { portfolio, node: answeredBy } = found;
    setRead({ phase: "done", portfolio, host: answeredBy.host });
    // The largest chip is the one to show first: it has the most inside it.
    setPicked(portfolio.chips.reduce<ProvenChip | null>((best, c) => (best === null || c.gates > best.gates ? c : best), null)?.circuitId ?? null);

    const rest = nodes.filter((n) => n !== answeredBy);
    setOthers(rest.map((n) => ({ host: n.host, same: null })));
    for (const other of rest) {
      loadPortfolio(other, address).then(
        (again) => mine === asked.current && setOthers((list) => list.map((s) => (s.host === other.host ? { host: s.host, same: fingerprint(again) === fingerprint(portfolio) } : s))),
        () => mine === asked.current && setOthers((list) => list.filter((s) => s.host !== other.host)),
      );
    }
  };

  useEffect(() => {
    const given = new URLSearchParams(window.location.search).get("address");
    if (given !== null && given !== "") {
      setInput(given);
      void check(given);
    }
    // Read once from the address the page was opened with.
  }, []);

  const portfolio = read.phase === "done" ? read.portfolio : null;
  const chip = portfolio?.chips.find((c) => c.circuitId === picked) ?? null;
  const dies = useMemo(() => {
    if (portfolio === null) return new Map<number, DieModel>();
    const nameOf = (id: number) => portfolio.chips.find((c) => c.circuitId === id)?.name ?? `chip ${id}`;
    return layOutChips(portfolio.sources, portfolio.chips.map((c) => c.circuitId), nameOf, GATE_CAP);
  }, [portfolio]);

  const owner = portfolio?.address;
  const lessonId = chip?.lessonId;
  useEffect(() => {
    setCredential(null);
    if (owner === undefined || lessonId === undefined) return;
    let current = true;
    const client = nodes[0]!.client;
    readCredential(client, owner, lessonId).then(
      (card) => current && setCredential(card),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [owner, lessonId, nodes]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void check(input);
  };
  const useExample = () => {
    setInput(REFERENCE_MAKER);
    void check(REFERENCE_MAKER);
  };
  const pick = (id: number) => {
    setPicked(id);
    runner.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const agreeing = 1 + others.filter((s) => s.same === true).length;
  const differing = others.filter((s) => s.same === false).length;
  const reused = portfolio === null ? 0 : new Set(portfolio.chips.flatMap((c) => c.inside)).size;

  return (
    <main className="lesson course verify">
      <header className="lesson-bar">
        <a href="/" className="brand">
          Sillu
        </a>
        <p className="label lesson-place">
          <T en="Verify a chip" zh="验证芯片" />
        </p>
        <nav className="lesson-nav label" aria-label="pages">
          <a className="navlink" href={COURSE_PATH}>
            <T en="Lessons" zh="课程" />
          </a>
        </nav>
        <div className="lesson-bar-end">
          <LanguageSwitch />
        </div>
      </header>

      <section className="course-head verify-head">
        <p className="label course-eyebrow">
          <T en="No wallet · no sign-in · 0 OKB" zh="不需要钱包 · 不需要登录 · 0 OKB" />
        </p>
        <h1 className="course-title verify-title">
          <T
            en={
              <>
                Don&rsquo;t trust the CV.
                <br />
                Run the chip.
              </>
            }
            zh={
              <>
                别只信简历。
                <br />
                把芯片跑一遍。
              </>
            }
          />
        </h1>
        <T
          as="p"
          className="course-lede"
          en="Paste a wallet address. X Layer lists every chip that wallet designed in the Sillu course, and runs any of them for you, now. Your browser asks the chain itself; no server of ours is in between."
          zh="粘贴一个钱包地址。X Layer 会列出这个钱包在 Sillu 课程里设计的每一颗芯片，并且现在就为你运行其中任何一颗。你的浏览器直接向链提问，中间没有我们的服务器。"
        />

        <form className="verify-form" onSubmit={submit}>
          <label className="label verify-label" htmlFor="verify-address">
            <T en="Wallet address" zh="钱包地址" />
          </label>
          <div className="verify-field">
            <input
              id="verify-address"
              className="verify-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="0x..."
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
              inputMode="text"
            />
            <button type="submit" className="button button-large" disabled={read.phase === "reading"}>
              {read.phase === "reading" ? <T en="Asking X Layer..." zh="正在询问 X Layer..." /> : <T en="Check" zh="查验" />}
            </button>
          </div>
          {read.phase === "bad" ? (
            <p className="verify-problem" role="alert">
              <T en="That is not a wallet address. One starts with 0x and has 42 characters." zh="这不是一个钱包地址。钱包地址以 0x 开头，共 42 个字符。" />
            </p>
          ) : null}
          <p className="verify-example">
            <button type="button" className="coach-quiet" onClick={useExample}>
              <T en="No address at hand? Use Sillu's own" zh="手边没有地址？用 Sillu 自己的" />
            </button>
            <T className="verify-example-note" en="The course's 16 reference chips, made by the Sillu team's wallet." zh="课程的 16 颗参考芯片，由 Sillu 团队的钱包制作。" />
          </p>
        </form>
      </section>

      {read.phase === "failed" ? (
        <section className="verify-note" role="alert">
          <T as="p" en="X Layer did not answer. Check your connection and try again." zh="X Layer 没有回应。请检查网络后再试。" />
          <button type="button" className="ghost ghost-strong" onClick={() => void check(read.address)}>
            <T en="Try again" zh="再试一次" />
          </button>
        </section>
      ) : null}

      {portfolio !== null && portfolio.chips.length === 0 ? (
        <section className="verify-note">
          <T as="p" en={`${short(portfolio.address)} has not passed a Sillu lesson. X Layer holds no chip for it.`} zh={`${short(portfolio.address)} 还没有通过任何 Sillu 课程，X Layer 上没有它的芯片。`} />
          <a className="navlink label" href={COURSE_PATH}>
            <T en="See the lessons" zh="查看课程" />
          </a>
        </section>
      ) : null}

      {portfolio !== null && portfolio.chips.length > 0 && read.phase === "done" ? (
        <>
          <section className="verify-summary" aria-live="polite">
            <h2 className="verify-claim">
              <a href={addressUrl(portfolio.address)} target="_blank" rel="noreferrer">
                {short(portfolio.address)}
              </a>{" "}
              <T
                en={`designed ${portfolio.chips.length} working ${portfolio.chips.length === 1 ? "chip" : "chips"}.`}
                zh={`设计了 ${portfolio.chips.length} 颗能工作的芯片。`}
              />
            </h2>
            <dl className="verify-facts">
              <div>
                <dt className="label">
                  <T en="Time to the first proven chip" zh="到第一颗芯片验证通过的用时" />
                </dt>
                <dd>{proved === null ? "..." : seconds(proved)}</dd>
              </div>
              <div>
                <dt className="label">
                  <T en="Cost of checking" zh="查验的花费" />
                </dt>
                <dd>0 OKB</dd>
              </div>
              <div>
                <dt className="label">
                  <T en="X Layer nodes that agree" zh="结果一致的 X Layer 节点" />
                </dt>
                <dd className={differing > 0 ? "is-wrong" : undefined}>
                  {differing > 0 ? <T en="they differ" zh="结果不一致" /> : `${agreeing} / ${1 + others.length}`}
                </dd>
              </div>
              <div>
                <dt className="label">
                  <T en="Chips built into other chips" zh="被用进其他芯片的芯片" />
                </dt>
                <dd className={portfolio.foreign.length > 0 ? "is-wrong" : undefined}>
                  {reused === 0 ? (
                    <T en="none yet" zh="还没有" />
                  ) : portfolio.foreign.length === 0 ? (
                    <T en={`${reused}, all this wallet's own`} zh={`${reused} 颗，全部是这个钱包自己的`} />
                  ) : (
                    <T en={`${portfolio.foreign.length} are not this wallet's own`} zh={`有 ${portfolio.foreign.length} 颗不是这个钱包自己的`} />
                  )}
                </dd>
              </div>
            </dl>
          </section>

          <div className="verify-body">
            <section className="verify-run" ref={runner}>
              {chip === null ? null : (
                <>
                  <header className="verify-chip">
                    <div className="verify-chip-die">{dies.has(chip.circuitId) ? <MiniDie die={dies.get(chip.circuitId)!} label={`${chip.name}, ${gatesOf(chip.gates)}`} /> : null}</div>
                    <div className="verify-chip-what">
                      <p className="label verify-chip-id">
                        <T en={`Chip ${chip.circuitId} on the Sillu processor`} zh={`Sillu 处理器上的第 ${chip.circuitId} 号芯片`} />
                      </p>
                      <h3 className="verify-chip-name">{chip.name}</h3>
                      <p className="label verify-chip-size">
                        <T
                          en={`${gatesOf(chip.gates)} · ${chip.nIn} in · ${chip.nOut} out${chip.nState > 0 ? ` · ${chip.nState} memory ${chip.nState === 1 ? "bit" : "bits"}` : ""}${chip.inside.length > 0 ? ` · ${chip.inside.length} chips inside` : ""}`}
                          zh={`${chip.gates} 个门 · ${chip.nIn} 个输入 · ${chip.nOut} 个输出${chip.nState > 0 ? ` · ${chip.nState} 位记忆` : ""}${chip.inside.length > 0 ? ` · 内含 ${chip.inside.length} 颗芯片` : ""}`}
                        />
                      </p>
                      <p className="verify-chip-note">
                        {chip.seedBlock > 0n ? (
                          <T
                            en={`When it was made, the Grader passed it on ${chip.testsRun} tests picked by the hash of block ${chip.seedBlock}.`}
                            zh={`制造时，Grader 用第 ${chip.seedBlock} 个区块的哈希挑出 ${chip.testsRun} 项测试，芯片全部通过。`}
                          />
                        ) : (
                          <T en="When it was made, the Grader passed it on every test of its lesson." zh="制造时，Grader 用课程的全部测试检验了它，全部通过。" />
                        )}{" "}
                        {chip.sameDesignAs === 0 ? (
                          <T en="It was the first chip of its design in that lesson." zh="它是那节课里第一颗这种设计的芯片。" />
                        ) : (
                          <T en={`The Grader notes that chip ${chip.sameDesignAs}, made earlier, has the same design.`} zh={`Grader 记下了：更早的第 ${chip.sameDesignAs} 号芯片与它设计相同。`} />
                        )}
                        {chip.retired ? (
                          <>
                            {" "}
                            <T en="The lesson has since had a newer edition; this pass stands." zh="这节课后来出了新版；这次通过仍然有效。" />
                          </>
                        ) : null}
                      </p>
                    </div>
                    {credential === null ? null : (
                      <figure className="verify-credential">
                        {/* The picture is an SVG the Credential contract builds on chain, read as a data address. */}
                        <img src={credential.image} alt={`Credential ${credential.tokenId} for ${chip.name}`} />
                        <figcaption className="label">
                          <T en={`Credential ${credential.tokenId} · cannot be moved`} zh={`凭证 ${credential.tokenId} · 不可转移`} />
                        </figcaption>
                      </figure>
                    )}
                  </header>

                  <Proof
                    chip={chip}
                    portfolio={portfolio}
                    nodes={nodes}
                    onProved={() => setProved((known) => known ?? performance.now() - started.current)}
                  />

                  <div className="verify-try">
                    <h3 className="label">
                      <T en="Now try it yourself" zh="现在你自己来试" />
                    </h3>
                    <p className="verify-try-say">
                      {chip.nState > 0 ? (
                        <T
                          en="Set the switches and press Beat. X Layer runs one beat of the chip and hands back its memory, which this page keeps for the next beat."
                          zh="设好开关，再点“下一拍”。X Layer 会让芯片运行一拍，并交回它的记忆，这个页面替它保存到下一拍。"
                        />
                      ) : (
                        <T en="Press a switch. X Layer runs the chip and the lamps show what it answered." zh="点一下开关。X Layer 会运行这颗芯片，灯显示它的答案。" />
                      )}
                    </p>
                    <LiveChip key={chip.circuitId} chip={chip} nodes={nodes} />
                  </div>
                </>
              )}
            </section>

            <aside className="verify-list">
              <h3 className="label verify-list-title">
                <T en={`All ${portfolio.chips.length} chips`} zh={`全部 ${portfolio.chips.length} 颗芯片`} />
              </h3>
              <ol>
                {portfolio.chips.map((c) => (
                  <li key={c.circuitId}>
                    <button type="button" className={`verify-item${c.circuitId === picked ? " is-picked" : ""}`} aria-pressed={c.circuitId === picked} onClick={() => pick(c.circuitId)}>
                      <span className="verify-item-die">{dies.has(c.circuitId) ? <MiniDie die={dies.get(c.circuitId)!} label="" /> : null}</span>
                      <span className="verify-item-what">
                        <span className="verify-item-name">{c.name}</span>
                        <span className="label verify-item-facts">
                          <T en={`chip ${c.circuitId} · ${gatesOf(c.gates)}`} zh={`芯片 ${c.circuitId} · ${c.gates} 个门`} />
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
              <p className="verify-source label">
                <T en={`Chip list read from ${read.host} in ${ms(portfolio.ms)}`} zh={`芯片列表从 ${read.host} 读取，用时 ${ms(portfolio.ms)}`} />
              </p>
            </aside>
          </div>
        </>
      ) : null}
    </main>
  );
}
