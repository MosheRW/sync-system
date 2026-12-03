import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRemoteAnnouncer } from '../src/repeat/announce-throttle.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup() {
  const spoken: string[] = [];
  const announcer = createRemoteAnnouncer(
    () => Date.now(),
    (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    (text) => spoken.push(text),
  );
  return { spoken, announcer };
}

const count = (text: string) => ({ text, done: false });
const done = (text: string) => ({ text, done: true });

describe('remote count announcements (#124 AC17, C10)', () => {
  it('speaks the first change at once', () => {
    const { spoken, announcer } = setup();
    announcer.push(count('1 of 7'));
    expect(spoken).toEqual(['1 of 7']);
  });

  it('speaks at most once per second; the latest wins', () => {
    const { spoken, announcer } = setup();
    announcer.push(count('1 of 7'));
    vi.advanceTimersByTime(100);
    announcer.push(count('2 of 7'));
    announcer.push(count('3 of 7'));
    announcer.push(count('4 of 7'));
    expect(spoken).toEqual(['1 of 7']);
    vi.advanceTimersByTime(899);
    expect(spoken).toEqual(['1 of 7']);
    vi.advanceTimersByTime(1);
    expect(spoken).toEqual(['1 of 7', '4 of 7']);
    vi.advanceTimersByTime(5000);
    expect(spoken).toEqual(['1 of 7', '4 of 7']);
  });

  it('never drops a completion for a later non-completion, and speaks it first', () => {
    const { spoken, announcer } = setup();
    announcer.push(count('a: 6 of 7'));
    announcer.push(done('a: done, 7 of 7'));
    announcer.push(count('b: 1 of 3'));
    vi.advanceTimersByTime(1000);
    expect(spoken).toEqual(['a: 6 of 7', 'a: done, 7 of 7']);
    vi.advanceTimersByTime(1000);
    expect(spoken).toEqual(['a: 6 of 7', 'a: done, 7 of 7', 'b: 1 of 3']);
  });

  it('a completion replaces an older waiting count', () => {
    const { spoken, announcer } = setup();
    announcer.push(count('1'));
    announcer.push(count('2'));
    announcer.push(done('done'));
    vi.advanceTimersByTime(3000);
    expect(spoken).toEqual(['1', 'done']);
  });

  it('speaks at once again after a quiet second', () => {
    const { spoken, announcer } = setup();
    announcer.push(count('1'));
    vi.advanceTimersByTime(1500);
    announcer.push(count('2'));
    expect(spoken).toEqual(['1', '2']);
  });

  it('cancel drops what waits and clears the timer', () => {
    const { spoken, announcer } = setup();
    announcer.push(count('1'));
    announcer.push(count('2'));
    announcer.cancel();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(spoken).toEqual(['1']);
  });

  it('never speaks more than once a second under a flood', () => {
    const { spoken, announcer } = setup();
    for (let i = 0; i < 100; i++) {
      announcer.push(count(String(i)));
      vi.advanceTimersByTime(50);
    }
    vi.advanceTimersByTime(2000);
    expect(spoken.length).toBeLessThanOrEqual(7);
    expect(spoken.at(-1)).toBe('99');
  });
});
