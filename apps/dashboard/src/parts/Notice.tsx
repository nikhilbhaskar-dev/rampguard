import type { ReactNode } from 'react';

/** A message about something that failed or worked. Always text, never colour alone. */
export function Notice({ kind, children }: { kind: 'error' | 'info'; children: ReactNode }) {
  const style = kind === 'error' ? 'border-barrier text-barrier' : 'border-signal text-ink';
  return (
    <p role={kind === 'error' ? 'alert' : 'status'} className={`border-l-4 bg-white px-3 py-2 ${style}`}>
      {children}
    </p>
  );
}
