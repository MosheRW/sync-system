import type { ContentError } from '../content/errors.js';
import type { ContentDocument } from '../content/schema.js';
import { documentDir } from '../direction/effective.js';
import type { LibraryEntry } from './types.js';

/**
 * Library entries from validated books, shared by the build-time plugin
 * (`plugins/library.ts`, ADR 0005 D1) and the server's mounted folder
 * (`server/resources/books.ts`, ADR 0035), so both paths build the same
 * entry from the same document.
 */

/** The library entry of a validated book: ID, effective direction, optional title and lang. */
export function libraryEntry(document: ContentDocument): LibraryEntry {
  const entry: LibraryEntry = { contentId: document.contentId, dir: documentDir(document) };
  if (document.title !== undefined) entry.title = document.title;
  if (document.lang !== undefined) entry.lang = document.lang;
  return entry;
}

/** Plain-English summary of a refusal, for build errors and server logs (not shown to readers). */
export function describeContentError(error: ContentError): string {
  switch (error.kind) {
    case 'invalid-json':
      return 'not valid JSON (or not UTF-8)';
    case 'invalid-content':
      return error.path ? `${error.path}: ${error.detail}` : error.detail;
    case 'schema-version-missing':
      return 'missing schemaVersion';
    case 'schema-version-invalid':
      return 'schemaVersion is not a positive integer';
    case 'schema-version-unsupported':
      return `schema version ${error.version} is outside the supported range ${error.min}-${error.max}`;
    default:
      return error.kind;
  }
}
