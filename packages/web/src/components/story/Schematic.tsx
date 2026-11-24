"use client";

import type { KeyboardEvent } from "react";
import type { SchemNode, Schematic as Layout } from "@/lib/schematic.ts";

function nandPath(n: SchemNode): string {
  const flat = n.w * 0.45;
  const r = n.h / 2;
  return `M${n.x} ${n.y}H${n.x + flat}A${r} ${r} 0 0 1 ${n.x + flat} ${n.y + n.h}H${n.x}Z`;
}

/**
 * One chip drawn as a schematic with its wires lit by the values they carry. The inputs are
 * switches the reader can press; everything downstream is whatever the simulator worked out.
 */
export function Schematic({
  layout,
  signals,
  inputLabels,
  outputLabels,
  onToggle,
  fixedInputs = [],
  label,
}: {
  layout: Layout;
  signals: ArrayLike<number>;
  inputLabels: string[];
  outputLabels: string[];
  onToggle?: (index: number) => void;
  /** Inputs the reader cannot press here, for example a reset that has its own button. */
  fixedInputs?: number[];
  label: string;
}) {
  const high = (signal: number) => signals[signal] === 1;
  const press = (index: number) => (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onToggle?.(index);
    }
  };

  return (
    <svg className="schem" viewBox={`0 0 ${layout.width} ${layout.height}`} role="group" aria-label={label}>
      {layout.wires.map((w) => (
        <path key={w.key} className={high(w.signal) ? "schem-wire is-high" : "schem-wire"} d={w.d} pathLength={1} />
      ))}

      {layout.nodes.map((n) => {
        const lit = high(n.signal);
        if (n.kind === "nand") {
          return (
            <g key={n.key} className={lit ? "schem-gate is-high" : "schem-gate"}>
              <path d={nandPath(n)} />
              <circle cx={n.x + n.w * 0.45 + n.h / 2 + 4} cy={n.y + n.h / 2} r="4" />
            </g>
          );
        }
        if (n.kind === "latch") {
          return (
            <g key={n.key} className={lit ? "schem-latch is-high" : "schem-latch"}>
              <rect x={n.x} y={n.y} width={n.w} height={n.h} rx="3" />
              <rect className="schem-latch-bit" x={n.x + 10} y={n.y + 10} width={n.w - 20} height={n.h - 20} rx="1.5" />
            </g>
          );
        }
        return (
          <g key={n.key} className="schem-block">
            <rect x={n.x} y={n.y} width={n.w} height={n.h} rx="4" />
            <text x={n.x + n.w / 2} y={n.y + n.h / 2 + 3.5} textAnchor="middle">
              {n.label}
            </text>
          </g>
        );
      })}

      {layout.ins.map((p) => {
        const on = high(p.signal);
        const fixed = fixedInputs.includes(p.index) || onToggle === undefined;
        const name = inputLabels[p.index] ?? `in ${p.index}`;
        return (
          <g
            key={`i${p.index}`}
            className={`schem-switch${on ? " is-high" : ""}${fixed ? " is-fixed" : ""}`}
            {...(fixed
              ? {}
              : { role: "switch", "aria-checked": on, "aria-label": name, tabIndex: 0, onClick: () => onToggle?.(p.index), onKeyDown: press(p.index) })}
          >
            {/* The press area: wider and taller than the circle, and short of the next switch 40 away. */}
            {fixed ? null : <rect className="schem-hit" x={p.x - 62} y={p.y - 18} width="78" height="36" />}
            <text className="schem-label" x={p.x - 22} y={p.y + 4} textAnchor="end">
              {name}
            </text>
            <circle cx={p.x} cy={p.y} r="13" />
            <text className="schem-value" x={p.x} y={p.y + 4} textAnchor="middle">
              {on ? "1" : "0"}
            </text>
          </g>
        );
      })}

      {layout.outs.map((p) => {
        const on = high(p.signal);
        return (
          <g key={`o${p.index}`} className={on ? "schem-lamp is-high" : "schem-lamp"}>
            <circle cx={p.x} cy={p.y} r="12" />
            <text className="schem-value" x={p.x} y={p.y + 4} textAnchor="middle">
              {on ? "1" : "0"}
            </text>
            <text className="schem-label" x={p.x + 22} y={p.y + 4}>
              {outputLabels[p.index] ?? `out ${p.index}`}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
