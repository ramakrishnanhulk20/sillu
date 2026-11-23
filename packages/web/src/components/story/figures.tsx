"use client";

import { motion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import data from "@/data/chips.json";
import { T } from "@/components/T";
import { parseNetlist } from "@/lib/netlist.ts";
import { layoutSchematic, type Schematic as Layout } from "@/lib/schematic.ts";
import { Simulator, toBits, toNumber, type SimSource } from "@/lib/sim.ts";
import { Schematic } from "./Schematic";

// The NAND part on its own: one record, two inputs. It is the part TapeOut sells, not a chip of ours.
const NAND_PART: SimSource = { id: 0, nIn: 2, nOut: 1, netlist: "0x00000002000003" };

const sim = new Simulator([...data.chips, NAND_PART]);
const nameOf = (id: number) => data.chips.find((c) => c.id === id)?.name ?? `chip ${id}`;
const chipNamed = (name: string) => {
  const chip = data.chips.find((c) => c.name === name);
  if (chip === undefined) throw new Error(`no chip named ${name} in the data`);
  return chip;
};
const draw = (chip: SimSource): Layout => {
  const { records, signalCount } = parseNetlist(chip.netlist, chip.nIn);
  return layoutSchematic(records, chip.nIn, chip.nOut, signalCount, nameOf);
};

const HALF_ADDER = chipNamed("Half adder");
const ADDER = chipNamed("4-bit adder");
const COUNTER = chipNamed("4-bit counter");
const COMPUTER = chipNamed("Sillu-4 computer");

const gateLayout = draw(NAND_PART);
const halfAdderLayout = draw(HALF_ADDER);
const adderLayout = draw(ADDER);
const counterLayout = draw(COUNTER);

const binary = (value: number, width: number) => value.toString(2).padStart(width, "0");
const flip = (bits: number[], index: number) => bits.map((b, i) => (i === index ? 1 - b : b));

function Frame({ layout, children, controls }: { layout?: Layout; children: ReactNode; controls: ReactNode }) {
  return (
    <motion.figure
      className="figure"
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.25 }}
      transition={{ duration: 0.6, ease: [0.2, 0.7, 0.1, 1] }}
    >
      <div className="figure-stage">
        <div
          className="figure-drawing"
          style={layout ? ({ "--draw-min": `${Math.round(layout.width * 0.95)}px`, maxWidth: Math.round(layout.width * 1.5) } as CSSProperties) : undefined}
        >
          {children}
        </div>
      </div>
      <figcaption className="figure-controls">{controls}</figcaption>
    </motion.figure>
  );
}

export function GateFigure() {
  const [inputs, setInputs] = useState([1, 0]);
  const result = useMemo(() => sim.step(NAND_PART.id, [], inputs), [inputs]);
  const out = result.outputs[0] === 1;
  return (
    <Frame
      layout={gateLayout}
      controls={
        <p className="figure-readout" aria-live="polite">
          <T en={out ? "The output is on." : "Both inputs are on, so the output is off."} zh={out ? "输出为开。" : "两个输入都开着，所以输出为关。"} />
        </p>
      }
    >
      <Schematic
        layout={gateLayout}
        signals={result.trace.signals}
        inputLabels={["A", "B"]}
        outputLabels={["out"]}
        onToggle={(i) => setInputs((v) => flip(v, i))}
        label="One NAND gate. Press an input to switch it."
      />
    </Frame>
  );
}

export function HalfAdderFigure() {
  const [inputs, setInputs] = useState([1, 0]);
  const result = useMemo(() => sim.step(HALF_ADDER.id, [], inputs), [inputs]);
  const sum = result.outputs[0]!;
  const carry = result.outputs[1]!;
  return (
    <Frame
      layout={halfAdderLayout}
      controls={
        <p className="figure-readout" aria-live="polite">
          <span className="figure-number">
            {inputs[0]} + {inputs[1]} = {carry === 1 ? `1${sum}` : sum}
          </span>
          {carry === 1 ? <T en="in binary, which is 2" zh="这是二进制，也就是 2" /> : null}
        </p>
      }
    >
      <Schematic
        layout={halfAdderLayout}
        signals={result.trace.signals}
        inputLabels={["A", "B"]}
        outputLabels={["sum", "carry"]}
        onToggle={(i) => setInputs((v) => flip(v, i))}
        label="The half adder, five NAND gates. Press an input to switch it."
      />
    </Frame>
  );
}

function Stepper({ name, value, onChange }: { name: string; value: number; onChange: (next: number) => void }) {
  return (
    <span className="stepper">
      <span className="stepper-name">{name}</span>
      <button type="button" className="ghost" aria-label={`${name} minus one`} onClick={() => onChange((value + 15) % 16)}>
        -
      </button>
      <span className="stepper-value">{value}</span>
      <button type="button" className="ghost" aria-label={`${name} plus one`} onClick={() => onChange((value + 1) % 16)}>
        +
      </button>
    </span>
  );
}

export function AdderFigure() {
  const [a, setA] = useState(6);
  const [b, setB] = useState(3);
  const inputs = useMemo(() => [...toBits(a, 4), ...toBits(b, 4), 0], [a, b]);
  const result = useMemo(() => sim.step(ADDER.id, [], inputs), [inputs]);
  const total = toNumber(result.outputs);
  const toggle = (i: number) => {
    if (i < 4) setA(a ^ (1 << i));
    else if (i < 8) setB(b ^ (1 << (i - 4)));
  };
  return (
    <Frame
      layout={adderLayout}
      controls={
        <>
          <div className="figure-row">
            <Stepper name="A" value={a} onChange={setA} />
            <Stepper name="B" value={b} onChange={setB} />
          </div>
          <p className="figure-readout" aria-live="polite">
            <span className="figure-number">
              {a} + {b} = {total}
            </span>
            <span>
              {binary(a, 4)} + {binary(b, 4)} = {binary(total, 5)}
            </span>
          </p>
        </>
      }
    >
      <Schematic
        layout={adderLayout}
        signals={result.trace.signals}
        inputLabels={["A 1", "A 2", "A 4", "A 8", "B 1", "B 2", "B 4", "B 8", "carry"]}
        outputLabels={["1", "2", "4", "8", "16"]}
        onToggle={toggle}
        fixedInputs={[8]}
        label="The 4-bit adder: four full adders in a chain. Press a bit to switch it."
      />
    </Frame>
  );
}

export function CounterFigure() {
  const [machine, setMachine] = useState(() => sim.step(COUNTER.id, sim.cleared(COUNTER.id), [1]));
  const beat = (reset: number) => setMachine((m) => sim.step(COUNTER.id, m.state, [reset]));
  const count = toNumber(machine.outputs);
  return (
    <Frame
      layout={counterLayout}
      controls={
        <>
          <div className="figure-row">
            <button type="button" className="ghost ghost-strong" onClick={() => beat(0)}>
              <T en="Tick" zh="走一拍" />
            </button>
            <button type="button" className="ghost" onClick={() => beat(1)}>
              <T en="Reset" zh="清零" />
            </button>
          </div>
          <p className="figure-readout" aria-live="polite">
            <span className="figure-number">{count}</span>
            <span>{binary(count, 4)}</span>
          </p>
        </>
      }
    >
      <Schematic
        layout={counterLayout}
        signals={machine.trace.signals}
        inputLabels={["reset"]}
        outputLabels={["1", "2", "4", "8"]}
        fixedInputs={[0]}
        label="The 4-bit counter: four bits of memory and an incrementer."
      />
    </Frame>
  );
}

// The countdown the lesson itself always checks: program 0 of the Sillu-4 lesson.
const OPS = ["NOP", "LDI", "ADD", "NAND", "JMP", "JZ", "JC", "NOP"] as const;
const PROGRAM: Array<{ op: number; n: number; en: string; zh: string }> = [
  { op: 1, n: 5, en: "put 5 in the accumulator", zh: "把 5 放进累加器" },
  { op: 2, n: 15, en: "add 15, which in four bits takes 1 away", zh: "加 15，在 4 位里等于减 1" },
  { op: 5, n: 4, en: "if the accumulator is 0, jump to line 4", zh: "如果累加器为 0，跳到第 4 行" },
  { op: 4, n: 1, en: "jump back to line 1", zh: "跳回第 1 行" },
  { op: 4, n: 4, en: "stay here: the program is done", zh: "停在这里：程序结束" },
];
const HALT_LINE = 4;
const RUN_EVERY_MS = 480;

interface Machine {
  memory: Uint8Array;
  pc: number;
  acc: number;
  flag: number;
  steps: number;
}
const cleared = (): Machine => ({ memory: sim.cleared(COMPUTER.id), pc: 0, acc: 0, flag: 0, steps: 0 });

function stepMachine(m: Machine): Machine {
  const line = PROGRAM[m.pc];
  const instruction = line === undefined ? 0 : line.op | (line.n << 3);
  const r = sim.step(COMPUTER.id, m.memory, toBits(instruction, 7));
  return { memory: r.state, pc: toNumber(r.outputs, 0, 4), acc: toNumber(r.outputs, 4, 4), flag: r.outputs[8]!, steps: m.steps + 1 };
}

export function ComputerFigure() {
  const [machine, setMachine] = useState(cleared);
  const [running, setRunning] = useState(false);
  const halted = machine.pc === HALT_LINE;
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);

  useEffect(() => {
    if (!running) return;
    timer.current = setInterval(() => setMachine(stepMachine), RUN_EVERY_MS);
    return () => clearInterval(timer.current);
  }, [running]);

  useEffect(() => {
    if (halted) setRunning(false);
  }, [halted]);

  return (
    <Frame
      controls={
        <div className="figure-row">
          <button type="button" className="ghost ghost-strong" disabled={halted} onClick={() => setMachine(stepMachine)}>
            <T en="Step" zh="走一步" />
          </button>
          <button type="button" className="ghost" disabled={halted} onClick={() => setRunning((r) => !r)}>
            {running ? <T en="Pause" zh="暂停" /> : <T en="Run" zh="运行" />}
          </button>
          <button
            type="button"
            className="ghost"
            onClick={() => {
              setRunning(false);
              setMachine(cleared());
            }}
          >
            <T en="Reset" zh="重来" />
          </button>
          <span className="figure-steps">
            <T en={`${machine.steps} beats`} zh={`已走 ${machine.steps} 拍`} />
          </span>
        </div>
      }
    >
      <div className="computer">
        <ol className="program" aria-label="The program">
          {PROGRAM.map((line, i) => (
            <li key={i} className={i === machine.pc ? "is-next" : undefined}>
              <span className="program-line">{i}</span>
              <span className="program-code">
                {OPS[line.op]} {line.n}
              </span>
              <span className="program-note">
                <T en={line.en} zh={line.zh} />
              </span>
            </li>
          ))}
        </ol>
        <dl className="registers" aria-live="polite">
          <div>
            <dt>
              <T en="Accumulator" zh="累加器" />
            </dt>
            <dd className="figure-number">{machine.acc}</dd>
            <dd className="registers-bits">{binary(machine.acc, 4)}</dd>
          </div>
          <div>
            <dt>
              <T en="Next line" zh="下一行" />
            </dt>
            <dd className="figure-number">{machine.pc}</dd>
          </div>
          <div>
            <dt>
              <T en="Carry" zh="进位" />
            </dt>
            <dd className="figure-number">{machine.flag}</dd>
          </div>
        </dl>
      </div>
    </Frame>
  );
}
