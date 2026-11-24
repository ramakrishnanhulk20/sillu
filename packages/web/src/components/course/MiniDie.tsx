import chipData from "@/data/chips.json";
import { buildDie, type ChipData, type DieModel } from "@/lib/die.ts";

const chips = chipData.chips as ChipData[];
// A gate on the home page's die is 30 by 16 in a drawing 1000 wide. Here the whole die is about an
// eighth of that, so a gate may grow until its chip's own layout stops it.
export const GATE_CAP = { w: 280, h: 168 };
// Laid out once per chip when the module loads: sixteen small drawings, from the saved netlists.
const references = new Map(chips.map((chip) => [chip.lesson, buildDie(chips, chip.id, GATE_CAP)]));

/** The reference chip of a lesson, drawn small. */
export const referenceDie = (lesson: number): DieModel | undefined => references.get(lesson);

/**
 * A chip as a small die: the home page's drawing, still, with gates large enough to count in the
 * early lessons. Down the course page the dies fill up, from one gate to the whole computer.
 */
export function MiniDie({ die, label }: { die: DieModel; label: string }) {
  const blocks = [...die.blocks].sort((a, b) => a.depth - b.depth);
  return (
    <svg className="mini-die" viewBox={`0 0 ${die.size} ${die.size}`} role="img" aria-label={label}>
      <rect className="mini-die-slab" x="4" y="4" width={die.size - 8} height={die.size - 8} rx="40" />
      {blocks.map((b) => (
        <rect key={b.key} className={b.depth > 1 ? "die-block die-block-deep" : "die-block"} x={b.x} y={b.y} width={b.w} height={b.h} rx="10" />
      ))}
      <path className="die-locals" d={die.locals.join("")} />
      <path className="die-buses" d={die.buses.join("")} />
      {die.cells.map((c, i) => (
        <rect key={i} className={c.kind === "latch" ? "die-latch" : "die-nand"} x={c.x} y={c.y} width={c.w} height={c.h} rx={c.kind === "latch" ? Math.min(6, c.h / 4) : Math.min(c.h / 2, c.w / 2)} />
      ))}
      {die.pads.map((p) => (
        <g key={`${p.side}${p.index}`}>
          <path className="die-lead" d={p.lead} />
          <rect className="die-pad" x={p.x - 6} y={p.y - 6} width="28" height="28" rx="5" />
        </g>
      ))}
    </svg>
  );
}
