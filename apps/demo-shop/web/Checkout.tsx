import { useState } from 'react';
import { DELIVERY_FEE, type Order, type Product } from '../shared/shop.js';

interface Props {
  product: Product;
  shopper: number;
  isNew: boolean;
  freeDelivery: boolean;
}

const ADDRESS = '14 Civil Lines, Roorkee';
const DELIVERY = 'Tomorrow, before lunch';

const buttonStyle =
  'min-h-12 cursor-pointer rounded-lg px-6 font-semibold transition-colors disabled:cursor-wait disabled:opacity-60';

/** Shows the old three-step checkout or the new single-step one. The flag decides which. */
export function Checkout({ product, shopper, isNew, freeDelivery }: Props) {
  const [step, setStep] = useState(0);
  const [result, setResult] = useState<Order | 'crashed' | 'failed'>();
  const [isSending, setIsSending] = useState(false);
  const total = product.price + (freeDelivery ? 0 : DELIVERY_FEE);

  const placeOrder = async (): Promise<void> => {
    setIsSending(true);
    try {
      const response = await fetch('/shop/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shopper, productId: product.id }),
      });
      if (response.status === 500) setResult('crashed');
      else if (!response.ok) throw new Error('Order refused');
      else setResult((await response.json()) as Order);
    } catch {
      setResult('failed');
    } finally {
      setIsSending(false);
    }
  };

  if (typeof result === 'object') {
    return (
      <div role="status">
        <h2 className="text-3xl font-bold">Order {result.number} is placed</h2>
        <p className="mt-1">
          Pay ₹{result.total} when it arrives. Ordered with the {result.checkout} checkout.
        </p>
        <button
          type="button"
          className={`${buttonStyle} bg-ink hover:bg-peacock mt-5 text-white`}
          onClick={() => {
            setResult(undefined);
            setStep(0);
          }}
        >
          Order another
        </button>
      </div>
    );
  }

  const failure = result !== undefined && (
    <p role="alert" className="text-rani mt-3 font-semibold">
      {result === 'crashed'
        ? 'The checkout crashed, so your order was not placed. That is the bug you switched on.'
        : 'The order was not placed. Check that the shop server is running, then try again.'}
    </p>
  );

  if (isNew) {
    return (
      <div>
        <h2 className="text-3xl font-bold">Your usual details, one tap</h2>
        <p className="mt-1">
          {product.name} to {ADDRESS}. {DELIVERY}, pay on delivery.
        </p>
        <button
          type="button"
          disabled={isSending}
          onClick={() => void placeOrder()}
          className={`${buttonStyle} bg-rani mt-5 w-full py-3 text-xl text-white hover:brightness-90 sm:w-auto`}
        >
          Order now for ₹{total}
        </button>
        {failure}
      </div>
    );
  }

  const steps = [
    { title: 'Address', question: 'Where should it go?', answer: ADDRESS, action: 'Use this address' },
    { title: 'Delivery', question: 'When should it arrive?', answer: DELIVERY, action: 'Use this time' },
    {
      title: 'Confirm',
      question: 'Is everything right?',
      answer: `${product.name} for ₹${String(total)}, pay on delivery`,
      action: 'Place order',
    },
  ];
  const current = steps[step];
  if (!current) return null;
  const isLast = step === steps.length - 1;

  return (
    <div>
      <ol className="mb-4 flex gap-2">
        {steps.map((item, index) => (
          <li
            key={item.title}
            aria-current={index === step ? 'step' : undefined}
            className={`flex-1 border-t-4 pt-1 text-base ${index <= step ? 'border-peacock font-semibold' : 'border-steel-dark'}`}
          >
            {index + 1}. {item.title}
          </li>
        ))}
      </ol>
      <h2 className="text-3xl font-bold">{current.question}</h2>
      <p className="mt-1">{current.answer}</p>
      <div className="mt-5 flex gap-3">
        <button
          type="button"
          disabled={isSending}
          onClick={() => {
            if (isLast) void placeOrder();
            else setStep(step + 1);
          }}
          className={`${buttonStyle} bg-peacock hover:bg-ink text-white`}
        >
          {current.action}
        </button>
        {step > 0 && (
          <button
            type="button"
            onClick={() => {
              setStep(step - 1);
            }}
            className={`${buttonStyle} hover:bg-steel`}
          >
            Back
          </button>
        )}
      </div>
      {failure}
    </div>
  );
}
