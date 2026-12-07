import { Mark } from "@/components/Mark";
import { Die } from "@/components/hero/Die";

/**
 * The header picture of Sillu's X account, 1500 by 500: the social card's die, type and copper, laid
 * out for a strip. X sets the round profile picture over the bottom-left corner, so the words start
 * well to the right of it. Shown on /lab/banner/ and photographed by scripts/make-card.mjs.
 */
export function XBanner() {
  return (
    <div className="banner-frame" id="x-banner">
      <Die />
      <div className="hero-scrim" />
      <div className="banner-copy">
        <p className="label card-eyebrow">
          <span>A chip school on TapeOut</span>
          <span className="card-zh">TapeOut 上的芯片学校</span>
        </p>
        <p className="banner-title">Sillu</p>
        <p className="banner-sentence">
          Design <em>real chips</em>, from one gate to a working computer.
        </p>
        <p className="banner-site">
          <Mark />
          sillu.dev
        </p>
      </div>
      <svg className="card-grain" aria-hidden="true">
        <filter id="banner-grain-noise">
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter="url(#banner-grain-noise)" />
      </svg>
    </div>
  );
}
