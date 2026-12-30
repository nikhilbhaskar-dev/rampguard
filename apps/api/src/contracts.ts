import type { Rule } from '@rampguard/evaluator';
import { z } from 'zod';

/** Request shapes, shared with the dashboard. strictObject refuses unknown fields. */

const nameSchema = z.string().trim().min(1).max(100);
const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const roleSchema = z.enum(['owner', 'editor', 'viewer']);
export type Role = z.infer<typeof roleSchema>;

export const environmentKeySchema = z.enum(['development', 'production']);
export type EnvironmentKey = z.infer<typeof environmentKeySchema>;

export const registerSchema = z.strictObject({
  email: emailSchema,
  name: nameSchema,
  password: z.string().min(10).max(200),
});

export const loginSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1).max(200),
});

export const createProjectSchema = z.strictObject({ name: nameSchema });
export const addMemberSchema = z.strictObject({ email: emailSchema, role: roleSchema });
export const changeRoleSchema = z.strictObject({ role: roleSchema });

export const createKeySchema = z.strictObject({
  name: nameSchema,
  kind: z.enum(['server', 'browser']),
});

export const flagKeySchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,62}$/, 'Use lowercase letters, numbers and dashes, up to 63');

const attributeSchema = z.string().min(1).max(100);
const attributeValueSchema = z.union([z.string().max(500), z.number(), z.boolean()]);

const conditionSchema = z.discriminatedUnion('operator', [
  z.strictObject({
    attribute: attributeSchema,
    operator: z.enum(['in', 'not_in']),
    values: z.array(attributeValueSchema).min(1).max(500),
  }),
  z.strictObject({
    attribute: attributeSchema,
    operator: z.enum(['contains', 'starts_with', 'ends_with']),
    value: z.string().min(1).max(500), // every text contains "", so an empty value matches all
  }),
  z.strictObject({
    attribute: attributeSchema,
    operator: z.enum(['greater_than', 'less_than']),
    value: z.number(),
  }),
]);

// `satisfies` makes the build fail if these rules and the evaluator's ever disagree.
export const rulesSchema = z
  .array(
    z.strictObject({
      conditions: z.array(conditionSchema).min(1).max(20),
      enabled: z.boolean(),
    }),
  )
  .max(20) satisfies z.ZodType<readonly Rule[]>;

export const createFlagSchema = z.strictObject({
  key: flagKeySchema,
  name: nameSchema,
  description: z.string().trim().max(1000).default(''),
  browserVisible: z.boolean().default(false),
});

const atLeastOneField = 'Send at least one field to change';

export const updateFlagSchema = z
  .strictObject({
    name: nameSchema.optional(),
    description: z.string().trim().max(1000).optional(),
    browserVisible: z.boolean().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, atLeastOneField);

export const updateFlagConfigSchema = z
  .strictObject({
    /** The version you were looking at. If someone changed the flag since, you get a 409. */
    expectedVersion: z.number().int().min(1),
    enabled: z.boolean().optional(),
    rolloutBps: z.number().int().min(0).max(10_000).optional(),
    rules: rulesSchema.optional(),
  })
  .refine((body) => Object.keys(body).length > 1, atLeastOneField);

export const evaluateRequestSchema = z.strictObject({
  user: z.strictObject({
    id: z.string().max(200).optional(),
    attributes: z.record(attributeSchema, attributeValueSchema).optional(),
  }),
});

export const eventBatchSchema = z.strictObject({
  events: z
    .array(
      z.strictObject({
        id: z.uuid(),
        type: z.enum(['exposure', 'success', 'error']),
        flagKey: flagKeySchema,
        flagVersion: z.number().int().min(1).max(2_147_483_647),
        userId: z.string().min(1).max(200),
        enabled: z.boolean(),
        reason: z.enum(['ROLLOUT', 'RULE_MATCH', 'FLAG_OFF']).optional(),
        occurredAt: z.iso.datetime(),
      }),
    )
    .min(1)
    .max(500),
});

export const rollbackPolicySchema = z.strictObject({
  enabled: z.boolean(),
  windowMinutes: z.number().int().min(1).max(1440),
  minUsersPerGroup: z.number().int().min(20).max(100_000),
  minIncreaseBps: z.number().int().min(100).max(10_000),
});

export const metricsQuerySchema = z.object({
  minutes: z.coerce.number().int().min(5).max(1440).default(15),
});

export const auditQuerySchema = z.object({
  before: z.string().regex(/^\d{1,18}$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/** Reply shapes the dashboard reads. Dates are text by the time they arrive. */

export type RollbackPolicy = z.infer<typeof rollbackPolicySchema>;
export type FlagRules = z.infer<typeof rulesSchema>;

export interface FlagEnvironment {
  enabled: boolean;
  rolloutBps: number;
  rules: FlagRules;
  version: number;
  updatedAt: string;
  policy: RollbackPolicy;
  /** Set while the flag is off because Rampguard switched it off. */
  rolledBackAt: string | null;
}

export interface Flag {
  key: string;
  name: string;
  description: string;
  browserVisible: boolean;
  createdAt: string | Date;
  environments: Record<EnvironmentKey, FlagEnvironment>;
}

export interface Metrics {
  now: string;
  bucketSeconds: number;
  /** Exactly what the rollback checker compares: the current version, within the policy window. */
  comparison: {
    usersOn: number;
    errorsOn: number;
    usersOff: number;
    errorsOff: number;
    rateOn: number;
    rateOff: number;
    zScore: number;
    hasEnoughUsers: boolean;
  };
  reach: { on: number; total: number };
  browser: { users: number; withErrors: number };
  series: {
    at: string | Date;
    usersOn: number;
    errorsOn: number;
    usersOff: number;
    errorsOff: number;
  }[];
}

export interface RollbackRecord {
  id: string;
  reason: string;
  configVersion: number;
  createdAt: string | Date;
  usersOn: number;
  errorsOn: number;
  usersOff: number;
  errorsOff: number;
  zScore: number;
}
