// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { ChildBlockV3, SectionBlockV3 } from '../src/content/schema-v3.js';
import {
  type AuthoredLeafBlock,
  type AuthoredSection,
  EMPTY_LABEL_ERROR,
  fenceKind,
  MISSING_REPEAT_ERROR,
  parseSectionOpen,
} from '../tools/author/sections.js';

describe('fenceKind (#195 S-a, S-b)', () => {
  it.each<[string, ReturnType<typeof fenceKind>]>([
    [':::', 'close'],
    ['::: x7', 'open'],
    ['::: x7 @late | Passage A', 'open'],
    ['::: | A', 'open'],
    ['::: text', 'open'],
    ['::::', 'malformed'],
    [':::x7', 'malformed'],
    [':::text', 'malformed'],
    [':::\tx7', 'malformed'],
    ['\\::: text', null],
    ['text :::', null],
    [':: x7', null],
  ])('schema 3: %j is %j', (line, kind) => {
    expect(fenceKind(line, 3)).toBe(kind);
  });

  it.each<[string, ReturnType<typeof fenceKind>]>([
    [':::', 'gated'],
    ['::: x7', 'gated'],
    ['::: x0', 'gated'],
    ['::: x7 | A', 'gated'],
    ['::: xa', null],
    ['::: text', null],
    ['::: @late x7', null],
    ['::::', null],
    [':::x7', null],
    ['\\::: x7', null],
  ])('schema 2: %j is %j', (line, kind) => {
    expect(fenceKind(line, 2)).toBe(kind);
  });
});

describe('parseSectionOpen (#195 section 4.2, S-c, S-d)', () => {
  it.each<[string, unknown]>([
    ['::: x7', { repeat: 7 }],
    ['::: x7 @late | Passage A', { repeat: 7, when: 'late', label: 'Passage A' }],
    ['::: @late x7', { repeat: 7, when: 'late' }],
    ['::: @late x7 | A', { repeat: 7, when: 'late', label: 'A' }],
    ['::: x1000', { repeat: 1000 }],
    ['::: x1', { repeat: 1 }],
    [':::   x7   |   Spaced   label  ', { repeat: 7, label: 'Spaced   label' }],
    ['::: x7 | A | B', { repeat: 7, label: 'A | B' }],
    ['::: x7 | *A* [b] !c @d', { repeat: 7, label: '*A* [b] !c @d' }],
    ['::: x7 | \t', { error: EMPTY_LABEL_ERROR }],
  ])('%j -> %j', (line, expected) => {
    expect(parseSectionOpen(line)).toStrictEqual(expected);
  });

  it.each<[string, string]>([
    ['::: | A', MISSING_REPEAT_ERROR],
    ['::: @late', MISSING_REPEAT_ERROR],
    ['::: x7 |', EMPTY_LABEL_ERROR],
    ['::: x7 x3', 'a section line has at most one repeat count'],
    ['::: x7 @a @b', 'a section line has at most one "@flag"'],
    [
      '::: x07',
      'bad repeat count "x07": write "x" and a whole number, such as x3; put "\\" before it if it is text',
    ],
    [
      '::: xa',
      'bad repeat count "xa": write "x" and a whole number, such as x3; put "\\" before it if it is text',
    ],
    ['::: x7 @', 'a flag name must follow "@"'],
    [
      '::: x7 !justify',
      'a section takes no display options; put them on the page or on its verses',
    ],
    ['::: x7 [A]', 'a section\'s name is written after " | ", not as "[label]"'],
    ['::: x7 Passage', 'after ":::" come x<N>, an optional @flag, and an optional " | label"'],
    ['::: x7 |A', 'after ":::" come x<N>, an optional @flag, and an optional " | label"'],
  ])('refuses %j', (line, error) => {
    expect(parseSectionOpen(line)).toStrictEqual({ error });
  });

  it('copies no reader limit: ranges and lengths pass through', () => {
    expect(parseSectionOpen('::: x999999999')).toStrictEqual({ repeat: 999999999 });
    expect(parseSectionOpen(`::: x7 | ${'a'.repeat(500)}`)).toStrictEqual({
      repeat: 7,
      label: 'a'.repeat(500),
    });
  });
});

describe('AuthoredSection fits the reader types (P3, ADR 0040 A1)', () => {
  it('has the wrapper fields of SectionBlockV3, and its children fit ChildBlockV3', () => {
    const head: Omit<AuthoredSection, 'blocks'> = {
      type: 'section',
      repeat: 7,
      label: 'A',
      when: 'late',
    };
    // Compile-time checks: `pnpm typecheck` fails if the shapes drift apart.
    const wrapper: Omit<SectionBlockV3, 'blocks'> = head;
    const children: ChildBlockV3[] = [
      { type: 'heading', text: 'H' } satisfies AuthoredLeafBlock,
      { type: 'verse', label: '1', parts: ['a', 'b'], justify: true } satisfies AuthoredLeafBlock,
      { type: 'instruction', text: 'I' } satisfies AuthoredLeafBlock,
    ];
    expect([wrapper.type, children.length]).toEqual(['section', 3]);
  });
});
