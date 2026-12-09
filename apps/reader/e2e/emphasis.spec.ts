import type { ChildProcess } from 'node:child_process';
import type { Locator, Page } from '@playwright/test';
import { expect, readerUrl, test } from './helpers/fixtures.js';
import { freePort, startReader } from './helpers/servers.js';

/**
 * Inline emphasis in Chromium (#186, ADR 0037), on the bundled sample
 * `samples/emphasis-mixed` (invented Hebrew, English and Arabic text). Every
 * page runs under the CSP and Trusted Types guard of `helpers/fixtures.ts`,
 * so a violation fails the test (security E3).
 */
const BOOK = '/?book=samples%2Femphasis-mixed';
const PAGES = 3;

let systemReader = '';
let child: ChildProcess | undefined;

test.beforeAll(async () => {
  // A second reader with the system fonts: the styles must not depend on the mode.
  const port = await freePort();
  child = await startReader(port, await freePort(), { READER_FONTS: 'system' });
  systemReader = `http://127.0.0.1:${port}`;
});

test.afterAll(() => {
  child?.kill();
});

async function open(pages: { open: () => Promise<Page> }, base = readerUrl()): Promise<Page> {
  const page = await pages.open();
  await page.goto(new URL(BOOK, base).href);
  await expect(page.getByText(`1 / ${PAGES}`, { exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return page;
}

async function next(page: Page, to: number): Promise<void> {
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText(`${to} / ${PAGES}`, { exact: true })).toBeVisible();
}

interface EmStyle {
  fontStyle: string;
  fontWeight: string;
  color: string;
  letterSpacing: string;
  fontSize: number;
  synthesisStyle: string;
  synthesisWeight: string;
}

function style(target: Locator): Promise<EmStyle> {
  return target.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      fontStyle: s.fontStyle,
      fontWeight: s.fontWeight,
      color: s.color,
      letterSpacing: s.letterSpacing,
      fontSize: parseFloat(s.fontSize),
      synthesisStyle: s.getPropertyValue('font-synthesis-style'),
      synthesisWeight: s.getPropertyValue('font-synthesis-weight'),
    };
  });
}

/** The muted text colour, read from an element that already uses it (the separator). */
function mutedColour(page: Page): Promise<string> {
  return page
    .getByRole('article')
    .locator('[class*="separator"]')
    .first()
    .evaluate((el) => getComputedStyle(el).color);
}

const tracking = (s: EmStyle) => (s.letterSpacing === 'normal' ? 0 : parseFloat(s.letterSpacing));

async function expectTrackedItalic(em: Locator, muted: string): Promise<void> {
  const s = await style(em);
  expect(s.fontStyle).toBe('normal');
  expect(s.color).toBe(muted);
  expect(Math.abs(tracking(s) - 0.05 * s.fontSize)).toBeLessThanOrEqual(0.5);
  expect(s.synthesisStyle).toBe('none');
  expect(s.synthesisWeight).toBe('auto');
}

async function checkStyles(page: Page): Promise<void> {
  const article = page.getByRole('article');
  const muted = await mutedColour(page);

  // Page 1, Hebrew (rtl): bold 700, italic upright, muted and tracked.
  const strong = article.locator('strong', { hasText: 'מציצה' });
  expect((await style(strong)).fontWeight).toBe('700');
  expect((await style(strong)).synthesisStyle).toBe('none');
  await expectTrackedItalic(article.locator('em', { hasText: 'בין העצים' }), muted);

  // Page 2, English (ltr): the same italic.
  await next(page, 2);
  await expectTrackedItalic(article.locator('em', { hasText: 'left' }), muted);
  expect((await style(article.locator('strong', { hasText: 'path' }))).fontWeight).toBe('700');

  // Page 3, Arabic: colour only, no tracking; bold still 700.
  await next(page, 3);
  const arabic = await style(article.locator('em', { hasText: 'الأشجار العالية' }));
  expect(arabic.fontStyle).toBe('normal');
  expect(arabic.color).toBe(muted);
  expect(tracking(arabic)).toBe(0);
  expect(arabic.synthesisStyle).toBe('none');
  expect((await style(article.locator('strong', { hasText: 'الرياح' }))).fontWeight).toBe('700');
}

test('renders bold and italic per script, never slanted (#186 design 4.1-4.2)', async ({
  pages,
}) => {
  await checkStyles(await open(pages));
});

test('keeps the same styles with READER_FONTS=system', async ({ pages }) => {
  await checkStyles(await open(pages, systemReader));
});

test('keeps direction, first word and quote marks around emphasis', async ({ pages }) => {
  const page = await open(pages);
  const article = page.getByRole('article');

  const first = article.locator('p', { hasText: 'נושבת' });
  await expect(first).toHaveAttribute('dir', 'rtl');
  // The first word is `**הרוח**`: the element stays, the first word's colour wins.
  const word = first.locator('[class*="firstWord"]');
  await expect(word.locator('strong')).toHaveText('הרוח');
  const colours = await word.evaluate((el) => ({
    span: getComputedStyle(el).color,
    strong: getComputedStyle(el.querySelector('strong')!).color,
  }));
  expect(colours.strong).toBe(colours.span);
  // The quote marks sit outside the emphasis: generated, regular weight.
  const quote = await first
    .locator('[class*="quoted"]')
    .evaluate((el) => getComputedStyle(el, '::before').fontWeight);
  expect(quote).toBe('400');
  // Copy: the rendered text has no markers; an escaped asterisk is one asterisk.
  expect(await first.textContent()).toBe('הרוח נושבת בין העצים הגבוהים');
  await expect(article.locator('p', { hasText: 'כוכבית אחת' })).toHaveText(
    'כוכבית אחת נשארת: *כך*',
  );

  // Both halves of a two-part verse carry their own emphasis.
  const parts = article.locator('p', { hasText: 'העננים' });
  await expect(parts.locator('em')).toHaveText('העננים');
  await expect(parts.locator('strong')).toHaveText('מציצה');

  await next(page, 2);
  await expect(article.locator('p', { hasText: 'path' }).first()).toHaveAttribute('dir', 'ltr');
  // Headings stay plain: the asterisks are shown as written.
  await expect(article.locator('h2')).toHaveText('A walk *by* the river');
  // The note marker shows as its text until #184.
  await expect(article.locator('p', { hasText: 'softly' })).toHaveText(
    'Rain falls softly on the stones[^n1].',
  );

  await next(page, 3);
  await expect(article.locator('p').first()).toHaveAttribute('dir', 'rtl');
  await expect(article.locator('p').first()).toHaveAttribute('lang', 'ar');
});

test('shows HTML-like text literally, with no element and no script run (E3)', async ({
  pages,
}) => {
  const page = await open(pages);
  await next(page, 2);
  const article = page.getByRole('article');
  const block = article.locator('p', { hasText: 'A sign by the gate' });
  await expect(block).toHaveText(
    'A sign by the gate says <img src=x onerror="window.__xss=1"> and <script>window.__xss=2</script>, and nothing happens.',
  );
  await expect(block.locator('strong')).toHaveText('<script>window.__xss=2</script>');
  expect(await article.locator('img, script, svg, a').count()).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBe(
    undefined,
  );
});
