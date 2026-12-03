import { contentIdIssue, describeContentIdIssue } from './content-id.js';
import { CONTENT_LIMITS } from './limits.js';
import type { BlockV2, ContentDocumentV2, PageV2 } from './schema-v2.js';
import { z } from './zod.js';

/** BCP 47 syntax (not registry) check, ADR 0004. */
export const LANG_PATTERN = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/;

/** A lone UTF-16 surrogate: not I-JSON (RFC 8785), refused (security F8). */
const LONE_SURROGATE = /[\u{D800}-\u{DFFF}]/u;

export function isWellFormedText(value: string): boolean {
  return !LONE_SURROGATE.test(value);
}

export const WELL_FORMED = { message: 'contains a lone surrogate (invalid Unicode)' };

export const lang = z.string().max(CONTENT_LIMITS.langLength).regex(LANG_PATTERN);
export const pageDir = z.enum(['ltr', 'rtl']);
export const blockDir = z.enum(['ltr', 'rtl', 'auto']);

export const contentId = z.string().superRefine((value, ctx) => {
  const issue = contentIdIssue(value);
  if (issue) {
    ctx.addIssue({
      code: 'custom',
      message: describeContentIdIssue(issue),
      params: { contentIdIssue: issue },
    });
  }
});

export const blockSchema = z.strictObject({
  text: z.string().max(CONTENT_LIMITS.textLength).refine(isWellFormedText, WELL_FORMED),
  dir: blockDir.optional(),
  lang: lang.optional(),
  type: z.enum(['paragraph', 'heading']).optional(),
});

export const pageSchema = z.strictObject({
  dir: pageDir.optional(),
  lang: lang.optional(),
  blocks: z.array(blockSchema).min(1).max(CONTENT_LIMITS.blocksPerPage),
});

/** Content schema v1 (ADR 0004): strict at every level (C1, security C4). */
export const contentSchemaV1 = z.strictObject({
  schemaVersion: z.literal(1),
  contentId,
  title: z
    .string()
    .min(1)
    .max(CONTENT_LIMITS.titleLength)
    .refine(isWellFormedText, WELL_FORMED)
    .optional(),
  lang: lang.optional(),
  dir: pageDir.optional(),
  pages: z.array(pageSchema).min(1).max(CONTENT_LIMITS.pages),
});

export type ContentDocumentV1 = z.infer<typeof contentSchemaV1>;
export type PageV1 = ContentDocumentV1['pages'][number];
export type BlockV1 = PageV1['blocks'][number];

/** Any validated document: v1 or v2 (ADR 0028). */
export type ContentDocument = ContentDocumentV1 | ContentDocumentV2;
/**
 * A page and a block as the renderer sees them. Every v2 field is optional,
 * so a v1 page or block is structurally a v2 one.
 */
export type Page = PageV2;
export type Block = BlockV2;
export type Direction = 'ltr' | 'rtl';
export type BlockDirection = Direction | 'auto';
