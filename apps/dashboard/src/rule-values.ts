type Value = string | number | boolean;

/**
 * Turns "IN, US, 5, true" into values. Bare numbers and true/false get their own type, because
 * the number 5 and the text "5" do not match each other. Quotes keep something as text.
 * User IDs are always text.
 */
export function parseValues(text: string, attribute: string): Value[] {
  return text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map((part) => {
      const quoted = /^"(.*)"$/.exec(part);
      if (quoted) return quoted[1] ?? '';
      if (attribute === 'id') return part;
      if (part === 'true' || part === 'false') return part === 'true';
      return Number.isNaN(Number(part)) ? part : Number(part);
    });
}

/** The reverse. Quotes any text that would otherwise be read back as another type. */
export function formatValues(values: readonly Value[], attribute: string): string {
  return values
    .map((value) => {
      if (typeof value !== 'string') return String(value);
      return parseValues(value, attribute)[0] === value ? value : `"${value}"`;
    })
    .join(', ');
}
