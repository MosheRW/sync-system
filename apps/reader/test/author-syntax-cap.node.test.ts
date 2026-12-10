// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type * as Inline from '../src/content/inline.js';
import { MAX_DIAGNOSTICS, parseVerseText } from '../tools/author/syntax.js';

// Security S1 (PR #191 A1): past the cap, an inline issue is only counted;
// its O(offset) code-point column is never computed.
const position = vi.hoisted(() => ({ calls: 0 }));
vi.mock('../src/content/inline.js', async (importOriginal) => {
  const inline = await importOriginal<typeof Inline>();
  return {
    ...inline,
    codePointPosition: (text: string, offset: number) => {
      position.calls++;
      return inline.codePointPosition(text, offset);
    },
  };
});

describe('inline issues past the diagnostics cap', () => {
  it('are counted as dropped without computing their column', () => {
    const issues = MAX_DIAGNOSTICS + 50;
    const line = Array.from({ length: issues }, () => 'a****b').join(' ');
    position.calls = 0;
    const { errors } = parseVerseText(`contentId: a/b\nschema: 3\n\n${line}`);
    expect(errors).toHaveLength(MAX_DIAGNOSTICS + 1);
    expect(errors[0]!.message).toMatch(/^"\*\*\*\*" at character 2:/);
    expect(errors.at(-1)).toEqual({ line: null, message: 'and 50 more errors' });
    expect(position.calls).toBe(MAX_DIAGNOSTICS);
  });
});
