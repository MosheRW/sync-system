// Schema v1 limits (ADR 0004). Fixed per schema version: changing one means a
// new schema version. Pure module, also compiled for the Node server.

export const CONTENT_LIMITS = {
  pages: 5000,
  blocksPerPage: 1000,
  textLength: 20_000,
  titleLength: 200,
  langLength: 35,
  namespaceLength: 64,
  slugLength: 128,
  /** namespace + "/" + slug; checked before any regex runs (security F7). */
  contentIdLength: 64 + 1 + 128,
} as const;

/**
 * Schema v2 limits (ADR 0028, #123 architecture section 5). The v1 limits
 * apply unchanged; these add the caps of the v2 fields. Fixed for version 2.
 */
export const CONTENT_LIMITS_V2 = {
  ...CONTENT_LIMITS,
  /** Verse `text`: 1-20000 (paragraph and heading stay 0-20000). */
  verseTextLength: 20_000,
  /** Each half of a verse's `parts`: 1-10000. */
  partLength: 10_000,
  /** Verse `label`: 1-32. */
  labelLength: 32,
  /** Instruction `text`: 1-500. */
  instructionLength: 500,
  /** Entries in `flags`: 1-32. */
  flags: 32,
  /** Flag `id` and block `when`: 1-32, checked before any pattern or lookup. */
  flagIdLength: 32,
  /** Flag `label`: 1-100. */
  flagLabelLength: 100,
  /** Verse `repeat` (ADR 0032): an integer, 2-1000. */
  repeatMin: 2,
  repeatMax: 1000,
  /** Verses with `repeat` per file (ADR 0032): at most 256. */
  countedVerses: 256,
} as const;

/**
 * Schema v3 limits (ADR 0036): v3 adds only the enum `layout`, so the v2
 * caps apply unchanged. No new caps.
 */
export const CONTENT_LIMITS_V3 = CONTENT_LIMITS_V2;

/** Schema versions this app can render (AC3, AC17). */
export interface SchemaRange {
  readonly min: number;
  readonly max: number;
}

export const SUPPORTED_SCHEMA: SchemaRange = Object.freeze({ min: 1, max: 3 });

/** Longest value quoted from a file or a URL in error details (design.md 8). */
export const QUOTE_MAX_LENGTH = 40;
