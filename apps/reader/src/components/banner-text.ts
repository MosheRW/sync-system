/**
 * Longest slice of a heading the banner line is made from (UTF-16 units).
 * The line is one ellipsised row, so nothing past this can ever show.
 */
export const BANNER_SLICE = 1000;

const SPACES = /\s+/g;
const LINE_BREAK = /[\r\n]/;

/**
 * A heading's text for the one-line banner (#183 design 5.1, triage S2):
 * cut first to a bounded slice (never inside a surrogate pair), then every
 * run of white space that holds a line break becomes one space. Each run is
 * matched once, so the work is linear (the old `\s*[\r\n]+\s*` pattern
 * backtracked over long runs of spaces).
 */
export function bannerText(text: string): string {
  let end = Math.min(text.length, BANNER_SLICE);
  const last = text.charCodeAt(end - 1);
  if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
  return text.slice(0, end).replace(SPACES, (run) => (LINE_BREAK.test(run) ? ' ' : run));
}
