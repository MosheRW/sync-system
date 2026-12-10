import type { ContentIdIssue } from './content-id.js';
import type { ContentError, InvalidContentCode } from './errors.js';
import {
  CONTENT_LIMITS,
  CONTENT_LIMITS_V2,
  CONTENT_LIMITS_V3,
  SUPPORTED_SCHEMA,
  type SchemaRange,
} from './limits.js';
import { truncate } from './quote.js';
import { type ContentDocument, contentSchemaV1 } from './schema.js';
import {
  type ContentDocumentV2,
  type V2RuleIssue,
  checkV2Rules,
  contentSchemaV2,
} from './schema-v2.js';
import { type ContentDocumentV3, checkV3Rules, contentSchemaV3 } from './schema-v3.js';
import type { z } from './zod.js';

export type ParseResult =
  { ok: true; document: ContentDocument } | { ok: false; error: ContentError };

const BOM = 0xfeff;

/**
 * Raw text -> JSON -> plain-object check -> schema-version gate -> strict
 * schema (architecture P1, P2). Shared by the loader, the library plugin and
 * the tests, so bundled and fetched content are validated identically (AC2).
 * Never throws.
 */
export function parseContentText(
  text: string,
  supported: SchemaRange = SUPPORTED_SCHEMA,
): ParseResult {
  const source = text.charCodeAt(0) === BOM ? text.slice(1) : text;
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    return { ok: false, error: { kind: 'invalid-json' } };
  }
  return parseContentValue(value, supported);
}

/** A plain JSON object (security C4): not null, not an array, no odd prototype. */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

/** Validates a value produced by `JSON.parse`. Never copies or spreads it first (C4). */
export function parseContentValue(
  value: unknown,
  supported: SchemaRange = SUPPORTED_SCHEMA,
): ParseResult {
  if (!isPlainObject(value)) {
    return invalid('not-an-object', 'the file must be a JSON object');
  }
  // Version gate before full validation (P2), reading only an own property.
  if (!Object.hasOwn(value, 'schemaVersion')) {
    return { ok: false, error: { kind: 'schema-version-missing' } };
  }
  const version = value['schemaVersion'];
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return { ok: false, error: { kind: 'schema-version-invalid' } };
  }
  if (version < supported.min || version > supported.max) {
    return {
      ok: false,
      error: {
        kind: 'schema-version-unsupported',
        version,
        min: supported.min,
        max: supported.max,
      },
    };
  }

  // Exact dispatch (security C2): a version this build has no schema for is
  // unsupported, even when a caller passes a wider range.
  if (version === 1) {
    const result = contentSchemaV1.safeParse(value, { reportInput: true });
    if (result.success) return { ok: true, document: result.data };
    return refused(result.error.issues[0]);
  }
  if (version === 2) {
    const result = contentSchemaV2.safeParse(value, { reportInput: true });
    if (!result.success) return refused(result.error.issues[0]);
    // Per-type rules and cross-references, on the typed document only (L1).
    const issue = checkV2Rules(result.data, quote);
    if (issue) return ruleBroken(issue);
    // `checkV2Rules` has checked every per-type rule the type below states.
    const document = result.data as ContentDocumentV2;
    return { ok: true, document };
  }
  if (version === 3) {
    const result = contentSchemaV3.safeParse(value, { reportInput: true });
    if (!result.success) return refused(result.error.issues[0]);
    // Every v2 rule with the v3 fields map, then the v3 rules (ADR 0036).
    const issue = checkV3Rules(result.data, quote);
    if (issue) return ruleBroken(issue);
    // `checkV3Rules` has checked every per-type rule the type below states.
    const document = result.data as ContentDocumentV3;
    return { ok: true, document };
  }
  return {
    ok: false,
    error: { kind: 'schema-version-unsupported', version, min: supported.min, max: supported.max },
  };
}

function ruleBroken(issue: V2RuleIssue): ParseResult {
  return {
    ok: false,
    error: {
      kind: 'invalid-content',
      path: pathLabel(issue.path),
      code: issue.code,
      detail: issue.detail,
    },
  };
}

function refused(issue: z.core.$ZodIssue | undefined): ParseResult {
  if (!issue) return invalid('wrong-type', 'the file is not valid');
  return { ok: false, error: describeIssue(issue) };
}

function invalid(code: InvalidContentCode, detail: string): ParseResult {
  return { ok: false, error: { kind: 'invalid-content', path: '', code, detail } };
}

/**
 * `['pages', 2, 'blocks', 1, 'dir']` -> "Page 3, block 2"; `['flags', 0]` ->
 * "flag 1"; `['pages', 2, 'notes', 1, 'title']` -> "Page 3, note 2";
 * `['pages', 2, 'blocks', 1, 'blocks', 0]` -> "Page 3, block 2, inner block 1"
 * (a section's child, #190). Built from integer segments only (security S12).
 */
export function pathLabel(path: readonly PropertyKey[]): string {
  const parts: string[] = [];
  let inBlock = false;
  for (let i = 0; i < path.length; i++) {
    const key = path[i];
    const next = path[i + 1];
    if (key === 'pages' && typeof next === 'number') {
      parts.push(`Page ${next + 1}`);
      inBlock = false;
      i++;
    } else if (key === 'blocks' && typeof next === 'number') {
      parts.push(inBlock ? `inner block ${next + 1}` : `block ${next + 1}`);
      inBlock = true;
      i++;
    } else if (key === 'flags' && typeof next === 'number') {
      parts.push(`flag ${next + 1}`);
      i++;
    } else if (key === 'notes' && typeof next === 'number') {
      parts.push(`note ${next + 1}`);
      i++;
    }
  }
  return parts.join(', ');
}

/** The field the issue is about: the last string key in the path. */
function fieldOf(path: readonly PropertyKey[]): string | undefined {
  for (let i = path.length - 1; i >= 0; i--) {
    const key = path[i];
    if (typeof key === 'string') return key;
  }
  return undefined;
}

function quote(value: unknown): string {
  if (typeof value === 'string') return `"${truncate(value)}"`;
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return String(value);
  }
  return Array.isArray(value) ? 'a list' : 'an object';
}

function typeName(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'a list';
  if (typeof value === 'object') return 'an object';
  return `a ${typeof value}`;
}

// `Map`s, never object literals indexed by a string (security L3).
const EXPECTED = new Map<string, string>([
  ['string', 'text'],
  ['array', 'a list'],
  ['tuple', 'a list of two texts'],
  ['object', 'an object'],
  ['number', 'a number'],
  ['boolean', 'true or false'],
  ['int', 'a whole number'],
]);

const FIELD_NAMES = new Map<string, string>([
  ['dir', 'direction'],
  ['type', 'block type'],
  ['lang', 'language tag'],
  ['pages', 'pages'],
  ['blocks', 'blocks'],
  ['text', 'text'],
  ['title', 'title'],
  ['contentId', 'content ID'],
  ['schemaVersion', 'schema version'],
  ['label', 'label'],
  ['parts', 'parts'],
  ['when', 'condition'],
  ['flags', 'flags'],
  ['id', 'flag ID'],
  ['firstWordEmphasis', 'first-word emphasis'],
  ['quoteMarks', 'quote marks'],
  ['justify', 'justify'],
  ['repeat', 'repeat'],
  ['layout', 'layout'],
  ['notes', 'notes'],
]);

/** The code a custom issue asks for (`params.contentCode`): an explicit switch (L3). */
function customCode(code: unknown): InvalidContentCode {
  switch (code) {
    case 'unknown-field':
      return 'unknown-field';
    case 'missing-field':
      return 'missing-field';
    case 'invalid-value':
      return 'invalid-value';
    default:
      return 'wrong-type';
  }
}

function describeIssue(issue: z.core.$ZodIssue): ContentError {
  const path = pathLabel(issue.path);
  const field = fieldOf(issue.path);
  const last = issue.path[issue.path.length - 1];
  const name =
    field === 'parts' && typeof last === 'number'
      ? `part ${last + 1}`
      : field === 'flags' && typeof last === 'number'
        ? 'flag'
        : field === 'notes' && typeof last === 'number'
          ? 'note'
          : field === 'id' && issue.path.includes('notes')
            ? 'note ID'
            : field
              ? (FIELD_NAMES.get(field) ?? `"${truncate(field)}"`)
              : 'value';
  const make = (
    code: InvalidContentCode,
    detail: string,
    contentIdIssue?: ContentIdIssue,
  ): ContentError =>
    contentIdIssue
      ? { kind: 'invalid-content', path, code, detail, contentIdIssue }
      : { kind: 'invalid-content', path, code, detail };

  switch (issue.code) {
    case 'unrecognized_keys':
      return make('unknown-field', `unknown field "${truncate(issue.keys[0] ?? '')}"`);
    case 'invalid_type': {
      if (issue.input === undefined) return make('missing-field', `missing ${name}`);
      const expected = EXPECTED.get(issue.expected) ?? issue.expected;
      return make('wrong-type', `${name} must be ${expected}, not ${typeName(issue.input)}`);
    }
    case 'invalid_value':
      return make('invalid-value', `unknown ${name} ${quote(issue.input)}`);
    case 'invalid_format':
      return make('invalid-lang', `${name} is not valid: ${quote(issue.input)}`);
    case 'too_small':
      if (issue.origin === 'number') {
        return make('invalid-value', `${name} must be at least ${String(issue.minimum)}`);
      }
      if (field === 'blocks') return make('empty', 'has no blocks');
      if (field === 'pages') return make('empty', 'has no pages');
      if (field === 'flags') return make('empty', 'has no flags');
      if (field === 'notes') return make('empty', 'has no notes');
      if (field === 'parts' && issue.origin === 'array') {
        return make('wrong-type', 'parts must be a list of two texts');
      }
      return make('empty', `${name} is empty`);
    case 'too_big':
      if (issue.origin === 'number') {
        return make('invalid-value', `${name} must be at most ${String(issue.maximum)}`);
      }
      if (field === 'blocks') {
        return make('too-many', `has more than ${CONTENT_LIMITS.blocksPerPage} blocks`);
      }
      if (field === 'pages') return make('too-many', `has more than ${CONTENT_LIMITS.pages} pages`);
      if (field === 'flags') {
        return make('too-many', `has more than ${CONTENT_LIMITS_V2.flags} flags`);
      }
      if (field === 'notes') {
        return make('too-many', `has more than ${CONTENT_LIMITS_V3.notesPerPage} notes`);
      }
      if (field === 'parts' && issue.origin === 'array') {
        return make('wrong-type', 'parts must be a list of two texts');
      }
      return make('too-long', `${name} is longer than ${String(issue.maximum)} characters`);
    case 'custom': {
      const params = issue.params as
        { contentIdIssue?: ContentIdIssue; contentCode?: unknown } | undefined;
      if (params?.contentIdIssue) {
        return make('invalid-content-id', issue.message, params.contentIdIssue);
      }
      if (params?.contentCode !== undefined) {
        return make(customCode(params.contentCode), `${name} ${issue.message}`);
      }
      return make('invalid-text', `${name} ${issue.message}`);
    }
    default:
      return make('wrong-type', `${name} is not valid`);
  }
}
