// @vitest-environment node
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { convertVerseText } from '../tools/author/convert.js';
import {
  type CliIo,
  EXIT_INVALID,
  EXIT_OK,
  EXIT_USAGE,
  MAX_INPUT_BYTES,
  USAGE,
  cleanForTerminal,
  replaceFile,
  runCli,
} from '../tools/author/cli.js';

const char = (code: number) => String.fromCodePoint(code);
const VALID = 'contentId: samples/cli\nlang: he\ndir: rtl\n\n# כותרת\nאשא עיני | אל ההרים\n';
const EXPECTED = (() => {
  const result = convertVerseText(VALID);
  if (!result.ok) throw new Error('fixture');
  return result.json;
})();

/** Code points the terminal must never receive raw (security C5). */
function hasUnsafe(text: string): boolean {
  for (const c of text) {
    const code = c.codePointAt(0)!;
    if (code === 0x0a) continue; // the line ends written after cleaning
    if (
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x061c ||
      (code >= 0x200b && code <= 0x200f) ||
      code === 0x2028 ||
      code === 0x2029 ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0xfeff
    ) {
      return true;
    }
  }
  return false;
}

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'author-cli-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function* chunks(...parts: (string | Uint8Array)[]) {
  for (const part of parts) {
    await Promise.resolve();
    yield typeof part === 'string' ? new TextEncoder().encode(part) : part;
  }
}

async function run(argv: string[], options: Partial<CliIo> = {}) {
  let stdout = '';
  let stderr = '';
  const code = await runCli(argv, {
    stdin: chunks(),
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    cwd: dir,
    env: {},
    ...options,
  });
  return { code, stdout, stderr };
}

const file = (name: string) => join(dir, name);
const write = (name: string, text: string | Uint8Array) => writeFileSync(file(name), text);
const read = (name: string) => readFileSync(file(name), 'utf8');

describe('output channel (AC9, AC11)', () => {
  it('writes <input>.json next to the input by default', async () => {
    write('psalms.txt', VALID);
    const { code, stdout } = await run(['psalms.txt']);
    expect(code).toBe(EXIT_OK);
    expect(stdout).toBe('');
    expect(read('psalms.json')).toBe(EXPECTED);
  });

  it('writes the path given with --out', async () => {
    write('in.txt', VALID);
    mkdirSync(file('out'));
    expect((await run(['in.txt', '--out', 'out/book.json'])).code).toBe(EXIT_OK);
    expect(read('out/book.json')).toBe(EXPECTED);
  });

  it('writes stdout with --out -', async () => {
    write('in.txt', VALID);
    const { code, stdout } = await run(['in.txt', '--out', '-']);
    expect(code).toBe(EXIT_OK);
    expect(stdout).toBe(EXPECTED);
    expect(readdirSync(dir)).toEqual(['in.txt']);
  });

  it('reads stdin with "-" and writes stdout by default', async () => {
    const half = VALID.length >> 1;
    const { code, stdout } = await run(['-'], {
      stdin: chunks(VALID.slice(0, half), VALID.slice(half)),
    });
    expect(code).toBe(EXIT_OK);
    expect(stdout).toBe(EXPECTED);
  });

  it('reads stdin and writes a file with --out', async () => {
    const { code } = await run(['-', '--out', 'book.json'], { stdin: chunks(VALID) });
    expect(code).toBe(EXIT_OK);
    expect(read('book.json')).toBe(EXPECTED);
  });

  it('accepts a BOM and CRLF input', async () => {
    write('in.txt', `${char(0xfeff)}${VALID.replace(/\n/g, '\r\n')}`);
    expect((await run(['in.txt'])).code).toBe(EXIT_OK);
    expect(read('in.json')).toBe(EXPECTED);
  });

  it('prints --help on stdout', async () => {
    const { code, stdout } = await run(['--help']);
    expect(code).toBe(EXIT_OK);
    expect(stdout).toBe(`${USAGE}\n`);
  });
});

describe('working directory (security C10)', () => {
  it('resolves relative paths against an absolute INIT_CWD', async () => {
    mkdirSync(file('author'));
    write('author/in.txt', VALID);
    const { code } = await run(['in.txt', '--out', 'out.json'], {
      env: { INIT_CWD: file('author') },
      cwd: join(dir, 'missing'),
    });
    expect(code).toBe(EXIT_OK);
    expect(read('author/out.json')).toBe(EXPECTED);
  });

  it('ignores a relative INIT_CWD and uses the process directory', async () => {
    write('in.txt', VALID);
    const { code } = await run(['in.txt'], { env: { INIT_CWD: 'elsewhere' } });
    expect(code).toBe(EXIT_OK);
    expect(read('in.json')).toBe(EXPECTED);
  });
});

describe('errors and exit codes (AC6)', () => {
  it('exits 1 with line-numbered errors and writes nothing', async () => {
    write('in.txt', 'contentId: a/b\n\n[x\n@nope ok\n');
    const { code, stderr } = await run(['in.txt']);
    expect(code).toBe(EXIT_INVALID);
    expect(stderr).toBe('in.txt:3: error: label "[" is never closed with "]"\n');
    expect(existsSync(file('in.json'))).toBe(false);
  });

  it('reports a reader error on its line, and a header error without one', async () => {
    write('a.txt', 'contentId: a/b\n\nok\n@nope ok\n');
    write('b.txt', 'title: T\n\nok\n');
    expect((await run(['a.txt'])).stderr).toBe('a.txt:4: error: unknown flag "nope"\n');
    expect((await run(['b.txt'])).stderr).toBe('b.txt: error: header: missing content ID\n');
    expect(readdirSync(dir).sort()).toEqual(['a.txt', 'b.txt']);
  });

  it('prints warnings and still succeeds', async () => {
    write('in.txt', 'contentId: a/b\nlang: he\ndir: ltr\n\nok\n');
    const { code, stderr } = await run(['in.txt']);
    expect(code).toBe(EXIT_OK);
    expect(stderr).toMatch(/^in\.txt:3: warning: "dir: ltr" with "lang: he"/);
  });

  it.each([
    ['no input', [], 'no input file'],
    ['two inputs', ['a.txt', 'b.txt'], 'only one input file'],
    ['an unknown option', ['in.txt', '--bogus'], "Unknown option '--bogus'"],
    ['--out without a value', ['in.txt', '--out'], "Option '-o, --out <value>' argument missing"],
  ])('exits 2 for %s, with the usage', async (_name, argv, message) => {
    const { code, stderr } = await run(argv);
    expect(code).toBe(EXIT_USAGE);
    expect(stderr).toContain(message);
    expect(stderr).toContain(USAGE);
  });

  it('exits 2 for a missing input', async () => {
    const { code, stderr } = await run(['missing.txt']);
    expect(code).toBe(EXIT_USAGE);
    expect(stderr).toBe('missing.txt: error: cannot read the input (ENOENT)\n');
  });

  it('exits 2 for a directory as input', async () => {
    mkdirSync(file('folder'));
    expect((await run(['folder'])).code).toBe(EXIT_USAGE);
  });

  it('exits 2 for a missing output directory and creates nothing', async () => {
    write('in.txt', VALID);
    const { code, stderr } = await run(['in.txt', '--out', 'nope/book.json']);
    expect(code).toBe(EXIT_USAGE);
    expect(stderr).toContain('the output directory does not exist');
    expect(readdirSync(dir)).toEqual(['in.txt']);
  });
});

describe('bounded, strict input (security C1)', () => {
  const small = 64;

  it('accepts an input of exactly the cap', async () => {
    const text = `contentId: a/b\n\n${'a'.repeat(small - 17)}\n`;
    expect(new TextEncoder().encode(text)).toHaveLength(small);
    write('in.txt', text);
    expect((await run(['in.txt'], { maxInputBytes: small })).code).toBe(EXIT_OK);
  });

  it('refuses a file one byte over the cap, before converting', async () => {
    write('in.txt', `contentId: a/b\n\n${'a'.repeat(small - 16)}\n`);
    const { code, stderr } = await run(['in.txt'], { maxInputBytes: small });
    expect(code).toBe(EXIT_USAGE);
    expect(stderr).toBe('in.txt: error: the input is larger than 64 bytes\n');
    expect(existsSync(file('in.json'))).toBe(false);
  });

  it('refuses stdin over the cap instead of converting a truncated text', async () => {
    const { code, stdout, stderr } = await run(['-'], {
      maxInputBytes: small,
      stdin: chunks('contentId: a/b\n\n', 'a\n'.repeat(small)),
    });
    expect(code).toBe(EXIT_USAGE);
    expect(stdout).toBe('');
    expect(stderr).toContain('larger than 64 bytes');
  });

  it('defaults to 1 MiB', () => {
    expect(MAX_INPUT_BYTES).toBe(1024 * 1024);
  });

  it('refuses invalid UTF-8 instead of replacing it', async () => {
    const bytes = new Uint8Array([...new TextEncoder().encode('contentId: a/b\n\na'), 0xff, 0x0a]);
    write('in.txt', bytes);
    const { code, stderr } = await run(['in.txt']);
    expect(code).toBe(EXIT_USAGE);
    expect(stderr).toBe('in.txt: error: the input is not valid UTF-8\n');
    expect(existsSync(file('in.json'))).toBe(false);
  });
});

describe('safe writes (security C2, C3)', () => {
  it('refuses an existing output without --force and leaves it untouched', async () => {
    write('in.txt', VALID);
    write('in.json', 'keep');
    const { code, stderr } = await run(['in.txt']);
    expect(code).toBe(EXIT_USAGE);
    expect(stderr).toContain('already exists; use --force to replace it');
    expect(read('in.json')).toBe('keep');
  });

  it('replaces it with --force and leaves no temp file', async () => {
    write('in.txt', VALID);
    write('in.json', 'old');
    expect((await run(['in.txt', '--force'])).code).toBe(EXIT_OK);
    expect(read('in.json')).toBe(EXPECTED);
    expect(readdirSync(dir).sort()).toEqual(['in.json', 'in.txt']);
  });

  it('refuses to replace a directory even with --force', async () => {
    write('in.txt', VALID);
    mkdirSync(file('in.json'));
    const { code, stderr } = await run(['in.txt', '--force']);
    expect(code).toBe(EXIT_USAGE);
    expect(stderr).toContain('is not a regular file');
  });

  it('removes the temp file when the rename fails', () => {
    write('target.json', 'old');
    expect(() =>
      replaceFile(file('target.json'), new TextEncoder().encode('new'), () => {
        throw new Error('rename failed');
      }),
    ).toThrow('rename failed');
    expect(readdirSync(dir)).toEqual(['target.json']);
    expect(read('target.json')).toBe('old');
  });

  /** Writes one byte, then fails as a full disk would. */
  const failingWrite = () => {
    let calls = 0;
    return (_fd: number, data: Uint8Array, offset: number) => {
      calls += 1;
      if (calls > 1 || data.length - offset <= 1) {
        throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
      }
      return 1;
    };
  };

  it('removes the new output file when a write fails, and exits 2', async () => {
    write('in.txt', VALID);
    const { code, stderr } = await run(['in.txt'], { writeChunk: failingWrite() });
    expect(code).toBe(EXIT_USAGE);
    expect(stderr).toBe(`in.txt: error: cannot write ${file('in.json')} (ENOSPC)\n`);
    expect(readdirSync(dir)).toEqual(['in.txt']);
  });

  it('removes the temp file and keeps the old output when a write fails with --force', async () => {
    write('in.txt', VALID);
    write('in.json', 'old');
    const { code, stderr } = await run(['in.txt', '--force'], { writeChunk: failingWrite() });
    expect(code).toBe(EXIT_USAGE);
    expect(stderr).toContain('(ENOSPC)');
    expect(readdirSync(dir).sort()).toEqual(['in.json', 'in.txt']);
    expect(read('in.json')).toBe('old');
  });

  it('never follows a symlink at the output path', async (context) => {
    write('in.txt', VALID);
    write('elsewhere.json', 'theirs');
    try {
      symlinkSync(file('elsewhere.json'), file('in.json'), 'file');
    } catch {
      context.skip('symlinks need extra rights on this system');
    }
    expect((await run(['in.txt'])).code).toBe(EXIT_USAGE);
    expect(read('elsewhere.json')).toBe('theirs');
    expect((await run(['in.txt', '--force'])).code).toBe(EXIT_OK);
    expect(read('elsewhere.json')).toBe('theirs');
    expect(read('in.json')).toBe(EXPECTED);
  });
});

describe('never replaces the input (security C4)', () => {
  it.each([[['in.txt', '--out', 'in.txt']], [['in.txt', '--out', './x/../in.txt', '--force']]])(
    'refuses %j',
    async (argv) => {
      write('in.txt', VALID);
      const { code, stderr } = await run(argv);
      expect(code).toBe(EXIT_USAGE);
      expect(stderr).toContain('replace the input');
      expect(read('in.txt')).toBe(VALID);
    },
  );

  it('refuses a hard link to the input, even with --force', async () => {
    write('in.txt', VALID);
    linkSync(file('in.txt'), file('alias.json'));
    const { code, stderr } = await run(['in.txt', '--out', 'alias.json', '--force']);
    expect(code).toBe(EXIT_USAGE);
    expect(stderr).toContain('the output is the input file');
    expect(read('in.txt')).toBe(VALID);
  });

  it('refuses the input under another letter case where the file system ignores case', async () => {
    write('in.txt', VALID);
    if (!existsSync(file('IN.TXT'))) return; // case-sensitive file system
    const { code } = await run(['in.txt', '--out', 'IN.TXT', '--force']);
    expect(code).toBe(EXIT_USAGE);
    expect(read('in.txt')).toBe(VALID);
  });
});

describe('clean terminal output (security C5)', () => {
  const ESC = char(0x1b);
  const BEL = char(0x07);
  const hostile = [
    `${ESC}[2J`,
    `${ESC}]52;c;ZWNobyBoaQ==${BEL}`,
    char(0x9b),
    char(0x202e),
    char(0x0d),
    char(0x2028),
  ];

  it('escapes every unsafe code point visibly', () => {
    expect(cleanForTerminal(`a${ESC}[2Jb${char(0x202e)}c${char(0xfeff)}`)).toBe(
      'a\\u{001B}[2Jb\\u{202E}c\\u{FEFF}',
    );
    expect(cleanForTerminal('שלום, world')).toBe('שלום, world');
  });

  it.each(hostile)('cleans an unknown option token from the file (%j)', async (bad) => {
    write('in.txt', `contentId: a/b\n\n!x${bad.replace(char(0x0d), '')} text\n`);
    const { stderr } = await run(['in.txt']);
    expect(stderr).toContain('unknown option');
    expect(hasUnsafe(stderr)).toBe(false);
  });

  it.each(hostile)('cleans an undeclared @flag in the reader detail (%j)', async (bad) => {
    write('in.txt', `contentId: a/b\n\nok\n@f${bad.replace(char(0x0d), '')} text\n`);
    const { stderr } = await run(['in.txt']);
    expect(stderr).toContain('unknown flag');
    expect(hasUnsafe(stderr)).toBe(false);
  });

  it.each(hostile)('cleans an unknown header key (%j)', async (bad) => {
    write('in.txt', `contentId: a/b\nk${bad.replace(char(0x0d), '')}: v\n\nok\n`);
    const { stderr } = await run(['in.txt']);
    expect(stderr).toContain('unknown header key');
    expect(hasUnsafe(stderr)).toBe(false);
  });

  it.each(hostile)('cleans the input file name (%j)', async (bad) => {
    const { stderr } = await run([`in${bad}.txt`]);
    expect(stderr).toContain('cannot read the input');
    expect(hasUnsafe(stderr)).toBe(false);
  });

  it.each(hostile)('cleans a command-line option (%j)', async (bad) => {
    const { stderr } = await run(['in.txt', `--x${bad}`]);
    expect(stderr).toContain('Unknown option');
    expect(hasUnsafe(stderr)).toBe(false);
  });

  it('cleans warnings too', async () => {
    // Primary subtag "he" warns; the reader then refuses the tag itself.
    write('in.txt', `contentId: a/b\nlang: he-a${char(0x202e)}\ndir: ltr\n\nok\n`);
    const { stderr } = await run(['in.txt']);
    expect(stderr).toContain('warning');
    expect(hasUnsafe(stderr)).toBe(false);
  });
});

describe('inline emphasis errors (#186)', () => {
  it('exits 1 for a broken marker in a schema 3 book and writes nothing', async () => {
    write('in.txt', 'contentId: a/b\nschema: 3\n\nok\nThe *wind\n');
    const { code, stderr } = await run(['in.txt']);
    expect(code).toBe(EXIT_INVALID);
    expect(stderr).toBe(
      'in.txt:5: error: "*" at character 5 is never closed. Close it with "*", or write \\* for a literal asterisk.\n',
    );
    expect(existsSync(file('in.json'))).toBe(false);
  });

  it('writes a schema 3 book with emphasis', async () => {
    write('in.txt', 'contentId: a/b\nschema: 3\n\n**ok** *fine*\n');
    const { code } = await run(['in.txt']);
    expect(code).toBe(EXIT_OK);
    expect(JSON.parse(read('in.json'))).toMatchObject({ schemaVersion: 3 });
  });
});

describe('page notes (#194, AC10, AC11)', () => {
  it('exits 1 for a marker with no note and writes nothing', async () => {
    write('in.txt', 'contentId: a/b\nschema: 3\n\nRain[^w3] falls.\n');
    const { code, stderr } = await run(['in.txt']);
    expect(code).toBe(EXIT_INVALID);
    expect(stderr).toBe(
      'in.txt:4: error: [^w3] points to no note on this page. Add a note with id "w3" or remove the marker.\n',
    );
    expect(existsSync(file('in.json'))).toBe(false);
  });

  it('exits 0 for an unreferenced note, with the warning on stderr', async () => {
    write(
      'in.txt',
      'contentId: a/b\nschema: 3\n\nRain[^r] falls.\n^r Rain | Wet.\n^w2 Wind | Cold.\n',
    );
    const { code, stderr } = await run(['in.txt']);
    expect(code).toBe(EXIT_OK);
    expect(stderr.split('\n')[0]).toBe(
      'in.txt:6: warning: note "w2" is not referenced on this page; check its id or add [^w2] to a verse',
    );
    expect(JSON.parse(read('in.json'))).toMatchObject({
      schemaVersion: 3,
      pages: [{ notes: [{ id: 'r' }, { id: 'w2' }] }],
    });
  });
});

describe('counted sections (#195, AC14)', () => {
  it('exits 1 for a section mistake and writes nothing', async () => {
    write('in.txt', 'contentId: a/b\nschema: 3\n\nA\n::: x2\nB\n');
    const { code, stderr } = await run(['in.txt']);
    expect(code).toBe(EXIT_INVALID);
    expect(stderr).toBe('in.txt:5: error: section is never closed with ":::"\n');
    expect(existsSync(file('in.json'))).toBe(false);
  });

  it('exits 1 for a reader refusal on the opening line and writes nothing', async () => {
    write('in.txt', 'contentId: a/b\nschema: 3\n\n::: x2 @nope\nB\n:::\n');
    const { code, stderr } = await run(['in.txt']);
    expect(code).toBe(EXIT_INVALID);
    expect(stderr).toBe('in.txt:4: error: unknown flag "nope"\n');
    expect(existsSync(file('in.json'))).toBe(false);
  });

  it('exits 0 for a label warning only, with the warning on stderr', async () => {
    write('in.txt', 'contentId: a/b\nschema: 3\n\n::: x2 | *Round*\nB\n:::\n');
    const { code, stderr } = await run(['in.txt']);
    expect(code).toBe(EXIT_OK);
    expect(stderr.split('\n')[0]).toBe(
      'in.txt:4: warning: section label is plain text: "*" is shown as written, not as emphasis.',
    );
    expect(JSON.parse(read('in.json'))).toMatchObject({
      schemaVersion: 3,
      pages: [{ blocks: [{ type: 'section', repeat: 2, label: '*Round*' }] }],
    });
  });

  it('lists 100 section errors, then "and N more errors"', async () => {
    write('in.txt', `contentId: a/b\nschema: 3\n\nA\n${':::\n'.repeat(120)}`);
    const { code, stderr } = await run(['in.txt']);
    expect(code).toBe(EXIT_INVALID);
    const lines = stderr.trimEnd().split('\n');
    expect(lines).toHaveLength(101);
    expect(lines[0]).toBe('in.txt:5: error: ":::" closes no section');
    expect(lines[100]).toContain('and 20 more errors');
    expect(existsSync(file('in.json'))).toBe(false);
  });
});
