import type { Locator, Page } from '@playwright/test';
import { expect, readerUrl, test } from './helpers/fixtures.js';

/**
 * The spread layout and the theme setting in Chromium (#183 AC a-g, ADR
 * 0036), on the bundled sample `samples/layout-mixed` (invented text). Runs
 * under the CSP and Trusted Types guard of `helpers/fixtures.ts`.
 */
const BOOK = '/?book=samples%2Flayout-mixed';
const PAGES = 5;
const STANDARD_BOOK = '/?book=samples%2Fverses-he';
const THEME_KEY = 'reader:v1:theme';
/** The dark `--color-bg` (#121416) and the light one, as computed colours. */
const DARK_BG = 'rgb(18, 20, 22)';
const LIGHT_BG = 'rgb(255, 255, 255)';

type Viewport = { width: number; height: number };

async function open(
  pages: { open: (o?: { viewport?: Viewport }) => Promise<Page> },
  viewport: Viewport = { width: 390, height: 800 },
  path = BOOK,
  total = PAGES,
): Promise<Page> {
  const page = await pages.open({ viewport });
  await page.goto(new URL(path, readerUrl()).href);
  await expect(page.getByText(`1 / ${total}`, { exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return page;
}

/** Next page in the RTL book (ArrowLeft is next). */
async function next(page: Page, to: number): Promise<void> {
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText(`${to} / ${PAGES}`, { exact: true })).toBeVisible();
}

/**
 * The target's last line as a share of its line box, measured start-aligned
 * (the same rule as `src/layout/last-line.ts`); the attribute is restored.
 */
function naturalRatio(target: Locator): Promise<number> {
  return target.evaluate((el) => {
    const previous = el.getAttribute('data-last-line');
    el.removeAttribute('data-last-line');
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0);
    const last = rects.reduce((a, b) => (b.bottom > a.bottom ? b : a));
    const line = rects.filter((r) => last.bottom - r.bottom <= last.height / 2);
    const width = Math.max(...line.map((r) => r.right)) - Math.min(...line.map((r) => r.left));
    if (previous !== null) el.setAttribute('data-last-line', previous);
    return width / el.clientWidth;
  });
}

/** Per line: how far its text is from the element's start and end edges, in px. */
function lineEdges(target: Locator): Promise<{ start: number; end: number }[]> {
  return target.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const rtl = getComputedStyle(el).direction === 'rtl';
    const range = document.createRange();
    range.selectNodeContents(el);
    const lines = new Map<number, { left: number; right: number }>();
    for (const r of Array.from(range.getClientRects())) {
      if (r.width <= 0) continue;
      const key = Math.round(r.bottom);
      const line = lines.get(key) ?? { left: Infinity, right: -Infinity };
      line.left = Math.min(line.left, r.left);
      line.right = Math.max(line.right, r.right);
      lines.set(key, line);
    }
    return [...lines.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, line]) => ({
        start: rtl ? box.right - line.right : line.left - box.left,
        end: rtl ? line.left - box.left : box.right - line.right,
      }));
  });
}

/** Every justify target agrees with its own measured last line. */
async function expectDecisionsMatchMeasure(page: Page): Promise<void> {
  const targets = page.locator('article [data-justify-target]');
  const count = await targets.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    const target = targets.nth(i);
    const ratio = await naturalRatio(target);
    const expected = ratio >= 0.5 ? 'fill' : null;
    expect(await target.getAttribute('data-last-line'), `target ${i}, ratio ${ratio}`).toBe(
      expected,
    );
  }
}

function verse(page: Page, label: string): Locator {
  return page.locator('article p', { has: page.locator(`bdi:text-is("${label}")`) });
}

test('full justify fills long last lines and keeps short ones at the start (a)', async ({
  pages,
}) => {
  const page = await open(pages);
  const long = verse(page, 'א');
  const short = verse(page, 'ב');

  // Fail loudly if a font change moves the line breaks this test relies on.
  expect(await naturalRatio(long)).toBeGreaterThanOrEqual(0.5);
  expect(await naturalRatio(short)).toBeLessThan(0.5);

  await expect(long).toHaveAttribute('data-last-line', 'fill');
  expect(await long.evaluate((el) => getComputedStyle(el).textAlignLast)).toBe('justify');
  expect(await long.evaluate((el) => getComputedStyle(el).textAlign)).toBe('justify');
  const lines = await lineEdges(long);
  expect(lines.length).toBeGreaterThan(1);
  for (const line of lines) {
    expect(Math.abs(line.start)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(line.end)).toBeLessThanOrEqual(1.5);
  }

  await expect(short).not.toHaveAttribute('data-last-line', /.*/);
  expect(await short.evaluate((el) => getComputedStyle(el).textAlignLast)).toBe('start');
  const shortLines = await lineEdges(short);
  const lastLine = shortLines[shortLines.length - 1]!;
  // RTL: the short last line starts at the right edge and ends well before the left.
  expect(Math.abs(lastLine.start)).toBeLessThanOrEqual(1.5);
  expect(lastLine.end).toBeGreaterThan(20);
  for (const line of shortLines.slice(0, -1)) {
    expect(Math.abs(line.start)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(line.end)).toBeLessThanOrEqual(1.5);
  }

  await expectDecisionsMatchMeasure(page);
});

test('resizing re-decides the last lines without moving the scroll position (a)', async ({
  pages,
}) => {
  const page = await open(pages, { width: 390, height: 500 });
  await expectDecisionsMatchMeasure(page);
  await page.setViewportSize({ width: 1024, height: 500 });
  await expect
    .poll(() => page.evaluate(() => document.querySelector('article')!.clientWidth))
    .toBeGreaterThan(600);
  await expectDecisionsMatchMeasure(page);

  // A pass (here: after a font load event) only changes alignment: the
  // scroll position and every block's place stay the same.
  await page.evaluate(() => window.scrollTo(0, 120));
  const before = await page.evaluate(() => ({
    y: window.scrollY,
    tops: [...document.querySelectorAll('article [data-block-index]')].map(
      (el) => el.getBoundingClientRect().top,
    ),
  }));
  expect(before.y).toBeGreaterThan(0);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        document.fonts.dispatchEvent(new Event('loadingdone'));
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  const after = await page.evaluate(() => ({
    y: window.scrollY,
    tops: [...document.querySelectorAll('article [data-block-index]')].map(
      (el) => el.getBoundingClientRect().top,
    ),
  }));
  expect(after).toEqual(before);
});

test('word spacing, text size and the 430px step (b, c)', async ({ pages }) => {
  const page = await open(pages, { width: 1024, height: 800 });
  const long = verse(page, 'א');
  const body = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--text-body')),
  );
  const style = () =>
    long.evaluate((el) => ({
      fontSize: parseFloat(getComputedStyle(el).fontSize),
      wordSpacing: parseFloat(getComputedStyle(el).wordSpacing),
      vmin: Math.min(window.innerWidth, window.innerHeight) / 100,
      root: parseFloat(getComputedStyle(document.documentElement).fontSize),
    }));
  let s = await style();
  expect(s.fontSize).toBeCloseTo(body * s.root * 1.5, 1);
  expect(Math.abs(s.wordSpacing - 0.5 * s.vmin)).toBeLessThanOrEqual(0.5);

  await page.setViewportSize({ width: 400, height: 800 });
  await expect.poll(async () => (await style()).fontSize).toBeCloseTo(body * s.root, 1);
  s = await style();
  expect(Math.abs(s.wordSpacing - 0.5 * s.vmin)).toBeLessThanOrEqual(0.5);

  // Headings scale too; instructions keep their size.
  const heading = page.locator('article h2').first();
  const xl = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--text-xl')),
  );
  expect(await heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(
    xl * s.root,
    1,
  );
  await page.setViewportSize({ width: 1024, height: 800 });
  await expect
    .poll(() => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)))
    .toBeCloseTo(xl * s.root * 1.5, 1);
  const instruction = page.locator('article p', { hasText: 'קוראים בנחת:' });
  const md = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--text-md')),
  );
  expect(await instruction.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(
    md * s.root,
    1,
  );
});

test('the block gap follows the viewport height; a verse run is a third (d)', async ({ pages }) => {
  for (const height of [800, 1400]) {
    const page = await open(pages, { width: 1024, height });
    const gap = Math.min(48, Math.max(8, height * 0.03));
    // Page 1: verse after verse is a run; the instruction after the heading is not.
    const marginOf = (locator: Locator) =>
      locator.evaluate((el) => parseFloat(getComputedStyle(el).marginBlockStart));
    expect(await marginOf(page.locator('article p', { hasText: 'קוראים בנחת:' }))).toBeCloseTo(
      gap,
      0,
    );
    expect(await marginOf(verse(page, 'ב'))).toBeCloseTo(gap / 3, 0);
    // Page 4: two paragraphs.
    for (let n = 2; n <= 4; n++) await next(page, n);
    const second = page.locator('article p', { hasText: 'הלילה היה שקט.' });
    expect(await marginOf(second)).toBeCloseTo(gap, 0);
    // Page 5 opts out (layout standard): today's 16px gap.
    await next(page, 5);
    expect(await marginOf(page.locator('article p', { hasText: 'בעמוד הזה הרווחים' }))).toBeCloseTo(
      16,
      0,
    );
  }
});

test('the reading column is 567px plus 4vw padding, with no horizontal scroll (e)', async ({
  pages,
}) => {
  const page = await open(pages, { width: 1280, height: 800 });
  const column = await page.evaluate(() => {
    const article = document.querySelector('article')!;
    const style = getComputedStyle(article);
    return {
      outer: article.getBoundingClientRect().width,
      pad: parseFloat(style.paddingInlineStart),
      content: article.clientWidth - 2 * parseFloat(style.paddingInlineStart),
    };
  });
  expect(column.pad).toBeCloseTo(1280 * 0.04, 1);
  expect(column.content).toBeLessThanOrEqual(567.5);
  expect(column.content).toBeGreaterThan(566);
  expect(column.outer).toBeLessThanOrEqual(567 + 2 * 1280 * 0.04 + 0.5);

  for (const width of [320, 360, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      )
      .toBeLessThanOrEqual(0);
  }
});

test('a two-part verse spreads its halves and wraps B under A (f)', async ({ pages }) => {
  const page = await open(pages, { width: 1024, height: 800 });
  const row = page.locator('article [class*="partsRow"]', { hasText: 'העננים נעים לאט' });
  const halves = row.locator(':scope > span');
  await expect(halves).toHaveCount(2);
  const place = () =>
    row.evaluate((el) => {
      const verseBox = el.closest('p')!.getBoundingClientRect();
      const [a, b] = [...el.children].map((c) => c.getBoundingClientRect());
      return { a: a!, b: b!, verse: verseBox };
    });
  let p = await place();
  // RTL: A at the right (start) edge, B ends at the left (end) edge, one line.
  expect(Math.abs(p.a.top - p.b.top)).toBeLessThanOrEqual(1);
  expect(Math.abs(p.a.right - p.verse.right)).toBeLessThanOrEqual(1);
  expect(Math.abs(p.b.left - p.verse.left)).toBeLessThanOrEqual(1);

  // The dash is drawn, glued to the end of A, and not part of either half's text.
  const separator = row.locator('[class*="separator"]');
  await expect(separator).toBeVisible();
  expect(await separator.textContent()).toContain(String.fromCharCode(0x2013));
  const halfTexts = await row.locator('bdi').allTextContents();
  for (const text of halfTexts) expect(text).not.toContain(String.fromCharCode(0x2013));

  await page.setViewportSize({ width: 360, height: 800 });
  const wide = page.locator('article [class*="partsRow"]', { hasText: 'הגשם ירד כל הלילה' });
  p = await wide.evaluate((el) => {
    const verseBox = el.closest('p')!.getBoundingClientRect();
    const [a, b] = [...el.children].map((c) => c.getBoundingClientRect());
    return { a: a!, b: b!, verse: verseBox };
  });
  expect(p.b.top).toBeGreaterThanOrEqual(p.a.bottom - 1);
});

test('the banner shows the title and the page section; a page without a heading drops it (g)', async ({
  pages,
}) => {
  const page = await open(pages, { width: 768, height: 800 });
  const banner = page.getByRole('banner');
  const lines = banner.locator('[class*="bannerText"] > p');
  await expect(lines).toHaveText(['טיול בגשם', 'בוקר בשביל']);
  await next(page, 2);
  await expect(lines).toHaveText(['טיול בגשם', 'A walk by the river']);
  await next(page, 3);
  await next(page, 4);
  await expect(lines).toHaveText(['טיול בגשם']);

  for (const width of [768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const centre = await page.evaluate(() => {
      const header = document.querySelector('header')!.getBoundingClientRect();
      const title = document
        .querySelector('[class*="bannerText"] > p > bdi')!
        .getBoundingClientRect();
      return { header: header.left + header.width / 2, title: title.left + title.width / 2 };
    });
    expect(Math.abs(centre.header - centre.title)).toBeLessThanOrEqual(2);
  }
});

test('Hebrew, English and Arabic pages keep their direction and line height', async ({ pages }) => {
  const page = await open(pages, { width: 1024, height: 800 });
  expect(await verse(page, 'ב').getAttribute('dir')).toBe('rtl');
  await next(page, 2);
  const english = page.locator('article p', { hasText: 'The path follows the river' });
  await expect(english).toHaveAttribute('dir', 'ltr');
  const englishLines = await lineEdges(english);
  // LTR: the last line starts at the left edge.
  expect(Math.abs(englishLines[englishLines.length - 1]!.start)).toBeLessThanOrEqual(1.5);
  await next(page, 3);
  const arabic = page.locator('article p[lang="ar"], article [lang="ar"] p').first();
  const metrics = await arabic.evaluate((el) => ({
    dir: getComputedStyle(el).direction,
    lineHeight: parseFloat(getComputedStyle(el).lineHeight),
    fontSize: parseFloat(getComputedStyle(el).fontSize),
  }));
  expect(metrics.dir).toBe('rtl');
  expect(metrics.lineHeight / metrics.fontSize).toBeCloseTo(1.85, 2);
});

test('a book without layout keeps its column, gaps and alignment', async ({ pages }) => {
  const page = await open(pages, { width: 1024, height: 800 }, STANDARD_BOOK, 6);
  const article = await page.evaluate(() => {
    const el = document.querySelector('article')!;
    const style = getComputedStyle(el);
    return { pad: parseFloat(style.paddingInlineStart), classes: el.className };
  });
  expect(article.pad).toBe(32);
  expect(article.classes).not.toContain('Spread');
  expect(await page.locator('[data-justify-target], [data-last-line]').count()).toBe(0);
  const instruction = page.locator('article p', { hasText: 'קוראים בקול:' });
  expect(
    await instruction.evaluate((el) => parseFloat(getComputedStyle(el).marginBlockStart)),
  ).toBe(16);
  await expect(page.getByRole('banner').locator('[class*="headerBanner"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Theme: / })).toBeVisible();
});

test('the theme control cycles, applies app-wide and survives a reload (g)', async ({ pages }) => {
  const page = await open(pages, { width: 768, height: 800 });
  const html = page.locator('html');
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const control = page.getByRole('button', { name: /^Theme: / });

  await expect(html).not.toHaveAttribute('data-theme', /.*/);
  expect(await bg()).toBe(LIGHT_BG);
  await expect(control).toHaveAccessibleName('Theme: system. Switch to light');

  await control.click();
  await expect(html).toHaveAttribute('data-theme', 'light');
  expect(await bg()).toBe(LIGHT_BG);
  await expect(page.getByRole('status')).toHaveText('Theme: light');

  await control.click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  expect(await bg()).toBe(DARK_BG);
  await expect(control).toBeFocused();
  expect(await page.evaluate((key) => localStorage.getItem(key), THEME_KEY)).toBe('dark');

  await page.reload();
  await expect(page.getByText(`1 / ${PAGES}`, { exact: true })).toBeVisible();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  expect(await bg()).toBe(DARK_BG);

  // App-wide: the library is dark too, and a standard book shows the control.
  await page.goto(new URL('/library', readerUrl()).href);
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  expect(await bg()).toBe(DARK_BG);
  await page.goto(new URL(STANDARD_BOOK, readerUrl()).href);
  await expect(page.getByRole('button', { name: 'Theme: dark. Switch to system' })).toBeVisible();
  await page.getByRole('button', { name: /^Theme: / }).click();
  await expect(html).not.toHaveAttribute('data-theme', /.*/);
  expect(await page.evaluate((key) => localStorage.getItem(key), THEME_KEY)).toBeNull();
});

test('a stored theme is applied before the app runs: no flash (g)', async ({ pages }) => {
  for (const [stored, expected] of [
    ['dark', DARK_BG],
    ['light', LIGHT_BG],
    ['junk', LIGHT_BG],
  ] as const) {
    const page = await pages.open({ viewport: { width: 768, height: 800 } });
    await page.goto(new URL('/library', readerUrl()).href);
    await page.evaluate(({ key, value }) => localStorage.setItem(key, value), {
      key: THEME_KEY,
      value: stored,
    });

    // Hold the app's module script for a second: whatever is painted
    // meanwhile comes from the stylesheet and /theme-init.js only.
    let released = false;
    await page.route(/\/assets\/index-[^/]+\.js$/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      released = true;
      await route.continue();
    });
    await page.goto(new URL(BOOK, readerUrl()).href, { waitUntil: 'commit' });
    await page.waitForFunction(
      () =>
        document.body !== null &&
        getComputedStyle(document.documentElement).getPropertyValue('--color-bg') !== '',
    );
    const early = await page.evaluate(() => ({
      bg: getComputedStyle(document.body).backgroundColor,
      theme: document.documentElement.getAttribute('data-theme'),
      appRan: (document.getElementById('root')?.childElementCount ?? 0) > 0,
    }));
    expect(released, 'the app script was still held').toBe(false);
    expect(early.appRan).toBe(false);
    expect(early.bg).toBe(expected);
    expect(early.theme).toBe(stored === 'junk' ? null : stored);

    await expect(page.getByText(`1 / ${PAGES}`, { exact: true })).toBeVisible();
    // The app removes a junk value; a valid one stays.
    expect(await page.evaluate((key) => localStorage.getItem(key), THEME_KEY)).toBe(
      stored === 'junk' ? null : stored,
    );
    await page.unroute(/\/assets\/index-[^/]+\.js$/);
  }
});

test('phone, tablet and desktop: no horizontal scroll, banner visible', async ({ pages }) => {
  for (const width of [360, 768, 1280]) {
    const page = await open(pages, { width, height: 800 });
    const overflow = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      header:
        document.querySelector('header')!.scrollWidth -
        document.querySelector('header')!.clientWidth,
    }));
    expect(overflow.page).toBeLessThanOrEqual(0);
    expect(overflow.header).toBeLessThanOrEqual(0);
    await expect(
      page.getByRole('banner').locator('[class*="bannerText"] > p').first(),
    ).toBeVisible();
  }
});
