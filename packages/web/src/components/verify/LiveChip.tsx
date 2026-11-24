"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Hex } from "viem";
import { T } from "@/components/T";
import { Schematic } from "@/components/story/Schematic";
import { pinNames } from "@/lib/lesson-text.ts";
import { FIRST_INPUT } from "@/lib/netlist.ts";
import { layoutSchematic } from "@/lib/schematic.ts";
import { clearedState, runLive, type ChainNode, type LiveAnswer, type ProvenChip } from "@/lib/verify.ts";

/**
 * A chip on X Layer with switches on its inputs and lamps on its outputs. Nothing is worked out in
 * the page: every press is a free read of the chip itself, and the lamps show what came back. A
 * chip with memory is run one beat at a time, and the memory X Layer hands back is kept here and
 * given to the next beat.
 */
export function LiveChip({ chip, nodes }: { chip: ProvenChip; nodes: ChainNode[] }) {
  const firstOut = FIRST_INPUT + chip.nIn;
  const layout = useMemo(() => {
    const ins = Array.from({ length: chip.nIn }, (_, i) => FIRST_INPUT + i);
    return layoutSchematic([{ kind: "ref", processor: "", chipId: chip.circuitId, ins, firstOut, nOut: chip.nOut }], chip.nIn, chip.nOut, firstOut + chip.nOut, () => chip.name);
  }, [chip, firstOut]);
  const names = pinNames(chip.name, chip.nIn, chip.nOut);
  const stateful = chip.nState > 0;

  const [inputs, setInputs] = useState<number[]>(() => Array.from({ length: chip.nIn }, () => 0));
  const [answer, setAnswer] = useState<LiveAnswer | null>(null);
  const [memory, setMemory] = useState<Hex>(() => clearedState(chip));
  const [beats, setBeats] = useState(0);
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  const ticket = useRef(0);

  const ask = async (switches: number[], state: Hex) => {
    const mine = ++ticket.current;
    setAsking(true);
    setFailed(false);
    let got: LiveAnswer | null = null;
    for (const node of nodes) {
      try {
        got = await runLive(node, chip, state, switches);
        break;
      } catch {
        // The next endpoint is asked.
      }
    }
    // A later press has gone out since: its answer is the one to show.
    if (mine !== ticket.current) return;
    setAsking(false);
    if (got === null) {
      setFailed(true);
      return;
    }
    setAnswer(got);
    if (stateful) {
      setMemory(got.state);
      setBeats((n) => n + 1);
    }
  };

  // A chip without memory has an answer for the switches as they stand, so it is asked at once.
  useEffect(() => {
    if (!stateful) void ask(inputs, "0x");
    // Asked once when the chip is shown; after that each press asks for itself.
  }, []);

  const toggle = (index: number) => {
    const next = inputs.map((v, i) => (i === index ? 1 - v : v));
    setInputs(next);
    if (!stateful) void ask(next, "0x");
  };

  const clear = () => {
    ticket.current += 1;
    setMemory(clearedState(chip));
    setAnswer(null);
    setBeats(0);
    setAsking(false);
    setFailed(false);
  };

  const signals = new Uint8Array(firstOut + chip.nOut);
  signals[1] = 1;
  inputs.forEach((v, i) => (signals[FIRST_INPUT + i] = v));
  answer?.outputs.forEach((v, i) => (signals[firstOut + i] = v));

  return (
    <div className={`frame-stage verify-live${asking ? " is-asking" : ""}`}>
      <div className="frame-drawing" style={{ "--w": layout.width } as CSSProperties}>
        <Schematic layout={layout} signals={signals} inputLabels={names.ins} outputLabels={names.outs} onToggle={toggle} label={`${chip.name}, chip ${chip.circuitId}, running on X Layer`} />
      </div>
      {stateful ? (
        <div className="frame-clock">
          <button type="button" className="ghost ghost-strong" disabled={asking} onClick={() => void ask(inputs, memory)}>
            <T en="Beat" zh="下一拍" />
          </button>
          <span className="label frame-beats">
            <T en={beats === 0 ? "no beat yet" : `${beats} ${beats === 1 ? "beat" : "beats"} run on X Layer`} zh={beats === 0 ? "还没有运行" : `已在 X Layer 上运行 ${beats} 拍`} />
          </span>
          <button type="button" className="coach-quiet" disabled={beats === 0} onClick={clear}>
            <T en="Clear its memory" zh="清空记忆" />
          </button>
        </div>
      ) : null}
      <p className="frame-readout label" aria-live="polite">
        {failed ? (
          <T en="X Layer did not answer. Press again." zh="X Layer 没有回应，请再点一次。" />
        ) : asking ? (
          <T en="Asking X Layer..." zh="正在询问 X Layer..." />
        ) : answer === null ? (
          <T en="Set the switches, then press Beat" zh="先设好开关，再点“下一拍”" />
        ) : (
          <T en={`${answer.host} ran the chip in ${Math.round(answer.ms)} ms, for 0 OKB`} zh={`${answer.host} 用 ${Math.round(answer.ms)} 毫秒运行了这颗芯片，花费 0 OKB`} />
        )}
      </p>
    </div>
  );
}
