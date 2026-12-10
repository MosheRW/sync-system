// Page notes in the verse text format (#194, ADR 0038 A1). Pure: no I/O,
// linear scanning with `indexOf`, no regular expression; lookups keyed by
// file text are `Map`s and objects are built with fixed keys (security C6,
// C7). The note-ID shape and every length are the reader's to check (AC13).

/** One entry of a page's `notes`, in the output key order. */
export interface AuthoredNote {
  id: string;
  title: string;
  text: string;
}

/** A well-formed note line, with where its text starts in the trimmed line. */
export interface NoteLine extends AuthoredNote {
  textStart: number;
}

const SEPARATOR = ' | ';

/** Removes spaces and tabs at both ends (the aid's `trimSpaces`). */
function trim(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && isBlank(value.charCodeAt(start))) start++;
  while (end > start && isBlank(value.charCodeAt(end - 1))) end--;
  return value.slice(start, end);
}

function isBlank(code: number): boolean {
  return code === 0x20 || code === 0x09;
}

/**
 * `^<id> <title> | <text>` (Gate 1 Q1) -> its parts, or `null` when the line
 * is not in that shape. `line` is trimmed and starts with `^`. The id runs up
 * to the first space; the title and text are split at the first ` | ` (a
 * later one belongs to the text), and neither may be empty. Values are kept
 * as written; the `^` and the separator are not.
 */
export function parseNoteLine(line: string): NoteLine | null {
  if (line.charAt(0) !== '^') return null;
  const space = line.indexOf(' ', 1);
  if (space <= 1) return null;
  const separator = line.indexOf(SEPARATOR, space);
  if (separator < 0) return null;
  const title = trim(line.slice(space + 1, separator));
  const rawText = line.slice(separator + SEPARATOR.length);
  const text = trim(rawText);
  if (title === '' || text === '') return null;
  let textStart = separator + SEPARATOR.length;
  while (isBlank(line.charCodeAt(textStart))) textStart++;
  return { id: line.slice(1, space), title, text, textStart };
}
