/**
 * Limits and name rules of the host-mounted folder (ADR 0035 R3, R6, R8,
 * security S3). Constants, not settings: more knobs would only be more ways
 * past the production memory limit.
 */
import type { ScanSpec } from './scan.js';

export interface ReadBudget {
  /** Largest file accepted, in bytes; at most `fileBytes + 1` bytes are read. */
  fileBytes: number;
  /** Files opened, valid or not (S3). */
  files: number;
  /** Bytes actually read, valid or not (S3). */
  totalBytes: number;
  /** Directory entries looked at, over every level of the subfolder (S3, L3). */
  entries: number;
}

const MIB = 1_048_576;

/**
 * `books/`: 5 MiB per file (as `?src`), 500 files, 32 MiB read (Gate 1,
 * Gate 2 Q3). Gate 2 allowed 64 MiB only if the container smoke stayed under
 * about 200 MiB peak RSS with `--memory 256m`; it measured more, so the
 * books total is the fallback, 32 MiB (`tools/smoke/mounted-resources.sh`).
 */
export const BOOK_BUDGET: Readonly<ReadBudget> = {
  fileBytes: 5 * MIB,
  files: 500,
  totalBytes: 32 * MIB,
  entries: 2000,
};

/** `fonts/`: 2 MiB per file, 20 files, 16 MiB read (Gate 1, Gate 2 Q3). */
export const FONT_BUDGET: Readonly<ReadBudget> = {
  fileBytes: 2 * MIB,
  files: 20,
  totalBytes: 16 * MIB,
  entries: 200,
};

/** Rejected-file log lines per subfolder; later ones are only counted (S3). */
export const MAX_REJECTION_LINES = 100;

/** Longest log line, in code points, after escaping (S6). */
export const MAX_LOG_LINE = 120;

/** A namespace folder or a book's slug: the content-ID part alphabet (R6). */
export const BOOK_PART_PATTERN = /^[a-z0-9][a-z0-9.-]{0,127}$/;

/**
 * A mounted font file: `Family_Name-700.woff2` (Gate 2 Q4). Group 1 is the
 * family with `_` for spaces, group 2 the optional weight (100-900 by
 * hundreds; none means 400).
 */
export const FONT_FILE_NAME_PATTERN = /^([A-Za-z0-9][A-Za-z0-9_ ]{0,63}?)(?:-([1-9]00))?\.woff2$/;

const NAME_NOT_ALLOWED = 'name not allowed';

/** `books/<namespace>/<slug>.json` (R3, R6). */
export const BOOK_SCAN: ScanSpec = {
  subfolder: 'books',
  depth: 2,
  budget: BOOK_BUDGET,
  checkFolder: (name) => (BOOK_PART_PATTERN.test(name) ? null : NAME_NOT_ALLOWED),
  checkFile: (name) => {
    if (!name.endsWith('.json')) return 'not a .json file';
    return BOOK_PART_PATTERN.test(name.slice(0, -'.json'.length)) ? null : NAME_NOT_ALLOWED;
  },
};

/** `fonts/<Family_Name>[-<weight>].woff2` (R3, R6, R9). */
export const FONT_SCAN: ScanSpec = {
  subfolder: 'fonts',
  depth: 1,
  budget: FONT_BUDGET,
  checkFile: (name) => {
    if (!name.endsWith('.woff2')) return 'not a .woff2 file';
    return FONT_FILE_NAME_PATTERN.test(name) ? null : NAME_NOT_ALLOWED;
  },
};
