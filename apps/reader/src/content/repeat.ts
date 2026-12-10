import { CONTENT_LIMITS, CONTENT_LIMITS_V2 } from './limits.js';
import { type ContentDocument, hasV2Features } from './schema.js';
import { BIDI_CONTROL } from './schema-v2.js';

/**
 * The counted items of a document (#124 ADR 0032, #190 ADR 0040 C1): every
 * top-level verse block with `repeat` and every counted section, in
 * document order (pages in order, blocks in order) over the whole validated
 * file, whatever a flag hides on this device. An item's ordinal is its index
 * in the group position's `counts` array. Both kinds are top-level blocks
 * (a verse inside a section has no `repeat`), so the key below holds.
 */
export interface CountedItem {
  /** Index in `counts` (0-based). */
  readonly ordinal: number;
  readonly kind: 'verse' | 'section';
  readonly pageIndex: number;
  /** The top-level block index. */
  readonly blockIndex: number;
  /** `N`: the item's `repeat` (2-1000). */
  readonly total: number;
  /**
   * 1-based order on its page in the file: a verse among the page's
   * top-level verses ("verse n", #124); a section among the page's sections,
   * hidden ones included ("section n", ADR 0040 D1).
   */
  readonly number: number;
  /** The item's own label, if it has one. */
  readonly label: string | undefined;
  /**
   * A section's first non-blank heading, already cleaned for a name
   * (`headingName`); `undefined` for a verse or a section without one.
   */
  readonly heading: string | undefined;
}

/** Longest heading slice a name is made from (UTF-16 units; security M1). */
const HEADING_SLICE = 320;
/** Longest name made from a heading, in code points, the ellipsis included. */
const HEADING_NAME_MAX = 80;
const BIDI_CONTROLS = new RegExp(BIDI_CONTROL.source, 'gu');
const SPACES = /\s+/gu;

/**
 * A section name from heading text (ADR 0040 D1, security S7, M1, L1): the
 * text is first cut to a bounded slice (never inside a surrogate pair), so
 * nothing below sees more than 320 units; then bidi controls are stripped
 * (the name sits in an FSI/PDI isolate they could close), every run of
 * white space, line breaks included, becomes one space (a linear pattern),
 * and the result is cut to 80 code points with "…". `undefined` when nothing
 * is left (a blank heading). Run once per loaded book, in the table.
 */
export function headingName(text: string): string | undefined {
  let end = Math.min(text.length, HEADING_SLICE);
  const last = text.charCodeAt(end - 1);
  if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
  const clean = text.slice(0, end).replace(BIDI_CONTROLS, '').replace(SPACES, ' ').trim();
  if (clean === '') return undefined;
  const points = Array.from(clean);
  if (points.length <= HEADING_NAME_MAX) return clean;
  return `${points.slice(0, HEADING_NAME_MAX - 1).join('')}…`;
}

/** The first heading child of a section that gives a non-blank name. */
function sectionHeading(
  children: readonly { readonly type?: string | undefined; readonly text?: string | undefined }[],
): string | undefined {
  for (const child of children) {
    if (child.type !== 'heading' || child.text === undefined) continue;
    const name = headingName(child.text);
    if (name !== undefined) return name;
  }
  return undefined;
}

export interface RepeatTable {
  /** In ordinal order; empty for a book without counted items. */
  readonly items: readonly CountedItem[];
  /** The ordinal of the counted item at this page and top-level block, if any. */
  ordinalOf(pageIndex: number, blockIndex: number): number | undefined;
}

/**
 * The lookup key stride (security L4): larger than any block index the
 * schemas allow, so `pageIndex * stride + blockIndex` is unique per block.
 */
export const REPEAT_KEY_STRIDE = Math.max(
  CONTENT_LIMITS.blocksPerPage,
  CONTENT_LIMITS_V2.blocksPerPage,
);

function keyOf(pageIndex: number, blockIndex: number): number {
  return pageIndex * REPEAT_KEY_STRIDE + blockIndex;
}

const EMPTY: RepeatTable = Object.freeze({
  items: Object.freeze([]),
  ordinalOf: () => undefined,
});

/**
 * Builds the table once per loaded document. Pure; O(blocks), and a
 * section's name text is cleaned here once (security S7). Lookups use a
 * numeric `Map` built from validated indices: no wire value is ever a key.
 */
export function buildRepeatTable(doc: ContentDocument): RepeatTable {
  if (!hasV2Features(doc)) return EMPTY;
  const items: CountedItem[] = [];
  const ordinals = new Map<number, number>();
  for (let p = 0; p < doc.pages.length; p++) {
    const blocks = doc.pages[p]!.blocks;
    let verseNumber = 0;
    let sectionNumber = 0;
    for (let b = 0; b < blocks.length; b++) {
      const block = blocks[b]!;
      let item: Omit<CountedItem, 'ordinal'>;
      if (block.type === 'section') {
        sectionNumber++;
        item = {
          kind: 'section',
          pageIndex: p,
          blockIndex: b,
          total: block.repeat,
          number: sectionNumber,
          label: block.label,
          heading: block.label === undefined ? sectionHeading(block.blocks) : undefined,
        };
      } else if (block.type === 'verse') {
        verseNumber++;
        if (block.repeat === undefined) continue;
        item = {
          kind: 'verse',
          pageIndex: p,
          blockIndex: b,
          total: block.repeat,
          number: verseNumber,
          label: block.label,
          heading: undefined,
        };
      } else {
        continue;
      }
      const ordinal = items.length;
      items.push(Object.freeze({ ordinal, ...item }));
      ordinals.set(keyOf(p, b), ordinal);
    }
  }
  if (items.length === 0) return EMPTY;
  Object.freeze(items);
  return Object.freeze({
    items,
    ordinalOf(pageIndex: number, blockIndex: number): number | undefined {
      if (blockIndex < 0 || blockIndex >= REPEAT_KEY_STRIDE) return undefined;
      return ordinals.get(keyOf(pageIndex, blockIndex));
    },
  });
}
