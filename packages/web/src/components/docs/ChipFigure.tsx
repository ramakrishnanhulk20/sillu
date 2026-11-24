import { MiniDie, referenceDie } from "@/components/course/MiniDie";
import data from "@/data/chips.json";

/**
 * A lesson's reference chip, drawn from its netlist as read from X Layer: the same drawing the
 * course page uses, at the size of a figure.
 */
export function ChipFigure({ lesson, children }: { lesson: number; children?: React.ReactNode }) {
  const chip = data.chips.find((c) => c.lesson === lesson);
  const die = referenceDie(lesson);
  if (chip === undefined || die === undefined) throw new Error(`docs: no reference chip for lesson ${lesson}`);
  return (
    <figure className="docs-chip">
      <div className="docs-chip-die">
        <MiniDie die={die} label={`${chip.name}, ${chip.gateCount} gates`} />
      </div>
      <figcaption>
        <span className="docs-chip-id">
          Chip {chip.id} · {chip.gateCount} {chip.gateCount === 1 ? "gate" : "gates"}
        </span>
        <span className="docs-chip-name">{chip.name}</span>
        {children}
      </figcaption>
    </figure>
  );
}
