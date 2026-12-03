import type { Page } from '@playwright/test';
import { expect, readerUrl, test } from './helpers/fixtures.js';

/** #123 AC22: verses, instructions and flags in Chromium, on the bundled sample. */
const BOOK = '/?book=samples%2Fverses-he';
const KEY = 'reader:v1:flags:samples/verses-he';

// Built from code points so the source shows which characters they are.
const NBSP_DASH = String.fromCharCode(0x00a0, 0x2013, 0x20);
const HEBREW_OPEN = String.fromCharCode(0x201e);
const ENGLISH_OPEN = String.fromCharCode(0x201c);

async function open(pages: { open: () => Promise<Page> }): Promise<Page> {
  const page = await pages.open();
  await page.goto(new URL(BOOK, readerUrl()).href);
  await expect(page.getByText('1 / 6')).toBeVisible();
  return page;
}

/** Turns from page `from` to page `to` (1-based) of the RTL book with the keyboard. */
async function turn(page: Page, from: number, to: number): Promise<void> {
  for (let n = from; n !== to;) {
    // RTL book: ArrowLeft is next, ArrowRight previous.
    await page.keyboard.press(to > n ? 'ArrowLeft' : 'ArrowRight');
    n += to > n ? 1 : -1;
    await expect(page.getByText(`${n} / 6`)).toBeVisible();
  }
}

/** The first block below the sticky header: its file index and top (the anchor, D5). */
function topBlock(): { index: string; top: number } {
  const header = document.querySelector('header')!.getBoundingClientRect().bottom;
  for (const block of document.querySelectorAll<HTMLElement>('article [data-block-index]')) {
    const rect = block.getBoundingClientRect();
    if (rect.bottom > header) return { index: block.dataset['blockIndex']!, top: rect.top };
  }
  throw new Error('no block below the header');
}

test('shows labels, two-part lines, instructions and quote marks (AC6-AC12)', async ({ pages }) => {
  const page = await open(pages);
  const article = page.getByRole('article');

  // Page 1: an instruction (with its hidden prefix) and a two-part verse.
  const instruction = article.locator('p', { hasText: 'קוראים בקול:' });
  await expect(instruction).toHaveText('Instruction: קוראים בקול:');
  const twoPart = article.locator('p', { hasText: 'מאין יבא עזרי?' });
  await expect(twoPart).toContainText(NBSP_DASH);

  // Quote glyphs come from CSS, by language, and are never in the text.
  const quotes = await twoPart.evaluate((p) => ({
    quotes: getComputedStyle(p).quotes,
    before: getComputedStyle(p.lastElementChild!, '::before').content,
    text: p.textContent,
  }));
  expect(quotes.quotes).toContain(HEBREW_OPEN);
  expect(quotes.before).toBe('open-quote');
  expect(quotes.text).not.toContain(HEBREW_OPEN);

  // Page 2: Hebrew letter labels, justified.
  await turn(page, 1, 2);
  const labelled = article.locator('p', { hasText: 'לא אחסר.' });
  await expect(labelled.locator('bdi').first()).toHaveText('א');
  expect(await labelled.evaluate((p) => getComputedStyle(p).textAlign)).toBe('justify');

  // Page 4: an English verse in the RTL book, with English quote glyphs.
  await turn(page, 2, 4);
  const english = article.locator('p[lang="en"]', { hasText: 'Yea, though I walk' });
  await expect(english).toHaveAttribute('dir', 'ltr');
  expect(await english.evaluate((p) => getComputedStyle(p).quotes)).toContain(ENGLISH_OPEN);
});

test('a flag shows its blocks, keeps the top block in place and survives a reload (AC14-AC17)', async ({
  pages,
}) => {
  const page = await open(pages);
  const article = page.getByRole('article');
  const morningVerse = article.locator('p', { hasText: 'יומם השמש לא יככה' });
  await expect(morningVerse).toHaveCount(0);

  // Put the last verse (after the conditional blocks) at the top, under the
  // sticky header; room below lets the page scroll that far.
  await page.evaluate(() => {
    document.querySelector('main')!.style.paddingBlockEnd = '2000px';
    const header = document.querySelector('header')!.getBoundingClientRect().bottom;
    const last = [...document.querySelectorAll('article [data-block-index]')].at(-1)!;
    window.scrollBy(0, last.getBoundingClientRect().top - header - 4);
  });
  const before = await page.evaluate(topBlock);
  expect(before.index).toBe('10');

  await page.getByRole('button', { name: 'Sections' }).click();
  const sheet = page.getByRole('dialog', { name: 'What to show' });
  const morning = sheet.getByRole('switch', { name: 'בוקר' });
  await morning.click();
  await expect(morning).toHaveAttribute('aria-checked', 'true');
  await sheet.getByRole('button', { name: 'Done' }).click();

  await expect(morningVerse).toHaveCount(1);
  const after = await page.evaluate(
    (index) => document.querySelector(`[data-block-index="${index}"]`)!.getBoundingClientRect().top,
    before.index,
  );
  expect(Math.abs(after - before.top)).toBeLessThanOrEqual(1);
  await expect(page.getByRole('button', { name: 'Sections, 1 shown' })).toBeVisible();

  // Remembered on this device.
  await page.reload();
  await expect(page.getByText('1 / 6')).toBeVisible();
  await expect(morningVerse).toHaveCount(1);
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe(
    '{"v":1,"on":["morning"]}',
  );

  // Page 6 has a block for each flag; only the morning one shows.
  await turn(page, 1, 6);
  await expect(article.locator('p', { hasText: 'לעשה אורים גדלים' })).toHaveCount(1);
  await expect(article.locator('p', { hasText: 'את הירח וכוכבים' })).toHaveCount(0);

  // Hide all: the key goes, and page 5 (morning only) shows the notice.
  await page.getByRole('button', { name: 'Sections, 1 shown' }).click();
  await page.getByRole('button', { name: 'Hide all' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBeNull();
  await turn(page, 6, 5);
  await expect(page.getByRole('heading', { name: 'Nothing to show on this page' })).toBeVisible();
  await page.getByRole('button', { name: 'Show "בוקר"' }).click();
  await expect(article.locator('p', { hasText: 'את השמש לממשלת ביום' })).toHaveCount(1);
});
