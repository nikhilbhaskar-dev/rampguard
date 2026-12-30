export type AttributeValue = string | number | boolean;

export interface User {
  readonly id?: string | undefined;
  readonly attributes?: Readonly<Record<string, AttributeValue>> | undefined;
}

/**
 * One test against one user attribute.
 * The attribute name "id" always means the user's ID.
 */
export type Condition =
  | {
      readonly attribute: string;
      readonly operator: 'in' | 'not_in';
      readonly values: readonly AttributeValue[];
    }
  | {
      readonly attribute: string;
      readonly operator: 'contains' | 'starts_with' | 'ends_with';
      readonly value: string;
    }
  | {
      readonly attribute: string;
      readonly operator: 'greater_than' | 'less_than';
      readonly value: number;
    };

/** Matches when every condition is true. */
export interface Rule {
  readonly conditions: readonly Condition[];
  readonly enabled: boolean;
}

export interface FlagConfig {
  readonly key: string;
  readonly salt: string;
  readonly enabled: boolean;
  /** Basis points, 0 to 10000. 10% is 1000. */
  readonly rolloutBps: number;
  /** Checked top to bottom. The first match wins. */
  readonly rules: readonly Rule[];
}

export type Reason = 'FLAG_NOT_FOUND' | 'FLAG_OFF' | 'RULE_MATCH' | 'NO_USER_ID' | 'ROLLOUT';

export interface Decision {
  readonly enabled: boolean;
  readonly reason: Reason;
}

/** Everything a server SDK needs to decide locally. Contains rules, so never send it to browsers. */
export interface FlagSnapshot {
  /** Goes up on every change, so an SDK can ignore a snapshot older than the one it has. */
  readonly revision: number;
  readonly flags: readonly (FlagConfig & { readonly version: number })[];
}

/** What browsers receive: answers for one user, and nothing about how they were reached. */
export interface BrowserFlags {
  readonly revision: number;
  readonly flags: Readonly<Record<string, { readonly enabled: boolean; readonly version: number }>>;
}
