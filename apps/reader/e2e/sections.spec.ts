import type { Locator, Page } from '@playwright/test';
import {
  cutLeader,
  expect,
  indicatorIs,
  joinWithCodes,
  readerUrl,
  report,
  startGroup,
  test,
} from './helpers/fixtures.js';

/**
 * Counted sections across clients (#190 test plan): `samples/sections-mixed`
 * (invented English and Hebrew text). Page 1: "Passage A" (N 7), "Passage
 * B" (N 7), a counted verse (N 3). Page 2: "Morning lines" (N 2), "section
 * 2" (N 4), an "extra" section (N 5, hidden), "Passage with a note" (N 3).
 * Page 3 (Hebrew, spread): one section (N 7).
 */
const SECTIONS_PATH = '/?book=samples%2Fsections-mixed';

function section(page: Page, name: RegExp | string): Locator {
  return page.getByRole('group', { name });
}

/** The visible fraction of a section's badge, for a leader (button) or a member (text). */
function fraction(group: Locator): Locator {
  return group.locator('[data-repeat-badge] [dir="ltr"]');
}

function badge(group: Locator): Locator {
  return group.getByRole('button', { name: /^Repeat counter, / });
}

/** A page-turn key with nothing focused (a focused badge keeps its keys). */
async function turn(page: Page, key: 'ArrowRight' | 'ArrowLeft') {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press(key);
}

/** The next page by its button, once the book is on screen. */
async function next(page: Page, to: number) {
  await expect(page.getByText(`${to - 1} / 3`, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText(`${to} / 3`, { exact: true })).toBeVisible();
}

async function lead(pages: { open: () => Promise<Page> }, proxied = false) {
  const leader = await pages.open();
  await leader.goto(`${readerUrl(proxied)}${SECTIONS_PATH}`);
  await expect(fraction(section(leader, /Passage A/))).toHaveText('0/7');
  const codes = await startGroup(leader);
  await leader.getByRole('button', { name: 'Start reading' }).click();
  await indicatorIs(leader, 'Leading');
  return { leader, codes };
}

test.describe('counted sections in a group (#190)', () => {
  test('the leader counts a section; members and a late joiner see each section on its own', async ({
    pages,
  }) => {
    const { leader, codes } = await lead(pages);
    const member = await pages.open();
    await member.goto(`${readerUrl()}${SECTIONS_PATH}`);
    await joinWithCodes(member, codes);
    await expect(fraction(section(member, /Passage A/))).toHaveText('0/7');
    // A member's badge is text, not a button.
    await expect(
      member.getByRole('button', { name: /^Repeat counter|^Reset counter/ }),
    ).toHaveCount(0);

    const started = Date.now();
    const a = badge(section(leader, /Passage A/));
    for (let i = 0; i < 3; i += 1) await a.click();
    await expect(fraction(section(leader, /Passage A/))).toHaveText('3/7');
    await expect(fraction(section(member, /Passage A/))).toHaveText('3/7', { timeout: 5_000 });
    const ms = Date.now() - started;
    report('leader_section_tap_to_member', ms);
    expect(ms).toBeLessThan(5_000);
    await expect(fraction(section(member, /Passage B/))).toHaveText('0/7');

    // A late joiner gets every section's count with the page.
    const late = await pages.open();
    await late.goto(`${readerUrl()}${SECTIONS_PATH}`);
    await joinWithCodes(late, codes);
    await expect(fraction(section(late, /Passage A/))).toHaveText('3/7');
    await expect(fraction(section(late, /Passage B/))).toHaveText('0/7');

    // Reset asks first, then reaches everyone.
    await section(leader, /Passage A/)
      .getByRole('button', { name: /^Reset counter, / })
      .click();
    const dialog = leader.getByRole('alertdialog', { name: 'Reset the counter?' });
    await dialog.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(badge(section(leader, /Passage A/))).toBeFocused();
    await Promise.all([
      expect(fraction(section(member, /Passage A/))).toHaveText('0/7', { timeout: 5_000 }),
      expect(fraction(section(late, /Passage A/))).toHaveText('0/7', { timeout: 5_000 }),
    ]);
  });

  test('counts and an open note inside a section reach the member together', async ({ pages }) => {
    const { leader, codes } = await lead(pages);
    const member = await pages.open();
    await member.goto(`${readerUrl()}${SECTIONS_PATH}`);
    await joinWithCodes(member, codes);
    await turn(leader, 'ArrowRight');
    await expect(member.getByText('2 / 3', { exact: true })).toBeVisible();

    const noted = section(leader, /Passage with a note/);
    await badge(noted).click();
    await leader
      .getByRole('region', { name: 'Notes' })
      .getByRole('button', { name: /^1 / })
      .click();
    await expect(fraction(section(member, /Passage with a note/))).toHaveText('1/3', {
      timeout: 5_000,
    });
    await expect(
      member.getByRole('region', { name: 'Notes' }).getByRole('button', { name: /^1 / }),
    ).toHaveAttribute('aria-expanded', 'true', { timeout: 5_000 });
  });

  test("a section tap keeps a member's finished flag (#185, ADR 0039)", async ({ pages }) => {
    const { leader, codes } = await lead(pages);
    const member = await pages.open();
    await member.goto(`${readerUrl()}${SECTIONS_PATH}`);
    await joinWithCodes(member, codes);

    const panel = leader.getByRole('complementary', { name: 'Your group' });
    const toggle = panel.getByRole('switch', { name: /^Finished button for members/ });
    if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    const finished = member.getByRole('button', { name: 'Finished', exact: true });
    await finished.click();
    await expect(panel.getByText('1/1 finished')).toBeVisible({ timeout: 5_000 });

    await badge(section(leader, /Passage B/)).click();
    await expect(fraction(section(member, /Passage B/))).toHaveText('1/7', { timeout: 5_000 });
    await expect(finished).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.getByText('1/1 finished')).toBeVisible();

    // A page move clears it.
    await turn(leader, 'ArrowRight');
    await expect(finished).toHaveAttribute('aria-pressed', 'false', { timeout: 5_000 });
  });

  test('offline section taps are kept and sent when the leader is back', async ({ pages }) => {
    test.setTimeout(120_000);
    const { leader, codes } = await lead(pages, true);
    const member = await pages.open();
    await member.goto(`${readerUrl()}${SECTIONS_PATH}`);
    await joinWithCodes(member, codes);

    const cut = cutLeader(8_000);
    await expect(
      member.getByRole('button', {
        name: /^(Waiting for leader · \d+:\d\d|Leader offline), group options$/,
      }),
    ).toBeVisible({ timeout: 10_000 });
    const b = badge(section(leader, /Passage B/));
    await b.click();
    await b.click();
    await expect(fraction(section(leader, /Passage B/))).toHaveText('2/7');
    await expect(b).toHaveAccessibleName(/Not sent yet\.$/);
    await cut;
    await indicatorIs(leader, 'Leading', 20_000);
    await expect(fraction(section(member, /Passage B/))).toHaveText('2/7', { timeout: 15_000 });
  });
});

test.describe('counted sections on one screen (#190)', () => {
  test('count to done, reset, the badge keeps its place, keyboard', async ({ pages }) => {
    const page = await pages.open();
    await page.goto(`${readerUrl()}${SECTIONS_PATH}`);
    const a = section(page, /Passage A/);
    const before = await badge(a).boundingBox();
    await badge(a).click();
    const after = await badge(a).boundingBox();
    expect(after!.x).toBe(before!.x);
    expect(after!.y).toBe(before!.y);

    for (let i = 0; i < 8; i += 1) await badge(a).click({ force: true });
    await expect(fraction(a)).toHaveText('7/7');
    await expect(badge(a)).toHaveAttribute('aria-disabled', 'true');
    await expect(a).toHaveAttribute('data-done', '');
    await expect(page.getByRole('status')).toHaveText(/Passage A.*: done, 7 of 7$/);
    const ruleColour = (el: Element) => getComputedStyle(el, '::before').backgroundColor;
    const accent = await page.evaluate(() => {
      const probe = document.createElement('div');
      probe.style.color = 'var(--color-accent)';
      document.body.append(probe);
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    });
    expect(await a.evaluate(ruleColour)).toBe(accent);

    await a.getByRole('button', { name: /^Reset counter, / }).click();
    await expect(fraction(a)).toHaveText('0/7');
    await expect(badge(a)).toBeFocused();

    // Keyboard only: Tab from A's badge to B's, Enter counts B.
    await page.keyboard.press('Tab');
    await expect(badge(section(page, /Passage B/))).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(fraction(section(page, /Passage B/))).toHaveText('1/7');
    await expect(fraction(a)).toHaveText('0/7');

    // Counts survive a page turn.
    await turn(page, 'ArrowRight');
    await expect(page.getByText('2 / 3', { exact: true })).toBeVisible();
    await turn(page, 'ArrowLeft');
    await expect(fraction(section(page, /Passage B/))).toHaveText('1/7');
  });

  test('a hidden section appears with its own count; the others are unchanged', async ({
    pages,
  }) => {
    const page = await pages.open();
    await page.goto(`${readerUrl()}${SECTIONS_PATH}`);
    await next(page, 2);
    await badge(section(page, 'section 2')).click();
    await expect(section(page, /Extra passage/)).toHaveCount(0);

    await page.getByRole('button', { name: 'Sections' }).click();
    const sheet = page.getByRole('dialog', { name: 'What to show' });
    await sheet.getByRole('switch', { name: 'Extra passage' }).click();
    await page.keyboard.press('Escape');
    await expect(fraction(section(page, /Extra passage/))).toHaveText('0/5');
    await expect(fraction(section(page, 'section 2'))).toHaveText('1/4');
  });

  test('a note marker inside a section opens the note; back returns into the section', async ({
    pages,
  }) => {
    const page = await pages.open();
    await page.goto(`${readerUrl()}${SECTIONS_PATH}`);
    await next(page, 2);
    const noted = section(page, /Passage with a note/);
    const marker = noted.getByRole('link', { name: 'Note 1: The old map' });
    await marker.click();
    const notes = page.getByRole('region', { name: 'Notes' });
    await expect(notes.getByRole('button', { name: /^1 / })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await notes.getByText('Back to the text').click();
    await expect(marker).toBeFocused();
  });

  for (const [lang, path, pageNo] of [
    ['en', SECTIONS_PATH, 1],
    ['he', SECTIONS_PATH, 3],
  ] as const) {
    test(`at 320 px (${lang}) nothing scrolls sideways and the rule sits in the gutter`, async ({
      pages,
    }) => {
      const page = await pages.open();
      await page.setViewportSize({ width: 320, height: 700 });
      await page.goto(`${readerUrl()}${path}`);
      for (let i = 2; i <= pageNo; i += 1) await next(page, i);
      await expect(page.getByText(`${pageNo} / 3`, { exact: true })).toBeVisible();
      const group = page.locator('[data-section]').first();
      await expect(group).toBeVisible();
      const fits = await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      );
      expect(fits).toBe(true);
      const rule = await group.evaluate((el) => {
        const style = getComputedStyle(el, '::before');
        const box = el.getBoundingClientRect();
        const article = el.closest('article')!.getBoundingClientRect();
        const left = parseFloat(style.left);
        const right = parseFloat(style.right);
        const width = parseFloat(style.width);
        const start =
          getComputedStyle(el).direction === 'rtl' ? box.right - right : box.left + left;
        return {
          width,
          start,
          inside:
            getComputedStyle(el).direction === 'rtl'
              ? start <= article.right && start >= box.right
              : start >= article.left && start <= box.left,
        };
      });
      expect(rule.width).toBe(2);
      expect(rule.inside).toBe(true);
    });
  }
});
