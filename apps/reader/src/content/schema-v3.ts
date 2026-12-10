import { type InlineNode, codePointPosition, inlineIssueMessage, parseInline } from './inline.js';
import { CONTENT_LIMITS_V3 } from './limits.js';
import { pageNoteIds } from './notes.js';
import { WELL_FORMED, isWellFormedText } from './schema.js';
import {
  type AllowedFields,
  FLAG_ID_PATTERN,
  COMMON_BLOCK_FIELDS_V2,
  type ContentDocumentV2,
  type InstructionBlockV2,
  type PageV2,
  type TextBlockV2,
  type V2RuleIssue,
  VERSE_BLOCK_FIELDS_V2,
  type VerseBlockV2,
  blockFieldsV2,
  checkV2Rules,
  documentFieldsV2,
  hasBidiControl,
  pageFieldsV2,
} from './schema-v2.js';
import { z } from './zod.js';

// Content schema v3 (ADR 0036). v3 is v2 plus `layout` at document, page and
// block level; every v2 field, rule and limit applies unchanged. Pure module,
// also compiled for the Node server. Same two steps as v2 (security L1):
//   1. `contentSchemaV3`: the structure, strict at every level (C1). No
//      `.default()`, `.transform()`, `.catch()`, `.preprocess()`, `z.coerce`
//      or `.pipe()`: the fingerprint stays a hash of the file (C3).
//   2. `checkV3Rules`: the v2 rule pass with the v3 allowed-fields map, then
//      the v3 hooks.
//
// Extension points (architecture 5.2): v3 stays open until the first reader
// release after the top of the #183 stack merges (ADR 0036 D1). Later issues
// add their fields to `blockFieldsV3` / `pageFieldsV3` / `documentFieldsV3`
// and `ALLOWED_FIELDS_V3`, and their cross-reference checks to
// `V3_RULE_HOOKS`.

/** The reading layouts (ADR 0036 B1, C1). An enum leaves room for a later layout. */
export const LAYOUTS = ['standard', 'spread'] as const;
export type Layout = (typeof LAYOUTS)[number];

/** `layout`: the enum only, no default or transform (C1). */
const layout = z.enum(LAYOUTS);

/** Every v3 block field: the v2 ones plus `layout`. */
export const blockFieldsV3 = {
  ...blockFieldsV2,
  layout: layout.optional(),
};

const blockSchemaV3 = z.strictObject(blockFieldsV3);

/**
 * A note ID (ADR 0038 A1): the flag-ID shape. The length is checked before
 * the anchored pattern (security N4); only short values reach the regex.
 */
const noteId = z
  .string()
  .min(1)
  .max(CONTENT_LIMITS_V3.flagIdLength)
  .superRefine((value, ctx) => {
    if (value.length < 1 || value.length > CONTENT_LIMITS_V3.flagIdLength) return;
    if (!FLAG_ID_PATTERN.test(value)) {
      ctx.addIssue({
        code: 'custom',
        message: 'may use only a-z, 0-9 and "-", and must start and end with a letter or digit',
        params: { contentCode: 'invalid-value' },
      });
    }
  });

const LINE_BREAK = /[\n\r\u0085\u2028\u2029]/u;
const BLANK = /^\s*$/u;

/**
 * A note title (ADR 0038 A1): a one-line button label that also appears in
 * the banner and the announcement, so the short-label rules of ADR 0028
 * (well formed, no bidi control, security N4) and no line break or blank.
 */
const noteTitle = z
  .string()
  .min(1)
  .max(CONTENT_LIMITS_V3.noteTitleLength)
  .refine(isWellFormedText, WELL_FORMED)
  .refine((value) => !hasBidiControl(value), { message: 'contains a bidi control character' })
  .refine((value) => !LINE_BREAK.test(value), {
    message: 'must be one line',
    params: { contentCode: 'invalid-value' },
  })
  .refine((value) => !BLANK.test(value), {
    message: 'is blank',
    params: { contentCode: 'invalid-value' },
  });

/** A note text: rich text (ADR 0037 grammar), checked by `checkNoteTexts`. */
const noteText = z
  .string()
  .min(1)
  .max(CONTENT_LIMITS_V3.noteTextLength)
  .refine(isWellFormedText, WELL_FORMED);

const noteSchema = z.strictObject({ id: noteId, title: noteTitle, text: noteText });

/** The v3 page fields other than `blocks`. */
export const pageFieldsV3 = {
  ...pageFieldsV2,
  layout: layout.optional(),
  // Page notes (#184, ADR 0038 A1): 1-20, the count checked before the entries.
  notes: z.array(noteSchema).min(1).max(CONTENT_LIMITS_V3.notesPerPage).optional(),
};

const pageSchemaV3 = z.strictObject({
  ...pageFieldsV3,
  blocks: z.array(blockSchemaV3).min(1).max(CONTENT_LIMITS_V3.blocksPerPage),
});

/** The v3 document fields other than `schemaVersion` and `pages`. */
export const documentFieldsV3 = {
  ...documentFieldsV2,
  layout: layout.optional(),
};

/** Content schema v3, structure only (ADR 0036): strict at every level (C1). */
export const contentSchemaV3 = z.strictObject({
  schemaVersion: z.literal(3),
  ...documentFieldsV3,
  pages: z.array(pageSchemaV3).min(1).max(CONTENT_LIMITS_V3.pages),
});

/** A v3 document that passed the structure step, before the rules. */
export type ParsedV3 = z.infer<typeof contentSchemaV3>;

/**
 * Fields allowed per v3 block type. `layout` is allowed on paragraph,
 * heading and verse; on `instruction` it is refused as an unknown field
 * (ADR 0036 B1, security C1).
 */
export const ALLOWED_FIELDS_V3: AllowedFields = new Map<string, ReadonlySet<string>>([
  ['paragraph', new Set<string>([...COMMON_BLOCK_FIELDS_V2, 'layout'])],
  ['heading', new Set<string>([...COMMON_BLOCK_FIELDS_V2, 'layout'])],
  ['instruction', new Set<string>(COMMON_BLOCK_FIELDS_V2)],
  ['verse', new Set<string>([...VERSE_BLOCK_FIELDS_V2, 'layout'])],
]);

/** A v3-only rule: runs on a document that passed the structure and the v2 rules. */
export type V3RuleHook = (doc: ParsedV3, quote: (value: string) => string) => V2RuleIssue | null;

/**
 * The rich-text strings of a block (ADR 0037 C1): verse `text` and both
 * `parts` halves, paragraph `text`. Headings and instructions are plain.
 * Each comes with its path below the block and its author-facing name.
 */
function richTextFields(
  block: ParsedV3['pages'][number]['blocks'][number],
): { path: (string | number)[]; name: string; text: string }[] {
  const type = block.type ?? 'paragraph';
  if (type === 'verse') {
    if (block.parts !== undefined) {
      return [
        { path: ['parts', 0], name: 'part 1', text: block.parts[0] },
        { path: ['parts', 1], name: 'part 2', text: block.parts[1] },
      ];
    }
    return block.text === undefined ? [] : [{ path: ['text'], name: 'text', text: block.text }];
  }
  if (type === 'paragraph' && block.text !== undefined) {
    return [{ path: ['text'], name: 'text', text: block.text }];
  }
  return [];
}

/**
 * Inline emphasis (ADR 0037 B1): every rich-text string must parse without
 * an issue; the first issue refuses the book with its field and position.
 * The detail is constant text and a number, never file text (E7). Linear in
 * the size of the document (E4).
 */
export const checkInlineEmphasis: V3RuleHook = (doc) => {
  for (let p = 0; p < doc.pages.length; p++) {
    const blocks = doc.pages[p]!.blocks;
    for (let b = 0; b < blocks.length; b++) {
      for (const field of richTextFields(blocks[b]!)) {
        const issue = parseInline(field.text).issues[0];
        if (issue === undefined) continue;
        const position = codePointPosition(field.text, issue.offset);
        return {
          path: ['pages', p, 'blocks', b, ...field.path],
          code: 'invalid-text',
          detail: `${field.name}: ${inlineIssueMessage(issue.code, position)}`,
        };
      }
    }
  }
  return null;
};

function hasNote(nodes: readonly InlineNode[]): boolean {
  return pageNoteIds(nodes).length > 0;
}

/**
 * Note IDs are unique on their page (ADR 0038 A1). IDs have passed the
 * length and pattern checks, so the quoted ID is short (security L3); they
 * are kept in a `Set` (N4).
 */
export const checkNoteIds: V3RuleHook = (doc, quote) => {
  for (let p = 0; p < doc.pages.length; p++) {
    const notes = doc.pages[p]!.notes ?? [];
    const seen = new Set<string>();
    for (let n = 0; n < notes.length; n++) {
      const id = notes[n]!.id;
      if (seen.has(id)) {
        return {
          path: ['pages', p, 'notes', n, 'id'],
          code: 'invalid-value',
          detail: `duplicate note ${quote(id)}`,
        };
      }
      seen.add(id);
    }
  }
  return null;
};

/**
 * Note text (ADR 0038 A1, B1): not blank, the inline grammar of ADR 0037,
 * and no `[^id]` marker (no links between notes). Constant details (E7).
 */
export const checkNoteTexts: V3RuleHook = (doc) => {
  for (let p = 0; p < doc.pages.length; p++) {
    const notes = doc.pages[p]!.notes ?? [];
    for (let n = 0; n < notes.length; n++) {
      const text = notes[n]!.text;
      const path = ['pages', p, 'notes', n, 'text'];
      if (BLANK.test(text)) return { path, code: 'empty', detail: 'text is empty' };
      const parsed = parseInline(text);
      const issue = parsed.issues[0];
      if (issue !== undefined) {
        const position = codePointPosition(text, issue.offset);
        return {
          path,
          code: 'invalid-text',
          detail: `text: ${inlineIssueMessage(issue.code, position)}`,
        };
      }
      if (hasNote(parsed.nodes)) {
        return { path, code: 'invalid-text', detail: 'text: a note cannot link to another note' };
      }
    }
  }
  return null;
};

/**
 * Every `[^id]` in a page's rich text names a note of that page (ADR 0038
 * B1). Resolved through a per-page `Map`-like `Set` of IDs (N4); the
 * marker's ID has the note-ID shape (the parser checks it), so the quote is
 * short. Unreferenced notes are allowed.
 */
export const checkNoteReferences: V3RuleHook = (doc, quote) => {
  for (let p = 0; p < doc.pages.length; p++) {
    const page = doc.pages[p]!;
    const known = new Set<string>((page.notes ?? []).map((note) => note.id));
    const blocks = page.blocks;
    for (let b = 0; b < blocks.length; b++) {
      for (const field of richTextFields(blocks[b]!)) {
        for (const id of pageNoteIds(parseInline(field.text).nodes)) {
          if (known.has(id)) continue;
          return {
            path: ['pages', p, 'blocks', b, ...field.path],
            code: 'invalid-text',
            detail: `${field.name}: note ${quote(id)} is not in this page's notes`,
          };
        }
      }
    }
  }
  return null;
};

/**
 * The v3-only rules, in order (#184 architecture 5.1): note IDs, note text,
 * the inline grammar of the blocks (#186), then the page markers.
 */
export const V3_RULE_HOOKS: readonly V3RuleHook[] = [
  checkNoteIds,
  checkNoteTexts,
  checkInlineEmphasis,
  checkNoteReferences,
];

/**
 * Step 2 for v3: every v2 rule (per-type fields with the v3 map, flag IDs,
 * `when` declared, parts not blank, the repeat cap), then the v3 hooks.
 * Returns the first problem, or `null`. Never throws.
 */
export function checkV3Rules(doc: ParsedV3, quote: (value: string) => string): V2RuleIssue | null {
  const issue = checkV2Rules(doc, quote, ALLOWED_FIELDS_V3);
  if (issue) return issue;
  for (const hook of V3_RULE_HOOKS) {
    const found = hook(doc, quote);
    if (found) return found;
  }
  return null;
}

// The v3 document as the app uses it, after both steps (ADR 0036 "Decision").

/** The `layout` option, at document, page and block level (closest wins). */
export type LayoutOption = { layout?: Layout };

export type TextBlockV3 = TextBlockV2 & LayoutOption;
export type VerseBlockV3 = VerseBlockV2 & LayoutOption;
/** `layout` is refused on instructions (an unknown field there). */
export type InstructionBlockV3 = InstructionBlockV2;
export type BlockV3 = TextBlockV3 | VerseBlockV3 | InstructionBlockV3;

/** A page note (#184, ADR 0038 A1). */
export type NoteV3 = { id: string; title: string; text: string };

export type PageV3 = Omit<PageV2, 'blocks'> &
  LayoutOption & {
    blocks: BlockV3[];
    /** 1-20, IDs unique on the page (ADR 0038 A1). */
    notes?: NoteV3[];
  };

export type ContentDocumentV3 = Omit<ContentDocumentV2, 'schemaVersion' | 'pages'> &
  LayoutOption & {
    schemaVersion: 3;
    pages: PageV3[];
  };
