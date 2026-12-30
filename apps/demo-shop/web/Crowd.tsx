import { SHOPPER_COUNT } from '../shared/shop.js';

const COLUMNS = 40;
const SPACING = 10;

interface Props {
  crowd: string;
  failing: readonly number[];
  selected: number;
  onSelect: (shopper: number) => void;
}

/** Every dot is one shopper. Lit dots have the new checkout, and pink dots just had an order fail. */
export function Crowd({ crowd, failing, selected, onSelect }: Props) {
  const failed = new Set(failing);
  const lit = crowd.split('1').length - 1;
  const height = (SHOPPER_COUNT / COLUMNS) * SPACING;
  return (
    <svg
      viewBox={`0 0 ${String(COLUMNS * SPACING)} ${String(height)}`}
      role="img"
      aria-label={`${String(lit)} of ${String(SHOPPER_COUNT)} shoppers have the new checkout. The last order of ${String(failed.size)} failed.`}
      className="block w-full"
      onClick={(event) => {
        const shopper = event.target instanceof SVGElement && event.target.dataset['shopper'];
        if (shopper) onSelect(Number(shopper));
      }}
    >
      {Array.from(crowd, (value, index) => {
        const isSelected = index + 1 === selected;
        return (
          <circle
            key={index}
            data-shopper={index + 1}
            cx={(index % COLUMNS) * SPACING + SPACING / 2}
            cy={Math.floor(index / COLUMNS) * SPACING + SPACING / 2}
            r={3.4}
            strokeWidth={2.4}
            className={`shopper ${failed.has(index + 1) ? 'fill-rani' : value === '1' ? 'fill-marigold' : 'fill-peacock'} ${isSelected ? 'stroke-white' : 'stroke-transparent'}`}
          />
        );
      })}
    </svg>
  );
}
