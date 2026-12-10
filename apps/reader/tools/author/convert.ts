import type { ContentError } from '../../src/content/errors.js';
import { parseContentText } from '../../src/content/parse.js';
import { type Diagnostic, MAX_DIAGNOSTICS, parseVerseText } from './syntax.js';

// Verse text -> a schema v2 book (v3 with `schema: 3`, #186), validated by the reader's own parser
// (#125 AC2, Q4: no second copy of the schema or its limits). Pure: no I/O,
// so an in-app page can reuse it later (Q1).

export type { Diagnostic } from './syntax.js';

export type ConvertResult =
  | { ok: true; json: string; warnings: Diagnostic[] }
  | { ok: false; errors: Diagnostic[]; warnings: Diagnostic[] };

/** At most this many errors are listed, then "and N more" (security C7). */
export const MAX_ERRORS = MAX_DIAGNOSTICS;

/**
 * Converts verse text to schema v2 (or v3) JSON: 2-space indent, fixed key order,
 * trailing newline (AC3). Returns every syntax error, or the reader's first
 * content error mapped back to its input line, and never a partial result
 * (AC6, AC7). Never throws.
 */
export function convertVerseText(text: string): ConvertResult {
  const syntax = parseVerseText(text);
  if (syntax.errors.length > 0) {
    return { ok: false, errors: syntax.errors, warnings: syntax.warnings };
  }
  let json: string;
  try {
    json = `${JSON.stringify(syntax.document, null, 2)}\n`;
  } catch {
    // Only a string longer than the engine allows can fail here.
    return {
      ok: false,
      errors: [{ line: null, message: 'the book is too large to convert' }],
      warnings: syntax.warnings,
    };
  }
  const checked = parseContentText(json);
  if (checked.ok) return { ok: true, json, warnings: syntax.warnings };
  return {
    ok: false,
    errors: [readerError(checked.error, syntax.sourceMap)],
    warnings: syntax.warnings,
  };
}

/**
 * The reader's typed error, with its own detail unchanged (AC7), on the line
 * of the block, page or flag it names. A document-level problem is a
 * "header" problem.
 */
function readerError(error: ContentError, sourceMap: ReadonlyMap<string, number>): Diagnostic {
  if (error.kind !== 'invalid-content') {
    // The converter always writes valid JSON with schemaVersion 2 or 3.
    return { line: null, message: `the reader refused the output (${error.kind})` };
  }
  if (error.path === '') return { line: null, message: `header: ${error.detail}` };
  const line = sourceMap.get(error.path);
  if (line !== undefined) return { line, message: error.detail };
  return { line: null, message: `${error.path}: ${error.detail}` };
}
