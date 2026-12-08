import { useEffect, useState } from 'react';
import './prism.css';

// Soft-violet cut crystal. Geometry is shared by the compact brand mark and
// the boot sequence; colours come from CSS variables so each site theme gets
// its own contrast-balanced ramp without a second SVG.
type Facet = {
  main: string;
  shade: string;
  dx: number;
  dy: number;
  delay: string;
};

const FACETS: Facet[] = [
  { main: '169.3,60 100,20 100,62', shade: '169.3,60 100,62 132.9,81', dx: 34, dy: -34, delay: '.42s' },
  { main: '100,20 30.7,60 67.1,81', shade: '100,20 67.1,81 100,62', dx: -34, dy: -34, delay: '.60s' },
  { main: '30.7,60 30.7,140 67.1,119', shade: '30.7,60 67.1,119 67.1,81', dx: -38, dy: 0, delay: '.78s' },
  { main: '30.7,140 100,180 100,138', shade: '30.7,140 100,138 67.1,119', dx: -30, dy: 34, delay: '.96s' },
  { main: '100,180 169.3,140 132.9,119', shade: '100,180 132.9,119 100,138', dx: 30, dy: 34, delay: '1.14s' },
  { main: '169.3,140 169.3,60 132.9,81', shade: '169.3,140 132.9,81 132.9,119', dx: 38, dy: 0, delay: '1.32s' },
];

const OUTLINE = '169.3,60 100,20 30.7,60 30.7,140 100,180 169.3,140';
const TABLE = '132.9,81 100,62 67.1,81 67.1,119 100,138 132.9,119';

function Gem({ animated = false }: { animated?: boolean }) {
  const cls = animated ? 'prism-gem prism-gem--boot' : 'prism-gem';
  return (
    <svg className={cls} viewBox="0 0 200 200" aria-hidden="true" focusable="false">
      {animated && (
        <>
          <line className="prism-beam" x1="100" y1="4" x2="100" y2="100" strokeWidth="2.5" strokeDasharray="100" strokeDashoffset="100" strokeLinecap="round" />
          <circle className="prism-spark" cx="100" cy="4" r="3.2" />
          <circle className="prism-ring" cx="100" cy="100" r="8" fill="none" strokeWidth="1.5" opacity="0" />
          <circle className="prism-glow" cx="100" cy="100" r="78" opacity="0" />
        </>
      )}

      <g className={animated ? 'prism-spin' : undefined}>
        {animated && (
          <circle className="prism-orbit" cx="100" cy="100" r="94" fill="none" strokeWidth="1.2" strokeDasharray="14 266" strokeDashoffset="280" opacity="0" strokeLinecap="round" />
        )}
        {FACETS.map((facet, index) => (
          <g
            key={index}
            className={animated ? 'prism-facet' : undefined}
            style={animated ? ({ '--dx': `${facet.dx}px`, '--dy': `${facet.dy}px`, '--d': facet.delay } as React.CSSProperties) : undefined}
          >
            <polygon points={facet.main} fill={`var(--prism-f${index})`} />
            <polygon points={facet.shade} fill={`var(--prism-f${index})`} opacity=".58" />
          </g>
        ))}
        <polygon className={animated ? 'prism-table' : undefined} points={TABLE} fill="var(--prism-table)" />
        {animated && (
          <g className="prism-spec" opacity="0">
            <polygon points="100,62 67.1,81 100,100" fill="var(--prism-spec)" opacity=".34" />
            <polygon points="132.9,81 100,62 100,72 126,89" fill="var(--prism-spec)" opacity=".2" />
          </g>
        )}
        <g className="prism-edges" fill="none" stroke="var(--prism-edge)" strokeWidth="1">
          <polygon points={OUTLINE} />
          <polygon points={TABLE} />
        </g>
      </g>
    </svg>
  );
}

export function PrismLogo({ className = '' }: { className?: string }) {
  return (
    <span className={`prism-brand ${className}`.trim()}>
      <span className="prism-brand__mark"><Gem /></span>
      <span className="prism-brand__word">Prism<span>.</span></span>
    </span>
  );
}

const BOOT_MS = 4400;

// Plays once on a full page load, then removes itself. It never intercepts
// pointer events, and it is skipped entirely when reduced motion is requested.
export function PrismBoot() {
  const [visible, setVisible] = useState(() => {
    try {
      return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return true;
    }
  });

  useEffect(() => {
    if (!visible) return;
    const timer = window.setTimeout(() => setVisible(false), BOOT_MS + 120);
    return () => window.clearTimeout(timer);
  }, [visible]);

  if (!visible) return null;

  return (
    <div className="prism-boot" aria-hidden="true">
      <div className="prism-boot__inner">
        <Gem animated />
        <div className="prism-boot__word">PRISM</div>
        <div className="prism-boot__tag">one market, many angles</div>
      </div>
    </div>
  );
}
