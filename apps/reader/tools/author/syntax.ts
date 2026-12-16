import {
  codePointPosition,
  hasEmphasis,
  inlineIssueMessage,
  parseInline,
} from '../../src/content/inline.js';
import { CONTENT_LIMITS_V2, CONTENT_LIMITS_V3 } from '../../src/content/limits.js';
import { pathLabel } from '../../src/content/parse.js';
import { truncate } from '../../src/content/quote.js';
import type { DisplayOption } from '../../src/content/schema-v2.js';
import { richTextsOf } from '../../src/content/notes.js';
import {
  type AuthoredNote,
  checkPageNotes,
  markerIds,
  markerOf,
  type NoteMention,
  parseNoteLine,
} from './notes.js';
import {
  type AuthoredLeafBlock,
  type AuthoredSection,
  badRepeatMessage,
  breakInSectionError,
  childFlagError,
  childRepeatError,
  CLOSE_WITHOUT_OPEN_ERROR,
  EMPTY_SECTION_ERROR,
  FENCE,
  FENCE_SHAPE_ERROR,
  fenceKind,
  MODIFIERS_BEFORE_FENCE_ERROR,
  NEVER_CLOSED_ERROR,
  nestedSectionError,
  parseSectionOpen,
  REPEAT_TOKEN,
  type SectionFrame,
  SECTIONS_NEED_SCHEMA_3_ERROR,
} from './sections.js';

export type { AuthoredNote } from './notes.js';

// The verse text format (#125 architecture section 4): lines -> a schema v2
// document object (v3 with the `schema: 3` header, #186 ADR 0037 E1), a
// source map onto the reader's error paths, and the syntax diagnostics.
// Pure: no I/O, no length or range checks (the reader's `parseContentText`
// owns those, AC2). Linear scanning with `startsWith` and `indexOf`; every
// lookup keyed by file text is a `Map` and every object is built with fixed
// keys (security C6, C7).

/** A problem or a warning. `line` is 1-based; `null` when no line applies. */
export interface Diagnostic {
  line: number | null;
  message: string;
}

export interface AuthoredFlag {
  id: string;
  label: string;
}

export type { AuthoredLeafBlock, AuthoredSection } from './sections.js';

/** A page block: a leaf block, or a counted section of leaf blocks (#195). */
export type AuthoredBlock = AuthoredLeafBlock | AuthoredSection;

export interface AuthoredPage {
  firstWordEmphasis?: boolean;
  quoteMarks?: boolean;
  justify?: boolean;
  blocks: AuthoredBlock[];
  /** Only on a page with at least one note (#194); never empty. */
  notes?: AuthoredNote[];
}

export interface AuthoredDocument {
  /** 2 unless the header says `schema: 3` (#186, ADR 0037 E1). */
  schemaVersion: 2 | 3;
  contentId?: string;
  title?: string;
  lang?: string;
  dir?: string;
  firstWordEmphasis?: boolean;
  quoteMarks?: boolean;
  justify?: boolean;
  flags?: AuthoredFlag[];
  pages: AuthoredPage[];
}

export interface SyntaxResult {
  document: AuthoredDocument;
  /** `pathLabel(...)` of a page, block or flag -> its input line. */
  sourceMap: Map<string, number>;
  /** At most `MAX_DIAGNOSTICS`, then one "and N more errors" entry. */
  errors: Diagnostic[];
  /** At most `MAX_DIAGNOSTICS`, then one "and N more warnings" entry. */
  warnings: Diagnostic[];
}

/** Errors and warnings kept before "and N more" (security C7). */
export const MAX_DIAGNOSTICS = 100;

type Options = Map<DisplayOption, boolean>;

/** Option tokens, the same at book, page and verse level. */
const OPTION_TOKENS = new Map<string, readonly [DisplayOption, boolean]>([
  ['!first-word', ['firstWordEmphasis', true]],
  ['!no-first-word', ['firstWordEmphasis', false]],
  ['!quotes', ['quoteMarks', true]],
  ['!no-quotes', ['quoteMarks', false]],
  ['!justify', ['justify', true]],
  ['!no-justify', ['justify', false]],
]);

type HeaderKey = 'contentId' | 'title' | 'lang' | 'dir' | 'flag' | 'schema';

const HEADER_KEYS = new Map<string, HeaderKey>([
  ['contentId', 'contentId'],
  ['title', 'title'],
  ['lang', 'lang'],
  ['dir', 'dir'],
  ['flag', 'flag'],
  ['schema', 'schema'],
]);

/** Warning for what would be emphasis in a schema 2 book (#186 design 6). */
export const SCHEMA_2_EMPHASIS_WARNING =
  'asterisks are literal in a schema 2 book; add "schema: 3" to the header for bold and italic';

/** Fields shown as written in a schema 3 book (ADR 0037 C1, ADR 0038 A1). */
type PlainField = 'heading' | 'instruction' | 'label' | 'note title' | 'section label';

/** Warning for emphasis markers in a plain field of a schema 3 book (ADR 0037 C1). */
export function plainFieldWarning(field: PlainField): string {
  return `${field} is plain text: "*" is shown as written, not as emphasis.`;
}

function parsesToEmphasis(text: string): boolean {
  return hasEmphasis(parseInline(text).nodes);
}

/**
 * Pages and blocks per page kept beyond the reader's caps: one more than it
 * allows, so its own `too-many` error still reports the file (AC7), while a
 * huge input can't build a document too large to serialise (security C7).
 */
const KEEP_PAGES = CONTENT_LIMITS_V2.pages + 1;
/** Block elements per page, wrappers and children alike (#190 rule 1); the same cap in v2. */
const KEEP_BLOCKS = CONTENT_LIMITS_V3.blocksPerPage + 1;
/** Notes per page kept: one more than the reader allows, as for blocks (#194). */
const KEEP_NOTES = CONTENT_LIMITS_V3.notesPerPage + 1;

/** A `^` line that is not `^<id> <title> | <text>` (#194 Q1). */
export const NOTE_SHAPE_ERROR =
  'a note is written "^<id> <title> | <text>"; write \\^ for a verse that starts with "^"';
/** A note line after `@flag`, `[label]`, `x<N>` or `!option`. */
export const NOTE_MODIFIERS_ERROR =
  'a note line takes no modifiers (@flag, [label], x<N>, !option); write \\^ for verse text that starts with "^"';
/** A well-formed note line in a schema 2 book (AC6, D-a). */
export const NOTES_NEED_SCHEMA_3_ERROR =
  'notes need "schema: 3" in the header; write \\^ for a verse that starts with "^"';
/** Notes on a page with no block (AC9). */
export const NOTES_OUTSIDE_PAGE_ERROR =
  'notes must be on a page with at least one verse, heading or instruction';
/** `[^...]` in label position in a schema 3 book (D-b). */
export const NOTE_LABEL_ERROR =
  'a label cannot start with "^"; write \\[^ for a verse that starts with a note marker';

/** Primary language subtags written right to left (warning only, Q6). */
const RTL_LANGUAGES = new Set(['he', 'yi', 'ar', 'fa', 'ur']);

const SPACE = 0x20;
const TAB = 0x09;

function isBlank(code: number): boolean {
  return code === SPACE || code === TAB;
}

/** `x` followed by a digit starts a repeat count. */
function isRepeatStart(line: string, pos: number): boolean {
  if (line.charAt(pos) !== 'x') return false;
  const next = line.charCodeAt(pos + 1);
  return next >= 0x30 && next <= 0x39;
}

/** Removes spaces and tabs at both ends; nothing else (AC5, AC8). */
export function trimSpaces(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && isBlank(value.charCodeAt(start))) start++;
  while (end > start && isBlank(value.charCodeAt(end - 1))) end--;
  return value.slice(start, end);
}

/** Spaces and tabs at the start of a string. */
function leadingBlanks(value: string): number {
  let count = 0;
  while (count < value.length && isBlank(value.charCodeAt(count))) count++;
  return count;
}

function quoted(value: string): string {
  return `"${truncate(value)}"`;
}

/**
 * Splits on `\r\n`, `\r` or `\n` in one linear pass (C7). A leading BOM is
 * dropped.
 */
export function splitLines(text: string): string[] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  return source.split(/\r\n|\r|\n/);
}

/** Code points U+0000-U+0008, U+000B-U+001F, U+007F-U+009F (security L4). */
function firstControl(value: string): number | null {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === TAB) continue;
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return code;
  }
  return null;
}

function hex(code: number): string {
  return `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
}

type DisplayTarget = { firstWordEmphasis?: boolean; quoteMarks?: boolean; justify?: boolean };

/** The document fields before `pages`, in the fixed output order. */
type DocumentHead = Omit<AuthoredDocument, 'schemaVersion' | 'pages'>;

/** Copies the options onto a target in the fixed key order. */
function applyOptions(target: DisplayTarget, options: Options) {
  const firstWord = options.get('firstWordEmphasis');
  if (firstWord !== undefined) target.firstWordEmphasis = firstWord;
  const quotes = options.get('quoteMarks');
  if (quotes !== undefined) target.quoteMarks = quotes;
  const justify = options.get('justify');
  if (justify !== undefined) target.justify = justify;
}

/** Each token of a line, split on single spaces (empty tokens skipped). */
function tokens(line: string): string[] {
  return line.split(' ').filter((token) => token.length > 0);
}

/** True when every token of the line is an option token candidate (`!...`). */
function isOptionLine(line: string): boolean {
  return line.startsWith('!') && tokens(line).every((token) => token.startsWith('!'));
}

/** What a trimmed body line is, decided by its first characters only. */
type LineKind = 'blank' | 'break' | 'fence' | 'options' | 'note' | 'block';

/**
 * A note line exists in schema 3 books only (AC6); `\^` is a verse. A fence
 * line (`:::`, #195 S-a) too; in a schema 2 book only the shapes it refuses
 * (S-b) are fence lines.
 */
function lineKind(line: string, schema: 2 | 3): LineKind {
  if (line === '') return 'blank';
  if (line === '---') return 'break';
  if (fenceKind(line, schema) !== null) return 'fence';
  if (isOptionLine(line)) return 'options';
  if (schema === 3 && line.startsWith('^')) return 'note';
  return 'block';
}

/** The page being read: what it keeps until its break or the end. */
interface PageDraft {
  blocks: AuthoredBlock[];
  /** At most `KEEP_NOTES`, in file order. */
  notes: AuthoredNote[];
  /** Every well-formed note line of the page, kept or not, in file order. */
  declared: NoteMention[];
  /** Schema 3: the markers of every block line, kept or not, once per id and line. */
  markers: NoteMention[];
  options: Options;
  /** The page's line for the source map: its break, or its first option or block line. */
  firstLine: number | null;
  /** The open section (#195): at most one, nesting is refused (S-g). */
  open: SectionFrame | null;
  /** Nested openings refused inside `open`, each closed by its own `:::` (S-g). */
  phantoms: number;
  /** Sections ended on the page with no block (AC7): still a block for the empty-page check. */
  emptySections: number;
  /**
   * Block elements stored, wrappers and children alike (the reader's page
   * total, #190 rule 1): at most `KEEP_BLOCKS` (security C7).
   */
  kept: number;
}

/** A section, open or ended, counts as a block of its page (S-f, S-g). */
function hasBlocks(draft: PageDraft): boolean {
  return draft.blocks.length > 0 || draft.open !== null || draft.emptySections > 0;
}

function newPageDraft(breakLine: number | null): PageDraft {
  return {
    blocks: [],
    notes: [],
    declared: [],
    markers: [],
    options: new Map(),
    firstLine: breakLine,
    open: null,
    phantoms: 0,
    emptySections: 0,
    kept: 0,
  };
}

class Parser {
  readonly errors: Diagnostic[] = [];
  readonly warnings: Diagnostic[] = [];
  readonly sourceMap = new Map<string, number>();
  hasErrors = false;
  /** The output schema version, from the `schema` header (default 2). */
  schemaVersion: 2 | 3 = 2;
  /** Spaces and tabs before the trimmed line, for inline columns. */
  lineLead = 0;
  /** The untrimmed line, for inline columns in code points. */
  rawLine = '';
  droppedErrors = 0;
  droppedWarnings = 0;

  error(line: number | null, message: string) {
    this.hasErrors = true;
    if (this.errors.length < MAX_DIAGNOSTICS) this.errors.push({ line, message });
    else this.droppedErrors++;
  }

  warn(line: number | null, message: string) {
    if (this.warnings.length < MAX_DIAGNOSTICS) this.warnings.push({ line, message });
    else this.droppedWarnings++;
  }

  /** Closes both lists with their "and N more" entries. */
  closeLists() {
    if (this.droppedErrors > 0) {
      this.errors.push({ line: null, message: `and ${this.droppedErrors} more errors` });
    }
    if (this.droppedWarnings > 0) {
      this.warnings.push({ line: null, message: `and ${this.droppedWarnings} more warnings` });
    }
  }

  /** Adds option tokens to `options`; reports unknown and repeated ones. */
  addOptions(line: number, list: readonly string[], options: Options) {
    for (const token of list) {
      const option = OPTION_TOKENS.get(token);
      if (!option) {
        this.error(line, `unknown option ${quoted(token)}`);
        continue;
      }
      if (options.has(option[0])) {
        this.error(line, `option ${quoted(token)} repeats an option already set here`);
        continue;
      }
      options.set(option[0], option[1]);
    }
  }

  parse(text: string): AuthoredDocument {
    const lines = splitLines(text);
    const head: DocumentHead = {};
    const pages: AuthoredPage[] = [];
    const bodyStart = this.header(lines, head);
    if (bodyStart !== null) this.body(lines, bodyStart, pages);
    // Built last, so the keys come out in the fixed order (AC3).
    return { schemaVersion: this.schemaVersion, ...head, pages };
  }

  /** Header lines up to the first blank line. Returns the body's first index. */
  header(lines: readonly string[], document: DocumentHead): number | null {
    const values = new Map<HeaderKey, string>();
    const valueLines = new Map<HeaderKey, number>();
    const flags: AuthoredFlag[] = [];
    const bookOptions: Options = new Map();
    let index = 0;
    for (; index < lines.length; index++) {
      const lineNo = index + 1;
      const line = trimSpaces(lines[index]!);
      if (line === '') break;
      if (isOptionLine(line)) {
        this.addOptions(lineNo, tokens(line), bookOptions);
        continue;
      }
      const colon = line.indexOf(':');
      const rawKey = colon < 0 ? '' : trimSpaces(line.slice(0, colon));
      if (rawKey === '' || rawKey.includes(' ')) {
        this.error(
          lineNo,
          'expected a header line "key: value"; did you forget the blank line after the header?',
        );
        // The rest is probably body text: stop reading the header here.
        return null;
      }
      const key = HEADER_KEYS.get(rawKey);
      if (!key) {
        this.error(
          lineNo,
          `unknown header key ${quoted(rawKey)} (use contentId, title, lang, dir, flag or schema)`,
        );
        continue;
      }
      const value = trimSpaces(line.slice(colon + 1));
      if (value === '') {
        this.error(lineNo, `header ${quoted(rawKey)} has no value`);
        continue;
      }
      if (key === 'flag') {
        const separator = value.indexOf(' = ');
        if (separator < 0) {
          this.error(lineNo, 'a flag is written "flag: <id> = <label>"');
          continue;
        }
        this.sourceMap.set(pathLabel(['flags', flags.length]), lineNo);
        flags.push({
          id: trimSpaces(value.slice(0, separator)),
          label: trimSpaces(value.slice(separator + 3)),
        });
        continue;
      }
      if (values.has(key)) {
        this.error(lineNo, `header ${quoted(rawKey)} is set twice`);
        continue;
      }
      values.set(key, value);
      valueLines.set(key, lineNo);
    }

    // Fixed key order (AC3), whatever the order of the header lines.
    const contentId = values.get('contentId');
    if (contentId !== undefined) document.contentId = contentId;
    const title = values.get('title');
    if (title !== undefined) document.title = title;
    const lang = values.get('lang');
    if (lang !== undefined) document.lang = lang;
    const dir = values.get('dir');
    if (dir !== undefined) document.dir = dir;
    applyOptions(document, bookOptions);
    if (flags.length > 0) document.flags = flags;

    // `schema: 2 | 3` (#186, ADR 0037 E1). The value is never echoed (L3).
    const schema = values.get('schema');
    if (schema === '3') this.schemaVersion = 3;
    else if (schema !== undefined && schema !== '2') {
      this.error(valueLines.get('schema') ?? null, 'header "schema" must be 2 or 3');
    }

    if (dir === 'ltr' && lang !== undefined) {
      const primary = (lang.split('-')[0] ?? '').toLowerCase();
      if (RTL_LANGUAGES.has(primary)) {
        this.warn(
          valueLines.get('dir') ?? null,
          `"dir: ltr" with "lang: ${truncate(lang)}", a right-to-left language; check the direction`,
        );
      }
    }

    if (index >= lines.length) {
      this.error(
        lines.length,
        'no verses: the body starts after the first blank line following the header',
      );
      return null;
    }
    return index + 1;
  }

  body(lines: readonly string[], start: number, pages: AuthoredPage[]) {
    let draft = newPageDraft(null);
    let breakLine: number | null = null;
    // A break already reported as following an empty page is not reported
    // again as a break at the end (`a`, `---`, `---` is one error).
    let reportedBreak: number | null = null;
    const finish = () => {
      if (draft.blocks.length === 0) return;
      // A page without blocks already has its one error (AC9).
      checkPageNotes(draft, this);
      if (pages.length >= KEEP_PAGES) return;
      const options: DisplayTarget = {};
      applyOptions(options, draft.options);
      if (draft.firstLine !== null) {
        this.sourceMap.set(pathLabel(['pages', pages.length]), draft.firstLine);
      }
      const page: AuthoredPage = { ...options, blocks: draft.blocks };
      if (draft.notes.length > 0) page.notes = draft.notes;
      pages.push(page);
    };

    for (let index = start; index < lines.length; index++) {
      const lineNo = index + 1;
      const raw = lines[index]!;
      const line = trimSpaces(raw);
      const kind = lineKind(line, this.schemaVersion);
      if (kind === 'blank') continue;
      this.rawLine = raw;
      this.lineLead = leadingBlanks(raw);
      switch (kind) {
        case 'break':
          if (draft.open !== null) {
            this.error(lineNo, breakInSectionError(draft.open.openLine));
            this.endSection(draft, pages.length);
          }
          if (!hasBlocks(draft)) {
            const firstNote = draft.declared[0];
            if (firstNote) this.error(firstNote.line, NOTES_OUTSIDE_PAGE_ERROR);
            else {
              this.error(
                lineNo,
                'page break after a page with no verses, headings or instructions',
              );
            }
            reportedBreak = lineNo;
          }
          finish();
          draft = newPageDraft(lineNo);
          breakLine = lineNo;
          break;
        case 'fence':
          this.fence(lineNo, line, draft, pages.length);
          break;
        case 'options':
          if (hasBlocks(draft)) {
            this.error(lineNo, "page options must come before the page's first block");
            break;
          }
          draft.firstLine ??= lineNo;
          this.addOptions(lineNo, tokens(line), draft.options);
          break;
        case 'note':
          this.addNote(lineNo, line, draft, pages.length);
          break;
        case 'block':
          if (this.schemaVersion === 2 && parseNoteLine(line) !== null) {
            this.error(lineNo, NOTES_NEED_SCHEMA_3_ERROR);
            break;
          }
          this.addBlock(lineNo, line, draft, pages.length);
          break;
      }
    }

    if (draft.open !== null) {
      // Reported once, at the opening line; an unclosed section is not also empty (S-g).
      this.error(draft.open.openLine, NEVER_CLOSED_ERROR);
      draft.emptySections++;
      draft.open = null;
    }
    const firstNote = draft.declared[0];
    if (!hasBlocks(draft) && firstNote) {
      this.error(firstNote.line, NOTES_OUTSIDE_PAGE_ERROR);
    } else if (!hasBlocks(draft) && breakLine !== null && breakLine === draft.firstLine) {
      if (breakLine !== reportedBreak) {
        this.error(breakLine, 'page break at the end: the last page has no blocks');
      }
    } else if (!hasBlocks(draft) && draft.firstLine !== null) {
      this.error(draft.firstLine, 'page options with no blocks after them');
    }
    finish();
    if (pages.length === 0 && !this.hasErrors) {
      this.error(lines.length, 'no verses, headings or instructions after the header');
    }
  }

  /**
   * A block line: parsed, then kept on the page up to `KEEP_BLOCKS`, or in
   * the open section as its next child (#195).
   */
  addBlock(lineNo: number, line: string, draft: PageDraft, pageIndex: number) {
    const frame = draft.open;
    if (frame !== null) frame.seenChildren++;
    const block = this.block(lineNo, line);
    if (!block) return;
    draft.firstLine ??= lineNo;
    if (this.schemaVersion === 3) {
      // A child's markers are on its own line (ADR 0038 C1, ADR 0040 B1).
      const ids = new Set<string>();
      for (const text of richTextsOf(block)) for (const id of markerIds(text)) ids.add(id);
      for (const id of ids) draft.markers.push({ id, line: lineNo });
    }
    if (frame !== null) {
      // The section's x<N> and @flag cover its children (AC11, ADR 0040 B1).
      if (block.repeat !== undefined) this.error(lineNo, childRepeatError(frame.openLine));
      if (block.when !== undefined) this.error(lineNo, childFlagError(frame.openLine));
      if (block.repeat !== undefined || block.when !== undefined) return;
      if (!frame.kept || draft.kept >= KEEP_BLOCKS) return;
      draft.kept++;
      frame.blocks.push(block);
      frame.childLines.push(lineNo);
      return;
    }
    if (draft.kept >= KEEP_BLOCKS) return;
    draft.kept++;
    this.sourceMap.set(pathLabel(['pages', pageIndex, 'blocks', draft.blocks.length]), lineNo);
    draft.blocks.push(block);
  }

  /**
   * A fence line (#195, sections 4.2-4.4 of the plan): opens, closes or is
   * refused. Schema 2 refuses every fence line it sees (S-b).
   */
  fence(lineNo: number, line: string, draft: PageDraft, pageIndex: number) {
    const kind = fenceKind(line, this.schemaVersion);
    if (kind === 'gated') {
      this.error(lineNo, SECTIONS_NEED_SCHEMA_3_ERROR);
      return;
    }
    if (kind === 'malformed') {
      this.error(lineNo, FENCE_SHAPE_ERROR);
      return;
    }
    if (kind === 'close') {
      if (draft.open === null) this.error(lineNo, CLOSE_WITHOUT_OPEN_ERROR);
      else if (draft.phantoms > 0) draft.phantoms--;
      else this.endSection(draft, pageIndex);
      return;
    }
    if (draft.open !== null) {
      // Refused, but its own `:::` closes it, not the outer section (S-g).
      this.error(lineNo, nestedSectionError(draft.open.openLine));
      draft.phantoms++;
      return;
    }
    const open = parseSectionOpen(line);
    // A refused opening still opens, so its children and close don't cascade.
    const frame: SectionFrame = {
      repeat: 'error' in open ? 0 : open.repeat,
      openLine: lineNo,
      blocks: [],
      childLines: [],
      seenChildren: 0,
      kept: draft.kept < KEEP_BLOCKS,
    };
    if (frame.kept) draft.kept++;
    if ('error' in open) this.error(lineNo, open.error);
    else {
      if (open.when !== undefined) frame.when = open.when;
      if (open.label !== undefined) {
        frame.label = open.label;
        // The label is plain text and passed through as written (ADR 0037 C1).
        this.checkPlainField(lineNo, 'section label', open.label);
        this.checkControls(lineNo, open.label);
      }
    }
    draft.firstLine ??= lineNo;
    draft.open = frame;
  }

  /**
   * Ends the open section at its `:::` or at a `---` (S-g, S-h): an empty one
   * is reported at its opening line; otherwise it becomes the page's next
   * block, with its source-map entries (AC13).
   */
  endSection(draft: PageDraft, pageIndex: number) {
    const frame = draft.open;
    if (frame === null) return;
    draft.open = null;
    draft.phantoms = 0;
    if (frame.seenChildren === 0) {
      this.error(frame.openLine, EMPTY_SECTION_ERROR);
      draft.emptySections++;
      return;
    }
    if (!frame.kept) return;
    const b = draft.blocks.length;
    this.sourceMap.set(pathLabel(['pages', pageIndex, 'blocks', b]), frame.openLine);
    for (let c = 0; c < frame.childLines.length; c++) {
      this.sourceMap.set(
        pathLabel(['pages', pageIndex, 'blocks', b, 'blocks', c]),
        frame.childLines[c]!,
      );
    }
    // Fixed keys, in the output order (AC2, security C6).
    const head: Omit<AuthoredSection, 'blocks'> = { type: 'section', repeat: frame.repeat };
    if (frame.label !== undefined) head.label = frame.label;
    if (frame.when !== undefined) head.when = frame.when;
    draft.blocks.push({ ...head, blocks: frame.blocks });
  }

  /**
   * A schema 3 note line (#194): checked, then kept on the page up to
   * `KEEP_NOTES`. Its text is rich text (column in the input line), its
   * title plain.
   */
  addNote(lineNo: number, line: string, draft: PageDraft, pageIndex: number) {
    const note = parseNoteLine(line);
    if (!note) {
      this.error(lineNo, NOTE_SHAPE_ERROR);
      return;
    }
    draft.firstLine ??= lineNo;
    draft.declared.push({ id: note.id, line: lineNo });
    this.checkRichText(lineNo, [[note.text, note.textStart]]);
    // No links between notes (AC8, ADR 0038 B1).
    for (const id of markerIds(note.text)) {
      this.error(lineNo, `a note cannot link to another note: remove ${markerOf(id)}`);
    }
    // The title is plain text (ADR 0038 A1).
    this.checkPlainField(lineNo, 'note title', note.title);
    for (const id of markerIds(note.title)) {
      this.warn(
        lineNo,
        `note title is plain text: ${markerOf(id)} is shown as written, not as a note link`,
      );
    }
    this.checkControls(lineNo, line);
    if (draft.notes.length >= KEEP_NOTES) return;
    this.sourceMap.set(pathLabel(['pages', pageIndex, 'notes', draft.notes.length]), lineNo);
    // Fixed keys, in the output order (AC3, security C6).
    draft.notes.push({ id: note.id, title: note.title, text: note.text });
  }

  /** One block line: modifiers, then the kind marker, then the text. */
  block(lineNo: number, line: string): AuthoredLeafBlock | null {
    let pos = 0;
    let escaped = false;
    let when: string | undefined;
    let label: string | undefined;
    let repeat: number | undefined;
    const options: Options = new Map();
    let modifiers = 0;

    for (;;) {
      const first = line.charAt(pos);
      if (first === '\\') {
        escaped = true;
        pos++;
        break;
      }
      if (first !== '@' && first !== '[' && first !== '!' && !isRepeatStart(line, pos)) break;

      let end: number;
      if (first === '[') {
        const close = line.indexOf(']', pos + 1);
        if (close < 0) {
          this.error(lineNo, 'label "[" is never closed with "]"');
          return null;
        }
        const value = trimSpaces(line.slice(pos + 1, close));
        if (value === '') {
          this.error(lineNo, 'empty label "[]"');
          return null;
        }
        if (label !== undefined) {
          this.error(lineNo, 'a line has at most one label');
          return null;
        }
        if (this.schemaVersion === 3 && value.startsWith('^')) {
          this.error(lineNo, NOTE_LABEL_ERROR);
          return null;
        }
        label = value;
        end = close + 1;
        if (end < line.length && line.charCodeAt(end) !== SPACE) {
          this.error(lineNo, 'a label "[...]" must be followed by a space');
          return null;
        }
      } else {
        const space = line.indexOf(' ', pos);
        end = space < 0 ? line.length : space;
        const token = line.slice(pos, end);
        if (first === '@') {
          if (token.length === 1) {
            this.error(lineNo, 'a flag name must follow "@"');
            return null;
          }
          if (when !== undefined) {
            this.error(lineNo, 'a line has at most one "@flag"');
            return null;
          }
          when = token.slice(1);
        } else if (first === 'x') {
          if (!REPEAT_TOKEN.test(token)) {
            this.error(lineNo, badRepeatMessage(token));
            return null;
          }
          if (repeat !== undefined) {
            this.error(lineNo, 'a line has at most one repeat count');
            return null;
          }
          repeat = Number(token.slice(1));
        } else {
          const before = options.size;
          this.addOptions(lineNo, [token], options);
          if (options.size === before) return null;
        }
      }
      modifiers++;
      if (end >= line.length) {
        this.error(lineNo, 'a modifier with no text after it');
        return null;
      }
      pos = end + 1;
      while (pos < line.length && line.charCodeAt(pos) === SPACE) pos++;
    }

    const rest = line.slice(pos);
    let type: AuthoredLeafBlock['type'] = 'verse';
    let body = rest;
    if (!escaped && this.schemaVersion === 3 && rest.startsWith('^')) {
      // Only reached after a modifier: a bare `^` line is a note line.
      this.error(lineNo, NOTE_MODIFIERS_ERROR);
      return null;
    }
    if (!escaped && this.schemaVersion === 3 && modifiers > 0 && rest.startsWith(FENCE)) {
      // `@late ::: x7`: the section's modifiers go after `:::` (#195 S-e).
      this.error(lineNo, MODIFIERS_BEFORE_FENCE_ERROR);
      return null;
    }
    if (!escaped) {
      const marker = rest.charAt(0);
      if (marker === '#' || marker === '>') {
        if (rest.length > 1 && !isBlank(rest.charCodeAt(1))) {
          this.error(
            lineNo,
            `"${marker}" must be followed by a space; write "\\${marker}" for a verse that starts with it`,
          );
          return null;
        }
        type = marker === '#' ? 'heading' : 'instruction';
        body = rest.slice(1);
      } else if (modifiers === 0 && rest.startsWith('---')) {
        this.error(lineNo, 'a page break is exactly "---"; write "\\---" for verse text');
        return null;
      }
    }
    const text = trimSpaces(body);
    // Where the text starts in the trimmed line, for inline columns.
    const textStart = line.length - body.length + leadingBlanks(body);
    if (text === '') {
      this.error(lineNo, type === 'verse' ? 'no text after the markers' : `${type} with no text`);
      return null;
    }

    if (type !== 'verse') {
      if (label !== undefined) {
        this.error(lineNo, `a label is allowed on verses only, not on a ${type}`);
        return null;
      }
      if (options.size > 0) {
        this.error(lineNo, `display options are allowed on verses only, not on a ${type}`);
        return null;
      }
      if (repeat !== undefined) {
        this.error(lineNo, `a repeat count is allowed on verses only, not on a ${type}`);
        return null;
      }
      this.checkControls(lineNo, text);
      this.checkPlainField(lineNo, type, text);
      const block: AuthoredLeafBlock = { type, text };
      if (when !== undefined) block.when = when;
      return block;
    }

    const block: AuthoredLeafBlock = { type: 'verse' };
    if (label !== undefined) block.label = label;
    if (label !== undefined) this.checkPlainField(lineNo, 'label', label);
    const parts = this.parts(lineNo, text);
    if (parts === null) return null;
    if (parts === undefined) {
      block.text = text;
      this.checkRichText(lineNo, [[text, textStart]]);
    } else {
      block.parts = parts;
      const second = text.indexOf(' | ') + 3;
      this.checkRichText(lineNo, [
        [parts[0], textStart],
        [parts[1], textStart + second + leadingBlanks(text.slice(second))],
      ]);
    }
    if (when !== undefined) block.when = when;
    if (repeat !== undefined) block.repeat = repeat;
    applyOptions(block, options);
    this.checkControls(lineNo, text);
    return block;
  }

  /**
   * `A | B` -> the two halves; `undefined` for a one-part verse; `null` after
   * an error. The separator is never written (AC4).
   */
  parts(lineNo: number, text: string): [string, string] | undefined | null {
    const separator = text.indexOf(' | ');
    if (separator < 0) {
      if (text === '|' || text.startsWith('| ') || text.endsWith(' |')) {
        this.error(lineNo, 'a two-part line needs text on both sides of " | "');
        return null;
      }
      return undefined;
    }
    if (text.indexOf(' | ', separator + 3) >= 0) {
      this.error(lineNo, 'a two-part line has exactly one " | "');
      return null;
    }
    const first = trimSpaces(text.slice(0, separator));
    const second = trimSpaces(text.slice(separator + 3));
    if (first === '' || second === '' || first === '|' || second === '|') {
      this.error(lineNo, 'a two-part line needs text on both sides of " | "');
      return null;
    }
    return [first, second];
  }

  /**
   * Inline emphasis in verse text and halves (#186, ADR 0037). Schema 3:
   * every issue is an error with its 1-based code-point column in the input
   * line. Schema 2: a warning when a field would be emphasis in v3. The text
   * is never changed. `fields` are [text, start in the trimmed line].
   */
  checkRichText(lineNo: number, fields: readonly (readonly [string, number])[]) {
    if (this.schemaVersion === 2) {
      if (fields.some(([text]) => parsesToEmphasis(text))) {
        this.warn(lineNo, SCHEMA_2_EMPHASIS_WARNING);
      }
      return;
    }
    for (const [text, start] of fields) {
      for (const issue of parseInline(text).issues) {
        // Past the cap only the count is kept: skip the O(offset) column.
        if (this.errors.length >= MAX_DIAGNOSTICS) {
          this.hasErrors = true;
          this.droppedErrors++;
          continue;
        }
        const offset = this.lineLead + start + issue.offset;
        this.error(lineNo, inlineIssueMessage(issue.code, codePointPosition(this.rawLine, offset)));
      }
    }
  }

  /** Schema 3: a plain field with what would be emphasis gets a warning (C1). */
  checkPlainField(lineNo: number, field: PlainField, text: string) {
    if (this.schemaVersion === 3 && parsesToEmphasis(text)) {
      this.warn(lineNo, plainFieldWarning(field));
    }
  }

  /** Warns about control characters in text (Gate 2, security L4); never changes them. */
  checkControls(lineNo: number, text: string) {
    const code = firstControl(text);
    if (code !== null) {
      this.warn(lineNo, `text contains the control character ${hex(code)}; it is kept as written`);
    }
  }
}

/** Parses the verse text format. Never throws. */
export function parseVerseText(text: string): SyntaxResult {
  const parser = new Parser();
  const document = parser.parse(text);
  parser.closeLists();
  return {
    document,
    sourceMap: parser.sourceMap,
    errors: parser.errors,
    warnings: parser.warnings,
  };
}
