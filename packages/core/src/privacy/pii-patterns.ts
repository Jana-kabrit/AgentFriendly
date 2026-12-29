/**
 * Layer 5 — Built-in PII Detection Patterns
 *
 * Applied to text sent to agents when `privacy.enabled` is true. Each pattern needs some
 * structure beyond "a number of this length": masking every 5-digit number or every date
 * would destroy prices, order counts and publication dates.
 *
 * Site owners can add patterns with `privacy.additionalPatterns`.
 */
export interface PiiPattern {
  /** Used in `reveal:<name>` scopes to exempt a delegated agent from this pattern. */
  readonly name: string;
  readonly pattern: RegExp;
  readonly placeholder: string;
  /** Extra check on each match, for rules a regular expression cannot express. */
  readonly isPii?: (match: string) => boolean;
}

/** Order matters: longer digit sequences come first so that shorter patterns do not split them. */
export const BUILT_IN_PII_PATTERNS: readonly PiiPattern[] = [
  {
    // 13 to 19 digits with optional separators, and a valid check digit.
    name: "credit-card",
    pattern: /\b\d(?:[ -]?\d){12,18}\b/g,
    placeholder: "[CREDIT_CARD]",
    isPii: passesLuhnCheck,
  },
  {
    // US Social Security Number in its written form, without the ranges that are never issued.
    name: "ssn",
    pattern: /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g,
    placeholder: "[SSN]",
  },
  {
    // The lookbehind lets a long run of characters be tried only once, not from every position.
    name: "email",
    pattern:
      /(?<![a-zA-Z0-9._%+-])[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}/g,
    placeholder: "[EMAIL]",
  },
  {
    // North American numbers with separators, and international numbers with a "+" prefix.
    name: "phone",
    pattern:
      /(?<![\d+])(?:\+?1[-. ]?)?(?:\(\d{3}\) ?|\d{3}[-. ])\d{3}[-. ]\d{4}(?!\d)|(?<!\d)\+\d(?:[-. ]?\d){7,14}(?!\d)/g,
    placeholder: "[PHONE]",
  },
  {
    name: "ipv4",
    pattern:
      /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.]*\d)/g,
    placeholder: "[IP_ADDRESS]",
  },
  {
    // A date only counts as a date of birth when the text says so.
    name: "date-of-birth",
    pattern:
      /(?<=\b(?:born|dob|d\.o\.b\.|birth ?date|date of birth)(?: on|:| is)? ?)(?:\d{1,2}[/.-]\d{1,2}[/.-](?:19|20)\d{2}|(?:19|20)\d{2}-\d{1,2}-\d{1,2})\b/gi,
    placeholder: "[DATE_OF_BIRTH]",
  },
  {
    // US ZIP code after a state abbreviation, as in a postal address.
    name: "zip-code",
    pattern: /(?<=\b[A-Z]{2} )\d{5}(?:-\d{4})?\b/g,
    placeholder: "[ZIP_CODE]",
  },
];

/** The check digit test that every payment card number passes and 90% of other numbers fail. */
function passesLuhnCheck(candidate: string): boolean {
  const digits = candidate.replace(/\D/g, "");
  let sum = 0;
  for (const [position, digit] of [...digits].reverse().entries()) {
    const value = Number(digit) * (position % 2 === 1 ? 2 : 1);
    sum += value > 9 ? value - 9 : value;
  }
  return sum % 10 === 0;
}
