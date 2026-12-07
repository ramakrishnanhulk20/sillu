import { render } from "pele";

// The widest a drawing may be and still sit in a docs page's column at full size.
const COLUMN = 790;

/**
 * A Mermaid diagram drawn when the site is built, as plain SVG in the page: no script is sent to the
 * reader for it. It is shown at its real size, never shrunk until its labels cannot be read: laid
 * out wide when that fits the page's column, otherwise fitted to the column, otherwise in the
 * renderer's compact layout, and on a narrow screen it scrolls sideways inside its box. Colours come from the site's own tokens (see
 * .pele in globals.css).
 */
export function Mermaid({ chart }: { chart: string }) {
  const source = chart.replaceAll("\\n", "\n");
  const id = `d${hash(source)}`;
  try {
    const wide = render(source, { idPrefix: id });
    // The column-wide layout wraps labels only as far as the column needs, so it is tried before the
    // compact one, which wraps every label to a few words. Some flowcharts ignore the limit and stay
    // wide; those still get the compact layout.
    const fitted = wide.width <= COLUMN ? wide : render(source, { idPrefix: id, maxWidth: COLUMN });
    const drawn = fitted.width <= COLUMN ? fitted : render(source, { idPrefix: id, maxWidth: 320 });
    return <div className="docs-diagram" tabIndex={0} role="group" aria-label="diagram" dangerouslySetInnerHTML={{ __html: drawn.svg }} />;
  } catch {
    // A diagram that will not lay out is shown as its source, which is still readable.
    return <pre className="docs-diagram-source">{source}</pre>;
  }
}

// The same chart always gets the same ids, so a rebuild changes nothing it need not.
function hash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}
