import { products, type Product } from '../shared/shop.js';
import { Tiffin } from './Tiffin.js';

interface Props {
  selected: Product;
  onSelect: (product: Product) => void;
}

/** All four carriers stand on one shelf, so their real difference, height, is what you compare. */
export function Shelf({ selected, onSelect }: Props) {
  return (
    <fieldset>
      <legend className="sr-only">Choose a tiffin</legend>
      <div className="grid grid-cols-4 items-end">
        {products.map((product) => (
          <label
            key={product.id}
            className="group block cursor-pointer px-1 text-center has-focus-visible:outline-3 has-focus-visible:outline-rani sm:px-4"
          >
            <input
              type="radio"
              name="product"
              aria-label={`${product.name}, ₹${String(product.price)}. ${product.holds}`}
              className="sr-only"
              checked={product.id === selected.id}
              onChange={() => {
                onSelect(product);
              }}
            />
            <span className="mx-auto block max-w-36 transition-transform duration-200 group-has-checked:-translate-y-3">
              <Tiffin tiers={product.tiers} />
            </span>
          </label>
        ))}
      </div>
      <div className="bg-ink h-3 rounded-sm" />
      <div className="grid grid-cols-4 pt-2 text-center" aria-hidden="true">
        {products.map((product) => (
          <button
            key={product.id}
            type="button"
            tabIndex={-1}
            onClick={() => {
              onSelect(product);
            }}
            className={`cursor-pointer rounded-lg py-1 leading-tight ${product.id === selected.id ? 'bg-ink text-white' : ''}`}
          >
            <span className="font-display block text-xl font-bold sm:text-2xl">{product.name}</span>
            <span className="tabular-nums">₹{product.price}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}
