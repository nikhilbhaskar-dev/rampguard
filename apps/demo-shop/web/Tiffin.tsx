import type { Product } from '../shared/shop.js';

const TIER_HEIGHT = 46;
const TOP = 48;
const enamel = ['fill-rani', 'fill-marigold', 'fill-peacock', 'fill-white'];

/** Drawn from its number of tiers, so the drawing always matches the product. */
export function Tiffin({ tiers }: { tiers: Product['tiers'] }) {
  const bottom = TOP + tiers * TIER_HEIGHT;
  return (
    <svg viewBox={`0 0 140 ${String(bottom + 6)}`} className="block w-full" aria-hidden="true">
      {/* The frame that clamps the tiers together, and its handle */}
      <path
        d={`M12 ${String(bottom - 8)} V36 Q12 24 24 24 H116 Q128 24 128 36 V${String(bottom - 8)}`}
        className="stroke-steel-dark fill-none"
        strokeWidth="6"
        strokeLinecap="round"
      />
      <rect x="44" y="8" width="52" height="16" rx="8" className="fill-ink" />
      <path d={`M22 ${String(TOP)} Q22 34 40 34 H100 Q118 34 118 ${String(TOP)} Z`} className="fill-steel-dark" />
      {Array.from({ length: tiers }, (_, index) => {
        const y = TOP + index * TIER_HEIGHT;
        return (
          <g key={index}>
            <rect
              x="20"
              y={y + 2}
              width="100"
              height={TIER_HEIGHT - 4}
              rx="7"
              className={enamel[index]}
            />
            <rect x="16" y={y} width="108" height="7" rx="3.5" className="fill-steel-dark" />
            <rect x="29" y={y + 14} width="6" height={TIER_HEIGHT - 23} rx="3" className="fill-white/50" />
          </g>
        );
      })}
      <rect x="16" y={bottom - 4} width="108" height="8" rx="4" className="fill-ink" />
    </svg>
  );
}
