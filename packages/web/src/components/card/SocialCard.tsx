import { Mark } from "@/components/Mark";
import { Die } from "@/components/hero/Die";

/**
 * The picture a posted link to the site shows, 1200 by 630, built from the hero's own die, type and
 * copper. Shown on /lab/card/ and photographed from there by scripts/make-card.mjs. Nothing on it
 * moves, so the photograph never catches a pulse half drawn.
 */
export function SocialCard() {
  return (
    <div className="card-frame" id="social-card">
      <Die />
      <div className="hero-scrim" />
      <div className="card-copy">
        <p className="label card-eyebrow">
          <span>A chip school on TapeOut</span>
          <span className="card-zh">TapeOut 上的芯片学校</span>
        </p>
        <p className="card-title">Sillu</p>
        <p className="card-sentence">
          Design <em>real chips</em>, from one gate to a working computer.
        </p>
      </div>
      <ul className="card-credits">
        <li>16 lessons</li>
        <li>Graded on X Layer</li>
        <li>Start free, no wallet</li>
      </ul>
      <p className="card-site">
        <Mark />
        sillu.dev
      </p>
      <svg className="card-grain" aria-hidden="true">
        <filter id="card-grain-noise">
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter="url(#card-grain-noise)" />
      </svg>
    </div>
  );
}
