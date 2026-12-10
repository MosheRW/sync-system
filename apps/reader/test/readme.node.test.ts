// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from '../server/headers.js';
import { KNOWN_READER_VARIABLES } from '../src/config/known-vars.js';
import { CONTENT_ID_PATTERN } from '../src/content/content-id.js';
import {
  CONTENT_LIMITS,
  CONTENT_LIMITS_V2,
  CONTENT_LIMITS_V3,
  SUPPORTED_SCHEMA,
} from '../src/content/limits.js';
import { parseContentText } from '../src/content/parse.js';
import { flagKey } from '../src/flags/flag-store.js';
import { THEME_KEY } from '../src/theme/theme-store.js';
import { EMPTY_SECTION_ERROR, NEVER_CLOSED_ERROR } from '../tools/author/sections.js';

const root = join(import.meta.dirname, '..');
const readme = readFileSync(join(root, 'README.md'), 'utf8');
const flat = readme.replace(/\s+/g, ' ');
const vector = readFileSync(join(root, 'test', 'fixtures', 'fingerprint-vector.json'), 'utf8');
const vectorV2 = readFileSync(join(root, 'test', 'fixtures', 'fingerprint-vector-v2.json'), 'utf8');
const vectorV3 = readFileSync(join(root, 'test', 'fixtures', 'fingerprint-vector-v3.json'), 'utf8');
const rootReadme = readFileSync(join(root, '..', '..', 'README.md'), 'utf8');

describe('README drift guard (AC22)', () => {
  it('has the schema, version policy, fingerprint and direction sections', () => {
    for (const heading of [
      '## Run',
      '### HTTPS is required',
      '## Configuration',
      '## Fetched content (`?src`)',
      '## Content schema (version 1)',
      '## Content schema version 2',
      '### Inline emphasis',
      '### Content ID',
      '### Schema-version policy',
      '## Fingerprint',
      '### Group metadata and comparison',
      '## Direction rules',
      '### Writing mixed-direction text',
      '## Adding a bundled book',
      '## Your own books and fonts',
      '## Authoring aid',
      '## Groups',
      '### Sync settings',
      '#### Group position format',
      '### Leader views and lifecycle prompts',
      '### Reloads, phone locks and storage',
      '### End-to-end checks',
    ]) {
      expect(readme, heading).toContain(heading);
    }
  });

  it('names every environment variable', () => {
    for (const name of [
      'READER_ENTRY',
      'READER_BOOK',
      'READER_LIBRARY',
      'READER_UI_LANG',
      'READER_FONTS',
      'READER_SRC_ORIGINS',
      'READER_FETCH_TIMEOUT_SECONDS',
      'READER_SRC_MAX_BYTES',
      'READER_SYNC_URL',
      'READER_SYNC_API_KEY',
      'READER_SYNC_APP_VERSION',
      'READER_SYNC_LATE_JOIN_SECONDS',
      'PORT',
      'HOST',
    ]) {
      expect(readme, name).toContain(`\`${name}\``);
    }
  });

  it('states the supported range and the limits from the code', () => {
    expect(flat).toContain(`currently **${SUPPORTED_SCHEMA.min} to ${SUPPORTED_SCHEMA.max}**`);
    expect(flat).toContain(`1-${CONTENT_LIMITS.pages}`);
    expect(flat).toContain(`1-${CONTENT_LIMITS.blocksPerPage}`);
    expect(flat).toContain(`0-${CONTENT_LIMITS.textLength}`);
    expect(flat).toContain(`1-${CONTENT_LIMITS.titleLength}`);
    expect(flat).toContain(`1-${CONTENT_LIMITS.namespaceLength} / 1-${CONTENT_LIMITS.slugLength}`);
  });

  it('documents the exact content ID regex', () => {
    expect(readme).toContain(CONTENT_ID_PATTERN.source.replace('\\/', '/'));
  });

  it('documents the fingerprint algorithm and the test vector', () => {
    expect(flat).toContain('RFC 8785');
    expect(flat).toContain('SHA-256');
    expect(flat).toContain('64 lowercase hexadecimal characters');
    expect(flat).toContain('**not** Unicode-normalised');
    expect(flat).toContain('**not a signature**');
    expect(readme).toContain(vector.trim());
    expect(readme).toContain(
      'Fingerprint: `a8672a8d9ccb84e903c9167de7dbe3d1a7b4cd42f00d53a3872687c1e7f58aee`',
    );
  });

  it('documents the CSP the server sends', () => {
    const csp = contentSecurityPolicy({ srcOrigins: [] }).replace(" connect-src 'self';", '');
    for (const directive of csp.split('; ')) expect(flat, directive).toContain(directive);
    expect(flat).toContain("connect-src 'self' <READER_SRC_ORIGINS>");
  });

  it('documents the Trusted Types enforcement and that no policy exists (#21 AC5)', () => {
    const section = readme.slice(readme.indexOf('### Trusted Types'));
    expect(readme).toContain('### Trusted Types');
    const paragraph = section.slice(0, section.indexOf('\n## ')).replace(/\s+/g, ' ');
    expect(paragraph).toContain("`require-trusted-types-for 'script'`");
    expect(paragraph).toContain("`trusted-types 'none'`");
    expect(paragraph).toContain('**no policy**');
    expect(paragraph).toContain('security plan review');
    expect(flat).toContain('zero CSP and Trusted Types violations');
  });

  it('documents CORS, redirects and the loopback warning', () => {
    expect(flat).toContain('`Access-Control-Allow-Origin`');
    expect(flat).toContain("`redirect: 'error'`");
    expect(flat).toContain('**for development only**');
    expect(flat).toContain('`Strict-Transport-Security`');
  });
});

describe('README documents schema version 2 (#123 AC5, AC23, security C12)', () => {
  const section = readme
    .slice(readme.indexOf('## Content schema version 2'), readme.indexOf('## Fingerprint'))
    .replace(/\s+/g, ' ');
  const L = CONTENT_LIMITS_V2;

  it.each([
    ['Verse `text`', `1-${L.verseTextLength}`],
    ['Each verse half (`parts`)', `1-${L.partLength}`],
    ['Verse `label`', `1-${L.labelLength}`],
    ['Instruction `text`', `1-${L.instructionLength}`],
    ['Entries in `flags`', `1-${L.flags}`],
    ['Flag `id` (and `when`)', `1-${L.flagIdLength}`],
    ['Flag `label`', `1-${L.flagLabelLength}`],
    ['Verse `repeat`', `${L.repeatMin}-${L.repeatMax}`],
    ['Verses with `repeat`', `0-${L.countedVerses}`],
  ])('lists the limit %s as %s', (name, value) => {
    expect(section).toMatch(new RegExp(`\\| ${escape(name)} \\| ${value} \\|`));
  });

  it('documents the bidi control rule for labels', () => {
    expect(section).toContain('bidi control characters');
  });

  it('documents the v2 test vector and its fingerprint', () => {
    expect(readme).toContain(vectorV2.trim());
    expect(readme).toContain(
      'Fingerprint: `0c6a8c82af2b61e57f36061c1e250e4d0084abcd6b08279ccdeeb3ce9ec9b126`',
    );
  });

  it('documents the flag key in localStorage and how to clear it', () => {
    const storage = readme
      .slice(readme.indexOf('### Reloads, phone locks and storage'))
      .replace(/\s+/g, ' ');
    expect(storage).toContain(`\`${flagKey('<contentId>')}\``);
    expect(storage).toContain('**outlives the tab**');
    expect(storage).toContain('**Hide all**');
  });
});

describe('README documents repeat counts (#124 AC21, security C13, C15)', () => {
  const position = readme
    .slice(readme.indexOf('#### Group position format'), readme.indexOf('### Leader views'))
    .replace(/\s+/g, ' ');

  it('documents both position versions and the size minimum', () => {
    expect(position).toContain('v1 { "v": 1, "pageIndex": 3 }');
    expect(position).toContain('v2 { "v": 2, "pageIndex": 3, "counts": [2, 0, 7] }');
    expect(position).toContain('1315 bytes');
    expect(position).toContain('**at least 1400**');
    expect(position).toContain('#### Repeat counters in a group');
  });

  it('documents what the sync client keeps per tab', () => {
    const storage = readme
      .slice(readme.indexOf('### Reloads, phone locks and storage'))
      .replace(/\s+/g, ' ');
    expect(storage).toContain('Repeat counts are not stored by the reader.');
    expect(storage).toContain("only in the leader's tab, removed with the group");
  });
});

describe('README documents schema version 3 and the theme (#183, security L3)', () => {
  const section = readme
    .slice(readme.indexOf('## Content schema version 3'), readme.indexOf('## Fingerprint'))
    .replace(/\s+/g, ' ');

  it('documents the layout field, its levels and the justify rule', () => {
    expect(section).toContain("type Layout = 'standard' | 'spread';");
    expect(section).toContain('schemaVersion: 3;');
    expect(section).toContain('| Document `layout` |');
    expect(section).toContain('| Effective page `layout` |');
    expect(section).toContain('| Effective block `layout` |');
    expect(section).toContain('**on by default**');
    expect(section).toContain('`"justify": false`');
    expect(section).toContain('instruction it is refused as an unknown field');
    expect(section).toContain('up to #190');
  });

  it('gives an example that is a valid version 3 file', () => {
    const raw = readme.slice(readme.indexOf('## Content schema version 3'));
    const example = /```json\r?\n([\s\S]*?)```/.exec(raw)?.[1] ?? '';
    expect(parseContentText(example)).toMatchObject({ ok: true, document: { schemaVersion: 3 } });
  });

  it('documents the v3 test vector and its fingerprint', () => {
    expect(readme).toContain(vectorV3.trim());
    expect(readme).toContain(
      'Fingerprint: `e8ce6d38d7a31f7a576eb1115f0c619cb3e5125dd92081c498c25bf2c989a424`',
    );
  });

  it('documents the theme key, its values, how to clear it and that it is never sent', () => {
    const storage = readme
      .slice(readme.indexOf('### Reloads, phone locks and storage'))
      .replace(/\s+/g, ' ');
    expect(storage).toContain(`\`${THEME_KEY}\``);
    expect(storage).toContain('exactly `light` or `dark`');
    expect(storage).toContain('Nothing else is stored for the theme.');
    expect(storage).toContain('removes the key');
    expect(storage).toContain('The theme is never sent to the sync server');
    expect(storage).toContain('To clear it');
  });

  it('names /theme-init.js as the one classic script in the Trusted Types section', () => {
    const tt = readme.slice(readme.indexOf('### Trusted Types'));
    const paragraph = tt.slice(0, tt.indexOf('\n## ')).replace(/\s+/g, ' ');
    expect(paragraph).toContain('`<script src="/theme-init.js"></script>`');
    expect(paragraph).toContain('no CSP change');
  });
});

/** `text` as a literal inside a RegExp. */
function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

describe('root README', () => {
  it('lists the reader package and links its README', () => {
    expect(rootReadme).toContain('`@mosherw/sync-system-reader`');
    expect(rootReadme).toContain('apps/reader/README.md');
  });
});

describe('README documents config errors (#36 AC39, AC40)', () => {
  it('names the startup-error list, the echo rule and the unknown READER_ rule', () => {
    const section = readme.slice(
      readme.indexOf('## Configuration'),
      readme.indexOf('### Interface language'),
    );
    expect(section).toContain('[`docs/startup-errors.md`](../../docs/startup-errors.md)');
    expect(section).toContain('`READER_SYNC_API_KEY` is never shown');
    expect(section).toContain('READER_SYNC_ULR');
  });

  // #37 AC45: the reader's variables are checked by name only. Their defaults
  // live in several schemas with derived values, so a default-by-default
  // comparison is not cheap; the server's table is checked cell by cell
  // (apps/sync-server/test/env-reference.test.ts).
  it('documents exactly the known READER_ variables', () => {
    const names = new Set([...readme.matchAll(/^\| `(READER_[A-Z0-9_]+)` +\|/gm)].map((m) => m[1]));
    expect([...names].sort()).toEqual([...KNOWN_READER_VARIABLES].sort());
  });
});

describe('README documents inline emphasis (#186, ADR 0037)', () => {
  const v3 = readme.slice(
    readme.indexOf('## Content schema version 3'),
    readme.indexOf('## Fingerprint'),
  );
  const section = v3.slice(v3.indexOf('### Inline emphasis')).replace(/\s+/g, ' ');
  const vectorV3Inline = readFileSync(
    join(root, 'test', 'fixtures', 'fingerprint-vector-v3-inline.json'),
    'utf8',
  );

  it('has the section inside the version 3 section, with the syntax and escapes', () => {
    expect(v3).toContain('### Inline emphasis');
    for (const syntax of ['`**word**`', '`*word*`', '`***word***`', '`\\*`', '`\\\\`', '`\\[`']) {
      expect(section, syntax).toContain(syntax);
    }
    expect(section).toContain('[ADR 0037]');
  });

  it('says what is refused, how, and what stays plain', () => {
    expect(section).toContain('**refused**');
    expect(section).toContain('`invalid-text`');
    expect(section).toContain(
      '"**" at character 12 is never closed. Close it with "**", or write \\*\\* for literal asterisks.',
    );
    expect(section).toContain('no: plain text, `*` is shown as written');
    expect(section).toContain('count the raw string');
    expect(section).toContain('`[^id]`');
    expect(section).toContain('`--emphasis-tracking`');
  });

  it('gives an example that is a valid version 3 file with emphasis', () => {
    const example = /```json\r?\n([\s\S]*?)```/.exec(
      v3.slice(v3.indexOf('### Inline emphasis')),
    )?.[1];
    expect(parseContentText(example ?? '')).toMatchObject({
      ok: true,
      document: { schemaVersion: 3 },
    });
  });

  it('documents the inline test vector and its fingerprint', () => {
    expect(readme).toContain(vectorV3Inline.trim());
    expect(readme).toContain(
      'Fingerprint: `3158949e7a93d81150c7ac44ce7bb2965f14371bf869576c31e7c27552903193`',
    );
  });

  it('documents the authoring aid schema header, its errors and warnings', () => {
    const aid = readme.slice(readme.indexOf('## Authoring aid'), readme.indexOf('## Groups'));
    const flatAid = aid.replace(/\s+/g, ' ');
    expect(aid).toContain('| `schema: 3`');
    expect(flatAid).toContain('`\\\\*`');
    expect(flatAid).toContain('is plain text: "*" is shown as written, not as emphasis.');
    expect(flatAid).toContain(
      'asterisks are literal in a schema 2 book; add "schema: 3" to the header for bold and italic',
    );
  });

  it('says emphasis needs no Trusted Types policy', () => {
    const tt = readme.slice(readme.indexOf('### Trusted Types'));
    expect(tt.slice(0, tt.indexOf('\n## ')).replace(/\s+/g, ' ')).toContain(
      'Inline emphasis (#186) needs no policy',
    );
  });
});

describe('README documents page notes and position v3 (#184)', () => {
  const v3 = readme.slice(
    readme.indexOf('## Content schema version 3'),
    readme.indexOf('## Fingerprint'),
  );
  const notes = v3.slice(v3.indexOf('### Notes'));
  const flatNotes = notes.replace(/\s+/g, ' ');
  const position = readme
    .slice(readme.indexOf('#### Group position format'), readme.indexOf('### Leader views'))
    .replace(/\s+/g, ' ');
  const vectorV3Notes = readFileSync(
    join(root, 'test', 'fixtures', 'fingerprint-vector-v3-notes.json'),
    'utf8',
  );

  it('has the notes section inside version 3, with the limits from the code', () => {
    expect(v3).toContain('### Notes');
    expect(flatNotes).toContain(`1 to ${CONTENT_LIMITS_V3.notesPerPage} per page`);
    expect(flatNotes).toContain(`1 to ${CONTENT_LIMITS_V3.noteTitleLength} characters`);
    expect(flatNotes).toContain(`1 to ${CONTENT_LIMITS_V3.noteTextLength} characters`);
    expect(flatNotes).toContain('counting blocks a flag hides');
    expect(flatNotes).toContain('**refused**');
    expect(flatNotes).toContain('note "rain" is not in this page\'s notes');
    expect(flatNotes).toContain('[ADR 0038]');
  });

  it('gives an example that is a valid version 3 file with notes', () => {
    const example = /```json\r?\n([\s\S]*?)```/.exec(notes)?.[1] ?? '';
    const result = parseContentText(example);
    expect(result).toMatchObject({ ok: true, document: { schemaVersion: 3 } });
    if (result.ok && result.document.schemaVersion === 3) {
      expect(result.document.pages[0]!.notes).toHaveLength(3);
    }
  });

  it('documents the notes test vector and its fingerprint', () => {
    expect(readme).toContain(vectorV3Notes.trim());
    expect(readme).toContain(
      'Fingerprint: `44b11f4095d62ed2ac0d24e1f7973f2ac4343955bb634682d3d41d9dd7e534fb`',
    );
  });

  it('documents position v3, its size and the floor for repeat or notes', () => {
    expect(position).toContain('v3 { "v": 3, "pageIndex": 3, "notes": [0, 2] }');
    expect(position).toContain('1375 bytes');
    expect(position).toContain('counted sections or notes needs');
    expect(position).toContain('**at least 1400**');
    expect(position).toContain('#### Notes in a group');
    expect(position).toContain('Only on your screen');
    expect(position).toContain('A page change closes every note, for everyone.');
  });

  it('documents the notes syntax of the authoring aid (#194)', () => {
    const aid = readme
      .slice(readme.indexOf('## Authoring aid'), readme.indexOf('## Groups'))
      .replace(/\s+/g, ' ');
    expect(aid).not.toContain('no notes syntax yet');
    expect(aid).toContain('#### Notes');
    expect(aid).toContain('^<id> <title> | <text>');
    expect(aid).toContain('points to no note on this page');
    expect(aid).toContain('is not referenced on this page');
  });
});

describe('README documents counted sections (#190)', () => {
  const v3 = readme.slice(
    readme.indexOf('## Content schema version 3'),
    readme.indexOf('## Fingerprint'),
  );
  const sections = v3.slice(v3.indexOf('### Counted sections'));
  const flatSections = sections.replace(/\s+/g, ' ');
  const position = readme
    .slice(readme.indexOf('#### Group position format'), readme.indexOf('### Leader views'))
    .replace(/\s+/g, ' ');
  const vectorV3Sections = readFileSync(
    join(root, 'test', 'fixtures', 'fingerprint-vector-v3-sections.json'),
    'utf8',
  );

  it('has the section rules inside version 3, with the limits and messages from the code', () => {
    expect(v3).toContain('### Counted sections');
    expect(flatSections).toContain(`1 to ${CONTENT_LIMITS_V3.sectionLabelLength} characters`);
    expect(flatSections).toContain(
      `from ${CONTENT_LIMITS_V3.repeatMin} to ${CONTENT_LIMITS_V3.repeatMax}`,
    );
    expect(flatSections).toContain('a section cannot contain another section');
    expect(flatSections).toContain('a verse inside a counted section cannot have its own repeat');
    expect(flatSections).toContain(
      'a block inside a section cannot have its own condition; put "when" on the section',
    );
    expect(flatSections).toContain(
      'has more than 1000 blocks, counting the blocks inside sections',
    );
    expect(flatSections).toContain(
      `has more than ${CONTENT_LIMITS_V3.countedVerses} counted verses and sections`,
    );
    expect(flatSections).toContain('Page 2, block 3, inner block 1');
    expect(flatSections).toContain('[ADR 0040]');
  });

  it('gives an example that is a valid version 3 file with two sections', () => {
    const example = /```json\r?\n([\s\S]*?)```/.exec(sections)?.[1] ?? '';
    const result = parseContentText(example);
    expect(result).toMatchObject({ ok: true, document: { schemaVersion: 3 } });
    if (result.ok) {
      expect(result.document.pages[0]!.blocks.map((b) => b.type)).toEqual(['section', 'section']);
    }
  });

  it('documents the sections test vector and its fingerprint', () => {
    expect(readme).toContain(vectorV3Sections.trim());
    expect(readme).toContain(
      'Fingerprint: `f80630a2b9c43ad82fd22c166567289b930a864daa99a781261f63a65cef57df`',
    );
  });

  it('says counts cover sections and widens the 1400 floor sentence', () => {
    expect(position).toContain('a verse with `repeat` or a counted section');
    expect(position).toContain('`repeat`, counted sections or notes needs');
    expect(position).toContain('**at least 1400**');
  });

  it('documents the section syntax of the authoring aid (#195)', () => {
    const aid = readme
      .slice(readme.indexOf('## Authoring aid'), readme.indexOf('## Groups'))
      .replace(/\s+/g, ' ');
    expect(aid).not.toContain('no section syntax yet');
    expect(aid).toContain('#### Counted sections in the line format');
    expect(aid).toContain('`::: x<N> [@flag] [| label]`');
    expect(aid).toContain('`\\::: text`');
    expect(aid).toContain(NEVER_CLOSED_ERROR);
    expect(aid).toContain(EMPTY_SECTION_ERROR);
    expect(aid).toContain('the same bytes as before #195');
  });
});
