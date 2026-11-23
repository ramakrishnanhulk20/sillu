import chipData from "@/data/chips.json";
import { buildDie, type ChipData } from "@/lib/die";

const chips = chipData.chips as ChipData[];
// The last of the reference chips is the computer the whole course builds up to.
const top = chips.reduce((a, b) => (b.lesson > a.lesson ? b : a));
const die = buildDie(chips, top.id);

const PULSES = 12;
const pulses = Array.from({ length: Math.min(PULSES, die.buses.length) }, (_, i) => die.buses[Math.floor((i * die.buses.length) / PULSES)]!);

const etched = `${top.name.toUpperCase()}  ·  CIRCUIT ${top.id}  ·  ${top.gateCount} GATES  ·  X LAYER ${chipData.chainId}`;

const corner = (x: number, y: number, dx: number, dy: number) => `M${x} ${y + dy * 22}V${y}H${x + dx * 22}`;

/**
 * The Sillu-4 computer drawn as a die. Rendered on the server from the saved netlists, so it is
 * in the first HTML the browser gets. A second, lighter layer carries everything that animates,
 * which keeps the browser from repainting a thousand paths on every frame.
 */
export function Die() {
  const blocks = [...die.blocks].sort((a, b) => a.depth - b.depth);
  return (
    <div className="die-stage">
      <div className="die-tilt">
        <div className="die-glow" />
        <div className="die-under" />
        <div className="die-under" />
        <div className="die-under" />
        <div className="die-under" />
        <svg
          className="die-svg"
          viewBox={`0 0 ${die.size} ${die.size}`}
          role="img"
          aria-label={`${top.name}, circuit ${top.id} on the Sillu processor: ${top.gateCount} gates in ${die.blocks.filter((b) => b.depth === 1).length} reused chips`}
        >
          <defs>
            <radialGradient id="die-sheen" cx="0.22" cy="0.82" r="0.9">
              <stop offset="0" stopColor="#ffffff" stopOpacity="0.07" />
              <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect x="0" y="0" width={die.size} height={die.size} rx="10" fill="#0e0e10" stroke="#3a3a3e" />
          <rect x="0" y="0" width={die.size} height={die.size} rx="10" fill="url(#die-sheen)" />
          <rect x="52" y="52" width={die.size - 104} height={die.size - 104} rx="4" fill="none" stroke="#26262a" />
          <rect x="60" y="60" width={die.size - 120} height={die.size - 120} rx="3" fill="none" stroke="#6b3d12" strokeOpacity="0.5" strokeWidth="0.75" />
          <path
            d={[corner(14, 14, 1, 1), corner(die.size - 14, 14, -1, 1), corner(14, die.size - 14, 1, -1), corner(die.size - 14, die.size - 14, -1, -1)].join("")}
            fill="none"
            stroke="#8a8a8a"
            strokeOpacity="0.6"
          />

          {blocks.map((b) => (
            <g key={b.key} className="die-block-group">
              <title>{`${b.name}: lesson ${b.lesson}, ${b.gates} gates`}</title>
              <rect className={b.depth > 1 ? "die-block die-block-deep" : "die-block"} x={b.x} y={b.y} width={b.w} height={b.h} rx="2" />
              {b.labelled ? (
                <text className="die-block-label" x={b.x + 8} y={b.y + 16}>
                  {b.name}
                </text>
              ) : null}
            </g>
          ))}

          <path className="die-locals" d={die.locals.join("")} />
          <path className="die-buses-glow" d={die.buses.join("")} />
          <path className="die-buses" d={die.buses.join("")} />

          {die.cells.map((c, i) => (
            <rect key={i} className={c.kind === "latch" ? "die-latch" : "die-nand"} x={c.x} y={c.y} width={c.w} height={c.h} rx={c.kind === "latch" ? 1 : Math.min(3, c.h / 2)} />
          ))}

          {die.pads.map((p) => (
            <g key={`${p.side}${p.index}`}>
              <path className="die-lead" d={p.lead} />
              <rect className="die-pad" x={p.x} y={p.y} width="16" height="16" rx="1.5" />
            </g>
          ))}

          <text className="die-etch" x={die.size / 2} y={die.size - 24} textAnchor="middle">
            {etched}
          </text>
        </svg>

        <svg className="die-svg die-live" viewBox={`0 0 ${die.size} ${die.size}`} aria-hidden="true">
          <defs>
            <linearGradient id="die-sweep-band" x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#f2b36b" stopOpacity="0" />
              <stop offset="0.5" stopColor="#f2b36b" stopOpacity="0.5" />
              <stop offset="1" stopColor="#f2b36b" stopOpacity="0" />
            </linearGradient>
            <clipPath id="die-slab">
              <rect x="0" y="0" width={die.size} height={die.size} rx="10" />
            </clipPath>
          </defs>
          {pulses.map((d, i) => (
            <path key={i} className="die-pulse" d={d} pathLength={100} style={{ animationDelay: `${i * 300}ms` }} />
          ))}
          <g clipPath="url(#die-slab)">
            <g transform={`rotate(20 ${die.size / 2} ${die.size / 2})`}>
              <rect className="die-sweep" x="0" y="-300" width="350" height={die.size + 600} fill="url(#die-sweep-band)" />
            </g>
          </g>
        </svg>
      </div>
    </div>
  );
}
