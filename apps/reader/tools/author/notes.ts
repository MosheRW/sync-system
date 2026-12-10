// Page notes in the verse text format (#194, ADR 0038 A1). Pure: no I/O,
// linear scanning with `indexOf`, no regular expression; lookups keyed by
// file text are `Map`s and objects are built with fixed keys (security C6,
// C7). The note-ID shape and every length are the reader's to check (AC13).

import { parseInline } from '../../src/content/inline.js';
import { pageNoteIds } from '../../src/content/notes.js';
import { truncate } from '../../src/content/quote.js';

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

/** A note id with its input line: a declared note or a marker in a block. */
export interface NoteMention {
  id: string;
  line: number;
}

/** What the page-end checks read: the page's notes and markers, in file order. */
export interface PageNoteMentions {
  /** Every well-formed note line of the page. */
  declared: readonly NoteMention[];
  /** The `[^id]` markers of the page's rich text, once per id and line. */
  markers: readonly NoteMention[];
}

export interface NoteReport {
  error(line: number, message: string): void;
  warn(line: number, message: string): void;
}

/** `"id"`, cut short like every value the aid quotes (security C5). */
function quotedId(id: string): string {
  return `"${truncate(id)}"`;
}

/** The marker as written, for messages. */
export function markerOf(id: string): string {
  return `[^${truncate(id)}]`;
}

/**
 * The note ids a rich text links to, each once, in order. Markers come from
 * the reader's own inline parser, so they have the note-ID shape.
 */
export function markerIds(text: string): string[] {
  return [...new Set(pageNoteIds(parseInline(text).nodes))];
}

/**
 * The cross-checks at the end of a page (#194, AC7, AC9, AC10): a repeated
 * id (error on the repeat), a marker with no note of that id on this page
 * (error on the marker's line), a note no marker names (warning). Ids live
 * in `Map`s and `Set`s only (security C6). Reported in that order; each
 * diagnostic carries its own line (D-c).
 */
export function checkPageNotes(page: PageNoteMentions, report: NoteReport): void {
  const first = new Map<string, number>();
  for (const note of page.declared) {
    const line = first.get(note.id);
    if (line === undefined) first.set(note.id, note.line);
    else {
      report.error(
        note.line,
        `note ${quotedId(note.id)} is declared twice on this page (first on line ${String(line)})`,
      );
    }
  }
  const referenced = new Set<string>();
  for (const marker of page.markers) {
    referenced.add(marker.id);
    if (!first.has(marker.id)) {
      report.error(
        marker.line,
        `${markerOf(marker.id)} points to no note on this page. Add a note with id ${quotedId(marker.id)} or remove the marker.`,
      );
    }
  }
  for (const [id, line] of first) {
    if (!referenced.has(id)) {
      report.warn(
        line,
        `note ${quotedId(id)} is not referenced on this page; check its id or add ${markerOf(id)} to a verse`,
      );
    }
  }
}
