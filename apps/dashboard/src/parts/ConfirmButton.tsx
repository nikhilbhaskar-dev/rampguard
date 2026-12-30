import { useState } from 'react';

interface Props {
  label: string;
  /** Says what will happen. */
  question: string;
  confirmLabel: string;
  isBusy: boolean;
  onConfirm: () => void;
}

/** Asks again, in place, before something that cannot be undone. */
export function ConfirmButton({ label, question, confirmLabel, isBusy, onConfirm }: Props) {
  const [isAsking, setIsAsking] = useState(false);
  if (!isAsking) {
    return (
      <button
        type="button"
        className="button-quiet"
        onClick={() => {
          setIsAsking(true);
        }}
      >
        {label}
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span role="alert">{question}</span>
      <button
        type="button"
        className="button-danger"
        disabled={isBusy}
        onClick={() => {
          setIsAsking(false);
          onConfirm();
        }}
      >
        {confirmLabel}
      </button>
      <button
        type="button"
        autoFocus
        className="button-quiet"
        onClick={() => {
          setIsAsking(false);
        }}
      >
        Cancel
      </button>
    </span>
  );
}
