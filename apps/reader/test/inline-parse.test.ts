// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  type InlineNode,
  NOTE_ID_MAX_LENGTH,
  NOTE_ID_PATTERN,
  codePointPosition,
  firstWordSplit,
  hasEmphasis,
  inlineIssueMessage,
  isWhitespaceCode,
  parseInline,
  plainTextOf,
  splitAtPlainOffset,
} from '../src/content/inline.js';
import { CONTENT_LIMITS_V2 } from '../src/content/limits.js';
import { FLAG_ID_PATTERN } from '../src/content/schema-v2.js';

/** A compact, readable form of a tree: `strong("a", em("b"))`. */
function show(nodes: readonly InlineNode[]): string {
  return nodes
    .map((node) => {
      switch (node.kind) {
        case 'text':
          return JSON.stringify(node.text);
        case 'note':
          return `note(${node.id})`;
        default:
          return `${node.kind}(${show(node.children)})`;
      }
    })
    .join(', ');
}

const tree = (text: string) => show(parseInline(text).nodes);
const issues = (text: string) => parseInline(text).issues;

describe('parseInline: the grammar table (ADR 0037 A1, architecture 4.2)', () => {
  it.each([
    ['**a**', 'strong("a")'],
    ['*a*', 'em("a")'],
    ['***a***', 'strong(em("a"))'],
    ['**a *b* c**', 'strong("a ", em("b"), " c")'],
    ['***a** b*', 'em(strong("a"), " b")'],
    ['***a* b**', 'strong(em("a"), " b")'],
    ['\\*a\\*', '"*a*"'],
    ['\\\\*a*', '"\\\\", em("a")'],
    ['a\\b', '"a\\\\b"'],
    ['a\\', '"a\\\\"'],
    ['**a', '"**a"'],
    ['*a', '"*a"'],
    ['a*', '"a*"'],
    ['2 * 3', '"2 * 3"'],
    ['* *', '"* *"'],
    ['** **', '"** **"'],
    ['****', '"****"'],
    ['a****b', '"a****b"'],
    ['**a **b** c**', 'strong("a **b"), " c**"'],
    ['ab*cd*ef', '"ab", em("cd"), "ef"'],
    ['**a *b** c*', 'strong("a *b"), " c*"'],
    ['<b>x</b>', '"<b>x</b>"'],
    ['<script>alert(1)</script>', '"<script>alert(1)</script>"'],
    ['x[^n1]', '"x", note(n1)'],
    ['[^N]', '"[^N]"'],
    ['[^a b]', '"[^a b]"'],
    ['\\[^n1]', '"[^n1]"'],
    ['**[^n1] a**', 'strong(note(n1), " a")'],
    ['a\nb**c\nd**', '"a\\nb", strong("c\\nd")'],
  ])('%j -> %s', (input, expected) => {
    expect(tree(input)).toBe(expected);
  });

  it.each([
    ['**a**', []],
    ['a\\b', []],
    ['a\\', [{ code: 'dangling-escape', offset: 1 }]],
    ['**a', [{ code: 'unclosed-bold', offset: 0 }]],
    ['***a', [{ code: 'unclosed-bold', offset: 0 }]],
    ['*a', [{ code: 'unclosed-italic', offset: 0 }]],
    ['a*', []],
    ['2 * 3', []],
    ['* *', []],
    ['** **', []],
    ['****', [{ code: 'long-run', offset: 0 }]],
    ['a****b', [{ code: 'long-run', offset: 1 }]],
    ['**a **b** c**', []],
    ['**a *b** c*', []],
    ['***a** b', [{ code: 'unclosed-italic', offset: 0 }]],
    ['***a* b', [{ code: 'unclosed-bold', offset: 0 }]],
    [
      'x *a **b',
      [
        { code: 'unclosed-italic', offset: 2 },
        { code: 'unclosed-bold', offset: 5 },
      ],
    ],
  ])('%j reports %j', (input, expected) => {
    expect(issues(input)).toEqual(expected);
  });

  it('keeps an unclosed opener as text with its contents', () => {
    expect(tree('***a** b')).toBe('"*", strong("a"), " b"');
    expect(tree('***a* b')).toBe('"**", em("a"), " b"');
    expect(tree('x *a **b')).toBe('"x *a **b"');
  });

  it('closes every wanted kind with a run of three, innermost first', () => {
    expect(tree('*a **b***')).toBe('em("a ", strong("b"))');
    expect(tree('**a *b***')).toBe('strong("a ", em("b"))');
  });

  it('keeps the unused asterisks of a closing run of three as text', () => {
    expect(tree('*a***')).toBe('em("a"), "**"');
    expect(tree('**a***')).toBe('strong("a"), "*"');
  });

  it('never opens bold in bold or italic in italic', () => {
    expect(tree('*a *b* c*')).toBe('em("a *b"), " c*"');
  });

  it('treats an escaped asterisk as a non-whitespace neighbour', () => {
    expect(tree('*\\**')).toBe('em("*")');
    expect(tree('\\**a*')).toBe('"*", em("a")');
  });

  it('opens and closes around Hebrew geresh and gershayim', () => {
    expect(tree('*ת״א*')).toBe('em("ת״א")');
    expect(tree('**שלום** עולם')).toBe('strong("שלום"), " עולם"');
  });

  it('treats every kind of whitespace as a flank', () => {
    expect(tree('* a*')).toBe('"* a*"');
    expect(tree('**a　**')).toBe('"**a　**"');
  });
});

describe('note markers (ADR 0037 D1)', () => {
  const id32 = 'a'.repeat(32);
  const id33 = 'a'.repeat(33);

  it('uses the flag-ID shape', () => {
    expect(NOTE_ID_PATTERN).toBe(FLAG_ID_PATTERN);
    expect(NOTE_ID_MAX_LENGTH).toBe(CONTENT_LIMITS_V2.flagIdLength);
  });

  it.each([
    ['[^n1]', 'note(n1)'],
    ['[^a-b]', 'note(a-b)'],
    [`[^${id32}]`, `note(${id32})`],
    [`[^${id33}]`, JSON.stringify(`[^${id33}]`)],
    ['[^]', '"[^]"'],
    ['[^-a]', '"[^-a]"'],
    ['[^a-]', '"[^a-]"'],
    ['[^N1]', '"[^N1]"'],
    ['[^n1', '"[^n1"'],
    ['[n1]', '"[n1]"'],
    ['[^א]', '"[^א]"'],
    ['[^n‮1]', '"[^n‮1]"'],
  ])('%j -> %s', (input, expected) => {
    expect(tree(input)).toBe(expected);
  });

  it('keeps the exact source text of a note', () => {
    expect(parseInline('a[^n-2]b').nodes[1]).toEqual({ kind: 'note', id: 'n-2', source: '[^n-2]' });
  });

  it('reads the text after a refused marker normally', () => {
    expect(tree(`[^${id33}]*a*`)).toBe(`${JSON.stringify(`[^${id33}]`)}, em("a")`);
    expect(tree('[[^n1]')).toBe('"[", note(n1)');
  });
});

describe('plain text and splitting', () => {
  it('collects the text leaves; a note adds nothing', () => {
    expect(plainTextOf(parseInline('**a *b* c** d[^n1]e').nodes)).toBe('a b c de');
    expect(plainTextOf(parseInline('\\*x\\*').nodes)).toBe('*x*');
  });

  it('splits at a plain-text offset, keeping structure on both sides', () => {
    const nodes = parseInline('**ab cd** ef').nodes;
    const [left, right] = splitAtPlainOffset(nodes, 2);
    expect(show(left)).toBe('strong("ab")');
    expect(show(right)).toBe('strong(" cd"), " ef"');
  });

  it('splits inside nested elements', () => {
    const [left, right] = splitAtPlainOffset(parseInline('***ab cd***').nodes, 2);
    expect(show(left)).toBe('strong(em("ab"))');
    expect(show(right)).toBe('strong(em(" cd"))');
  });

  it('keeps a note at the offset with the word before it', () => {
    const [left, right] = splitAtPlainOffset(parseInline('ab[^n1] cd').nodes, 2);
    expect(show(left)).toBe('"ab", note(n1)');
    expect(show(right)).toBe('" cd"');
    const [l0, r0] = splitAtPlainOffset(parseInline('[^n1]ab').nodes, 0);
    expect(show(l0)).toBe('');
    expect(show(r0)).toBe('note(n1), "ab"');
  });

  it.each([
    ['**ab** cd', 'strong("ab")', '" cd"'],
    ['a**b c**', '"a", strong("b")', 'strong(" c")'],
    ['one', '"one"', ''],
    ['*one*', 'em("one")', ''],
    [' lead', '', '" lead"'],
    ['ab\ncd', '"ab"', '"\\ncd"'],
  ])('firstWordSplit(%j)', (input, first, rest) => {
    const [a, b] = firstWordSplit(parseInline(input).nodes);
    expect(show(a)).toBe(first);
    expect(show(b)).toBe(rest);
  });

  it('reports emphasis only for strong or em nodes', () => {
    expect(hasEmphasis(parseInline('**a**').nodes)).toBe(true);
    expect(hasEmphasis(parseInline('x *a* y').nodes)).toBe(true);
    expect(hasEmphasis(parseInline('a [^n1] \\*b\\*').nodes)).toBe(false);
  });
});

describe('messages and positions', () => {
  it('counts code points, 1-based', () => {
    expect(codePointPosition('abc', 0)).toBe(1);
    expect(codePointPosition('abc', 2)).toBe(3);
    expect(codePointPosition('\u{1F600}x*', 3)).toBe(3);
    expect(codePointPosition('שלום *', 5)).toBe(6);
  });

  it('builds the design microcopy from constant text and a number (E7)', () => {
    expect(inlineIssueMessage('unclosed-bold', 12)).toBe(
      '"**" at character 12 is never closed. Close it with "**", or write \\*\\* for literal asterisks.',
    );
    expect(inlineIssueMessage('unclosed-italic', 3)).toBe(
      '"*" at character 3 is never closed. Close it with "*", or write \\* for a literal asterisk.',
    );
    expect(inlineIssueMessage('dangling-escape', 9)).toBe(
      '"\\" at the end of the text escapes nothing. Remove it, or write \\* for a literal asterisk.',
    );
    expect(inlineIssueMessage('long-run', 1)).toBe(
      '"****" at character 1: use at most three asterisks, or write \\* for each literal one.',
    );
  });
});

describe('whitespace test', () => {
  it('matches /\\s/u on every BMP code unit', () => {
    const ws = /\s/u;
    for (let code = 0; code <= 0xffff; code++) {
      if (code >= 0xd800 && code <= 0xdfff) {
        expect(isWhitespaceCode(code)).toBe(false);
        continue;
      }
      expect(isWhitespaceCode(code), code.toString(16)).toBe(ws.test(String.fromCharCode(code)));
    }
  });
});

/** Deterministic PRNG (mulberry32), so a failure can be replayed. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function depth(nodes: readonly InlineNode[]): number {
  let max = 0;
  for (const node of nodes) {
    const d = node.kind === 'strong' || node.kind === 'em' ? 1 + depth(node.children) : 1;
    if (d > max) max = d;
  }
  return max;
}

function noSameKindNesting(nodes: readonly InlineNode[], inside: Set<string>): boolean {
  for (const node of nodes) {
    if (node.kind !== 'strong' && node.kind !== 'em') continue;
    if (inside.has(node.kind)) return false;
    if (!noSameKindNesting(node.children, new Set([...inside, node.kind]))) return false;
  }
  return true;
}

describe('fuzz: total, bounded (E5, E9)', () => {
  const alphabet = [
    '*',
    '*',
    '*',
    '\\',
    '[',
    '^',
    ']',
    'a',
    'n',
    '1',
    ' ',
    '\n',
    'ש',
    'ל',
    'م',
    'ع',
  ];
  const extras = ['\u0000', '\ud800', '\udc00', '<', '>'];

  it('never throws on 5 000 random strings, keeps depth <= 3 and no same-kind nesting', () => {
    const next = random(186);
    for (let n = 0; n < 5000; n++) {
      const length = Math.floor(next() * 65);
      let text = '';
      for (let i = 0; i < length; i++) {
        const pool = next() < 0.05 ? extras : alphabet;
        text += pool[Math.floor(next() * pool.length)];
      }
      const { nodes, issues: found } = parseInline(text);
      expect(plainTextOf(nodes).length, text).toBeLessThanOrEqual(text.length);
      expect(depth(nodes), text).toBeLessThanOrEqual(3);
      expect(noSameKindNesting(nodes, new Set()), text).toBe(true);
      for (let i = 1; i < found.length; i++) {
        expect(found[i]!.offset).toBeGreaterThanOrEqual(found[i - 1]!.offset);
      }
      // A string without markers or escapes is its own plain text.
      if (!/[*\\[]/.test(text)) expect(plainTextOf(nodes)).toBe(text);
    }
  });
});

describe('linear time on adversarial input (E4, L1)', () => {
  const inputs: [string, (n: number) => string][] = [
    ['*a', (n) => '*a'.repeat(n / 2)],
    ['**a *b', (n) => '**a *b'.repeat(n / 6)],
    ['backslashes', (n) => '\\'.repeat(n)],
    ['[^', (n) => '[^'.repeat(n / 2)],
    ['[^ + 32 letters', (n) => `[^${'a'.repeat(32)}`.repeat(n / 34)],
    ['***a', (n) => '***a'.repeat(n / 4)],
    ['a *', (n) => 'a *'.repeat(n / 3)],
    ['* a**', (n) => '* a**'.repeat(n / 5)],
  ];

  /** One timed batch: `reps` parses of `text`, in milliseconds. */
  function batch(text: string, reps: number): number {
    const start = performance.now();
    for (let rep = 0; rep < reps; rep++) parseInline(text);
    return performance.now() - start;
  }

  /** The median of five batches, after a warm-up: robust to a GC pause. */
  function median(text: string, reps: number): number {
    batch(text, 1);
    const times = Array.from({ length: 5 }, () => batch(text, reps)).sort((a, b) => a - b);
    return times[2]!;
  }

  /** Enough repetitions for a batch of `text` to take ~10 ms (far above timer noise). */
  function repsFor(text: string): number {
    let reps = 1;
    while (reps < 4096 && batch(text, reps) < 10) reps *= 2;
    return reps;
  }

  it.each(inputs)(
    '%s: 20 000 characters stay fast and 4x the size stays ~4x the time',
    (_, make) => {
      const small = make(50_000);
      const large = make(200_000);
      // The same batch size for both, calibrated on the small input, so each
      // timing is well above the timer's resolution.
      const reps = repsFor(small);
      const tSmall = median(small, reps);
      const tLarge = median(large, reps);
      // Loose absolute bound at the schema's 20 000 limit; the ratio is what
      // catches quadratic work: linear gives about 4, quadratic about 16 (L1).
      // 8 is the geometric midpoint, so noise on either side has 2x margin.
      expect(batch(make(20_000), 1)).toBeLessThan(200);
      expect(tLarge / tSmall).toBeLessThan(8);
    },
  );
});
