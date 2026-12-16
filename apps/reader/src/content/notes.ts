import { forEachPageBlock } from './blocks.js';
import { type InlineNode, parseInline } from './inline.js';

// Page notes (#184, ADR 0038 C1). Pure module, also compiled for the Node
// server. Numbering: the first marker of each known note in the page's
// blocks in file order (a counted section's children in place, #190),
// counting blocks a flag hides, so every member sees the same numbers
// whatever their flags; then the never-referenced notes in list order. Note IDs live only in a `Map` here (security N4, N5): never an
// object key, never in the DOM.

/** A note as the page holds it (schema v3, ADR 0038 A1). */
export interface NoteSource {
  readonly id: string;
  readonly title: string;
  readonly text: string;
}

/** The block fields the numbering reads (schema v3 rich-text fields, ADR 0037 C1). */
export interface NoteBlockSource {
  readonly type?: string | undefined;
  readonly text?: string | undefined;
  readonly parts?: readonly [string, string] | undefined;
  /** A counted section's children (#190); read one level deep only. */
  readonly blocks?: readonly NoteBlockSource[] | undefined;
}

export interface NotePageSource {
  readonly blocks: readonly NoteBlockSource[];
  readonly notes?: readonly NoteSource[] | undefined;
}

export interface PageNote {
  /** Position in the page's `notes` (the index on the group position). */
  readonly index: number;
  /** 1-based display number (C1). */
  readonly number: number;
  readonly id: string;
  readonly title: string;
  readonly text: string;
  /** At least one marker names it, in any block (hidden ones included). */
  readonly referenced: boolean;
}

export interface PageNoteTable {
  /** In number order. */
  readonly notes: readonly PageNote[];
  /** In file order (`byIndex[i].index === i`). */
  readonly byIndex: readonly PageNote[];
  /** The note's index for an ID: a `Map` lookup, never an object key. */
  indexOf(id: string): number | undefined;
}

/** The note IDs of a parsed rich text, in order (a repeat stays). */
export function pageNoteIds(nodes: readonly InlineNode[]): string[] {
  const ids: string[] = [];
  collect(nodes, ids);
  return ids;
}

function collect(nodes: readonly InlineNode[], into: string[]): void {
  // Parser output is at most three levels deep (ADR 0037, E5).
  for (const node of nodes) {
    if (node.kind === 'note') into.push(node.id);
    else if (node.kind !== 'text') collect(node.children, into);
  }
}

/**
 * The rich-text strings of a block in reading order: verse `text`, or
 * `parts[0]` then `parts[1]`; paragraph `text`. Headings and instructions
 * are plain (ADR 0037 C1).
 */
export function richTextsOf(block: NoteBlockSource): string[] {
  const type = block.type ?? 'paragraph';
  if (type === 'verse') {
    if (block.parts !== undefined) return [block.parts[0], block.parts[1]];
    return block.text === undefined ? [] : [block.text];
  }
  if (type === 'paragraph' && block.text !== undefined) return [block.text];
  return [];
}

/**
 * The page's note table, or `null` for a page without notes. O(total text
 * length of the page); callers memoise it per page object.
 */
export function buildPageNoteTable(page: NotePageSource): PageNoteTable | null {
  const source = page.notes;
  if (source === undefined || source.length === 0) return null;
  const ids = new Map<string, number>();
  for (let i = 0; i < source.length; i++) {
    // The first of a duplicated ID wins (validation refuses duplicates).
    if (!ids.has(source[i]!.id)) ids.set(source[i]!.id, i);
  }

  const numberOf = new Map<number, number>();
  let next = 1;
  forEachPageBlock(page, (block) => {
    for (const text of richTextsOf(block)) {
      for (const id of pageNoteIds(parseInline(text).nodes)) {
        const index = ids.get(id);
        if (index === undefined || numberOf.has(index)) continue;
        numberOf.set(index, next++);
      }
    }
  });
  const referenced = new Set(numberOf.keys());
  for (let i = 0; i < source.length; i++) {
    if (!numberOf.has(i)) numberOf.set(i, next++);
  }

  const byIndex: PageNote[] = source.map((note, index) =>
    Object.freeze({
      index,
      number: numberOf.get(index)!,
      id: note.id,
      title: note.title,
      text: note.text,
      referenced: referenced.has(index),
    }),
  );
  const notes = [...byIndex].sort((a, b) => a.number - b.number);
  return Object.freeze({
    notes: Object.freeze(notes),
    byIndex: Object.freeze(byIndex),
    indexOf: (id: string) => ids.get(id),
  });
}

/**
 * The note count of every page (ADR 0038 D1): the book-fit check of the
 * group position (security N2) and the version a leader sends. `null` for a
 * book without any note, which keeps today's v1/v2 positions.
 */
export function pageNoteCounts(doc: {
  readonly pages: readonly object[];
}): readonly number[] | null {
  let any = false;
  const counts = doc.pages.map((page) => {
    // Only a v3 page has `notes` (a validated array when present).
    const notes = (page as { notes?: unknown }).notes;
    const n = Array.isArray(notes) ? notes.length : 0;
    if (n > 0) any = true;
    return n;
  });
  return any ? Object.freeze(counts) : null;
}
