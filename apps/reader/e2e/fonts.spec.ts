import type { ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './helpers/fixtures.js';
import { freePort, startReader } from './helpers/servers.js';

/**
 * Web fonts per `READER_FONTS` mode (#176, ADR 0034): self-hosted with no
 * third-party request and offline, Google Fonts (routed to fixtures, never
 * the real Google), system, and the fallback when fonts fail. Every page runs
 * under the CSP and Trusted Types guard of `helpers/fixtures.ts`.
 */

const readerRoot = join(import.meta.dirname, '..');
const GOOGLE_CSS = readFileSync(join(readerRoot, 'e2e', 'fixtures', 'google-fonts.css'));
const fontFile = (slug: string, subset: string) =>
  readFileSync(join(readerRoot, 'fonts', slug, `${slug}-400-${subset}.woff2`));

const POINTED = '/?book=samples%2Fpointed-he';
const MIXED = '/?book=samples%2Fmixed-en-he';
const FALLBACK_END = 'Arial, sans-serif';

type Mode = 'self' | 'google' | 'system';
const readers = new Map<Mode, string>();
const children: ChildProcess[] = [];

test.beforeAll(async () => {
  // No sync server: these readers never start a group.
  const unusedSyncPort = await freePort();
  for (const mode of ['self', 'google', 'system'] as const) {
    const port = await freePort();
    children.push(await startReader(port, unusedSyncPort, { READER_FONTS: mode }));
    readers.set(mode, `http://127.0.0.1:${port}`);
  }
});

test.afterAll(() => {
  for (const child of children) child.kill();
});

const url = (mode: Mode, path: string) => `${readers.get(mode)!}${path}`;

const isLoopback = (href: string) => {
  const { hostname, protocol } = new URL(href);
  return protocol === 'data:' || hostname === '127.0.0.1' || hostname === 'localhost';
};

/** Aborts and records every non-loopback request of the page's context (offline). */
async function offline(page: Page): Promise<string[]> {
  const external: string[] = [];
  await page.context().route('**/*', async (route) => {
    const href = route.request().url();
    if (isLoopback(href)) await route.continue();
    else {
      external.push(href);
      await route.abort('internetdisconnected');
    }
  });
  return external;
}

/** Families of the faces the page loaded, and of the ones that failed. */
async function fontStatus(page: Page): Promise<{ loaded: string[]; failed: string[] }> {
  return page.evaluate(async () => {
    await document.fonts.ready;
    const faces = [...document.fonts];
    const name = (face: FontFace) => face.family.replace(/^["']|["']$/g, '');
    return {
      loaded: [...new Set(faces.filter((f) => f.status === 'loaded').map(name))].sort(),
      failed: [...new Set(faces.filter((f) => f.status === 'error').map(name))].sort(),
    };
  });
}

/** Blocks have size, nothing overflows sideways, and the family list ends in the fallback. */
async function expectLaidOut(page: Page): Promise<void> {
  const layout = await page.evaluate(() => {
    const blocks = [...document.querySelectorAll('p[data-block-index]')];
    return {
      count: blocks.length,
      empty: blocks.filter((b) => {
        const r = b.getBoundingClientRect();
        return r.width === 0 || r.height === 0;
      }).length,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      reading: blocks[0] ? getComputedStyle(blocks[0]).fontFamily : '',
      ui: getComputedStyle(document.body).fontFamily,
    };
  });
  expect(layout.count).toBeGreaterThan(0);
  expect(layout.empty).toBe(0);
  expect(layout.overflow).toBeLessThanOrEqual(0);
  expect(layout.reading.endsWith(FALLBACK_END), layout.reading).toBe(true);
  expect(layout.ui.endsWith(FALLBACK_END), layout.ui).toBe(true);
}

async function openPointed(page: Page, mode: Mode): Promise<void> {
  await page.goto(url(mode, POINTED));
  await expect(page.getByText('1 / 2', { exact: true })).toBeVisible();
}

test.describe('READER_FONTS=self (default)', () => {
  test('loads both families from the reader itself, offline, with no third-party request', async ({
    pages,
  }) => {
    const page = await pages.open({ locale: 'he' });
    const external = await offline(page);
    await openPointed(page, 'self');
    const { loaded, failed } = await fontStatus(page);
    expect(loaded).toEqual(['Noto Sans Hebrew', 'Noto Serif Hebrew']);
    expect(failed).toEqual([]);
    const reading = await page
      .locator('p[data-block-index]')
      .first()
      .evaluate((el) => getComputedStyle(el).fontFamily);
    expect(reading.startsWith('"Noto Serif Hebrew"')).toBe(true);
    await page.getByRole('button', { name: 'העמוד הבא' }).click();
    await expect(page.getByText('2 / 2', { exact: true })).toBeVisible();
    await expectLaidOut(page);
    expect(external).toEqual([]);
  });

  test('links only the same-origin stylesheet and keeps the CSP unchanged', async () => {
    const response = await fetch(url('self', '/'));
    const html = await response.text();
    expect(html).not.toMatch(/googleapis|gstatic/);
    expect(html).toMatch(/<link rel="stylesheet" href="\/assets\/fonts\/fonts-[0-9a-f]{16}\.css">/);
    const csp = response.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("style-src 'self'; img-src 'self'; font-src 'self';");
  });

  test('falls back to the system stack when the font files fail', async ({ pages }) => {
    const page = await pages.open({ locale: 'en' });
    await page.context().route('**/assets/fonts/*.woff2', (route) => route.abort('failed'));
    await openPointed(page, 'self');
    const { loaded, failed } = await fontStatus(page);
    expect(loaded).toEqual([]);
    expect(failed).toEqual(['Noto Sans Hebrew', 'Noto Serif Hebrew']);
    await expectLaidOut(page);
  });
});

test.describe('READER_FONTS=google', () => {
  async function routeGoogle(page: Page): Promise<string[]> {
    const requested: string[] = [];
    await page.context().route('https://fonts.googleapis.com/**', async (route) => {
      requested.push(route.request().url());
      await route.fulfill({ status: 200, contentType: 'text/css', body: GOOGLE_CSS });
    });
    await page.context().route('https://fonts.gstatic.com/**', async (route) => {
      const href = route.request().url();
      requested.push(href);
      const slug = href.includes('/notoserifhebrew/') ? 'noto-serif-hebrew' : 'noto-sans-hebrew';
      const subset = href.includes('/hebrew-') ? 'hebrew' : 'latin';
      await route.fulfill({
        status: 200,
        contentType: 'font/woff2',
        headers: { 'access-control-allow-origin': '*' },
        body: fontFile(slug, subset),
      });
    });
    return requested;
  }

  test('loads the fonts from Google (routed) with zero CSP or Trusted Types violations', async ({
    pages,
  }) => {
    const page = await pages.open({ locale: 'he' });
    const requested = await routeGoogle(page);
    await openPointed(page, 'google');
    const { loaded, failed } = await fontStatus(page);
    expect(loaded).toEqual(['Noto Sans Hebrew', 'Noto Serif Hebrew']);
    expect(failed).toEqual([]);
    expect(requested[0]).toBe(
      'https://fonts.googleapis.com/css2?family=Noto+Sans+Hebrew:wght@400;700&family=Noto+Serif+Hebrew:wght@400;700&display=swap',
    );
    expect(requested.some((href) => href.startsWith('https://fonts.gstatic.com/'))).toBe(true);
    // The bundled files are not used: Google's faces are the only ones declared.
    const local = await page.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .filter(
          (name) => name.endsWith('.woff2') && !name.startsWith('https://fonts.gstatic.com/'),
        ),
    );
    expect(local).toEqual([]);
    await expectLaidOut(page);
  });

  test('widens only style-src and font-src, by the two Google sources', async () => {
    const google = (await fetch(url('google', '/'))).headers.get('content-security-policy')!;
    const self = (await fetch(url('self', '/'))).headers.get('content-security-policy')!;
    expect(google).toBe(
      self
        .replace("style-src 'self'", "style-src 'self' https://fonts.googleapis.com/css2")
        .replace("font-src 'self'", "font-src 'self' https://fonts.gstatic.com"),
    );
  });

  test('falls back to the system stack when Google is unreachable', async ({ pages }) => {
    const page = await pages.open({ locale: 'en' });
    const external = await offline(page);
    await openPointed(page, 'google');
    const { loaded } = await fontStatus(page);
    expect(loaded).toEqual([]);
    expect(external.some((href) => href.startsWith('https://fonts.googleapis.com/'))).toBe(true);
    await expectLaidOut(page);
  });
});

test.describe('READER_FONTS=system', () => {
  test('links no font and renders the system stack under the unchanged CSP', async ({ pages }) => {
    const response = await fetch(url('system', '/'));
    const html = await response.text();
    expect(html).not.toContain('/assets/fonts/');
    expect(response.headers.get('content-security-policy')).toBe(
      (await fetch(url('self', '/'))).headers.get('content-security-policy'),
    );
    const page = await pages.open({ locale: 'he' });
    const external = await offline(page);
    await openPointed(page, 'system');
    const { loaded } = await fontStatus(page);
    expect(loaded).toEqual([]);
    const reading = await page
      .locator('p[data-block-index]')
      .first()
      .evaluate((el) => getComputedStyle(el).fontFamily);
    expect(reading.startsWith('system-ui')).toBe(true);
    await expectLaidOut(page);
    expect(external).toEqual([]);
  });
});

test.describe('RTL, LTR and mixed text with the fonts (#176 AC)', () => {
  for (const locale of ['en', 'he'] as const) {
    test(`renders pointed and mixed books in the ${locale} UI`, async ({ pages }) => {
      const page = await pages.open({ locale });
      const external = await offline(page);
      await expect
        .poll(async () => {
          await page.goto(url('self', POINTED));
          return page.locator('html').getAttribute('dir');
        })
        .toBe(locale === 'he' ? 'rtl' : 'ltr');
      expect(
        await page
          .locator('p[data-block-index]')
          .first()
          .evaluate((el) => getComputedStyle(el).direction),
      ).toBe('rtl');
      await expectLaidOut(page);

      await page.goto(url('self', MIXED));
      await expect(page.getByText('1 / 2', { exact: true })).toBeVisible();
      const dirs = await page
        .locator('p[data-block-index]')
        .evaluateAll((els) => els.map((el) => getComputedStyle(el).direction));
      expect(dirs).toContain('ltr');
      expect(dirs).toContain('rtl');
      const { loaded } = await fontStatus(page);
      expect(loaded).toEqual(['Noto Sans Hebrew', 'Noto Serif Hebrew']);
      await expectLaidOut(page);
      expect(external).toEqual([]);
    });
  }
});
