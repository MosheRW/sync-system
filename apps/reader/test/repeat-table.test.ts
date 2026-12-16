import { describe, expect, it } from 'vitest';
import { CONTENT_LIMITS, CONTENT_LIMITS_V2 } from '../src/content/limits.js';
import { REPEAT_KEY_STRIDE, buildRepeatTable } from '../src/content/repeat.js';
import { countedDoc, countedDocValue, parsedDoc, sectionsDoc } from './helpers/repeat.js';
import { validDoc } from './helpers/content.js';

describe('counted-verse table (#124 ADR 0032 A1)', () => {
  it('lists every verse with repeat in document order', () => {
    const table = buildRepeatTable(countedDoc());
    expect(table.items).toEqual([
      { ordinal: 0, pageIndex: 0, blockIndex: 1, total: 3, kind: 'verse', number: 1, label: 'א' },
      {
        ordinal: 1,
        pageIndex: 0,
        blockIndex: 3,
        total: 7,
        kind: 'verse',
        number: 3,
        label: undefined,
      },
      {
        ordinal: 2,
        pageIndex: 1,
        blockIndex: 2,
        total: 2,
        kind: 'verse',
        number: 2,
        label: undefined,
      },
    ]);
  });

  it('keeps the ordinals of verses hidden by a flag (flags never shift them)', () => {
    const value = countedDocValue() as { pages: { blocks: Record<string, unknown>[] }[] };
    delete value.pages[0]!.blocks[3]!['when'];
    const withoutFlag = buildRepeatTable(parsedDoc(value));
    expect(withoutFlag.items.map((v) => [v.pageIndex, v.blockIndex])).toEqual(
      buildRepeatTable(countedDoc()).items.map((v) => [v.pageIndex, v.blockIndex]),
    );
  });

  it('looks up the ordinal of a page and block', () => {
    const table = buildRepeatTable(countedDoc());
    expect(table.ordinalOf(0, 1)).toBe(0);
    expect(table.ordinalOf(0, 3)).toBe(1);
    expect(table.ordinalOf(1, 2)).toBe(2);
    expect(table.ordinalOf(0, 2)).toBeUndefined();
    expect(table.ordinalOf(1, 1)).toBeUndefined();
    expect(table.ordinalOf(2, 0)).toBeUndefined();
    expect(table.ordinalOf(0, -1)).toBeUndefined();
    expect(table.ordinalOf(0, REPEAT_KEY_STRIDE + 2)).toBeUndefined();
  });

  it('is empty for a v1 book and for a v2 book without repeat', () => {
    expect(buildRepeatTable(parsedDoc(validDoc())).items).toEqual([]);
    const value = countedDocValue() as { pages: { blocks: Record<string, unknown>[] }[] };
    for (const page of value.pages) for (const block of page.blocks) delete block['repeat'];
    const table = buildRepeatTable(parsedDoc(value));
    expect(table.items).toEqual([]);
    expect(table.ordinalOf(0, 1)).toBeUndefined();
  });

  it('is frozen', () => {
    const table = buildRepeatTable(countedDoc());
    expect(Object.isFrozen(table)).toBe(true);
    expect(Object.isFrozen(table.items)).toBe(true);
    expect(Object.isFrozen(table.items[0])).toBe(true);
  });

  it('uses a key stride larger than any block index, within safe integers (security L4)', () => {
    const maxBlockIndex =
      Math.max(CONTENT_LIMITS.blocksPerPage, CONTENT_LIMITS_V2.blocksPerPage) - 1;
    expect(REPEAT_KEY_STRIDE).toBeGreaterThan(maxBlockIndex);
    const maxPages = Math.max(CONTENT_LIMITS.pages, CONTENT_LIMITS_V2.pages);
    expect(maxPages * REPEAT_KEY_STRIDE).toBeLessThanOrEqual(Number.MAX_SAFE_INTEGER);
  });

  it('keeps two verses on neighbouring pages apart at the block cap', () => {
    const last = CONTENT_LIMITS_V2.blocksPerPage - 1;
    const blocks = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        i === n - 1 ? { type: 'verse', text: 'v', repeat: 2 } : { text: 'p' },
      );
    const doc = parsedDoc({
      schemaVersion: 2,
      contentId: 'a/b',
      pages: [{ blocks: blocks(last + 1) }, { blocks: [{ type: 'verse', text: 'w', repeat: 3 }] }],
    });
    const table = buildRepeatTable(doc);
    expect(table.ordinalOf(0, last)).toBe(0);
    expect(table.ordinalOf(1, 0)).toBe(1);
  });
});

describe('counted sections in the table (#190 ADR 0040 C1, security S3)', () => {
  // test/helpers/repeat.ts `sectionsDocValue`.
  const table = buildRepeatTable(sectionsDoc());

  it('lists verses and sections in one ordinal space, in file order', () => {
    expect(table.items.map((i) => [i.ordinal, i.kind, i.pageIndex, i.blockIndex, i.total])).toEqual(
      [
        [0, 'section', 0, 1, 7],
        [1, 'section', 0, 2, 7],
        [2, 'verse', 0, 3, 3],
        [3, 'section', 1, 0, 4],
        [4, 'section', 1, 1, 5],
        [5, 'section', 1, 3, 2],
      ],
    );
    expect(table.items.map((i) => i.ordinal)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('numbers sections among the page sections (hidden included) and verses as before', () => {
    expect(table.items.map((i) => i.number)).toEqual([1, 2, 1, 1, 2, 3]);
  });

  it('keeps the label and the cleaned first non-blank heading', () => {
    expect(table.items[0]).toMatchObject({ label: undefined, heading: 'Passage A' });
    expect(table.items[1]).toMatchObject({ label: 'Garden lines', heading: undefined });
    expect(table.items[3]).toMatchObject({ label: undefined, heading: undefined });
    expect(table.items[5]).toMatchObject({ heading: 'Evening walk' });
  });

  it('looks up a section by its top-level index only', () => {
    expect(table.ordinalOf(0, 1)).toBe(0);
    expect(table.ordinalOf(1, 1)).toBe(4);
    expect(table.ordinalOf(1, 2)).toBeUndefined();
  });

  it('has as many items as the validator counts, for 256 mixed items', () => {
    const blocks: Record<string, unknown>[] = [];
    for (let i = 0; i < 128; i++) {
      blocks.push({ type: 'verse', text: 'v', repeat: 2 });
      blocks.push({ type: 'section', repeat: 3, blocks: [{ type: 'verse', text: 'w' }] });
    }
    const doc = parsedDoc({ schemaVersion: 3, contentId: 'a/b', pages: [{ blocks }] });
    const mixed = buildRepeatTable(doc);
    expect(mixed.items).toHaveLength(256);
    expect(mixed.items.filter((i) => i.kind === 'section')).toHaveLength(128);
  });

  it('keeps the verse numbering of a v2 book unchanged', () => {
    expect(buildRepeatTable(countedDoc()).items.map((i) => [i.kind, i.number])).toEqual([
      ['verse', 1],
      ['verse', 3],
      ['verse', 2],
    ]);
  });
});
