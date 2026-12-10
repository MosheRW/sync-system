import type { Page } from '@playwright/test';
import {
  cutProxy,
  expect,
  indicatorIs,
  joinWithCodes,
  readerUrl,
  report,
  startGroup,
  test,
} from './helpers/fixtures.js';

/**
 * Page notes across clients (#184 test plan): `samples/notes-mixed`
 * (invented English and Hebrew text). Page 1 numbers its notes by first
 * marker, counting the block the "evening" flag hides: 1 Fog, 2 The old oak,
 * 3 The river, 4 Street lamps, 5 A map of the walk (never referenced).
 */
const NOTES_PATH = '/?book=samples%2Fnotes-mixed';

function notes(page: Page) {
  return page.getByRole('region', { name: 'Notes' });
}

function note(page: Page, number: number) {
  return notes(page).getByRole('button', { name: new RegExp(`^${number} `) });
}

async function expectOpen(page: Page, number: number, open: boolean, timeout = 5_000) {
  await expect(note(page, number)).toHaveAttribute('aria-expanded', open ? 'true' : 'false', {
    timeout,
  });
}

/** A page-turn key with nothing focused (a focused note title keeps its keys). */
async function turn(page: Page, key: 'ArrowRight' | 'ArrowLeft') {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press(key);
}

async function lead(pages: { open: () => Promise<Page> }) {
  const leader = await pages.open();
  await leader.goto(`${readerUrl()}${NOTES_PATH}`);
  await expect(notes(leader)).toBeVisible();
  const codes = await startGroup(leader);
  await leader.getByRole('button', { name: 'Start reading' }).click();
  await indicatorIs(leader, 'Leading');
  return { leader, codes };
}

test.describe('page notes in a group (#184)', () => {
  test('the leader opens and closes notes for everyone; local overrides; a late joiner', async ({
    pages,
  }) => {
    const { leader, codes } = await lead(pages);
    await expect(
      notes(leader).getByText('Opening or closing a note here does it for everyone.'),
    ).toBeVisible();

    const member = await pages.open();
    await member.goto(`${readerUrl()}${NOTES_PATH}`);
    await joinWithCodes(member, codes);
    for (const n of [1, 2, 3, 4, 5]) await expectOpen(member, n, false);

    // The leader opens note 2: the member sees it open.
    const started = Date.now();
    await note(leader, 2).click();
    await expectOpen(member, 2, true);
    const ms = Date.now() - started;
    report('leader_note_to_member', ms);
    expect(ms).toBeLessThan(5_000);

    // The member opens note 1 locally; the leader opens note 3: note 1 stays.
    await note(member, 1).click();
    await expect(notes(member).getByText('Only on your screen')).toBeVisible();
    await note(leader, 3).click();
    await expectOpen(member, 3, true);
    await expectOpen(member, 1, true);
    await expect(notes(member).getByText('Only on your screen')).toBeVisible();

    // The leader closes note 2: closed for the member.
    await note(leader, 2).click();
    await expectOpen(member, 2, false);

    // A late joiner sees the current state without any leader action.
    const late = await pages.open();
    await late.goto(`${readerUrl()}${NOTES_PATH}`);
    await joinWithCodes(late, codes);
    await expectOpen(late, 3, true);
    await expectOpen(late, 2, false);
    await expectOpen(late, 1, false);

    // A page move collapses everything, coming back too.
    await turn(leader, 'ArrowRight');
    await expect(member.getByText('2 / 4', { exact: true })).toBeVisible();
    await turn(leader, 'ArrowLeft');
    await expect(member.getByText('1 / 4', { exact: true })).toBeVisible();
    for (const page of [leader, member]) {
      for (const n of [1, 2, 3, 4, 5]) await expectOpen(page, n, false);
    }
  });

  test('a reconnecting member keeps its own note and gets the leader change', async ({ pages }) => {
    test.setTimeout(120_000);
    const { leader, codes } = await lead(pages);
    const member = await pages.open();
    await member.goto(`${readerUrl(true)}${NOTES_PATH}`);
    await joinWithCodes(member, codes);

    await note(member, 1).click();
    await expectOpen(member, 1, true);
    const cut = cutProxy(8_000);
    await expect(member.getByRole('button', { name: /, group options$/ })).not.toHaveAccessibleName(
      'Following, group options',
      { timeout: 10_000 },
    );
    await note(leader, 3).click();
    await cut;
    await indicatorIs(member, 'Following', 20_000);
    await expectOpen(member, 3, true, 15_000);
    await expectOpen(member, 1, true);
  });

  test('repeat counts and notes reach the member together (one v3 position)', async ({ pages }) => {
    const { leader, codes } = await lead(pages);
    const member = await pages.open();
    await member.goto(`${readerUrl()}${NOTES_PATH}`);
    await joinWithCodes(member, codes);
    await turn(leader, 'ArrowRight');
    await expect(member.getByText('2 / 4', { exact: true })).toBeVisible();
    // Page 2 (Hebrew): the soup verse is counted 3 times; notes 1 soup, 2 bread.
    await leader.getByRole('button', { name: /^Repeat counter, / }).click();
    await note(leader, 2).click();
    await expect(member.locator('[data-repeat-badge]').first().locator('[dir="ltr"]')).toHaveText(
      '1/3',
      { timeout: 5_000 },
    );
    await expectOpen(member, 2, true);
    // Another count keeps the open note.
    await leader.getByRole('button', { name: /^Repeat counter, / }).click();
    await expect(member.locator('[data-repeat-badge]').first().locator('[dir="ltr"]')).toHaveText(
      '2/3',
      { timeout: 5_000 },
    );
    await expectOpen(member, 2, true);
  });
});

test("a leader note toggle keeps a member's finished flag; a page move clears it (#185, F1)", async ({
  pages,
}) => {
  const { leader, codes } = await lead(pages);
  const member = await pages.open();
  await member.goto(`${readerUrl()}${NOTES_PATH}`);
  await joinWithCodes(member, codes);

  // The finished button is on for members (the leader's side panel, desktop width).
  const panel = leader.getByRole('complementary', { name: 'Your group' });
  const toggle = panel.getByRole('switch', { name: /^Finished button for members/ });
  if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');

  const finished = member.getByRole('button', { name: 'Finished', exact: true });
  await finished.click();
  await expect(finished).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByText('1/1 finished')).toBeVisible({
    timeout: 5_000,
  });

  // Opening and closing a note is a same-page update: the flag stays.
  await note(leader, 2).click();
  await expectOpen(member, 2, true);
  await note(leader, 2).click();
  await expectOpen(member, 2, false);
  await expect(finished).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByText('1/1 finished')).toBeVisible();

  // A page move resets it.
  await turn(leader, 'ArrowRight');
  await expect(member.getByText('2 / 4', { exact: true })).toBeVisible();
  await expect(finished).toHaveAttribute('aria-pressed', 'false', { timeout: 5_000 });
});

test.describe('page notes on one screen (#184)', () => {
  test('marker, back link and keyboard', async ({ pages }) => {
    const page = await pages.open();
    await page.goto(`${readerUrl()}${NOTES_PATH}`);
    await expect(page.getByText('1 / 4', { exact: true })).toBeVisible();

    // The second marker of "The old oak" (number 2): opens, scrolls, focuses.
    const markers = page.getByRole('link', { name: 'Note 2: The old oak' });
    await expect(markers).toHaveCount(2);
    await markers.nth(1).focus();
    await page.keyboard.press('Enter');
    await expect(note(page, 2)).toBeFocused();
    await expect(note(page, 2)).toBeInViewport();
    await expectOpen(page, 2, true);
    expect(new URL(page.url()).hash).toBe('');
    // Text emphasis in the note.
    await expect(
      notes(page)
        .getByRole('region', { name: /The old oak/ })
        .locator('strong'),
    ).toHaveText('long');

    // Back returns to the marker used.
    await notes(page).getByRole('button', { name: 'Back to the text' }).click();
    await expect(markers.nth(1)).toBeFocused();

    // Space on a focused title toggles it; two notes open at once.
    await note(page, 1).focus();
    await page.keyboard.press('Space');
    await note(page, 3).click();
    await expectOpen(page, 1, true);
    await expectOpen(page, 3, true);
    await note(page, 1).focus();
    await page.keyboard.press('Space');
    await expectOpen(page, 1, false);

    // The note of a hidden block is listed, without a back link.
    await note(page, 4).click();
    await expect(
      notes(page)
        .getByRole('region', { name: /Street lamps/ })
        .getByRole('button'),
    ).toHaveCount(0);
  });

  test('reduced motion: no transition, instant scroll', async ({ pages }) => {
    const page = await pages.open();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${readerUrl()}${NOTES_PATH}`);
    await note(page, 1).click();
    const region = notes(page).getByRole('region', { name: /Fog/ });
    await expect(region).toBeVisible();
    expect(await region.evaluate((el) => getComputedStyle(el).animationDuration)).toBe('0s');
  });

  test('no horizontal scroll at 320 px with every note open, English and Hebrew', async ({
    pages,
  }) => {
    const page = await pages.open({ viewport: { width: 320, height: 640 } });
    await page.goto(`${readerUrl()}${NOTES_PATH}`);
    for (const target of [1, 2]) {
      const buttons = notes(page).getByRole('button', { expanded: false });
      while ((await buttons.count()) > 0) await buttons.first().click();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `page ${target}`).toBeLessThanOrEqual(0);
      if (target === 1) {
        await turn(page, 'ArrowRight');
        await expect(page.getByText('2 / 4', { exact: true })).toBeVisible();
        await expect(notes(page)).toHaveAttribute('dir', 'rtl');
      }
    }
  });
});
