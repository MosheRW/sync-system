import { describe, expect, it } from 'vitest';
import { CONTENT_LIMITS_V3 } from '../src/content/limits.js';
import { parseContentText, pathLabel } from '../src/content/parse.js';
import { ALLOWED_FIELDS_V3, SECTION_FIELDS } from '../src/content/schema-v3.js';

// Counted sections in content schema v3 (#190, ADR 0040, architecture 5.1,
// security S1, S2, S6, S11, S12, L3). Invented text only.

type Json = Record<string, unknown>;
type Doc = Json & { flags?: Json[]; pages: (Json & { blocks: Json[]; notes?: Json[] })[] };

function section(extra: Json = {}): Json {
  return {
    type: 'section',
    repeat: 7,
    blocks: [
      { type: 'heading', text: 'Passage A' },
      { type: 'paragraph', text: 'The kettle hums on the stove.' },
    ],
    ...extra,
  };
}

function baseDoc(): Doc {
  return {
    schemaVersion: 3,
    contentId: 'acme/sections',
    lang: 'en',
    flags: [{ id: 'extra', label: 'Extra lines' }],
    pages: [
      {
        blocks: [
          { type: 'heading', text: 'A quiet morning' },
          section(),
          section({
            label: 'Garden lines',
            blocks: [
              { type: 'verse', label: '1', text: 'The gate is open.' },
              { type: 'verse', parts: ['The path is wet', 'and the grass is long.'] },
              { type: 'instruction', text: 'Pause here.' },
            ],
          }),
          { type: 'verse', text: 'A bird on the fence.', repeat: 3 },
        ],
      },
    ],
  };
}

function withDoc(change: (doc: Doc) => void): Doc {
  const doc = baseDoc();
  change(doc);
  return doc;
}

function sectionAt(doc: Doc, b = 1): Json {
  return doc.pages[0]!.blocks[b]!;
}

function childOf(doc: Doc, c = 0, b = 1): Json {
  return (sectionAt(doc, b)['blocks'] as Json[])[c]!;
}

function parse(doc: unknown) {
  return parseContentText(JSON.stringify(doc));
}

function errorOf(doc: unknown, supported?: { min: number; max: number }) {
  const result = parseContentText(JSON.stringify(doc), supported);
  if (result.ok) throw new Error('expected a refusal');
  return result.error;
}

function refused(path: string, code: string, detail: string) {
  return { kind: 'invalid-content', path, code, detail };
}

describe('counted sections: accepted shapes (ADR 0040 A1, B1)', () => {
  it('accepts a page with two sections and a counted verse, kept as written', () => {
    const doc = baseDoc();
    const result = parse(doc);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.document).toEqual(doc);
  });

  it('accepts repeat 2 and 1000', () => {
    expect(parse(withDoc((d) => (sectionAt(d)['repeat'] = 2))).ok).toBe(true);
    expect(parse(withDoc((d) => (sectionAt(d)['repeat'] = 1000))).ok).toBe(true);
  });

  it('accepts a label of 1 and 80 characters', () => {
    expect(parse(withDoc((d) => (sectionAt(d)['label'] = 'a'))).ok).toBe(true);
    expect(parse(withDoc((d) => (sectionAt(d)['label'] = 'a'.repeat(80)))).ok).toBe(true);
  });

  it('accepts a declared when on the section', () => {
    expect(parse(withDoc((d) => (sectionAt(d)['when'] = 'extra'))).ok).toBe(true);
  });

  it('accepts every non-section child type, with dir, lang and layout of their own', () => {
    const doc = withDoc((d) => {
      sectionAt(d)['blocks'] = [
        { type: 'heading', text: 'Passage A', layout: 'spread' },
        { text: 'A plain paragraph.', dir: 'ltr', lang: 'en' },
        { type: 'verse', text: 'A verse.', firstWordEmphasis: true, label: 'x'.repeat(32) },
        { type: 'instruction', text: 'Slowly.' },
      ];
    });
    expect(parse(doc).ok).toBe(true);
  });

  it('allows only type, repeat, blocks, label and when on a section (S6)', () => {
    expect([...SECTION_FIELDS].sort()).toEqual(['blocks', 'label', 'repeat', 'type', 'when']);
    expect(ALLOWED_FIELDS_V3.get('section')).toBe(SECTION_FIELDS);
  });
});

describe('counted sections: the wrapper (rules 2-6)', () => {
  it.each(['1', '1001'])('refuses repeat %s', (value) => {
    const doc = withDoc((d) => (sectionAt(d)['repeat'] = Number(value)));
    expect(errorOf(doc)).toMatchObject({ path: 'Page 1, block 2', code: 'invalid-value' });
  });

  it('refuses a fractional or a string repeat (no coercion)', () => {
    expect(errorOf(withDoc((d) => (sectionAt(d)['repeat'] = 2.5)))).toMatchObject({
      path: 'Page 1, block 2',
    });
    expect(errorOf(withDoc((d) => (sectionAt(d)['repeat'] = '3')))).toMatchObject({
      path: 'Page 1, block 2',
      code: 'wrong-type',
    });
  });

  it('refuses a section without repeat', () => {
    expect(errorOf(withDoc((d) => delete sectionAt(d)['repeat']))).toEqual(
      refused('Page 1, block 2', 'missing-field', 'missing repeat'),
    );
  });

  it('refuses a section without blocks', () => {
    expect(errorOf(withDoc((d) => delete sectionAt(d)['blocks']))).toEqual(
      refused('Page 1, block 2', 'missing-field', 'missing blocks'),
    );
  });

  it('refuses a section with an empty blocks list', () => {
    expect(errorOf(withDoc((d) => (sectionAt(d)['blocks'] = [])))).toEqual(
      refused('Page 1, block 2', 'empty', 'has no blocks'),
    );
  });

  it.each<[string, unknown]>([
    ['layout', 'spread'],
    ['dir', 'rtl'],
    ['lang', 'en'],
    ['text', 'Some text'],
    ['justify', true],
    ['firstWordEmphasis', true],
    ['quoteMarks', true],
    ['parts', ['a', 'b']],
  ])('refuses %s on the wrapper as an unknown field', (field, value) => {
    expect(errorOf(withDoc((d) => (sectionAt(d)[field] = value)))).toEqual(
      refused('Page 1, block 2', 'unknown-field', `unknown field "${field}"`),
    );
  });

  it('refuses an 81-character section label', () => {
    expect(errorOf(withDoc((d) => (sectionAt(d)['label'] = 'a'.repeat(81))))).toEqual(
      refused('Page 1, block 2', 'too-long', 'label is longer than 80 characters'),
    );
  });

  it('refuses a bidi control in a section label', () => {
    const doc = withDoc((d) => (sectionAt(d)['label'] = 'Passage\u202eA'));
    expect(errorOf(doc)).toMatchObject({ path: 'Page 1, block 2', code: 'invalid-text' });
  });

  it('refuses an undeclared when on the section', () => {
    expect(errorOf(withDoc((d) => (sectionAt(d)['when'] = 'night')))).toEqual(
      refused('Page 1, block 2', 'invalid-value', 'unknown flag "night"'),
    );
  });

  it('refuses blocks on a non-section block (rule 7)', () => {
    const doc = withDoc((d) => (d.pages[0]!.blocks[0]!['blocks'] = [{ text: 'a' }]));
    expect(errorOf(doc)).toEqual(
      refused('Page 1, block 1', 'unknown-field', 'unknown field "blocks"'),
    );
  });
});

describe('counted sections: the children (rules 8-12)', () => {
  it('refuses a section inside a section', () => {
    const doc = withDoc((d) => {
      (sectionAt(d)['blocks'] as Json[])[1] = section();
    });
    expect(errorOf(doc)).toEqual(
      refused(
        'Page 1, block 2, inner block 2',
        'invalid-value',
        'a section cannot contain another section',
      ),
    );
  });

  it('refuses a verse with its own repeat inside a section', () => {
    const doc = withDoc((d) => (childOf(d, 0, 2)['repeat'] = 3));
    expect(errorOf(doc)).toEqual(
      refused(
        'Page 1, block 3, inner block 1',
        'invalid-value',
        'a verse inside a counted section cannot have its own repeat',
      ),
    );
  });

  it('refuses a when on a child', () => {
    const doc = withDoc((d) => (childOf(d, 1)['when'] = 'extra'));
    expect(errorOf(doc)).toEqual(
      refused(
        'Page 1, block 2, inner block 2',
        'invalid-value',
        'a block inside a section cannot have its own condition; put "when" on the section',
      ),
    );
  });

  it('refuses a blocks field on a child by presence, never walking it (S1)', () => {
    // A deep value: the structure step takes it as unknown, step 2 never walks it.
    let deep: unknown = { text: 'a' };
    for (let i = 0; i < 200; i++) deep = [deep];
    const doc = withDoc((d) => (childOf(d, 1)['blocks'] = deep));
    expect(errorOf(doc)).toEqual(
      refused('Page 1, block 2, inner block 2', 'unknown-field', 'unknown field "blocks"'),
    );
  });

  it('runs every per-type rule on a child', () => {
    expect(errorOf(withDoc((d) => (childOf(d, 2, 2)['layout'] = 'spread')))).toEqual(
      refused('Page 1, block 3, inner block 3', 'unknown-field', 'unknown field "layout"'),
    );
    expect(errorOf(withDoc((d) => (childOf(d, 1)['label'] = 'x')))).toEqual(
      refused('Page 1, block 2, inner block 2', 'unknown-field', 'unknown field "label"'),
    );
    expect(errorOf(withDoc((d) => delete childOf(d, 0, 2)['text']))).toEqual(
      refused('Page 1, block 3, inner block 1', 'missing-field', 'missing text'),
    );
    expect(errorOf(withDoc((d) => (childOf(d, 1)['layout'] = 'wide')))).toMatchObject({
      path: 'Page 1, block 2, inner block 2',
      code: 'invalid-value',
    });
  });

  it('refuses an unknown child type', () => {
    expect(errorOf(withDoc((d) => (childOf(d, 1)['type'] = 'table')))).toMatchObject({
      path: 'Page 1, block 2, inner block 2',
      code: 'invalid-value',
    });
  });

  it('refuses invalid emphasis inside a section with the child path (S11)', () => {
    const doc = withDoc((d) => (childOf(d, 1)['text'] = 'An **open run.'));
    expect(errorOf(doc)).toMatchObject({
      path: 'Page 1, block 2, inner block 2',
      code: 'invalid-text',
    });
  });

  it('refuses an unknown note marker inside a section (S11)', () => {
    const doc = withDoc((d) => {
      d.pages[0]!.notes = [{ id: 'tea', title: 'Tea', text: 'Mint.' }];
      childOf(d, 1)['text'] = 'The kettle[^pot] hums.';
    });
    expect(errorOf(doc)).toEqual(
      refused(
        'Page 1, block 2, inner block 2',
        'invalid-text',
        'text: note "pot" is not in this page\'s notes',
      ),
    );
  });

  it('accepts a known note marker inside a section', () => {
    const doc = withDoc((d) => {
      d.pages[0]!.notes = [{ id: 'tea', title: 'Tea', text: 'Mint.' }];
      childOf(d, 1)['text'] = 'The kettle[^tea] hums.';
    });
    expect(parse(doc).ok).toBe(true);
  });
});

describe('counted sections: label caps (security L3)', () => {
  it('keeps the 32-character verse label at the top level and inside a section', () => {
    const top = withDoc((d) => (d.pages[0]!.blocks[3]!['label'] = 'x'.repeat(33)));
    expect(errorOf(top)).toEqual(
      refused('Page 1, block 4', 'too-long', 'label is longer than 32 characters'),
    );
    const inner = withDoc((d) => (childOf(d, 0, 2)['label'] = 'x'.repeat(33)));
    expect(errorOf(inner)).toEqual(
      refused('Page 1, block 3, inner block 1', 'too-long', 'label is longer than 32 characters'),
    );
  });

  it.each([81, 500])(
    'reports the 32-character cap for a %i-character verse label, not the section one',
    (length) => {
      const top = withDoc((d) => (d.pages[0]!.blocks[3]!['label'] = 'x'.repeat(length)));
      expect(errorOf(top)).toEqual(
        refused('Page 1, block 4', 'too-long', 'label is longer than 32 characters'),
      );
      const inner = withDoc((d) => (childOf(d, 0, 2)['label'] = 'x'.repeat(length)));
      expect(errorOf(inner)).toEqual(
        refused('Page 1, block 3, inner block 1', 'too-long', 'label is longer than 32 characters'),
      );
    },
  );

  it('a long label is refused for its length before its characters are checked', () => {
    const doc = withDoc((d) => (sectionAt(d)['label'] = `${'a'.repeat(100)}‮`));
    expect(errorOf(doc)).toEqual(
      refused('Page 1, block 2', 'too-long', 'label is longer than 80 characters'),
    );
    const verse = withDoc((d) => (d.pages[0]!.blocks[3]!['label'] = `${'a'.repeat(100)}‮`));
    expect(errorOf(verse)).toEqual(
      refused('Page 1, block 4', 'too-long', 'label is longer than 32 characters'),
    );
  });

  it('keeps the 32-character verse label in v2', () => {
    const doc = {
      schemaVersion: 2,
      contentId: 'a/b',
      pages: [{ blocks: [{ type: 'verse', text: 'a', label: 'x'.repeat(33) }] }],
    };
    expect(errorOf(doc)).toEqual(
      refused('Page 1, block 1', 'too-long', 'label is longer than 32 characters'),
    );
  });
});

describe('counted sections: page and book caps (rules 1, 13; S2)', () => {
  const max = CONTENT_LIMITS_V3.blocksPerPage;

  function pageOf(sectionSizes: number[], extra = 0): Doc {
    const blocks: Json[] = sectionSizes.map((n) => ({
      type: 'section',
      repeat: 2,
      blocks: Array.from({ length: n }, () => ({ text: 'a' })),
    }));
    for (let i = 0; i < extra; i++) blocks.push({ text: 'b' });
    return { schemaVersion: 3, contentId: 'a/b', pages: [{ blocks }] };
  }

  it('accepts a page of exactly 1000 blocks counting the children', () => {
    // 2 wrappers + 998 children.
    expect(parse(pageOf([499, 499])).ok).toBe(true);
  });

  it('refuses 1001 blocks counting the children', () => {
    expect(errorOf(pageOf([499, 499], 1))).toEqual(
      refused(
        'Page 1',
        'too-many',
        'has more than 1000 blocks, counting the blocks inside sections',
      ),
    );
  });

  it('refuses a section holding more than 1000 children in the structure step', () => {
    expect(errorOf(pageOf([max + 1]))).toMatchObject({
      path: 'Page 1, block 1',
      code: 'too-many',
    });
  });

  it('checks the page total before any child rule', () => {
    const doc = pageOf([600, 600]);
    (doc.pages[0]!.blocks[1]!['blocks'] as Json[])[0]!['when'] = 'x';
    expect(errorOf(doc)).toMatchObject({ path: 'Page 1', code: 'too-many' });
  });

  function counted(sections: number, verses: number): Doc {
    const blocks: Json[] = [];
    for (let i = 0; i < verses; i++) blocks.push({ type: 'verse', text: 'v', repeat: 2 });
    for (let i = 0; i < sections; i++) {
      blocks.push({ type: 'section', repeat: 2, blocks: [{ text: 's' }] });
    }
    return { schemaVersion: 3, contentId: 'a/b', pages: [{ blocks }] };
  }

  it('accepts 256 counted items mixing verses and sections', () => {
    expect(parse(counted(128, 128)).ok).toBe(true);
  });

  it('refuses the 257th counted item with the shared message', () => {
    expect(errorOf(counted(129, 128))).toEqual(
      refused('Page 1, block 257', 'too-many', 'has more than 256 counted verses and sections'),
    );
  });

  it('counts hidden sections toward the cap', () => {
    const doc = counted(129, 128);
    doc.flags = [{ id: 'extra', label: 'Extra' }];
    for (const block of doc.pages[0]!.blocks) {
      if (block['type'] === 'section') block['when'] = 'extra';
    }
    expect(errorOf(doc)).toMatchObject({ code: 'too-many' });
  });
});

describe('counted sections: versions', () => {
  it('refuses a section in a v2 file as an unknown block type', () => {
    const doc = {
      schemaVersion: 2,
      contentId: 'a/b',
      pages: [{ blocks: [section()] }],
    };
    expect(errorOf(doc)).toEqual(
      refused('Page 1, block 1', 'invalid-value', 'unknown block type "section"'),
    );
  });

  it('a reader built with [1, 2] refuses a sections book as needing a newer app', () => {
    expect(errorOf(baseDoc(), { min: 1, max: 2 })).toMatchObject({
      kind: 'schema-version-unsupported',
    });
  });

  it('labels inner block paths from integer segments', () => {
    expect(pathLabel(['pages', 1, 'blocks', 2, 'blocks', 0, 'text'])).toBe(
      'Page 2, block 3, inner block 1',
    );
    expect(pathLabel(['pages', 0, 'blocks', 0])).toBe('Page 1, block 1');
  });
});
