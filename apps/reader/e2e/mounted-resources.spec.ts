import type { ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from './helpers/fixtures.js';
import { freePort, startReader } from './helpers/servers.js';

/**
 * Books and fonts from a host-mounted folder (#177, ADR 0035) through the
 * real server and Chromium: listed in the library, opened (the bytes are
 * fetched from the reader's own origin and fingerprinted), an `add`-mode
 * override, `replace` mode, and a mounted font selected by role. Every page
 * runs under the CSP and Trusted Types guard of `helpers/fixtures.ts`.
 */

const readerRoot = join(import.meta.dirname, '..');
const MOUNTED_TEXT = 'This book comes from the mounted folder.';
const OVERRIDE_TEXT = 'The mounted copy of the untitled sample.';

function book(contentId: string, title: string | undefined, text: string): string {
  return JSON.stringify({
    schemaVersion: 1,
    contentId,
    ...(title === undefined ? {} : { title }),
    lang: 'en',
    pages: [{ blocks: [{ text }] }, { blocks: [{ text: 'Second page.' }] }],
  });
}

let folder = '';
const readers = new Map<'add' | 'replace', string>();
const children: ChildProcess[] = [];

test.beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'reader-e2e-resources-'));
  mkdirSync(join(folder, 'books', 'acme'), { recursive: true });
  mkdirSync(join(folder, 'books', 'samples'), { recursive: true });
  mkdirSync(join(folder, 'fonts'), { recursive: true });
  writeFileSync(
    join(folder, 'books', 'acme', 'mounted-en.json'),
    book('acme/mounted-en', 'Mounted book', MOUNTED_TEXT),
  );
  writeFileSync(
    join(folder, 'books', 'samples', 'untitled.json'),
    book('samples/untitled', undefined, OVERRIDE_TEXT),
  );
  writeFileSync(join(folder, 'books', 'acme', 'broken.json'), '{');
  // A real WOFF2 (latin subset of the bundled serif) under a new family name.
  writeFileSync(
    join(folder, 'fonts', 'Mounted_Serif.woff2'),
    readFileSync(
      join(readerRoot, 'fonts', 'noto-serif-hebrew', 'noto-serif-hebrew-400-latin.woff2'),
    ),
  );
  const unusedSyncPort = await freePort();
  for (const mode of ['add', 'replace'] as const) {
    const port = await freePort();
    children.push(
      await startReader(port, unusedSyncPort, {
        READER_RESOURCES_DIR: folder,
        READER_RESOURCES_MODE: mode,
        READER_FONT_READING: 'Mounted Serif',
      }),
    );
    readers.set(mode, `http://127.0.0.1:${port}`);
  }
});

test.afterAll(() => {
  for (const child of children) child.kill();
  rmSync(folder, { recursive: true, force: true });
});

const url = (mode: 'add' | 'replace', path: string) => `${readers.get(mode)!}${path}`;

test('add: the library lists the mounted book next to the bundled ones, and it opens', async ({
  pages,
}) => {
  const page = await pages.open();
  await page.goto(url('add', '/library'));
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  const main = page.getByRole('main');
  await expect(main.getByRole('link', { name: 'Mounted book' })).toBeVisible();
  await expect(main.getByRole('link', { name: /Pride and Prejudice/ })).toBeVisible();
  await main.getByRole('link', { name: 'Mounted book' }).click();
  await expect(page.getByText(MOUNTED_TEXT)).toBeVisible();
  await expect(page.getByText('1 / 2', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText('Second page.')).toBeVisible();
});

test('add: a mounted book with a bundled ID replaces it', async ({ pages }) => {
  const page = await pages.open();
  await page.goto(url('add', '/?book=samples%2Funtitled'));
  await expect(page.getByText(OVERRIDE_TEXT)).toBeVisible();
});

test('replace: only mounted books; a bundled book is not found', async ({ pages }) => {
  const page = await pages.open();
  await page.goto(url('replace', '/library'));
  const links = page.getByRole('main').getByRole('link');
  await expect(links).toHaveCount(2);
  await expect(page.getByRole('main').getByRole('link', { name: 'Mounted book' })).toBeVisible();
  await page.goto(url('replace', '/?book=samples%2Fpride-and-prejudice-en'));
  await expect(page.getByRole('heading', { name: 'Book not found' })).toBeVisible();
});

test('a mounted font is served by the reader and used for reading text', async ({ pages }) => {
  const page = await pages.open();
  const fontRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/assets/fonts/mounted-')) fontRequests.push(request.url());
  });
  await page.goto(url('add', '/?book=acme%2Fmounted-en'));
  await expect(page.getByText(MOUNTED_TEXT)).toBeVisible();
  const status = await page.evaluate(async () => {
    await document.fonts.ready;
    const block = document.querySelector('p[data-block-index]');
    return {
      check: document.fonts.check('16px "Mounted Serif"'),
      family: block ? getComputedStyle(block).fontFamily : '',
      loaded: [...document.fonts]
        .filter((face) => face.status === 'loaded')
        .map((face) => face.family.replace(/^["']|["']$/g, '')),
    };
  });
  expect(status.family.startsWith('"Mounted Serif"'), status.family).toBe(true);
  expect(status.check).toBe(true);
  expect(status.loaded).toContain('Mounted Serif');
  expect(fontRequests.length).toBeGreaterThan(0);
  for (const href of fontRequests) {
    expect(new URL(href).origin).toBe(readers.get('add'));
    expect(href).toMatch(/\/assets\/fonts\/mounted-400-[0-9a-f]{32}\.woff2$/);
  }
});
