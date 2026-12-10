import { CONTENT_LIMITS_V2 } from './limits.js';
import {
  type BlockDirection,
  type Direction,
  WELL_FORMED,
  blockDir,
  contentId,
  isWellFormedText,
  lang,
  pageDir,
} from './schema.js';
import { z } from './zod.js';

// Content schema v2 (ADR 0028). Pure module, also compiled for the Node
// server. Two steps, so no rule ever runs on unvalidated data (security L1):
//   1. `contentSchemaV2`: the structure, strict at every level, every field's
//      own type and caps. No `.default()`, `.transform()`, `.catch()`,
//      `.preprocess()`, `z.coerce` or `.pipe()`: the validated value is the
//      file's own data, so the fingerprint stays a hash of the file (C3).
//   2. `checkV2Rules`: the per-type block rules and the cross-references
//      (flag IDs unique, every `when` declared), on the successfully parsed,
//      typed document only. It never throws.

/** Flag ID: lowercase letters, digits and `-`, starting and ending with a letter or digit. */
export const FLAG_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;

/**
 * Bidi embedding, override, isolate and mark characters, refused in the short
 * single-line fields (verse `label`, flag `label`) so two labels cannot look
 * alike or show in a misleading order (Gate 2, security L4). Body text keeps
 * them: authors may need them there.
 */
export const BIDI_CONTROL = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;

export function hasBidiControl(value: string): boolean {
  return BIDI_CONTROL.test(value);
}

/** True for a valid flag ID. The length is checked before the pattern (C4). */
export function isFlagId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= CONTENT_LIMITS_V2.flagIdLength &&
    FLAG_ID_PATTERN.test(value)
  );
}

const NO_BIDI = { message: 'contains a bidi control character' };

/** A short single-line string from the file: verse and flag labels (and, in v3, section labels). */
export function shortLabel(max: number) {
  return z
    .string()
    .min(1)
    .max(max)
    .refine(isWellFormedText, WELL_FORMED)
    .refine((value) => !hasBidiControl(value), NO_BIDI);
}

const flagId = z
  .string()
  .min(1)
  .max(CONTENT_LIMITS_V2.flagIdLength)
  .superRefine((value, ctx) => {
    // Length first, then the anchored, bounded pattern (C4); the `max` check
    // above has already reported a long value, so only short ones get here
    // to the regex.
    if (value.length < 1 || value.length > CONTENT_LIMITS_V2.flagIdLength) return;
    if (!FLAG_ID_PATTERN.test(value)) {
      ctx.addIssue({
        code: 'custom',
        message: 'may use only a-z, 0-9 and "-", and must start and end with a letter or digit',
        params: { contentCode: 'invalid-value' },
      });
    }
  });

const flagSchema = z.strictObject({
  id: flagId,
  label: shortLabel(CONTENT_LIMITS_V2.flagLabelLength),
});

const bodyText = (max: number) => z.string().max(max).refine(isWellFormedText, WELL_FORMED);

const part = z
  .string()
  .min(1)
  .max(CONTENT_LIMITS_V2.partLength)
  .refine(isWellFormedText, WELL_FORMED);

/**
 * Every v2 block field, each optional with its own type and caps. Which
 * fields a block may use, and which it needs, depends on its `type`:
 * `checkV2Rules` decides that after this structure has passed. Exported so
 * schema v3 (ADR 0036) builds on the same definitions; v2 itself is unchanged.
 */
export const blockFieldsV2 = {
  type: z.enum(['paragraph', 'heading', 'verse', 'instruction']).optional(),
  text: bodyText(CONTENT_LIMITS_V2.textLength).optional(),
  dir: blockDir.optional(),
  lang: lang.optional(),
  // At most 32 characters, checked here, before any lookup (security L2).
  when: z.string().min(1).max(CONTENT_LIMITS_V2.flagIdLength).optional(),
  label: shortLabel(CONTENT_LIMITS_V2.labelLength).optional(),
  parts: z.tuple([part, part]).optional(),
  firstWordEmphasis: z.boolean().optional(),
  quoteMarks: z.boolean().optional(),
  justify: z.boolean().optional(),
  // Verse only (ADR 0032): how many times the verse is recited. No coercion
  // or default (C3, #124 C11): `"3"` and `2.5` are refused.
  repeat: z
    .number()
    .int()
    .min(CONTENT_LIMITS_V2.repeatMin)
    .max(CONTENT_LIMITS_V2.repeatMax)
    .optional(),
};

const blockSchemaV2 = z.strictObject(blockFieldsV2);

/** The v2 page fields other than `blocks` (each schema version adds its own block list). */
export const pageFieldsV2 = {
  dir: pageDir.optional(),
  lang: lang.optional(),
  firstWordEmphasis: z.boolean().optional(),
  quoteMarks: z.boolean().optional(),
  justify: z.boolean().optional(),
};

const pageSchemaV2 = z.strictObject({
  ...pageFieldsV2,
  blocks: z.array(blockSchemaV2).min(1).max(CONTENT_LIMITS_V2.blocksPerPage),
});

/** The v2 document fields other than `schemaVersion` and `pages`. */
export const documentFieldsV2 = {
  contentId,
  title: z
    .string()
    .min(1)
    .max(CONTENT_LIMITS_V2.titleLength)
    .refine(isWellFormedText, WELL_FORMED)
    .optional(),
  lang: lang.optional(),
  dir: pageDir.optional(),
  firstWordEmphasis: z.boolean().optional(),
  quoteMarks: z.boolean().optional(),
  justify: z.boolean().optional(),
  flags: z.array(flagSchema).min(1).max(CONTENT_LIMITS_V2.flags).optional(),
};

/** Content schema v2, structure only (ADR 0028): strict at every level (C4). */
export const contentSchemaV2 = z.strictObject({
  schemaVersion: z.literal(2),
  ...documentFieldsV2,
  pages: z.array(pageSchemaV2).min(1).max(CONTENT_LIMITS_V2.pages),
});

/** A v2 document that passed the structure step, before the rules. */
export type ParsedV2 = z.infer<typeof contentSchemaV2>;

// The v2 document as the app uses it, after both steps (ADR 0028 "Decision").

// Type aliases, not interfaces, so a document is assignable to
// `CanonicalJsonValue` (the fingerprint input).

/** The three display options, at document, page and verse level (closest wins). */
export type DisplayOptions = {
  firstWordEmphasis?: boolean;
  quoteMarks?: boolean;
  justify?: boolean;
};

export type DisplayOption = keyof DisplayOptions;

export type Flag = {
  id: string;
  label: string;
};

type BlockCommon = {
  dir?: BlockDirection;
  lang?: string;
  /** A declared flag ID: the block is shown only while that flag is on. */
  when?: string;
};

export type TextBlockV2 = BlockCommon & {
  type?: 'paragraph' | 'heading';
  text: string;
};

export type VerseBlockV2 = BlockCommon &
  DisplayOptions & {
    type: 'verse';
    label?: string;
    /** Exactly one of `text` and `parts`. */
    text?: string;
    parts?: [string, string];
    /** Integer 2-1000: the verse is recited this many times (ADR 0032). */
    repeat?: number;
  };

export type InstructionBlockV2 = BlockCommon & {
  type: 'instruction';
  text: string;
};

export type BlockV2 = TextBlockV2 | VerseBlockV2 | InstructionBlockV2;

export type PageV2 = DisplayOptions & {
  dir?: Direction;
  lang?: string;
  blocks: BlockV2[];
};

export type ContentDocumentV2 = DisplayOptions & {
  schemaVersion: 2;
  contentId: string;
  title?: string;
  lang?: string;
  dir?: Direction;
  flags?: Flag[];
  pages: PageV2[];
};

/** A rule broken in step 2: a path in the file and an existing error code (AC3). */
export interface V2RuleIssue {
  path: (string | number)[];
  /** `invalid-text` is only reported by a v3 rule (inline emphasis, ADR 0037). */
  code:
    | 'unknown-field'
    | 'missing-field'
    | 'invalid-value'
    | 'invalid-text'
    | 'empty'
    | 'too-long'
    | 'too-many';
  /** Author-facing text; file values are already quoted and truncated. */
  detail: string;
}

type ParsedBlockV2 = ParsedV2['pages'][number]['blocks'][number];
type BlockField = keyof ParsedBlockV2;
/**
 * The block shape the per-type rules read: a v2 block, or a later version's
 * whose `type` enum is wider (v3 `section`, #190). Unknown types are refused
 * by the allowed-fields map.
 */
export type RuleBlock = Omit<ParsedBlockV2, 'type'> & { readonly type?: string | undefined };

/** Fields every v2 block type may use. */
export const COMMON_BLOCK_FIELDS_V2: readonly BlockField[] = [
  'type',
  'text',
  'dir',
  'lang',
  'when',
];
/** Fields a v2 verse may use. */
export const VERSE_BLOCK_FIELDS_V2: readonly BlockField[] = [
  ...COMMON_BLOCK_FIELDS_V2,
  'label',
  'parts',
  'firstWordEmphasis',
  'quoteMarks',
  'justify',
  'repeat',
];

/** Fields allowed per block type: a `Map`, never an object lookup (L3). */
export type AllowedFields = ReadonlyMap<string, ReadonlySet<string>>;

/** Fields allowed per v2 block type (ADR 0028 B1). */
export const ALLOWED_FIELDS_V2: AllowedFields = new Map<string, ReadonlySet<string>>([
  ['paragraph', new Set<string>(COMMON_BLOCK_FIELDS_V2)],
  ['heading', new Set<string>(COMMON_BLOCK_FIELDS_V2)],
  ['instruction', new Set<string>(COMMON_BLOCK_FIELDS_V2)],
  ['verse', new Set<string>(VERSE_BLOCK_FIELDS_V2)],
]);

/**
 * The shape the rule pass reads: a v2 document, or a later version's (v3)
 * whose blocks carry more fields. The extra fields are judged by the
 * allowed-fields map the caller passes.
 */
export interface RuleDocument {
  readonly flags?: readonly { readonly id: string }[] | undefined;
  readonly pages: readonly { readonly blocks: readonly ParsedBlockV2[] }[];
}

const BLANK = /^\s*$/u;

/**
 * Step 2 (security L1, L2): per-type block rules, then the cross-references.
 * Runs only on a document that passed `contentSchemaV2`, so every value has
 * its validated type. Returns the first problem, or `null`. O(blocks); flag
 * IDs are kept in a `Set` (C4). Never throws.
 */
export function checkV2Rules(
  doc: RuleDocument,
  quote: (value: string) => string,
  allowedFields: AllowedFields = ALLOWED_FIELDS_V2,
): V2RuleIssue | null {
  const flags = checkFlags(doc, quote);
  if (flags.issue) return flags.issue;
  const declared = flags.declared;

  let counted = 0;
  for (let p = 0; p < doc.pages.length; p++) {
    const blocks = doc.pages[p]!.blocks;
    for (let b = 0; b < blocks.length; b++) {
      const block = blocks[b]!;
      const issue = checkBlockV2(block, declared, quote, allowedFields);
      if (issue) return { ...issue, path: ['pages', p, 'blocks', b, ...issue.path] };
      // The counted-verse cap (ADR 0032): it bounds the group position's counts.
      if (block.repeat !== undefined) {
        counted++;
        if (counted > CONTENT_LIMITS_V2.countedVerses) {
          return {
            path: ['pages', p, 'blocks', b, 'repeat'],
            code: 'too-many',
            detail: `has more than ${CONTENT_LIMITS_V2.countedVerses} verses with repeat`,
          };
        }
      }
    }
  }
  return null;
}

/**
 * The declared flag IDs, or the first duplicate (ADR 0028). IDs are kept in
 * a `Set` (C4). Shared with the v3 rule pass (#190).
 */
export function checkFlags(
  doc: Pick<RuleDocument, 'flags'>,
  quote: (value: string) => string,
): { issue: V2RuleIssue | null; declared: ReadonlySet<string> } {
  const declared = new Set<string>();
  const flags = doc.flags ?? [];
  for (let i = 0; i < flags.length; i++) {
    const id = flags[i]!.id;
    if (declared.has(id)) {
      return {
        issue: {
          path: ['flags', i, 'id'],
          code: 'invalid-value',
          detail: `duplicate flag ${quote(id)}`,
        },
        declared,
      };
    }
    declared.add(id);
  }
  return { issue: null, declared };
}

/**
 * The per-type rules of one block, with its path relative to the block.
 * Shared with the v3 rule pass (#190), which runs it on a section's
 * children too.
 */
export function checkBlockV2(
  block: RuleBlock,
  declared: ReadonlySet<string>,
  quote: (value: string) => string,
  allowedFields: AllowedFields,
): V2RuleIssue | null {
  const type = block.type ?? 'paragraph';
  const allowed = allowedFields.get(type);
  if (!allowed) return { path: ['type'], code: 'invalid-value', detail: 'unknown block type' };
  for (const key of Object.keys(block)) {
    if (!allowed.has(key)) {
      return { path: [key], code: 'unknown-field', detail: `unknown field ${quote(key)}` };
    }
  }

  const hasText = block.text !== undefined;
  if (type === 'verse') {
    const hasParts = block.parts !== undefined;
    if (!hasText && !hasParts) {
      return { path: ['text'], code: 'missing-field', detail: 'missing text' };
    }
    if (hasText && hasParts) {
      return {
        path: ['parts'],
        code: 'invalid-value',
        detail: 'a verse has either text or parts, not both',
      };
    }
    if (block.text !== undefined && block.text.length < 1) {
      return { path: ['text'], code: 'empty', detail: 'text is empty' };
    }
    if (block.text !== undefined && block.text.length > CONTENT_LIMITS_V2.verseTextLength) {
      return {
        path: ['text'],
        code: 'too-long',
        detail: `text is longer than ${CONTENT_LIMITS_V2.verseTextLength} characters`,
      };
    }
    if (block.parts !== undefined) {
      for (let i = 0; i < block.parts.length; i++) {
        if (BLANK.test(block.parts[i]!)) {
          return { path: ['parts', i], code: 'empty', detail: `part ${i + 1} is empty` };
        }
      }
    }
  } else if (!hasText) {
    return { path: ['text'], code: 'missing-field', detail: 'missing text' };
  } else if (type === 'instruction') {
    const text = block.text ?? '';
    if (text.length < 1) return { path: ['text'], code: 'empty', detail: 'text is empty' };
    if (text.length > CONTENT_LIMITS_V2.instructionLength) {
      return {
        path: ['text'],
        code: 'too-long',
        detail: `text is longer than ${CONTENT_LIMITS_V2.instructionLength} characters`,
      };
    }
  }

  if (block.when !== undefined && !declared.has(block.when)) {
    return { path: ['when'], code: 'invalid-value', detail: `unknown flag ${quote(block.when)}` };
  }
  return null;
}
