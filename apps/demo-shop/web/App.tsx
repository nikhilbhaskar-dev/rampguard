import { useState } from 'react';
import { DELIVERY_FEE, products, type Product } from '../shared/shop.js';
import { Checkout } from './Checkout.js';
import { Counter } from './Counter.js';
import { Shelf } from './Shelf.js';
import { useBrowserFlag, useShopState } from './use-shop.js';

const [firstProduct, , thirdProduct] = products;

export function App() {
  const { state, shopIsDown } = useShopState();
  const [shopper, setShopper] = useState(17);
  const [product, setProduct] = useState<Product | undefined>(thirdProduct ?? firstProduct);
  const freeDelivery = useBrowserFlag('free-delivery', shopper);
  const isNew = state?.crowd[shopper - 1] === '1';
  if (!product) return null;

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <main className="px-4 py-6 sm:px-10 sm:py-10">
        <header className="flex flex-wrap items-baseline justify-between gap-x-6">
          <h1 className="text-peacock text-6xl leading-none font-extrabold sm:text-7xl">Dabba</h1>
          <p className={freeDelivery ? 'bg-marigold rounded-lg px-3 py-1 font-semibold' : ''}>
            {freeDelivery ? 'Delivery is free today' : `Delivery is ₹${String(DELIVERY_FEE)}`}
          </p>
        </header>

        <div className="mt-10">
          <Shelf selected={product} onSelect={setProduct} />
        </div>

        <p className="mt-6">{product.holds}.</p>
        <section aria-label="Checkout" className="mt-4 min-h-64 rounded-xl bg-white p-6 sm:p-8">
          {/* The key starts a fresh checkout when the shopper, or their version of it, changes. */}
          <Checkout
            key={`${String(shopper)}-${String(isNew)}`}
            product={product}
            shopper={shopper}
            isNew={isNew}
            freeDelivery={freeDelivery}
          />
        </section>
      </main>
      <Counter state={state} shopIsDown={shopIsDown} shopper={shopper} onShopper={setShopper} />
    </div>
  );
}
