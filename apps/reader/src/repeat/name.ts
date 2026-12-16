import type { CountedItem } from '../content/repeat.js';
import type { Messages } from '../i18n/en.js';

// The `{verse}` part of the repeat counter's names and announcements (#124
// design 7, #190 ADR 0040 D1): a counted verse or a counted section.

/** First-strong isolate and pop (U+2068, U+2069): a label inside a name keeps its own order. */
const FSI = String.fromCharCode(0x2068);
const PDI = String.fromCharCode(0x2069);

export type Format = (
  template: string,
  values?: Readonly<Record<string, string | number>>,
) => string;

/**
 * Line breaks with the spaces around them, collapsed to one space. Only for
 * short, bounded strings (labels: at most 80 characters): the pattern
 * backtracks on a long run of spaces (security M1).
 */
function collapseShort(value: string): string {
  return value.replace(/\s*[\r\n]+\s*/g, ' ');
}

/**
 * The `{verse}` text of a verse (#124 design 7): its own label in an
 * isolate, else "verse n" (its order among the page's verses).
 */
export function verseName(
  label: string | undefined,
  verseNumber: number,
  t: Messages,
  format: Format,
): string {
  if (label !== undefined) return `${FSI}${collapseShort(label)}${PDI}`;
  return format(t.repeatVerseN, { n: verseNumber });
}

/**
 * The `{verse}` text of a counted item. A verse: `verseName`. A section
 * (ADR 0040 D1): its label, else its first non-blank heading (cleaned and
 * cut once, in the table: security S7), each in an isolate, else
 * "section n" (an integer only).
 */
export function countedName(item: CountedItem, t: Messages, format: Format): string {
  if (item.kind === 'verse') return verseName(item.label, item.number, t, format);
  if (item.label !== undefined) return `${FSI}${collapseShort(item.label)}${PDI}`;
  if (item.heading !== undefined) return `${FSI}${item.heading}${PDI}`;
  return format(t.repeatSectionN, { n: item.number });
}
