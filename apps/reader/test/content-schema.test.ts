import { describe, expect, it } from 'vitest';
import { CONTENT_LIMITS, SUPPORTED_SCHEMA } from '../src/content/limits.js';
import { parseContentText } from '../src/content/parse.js';
import { contentSchemaV1 } from '../src/content/schema.js';
import { z } from '../src/content/zod.js';
import { docText, validDoc } from './helpers/content.js';

function firstBlock(doc: Record<string, unknown>): Record<string, unknown> {
  return (doc['pages'] as { blocks: Record<string, unknown>[] }[])[0]!.blocks[0]!;
}

describe('content schema v1 (AC1, ADR 0004)', () => {
  it('declares the supported range 1..3 (AC17, #123 AC1, #183)', () => {
    expect(SUPPORTED_SCHEMA).toEqual({ min: 1, max: 3 });
  });

  it('accepts the documented fields and keeps them as written', () => {
    const result = parseContentText(docText());
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.document).toEqual(validDoc());
  });

  it('accepts a file with only the required fields', () => {
    const minimal = {
      schemaVersion: 1,
      contentId: 'a/b',
      pages: [{ blocks: [{ text: '' }] }],
    };
    expect(parseContentText(JSON.stringify(minimal)).ok).toBe(true);
  });

  it.each([
    ['document', (d: Record<string, unknown>) => (d['extra'] = 1)],
    [
      'page',
      (d: Record<string, unknown>) => ((d['pages'] as Record<string, unknown>[])[0]!['id'] = 'p1'),
    ],
    [
      'block',
      (d: Record<string, unknown>) =>
        ((d['pages'] as { blocks: Record<string, unknown>[] }[])[0]!.blocks[0]!['style'] = 'bold'),
    ],
  ])('rejects an unknown field at %s level (strict)', (_level, change) => {
    const doc = validDoc();
    change(doc);
    const result = parseContentText(JSON.stringify(doc));
    expect(result).toMatchObject({ ok: false, error: { code: 'unknown-field' } });
  });

  it.each(['__proto__', 'constructor', 'prototype'])(
    'rejects an own %s key as an unknown field (C4)',
    (key) => {
      const text = docText().replace(
        '{"schemaVersion":1',
        `{"${key}":{"polluted":true},"schemaVersion":1`,
      );
      const result = parseContentText(text);
      expect(result).toMatchObject({
        ok: false,
        error: { kind: 'invalid-content', code: 'unknown-field', detail: `unknown field "${key}"` },
      });
      expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    },
  );

  it('rejects a __proto__ key inside a block', () => {
    const text = docText().replace('{"text":"First page."}', '{"text":"x","__proto__":{"a":1}}');
    expect(parseContentText(text)).toMatchObject({ ok: false, error: { code: 'unknown-field' } });
  });

  it('enforces the limits', () => {
    const tooLongText = validDoc();
    (tooLongText['pages'] as { blocks: { text: string }[] }[])[0]!.blocks[0]!.text = 'x'.repeat(
      CONTENT_LIMITS.textLength + 1,
    );
    expect(parseContentText(JSON.stringify(tooLongText))).toMatchObject({
      ok: false,
      error: { code: 'too-long', path: 'Page 1, block 1' },
    });

    const tooManyBlocks = validDoc();
    (tooManyBlocks['pages'] as { blocks: unknown[] }[])[0]!.blocks = Array.from(
      { length: CONTENT_LIMITS.blocksPerPage + 1 },
      () => ({ text: 'x' }),
    );
    expect(parseContentText(JSON.stringify(tooManyBlocks))).toMatchObject({
      ok: false,
      error: { code: 'too-many', path: 'Page 1' },
    });

    const longTitle = validDoc();
    longTitle['title'] = 't'.repeat(CONTENT_LIMITS.titleLength + 1);
    expect(parseContentText(JSON.stringify(longTitle))).toMatchObject({
      ok: false,
      error: { code: 'too-long' },
    });

    const emptyTitle = validDoc();
    emptyTitle['title'] = '';
    expect(parseContentText(JSON.stringify(emptyTitle))).toMatchObject({
      ok: false,
      error: { code: 'empty' },
    });
  });

  it('accepts the block types paragraph and heading only', () => {
    const doc = validDoc();
    (doc['pages'] as { blocks: Record<string, unknown>[] }[])[0]!.blocks[0]!['type'] = 'quote';
    expect(parseContentText(JSON.stringify(doc))).toMatchObject({
      ok: false,
      error: { code: 'invalid-value', detail: 'unknown block type "quote"' },
    });
  });

  type Change = (d: Record<string, unknown>) => void;
  it.each<[string, Change, string]>([
    ['flags', (d) => (d['flags'] = [{ id: 'a', label: 'A' }]), 'unknown-field'],
    ['document firstWordEmphasis', (d) => (d['firstWordEmphasis'] = true), 'unknown-field'],
    ['document quoteMarks', (d) => (d['quoteMarks'] = true), 'unknown-field'],
    ['document justify', (d) => (d['justify'] = false), 'unknown-field'],
    [
      'page justify',
      (d) => ((d['pages'] as Record<string, unknown>[])[0]!['justify'] = true),
      'unknown-field',
    ],
    ['block label', (d) => (firstBlock(d)['label'] = '1'), 'unknown-field'],
    ['block parts', (d) => (firstBlock(d)['parts'] = ['a', 'b']), 'unknown-field'],
    ['block when', (d) => (firstBlock(d)['when'] = 'a'), 'unknown-field'],
    ['block quoteMarks', (d) => (firstBlock(d)['quoteMarks'] = true), 'unknown-field'],
    ['type verse', (d) => (firstBlock(d)['type'] = 'verse'), 'invalid-value'],
    ['type instruction', (d) => (firstBlock(d)['type'] = 'instruction'), 'invalid-value'],
  ])('a v1 file using the v2 %s is refused (#123 AC3)', (_name, change, code) => {
    const doc = validDoc();
    change(doc);
    expect(parseContentText(JSON.stringify(doc))).toMatchObject({ ok: false, error: { code } });
  });

  it('is built with JIT off, so the CSP needs no unsafe-eval (C7)', () => {
    expect(contentSchemaV1).toBeDefined();
    expect(z.config().jitless).toBe(true);
  });
});
