import { CONTENT_LIMITS_V3 } from './limits.js';
import {
  type AllowedFields,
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

/** The v3 page fields other than `blocks`. */
export const pageFieldsV3 = {
  ...pageFieldsV2,
  layout: layout.optional(),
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

/** The v3-only rules, in order. None yet: #186 and #184 add theirs here. */
export const V3_RULE_HOOKS: readonly V3RuleHook[] = [];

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

export type PageV3 = Omit<PageV2, 'blocks'> & LayoutOption & { blocks: BlockV3[] };

export type ContentDocumentV3 = Omit<ContentDocumentV2, 'schemaVersion' | 'pages'> &
  LayoutOption & {
    schemaVersion: 3;
    pages: PageV3[];
  };
