import type { FlagEnvironment, FlagRules } from '@rampguard/api/contracts';
import { useState } from 'react';
import { callApi, useAction } from '../api.js';
import { formatValues, parseValues } from '../rule-values.js';
import { Notice } from './Notice.js';

type Condition = FlagRules[number]['conditions'][number];
type Operator = Condition['operator'];

/** Everything as text while typing, so half-finished input such as "5." is never rewritten. */
interface DraftCondition {
  attribute: string;
  operator: Operator;
  text: string;
}
interface DraftRule {
  enabled: boolean;
  conditions: DraftCondition[];
}

const operatorNames: Record<Operator, string> = {
  in: 'is one of',
  not_in: 'is none of',
  contains: 'contains',
  starts_with: 'starts with',
  ends_with: 'ends with',
  greater_than: 'is greater than',
  less_than: 'is less than',
};

const toText = (condition: Condition): string =>
  'values' in condition
    ? formatValues(condition.values, condition.attribute)
    : String(condition.value);

const toDraft = (rules: FlagRules): DraftRule[] =>
  rules.map((rule) => ({
    enabled: rule.enabled,
    conditions: rule.conditions.map((condition) => ({
      attribute: condition.attribute,
      operator: condition.operator,
      text: toText(condition),
    })),
  }));

function fromDraft({ attribute: rawAttribute, operator, text }: DraftCondition): Condition {
  const attribute = rawAttribute.trim();
  switch (operator) {
    case 'in':
    case 'not_in':
      return { attribute, operator, values: parseValues(text, attribute) };
    case 'greater_than':
    case 'less_than':
      return { attribute, operator, value: Number(text) };
    default:
      return { attribute, operator, value: text };
  }
}

const emptyCondition: DraftCondition = { attribute: '', operator: 'in', text: '' };

interface Props {
  environment: FlagEnvironment;
  path: string;
  canEdit: boolean;
  onSaved: () => void;
}

export function RulesEditor({ environment, path, canEdit, onSaved }: Props) {
  const [draft, setDraft] = useState<{ rules: DraftRule[]; version: number }>();
  const { isBusy, error, run } = useAction();

  const change = (rules: DraftRule[]): void => {
    setDraft({ rules, version: draft?.version ?? environment.version });
  };

  return (
    <section aria-labelledby="rules-heading" className="rounded-lg bg-white p-5 sm:p-7">
      <h2 id="rules-heading" className="text-2xl">
        Targeting rules
      </h2>
      <p className="mt-1 max-w-prose">
        Checked from top to bottom, before the percentage. The first match decides. Use the attribute
        &ldquo;id&rdquo; for a user ID.
      </p>

      {!draft ? (
        <>
          {environment.rules.length === 0 ? (
            <p className="text-muted mt-3">No rules. The percentage decides for everyone.</p>
          ) : (
            <ol className="mt-3 list-decimal space-y-2 pl-5">
              {environment.rules.map((rule, index) => (
                <li key={index}>
                  If{' '}
                  {rule.conditions
                    .map((c) => `${c.attribute} ${operatorNames[c.operator]} ${toText(c)}`)
                    .join(' and ')}
                  , turn it <strong>{rule.enabled ? 'on' : 'off'}</strong>.
                </li>
              ))}
            </ol>
          )}
          {canEdit && (
            <button
              type="button"
              className="button-quiet mt-4"
              onClick={() => {
                const rules = toDraft(environment.rules);
                change(rules.length > 0 ? rules : [{ enabled: true, conditions: [emptyCondition] }]);
              }}
            >
              {environment.rules.length === 0 ? 'Add a rule' : 'Edit rules'}
            </button>
          )}
        </>
      ) : (
        <form
          className="mt-3 grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const rules = draft.rules.map((rule) => ({
                enabled: rule.enabled,
                conditions: rule.conditions.map(fromDraft),
              }));
              await callApi('PATCH', path, { expectedVersion: draft.version, rules });
              setDraft(undefined);
              onSaved();
            });
          }}
        >
          {draft.rules.map((rule, ruleIndex) => {
            const changeRule = (next: DraftRule): void => {
              change(draft.rules.with(ruleIndex, next));
            };
            return (
              <fieldset key={ruleIndex} className="border-line grid gap-3 rounded-md border p-4">
                <legend className="px-1 font-bold">Rule {ruleIndex + 1}</legend>
                {rule.conditions.map((condition, index) => {
                  const changeCondition = (next: Partial<DraftCondition>): void => {
                    const conditions = rule.conditions.with(index, { ...condition, ...next });
                    changeRule({ ...rule, conditions });
                  };
                  const isNumber = condition.operator.endsWith('_than');
                  const isList = condition.operator.endsWith('in');
                  return (
                    <div key={index} className="grid grid-cols-[1fr_auto] gap-2">
                      <input
                        required
                        maxLength={100}
                        aria-label="Attribute"
                        placeholder="country"
                        className="field min-w-0"
                        value={condition.attribute}
                        onChange={(event) => {
                          changeCondition({ attribute: event.target.value });
                        }}
                      />
                      <select
                        aria-label="Comparison"
                        className="field"
                        value={condition.operator}
                        onChange={(event) => {
                          changeCondition({ operator: event.target.value as Operator });
                        }}
                      >
                        {Object.entries(operatorNames).map(([value, name]) => (
                          <option key={value} value={value}>
                            {name}
                          </option>
                        ))}
                      </select>
                      <input
                        required
                        type={isNumber ? 'number' : 'text'}
                        step="any"
                        aria-label={isList ? 'Values, separated by commas' : 'Value'}
                        placeholder={isList ? 'IN, US' : ''}
                        className="field min-w-0"
                        value={condition.text}
                        onChange={(event) => {
                          changeCondition({ text: event.target.value });
                        }}
                      />
                      <button
                        type="button"
                        className="button-quiet"
                        disabled={rule.conditions.length === 1}
                        onClick={() => {
                          changeRule({ ...rule, conditions: rule.conditions.toSpliced(index, 1) });
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  );
                })}
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    className="button-quiet"
                    onClick={() => {
                      changeRule({ ...rule, conditions: [...rule.conditions, emptyCondition] });
                    }}
                  >
                    Add condition
                  </button>
                  <label className="flex items-center gap-2">
                    Then turn it
                    <select
                      className="field"
                      value={rule.enabled ? 'on' : 'off'}
                      onChange={(event) => {
                        changeRule({ ...rule, enabled: event.target.value === 'on' });
                      }}
                    >
                      <option value="on">on</option>
                      <option value="off">off</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    className="link min-h-11 cursor-pointer"
                    onClick={() => {
                      change(draft.rules.toSpliced(ruleIndex, 1));
                    }}
                  >
                    Delete rule {ruleIndex + 1}
                  </button>
                </div>
              </fieldset>
            );
          })}
          <p className="text-muted">
            In lists, 5 is a number and &ldquo;5&rdquo; in quotes is text. They do not match each other.
          </p>
          <div className="flex flex-wrap gap-3">
            <button type="submit" className="button" disabled={isBusy}>
              Save rules
            </button>
            <button
              type="button"
              className="button-quiet"
              onClick={() => {
                change([...draft.rules, { enabled: true, conditions: [emptyCondition] }]);
              }}
            >
              Add another rule
            </button>
            <button
              type="button"
              className="button-quiet"
              onClick={() => {
                setDraft(undefined);
              }}
            >
              Discard
            </button>
          </div>
          {error && <Notice kind="error">{error}</Notice>}
        </form>
      )}
    </section>
  );
}
