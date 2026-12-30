import type { FlagEnvironment } from '@rampguard/api/contracts';

/** 1000 basis points is "10%", and 1050 is "10.5%". */
export const formatBps = (bps: number): string => `${String(bps / 100)}%`;

export const formatRate = (rate: number): string => `${(rate * 100).toFixed(1)}%`;

export const formatCount = (count: number, one: string, many = `${one}s`): string =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;

export const formatTime = (value: string | Date): string =>
  new Date(value).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

/** Says in a few words who gets the feature. Rules matter too: at 0%, a rule can still add users. */
export function describeState(environment: FlagEnvironment): string {
  if (environment.rolledBackAt !== null) return 'Rolled back';
  if (!environment.enabled) return 'Off';
  const rules = environment.rules.length > 0 ? ', plus rules' : '';
  return `On for ${formatBps(environment.rolloutBps)}${rules}`;
}
