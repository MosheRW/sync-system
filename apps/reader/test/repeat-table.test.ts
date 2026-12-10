import { describe, expect, it } from 'vitest';
import { CONTENT_LIMITS, CONTENT_LIMITS_V2 } from '../src/content/limits.js';
import { REPEAT_KEY_STRIDE, buildRepeatTable } from '../src/content/repeat.js';
import { countedDoc, countedDocValue, parsedDoc } from './helpers/repeat.js';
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
