import type { Page } from '@playwright/test';
import {
  expect,
  indicatorIs,
  joinWithCodes,
  readerUrl,
  report,
  startGroup,
  test,
} from './helpers/fixtures.js';

/** The repeat counter sample (#124 AC19): Psalm 136, verse "א" counted 3 times on page 1. */
const REPEAT_PATH = '/?book=samples%2Frepeat-he';

/** The visible fraction of the first counter, for a leader (button) or a member (text). */
function fraction(page: Page) {
  return page.locator('[data-repeat-badge]').first().locator('[dir="ltr"]');
}

function leaderBadge(page: Page) {
  return page.getByRole('button', { name: /^Repeat counter, / }).first();
}

test.describe('repeat counter across members (#124 AC8, AC9, AC20)', () => {
  test('the leader counts, members and a late joiner see it, a reset reaches everyone', async ({
    pages,
  }) => {
    const leader = await pages.open();
    await leader.goto(`${readerUrl()}${REPEAT_PATH}`);
    await expect(fraction(leader)).toHaveText('0/3');
    const codes = await startGroup(leader);
    await leader.getByRole('button', { name: 'Start reading' }).click();
    await indicatorIs(leader, 'Leading');

    const member = await pages.open();
    await member.goto(`${readerUrl()}${REPEAT_PATH}`);
    await joinWithCodes(member, codes);
    await expect(fraction(member)).toHaveText('0/3');
    // A member's badge is text, not a button (D2).
    await expect(member.getByRole('button', { name: /^Repeat counter/ })).toHaveCount(0);
    await expect(member.getByRole('button', { name: /^Reset counter/ })).toHaveCount(0);

    // Two taps: Enter and Space on the focused badge (AC4); the page stays.
    const badge = leaderBadge(leader);
    await badge.focus();
    const tapStart = Date.now();
    await leader.keyboard.press('Enter');
    await leader.keyboard.press('Space');
    await expect(fraction(leader)).toHaveText('2/3');
    await expect(leader.getByText('1 / 2', { exact: true })).toBeVisible();
    await expect(fraction(member)).toHaveText('2/3', { timeout: 5_000 });
    const tapMs = Date.now() - tapStart;
    report('leader_tap_to_member', tapMs);
    expect(tapMs).toBeLessThan(5_000);

    // A late joiner gets the counts with the page (AC9).
    const late = await pages.open();
    await late.goto(`${readerUrl()}${REPEAT_PATH}`);
    await joinWithCodes(late, codes);
    await expect(fraction(late)).toHaveText('2/3');

    // A reload of a member shows the current count, no stale one (AC9).
    await member.reload();
    await indicatorIs(member, 'Following');
    await expect(fraction(member)).toHaveText('2/3');

    // Reset in a group asks first (D1), then everyone sees 0/3.
    await leader.getByRole('button', { name: /^Reset counter, / }).click();
    const dialog = leader.getByRole('alertdialog', { name: 'Reset the counter?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(fraction(leader)).toHaveText('0/3');
    await expect(leaderBadge(leader)).toBeFocused();
    await Promise.all([
      expect(fraction(member)).toHaveText('0/3', { timeout: 5_000 }),
      expect(fraction(late)).toHaveText('0/3', { timeout: 5_000 }),
    ]);
  });

  test('counting stops at N and the done state is announced', async ({ pages }) => {
    const reader = await pages.open();
    await reader.goto(`${readerUrl()}${REPEAT_PATH}`);
    const badge = leaderBadge(reader);
    for (let i = 0; i < 3; i += 1) await badge.click();
    await expect(fraction(reader)).toHaveText('3/3');
    await expect(badge).toHaveAttribute('aria-disabled', 'true');
    // Done is aria-disabled, not disabled: still a target, and a tap does nothing.
    await badge.click({ force: true });
    await badge.click({ force: true });
    await expect(fraction(reader)).toHaveText('3/3');
    await expect(reader.getByRole('status')).toHaveText(/: done, 3 of 3$/);
  });
});
