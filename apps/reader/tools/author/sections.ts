// Counted sections in the verse text format (#195, ADR 0040 A1/B1). Pure:
// no I/O, linear scanning with `indexOf` and `startsWith`, one anchored
// bounded regular expression (the repeat token, security C7). The repeat
// range, the label length and the flag IDs are the reader's to check
// (#125 AC2): no limit is copied here.

import { truncate } from '../../src/content/quote.js';

/**
 * A repeat count token (#124, ADR 0032): `x` and 1-9 digits, no leading
 * zero. Anchored, bounded and unambiguous (security C7). The range is the
 * reader's to check (AC2).
 */
export const REPEAT_TOKEN = /^x[1-9][0-9]{0,8}$/;

/** The aid's message for a token that starts like a repeat count but is not one. */
export function badRepeatMessage(token: string): string {
  return `bad repeat count "${truncate(token)}": write "x" and a whole number, such as x3; put "\\" before it if it is text`;
}

/** A block of a section's `blocks`: any non-section block, as the aid writes it. */
export interface AuthoredLeafBlock {
  type: 'heading' | 'instruction' | 'verse';
  label?: string;
  text?: string;
  parts?: [string, string];
  when?: string;
  repeat?: number;
  firstWordEmphasis?: boolean;
  quoteMarks?: boolean;
  justify?: boolean;
}

/** A counted section, in the output key order (AC2). */
export interface AuthoredSection {
  type: 'section';
  repeat: number;
  label?: string;
  when?: string;
  blocks: AuthoredLeafBlock[];
}

/** What the opening line `::: x<N> [@flag] [| label]` says. */
export interface SectionOpen {
  repeat: number;
  when?: string;
  label?: string;
}

/** The section being read on a page, from its opening line to its close. */
export interface SectionFrame extends SectionOpen {
  openLine: number;
  /** Kept children, at most what the page's keep cap leaves. */
  blocks: AuthoredLeafBlock[];
  /** The input line of each kept child, for the source map. */
  childLines: number[];
  /** Every block line read inside the section, kept, refused or not (AC7). */
  seenChildren: number;
  /** False when the page was already over its keep cap at the opening line. */
  kept: boolean;
}

/** What kind of fence line a trimmed body line is, or `null` for any other line. */
export type FenceKind = 'open' | 'close' | 'malformed' | 'gated';

export const FENCE = ':::';

/** `:::` with anything but `x<N>`, `@flag` or ` | label` after it (S-a). */
export const FENCE_SHAPE_ERROR =
  'a section line is "::: x<N> [@flag] [| label]" or ":::"; write \\::: for text that starts with ":::"';
/** A section fence in a schema 2 book (AC6, S-b). */
export const SECTIONS_NEED_SCHEMA_3_ERROR =
  'sections need "schema: 3" in the header; write \\::: for a verse that starts with ":::"';
/** A `:::` close with no open section (AC8). */
export const CLOSE_WITHOUT_OPEN_ERROR = '":::" closes no section';
/** A section still open at the end of the input (AC8). */
export const NEVER_CLOSED_ERROR = 'section is never closed with ":::"';
/** A section with no block line (AC7). */
export const EMPTY_SECTION_ERROR =
  'a section has no blocks; add a verse, heading or instruction before ":::"';
/** An opening line with no `x<N>`. */
export const MISSING_REPEAT_ERROR = 'a section needs a repeat count: "::: x<N>"';
/** ` | ` with nothing after it (Gate 1 Q5). */
export const EMPTY_LABEL_ERROR = 'a section label after "|" is empty; write a label or remove "|"';
/** Modifiers before `:::` in a schema 3 book (S-e). */
export const MODIFIERS_BEFORE_FENCE_ERROR =
  'put the section\'s x<N> and @flag after ":::"; write \\::: for text that starts with ":::"';

/** A nested opening line (AC10). */
export function nestedSectionError(openLine: number): string {
  return `a section cannot contain another section (section opened on line ${String(openLine)}); close it with ":::" first`;
}

/** A `---` inside a section (AC9). */
export function breakInSectionError(openLine: number): string {
  return `a page break inside a section: close the section with ":::" first (opened on line ${String(openLine)})`;
}

/** A child verse with its own `x<N>` (AC11). */
export function childRepeatError(openLine: number): string {
  return `a verse inside a section cannot have its own repeat count; the section's x<N> counts it (section opened on line ${String(openLine)})`;
}

/** A child block with its own `@flag` (AC11). */
export function childFlagError(openLine: number): string {
  return `a block inside a section cannot have its own @flag; put the flag on the section's ":::" line (line ${String(openLine)})`;
}

function isDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

/**
 * The fence kind of a trimmed body line (S-a, S-b). Schema 3: any line that
 * starts with `:::` is a fence line; exactly `:::` closes, `::: ` opens and
 * anything else is malformed. Schema 2: only `:::` and `::: x<digit>...`
 * are fence lines (refused as `gated`); every other line stays a verse, as
 * before (AC4). A `\:::` line starts with `\`, so it is never a fence line.
 */
export function fenceKind(line: string, schema: 2 | 3): FenceKind | null {
  if (!line.startsWith(FENCE)) return null;
  if (schema === 2) {
    if (line === FENCE) return 'gated';
    if (line.startsWith('::: x') && isDigit(line.charCodeAt(5))) return 'gated';
    return null;
  }
  if (line === FENCE) return 'close';
  if (line.charAt(3) === ' ') return 'open';
  return 'malformed';
}

function isBlank(code: number): boolean {
  return code === 0x20 || code === 0x09;
}

/** Removes spaces and tabs at both ends (the aid's `trimSpaces`). */
function trim(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && isBlank(value.charCodeAt(start))) start++;
  while (end > start && isBlank(value.charCodeAt(end - 1))) end--;
  return value.slice(start, end);
}

/**
 * The opening line `::: x<N> [@flag] [| label]` (S-c, S-d): space-separated
 * tokens, `x<N>` required and `@flag` optional in either order, then an
 * optional token that is exactly `|`; the label is the rest of the line,
 * trimmed and taken literally. `line` is trimmed and `fenceKind` gave
 * `open`. Returns the first mistake as `{ error }`.
 */
export function parseSectionOpen(line: string): SectionOpen | { error: string } {
  let repeat: number | undefined;
  let when: string | undefined;
  let label: string | undefined;
  let pos = FENCE.length;
  while (pos < line.length) {
    if (line.charCodeAt(pos) === 0x20) {
      pos++;
      continue;
    }
    const space = line.indexOf(' ', pos);
    const end = space < 0 ? line.length : space;
    const token = line.slice(pos, end);
    pos = end;
    if (token === '|') {
      label = trim(line.slice(end));
      if (label === '') return { error: EMPTY_LABEL_ERROR };
      break;
    }
    const first = token.charAt(0);
    if (first === 'x') {
      if (!REPEAT_TOKEN.test(token)) return { error: badRepeatMessage(token) };
      if (repeat !== undefined) return { error: 'a section line has at most one repeat count' };
      repeat = Number(token.slice(1));
    } else if (first === '@') {
      if (token.length === 1) return { error: 'a flag name must follow "@"' };
      if (when !== undefined) return { error: 'a section line has at most one "@flag"' };
      when = token.slice(1);
    } else if (first === '!') {
      return { error: 'a section takes no display options; put them on the page or on its verses' };
    } else if (first === '[') {
      return { error: 'a section\'s name is written after " | ", not as "[label]"' };
    } else {
      return { error: 'after ":::" come x<N>, an optional @flag, and an optional " | label"' };
    }
  }
  if (repeat === undefined) return { error: MISSING_REPEAT_ERROR };
  const open: SectionOpen = { repeat };
  if (when !== undefined) open.when = when;
  if (label !== undefined) open.label = label;
  return open;
}
